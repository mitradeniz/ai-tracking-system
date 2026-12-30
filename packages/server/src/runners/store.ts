import { readFile } from "node:fs/promises";
import path from "node:path";
import { FIRST_MARK, inPlace, MARK_KINDS, markCounts, nextMark, PLACE_WHY, type MarkKind, type Marks, type PlaceWhy } from "@aitrack/core";
import { writePrivateAtomic } from "../store.ts";
import { isSessionId } from "./hooks.ts";
import { DEFAULT_RUNNER, PROVIDERS, readLocks, type Access, type ChatRunner, type SessionMode } from "./providers.ts";

/**
 * Run settings live in the app's data folder (~/.aitrack/runners.json), never in the project
 * file: a shared or downloaded `.aitrack` file must not be able to make this computer run commands.
 */

/** An AI CLI that runs the project while the person is away: answers chats, keeps the plan up to date. */
export interface ManagerSettings {
  enabled: boolean;
  provider: "claude" | "codex" | "antigravity" | "gemini" | "copilot" | "cursor" | "deepseek";
  model?: string;
  effort?: string;
  /** Program path when the CLI is not on PATH. */
  binary?: string;
  /** Also let it continue tasks the person stopped. */
  resumeStopped: boolean;
  /** Also let it approve finished tasks that wait in review (projects with requireApproval). */
  approveDone: boolean;
  /**
   * Full automation: it reviews finished work itself (reads the change and its checks), sends back
   * what is not done, and approves work whose remaining gaps do not stop others, listing what the
   * person may want to look at among its approvals. Implies approving.
   */
  fullAuto: boolean;
  /** Let it have a reviewed task's own chat merge that task's PRs into main when their checks are green. */
  mergeGreen: boolean;
  /**
   * Full authority: it decides what the person would, beyond answering chats. It grants the
   * permissions chats need (full access too), moves tasks to other chats, takes duplicate tasks
   * nobody started out of the plan, has chats merge the green PRs a task needs, and handles what it
   * would otherwise leave for the person. Implies full automation and merging. Payments,
   * credentials and accounts, legal terms, deleting data and publishing stay with the person.
   */
  fullAuthority: boolean;
  /**
   * Who reviews finished work: the manager (true, or not set: as the settings above allow), or the
   * person (false: the manager neither approves nor sends back finished tasks, whatever its
   * authority; they wait for the person).
   */
  review?: boolean;
  /**
   * Adding chats to the project and taking chats out: only when the person asks in a message (not
   * set), also on its own when the work needs it ("auto"), or never ("never"). A chat whose settings
   * the person locked is not taken out.
   */
  chats?: "never" | "auto";
}

/** When the manager may add or remove chats. */
export const chatsPolicy = (s: ManagerSettings): "never" | "asked" | "auto" => s.chats ?? "asked";

export const DEFAULT_MANAGER: ManagerSettings = {
  enabled: false,
  provider: "claude",
  resumeStopped: true,
  approveDone: false,
  fullAuto: false,
  mergeGreen: false,
  fullAuthority: false,
};

/** Whether the manager may approve finished tasks with these settings. */
export const approves = (s: ManagerSettings): boolean => s.review !== false && (s.approveDone || s.fullAuto || s.fullAuthority);
/** Whether it reviews finished work itself (and may send it back). */
export const reviewsWork = (s: ManagerSettings): boolean => s.review !== false && (s.fullAuto || s.fullAuthority);
/** Whether it may have chats merge green PRs into main. */
export const mergesGreen = (s: ManagerSettings): boolean => (s.mergeGreen || s.fullAuthority) && approves(s);

/** What the person (or the manager) changes in a project's run settings. */
export interface ProjectPatch {
  autoDispatch?: boolean;
  maxConcurrent?: number;
  saving?: boolean;
  extraDirs?: string;
  closeDone?: boolean;
}

/** What is known of the conversations one macOS user has. */
export interface OtherUser {
  sessions: Record<string, { sessionId: string; sessionProvider?: string }>;
  taskSessions?: Record<string, Record<string, string>>;
  sessionPrompts?: Record<string, { session: string; hash: string }>;
}

export interface ProjectRunners {
  /** Give the next ready task to a chat as soon as it is free. */
  autoDispatch: boolean;
  /** At most this many runs at once in this project. */
  maxConcurrent: number;
  chats: Record<string, ChatRunner>;
  manager: ManagerSettings;
  /**
   * The session prompt each chat's conversation has read (by chat: its session id and a hash of
   * the prompt), so a changed prompt is given again to a conversation that goes on.
   */
  sessionPrompts?: Record<string, { session: string; hash: string }>;
  /** The session prompt each conversation has read (by session id: a hash of the prompt). */
  promptSeen?: Record<string, string>;
  /**
   * Saving mode: each task gets a conversation of its own (answers and resumes go on in it), so a
   * chat does not carry every earlier task's context into each call; what chats checked is passed on.
   */
  saving?: boolean;
  /** Each chat's conversation for each task (by chat, then task): replies and resumes go on there. */
  taskSessions?: Record<string, Record<string, string>>;
  /** What CLIs report for a whole conversation (Codex tokens, Claude Code cost) at its last run, by session id. */
  sessionUsage?: Record<string, SessionUsage>;
  /** What chats checked about the environment and the project; newest last. */
  facts?: Fact[];
  /** Folders every chat of the project may use besides its working folder, one absolute path per line. */
  extraDirs?: string;
  /** Its chats run as a macOS user of their own (chats-user.ts). Only the person sets it, at this computer. */
  chatsUser?: true;
  /** The conversations of the user that is not in use now: each user has its own, and they come back with it. */
  otherUser?: OtherUser;
  /**
   * Tasks put first (by the manager or the person): automatic dispatch gives these to a free chat
   * that can take them before any other ready task, in this order. A task leaves the list when it starts.
   */
  firstUp?: string[];
  /** How new chats of this project start (the person's template); over the one for all projects. */
  newChat?: ChatRunner;
  /**
   * Tasks to look at later: automatic dispatch does not send them and the manager leaves them alone
   * until then; at that time they go first.
   */
  later?: Record<string, Later>;
  /**
   * Tasks the person works on with their chat themselves (they wrote to it): the manager leaves
   * them alone until the person hands them back.
   */
  withPerson?: Record<string, WithPerson>;
  /** While the computers work together: why the tasks that are not done are where they are, by task (core/cowork.ts). */
  placed?: Record<string, PlacedThere>;
  /** Tasks whose newest words from the person came from a phone without their fingerprint, and when (ISO time). */
  phoneWords?: Record<string, string>;
  /** What a Terminal window was opened with or got for a task, and its chat has not taken yet, by task. */
  unheard?: Record<string, Unheard>;
  /**
   * When a task that runs in a Terminal window is finished (in review or done) and the window's turn
   * is over, the tracker ends the window's session, so the chat's next task opens a window of its own.
   */
  closeDone?: boolean;
  /**
   * The numbers of what was said about the tasks (later, withPerson, phoneWords, firstUp), by task (core/marks.ts): by
   * these the person's computers agree on it. A task with a number of which nothing is said: it was taken away.
   */
  said?: Partial<Record<MarkKind | "places", Record<string, number>>>;
}

/**
 * A text for a chat in a Terminal window that no hook has said it took. The window may end before that (at a question
 * Claude Code asks first, say): then the next window gets the text again.
 */
export interface Unheard {
  agent: string;
  /** The run that carries it. */
  run: string;
  /** All of it: the task as it was given, a message, or both. */
  text: string;
  /** The conversation it began, which does not exist until the chat has taken the text. */
  fresh?: string;
  /** The hash of the session prompt in it, which the conversation has read once it took the text. */
  prompt?: string;
  /** The chat had worked on the task before this text. */
  began?: boolean;
}

/** Counters a CLI reports for a whole conversation, not for one run. */
export interface SessionUsage {
  input?: number;
  cached?: number;
  output?: number;
  costUsd?: number;
}

/** Something a chat checked, so others need not check it again. */
export interface Fact {
  text: string;
  task?: string;
  agent?: string;
  at: string;
}

/** Kept at most: the newest win. */
const MAX_FACTS = 40;
const MAX_TASK_SESSIONS = 200;
const MAX_SESSION_RECORDS = 300;
export const MAX_FIRST_UP = 30;
/** Of what was taken away the numbers of the newest are kept, of each kind. */
const MAX_TAKEN_AWAY = 300;

/** A task held back until a time: who said so, and why. */
export interface Later {
  /** ISO time. */
  at: string;
  by: "person" | "manager";
  note?: string;
  /** Said on a phone without the person's fingerprint. */
  everyday?: boolean;
}

/** A task the person works on with its chat: which chat, and since when. */
export interface WithPerson {
  agent: string;
  /** ISO time. */
  since: string;
  /** They said so themselves (the switch), not only by writing to the chat: its report waits for them too. */
  kept?: true;
}

/** Why a task is on a computer (left out: this one). */
export interface PlacedThere {
  why: PlaceWhy;
  computer?: string;
}

/** The same fact in other words: letters and digits only, lower case. */
const factKey = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * A record by a name that comes from elsewhere (a chat, a task, a conversation), as a copy of another one. It has no
 * prototype: "__proto__" and "constructor" are names like any other, there only when somebody put them there.
 */
const byName = <T>(from?: Record<string, T>): Record<string, T> => Object.assign(Object.create(null) as Record<string, T>, from);

/** Keeps the newest entries of a record built by insertion. */
function keepLast<T>(record: Record<string, T>, max: number): Record<string, T> {
  const entries = Object.entries(record);
  return entries.length > max ? byName(Object.fromEntries(entries.slice(entries.length - max))) : record;
}

/** What is in the file; there the projects are an object by their key. */
interface RunnerData {
  version: 1;
  projects: Map<string, ProjectRunners>;
  /** How new chats start in every project without a template of its own. */
  newChat?: ChatRunner;
  /** At most this many chats at work on this computer, over all projects. Left out: only each project's own number counts. */
  atOnce?: number;
}

/** The most the person can set for a computer. */
export const MAX_AT_ONCE = 30;
const atOnceOf = (v: unknown): number | undefined => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_AT_ONCE ? (v as number) : undefined);

/**
 * A template for new chats: run settings as a chat has them, without what belongs to one chat — its
 * folder and its conversation.
 */
export function normalizeNewChat(input: unknown): ChatRunner {
  const { workdir: _w, sessionId: _s, sessionProvider: _p, ...rest } = normalizeRunner(input);
  return rest as ChatRunner;
}

/** Settings of a template that do not depend on the CLI: given to a new chat of another CLI too. */
const ANY_CLI: Array<keyof ChatRunner> = ["access", "session", "unattended", "locks"];

/** How a new chat with this tool starts from a template: all of it for its CLI, else what fits any CLI. */
export function fromTemplate(template: ChatRunner, tool?: string): Partial<ChatRunner> {
  if (!tool || tool === template.provider || !PROVIDERS.includes(tool as never)) return { ...template };
  const out: Partial<ChatRunner> = { provider: tool as ChatRunner["provider"] };
  for (const k of ANY_CLI) if (template[k] !== undefined) (out as Record<string, unknown>)[k] = template[k];
  return out;
}

export const DEFAULT_PROJECT_RUNNERS: ProjectRunners = { autoDispatch: false, maxConcurrent: 2, chats: {}, manager: { ...DEFAULT_MANAGER } };
const newProject = (): ProjectRunners => ({ ...DEFAULT_PROJECT_RUNNERS, chats: byName(), manager: { ...DEFAULT_MANAGER } });

/** Validates manager settings coming from the UI or from disk. */
export function normalizeManager(input: unknown, base: ManagerSettings = DEFAULT_MANAGER): ManagerSettings {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const provider =
    (["claude", "codex", "antigravity", "gemini", "copilot", "cursor", "deepseek"] as const).find((p) => p === o.provider) ?? base.provider;
  const pick = (k: "model" | "effort" | "binary", max: number) => (k in o ? str(o[k], max) : base[k]);
  const model = pick("model", 200);
  if (model && !modelName(model)) throw new Error(`"${model}" is not a model name the CLI understands.`);
  const effort = pick("effort", 20);
  if (effort && !/^[a-z]+$/.test(effort)) throw new Error(`Unknown effort level "${effort}".`);
  const binary = pick("binary", 1000);
  if (binary && !path.isAbsolute(binary)) throw new Error("The program path must be an absolute path.");
  return {
    enabled: typeof o.enabled === "boolean" ? o.enabled : base.enabled,
    provider,
    model,
    effort,
    binary,
    resumeStopped: typeof o.resumeStopped === "boolean" ? o.resumeStopped : base.resumeStopped,
    approveDone: typeof o.approveDone === "boolean" ? o.approveDone : base.approveDone,
    fullAuto: typeof o.fullAuto === "boolean" ? o.fullAuto : (base.fullAuto ?? false),
    mergeGreen: typeof o.mergeGreen === "boolean" ? o.mergeGreen : (base.mergeGreen ?? false),
    fullAuthority: typeof o.fullAuthority === "boolean" ? o.fullAuthority : (base.fullAuthority ?? false),
    ...((typeof o.review === "boolean" ? o.review : base.review) === false && { review: false }),
    ...(() => {
      const chats = o.chats === "never" || o.chats === "auto" || o.chats === "asked" ? o.chats : base.chats;
      return chats === "never" || chats === "auto" ? { chats } : {};
    })(),
  };
}

/** A model id a CLI takes: no spaces, except a name like Antigravity's "Orchestrator (Carbon)". */
const modelName = (m: string) => /^[\w.:@/[\]-]+$/.test(m) || /^[A-Za-z][\w .-]*\([\w .-]+\)$/.test(m);

const str = (v: unknown, max = 4000): string | undefined => {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  return s ? s.slice(0, max) : undefined;
};

/** Folders given one per line. */
export function splitDirs(text: string | undefined): string[] {
  return [...new Set((text ?? "").split(/\r?\n/).map((d) => d.trim().replace(/(.)\/+$/, "$1")).filter(Boolean))];
}

/** Validates a chat's run settings coming from the UI or from disk. */
export function normalizeRunner(input: unknown, base: ChatRunner = DEFAULT_RUNNER): ChatRunner {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const provider = o.provider === "manual" || PROVIDERS.includes(o.provider as never) ? (o.provider as ChatRunner["provider"]) : base.provider;
  const access: Access = o.access === "readonly" || o.access === "edit" || o.access === "full" ? o.access : base.access;
  const session: SessionMode = o.session === "keep" || o.session === "perTask" ? o.session : base.session;
  const pick = (key: keyof ChatRunner, max?: number) => (key in o ? str(o[key], max) : (base[key] as string | undefined));
  const sessionId = pick("sessionId", 200);
  if (sessionId && !isSessionId(sessionId)) throw new Error("A session id may contain letters, digits, '.', ':', '_' and '-', and does not begin with '-'.");
  const workdir = pick("workdir", 1000);
  if (workdir && !path.isAbsolute(workdir)) throw new Error("The working folder must be an absolute path.");
  const model = pick("model", 200);
  if (model && !modelName(model)) {
    throw new Error(`"${model}" is not a model name the CLI understands. Pick one from the list, or type its id without spaces (for example "opus" or "gpt-6-sol").`);
  }
  const effort = pick("effort", 20);
  if (effort && !/^[a-z]+$/.test(effort)) throw new Error(`Unknown effort level "${effort}".`);
  const binary = pick("binary", 1000);
  if (binary && !path.isAbsolute(binary)) throw new Error("The program path must be an absolute path.");
  const extraDirs = pick("extraDirs", 4000);
  for (const dir of splitDirs(extraDirs)) {
    if (!path.isAbsolute(dir)) throw new Error(`"${dir}" is not an absolute path. Give each folder as a full path, one per line.`);
  }
  return {
    provider,
    workdir,
    model,
    effort,
    access,
    session,
    sessionId,
    // Whose conversation it is: kept while the id stays, the CLI's own when an id is given by hand.
    ...(sessionId && {
      sessionProvider:
        sessionId === base.sessionId && base.sessionProvider
          ? base.sessionProvider
          : PROVIDERS.includes(o.sessionProvider as never)
            ? (o.sessionProvider as ChatRunner["sessionProvider"])
            : sessionId !== base.sessionId && provider !== "manual"
              ? provider
              : base.sessionProvider,
    }),
    unattended: typeof o.unattended === "boolean" ? o.unattended : base.unattended,
    network: typeof o.network === "boolean" ? o.network : base.network,
    workCommands: typeof o.workCommands === "boolean" ? o.workCommands : base.workCommands,
    autoPermissions: typeof o.autoPermissions === "boolean" ? o.autoPermissions : base.autoPermissions,
    terminal: typeof o.terminal === "boolean" ? o.terminal || undefined : base.terminal,
    locks: readLocks(o, base.locks),
    terminalApp: terminalApp(pick("terminalApp", 80)),
    allowedTools: pick("allowedTools", 2000),
    extraDirs: splitDirs(extraDirs).join("\n") || undefined,
    extraArgs: pick("extraArgs", 2000),
    binary,
    command: pick("command", 4000),
  };
}

/** The app a Terminal run opens in: a name such as "Terminal" or "iTerm", no path. */
function terminalApp(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (!/^[\w .+-]{1,80}$/.test(value)) throw new Error(`"${value}" is not the name of an app. Give the terminal app's name, for example "Terminal" or "iTerm".`);
  return value;
}

/** Read back as written; what is no conversation's id is left out. */
function readOtherUser(input: unknown): OtherUser | undefined {
  if (!input || typeof input !== "object") return undefined;
  const o = input as Record<string, unknown>;
  const entries = (v: unknown) => Object.entries(v && typeof v === "object" ? (v as Record<string, unknown>) : {}).map(([k, e]) => [k, (e && typeof e === "object" ? e : {}) as Record<string, unknown>] as const);
  const id = (v: unknown): v is string => typeof v === "string" && isSessionId(v);
  const sessions: OtherUser["sessions"] = byName();
  for (const [chat, e] of entries(o.sessions)) if (id(e.sessionId)) sessions[chat] = { sessionId: e.sessionId, ...(typeof e.sessionProvider === "string" && { sessionProvider: e.sessionProvider }) };
  const taskSessions: NonNullable<OtherUser["taskSessions"]> = byName();
  for (const [chat, e] of entries(o.taskSessions)) taskSessions[chat] = byName(Object.fromEntries(Object.entries(e).filter((x): x is [string, string] => id(x[1]))));
  const sessionPrompts: NonNullable<OtherUser["sessionPrompts"]> = byName();
  for (const [chat, e] of entries(o.sessionPrompts)) if (id(e.session) && typeof e.hash === "string") sessionPrompts[chat] = { session: e.session, hash: e.hash };
  return { sessions, ...(Object.keys(taskSessions).length && { taskSessions }), ...(Object.keys(sessionPrompts).length && { sessionPrompts }) };
}

function normalizeProject(input: unknown): ProjectRunners {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const chats: Record<string, ChatRunner> = byName();
  const raw = (o.chats && typeof o.chats === "object" ? o.chats : {}) as Record<string, unknown>;
  for (const [id, cfg] of Object.entries(raw)) {
    try {
      // An id that is none (an older version took it from a hook) is forgotten; the chat stays.
      const kept = (cfg as Record<string, unknown> | null)?.sessionId;
      chats[id] = normalizeRunner(typeof kept === "string" && kept.trim() && !isSessionId(kept.trim()) ? { ...(cfg as object), sessionId: undefined } : cfg);
    } catch {
      try {
        // Keep the chat's runner; drop a model or effort written by an older version that the CLI would refuse.
        chats[id] = normalizeRunner({ ...(cfg as object), model: undefined, effort: undefined });
      } catch {
        // A broken entry is dropped; the chat falls back to manual.
      }
    }
  }
  const max = Number(o.maxConcurrent);
  let manager: ManagerSettings;
  try {
    manager = normalizeManager(o.manager);
  } catch {
    manager = { ...DEFAULT_MANAGER };
  }
  const sessionPrompts: Record<string, { session: string; hash: string }> = byName();
  const seen = (o.sessionPrompts && typeof o.sessionPrompts === "object" ? o.sessionPrompts : {}) as Record<string, unknown>;
  for (const [id, v] of Object.entries(seen)) {
    const e = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
    if (typeof e.session === "string" && typeof e.hash === "string") sessionPrompts[id] = { session: e.session, hash: e.hash };
  }
  const strings = (v: unknown): Record<string, string> =>
    byName(Object.fromEntries(Object.entries(v && typeof v === "object" ? (v as Record<string, unknown>) : {}).filter((e): e is [string, string] => typeof e[1] === "string")));
  const promptSeen = strings(o.promptSeen);
  const taskSessions: Record<string, Record<string, string>> = byName();
  for (const [agent, v] of Object.entries(o.taskSessions && typeof o.taskSessions === "object" ? (o.taskSessions as Record<string, unknown>) : {})) {
    const map = byName(Object.fromEntries(Object.entries(strings(v)).filter(([, id]) => isSessionId(id))));
    if (Object.keys(map).length) taskSessions[agent] = map;
  }
  const otherUser = readOtherUser(o.otherUser);
  const sessionUsage: Record<string, SessionUsage> = byName();
  for (const [id, v] of Object.entries(o.sessionUsage && typeof o.sessionUsage === "object" ? (o.sessionUsage as Record<string, unknown>) : {})) {
    const u = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
    const pick = (k: keyof SessionUsage) => (typeof u[k] === "number" && Number.isFinite(u[k]) ? { [k]: u[k] as number } : {});
    sessionUsage[id] = { ...pick("input"), ...pick("cached"), ...pick("output"), ...pick("costUsd") };
  }
  const facts = (Array.isArray(o.facts) ? o.facts : [])
    .filter((f): f is Record<string, unknown> => Boolean(f) && typeof f === "object" && typeof (f as Record<string, unknown>).text === "string")
    .map((f) => ({
      text: String(f.text).slice(0, 300),
      ...(typeof f.task === "string" && { task: f.task }),
      ...(typeof f.agent === "string" && { agent: f.agent }),
      at: typeof f.at === "string" ? f.at : new Date(0).toISOString(),
    }))
    .slice(-MAX_FACTS);
  const said: NonNullable<ProjectRunners["said"]> = {};
  for (const kind of [...MARK_KINDS, "places"] as const) {
    const all = Object.entries((o.said as Record<string, unknown> | null | undefined)?.[kind] ?? {}).filter((e): e is [string, number] => Number.isSafeInteger(e[1]) && (e[1] as number) >= 0);
    if (all.length) said[kind] = byName(Object.fromEntries(all));
  }
  // Two computers may each have put as many first as one may.
  const firstUp = [...new Set((Array.isArray(o.firstUp) ? o.firstUp : []).filter((x): x is string => typeof x === "string" && x.trim() !== ""))].slice(0, said.firstUp ? undefined : MAX_FIRST_UP);
  return {
    autoDispatch: o.autoDispatch === true,
    maxConcurrent: Number.isInteger(max) && max >= 1 && max <= 10 ? max : DEFAULT_PROJECT_RUNNERS.maxConcurrent,
    chats,
    manager,
    ...(Object.keys(sessionPrompts).length && { sessionPrompts }),
    ...(Object.keys(promptSeen).length && { promptSeen }),
    ...(o.saving === true && { saving: true }),
    ...(o.closeDone === true && { closeDone: true }),
    ...(o.chatsUser === true && { chatsUser: true as const }),
    ...(otherUser && { otherUser }),
    ...(Object.keys(taskSessions).length && { taskSessions }),
    ...(Object.keys(sessionUsage).length && { sessionUsage }),
    ...(facts.length && { facts }),
    ...(typeof o.extraDirs === "string" && splitDirs(o.extraDirs).every((d) => path.isAbsolute(d)) && splitDirs(o.extraDirs).length && { extraDirs: splitDirs(o.extraDirs).join("\n") }),
    ...(firstUp.length && { firstUp }),
    ...(() => {
      const later: Record<string, Later> = byName();
      for (const [task, v] of Object.entries(o.later && typeof o.later === "object" ? (o.later as Record<string, unknown>) : {})) {
        const e = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
        if (typeof e.at !== "string" || Number.isNaN(Date.parse(e.at))) continue;
        later[task] = { at: e.at, by: e.by === "manager" ? "manager" : "person", ...(typeof e.note === "string" && e.note.trim() && { note: e.note.slice(0, 300) }), ...(e.everyday === true && { everyday: true }) };
      }
      return Object.keys(later).length ? { later } : {};
    })(),
    ...(() => {
      const withPerson: Record<string, WithPerson> = byName();
      for (const [task, v] of Object.entries(o.withPerson && typeof o.withPerson === "object" ? (o.withPerson as Record<string, unknown>) : {})) {
        const e = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
        if (typeof e.agent !== "string" || !e.agent || typeof e.since !== "string" || Number.isNaN(Date.parse(e.since))) continue;
        withPerson[task] = { agent: e.agent, since: e.since, ...(e.kept === true && { kept: true as const }) };
      }
      return Object.keys(withPerson).length ? { withPerson } : {};
    })(),
    ...(() => {
      const placed: Record<string, PlacedThere> = byName();
      for (const [task, v] of Object.entries(o.placed && typeof o.placed === "object" ? (o.placed as Record<string, unknown>) : {})) {
        const e = (v && typeof v === "object" ? v : {}) as Partial<PlacedThere>;
        if (e.why && PLACE_WHY.includes(e.why)) placed[task] = { why: e.why, ...(typeof e.computer === "string" && { computer: e.computer }) };
      }
      return Object.keys(placed).length ? { placed } : {};
    })(),
    ...(() => {
      const all = o.phoneWords && typeof o.phoneWords === "object" ? Object.entries(o.phoneWords as Record<string, unknown>) : [];
      // One whose time cannot be read still came from a phone.
      return all.length ? { phoneWords: byName(Object.fromEntries(all.map(([task, at]) => [task, typeof at === "string" ? at : ""]))) } : {};
    })(),
    ...(() => {
      const unheard: Record<string, Unheard> = byName();
      for (const [task, v] of Object.entries(o.unheard && typeof o.unheard === "object" ? (o.unheard as Record<string, unknown>) : {})) {
        const e = (v && typeof v === "object" ? v : {}) as Partial<Unheard>;
        if (typeof e.agent !== "string" || typeof e.run !== "string" || typeof e.text !== "string") continue;
        unheard[task] = { agent: e.agent, run: e.run, text: e.text, ...(typeof e.fresh === "string" && { fresh: e.fresh }), ...(typeof e.prompt === "string" && { prompt: e.prompt }), ...(e.began === true && { began: true }) };
      }
      return Object.keys(unheard).length ? { unheard } : {};
    })(),
    ...(() => {
      try {
        return o.newChat && typeof o.newChat === "object" ? { newChat: normalizeNewChat(o.newChat) } : {};
      } catch {
        return {};
      }
    })(),
    ...(Object.keys(said).length && { said }),
  };
}

export class RunnerStore {
  private data: RunnerData = { version: 1, projects: new Map() };

  /** Something was said about a task here, or taken away: not when it came from another computer. */
  onSaid: (key: string) => void = () => undefined;

  constructor(readonly dataDir: string) {}

  get file(): string {
    return path.join(this.dataDir, "runners.json");
  }

  async load(): Promise<void> {
    try {
      const raw = JSON.parse(await readFile(this.file, "utf8")) as { projects?: Record<string, unknown>; newChat?: unknown; atOnce?: unknown };
      const projects = new Map(Object.entries(raw.projects ?? {}).map(([key, value]) => [key, normalizeProject(value)] as const));
      let newChat: ChatRunner | undefined;
      try {
        newChat = raw.newChat && typeof raw.newChat === "object" ? normalizeNewChat(raw.newChat) : undefined;
      } catch {
        newChat = undefined;
      }
      const atOnce = atOnceOf(raw.atOnce);
      this.data = { version: 1, projects, ...(newChat && { newChat }), ...(atOnce && { atOnce }) };
    } catch {
      this.data = { version: 1, projects: new Map() };
    }
  }

  project(key: string): ProjectRunners {
    const p = this.data.projects.get(key);
    return p ? { ...p, chats: byName(p.chats), manager: { ...p.manager } } : newProject();
  }

  chat(key: string, agentId: string): ChatRunner {
    return this.data.projects.get(key)?.chats[agentId] ?? { ...DEFAULT_RUNNER };
  }

  async setChat(key: string, agentId: string, runner: ChatRunner): Promise<void> {
    const p = this.entry(key);
    p.chats[agentId] = runner;
    await this.save();
  }

  async setManager(key: string, patch: unknown): Promise<ManagerSettings> {
    const p = this.entry(key);
    p.manager = normalizeManager(patch, p.manager);
    await this.save();
    return { ...p.manager };
  }

  async setProject(key: string, patch: ProjectPatch): Promise<ProjectRunners> {
    if (typeof patch.extraDirs === "string") {
      for (const dir of splitDirs(patch.extraDirs)) {
        if (!path.isAbsolute(dir)) throw new Error(`"${dir}" is not an absolute path. Give each folder as a full path, one per line.`);
      }
    }
    const p = this.entry(key);
    if (typeof patch.autoDispatch === "boolean") p.autoDispatch = patch.autoDispatch;
    if (typeof patch.saving === "boolean") p.saving = patch.saving;
    if (patch.closeDone === true) p.closeDone = true;
    else if (patch.closeDone === false) delete p.closeDone;
    if (typeof patch.extraDirs === "string") {
      const dirs = splitDirs(patch.extraDirs);
      if (dirs.length) p.extraDirs = dirs.join("\n");
      else delete p.extraDirs;
    }
    if (typeof patch.maxConcurrent === "number" && Number.isInteger(patch.maxConcurrent)) {
      p.maxConcurrent = Math.min(10, Math.max(1, patch.maxConcurrent));
    }
    await this.save();
    return this.project(key);
  }

  /** Why a task is where it is; "open": the tasks of which that is still worth knowing. */
  async setPlaced(key: string, task: string, placed: PlacedThere, open: (task: string) => boolean): Promise<void> {
    const p = this.entry(key);
    p.placed = byName({ ...Object.fromEntries(Object.entries(p.placed ?? {}).filter(([id]) => open(id))), [task]: placed });
    await this.save();
  }

  /** How many chats may work on this computer at once, over all projects; undefined: as many as the projects say. */
  get atOnce(): number | undefined {
    return this.data.atOnce;
  }

  async setAtOnce(n: number | null): Promise<void> {
    const atOnce = atOnceOf(n);
    if (n !== null && atOnce === undefined) throw new Error(`"atOnce" is a whole number from 1 to ${MAX_AT_ONCE}, or null.`);
    if (atOnce) this.data.atOnce = atOnce;
    else delete this.data.atOnce;
    await this.save();
  }

  /** The person's templates for new chats: this project's, and the one for all projects. */
  newChat(key: string): { project?: ChatRunner; all?: ChatRunner } {
    return { project: this.data.projects.get(key)?.newChat, all: this.data.newChat };
  }

  /** The template a new chat of this project starts from, if the person set one. */
  templateFor(key: string): ChatRunner | undefined {
    return this.data.projects.get(key)?.newChat ?? this.data.newChat;
  }

  /** Sets or clears (null) the template for new chats of this project, or of all projects. */
  async setNewChat(key: string, scope: "project" | "all", input: unknown): Promise<void> {
    const template = input === null ? undefined : normalizeNewChat(input);
    if (scope === "all") {
      if (template) this.data.newChat = template;
      else delete this.data.newChat;
    } else {
      const p = this.entry(key);
      if (template) p.newChat = template;
      else delete p.newChat;
    }
    await this.save();
  }

  private entry(key: string): ProjectRunners {
    let p = this.data.projects.get(key);
    if (!p) this.data.projects.set(key, (p = newProject()));
    return p;
  }

  /** The session prompt a chat's conversation has read, if the tracker knows it. */
  sessionPrompt(key: string, agentId: string, session?: string): { session: string; hash: string } | undefined {
    const p = this.data.projects.get(key);
    const hash = session ? p?.promptSeen?.[session] : undefined;
    if (session && hash) return { session, hash };
    return p?.sessionPrompts?.[agentId];
  }

  async setSessionPrompt(key: string, agentId: string, session: string, hash: string): Promise<void> {
    const p = this.entry(key);
    const cur = p.sessionPrompts?.[agentId];
    if (cur && cur.session === session && cur.hash === hash && p.promptSeen?.[session] === hash) return;
    p.sessionPrompts = byName({ ...p.sessionPrompts, [agentId]: { session, hash } });
    const seen = byName(p.promptSeen);
    delete seen[session];
    seen[session] = hash;
    p.promptSeen = keepLast(seen, MAX_SESSION_RECORDS);
    await this.save();
  }

  /** The conversation a chat had for a task, if the tracker knows it. */
  taskSession(key: string, agentId: string, task: string): string | undefined {
    return this.data.projects.get(key)?.taskSessions?.[agentId]?.[task];
  }

  async setTaskSession(key: string, agentId: string, task: string, session: string): Promise<void> {
    const p = this.entry(key);
    const mine = byName(p.taskSessions?.[agentId]);
    if (mine[task] === session) return;
    delete mine[task];
    mine[task] = session;
    p.taskSessions = byName({ ...p.taskSessions, [agentId]: keepLast(mine, MAX_TASK_SESSIONS) });
    await this.save();
  }

  /** Forgets every conversation the tracker knew for a chat (it now runs with another CLI). */
  async forgetChatSessions(key: string, agentId: string): Promise<void> {
    const p = this.entry(key);
    if (!p.taskSessions?.[agentId] && !p.sessionPrompts?.[agentId]) return;
    if (p.taskSessions) {
      const rest = byName(p.taskSessions);
      delete rest[agentId];
      p.taskSessions = rest;
    }
    if (p.sessionPrompts) {
      const rest = byName(p.sessionPrompts);
      delete rest[agentId];
      p.sessionPrompts = rest;
    }
    await this.save();
  }

  async forgetTaskSession(key: string, agentId: string, task: string): Promise<void> {
    const p = this.entry(key);
    const mine = p.taskSessions?.[agentId];
    if (!mine || !(task in mine)) return;
    const rest = byName(mine);
    delete rest[task];
    p.taskSessions = byName({ ...p.taskSessions, [agentId]: rest });
    await this.save();
  }

  /** Tasks put first, in order. */
  firstUp(key: string): string[] {
    return [...(this.data.projects.get(key)?.firstUp ?? [])];
  }

  /** Tasks held back until a time. */
  later(key: string): Record<string, Later> {
    return byName(this.data.projects.get(key)?.later);
  }

  /** Holds a task back until a time, or (null) lets it go. */
  async setLater(key: string, task: string, later: Later | null): Promise<void> {
    const p = this.entry(key);
    const all = byName(p.later);
    if (later) all[task] = later;
    else if (task in all) delete all[task];
    else return;
    if (Object.keys(all).length) p.later = all;
    else delete p.later;
    await this.saidNow(key, "later", [task]);
  }

  /** Tasks the person works on with their chat themselves. */
  withPerson(key: string): Record<string, WithPerson> {
    return byName(this.data.projects.get(key)?.withPerson);
  }

  /** The person works on a task with its chat themselves, or (null) hands it back to the manager. */
  async setWithPerson(key: string, task: string, value: WithPerson | null): Promise<boolean> {
    const p = this.entry(key);
    const all = byName(p.withPerson);
    if (value) {
      if (all[task]?.agent === value.agent && (all[task].kept || !value.kept)) return false;
      all[task] = value;
    } else if (task in all) delete all[task];
    else return false;
    if (Object.keys(all).length) p.withPerson = all;
    else delete p.withPerson;
    await this.saidNow(key, "withPerson", [task]);
    return true;
  }

  /** Tasks whose newest words from the person came from a phone without their fingerprint. */
  phoneWords(key: string): Record<string, string> {
    return byName(this.data.projects.get(key)?.phoneWords);
  }

  /** Notes that they did (when), or (null) that the person has said something since that counts in full. */
  async setPhoneWords(key: string, tasks: string[], at: string | null): Promise<void> {
    const p = this.entry(key);
    const all = byName(p.phoneWords);
    if (at === null) tasks = tasks.filter((t) => t in all);
    if (!tasks.length) return;
    for (const task of tasks) {
      if (at === null) delete all[task];
      else all[task] = at;
    }
    if (Object.keys(all).length) p.phoneWords = all;
    else delete p.phoneWords;
    await this.saidNow(key, "phoneWords", tasks);
  }

  /** What chats in Terminal windows were given and have not taken yet, by task. */
  unheard(key: string): Record<string, Unheard> {
    return byName(this.data.projects.get(key)?.unheard);
  }

  /** Notes what a chat is given for a task, or (null) that it has taken it. */
  async setUnheard(key: string, task: string, value: Unheard | null): Promise<void> {
    const p = this.entry(key);
    const all = byName(p.unheard);
    if (value) all[task] = value;
    else if (task in all) delete all[task];
    else return;
    if (Object.keys(all).length) p.unheard = all;
    else delete p.unheard;
    await this.save();
  }

  async setFirstUp(key: string, ids: string[]): Promise<string[]> {
    const list = [...new Set(ids.map((x) => x.trim()).filter(Boolean))].slice(0, MAX_FIRST_UP);
    const p = this.entry(key);
    const before = p.firstUp ?? [];
    if (before.length === list.length && before.every((x, i) => x === list[i])) return list;
    const gone = before.filter((x) => !list.includes(x));
    // One that only left the list says nothing about the others: they keep their places, and what another computer says of them.
    const less = before.filter((x) => list.includes(x)).join("\n") === list.join("\n");
    const places = byName(p.said?.places);
    (less ? before : list).forEach((x, i) => (places[x] = less ? (places[x] ?? i) : i));
    for (const x of gone) delete places[x];
    if (list.length) p.firstUp = list;
    else delete p.firstUp;
    p.said = { ...p.said, places };
    await this.saidNow(key, "firstUp", less ? gone : [...gone, ...list]);
    return list;
  }

  /** These tasks have a new mark of a kind here, or lost it: written down with its number, and told. */
  private async saidNow(key: string, kind: MarkKind, tasks: string[]): Promise<void> {
    const p = this.entry(key);
    const all = byName(p.said?.[kind]);
    for (const task of tasks) all[task] = nextMark(all[task]);
    this.keepNumbers(p, kind, all);
    await this.save();
    this.onSaid(key);
  }

  private keepNumbers(p: ProjectRunners, kind: MarkKind, all: Record<string, number>): void {
    const says = kind === "firstUp" ? new Set(p.firstUp) : new Set(Object.keys(p[kind] ?? {}));
    // The same ones on every computer, so that they do not give each other back what one of them forgot.
    const gone = Object.entries(all).filter(([task]) => !says.has(task)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    for (const [task] of gone.slice(MAX_TAKEN_AWAY)) delete all[task];
    p.said = { ...p.said, [kind]: all };
  }

  /** What is said about the tasks of a project, and what was taken away, with their numbers. */
  marks(key: string): Marks {
    const p = this.data.projects.get(key);
    const of = <T>(kind: MarkKind, values: Record<string, T>) => {
      const numbers = byName(p?.said?.[kind]);
      return [
        ...Object.entries(values).map(([task, v]) => ({ task, n: numbers[task] ?? FIRST_MARK, v })),
        ...Object.entries(numbers).flatMap(([task, n]) => (task in values ? [] : [{ task, n, v: null }])),
      ];
    };
    const places = byName(p?.said?.places);
    return {
      later: of("later", byName(p?.later)),
      withPerson: of("withPerson", byName(p?.withPerson)),
      phoneWords: of("phoneWords", byName(p?.phoneWords)),
      firstUp: of("firstUp", byName(Object.fromEntries((p?.firstUp ?? []).map((task, i) => [task, places[task] ?? i])))),
    };
  }

  /**
   * Takes what another computer says about the tasks, where it counts more than what is known here. Returns the tasks of
   * which something else is said now, by kind.
   */
  async takeMarks(key: string, theirs: Marks): Promise<Record<MarkKind, string[]>> {
    const ours = this.marks(key);
    const changed: Record<MarkKind, string[]> = { later: [], withPerson: [], phoneWords: [], firstUp: [] };
    let some = false;
    const take = <K extends MarkKind>(kind: K): void => {
      const known = new Map<string, Marks[K][number]>(ours[kind].map((m) => [m.task, m]));
      const p = this.data.projects.get(key);
      const numbers = byName(p?.said?.[kind]);
      let any = false;
      for (const m of theirs[kind] as Array<Marks[K][number]>) {
        const before = known.get(m.task);
        if (!markCounts<K>(m, before)) continue;
        known.set(m.task, m);
        numbers[m.task] = m.n;
        any = true;
        if (JSON.stringify(m.v) !== JSON.stringify(before?.v ?? null)) changed[kind].push(m.task);
      }
      if (any) {
        const entry = this.entry(key);
        const had = Object.keys(entry.said?.[kind] ?? {}).length;
        const says = [...known.values()].filter((m) => m.v !== null);
        if (kind === "firstUp") {
          const first = says as Array<{ task: string; n: number; v: number }>;
          entry.firstUp = inPlace(first);
          entry.said = { ...entry.said, places: byName(Object.fromEntries(first.map((m) => [m.task, m.v]))) };
          if (!first.length) delete entry.firstUp;
        } else {
          (entry as unknown as Record<string, unknown>)[kind] = byName(Object.fromEntries(says.map((m) => [m.task, m.v])));
          if (!says.length) delete entry[kind as "later"];
        }
        this.keepNumbers(entry, kind, numbers);
        // What was taken away long ago, and is forgotten here again at once, is nothing to write down.
        some ||= changed[kind].length > 0 || had < MAX_TAKEN_AWAY;
      }
    };
    for (const kind of MARK_KINDS) take(kind);
    if (some) await this.save();
    return changed;
  }

  /** What the CLI last reported for a whole conversation. */
  sessionUsage(key: string, session: string): SessionUsage | undefined {
    return this.data.projects.get(key)?.sessionUsage?.[session];
  }

  async setSessionUsage(key: string, session: string, usage: SessionUsage): Promise<void> {
    if (!Object.keys(usage).length) return;
    const p = this.entry(key);
    const all = byName(p.sessionUsage);
    delete all[session];
    all[session] = usage;
    p.sessionUsage = keepLast(all, MAX_SESSION_RECORDS);
    await this.save();
  }

  facts(key: string): Fact[] {
    return [...(this.data.projects.get(key)?.facts ?? [])];
  }

  /** Adds what a chat checked; the same fact again moves to the end with the new date. Returns how many were new. */
  async addFacts(key: string, texts: string[], from: { task?: string; agent?: string }): Promise<number> {
    const clean = texts.map((t) => t.replace(/\s+/g, " ").trim().slice(0, 300)).filter(Boolean);
    if (!clean.length) return 0;
    const p = this.entry(key);
    const list = [...(p.facts ?? [])];
    let added = 0;
    for (const text of clean) {
      const k = factKey(text);
      const i = list.findIndex((f) => factKey(f.text) === k);
      if (i >= 0) list.splice(i, 1);
      else added += 1;
      list.push({ text, ...(from.task && { task: from.task }), ...(from.agent && { agent: from.agent }), at: new Date().toISOString() });
    }
    p.facts = list.slice(-MAX_FACTS);
    await this.save();
    return added;
  }

  /** Removes facts (by their text), or all of them. */
  async removeFacts(key: string, texts: string[] | "all"): Promise<Fact[]> {
    const p = this.entry(key);
    if (texts === "all") p.facts = [];
    else {
      const gone = new Set(texts.map(factKey));
      p.facts = (p.facts ?? []).filter((f) => !gone.has(factKey(f.text)));
    }
    await this.save();
    return this.facts(key);
  }

  /** Whether the project's chats run as their own user. Each user's conversations are its own: they change places. */
  async setChatsUser(key: string, on: boolean): Promise<void> {
    const p = this.entry(key);
    if ((p.chatsUser === true) === on) return;
    const back = p.otherUser;
    const sessions: OtherUser["sessions"] = byName();
    for (const [id, chat] of Object.entries(p.chats)) {
      if (chat.sessionId) sessions[id] = { sessionId: chat.sessionId, ...(chat.sessionProvider && { sessionProvider: chat.sessionProvider }) };
      const { sessionId: _s, sessionProvider: _p, ...rest } = chat;
      const was = back?.sessions[id];
      // A chat that has another CLI by now cannot go on with it.
      const fits = was && (!was.sessionProvider || was.sessionProvider === chat.provider);
      p.chats[id] = { ...rest, ...(fits && (was as Pick<ChatRunner, "sessionId" | "sessionProvider">)) };
    }
    p.otherUser = { sessions, ...(p.taskSessions && { taskSessions: p.taskSessions }), ...(p.sessionPrompts && { sessionPrompts: p.sessionPrompts }) };
    if (back?.taskSessions) p.taskSessions = back.taskSessions;
    else delete p.taskSessions;
    if (back?.sessionPrompts) p.sessionPrompts = back.sessionPrompts;
    else delete p.sessionPrompts;
    if (on) p.chatsUser = true;
    else delete p.chatsUser;
    await this.save();
  }

  async setSession(key: string, agentId: string, sessionId: string | undefined): Promise<void> {
    const current = this.chat(key, agentId);
    if (current.sessionId === sessionId || (sessionId !== undefined && !isSessionId(sessionId))) return;
    const { sessionProvider: _old, ...rest } = current;
    await this.setChat(key, agentId, {
      ...rest,
      sessionId,
      ...(sessionId && current.provider !== "manual" && current.provider !== "custom" && { sessionProvider: current.provider }),
    });
  }

  private async save(): Promise<void> {
    await writePrivateAtomic(this.file, JSON.stringify({ ...this.data, projects: Object.fromEntries(this.data.projects) }, null, 2) + "\n");
  }
}
