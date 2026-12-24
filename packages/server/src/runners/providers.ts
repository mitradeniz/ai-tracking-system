import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { CLI_NAMES, type CliName } from "@aitrack/core";
import { isSessionId } from "./hooks.ts";
import { asArgument } from "./terminal.ts";
import type { GitWrites } from "../repo.ts";

/**
 * Adapters for the AI coding CLIs that can run a task without a human typing it in.
 *
 * Each adapter turns a chat's run settings into a command line, and turns the CLI's output into a
 * small set of events: the session id (so the next message continues the same conversation),
 * activity lines (commands, file edits, tool calls), assistant messages and the final result.
 *
 * The CLIs run with the user's own login. Nothing here stores or forwards credentials.
 */

export const PROVIDERS = ["codex", "claude", "copilot", "antigravity", "gemini", "cursor", "deepseek", "custom"] as const;
export type ProviderId = (typeof PROVIDERS)[number];
export type Access = "readonly" | "edit" | "full";
export type SessionMode = "keep" | "perTask";

/** Settings the person can lock against the manager, each on its own. */
export const LOCK_FIELDS = ["model", "effort", "access", "steps", "terminal", "session"] as const;
export type LockField = (typeof LOCK_FIELDS)[number];

/** The lock that covers each setting a chat has. */
export const LOCK_OF: Partial<Record<keyof ChatRunner, LockField>> = {
  model: "model",
  effort: "effort",
  access: "access",
  network: "access",
  unattended: "access",
  workCommands: "access",
  autoPermissions: "access",
  allowedTools: "steps",
  extraDirs: "steps",
  terminal: "terminal",
  terminalApp: "terminal",
  session: "session",
  sessionId: "session",
};

/** Reads locks as saved, or as the person sent them (`locked: true` locks everything, as before). */
export function readLocks(o: Record<string, unknown>, base?: LockField[]): LockField[] | undefined {
  if (Array.isArray(o.locks)) {
    const set = new Set(o.locks);
    const out = LOCK_FIELDS.filter((f) => set.has(f));
    return out.length ? out : undefined;
  }
  if (typeof o.locked === "boolean") return o.locked ? [...LOCK_FIELDS] : undefined;
  return base;
}

/** How one chat is run. Stored only on this computer, never in the project file. */
export interface ChatRunner {
  provider: ProviderId | "manual";
  /** Folder the agent works in. Empty means the project's repository. */
  workdir?: string;
  model?: string;
  /** Reasoning effort, for the CLIs that have one (Codex, Claude Code, Copilot). */
  effort?: string;
  access: Access;
  session: SessionMode;
  /** Conversation that the next message continues. Filled automatically, can be pasted by hand. */
  sessionId?: string;
  /** The CLI that conversation belongs to: another CLI cannot continue it. */
  sessionProvider?: ProviderId;
  /** Tell the agent not to wait for a plan approval; it still stops for anything risky. */
  unattended: boolean;
  /** Codex only: allow network access inside the workspace sandbox. */
  network: boolean;
  /** Claude Code and Copilot: extra tool permissions, e.g. "Bash(npm test:*)" or "shell(git:*)". */
  allowedTools?: string;
  /**
   * Claude Code with "edit files": also allow the commands work needs (read and search, make
   * folders, local git, build and test). On unless turned off.
   */
  workCommands?: boolean;
  /**
   * Claude Code with "edit files": run in Claude Code's auto mode, where a safety check approves
   * routine steps (looking around, reading system details) and blocks risky ones, instead of
   * refusing every step that is not on the allowed list. On unless turned off; used only when the
   * installed CLI has auto mode.
   */
  autoPermissions?: boolean;
  /** Claude Code: other folders the chat may use, one absolute path per line (passed with --add-dir). */
  extraDirs?: string;
  /**
   * Claude Code on macOS: open each run in a Terminal window as an interactive session instead of
   * running it in the background with `-p`. Computer use needs this: Claude Code offers it only in
   * an interactive session, asks there which apps it may control, and macOS gives the screen and
   * accessibility permissions to the terminal app. Hooks keep the board up to date.
   */
  terminal?: boolean;
  /**
   * The settings the person locked, one by one: the manager (its tune, grant, allow and fresh
   * actions, and the optimize pass) does not change them. The person still can.
   */
  locks?: LockField[];
  /** The app a Terminal run opens in (default "Terminal"; iTerm and others that open .command files work too). */
  terminalApp?: string;
  /** Extra command line arguments, appended as written (quotes are respected). */
  extraArgs?: string;
  /** Full path of the CLI when it is not found on PATH. */
  binary?: string;
  /** Custom provider: the command line. {{prompt}}, {{sessionId}} and {{workdir}} are replaced. */
  command?: string;
}

/**
 * Commands a chat that may edit files is allowed to run without asking (Claude Code, "edit files"):
 * reading and searching, making folders and moving files, local git (no push, no history rewrite),
 * building and testing. Deleting, pushing, installing system packages and network tools still ask.
 */
export const WORK_COMMANDS = [
  // read and search
  "ls", "cat", "head", "tail", "wc", "find", "grep", "rg", "sort", "uniq", "cut", "tr", "diff", "cmp", "tree",
  "pwd", "cd", "echo", "printf", "which", "file", "stat", "du", "jq", "sed", "awk", "basename", "dirname",
  "realpath", "date", "test", "true",
  // look around the computer (read only)
  "uname", "sw_vers", "sysctl", "system_profiler", "hostname", "whoami", "id", "uptime", "df", "ps",
  "docker ps", "docker info", "docker version", "docker images", "brew list", "brew info",
  // files
  "mkdir", "touch", "cp", "mv",
  // local git
  "git status", "git diff", "git log", "git show", "git branch", "git add", "git commit", "git switch",
  "git checkout", "git restore", "git worktree", "git rev-parse", "git ls-files", "git stash", "git blame", "git grep",
  "git remote", "git config --get",
  // build and test
  "node", "npm", "npx", "pnpm", "yarn", "bun", "tsc", "make", "go", "python", "python3", "pytest", "cargo",
] as const;

export const DEFAULT_RUNNER: ChatRunner = {
  provider: "manual",
  access: "edit",
  session: "keep",
  unattended: false,
  network: false,
};

export interface ModelChoice {
  id: string;
  label: string;
  /** Effort levels this model supports, when the CLI says so. */
  efforts?: string[];
  defaultEffort?: string;
  /** An alias that follows the newest version, and the version it opened last on this computer ("Opus 5.6"). */
  latest?: boolean;
  now?: string;
  /** One version, to stay on whatever comes out later. */
  pinned?: boolean;
}

export interface ProviderInfo {
  id: ProviderId;
  /** The core knows it too: the reason of a used up limit is read back by it. */
  name: CliName;
  /** Models offered when the CLI cannot list its own; aliases that follow the latest versions. */
  models: ModelChoice[];
  /** Effort levels the CLI accepts; empty when it has no such option. */
  efforts: string[];
  /** Executable looked up on PATH. */
  bin: string | null;
  /** What each access level means for this CLI, shown in the settings dialog. */
  access: Record<Access, string>;
  /** Command that continues a session in a terminal, for handing a run over to a human. */
  resumeHint: string | null;
}

export const PROVIDER_INFO: Record<ProviderId, ProviderInfo> = {
  codex: {
    id: "codex",
    name: CLI_NAMES.codex,
    bin: "codex",
    models: [],
    efforts: ["low", "medium", "high", "xhigh", "max"],
    access: {
      readonly: "-s read-only",
      edit: "-s workspace-write",
      full: "--dangerously-bypass-approvals-and-sandbox",
    },
    resumeHint: "codex resume {{sessionId}}",
  },
  claude: {
    id: "claude",
    name: CLI_NAMES.claude,
    bin: "claude",
    models: [
      { id: "fable", label: "Fable" },
      { id: "opus", label: "Opus" },
      { id: "sonnet", label: "Sonnet" },
      { id: "haiku", label: "Haiku" },
    ],
    efforts: ["low", "medium", "high", "xhigh", "max"],
    access: {
      readonly: "--permission-mode plan",
      edit: "--permission-mode acceptEdits",
      full: "--permission-mode bypassPermissions",
    },
    resumeHint: "claude --resume {{sessionId}}",
  },
  copilot: {
    id: "copilot",
    name: CLI_NAMES.copilot,
    bin: "copilot",
    models: [{ id: "auto", label: "Auto" }],
    efforts: ["none", "minimal", "low", "medium", "high", "xhigh", "max"],
    access: {
      readonly: "(no extra permissions)",
      edit: "--allow-tool write",
      full: "--allow-all-tools",
    },
    resumeHint: "copilot --resume {{sessionId}}",
  },
  antigravity: {
    id: "antigravity",
    name: CLI_NAMES.antigravity,
    // Google Antigravity's CLI (agy), which follows Gemini CLI. Its models (Gemini, Claude, GPT) are
    // the ones the signed-in account may use: `agy models` lists them (see modelsOf in env.ts).
    bin: "agy",
    models: [],
    efforts: ["low", "medium", "high", "xhigh", "max"],
    access: {
      readonly: "--mode plan",
      edit: "--mode auto",
      full: "--dangerously-skip-permissions",
    },
    resumeHint: "agy --conversation {{sessionId}}",
  },
  gemini: {
    id: "gemini",
    name: CLI_NAMES.gemini,
    bin: "gemini",
    models: [
      { id: "auto", label: "Auto" },
      { id: "pro", label: "Pro" },
      { id: "flash", label: "Flash" },
      { id: "flash-lite", label: "Flash Lite" },
    ],
    efforts: [],
    access: {
      readonly: "--approval-mode plan",
      edit: "--approval-mode auto_edit",
      full: "--approval-mode yolo",
    },
    resumeHint: "gemini --resume {{sessionId}}",
  },
  cursor: {
    id: "cursor",
    name: CLI_NAMES.cursor,
    // Installed as "cursor-agent"; newer installs also call it "agent" (see cursorAgent in env.ts).
    bin: "cursor-agent",
    models: [{ id: "auto", label: "Auto" }],
    efforts: [],
    access: {
      readonly: "--mode ask",
      edit: "--force --sandbox enabled",
      full: "--force --sandbox disabled",
    },
    resumeHint: "cursor-agent --resume={{sessionId}}",
  },
  deepseek: {
    id: "deepseek",
    name: CLI_NAMES.deepseek,
    // DeepSeek Harness (npm @deepseek-ai/dsh); its one-shot "headless" profile runs a task.
    bin: "dsh",
    models: [
      { id: "deepseek-flash", label: "DeepSeek Flash" },
      { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro" },
    ],
    efforts: ["off", "low", "high", "max"],
    access: {
      readonly: "--permission-mode read-only",
      edit: "--permission-mode workspace-write",
      full: "--permission-mode danger-full-access",
    },
    resumeHint: "dsh --profile headless --session-id {{sessionId}} \"…\"",
  },
  custom: {
    id: "custom",
    name: CLI_NAMES.custom,
    bin: null,
    models: [],
    efforts: [],
    access: { readonly: "", edit: "", full: "" },
    resumeHint: null,
  },
};

/** Splits a command line into arguments. Supports single and double quotes and backslash escapes. */
export function splitArgs(text: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;
  let has = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"' && i + 1 < text.length) cur += text[++i];
      else cur += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      has = true;
    } else if (c === "\\" && i + 1 < text.length) {
      cur += text[++i];
      has = true;
    } else if (/\s/.test(c)) {
      if (has || cur) out.push(cur);
      cur = "";
      has = false;
    } else {
      cur += c;
      has = true;
    }
  }
  if (quote) throw new Error("Unclosed quote in the command line.");
  if (has || cur) out.push(cur);
  return out;
}

/** Splits a tool permission list. Commas and new lines separate entries; spaces inside one entry are kept. */
export function splitTools(text: string | undefined): string[] {
  return (text ?? "")
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface Invocation {
  /** Executable name or path. */
  command: string;
  args: string[];
  /** Written to the process and closed; undefined closes stdin right away. */
  stdin?: string;
  /** Session id fixed before the run (Claude Code, Copilot, Gemini); Codex, Cursor and DeepSeek report their own. */
  sessionId?: string;
  /** How the output is read. */
  format: "codex" | "claude" | "gemini" | "cursor" | "dsh" | "agy" | "text";
  /** Files to write before the run (DeepSeek: the model it uses, as a settings overlay). No secrets. */
  files?: { path: string; content: string }[];
  /** Claude Code: the permission mode asked for. */
  permissionMode?: string;
  /** Claude Code in a Terminal window: the prompt goes first on the command line, nothing is read from the output. */
  interactive?: boolean;
}

export interface BuildInput {
  runner: ChatRunner;
  prompt: string;
  cwd: string;
  /** Session to continue, if any. */
  resume?: string;
  /** Fresh UUID to use when a new session starts. */
  newSessionId: string;
  /** Other folders the chat may read (and, when it may edit, write): the plan's repository. */
  addDirs?: string[];
  /** Codex and DeepSeek in a worktree: what they may write in the repository's git folder, to commit. */
  git?: GitWrites;
  /** Claude Code: the installed CLI has auto mode and it worked here (see ChatRunner.autoPermissions). */
  autoMode?: boolean;
  /**
   * Claude Code: an interactive session for a Terminal window (no `-p`, no JSON output). The prompt
   * is not in the arguments; the launcher puts it first, before the options.
   */
  interactive?: boolean;
  /** Claude Code, interactive: extra settings as a JSON string (the tracker's hooks), passed with --settings. */
  settings?: string;
  /** Images to give with the prompt (Codex); the others open them by the path in the prompt. */
  images?: string[];
}

/**
 * DeepSeek Harness takes its model from its settings, not from a flag: the model and effort a chat
 * uses go in a small overlay (`--patch`) in the temp folder, one file per choice, with no secrets.
 */
export function deepseekModelPatch(model: string, effort?: string): { path: string; content: string } {
  const safe = (v: string) => v.replace(/[^\w.-]/g, "_");
  const lines = [
    "# Written by AI Tracking System: the model a DeepSeek chat uses. Safe to delete.",
    "- id: agent-default-model",
    "  config:",
    "    provider: deepseek-official",
    `    model: ${JSON.stringify(model)}`,
    ...(effort ? [`    reasoningEffort: ${JSON.stringify(effort)}`] : []),
    "",
  ];
  return { path: path.join(tmpdir(), "aitrack-deepseek", `${safe(model)}${effort ? `-${safe(effort)}` : ""}.yml`), content: lines.join("\n") };
}

/** Writes the files an invocation needs (DeepSeek's model overlay) before it starts. */
export function writeInvocationFiles(invocation: Invocation): void {
  for (const f of invocation.files ?? []) {
    mkdirSync(path.dirname(f.path), { recursive: true });
    writeFileSync(f.path, f.content, { mode: 0o600 });
  }
}

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*(prompt|sessionId|workdir)\s*\}\}/g, (_m, name: string) => vars[name] ?? "");
}

/**
 * Codex: its "workspace-write" sandbox as a permission profile, with the paths a commit in a worktree needs. Undefined
 * when a path has a sign that Codex reads as a pattern or cannot take: then the chat cannot commit, but it runs.
 */
function codexProfile(git: GitWrites, network: boolean): string[] | undefined {
  const rules = [...[...git.dirs, ...git.files].map((p) => [p, "write"]), ...git.never.map((p) => [p, "read"])];
  if (rules.some(([p]) => !p!.startsWith("/") || /["\\*?[\]{}\p{Cc}]/u.test(p!))) return undefined;
  return [
    "-c", 'default_permissions="aitrack"',
    "-c", 'permissions.aitrack.extends=":workspace"',
    "-c", `permissions.aitrack.filesystem={${rules.map(([p, access]) => `"${p}"="${access}"`).join(",")}}`,
    "-c", `permissions.aitrack.network.enabled=${network}`,
  ];
}

export function buildInvocation(input: BuildInput): Invocation {
  const { runner, prompt, cwd, resume, newSessionId } = input;
  if (resume !== undefined && !isSessionId(resume)) throw new Error("The id of the conversation to continue is not one. Start a new conversation for this chat.");
  const addDirs = (input.addDirs ?? []).filter((d) => d && d !== cwd);
  const extra = runner.extraArgs ? splitArgs(runner.extraArgs) : [];
  const model = runner.model?.trim();
  const effort = runner.effort?.trim();
  switch (runner.provider) {
    case "codex": {
      const args = ["exec", "--json", "--skip-git-repo-check", "-C", cwd];
      if (runner.access === "readonly") args.push("-s", "read-only");
      else if (runner.access === "edit") {
        const profile = input.git && codexProfile(input.git, runner.network === true);
        if (profile) args.push(...profile);
        else {
          args.push("-s", "workspace-write");
          if (runner.network) args.push("-c", "sandbox_workspace_write.network_access=true");
        }
        // Other folders it may write to, besides its working folder (the plan's repository, the ones allowed for it).
        for (const dir of addDirs) if (dir.startsWith("/")) args.push("--add-dir", dir);
      } else args.push("--dangerously-bypass-approvals-and-sandbox");
      // One value each ("=": the option takes several, and would swallow what comes after it).
      for (const image of input.images ?? []) args.push(`--image=${image}`);
      if (model) args.push("-m", model);
      if (effort) args.push("-c", `model_reasoning_effort="${effort}"`);
      args.push(...extra);
      if (resume) args.push("resume", resume);
      args.push("-");
      return { command: runner.binary || "codex", args, stdin: prompt, format: "codex" };
    }
    case "claude": {
      const args = input.interactive ? [] : ["-p", "--output-format", "stream-json", "--verbose"];
      if (resume) args.push("--resume", resume);
      else args.push("--session-id", newSessionId);
      const auto = runner.access === "edit" && runner.autoPermissions !== false && input.autoMode === true;
      const permissionMode = runner.access === "readonly" ? "plan" : runner.access === "edit" ? (auto ? "auto" : "acceptEdits") : "bypassPermissions";
      args.push("--permission-mode", permissionMode);
      if (model) args.push("--model", model);
      if (effort) args.push("--effort", effort);
      if (addDirs.length) args.push("--add-dir", ...addDirs);
      args.push(...extra);
      const tools = [
        ...(runner.access === "edit" && runner.workCommands !== false ? WORK_COMMANDS.map((c) => `Bash(${c}:*)`) : []),
        // Edits inside the chat's folders need no review, as with acceptEdits. This also keeps them
        // working if the CLI falls back from auto mode to its default mode.
        ...(auto ? [cwd, ...addDirs].filter((d) => d.startsWith("/")).map((d) => `Edit(/${d.replace(/\/+$/, "")}/**)`) : []),
        ...splitTools(runner.allowedTools),
      ];
      if (tools.length) args.push("--allowedTools", ...tools);
      if (input.interactive) {
        // After the lists above: an option ends them, so nothing is read as one more folder or tool.
        if (input.settings) args.push("--settings", input.settings);
        return { command: runner.binary || "claude", args, sessionId: resume ?? newSessionId, format: "claude", permissionMode, interactive: true };
      }
      return { command: runner.binary || "claude", args, stdin: prompt, sessionId: resume ?? newSessionId, format: "claude", permissionMode };
    }
    case "copilot": {
      const session = resume ?? newSessionId;
      const args = ["-p", asArgument(prompt), "-s", "--no-color", "--no-ask-user", "--session-id", session];
      if (runner.access === "edit") args.push("--allow-tool", "write");
      if (runner.access === "full") args.push("--allow-all-tools");
      for (const tool of splitTools(runner.allowedTools)) args.push("--allow-tool", tool);
      // Other folders it may use besides its working folder.
      for (const dir of addDirs) if (dir.startsWith("/")) args.push("--add-dir", dir);
      if (model) args.push("--model", model);
      if (effort) args.push("--reasoning-effort", effort);
      args.push(...extra);
      return { command: runner.binary || "copilot", args, sessionId: session, format: "text" };
    }
    case "antigravity": {
      // One prompt per run (print mode); events as JSON lines. The conversation's id comes with the
      // first line, and the next message continues it with --conversation. Nobody can approve a step:
      // in auto mode routine edits and commands run and risky ones are refused (soft-denied).
      const args = ["-p", asArgument(prompt), "--output-format", "stream-json"];
      if (resume) args.push("--conversation", resume);
      if (runner.access === "readonly") args.push("--mode", "plan");
      else if (runner.access === "edit") args.push("--mode", "auto");
      else args.push("--dangerously-skip-permissions");
      for (const dir of addDirs) if (dir.startsWith("/")) args.push("--add-dir", dir);
      if (model) args.push("--model", model);
      if (effort) args.push("--effort", effort);
      args.push(...extra);
      return { command: runner.binary || "agy", args, format: "agy" };
    }
    case "gemini": {
      const args = ["-p", asArgument(prompt), "-o", "stream-json", "--skip-trust"];
      if (resume) args.push("--resume", resume);
      else args.push("--session-id", newSessionId);
      args.push(
        "--approval-mode",
        runner.access === "readonly" ? "plan" : runner.access === "edit" ? "auto_edit" : "yolo",
      );
      // Other folders in its workspace besides its working folder.
      const dirs = addDirs.filter((d) => d.startsWith("/"));
      if (dirs.length) args.push("--include-directories", dirs.join(","));
      if (model) args.push("-m", model);
      args.push(...extra);
      return { command: runner.binary || "gemini", args, sessionId: resume ?? newSessionId, format: "gemini" };
    }
    case "cursor": {
      // Print mode with --force applies edits; the sandbox keeps commands inside the working folder.
      // Read only: ask mode, which answers without changing anything.
      const args = ["-p", "--output-format", "stream-json", "--trust", "--workspace", cwd];
      if (resume) args.push(`--resume=${resume}`);
      if (runner.access === "readonly") args.push("--mode", "ask");
      else args.push("--force", "--sandbox", runner.access === "edit" ? "enabled" : "disabled");
      if (model && model !== "auto") args.push("--model", model);
      args.push(...extra);
      args.push(asArgument(prompt));
      return { command: runner.binary || "cursor-agent", args, format: "cursor" };
    }
    case "deepseek": {
      // DeepSeek Harness, one task per run: launcher flags first (--profile, --patch), then the
      // headless app's. Events come as JSON lines; the next message continues with --session-id.
      // Nobody can answer an approval prompt, so steps that would need one are refused and reported.
      const args = ["--profile", "headless"];
      const patch = model || effort ? deepseekModelPatch(model || "deepseek-flash", effort) : null;
      if (patch) args.push("--patch", patch.path);
      args.push(
        "--json",
        "--permission-mode",
        runner.access === "readonly" ? "read-only" : runner.access === "edit" ? "workspace-write" : "danger-full-access",
        "--approval-policy",
        "never",
      );
      if (resume) args.push("--session-id", resume);
      // Its sandbox takes whole folders only.
      const dirs = [...addDirs, ...(input.git?.dirsDo ? input.git.dirs : [])];
      if (runner.access === "edit") for (const dir of dirs) if (dir.startsWith("/")) args.push("--add-dir", dir);
      args.push(...extra, "-");
      return { command: runner.binary || "dsh", args, stdin: prompt, format: "dsh", ...(patch && { files: [patch] }) };
    }
    case "custom": {
      const template = runner.command?.trim();
      if (!template) throw new Error("The custom command is empty.");
      const session = resume ?? newSessionId;
      const parts = splitArgs(template);
      const usesPrompt = parts.some((p) => /\{\{\s*prompt\s*\}\}/.test(p));
      const vars = { prompt, sessionId: session, workdir: cwd };
      // An argument that is the prompt and nothing else is not read as an option.
      const [command, ...args] = parts.map((p) => (/^\{\{\s*prompt\s*\}\}$/.test(p) ? asArgument(prompt) : fill(p, vars)));
      if (!command) throw new Error("The custom command is empty.");
      return {
        command,
        args: [...args, ...extra],
        stdin: usesPrompt ? undefined : prompt,
        sessionId: session,
        format: "text",
      };
    }
    default:
      throw new Error("This chat is set to manual: copy the prompt instead.");
  }
}

/** Tokens, context and cost of a run, as far as the CLI reports them. */
export interface RunUsage {
  /** Input tokens, including cached ones. */
  input?: number;
  cached?: number;
  output?: number;
  /** Tokens in the conversation at the last model call: how full the context is. */
  context?: number;
  contextWindow?: number;
  /** Cost the CLI reports (list price; a subscription may not charge it). */
  costUsd?: number;
  turns?: number;
  model?: string;
}

/** What the runner learns from one line of output. */
export type StreamEvent =
  | { kind: "session"; id: string }
  /** Claude Code: the permission mode the session really runs in. */
  | { kind: "mode"; mode: string }
  | { kind: "usage"; usage: RunUsage }
  | { kind: "tool"; wait?: ToolWait }
  /** A tool call came back (Claude Code: its result). */
  | { kind: "toolDone" }
  | { kind: "denied"; tool: string }
  | { kind: "activity"; text: string }
  | { kind: "message"; text: string; partial?: boolean }
  | { kind: "error"; text: string }
  | { kind: "result"; ok: boolean; text?: string; error?: string };

const clip = (s: string, n = 240) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

/** A command run with a time of its own (Claude Code's Bash "timeout"): nothing is written until it ends or that time is up. */
export interface ToolWait {
  command: string;
  ms: number;
  /** Why, as the CLI described the command. */
  why?: string;
}

/** The time a Bash call gave its command, if it gave one (run in the foreground). */
function toolWait(name: string, input: unknown): ToolWait | undefined {
  if (name !== "Bash" || !input || typeof input !== "object") return undefined;
  const o = input as { command?: unknown; timeout?: unknown; description?: unknown; run_in_background?: unknown };
  if (o.run_in_background === true || typeof o.timeout !== "number" || !(o.timeout > 0)) return undefined;
  return {
    command: clip(String(o.command ?? ""), 160),
    ms: o.timeout,
    ...(typeof o.description === "string" && o.description.trim() && { why: clip(o.description, 160) }),
  };
}

function describeToolInput(name: string, input: unknown): string {
  if (!input || typeof input !== "object") return name;
  const o = input as Record<string, unknown>;
  const pick = (o.command ?? o.file_path ?? o.path ?? o.pattern ?? o.url ?? o.query ?? o.description) as unknown;
  return typeof pick === "string" ? `${name} ${clip(pick, 160)}` : name;
}

function parseCodex(o: Record<string, unknown>): StreamEvent[] {
  const type = String(o.type ?? "");
  if (type === "thread.started" && typeof o.thread_id === "string") return [{ kind: "session", id: o.thread_id }];
  if (type === "turn.completed") {
    const u = (o.usage ?? {}) as Record<string, unknown>;
    const n = (v: unknown) => (typeof v === "number" ? v : undefined);
    return [
      { kind: "usage", usage: { input: n(u.input_tokens), cached: n(u.cached_input_tokens), output: n(u.output_tokens) } },
      { kind: "result", ok: true },
    ];
  }
  if (type === "turn.failed") {
    const err = (o.error as { message?: string } | undefined)?.message ?? "Turn failed";
    return [{ kind: "result", ok: false, error: err }];
  }
  if (type === "error") return [{ kind: "error", text: String(o.message ?? "error") }];
  if (!type.startsWith("item.")) return [];
  const item = (o.item ?? {}) as Record<string, unknown>;
  const itemType = String(item.type ?? "");
  const done = type === "item.completed";
  switch (itemType) {
    case "agent_message":
      return done && typeof item.text === "string" ? [{ kind: "message", text: item.text }] : [];
    case "command_execution":
      if (type === "item.started") return [{ kind: "tool" }, { kind: "activity", text: `$ ${clip(String(item.command ?? ""), 200)}` }];
      if (done && typeof item.exit_code === "number" && item.exit_code !== 0) {
        return [{ kind: "activity", text: `  ↳ exit ${item.exit_code}` }];
      }
      return [];
    case "file_change": {
      if (!done) return [];
      const changes = Array.isArray(item.changes) ? (item.changes as { path?: string; kind?: string }[]) : [];
      return [{ kind: "tool" }, { kind: "activity", text: `✎ ${changes.map((c) => `${c.kind ?? "edit"} ${c.path ?? ""}`).join(", ")}` }];
    }
    case "mcp_tool_call":
      return type === "item.started" ? [{ kind: "tool" }, { kind: "activity", text: `⚙ ${item.server ?? ""}.${item.tool ?? ""}` }] : [];
    case "web_search":
      return type === "item.started" ? [{ kind: "tool" }, { kind: "activity", text: `⌕ ${clip(String(item.query ?? ""))}` }] : [];
    case "todo_list": {
      const items = Array.isArray(item.items) ? (item.items as { text?: string; completed?: boolean }[]) : [];
      return items.length ? [{ kind: "activity", text: `☐ ${items.map((i) => `${i.completed ? "✓" : "·"} ${i.text ?? ""}`).join("  ")}` }] : [];
    }
    case "error":
      return [{ kind: "error", text: String(item.message ?? "error") }];
    default:
      return [];
  }
}

function parseClaude(o: Record<string, unknown>): StreamEvent[] {
  const type = String(o.type ?? "");
  if (type === "system" && o.subtype === "init") {
    const out: StreamEvent[] = [];
    if (typeof o.session_id === "string") out.push({ kind: "session", id: o.session_id });
    if (typeof o.permissionMode === "string") out.push({ kind: "mode", mode: o.permissionMode });
    return out;
  }
  if (type === "user") {
    const content = ((o.message ?? {}) as { content?: unknown }).content;
    return Array.isArray(content) && content.some((b) => (b as { type?: unknown } | null)?.type === "tool_result") ? [{ kind: "toolDone" }] : [];
  }
  if (type === "assistant") {
    const message = (o.message ?? {}) as { content?: unknown[]; usage?: Record<string, unknown>; model?: string };
    const content = (message.content ?? []) as Record<string, unknown>[];
    const out: StreamEvent[] = [];
    for (const block of content) {
      if (block.type === "text" && typeof block.text === "string" && block.text.trim()) out.push({ kind: "message", text: block.text });
      if (block.type === "tool_use") {
        const name = String(block.name ?? "tool");
        const wait = toolWait(name, block.input);
        out.push({ kind: "tool", ...(wait && { wait }) });
        // A command left running in the background: the chat may wait for it a long time with no output.
        const background = name === "Bash" && (block.input as { run_in_background?: unknown } | undefined)?.run_in_background === true;
        out.push({
          kind: "activity",
          text: background ? `⏳ ${describeToolInput(name, block.input)} · in the background: it may wait for this with no output until it ends` : `⚙ ${describeToolInput(name, block.input)}`,
        });
      }
    }
    const u = message.usage;
    // A helper agent's answers have their own model and context: the chat's are its own.
    if (u && !o.parent_tool_use_id) {
      const n = (v: unknown) => (typeof v === "number" ? v : 0);
      const context = n(u.input_tokens) + n(u.cache_creation_input_tokens) + n(u.cache_read_input_tokens) + n(u.output_tokens);
      if (context > 0) out.push({ kind: "usage", usage: { context, model: typeof message.model === "string" ? message.model : undefined } });
    }
    return out;
  }
  if (type === "result") {
    const out: StreamEvent[] = [];
    const denials = Array.isArray(o.permission_denials) ? (o.permission_denials as { tool_name?: string; tool_input?: unknown }[]) : [];
    for (const d of denials) {
      const tool = describeToolInput(d.tool_name ?? "tool", d.tool_input);
      out.push({ kind: "denied", tool });
      out.push({ kind: "activity", text: `⛔ permission denied: ${tool}` });
    }
    const u = (o.usage ?? {}) as Record<string, unknown>;
    const n = (v: unknown) => (typeof v === "number" ? v : undefined);
    const windows = Object.values((o.modelUsage ?? {}) as Record<string, { contextWindow?: number }>)
      .map((m) => m?.contextWindow)
      .filter((v): v is number => typeof v === "number");
    out.push({
      kind: "usage",
      usage: {
        input: (n(u.input_tokens) ?? 0) + (n(u.cache_creation_input_tokens) ?? 0) + (n(u.cache_read_input_tokens) ?? 0) || undefined,
        cached: n(u.cache_read_input_tokens),
        output: n(u.output_tokens),
        costUsd: n(o.total_cost_usd),
        turns: n(o.num_turns),
        contextWindow: windows.length ? Math.max(...windows) : undefined,
      },
    });
    const ok = o.is_error !== true && (o.subtype === undefined || o.subtype === "success");
    // What went wrong in words ("No conversation found with session ID …"), not only its code.
    const said = (Array.isArray(o.errors) ? o.errors : []).filter((e): e is string => typeof e === "string" && e.trim() !== "").join("; ");
    out.push({
      kind: "result",
      ok,
      text: typeof o.result === "string" ? o.result : undefined,
      error: ok ? undefined : String(o.result || (said ? `${said}${o.subtype ? ` (${String(o.subtype)})` : ""}` : "") || o.subtype || "error"),
    });
    return out;
  }
  return [];
}

function parseGemini(o: Record<string, unknown>): StreamEvent[] {
  const type = String(o.type ?? "");
  if (type === "init" && typeof o.session_id === "string") return [{ kind: "session", id: o.session_id }];
  if (type === "message" && o.role === "assistant" && typeof o.content === "string") {
    return [{ kind: "message", text: o.content, partial: o.delta === true }];
  }
  if (type === "tool_use") return [{ kind: "tool" }, { kind: "activity", text: `⚙ ${describeToolInput(String(o.tool_name ?? "tool"), o.parameters)}` }];
  if (type === "tool_result" && o.status === "error") {
    return [{ kind: "activity", text: `  ↳ ${clip(String((o.error as { message?: string } | undefined)?.message ?? "tool error"))}` }];
  }
  if (type === "error") return [{ kind: "error", text: String(o.message ?? "error") }];
  if (type === "result") {
    const ok = o.status === "success";
    const st = (o.stats ?? {}) as Record<string, unknown>;
    const n = (v: unknown) => (typeof v === "number" ? v : undefined);
    return [
      { kind: "usage", usage: { input: n(st.input_tokens), cached: n(st.cached), output: n(st.output_tokens) } },
      { kind: "result", ok, error: ok ? undefined : String((o.error as { message?: string } | undefined)?.message ?? "error") },
    ];
  }
  return [];
}

/** Cursor CLI's stream-json: like Claude Code's, with tool calls as their own lines. */
function parseCursor(o: Record<string, unknown>): StreamEvent[] {
  const type = String(o.type ?? "");
  if (type === "system" && o.subtype === "init") {
    const out: StreamEvent[] = [];
    if (typeof o.session_id === "string") out.push({ kind: "session", id: o.session_id });
    if (typeof o.model === "string") out.push({ kind: "usage", usage: { model: o.model } });
    return out;
  }
  if (type === "assistant") {
    // With partial output a line carries a delta; only whole messages are kept.
    if (typeof o.timestamp_ms === "number") return [];
    const content = (((o.message ?? {}) as { content?: unknown[] }).content ?? []) as Record<string, unknown>[];
    return content.filter((b) => b.type === "text" && typeof b.text === "string" && b.text.trim()).map((b) => ({ kind: "message" as const, text: String(b.text) }));
  }
  if (type === "tool_call" && o.subtype === "started") {
    const call = (o.tool_call ?? {}) as Record<string, { args?: Record<string, unknown>; name?: string; arguments?: unknown }>;
    const [kind, body] = Object.entries(call)[0] ?? ["tool", {}];
    const a = (body?.args ?? {}) as Record<string, unknown>;
    const name = kind.replace(/ToolCall$/, "");
    const text =
      kind === "readToolCall"
        ? `read ${clip(String(a.path ?? ""), 160)}`
        : kind === "writeToolCall" || kind === "editToolCall"
          ? `✎ ${clip(String(a.path ?? ""), 160)}`
          : kind === "shellToolCall"
            ? `$ ${clip(String(a.command ?? ""), 200)}`
            : kind === "function"
              ? describeToolInput(String((body as { name?: string }).name ?? "tool"), a)
              : describeToolInput(name, a);
    return [{ kind: "tool" }, { kind: "activity", text: text.startsWith("$") || text.startsWith("✎") ? text : `⚙ ${text}` }];
  }
  if (type === "result") {
    const ok = o.is_error !== true && (o.subtype === undefined || o.subtype === "success");
    return [{ kind: "result", ok, text: typeof o.result === "string" ? o.result : undefined, error: ok ? undefined : String(o.result || o.subtype || "error") }];
  }
  if (type === "error") return [{ kind: "error", text: String(o.message ?? o.error ?? "error") }];
  return [];
}

/** What reading DeepSeek Harness's events keeps between lines: tool calls by id, and token totals. */
interface DshState {
  calls: Map<string, string>;
  input: number;
  cached: number;
  output: number;
  steps: number;
}

/** Codes of a step the chat's permissions did not allow (a sandbox fence, or an approval nobody can give). */
const DSH_REFUSED = /^(?:APPROVAL_(?:REJECTED|UNAVAILABLE|CANCELLED)|FS_SANDBOX_DENIED|SANDBOX_DENIED|AUTO_REVIEW_DENIED)$/;

/** DeepSeek Harness `--json`: session, status, text, thinking, tool_call, tool_result, final, error. */
function parseDsh(o: Record<string, unknown>, st: DshState): StreamEvent[] {
  const type = String(o.type ?? "");
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  switch (type) {
    case "session":
      return typeof o.sessionId === "string" ? [{ kind: "session", id: o.sessionId }] : [];
    case "text":
      return typeof o.text === "string" && o.text.trim() ? [{ kind: "message", text: o.text }] : [];
    case "tool_call": {
      const tool = String(o.tool ?? "tool");
      const input = (o.input && typeof o.input === "object" ? o.input : {}) as Record<string, unknown>;
      const where = String(input.path ?? input.file_path ?? "");
      const text =
        tool === "bash" || tool === "pwsh"
          ? `$ ${clip(String(input.command ?? ""), 200)}`
          : /^(write|edit|apply_patch|str_replace_editor)$/.test(tool)
            ? `✎ ${clip(where || tool, 160)}`
            : `⚙ ${describeToolInput(tool, input)}`;
      // Named like Claude Code's tools, so a refused step reads the same everywhere.
      if (typeof o.callId === "string") st.calls.set(o.callId, tool === "bash" ? `Bash ${clip(String(input.command ?? ""), 200)}` : describeToolInput(tool, input));
      return [{ kind: "tool" }, { kind: "activity", text }];
    }
    case "tool_result": {
      const error = (o.error && typeof o.error === "object" ? o.error : null) as { code?: string; name?: string } | null;
      const what = (typeof o.callId === "string" && st.calls.get(o.callId)) || "tool";
      if (error && DSH_REFUSED.test(String(error.code ?? ""))) {
        return [{ kind: "denied", tool: what }, { kind: "activity", text: `⛔ permission denied: ${what}` }];
      }
      if (o.status === "error") return [{ kind: "activity", text: `  ↳ ${clip(String(error?.code ?? o.result ?? "tool error"), 160)}` }];
      return [];
    }
    case "status": {
      const u = (o.usage && typeof o.usage === "object" ? o.usage : null) as Record<string, unknown> | null;
      if (o.phase !== "step_end" || !u) return [];
      // Uncached input, cache reads and writes are counted apart; the step's prompt is all of them.
      const prompt = n(u.inputTokens) + n(u.cacheReadTokens) + n(u.cacheWriteTokens);
      st.input += prompt;
      st.cached += n(u.cacheReadTokens);
      st.output += n(u.outputTokens);
      st.steps += 1;
      return [{ kind: "usage", usage: { input: st.input, cached: st.cached || undefined, output: st.output, context: prompt + n(u.outputTokens), turns: st.steps } }];
    }
    case "final": {
      const reason = (o.reason && typeof o.reason === "object" ? o.reason : null) as { kind?: string; error?: { message?: string; code?: string } } | null;
      const ok = reason?.kind === "completed";
      const text = typeof o.text === "string" ? o.text : undefined;
      const error = ok ? undefined : reason?.error?.message ? `${reason.error.code ? `${reason.error.code}: ` : ""}${reason.error.message}` : `Run ${reason?.kind ?? "ended without an answer"}`;
      return [{ kind: "result", ok, ...(text?.trim() && { text }), ...(error && { error }) }];
    }
    case "error":
      return [{ kind: "error", text: String(o.message ?? "error") }];
    default:
      return [];
  }
}

/** Antigravity CLI tools named like Claude Code's, so a refused step reads the same everywhere. */
function agyStep(tool: string, input: Record<string, unknown>): { shown: string; named: string } {
  const command = String(input.CommandLine ?? input.command_line ?? input.command ?? input.cmd ?? "");
  const file = String(input.TargetFile ?? input.target_file ?? input.AbsolutePath ?? input.path ?? input.file_path ?? "");
  if (command || /command|shell|terminal/i.test(tool)) return { shown: `$ ${clip(command || tool, 200)}`, named: `Bash ${clip(command, 200)}` };
  if (/write|edit|replace|create_file|patch/i.test(tool)) return { shown: `✎ ${clip(file || tool, 160)}`, named: `Edit ${file}`.trim() };
  return { shown: `⚙ ${describeToolInput(tool, input)}`, named: describeToolInput(tool, input) };
}

/** A tool error that is a permission the run did not have (soft-denied, or outside the sandbox). */
const AGY_REFUSED = /permission|denied|not allowed|approval|soft[- ]?den|sandbox/i;

/**
 * Antigravity CLI `--output-format stream-json`: "init" (conversation id), "step_update" (each step
 * of the agent: its text as it is written, tools with their input and output) and "result".
 */
function parseAgy(o: Record<string, unknown>): StreamEvent[] {
  const event = String(o.event ?? "");
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const out: StreamEvent[] = [];
  if (event === "init") {
    const init = (o.init && typeof o.init === "object" ? o.init : {}) as Record<string, unknown>;
    const id = o.conversation_id ?? init.conversation_id;
    if (typeof id === "string") out.push({ kind: "session", id });
    if (typeof init.model === "string") out.push({ kind: "usage", usage: { model: init.model } });
    return out;
  }
  if (event === "step_update") {
    const s = (o.step_update && typeof o.step_update === "object" ? o.step_update : {}) as Record<string, unknown>;
    if (typeof s.conversation_id === "string") out.push({ kind: "session", id: s.conversation_id });
    const type = String(s.step_type ?? "");
    const done = s.state === "DONE";
    if (type === "agent_response") {
      if (typeof s.text_delta === "string" && s.text_delta) out.push({ kind: "message", text: s.text_delta, partial: true });
      // The end of a response closes its text, so the next response is a message of its own.
      if (done) out.push({ kind: "usage", usage: {} });
      return out;
    }
    if (type === "tool") {
      const info = (s.tool_info && typeof s.tool_info === "object" ? s.tool_info : {}) as Record<string, unknown>;
      const tool = String(info.name ?? s.tool_name ?? "tool");
      const input = (info.parameters && typeof info.parameters === "object" ? info.parameters : {}) as Record<string, unknown>;
      const step = agyStep(tool, input);
      const error = (info.error && typeof info.error === "object" ? info.error : null) as { type?: string; message?: string } | null;
      if (!done) return [...out, { kind: "activity", text: step.shown }];
      out.push({ kind: "tool" });
      if (error && AGY_REFUSED.test(`${error.type ?? ""} ${error.message ?? ""}`)) {
        out.push({ kind: "denied", tool: step.named }, { kind: "activity", text: `⛔ permission denied: ${step.named}` });
      } else if (error) out.push({ kind: "activity", text: `  ↳ ${clip(String(error.message ?? error.type ?? "tool error"), 160)}` });
      return out;
    }
    return out;
  }
  if (event === "result") {
    const r = (o.result && typeof o.result === "object" ? o.result : {}) as Record<string, unknown>;
    const u = (r.usage && typeof r.usage === "object" ? r.usage : {}) as Record<string, unknown>;
    const cached = n(u.cache_read_tokens);
    const input = n(u.input_tokens);
    const ok = r.status === "SUCCESS";
    const err = r.error && typeof r.error === "object" ? (r.error as { message?: string; type?: string }) : null;
    const error = ok ? undefined : (err?.message ?? (typeof r.error === "string" ? r.error : undefined) ?? `Run ended: ${String(r.status ?? "no answer")}`);
    if (typeof r.conversation_id === "string") out.push({ kind: "session", id: r.conversation_id });
    out.push(
      { kind: "usage", usage: { input, cached, output: n(u.output_tokens), turns: n(r.num_turns) } },
      { kind: "result", ok, ...(typeof r.response === "string" && r.response.trim() && { text: r.response }), ...(error && { error }) },
    );
    return out;
  }
  if (event === "error") return [{ kind: "error", text: String(o.message ?? o.error ?? "error") }];
  return [];
}

/** Reads a CLI's stdout line by line and keeps the last assistant message. */
export class OutputParser {
  private messages: string[] = [];
  private partial = "";
  private textOut: string[] = [];
  result: { ok: boolean; text?: string; error?: string } | null = null;
  sessionId: string | null = null;
  /** Claude Code: the permission mode the session runs in, from its first line. */
  mode: string | null = null;
  errors: string[] = [];
  usage: RunUsage = {};
  tools = 0;
  denials: string[] = [];
  private dsh: DshState = { calls: new Map(), input: 0, cached: 0, output: 0, steps: 0 };

  constructor(readonly format: Invocation["format"]) {}

  /** Parses one line; returns the events it carried. */
  feed(line: string): StreamEvent[] {
    if (this.format === "text") {
      this.textOut.push(line);
      if (this.textOut.length > 4000) this.textOut.splice(0, this.textOut.length - 4000);
      return line.trim() ? [{ kind: "activity", text: line }] : [];
    }
    let o: unknown;
    try {
      o = JSON.parse(line);
    } catch {
      return line.trim() ? [{ kind: "activity", text: line }] : [];
    }
    if (!o || typeof o !== "object") return [];
    const read =
      this.format === "codex"
        ? parseCodex(o as Record<string, unknown>)
        : this.format === "claude"
          ? parseClaude(o as Record<string, unknown>)
          : this.format === "cursor"
            ? parseCursor(o as Record<string, unknown>)
            : this.format === "dsh"
              ? parseDsh(o as Record<string, unknown>, this.dsh)
              : this.format === "agy"
                ? parseAgy(o as Record<string, unknown>)
                : parseGemini(o as Record<string, unknown>);
    const events = read.filter((e) => e.kind !== "session" || isSessionId(e.id));
    for (const e of events) {
      if (e.kind === "session") this.sessionId = e.id;
      if (e.kind === "mode") this.mode = e.mode;
      if (e.kind === "error") this.errors.push(e.text);
      if (e.kind === "result") this.result = { ok: e.ok, text: e.text, error: e.error };
      if (e.kind === "tool") this.tools += 1;
      if (e.kind === "denied" && !this.denials.includes(e.tool)) this.denials.push(e.tool);
      if (e.kind === "usage") {
        for (const [k, v] of Object.entries(e.usage)) if (v !== undefined) (this.usage as Record<string, unknown>)[k] = v;
      }
      if (e.kind === "message") {
        if (e.partial) this.partial += e.text;
        else {
          this.flushPartial();
          this.messages.push(e.text);
        }
      } else this.flushPartial();
    }
    return events;
  }

  private flushPartial(): void {
    if (this.partial) {
      this.messages.push(this.partial);
      this.partial = "";
    }
  }

  /** The agent's final answer: the result text, else the last message, else the plain output. */
  finalMessage(): string {
    this.flushPartial();
    if (this.format === "text") return this.textOut.join("\n").trim();
    return (this.result?.text ?? this.messages[this.messages.length - 1] ?? "").trim();
  }

  /** Every message of the run, for finding a report block that was not in the last one. */
  allMessages(): string {
    this.flushPartial();
    if (this.format === "text") return this.textOut.join("\n");
    return [...this.messages, this.result?.text ?? ""].join("\n\n");
  }
}
