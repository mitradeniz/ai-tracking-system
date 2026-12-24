import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

// The UI is a plain web app served by the local tracker. These are the only native helpers it
// gets: file and folder dialogs, "show in folder", moving a project file to the Trash, the
// floating window, updates and the control token, without which the tracker answers nothing. Everything else goes
// through the HTTP API.
const test = process.argv.includes("--aitrack-test");

contextBridge.exposeInMainWorld("aitrackDesktop", {
  isDesktop: true,
  platform: process.platform,
  /** True when the window is translucent and the page should let the material show through. */
  vibrancy: process.argv.includes("--aitrack-vibrancy"),
  /** The test version (npm run desktop:test): marked as such, and without updates. */
  test,
  setTheme: (theme: "dark" | "light" | "system"): Promise<void> => ipcRenderer.invoke("aitrack:set-theme", String(theme)),
  controlToken: (): Promise<string | null> => ipcRenderer.invoke("aitrack:control-token"),
  updates: test
    ? undefined
    : {
        check: (): Promise<unknown> => ipcRenderer.invoke("aitrack:update-check"),
        run: (): Promise<unknown> => ipcRenderer.invoke("aitrack:update-run"),
        progress: (): Promise<unknown> => ipcRenderer.invoke("aitrack:update-progress"),
        /** The menu's "Check for Updates…" asks the window to show the updates section. */
        onOpen: (callback: () => void): (() => void) => {
          const listener = () => callback();
          ipcRenderer.on("aitrack:open-updates", listener);
          return () => ipcRenderer.removeListener("aitrack:open-updates", listener);
        },
      },
  openProjectDialog: (): Promise<string | null> => ipcRenderer.invoke("aitrack:open-dialog"),
  saveProjectDialog: (defaultName: string): Promise<string | null> =>
    ipcRenderer.invoke("aitrack:save-dialog", String(defaultName)),
  newProjectDialog: (): Promise<string | null> => ipcRenderer.invoke("aitrack:new-dialog"),
  chooseFolder: (defaultPath?: string): Promise<string | null> =>
    ipcRenderer.invoke("aitrack:folder-dialog", defaultPath === undefined ? undefined : String(defaultPath)),
  /** Removes a project from the list and moves its .aitrack file to the Trash. */
  trashProject: (key: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke("aitrack:trash-project", String(key)),
  showInFolder: (filePath: string): Promise<void> => ipcRenderer.invoke("aitrack:show-in-folder", String(filePath)),
  openMini: (): Promise<void> => ipcRenderer.invoke("aitrack:mini-open"),
  closeMini: (): Promise<void> => ipcRenderer.invoke("aitrack:mini-close"),
  setMini: (options: { pinned?: boolean; opacity?: number }): Promise<void> =>
    ipcRenderer.invoke("aitrack:mini-set", {
      pinned: typeof options?.pinned === "boolean" ? options.pinned : undefined,
      opacity: typeof options?.opacity === "number" ? options.opacity : undefined,
    }),
  eyeAvailable: (): Promise<boolean> => ipcRenderer.invoke("aitrack:eye-available"),
  eyeSet: (options: { visible?: boolean; open?: boolean; height?: number }): Promise<{ offset: number; room?: number } | null> =>
    ipcRenderer.invoke("aitrack:eye-set", {
      visible: typeof options?.visible === "boolean" ? options.visible : undefined,
      open: typeof options?.open === "boolean" ? options.open : undefined,
      height: typeof options?.height === "number" ? options.height : undefined,
    }),
  eyeMove: (phase: "start" | "move" | "end", dx?: number, dy?: number): Promise<{ offset: number; room?: number } | null> =>
    ipcRenderer.invoke("aitrack:eye-move", String(phase), Number(dx ?? 0), Number(dy ?? 0)),
  focusMain: (projectKey?: string, taskId?: string): Promise<void> =>
    ipcRenderer.invoke("aitrack:focus-main", projectKey === undefined ? undefined : String(projectKey), taskId === undefined ? undefined : String(taskId)),
  /** Whether this window is in front; called when it changes. */
  onActive: (callback: (active: boolean) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, active: unknown) => callback(active === true);
    ipcRenderer.on("aitrack:active", listener);
    return () => ipcRenderer.removeListener("aitrack:active", listener);
  },
  onOpenTask: (callback: (projectKey: string | undefined, taskId: string | undefined) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, projectKey: unknown, taskId: unknown) =>
      callback(typeof projectKey === "string" ? projectKey : undefined, typeof taskId === "string" ? taskId : undefined);
    ipcRenderer.on("aitrack:open-task", listener);
    return () => ipcRenderer.removeListener("aitrack:open-task", listener);
  },
});
