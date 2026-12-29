import { existsSync, readdirSync, statSync } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { authoringPrompt, EditError, parseAppDo, parsePlan, parseSplit, parseTaskCommand, readGeneratedProject, ReportSchema, worksTogether, type AccessLevel, type Answered, type AuthoringInput, type IntegrationPlan, type SplitChange, type Vitals } from "@aitrack/core";
import type { CallerCheck } from "./callers.ts";
import { chatSigns, chatTalk, NONCE, tokenMatches, type TrackerRun } from "./control.ts";
import type { ChatActions } from "./chat-actions.ts";
import { HttpError, type ProjectManager } from "./manager.ts";
import { detectProviders } from "./runners/env.ts";
import { normalizeHook, readPermissionAsk } from "./runners/hooks.ts";
import { GENERATOR_PROVIDERS, type GeneratorProvider, type ProjectGenerator, type PromptRequest } from "./runners/generate.ts";
import { splitPrompt, type CoworkSetup } from "./cowork.ts";
import { applyPlan, checkPlan, integrationPrompt, openNotes, taskFromProposal } from "./proposals.ts";
import { defaultWorkdir, planFolder, type RunManager } from "./runners/runs.ts";
import type { Supervisor } from "./runners/supervisor.ts";
import type { ProjectInfos } from "./project-info/index.ts";
import type { CloudAdmin, ComputersView, ComputerView } from "./cloud/admin.ts";
import type { CloudNode } from "./cloud/node.ts";
import { MAX_IMAGE_BYTES } from "./runners/images.ts";

export const VERSION = "0.3.0";
const MAX_BODY = 1024 * 1024;
/**
 * Connections at a time. A page has up to seven, a hook or a report one for a moment; and every one is an open
 * file of the process, which may have a million on a Mac and has other uses for them.
 */
const MAX_CONNECTIONS = 200;
/** How long an answer waits for somebody who reads nothing of it. Reading slowly is fine; the live updates have no end. */
const UNREAD_MS = 30_000;
/** How the manager is told who may add and remove chats. */
const CHATS_SHOWN = { never: "only the person", asked: "the manager when the person asks", auto: "the manager, also on its own when the work needs it" } as const;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
};

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
  "connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";

export interface HttpOptions {
  uiDir?: string;
  /** Agent runners; without them the run endpoints answer 404. */
  runs?: RunManager;
  /** What each project is made of, by its files. */
  infos?: ProjectInfos;
  /** Writes project plans with an installed AI CLI. */
  generator?: ProjectGenerator;
  /** Required in the X-Aitrack-Token header by every endpoint that does not say otherwise. */
  controlToken?: string;
  /** Shows that this tracker has the app's key, before the app gives it a token. */
  prove?: TrackerRun["prove"];
  /**
   * The chats' key: who shows it can report, send hooks and look at the app's state (look.ts), and nothing else. It is never sent.
   * With what a chat shows that it is itself it also does what the person allowed (chatActions).
   */
  chatKey?: string;
  /** Whether a connection without a key comes from a program of this user (reports and hooks from before the key). */
  ownCaller?: CallerCheck;
  /** The manager that stands in for the person while they are away. */
  supervisor?: Supervisor;
  /** This computer and the cloud hub: setting it up, and which devices it trusts. */
  cloud?: CloudAdmin;
  /** The plan that several computers share: what waits for the person. Null when there is no cloud version here. */
  plans?: () => Pick<CloudNode, "planQuestions" | "planDecide" | "planJoin"> | null;
  /** Sends a task to a chat on another computer. Null while the cloud is off. */
  away?: () => Pick<CloudNode, "sendAway" | "answerThere" | "askApp"> | null;
  /** Setting up that the person's computers work together on a project. */
  cowork?: CoworkSetup;
  /** What chats may do in the app for the person. */
  chatActions?: ChatActions;
  /** How this app is set up, for a chat (look.ts). */
  look?: (asked: { project?: string; check?: boolean }) => Promise<Record<string, unknown>>;
  /** How this computer is doing now. */
  vitals?: () => Promise<Vitals>;
}

interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  port: number;
}

export interface FolderInfo {
  path: string;
  exists: boolean;
  isDir: boolean;
  /** A git repository (agents can then work in it and in its worktrees). */
  isGit: boolean;
  /** Project files already in the folder. */
  projectFiles: string[];
  name: string;
}

/** What the new-project wizard needs to know about a folder. Reads names only, never contents. */
export function inspectFolder(dir: string): FolderInfo {
  const raw = dir.trim();
  const expanded = raw === "~" ? homedir() : raw.startsWith("~/") ? path.join(homedir(), raw.slice(2)) : raw;
  const abs = expanded ? path.resolve(expanded) : "";
  const info: FolderInfo = { path: abs, exists: false, isDir: false, isGit: false, projectFiles: [], name: path.basename(abs) };
  if (!abs || !path.isAbsolute(expanded)) return info;
  try {
    const st = statSync(abs);
    info.exists = true;
    info.isDir = st.isDirectory();
  } catch {
    return info;
  }
  if (!info.isDir) return info;
  info.isGit = existsSync(path.join(abs, ".git"));
  try {
    info.projectFiles = readdirSync(abs)
      .filter((f) => f.endsWith(".aitrack"))
      .slice(0, 20);
  } catch {
    info.projectFiles = [];
  }
  return info;
}

/** Answers to chats that showed their key carry a proof as well: made by this for each. */
const proofs = new WeakMap<ServerResponse, (status: number, text: string) => string>();

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const proof = proofs.get(res)?.(status, text);
  res.setTimeout(UNREAD_MS);
  res.writeHead(status, {
    ...(proof && { "x-aitrack-proof": proof }),
    "content-type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...SECURITY_HEADERS,
    ...headers,
  });
  res.end(text);
}

async function readBytes(req: IncomingMessage, max: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw new HttpError(413, "The image is larger than 10 MB.");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

const ids = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : undefined);

/** What was sent, as it came. Read once, also when it is asked for again. */
const bodies = new WeakMap<IncomingMessage, Promise<Buffer>>();
function readBody(req: IncomingMessage): Promise<Buffer> {
  let body = bodies.get(req);
  if (!body) {
    body = (async () => {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += (chunk as Buffer).length;
        if (size > MAX_BODY) throw new HttpError(413, "Request body is too large.");
        chunks.push(chunk as Buffer);
      }
      return Buffer.concat(chunks);
    })();
    bodies.set(req, body);
  }
  return body;
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const type = req.headers["content-type"] ?? "";
  if (!type.toLowerCase().includes("application/json")) {
    throw new HttpError(415, 'Send JSON with "Content-Type: application/json".');
  }
  const text = (await readBody(req)).toString("utf8");
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed === null || typeof parsed !== "object") throw new Error("not an object");
    return parsed as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "Body is not a JSON object.");
  }
}

/**
 * Only requests addressed to the loopback host are served (protects against DNS rebinding),
 * and state-changing requests from a browser must come from the app's own origin (CSRF).
 */
/** The address a request asks for. One that cannot be read is the caller's fault: nothing may end for it. */
function addressOf(req: IncomingMessage): URL {
  try {
    return new URL(req.url ?? "/", "http://127.0.0.1");
  } catch {
    throw new HttpError(400, "The address cannot be read.");
  }
}

function checkRequest(ctx: Ctx): void {
  const host = (ctx.req.headers.host ?? "").toLowerCase();
  const allowedHosts = [`127.0.0.1:${ctx.port}`, `localhost:${ctx.port}`, `[::1]:${ctx.port}`];
  if (!allowedHosts.includes(host)) throw new HttpError(421, "Unexpected Host header.");
  const method = ctx.req.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") {
    const origin = ctx.req.headers.origin;
    if (origin && !allowedHosts.map((h) => `http://${h}`).includes(origin.toLowerCase())) {
      throw new HttpError(403, "Cross-origin request refused.");
    }
  }
}

/**
 * Sends a file. It is opened before the answer begins: when that fails (too many files are open, say) the
 * request gets an error, and nothing else ends for it. Whoever hangs up in the middle leaves no file open.
 */
async function sendFile(ctx: Ctx, file: string, headers: Record<string, string>): Promise<void> {
  let handle: FileHandle;
  try {
    handle = await open(file, "r");
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    if (code === "ENOENT") throw new HttpError(404, "Not found");
    if (code === "EMFILE" || code === "ENFILE") throw new HttpError(503, "The tracker has too many files open. Try again in a moment.");
    throw e;
  }
  try {
    ctx.res.setTimeout(UNREAD_MS);
    ctx.res.writeHead(200, { ...headers, ...SECURITY_HEADERS });
    await pipeline(handle.createReadStream(), ctx.res);
  } catch {
    // An answer that has begun can only be cut off.
    ctx.res.destroy();
  } finally {
    // The stream closes it, but not when the other side was gone before it began: Node ends the whole
    // process for a file that nobody closed.
    await handle.close().catch(() => undefined);
  }
}

async function serveStatic(ctx: Ctx, uiDir: string): Promise<void> {
  const rel = decodeURIComponent(ctx.url.pathname).replace(/^\/+/, "");
  let file = path.resolve(uiDir, rel || "index.html");
  if (!file.startsWith(path.resolve(uiDir) + path.sep) && file !== path.resolve(uiDir)) {
    throw new HttpError(403, "Forbidden");
  }
  if (!existsSync(file) || !statSync(file).isFile()) file = path.join(uiDir, "index.html");
  if (!existsSync(file)) {
    send(ctx.res, 200, "AI Tracking System server is running. The UI is not built; run `npm run build` in the repository.");
    return;
  }
  const ext = path.extname(file);
  // Only what the build puts in assets/ has a name that changes with what is in it. A file whose name stays is asked
  // for again each time: kept for a year, it would be the old one after an update.
  const kept = file.startsWith(path.resolve(uiDir, "assets") + path.sep);
  await sendFile(ctx, file, {
    "content-type": MIME[ext] ?? "application/octet-stream",
    "cache-control": file.endsWith("index.html") ? "no-store" : kept ? "public, max-age=31536000, immutable" : "no-cache",
    "content-security-policy": CSP,
  });
}

function stream(ctx: Ctx, manager: ProjectManager, runs?: RunManager, supervisor?: Supervisor, actions?: ChatActions): void {
  ctx.res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-store",
    connection: "keep-alive",
    ...SECURITY_HEADERS,
  });
  ctx.res.write(`event: hello\ndata: {}\n\n`);
  const onChanged = (payload: { key: string }) => ctx.res.write(`event: changed\ndata: ${JSON.stringify(payload)}\n\n`);
  const onActivity = (payload: unknown) => ctx.res.write(`event: activity\ndata: ${JSON.stringify(payload)}\n\n`);
  const onRun = (payload: unknown) => ctx.res.write(`event: run\ndata: ${JSON.stringify(payload)}\n\n`);
  const onRunLog = (payload: unknown) => ctx.res.write(`event: runlog\ndata: ${JSON.stringify(payload)}\n\n`);
  const onRunners = (payload: unknown) => ctx.res.write(`event: runners\ndata: ${JSON.stringify(payload)}\n\n`);
  const onActions = () => ctx.res.write(`event: chatactions\ndata: {}\n\n`);
  actions?.on("changed", onActions);
  manager.on("changed", onChanged);
  manager.on("activity", onActivity);
  runs?.on("run", onRun);
  runs?.on("runlog", onRunLog);
  runs?.on("runners", onRunners);
  supervisor?.on("manager", onRunners);
  const ping = setInterval(() => ctx.res.write(`: ping\n\n`), 25_000);
  ctx.req.on("close", () => {
    clearInterval(ping);
    actions?.off("changed", onActions);
    manager.off("changed", onChanged);
    manager.off("activity", onActivity);
    runs?.off("run", onRun);
    runs?.off("runlog", onRunLog);
    runs?.off("runners", onRunners);
    supervisor?.off("manager", onRunners);
  });
}

type Handler = (ctx: Ctx, params: string[]) => Promise<void> | void;

/**
 * Who may call an endpoint, to read as much as to change. "app": who has the control token. "chat":
 * reports and hooks, also with the report key. "key": only who shows the chats' key. "anyone": whoever reaches the port.
 */
type Who = "app" | "chat" | "key" | "anyone";

export function createHttpServer(manager: ProjectManager, options: HttpOptions = {}): Server {
  const routes: { method: string; pattern: RegExp; handler: Handler; who: Who }[] = [];
  // Everything needs the control token, unless it says otherwise here.
  const route = (method: string, pattern: string, handler: Handler, who: Who = "app") =>
    routes.push({ method, pattern: new RegExp(`^${pattern.replace(/:\w+/g, "([^/]+)")}$`), handler, who });

  // Open: how the desktop app finds a tracker that runs already. It tells nothing about the projects.
  route("GET", "/api/health", (ctx) => send(ctx.res, 200, { ok: true, name: "ai-tracking-system", version: VERSION, serverUrl: manager.serverUrl }), "anyone");
  // The app asks this before it uses a tracker that runs already. The address is where this one listens, not what the request says.
  route("GET", "/api/proof", (ctx) => {
    const nonce = ctx.url.searchParams.get("nonce") ?? "";
    if (!options.prove) throw new HttpError(404, "Not found");
    if (!NONCE.test(nonce)) throw new HttpError(400, '"nonce" must be 64 hexadecimal digits.');
    send(ctx.res, 200, options.prove(nonce, `127.0.0.1:${ctx.port}`));
  }, "anyone");
  // The same for a chat before it reports: on this connection, for one message.
  const chats = options.chatKey ? chatTalk(options.chatKey) : undefined;
  route("GET", "/api/proof/chat", (ctx) => {
    const nonce = ctx.url.searchParams.get("nonce") ?? "";
    if (!chats) throw new HttpError(404, "Not found");
    if (!NONCE.test(nonce)) throw new HttpError(400, '"nonce" must be 64 hexadecimal digits.');
    send(ctx.res, 200, chats.hello(ctx.req.socket, nonce, `127.0.0.1:${ctx.port}`));
  }, "anyone");
  route("GET", "/api/projects", (ctx) => send(ctx.res, 200, { projects: manager.list(), cloud: Boolean(options.away?.()) }));
  route("POST", "/api/projects", async (ctx) => {
    const body = await readJson(ctx.req);
    if (typeof body.filePath !== "string" || !body.filePath) throw new HttpError(400, '"filePath" is required.');
    send(ctx.res, 201, await manager.addProject(body.filePath));
  });
  route("POST", "/api/projects/create", async (ctx) => {
    const body = await readJson(ctx.req);
    const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const filePath = str(body.filePath);
    const id = str(body.id);
    const name = str(body.name);
    if (!filePath || (body.text === undefined && (!id || !name))) throw new HttpError(400, '"filePath", "id" and "name" are required.');
    const agents = Array.isArray(body.agents)
      ? (body.agents as Array<Record<string, unknown>>).map((a) => ({ id: str(a.id), name: str(a.name), tool: str(a.tool) || undefined, role: str(a.role) || undefined }))
      : undefined;
    const language = body.language === "en" || body.language === "tr" ? body.language : undefined;
    const text = typeof body.text === "string" ? body.text : undefined;
    send(ctx.res, 201, await manager.createProject(filePath, { id, name, language, agents, text }));
  });
  route("POST", "/api/projects/order", async (ctx) => {
    const body = await readJson(ctx.req);
    if (!Array.isArray(body.keys)) throw new HttpError(400, '"keys" is required.');
    send(ctx.res, 200, { projects: await manager.reorder(body.keys.map(String)) });
  });
  route("POST", "/api/projects/:key/pin", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    send(ctx.res, 200, { projects: await manager.setPinned(key!, body.pinned === true) });
  });
  route("POST", "/api/projects/:key/info", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    // Turning it on is the last step of setting it up, below: there the person sees first whether the computers are ready.
    if (body.cowork === true && !worksTogether(manager.context(key!).project)) throw new HttpError(409, "Working together is turned on with \"Set up cowork\", which looks first whether the computers are ready.");
    send(
      ctx.res,
      200,
      await manager.saveInfo(key!, {
        name: typeof body.name === "string" ? body.name : undefined,
        description: typeof body.description === "string" ? body.description : undefined,
        language: body.language === "en" || body.language === "tr" ? body.language : body.language === null ? null : undefined,
        requireApproval: typeof body.requireApproval === "boolean" ? body.requireApproval : undefined,
        cowork: typeof body.cowork === "boolean" ? body.cowork : undefined,
        repoPath: typeof body.repoPath === "string" ? body.repoPath : body.repoPath === null ? null : undefined,
      }),
    );
  });
  // Whether the person's computers are ready to work together on the project. Changes nothing.
  /** Short jobs of a project run as the manager's own macOS user, when its chats have one of theirs. */
  const asManager = (key: string): Pick<PromptRequest, "own" | "orIn"> => {
    const own = options.runs?.ownPlaces(key);
    return own ? { own: options.runs!.managerUser, orIn: own.folders } : {};
  };
  const cowork = (): CoworkSetup => {
    if (!options.cowork) throw new HttpError(404, "Not found");
    return options.cowork;
  };
  route("POST", "/api/projects/:key/cowork/check", async (ctx, [key]) => {
    await readJson(ctx.req);
    manager.context(key!);
    send(ctx.res, 200, await cowork().check(key!));
  });
  // The manager's CLI reads the plan and the code, and says what the tasks lack. Its answer changes nothing.
  route("POST", "/api/projects/:key/cowork/suggest", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    const provider = String(body.provider ?? "") as GeneratorProvider;
    if (!GENERATOR_PROVIDERS.includes(provider)) throw new HttpError(400, `Unknown CLI "${provider}".`);
    const { project, board, filePath } = manager.context(key!);
    const code = defaultWorkdir(filePath, project.settings.repoPath);
    send(
      ctx.res,
      201,
      await generator().startPrompt({
        provider,
        model: typeof body.model === "string" ? body.model : undefined,
        binary: typeof body.binary === "string" && body.binary ? body.binary : undefined,
        cwd: existsSync(code) ? code : planFolder(filePath),
        ...asManager(key!),
        // Only the person reads it, on the screen they have in front of them.
        prompt: splitPrompt(project, board, body.language === "en" || body.language === "tr" ? body.language : undefined),
      }),
    );
  });
  route("POST", "/api/projects/:key/cowork/preview", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    try {
      send(ctx.res, 200, cowork().preview(key!, String(body.answer ?? "")));
    } catch (e) {
      throw e instanceof HttpError ? e : new HttpError(422, (e as Error).message);
    }
  });
  // The person approved the summary: the plan gets these changes and the mode is on, or nothing happens.
  route("POST", "/api/projects/:key/cowork/apply", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    let changes: SplitChange[];
    try {
      changes = parseSplit(JSON.stringify({ tasks: body.changes ?? [] })).tasks;
    } catch (e) {
      throw new HttpError(422, (e as Error).message);
    }
    await cowork().apply(key!, String(body.at ?? ""), changes);
    options.supervisor?.personChanged(key!, [`the computers work together on this project${changes.length ? `; paths or dependencies added to ${changes.map((c) => c.id).join(", ")}` : ""}`]);
    send(ctx.res, 200, { changed: changes.map((c) => c.id) });
  });
  // What the project is made of, by its files. It is collected at the second one only, which answers before that is over.
  const infos = (): ProjectInfos => {
    if (!options.infos) throw new HttpError(404, "Not found");
    return options.infos;
  };
  route("GET", "/api/projects/:key/project-info", async (ctx, [key]) => send(ctx.res, 200, await infos().state(key!)));
  route("POST", "/api/projects/:key/project-info/update", async (ctx, [key]) => {
    await readJson(ctx.req);
    send(ctx.res, 202, await infos().update(key!));
  });
  route("POST", "/api/projects/:key/tasks/:task/issues", async (ctx, [key, task]) => {
    const body = await readJson(ctx.req);
    const state = body.state;
    if (state !== "resolved" && state !== "ignored" && state !== "open") throw new HttpError(400, '"state" must be resolved, ignored or open.');
    if (Array.isArray(body.issues)) {
      const targets = (body.issues as unknown[]).slice(0, 50).map((x) => {
        const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
        if (typeof o.title !== "string" || !o.title) throw new HttpError(400, 'Each problem needs a "title".');
        const index = typeof o.index === "number" && Number.isInteger(o.index) && o.index >= 0 ? o.index : undefined;
        return { index, title: o.title };
      });
      send(ctx.res, 201, await manager.setIssueStates(key!, task!, targets, state));
      return;
    }
    if (typeof body.title !== "string" || !body.title) throw new HttpError(400, '"title" is required.');
    const index = typeof body.index === "number" && Number.isInteger(body.index) && body.index >= 0 ? body.index : undefined;
    send(ctx.res, 201, await manager.setIssueState(key!, task!, { index, title: body.title, state }));
  });
  route("POST", "/api/projects/:key/plan", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    if (typeof body.text !== "string") throw new HttpError(400, '"text" is required.');
    send(ctx.res, 200, await manager.replacePlan(key!, body.text));
  });
  route("POST", "/api/projects/:key/tasks", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    const task = body.task as Record<string, unknown> | undefined;
    if (!task || typeof task !== "object") throw new HttpError(400, '"task" is required.');
    const mode = body.mode === "update" ? "update" : "create";
    const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : undefined);
    const text = (v: unknown) => (typeof v === "string" ? v : undefined);
    send(
      ctx.res,
      200,
      await manager.saveTask(
        key!,
        {
          id: String(task.id ?? ""),
          title: String(task.title ?? ""),
          agent: String(task.agent ?? ""),
          description: text(task.description),
          alsoAgents: list(task.alsoAgents),
          dependsOn: list(task.dependsOn),
          prompts: list(task.prompts),
          instructions: text(task.instructions),
          scope: text(task.scope),
          allowedPaths: list(task.allowedPaths),
          acceptance: text(task.acceptance),
          milestone: text(task.milestone),
          estimateDays: task.estimateDays === null ? null : typeof task.estimateDays === "number" ? task.estimateDays : undefined,
          tags: list(task.tags),
        },
        mode,
      ),
    );
  });
  route("POST", "/api/projects/:key/tasks/:task/remove", async (ctx, [key, task]) => {
    send(ctx.res, 200, await manager.removeTask(key!, decodeURIComponent(task!)));
  });
  route("POST", "/api/projects/:key/prompts", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    const prompt = body.prompt as Record<string, unknown> | undefined;
    if (!prompt || typeof prompt !== "object") throw new HttpError(400, '"prompt" is required.');
    const mode = body.mode === "update" ? "update" : "create";
    send(
      ctx.res,
      200,
      await manager.savePrompt(
        key!,
        { id: String(prompt.id ?? ""), title: typeof prompt.title === "string" ? prompt.title : undefined, body: String(prompt.body ?? "") },
        mode,
      ),
    );
  });
  route("POST", "/api/projects/:key/prompts/:prompt/remove", async (ctx, [key, prompt]) => {
    send(ctx.res, 200, await manager.removePrompt(key!, decodeURIComponent(prompt!)));
  });
  route("GET", "/api/projects/:key", (ctx, [key]) => send(ctx.res, 200, manager.detail(key!)));
  route("DELETE", "/api/projects/:key", async (ctx, [key]) => {
    await manager.removeProject(key!);
    send(ctx.res, 200, { ok: true });
  });
  route("POST", "/api/projects/:key/reload", async (ctx, [key]) => {
    await manager.reload(key!);
    send(ctx.res, 200, { ok: true });
  });
  route("POST", "/api/projects/:key/events", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    send(ctx.res, 201, await manager.addEvent(key!, body, "ui"));
  });
  route("POST", "/api/projects/:key/paste", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    send(ctx.res, 200, await manager.paste(key!, String(body.text ?? "")));
  });
  route("GET", "/api/projects/:key/tasks/:task/prompt", (ctx, [key, task]) =>
    send(ctx.res, 200, { text: manager.taskPrompt(key!, decodeURIComponent(task!), ctx.url.searchParams.get("agent") ?? undefined) }),
  );
  route("GET", "/api/projects/:key/agents/:agent/bootstrap", (ctx, [key, agent]) =>
    send(ctx.res, 200, { text: manager.bootstrapPrompt(key!, decodeURIComponent(agent!)) }),
  );
  route("POST", "/api/projects/:key/agents", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    const agent = body.agent as Record<string, unknown> | undefined;
    if (!agent || typeof agent !== "object" || typeof agent.id !== "string" || typeof agent.name !== "string") {
      throw new HttpError(400, '"agent" with "id" and "name" is required.');
    }
    const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : undefined);
    const text = (v: unknown) => (typeof v === "string" ? v : undefined);
    const isNew = !manager.context(key!).project.agents.some((a) => a.id === agent.id);
    const saved = await manager.saveAgent(key!, {
        agent: {
          id: agent.id,
          name: agent.name,
          tool: text(agent.tool),
          role: text(agent.role),
          color: text(agent.color),
          capabilities: list(agent.capabilities),
          maxParallel: typeof agent.maxParallel === "number" ? agent.maxParallel : undefined,
          bootstrapPrompts: list(agent.bootstrapPrompts),
          quickPrompts: list(agent.quickPrompts),
        },
        helpsWith: list(body.helpsWith),
    });
    // A chat just added starts the way the person set new chats to start, when they did.
    if (isNew && options.runs && runs().store.templateFor(key!)) await runs().startNewChat(key!, agent.id, text(agent.tool));
    send(ctx.res, 200, saved);
  });
  route("POST", "/api/projects/:key/agents/:agent/remove", async (ctx, [key, agent]) => {
    const body = await readJson(ctx.req);
    const reassignTo = typeof body.reassignTo === "string" && body.reassignTo ? body.reassignTo : undefined;
    send(ctx.res, 200, await manager.removeAgent(key!, decodeURIComponent(agent!), reassignTo));
  });
  route("GET", "/api/projects/:key/prompts/:prompt", (ctx, [key, prompt]) =>
    send(ctx.res, 200, { text: manager.libraryPrompt(key!, decodeURIComponent(prompt!)) }),
  );
  route("GET", "/api/projects/:key/next", (ctx, [key]) => {
    const agent = ctx.url.searchParams.get("agent");
    if (!agent) throw new HttpError(400, '"agent" query parameter is required.');
    send(ctx.res, 200, manager.next(key!, agent));
  });
  route("GET", "/api/projects/:key/export", (ctx, [key]) => {
    const { fileName, text } = manager.exportText(key!, ctx.url.searchParams.get("state") === "1");
    send(ctx.res, 200, text, {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${fileName.replace(/[^\w.-]/g, "_")}"`,
    });
  });
  route("POST", "/api/projects/:key/export", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    if (typeof body.filePath !== "string" || !body.filePath) throw new HttpError(400, '"filePath" is required.');
    send(ctx.res, 200, { filePath: await manager.exportTo(key!, body.filePath, body.includeState !== false) });
  });
  route("POST", "/api/report", async (ctx) => {
    const body = await readJson(ctx.req);
    const parsed = ReportSchema.safeParse(body);
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join(".") || "report"}: ${i.message}`).join("; "));
    }
    send(ctx.res, 201, { ok: true, ...(await manager.recordReport(parsed.data, "http")) });
  }, "chat");
  route("GET", "/api/stream", (ctx) => stream(ctx, manager, options.runs, options.supervisor, options.chatActions));

  // ---- agent runners ----
  const runs = (): RunManager => {
    if (!options.runs) throw new HttpError(404, "Agent runners are not available in this server.");
    return options.runs;
  };
  const opens = (ctx: Ctx, key: string | undefined): boolean => {
    const given = ctx.req.headers["x-aitrack-token"];
    return Boolean(key) && tokenMatches(key!, typeof given === "string" ? given : undefined);
  };
  const control = (ctx: Ctx): void => {
    if (!opens(ctx, options.controlToken)) {
      throw new HttpError(401, "The tracker answers only to the app's control token. Open the tracker from the desktop app or from the link printed by `aitrack serve` (a new one each time it starts).");
    }
  };
  /** Looking at the app: without the key nothing is told, not even to a program of this user (reports from before the key are only taken). */
  const keyed = async (ctx: Ctx): Promise<void> => {
    if (!chats || typeof ctx.req.headers["x-aitrack-proof"] !== "string") throw new HttpError(401, "This has to show the chats' key: ask with the program \"tell\" in the tracker's data folder.");
    await chat(ctx);
  };
  /** Reports and hooks: who shows the chats' key, the control token, or a program of this user from before there was a key. */
  const chat = async (ctx: Ctx): Promise<void> => {
    const proof = ctx.req.headers["x-aitrack-proof"];
    if (chats && typeof proof === "string") {
      const answer = chats.take(ctx.req.socket, proof, ctx.req.method ?? "", ctx.req.url ?? "", await readBody(ctx.req));
      if (!answer) throw new HttpError(401, "This is not a proof of the chats' key.");
      proofs.set(ctx.res, answer);
      return;
    }
    if (opens(ctx, options.controlToken)) return;
    const { remoteAddress, remotePort, localAddress, localPort } = ctx.req.socket;
    if (options.ownCaller && (await options.ownCaller({ remoteAddress, remotePort, localAddress, localPort })) && !ctx.req.socket.destroyed) return;
    throw new HttpError(401, "Reports and hooks have to show the chats' key: send them with the program \"tell\" in the tracker's data folder.");
  };
  const generator = () => {
    if (!options.generator) throw new HttpError(404, "Not available.");
    return options.generator;
  };
  const authoringInput = (v: unknown): AuthoringInput => {
    const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
    const str = (x: unknown) => (typeof x === "string" ? x : "");
    const chats = Array.isArray(o.chats)
      ? (o.chats as Array<Record<string, unknown>>).slice(0, 30).map((c) => ({
          id: str(c.id),
          name: str(c.name),
          tool: str(c.tool) || undefined,
          role: str(c.role) || undefined,
        }))
      : [];
    const previous =
      o.previous && typeof o.previous === "object"
        ? {
            text: str((o.previous as Record<string, unknown>).text).slice(0, 300_000),
            errors: Array.isArray((o.previous as Record<string, unknown>).errors)
              ? ((o.previous as Record<string, unknown>).errors as unknown[]).slice(0, 40).map(String)
              : [],
          }
        : undefined;
    return {
      projectId: str(o.projectId),
      projectName: str(o.projectName),
      language: o.language === "en" || o.language === "tr" ? o.language : undefined,
      chats,
      plan: str(o.plan).slice(0, 200_000),
      canReadRepository: o.canReadRepository === true,
      previous,
      // The AI sets up the team, with the CLIs on this computer.
      ...(o.team && typeof o.team === "object"
        ? {
            team: {
              tools: (Array.isArray((o.team as Record<string, unknown>).tools) ? ((o.team as Record<string, unknown>).tools as unknown[]) : [])
                .map(str)
                .filter((x) => /^[a-z]{2,20}$/.test(x))
                .slice(0, 10),
              ...(typeof (o.team as Record<string, unknown>).max === "number" && { max: (o.team as Record<string, unknown>).max as number }),
            },
          }
        : {}),
    };
  };
  // The prompt to give another AI by hand, and the check of what it answered.
  route("POST", "/api/authoring/prompt", async (ctx) => {
    const body = await readJson(ctx.req);
    send(ctx.res, 200, { text: authoringPrompt(authoringInput(body.input)) });
  });
  route("POST", "/api/authoring/check", async (ctx) => {
    const body = await readJson(ctx.req);
    const input = authoringInput(body.input);
    const res = readGeneratedProject(String(body.answer ?? ""), {
      projectId: input.projectId,
      projectName: input.projectName,
      language: input.language,
    });
    const p = res.project;
    send(ctx.res, 200, {
      text: res.text,
      errors: res.issues.filter((i) => i.level === "error").map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)),
      warnings: res.issues.filter((i) => i.level === "warning").map((i) => i.message),
      summary: p
        ? {
            chats: p.agents.map((a) => ({ id: a.id, name: a.name, tool: a.tool ?? null, role: a.role ?? null })),
            tasks: p.tasks.map((t) => ({
              id: t.id,
              title: t.title,
              agent: t.agent,
              dependsOn: t.dependsOn,
              ...(t.estimateDays !== undefined && { estimateDays: t.estimateDays }),
              ...(t.tags.some((g) => g.startsWith("suggestion:")) && { suggestion: true }),
            })),
            prompts: Object.keys(p.prompts).length,
            milestones: p.milestones.map((m) => m.name),
          }
        : null,
      suggestions: res.suggestions,
      architecture: res.architecture,
    });
  });
  route("POST", "/api/authoring/generate", async (ctx) => {
    const body = await readJson(ctx.req);
    const provider = String(body.provider ?? "") as GeneratorProvider;
    if (!GENERATOR_PROVIDERS.includes(provider)) throw new HttpError(400, `Unknown CLI "${provider}".`);
    if (typeof body.cwd !== "string" || !body.cwd) throw new HttpError(400, '"cwd" is required.');
    send(
      ctx.res,
      201,
      await generator().start({
        provider,
        model: typeof body.model === "string" ? body.model : undefined,
        effort: typeof body.effort === "string" ? body.effort : undefined,
        binary: typeof body.binary === "string" && body.binary ? body.binary : undefined,
        cwd: body.cwd,
        own: options.runs?.ownManagerOf(body.cwd),
        input: authoringInput(body.input),
      }),
    );
  });
  route("GET", "/api/authoring/generate/:id", (ctx, [id]) => send(ctx.res, 200, generator().get(decodeURIComponent(id!))));
  route("POST", "/api/authoring/generate/:id/stop", async (ctx, [id]) => {
    send(ctx.res, 200, generator().stop(decodeURIComponent(id!)));
  });
  // What is in a folder the wizard is about to use.
  route("POST", "/api/folder", async (ctx) => {
    const body = await readJson(ctx.req);
    send(ctx.res, 200, inspectFolder(String(body.dir ?? "")));
  });
  // Whether the caller's key is this tracker's.
  route("GET", "/api/control", (ctx) => send(ctx.res, 200, { ok: true }));
  route("GET", "/api/providers", async (ctx) => {
    const found = await detectProviders(ctx.url.searchParams.get("refresh") === "1");
    // Claude's aliases say what they open now, and the versions seen on this computer can be picked.
    send(ctx.res, 200, { providers: found.map((p) => (p.id === "claude" && options.runs ? { ...p, models: options.runs.claudeModels(p.models) } : p)) });
  });
  route("GET", "/api/projects/:key/runners", (ctx, [key]) =>
    send(ctx.res, 200, { ...runs().state(key!), ...(options.supervisor && { manager: options.supervisor.state(key!) }) }),
  );
  const supervisor = (): Supervisor => {
    if (!options.supervisor) throw new HttpError(404, "The manager is not available in this server.");
    return options.supervisor;
  };
  route("POST", "/api/projects/:key/manager", async (ctx, [key]) => {
    const before = runs().store.project(key!).manager;
    const state = await supervisor().setSettings(key!, await readJson(ctx.req));
    const after = state.settings;
    const flag = (name: string, a: boolean, b: boolean) => (a !== b ? `${name} ${b ? "on" : "off"}` : "");
    supervisor().personChanged(key!, [
      (before.review !== false) !== (after.review !== false) ? `finished work reviewed by ${after.review === false ? "the person" : "the manager"}` : "",
      flag("approving finished tasks", before.approveDone, after.approveDone),
      flag("full automation", before.fullAuto, after.fullAuto),
      flag("merging green PRs", before.mergeGreen, after.mergeGreen),
      flag("full authority", before.fullAuthority, after.fullAuthority),
      flag("continuing stopped tasks", before.resumeStopped, after.resumeStopped),
      (before.chats ?? "asked") !== (after.chats ?? "asked") ? `adding and removing chats: ${CHATS_SHOWN[after.chats ?? "asked"]}` : "",
    ]);
    send(ctx.res, 200, state);
  });
  // A CLI waits for its usage limit: go on now (the person knows it is over).
  route("POST", "/api/projects/:key/limits/retry", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    if (typeof body.agent !== "string") throw new HttpError(400, '"agent" is required.');
    await runs().retryLimit(key!, body.agent);
    send(ctx.res, 200, runs().state(key!));
  });
  // The person writes to the manager: it looks at once with the message and answers.
  route("POST", "/api/projects/:key/manager/message", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    send(ctx.res, 202, await supervisor().message(key!, typeof body.text === "string" ? body.text : "", { strong: true, images: ids(body.images) }));
  });
  // Change a message that waits, or that it is reading (the look starts over with the new text).
  route("POST", "/api/projects/:key/manager/message/edit", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    send(ctx.res, 202, await supervisor().editMessage(key!, String(body.id ?? ""), typeof body.text === "string" ? body.text : "", { strong: true, images: ids(body.images) }));
  });
  // Take back a message it has not read yet.
  route("POST", "/api/projects/:key/manager/message/unsend", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    send(ctx.res, 200, supervisor().unsend(key!, String(body.id ?? "")));
  });
  // An image for a message: its bytes as the body. Read back at the address below.
  route("POST", "/api/projects/:key/manager/images", async (ctx, [key]) => {
    if (!/^(image\/|application\/octet-stream)/i.test(String(ctx.req.headers["content-type"] ?? ""))) throw new HttpError(415, "Send the image itself as the body.");
    send(ctx.res, 201, await supervisor().addImage(key!, await readBytes(ctx.req, MAX_IMAGE_BYTES)));
  });
  route("GET", "/api/projects/:key/manager/images/:id", async (ctx, [key, id]) => {
    const image = supervisor().image(key!, decodeURIComponent(id!));
    await sendFile(ctx, image.path, { "content-type": image.type, "cache-control": "private, max-age=86400" });
  });
  // "Have the manager check" a task that may be finished or stuck while its status says otherwise.
  route("POST", "/api/projects/:key/manager/check", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    const task = typeof body.task === "string" ? body.task.trim() : "";
    if (!task) throw new HttpError(400, '"task" is required.');
    send(ctx.res, 202, await supervisor().check(key!, task));
  });
  // Stops the manager's look going on (while it thinks); then "leave" things as they are, look "again", or "answer" what the person wrote.
  route("POST", "/api/projects/:key/manager/stop", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    const then = body.then === undefined ? "leave" : body.then;
    if (then !== "leave" && then !== "again" && then !== "answer") throw new HttpError(400, '"then" is "leave", "again" or "answer".');
    send(ctx.res, 202, supervisor().stopLook(key!, then));
  });
  // "Optimize for tokens and speed": saving mode on, and the manager goes over the whole project once.
  route("POST", "/api/projects/:key/manager/optimize", async (ctx, [key]) => {
    send(ctx.res, 202, await supervisor().optimize(key!));
  });
  // The person looked over what the manager approved (some tasks, or all of them).
  route("POST", "/api/projects/:key/manager/approvals/seen", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    const tasks = Array.isArray(body.tasks) ? body.tasks.filter((t: unknown): t is string => typeof t === "string").slice(0, 200) : undefined;
    send(ctx.res, 200, supervisor().markSeen(key!, tasks));
  });
  // What the manager keeps across its looks: the person adds a rule, or removes what no longer holds.
  route("POST", "/api/projects/:key/manager/notes", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    send(ctx.res, 200, supervisor().addNote(key!, typeof body.text === "string" ? body.text.slice(0, 2000) : "", typeof body.here === "boolean" ? body.here : undefined));
  });
  // Whose a note is: only this computer's, or the project's on all computers of the person.
  route("POST", "/api/projects/:key/manager/notes/place", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    if (typeof body.text !== "string" || typeof body.here !== "boolean") throw new HttpError(400, '"text" and "here" are required.');
    send(ctx.res, 200, supervisor().placeNote(key!, body.text, body.here));
  });
  route("POST", "/api/projects/:key/manager/notes/remove", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    const texts = body.all === true ? "all" : Array.isArray(body.texts) ? body.texts.filter((x: unknown): x is string => typeof x === "string") : null;
    if (!texts) throw new HttpError(400, '"texts" or "all" is required.');
    send(ctx.res, 200, supervisor().removeNotes(key!, texts));
  });
  route("POST", "/api/projects/:key/manager/run", async (ctx, [key]) => {
    const run = supervisor().run(key!, "manual");
    // The answer comes back when the run has started; it is followed on the stream.
    await Promise.race([run, new Promise((r) => setTimeout(r, 300))]);
    send(ctx.res, 202, supervisor().state(key!));
    void run.catch(() => undefined);
  });
  // Work chats left for later: add to the plan, ignore, or fold in with an AI CLI.
  route("POST", "/api/projects/:key/proposals/add", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    const { project, board } = manager.context(key!);
    const proposal = board.proposals.find((p) => p.id === body.id && p.state === "open");
    if (!proposal) throw new HttpError(409, "That proposed task is no longer open.");
    const task = taskFromProposal(project, proposal, typeof body.agent === "string" ? body.agent : undefined);
    const result = await applyPlan(manager, key!, { tasks: [task], links: [], ignore: [] });
    if (!result.created.length) throw new HttpError(400, result.errors.join("; ") || "The task could not be added.");
    send(ctx.res, 201, result);
  });
  route("POST", "/api/projects/:key/proposals/state", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    const state = body.state;
    if (state !== "ignored" && state !== "open") throw new HttpError(400, '"state" must be ignored or open.');
    const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === "string").slice(0, 50) : [];
    send(ctx.res, 201, await manager.setProposalStates(key!, ids.map((id) => ({ id, state }))));
  });
  route("POST", "/api/projects/:key/proposals/integrate", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    const provider = String(body.provider ?? "") as GeneratorProvider;
    if (!GENERATOR_PROVIDERS.includes(provider)) throw new HttpError(400, `Unknown CLI "${provider}".`);
    const { project, board, filePath } = manager.context(key!);
    if (!board.proposals.some((p) => p.state === "open") && !openNotes(board).length) throw new HttpError(409, "There is nothing to add to the plan.");
    send(
      ctx.res,
      201,
      await generator().startPrompt({
        provider,
        model: typeof body.model === "string" ? body.model : undefined,
        effort: typeof body.effort === "string" ? body.effort : undefined,
        binary: typeof body.binary === "string" && body.binary ? body.binary : undefined,
        cwd: planFolder(filePath),
        ...asManager(key!),
        prompt: integrationPrompt(project, board),
      }),
    );
  });
  route("POST", "/api/projects/:key/proposals/preview", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    let plan: IntegrationPlan;
    try {
      plan = parsePlan(String(body.answer ?? ""));
    } catch (e) {
      throw new HttpError(422, (e as Error).message);
    }
    const { project, board } = manager.context(key!);
    send(ctx.res, 200, checkPlan(project, board, plan));
  });
  route("POST", "/api/projects/:key/proposals/apply", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    let plan: IntegrationPlan;
    try {
      plan = parsePlan(JSON.stringify(body.plan ?? {}));
    } catch (e) {
      throw new HttpError(422, (e as Error).message);
    }
    send(ctx.res, 201, await applyPlan(manager, key!, plan));
  });
  // Creates the project's code folder (settings.repoPath) as an empty git repository.
  route("POST", "/api/projects/:key/code-folder", async (ctx, [key]) => {
    send(ctx.res, 200, await runs().createCodeFolder(key!));
  });
  route("POST", "/api/projects/:key/runners", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    const before = runs().store.project(key!);
    const saved = await runs().saveProject(key!, {
      autoDispatch: typeof body.autoDispatch === "boolean" ? body.autoDispatch : undefined,
      maxConcurrent: typeof body.maxConcurrent === "number" ? body.maxConcurrent : undefined,
      saving: typeof body.saving === "boolean" ? body.saving : undefined,
      extraDirs: typeof body.extraDirs === "string" ? body.extraDirs.slice(0, 4000) : undefined,
      closeDone: typeof body.closeDone === "boolean" ? body.closeDone : undefined,
    });
    // The manager is told what the person changed, so a rule it kept about it is not followed any more.
    options.supervisor?.personChanged(key!, [
      saved.autoDispatch !== before.autoDispatch ? `automatic dispatch ${saved.autoDispatch ? "on" : "off"}` : "",
      saved.maxConcurrent !== before.maxConcurrent ? `at once ${before.maxConcurrent} → ${saved.maxConcurrent}` : "",
      saved.saving !== (before.saving === true) ? `saving mode ${saved.saving ? "on" : "off"}` : "",
      saved.closeDone !== (before.closeDone === true) ? `closing the Terminal window of a finished task ${saved.closeDone ? "on: the tracker does it" : "off"}` : "",
    ]);
    send(ctx.res, 200, saved);
  });
  // Whether its chats run as a macOS user of their own. A route of its own: neither the manager nor a chat has it.
  route("POST", "/api/projects/:key/chats-user", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    if (typeof body.on !== "boolean") throw new HttpError(400, "Say on: true or false.");
    send(ctx.res, 200, await runs().setChatsUser(key!, body.on));
  });
  // Facts chats reported that are wrong or out of date: by their text, or all of them.
  route("POST", "/api/projects/:key/facts/remove", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    const texts = body.all === true ? "all" : Array.isArray(body.texts) ? body.texts.filter((x: unknown): x is string => typeof x === "string") : null;
    if (!texts) throw new HttpError(400, '"texts" or "all" is required.');
    send(ctx.res, 200, { facts: await runs().removeFacts(key!, texts) });
  });
  // Brings a chat's Terminal window to the front (macOS), with its tab chosen.
  route("POST", "/api/projects/:key/agents/:agent/window/show", async (ctx, [key, agent]) => {
    send(ctx.res, 200, await runs().showWindow(key!, decodeURIComponent(agent!)));
  });
  // Puts the chats' Terminal windows in order (macOS), those of all projects.
  route("POST", "/api/windows/tidy", async (ctx) => {
    if (process.platform !== "darwin") throw new HttpError(409, "Putting Terminal windows in order works on macOS only.");
    send(ctx.res, 200, await runs().tidyWindows());
  });
  // The person picks an option of the question a chat's Terminal window asks, on the app's card for it.
  route("POST", "/api/projects/:key/agents/:agent/window/answer", async (ctx, [key, agent]) => {
    const { task, issue, title, option } = await readJson(ctx.req);
    if (typeof task !== "string" || typeof title !== "string" || typeof issue !== "number" || typeof option !== "number") throw new HttpError(400, '"task", "issue", "title" and "option" are required.');
    send(ctx.res, 201, (await runs().pickOnCard(key!, decodeURIComponent(agent!), { task, issue, title }, option, "person")) ?? { answered: true });
  });
  // Ends a chat's Terminal window (its session; the conversation can be resumed).
  route("POST", "/api/projects/:key/agents/:agent/window/close", async (ctx, [key, agent]) => {
    manager.context(key!);
    send(ctx.res, 200, { closed: await runs().closeWindow(key!, decodeURIComponent(agent!), { byPerson: true }) });
  });
  // Tasks put first for automatic dispatch, in order (an empty list clears it).
  route("POST", "/api/projects/:key/first-up", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    if (!Array.isArray(body.tasks)) throw new HttpError(400, '"tasks" is required.');
    const tasks = body.tasks.filter((x: unknown): x is string => typeof x === "string").slice(0, 30);
    send(ctx.res, 200, { firstUp: await runs().setFirstUp(key!, tasks) });
  });
  // A task held back until a time ("we look at it tomorrow at 10"), or (at: null) let go.
  route("POST", "/api/projects/:key/later", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    if (typeof body.task !== "string" || !body.task) throw new HttpError(400, '"task" is required.');
    if (body.at !== null && typeof body.at !== "string") throw new HttpError(400, '"at" (a date and time, or null) is required.');
    send(ctx.res, 200, await runs().holdUntil(key!, body.task, body.at, "person", typeof body.note === "string" ? body.note : undefined));
  });
  // How new chats start: a template of run settings, for this project or for all projects (null clears it).
  route("POST", "/api/projects/:key/newchat", async (ctx, [key]) => {
    const body = await readJson(ctx.req);
    const scope = body.scope === "all" ? "all" : "project";
    if (body.runner !== null && (!body.runner || typeof body.runner !== "object")) throw new HttpError(400, '"runner" (or null) is required.');
    const before = runs().store.templateFor(key!);
    const saved = await runs().saveNewChat(key!, scope, body.runner);
    runs().terminalChosen(before, runs().store.templateFor(key!));
    send(ctx.res, 200, saved);
  });
  // A chat of a new project starts from the template for new chats, or with its CLI.
  route("POST", "/api/projects/:key/runners/:agent/start", async (ctx, [key, agent]) => {
    const body = await readJson(ctx.req);
    const before = runs().store.chat(key!, decodeURIComponent(agent!));
    const saved = await runs().startNewChat(key!, decodeURIComponent(agent!), typeof body.tool === "string" ? body.tool : undefined);
    runs().terminalChosen(before, saved);
    send(ctx.res, 200, saved ?? runs().store.chat(key!, decodeURIComponent(agent!)));
  });
  route("POST", "/api/projects/:key/runners/:agent", async (ctx, [key, agent]) => {
    const body = await readJson(ctx.req);
    const id = decodeURIComponent(agent!);
    const before = runs().store.chat(key!, id);
    const saved = await runs().saveChat(key!, id, body.runner ?? body);
    options.supervisor?.personChanged(key!, [
      saved.session !== before.session ? `${id}: ${saved.session === "perTask" ? "a new conversation for each task" : "one conversation for its tasks"}` : "",
      Boolean(saved.terminal) !== Boolean(before.terminal) ? `${id}: ${saved.terminal ? "runs in a Terminal window" : "runs in the background"}` : "",
      saved.provider !== before.provider ? `${id}: CLI ${before.provider} → ${saved.provider}` : "",
      saved.model !== before.model ? `${id}: model ${before.model ?? "default"} → ${saved.model ?? "default"}` : "",
      saved.effort !== before.effort ? `${id}: effort ${before.effort ?? "default"} → ${saved.effort ?? "default"}` : "",
      saved.access !== before.access ? `${id}: access ${before.access} → ${saved.access}` : "",
      (saved.locks ?? []).join(",") !== (before.locks ?? []).join(",") ? `${id}: locked settings ${saved.locks?.length ? saved.locks.join(", ") : "none"} (yours only)` : "",
    ]);
    runs().terminalChosen(before, saved);
    send(ctx.res, 200, saved);
  });
  route("POST", "/api/projects/:key/tasks/:task/run", async (ctx, [key, task]) => {
    const body = await readJson(ctx.req);
    const agent = typeof body.agent === "string" && body.agent ? body.agent : undefined;
    const extra = typeof body.extra === "string" ? body.extra.slice(0, 20000) : undefined;
    send(ctx.res, 201, await runs().start(key!, decodeURIComponent(task!), agent, { extra, person: "strong" }));
  });
  // To a chat on another of the person's computers: which one took it, and why the others did not.
  route("POST", "/api/projects/:key/tasks/:task/away", async (ctx, [key, task]) => {
    const body = await readJson(ctx.req);
    const id = decodeURIComponent(task!);
    if (!manager.context(key!).board.byId.has(id)) throw new HttpError(404, `Unknown task "${id}"`);
    manager.refuseElsewhere(key!, id);
    const node = options.away?.();
    if (!node) throw new HttpError(409, "This computer is not connected to your others.");
    const lead = runs().lead(key!);
    if (lead.untrusted) throw new HttpError(409, "A computer that is not trusted here manages this project now: revoke it, or trust it again with its code if it is yours.");
    if (!lead.here) throw new HttpError(409, "Another computer manages this project now: send the task from there.");
    send(ctx.res, 200, await node.sendAway(key!, id, typeof body.agent === "string" && body.agent ? body.agent : undefined));
  });
  // To a chat on another of the person's computers that asks something: an option by its place, or words.
  route("POST", "/api/projects/:key/tasks/:task/answer", async (ctx, [key, task]) => {
    const body = await readJson(ctx.req);
    const id = decodeURIComponent(task!);
    const args = parseTaskCommand("task.answer", { task: id, id: body.id, choice: body.choice, text: body.text });
    if (!args) throw new HttpError(400, "An answer names its question, and is one of its options or words.");
    const asked = runs().state(key!).asks?.[id];
    const question = asked?.answer && asked.waiting.find((w) => w.id === args.id);
    const node = options.away?.();
    const answered: Answered = !node ? "hub" : !question ? "gone" : question.strong ? "strong" : await node.answerThere(key!, asked.computer, args);
    send(ctx.res, 200, { answered });
  });
  // The person works on a task with its chat themselves (yours: true), or hands it back to the manager.
  route("POST", "/api/projects/:key/tasks/:task/person", async (ctx, [key, task]) => {
    const body = await readJson(ctx.req);
    if (typeof body.yours !== "boolean") throw new HttpError(400, '"yours" (true or false) is required.');
    send(ctx.res, 200, await runs().setWithPerson(key!, decodeURIComponent(task!), body.yours));
  });
  route("POST", "/api/projects/:key/agents/:agent/reply", async (ctx, [key, agent]) => {
    const body = await readJson(ctx.req);
    const task = typeof body.task === "string" && body.task ? body.task : undefined;
    // The person writes to the chat: its task is theirs until they hand it back.
    send(ctx.res, 201, await runs().reply(key!, decodeURIComponent(agent!), String(body.text ?? ""), task, { person: "strong" }));
  });
  route("POST", "/api/projects/:key/runs/stop", async (ctx, [key]) => {
    send(ctx.res, 200, await runs().stopAll(key!));
  });
  route("POST", "/api/runs/:id/stop", async (ctx, [id]) => {
    send(ctx.res, 200, runs().stop(decodeURIComponent(id!)) ?? { stopped: true });
  });
  // --- the cloud hub ---------------------------------------------------------------------------------
  const cloud = (): CloudAdmin => {
    if (!options.cloud) throw new HttpError(404, "Not available.");
    return options.cloud;
  };
  const words = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  route("GET", "/api/cloud", async (ctx) => send(ctx.res, 200, await cloud().view()));
  route("POST", "/api/cloud/connect", async (ctx) => {
    const admin = cloud();
    const b = await readJson(ctx.req);
    if (!words(b.hub, 500) || !words(b.name, 80)) throw new HttpError(400, "Give the hub's address and a name for this computer.");
    send(ctx.res, 200, await admin.connect({ hub: words(b.hub, 500), name: words(b.name, 80), hubId: words(b.hubId, 253), setupCode: words(b.setupCode, 100) }));
  });
  // The person's computers, how they are doing and what their chats work on; without a hub only this one.
  route("GET", "/api/computers", async (ctx) => {
    if (!options.vitals) throw new HttpError(404, "Not available.");
    const mine = await options.vitals();
    const view: ComputersView = options.cloud ? await options.cloud.computers(mine) : { computers: [{ name: hostname(), me: true, vitals: mine, at: Date.now(), now: true }], cloud: false, connected: false };
    const tasks = manager
      .list()
      .filter((p) => p.ok)
      .flatMap((p) => manager.context(p.key).board.tasks.filter((v) => v.status === "dispatched" || v.status === "in_progress").map((v) => ({ computer: v.runtime.computer, project: p.name, task: v.task.id, title: v.task.title })));
    // By the boards here: the hub is told of no task for this, and one of a project that is not here is only counted.
    const of = (c: ComputerView) => tasks.filter((x) => (c.me ? x.computer === undefined : x.computer === c.kid)).map(({ computer: _c, ...x }) => x);
    send(ctx.res, 200, { ...view, computers: view.computers.map((c) => ({ ...c, tasks: of(c), ...(c.me && options.runs && { atOnce: options.runs.store.atOnce ?? null }) })) });
  });
  // How many chats may work on this computer at once, over all projects (null: only each project's own number counts).
  route("POST", "/api/computers/at-once", async (ctx) => {
    const { atOnce } = await readJson(ctx.req);
    if (atOnce !== null && typeof atOnce !== "number") throw new HttpError(400, '"atOnce" (a number, or null) is required.');
    await runs().setAtOnce(atOnce);
    send(ctx.res, 200, { atOnce: runs().store.atOnce ?? null });
  });
  // Changes to the shared plan that did not go together with another computer's.
  const shared = async <T>(work: (plans: Pick<CloudNode, "planQuestions" | "planDecide" | "planJoin">) => Promise<T>): Promise<T> => {
    const plans = options.plans?.();
    if (!plans) throw new HttpError(404, "Not available.");
    return work(plans).catch((e: unknown) => {
      throw e instanceof EditError ? new HttpError(e.code === "not_found" ? 404 : 409, e.message) : e;
    });
  };
  route("GET", "/api/projects/:key/plan-changes", async (ctx, [key]) => {
    manager.context(key!);
    send(ctx.res, 200, { changes: await shared((p) => p.planQuestions(key!)) });
  });
  route("POST", "/api/projects/:key/plan-changes/join", async (ctx, [key]) => {
    manager.context(key!);
    await shared((p) => p.planJoin(key!));
    send(ctx.res, 200, { ok: true });
  });
  route("POST", "/api/projects/:key/plan-changes/:change", async (ctx, [key, change]) => {
    manager.context(key!);
    const { take } = await readJson(ctx.req);
    if (take !== "mine" && take !== "theirs" && take !== "both") throw new HttpError(400, '"take" must be mine, theirs or both.');
    await shared((p) => p.planDecide(key!, change!, take));
    send(ctx.res, 200, { changes: await shared((p) => p.planQuestions(key!)) });
  });
  // Projects that are on the hub and not here: the person picks one and shows its code folder.
  route("GET", "/api/cloud/projects", async (ctx) => send(ctx.res, 200, { projects: await cloud().elsewhere() }));
  route("POST", "/api/cloud/projects/open", async (ctx) => {
    const admin = cloud();
    const b = await readJson(ctx.req);
    const folder = inspectFolder(words(b.folder, 4000));
    if (!folder.isDir) throw new HttpError(400, "Choose the project's code folder: a folder that is on this computer.");
    const id = words(b.id, 64);
    const opened = await admin.openHere(id, folder.path, (file) => manager.addProject(file));
    await options.chatActions?.opened(id, opened.key);
    send(ctx.res, 201, opened);
  });
  route("POST", "/api/cloud/projects/remove", async (ctx) => {
    const admin = cloud();
    const b = await readJson(ctx.req);
    const id = words(b.id, 64);
    await admin.removeElsewhere(id);
    await options.chatActions?.allow({ hub: id }, false);
    send(ctx.res, 200, { ok: true });
  });
  route("POST", "/api/cloud/new-key", async (ctx) => send(ctx.res, 200, await cloud().newKey()));
  // "strong" and "computer" are the person's word about the device; anything but true is a no.
  route("POST", "/api/cloud/approve", async (ctx) => {
    const admin = cloud();
    const b = await readJson(ctx.req);
    send(ctx.res, 200, await admin.approve(words(b.code, 60), b.strong === true, b.computer === true));
  });
  route("POST", "/api/cloud/trust", async (ctx) => {
    const admin = cloud();
    const b = await readJson(ctx.req);
    send(ctx.res, 200, await admin.trustActive(words(b.code, 60), b.strong === true, b.computer === true));
  });
  route("POST", "/api/cloud/untrust", async (ctx) => {
    const admin = cloud();
    const b = await readJson(ctx.req);
    send(ctx.res, 200, { trusted: false, had: await admin.untrust(words(b.kid, 60)) });
  });
  route("POST", "/api/cloud/revoke", async (ctx) => {
    const admin = cloud();
    const b = await readJson(ctx.req);
    send(ctx.res, 200, await admin.revoke(words(b.kid, 60)));
  });
  route("POST", "/api/cloud/settings", async (ctx) => {
    const admin = cloud();
    const b = await readJson(ctx.req);
    await admin.change({ ...(typeof b.enabled === "boolean" && { enabled: b.enabled }), ...(b.lead !== undefined && { lead: b.lead as "first" | "backup" | "never" }), ...(typeof b.main === "boolean" && { main: b.main }), ...(b.access !== undefined && { access: b.access as AccessLevel }) });
    send(ctx.res, 200, await admin.view());
  });

  route("GET", "/api/runs/active", (ctx) => send(ctx.res, 200, { count: options.runs?.activeTotal() ?? 0 }));
  route("GET", "/api/runs/:id/log", (ctx, [id]) =>
    send(ctx.res, 200, runs().log(decodeURIComponent(id!), Number(ctx.url.searchParams.get("after") ?? 0) || 0)),
  );
  /** Who sends a hook: in the address; in a header from hooks of before the chats' key. */
  const sender = (ctx: Ctx, name: "chat" | "project" | "run"): string | undefined => {
    const header = ctx.req.headers[`x-aitrack-${name}`];
    return ctx.url.searchParams.get(name)?.trim() || (typeof header === "string" ? header.trim() : "") || undefined;
  };
  // Hooks from sessions opened by hand. They only move a task's status, like a report does.
  route("POST", "/api/hook", async (ctx) => {
    const body = await readJson(ctx.req);
    const signal = normalizeHook(body, {
      tool: ctx.url.searchParams.get("tool") ?? undefined,
      chat: sender(ctx, "chat"),
      project: sender(ctx, "project"),
      runId: sender(ctx, "run"),
    });
    if (!signal || !options.runs) {
      send(ctx.res, 200, { handled: false, detail: "Ignored." });
      return;
    }
    send(ctx.res, 200, await options.runs.hook(signal));
  }, "chat");

  // Claude Code is about to ask for a permission in a Terminal window the tracker opened: the answer
  // under the manager's full authority, or nothing (the prompt shows as usual).
  route("POST", "/api/hook/permission", async (ctx) => {
    const body = await readJson(ctx.req);
    const ask = readPermissionAsk(body, { chat: sender(ctx, "chat"), project: sender(ctx, "project") });
    send(ctx.res, 200, ask && options.runs ? await options.runs.permission(ask) : {});
  }, "chat");

  // A chat looks at the app itself, to find out why something does not work. It changes nothing.
  route("POST", "/api/look", async (ctx) => {
    const body = await readJson(ctx.req);
    const project = typeof body.project === "string" && body.project.trim() ? body.project.trim() : undefined;
    const check = body.check === true;
    if (!options.look) throw new HttpError(404, "Not available.");
    if (body.computer === undefined) return send(ctx.res, 200, await options.look({ project, check }));
    if (check && !project) throw new HttpError(400, "Name the project to check: --project <id>.");
    send(ctx.res, 200, await there().askApp(words(body.computer, 200), project, "app.look", project ? { ...(check && { check }) } : { all: true }));
  }, "key");
  /** The person's other computers, over the hub. */
  const there = () => {
    const node = options.away?.();
    if (!node) throw new HttpError(409, "This computer is not connected to a hub, and reaches the others only over it.");
    return node;
  };

  // What chats may do in the app: the person allows it for a project and decides what a chat prepared.
  const actions = (): ChatActions => {
    if (!options.chatActions) throw new HttpError(404, "Not available.");
    return options.chatActions;
  };
  route("GET", "/api/chat-actions", (ctx) => send(ctx.res, 200, actions().view()));
  route("POST", "/api/chat-actions/allow", async (ctx) => {
    const { key, hub, allow } = await readJson(ctx.req);
    if (typeof allow !== "boolean") throw new HttpError(400, '"allow" (true or false) is required.');
    await actions().allow(typeof key === "string" ? { key } : { hub: words(hub, 64) }, allow);
    send(ctx.res, 200, actions().view());
  });
  route("POST", "/api/chat-actions/requests/:id", async (ctx, [id]) => {
    const { approve } = await readJson(ctx.req);
    if (typeof approve !== "boolean") throw new HttpError(400, '"approve" (true or false) is required.');
    await actions().decide(id!, approve);
    send(ctx.res, 200, actions().view());
  });
  // A chat does something, or prepares it for the person. Which chat it is it has to show, not say.
  route("POST", "/api/do", async (ctx) => {
    const body = await readJson(ctx.req);
    const { key, chat } = (body.chat && typeof body.chat === "object" ? body.chat : {}) as Record<string, unknown>;
    const token = typeof key === "string" && typeof chat === "string" ? manager.chats?.token?.(key, chat) : undefined;
    const signed = ctx.req.headers["x-aitrack-chat"];
    if (!token || !tokenMatches(chatSigns(token, String(ctx.req.headers["x-aitrack-proof"])), typeof signed === "string" ? signed : undefined)) return void (await actions().stranger(body.action));
    const [caller, action] = [{ key: key as string, chat: chat as string }, String(body.action ?? "")];
    const args = (body.args && typeof body.args === "object" ? body.args : {}) as Record<string, unknown>;
    if (body.computer === undefined) return send(ctx.res, 200, await actions().do(caller, action, args));
    // Another computer decides by its own rules: what the person allowed here is neither asked nor told.
    const { project, ...rest } = args;
    const by = actions().asker(caller);
    if (project === undefined && action !== "list") throw new HttpError(400, "Name the project: --project <id>.");
    const asked = parseAppDo({ by, action, args: rest });
    if (!asked) throw new HttpError(400, "This cannot be asked of another computer.");
    send(ctx.res, 200, await there().askApp(words(body.computer, 200), project === undefined ? by.project : words(project, 200), "app.do", asked));
  }, "key");

  // Everybody on this computer can connect, and nobody may take all the room. When it is full, the oldest
  // connection that never showed a key goes, not the new one: the app's pages, their live updates and the
  // chats' hooks go on however many others hold on to theirs.
  /** Open connections, the oldest first, and whether a request with a key came over it. */
  const connections = new Map<Socket, boolean>();
  const makeRoom = (socket: Socket): void => {
    connections.set(socket, false);
    socket.once("close", () => connections.delete(socket));
    if (connections.size <= MAX_CONNECTIONS) return;
    const out = [...connections].find(([, known]) => !known)![0];
    connections.delete(out);
    out.destroy();
  };

  /**
   * Connections with an answer under way. Browsers, the hooks and the reporter ask for one thing at a time
   * on each; whoever asks for more would have a file open for every answer, so that connection ends.
   */
  const answering = new WeakSet<Socket>();

  const server = createServer((req, res) => {
    const { socket } = req;
    if (answering.has(socket)) {
      socket.destroy();
      return;
    }
    answering.add(socket);
    res.once("close", () => answering.delete(socket));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    void (async () => {
      try {
        const ctx: Ctx = { req, res, url: addressOf(req), port };
        checkRequest(ctx);
        const method = req.method ?? "GET";
        if (ctx.url.pathname.startsWith("/api/")) {
          for (const r of routes) {
            const m = r.method === method ? r.pattern.exec(ctx.url.pathname) : null;
            if (m) {
              if (r.who === "app") control(ctx);
              else if (r.who === "chat") await chat(ctx);
              else if (r.who === "key") await keyed(ctx);
              if (r.who !== "anyone" && connections.has(req.socket)) connections.set(req.socket, true);
              await r.handler(ctx, m.slice(1));
              return;
            }
          }
          throw new HttpError(404, "Not found");
        }
        if (method !== "GET" && method !== "HEAD") throw new HttpError(405, "Method not allowed");
        if (!options.uiDir) {
          send(res, 200, "AI Tracking System server is running.");
          return;
        }
        await serveStatic(ctx, options.uiDir);
      } catch (e) {
        // URIError: a name in the address with a "%" that stands for nothing.
        const status = e instanceof HttpError ? e.status : e instanceof URIError ? 400 : 500;
        if (status === 500) manager.emit("warning", e);
        if (!res.headersSent) send(res, status, { error: status === 500 ? "Internal error" : (e as Error).message });
        else res.end();
      }
    })();
  });
  server.on("connection", makeRoom);
  return server;
}
