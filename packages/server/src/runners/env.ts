import { execFile, spawn } from "node:child_process";
import { accessSync, constants, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { PROVIDER_INFO, PROVIDERS, type ModelChoice, type ProviderId } from "./providers.ts";

/**
 * Apps started from the Dock or Finder get a minimal PATH, so CLIs installed with Homebrew, npm
 * or a version manager are not found. This builds a PATH from the login shell plus the usual
 * install folders.
 */

let cachedPath: Promise<string> | null = null;

function loginShellPath(): Promise<string> {
  if (process.platform === "win32" || process.env.AITRACK_NO_LOGIN_SHELL) return Promise.resolve("");
  const shell = process.env.SHELL || (process.platform === "darwin" ? "/bin/zsh" : "/bin/sh");
  return new Promise((resolve) => {
    let out = "";
    let child;
    try {
      child = spawn(shell, ["-ilc", 'printf "__AITRACK_PATH__%s__AITRACK_END__" "$PATH"'], {
        stdio: ["ignore", "pipe", "ignore"],
        env: { ...process.env, TERM: "dumb" },
      });
    } catch {
      resolve("");
      return;
    }
    const timer = setTimeout(() => child.kill("SIGKILL"), 4000);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (c: string) => (out += c));
    const done = () => {
      clearTimeout(timer);
      const m = /__AITRACK_PATH__(.*)__AITRACK_END__/s.exec(out);
      resolve(m?.[1]?.trim() ?? "");
    };
    child.on("error", done);
    child.on("close", done);
  });
}

function nvmBins(home: string): string[] {
  const root = path.join(home, ".nvm", "versions", "node");
  try {
    return readdirSync(root)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((v) => path.join(root, v, "bin"));
  } catch {
    return [];
  }
}

function commonDirs(): string[] {
  const home = homedir();
  if (process.platform === "win32") {
    const appData = process.env.APPDATA ?? path.join(home, "AppData", "Roaming");
    const local = process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local");
    return [path.join(appData, "npm"), path.join(local, "Programs"), path.join(home, ".local", "bin")];
  }
  return [
    path.join(home, ".local", "bin"),
    path.join(home, ".claude", "local"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/home/linuxbrew/.linuxbrew/bin",
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".volta", "bin"),
    path.join(home, ".bun", "bin"),
    path.join(home, "Library", "pnpm"),
    path.join(home, ".local", "share", "pnpm"),
    path.join(home, ".yarn", "bin"),
    ...nvmBins(home),
    "/usr/bin",
    "/bin",
  ];
}

/** PATH for the agents: the app's own, the login shell's and the usual install folders. */
export function agentPath(): Promise<string> {
  cachedPath ??= loginShellPath().then((shellPath) => {
    const seen = new Set<string>();
    const parts = [...(process.env.PATH ?? "").split(path.delimiter), ...shellPath.split(path.delimiter), ...commonDirs()];
    return parts.filter((p) => p && !seen.has(p) && (seen.add(p), true)).join(path.delimiter);
  });
  return cachedPath;
}

function isExecutable(file: string): boolean {
  try {
    if (!statSync(file).isFile()) return false;
    if (process.platform === "win32") return true;
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Finds an executable on the given PATH. An absolute or relative path is checked as is. */
export function which(name: string, searchPath: string): string | null {
  if (name.includes("/") || name.includes("\\")) return isExecutable(name) ? path.resolve(name) : null;
  const exts = process.platform === "win32" ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").map((e) => e.toLowerCase()) : [""];
  for (const dir of searchPath.split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

export interface DetectedProvider {
  id: ProviderId;
  name: string;
  path: string | null;
  version: string | null;
  /** Models to offer: the CLI's own list when it has one, else aliases. */
  models: ModelChoice[];
  efforts: string[];
  /** Claude Code: whether the installed version has auto mode. */
  autoMode?: boolean;
  /** The models came from the CLI itself (for Antigravity, Codex and Cursor: the ones the signed-in account may use). */
  listed?: boolean;
}

let detectCache: { at: number; value: Promise<DetectedProvider[]> } | null = null;

function output(file: string, args: string[], envPath: string, timeout = 8000, maxBuffer = 4 * 1024 * 1024): Promise<string | null> {
  return new Promise((resolve) => {
    const child = execFile(file, args, { timeout, maxBuffer, encoding: "utf8", env: { ...process.env, PATH: envPath, NO_COLOR: "1" } }, (err, stdout) =>
      resolve(err ? null : (stdout ?? "")),
    );
    // Nothing to read: a CLI that waits for input on stdin goes on at once.
    child.stdin?.end();
  });
}

async function version(file: string, envPath: string): Promise<string | null> {
  const out = await output(file, ["--version"], envPath);
  const line = out?.split("\n").find((l) => l.trim());
  return line ? line.trim().slice(0, 80) : null;
}

/**
 * Cursor's CLI: "cursor-agent", or "agent" in newer installs. "agent" is a common name, so it
 * counts only when its help says it is Cursor's.
 */
const cursorCache = new Map<string, Promise<string | null>>();
export function cursorAgent(envPath: string): Promise<string | null> {
  const named = which("cursor-agent", envPath);
  if (named) return Promise.resolve(named);
  const hit = cursorCache.get(envPath);
  if (hit) return hit;
  const value = (async () => {
    const generic = which("agent", envPath);
    if (!generic) return null;
    const help = await output(generic, ["--help"], envPath, 8000);
    return help && /cursor/i.test(help) ? generic : null;
  })();
  cursorCache.set(envPath, value);
  return value;
}

const dshCache = new Map<string, Promise<string | null>>();

/**
 * DeepSeek Harness's `dsh` on PATH. Another program has the same short name (the distributed shell),
 * so it counts only when its help names DeepSeek.
 */
export function deepseekHarness(envPath: string): Promise<string | null> {
  const found = which("dsh", envPath);
  if (!found) return Promise.resolve(null);
  const hit = dshCache.get(`${envPath}\u0000${found}`);
  if (hit) return hit;
  const value = output(found, ["--help"], envPath, 15_000).then((help) => (help && /deepseek|harness/i.test(help) ? found : null));
  dshCache.set(`${envPath}\u0000${found}`, value);
  return value;
}

/** The program for a CLI: the path given, else its name on PATH (for Cursor, either of its names). */
export async function resolveBinary(provider: string, command: string, explicit: string | undefined, envPath: string): Promise<string | null> {
  const found = which(command, envPath);
  if (found || explicit || provider !== "cursor") return found;
  return cursorAgent(envPath);
}

/** `cursor-agent --list-models`: one model id per line, maybe with a name after it. */
export function parseCursorModels(text: string): ModelChoice[] {
  const out: ModelChoice[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, "").trim();
    const m = /^(?:[-*•]\s*)?([a-z0-9][\w.:-]*)(?:\s+(?:[-–—:]\s*)?(.+))?$/i.exec(line);
    if (!m || /^(available|models?|usage|tip|note)\b/i.test(line) || line.endsWith(":")) continue;
    const id = m[1]!;
    if (out.some((x) => x.id === id)) continue;
    out.push({ id, label: m[2] ? m[2].replace(/\(current\)|\(default\)/gi, "").trim() || id : id });
  }
  return out.slice(0, 60);
}

/**
 * `agy models`: every model the signed-in account may use, one per line: its id (a slug such as
 * gemini-3.8-flash-medium, or a quoted name such as "Orchestrator (Carbon)"), maybe with a name after
 * it. A JSON list (of strings, or of objects with an id/slug and a name) is read too.
 */
export function parseAgyModels(text: string): ModelChoice[] {
  const trimmed = text.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const data = JSON.parse(trimmed) as unknown;
      const list = Array.isArray(data) ? data : ((data as { models?: unknown[] }).models ?? []);
      return list
        .map((m) => {
          if (typeof m === "string") return { id: m, label: m };
          const o = (m ?? {}) as Record<string, unknown>;
          const id = String(o.slug ?? o.id ?? o.model ?? o.name ?? "");
          return { id, label: String(o.display_name ?? o.displayName ?? o.label ?? o.name ?? id) };
        })
        .filter((m) => m.id)
        .slice(0, 80);
    } catch {
      // Not JSON after all: read it as lines.
    }
  }
  const out: ModelChoice[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, "").replace(/^[-*•>\s]+/, "").trim();
    if (!line || line.endsWith(":") || /^(available|models?|id|slug|name|usage|tip|note|run |you |your )\b/i.test(line) || /^[-=─━│|+ ]+$/.test(line)) continue;
    const named = /^"?([A-Z][\w .-]*\([\w .-]+\))"?(?:\s{2,}|\s+[-–—:|]\s+|$)(.*)$/.exec(line);
    const slug = /^([a-z0-9][\w.:-]*)(?:\s+(?:[-–—:|]\s*)?(.+))?$/.exec(line);
    const id = named?.[1] ?? slug?.[1];
    if (!id || out.some((x) => x.id === id)) continue;
    const rest = (named ? named[2] : slug?.[2])?.replace(/\((?:current|default|selected)\)|\*/gi, "").trim();
    out.push({ id, label: rest || id });
  }
  return out.slice(0, 80);
}

/** Whether `claude --help` lists "auto" among the permission modes. */
export function helpHasAutoMode(help: string): boolean {
  return /--permission-mode[^(]{0,200}\(choices:[^)]*["'`]auto["'`]/.test(help);
}

const helpCache = new Map<string, { at: number; value: Promise<string> }>();

/** Forgets what was found out about the CLIs' options (after an update of the CLI, and in tests). */
export function clearAutoModeCache(): void {
  helpCache.clear();
}

/** `claude --help` of this binary, or another help ("" when it cannot be read). Cached for ten minutes per binary. */
function claudeHelp(file: string, envPath: string, args = ["--help"], through: string[] = []): Promise<string> {
  const key = [...through, file, ...args].join("\0");
  const hit = helpCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.value;
  const [program, ...rest] = [...through, file, ...args];
  const value = output(program!, rest, envPath, 10_000).then((out) => out ?? "");
  helpCache.set(key, { at: Date.now(), value });
  return value;
}

/** Whether this Claude Code binary has auto mode. "through": what starts it, for the chats' own user. */
export async function claudeHasAutoMode(file: string, envPath: string, through?: string[]): Promise<boolean> {
  return helpHasAutoMode(await claudeHelp(file, envPath, undefined, through));
}

/** Whether this Codex takes a permission profile, which can name single files; an older one would pass over it silently. */
export async function codexHasProfiles(file: string, envPath: string, through?: string[]): Promise<boolean> {
  return (await claudeHelp(file, envPath, ["sandbox", "--help"], through)).includes("--permission-profile");
}

/** Whether this Claude Code binary has an option (e.g. "--include-partial-messages"), as its help lists it. */
export async function claudeHasOption(file: string, envPath: string, option: string, through?: string[]): Promise<boolean> {
  const help = await claudeHelp(file, envPath, undefined, through);
  return new RegExp(`(^|\\s)${option.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|,|=|$)`, "m").test(help);
}

/** `codex debug models`: the model catalog with each model's effort levels. */
export function parseCodexModels(json: string): ModelChoice[] {
  try {
    const data = JSON.parse(json) as { models?: Record<string, unknown>[] };
    return (data.models ?? [])
      .filter((m) => m.visibility === "list" && typeof m.slug === "string")
      .sort((a, b) => Number(a.priority ?? 99) - Number(b.priority ?? 99))
      .map((m) => ({
        id: String(m.slug),
        label: typeof m.display_name === "string" ? m.display_name : String(m.slug),
        efforts: Array.isArray(m.supported_reasoning_levels)
          ? (m.supported_reasoning_levels as { effort?: string }[]).map((l) => String(l.effort ?? "")).filter(Boolean)
          : undefined,
        defaultEffort: typeof m.default_reasoning_level === "string" ? m.default_reasoning_level : undefined,
      }));
  } catch {
    return [];
  }
}

/** `copilot help config`: the quoted values listed under `model`. */
export function parseCopilotModels(text: string): ModelChoice[] {
  const block = /`model`:[^\n]*\n((?:[ \t]+- "[^"]+"[^\n]*\n)+)/.exec(text)?.[1];
  if (!block) return [];
  return [...block.matchAll(/"([^"]+)"/g)].map((m) => ({ id: m[1]!, label: m[1]! }));
}

async function modelsOf(id: ProviderId, file: string, envPath: string): Promise<ModelChoice[]> {
  const fallback = PROVIDER_INFO[id].models;
  if (id === "codex") {
    const out = await output(file, ["debug", "models"], envPath, 10_000);
    const list = out ? parseCodexModels(out) : [];
    return list.length ? list : fallback;
  }
  if (id === "copilot") {
    const out = await output(file, ["help", "config"], envPath, 10_000);
    const list = out ? parseCopilotModels(out) : [];
    return list.length ? [...fallback, ...list.filter((m) => m.id !== "auto")] : fallback;
  }
  if (id === "cursor") {
    const out = await output(file, ["--list-models"], envPath, 10_000);
    const list = out ? parseCursorModels(out) : [];
    return list.length ? [...fallback, ...list.filter((m) => m.id !== "auto")] : fallback;
  }
  if (id === "antigravity") {
    // The models of the signed-in account's plan (Gemini, Claude, GPT); nothing when not signed in.
    const out = await output(file, ["models"], envPath, 15_000);
    const list = out ? parseAgyModels(out) : [];
    return list.length ? list : fallback;
  }
  return fallback;
}

/** Which CLIs are installed. Cached for a minute. */
export function detectProviders(force = false): Promise<DetectedProvider[]> {
  if (!force && detectCache && Date.now() - detectCache.at < 60_000) return detectCache.value;
  const value = (async () => {
    // The tests look for none (vitest.config.ts): what is installed here would decide how they go, and it is asked for its models.
    const envPath = process.env.AITRACK_NO_PROVIDERS ? "" : await agentPath();
    return Promise.all(
      PROVIDERS.filter((id) => PROVIDER_INFO[id].bin).map(async (id) => {
        const info = PROVIDER_INFO[id];
        const found = id === "cursor" ? await cursorAgent(envPath) : id === "deepseek" ? await deepseekHarness(envPath) : which(info.bin!, envPath);
        const canRun = Boolean(found) && process.platform !== "win32";
        const [ver, models, autoMode] = await Promise.all([
          canRun ? version(found!, envPath) : Promise.resolve(null),
          canRun ? modelsOf(id, found!, envPath) : Promise.resolve(info.models),
          canRun && id === "claude" ? claudeHasAutoMode(found!, envPath) : Promise.resolve(undefined),
        ]);
        const listed = canRun && ["antigravity", "codex", "cursor"].includes(id) && models !== info.models && models.length > info.models.length;
        return { id, name: info.name, path: found, version: ver, models, efforts: info.efforts, ...(autoMode !== undefined && { autoMode }), ...(listed && { listed: true }) };
      }),
    );
  })();
  detectCache = { at: Date.now(), value };
  return value;
}
