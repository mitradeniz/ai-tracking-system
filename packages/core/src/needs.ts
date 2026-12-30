/**
 * What only the person can move on ("Needs you"): which tasks, why, and what each of them asks. The one
 * place of this rule, without words of its own, so whoever shows it says it in the person's language: the
 * desktop app (packages/ui/src/waiting.ts and model.ts), and the computer, which writes it into the
 * document the phone reads (docs/cloud/protocol.md, "board").
 */

import type { AskedThere } from "./asks.ts";
import type { BoardStatus } from "./board.ts";
import { withoutReports } from "./io.ts";
import { parseLimitReason } from "./limit.ts";
import { neededPermission, type NeededPermission } from "./permissions.ts";
import type { TaskIssue } from "./schema.ts";
import type { TaskSnapshot } from "./snapshot.ts";
import { explainStep, REFUSED, WINDOW_ASKS, windowAnswer, type RefusedStep } from "./steps.ts";
import { openAsks } from "./watch.ts";

/** The manager's settings that say what it does without the person. */
export interface ManagerRights {
  enabled: boolean;
  review?: boolean;
  approveDone?: boolean;
  fullAuto?: boolean;
  fullAuthority?: boolean;
}

/** What the rule looks at: the board, how the chats run, and the manager. */
export interface PersonView {
  tasks: readonly TaskSnapshot[];
  /** The chat each task is planned for (counts while no chat has it). */
  planned: ReadonlyMap<string, string>;
  /** Runs, newest first. */
  runs?: ReadonlyArray<{ task: string; state: string; provider: string; error?: string; workdir?: string }>;
  chats?: Readonly<Record<string, { provider: string } | undefined>>;
  /** Tasks the person works on with their chat themselves. "kept": they said so, and do not only write to it. */
  withPerson?: Readonly<Record<string, { agent: string; kept?: boolean } | undefined>>;
  manager?: {
    settings: ManagerRights;
    /** Its looks, newest first, with what each left for the person ("<task>: …"). */
    log: ReadonlyArray<{ forYou: readonly string[] }>;
    /** What it left, in whichever look, while the task waits as it did then. Without it every one of the last looks counts. */
    left?: ReadonlyArray<{ task: string; message: string; /** The manager on another computer left it. It counts also while the one here is off. */ there?: boolean }>;
  };
}

/** One thing a task needs the person for. */
export type PersonAsk =
  /** A problem the chat (or the app, for a question in its Terminal window) wrote down. */
  | { from: "issue"; index: number; issue: TaskIssue; permission?: NeededPermission }
  /** Steps the CLI refused, together. */
  | { from: "steps"; indexes: number[]; steps: RefusedStep[] }
  /** Why the chat stopped, when it wrote no problem down that says what it needs. */
  | { from: "reason"; reason: string; permission?: NeededPermission }
  /** The CLI is not signed in. */
  | { from: "signIn"; reason: string }
  /** The CLI does not find the conversation any more. */
  | { from: "sessionGone"; reason: string };

/** A problem of a task: what it asks the person, or something only to look at. */
export type TaskProblem =
  | PersonAsk
  /** Claude Code refused auto mode (an older version, or turned off for the account). */
  | { from: "autoMode"; reason: string }
  /** The task failed, for a reason no other problem tells. "run": its run did, not the work. */
  | { from: "failed"; reason: string; run: boolean };

/**
 * Why a task is the person's:
 * - left: the manager left it to them, with a message
 * - rights: a chat needs a permission that the manager may not give
 * - review: finished work they look at themselves
 * - talking: they talk with its chat themselves
 * - warning: Claude Code's full access warning, theirs to accept
 * - waits: nobody else answers it (no manager)
 */
export type NeedWhy = "left" | "rights" | "review" | "talking" | "warning" | "waits";

export interface PersonNeed {
  task: string;
  why: NeedWhy;
  /** What the manager wrote to the person about it. */
  message?: string;
  /** What it asks, in the order the app shows it. Empty: the task's status and reason say all there is. */
  asks: PersonAsk[];
}

/** Whether the manager approves finished tasks with these settings (the person did not keep reviewing for themselves). */
export const managerReviews = (s: ManagerRights | undefined): boolean => Boolean(s && s.review !== false && (s.approveDone || s.fullAuto || s.fullAuthority));

/** The tasks a blocked task waits for: its chat stopped it until they are done. Null otherwise. */
export function waitsForTasks(s: Pick<TaskSnapshot, "reasons">): string[] | null {
  const r = s.reasons.find((x) => x.kind === "waiting_for");
  return r?.kind === "waiting_for" ? r.tasks : null;
}

/** It goes on by itself: when other tasks are done, or its CLI's usage limit resets. */
export const goesOnByItself = (s: Pick<TaskSnapshot, "reasons" | "reason">): boolean => Boolean(waitsForTasks(s) || parseLimitReason(s.reason));

/** What a chat's CLI says when it is not signed in, and when the conversation to continue is gone. */
const SIGN_IN = /not logged in|please run \/login|not authenticated|unauthori[sz]ed|authentication (?:failed|required|error)|invalid (?:x-)?api[- ]key|codex login|please log ?in/i;
const SESSION_GONE = /no conversation found|unknown session|could not (?:find|resume) (?:the )?session/i;
const AUTO_MODE = /auto mode|invalid[^\n]{0,80}permission-mode|permission-mode[^\n]{0,80}(?:invalid|choices)/i;

/** What the tracker writes when a chat stopped without a question of its own. */
export const WAITING_FOR_REPLY = "Waiting for your reply.";
/** The person stopped it. */
export const STOPPED_BY_PERSON = "Stopped from the tracker. Reply to continue or send it again.";
/** The app closed while it ran: written as it closes, or when it starts again and finds the run it left. */
export const APP_CLOSED = "The run stopped when the app closed. Reply to continue or send it again.";
export const APP_HAD_CLOSED = "The run stopped when the app closed. Send it again or reply to continue.";

/**
 * Who stopped a run, when the reason is the tracker's own sentence about it. Only the whole text counts, as on
 * the phone (mobile/shared, Reason.kt): a chat's own words may begin the same way and ask something.
 */
export function stoppedBy(reason: string | null | undefined): "person" | "app" | undefined {
  if (reason === STOPPED_BY_PERSON || reason === "Stopped from the tracker.") return "person";
  return reason === APP_CLOSED || reason === APP_HAD_CLOSED ? "app" : undefined;
}
const asksNothing = (reason: string) => reason === WAITING_FOR_REPLY || stoppedBy(reason) !== undefined;

type HowItRuns = Pick<PersonView, "runs" | "chats" | "planned">;

/** The CLI of a task's chat: in a sandbox (Codex, DeepSeek) a problem may show a permission the chat did not name. */
const providerOf = (view: HowItRuns, s: TaskSnapshot): string | undefined =>
  view.runs?.find((r) => r.task === s.id)?.provider ?? view.chats?.[s.agent ?? view.planned.get(s.id) ?? ""]?.provider;

/**
 * The task with the questions that were answered in words closed: the chat works on the answer, or asks
 * again. A permission is only answered by giving it, and a problem that asks nothing stays what it is.
 */
export function withoutAnswered(view: HowItRuns, s: TaskSnapshot): TaskSnapshot {
  if (!s.answered?.length) return s;
  const provider = providerOf(view, s);
  const asks = (i: TaskIssue) => i.kind === "needs-you" || Boolean(i.choices?.length);
  const closed = (i: TaskIssue, index: number) =>
    s.answered!.includes(index) && !i.state && asks(i) && !i.title.startsWith(REFUSED) && !i.title.startsWith(WINDOW_ASKS) && !neededPermission(i, provider);
  return { ...s, issues: s.issues.map((i, index) => (closed(i, index) ? { ...i, state: "resolved" as const } : i)) };
}

/** Every open problem of a task, in the order the app shows them. Notes (kind "warning") need no answer and are not among them. */
export function problemsOfTask(view: HowItRuns, task: TaskSnapshot): TaskProblem[] {
  const s = withoutAnswered(view, task);
  const out: TaskProblem[] = [];
  const run = view.runs?.find((r) => r.task === s.id);
  const provider = providerOf(view, s);
  const refused: Array<{ index: number; title: string }> = [];
  let said = false;
  let rights = false;
  let told = false;
  (s.issues ?? []).forEach((issue, index) => {
    if (issue.state || issue.kind === "warning") return;
    if (issue.title.startsWith(REFUSED)) {
      refused.push({ index, title: issue.title });
      return;
    }
    const permission = neededPermission(issue, provider);
    if (permission) rights = true;
    if (issue.kind === "needs-you") said = true;
    if (issue.detail === s.reason) told = true;
    out.push({ from: "issue", index, issue, ...(permission && { permission }) });
  });
  if (refused.length) {
    out.push({ from: "steps", indexes: refused.map((r) => r.index), steps: refused.map((r) => explainStep(r.title.slice(REFUSED.length), run?.workdir)) });
  }
  if (s.status === "failed" && s.reason) {
    const reason = s.reason;
    const byRun = run?.state === "failed" && run.error === reason;
    if (byRun && SIGN_IN.test(reason)) out.unshift({ from: "signIn", reason });
    else if (byRun && SESSION_GONE.test(reason)) out.unshift({ from: "sessionGone", reason });
    else if (byRun && run.provider === "claude" && AUTO_MODE.test(reason)) out.unshift({ from: "autoMode", reason });
    else if (!told) out.unshift({ from: "failed", reason, run: byRun });
  }
  // The chat's own question, unless it already wrote down what it needs as problems.
  if (s.status === "blocked" && s.reason && !said && !goesOnByItself(s) && !asksNothing(s.reason)) {
    const permission = rights ? undefined : neededPermission({ title: s.reason }, provider);
    out.unshift({ from: "reason", reason: s.reason, ...(permission && { permission }) });
  }
  return out;
}

/** One thing that is still open on a finished task: a problem, or a note (kind "warning"). `asks`: it asks the person something. */
export type LeftItem = { asks: boolean } & ({ problem: TaskProblem } | { note: TaskIssue });

/**
 * What a finished task's chat left open, as its details list it; what asks the person something comes first. It stands in nobody's
 * way: the task is done. Of any other task there is nothing here.
 */
export function leftOnDone(view: HowItRuns, s: TaskSnapshot): LeftItem[] {
  if (s.status !== "done") return [];
  const asks = (i: TaskIssue) => i.kind === "needs-you" || Boolean(i.choices?.length);
  const all: LeftItem[] = [
    ...problemsOfTask(view, s).map((problem) => ({ problem, asks: problem.from === "issue" ? asks(problem.issue) : asksPersonFor(problem) })),
    ...(s.issues ?? []).filter((i) => i.kind === "warning" && !i.state).map((note) => ({ note, asks: asks(note) })),
  ];
  return [...all.filter((x) => x.asks), ...all.filter((x) => !x.asks)];
}

/** Whether a problem needs the person: a permission, refused steps, a decision, a question. The others are the chat's to solve. */
export const asksPersonFor = (p: TaskProblem): p is PersonAsk =>
  p.from === "issue" ? Boolean(p.permission || p.issue.choices?.length || p.issue.kind === "needs-you") : p.from !== "autoMode" && p.from !== "failed";

/**
 * Whether answering a problem may give its chat a right it does not have: a permission it asks for, steps
 * its CLI refused, a question of its Terminal window (or a text that would pick an option there). The
 * phone's board marks these `strong` (packages/server/src/cloud/board.ts).
 */
export const givesRight = (issue: TaskIssue, provider?: string): boolean =>
  issue.title.startsWith(WINDOW_ASKS) ||
  issue.title.startsWith(REFUSED) ||
  Boolean(neededPermission(issue, provider)) ||
  [issue.title, ...(issue.choices ?? []).flatMap((c) => [c.label, c.reply])].some((t) => Boolean(t) && windowAnswer(t!) !== undefined);

/** Everything a task needs the person for. */
export const asksOfTask = (view: HowItRuns, s: TaskSnapshot): PersonAsk[] => problemsOfTask(view, s).filter(asksPersonFor);

const asksRight = (a: PersonAsk) => a.from === "steps" || ((a.from === "issue" || a.from === "reason") && Boolean(a.permission));

/** In progress, watching what it started, and asking something now (an open "needs-you" problem). */
export const asksWhileWatching = (s: Pick<TaskSnapshot, "status" | "issues">): boolean => s.status === "in_progress" && openAsks(s.issues).length > 0;

/** The person talks with the task's chat themselves, while it is not done: the manager leaves it to them. */
export function talksWithChat<W extends { agent: string }>(view: Pick<PersonView, "planned"> & { withPerson?: Readonly<Record<string, W | undefined>> }, s: TaskSnapshot): W | undefined {
  const w = view.withPerson?.[s.id];
  return w && s.status !== "done" && (s.agent ?? view.planned.get(s.id)) === w.agent ? w : undefined;
}

/** What the manager left for the person: "<task>: …" about a task, anything else about the project. */
const FOR_TASK = /^([A-Za-z0-9][\w.-]*): ([\s\S]+)$/;

/** What the manager's last look left for the person about no task of the plan. Older ones are not about now. "there": that look was on another computer. */
export function notesForPerson(log: ReadonlyArray<{ forYou: readonly string[] }>, planned: ReadonlyMap<string, unknown>, there?: readonly string[]): string[] {
  const about = (text: string) => planned.has(FOR_TASK.exec(text)?.[1] ?? "");
  return [...new Set((there ?? log[0]?.forYou ?? []).filter((text) => !about(text)))].slice(0, 3);
}

/**
 * The tasks only the person can move on, by id, in the order the app lists them: with a manager, first
 * what it left for them as it wrote it, last the full access warnings; the rest in the plan's order.
 */
export function needsPerson(view: PersonView): Map<string, PersonNeed> {
  const out = new Map<string, PersonNeed>();
  const on = Boolean(view.manager?.settings.enabled);
  const settings = view.manager?.settings;
  // What a chat on another computer asks, that one says (asks.ts): here is only that the chat stopped.
  const waits = (s: TaskSnapshot) => !s.elsewhere && (s.status === "blocked" || s.status === "failed" || s.status === "review" || asksWhileWatching(s));
  const left = new Map<string, string>();
  for (const l of view.manager?.left ?? []) if (l.there) left.set(l.task, l.message);
  if (on) {
    // The newest message about a task is the one that counts.
    for (const look of view.manager!.log.slice(0, 10)) {
      for (const text of look.forYou) {
        const m = FOR_TASK.exec(text);
        // Not what it left before the task went on: a question from then says nothing about the finished work of now.
        if (m && !left.has(m[1]!) && (view.manager!.left?.some((l) => l.task === m[1]) ?? true)) left.set(m[1]!, m[2]!.trim());
      }
    }
    for (const l of view.manager!.left ?? []) if (!left.has(l.task)) left.set(l.task, l.message);
  }
  const tasks = new Map(view.tasks.map((s) => [s.id, s]));
  const warnings: PersonNeed[] = [];
  for (const id of new Set([...left.keys(), ...tasks.keys()])) {
    const task = tasks.get(id);
    if (!task) continue;
    const s = withoutAnswered(view, task);
    if (!waits(s)) continue;
    const add = (why: NeedWhy, asks: PersonAsk[], message?: string) => out.set(s.id, { task: s.id, why, asks, ...(message !== undefined && { message }) });
    const asks = asksOfTask(view, s);
    // The person talks with its chat themselves: its question waits for them. Its report too, unless the manager reviews
    // it once they write no more (they did not keep the task for themselves).
    const talk = talksWithChat(view, s);
    if (talk) {
      if (!(s.status === "review" && on && managerReviews(settings) && !talk.kept)) add("talking", asks);
      continue;
    }
    // Given up on another computer. What the manager here has of it is only that: it cannot tell what to do about it.
    if (s.status === "failed" && s.computer !== undefined) {
      add("waits", asks);
      continue;
    }
    if (on) {
      const message = left.get(s.id);
      const rights = settings?.fullAuthority ? [] : asks.filter(asksRight);
      if (message !== undefined) add("left", asks, message);
      else if (s.status === "review" && !managerReviews(settings)) add("review", rights);
      else if (rights.length) add("rights", rights);
      if (out.has(s.id)) continue;
    } else if (left.has(s.id)) {
      add("left", asks, left.get(s.id));
      continue;
    } else if (s.status === "review") {
      add("review", asks);
      continue;
    } else if (s.status === "in_progress") {
      add("waits", asks);
      continue;
    }
    if ((s.status !== "blocked" && s.status !== "failed") || goesOnByItself(s)) continue;
    // Claude Code's full access warning is the person's to accept, once.
    const index = (s.issues ?? []).findIndex((i) => !i.state && i.title.startsWith(WINDOW_ASKS) && /bypass permissions/i.test(i.title));
    if (index >= 0) {
      if (on) warnings.push({ task: s.id, why: "warning", asks: [{ from: "issue", index, issue: s.issues[index]! }] });
      else add("warning", [{ from: "issue", index, issue: s.issues[index]! }]);
    } else if (!on) add("waits", asks);
  }
  for (const w of warnings) out.set(w.task, w);
  return out;
}

/**
 * Whether what a chat on another computer asks waits for the person: not while the manager here answers it, unless it left
 * it to them. "manager": only when it manages the project here.
 */
export const waitsThere = (task: string, asked: AskedThere, manager?: Pick<NonNullable<PersonView["manager"]>, "settings" | "left">): boolean =>
  !(asked.manager && manager?.settings.enabled) || leftThere(task, manager) !== undefined;

/** What the manager wrote to the person when it left them such a question. */
export const leftThere = (task: string, manager?: Pick<NonNullable<PersonView["manager"]>, "settings" | "left">): string | undefined =>
  manager?.left?.find((l) => l.task === task && (manager.settings.enabled || l.there))?.message;

/** In progress, but it watches what it started (a gate, a build) and goes on by itself when that ends. */
export const watching = (s: Pick<TaskSnapshot, "status" | "lastMessage">): boolean => s.status === "in_progress" && /^Watching:/.test(s.lastMessage ?? "");

/** The status as the app shows it: waiting for something that comes by itself, the person's, or watching what it started. */
export function shownAs(s: TaskSnapshot, needs?: ReadonlyMap<string, unknown>): BoardStatus | "watching" | "needs_you" {
  if (waitsForTasks(s) || (s.status === "blocked" && parseLimitReason(s.reason))) return "waiting";
  if (needs?.has(s.id) && (s.status === "blocked" || s.status === "failed" || s.status === "review")) return "needs_you";
  return watching(s) ? "watching" : s.status;
}

/** What a chat that waits for a reply asked: the last line of its message with a question mark, or its last line. */
export function lastQuestion(message: string | null | undefined): string {
  const lines = withoutReports(message ?? "")
    .replace(/```[\s\S]*?(?:```|$)/g, "")
    .replace(/\*\*/g, "")
    .split("\n")
    .map((l) => l.replace(/^[-*>#\d.)\s]+/, "").trim())
    .filter(Boolean);
  const asked = [...lines].reverse().find((l) => l.includes("?")) ?? lines[lines.length - 1] ?? "";
  return asked.replace(/\s+/g, " ");
}
