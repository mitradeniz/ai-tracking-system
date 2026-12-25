import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  powerMonitor,
  powerSaveBlocker,
  screen,
  session,
  shell,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
  type Rectangle,
} from "electron";
import { ensureAppKey, provenToken, startServer, type RunningServer } from "@aitrack/server";
import { type Edition, EditionError, editionOf, firstProject, isAt, separateEnv, TEST_FLAG } from "./edition.ts";
import { checkForUpdates, findRepo, installedCommit, readProgress, startUpdate } from "./updater.ts";

const edition = chooseEdition();
const REPO_URL = "https://github.com/mitradeniz/ai-tracking-system";

let running: RunningServer | null = null;
let baseUrl = "";
let win: BrowserWindow | null = null;
let mini: BrowserWindow | null = null;
let eye: BrowserWindow | null = null;
const pendingFiles: string[] = [];

/** Before anything else: the single-instance lock and every file Electron writes follow from it. */
function chooseEdition(): Edition {
  try {
    const chosen = editionOf(process.argv, process.env);
    if (chosen.userData) {
      mkdirSync(chosen.userData, { recursive: true, mode: 0o700 });
      app.setName(chosen.name);
      app.setPath("userData", chosen.userData);
      app.setPath("sessionData", chosen.userData);
      separateEnv(process.env, chosen);
    }
    return chosen;
  } catch (e) {
    console.error(e instanceof EditionError ? e.message : e);
    process.exit(1);
  }
}

/** The repository, when the app runs from source. */
const sourceDir = path.resolve(__dirname, "..", "..", "..");

function uiDir(): string {
  return app.isPackaged ? path.join(process.resourcesPath, "ui") : path.join(sourceDir, "packages", "ui", "dist");
}

/** What a page of the app is told about its window. */
function pageArguments(vibrancy: boolean): string[] {
  return [...(vibrancy ? ["--aitrack-vibrancy"] : []), ...(edition.test ? [TEST_FLAG] : [])];
}

/** The test version's windows keep their name: the page would put its own title there. */
function keepTitle(w: BrowserWindow): void {
  if (edition.test) w.on("page-title-updated", (event) => event.preventDefault());
}

function projectFilesFromArgv(argv: string[]): string[] {
  return argv.filter((a) => /\.(aitrack|json)$/i.test(a) && existsSync(a)).map((a) => path.resolve(a));
}

/** Reuses a tracker already running on the preferred port (for example `aitrack serve`), when it is the one of this data folder. */
async function findRunningTracker(): Promise<string | null> {
  const url = `http://127.0.0.1:${edition.port}`;
  return (await tokenAt(url)) ? url : null;
}

async function addProjectFile(filePath: string): Promise<void> {
  if (!baseUrl) {
    pendingFiles.push(filePath);
    return;
  }
  try {
    const res = await fetch(`${baseUrl}/api/projects`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-aitrack-token": await controlToken() },
      body: JSON.stringify({ filePath }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? res.statusText);
    }
  } catch (e) {
    dialog.showErrorBox(edition.name, `Could not open ${filePath}\n\n${(e as Error).message}`);
  }
  win?.show();
  win?.focus();
}

/** The control token of the tracker at this address; null when it does not show that it is this app's. */
const tokenAt = async (url: string): Promise<string | null> => provenToken(url, await ensureAppKey(edition.dataDir));

/**
 * The tracker's control token: it answers nothing without it. A tracker that is not this app's own process
 * (`aitrack serve`) is asked each time who it is: it may have ended, and somebody else may have its port.
 */
async function controlToken(): Promise<string> {
  const token = running?.controlToken ?? (await tokenAt(baseUrl));
  if (!token) throw new Error("The tracker this window belongs to has ended. Close the app and open it again.");
  return token;
}

/** The windows run no page and no script of a program that took the port of a tracker which is not this app's own process. */
function guardPages(): void {
  session.defaultSession.webRequest.onBeforeRequest((details, answer) => {
    const runs = ["mainFrame", "subFrame", "script"].includes(details.resourceType) && isAt(details.url, baseUrl);
    if (!runs) return answer({});
    void tokenAt(baseUrl).then((token) => answer({ cancel: !token }), () => answer({ cancel: true }));
  });
}

function isOwnFrame(event: IpcMainInvokeEvent): boolean {
  return isAt(event.senderFrame?.url ?? "", baseUrl);
}

/** Keeps a window inside the tracker: other links open in the default browser. */
function guardNavigation(w: BrowserWindow): void {
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url) && !isAt(url, baseUrl)) void shell.openExternal(url);
    return { action: "deny" };
  });
  w.webContents.on("will-navigate", (event, url) => {
    if (!isAt(url, baseUrl)) {
      event.preventDefault();
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    }
  });
}

const miniBoundsFile = () => path.join(app.getPath("userData"), "floating-window.json");

function savedMiniBounds(): Rectangle | null {
  try {
    const b = JSON.parse(readFileSync(miniBoundsFile(), "utf8")) as Rectangle;
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return b.x < a.x + a.width - 40 && b.x + b.width > a.x + 40 && b.y >= a.y - 10 && b.y < a.y + a.height - 40;
    });
    return visible && b.width >= 260 && b.height >= 200 ? b : null;
  } catch {
    return null;
  }
}

/** The floating window: small, frameless, above other apps and on every desktop. */
function openMini(): void {
  if (mini) {
    mini.showInactive();
    mini.focus();
    return;
  }
  const area = screen.getPrimaryDisplay().workArea;
  const bounds = savedMiniBounds() ?? { width: 380, height: 600, x: area.x + area.width - 380 - 24, y: area.y + 24 };
  const isMac = process.platform === "darwin";
  mini = new BrowserWindow({
    ...bounds,
    minWidth: 280,
    minHeight: 220,
    frame: false,
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: true,
    title: edition.name,
    show: false,
    ...(isMac
      ? // "followWindow": the live blur only while the window is in front. A floating window is
        // rarely focused, and an always-live blur makes macOS redraw it whenever anything behind it moves.
        { vibrancy: "under-window" as const, visualEffectState: "followWindow" as const, backgroundColor: "#00000000", roundedCorners: true }
      : { backgroundColor: "#2c2c2a" }),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      // Without this, macOS marks a covered or hidden window's page as hidden and drops its
      // frame; bringing the window back then shows an empty, translucent window for a moment
      // while the whole page is drawn again. Nothing animates in the background (see
      // reportActivity), so keeping the page "visible" costs nothing while idle.
      backgroundThrottling: false,
      additionalArguments: pageArguments(isMac),
    },
  });
  keepTitle(mini);
  mini.setAlwaysOnTop(true, "floating");
  // skipTransformProcessType: without it, macOS turns the app into a background app and back,
  // which hides every window and the Dock icon for a moment: the whole screen flickers.
  mini.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  guardNavigation(mini);
  reportActivity(mini);
  mini.once("ready-to-show", () => mini?.show());
  const persist = () => {
    if (!mini) return;
    try {
      writeFileSync(miniBoundsFile(), JSON.stringify(mini.getBounds()));
    } catch {
      // The position is a convenience.
    }
  };
  mini.on("moved", persist);
  mini.on("resized", persist);
  mini.on("closed", () => {
    mini = null;
  });
  void mini.loadURL(`${baseUrl}/?mini=1`);
}

/* ── The manager's eye: a small window above other apps while a manager runs a project ── */

const EYE_SMALL = 84;
const EYE_WIDE = 440;
let eyeOpen = false;
let eyeDrag: { cx: number; top: number } | null = null;
const eyeFile = () => path.join(app.getPath("userData"), "eye-window.json");

/** Where the eye sits: the centre of the eye and the top of its window. Top right by default. */
let eyeAnchor: { cx: number; top: number } | null = null;
function anchor(): { cx: number; top: number } {
  if (eyeAnchor) return eyeAnchor;
  try {
    const a = JSON.parse(readFileSync(eyeFile(), "utf8")) as { cx: number; top: number };
    const onScreen = screen.getAllDisplays().some((d) => {
      const w = d.workArea;
      return a.cx > w.x + 20 && a.cx < w.x + w.width - 20 && a.top >= w.y - 10 && a.top < w.y + w.height - 60;
    });
    if (onScreen && Number.isFinite(a.cx) && Number.isFinite(a.top)) eyeAnchor = a;
  } catch {
    // No saved place yet.
  }
  if (!eyeAnchor) {
    const area = screen.getPrimaryDisplay().workArea;
    // The test version's eye starts beside the installed app's, not on top of it.
    const beside = edition.test ? EYE_SMALL + 12 : 0;
    eyeAnchor = { cx: area.x + area.width - 24 - EYE_SMALL / 2 - beside, top: area.y + 64 };
  }
  return eyeAnchor;
}

/**
 * Sizes the eye window: just the eye, or the eye with its projection below. Tells the page where
 * the eye sits in the window and how tall the window may grow before the screen ends (its room),
 * so the projection scrolls inside that instead of running past the bottom of the screen.
 */
function layoutEye(height?: number): { offset: number; room: number } {
  const a = anchor();
  const area = screen.getDisplayNearestPoint({ x: Math.round(a.cx), y: Math.round(a.top) }).workArea;
  const room = layoutRoom();
  if (!eye) return { offset: EYE_SMALL / 2, room };
  if (!eyeOpen) {
    eye.setBounds({ x: Math.round(a.cx - EYE_SMALL / 2), y: Math.round(a.top), width: EYE_SMALL, height: EYE_SMALL });
    return { offset: EYE_SMALL / 2, room };
  }
  const x = Math.round(Math.min(Math.max(a.cx - EYE_WIDE / 2, area.x + 4), area.x + area.width - EYE_WIDE - 4));
  const h = Math.round(Math.min(Math.max(height ?? 560, EYE_SMALL), room));
  eye.setBounds({ x, y: Math.round(a.top), width: EYE_WIDE, height: h });
  return { offset: Math.round(a.cx - x), room };
}

/** How tall the eye window may grow below where the eye sits now. */
function layoutRoom(): number {
  const a = anchor();
  const area = screen.getDisplayNearestPoint({ x: Math.round(a.cx), y: Math.round(a.top) }).workArea;
  return Math.max(EYE_SMALL, Math.round(area.y + area.height - a.top - 8));
}

function createEye(): void {
  const a = anchor();
  eye = new BrowserWindow({
    x: Math.round(a.cx - EYE_SMALL / 2),
    y: Math.round(a.top),
    width: EYE_SMALL,
    height: EYE_SMALL,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    acceptFirstMouse: true,
    title: edition.name,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false,
      additionalArguments: pageArguments(false),
    },
  });
  keepTitle(eye);
  eye.setAlwaysOnTop(true, "floating");
  eye.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  guardNavigation(eye);
  eye.on("closed", () => {
    eye = null;
    eyeOpen = false;
  });
  void eye.loadURL(`${baseUrl}/?eye=1`);
}

/** The eye window exists while a manager runs a project of this tracker; its page decides when it shows. */
function syncEye(): void {
  const want = Boolean(running && running.supervisor.managing().length > 0);
  if (want && !eye) createEye();
  if (!want && eye) {
    eye.destroy();
    eye = null;
    eyeOpen = false;
  }
}

/** Tells the page whether its window is in front, so it can pause its animations in the background. */
function reportActivity(w: BrowserWindow): void {
  const send = () => {
    if (!w.isDestroyed()) w.webContents.send("aitrack:active", w.isFocused() && w.isVisible() && !w.isMinimized());
  };
  for (const name of ["focus", "blur", "show", "hide", "minimize", "restore"] as const) w.on(name as "focus", send);
  w.webContents.on("did-finish-load", send);
}

function showMain(): BrowserWindow {
  if (!win) createWindow();
  const w = win!;
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
  return w;
}

/** Updates: check the clone the app was built from, and run the updater in the background. */
function registerUpdates(): void {
  const repo = () => findRepo(edition.dataDir, app.isPackaged ? undefined : sourceDir);
  const check = () =>
    checkForUpdates({
      repo: repo(),
      platform: process.platform,
      packaged: app.isPackaged,
      installed: app.isPackaged ? installedCommit(edition.dataDir) : undefined,
    });
  ipcMain.handle("aitrack:update-check", (event) => {
    if (!isOwnFrame(event)) return null;
    return check();
  });
  ipcMain.handle("aitrack:update-progress", (event) => (isOwnFrame(event) ? readProgress(edition.dataDir) : null));
  ipcMain.handle("aitrack:update-run", async (event) => {
    if (!isOwnFrame(event)) return { ok: false, error: "forbidden" };
    const info = await check();
    if (info.state !== "available" || !info.repo) return { ok: false, error: info.reason ?? info.state };
    startUpdate(info.repo, edition.dataDir);
    return { ok: true };
  });
}

function registerIpc(): void {
  const filters = [{ name: "AI Tracking project", extensions: ["aitrack", "json"] }];
  ipcMain.handle("aitrack:open-dialog", async (event) => {
    if (!isOwnFrame(event) || !win) return null;
    const res = await dialog.showOpenDialog(win, { properties: ["openFile"], filters });
    return res.canceled ? null : (res.filePaths[0] ?? null);
  });
  ipcMain.handle("aitrack:save-dialog", async (event, defaultName: unknown) => {
    if (!isOwnFrame(event) || !win) return null;
    const res = await dialog.showSaveDialog(win, { defaultPath: String(defaultName ?? "project.aitrack"), filters });
    return res.canceled ? null : (res.filePath ?? null);
  });
  ipcMain.handle("aitrack:new-dialog", async (event) => {
    if (!isOwnFrame(event) || !win) return null;
    const res = await dialog.showSaveDialog(win, { defaultPath: "project.aitrack", filters });
    return res.canceled ? null : (res.filePath ?? null);
  });
  ipcMain.handle("aitrack:folder-dialog", async (event, defaultPath: unknown) => {
    if (!isOwnFrame(event) || !win) return null;
    const res = await dialog.showOpenDialog(win, {
      properties: ["openDirectory", "createDirectory"],
      defaultPath: typeof defaultPath === "string" && defaultPath ? defaultPath : undefined,
    });
    return res.canceled ? null : (res.filePaths[0] ?? null);
  });
  // Removing a project and moving its file to the Trash. Only the file of a project in the list
  // can be moved, and only one that ends in .aitrack.
  ipcMain.handle("aitrack:trash-project", async (event, key: unknown) => {
    if (!isOwnFrame(event) || typeof key !== "string" || !baseUrl) return { ok: false, error: "forbidden" };
    try {
      const headers = { "x-aitrack-token": await controlToken() };
      const listed = await fetch(`${baseUrl}/api/projects`, { headers });
      if (!listed.ok) return { ok: false, error: `The projects could not be read (${listed.status}).` };
      const list = (await listed.json()) as { projects?: Array<{ key: string; filePath: string }> };
      const project = list.projects?.find((p) => p.key === key);
      if (!project) return { ok: false, error: "Unknown project." };
      if (!project.filePath.endsWith(".aitrack")) return { ok: false, error: "Only .aitrack files are moved to the Trash." };
      const res = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(key)}`, { method: "DELETE", headers });
      if (!res.ok) return { ok: false, error: `The project could not be removed (${res.status}).` };
      if (existsSync(project.filePath)) await shell.trashItem(project.filePath);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  });
  ipcMain.handle("aitrack:show-in-folder", (event, filePath: unknown) => {
    if (!isOwnFrame(event)) return;
    const p = String(filePath ?? "");
    if (p && existsSync(p)) shell.showItemInFolder(p);
  });
  // Native materials follow the app's theme, not only the system's.
  ipcMain.handle("aitrack:set-theme", (event, theme: unknown) => {
    if (!isOwnFrame(event)) return;
    // Setting it, even to the same value, makes macOS redraw every window of the app; both windows
    // send it when they load.
    if ((theme === "dark" || theme === "light" || theme === "system") && nativeTheme.themeSource !== theme) nativeTheme.themeSource = theme;
  });
  // The test version has no updates: installing one replaces the installed app.
  if (!edition.test) registerUpdates();

  // The tracker answers only to its control token; only the app's own windows get it.
  ipcMain.handle("aitrack:control-token", async (event) => {
    if (!isOwnFrame(event)) return null;
    try {
      return await controlToken();
    } catch {
      return null;
    }
  });
  ipcMain.handle("aitrack:mini-open", (event) => {
    if (isOwnFrame(event)) openMini();
  });
  ipcMain.handle("aitrack:mini-close", (event) => {
    if (isOwnFrame(event)) mini?.close();
  });
  ipcMain.handle("aitrack:mini-set", (event, options: unknown) => {
    if (!isOwnFrame(event) || !mini || !options || typeof options !== "object") return;
    const { pinned, opacity } = options as { pinned?: unknown; opacity?: unknown };
    if (typeof pinned === "boolean") mini.setAlwaysOnTop(pinned, "floating");
    if (typeof opacity === "number" && Number.isFinite(opacity)) mini.setOpacity(Math.min(1, Math.max(0.4, opacity)));
  });
  ipcMain.handle("aitrack:eye-available", (event) => isOwnFrame(event) && Boolean(running));
  ipcMain.handle("aitrack:eye-set", (event, options: unknown) => {
    if (!isOwnFrame(event) || !eye || event.sender !== eye.webContents || !options || typeof options !== "object") return null;
    const { visible, open, height } = options as { visible?: unknown; open?: unknown; height?: unknown };
    if (visible === true && !eye.isVisible()) eye.showInactive();
    if (visible === false && eye.isVisible()) {
      eyeOpen = false;
      layoutEye();
      eye.hide();
    }
    if (typeof open === "boolean") eyeOpen = open;
    return layoutEye(typeof height === "number" && Number.isFinite(height) ? height : undefined);
  });
  // Dragging the eye, closed or with its projection open: the window follows, and the page is told
  // where the eye sits in it (the projection keeps to the screen, so the eye may move inside it).
  ipcMain.handle("aitrack:eye-move", (event, phase: unknown, dx: unknown, dy: unknown) => {
    if (!isOwnFrame(event) || !eye || event.sender !== eye.webContents) return null;
    if (phase === "start") eyeDrag = { ...anchor() };
    else if (phase === "move" && eyeDrag && Number.isFinite(dx) && Number.isFinite(dy)) {
      eyeAnchor = { cx: eyeDrag.cx + Number(dx), top: eyeDrag.top + Number(dy) };
      if (!eyeOpen) {
        eye.setPosition(Math.round(eyeAnchor.cx - EYE_SMALL / 2), Math.round(eyeAnchor.top));
        return { offset: EYE_SMALL / 2, room: layoutRoom() };
      }
      return layoutEye(eye.getBounds().height);
    } else if (phase === "end") {
      eyeDrag = null;
      try {
        writeFileSync(eyeFile(), JSON.stringify(anchor()));
      } catch {
        // The place is a convenience.
      }
    }
    return null;
  });
  ipcMain.handle("aitrack:focus-main", (event, projectKey: unknown, taskId: unknown) => {
    if (!isOwnFrame(event)) return;
    const w = showMain();
    const key = typeof projectKey === "string" && /^[\w-]{1,80}$/.test(projectKey) ? projectKey : undefined;
    const task = typeof taskId === "string" && taskId.length <= 120 ? taskId : undefined;
    if (key || task) {
      const send = () => w.webContents.send("aitrack:open-task", key, task);
      if (w.webContents.isLoading()) w.webContents.once("did-finish-load", send);
      else send();
    }
  });
}

function buildMenu(): void {
  const isMac = process.platform === "darwin";
  const tr = app.getLocale().toLowerCase().startsWith("tr");
  const L = tr
    ? {
        file: "Dosya",
        open: "Proje Aç…",
        view: "Görünüm",
        docs: "Belgeler",
        issue: "Sorun Bildir",
        window: "Pencere",
        floating: "Kayan Pencere",
        updates: "Güncellemeleri Denetle…",
        testAbout: "Test sürümü: kurulu uygulamadan ayrı",
        testData: "Veri Klasörünü Aç",
      }
    : {
        updates: "Check for Updates…",
        testAbout: "Test version: separate from the installed app",
        testData: "Open the Data Folder",
        file: "File",
        open: "Open Project…",
        view: "View",
        docs: "Documentation",
        issue: "Report an Issue",
        window: "Window",
        floating: "Floating Window",
      };
  const openUpdates = () => {
    const w = showMain();
    const send = () => w.webContents.send("aitrack:open-updates");
    if (w.webContents.isLoading()) w.webContents.once("did-finish-load", send);
    else send();
  };
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" as const },
              ...(edition.test ? [] : [{ label: L.updates, click: openUpdates }]),
              { type: "separator" as const },
              { role: "services" as const },
              { type: "separator" as const },
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "unhide" as const },
              { type: "separator" as const },
              { role: "quit" as const },
            ],
          },
        ]
      : []),
    // A menu of its own: an app run from source is called "Electron" in the macOS menu bar.
    ...(edition.test
      ? [
          {
            label: "TEST",
            submenu: [
              { label: L.testAbout, enabled: false },
              { label: baseUrl, enabled: false },
              { label: edition.dataDir, enabled: false },
              { type: "separator" as const },
              { label: L.testData, click: () => void shell.openPath(edition.dataDir) },
            ],
          },
        ]
      : []),
    {
      label: L.file,
      submenu: [
        {
          label: L.open,
          accelerator: "CmdOrCtrl+O",
          click: async () => {
            if (!win) return;
            const res = await dialog.showOpenDialog(win, {
              properties: ["openFile"],
              filters: [{ name: "AI Tracking project", extensions: ["aitrack", "json"] }],
            });
            if (!res.canceled && res.filePaths[0]) await addProjectFile(res.filePaths[0]);
          },
        },
        { type: "separator" },
        isMac ? { role: "close" } : { role: "quit" },
      ],
    },
    { role: "editMenu" },
    {
      label: L.view,
      submenu: [
        { role: "reload" },
        ...(app.isPackaged ? [] : [{ role: "toggleDevTools" as const }]),
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: L.window,
      submenu: [
        { label: L.floating, accelerator: "CmdOrCtrl+Shift+F", click: () => openMini() },
        { type: "separator" },
        { role: "minimize" },
        ...(isMac ? [{ role: "zoom" as const }, { type: "separator" as const }, { role: "front" as const }] : [{ role: "close" as const }]),
      ],
    },
    {
      role: "help",
      submenu: [
        ...(isMac || edition.test ? [] : [{ label: L.updates, click: openUpdates }]),
        { label: L.docs, click: () => void shell.openExternal(REPO_URL) },
        { label: L.issue, click: () => void shell.openExternal(`${REPO_URL}/issues`) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow(): void {
  const isMac = process.platform === "darwin";
  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    title: edition.name,
    show: false,
    // macOS: a translucent window that takes the tone of what is behind it, with the traffic
    // lights inside the sidebar (like other native Mac apps).
    ...(isMac
      ? {
          titleBarStyle: "hiddenInset" as const,
          trafficLightPosition: { x: 18, y: 18 },
          vibrancy: "under-window" as const,
          visualEffectState: "followWindow" as const,
          backgroundColor: "#00000000",
        }
      : { backgroundColor: "#262624" }),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      // Without this, macOS marks a covered or hidden window's page as hidden and drops its
      // frame; bringing the window back then shows an empty, translucent window for a moment
      // while the whole page is drawn again. Nothing animates in the background (see
      // reportActivity), so keeping the page "visible" costs nothing while idle.
      backgroundThrottling: false,
      additionalArguments: pageArguments(isMac),
    },
  });
  keepTitle(win);
  win.once("ready-to-show", () => win?.show());

  // Keep the window on the local tracker; open other links in the default browser.
  guardNavigation(win);
  reportActivity(win);

  void win.loadURL(`${baseUrl}/`);
  win.on("closed", () => {
    win = null;
  });
}

/**
 * While chats run or a manager looks after a project, the computer must not go to sleep on its own:
 * the work would stop until someone wakes it. The screen may still turn off; closing a laptop's lid
 * still puts it to sleep.
 */
function keepAwakeWhileWorking(): void {
  let blocker: number | null = null;
  const check = () => {
    // Also while a chat waits for its CLI's usage limit to reset: it goes on by itself then.
    const busy = Boolean(running && (running.runs.activeTotal() > 0 || running.runs.hasLimits() || running.supervisor.managing().length > 0));
    if (busy && blocker === null) blocker = powerSaveBlocker.start("prevent-app-suspension");
    if (!busy && blocker !== null) {
      powerSaveBlocker.stop(blocker);
      blocker = null;
    }
  };
  check();
  setInterval(check, 30_000).unref?.();
  // After the computer slept (a closed lid): chats whose limit reset meanwhile go on at once, and the hub is
  // connected again, as the connection from before may be dead without a word.
  powerMonitor.on("resume", () => {
    running?.cloud?.wake();
    void running?.runs.checkLimits().catch(() => undefined);
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  if (edition.test) {
    console.error(
      `A test version with this data folder is already open; its window was brought to the front: ${edition.dataDir}\n` +
        "It runs the code it was started with. Close it first, or open another beside it: AITRACK_DATA_DIR=<folder> npm run desktop:test",
    );
    app.exit(1);
  } else app.quit();
} else {
  pendingFiles.push(...projectFilesFromArgv(process.argv.slice(1)));

  app.on("second-instance", (_event, argv) => {
    for (const f of projectFilesFromArgv(argv)) void addProjectFile(f);
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  // macOS: double-clicked .aitrack files.
  app.on("open-file", (event, filePath) => {
    event.preventDefault();
    void addProjectFile(filePath);
  });

  app.whenReady().then(async () => {
    const given = (permission: string) => permission === "notifications" || permission === "clipboard-sanitized-write";
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(given(permission)));
    // What asks nobody (a device, a state that is looked up) goes by this one.
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => given(permission));

    // The test version always runs its own server: another one on its port has other data and code.
    const existing = edition.test ? null : await findRunningTracker();
    if (existing) {
      baseUrl = existing;
      guardPages();
    } else {
      try {
        const example = edition.test ? firstProject(edition.dataDir, path.join(sourceDir, "examples", "landing-page.aitrack")) : null;
        running = await startServer({ port: edition.port, dataDir: edition.dataDir, uiDir: uiDir(), projects: example ? [example] : [], keychain: edition.keychain, asksMac: true });
        baseUrl = running.url;
      } catch (e) {
        dialog.showErrorBox(edition.name, `The local tracker could not start.\n\n${(e as Error).message}`);
        app.quit();
        return;
      }
    }

    if (edition.test) {
      // For what the server starts outside a task (the manager's looks, planning with AI).
      process.env.AITRACK_SERVER = baseUrl;
      app.dock?.setBadge("TEST");
      console.log(`${edition.name}: ${baseUrl} · ${edition.dataDir}`);
    }
    registerIpc();
    buildMenu();
    createWindow();
    keepAwakeWhileWorking();
    if (running) {
      running.supervisor.on("manager", syncEye);
      syncEye();
      setInterval(syncEye, 30_000).unref?.();
    }
    for (const f of pendingFiles.splice(0)) await addProjectFile(f);

    app.on("activate", () => {
      showMain();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  app.on("before-quit", () => {
    mini?.destroy();
    eye?.destroy();
    void running?.close();
  });
}
