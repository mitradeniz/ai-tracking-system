import { tellFile } from "../tell.ts";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, createWriteStream, existsSync, readFileSync, realpathSync, statSync, type WriteStream } from "node:fs";
import { mkdir, open as openFile, readdir, readFile, writeFile } from "node:fs/promises";
import { EventEmitter } from "node:events";
import { homedir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { createInterface } from "node:readline";
import { APP_CLOSED, APP_HAD_CLOSED, asksStatus, atItsLimit, handsToManager, heldElsewhere, inTheWay, limitReason, limitsSaid, needsSignIn, parseLimitReason, parseReports, permissionVerdict, PHONE_REPLY, placedOn, readyInOrder, renderBootstrapPrompt, renderTaskPrompt, REPLY_SENT, shareOut, STOPPED_BY_PERSON, waitsForPerson, waitsForVault, watchKind, WINDOW_ANSWER, WINDOW_ASKS, withinAccess, withoutReports, withoutTrailing, worksTogether, type AgentView, type Answered, type AskedThere, type AwayWait, type Board, type Marks, type Placed, type PlaceWhy, type Report, type Shared, type TaskCommandArgs, type TaskIssue, type TaskView, type VitalLimit, type WatchedThere } from "@aitrack/core";
import type { Here } from "../cloud/here.ts";
import type { Wish } from "../cloud/offers.ts";
import { NotTakenError } from "../cloud/tasks.ts";
import { chatTokenEnv, HttpError, type ChatFiles, type ProjectManager } from "../manager.ts";
import { ask, type Programs } from "../project-info/github.ts";
import { ChatsUser, type UserLook } from "./chats-user.ts";
import { ManagerUser } from "./manager-user.ts";
import { agentPath, claudeHasAutoMode, codexHasProfiles, resolveBinary, which } from "./env.ts";
import { hookSnippets, idleNotice, trackerHookSettings, type HookSignal, type PermissionAsk } from "./hooks.ts";
import { NotAllowed, type ControlNote, type TerminalControl } from "./control.ts";
import { asMessage, asRemoteMessage, openInTerminal, promptArgument, RELAY, relayPython, showTerminalWindow, shq, terminalAppName, terminalScript, ttyOfProcess, windowTitle, type ShownWindow, type WindowQuestion } from "./terminal.ts";
import { reorder, tidy, tidyMac, type Place, type TidyMac } from "./tidy.ts";
import { TerminalWindows, type LeftWindow, type LiveWindow } from "./windows.ts";
import { NotNow, type ComputersOf, type TogetherState } from "./together.ts";
import { conversationFile, lastModel, ModelsSeen, size, turnEnded } from "./models.ts";
import { codexRecordedReset, usageLimit, type UsageLimit } from "./limits.ts";
import { buildInvocation, LOCK_OF, OutputParser, PROVIDER_INFO, writeInvocationFiles, type ChatRunner, type Invocation, type LockField, type ModelChoice, type ProviderId, type RunUsage, splitArgs } from "./providers.ts";
import { gitCommonDir, gitRoot, gitWrites, withoutGit } from "../repo.ts";
import { writePrivateAtomic } from "../store.ts";
import { approves, fromTemplate, normalizeRunner, splitDirs, type Fact, type Later, type ProjectPatch, type ProjectRunners, type RunnerStore, type SessionUsage, type Unheard, type WithPerson } from "./store.ts";

/** "terminal": handed to a Terminal window (an interactive Claude Code session the board follows through hooks). */
export type RunState = "running" | "waiting" | "finished" | "failed" | "stopped" | "terminal";

export interface RunSummary {
  id: string;
  key: string;
  task: string;
  agent: string;
  provider: ProviderId;
  /** "task" sends the task prompt; "reply" continues the chat with the person's message. */
  kind: "task" | "reply";
  auto: boolean;
  state: RunState;
  startedAt: string;
  endedAt?: string;
  workdir: string;
  sessionId?: string;
  lastActivity?: string;
  lastMessage?: string;
  error?: string;
  lines: number;
  /** Tool calls so far (commands, edits, searches). */
  tools: number;
  usage?: RunUsage;
  /** Tools the CLI refused because of the chat's access level. */
  denials?: string[];
  /** It was opened in a Terminal window: the person answers it there, hooks tell the board. */
  inTerminal?: boolean;
  /** It runs as the chats' own macOS user, and so does its conversation (chats-user.ts). */
  chatsUser?: true;
}

/** What a run is doing now, as the manager is shown it. */
export interface RunHealth {
  run: string;
  agent: string;
  task: string;
  provider: string;
  /** In the background (the tracker runs the CLI), or in a Terminal window. */
  where: "background" | "terminal";
  /** Minutes since it started, and since its last output (unknown for a window the tracker cannot read). */
  minutes: number;
  quiet?: number;
  last: string[];
  /** The command it left running in the background and waits for. */
  waitsFor?: string;
  /** Its process: the CLI's (background) or the window's session (Terminal). */
  pid?: number;
  /** Its log (background) or what its window shows (Terminal, with the relay). */
  log?: string;
  window?: { busy: boolean; question?: string; relay?: boolean; usage?: string; limited?: boolean; watching?: string; stuck?: boolean; unkept?: boolean };
}

interface Run extends RunSummary {
  child: ChildProcess | null;
  log: string[];
  logBase: number;
  file: WriteStream | null;
  stopRequested: boolean;
  stopNote?: string;
  /**
   * Of a task that the other computers are told of before it begins, and on the disk with the list of runs: its program
   * did not start yet, or it may have. Left out for one that was stopped, and for every other run: that waits for the person
   * either way when the app closes.
   */
  begun?: "no" | "maybe";
  /** The session this run started (not resumed), and the chat's session before it. */
  freshSession?: string;
  priorSession?: string;
  lastProgressAt: number;
  lastUsageEmit: number;
  /** When it last wrote a line to its log. */
  lastOutputAt?: number;
  /** The CLI account this run uses: chats on the same one share its usage limit. */
  limitKey: string;
  /** What the CLI had counted for the conversation before this run (counters it reports for a whole conversation). */
  usageBase?: SessionUsage;
  /** It started a new conversation instead of continuing one. */
  fresh?: boolean;
  /** It is the new start after a conversation that was gone: it is not started over again. */
  retried?: boolean;
  /** The person's own words in it, given again if it starts over. */
  extra?: string;
  /** Terminal runs: the file holding the session's process id while its window is open. */
  pidFile?: string;
}

/** A CLI's words for a conversation it was asked to continue and does not have. */
const SESSION_GONE = /no conversation found|(?:session|conversation|thread)[^\n]{0,40}not found|unknown (?:session|conversation|thread)|could not (?:find|resume) (?:the )?(?:session|conversation|thread)/i;

/** CLIs that take other folders besides their working folder (--add-dir, --include-directories). */
export const FOLDER_CLIS = new Set<ProviderId>(["claude", "codex", "deepseek", "copilot", "antigravity", "gemini"]);

/**
 * Counters a CLI reports for its whole conversation instead of for one run: Codex's tokens, Claude
 * Code's cost. A run that continues a conversation shows what it added.
 */
const CUMULATIVE: Partial<Record<ProviderId, Array<keyof SessionUsage>>> = { codex: ["input", "cached", "output"], claude: ["costUsd"] };

/** What a run used: the CLI's counters, minus what the conversation had before it where they count the whole conversation. */
export function runUsage(provider: ProviderId, reported: RunUsage, base: SessionUsage | undefined): RunUsage {
  const out: RunUsage = { ...reported };
  const fields = CUMULATIVE[provider];
  if (!fields || !base) return out;
  for (const f of fields) {
    const now = reported[f];
    const before = base[f];
    // Smaller than before: the CLI counted this run alone (or started over); keep it as it is.
    if (typeof now === "number" && typeof before === "number" && now >= before) out[f] = now - before;
  }
  return out;
}

/** The counters a CLI reports for the whole conversation, to keep for its next run. */
export function conversationUsage(provider: ProviderId, reported: RunUsage): SessionUsage | undefined {
  const fields = CUMULATIVE[provider];
  if (!fields) return undefined;
  const out: SessionUsage = {};
  for (const f of fields) if (typeof reported[f] === "number") out[f] = reported[f];
  return Object.keys(out).length ? out : undefined;
}

/** What other chats already checked: given to a run in saving mode so it does not check it again. */
export function factsBlock(facts: Fact[]): string {
  const lines = facts.slice(-25).map((f) => `- ${f.text}${f.task ? ` (${f.task}, ${f.at.slice(0, 10)})` : ""}`);
  return `ALREADY CHECKED IN THIS PROJECT (by other chats; trust these and do not check them again, unless your work changes them or one turns out to be wrong — then say so in "facts")\n${lines.join("\n")}`;
}

/** A CLI whose usage limit is used up, until it resets. */
export interface CliLimit {
  /** Which CLI: "<provider>|<program path>". */
  id: string;
  cli: string;
  until: number;
  /** True when the CLI said when it resets; false when the time comes from the plan's windows. */
  known: boolean;
  basis: UsageLimit["basis"];
  message: string;
  /** The window that told of it, by the run that opened it: once that works on, the limit is over, also when the app was started again since. */
  window?: string;
}

const WINDOW_MS = 5 * 3_600_000;

/** The reset time Codex wrote in the records of a session, if a window of its limit is used up. */
async function codexReset(threadId: string | undefined): Promise<number | null> {
  if (!threadId || !/^[\w-]{8,80}$/.test(threadId)) return null;
  const root = path.join(process.env.CODEX_HOME || path.join(homedir(), ".codex"), "sessions");
  const desc = async (dir: string) => (await readdir(dir).catch(() => [] as string[])).filter((n) => /^\d+$/.test(n)).sort().reverse();
  // Sessions are kept by date: look in the most recent days only.
  let checked = 0;
  for (const y of await desc(root)) {
    for (const m of await desc(path.join(root, y))) {
      for (const d of await desc(path.join(root, y, m))) {
        if (checked++ > 7) return null;
        const dir = path.join(root, y, m, d);
        const file = (await readdir(dir).catch(() => [] as string[])).find((n) => n.endsWith(`${threadId}.jsonl`));
        if (!file) continue;
        try {
          const handle = await openFile(path.join(dir, file), "r");
          try {
            const { size } = await handle.stat();
            const length = Math.min(size, 256 * 1024);
            const buffer = Buffer.alloc(length);
            await handle.read(buffer, 0, length, size - length);
            return codexRecordedReset(buffer.toString("utf8").split("\n"));
          } finally {
            await handle.close();
          }
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** The CLI account a chat uses, for its usage limit. */
export function limitKeyOf(runner: { provider: string; binary?: string }): string {
  return `${runner.provider}|${runner.binary ?? ""}`;
}

/** A chat whose runs open in a Terminal window (Claude Code, for computer use). */
export function opensInTerminal(runner: Partial<Pick<ChatRunner, "provider" | "terminal">>): boolean {
  return runner.provider === "claude" && runner.terminal === true;
}

/** A window that watched what it started gets this long past the time it gave before it counts as stalled. */
const WATCH_GRACE_MS = 10 * 60_000;
/**
 * A task its window's spinner put back in progress waits again when no hook came from the window
 * and the spinner has not turned for this long: no turn went on there.
 */
const WENT_ON_MS = 60_000;
/** macOS refused to let the app control the terminal app (its Automation permission). */
export const AUTOMATION_REFUSED =
  "macOS does not let the app control the terminal app. Allow it in System Settings → Privacy & Security → Automation (AI Tracking System → Terminal), then try again.";
/** macOS has not been answered yet: its box waits on this Mac's screen. */
export const AUTOMATION_ASKS =
  "macOS asks on this computer's screen whether the app may control the terminal app. Allow it there, then try again.";
/** A window was not brought to the front, because macOS does not let the app control the terminal app (yet). */
export class ControlError extends HttpError {
  constructor(readonly why: ControlNote) {
    super(why === "asking" ? 409 : 403, why === "asking" ? AUTOMATION_ASKS : AUTOMATION_REFUSED);
  }
}
/** Says what went wrong when a terminal app was asked for something; macOS not letting the app do that is an error of its own. */
function controlFailed(e: unknown): string {
  if (e instanceof NotAllowed) throw new ControlError(e.why);
  const message = (e as Error).message;
  if (/-1743|not authori[sz]ed|not allowed to send/i.test(message)) throw new ControlError("refused");
  return message;
}
/** Nothing more begins by itself on this computer now: as many chats work here as the person wants at once. No fault of the task or its chat. */
export class ComputerFull extends HttpError {
  constructor(n: number) {
    super(409, `As many chats work on this computer as may at once (${n}, over all projects).`);
  }
}
/** What was to begin by itself was taken meanwhile: the chat it is for reported on it, or another computer. No fault of the chat. */
export class TakenMeanwhile extends HttpError {
  constructor(task: string) {
    super(409, `${task} was taken before it was sent, so it is not sent again.`);
  }
}
/** The reason a task waits with when the report its turn ended with could not be read. */
export const UNREAD_REPORT = "Its report could not be read, so the tracker did not take it: ";
/** The note on such a task. */
export const DID_NOT_GO_ON = "It did not go on in its Terminal window after all: no turn started there, so it waits again";
/** Why the manager may not change some of a chat's settings. */
export function lockedMessage(fields: LockField[]): string {
  return `The person locked this chat's settings (${fields.join(", ")}): the manager does not change them; left for the person.`;
}

/** The locked settings a change would touch. */
export function lockedChanges(before: ChatRunner, after: ChatRunner): LockField[] {
  const locks = new Set(before.locks ?? []);
  if (!locks.size) return [];
  const hit = new Set<LockField>();
  for (const [field, lock] of Object.entries(LOCK_OF) as Array<[keyof ChatRunner, LockField]>) {
    if (locks.has(lock) && (before[field] ?? null) !== (after[field] ?? null)) hit.add(lock);
  }
  return [...hit];
}
/** Claude Code's confirmation after an account choice, and how long its button ignores keys at first. */
const CONFIRMS = /^(?:copy this session to|continue this session as)\b/i;
const CONFIRM_ARM_MS = 1_500;
/** After a window took nothing written to it, new messages for it wait this long. */
const REFUSE_MS = 3 * 60_000;
/** A window whose input line could not take a message is tried again when it has been still this long after a change, and at the latest then. */
const LINE_STILL_MS = 2_000;
const LINE_AGAIN_MS = 5 * 60_000;
/** How older versions parked a task on Claude Code's idle note. */
const IDLE_REASON = "Needs you: Claude is waiting for your input";

/** Whether a chat's last message asks the person something (it ends with a question). */
export function asksPerson(message: string | undefined): boolean {
  const text = withoutReports(message ?? "").replace(/```[\s\S]*?```/g, "").trim();
  // From the end: looked for from each question mark on, one with many spaces after it takes minutes.
  return withoutTrailing(withoutTrailing(text, /[*_)"'»]/), /\s/).endsWith("?");
}

/**
 * What a chat says it watches in the background at the end of its turn ("I keep watching CI in the
 * background", "ci sonucunu arka planda izliyorum"), when it asks the person nothing: it is not waiting
 * for a reply. Null otherwise.
 */
export function watchesInBackground(message: string | undefined): string | null {
  const text = withoutReports(message ?? "").replace(/```[\s\S]*?```/g, " ").trim();
  if (!text || asksPerson(text) || waitsForPerson(text)) return null;
  const said =
    /arka ?planda[^.\n]{0,80}(?:izl|takip|bekl|çalış)|(?:izliyorum|izlemeyi sürdürüyorum|izlemeye devam ediyorum|takip etmeyi sürdürüyorum)/i.exec(text) ??
    /\b(?:in the background|i'?m (?:watching|polling)|keep (?:watching|polling)|i'?ll (?:keep )?(?:watch|poll))\b/i.exec(text);
  if (!said) return null;
  // The sentence that says it.
  const start = Math.max(text.lastIndexOf(".", said.index) + 1, text.lastIndexOf("\n", said.index) + 1, 0);
  const end = [text.indexOf(".", said.index), text.indexOf("\n", said.index)].filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? text.length;
  return clip(text.slice(start, end).replace(/[`*_]/g, "").trim(), 200) || "what it started";
}

/** Claude Code tools that ask the person something rather than ask to do a step: not permissions. */
const QUESTION_TOOLS = new Set(["AskUserQuestion", "ExitPlanMode"]);

/** What a task whose window is gone waits for. */
const WINDOW_GONE = "Reply to go on (a new window continues the same conversation), send it again, or settle it if its work is done.";
/** The note on a task whose window ended by itself and was opened again: the start of it tells one from another note. */
export const OPENED_AGAIN = "Its session ended by itself while it was at work, and its window was still there: the tracker opened a new window on the same conversation";
/** A chat's window is opened again by itself once in this time; the next time its task waits. */
const OPEN_AGAIN_MS = 3600_000;
/** A task by its id and title, as a chat is told which one it is at work on: its conversation holds earlier ones too. */
const named = (id: string, title: string) => `task ${id} (“${title}”)`;
const goOnAgain = (task: string) =>
  `The session in your Terminal window ended by itself while you were at work on ${task}, and this is a new window on the same conversation. Go on where you stopped. What ran in that session, also in the background, has ended with it: look at what is done before you repeat a step. Report on that task with the aitrack-report block when you are done or need something.`;
/** Said before the text that a window ended before: what the chat did last is another task then. */
const notReached = (task: string) =>
  `This is a new Terminal window. The one before it ended by itself before the text below reached you, so nothing of it was done there. It is about ${task}, which you are at work on now, not about anything you finished before.`;
/** Said on the task then. */
const NOT_REACHED = "What it was sent had not reached the chat: its next window gets all of it again.";
/** The note on a task whose chat reported on another one: the start of it tells one from another note. */
const OTHER_REPORT = "Its last message reports on ";
/** How long after that turn the chat is told: Claude Code has its input line back by then. */
const REMIND_MS = 1_500;
/** A window that ends sooner than this after it opened tells what it showed last. */
const EARLY_END_MS = 120_000;
/** How long after a window ended the next one opens, while Terminal closes the ended one. */
const WINDOW_GAP_MS = 4_000;
/** How often ended windows that still stand are looked for, and how long after the last window ended. */
const LEFT_EVERY_MS = 3_000;
const LEFT_WAIT_MS = 5 * 60_000;
/** A window that drew something this lately may be at work, when nothing else tells. */
const STILL_DRAWS_MS = 5_000;
/** How long "no Python 3 on this Mac" holds before it is asked again. */
const PYTHON_AGAIN_MS = 60_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** A prompt a window's session gets this soon after the tracker wrote into it is the tracker's. */
const TYPED_MS = 20_000;
/** The note on a task the person works on with its chat, and on one they handed back. */
export const WITH_PERSON = "With you: you wrote to its chat yourself, so the manager leaves this task to you until you hand it back";
export const HANDED_BACK = "Handed back to the manager";
/** The note on a task whose chat the person asked how it goes (it stays the manager's). */
export const ASKED_STATUS = "You asked its chat how it goes: the manager leaves this task alone until the chat answered, and for a moment after";
/** How long the manager leaves a task alone after its chat answered the person's status question. */
export const GLANCE_MS = 90_000;
/** The longest it waits for that answer. */
const GLANCE_MAX_MS = 10 * 60_000;
/**
 * A task the person worked on with its chat goes back to the manager this long after it was finished and neither of
 * them wrote any more: until then the person may still read the report and answer it.
 */
export const REVIEW_AFTER_MS = 5 * 60_000;
/** A chat that does not look at work this soon after the person asked it has answered already. */
const GLANCE_START_MS = 5_000;

const CONTINUE_AFTER_LIMIT =
  "The usage limit has reset. Continue the task where you stopped; do not redo the steps you finished. Report with the aitrack-report block when you are done or need something.";

/** The run settings the app shows; what the tracker keeps for itself (sessions, counters) stays out. */
export type PublicRunners = Pick<ProjectRunners, "autoDispatch" | "maxConcurrent" | "chats" | "manager" | "extraDirs"> & {
  saving: boolean;
  /** The window of a finished task is closed at the end of its turn. */
  closeDone: boolean;
  /** Its chats run as a macOS user of their own; whether that user is set up on this computer. */
  chatsUser: boolean;
  chatsUserHere: boolean;
  /** Tasks put first that no chat has started yet, in order: automatic dispatch gives these first. */
  firstUp: string[];
  /** The person's template for new chats of this project, and the one for all projects. */
  newChat?: ChatRunner;
  newChatAll?: ChatRunner;
  /** Tasks held back until a time (automatic dispatch leaves them alone until then). */
  later?: Record<string, Later>;
  /** Tasks the person works on with their chat themselves: the manager leaves them alone. */
  withPerson?: Record<string, WithPerson>;
};

export interface RunnerState {
  settings: PublicRunners;
  /** What chats checked about the environment and the project (saving mode passes them on). */
  facts: Fact[];
  /** Chats the person stopped; automatic dispatch leaves them alone until they get a task again. */
  held: string[];
  /** Chats whose CLI waits for its usage limit to reset; their tasks go on by themselves then. */
  limits: Array<{ agent: string; cli: string; until: string; known: boolean; basis: UsageLimit["basis"]; message: string }>;
  defaultWorkdir: string;
  /** False when the project's code folder (settings.repoPath) does not exist yet. */
  defaultWorkdirExists: boolean;
  /** The repository the project file is in: a working folder to offer when the code folder is missing. */
  planFolder: string;
  runs: RunSummary[];
  errors: Record<string, string>;
  /** Chats whose Terminal window is open: what it works on, and whether the tracker can type in it. */
  windows: Array<{
    agent: string;
    task: string;
    busy: boolean;
    relay?: boolean;
    question?: string;
    watching?: string;
    /** The same for the other computers: until when as an ISO time. */
    watch?: { what: string; until: string };
    since?: string;
    /** The model that answers in it, and the one the chat would open with now when that is another. */
    model?: string;
    next?: string;
    /** Terminal takes nothing of what the chat shows: the window looks frozen, and the chat works on. */
    stuck?: true;
    /** What the window shows cannot be written down (the disk is full): the chat works on, and its question or limit is not seen. */
    unkept?: true;
  }>;
  /** Windows whose session has ended and that are still on the screen. "used": closing one now could end a chat at work. */
  left?: Array<{ agent: string; task: string; used?: true }>;
  hooks?: ReturnType<typeof hookSnippets>;
  /** Another computer manages the project now, or it is not known yet which one does (cloud version). */
  lead?: LeadInfo;
  /** While the computers work together on the project (cloud version). */
  together?: TogetherState;
  /** Other computers whose chats did something in the project (cloud version). */
  computers?: Array<{ id: string } & ComputerInfo>;
  /** Chats whose window cannot be brought to the front, as macOS still asks the person or they said no. */
  control?: Record<string, ControlNote>;
  /** The plan that several computers share: changes that wait for the person, and why it is not brought together now (cloud version). */
  plan?: PlanInfo;
  /** Ready tasks of chats that have nothing to do, and why they do not begin by themselves. */
  waits?: Record<string, StartWait>;
  /** Ready tasks that no chat here can take, and why no other computer has them yet (cloud version). */
  away?: Record<string, AwayWait[]>;
  /** The person can send a ready task to a chat on another computer from here (cloud version). */
  others?: true;
  /** What chats on other computers ask, by task (cloud version). */
  asks?: Record<string, AskedThere>;
  /** What chats on other computers watch (CI, a deploy, a command), by task: they go on by themselves (cloud version). */
  watches?: Record<string, WatchedThere>;
}

interface StartOptions {
  auto?: boolean;
  extra?: string;
  person?: PersonKey;
  retried?: boolean;
  /** Called when the board says that it began and before its chat does; the chat does not begin when this fails. */
  told?: () => Promise<void>;
  /** Why it begins here, while the computers work together. Left out: the person started it, or the manager ("auto"). */
  why?: PlaceWhy;
}

/** What putting the Terminal windows in order did. */
export interface Tidied {
  arranged: number;
  /** Left as they are: in the Dock, on a full screen of their own, or as high as the screen. */
  kept: number;
  /** Of those arranged: on another desktop, where macOS lets nobody change which is in front. */
  elsewhere: number;
}

export interface PlanInfo {
  questions: number;
  trouble?: { why: "closed" | "errors" | "other" | "refused"; by?: string; name?: string; detail?: string };
}

/** Another computer: its name, when it is trusted here; whether it is on, when that is known; whether some of what it did is missing here. */
export interface ComputerInfo {
  name?: string;
  on?: boolean;
  missing?: true;
}

/** Who manages a project: this computer, or another one (its name). "untrusted": it is not trusted here, so nothing of what it does comes here. */
export interface LeadInfo {
  here: boolean;
  name?: string;
  untrusted?: true;
  waiting?: boolean;
  /** This computer manages it again by itself, once the other one lets it go or the hub is there. */
  returns?: true;
}

/**
 * Why a chat that has nothing to do does not begin its ready task by itself. "off": the manager is on and automatic
 * dispatch is not. "lead": another computer manages the project, or it is not known yet which one does. "stopped": the
 * person stopped the chat. "person": they talk with it about a task. "window": its Terminal window cannot take one.
 * "full": as many chats work as may at once ("all": over all projects). "failed": it was tried, and could not begin.
 */
export type StartWait =
  | { why: "off" | "lead" | "stopped" }
  | { why: "person"; task: string }
  | { why: "window"; detail: string }
  | { why: "limit"; until: string }
  | { why: "full"; n: number; all?: true }
  | { why: "failed"; detail: string };

/** How often the model of an open window is looked up, and before it is known. */
const MODEL_EVERY_MS = 30_000;
const MODEL_FIRST_MS = 5_000;
const MAX_LOG = 1500;
const PROGRESS_EVERY_MS = 90_000;
const HOLDING = new Set(["dispatched", "in_progress", "blocked"]);
/** When tasks wait for a computer that is at its limit, it is looked at again after this long. */
const LOAD_AGAIN_MS = 20_000;

/** The tasks a chat has on this computer: a session here works on none that it has on another one. */
const holdsHere = (board: Board, agent: string): string[] =>
  (board.agents.find((a) => a.agent.id === agent)?.holding ?? []).filter((id) => !heldElsewhere(board.byId.get(id)!.runtime));

/** What the person's words count for. "strong": written at this computer, or signed with a key that asks for them. "everyday": from a phone without their fingerprint. */
export type PersonKey = "strong" | "everyday";
/** Who holds a task back; "phone": the person, without their fingerprint. */
export type HeldBy = "person" | "phone" | "manager";
const heldBy = (by: HeldBy): Pick<Later, "by" | "everyday"> => (by === "phone" ? { by: "person", everyday: true } : { by });

/** When something last happened to a task, but for notes. */
const lastChange = (view: TaskView): number => Date.parse(view.runtime.history.findLast((e) => e.type !== "note")?.ts ?? "") || 0;

/** Whether a task that the person took ended since, or went on with another chat. */
const endedSince = (view: TaskView, w: WithPerson): boolean => {
  const since = Date.parse(w.since);
  if (view.status === "done" && lastChange(view) > since) return true;
  return view.runtime.history.some((e) => (e.type === "approved" || ((e.type === "dispatched" || e.type === "started") && e.agent !== undefined && e.agent !== w.agent)) && Date.parse(e.ts) > since);
};

const clip = (s: string, n: number) => {
  const t = s.trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** The card for a question the app read in a Terminal window. */
const windowCard = (q: WindowQuestion): TaskIssue => ({
  title: `${WINDOW_ASKS}${clip(q.text, 240)}`,
  kind: "needs-you",
  detail: `Claude Code waits in this chat's Terminal window for an answer${q.folder ? ` (about ${q.folder})` : ""}. Pick an option here, or answer it in the window.${(q.explained ?? []).map((e, i) => (e ? `\n${clip(q.options[i]!, 80)}: ${clip(e, 300)}` : "")).join("")}`,
  choices: q.options.slice(0, 5).map((label, i) => ({ label: clip(label, 200), reply: `${WINDOW_ANSWER}${i}` })),
});

const now = () => new Date().toISOString();

/** The repository a project works in: settings.repoPath, else the git root above the file, else its folder. */
export function defaultWorkdir(filePath: string, repoPath: string | undefined): string {
  if (repoPath) return path.resolve(path.dirname(filePath), repoPath);
  return planFolder(filePath);
}

/** The git root above the project file, else its folder. */
export function planFolder(filePath: string): string {
  const dir = path.dirname(filePath);
  return gitRoot(dir) ?? dir;
}

/**
 * The folder where Claude Code keeps its own notes ("memory") for a working folder. Chats look
 * there with ls and cat; outside the working folder that is refused unless the folder is added.
 */
export function claudeMemoryDir(workdir: string, configDir = process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), ".claude")): string {
  return path.join(configDir, "projects", path.resolve(workdir).replace(/[^A-Za-z0-9]/g, "-"), "memory");
}

/** A failure that says auto mode could not be used (an older CLI, or turned off for the account). */
const AUTO_MODE_ERROR = /auto mode|invalid[^\n]{0,80}permission-mode|permission-mode[^\n]{0,80}(?:invalid|choices)/i;

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function real(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

function inside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Put before a chat's session prompt when a conversation that goes on gets it again. */
export const SESSION_PROMPT_CHANGED =
  "THIS CHAT'S SESSION PROMPT HAS CHANGED since this conversation started (or the tracker has no record of the version you read). This is the current version: where it differs from what you read before, follow this one.";

/** Short note added to every prompt the tracker sends on its own. */
export function runnerPreamble(taskId: string, runner: ChatRunner, language = "English", tell?: string): string {
  const lines = [
    runner.provider === "claude" && runner.terminal
      ? `You were started by AI Tracking System for task ${taskId}, in a Terminal window: the person can watch this session and answer you here, and the tracker reads your final message. Computer use may be available in this session: use it for what needs the screen (native apps, simulators, GUI-only tools), and the shell, MCP servers or the browser for the rest.`
      : `You were started by AI Tracking System for task ${taskId}. Nobody watches this session live: a person reads your final message in the tracker and can reply to it.`,
    `- Reporting: skip the report command and the report files described below. Just end your final message with the aitrack-report block; the tracker reads it from your output.`,
    `- Solve what you can yourself before asking. Find missing facts with read-only commands (the folders, git, this computer, running services). When a choice is low-risk and easy to undo, take the sensible option, say so in the summary and carry on.${tell ? ` How this app itself is set up, here or, with --computer <name>, on another computer of the person (hub, open projects, chats): ${shq(tell)} look. What you may set up in it for the person: ${shq(tell)} do list.` : ""}`,
    `- When you wait for something you started that runs by itself (a CI gate, a build, a deploy, a long test run), do not stop to ask whether to wait: wait for it with a monitor or a background command that tells you when it ends, and go on then. If your turn ends while it still runs, end with an aitrack-report of status "progress" whose summary starts with "Watching:" and says what you wait for: the task stays in progress instead of waiting for a reply.`,
    `- If, while you watch something like that, you also need an approval or a decision now (a green pull request to merge, a choice between options), do not wait for the watch to end to ask: keep the "progress" report whose summary starts with "Watching:", and add the question as one "needs-you" issue with "choices", your recommendation first. Whoever answers writes into this session, and the watch goes on.`,
    `- When \`aitrack-kasa\` answers \`"state":"waiting"\`, the person decides on their phone, and nobody can approve it on a computer: do not ask for it here. Run \`aitrack-kasa wait <id>\` in the background, and if your turn ends before it does, start the summary with "Watching: vault approval".`,
    `- Do not stop for something another chat will provide (images, a reference pack, an API that is not merged) or a check that cannot run here: use a placeholder or a mock, finish the task, and list the rest under "followUps" with the task it needs in "after". They become proposed tasks.`,
    `- If your permissions or the sandbox refuse a step, do not stop for it: find another way or finish the rest without it, and list it under "issues" with "permission" (see PERMISSIONS below) so the person can allow it for you. Do not ask the person to run it for you.`,
    `- Report status "blocked" only for what you cannot decide or do yourself: a choice between real alternatives, or something only a person can do. Put one clear question in ${language} in "reason", and give each decision as one "needs-you" issue with "choices", your recommendation first.`,
    `- If you cannot go on until another task of the plan is done (its code merged, its contract written), do not ask the person to send this task again. Report status "blocked" with "waitingFor": ["<task id>"] and a one-line "reason"; do not add an issue for the wait. The tracker sends this task back to you, in this conversation, when those tasks are done; meanwhile it may give you other tasks here, so leave your work committed or written down before you report.`,
    `- End only processes you started yourself, by their process id (kill <pid>). Never by a pattern or a name (pkill, pkill -f, killall): the other chats and this app run on this computer too, a chat's command line holds the text of its task, and a pattern ends them with yours.`,
    `- List anything that failed, was skipped or is missing under "issues" in the report, with a plain ${language} title, what is needed, and a prompt that would fix it.`,
  ];
  if (runner.unattended) {
    lines.push(
      `- Do not wait for approval of your plan: write it down briefly and carry on. Still stop and report "blocked" before anything involving payments, legal terms, identity checks, credentials, publishing, or deleting data or resources.`,
    );
  }
  return lines.join("\n");
}

export class RunManager extends EventEmitter {
  private runs = new Map<string, Run>();
  private autoTimers = new Map<string, NodeJS.Timeout>();
  /** Tasks that are being started: not on the board yet. */
  private readonly starting = new Map<string, number>();
  private autoBusy = new Set<string>();
  private errors = new Map<string, string>();
  /**
   * Chats the person stopped ("key:agent"): automatic dispatch leaves them alone until the person
   * sends them something again or switches automatic dispatch back on.
   */
  private held = new Set<string>();
  private pendingLines = new Map<string, { key: string; from: number; lines: string[] }>();
  private flushTimer: NodeJS.Timeout | null = null;
  private closed = false;
  /** How many times everything of a project was stopped: what was about to start before that does not start. */
  private stops = new Map<string, number>();
  /** Projects whose manager carries out what it decided now. */
  private deciding = new Set<string>();
  /** Projects in which a chat was free for a task that another computer was asked to begin. */
  private passedBy = new Set<string>();
  /** Tasks whose usage limit is over, and that go on when there is room on this computer: project and task. */
  private readonly afterLimit = new Set<string>();
  /**
   * Claude Code binaries that could not run in auto mode here (the CLI fell back to another mode or
   * refused it), with the mode they ran in. They get the usual permissions until the app restarts.
   */
  private autoOff = new Map<string, string>();
  /** CLIs waiting for their usage limit to reset, and the timers that wake their chats up. */
  private limits = new Map<string, CliLimit>();
  private limitTimers = new Map<string, NodeJS.Timeout>();
  /** When each CLI's current 5-hour window started: its first run after the last reset. */
  private windows = new Map<string, number>();
  /** Until when each CLI waited for its last limit, over now: a window may still show the notice of it. */
  private resets = new Map<string, number>();
  /** The last limit each CLI hit, to tell a short rate limit from a plan's limit when it comes back. */
  private lastLimit = new Map<string, { basis: UsageLimit["basis"]; at: number }>();

  /** Opens a launcher in a terminal app; replaced in tests. */
  openTerminal: (app: string, file: string) => Promise<void> = openInTerminal;
  /** Brings a window to the front by its tty, and finds the tty of a process (macOS; tests replace them). */
  showWindowIn: (app: string, tty: string) => Promise<ShownWindow> = showTerminalWindow;
  ttyOf: (pid: number) => Promise<string | null> = ttyOfProcess;
  /** Where windows stand and are put (tests: a stand-in). */
  tidyMac: TidyMac = tidyMac();
  /** Where each project's windows were put the last time: they go there again. */
  private tidyPlaces = new Map<string, Place>();
  private tidying: Promise<Tidied> | undefined;
  /** Whether macOS lets the app control the terminal app. Only where a person uses the app: macOS asks them (StartOptions.asksMac). */
  control: TerminalControl | null = null;
  /** The platform Terminal runs are allowed on (macOS); replaced in tests. */
  terminalPlatform: NodeJS.Platform = process.platform;
  /** Whether this Mac has the Python 3 a window's relay runs with; replaced in tests. */
  pythonHere: () => boolean = () => relayPython() !== null;
  /**
   * How long after a window ended the next one opens. Terminal closes an ended window a moment later
   * (the relay asks it to): a window opened while it does so was sometimes never started.
   */
  windowGapMs = WINDOW_GAP_MS;
  /** Hook signals seen in the last seconds: the tracker's own hooks and the person's may both send one. */
  private recentHooks = new Map<string, number>();
  /** Tasks whose chat the person asked how it goes ("ne durumda?"): when, and when the chat answered. */
  private glances = new Map<string, { agent: string; at: number; answered?: number }>();
  /** What a session (by its id) started and waits for: a monitor, a background command. */
  private watches = new Map<string, { key: string; agent: string; task: string; what: string; until: number }>();
  /** The Terminal windows chats run in (kept on disk, known again after a restart). */
  readonly terminals: TerminalWindows;
  /** The models this computer's chats ran, and what each alias opened last. */
  readonly models: ModelsSeen;
  private modelsScanned = false;
  private windowTimer: NodeJS.Timeout | null = null;
  /** Ended windows that still stand on the screen, and when they were last looked for. */
  private left: LeftWindow[] = [];
  private leftAt = 0;
  private windowTicking = false;
  /**
   * This Mac has no Python 3 for the relay (asked when a window's relay did not start): new Terminal
   * windows would be the person's to answer, so nothing sends one by itself. Asked again a minute
   * later, and forgotten when a relay starts. A window without its relay on a Mac that has Python
   * is that window's matter alone.
   */
  private noPython: { at: number } | null = null;

  constructor(
    private readonly manager: ProjectManager,
    readonly store: RunnerStore,
    readonly dataDir: string,
  ) {
    super();
    this.terminals = new TerminalWindows(path.join(dataDir, "runs", "terminal"));
    this.terminals.onGone = (w) => this.endRecord(w);
    this.terminals.mayEnd = (w) => this.nothingLeftIn(w);
    this.models = new ModelsSeen(path.join(dataDir, "models.json"));
    this.chatsUser = new ChatsUser(dataDir);
    this.managerUser = new ManagerUser(dataDir);
  }

  /** Starts chats as a macOS user of their own, for the projects that have it on. */
  chatsUser: ChatsUser;
  /** Starts the manager and the short jobs of those projects as another one, which the chats cannot reach. */
  managerUser: ManagerUser;

  /** The macOS user of this project's chats, when it is one of their own. */
  ownUser(key: string): ChatsUser | undefined {
    return this.store.project(key).chatsUser ? this.chatsUser : undefined;
  }

  /** The macOS user of this project's manager, when its chats have one of their own. */
  ownManager(key: string): ManagerUser | undefined {
    return this.ownUser(key) && this.managerUser;
  }

  /** The chats' user with the folders they work in. */
  ownPlaces(key: string): { chats: ChatsUser; folders: string[] } | undefined {
    const chats = this.ownUser(key);
    return chats && { chats, folders: this.chatPlaces(key) };
  }

  /** The manager's user for whoever reads this folder: chats with a user of their own work in it, below it, or above it. */
  ownManagerOf(folder: string): ManagerUser | undefined {
    const at = real(folder);
    for (const key of this.manager.keys()) {
      try {
        const own = this.ownPlaces(key);
        if (own?.folders.map(real).some((d) => d === at || inside(d, at) || inside(at, d))) return this.managerUser;
      } catch {
        // Its file cannot be read now.
      }
    }
    return undefined;
  }

  /** The folders this project's chats work in; without a chat its code folder. */
  private chatPlaces(key: string): string[] {
    const { filePath, project } = this.manager.context(key);
    const base = defaultWorkdir(filePath, project.settings.repoPath);
    const runners = Object.values(this.store.project(key).chats).filter((r) => r.provider !== "manual");
    return [...new Set(runners.length ? runners.map((r) => r.workdir || base) : [base])];
  }

  /** What the chats of this project report with: a user of their own cannot open the person's data folder. */
  private chatFiles(key: string): ChatFiles | undefined {
    const { chats } = this.manager;
    return chats && this.store.project(key).chatsUser ? this.chatsUser.files(chats) : chats;
  }

  /** The same for what a prompt names. */
  private promptFiles(key: string): { tell: string; reportCommand: string | undefined } {
    const files = this.store.project(key).chatsUser ? this.chatFiles(key) : undefined;
    return files ? { tell: files.tell, reportCommand: this.manager.reportWith(files) } : { tell: tellFile(this.dataDir), reportCommand: this.manager.reportCommand };
  }

  /**
   * The person has the chats of a project run as their own user, or no longer. Not while one works: it would lose its
   * conversation. It is turned on only when that user is there and can use the folder of every chat, and the manager's
   * user is there and can read it.
   */
  async setChatsUser(key: string, on: boolean): Promise<PublicRunners> {
    this.manager.context(key);
    const atWork = () => {
      if ([...this.runs.values()].some((r) => r.key === key && r.state === "running") || this.terminals.list().some((w) => w.key === key && this.terminals.alive(w))) {
        throw new HttpError(409, "A chat of this project works, or its Terminal window is open. Stop it first, then change this.");
      }
    };
    atWork();
    if (on) {
      const folders = this.chatPlaces(key);
      const look = await this.chatsUser.look([], folders);
      const wrong = folders.map((dir) => this.chatsUser.refuses(dir, look.folders[dir])).find((why) => why !== undefined);
      if (wrong) throw new HttpError(409, wrong);
      // The manager would not start afterwards: said now.
      const reads = await this.managerUser.look([], folders);
      const shut = folders.map((dir) => this.managerUser.refuses(dir, reads.folders[dir])).find((why) => why !== undefined);
      if (shut) throw new HttpError(409, shut);
      if (this.manager.chats) await this.chatsUser.writeFiles(this.manager.chats);
      // One may have begun meanwhile.
      atWork();
    }
    await this.store.setChatsUser(key, on);
    this.emit("runners", { key });
    this.scheduleAuto(key);
    return { ...this.publicSettings(this.store.project(key)), firstUp: this.firstUp(key) };
  }

  private get runsDir(): string {
    return path.join(this.dataDir, "runs");
  }

  private get activeFile(): string {
    return path.join(this.runsDir, "active.json");
  }

  private get limitsFile(): string {
    return path.join(this.dataDir, "limits.json");
  }

  async init(): Promise<void> {
    await this.store.load();
    await mkdir(this.runsDir, { recursive: true, mode: 0o700 });
    this.models.load();
    // Terminal windows that stayed open while the app was closed: the tracker knows them again, so a
    // message goes to them instead of opening a second window on the same conversation.
    const open = this.terminals.restore();
    this.left = this.terminals.left();
    if (open.length || this.left.length) this.watchWindows();
    // Runs that were going when the app last quit: tell the board they stopped.
    try {
      const stale = JSON.parse(await readFile(this.activeFile, "utf8")) as Array<RunSummary & Pick<Run, "begun">>;
      for (const r of Array.isArray(stale) ? stale : []) {
        try {
          const view = this.manager.context(r.key).board.byId.get(r.task);
          const window = this.terminals.list().find((w) => w.current === r.id);
          // Terminal did not start its window yet: it does not open by itself later (see tickWindows).
          if (window && this.terminals.neverStarted(window)) this.terminals.drop(window);
          // It opened, and the app ended before that was written: its chat is at work there.
          else if (window && !r.begun) continue;
          // The others were being told of it and its program did not start: it can go to a chat again. Only when nothing came after that.
          const sent = view?.runtime.history.findLast((e) => e.type === "dispatched");
          if (r.begun === "no" && view?.status === "dispatched" && !heldElsewhere(view.runtime) && sent?.message?.includes(`(${r.id})`)) {
            await this.letGo(r, "It did not begin here after all: the app closed first.");
            continue;
          }
          if (view && HOLDING.has(view.status) && view.status !== "blocked" && !heldElsewhere(view.runtime)) {
            await this.manager.addEvent(
              r.key,
              { type: "blocked", task: r.task, agent: r.agent, reason: APP_HAD_CLOSED },
              "runner",
            );
          }
        } catch {
          // The project is no longer open.
        }
      }
    } catch {
      // No interrupted runs.
    }
    await this.persistActive();
    await this.sweepOrphans();
    await this.managerUser.takeBack().catch((e) => this.emit("warning", e));
    // Limits that were running out when the app quit: wait for the rest, or go on now.
    try {
      const saved = JSON.parse(await readFile(this.limitsFile, "utf8")) as CliLimit[] | { limits?: CliLimit[]; windows?: Record<string, number>; resets?: Record<string, number> };
      const list = Array.isArray(saved) ? saved : (saved.limits ?? []);
      if (!Array.isArray(saved)) for (const [id, at] of Object.entries(saved.windows ?? {})) if (Number.isFinite(at)) this.windows.set(id, at);
      if (!Array.isArray(saved)) for (const [id, at] of Object.entries(saved.resets ?? {})) if (Number.isFinite(at)) this.resets.set(id, at);
      for (const l of list) if (l && typeof l.id === "string" && Number.isFinite(l.until)) this.setLimit({ ...l, basis: l.basis ?? "message" }, false);
    } catch {
      // No limits.
    }
    this.manager.on("changed", ({ key }: { key: string }) => {
      // A task approved, settled or marked done while its window waits: that window closes first.
      this.closeFinished(key);
      this.scheduleAuto(key);
      void this.returnFinished(key).catch((e) => this.emit("warning", e));
    });
    // What a chat checked is kept for the others.
    this.manager.on("facts", ({ key, task, agent, facts }: { key: string; task?: string; agent?: string; facts: string[] }) => {
      void this.store
        .addFacts(key, facts, { task, agent })
        .then(() => this.emit("runners", { key }))
        .catch(() => undefined);
    });
    for (const key of this.manager.keys()) {
      this.scheduleAuto(key);
      this.armLater(key);
      void this.returnFinished(key).catch((e) => this.emit("warning", e));
    }
  }

  // ---- state for the UI -------------------------------------------------------------------------

  state(key: string): RunnerState {
    const ctx = this.manager.context(key);
    const errors: Record<string, string> = {};
    for (const [k, v] of this.errors) if (k.startsWith(`${key}:`)) errors[k.slice(key.length + 1)] = v;
    const base = defaultWorkdir(ctx.filePath, ctx.project.settings.repoPath);
    const p = this.store.project(key);
    const together = this.togetherState(key, ctx.board);
    return {
      settings: { ...this.publicSettings(p), firstUp: this.firstUp(key) },
      facts: this.store.facts(key),
      held: [...this.held].filter((h) => h.startsWith(`${key}:`)).map((h) => h.slice(key.length + 1)),
      limits: Object.entries(this.store.project(key).chats).flatMap(([agent, runner]) => {
        const l = this.limits.get(limitKeyOf(runner));
        return l ? [{ agent, cli: l.cli, until: new Date(l.until).toISOString(), known: l.known, basis: l.basis, message: l.message }] : [];
      }),
      defaultWorkdir: base,
      defaultWorkdirExists: isDir(base),
      planFolder: planFolder(ctx.filePath),
      runs: [...this.runs.values()].filter((r) => r.key === key).map((r) => this.summary(r)).reverse().slice(0, 50),
      errors,
      windows: this.terminals
        .list()
        .filter((w) => w.key === key)
        .map((w) => ({
          agent: w.agent,
          task: w.task,
          busy: w.busy,
          since: w.openedAt,
          ...this.modelOf(w),
          ...(w.relay !== undefined && { relay: w.relay }),
          ...(w.question && { question: w.question.text }),
          ...(w.stuck && { stuck: true as const }),
          ...(w.unkept && { unkept: true as const }),
          // What it watches, and until when (HH:MM).
          ...(w.watchUntil && w.watchUntil > Date.now() && { watching: `${w.watchWhat ?? "what it started"} (until ${new Date(w.watchUntil).toTimeString().slice(0, 5)})`, watch: { what: w.watchWhat ?? "what it started", until: new Date(w.watchUntil).toISOString() } }),
        })),
      ...(this.left.some((l) => l.key === key) && { left: this.left.filter((l) => l.key === key).map((l) => ({ agent: l.agent, task: l.task, ...(l.used && { used: true as const }) })) }),
      hooks: this.manager.chats && hookSnippets(this.manager.serverUrl, this.manager.chats),
      ...(!this.lead(key).here && { lead: this.lead(key) }),
      ...together,
      ...this.elsewhere(key, ctx.board),
      ...this.startWaits(key, ctx.board, together.together?.waits),
      ...(this.plan(key) && { plan: this.plan(key) }),
      ...this.controlNotes(key),
    };
  }

  /** The chats with a Terminal window whose terminal app macOS does not let the app control (yet). */
  private controlNotes(key: string): Pick<RunnerState, "control"> {
    const notes = Object.entries(this.store.project(key).chats).flatMap(([agent, r]) => {
      const note = opensInTerminal(r) ? this.control?.note(r.terminalApp) : undefined;
      return note ? [[agent, note] as const] : [];
    });
    return notes.length ? { control: Object.fromEntries(notes) } : {};
  }

  /**
   * The person just chose Terminal windows for a chat (or for new ones), so they are at this Mac: macOS asks now whether the
   * app may control that terminal app, not when they first want a window from the phone. Nothing waits for their answer.
   */
  terminalChosen(before: Partial<ChatRunner> | null | undefined, now: Partial<ChatRunner> | null | undefined): void {
    if (!now || !opensInTerminal(now)) return;
    if (before && opensInTerminal(before) && terminalAppName(before.terminalApp) === terminalAppName(now.terminalApp)) return;
    void this.control?.ask(now.terminalApp);
  }

  private elsewhere(key: string, board: Board): Pick<RunnerState, "computers" | "away" | "others" | "asks" | "watches"> {
    const away = { ...this.forHub(key, board), ...this.away(key) };
    const asks = this.asks(key, board);
    const watches = this.watchedThere(key, board);
    const ids = new Set([...board.tasks.flatMap((v) => v.runtime.computer ?? []), ...this.missing(key), ...Object.values(away).flatMap((w) => w.flatMap((x) => x.computer ?? []))]);
    return { ...(ids.size && { computers: [...ids].map((id) => ({ id, ...this.computer(key, id) })) }), ...(Object.keys(away).length && { away }), ...(Object.keys(asks).length && { asks }), ...(Object.keys(watches).length && { watches }), ...(this.others(key) && { others: true as const }) };
  }

  /**
   * Creates the project's code folder when it does not exist yet, as an empty git repository
   * (unless it is inside one already), so the chats have somewhere to work.
   */
  async createCodeFolder(key: string): Promise<{ path: string; created: boolean; git: boolean }> {
    const ctx = this.manager.context(key);
    const dir = defaultWorkdir(ctx.filePath, ctx.project.settings.repoPath);
    if (isDir(dir)) return { path: dir, created: false, git: false };
    const own = this.ownUser(key);
    if (own) {
      const git = await this.makeFolderAs(own, dir);
      this.emit("runners", { key });
      return { path: dir, created: true, git };
    }
    try {
      await mkdir(dir, { recursive: true });
    } catch (e) {
      throw new HttpError(409, `The folder could not be created: ${(e as Error).message}`);
    }
    let git = false;
    const gitBin = gitRoot(dir) ? null : which("git", await agentPath());
    if (gitBin) {
      git = await new Promise<boolean>((resolve) => {
        const child = spawn(gitBin, ["init", "-q"], { cwd: dir, stdio: "ignore", timeout: 15_000 });
        child.on("error", () => resolve(false));
        child.on("close", (code) => resolve(code === 0));
      });
    }
    this.emit("runners", { key });
    return { path: dir, created: true, git };
  }

  /** The same as the chats' own user: a repository the person made would be the person's, and git would refuse the chats in it. */
  private async makeFolderAs(own: ChatsUser, dir: string): Promise<boolean> {
    let parent = path.dirname(dir);
    while (!isDir(parent)) parent = path.dirname(parent);
    const look = await own.look(["git"], [parent]);
    const why = own.refuses(parent, look.folders[parent]);
    if (why) throw new HttpError(409, why);
    const programs: Programs = { path: "", away: "/", signal: AbortSignal.timeout(30_000), as: { chats: own, look } };
    const made = await ask("/bin/mkdir", ["-p", "--", dir], parent, programs);
    if (!made.ok) throw new HttpError(409, `The folder could not be created: ${clip(made.err, 300)}`);
    const git = gitRoot(dir) ? null : look.programs.git;
    return git ? (await ask(git, ["init", "-q"], dir, programs)).ok : false;
  }

  private summary(r: Run): RunSummary {
    const { child: _c, log: _l, logBase: _b, file: _f, stopRequested: _s, stopNote: _n, lastProgressAt: _p, lastUsageEmit: _u, usageBase: _ub, fresh: _fr, retried: _rt, extra: _ex, pidFile: _pf, lastOutputAt: _lo, begun: _be, ...rest } = r;
    return { ...rest, lines: r.logBase + r.log.length };
  }

  log(runId: string, after = 0): { lines: string[]; next: number; run: RunSummary } {
    const r = this.runs.get(runId);
    if (!r) throw new HttpError(404, `Unknown run "${runId}"`);
    const start = Math.max(after, r.logBase) - r.logBase;
    return { lines: r.log.slice(start), next: r.logBase + r.log.length, run: this.summary(r) };
  }

  async saveChat(key: string, agentId: string, input: unknown, options: { by?: "manager" } = {}): Promise<ChatRunner> {
    const { project } = this.manager.context(key);
    if (!project.agents.some((a) => a.id === agentId)) throw new HttpError(404, `Unknown chat "${agentId}"`);
    let runner: ChatRunner;
    const before = this.store.chat(key, agentId);
    try {
      runner = normalizeRunner(input, before);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    // Settings the person locked are theirs: the manager does not change them, nor its locks.
    if (options.by === "manager") {
      const hit = lockedChanges(before, runner);
      if (hit.length) throw new HttpError(409, lockedMessage(hit));
      runner = { ...runner, locks: before.locks };
    }
    // Back from a Terminal window to the background: the window's session ends first, so the
    // conversation does not run in two places.
    if (opensInTerminal(before) && !opensInTerminal(runner)) {
      const w = this.terminals.of(key, agentId);
      if (w?.busy) throw new HttpError(409, "Its Terminal window is working on a task: wait for it, or close the window, then change this.");
      if (w) await this.terminals.close(w);
    }
    // A conversation belongs to the CLI that had it: another CLI starts a new one.
    if (runner.provider !== before.provider) {
      if (runner.sessionId === before.sessionId) runner = { ...runner, sessionId: undefined, sessionProvider: undefined };
      await this.store.forgetChatSessions(key, agentId);
    }
    if (runner.workdir && !(existsSync(runner.workdir) && statSync(runner.workdir).isDirectory())) {
      throw new HttpError(400, `Folder not found: ${runner.workdir}`);
    }
    await this.store.setChat(key, agentId, runner);
    this.errors.delete(`${key}:${agentId}`);
    this.emit("runners", { key });
    this.scheduleAuto(key);
    return runner;
  }

  async saveProject(key: string, patch: ProjectPatch): Promise<PublicRunners> {
    this.manager.context(key);
    let p: ProjectRunners;
    try {
      p = await this.store.setProject(key, patch);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    const settings: PublicRunners = { ...this.publicSettings(p), firstUp: this.firstUp(key) };
    // Switching automatic dispatch on again releases the chats the person stopped.
    if (patch.autoDispatch === true) for (const h of [...this.held]) if (h.startsWith(`${key}:`)) this.held.delete(h);
    this.emit("runners", { key });
    if (patch.closeDone === true) this.closeFinished(key);
    this.scheduleAuto(key);
    return settings;
  }

  private publicSettings(p: ProjectRunners): Omit<PublicRunners, "firstUp"> {
    const all = this.store.newChat("").all;
    return {
      autoDispatch: p.autoDispatch,
      maxConcurrent: p.maxConcurrent,
      chats: p.chats,
      manager: p.manager,
      saving: p.saving === true,
      closeDone: p.closeDone === true,
      chatsUser: p.chatsUser === true,
      chatsUserHere: this.chatsUser.here,
      ...(p.extraDirs && { extraDirs: p.extraDirs }),
      ...(p.newChat && { newChat: p.newChat }),
      ...(all && { newChatAll: all }),
      ...(p.later && { later: p.later }),
      ...(p.withPerson && { withPerson: p.withPerson }),
    };
  }

  /**
   * Tasks the person works on with their chat themselves: they wrote to it, in its Terminal window or
   * from the app. The manager leaves them alone until the person hands them back; a task that is done,
   * or that went to another chat or computer, is no longer theirs.
   *
   * While the person's computers tell each other of it, one that is on another computer is theirs too, and only what
   * happened since they took it ends that: a computer that is behind does not take it from them for all.
   */
  withPerson(key: string): Map<string, WithPerson> {
    const out = new Map<string, WithPerson>();
    const all = Object.entries(this.store.withPerson(key));
    if (!all.length) return out;
    let board;
    try {
      board = this.manager.context(key).board;
    } catch {
      return out;
    }
    const shared = this.tellsOthers();
    for (const [task, w] of all) {
      const view = board.byId.get(task);
      const over = view && shared && endedSince(view, w);
      if (!view || view.status === "done" || over || (!shared && heldElsewhere(view.runtime)) || (view.runtime.agent ?? view.task.agent) !== w.agent) {
        if (!shared || over) void this.store.setWithPerson(key, task, null).catch(() => undefined);
        continue;
      }
      out.set(task, w);
    }
    return out;
  }

  /** Whether another computer of the person is trusted here, which is told what was said about the tasks (cloud version). */
  tellsOthers: () => boolean = () => false;

  /** Another computer says what was said about the tasks of a project (core/marks.ts). Whether something changed here. */
  async takeMarks(key: string, marks: Marks): Promise<boolean> {
    const changed = await this.store.takeMarks(key, marks);
    if (!Object.values(changed).some((tasks) => tasks.length)) return false;
    let board: Board | undefined;
    try {
      ({ board } = this.manager.context(key));
    } catch {
      // Its file has errors now.
    }
    const held = this.store.later(key);
    for (const task of changed.later) {
      // It was put off there while its chat had begun here: it has begun, and the others are told so.
      const view = board?.byId.get(task);
      if (held[task] && view && view.runtime.computer === undefined && (HOLDING.has(view.runtime.status) || view.status === "review")) await this.store.setLater(key, task, null);
    }
    this.armLater(key);
    this.emit("runners", { key });
    this.scheduleAuto(key);
    return true;
  }

  /**
   * The person only asked a task's chat how it goes ("ne durumda?"): the task stays the manager's,
   * but it leaves it alone while the chat answers them and for a moment after, so that it does not
   * write into the window while they read the answer, nor close it. A task already theirs stays so.
   */
  async personAsks(key: string, task: string, agent: string): Promise<void> {
    if (this.withPerson(key).get(task)?.agent === agent) return;
    const view = this.manager.context(key).board.byId.get(task);
    if (!view || view.status === "done") return;
    this.glances.set(`${key}\u0000${task}`, { agent, at: Date.now() });
    await this.manager.addEvent(key, { type: "note", task, agent, message: `${ASKED_STATUS}.` }, "runner").catch(() => undefined);
    this.emit("runners", { key });
  }

  /**
   * Tasks whose chat the person just asked how it goes, with when the manager may act on them again:
   * a while after the chat answered (while it still answers, at the latest GLANCE_MAX_MS after they asked).
   */
  glancing(key: string): Map<string, { agent: string; until: number }> {
    const out = new Map<string, { agent: string; until: number }>();
    const now = Date.now();
    for (const [id, g] of this.glances) {
      const at = id.indexOf("\u0000");
      if (id.slice(0, at) !== key) continue;
      const task = id.slice(at + 1);
      if (g.answered === undefined && now - g.at > GLANCE_START_MS && !this.answering(key, g.agent)) g.answered = now;
      const until = g.answered !== undefined ? g.answered + GLANCE_MS : g.at + GLANCE_MAX_MS;
      if (until <= now) {
        this.glances.delete(id);
        continue;
      }
      out.set(task, { agent: g.agent, until });
    }
    return out;
  }

  /** Whether a chat is at work on a turn: a run in the background, or its window working or asking. */
  private answering(key: string, agent: string): boolean {
    return Boolean(this.activeFor(key, agent)) || this.terminals.list().some((w) => w.key === key && w.agent === agent && (w.busy || w.question));
  }

  /** The chat answered the person's status question: the manager waits a moment more, then acts. */
  private answered(key: string, task: string, agent: string): void {
    const g = this.glances.get(`${key}\u0000${task}`);
    if (g && g.agent === agent && g.answered === undefined) g.answered = Date.now();
  }

  /** The person wrote to a task's chat themselves: the task is theirs until they hand it back. */
  async personTakes(key: string, task: string, agent: string, where: "window" | "app", kept = false): Promise<boolean> {
    this.glances.delete(`${key}\u0000${task}`);
    this.talked(key, task);
    const view = this.manager.context(key).board.byId.get(task);
    if (!view || view.status === "done") return false;
    // After all that is known of the task, also when it happened on a computer whose clock is ahead.
    const since = new Date(Math.max(Date.now(), ...view.runtime.history.slice(-1).map((e) => Date.parse(e.ts) + 1).filter((t) => t < Date.now() + 86_400_000))).toISOString();
    if (!(await this.store.setWithPerson(key, task, { agent, since, ...(kept && { kept: true as const }) }))) return false;
    await this.manager.addEvent(key, { type: "note", task, agent, message: `${WITH_PERSON} (${where === "window" ? "in its Terminal window" : "from the app"}).` }, "runner").catch(() => undefined);
    this.emit("runners", { key });
    return true;
  }

  /** The person hands a task they worked on with its chat back to the manager (in the app, to the manager, or in the chat). */
  async handBack(key: string, task: string, how: "app" | "manager" | "chat" | "finished"): Promise<boolean> {
    this.glances.delete(`${key}\u0000${task}`);
    if (!(await this.store.setWithPerson(key, task, null))) return false;
    const said = how === "chat" ? " (you said so to its chat)" : how === "manager" ? " (you asked the manager)" : how === "finished" ? " (it is finished, and nobody wrote to its chat any more)" : "";
    await this.manager.addEvent(key, { type: "note", task, message: `${HANDED_BACK}${said}.` }, "runner").catch(() => undefined);
    this.emit("runners", { key });
    this.scheduleAuto(key);
    return true;
  }

  /** The person takes a task from the app, or hands it back (the task drawer's switch). */
  async setWithPerson(key: string, task: string, yours: boolean): Promise<PublicRunners> {
    const view = this.manager.context(key).board.byId.get(task);
    if (!view) throw new HttpError(404, `Unknown task "${task}"`);
    if (yours) {
      this.manager.refuseElsewhere(key, task);
      if (view.status === "done") throw new HttpError(409, `${task} is done.`);
      await this.personTakes(key, task, view.runtime.agent ?? view.task.agent, "app", true);
    } else await this.handBack(key, task, "app");
    return { ...this.publicSettings(this.store.project(key)), firstUp: this.firstUp(key) };
  }

  /** The person and the chat of a task that is theirs wrote to each other just now. */
  private talked(key: string, task: string): void {
    this.talks.set(`${key}\u0000${task}`, Date.now());
  }

  /**
   * Finished work the person did with its chat goes to the manager by itself, when it reviews finished work: else it would
   * wait for them to say so, and its chat would get nothing else to do. Not while they still write to each other, and not
   * a task they kept for themselves.
   */
  async returnFinished(key: string): Promise<void> {
    clearTimeout(this.returnTimers.get(key));
    this.returnTimers.delete(key);
    const { manager } = this.store.project(key);
    if (this.closed || !manager.enabled || !approves(manager)) return;
    const { board } = this.manager.context(key);
    let next: number | undefined;
    for (const [task, w] of this.withPerson(key)) {
      const view = board.byId.get(task)!;
      // Whether they still write to each other is known where its chat is.
      if (w.kept || view.status !== "review" || heldElsewhere(view.runtime)) continue;
      if (this.answering(key, w.agent)) this.talked(key, task);
      const finished = Date.parse(view.runtime.history.findLast((e) => e.type !== "note")?.ts ?? w.since);
      const at = Math.max(finished, Date.parse(w.since), this.talks.get(`${key}\u0000${task}`) ?? 0) + this.reviewAfterMs;
      if (at <= Date.now()) await this.handBack(key, task, "finished");
      else next = Math.min(next ?? at, at);
    }
    if (next === undefined || this.closed) return;
    const timer = setTimeout(() => void this.returnFinished(key).catch((e) => this.emit("warning", e)), Math.max(next - Date.now(), 0) + 50);
    timer.unref?.();
    clearTimeout(this.returnTimers.get(key));
    this.returnTimers.set(key, timer);
  }

  /** Whether a prompt a window's session got is what the tracker wrote into it, not something the person typed. */
  private trackerTyped(w: LiveWindow, prompt: string): boolean {
    const t = w.typed;
    if (!t) return false;
    if (Date.now() - t.at < TYPED_MS) return true;
    const norm = (s: string) => s.replace(/\s+/g, " ").trim();
    const a = norm(prompt);
    const b = norm(t.text);
    if (!a) return true;
    return a === b || (a.length >= 40 && b.startsWith(a.slice(0, 200))) || (b.length >= 40 && a.startsWith(b.slice(0, 200)));
  }

  /**
   * Tasks whose newest words from the person came from a phone without their fingerprint: the manager gives no
   * right for them and approves nothing. Until the task is done, or the person says something there that counts in full.
   */
  phoneWords(key: string): Set<string> {
    const all = Object.keys(this.store.phoneWords(key));
    if (!all.length) return new Set();
    try {
      const { board } = this.manager.context(key);
      const over = all.filter((task) => !board.byId.has(task) || board.byId.get(task)!.status === "done");
      const at = this.store.phoneWords(key);
      // As in "withPerson": not by a board that is behind what another computer says.
      const gone = this.tellsOthers() ? over.filter((task) => board.byId.has(task) && lastChange(board.byId.get(task)!) > (Date.parse(at[task]!) || 0)) : over;
      if (gone.length) void this.store.setPhoneWords(key, gone, null).catch(() => undefined);
      return new Set(all.filter((task) => !over.includes(task)));
    } catch {
      return new Set(all);
    }
  }

  /** The person said something at the computer, or with a key that asks for them: these tasks are no longer marked. */
  async personConfirms(key: string, tasks: string[]): Promise<void> {
    await this.store.setPhoneWords(key, tasks, null);
  }

  /**
   * Somebody's words go to a task's chat: whose they are is written down before the chat has them, as the
   * manager may look at any moment. "How is it going?" says nothing. When they did not get there, it is as before.
   */
  private async spoken(key: string, task: string, by: PersonKey | undefined, text: string, send: () => Promise<RunSummary>): Promise<RunSummary> {
    if (!by || asksStatus(text)) return send();
    const before = this.store.phoneWords(key)[task];
    if (by === "everyday") await this.store.setPhoneWords(key, [task], now());
    try {
      const sent = await send();
      // A chat that did not start has not heard it.
      if (by === "strong" && sent.state !== "failed") await this.personConfirms(key, [task]);
      return sent;
    } catch (e) {
      if (by === "everyday") await this.store.setPhoneWords(key, [task], before ?? null).catch(() => undefined);
      throw e;
    }
  }

  /** Tasks held back until a time that has not come yet. */
  heldBack(key: string): Map<string, Later> {
    const now = Date.now();
    return new Map(Object.entries(this.store.later(key)).filter(([, l]) => Date.parse(l.at) > now));
  }

  /**
   * Holds a task back until a time ("we look at it tomorrow at 10"), or (null) lets it go: until then
   * automatic dispatch does not send it and the manager leaves it alone; at that time it goes first.
   * Not for a task a chat is at work on.
   */
  async holdUntil(key: string, task: string, at: string | null, by: HeldBy, note?: string): Promise<PublicRunners> {
    const view = this.manager.context(key).board.byId.get(task);
    if (!view) throw new HttpError(404, `Unknown task "${task}"`);
    if (at === null) await this.store.setLater(key, task, null);
    else {
      const when = Date.parse(at);
      if (Number.isNaN(when)) throw new HttpError(400, `"${at}" is not a date and time.`);
      if (when <= Date.now()) throw new HttpError(400, "That time has passed already.");
      if (when > Date.now() + 366 * 86_400_000) throw new HttpError(400, "At most a year ahead.");
      this.manager.refuseElsewhere(key, task);
      if (view.status === "dispatched" || view.status === "in_progress") throw new HttpError(409, `${task} is with a chat at work now: stop it first, or let it finish.`);
      if (view.status === "done" || view.status === "review") throw new HttpError(409, `${task} is finished.`);
      const agent = view.runtime.agent ?? view.task.agent;
      if (view.status === "blocked" && this.isBusy(key, agent)) throw new HttpError(409, `${task}'s chat is at work on it now: let it finish its turn first.`);
      const text = note?.trim();
      await this.store.setLater(key, task, { at: new Date(when).toISOString(), ...heldBy(by), ...(text && { note: text.slice(0, 300) }) });
      // A task its chat started and that waits: the chat lets it go (it takes other work meanwhile), and
      // the task goes to it again at that time.
      if (view.status === "blocked") {
        const d = new Date(when);
        const pad = (n: number) => String(n).padStart(2, "0");
        const until = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
        await this.manager.addEvent(key, { type: "reopened", task, message: `Held back until ${until}: ${agent} lets it go until then, and it is sent again at that time.` }, "runner");
      }
    }
    this.armLater(key);
    this.emit("runners", { key });
    this.scheduleAuto(key);
    return { ...this.publicSettings(this.store.project(key)), firstUp: this.firstUp(key) };
  }

  /**
   * Holds back a task that is about to be added (the manager adds work for later): held from the
   * moment it exists, so automatic dispatch never sends it before its time.
   */
  async holdBeforeAdding(key: string, task: string, at: string, by: HeldBy, note?: string): Promise<void> {
    const when = Date.parse(at);
    if (Number.isNaN(when) || when <= Date.now()) throw new Error(`"${at}" is not a time to come.`);
    if (when > Date.now() + 366 * 86_400_000) throw new Error("At most a year ahead.");
    const text = note?.trim();
    await this.store.setLater(key, task, { at: new Date(when).toISOString(), ...heldBy(by), ...(text && { note: text.slice(0, 300) }) });
    this.armLater(key);
  }

  /** Wakes automatic dispatch when the next task held back comes due. */
  private armLater(key: string): void {
    clearTimeout(this.laterTimers.get(key));
    const next = [...this.heldBack(key).values()].map((l) => Date.parse(l.at)).sort((a, b) => a - b)[0];
    if (next === undefined || this.closed) return;
    const timer = setTimeout(() => {
      this.laterTimers.delete(key);
      this.emit("runners", { key });
      this.scheduleAuto(key);
      this.armLater(key);
    }, Math.min(Math.max(next - Date.now() + 500, 1000), 6 * 3_600_000));
    timer.unref?.();
    this.laterTimers.set(key, timer);
  }

  /** Sets or clears (null) the person's template for new chats: of this project, or of all projects. */
  async saveNewChat(key: string, scope: "project" | "all", input: unknown): Promise<PublicRunners> {
    this.manager.context(key);
    try {
      await this.store.setNewChat(key, scope, input);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    this.emit("runners", { key });
    return { ...this.publicSettings(this.store.project(key)), firstUp: this.firstUp(key) };
  }

  /**
   * A chat just added starts from the person's template (this project's, else the one for all
   * projects): all of it when the chat's CLI is the template's or it has none, else what does not
   * depend on the CLI (access, conversations, plan approval, locks) with its own CLI. Without a
   * template it only gets its CLI. Returns its run settings, or null when nothing was set.
   */
  async startNewChat(key: string, agentId: string, tool?: string): Promise<ChatRunner | null> {
    this.manager.context(key);
    const template = this.store.templateFor(key);
    const patch = template ? fromTemplate(template, tool) : tool && PROVIDER_INFO[tool as ProviderId] ? { provider: tool as ProviderId } : null;
    if (!patch) return null;
    return this.saveChat(key, agentId, patch);
  }

  /** Tasks put first that no chat has started yet, in order. */
  firstUp(key: string): string[] {
    let board;
    try {
      board = this.manager.context(key).board;
    } catch {
      return [];
    }
    return this.store.firstUp(key).filter((id) => {
      const status = board.byId.get(id)?.status;
      return status === "waiting" || status === "ready";
    });
  }

  /**
   * Puts tasks first, in this order (an empty list clears it): automatic dispatch gives them to a free
   * chat that can take them before any other ready task. Only tasks no chat has started.
   */
  async setFirstUp(key: string, ids: string[]): Promise<string[]> {
    const { board } = this.manager.context(key);
    for (const id of ids) {
      const status = board.byId.get(id)?.status;
      if (!status) throw new HttpError(400, `Unknown task "${id}".`);
      if (status !== "waiting" && status !== "ready") throw new HttpError(409, `Task ${id} is ${status}; only a task no chat has started is put first.`);
    }
    await this.store.setFirstUp(key, ids);
    this.emit("runners", { key });
    this.scheduleAuto(key);
    return this.firstUp(key);
  }

  /** The person removes facts that are wrong or out of date (by their text), or all of them. */
  async removeFacts(key: string, texts: string[] | "all"): Promise<Fact[]> {
    this.manager.context(key);
    const facts = await this.store.removeFacts(key, texts);
    this.emit("runners", { key });
    return facts;
  }

  // ---- runs -------------------------------------------------------------------------------------

  /** Whether a chat has a run going on. */
  /** The folders a chat works in now: where its program was started, and those the person added for it. None when it does not run. */
  foldersOf(key: string, agentId: string): string[] {
    const at = [this.activeFor(key, agentId)?.workdir, this.terminals.of(key, agentId)?.workdir].filter((d) => d !== undefined);
    return at.length ? [...at, ...splitDirs(this.store.chat(key, agentId).extraDirs), ...splitDirs(this.store.project(key).extraDirs)] : [];
  }

  isBusy(key: string, agentId: string): boolean {
    return Boolean(this.activeFor(key, agentId)) || Boolean(this.terminals.of(key, agentId)?.busy);
  }

  /**
   * What each run of a project is doing now, for the manager: how long it has run, how long it has
   * been quiet, its last lines, a command it waits for in the background, its process and its log.
   */
  health(key: string): RunHealth[] {
    const out: RunHealth[] = [];
    const minutes = (from: number) => Math.max(0, Math.round((Date.now() - from) / 60_000));
    const lastLines = (r: Run | undefined) => (r ? r.log.slice(-3).map((l) => clip(l, 220)) : []);
    for (const r of this.runs.values()) {
      if (r.key !== key || r.state !== "running") continue;
      // A command it left in the background, with nothing after it: it waits for that.
      const lastTool = [...r.log].reverse().find((l) => /^\d\d:\d\d:\d\d (⚙|⏳) /.test(l));
      out.push({
        run: r.id,
        agent: r.agent,
        task: r.task,
        provider: r.provider,
        where: "background",
        minutes: minutes(Date.parse(r.startedAt)),
        quiet: minutes(r.lastOutputAt ?? Date.parse(r.startedAt)),
        last: lastLines(r),
        ...(lastTool && / ⏳ /.test(lastTool) && { waitsFor: clip(lastTool.slice(9).replace(/^⏳\s*/, "").split(" · in the background:")[0]!, 220) }),
        ...(r.child?.pid && { pid: r.child.pid }),
        log: path.join(this.runsDir, `${r.id}.log`),
      });
    }
    for (const w of this.terminals.list()) {
      if (w.key !== key || !this.terminals.alive(w)) continue;
      const r = this.runs.get(w.current);
      let pid: number | undefined;
      try {
        pid = Number(readFileSync(this.terminals.file(w.run, "pid"), "utf8").trim()) || undefined;
      } catch {
        pid = undefined;
      }
      out.push({
        run: w.current,
        agent: w.agent,
        task: w.task,
        provider: "claude",
        where: "terminal",
        minutes: minutes(Date.parse(r?.startedAt ?? w.openedAt)),
        ...(w.relay === true && !w.unkept && { quiet: minutes(w.changedAt) }),
        last: lastLines(r),
        window: {
          busy: w.busy,
          ...(w.question && { question: w.question.text }),
          ...(w.relay !== undefined && { relay: w.relay }),
          ...(w.usage && { usage: w.usage }),
          ...(w.autoContinue && { limited: true }),
          ...(w.stuck && { stuck: true }),
          ...(w.unkept && { unkept: true }),
          ...(w.watchUntil && w.watchUntil > Date.now() && { watching: `${w.watchWhat ?? "what it started"} until ${new Date(w.watchUntil).toTimeString().slice(0, 5)}` }),
        },
        ...(pid && { pid }),
        ...(w.relay === true && { log: this.terminals.file(w.run, "screen") }),
      });
    }
    return out;
  }

  /** Chats the person stopped, which automatic dispatch leaves alone. */
  isHeld(key: string, agentId: string): boolean {
    return this.held.has(`${key}:${agentId}`);
  }

  private activeFor(key: string, agentId: string): Run | undefined {
    return [...this.runs.values()].find((r) => r.key === key && r.agent === agentId && r.state === "running");
  }

  /** The accounts that wait for their usage limit now, by their program's name. */
  waitingAccounts(): VitalLimit[] {
    return limitsSaid([...this.limits.values()].filter((l) => l.until > Date.now()).map((l) => ({ cli: l.cli, until: new Date(l.until).toISOString(), known: l.known })));
  }

  /** Runs going on in every project. */
  activeTotal(): number {
    return [...this.runs.values()].filter((r) => r.state === "running").length + this.terminals.list().filter((w) => w.busy || w.question).length;
  }

  /** Whether as many chats work on this computer as may at once, over all projects: nothing begins by itself then. */
  private get computerFull(): boolean {
    return this.store.atOnce !== undefined && this.activeTotal() >= this.store.atOnce;
  }

  private refuseFull(): void {
    if (this.computerFull) throw new ComputerFull(this.store.atOnce!);
  }

  /** The person says how many chats may work on this computer at once, over all projects; null: only each project's own number counts. */
  async setAtOnce(n: number | null): Promise<void> {
    try {
      await this.store.setAtOnce(n);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    this.roomAgain();
  }

  /** There may be room on this computer again: for what waited for it in any project, those with the fewest chats at work first. */
  private roomAgain(but?: string): void {
    for (const place of [...this.afterLimit]) {
      if (this.closed || this.computerFull) break;
      this.afterLimit.delete(place);
      const [key, task] = place.split("\u0000") as [string, string];
      try {
        const view = this.manager.context(key).board.byId.get(task);
        if (view) void this.goOnAfterLimit(key, view);
      } catch {
        // The project is no longer open.
      }
    }
    const keys = this.manager.keys().filter((k) => k !== but);
    for (const key of keys.sort((a, b) => this.activeCount(a) - this.activeCount(b))) this.scheduleAuto(key, true);
  }

  private activeCount(key: string): number {
    // Terminal windows at work count too: the project's limit holds for them.
    return [...this.runs.values()].filter((r) => r.key === key && r.state === "running").length + this.terminals.active(key);
  }

  /** Sends a task to a chat: starts or continues the chat's session with the task prompt. */
  async start(key: string, taskId: string, agentId?: string, options: StartOptions = {}): Promise<RunSummary> {
    const { board } = this.manager.context(key);
    if (!board.byId.has(taskId)) throw new HttpError(404, `Unknown task "${taskId}"`);
    this.manager.refuseElsewhere(key, taskId);
    const ready = board.byId.get(taskId)!.status === "ready";
    if (options.auto && !options.retried && ready) this.refuseNotNow(key, taskId);
    // From here on it is not sent to another computer: that is looked up in the same moment (see "free").
    const place = `${key}\u0000${taskId}`;
    this.starting.set(place, (this.starting.get(place) ?? 0) + 1);
    try {
      const run = await this.begin(key, taskId, agentId, options);
      if (ready && this.together(key)) await this.placed(key, taskId, options.why ?? (options.auto ? "manager" : "person"));
      return run;
    } finally {
      const left = this.starting.get(place)! - 1;
      if (left) this.starting.set(place, left);
      else this.starting.delete(place);
    }
  }

  private async begin(key: string, taskId: string, agentId: string | undefined, options: StartOptions): Promise<RunSummary> {
    const { project, board } = this.manager.context(key);
    const stops = this.stops.get(key);
    const view = board.byId.get(taskId)!;
    if (!HOLDING.has(view.status) && !view.resumes && needsSignIn(view.task) && !this.mainHere(key)) {
      throw new HttpError(409, `${taskId} needs your own sign-ins, so it goes to a chat on your main computer only, and this one is not it (Settings → Cloud).`);
    }
    // A new task that begins by itself: not before the computers that could begin it too know of it. What the person
    // starts begins at once, and what a chat here has already goes on.
    const first = options.auto && !options.told && view.status === "ready" && !view.resumes ? this.tellsFirst(key) : undefined;
    if (first === "wait") throw new HttpError(409, `The hub cannot be reached, so ${taskId} waits: it could begin on another computer too.`);
    const told = options.told ?? (first && (() => first.tell()));
    const settings = this.store.project(key);
    const runnable = (a: string) => (settings.chats[a]?.provider ?? "manual") !== "manual";
    const eligible = [view.task.agent, ...view.task.alsoAgents];
    const agent =
      agentId ??
      (HOLDING.has(view.status) && view.runtime.agent ? view.runtime.agent : undefined) ??
      view.candidates.find(runnable) ??
      eligible.find(runnable);
    if (!agent || !project.agents.some((a) => a.id === agent)) throw new HttpError(400, "No chat with a runner can take this task.");
    if (!options.auto) this.held.delete(`${key}:${agent}`);
    // A chat the person talks with about a task gets no other work by itself until that is done or handed back.
    if (options.auto) {
      const talk = this.talksWith(key).get(agent)?.find((t) => t !== taskId);
      if (talk) throw new HttpError(409, `${agent} talks with the person about ${talk}: no other work goes to it until that is done or handed back.`);
    }
    const runner = this.store.chat(key, agent);
    if (runner.provider === "manual") throw new HttpError(409, "This chat is run by hand. Set up how it runs first, or copy the prompt.");
    this.refuseRunning(key, taskId);
    if (this.activeFor(key, agent)) throw new HttpError(409, "This chat is busy with another run.");
    const heldByOther = HOLDING.has(view.status) && view.runtime.agent && view.runtime.agent !== agent;
    if (view.status === "done" || view.status === "review" || heldByOther) {
      throw new HttpError(409, `Task ${taskId} is ${view.status}${heldByOther ? ` with ${view.runtime.agent}` : ""}.`);
    }
    if (view.status === "waiting") throw new HttpError(409, `Task ${taskId} still waits for its dependencies.`);
    // What begins by itself; not one that starts over at once, as it was at work already.
    const room = options.auto === true && !options.retried;
    if (room) this.refuseFull();
    if (!eligible.includes(agent) && !HOLDING.has(view.status)) throw new HttpError(400, `Chat ${agent} cannot take task ${taskId}.`);
    const limit = this.limits.get(limitKeyOf(runner));
    if (options.auto && limit) {
      throw new HttpError(409, `${limit.cli} waits for its usage limit until ${new Date(limit.until).toISOString()}.`);
    }

    // Saving mode (or a chat set to a session per task): the task's own conversation, or a new one.
    // Otherwise the chat's one conversation, where it remembers every earlier task.
    const ownSession = settings.saving === true || runner.session === "perTask";
    const lost = this.notHeard(key, taskId, agent);
    const known = ownSession ? this.store.taskSession(key, agent, taskId) : runner.session === "keep" ? runner.sessionId : undefined;
    const resume = lost?.fresh && lost.fresh === known ? undefined : known;
    // Work on it began, unless all that was sent of it never got there.
    const began = lost ? lost.began === true : (view.status === "blocked" || view.status === "failed") && view.runtime.agent === agent;
    const parts: string[] = [];
    // The chat's session prompt (shared context, protocol): given when a conversation starts, and
    // again to a conversation that goes on when it changed since (or the tracker has no record).
    const bootstrap = renderBootstrapPrompt(project, agent).trim();
    const promptHash = bootstrap ? createHash("sha1").update(bootstrap).digest("hex") : undefined;
    let sessionPrompt: string | undefined;
    if (!resume) {
      if (bootstrap) {
        parts.push(bootstrap);
        sessionPrompt = promptHash;
      }
    } else if (bootstrap) {
      const seen = this.store.sessionPrompt(key, agent, resume);
      if (!seen || seen.session !== resume || seen.hash !== promptHash) {
        parts.push(`${SESSION_PROMPT_CHANGED}\n\n${bootstrap}`);
        sessionPrompt = promptHash;
      }
    }
    parts.push(runnerPreamble(taskId, runner, project.settings.language === "tr" ? "Turkish" : "English", this.promptFiles(key).tell));
    // Saving mode: what other chats already checked, so this one does not check it again.
    const facts = settings.saving === true ? this.store.facts(key) : [];
    if (facts.length) parts.push(factsBlock(facts));
    parts.push(renderTaskPrompt(project, taskId, { serverUrl: this.manager.serverUrl, reportCommand: this.promptFiles(key).reportCommand, agentId: agent }));
    // The chat stopped this task until other tasks were done; they are, so it picks up where it stopped.
    if (view.resumes?.length) {
      const done = view.resumes.map((id) => {
        const v = board.byId.get(id);
        const summary = v?.runtime.summary ? `: ${clip(v.runtime.summary, 400)}` : "";
        return `- ${id} (${v?.task.title ?? id})${summary}${v?.runtime.pr ? ` · PR: ${v.runtime.pr}` : ""}`;
      });
      parts.push(
        `THE TASKS YOU WAITED FOR ARE DONE\n${done.join("\n")}\nContinue task ${taskId} where you stopped. You may have worked on other tasks in the meantime: first go back to this task's branch and folder and check its state (git status, git log), then go on.`,
      );
    }
    // Sent again after it was stopped, failed or hit a limit: go on from where it got to.
    else if (began) {
      parts.push(
        resume
          ? `YOU ALREADY WORKED ON TASK ${taskId} IN THIS CONVERSATION and were interrupted. Continue where you stopped; do not redo the steps you finished.`
          : `TASK ${taskId} WAS STARTED BEFORE and interrupted. First check what is already done in the working folder (git status, git diff, the files the task names), then continue from there; do not redo finished work.`,
      );
    }
    const extra = options.auto ? asRemoteMessage(options.extra ?? "") : options.extra?.trim();
    if (extra) parts.push(`ADDITIONAL INSTRUCTIONS FROM THE PERSON (they take precedence):\n${extra}`);
    // The task goes to this chat only: another chat's window still on it ends.
    await this.releaseTask(key, taskId, agent);
    const prompt = parts.join("\n\n---\n\n");
    const started = await this.spoken(key, taskId, extra ? options.person : undefined, extra ?? "", () =>
      this.launch({ key, task: taskId, agent, runner, prompt, resume, kind: "task", auto: options.auto === true, sessionPrompt, began, retried: options.retried, extra, stops, told, room, free: options.auto === true && view.status === "ready" }),
    );
    await this.began(key, taskId);
    return started;
  }

  private refuseRunning(key: string, task: string): void {
    if ([...this.runs.values()].some((r) => r.key === key && r.task === task && r.state === "running")) throw new HttpError(409, `Task ${task} is already running.`);
  }

  /** A task put first leaves that list once it starts; so does one held back until a time. */
  async began(key: string, task: string): Promise<void> {
    const first = this.store.firstUp(key);
    if (first.includes(task)) await this.store.setFirstUp(key, first.filter((id) => id !== task)).catch(() => undefined);
    if (task in this.store.later(key)) await this.store.setLater(key, task, null).catch(() => undefined);
  }

  /**
   * The others have to know that a task began here before the chat does anything: one that another computer sent here, and
   * one that begins by itself where another computer could take the project over (tellsFirst). When they cannot be told, or one of them began it first, the chat does not begin, and the task is let go again.
   */
  private async tellOthers(run: Run, told: () => Promise<void>): Promise<void> {
    // Not any more when another computer began it first, or the person took it back meanwhile.
    const ours = () => {
      const v = this.manager.context(run.key).board.byId.get(run.task);
      return v !== undefined && HOLDING.has(v.status) && !heldElsewhere(v.runtime) && v.runtime.agent === run.agent;
    };
    try {
      await told();
      if (!ours()) throw new Error(`${run.task} is not with this computer any more`);
    } catch (e) {
      // The app closes: it is let go when it starts again (see init), as its process may end before that is written.
      if (this.closed && run.begun === "no") throw e;
      this.runs.delete(run.id);
      run.file?.end();
      if (ours()) await this.letGo(run, "It did not begin here after all: the other computers could not be told.");
      this.emit("runners", { key: run.key });
      throw e;
    }
  }

  /**
   * A task the others were to be told of, and that did not begin, is free again: from right after it was sent. By
   * the time this is known, the person may have begun it on another computer, and that comes after it.
   */
  private async letGo({ key, task }: Pick<Run, "key" | "task">, message: string): Promise<void> {
    const sent = this.manager.context(key).board.byId.get(task)?.runtime.history.findLast((e) => e.type === "dispatched");
    await this.manager.addEvent(key, { type: "reopened", task, message }, "runner", sent && new Date(Date.parse(sent.ts) + 1));
  }

  /**
   * The last look before a run's program starts: false when it was stopped since the task was marked as sent (by the
   * person, the manager, or the app that closed). Its program does not start then, and the task waits, as with a run
   * that is stopped later. One the others were being told of is let go when the app starts again.
   */
  private async mayStart(run: Run): Promise<boolean> {
    if (run.begun && !run.stopRequested) {
      // On the disk before it starts: from here on nobody can say that it did not, and it is never let go by itself.
      run.begun = "maybe";
      try {
        await this.writeActive();
      } catch (e) {
        await this.finish(run, { ok: false, error: `It did not start, as that could not be written down: ${(e as Error).message}`, final: "" });
        return false;
      }
      // The app closed meanwhile. Not when the person stopped it: that took the mark away.
      if (this.closed && run.begun) {
        run.begun = "no";
        await this.persistActive();
      }
    }
    if (!run.stopRequested) return true;
    if (run.begun) await this.forgetDeadSession(run, "").catch((e) => this.emit("warning", e));
    else await this.finishUnstarted(run);
    return false;
  }

  /**
   * Continues a chat's session with the person's message (an answer, an approval, a correction). A text
   * never picks an option in a Terminal window: the chat may have written it (see pickOnCard).
   * "person": the words are the person's, and what the key they came with says of them. "option": the person
   * only picked one the chat gave, so the words are the chat's.
   */
  async reply(key: string, agentId: string, message: string, taskId?: string, options: { extraTools?: string[]; auto?: boolean; person?: PersonKey; option?: boolean; room?: boolean; reopens?: boolean } = {}): Promise<RunSummary> {
    // The person's own words, or the manager's: those are no command of the chat's CLI, in the background too.
    const text = options.person ? message.trim() : asRemoteMessage(message);
    if (!asMessage(text)) throw new HttpError(400, "The reply is empty.");
    const { board } = this.manager.context(key);
    const runner = this.store.chat(key, agentId);
    if (runner.provider === "manual") throw new HttpError(409, "This chat is run by hand.");
    if (this.activeFor(key, agentId)) throw new HttpError(409, "This chat is still working.");
    this.held.delete(`${key}:${agentId}`);
    const last = [...this.runs.values()].reverse().find((r) => r.key === key && r.agent === agentId);
    const holding = holdsHere(board, agentId);
    const task = taskId ?? (holding.length === 1 ? holding[0] : last?.task) ?? holding[0];
    if (!task) throw new HttpError(409, "This chat holds no task to reply about.");
    this.manager.refuseElsewhere(key, task);
    // Each user has conversations of its own: one from before the setting changed is not there.
    const sameUser = (last?.chatsUser === true) === (this.store.project(key).chatsUser === true);
    const sameTask = last?.task === task && sameUser && last.sessionId ? last.sessionId : undefined;
    // Saving mode: the task's own conversation; otherwise the chat's one conversation.
    const ownSession = this.store.project(key).saving === true || runner.session === "perTask";
    const lost = this.notHeard(key, task, agentId);
    const known = (ownSession ? (this.store.taskSession(key, agentId, task) ?? sameTask) : sameTask) ?? runner.sessionId;
    // A conversation whose first text never got there does not exist: a new one begins.
    const resume = lost?.fresh && lost.fresh === known ? undefined : known;
    if (!resume && !lost) throw new HttpError(409, "There is no session to continue yet. Send the task first.");
    // Steps allowed for this one run (Claude Code rules), on top of the chat's own.
    const extra = runner.provider === "claude" ? (options.extraTools ?? []) : [];
    const forRun = extra.length ? { ...runner, allowedTools: [runner.allowedTools ?? "", ...extra].filter(Boolean).join("\n") } : runner;
    const stops = this.stops.get(key);
    // What a window ended before goes along, whoever writes: the chat knows nothing of it yet.
    const prompt = !lost ? text : options.reopens ? `${text}\n\n---\n\n${lost.text}` : `${lost.text}\n\n---\n\n${text}`;
    const given = lost && options.reopens ? lost.text : prompt;
    const sent = await this.spoken(key, task, options.option && options.person === "everyday" ? undefined : options.person, text, () =>
      this.launch({ key, task, agent: agentId, runner: forRun, prompt, given, lost, resume, kind: "reply", auto: options.auto === true, person: options.person, extra: text, stops, room: options.room }),
    );
    // The person wrote to the chat from the app: the task is theirs until they hand it back (which
    // they may do in the same words, "yöneticiye raporla").
    if (options.person && !options.auto) {
      if (handsToManager(text)) await this.handBack(key, task, "chat");
      else if (asksStatus(text)) await this.personAsks(key, task, agentId);
      else await this.personTakes(key, task, agentId, "app");
    }
    return sent;
  }

  /**
   * What a chat was sent for a task and never took: its window ended before, or the text could not be written into it.
   * Nothing while the window that carries it is open: it gets there yet.
   */
  private notHeard(key: string, task: string, agent: string): Unheard | undefined {
    const kept = this.store.unheard(key)[task];
    if (kept?.agent !== agent) return undefined;
    return this.terminals.of(key, agent)?.current === kept.run ? undefined : kept;
  }

  /** A turn goes on in a window: its chat has what was written there last. A text the person typed, or Claude Code's own, does not say that. */
  private async heard(signal: HookSignal): Promise<void> {
    if (!signal.sessionId || (signal.event !== "prompt" && signal.event !== "tool" && signal.event !== "stop")) return;
    const w = this.terminals.list().find((x) => x.sessionId === signal.sessionId);
    if (!w) return;
    const said = signal.event === "prompt" ? (signal.message?.trim() ?? "") : "";
    if (/^[/<]/.test(said) || (said && w.typed && !this.trackerTyped(w, said))) return;
    const run = w.typed?.run ?? w.current;
    for (const [task, kept] of Object.entries(this.store.unheard(w.key))) {
      if (kept.agent !== w.agent || kept.run !== run) continue;
      if (kept.prompt) await this.store.setSessionPrompt(w.key, w.agent, signal.sessionId, kept.prompt);
      await this.store.setUnheard(w.key, task, null);
    }
  }

  private async launch(input: {
    key: string;
    task: string;
    agent: string;
    runner: ChatRunner;
    prompt: string;
    resume: string | undefined;
    kind: "task" | "reply";
    auto: boolean;
    person?: PersonKey;
    /** Hash of the session prompt this run gives the conversation, to record once its session is known. */
    sessionPrompt?: string;
    /** What of the prompt is given again when its window ends before the chat took it (all of it, unless said). */
    given?: string;
    /** What is in the prompt from a window that ended before. */
    lost?: Unheard;
    /** The chat had worked on the task before. */
    began?: boolean;
    /** It starts over after the conversation it was to continue turned out to be gone. */
    retried?: boolean;
    /** The person's own words in it (their reply, or what they added to the task): given again if it starts over. */
    extra?: string;
    /** How many times everything was stopped when it was asked for (see `stops`). */
    stops: number | undefined;
    told?: () => Promise<void>;
    /** Only while there is room on this computer (see `ComputerFull`). */
    room?: boolean;
    /** It begins by itself, as nobody had it: only while that is so (see `TakenMeanwhile`). */
    free?: boolean;
  }): Promise<RunSummary> {
    const { key, task, agent, runner, prompt, resume, kind, auto, sessionPrompt } = input;
    // Once the session is known: the prompt it read, and the conversation this task has.
    const readPrompt = (session: string | undefined, hears = false) => {
      if (!session) return;
      if (sessionPrompt && !hears) void this.store.setSessionPrompt(key, agent, session, sessionPrompt).catch(() => undefined);
      void this.store.setTaskSession(key, agent, task, session).catch(() => undefined);
    };
    const ctx = this.manager.context(key);
    const workdir = runner.workdir || defaultWorkdir(ctx.filePath, ctx.project.settings.repoPath);
    if (!isDir(workdir)) {
      throw new HttpError(
        400,
        runner.workdir
          ? `This chat's working folder was not found: ${workdir}. Choose another one in the chat's run settings.`
          : `The project's code folder does not exist yet: ${workdir} (settings.repoPath in the project file). Create it, or choose a working folder in this chat's run settings.`,
      );
    }
    const provider = runner.provider as ProviderId;
    const ownUser = this.store.project(key).chatsUser === true;
    const files = this.chatFiles(key);
    if (ownUser && provider === "deepseek") throw new HttpError(400, "DeepSeek Harness cannot run as the chats' own macOS user yet. Choose another CLI for this chat, or turn the setting off for this project.");
    // A chat that opens in a Terminal window: an interactive session the person answers.
    const terminal = provider === "claude" && runner.terminal === true;
    if (terminal && this.terminalPlatform !== "darwin") {
      throw new HttpError(400, "Opening a chat in a Terminal window works on macOS only. Turn it off in the chat's run settings.");
    }
    if (terminal && auto && !this.terminals.of(key, agent) && this.pythonMissing()) {
      throw new HttpError(409, "This chat opens in a Terminal window that the tracker cannot type in here (Python 3 was not found on this Mac): a person answers it, so send it from the board yourself.");
    }
    // One window per chat: a second one on the same conversation would run beside the first, each
    // unaware of the other (two copies of the chat, both working on the same branch). A message goes
    // into the open window; one for another conversation ends it first.
    const liveWindow = terminal ? await this.windowFor(key, agent, resume, kind) : undefined;
    const interactive = terminal ? { interactive: true, ...(files && { settings: trackerHookSettings(this.manager.serverUrl, files) }) } : {};
    let invocation: Invocation;
    const newSessionId = randomUUID();
    // The plan's repository, when the chat works elsewhere: the plan and its docs live there.
    const plan = planFolder(ctx.filePath);
    // DeepSeek's sandbox would let the chat write in that repository's .git too: it gets the folders beside it.
    const addDirs = plan === workdir || !isDir(plan) ? [] : provider === "deepseek" ? withoutGit(plan) : [plan];
    if (provider === "claude" && !ownUser) {
      const memory = claudeMemoryDir(workdir);
      if (isDir(memory)) addDirs.push(memory);
    }
    // Folders the person allowed for this chat and for every chat of the project; one that is gone
    // would stop the CLI, so it is left out.
    if (FOLDER_CLIS.has(provider)) {
      for (const dir of [...splitDirs(runner.extraDirs), ...splitDirs(this.store.project(key).extraDirs)]) {
        if (isDir(dir) && !addDirs.includes(dir) && dir !== workdir) addDirs.push(dir);
      }
    }
    // The chats' own user: asked now, as what it has may have changed, and refused rather than started as the person.
    const wantedBinary = runner.binary || PROVIDER_INFO[provider].bin || splitArgs(runner.command ?? "")[0];
    let own: UserLook | undefined;
    const leftOut: string[] = [];
    if (ownUser) {
      own = await this.chatsUser.look(wantedBinary ? [wantedBinary] : [], [workdir, ...addDirs]);
      const why = this.chatsUser.refuses(workdir, own.folders[workdir], runner.access !== "readonly");
      if (why) throw new HttpError(409, why);
      for (const dir of [...addDirs]) if (!own.folders[dir]) leftOut.push(...addDirs.splice(addDirs.indexOf(dir), 1));
      if (this.manager.chats) await this.chatsUser.writeFiles(this.manager.chats);
    }
    const through = own ? this.chatsUser.through : [];
    // In a git worktree, commits write to the repository's shared .git folder, outside the working folder: the
    // sandboxes of DeepSeek and Codex let the chat write there only what is named, which is what a commit needs.
    const sandboxed = (provider === "deepseek" || provider === "codex") && runner.access === "edit";
    const common = sandboxed ? gitCommonDir(workdir) : null;
    const git = (common && !inside(common, workdir) && gitWrites(workdir)) || undefined;
    try {
      invocation = buildInvocation({ runner, prompt, cwd: workdir, resume, newSessionId, addDirs, ...(provider === "deepseek" && { git }), ...interactive });
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    const envPath = await agentPath();
    const binary = own ? (own.programs[wantedBinary ?? ""] ?? null) : await resolveBinary(provider, invocation.command, runner.binary, envPath);
    if (!binary) {
      const name = PROVIDER_INFO[provider].name;
      if (own) throw new HttpError(400, `${name} was not found for the chats' own macOS user (${wantedBinary ?? invocation.command}). Install it and sign in once as that user (docs/chats-user.md).`);
      throw new HttpError(400, `${name} was not found (${invocation.command}). Install it, sign in once in a terminal, or set the program path in the chat's run settings.`);
    }
    if (process.platform === "win32" && /\.(cmd|bat)$/i.test(binary)) {
      throw new HttpError(400, `Windows: point the program path to the .exe of ${PROVIDER_INFO[provider].name}; .cmd launchers are not supported.`);
    }
    if (provider === "codex" && git && (await codexHasProfiles(binary, envPath, through))) {
      invocation = buildInvocation({ runner, prompt, cwd: workdir, resume, newSessionId, addDirs, git });
    }
    // Claude Code's auto mode: a safety check approves routine steps and blocks risky ones.
    if (provider === "claude" && runner.access === "edit" && runner.autoPermissions !== false && !this.autoOff.has(binary)) {
      if (await claudeHasAutoMode(binary, envPath, through)) {
        invocation = buildInvocation({ runner, prompt, cwd: workdir, resume, newSessionId, addDirs, autoMode: true, ...interactive });
      }
    }
    if (liveWindow) await this.lineFree(liveWindow);
    // Closed while it looked for the program: the chat would work on with nobody to read or stop it.
    if (this.closed) throw new HttpError(409, "The app is closing.");
    // Everything was stopped meanwhile: it has no run yet that could be stopped, so it does not start.
    if (this.stops.get(key) !== input.stops) throw new HttpError(409, "Everything was stopped before it started.");
    // Asked for twice in the same moment (the person, another computer, by itself): the first one has it. Nothing is
    // waited for from here until it is in the list.
    this.refuseRunning(key, task);
    if (this.activeFor(key, agent)) throw new HttpError(409, "This chat is busy with another run.");
    // Two projects may have looked at the same last place meanwhile.
    if (input.room) this.refuseFull();

    const id = `r-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
    const run: Run = {
      id,
      key,
      task,
      agent,
      provider,
      kind,
      auto,
      state: "running",
      startedAt: now(),
      workdir,
      sessionId: invocation.sessionId ?? resume,
      lines: 0,
      tools: 0,
      child: null,
      log: [],
      logBase: 0,
      file: null,
      stopRequested: false,
      lastProgressAt: Date.now(),
      lastUsageEmit: 0,
      freshSession: !resume && runner.session === "keep" ? invocation.sessionId : undefined,
      priorSession: runner.sessionId,
      usageBase: resume ? this.store.sessionUsage(key, resume) : undefined,
      fresh: !resume,
      retried: input.retried === true,
      ...(input.extra && { extra: input.extra }),
      limitKey: limitKeyOf(runner),
      ...(input.told && { begun: "no" as const }),
      ...(own && { chatsUser: true as const }),
    };
    // The first run on a CLI after its window reset starts a new 5-hour window.
    const windowStart = this.windows.get(run.limitKey);
    if (!windowStart || Date.now() - windowStart > WINDOW_MS) {
      this.windows.set(run.limitKey, Date.now());
      void this.persistLimits();
    }
    this.runs.set(id, run);
    this.trimRuns();
    this.errors.delete(`${key}:${agent}`);
    try {
      run.file = createWriteStream(path.join(this.runsDir, `${id}.log`), { flags: "a", mode: 0o600 });
      run.file.on("error", () => (run.file = null));
    } catch {
      run.file = null;
    }
    const name = PROVIDER_INFO[provider].name;
    this.append(run, `▶ ${name} · ${kind === "reply" ? "reply" : `task ${task}`} · ${workdir}`);
    this.append(run, `  ${path.basename(binary)} ${invocation.args.map((a) => (a.trimStart() === prompt ? "<prompt>" : a.length > 80 ? `${a.slice(0, 77)}…` : a)).join(" ")}`);
    if (own) this.append(run, `  as the macOS user ${own.user}${leftOut.length ? `, which cannot open: ${leftOut.join(", ")}` : ""}`);
    if (invocation.permissionMode === "auto") this.append(run, "  permissions: auto mode (Claude Code approves routine steps itself and blocks risky ones)");

    // On the disk before the task is marked: when the app's process ends from here on, also before the program starts,
    // the next start finds the run and the task waits for the person (see init).
    await this.persistActive();
    try {
      // To get here took a while, more on a busy computer. What a chat reported meanwhile stands, such as a question.
      if (input.free && this.manager.context(key).board.byId.get(task)?.status !== "ready") throw new TakenMeanwhile(task);
      if (kind === "task") {
        await this.manager.addEvent(key, { type: "dispatched", task, agent, message: `${auto ? "Auto-sent" : "Sent"} to ${name} (${id}).` }, "runner");
      } else {
        await this.manager.addEvent(key, { type: "started", task, agent, message: `${input.person === "everyday" ? PHONE_REPLY : REPLY_SENT}${clip(input.extra ?? prompt, 300)}` }, "runner");
      }
    } catch (e) {
      this.runs.delete(id);
      run.file?.end();
      await this.persistActive();
      throw e;
    }
    if (input.told) await this.tellOthers(run, input.told);
    if (runner.session === "keep" && invocation.sessionId && invocation.sessionId !== runner.sessionId) {
      await this.store.setSession(key, agent, invocation.sessionId);
    }
    // In a Terminal window its hooks say when the chat took the text. Until then it is kept: the window may end before.
    const hears = invocation.interactive === true && files !== undefined;
    readPrompt(run.sessionId, hears);
    if (hears) {
      const { lost } = input;
      const hash = sessionPrompt ?? lost?.prompt;
      const fresh = resume ? undefined : invocation.sessionId;
      await this.store.setUnheard(key, task, { agent, run: id, text: input.given ?? prompt, ...(fresh && { fresh }), ...(hash && { prompt: hash }), ...((input.began ?? lost?.began) && { began: true }) });
    } else await this.store.setUnheard(key, task, null);

    const ctxProject = ctx.project.project.id;
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: [path.dirname(binary), envPath].join(path.delimiter),
      NO_COLOR: "1",
      FORCE_COLOR: "0",
      TERM: process.env.TERM && process.env.TERM !== "dumb" ? process.env.TERM : "xterm-256color",
      AITRACK_SERVER: this.manager.serverUrl,
      ...(files && { AITRACK_CHAT_KEY_FILE: files.keyFile }),
      ...chatTokenEnv(files, key, agent),
      AITRACK_PROJECT: ctxProject,
      AITRACK_CHAT: agent,
      AITRACK_TASK: task,
      AITRACK_RUN: id,
    };
    delete env.ELECTRON_RUN_AS_NODE;

    // One that opens a window looks once more right before that.
    const opens = invocation.interactive && !liveWindow;
    if ((run.stopRequested || !opens) && !(await this.mayStart(run))) return this.summary(run);

    if (invocation.interactive) {
      if (liveWindow) await this.writeToWindow(run, liveWindow, prompt);
      else await this.handToTerminal(run, invocation, { binary, prompt, path: env.PATH ?? envPath, app: terminalAppName(runner.terminalApp), project: ctxProject, dirs: addDirs, model: runner.model, files, ...(own && { through, home: own.home }) });
      return this.summary(run);
    }

    const parser = new OutputParser(invocation.format);
    const stderrTail: string[] = [];
    let startedReported = kind === "reply";
    let child: ChildProcess;
    try {
      writeInvocationFiles(invocation);
      const [program, ...args] = [...through, binary, ...invocation.args];
      child = spawn(program!, args, {
        cwd: workdir,
        env,
        stdio: ["pipe", "pipe", "pipe"],
        detached: process.platform !== "win32",
        windowsHide: true,
      });
    } catch (e) {
      await this.finish(run, { ok: false, error: (e as Error).message, final: "" });
      return this.summary(run);
    }
    run.child = child;
    this.emit("run", { key, run: this.summary(run) });

    // Nothing is waited for until all of this listens: a program may be done within milliseconds, and an
    // end nobody heard leaves its task at work for ever.
    child.stdin?.on("error", () => undefined);
    if (invocation.stdin !== undefined) child.stdin?.end(invocation.stdin);
    else child.stdin?.end();

    const markStarted = () => {
      if (startedReported) return;
      startedReported = true;
      void this.manager
        .addEvent(key, { type: "started", task, agent, message: `${name} is working on it.` }, "runner")
        .catch((e) => this.emit("warning", e));
    };

    if (child.stdout) {
      createInterface({ input: child.stdout }).on("line", (line) => {
        for (const ev of parser.feed(line)) {
          if (ev.kind === "mode") {
            if (invocation.permissionMode === "auto" && ev.mode !== "auto" && !this.autoOff.has(binary)) {
              this.autoOff.set(binary, ev.mode);
              this.append(
                run,
                `! Claude Code could not use auto mode here and runs in "${ev.mode}" mode. Edits in the chat's folders and the usual work commands still run; the next runs use the usual permissions.`,
              );
            }
          } else if (ev.kind === "session") {
            run.sessionId = ev.id;
            markStarted();
            if (runner.session === "keep") void this.store.setSession(key, agent, ev.id).catch(() => undefined);
            readPrompt(ev.id);
            this.emit("run", { key, run: this.summary(run) });
          } else if (ev.kind === "activity") {
            markStarted();
            run.lastActivity = clip(ev.text, 300);
            this.append(run, ev.text);
          } else if (ev.kind === "message") {
            markStarted();
            if (!ev.partial) {
              run.lastMessage = clip(ev.text, 2000);
              this.append(run, `» ${ev.text}`);
              this.maybeProgress(run, ev.text);
            }
          } else if (ev.kind === "error") {
            this.append(run, `! ${ev.text}`);
          } else if (ev.kind === "usage" || ev.kind === "tool") {
            run.tools = parser.tools;
            const had = run.usage?.model;
            run.usage = runUsage(run.provider, parser.usage, run.usageBase);
            if (run.provider === "claude" && run.usage?.model && run.usage.model !== had) this.ranModel(runner.model, run.usage.model, Date.parse(run.startedAt));
            if (Date.now() - run.lastUsageEmit > 3000) {
              run.lastUsageEmit = Date.now();
              this.emit("run", { key, run: this.summary(run) });
            }
          }
        }
      });
    }
    if (child.stderr) {
      createInterface({ input: child.stderr }).on("line", (line) => {
        if (!line.trim()) return;
        stderrTail.push(line);
        if (stderrTail.length > 40) stderrTail.shift();
        this.append(run, `! ${line}`);
      });
    }

    let settled = false;
    const settle = (code: number | null, error?: string) => {
      if (settled) return;
      settled = true;
      const result = parser.result;
      const ok = !error && code === 0 && (result ? result.ok : true);
      // A bare code ("error_during_execution") says little: what the CLI wrote about it comes first.
      const failed = result && !result.ok ? result.error : undefined;
      const said = parser.errors.filter((e) => e !== failed).pop() || stderrTail.slice(-3).join(" ").trim();
      const bare = Boolean(failed && /^[a-z]+(?:_[a-z]+)+$/.test(failed));
      const reason = error ?? (failed ? (bare && said ? `${said} (${failed})` : failed) : said) ?? "";
      run.tools = parser.tools;
      run.usage = runUsage(run.provider, parser.usage, run.usageBase);
      // What the CLI counts for the whole conversation: the next run in it shows only what it adds.
      const whole = conversationUsage(run.provider, parser.usage);
      if (run.sessionId && whole) void this.store.setSessionUsage(key, run.sessionId, whole).catch(() => undefined);
      if (parser.denials.length) run.denials = [...parser.denials];
      if (!ok && invocation.permissionMode === "auto" && !parser.mode && AUTO_MODE_ERROR.test(reason)) this.autoOff.set(binary, "error");
      void this.finish(run, {
        ok,
        error: ok ? undefined : clip(reason || `${name} exited with code ${code}`, 2000),
        final: parser.finalMessage(),
      }).catch((e) => this.emit("warning", e));
    };
    child.on("error", (e) => settle(null, (e as Error).message));
    child.on("close", (code) => settle(code));
    await this.persistActive();
    return this.summary(run);
  }

  private maybeProgress(run: Run, text: string): void {
    if (Date.now() - run.lastProgressAt < PROGRESS_EVERY_MS) return;
    run.lastProgressAt = Date.now();
    void this.manager
      .addEvent(run.key, { type: "progress", task: run.task, agent: run.agent, message: clip(text, 500) }, "runner")
      .catch(() => undefined);
  }

  /**
   * Opens a run in a Terminal window instead of running it here. The launcher holds no key, only what
   * this chat shows that it is itself (chatToken), and deletes itself; the prompt goes in a file of its own that only this user can read, which the launcher deletes once
   * read. From then on the session is the person's: the board follows it through hooks.
   */
  private async handToTerminal(
    run: Run,
    invocation: Invocation,
    input: { binary: string; prompt: string; path: string; app: string; project: string; dirs: string[]; model?: string; files?: ChatFiles; through?: string[]; home?: string },
  ): Promise<void> {
    const dir = this.terminals.dir;
    const promptFile = path.join(dir, `${run.id}.prompt`);
    const script = path.join(dir, `${run.id}.command`);
    const relay = path.join(dir, "relay.py");
    run.pidFile = path.join(dir, `${run.id}.pid`);
    let opened: LiveWindow | undefined;
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await writeFile(relay, RELAY, { mode: 0o600 });
      await writeFile(promptFile, promptArgument(input.prompt), { mode: 0o600 });
      await writeFile(
        script,
        terminalScript({
          cwd: run.workdir,
          binary: input.binary,
          args: invocation.args,
          promptFile,
          path: input.path,
          env: { AITRACK_SERVER: this.manager.serverUrl, ...(input.files && { AITRACK_CHAT_KEY_FILE: input.files.keyFile }), ...chatTokenEnv(input.files, run.key, run.agent), AITRACK_PROJECT: input.project, AITRACK_CHAT: run.agent, AITRACK_TASK: run.task },
          title: `${run.agent} · task ${run.task}`,
          pidFile: run.pidFile,
          relay: { script: relay, ctl: this.terminals.ctl(run.id) },
          ...(input.through && { through: input.through }),
        }),
        { mode: 0o700 },
      );
      // Known before it opens: a message that comes while Terminal starts it goes to this window.
      opened = this.terminals.add({ run: run.id, key: run.key, agent: run.agent, task: run.task, sessionId: run.sessionId, workdir: run.workdir, dirs: input.dirs, openedAt: now(), app: input.app, ...(input.model && { asked: input.model }), ...(input.home && { home: input.home }) });
      opened.typed = { text: asMessage(input.prompt), at: Date.now(), run: run.id };
      if (invocation.args.includes("--resume")) opened.onlyBefore = true;
      this.nameWindow(opened);
      // Not while Terminal still closes the window that ended a moment ago.
      const wait = this.windowGap();
      if (wait > 0) {
        await sleep(wait);
        opened.openedAt = now();
        this.terminals.save(opened);
      }
      if (!(await this.mayStart(run))) {
        this.terminals.drop(opened);
        return;
      }
      await this.openTerminal(input.app, script);
    } catch (e) {
      if (opened) this.terminals.drop(opened);
      await this.finish(run, { ok: false, error: `Could not open ${input.app}: ${(e as Error).message}`, final: "" });
      return;
    }
    run.state = "terminal";
    run.inTerminal = true;
    this.stopHandedOver(run, opened);
    this.watchWindows();
    this.append(run, `⧉ Opened in ${input.app} as an interactive session (${run.sessionId ?? "new"}). The tracker answers its questions about this chat's folders and writes the next messages into it; you can watch and type there too.`);
    this.flushLines();
    run.file?.end();
    run.file = null;
    await this.persistActive();
    this.emit("run", { key: run.key, run: this.summary(run) });
  }

  /**
   * The open window a message for this chat goes into, if any. A window on another conversation is
   * ended first (a new task in saving mode, say); a window the tracker cannot type in, or one busy or
   * waiting for an answer, refuses the message.
   */
  private async windowFor(key: string, agent: string, resume: string | undefined, kind: "task" | "reply"): Promise<LiveWindow | undefined> {
    const w = this.terminals.of(key, agent);
    if (!w) return undefined;
    this.terminals.checkRelay(w);
    if (w.relay === false) {
      throw new HttpError(409, "This chat's Terminal window is still open and the tracker cannot type in it (its relay did not start): write to it there, or quit Claude in that window (/exit) and send again.");
    }
    if (w.relay === undefined) throw new HttpError(409, "This chat's Terminal window is still opening: send again in a moment.");
    if (w.closing) throw new HttpError(409, "This chat's Terminal window is closing: send again in a moment, and it opens a new one.");
    if (w.question) {
      throw new HttpError(409, `This chat's Terminal window waits for an answer to its question: "${w.question.text}". Pick an option on the task's card, or answer it in the window.`);
    }
    const other = kind === "task" ? !resume || (w.sessionId !== undefined && resume !== w.sessionId) : Boolean(resume && w.sessionId && resume !== w.sessionId);
    if (w.busy) throw new HttpError(409, `This chat is working in its Terminal window (task ${w.task}): wait for it, or write to it there.`);
    if (w.refuseUntil && Date.now() < w.refuseUntil) {
      throw new HttpError(409, `This chat's Terminal window did not take the last message (${w.refuseWhy ?? "it took nothing"}): look at the window, or send again in a few minutes.`);
    }
    if (!other) return w;
    // Another conversation: this window's session ends, and the message opens a new window.
    await this.terminals.close(w);
    if (this.terminals.of(key, agent)) throw new HttpError(409, "This chat's Terminal window did not close: quit Claude there (/exit) and send again.");
    return undefined;
  }

  /**
   * Refuses a message its window's input line cannot take now (somebody types there, or it is not in sight),
   * before the task counts as sent. The look takes a moment: the window must still be free after it.
   */
  private async lineFree(w: LiveWindow): Promise<void> {
    const why = await this.terminals.lineProblem(w);
    w.lineTaken = why ? { why, at: Date.now(), size: this.terminals.screenSize(w) } : undefined;
    if (!this.terminals.alive(w) || w.closing) throw new HttpError(409, "This chat's Terminal window has just ended: send again, and it opens a new one.");
    if (w.busy || w.question || this.activeFor(w.key, w.agent)) throw new HttpError(409, "This chat is still working.");
    if (why) throw new HttpError(409, `The message was not sent to this chat's Terminal window: ${why}. Look at the window, then send it again.`);
  }

  /** A window whose input line could not take a message is tried again: what waited for it goes on. */
  private async lineFreed(w: LiveWindow): Promise<void> {
    this.errors.delete(`${w.key}:${w.agent}`);
    this.emit("runners", { key: w.key });
    try {
      const view = this.manager.context(w.key).board.byId.get(w.task);
      if (view && this.lead(w.key).here) await this.goOnAfterLimit(w.key, view);
    } catch {
      // The project is no longer open.
    }
    this.scheduleAuto(w.key);
  }

  /** Says in a window's title which task of which project it is on. */
  private nameWindow(w: LiveWindow): void {
    try {
      const { project, board } = this.manager.context(w.key);
      this.terminals.setTitle(w.run, windowTitle(project.project.name, w.task, board.byId.get(w.task)?.task.title ?? ""));
    } catch {
      // The project is no longer open: the window keeps its title.
    }
  }

  /** Writes a message (a reply, or the next task) into the chat's open Terminal window. */
  private async writeToWindow(run: Run, w: LiveWindow, prompt: string): Promise<void> {
    const typedBefore = w.typed;
    w.typed = { text: asMessage(prompt), at: Date.now(), run: run.id };
    try {
      await this.terminals.paste(w, prompt);
    } catch (e) {
      // It took nothing for a while: the next messages wait a little instead of failing one task
      // after another (automatic dispatch would otherwise hand it the next task at once).
      w.refuseUntil = Date.now() + REFUSE_MS;
      w.refuseWhy = (e as Error).message;
      w.typed = typedBefore;
      await this.finish(run, { ok: false, error: `Could not write into the Terminal window: ${(e as Error).message}`, final: "" });
      return;
    }
    w.refuseUntil = undefined;
    w.endAsked = undefined;
    const before = this.runs.get(w.current);
    if (before && before.id !== run.id && (before.state === "terminal" || before.state === "waiting")) {
      before.state = "finished";
      before.endedAt = before.endedAt ?? now();
      this.emit("run", { key: before.key, run: this.summary(before) });
    }
    run.state = "terminal";
    run.inTerminal = true;
    run.sessionId = w.sessionId ?? run.sessionId;
    run.pidFile = this.terminals.file(w.run, "pid");
    // The window goes on to another task while the one it had is not finished: that one waits, so it
    // does not stay "in progress" with nobody on it.
    if (w.task !== run.task) {
      const left = w.task;
      try {
        const status = this.manager.context(run.key).board.byId.get(left)?.status;
        if (status === "dispatched" || status === "in_progress") {
          await this.manager.addEvent(run.key, { type: "blocked", task: left, agent: w.agent, reason: `Its chat's window went on to ${run.task} before it reported on this one. ${WINDOW_GONE}` }, "runner");
        }
      } catch {
        // The project is no longer open.
      }
    }
    w.task = run.task;
    w.current = run.id;
    this.nameWindow(w);
    this.setBusy(w, true);
    w.sentAt = Date.now();
    this.terminals.save(w);
    this.stopHandedOver(run, w);
    this.append(run, `⧉ Written into its open Terminal window (${w.sessionId ?? "session"}), where it goes on.`);
    this.flushLines();
    run.file?.end();
    run.file = null;
    await this.persistActive();
    this.emit("run", { key: run.key, run: this.summary(run) });
  }

  /**
   * Whether a window is at work. Always set here: the board and the phone show it, and learn it only when
   * they are told. Told when it changes, and not with each step of a turn.
   */
  private setBusy(w: LiveWindow, busy: boolean): void {
    if (busy) w.turnOver = undefined;
    if (w.busy === busy) return;
    w.busy = busy;
    this.emit("runners", { key: w.key });
  }

  /** Looks at the open windows every second while there are any. */
  private watchWindows(): void {
    if (this.windowTimer || this.closed) return;
    this.windowTimer = setInterval(() => {
      if (this.windowTicking) return;
      this.windowTicking = true;
      void this.tickWindows()
        .catch((e) => this.emit("warning", e))
        .finally(() => (this.windowTicking = false));
    }, 1000);
    this.windowTimer.unref?.();
  }

  /** A Claude session started at this time, with this model asked for, ran this one. */
  ranModel(asked: string | undefined, model: string, startedAt: number): void {
    this.models.saw(model, Date.now());
    this.models.aliasOpened(asked, model, startedAt);
  }

  /** Claude's models to pick from: the aliases with what they open now, and the versions seen here. */
  claudeModels(aliases: ModelChoice[]): ModelChoice[] {
    if (!this.modelsScanned) {
      this.modelsScanned = true;
      const dirs: string[] = [];
      for (const { key } of this.manager.list()) {
        try {
          const ctx = this.manager.context(key);
          dirs.push(defaultWorkdir(ctx.filePath, ctx.project.settings.repoPath));
          for (const c of Object.values(this.store.project(key).chats)) if (c.workdir) dirs.push(c.workdir);
        } catch {
          // A project that could not be read.
        }
      }
      this.models.scan(dirs);
    }
    return this.models.choices(aliases);
  }

  /**
   * Which model answers in a window: the setting may be an alias ("opus"), and a window stays on the
   * version it opened with when a newer one comes out. Read from the conversation's own record.
   */
  private lookAtModel(w: LiveWindow): void {
    if (!w.sessionId || Date.now() - (w.modelAt ?? 0) < (w.model ? MODEL_EVERY_MS : MODEL_FIRST_MS)) return;
    w.modelAt = Date.now();
    const file = conversationFile(w.sessionId, w.workdir);
    const length = file ? size(file) : null;
    if (!file || length === null || length === w.modelSize) return;
    w.modelSize = length;
    const last = lastModel(file);
    const at = last ? Date.parse(last.at) : NaN;
    // An answer from before this window opened came from the window or the run before it.
    if (!last || !(at >= Date.parse(w.openedAt))) return;
    this.models.saw(last.model, at);
    if (w.model === last.model) return;
    const first = w.model === undefined;
    w.model = last.model;
    if (first) this.models.aliasOpened(w.asked ?? this.store.chat(w.key, w.agent).model, last.model, Date.parse(w.openedAt));
    this.emit("runners", { key: w.key });
  }

  /** The model of a window, and what the chat's setting opens now when that is another. */
  private modelOf(w: LiveWindow): { model?: string; next?: string } {
    if (!w.model) return {};
    const next = this.models.next(this.store.chat(w.key, w.agent).model, w.model);
    return { model: w.model, ...(next && { next }) };
  }

  /**
   * One look at every open window: a closed one is forgotten; a question Claude Code asks about a
   * folder the tracker gave the chat is answered yes; another question is put on the task for the
   * person (or the manager) to pick an option; one answered in the window takes its card away.
   */
  private async tickWindows(): Promise<void> {
    const list = this.terminals.list();
    this.lookForLeft();
    // One that ended a while ago may still turn out to stand.
    if (!list.length && !this.left.length && Date.now() - this.terminals.goneAt > LEFT_WAIT_MS && this.windowTimer) {
      clearInterval(this.windowTimer);
      this.windowTimer = null;
      return;
    }
    for (const w of list) {
      if (!this.terminals.alive(w)) {
        // Terminal did not run its launcher at all: opened once more.
        if (!w.closing && !w.reopened && this.terminals.neverStarted(w)) {
          // Not while Terminal still closes a window that ended a moment ago: on the next look.
          if (this.windowGap() > 0) continue;
          w.reopened = true;
          w.relay = undefined;
          w.openedAt = now();
          this.terminals.save(w);
          this.note(w, `⚠ ${w.app ?? "Terminal"} did not start the window; it is opened once more.`);
          await this.openTerminal(w.app ?? "Terminal", this.terminals.file(w.run, "command")).catch((e) => this.note(w, `⚠ Could not open it again: ${(e as Error).message}`));
          continue;
        }
        // Whether its window still stands decides if it is opened again: its relay is asking Terminal.
        const stands = w.closing ? undefined : this.terminals.stands(w);
        if (stands === "waiting") continue;
        const ended = w.closing ? null : { stands: stands === true, never: this.terminals.neverStarted(w), lived: Date.now() - Date.parse(w.openedAt), ...this.terminals.ending(w) };
        this.terminals.drop(w);
        // Closed from outside the tracker (by hand, or Claude Code ended): its task does not stay "in progress" with nobody on it.
        if (ended) await this.windowEnded(w, ended);
        this.emit("runners", { key: w.key });
        this.scheduleAuto(w.key);
        continue;
      }
      this.lookAtModel(w);
      const stuck = this.terminals.stuck(w);
      if (stuck !== Boolean(w.stuck)) {
        w.stuck = stuck;
        this.note(w, stuck ? `⚠ ${w.app ?? "Terminal"} takes nothing of what this chat shows, so its window looks frozen. The chat works on.` : "✓ The window draws again.");
        this.emit("runners", { key: w.key });
      }
      const unkept = this.terminals.unkept(w);
      if (unkept !== Boolean(w.unkept)) {
        w.unkept = unkept;
        if (!unkept) this.terminals.startOver(w);
        this.note(w, unkept ? "⚠ The disk is full or cannot be written, so what this window shows is not kept. The chat works on; free some space." : "✓ What the window shows is kept again.");
        this.emit("runners", { key: w.key });
      }
      const knew = w.relay;
      this.terminals.checkRelay(w);
      if (w.relay === false) {
        if (knew !== false) this.relayDidNotStart(w);
        continue;
      }
      if (w.relay !== true) continue;
      if (knew !== true) this.noPython = null;
      if (knew === false) this.note(w, "✓ Its relay started after all: the tracker reads and types in this window again.");
      const fresh = unkept ? null : this.terminals.read(w);
      if (this.terminals.settled(w)) this.setBusy(w, false);
      // The plan's limit, as Claude Code says it in the window (no hook tells it).
      if (fresh) {
        const news = await this.terminals.limitNews(w, fresh);
        if (news.used) w.usage = news.used;
        if (news.hit) await this.windowLimit(w, news.hit, news.autoContinue === true);
        // "Continuing automatically" says something only while the window waits for its limit.
        else if (news.autoContinue && w.limitUntil !== undefined && w.autoContinue === undefined) w.autoContinue = true;
      }
      // Its input line could not take a message: tried again once the window has drawn something since and is
      // still again.
      const taken = w.lineTaken;
      if (taken && ((this.terminals.screenSize(w) !== taken.size && Date.now() - w.changedAt > LINE_STILL_MS) || Date.now() - taken.at > LINE_AGAIN_MS)) {
        w.lineTaken = undefined;
        // Not waited for: the other windows are looked at meanwhile.
        void this.lineFreed(w).catch((e) => this.emit("warning", e));
      }
      if (!w.idleChecked) {
        w.idleChecked = true;
        await this.unblockIdle(w);
      }
      // It works again (an answer typed in the window, a background command that ended, the limit
      // that reset): the board follows.
      if (!w.question && this.terminals.working(w, fresh)) {
        this.setBusy(w, true);
        w.onlyBefore = undefined;
        w.autoContinue = undefined;
        // Working again after the limit it hit (the reset came, or the person went on with extra
        // usage): the CLI no longer waits, and other chats on it get work again.
        this.pastLimit(w);
        await this.goesOn(w);
        // What it watched told it something: it works on, no longer only watches.
        if (w.watchUntil !== undefined) await this.backFromWatch(w);
      }
      // Its spinner seemed to turn, but no turn went on: no hook came, and the spinner stopped.
      if (w.wentOn && !unkept && !w.question && Date.now() - w.wentOn.at > WENT_ON_MS && Date.now() - (w.spunAt ?? 0) > WENT_ON_MS) await this.didNotGoOn(w);
      // It watched until the time it gave and did not go on: the task waits, so the manager or the person looks.
      if (w.watchUntil && !w.busy && Date.now() > w.watchUntil + WATCH_GRACE_MS) {
        const what = w.watchWhat ?? "what it started";
        const until = new Date(w.watchUntil).toTimeString().slice(0, 5);
        this.terminals.setWatch(w);
        try {
          if (this.manager.context(w.key).board.byId.get(w.task)?.status === "in_progress") {
            await this.manager.addEvent(w.key, { type: "blocked", task: w.task, agent: w.agent, reason: `It watched ${what} until ${until} and has not gone on since.` }, "runner");
          }
        } catch {
          // The project is no longer open.
        }
      }
      // What it asks now is not known: what was last seen there may be answered long ago.
      if (unkept) continue;
      const q = this.terminals.question(w);
      if (!q) {
        if (Date.now() - w.changedAt >= 1200 && w.question) await this.questionGone(w);
        continue;
      }
      if (w.question?.signature === q.signature && (w.carded || w.answered.has(q.signature))) continue;
      // Picked a moment ago, and Claude Code has drawn nothing new yet (it loads a long conversation,
      // say): what the screen shows is the question already answered, not a new one.
      if (this.terminals.stillShowsAnswered(w, q)) continue;
      // The confirmation Claude Code asks after "Copy to … and continue" was picked ("Copy this
      // session to …?"): confirmed, once its button takes keys (it ignores them for a moment).
      if (w.confirmUntil && Date.now() < w.confirmUntil && CONFIRMS.test(q.text)) {
        const go = q.options.findIndex((o) => /^continue$/i.test(o.trim()));
        if (go >= 0) {
          w.confirmSeenAt ??= Date.now();
          if (Date.now() - w.confirmSeenAt < CONFIRM_ARM_MS) continue;
          w.question = q;
          try {
            await this.terminals.answer(w, go);
            w.confirmUntil = undefined;
            w.confirmSeenAt = undefined;
            this.note(w, `✓ Claude Code asked "${q.text}": answered "${q.options[go]}", as was picked before.`);
            continue;
          } catch (e) {
            this.note(w, `⚠ Could not answer its question in the window: ${(e as Error).message}`);
          }
        }
      }
      const own = this.terminals.answersItself(w, q) && (w.answered.get(q.signature) ?? 0) < 2;
      if (own && this.terminals.notYet(w, q)) continue;
      w.question = q;
      // A question about its own folders that comes back is answered once more (the keys may have
      // been lost); one that comes back again is left to the person or the manager.
      if (own) {
        const yes = q.options.findIndex((o) => /^yes/i.test(o));
        if (yes >= 0) {
          try {
            await this.terminals.answer(w, yes);
            this.note(w, `✓ Claude Code asked "${q.text}"${q.folder ? ` (${q.folder})` : ""}: answered "${q.options[yes]}", a folder this chat was given.`);
            continue;
          } catch (e) {
            this.note(w, `⚠ Could not answer its question in the window: ${(e as Error).message}`);
            if ((w.answered.get(q.signature) ?? 0) < 2) {
              // Looked at anew, with the cursor where it is by then.
              w.question = undefined;
              continue;
            }
          }
        }
      }
      await this.cardFor(w, q);
    }
  }

  /**
   * A window is gone: the record of the run it showed last is over too. Wherever it ended: when the tracker ends it,
   * the watch over the windows (tickWindows) mostly does not see it any more.
   */
  private endRecord(w: LiveWindow): void {
    const run = this.runs.get(w.current);
    if (!run || (run.state !== "terminal" && run.state !== "waiting")) return;
    run.state = "stopped";
    run.endedAt = now();
    this.emit("run", { key: run.key, run: this.summary(run) });
  }

  /** Ended windows that still stand: looked for every few seconds, and the board is told when that changes. */
  private lookForLeft(): void {
    if (Date.now() - this.leftAt < LEFT_EVERY_MS) return;
    this.leftAt = Date.now();
    const before = this.left;
    this.left = this.terminals.left();
    const said = (list: LeftWindow[], key: string) => JSON.stringify(list.filter((l) => l.key === key));
    for (const key of new Set([...before, ...this.left].map((l) => l.key))) if (said(before, key) !== said(this.left, key)) this.emit("runners", { key });
  }

  /**
   * A window ended that the tracker did not close: its task, when its chat was still at work on it,
   * waits with why, so the person or the manager sends it on (a reply opens a new window on the same
   * conversation) instead of it staying "in progress" with nobody on it. A window that ended in its
   * first minutes also tells what it showed last.
   *
   * When the session ended by itself and its own window still stands, nobody closed it: it goes on in a new
   * window at once, but once an hour at most. Not when the tracker was asked to end or stop it, and not when
   * Claude Code ended in order (code 0: /exit).
   */
  private async windowEnded(w: LiveWindow, ended: { stands: boolean; never: boolean; lived: number; code?: number; last: string[] }): Promise<void> {
    let status: string | undefined;
    let asked = false;
    let again: "yes" | "no" | "twice" = "no";
    let lost = false;
    try {
      const { board } = this.manager.context(w.key);
      const view = board.byId.get(w.task);
      status = view?.status;
      asked = this.asksInWindow(view, w.agent);
      const onIt = view?.runtime.agent === w.agent && !heldElsewhere(view.runtime);
      // Meanwhile a message opened its next window, or its task went to another chat.
      if (w.endedAt !== undefined && (this.terminals.of(w.key, w.agent) || this.activeFor(w.key, w.agent) || !onIt)) return;
      const byItself = ended.stands && ended.code !== undefined && ended.code !== 0 && !w.endAsked && !this.held.has(`${w.key}:${w.agent}`);
      lost = this.notHeard(w.key, w.task, w.agent) !== undefined;
      if (byItself && onIt && opensInTerminal(this.store.chat(w.key, w.agent))) {
        const since = Date.now() - OPEN_AGAIN_MS;
        const before = board.tasks.some((t) => t.runtime.history.some((e) => e.type === "note" && e.source === "runner" && e.agent === w.agent && e.message?.startsWith(OPENED_AGAIN) && Date.parse(e.ts) > since));
        again = before ? "twice" : "yes";
      }
    } catch {
      return;
    }
    const early = ended.lived < EARLY_END_MS;
    const shown = ended.last.length ? ` It showed last: ${clip(ended.last.join(" / "), 600)}` : "";
    let how = ended.never
      ? `${w.app ?? "Terminal"} did not start its window, also when it was opened once more.`
      : early
        ? `Its Terminal window ended ${Math.round(ended.lived / 1000)} s after it opened${ended.code !== undefined ? ` (Claude Code ended with code ${ended.code})` : ""}, before it reported.${shown}`
        : ended.stands
          ? `The session in its Terminal window ended while it was at work on it${ended.code !== undefined ? ` (Claude Code ended with code ${ended.code})` : ""}, before it reported.`
          : `Its Terminal window closed while it was at work on it, before it reported.`;
    if (lost) how = `${NOT_REACHED} ${how}`;
    try {
      if (status === "dispatched" || status === "in_progress") {
        if (again === "yes") {
          await this.manager.addEvent(w.key, { type: "note", task: w.task, agent: w.agent, message: `${OPENED_AGAIN}. ${how}` }, "runner");
          // Not waited for: it opens a few seconds later, and the other windows are looked at meanwhile.
          void this.openAgain(w, how).catch((e) => this.emit("warning", e));
          return;
        }
        if (again === "twice") how = `${how.replace(/([^.!?…])$/, "$1.")} It was opened again by itself less than an hour ago, so not once more.`;
        await this.manager.addEvent(w.key, { type: "blocked", task: w.task, agent: w.agent, reason: `${how} ${WINDOW_GONE}` }, "runner");
      } else if (asked) {
        await this.askedAndGone(w.key, w.task, w.agent, `Its Terminal window closed before its question was answered. ${WINDOW_GONE}`);
      } else if (early) {
        await this.manager.addEvent(w.key, { type: "note", task: w.task, agent: w.agent, message: how }, "runner");
      }
    } catch {
      // The project is no longer open.
    }
  }

  /** Goes on with the task of a window that ended by itself, in a new one; its task waits when that does not work. */
  private async openAgain(w: LiveWindow, how: string): Promise<void> {
    // Stopped in this very moment: that has its say on the task.
    if (w.endAsked || w.closing || this.held.has(`${w.key}:${w.agent}`)) return;
    try {
      const task = named(w.task, this.manager.context(w.key).board.byId.get(w.task)?.task.title ?? w.task);
      await this.reply(w.key, w.agent, this.notHeard(w.key, w.task, w.agent) ? notReached(task) : goOnAgain(task), w.task, { auto: true, reopens: true });
    } catch (e) {
      // A message came first: it opened the window.
      if (this.closed || this.terminals.of(w.key, w.agent) || this.activeFor(w.key, w.agent)) return;
      const view = this.manager.context(w.key).board.byId.get(w.task);
      if (view?.runtime.agent !== w.agent || (view.status !== "dispatched" && view.status !== "in_progress")) return;
      await this.manager.addEvent(w.key, { type: "blocked", task: w.task, agent: w.agent, reason: `${how} It could not be opened again: ${clip((e as Error).message, 300)} ${WINDOW_GONE}` }, "runner");
    }
  }

  /**
   * Tasks of Terminal chats left "in progress" with no window on them (a window that closed while the
   * app was not running, or before this version): they wait with why, like a window that ends now.
   */
  private async sweepOrphans(): Promise<void> {
    const open = new Set(this.terminals.list().map((w) => `${w.key}\u0000${w.agent}\u0000${w.task}`));
    for (const key of this.manager.keys()) {
      let board;
      try {
        board = this.manager.context(key).board;
      } catch {
        continue;
      }
      for (const view of board.tasks) {
        const asked = this.asksInWindow(view, view.runtime.agent ?? view.task.agent);
        if (!asked && view.status !== "dispatched" && view.status !== "in_progress") continue;
        // Its window is on the other computer.
        if (heldElsewhere(view.runtime)) continue;
        const agent = view.runtime.agent ?? view.task.agent;
        if (!opensInTerminal(this.store.chat(key, agent)) || this.activeFor(key, agent) || open.has(`${key}\u0000${agent}\u0000${view.task.id}`)) continue;
        if (asked) {
          await this.askedAndGone(key, view.task.id, agent, `The Terminal window that asked is not open any more. ${WINDOW_GONE}`).catch(() => undefined);
          continue;
        }
        await this.manager
          .addEvent(key, { type: "blocked", task: view.task.id, agent, reason: `No Terminal window works on it any more, and it did not report. ${WINDOW_GONE}` }, "runner")
          .catch(() => undefined);
      }
    }
  }

  /**
   * Claude Code hit its plan's limit in a window: the CLI waits like it does for a run in the
   * background (other chats on it get nothing until it resets), and the task waits with the reset
   * time. When Claude Code goes on by itself at the reset ("Continuing automatically"), the tracker
   * does not send it the go-on; otherwise it writes it into the window then.
   */
  private async windowLimit(w: LiveWindow, line: string, autoContinue: boolean): Promise<void> {
    const runner = this.store.chat(w.key, w.agent);
    const id = limitKeyOf(runner);
    const name = PROVIDER_INFO.claude.name;
    // The reset it names, without the minute that is waited on top.
    const last = w.limitUntil ?? w.limitsPast?.at(-1) ?? this.limits.get(id)?.until ?? this.resets.get(id);
    const hit = usageLimit(line, Date.now(), { provider: "claude", windowStart: this.windows.get(id), ...(last !== undefined && { past: last - 60_000 }) });
    if (!hit) return;
    // The notice of a limit it has gone on past, or whose reset has come, drawn again as the screen changes: nothing new.
    if (hit.over || w.limitsPast?.includes(hit.until)) return;
    this.setBusy(w, false);
    w.activeSince = undefined;
    w.autoContinue = autoContinue || w.autoContinue === true;
    // Claude Code draws the notice again as its screen changes: it is taken once.
    if (w.limitUntil === hit.until) return;
    // Another one than it waits for: what it said before is old now.
    this.limitOver(w);
    w.limitUntil = hit.until;
    const known = this.limits.get(id);
    if (!known || known.until !== hit.until) {
      this.lastLimit.set(id, { basis: hit.basis, at: Date.now() });
      this.setLimit({ id, cli: name, until: hit.until, known: hit.known, basis: hit.basis, message: hit.message, window: w.run });
    }
    this.note(w, `⏳ ${name}: usage limit reached in its window; ${autoContinue ? "Claude Code goes on by itself" : "the task goes on"} at ${new Date(hit.until).toISOString()}`);
    try {
      const status = this.manager.context(w.key).board.byId.get(w.task)?.status;
      if (status && status !== "done" && status !== "review") {
        await this.manager.addEvent(w.key, { type: "blocked", task: w.task, agent: w.agent, reason: limitReason(name, hit.until), message: clip(hit.message, 1000) }, "runner");
      }
    } catch {
      // The project is no longer open.
    }
  }

  /**
   * The window works again after the limit it hit (the reset came, or the person went on with extra
   * usage): it no longer waits for it, and other chats on that CLI get work again.
   */
  private pastLimit(w: LiveWindow): void {
    w.autoContinue = undefined;
    const id = limitKeyOf(this.store.chat(w.key, w.agent));
    const known = this.limits.get(id);
    // The app was started again since it told of its limit.
    if (w.limitUntil === undefined && known?.window === w.run) w.limitUntil = known.until;
    const until = w.limitUntil;
    if (until === undefined) return;
    this.limitOver(w);
    this.liftLimit(id, until);
  }

  /** The limit it waited for is none any more: its notice drawn again says nothing new. */
  private limitOver(w: LiveWindow): void {
    if (w.limitUntil !== undefined) w.limitsPast = [...(w.limitsPast ?? []), w.limitUntil].slice(-20);
    w.limitUntil = undefined;
  }

  /**
   * A CLI's limit is over (its reset came, or the person said so): its windows no longer wait for it,
   * except one whose task the limit stopped, which Claude Code goes on with by itself.
   */
  private windowsPastLimit(id: string): void {
    for (const w of this.terminals.list()) {
      if (w.limitUntil === undefined && !w.autoContinue) continue;
      try {
        if (limitKeyOf(this.store.chat(w.key, w.agent)) !== id) continue;
        const view = this.manager.context(w.key).board.byId.get(w.task);
        if (w.autoContinue && view?.status === "blocked" && parseLimitReason(view.runtime.reason)) continue;
      } catch {
        // The project is no longer open: the window does not wait for anything of it.
      }
      w.autoContinue = undefined;
      this.limitOver(w);
    }
  }

  /** Its window counts as at work while it watches what it started, and is checked when that should be over. */
  private watching(sessionId: string | undefined, key: string, watch: { what: string; until: number }): void {
    for (const w of this.terminals.list()) {
      if (w.key !== key || w.sessionId !== sessionId) continue;
      this.terminals.setWatch(w, watch);
      // Only spinning that starts after this counts as going on (the turn that just ended spun too).
      w.activeSince = undefined;
      this.note(w, `👁 Watching ${watch.what} until ${new Date(watch.until).toTimeString().slice(0, 5)}; the task stays in progress.`);
    }
  }

  /**
   * Before this version, Claude Code's "Claude is waiting for your input" (a minute after a turn
   * ended) parked a task whose turn had ended watching a gate. Such a task watches again.
   */
  private async unblockIdle(w: LiveWindow): Promise<void> {
    try {
      const view = this.manager.context(w.key).board.byId.get(w.task);
      if (view?.status !== "blocked" || view.runtime.reason !== IDLE_REASON) return;
      const history = view.runtime.history;
      const at = history.map((e) => e.type).lastIndexOf("blocked");
      const before = history.slice(0, Math.max(0, at)).reverse().find((e) => e.type !== "note");
      if (before?.type !== "progress" || !before.message?.startsWith("Watching: ")) return;
      if (w.watchUntil === undefined) {
        const what = before.message.slice(10).replace(/ \(until \d\d:\d\d\)\.[\s\S]*$/, "");
        this.terminals.setWatch(w, { what: clip(what, 200), until: Date.now() + 60 * 60_000 });
      }
      await this.manager.addEvent(w.key, { type: "progress", task: w.task, agent: w.agent, message: before.message }, "runner");
    } catch {
      // The project is no longer open.
    }
  }

  /** It works again after it watched what it started: the card says so instead of "Watching". */
  private async backFromWatch(w: LiveWindow): Promise<void> {
    const what = w.watchWhat ?? "what it started";
    this.terminals.setWatch(w);
    try {
      const view = this.manager.context(w.key).board.byId.get(w.task);
      if (view?.status !== "in_progress" || !view.runtime.lastMessage?.startsWith("Watching: ")) return;
      await this.manager.addEvent(w.key, { type: "progress", task: w.task, agent: w.agent, message: clip(`It goes on after watching ${what}.`, 1000) }, "runner");
    } catch {
      // The project is no longer open.
    }
  }

  /** A task that waits (for the person, for an answer) while its window works again goes back in progress. */
  private async goesOn(w: LiveWindow): Promise<void> {
    try {
      const view = this.manager.context(w.key).board.byId.get(w.task);
      if (view?.status !== "blocked" || view.reasons.some((r) => r.kind === "waiting_for")) return;
      const last = view.runtime.history[view.runtime.history.length - 1];
      // Only work that started after it began to wait.
      if (last && w.activeSince && Date.parse(last.ts) > w.activeSince) return;
      w.wentOn = { at: Date.now(), reason: view.runtime.reason, message: view.runtime.lastMessage };
      await this.manager.addEvent(w.key, { type: "started", task: w.task, agent: w.agent, message: "It goes on in its Terminal window." }, "runner");
      const run = this.runs.get(w.current);
      if (run && run.state !== "terminal") {
        run.state = "terminal";
        this.emit("run", { key: run.key, run: this.summary(run) });
      }
    } catch {
      // The project is no longer open.
    }
  }

  /**
   * The tracker took its window's spinner for the task going on, but no turn started there (no hook
   * came, and the spinner stopped): the task waits again with what it waited with, so the manager or
   * the person sees it. Before, it stayed in progress with nobody on it.
   */
  private async didNotGoOn(w: LiveWindow): Promise<void> {
    const was = w.wentOn!;
    w.wentOn = undefined;
    this.setBusy(w, false);
    w.activeSince = undefined;
    try {
      const view = this.manager.context(w.key).board.byId.get(w.task);
      if (view?.status !== "in_progress") return;
      // Only when it is still where its spinner put it: nothing but notes since.
      const history = view.runtime.history;
      const at = history.map((e) => e.type === "started" && e.message === "It goes on in its Terminal window.").lastIndexOf(true);
      if (at < 0 || history.slice(at + 1).some((e) => e.type !== "note")) return;
      await this.manager.addEvent(w.key, { type: "note", task: w.task, agent: w.agent, message: `${DID_NOT_GO_ON}.` }, "runner");
      await this.manager.addEvent(w.key, { type: "blocked", task: w.task, agent: w.agent, reason: was.reason || "Waiting for your reply.", ...(was.message && { message: was.message }) }, "runner");
      this.note(w, "↺ It did not go on after all (no turn started in this window): its task waits again.");
    } catch {
      // The project is no longer open.
    }
  }

  /** A line in the log of the run that shows the window. */
  private note(w: LiveWindow, line: string): void {
    const run = this.runs.get(w.current);
    if (!run) return;
    this.append(run, line);
    // Its file is closed since the window has the session: written there too, to be read once the window is gone.
    if (!run.file) {
      try {
        appendFileSync(path.join(this.runsDir, `${run.id}.log`), `${run.log.at(-1)!}\n`, { mode: 0o600 });
      } catch {
        // Known in memory until the app quits.
      }
    }
    this.flushLines();
  }

  /** Puts the window's question on its task, with its options, for the person or the manager. */
  private async cardFor(w: LiveWindow, q: NonNullable<LiveWindow["question"]>): Promise<void> {
    w.carded = true;
    this.note(w, `❓ It asks in its Terminal window: ${q.text} (${q.options.join(" / ")})`);
    try {
      await this.manager.addEvent(w.key, { type: "blocked", task: w.task, agent: w.agent, reason: `Waits for an answer in its Terminal window: ${clip(q.text, 300)}`, issues: [windowCard(q)] }, "runner");
    } catch (e) {
      this.emit("warning", e);
    }
  }

  /** The question was answered in the window: its card is closed. */
  private async questionGone(w: LiveWindow): Promise<void> {
    const carded = w.carded;
    w.question = undefined;
    w.carded = false;
    if (carded) await this.closeCards(w.key, w.task);
  }

  /** Whether a task waits for the answer to a question of this chat's Terminal window, on this computer. */
  private asksInWindow(view: TaskView | undefined, agent: string): boolean {
    return view?.status === "blocked" && view.runtime.agent === agent && !heldElsewhere(view.runtime) && view.runtime.issues.some((i) => !i.state && i.title.startsWith(WINDOW_ASKS));
  }

  /** The window that asked is gone, so nobody can answer: its card is closed, and the task waits with why. */
  private async askedAndGone(key: string, task: string, agent: string, reason: string): Promise<void> {
    await this.closeCards(key, task);
    await this.manager.addEvent(key, { type: "blocked", task, agent, reason }, "runner");
  }

  /** Closes the cards of questions a task's Terminal window asked. */
  private async closeCards(key: string, task: string): Promise<void> {
    try {
      const view = this.manager.context(key).board.byId.get(task);
      const open = (view?.runtime.issues ?? []).map((i, index) => ({ i, index })).filter(({ i }) => !i.state && i.title.startsWith(WINDOW_ASKS));
      if (open.length) await this.manager.setIssueStates(key, task, open.map(({ i, index }) => ({ index, title: i.title })), "resolved");
    } catch {
      // The project is no longer open.
    }
  }

  /**
   * Picks an option of a question on a task's card in the chat's Terminal window, for the person and the
   * manager. Only on the card the app itself writes for what that window asks now: chats write problems
   * too, and one could look like such a card and say something else than what would be picked.
   */
  async pickOnCard(key: string, agent: string, card: { task: string; issue: number; title: string }, option: number, by: "person" | "manager"): Promise<RunSummary | null> {
    const issue = this.manager.context(key).board.byId.get(card.task)?.runtime.issues[card.issue];
    if (!issue || issue.title !== card.title) throw new HttpError(409, "That question is not on the task any more.");
    if (issue.state) throw new HttpError(409, "Its Terminal window no longer asks this: it was answered already (its card is closed).");
    const w = this.terminals.of(key, agent);
    if (!w?.question) throw new HttpError(409, "This chat's Terminal window asks nothing now.");
    if (w.task !== card.task || !isDeepStrictEqual(issue, windowCard(w.question))) {
      throw new HttpError(409, "This is not the question the chat's Terminal window asks now: nothing was picked. Answer it in the window.");
    }
    if (!issue.choices?.[option]) throw new HttpError(409, "That question has no such option.");
    return this.answerWindow(key, agent, option, by);
  }

  /**
   * Picks an option of the question a chat's Terminal window asks. The full access warning is the
   * person's to accept (once; Claude Code remembers it).
   */
  async answerWindow(key: string, agent: string, option: number, by: "person" | "manager" = "person"): Promise<RunSummary | null> {
    const w = this.terminals.of(key, agent);
    const q = w?.question;
    if (!w || !q) throw new HttpError(409, "This chat's Terminal window asks nothing now.");
    if (by === "manager" && q.kind === "bypass") throw new HttpError(409, "Accepting Claude Code's full access warning is the person's to do, once.");
    // A permission prompt: the manager says yes only to what it may allow on its own.
    if (by === "manager" && q.kind === "permission" && /^yes\b/i.test(q.options[option] ?? "")) {
      const verdict = permissionVerdict("Bash", { command: q.command ?? "" }, [w.workdir, ...w.dirs]);
      if (!verdict.allow) throw new HttpError(409, `It asks to run a step the manager does not allow on its own (${verdict.why ?? "risky"}): left for the person.`);
    }
    // Only the question it still asks: keys meant for a menu that is gone would go into its prompt.
    const shown = this.terminals.shown(w);
    if (!shown || shown.signature !== q.signature || this.terminals.stillShowsAnswered(w, shown)) {
      w.question = undefined;
      w.carded = false;
      await this.closeCards(key, w.task);
      throw new HttpError(409, "Its Terminal window no longer asks this: it was answered already (its card is closed).");
    }
    try {
      await this.terminals.answer(w, option);
    } catch (e) {
      throw new HttpError(409, (e as Error).message);
    }
    this.note(w, `✓ "${q.text}": "${q.options[option]}" picked in the window${by === "manager" ? " by the manager" : ""}.`);
    // "Copy to … and continue" (or "Continue, and don't ask again"): Claude Code asks to confirm next.
    if (q.kind === "account" && /^(?:copy to|continue)/i.test(q.options[option] ?? "")) {
      w.confirmUntil = Date.now() + 60_000;
      w.confirmSeenAt = undefined;
    }
    await this.closeCards(key, w.task);
    // It goes on with what it was doing (a question in the middle of a turn sends no new prompt hook).
    try {
      if (this.manager.context(key).board.byId.get(w.task)?.status === "blocked") {
        await this.manager.addEvent(key, { type: "started", task: w.task, agent, message: `Answered "${clip(q.options[option] ?? "", 80)}" in its Terminal window; it goes on.` }, "runner");
      }
    } catch {
      // The project is no longer open.
    }
    const run = this.runs.get(w.current);
    return run ? this.summary(run) : null;
  }

  /**
   * A new conversation for a chat: its saved conversations are forgotten, and its Terminal window,
   * when one is open and idle, is closed, so its next run starts fresh. A chat at work keeps going.
   */
  async freshConversation(key: string, agent: string, options: { by?: "manager" } = {}): Promise<void> {
    const { project } = this.manager.context(key);
    if (!project.agents.some((a) => a.id === agent)) throw new HttpError(404, `Unknown chat "${agent}"`);
    if (options.by === "manager" && this.store.chat(key, agent).locks?.includes("session")) throw new HttpError(409, lockedMessage(["session"]));
    if (this.isBusy(key, agent)) throw new HttpError(409, "This chat is at work: wait for it, or stop its run first.");
    const w = this.terminals.of(key, agent);
    if (w) {
      if (w.busy) throw new HttpError(409, "Its Terminal window is working on a turn: wait for it.");
      await this.closeWindow(key, agent);
    }
    await this.store.setSession(key, agent, undefined);
    await this.store.forgetChatSessions(key, agent);
    this.emit("runners", { key });
  }

  /**
   * Ends a chat's Terminal window (its Claude Code session; the conversation stays and can be resumed).
   * Closed by the person while its chat was at work on its task, that task waits (nobody is on it).
   */
  /**
   * Brings a chat's open Terminal window to the front, with the tab it runs in chosen, so the person
   * finds it among their windows. Found by the tty of the process the window runs (its relay, or its
   * launcher).
   */
  async showWindow(key: string, agent: string): Promise<{ shown: ShownWindow }> {
    this.manager.context(key);
    const w = this.terminals.of(key, agent);
    if (!w) throw new HttpError(404, "This chat has no open Terminal window.");
    if (process.platform !== "darwin" && this.showWindowIn === showTerminalWindow) throw new HttpError(409, "Bringing a Terminal window to the front works on macOS only.");
    const tty = await this.ttyOfWindow(w);
    const app = w.app ?? terminalAppName(this.store.chat(key, agent).terminalApp);
    let shown: ShownWindow;
    try {
      const show = () => this.showWindowIn(app, tty ?? "");
      // Without a tty the app is only opened, which needs no permission.
      shown = await (this.control && tty ? this.control.during(app, show) : show());
    } catch (e) {
      const message = controlFailed(e);
      throw new HttpError(500, `Could not bring its window to the front: ${clip(message, 300)}`);
    }
    if (shown === "none") throw new HttpError(404, "Its window was not found in the terminal app; it may have been closed there.");
    return { shown };
  }

  /** The terminal (tty) a chat's window is on: that of its relay, or of its launcher. */
  private async ttyOfWindow(w: LiveWindow): Promise<string | null> {
    for (const kind of ["relay", "pid"] as const) {
      let pid = NaN;
      try {
        pid = Number.parseInt(readFileSync(this.terminals.file(w.run, kind), "utf8").trim(), 10);
      } catch {
        continue;
      }
      const tty = await this.ttyOf(pid);
      if (tty) return tty;
    }
    return null;
  }

  /**
   * Puts the open Terminal windows of the chats in order: each project's stand together, the one whose task began last in
   * front. Nothing is typed, Terminal does not come to the front, and those the app did not open stay, also in the
   * order from front to back.
   */
  tidyWindows(): Promise<Tidied> {
    this.tidying ??= this.tidyNow().finally(() => (this.tidying = undefined));
    return this.tidying;
  }

  /** When the task a window works on now began; the window's own opening when that is not known. */
  private windowSince(w: LiveWindow): number {
    let began: string | undefined;
    try {
      began = this.manager.context(w.key).board.byId.get(w.task)?.runtime.startedAt;
    } catch {
      // The project's file cannot be read now.
    }
    return Date.parse(began ?? "") || Date.parse(w.openedAt) || 0;
  }

  private async tidyNow(): Promise<Tidied> {
    const app = "Terminal";
    const ours = this.terminals.list().filter((w) => !w.closing && (w.app ?? terminalAppName(this.store.chat(w.key, w.agent).terminalApp)) === app);
    const on = new Map<string, { project: string; since: number }>();
    const ttys = await Promise.all(ours.map((w) => this.ttyOfWindow(w)));
    ours.forEach((w, i) => ttys[i] && on.set(ttys[i], { project: w.key, since: this.windowSince(w) }));
    if (!on.size) return { arranged: 0, kept: 0, elsewhere: 0 };
    const work = async () => {
      // Long enough for the person to answer macOS's question the first time; otherwise Terminal has to answer soon.
      const { windows, screens, title } = await this.tidyMac.read([...on.keys()], this.control?.note(app) ? 90_000 : 10_000);
      const free = windows.flatMap((w) => {
        // The person may have put two chats into the tabs of one window: the later one counts.
        const chat = w.ttys.flatMap((t) => on.get(t) ?? []).sort((a, b) => b.since - a.since)[0];
        return w.inDock || !chat ? [] : [{ ...w, ...chat }];
      });
      const { placed, places } = tidy(free, screens, title, this.manager.names().map((p) => p.key), this.tidyPlaces);
      this.tidyPlaces = places;
      const seen = new Map(free.filter((w) => w.shown).map((w) => [w.id, w.at]));
      const front = placed.map((p) => p.id).filter((id) => seen.has(id)).reverse();
      const arranged = placed.length ? await this.tidyMac.move(placed, reorder(front, seen)) : 0;
      // macOS does not change the order from front to back on a desktop that is not seen.
      return { arranged, kept: windows.length - placed.length, elsewhere: placed.length - front.length };
    };
    try {
      return await (this.control ? this.control.during(app, work) : work());
    } catch (e) {
      controlFailed(e);
      throw new HttpError(504, "Terminal did not answer in time, so its windows may not all be in order. Try again in a moment.");
    }
  }

  async closeWindow(key: string, agent: string, options: { byPerson?: boolean } = {}): Promise<boolean> {
    const w = this.terminals.of(key, agent);
    if (!w) {
      // Its session has just ended by itself: it is not opened again.
      const last = this.terminals.justEnded(key, agent);
      if (last) last.endAsked = true;
      return false;
    }
    this.note(w, "■ The window's session was ended from the tracker.");
    const gone = await this.endWindow(w);
    if (gone && options.byPerson) {
      try {
        const view = this.manager.context(key).board.byId.get(w.task);
        if (view?.status === "dispatched" || view?.status === "in_progress") {
          await this.manager.addEvent(key, { type: "blocked", task: w.task, agent, reason: `Its window was closed from the tracker before it reported. ${WINDOW_GONE}` }, "runner");
        } else if (this.asksInWindow(view, agent)) {
          await this.askedAndGone(key, w.task, agent, `Its window was closed from the tracker before its question was answered. ${WINDOW_GONE}`);
        }
      } catch {
        // The project is no longer open.
      }
    }
    return gone;
  }

  /**
   * Ends a window's session. Meanwhile nothing is written into it; once it is gone, the chat's next
   * task goes out at once (in a window of its own), instead of when something else happens.
   */
  private async endWindow(w: LiveWindow, waitMs?: number): Promise<boolean> {
    const gone = await this.terminals.close(w, waitMs);
    this.emit("runners", { key: w.key });
    if (gone) this.scheduleAuto(w.key);
    else this.note(w, "⚠ The window's session did not end; quit Claude Code there (/exit) or close the window.");
    return gone;
  }

  /**
   * With "close finished windows" on: a window whose task is finished (in review or done) and whose
   * turn is over closes, so its chat's next task opens a window of its own. A window still at work,
   * asking something or watching what it started stays (one given a new task is on that task).
   */
  private closeFinished(key: string): void {
    let settings: ProjectRunners;
    try {
      settings = this.store.project(key);
    } catch {
      return;
    }
    if (!settings.closeDone) return;
    let board;
    try {
      board = this.manager.context(key).board;
    } catch {
      return;
    }
    const now = Date.now();
    const yours = this.withPerson(key);
    const glancing = this.glancing(key);
    for (const w of this.terminals.list()) {
      if (w.key !== key || w.closing || w.busy || w.question || (w.watchUntil ?? 0) > now) continue;
      const status = board.byId.get(w.task)?.status;
      if (status !== "review" && status !== "done") continue;
      // The person works on it with the chat: its window stays until they approve it. Nor is it
      // closed while they read what it answered to "ne durumda?".
      if (status === "review" && (yours.get(w.task)?.agent === w.agent || glancing.get(w.task)?.agent === w.agent)) continue;
      if (!this.terminals.alive(w)) continue;
      w.closing = true;
      this.note(w, `■ ${w.task} is finished: this window's session ends; the chat's next task opens a window of its own.`);
      void this.endWindow(w).catch((e) => this.emit("warning", e));
    }
  }

  /**
   * A task goes to one place at a time: windows of other chats still on it are ended, so two
   * sessions do not work on the same task (and the same gate) side by side.
   */
  async releaseTask(key: string, task: string, keep?: string): Promise<string[]> {
    const ended: string[] = [];
    for (const w of this.terminals.list()) {
      if (w.key !== key || w.task !== task || w.agent === keep || !this.terminals.alive(w)) continue;
      this.note(w, `■ Task ${task} went to ${keep ?? "another chat"}: this window's session ends.`);
      if (await this.endWindow(w)) ended.push(w.agent);
    }
    return ended;
  }

  /**
   * A window's relay did not start after its launcher ran. Without Python 3 on this Mac no window
   * would have one, so Terminal chats are the person's until it is installed; with Python 3 it is
   * this window alone (the person answers it there, or closes it and the next message opens a new one).
   */
  private relayDidNotStart(w: LiveWindow): void {
    if (this.pythonHere()) {
      this.note(w, "⚠ This window's relay did not start, so the tracker cannot read or type in it (Python 3 is on this Mac): answer it there yourself, or quit Claude there (/exit) and the next message opens a new window.");
      return;
    }
    this.noPython = { at: Date.now() };
    this.note(w, "⚠ Python 3 was not found on this Mac, so the tracker cannot read or type in this window: answer it there yourself. Install Python 3 (xcode-select --install, or Homebrew) to let the tracker do it.");
  }

  /** This Mac has no Python 3 for the relay, as last found (asked again after a minute). */
  private pythonMissing(): boolean {
    if (!this.noPython) return false;
    if (Date.now() - this.noPython.at < PYTHON_AGAIN_MS) return true;
    if (this.pythonHere()) {
      this.noPython = null;
      return false;
    }
    this.noPython = { at: Date.now() };
    return true;
  }

  /** How much longer the next window waits for Terminal to close the one that ended last. */
  private windowGap(): number {
    return Math.max(0, this.terminals.goneAt + this.windowGapMs - Date.now());
  }

  /**
   * Why the tracker cannot send a message to this chat's Terminal window now (nobody to type in it,
   * busy, waiting for an answer), or null when it can.
   */
  terminalBlocker(key: string, agent: string): string | null {
    const runner = this.store.chat(key, agent);
    if (!opensInTerminal(runner)) return null;
    if (this.terminalPlatform !== "darwin") return "Terminal windows open on macOS only";
    const w = this.terminals.of(key, agent);
    if (!w) return this.pythonMissing() ? "Python 3 was not found on this Mac, so the tracker cannot answer its Terminal window" : null;
    this.terminals.checkRelay(w);
    if (w.relay === false) return "the tracker cannot type in its Terminal window (its relay did not start)";
    if (w.relay === undefined) return "its Terminal window is still opening";
    if (w.closing) return "its Terminal window is closing";
    if (w.question) return `its Terminal window waits for an answer: "${w.question.text}"`;
    if (w.busy) return `it is working in its Terminal window (task ${w.task})`;
    if (w.lineTaken) return `its Terminal window could not take the last message: ${w.lineTaken.why}`;
    if (w.autoContinue) return "Claude Code goes on by itself in its Terminal window when the usage limit resets";
    return null;
  }

  /** Ends a run that was stopped before its program started: the task waits, and no conversation was begun. */
  private async finishUnstarted(run: Run): Promise<void> {
    await this.forgetDeadSession(run, "").catch((e) => this.emit("warning", e));
    await this.finish(run, { ok: false, final: "" });
  }

  /**
   * A run stopped while it was handed to its Terminal window: the window's session ends now that it is
   * there. Not when the app closes: its windows stay open.
   */
  private stopHandedOver(run: Run, w: LiveWindow): void {
    if (run.stopRequested && !this.closed) this.stopWindow(w, run.stopNote);
  }

  private async finish(run: Run, outcome: { ok: boolean; error?: string; final: string }): Promise<void> {
    run.child = null;
    run.endedAt = now();
    const { key, task, agent } = run;
    let status: string | undefined;
    try {
      status = this.manager.context(key).board.byId.get(task)?.status;
    } catch {
      status = undefined;
    }
    const stillOpen = status !== undefined && (status === "dispatched" || status === "in_progress" || status === "blocked");
    const name = PROVIDER_INFO[run.provider].name;
    const denied: TaskIssue[] = (run.denials ?? []).map((tool) => ({
      title: `Permission denied: ${tool}`,
      kind: "needs-you",
      detail: `The chat's access level did not allow "${tool}", so that step was not done.`,
      fix: `The command "${tool}" was not allowed in your environment. Finish the task without it if you can; otherwise stop and tell me exactly which command you need and why.`,
    }));
    const withDenied = (issues: TaskIssue[] | undefined) => (denied.length ? [...(issues ?? []), ...denied] : issues);
    // A task the chat finished anyway needs nothing from the person for the steps it skipped.
    const finishedAnyway = (s: string) => s === "done" || s === "review";
    // The conversation it was to continue is gone (another CLI's, or deleted) and nothing was done:
    // it starts again in a new conversation, once, instead of failing.
    let again = false;
    let remind: (() => void) | undefined;
    try {
      if (!run.stopRequested && !outcome.ok && !run.fresh && !run.retried && !run.tools && !run.usage?.output && SESSION_GONE.test(outcome.error ?? "")) {
        run.state = "failed";
        run.error = outcome.error;
        await this.forgetDeadSession(run, outcome.error ?? "");
        this.append(run, "↻ The conversation to continue was not found; starting a new one with the task.");
        // Told on the task, so the person sees why it started over.
        await this.manager
          .addEvent(key, { type: "note", task, agent, message: `Runner: ${name} did not find the conversation to continue (${run.sessionId ?? "?"}); the task started again in a new conversation.` }, "runner")
          .catch((e) => this.emit("warning", e));
        again = true;
      } else if (run.stopRequested) {
        run.state = "stopped";
        this.append(run, "■ Stopped.");
        const reason = run.stopNote ?? STOPPED_BY_PERSON;
        if (stillOpen) await this.manager.addEvent(key, { type: "blocked", task, agent, reason }, "runner");
      } else if (!outcome.ok && usageLimit(outcome.error ?? "")) {
        // The plan's limit is used up: not a failure. The task waits and goes on when it resets.
        run.state = "failed";
        run.error = outcome.error;
        // When it resets: from the CLI's message, else its own records, else the plan's window or day. Never by trying again and again.
        const prev = this.lastLimit.get(run.limitKey);
        const hit = usageLimit(outcome.error ?? "", Date.now(), {
          provider: run.provider,
          windowStart: this.windows.get(run.limitKey),
          recorded: run.provider === "codex" ? await codexReset(run.sessionId) : null,
          again: Boolean(prev && prev.basis === "rate" && Date.now() - prev.at < 15 * 60_000),
        })!;
        const until = hit.until;
        this.lastLimit.set(run.limitKey, { basis: hit.basis, at: Date.now() });
        this.setLimit({ id: run.limitKey, cli: name, until, known: hit.known, basis: hit.basis, message: hit.message });
        this.append(run, `⏳ ${name}: usage limit reached; the task goes on by itself at ${new Date(until).toISOString()}`);
        await this.forgetDeadSession(run, outcome.error ?? "");
        if (status !== "done" && status !== "review") {
          await this.manager.addEvent(key, { type: "blocked", task, agent, reason: limitReason(name, until), message: clip(hit.message, 1000) }, "runner");
        }
      } else if (!outcome.ok) {
        run.state = "failed";
        run.error = outcome.error;
        this.append(run, `✗ ${outcome.error ?? "failed"}`);
        await this.forgetDeadSession(run, outcome.error ?? "");
        if (status !== "done" && status !== "review") {
          await this.manager.addEvent(key, { type: "failed", task, agent, reason: outcome.error ?? `${name} failed.`, issues: withDenied(undefined) }, "runner");
        }
      } else {
        const report = this.reportFrom(outcome.final, task);
        run.lastMessage = clip(outcome.final, 2000) || run.lastMessage;
        if (report) {
          this.append(run, `✓ report: ${report.status}`);
          const issues = finishedAnyway(report.status) ? report.issues : withDenied(report.issues);
          await this.manager.recordReport({ ...report, agent: report.agent ?? agent, project: undefined, issues }, "runner", key);
        } else if (status === "dispatched" || status === "in_progress") {
          const unread = this.unreadReport(outcome.final ?? "");
          const about = unread || denied.length ? null : await this.otherReport(key, task, agent, outcome.final ?? "", "runner", this.withPerson(key).get(task)?.agent === agent);
          remind = about?.remind;
          if (!about) {
            await this.manager.addEvent(
              key,
              { type: "blocked", task, agent, reason: unread ? `${UNREAD_REPORT}${unread}` : "Waiting for your reply.", message: clip(outcome.final || "(no message)", 4000), issues: withDenied(undefined) },
              "runner",
            );
          }
        }
        const after = this.manager.context(key).board.byId.get(task)?.status;
        run.state = after === "blocked" ? "waiting" : "finished";
        this.append(run, run.state === "waiting" ? "… waiting for your reply" : "✓ finished");
      }
    } catch (e) {
      this.emit("warning", e);
      if (run.state === "running") run.state = outcome.ok ? "finished" : "failed";
    }
    this.flushLines();
    run.file?.end();
    run.file = null;
    await this.persistActive();
    this.emit("run", { key, run: this.summary(run) });
    remind?.();
    if (again) {
      try {
        await this.start(key, task, agent, { auto: run.auto, extra: run.extra, retried: true });
      } catch (e) {
        if (stillOpen) {
          await this.manager
            .addEvent(key, { type: "failed", task, agent, reason: `${outcome.error ?? `${name} failed.`} — and starting a new conversation failed: ${(e as Error).message}` }, "runner")
            .catch((err) => this.emit("warning", err));
        }
      }
    }
    this.scheduleAuto(key);
  }

  /**
   * A run that failed before the model answered (not signed in, CLI error) leaves no conversation
   * behind, so the next message must start a new session instead of resuming one that does not
   * exist. The same when the CLI says the session it was asked to resume is gone.
   */
  private async forgetDeadSession(run: Run, error: string): Promise<void> {
    const gone = SESSION_GONE.test(error);
    // The task's own conversation (saving mode): the next run of the task starts a new one.
    if (run.sessionId && this.store.taskSession(run.key, run.agent, run.task) === run.sessionId && (gone || (run.fresh && !run.tools && !run.usage?.output))) {
      await this.store.forgetTaskSession(run.key, run.agent, run.task);
    }
    const stored = this.store.chat(run.key, run.agent).sessionId;
    if (!stored || stored !== run.sessionId) return;
    const silent = !run.tools && !run.usage?.output;
    if (run.freshSession && silent) {
      await this.store.setSession(run.key, run.agent, run.priorSession === run.freshSession ? undefined : run.priorSession);
      this.append(run, "  (no conversation was started; the next message starts a new session)");
    } else if (/no conversation found|session[^\n]{0,40}not found|unknown session|could not (?:find|resume) (?:the )?session/i.test(error)) {
      await this.store.setSession(run.key, run.agent, undefined);
      this.append(run, "  (the session is gone; the next message starts a new session)");
    }
  }

  /** The report in the agent's final message for this task, unless it is the template's example. */
  private reportFrom(text: string, task: string): Report | null {
    if (!text.includes("aitrack-report") && !/"status"\s*:/.test(text)) return null;
    const { reports } = parseReports(text, { task });
    const mine = reports.filter((r) => r.task === task && r.summary !== "..." && r.summary !== "<what changed>");
    return mine[mine.length - 1] ?? null;
  }

  /**
   * A turn that ends with a report on another task only (one the chat did before, that its conversation still holds).
   * It is recorded where the chat still has that task; one that is finished stays as it is. The task the chat is at
   * work on does not wait for an answer to that: the chat is told once which one it is, with all of it, and the next
   * time the task waits and says why. Null when the turn says nothing of another task.
   */
  private async otherReport(key: string, task: string, agent: string, text: string, source: "hook" | "runner", yours: boolean): Promise<{ remind?: () => void } | null> {
    if (!text.includes("aitrack-report")) return null;
    const { board } = this.manager.context(key);
    const view = board.byId.get(task);
    const others = parseReports(text).reports.filter((r) => r.task !== task && board.byId.has(r.task));
    if (!view || !others.length) return null;
    for (const report of others) {
      const { runtime, status } = board.byId.get(report.task)!;
      if (runtime.agent !== agent || heldElsewhere(runtime) || !HOLDING.has(status)) continue;
      await this.manager.recordReport({ ...report, agent, project: undefined }, source, key);
    }
    const names = [...new Set(others.map((r) => r.task))].join(", ");
    const history = view.runtime.history;
    const told = history.findLastIndex((e) => e.type === "note" && e.source === "runner" && e.message?.startsWith(OTHER_REPORT)) > history.findLastIndex((e) => e.type === "dispatched");
    const wait = (why: string) => this.manager.addEvent(key, { type: "blocked", task, agent, reason: `${OTHER_REPORT}${names}, not on this task${why}`, message: clip(text, 4000) }, "runner");
    // A conversation the person holds with the chat is theirs: nothing is written into it.
    if (told || yours) {
      await wait(told ? ", also after it was told which one it is at work on. Reply to it, or send the task again." : ". Reply to it, or send the task again.");
      return {};
    }
    await this.manager.addEvent(key, { type: "note", task, agent, message: `${OTHER_REPORT}${names}, not on this task: the tracker tells it once more what it is at work on.` }, "runner");
    const { project } = this.manager.context(key);
    const words =
      `Your last message reports on task ${names}. That is not what you were sent: what you are at work on is ${task} (“${view.task.title}”), and nothing was reported on it yet. ` +
      `If you have done it already, report on it now; if you have begun, go on where you stopped; otherwise do it now. This is the whole task:\n\n---\n\n` +
      [
        runnerPreamble(task, this.store.chat(key, agent), project.settings.language === "tr" ? "Turkish" : "English", this.promptFiles(key).tell),
        renderTaskPrompt(project, task, { serverUrl: this.manager.serverUrl, reportCommand: this.promptFiles(key).reportCommand, agentId: agent }),
      ].join("\n\n---\n\n");
    const remind = async () => {
      const now = () => this.manager.context(key).board.byId.get(task);
      const still = () => now()?.runtime.agent === agent && (now()!.status === "dispatched" || now()!.status === "in_progress") && !this.activeFor(key, agent);
      if (this.closed || !still()) return;
      try {
        await this.reply(key, agent, words, task, { auto: true });
      } catch (e) {
        if (!this.closed && still()) await wait(`, and it could not be told so: ${clip((e as Error).message, 300)} Reply to it, or send the task again.`);
      }
    };
    return { remind: () => void setTimeout(() => void remind().catch((e) => this.emit("warning", e)), this.remindMs) };
  }

  /**
   * Why the report a turn ends with could not be read (it has an aitrack-report block, and nothing in
   * it is a report): the task waits with that, instead of the turn passing for one without a report.
   */
  private unreadReport(text: string): string | null {
    if (!/```aitrack-report/.test(text)) return null;
    const { reports, errors } = parseReports(text);
    if (reports.length || !errors.length) return null;
    return clip(errors.join("; "), 300);
  }

  /** Stops every run of a project and switches its automatic dispatch off. */
  async stopAll(key: string): Promise<{ stopped: number }> {
    this.manager.context(key);
    this.stops.set(key, (this.stops.get(key) ?? 0) + 1);
    // What stops makes room here, and nothing of this project goes on by that.
    for (const place of [...this.afterLimit]) if (place.startsWith(`${key}\u0000`)) this.afterLimit.delete(place);
    const running = [...this.runs.values()].filter((r) => r.key === key && r.state === "running");
    for (const r of running) this.stop(r.id);
    // Before the windows, which take a while to close: nothing goes to the other chats meanwhile.
    if (this.store.project(key).autoDispatch) await this.store.setProject(key, { autoDispatch: false });
    const windows = this.terminals.list().filter((w) => w.key === key);
    // A window that is just opened for one of these runs is not counted twice.
    const others = windows.filter((w) => !running.some((r) => r.id === w.run)).length;
    for (const w of windows) {
      this.held.add(`${key}:${w.agent}`);
      await this.terminals.close(w, 3000).catch(() => false);
    }
    this.emit("runners", { key });
    return { stopped: running.length + others };
  }

  /**
   * Stops a run (or ends the session of its Terminal window). Stopped by the person, the chat is held:
   * automatic dispatch leaves it alone until it gets a message. With a note (the manager's), the task
   * waits with that reason instead, and the chat is not held. A run whose program did not start yet
   * is stopped too: it does not start (see launch), or its window ends as soon as it is there.
   */
  stop(runId: string, options: { note?: string } = {}): RunSummary | null {
    const run = this.runs.get(runId);
    const note = options.note?.trim();
    if (!run) {
      // A window that was open before the app started again: its run is not known here, the window is.
      const w = this.terminals.list().find((x) => x.current === runId || x.run === runId);
      if (!w || !this.terminals.alive(w)) throw new HttpError(404, `Unknown run "${runId}"`);
      this.stopWindow(w, note);
      return null;
    }
    // A run in a Terminal window: its window's session ends.
    if (run.inTerminal) {
      const w = this.terminals.of(run.key, run.agent) ?? this.terminals.justEnded(run.key, run.agent);
      if (w && w.current === run.id) this.stopWindow(w, note);
      return this.summary(run);
    }
    // Over already, or its end is being recorded.
    if (run.state !== "running" || run.endedAt) return this.summary(run);
    // Stopped by the person: automatic dispatch must not hand this chat the next task right away.
    if (note) run.stopNote = clip(note, 1000);
    else this.held.add(`${run.key}:${run.agent}`);
    run.stopRequested = true;
    // It waits for the person from now on, also when the app closes before that is written.
    if (run.begun) {
      run.begun = undefined;
      void this.persistActive();
    }
    const child = run.child;
    if (!child) return this.summary(run);
    this.kill(run, "SIGTERM");
    setTimeout(() => {
      if (run.child === child) this.kill(run, "SIGKILL");
    }, 5000).unref?.();
    return this.summary(run);
  }

  /**
   * Ends the session of a window, for the person (its chat is then held) or the manager (with its
   * note, a task still at work waits with it).
   */
  private stopWindow(w: LiveWindow, note: string | undefined): void {
    const { key, agent, task } = w;
    if (!note) this.held.add(`${key}:${agent}`);
    w.closing = true;
    void this.closeWindow(key, agent)
      .then(() => {
        // Only a task still at work waits (with the manager's note, or as stopped by the person), and one whose
        // window asked something: a finished, approved or parked task keeps its status.
        const view = this.manager.context(key).board.byId.get(task);
        const reason = note ? clip(note, 1000) : STOPPED_BY_PERSON;
        if (this.asksInWindow(view, agent)) return this.askedAndGone(key, task, agent, reason);
        if (view?.status !== "dispatched" && view?.status !== "in_progress") return undefined;
        return this.manager.addEvent(key, { type: "blocked", task, agent, reason }, "runner").then(() => undefined);
      })
      .catch(() => undefined);
  }

  private kill(run: Run, signal: NodeJS.Signals): void {
    const child = run.child;
    if (!child || child.pid === undefined) return;
    try {
      if (process.platform !== "win32") process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch {
      try {
        child.kill(signal);
      } catch {
        // Already gone.
      }
    }
  }

  // ---- automatic dispatch -----------------------------------------------------------------------

  /**
   * Whether this computer manages the project now (the cloud version: one computer at a time does).
   * Automatic dispatch and the manager start nothing by themselves where it does not; what the person
   * asks for here is done all the same.
   */
  lead: (key: string) => LeadInfo = () => ({ here: true });

  /** Whether tasks that need the person's sign-ins are for the chats of this computer (cloud version: its main one). */
  mainHere: (key: string) => boolean = () => true;

  /** What a task that begins by itself waits for, where another computer could take the project over; and whether tasks wait as the hub cannot be reached (cloud version). */
  tellsFirst: (key: string) => "wait" | { tell: () => Promise<void> } | undefined = () => undefined;
  waitsForHub: (key: string) => boolean = () => false;

  /** Why ready tasks wait for another computer; and called when some may go to one: after what the chats here took (cloud version). */
  away: (key: string) => Record<string, AwayWait[]> = () => ({});
  onSpare: (key: string) => void = () => undefined;
  /** Whether the person can send a task to another computer from here (cloud version). */
  others: (key: string) => boolean = () => false;
  /** What the chats on other computers ask about the tasks of this board (cloud version). */
  asks: (key: string, board: Board) => Record<string, AskedThere> = () => ({});
  /** What the chats on other computers watch, of the tasks of this board (cloud version). */
  watchedThere: (key: string, board: Board) => Record<string, WatchedThere> = () => ({});
  /** The manager answers a question of a chat on another computer, which looks itself whether it may (cloud version). */
  answerThere: (key: string, computer: string, args: TaskCommandArgs<"task.answer">) => Promise<Answered> = async () => "hub";

  /** What is known of another computer, and which ones did something that is missing here (cloud version). */
  computer: (key: string, id: string) => ComputerInfo = () => ({});
  missing: (key: string) => string[] = () => [];

  /** What waits for the person about the plan that several computers share (cloud version). */
  plan: (key: string) => PlanInfo | undefined = () => undefined;

  /** This computer started or stopped managing a project, or its tasks need not wait for the hub any more. */
  leadChanged(key: string): void {
    this.emit("runners", { key });
    this.scheduleAuto(key);
  }

  private scheduleAuto(key: string, one = false): void {
    // A place that got free here is one for every project.
    if (!one && !this.closed && this.store.atOnce !== undefined) this.roomAgain(key);
    if (this.closed || !this.store.project(key).autoDispatch || !this.lead(key).here) return;
    clearTimeout(this.autoTimers.get(key));
    const timer = setTimeout(() => {
      this.autoTimers.delete(key);
      void this.autoDispatch(key).catch((e) => this.emit("warning", e));
    }, 400);
    timer.unref?.();
    this.autoTimers.set(key, timer);
  }

  /**
   * The manager carries out what it decided. Automatic dispatch waits until it is through: it would
   * send a task the manager just added before the manager does, to another chat or without its note.
   */
  async whileDeciding(key: string, act: () => Promise<void>): Promise<void> {
    this.deciding.add(key);
    try {
      await act();
    } finally {
      this.deciding.delete(key);
      this.scheduleAuto(key);
    }
  }

  /**
   * Chats the person talks with about tasks, and which: no other work goes to them until those are done or handed back.
   * Not for a task on another computer: they talk with the chat there, and that computer gives it nothing else.
   */
  private talksWith(key: string): Map<string, string[]> {
    const out = new Map<string, string[]>();
    const all = this.withPerson(key);
    if (!all.size) return out;
    const { board } = this.manager.context(key);
    for (const [task, w] of all) if (!heldElsewhere(board.byId.get(task)!.runtime)) out.set(w.agent, [...(out.get(w.agent) ?? []), task]);
    return out;
  }

  /** The tracker runs this chat, and it could begin a task: none runs, and its limit of tasks is not reached. */
  private hasNothingToDo(key: string, view: AgentView): boolean {
    return (this.store.project(key).chats[view.agent.id]?.provider ?? "manual") !== "manual" && view.hasRoom && !this.activeFor(key, view.agent.id);
  }

  /** Why such a chat gets no task by itself now; undefined when it does. */
  private chatWaits(key: string, agent: string, talks: ReadonlyMap<string, string[]>): StartWait | undefined {
    const task = talks.get(agent)?.at(-1);
    if (task !== undefined) return { why: "person", task };
    if (this.held.has(`${key}:${agent}`)) return { why: "stopped" };
    // A Terminal chat gets its next task when its window is free (or closed) and the tracker can type in it.
    const detail = this.terminalBlocker(key, agent);
    if (detail) return { why: "window", detail };
    const limit = this.limits.get(limitKeyOf(this.store.chat(key, agent)));
    return limit && { why: "limit", until: new Date(limit.until).toISOString() };
  }

  /**
   * Why the ready tasks of chats with nothing to do do not begin by themselves, for the board: by what automatic dispatch
   * goes by itself. Nothing of a task that says why already (held back, waits for another computer or for the hub), nor in
   * a project the person sends tasks in themselves.
   */
  private startWaits(key: string, board: Board, shared: Record<string, unknown> = {}): Pick<RunnerState, "waits"> {
    const settings = this.store.project(key);
    if (!settings.autoDispatch && !settings.manager.enabled) return {};
    const talks = this.talksWith(key);
    const later = this.heldBack(key);
    const said = { ...this.forHub(key, board), ...this.away(key), ...shared };
    const here = this.lead(key).here;
    const waits: Record<string, StartWait> = {};
    for (const view of board.agents) {
      const agent = view.agent.id;
      if (!this.hasNothingToDo(key, view) || this.terminals.of(key, agent)?.busy) continue;
      const error = this.errors.get(`${key}:${agent}`);
      const full = this.activeCount(key) >= settings.maxConcurrent;
      const why: StartWait | undefined = !here
        ? { why: "lead" }
        : !settings.autoDispatch
          ? { why: "off" }
          : (this.chatWaits(key, agent, talks) ??
            (full ? { why: "full", n: settings.maxConcurrent } : this.computerFull ? { why: "full", n: this.store.atOnce!, all: true } : error !== undefined ? { why: "failed", detail: error } : undefined));
      if (!why) continue;
      for (const id of this.inOrder(key, view)) if (!waits[id] && !said[id] && !later.has(id) && board.byId.get(id)?.status === "ready") waits[id] = why;
    }
    return Object.keys(waits).length ? { waits } : {};
  }

  /** Gives each free chat with a runner its most urgent ready task, within the project's limit. */
  async autoDispatch(key: string): Promise<string[]> {
    const settings = this.store.project(key);
    if (this.closed || !settings.autoDispatch || this.autoBusy.has(key) || this.deciding.has(key) || !this.lead(key).here) return [];
    this.autoBusy.add(key);
    const started: string[] = [];
    try {
      let board;
      try {
        board = this.manager.context(key).board;
      } catch {
        return [];
      }
      if (this.together(key)) {
        await this.shareAuto(key, started);
        this.autoBusy.delete(key);
        this.onSpare(key);
        return started;
      }
      const taken = new Set<string>();
      const held = this.heldBack(key);
      const main = this.mainHere(key);
      const stops = this.stops.get(key);
      const talks = this.talksWith(key);
      for (const view of board.agents) {
        // Another computer took the project over meanwhile.
        if (!this.lead(key).here) break;
        // The person stopped everything meanwhile.
        if (this.stops.get(key) !== stops) break;
        if (this.activeCount(key) >= settings.maxConcurrent || this.computerFull) break;
        const agent = view.agent.id;
        if (!this.hasNothingToDo(key, view) || this.chatWaits(key, agent, talks)) continue;
        // Asked anew for each: the connection may be lost meanwhile.
        const waits = this.tellsFirst(key) === "wait";
        const next = this.inOrder(key, view).find((id) => {
          const task = board.byId.get(id);
          if (waits && !task?.resumes) return false;
          if (taken.has(id) || held.has(id) || task?.status !== "ready" || !(main || !needsSignIn(task.task))) return false;
          // One that another computer was asked to begin waits for its answer.
          if (this.manager.sentTo(key, id) === undefined) return true;
          this.passedBy.add(key);
          return false;
        });
        if (!next) continue;
        taken.add(next);
        // The board above is from before the others were started.
        if (this.manager.context(key).board.byId.get(next)?.status !== "ready") continue;
        try {
          await this.start(key, next, agent, { auto: true });
          started.push(next);
        } catch (e) {
          if (this.stops.get(key) !== stops || e instanceof ComputerFull) break;
          // It waits for the hub now, and its card says so: that is no fault of the chat.
          if (!(e instanceof TakenMeanwhile) && this.tellsFirst(key) !== "wait") this.errors.set(`${key}:${agent}`, (e as Error).message);
          this.emit("runners", { key });
        }
      }
    } finally {
      this.autoBusy.delete(key);
    }
    this.onSpare(key);
    return started;
  }

  // ---- the computers work together on a project (cloud version, core/cowork.ts) -----------------------

  /** The other computers that share a project's tasks (cloud version). */
  computersOf: (key: string) => ComputersOf | undefined = () => undefined;
  private readonly loadTimers = new Map<string, NodeJS.Timeout>();

  /** The computers of a project while they work together: the person wants it, and there is another one. */
  together(key: string): ComputersOf | undefined {
    return this.cowork(key) ? this.computersOf(key) : undefined;
  }

  /** Whether the plan says that the computers of a project work together. */
  cowork(key: string): boolean {
    try {
      return worksTogether(this.manager.context(key).project);
    } catch {
      return false;
    }
  }

  /** Given out a moment ago, here or to another computer, and not on the board yet. */
  private under(key: string, with_: ComputersOf): Placed[] {
    const here = [...this.starting.keys()].filter((place) => place.startsWith(`${key}\u0000`)).map((place) => ({ task: place.slice(key.length + 1), works: true }));
    return [...here, ...with_.under.map((s) => ({ ...s, works: true }))];
  }

  /** The tasks that a ready one may not run beside on a computer (left out: this one). */
  private ways(key: string, task: string, with_: ComputersOf, computer?: string) {
    const { board } = this.manager.context(key);
    const onBoard = placedOn(board, with_.off);
    return inTheWay(board, task, computer, [...onBoard.filter((p) => p.works), ...this.under(key, with_), ...onBoard.filter((p) => !p.works)]);
  }

  /** A task that is to begin here by itself, not by the word of the person: not on a computer at its limit, nor beside one in its way. */
  private refuseNotNow(key: string, task: string): void {
    const with_ = this.together(key);
    if (!with_) return;
    const [way] = this.ways(key, task, with_);
    if (way) throw new NotNow(task, way);
    if (atItsLimit(with_.places[0]?.vitals)) throw new NotNow(task);
  }

  /** Whom each ready task is for now. "not": chats here that were tried in this round. */
  private shared(key: string, with_: ComputersOf, not: ReadonlySet<string> = new Set()): Shared {
    const settings = this.store.project(key);
    if (this.closed || this.deciding.has(key) || !settings.autoDispatch || !this.lead(key).here) return { gives: [], waits: {} };
    const { board, project } = this.manager.context(key);
    const later = this.heldBack(key);
    const main = this.mainHere(key);
    const waits = this.tellsFirst(key) === "wait";
    const full = this.activeCount(key) >= settings.maxConcurrent || this.computerFull;
    const withPerson = this.talksWith(key);
    const works = placedOn(board, with_.off).filter((p) => p.works);
    const under = this.under(key, with_);
    const isHere = new Map<string, boolean>();
    const freeHere = (chat: string): boolean => {
      const runner = settings.chats[chat];
      return !full && !not.has(chat) && runner !== undefined && runner.provider !== "manual" && !withPerson.has(chat) && !this.activeFor(key, chat) && !this.terminalBlocker(key, chat) && !this.limits.has(limitKeyOf(runner));
    };
    const agents = new Map(board.agents.map((a) => [a.agent.id, a]));
    const first = [...Object.entries(settings.later ?? {})]
      .filter(([, l]) => Date.parse(l.at) <= Date.now())
      .sort((a, b) => Date.parse(a[1].at) - Date.parse(b[1].at))
      .map(([id]) => id);
    return shareOut({
      board,
      tasks: readyInOrder(board, [...first, ...(settings.firstUp ?? [])])
        .filter((v) => !later.has(v.task.id))
        .map((v) => ({ task: v.task.id, chats: v.resumes ? [v.runtime.agent ?? v.task.agent] : [...new Set([v.task.agent, ...v.task.alsoAgents])].filter((c) => agents.has(c)) })),
      places: with_.places.map((p) =>
        p.computer === undefined ? { ...p, chats: this.activeTotal() } : { ...p, chats: [...works, ...under].filter((w) => w.computer === p.computer).length },
      ),
      can: (place, view, chat) => {
        const agent = agents.get(chat);
        // One that the person stopped here gets nothing anywhere, until they write to it.
        if (!agent || this.held.has(`${key}:${chat}`)) return false;
        const marked = needsSignIn(view.task) && !view.resumes;
        const at = view.resumes && heldElsewhere(view.runtime) ? view.runtime.computer : undefined;
        if (place.computer === undefined) {
          if (at !== undefined || (marked && !main) || (waits && !view.resumes) || !view.candidates.includes(chat)) return false;
          if (!isHere.has(chat)) isHere.set(chat, freeHere(chat));
          return isHere.get(chat)!;
        }
        if (view.resumes ? at !== place.computer : marked && main) return false;
        if ((agent.there?.[place.computer]?.length ?? 0) >= agent.agent.maxParallel) return false;
        return with_.may({ task: view.task.id, chat, ...(marked && { main: true as const }) }, place.computer);
      },
      lastAt: (chat) => agents.get(chat)?.computer,
      under,
      off: with_.off,
    });
  }

  /** Starts what is for the chats here now. What is for another computer goes there right after (see "wanted"). */
  private async shareAuto(key: string, started: string[]): Promise<void> {
    const stops = this.stops.get(key);
    const tried = new Set<string>();
    clearTimeout(this.loadTimers.get(key));
    for (;;) {
      await this.together(key)?.look();
      const with_ = this.together(key);
      // Asked anew for each: whatever is said of a computer or a task may have changed meanwhile.
      if (!with_ || this.stops.get(key) !== stops) return;
      const { gives, waits } = this.shared(key, with_, tried);
      const next = gives.find((g) => g.computer === undefined);
      if (!next) {
        // Nothing says when a computer has less to do.
        if (Object.values(waits).some((w) => w.why === "load")) this.loadTimers.set(key, setTimeout(() => this.scheduleAuto(key), LOAD_AGAIN_MS).unref());
        return;
      }
      try {
        await this.start(key, next.task, next.chat, { auto: true, why: next.why });
        started.push(next.task);
      } catch (e) {
        if (this.stops.get(key) !== stops || e instanceof ComputerFull) return;
        tried.add(next.chat);
        if (!(e instanceof NotNow || e instanceof TakenMeanwhile) && this.tellsFirst(key) !== "wait") this.errors.set(`${key}:${next.chat}`, (e as Error).message);
        this.emit("runners", { key });
      }
    }
  }

  /** Why a task is where it is, for the person: known where it was given out. */
  private async placed(key: string, task: string, why: PlaceWhy, computer?: string): Promise<void> {
    const { board } = this.manager.context(key);
    await this.store.setPlaced(key, task, { why, ...(computer !== undefined && { computer }) }, (id) => (board.byId.get(id)?.status ?? "done") !== "done").catch(() => undefined);
  }

  /** A task that this computer gave to another one began there. */
  async beganThere(key: string, task: string, computer: string, why?: PlaceWhy): Promise<void> {
    await this.began(key, task);
    if (this.together(key)) await this.placed(key, task, why ?? "person", computer);
  }

  private togetherState(key: string, board: Board): { together?: TogetherState } {
    const with_ = this.together(key);
    if (!with_) return {};
    // Of a task that went on elsewhere since, by another computer's word, the reason is not known here.
    const places = Object.fromEntries(
      Object.entries(this.store.project(key).placed ?? {}).filter(([task, p]) => {
        const r = board.byId.get(task)?.runtime;
        return r !== undefined && r.status !== "idle" && r.status !== "done" && r.computer === p.computer;
      }),
    );
    // What ready tasks wait for is for the one that gives them out to say.
    return { together: { places, waits: this.lead(key).here ? this.shared(key, with_).waits : {} } };
  }

  /**
   * The tasks a chat can take now, as they are given out. Tasks put first come before the board's own order: those
   * whose "later" came first of all; tasks held back until a time that has not come stay where they are.
   */
  private inOrder(key: string, view: AgentView): string[] {
    const settings = this.store.project(key);
    const due = Object.entries(settings.later ?? {})
      .filter(([, l]) => Date.parse(l.at) <= Date.now())
      .sort((a, b) => Date.parse(a[1].at) - Date.parse(b[1].at))
      .map(([id]) => id);
    return [...new Set([...[...due, ...(settings.firstUp ?? [])].filter((id) => view.dispatchable.includes(id)), ...view.dispatchable])];
  }

  /** The ready tasks that a free chat here would begin by itself, and that wait as the hub cannot be reached. */
  private forHub(key: string, board: Board): Record<string, AwayWait[]> {
    const settings = this.store.project(key);
    if (!settings.autoDispatch || !this.waitsForHub(key)) return {};
    const held = this.heldBack(key);
    const main = this.mainHere(key);
    const withPerson = this.talksWith(key);
    const free = board.agents.filter(({ agent: { id }, hasRoom }) => hasRoom && (settings.chats[id]?.provider ?? "manual") !== "manual" && !withPerson.has(id) && !this.held.has(`${key}:${id}`) && !this.activeFor(key, id));
    const tasks = free.flatMap((view) => this.inOrder(key, view)).map((id) => board.byId.get(id)!);
    return Object.fromEntries(tasks.filter((v) => v.status === "ready" && !v.resumes && !held.has(v.task.id) && (main || !needsSignIn(v.task))).map((v) => [v.task.id, [{ why: "hub" as const }]]));
  }

  // ---- tasks for chats on other computers (cloud version, cloud/offers.ts) --------------------------

  /**
   * The ready tasks that no chat here can take now, each with a chat of the plan that may have it: the chat is not set
   * up here, its account waits for its limit, or as many work here as may at once. "asked": also with automatic
   * dispatch off, as the person asks for it.
   */
  wanted(key: string, asked = false): Wish[] {
    const with_ = this.together(key);
    if (with_ && !asked) {
      return this.shared(key, with_).gives.flatMap((g): Wish[] => {
        if (g.computer === undefined) return [];
        const view = this.manager.context(key).board.byId.get(g.task)!;
        return [{ task: g.task, chat: g.chat, why: g.why, to: g.computer, ...(view.resumes ? { at: g.computer } : needsSignIn(view.task) && { main: true as const }) }];
      });
    }
    const settings = this.store.project(key);
    if (this.closed || this.deciding.has(key) || !(settings.autoDispatch || asked)) return [];
    let board: Board;
    try {
      ({ board } = this.manager.context(key));
    } catch {
      return [];
    }
    const held = this.heldBack(key);
    const main = this.mainHere(key);
    const full = this.activeCount(key) >= settings.maxConcurrent || this.computerFull;
    const withPerson = this.talksWith(key);
    const out: Wish[] = [];
    // What its chat waited for is done: it goes on where that chat has it, and the computer that manages says when.
    for (const v of board.tasks) {
      if (v.resumes && heldElsewhere(v.runtime) && v.runtime.agent && !held.has(v.task.id)) out.push({ task: v.task.id, chat: v.runtime.agent, at: v.runtime.computer! });
    }
    for (const view of board.agents) {
      const chat = view.agent.id;
      // The person sends it: while the computers work together, a chat that is at work here may be free there.
      if (with_ && !this.held.has(`${key}:${chat}`)) {
        for (const v of readyInOrder(board)) if (!v.resumes && !held.has(v.task.id) && [v.task.agent, ...v.task.alsoAgents].includes(chat) && !(main && needsSignIn(v.task))) out.push({ task: v.task.id, chat, ...(needsSignIn(v.task) && { main: true as const }) });
        continue;
      }
      if (!view.hasRoom || withPerson.has(chat) || this.held.has(`${key}:${chat}`) || this.activeFor(key, chat)) continue;
      const runner = settings.chats[chat];
      const here = Boolean(runner && runner.provider !== "manual");
      // Its open window here is where it works.
      if (here && this.terminals.of(key, chat) && this.terminalBlocker(key, chat)) continue;
      const spare = !here || full || this.limits.has(limitKeyOf(runner!));
      for (const id of this.inOrder(key, view)) {
        const v = board.byId.get(id)!;
        const marked = needsSignIn(v.task);
        // One that goes on belongs to the chat that has it here.
        if (held.has(id) || v.status !== "ready" || v.resumes || (marked ? main : !spare)) continue;
        out.push({ task: id, chat, ...(marked && { main: true as const }) });
      }
    }
    return out;
  }

  /**
   * A task that was sent to another computer is not waited for any more. A chat here that was free for it passed it by
   * meanwhile: when the other one did not take it, nothing else would make that chat look again.
   */
  back(key: string): void {
    if (this.passedBy.delete(key) || this.together(key)) this.scheduleAuto(key);
  }

  /** Nothing is being given out in a project right now: no chat is about to begin, by itself or at the person's word. Those at work go on wherever it is managed. */
  quiet(key: string): boolean {
    return !this.autoBusy.has(key) && !this.deciding.has(key) && ![...this.starting.keys()].some((place) => place.startsWith(`${key}\u0000`));
  }

  /** Whether a ready task is with nobody here, not even about to be. */
  free(key: string, task: string, to?: string): boolean {
    if (this.starting.has(`${key}\u0000${task}`) || this.manager.context(key).board.byId.get(task)?.status !== "ready") return false;
    const with_ = to === undefined ? undefined : this.together(key);
    return !with_ || !this.ways(key, task, with_, to).length;
  }

  /** The ready tasks that nobody has, and of which it is said why no other computer takes them: not those that are given out now, nor those that wait for a task or a computer here. */
  waiting(key: string): Wish[] {
    const with_ = this.together(key);
    if (!with_) return this.wanted(key);
    const { gives, waits } = this.shared(key, with_);
    return this.store.project(key).autoDispatch ? this.wanted(key, true).filter((w) => !gives.some((g) => g.task === w.task) && !waits[w.task]) : [];
  }

  /**
   * Another computer, which manages the project, gives a chat here a task. By what is set here: which chats run and
   * with which access, how many at once, whether they get tasks by themselves. The command changes none of that, and
   * what the chat is told is this computer's own plan. Returns the event that says that it began, as computers.ts has it.
   */
  async take(key: string, { task, chat }: { task: string; chat: string }, here: Here, told: () => Promise<void>): Promise<string> {
    const { board } = this.manager.context(key);
    const view = board.byId.get(task);
    const agent = board.agents.find((a) => a.agent.id === chat);
    const began = () => {
      const id = this.manager.context(key).board.byId.get(task)?.runtime.history.findLast((e) => e.type === "dispatched" && e.origin === undefined)?.id;
      return id === undefined ? undefined : JSON.stringify({ event: id });
    };
    // Asked again because the answer was lost: it is here already.
    if (view && view.status !== "ready" && view.runtime.computer === undefined && view.runtime.agent === chat && began()) return began()!;
    if (view?.status !== "ready" || !agent || heldElsewhere(view.runtime)) throw new NotTakenError("apart");
    const settings = this.store.project(key);
    const runner = settings.chats[chat];
    if (!runner || runner.provider === "manual") throw new NotTakenError("setup");
    if (!settings.autoDispatch) throw new NotTakenError("auto");
    if (!withinAccess(runner.provider === "custom" ? undefined : runner.access, here.access)) throw new NotTakenError("access");
    if (needsSignIn(view.task) && !view.resumes && !here.main) throw new NotTakenError("main");
    const limit = this.limits.get(limitKeyOf(runner));
    if (limit) throw new NotTakenError("limit", limit.until);
    const withPerson = this.talksWith(key).has(chat);
    if (!agent.hasRoom || withPerson || this.heldBack(key).has(task) || this.held.has(`${key}:${chat}`) || this.activeFor(key, chat) || this.terminalBlocker(key, chat)) throw new NotTakenError("busy");
    if (!view.candidates.includes(chat)) throw new NotTakenError("apart");
    const with_ = this.together(key);
    if (with_ && this.ways(key, task, with_).length) throw new NotTakenError("paths");
    if (with_ && atItsLimit(with_.places[0]?.vitals)) throw new NotTakenError("load");
    if (this.activeCount(key) >= settings.maxConcurrent || this.computerFull) throw new NotTakenError("full");
    try {
      await this.start(key, task, chat, { auto: true, why: "given", ...(!view.resumes && { told }) });
    } catch (e) {
      if (e instanceof ComputerFull) throw new NotTakenError("full");
      // Why is for the person at this computer: it may name a folder.
      this.errors.set(`${key}:${chat}`, (e as Error).message);
      this.emit("runners", { key });
      throw new NotTakenError("failed");
    }
    return began() ?? "{}";
  }

  // ---- hooks from sessions opened by hand -------------------------------------------------------

  async hook(signal: HookSignal): Promise<{ handled: boolean; detail: string; task?: string }> {
    // The tracker's own hooks (Terminal runs) and hooks the person added may both send a signal. A
    // turn's end or a notification is taken once (a report must not be recorded twice); a second
    // turn start changes nothing anyway.
    const seenAt = Date.now();
    for (const [k, at] of this.recentHooks) if (seenAt - at > 5_000) this.recentHooks.delete(k);
    if (signal.sessionId && (signal.event === "stop" || signal.event === "attention")) {
      const id = `${signal.tool}|${signal.event}|${signal.sessionId}|${createHash("sha1").update(signal.message ?? "").digest("hex")}`;
      if (this.recentHooks.has(id)) return { handled: false, detail: "Already taken." };
      this.recentHooks.set(id, seenAt);
    }
    await this.heard(signal).catch((e) => this.emit("warning", e));
    const { remind, ...result } = await this.handleHook(signal);
    this.followTerminal(signal);
    remind?.();
    return result;
  }

  /** When each answer to a permission prompt was last noted on a task (so a repeated one is noted once). */
  /** A timer per project for the next task held back until a time. */
  private laterTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Finished tasks of the person that go back to the manager: when they and the chat last wrote, and the timer of each project. */
  private talks = new Map<string, number>();
  private returnTimers = new Map<string, NodeJS.Timeout>();
  /** Replaced in tests. */
  reviewAfterMs = REVIEW_AFTER_MS;
  remindMs = REMIND_MS;
  private permissionNotes = new Map<string, number>();

  /**
   * Answers a permission prompt Claude Code is about to show in a Terminal window the tracker opened,
   * when the project's manager is on with full authority (the person's authority): reading,
   * searching, editing inside the chat's folders and commands that change only the project are
   * allowed at once, before the prompt's countdown blocks them; deleting, pushing, admin rights,
   * stopping processes, network commands and anything else are left to the prompt, for the person.
   * Each answer is noted on the window's task. Returns the hook's output (empty: no answer).
   */
  async permission(ask: PermissionAsk): Promise<Record<string, unknown>> {
    const windows = this.terminals.list();
    const w =
      (ask.sessionId && windows.find((x) => x.sessionId === ask.sessionId)) ||
      (ask.chat && ask.project ? windows.find((x) => x.agent === ask.chat && (x.key === ask.project || this.projectIdOf(x.key) === ask.project)) : undefined);
    if (!w) return {};
    // A question for the person (its options show in the window), not a step to allow.
    if (QUESTION_TOOLS.has(ask.toolName)) return {};
    const settings = this.store.project(w.key).manager;
    if (!settings.enabled || !settings.fullAuthority) return {};
    const verdict = permissionVerdict(ask.toolName, ask.input, [w.workdir, ...w.dirs, ...splitDirs(this.store.project(w.key).extraDirs)]);
    const seen = `${w.key}|${w.task}|${verdict.allow}|${verdict.shown}`;
    const last = this.permissionNotes.get(seen) ?? 0;
    if (Date.now() - last > 10 * 60_000) {
      this.permissionNotes.set(seen, Date.now());
      if (this.permissionNotes.size > 500) this.permissionNotes.delete(this.permissionNotes.keys().next().value!);
      const message = verdict.allow
        ? `Manager: allowed in its Terminal window (full authority) — ${clip(verdict.shown, 300)}`
        : `Manager: left for you — its Terminal window asks to ${clip(verdict.shown, 300)}; not something it allows on its own (${verdict.why ?? "risky"})`;
      await this.manager.addEvent(w.key, { type: "note", task: w.task, agent: w.agent, message }, "manager").catch(() => undefined);
    }
    if (!verdict.allow) return {};
    return { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } };
  }

  /** A project's own id, for a hook that names it. */
  private projectIdOf(key: string): string | undefined {
    try {
      return this.manager.context(key).project.project.id;
    } catch {
      return undefined;
    }
  }

  /** Whether a task is finished: in review or done. */
  private finished(key: string, task: string): boolean {
    try {
      const status = this.manager.context(key).board.byId.get(task)?.status;
      return status === "review" || status === "done";
    } catch {
      return false;
    }
  }

  /**
   * Whether a window has nothing to do any more: its task is finished and its turn is over, as Claude Code said itself
   * or as its conversation ends. A screen that is still is not enough for that: its record may have stopped.
   */
  private nothingLeftIn(w: LiveWindow): boolean {
    if (w.busy || w.question || (w.watchUntil ?? 0) > Date.now() || !this.finished(w.key, w.task)) return false;
    if (w.turnOver) return true;
    // Found again after a restart. What is being drawn, or cannot be written down, may be a turn.
    if (this.terminals.unkept(w) || Date.now() - w.changedAt < STILL_DRAWS_MS) return false;
    const file = w.sessionId ? conversationFile(w.sessionId, w.workdir) : null;
    return file !== null && turnEnded(file);
  }

  /** Whether a Terminal window this chat was opened in still runs its session. */
  openWindow(key: string, agent: string): boolean {
    return Boolean(this.terminals.of(key, agent));
  }

  /** The latest Terminal run of a session shows what the session does: working, waiting for the person, or done. */
  private followTerminal(signal: HookSignal): void {
    if (!signal.sessionId || (signal.event !== "prompt" && signal.event !== "stop" && signal.event !== "tool")) return;
    // Whether its window is working on a turn: a message waits until it is not.
    for (const w of this.terminals.list()) {
      if (w.sessionId !== signal.sessionId) continue;
      this.setBusy(w, signal.event !== "stop");
      w.turnOver = signal.event === "stop";
      w.onlyBefore = undefined;
      // A turn goes on there indeed (or just ended): the hooks tell from now on.
      w.wentOn = undefined;
      // Its turn ended: the spinner that turned in it is over. (Read a moment later, it would mark the
      // window at work again, and keep it so while its screen changes.)
      if (signal.event === "stop") {
        w.activeSince = undefined;
        w.spunAt = undefined;
      }
      // It used a tool: the model answers again, so the limit it hit is over for it.
      if (signal.event === "tool") this.pastLimit(w);
      if (signal.event === "stop") {
        // Its task is finished: there is nothing it goes on with by itself.
        if (w.autoContinue && this.finished(w.key, w.task)) w.autoContinue = undefined;
        this.closeFinished(w.key);
        this.scheduleAuto(w.key);
      }
    }
    const run = [...this.runs.values()].reverse().find((r) => r.inTerminal && r.sessionId === signal.sessionId);
    if (run && (run.state === "terminal" || run.state === "waiting" || run.state === "finished")) {
      let status: string | undefined;
      try {
        status = this.manager.context(run.key).board.byId.get(run.task)?.status;
      } catch {
        status = undefined;
      }
      const next: RunState =
        signal.event !== "stop" ? "terminal" : status === "blocked" ? "waiting" : status === "done" || status === "review" ? "finished" : "terminal";
      if (signal.event === "stop" && signal.message) run.lastMessage = clip(signal.message, 2000);
      if (next === run.state && signal.event !== "stop") return;
      run.state = next;
      if (next !== "terminal") run.endedAt = now();
      this.emit("run", { key: run.key, run: this.summary(run) });
    }
  }

  private async handleHook(signal: HookSignal): Promise<{ handled: boolean; detail: string; task?: string; remind?: () => void }> {
    if (signal.runId && this.runs.get(signal.runId)?.state === "running") return { handled: false, detail: "Run managed by the tracker." };
    if (signal.sessionId && [...this.runs.values()].some((r) => r.state === "running" && r.sessionId === signal.sessionId)) {
      return { handled: false, detail: "Run managed by the tracker." };
    }
    if (signal.event === "start" || signal.event === "end") return { handled: false, detail: "Ignored event." };

    type Match = { key: string; agent: string; strong: boolean };
    const matches: Match[] = [];
    const cwd = signal.cwd ? real(signal.cwd) : undefined;
    for (const key of this.manager.keys()) {
      let ctx;
      try {
        ctx = this.manager.context(key);
      } catch {
        continue;
      }
      if (signal.project && signal.project !== ctx.project.project.id && signal.project !== key) continue;
      const settings = this.store.project(key);
      const base = defaultWorkdir(ctx.filePath, ctx.project.settings.repoPath);
      for (const agent of ctx.project.agents) {
        const runner = settings.chats[agent.id];
        if (signal.chat) {
          if (signal.chat === agent.id) matches.push({ key, agent: agent.id, strong: true });
          continue;
        }
        if (signal.sessionId && runner?.sessionId === signal.sessionId) {
          matches.push({ key, agent: agent.id, strong: true });
          continue;
        }
        const tool = runner && runner.provider !== "manual" ? runner.provider : (agent.tool ?? "").toLowerCase();
        if (!cwd || !tool.includes(signal.tool)) continue;
        if (inside(cwd, real(runner?.workdir || base))) matches.push({ key, agent: agent.id, strong: false });
      }
    }
    const strong = matches.filter((m) => m.strong);
    let pick: Match | undefined = strong.length === 1 ? strong[0] : undefined;
    if (!pick && strong.length === 0) {
      // Among chats that share the folder, prefer the one that holds a task.
      const holdingOnes = matches.filter((m) => holdsHere(this.manager.context(m.key).board, m.agent).length > 0);
      if (holdingOnes.length === 1) pick = holdingOnes[0];
      else if (matches.length === 1) pick = matches[0];
    }
    if (!pick) {
      return {
        handled: false,
        detail: matches.length ? "Several chats match this folder; start the session with AITRACK_CHAT=<chat id>." : "No chat matches this session.",
      };
    }
    const { key, agent } = pick;
    const runner = this.store.chat(key, agent);
    if (signal.sessionId && !runner.sessionId && runner.session === "keep") {
      await this.store.setSession(key, agent, signal.sessionId);
      this.emit("runners", { key });
    }
    const board = this.manager.context(key).board;
    const holding = holdsHere(board, agent);
    // A Terminal window the tracker opened knows its task, even when the chat holds others.
    const windowTask = signal.sessionId ? this.terminals.list().find((w) => w.key === key && w.agent === agent && w.sessionId === signal.sessionId)?.task : undefined;
    if (!windowTask && holding.length !== 1) return { handled: false, detail: holding.length ? "The chat holds several tasks." : "The chat holds no task." };
    const task = windowTask ?? holding[0]!;
    const status = board.byId.get(task)?.status;
    const tool = signal.tool === "claude" ? "Claude Code" : signal.tool === "codex" ? "Codex" : signal.tool;
    if (signal.event === "prompt") {
      // The person wrote to it in its window (the tracker did not): the task is theirs until they
      // hand it back, which they may do in the same words ("yöneticiye raporla").
      const w = signal.sessionId ? this.terminals.list().find((x) => x.key === key && x.sessionId === signal.sessionId) : undefined;
      // Not what Claude Code starts by itself: going on when a usage limit resets, the note that a
      // background command ended (it comes as a tag), a slash command.
      const typed = signal.message?.trim() ?? "";
      const byItself = !typed || /^[/<]|^caveat:|^your \S* ?usage limit has reset\./i.test(typed) || w?.autoContinue === true || (w?.limitUntil !== undefined && Math.abs(Date.now() - w.limitUntil) < 15 * 60_000);
      if (w && !byItself && !this.trackerTyped(w, typed)) {
        if (handsToManager(typed)) await this.handBack(key, task, "chat");
        // Only "ne durumda?": it stays the manager's once the chat answered.
        else if (asksStatus(typed)) await this.personAsks(key, task, agent);
        else await this.personTakes(key, task, agent, "window");
        if (!asksStatus(typed)) await this.personConfirms(key, [task]);
      }
      if (status === "dispatched" || status === "blocked") {
        await this.manager.addEvent(key, { type: "started", task, agent, message: `${tool} is working.` }, "hook");
        return { handled: true, detail: "started", task };
      }
      return { handled: false, detail: "Already in progress.", task };
    }
    // It used a tool: it works. After a question the person answered in its window (a permission, an
    // input), or a command it waited for in the background, the session goes on without a new prompt.
    if (signal.event === "tool") {
      // It started something that runs by itself and that it will wait for.
      if (signal.watch && signal.sessionId) {
        const until = Date.now() + signal.watch.minutes * 60_000;
        this.watches.set(signal.sessionId, { key, agent, task, what: signal.watch.what, until });
        if (this.watches.size > 200) this.watches.delete(this.watches.keys().next().value!);
      }
      // A task parked until other tasks are done stays parked.
      if (board.byId.get(task)?.reasons.some((r) => r.kind === "waiting_for")) return { handled: false, detail: "Waits for other tasks.", task };
      if (status === "blocked" || status === "dispatched") {
        await this.manager.addEvent(key, { type: "started", task, agent, message: `${tool} goes on.` }, "hook");
        return { handled: true, detail: "started", task };
      }
      return { handled: false, detail: "Already in progress.", task };
    }
    if (signal.event === "stop") {
      this.answered(key, task, agent);
      const found = signal.message ? this.reportFrom(signal.message, task) : null;
      // "Watching: the person's test" is waiting for the person, not watching: it is for them to see. An approval in
      // their vault is given on the phone, and no answer here helps the chat: it goes on watching.
      const report = found?.status === "progress" && watchKind(found.summary) !== "vault" && waitsForPerson(found.summary)
        ? { ...found, status: "blocked" as const, reason: clip((found.summary ?? "").replace(/^\s*watching:\s*/i, ""), 4000) || "Waiting for your reply." }
        : found;
      // A conversation the person holds with the chat: its turn's end answers them.
      const yours = this.withPerson(key).get(task)?.agent === agent;
      if (yours) this.talked(key, task);
      // What it watches: from its tool calls, or kept with its window (across a restart of the app).
      const kept = this.terminals.list().find((w) => w.sessionId && w.sessionId === signal.sessionId && w.task === task && (w.watchUntil ?? 0) > Date.now());
      const watch = (signal.sessionId ? this.watches.get(signal.sessionId) : undefined) ?? (kept && { key: kept.key, agent: kept.agent, task: kept.task, what: kept.watchWhat ?? "what it started", until: kept.watchUntil! });
      if (watch && watch.until <= Date.now()) this.watches.delete(signal.sessionId!);
      // It ended with a report that could not be read: it waits with why, so the manager (or the
      // person) tells it what to fix. Not taken for a turn that watches what it started.
      const unread = report ? null : this.unreadReport(signal.message ?? "");
      if (unread && (status === "dispatched" || status === "in_progress")) {
        await this.manager.addEvent(key, { type: "blocked", task, agent, reason: `${UNREAD_REPORT}${unread}`, message: clip(signal.message ?? "", 4000) }, "hook");
        return { handled: true, detail: "report unread", task };
      }
      if (report) {
        await this.manager.recordReport({ ...report, agent: report.agent ?? agent, project: undefined }, "hook", key);
        // "Watching: …" in a progress report: it waits for what it started.
        if (report.status === "progress") this.watching(signal.sessionId, key, watch && watch.until > Date.now() ? watch : { what: clip((report.summary ?? "").replace(/^watching:\s*/i, "") || "what it started", 200), until: Date.now() + 60 * 60_000 });
        return { handled: true, detail: `report ${report.status}`, task };
      }
      // It speaks of another task: this one does not wait for an answer to that.
      if (status === "dispatched" || status === "in_progress") {
        const about = await this.otherReport(key, task, agent, signal.message ?? "", "hook", yours);
        if (about) return { handled: true, detail: "report on another task", task, remind: about.remind };
      }
      // It ended its turn while something it started still runs (a gate, a monitor), and it asks the
      // person nothing: it watches, it does not wait for a reply. Not when it answers the person, or
      // says it waits for them (a server it started in the background runs on meanwhile).
      if ((status === "dispatched" || status === "in_progress") && watch && watch.until > Date.now() && watch.task === task && !yours && !asksPerson(signal.message) && (waitsForVault(watch.what) || !waitsForPerson(signal.message))) {
        const at = new Date(watch.until).toTimeString().slice(0, 5);
        await this.manager.addEvent(key, { type: "progress", task, agent, message: clip(`Watching: ${watch.what} (until ${at}).${signal.message ? ` ${signal.message}` : ""}`, 4000) }, "hook");
        this.watching(signal.sessionId, key, watch);
        return { handled: true, detail: "watching", task };
      }
      for (const w of this.terminals.list()) if (w.sessionId === signal.sessionId && w.watchUntil !== undefined) this.terminals.setWatch(w);
      // It says it watches something in the background (CI, a deploy) and asks nothing: it watches,
      // for an hour at most, instead of waiting for a reply that only makes it say so again.
      const watches = status === "dispatched" || status === "in_progress" ? watchesInBackground(signal.message) : null;
      if (watches) {
        const said = { key, agent, task, what: watches, until: Date.now() + 60 * 60_000 };
        const at = new Date(said.until).toTimeString().slice(0, 5);
        await this.manager.addEvent(key, { type: "progress", task, agent, message: clip(`Watching: ${watches} (until ${at}).${signal.message ? ` ${signal.message}` : ""}`, 4000) }, "hook");
        this.watching(signal.sessionId, key, said);
        return { handled: true, detail: "watching", task };
      }
      if (status === "dispatched" || status === "in_progress") {
        await this.manager.addEvent(
          key,
          { type: "blocked", task, agent, reason: "Waiting for your reply.", message: signal.message ? clip(signal.message, 4000) : undefined },
          "hook",
        );
        return { handled: true, detail: "waiting", task };
      }
      return { handled: false, detail: "No change.", task };
    }
    // Claude Code tells through the same hook that it is using the computer: that needs nobody.
    if (signal.event === "attention" && /using your computer|done using|press esc to stop/i.test(signal.message ?? "")) {
      return { handled: false, detail: "Computer use note.", task };
    }
    // "Claude is waiting for your input" a minute after its turn ended: the turn's end said already
    // whether it waits for the person or watches what it started.
    if (signal.event === "attention" && idleNotice(signal)) {
      return { handled: false, detail: "Idle note: the turn's end decided.", task };
    }
    if (signal.event === "attention" && (status === "dispatched" || status === "in_progress")) {
      await this.manager.addEvent(key, { type: "blocked", task, agent, reason: `Needs you: ${clip(signal.message ?? tool, 500)}` }, "hook");
      return { handled: true, detail: "attention", task };
    }
    return { handled: false, detail: "No change.", task };
  }

  // ---- housekeeping -----------------------------------------------------------------------------

  private append(run: Run, text: string): void {
    run.lastOutputAt = Date.now();
    const stamp = new Date().toTimeString().slice(0, 8);
    const lines = text.split("\n").map((l, i) => (i === 0 ? `${stamp} ${l}` : `         ${l}`));
    for (const line of lines) {
      run.log.push(line);
      run.file?.write(line + "\n");
    }
    if (run.log.length > MAX_LOG) {
      const drop = run.log.length - MAX_LOG;
      run.log.splice(0, drop);
      run.logBase += drop;
    }
    const pending = this.pendingLines.get(run.id) ?? { key: run.key, from: run.logBase + run.log.length - lines.length, lines: [] };
    pending.lines.push(...lines);
    this.pendingLines.set(run.id, pending);
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => this.flushLines(), 250);
      this.flushTimer.unref?.();
    }
  }

  private flushLines(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    for (const [runId, p] of this.pendingLines) {
      const run = this.runs.get(runId);
      this.emit("runlog", { key: p.key, runId, from: p.from, lines: p.lines, lastActivity: run?.lastActivity });
    }
    this.pendingLines.clear();
  }

  private trimRuns(): void {
    const finished = [...this.runs.values()].filter((r) => r.state !== "running");
    for (const r of finished.slice(0, Math.max(0, finished.length - 200))) this.runs.delete(r.id);
  }

  /** True when the chat's CLI waits for its usage limit to reset. */
  isLimited(key: string, agent: string): boolean {
    return this.limits.has(limitKeyOf(this.store.chat(key, agent)));
  }

  /** True while a CLI waits for its usage limit: the desktop app keeps the computer awake for it. */
  hasLimits(): boolean {
    return this.limits.size > 0;
  }

  /** Lets every chat whose CLI's limit has reset go on now (also called when the computer wakes up). */
  async checkLimits(): Promise<void> {
    for (const l of [...this.limits.values()]) if (Date.now() >= l.until) await this.limitEnded(l.id);
  }

  /**
   * Records a CLI's limit and wakes its chats up when it resets. The clock is read again every
   * minute rather than trusting one long timer: a timer stands still while the computer sleeps,
   * so after a sleep the chats go on as soon as it wakes, not hours late.
   */
  private setLimit(limit: CliLimit, save = true): void {
    this.limits.set(limit.id, limit);
    const old = this.limitTimers.get(limit.id);
    if (old) clearTimeout(old);
    const tick = () => {
      this.limitTimers.delete(limit.id);
      const current = this.limits.get(limit.id);
      if (!current || this.closed) return;
      if (Date.now() >= current.until) {
        void this.limitEnded(limit.id).catch((e) => this.emit("warning", e));
        return;
      }
      const timer = setTimeout(tick, Math.min(Math.max(current.until - Date.now(), 1000), 60_000));
      timer.unref?.();
      this.limitTimers.set(limit.id, timer);
    };
    tick();
    if (save) void this.persistLimits();
    for (const key of this.manager.keys()) this.emit("runners", { key });
  }

  /** The limit has reset: every task parked by it goes on with its chat, then automatic dispatch resumes. */
  private async limitEnded(id: string): Promise<void> {
    this.limitTimers.delete(id);
    const limit = this.limits.get(id);
    if (this.closed || !limit) return;
    this.limits.delete(id);
    this.resets.set(id, limit.until);
    // A new window starts with the next run.
    this.windows.delete(id);
    await this.persistLimits();
    // Windows that waited for it take messages again; one whose task it stopped goes on by itself.
    this.windowsPastLimit(id);
    for (const key of this.manager.keys()) {
      let board;
      try {
        board = this.manager.context(key).board;
      } catch {
        continue;
      }
      for (const view of board.tasks) {
        if (limitKeyOf(this.store.chat(key, view.runtime.agent ?? view.task.agent)) === id) await this.goOnAfterLimit(key, view);
      }
      this.emit("runners", { key });
      this.scheduleAuto(key);
    }
  }

  /** Goes on with a task a limit parked, unless its chat cannot take it now. */
  private async goOnAfterLimit(key: string, view: TaskView): Promise<void> {
    if (view.status !== "blocked" || !parseLimitReason(view.runtime.reason)) return;
    const agent = view.runtime.agent ?? view.task.agent;
    const runner = this.store.chat(key, agent);
    if (this.limits.has(limitKeyOf(runner)) || runner.provider === "manual" || this.terminalBlocker(key, agent) || this.activeFor(key, agent)) return;
    // Others work here meanwhile: it goes on when there is room (see roomAgain).
    if (this.computerFull) {
      this.afterLimit.add(`${key}\u0000${view.task.id}`);
      return;
    }
    // The same conversation when one was started; else the task again, told to go on from where it got to.
    const last = [...this.runs.values()].reverse().find((r) => r.key === key && r.agent === agent && r.task === view.task.id);
    const noConversation = Boolean(last?.freshSession) && !last?.tools && !last?.usage?.output;
    try {
      if (noConversation) await this.start(key, view.task.id, agent, { auto: true });
      else {
        await this.reply(key, agent, CONTINUE_AFTER_LIMIT, view.task.id, { auto: true, room: true }).catch((e) => {
          // Its window cannot take a message now: it goes on there once it can (see tickWindows).
          if (e instanceof ComputerFull || this.terminals.of(key, agent)?.lineTaken) throw e;
          return this.start(key, view.task.id, agent, { auto: true });
        });
      }
    } catch (e) {
      if (e instanceof ComputerFull) this.afterLimit.add(`${key}\u0000${view.task.id}`);
      else this.errors.set(`${key}:${agent}`, (e as Error).message);
    }
  }

  /** A limit that is over before its time (a window works again): forgotten, and dispatch resumes. */
  private liftLimit(id: string, until: number): void {
    const limit = this.limits.get(id);
    if (!limit || limit.until !== until) return;
    this.limits.delete(id);
    this.resets.set(id, until);
    this.windowsPastLimit(id);
    const timer = this.limitTimers.get(id);
    if (timer) clearTimeout(timer);
    this.limitTimers.delete(id);
    void this.persistLimits();
    for (const key of this.manager.keys()) {
      this.emit("runners", { key });
      this.scheduleAuto(key);
    }
  }

  /** The person says the limit is over (a new plan, a reset they know of): go on now. */
  async retryLimit(key: string, agent: string): Promise<void> {
    const id = limitKeyOf(this.store.chat(key, agent));
    if (!this.limits.has(id)) throw new HttpError(409, "This chat's CLI does not wait for a usage limit.");
    this.lastLimit.delete(id);
    await this.limitEnded(id);
  }

  private async persistLimits(): Promise<void> {
    try {
      const data = { limits: [...this.limits.values()], windows: Object.fromEntries(this.windows), resets: Object.fromEntries(this.resets) };
      await writeFile(this.limitsFile, JSON.stringify(data, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
    } catch {
      // Best effort.
    }
  }

  private async writeActive(): Promise<void> {
    const active = [...this.runs.values()].filter((r) => r.state === "running").map((r) => ({ ...this.summary(r), ...(r.begun && { begun: r.begun }) }));
    // One after another: a run that ends at once does not leave the list from its start behind.
    await writePrivateAtomic(this.activeFile, JSON.stringify(active, null, 2) + "\n");
  }

  /** The same, as well as it can be done. */
  private persistActive(): Promise<void> {
    return this.writeActive().catch(() => undefined);
  }

  /** Stops every run; used when the app quits. */
  async close(): Promise<void> {
    this.closed = true;
    this.control?.close();
    if (this.windowTimer) clearInterval(this.windowTimer);
    this.windowTimer = null;
    for (const t of this.autoTimers.values()) clearTimeout(t);
    this.autoTimers.clear();
    for (const t of this.limitTimers.values()) clearTimeout(t);
    this.limitTimers.clear();
    for (const t of this.laterTimers.values()) clearTimeout(t);
    this.laterTimers.clear();
    for (const t of this.returnTimers.values()) clearTimeout(t);
    this.returnTimers.clear();
    for (const run of this.runs.values()) {
      if (run.state !== "running") continue;
      run.stopRequested = true;
      run.stopNote = APP_CLOSED;
      this.kill(run, "SIGTERM");
    }
  }
}
