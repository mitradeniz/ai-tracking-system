/**
 * What only the person can move on ("Needs you"): which tasks, why, and what each of them asks. One
 * rule without words of its own, so whoever shows it says it in the person's language: the computer
 * writes it into the document the phone reads (docs/cloud/protocol.md, "board").
 *
 * The desktop app still has its own copy (packages/ui/src/waiting.ts and model.ts); a test holds the
 * two together (packages/core/test/needs.test.ts) until it uses this one.
 */

import type { BoardStatus } from "./board.ts";
import { parseLimitReason } from "./limit.ts";
import { neededPermission, type NeededPermission } from "./permissions.ts";
import type { TaskIssue } from "./schema.ts";
import type { TaskSnapshot } from "./snapshot.ts";
import { explainStep, REFUSED, WINDOW_ASKS, type RefusedStep } from "./steps.ts";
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
  /**
   * Whether the chat got an answer in words after it asked this. Such a question is not open any more: the
   * chat works on the answer, or asks again. A permission is only answered by giving it.
   */
  answered?: (task: string, issue: TaskIssue) => boolean;
  /** Tasks the person works on with their chat themselves. */
  withPerson?: Readonly<Record<string, { agent: string } | undefined>>;
  manager?: {
    settings: ManagerRights;
    /** Its looks, newest first, with what each left for the person ("<task>: …"). */
    log: ReadonlyArray<{ forYou: readonly string[] }>;
    /** What it left in older looks, while the task waits as it did then. */
    left: ReadonlyArray<{ task: string; message: string }>;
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

/** What the tracker writes when a chat stopped without a question of its own. */
export const WAITING_FOR_REPLY = "Waiting for your reply.";
const NO_QUESTION = (reason: string) => reason === WAITING_FOR_REPLY || reason.startsWith("Stopped from") || reason.startsWith("The run stopped");

type HowItRuns = Pick<PersonView, "runs" | "chats" | "planned" | "answered">;

/** The CLI of a task's chat: in a sandbox (Codex, DeepSeek) a problem may show a permission the chat did not name. */
const providerOf = (view: HowItRuns, s: TaskSnapshot): string | undefined =>
  view.runs?.find((r) => r.task === s.id)?.provider ?? view.chats?.[s.agent ?? view.planned.get(s.id) ?? ""]?.provider;

/** The task with the questions that were answered in words closed. */
function withoutAnswered(view: HowItRuns, s: TaskSnapshot): TaskSnapshot {
  if (!view.answered || !s.issues?.length) return s;
  const provider = providerOf(view, s);
  const closed = (i: TaskIssue) => !i.state && !i.title.startsWith(REFUSED) && !i.title.startsWith(WINDOW_ASKS) && !neededPermission(i, provider) && view.answered!(s.id, i);
  return { ...s, issues: s.issues.map((i) => (closed(i) ? { ...i, state: "resolved" as const } : i)) };
}

/** Everything a task needs the person for: permissions, refused steps, decisions, questions. */
export function asksOfTask(view: Omit<HowItRuns, "answered">, s: TaskSnapshot): PersonAsk[] {
  const out: PersonAsk[] = [];
  const run = view.runs?.find((r) => r.task === s.id);
  const provider = providerOf(view, s);
  const refused: Array<{ index: number; title: string }> = [];
  let said = false;
  let rights = false;
  (s.issues ?? []).forEach((issue, index) => {
    if (issue.state || issue.kind === "warning") return;
    if (issue.title.startsWith(REFUSED)) {
      refused.push({ index, title: issue.title });
      return;
    }
    const permission = neededPermission(issue, provider);
    if (permission) rights = true;
    if (issue.kind === "needs-you") said = true;
    if (permission || issue.choices?.length || issue.kind === "needs-you") out.push({ from: "issue", index, issue, ...(permission && { permission }) });
  });
  if (refused.length) {
    out.push({ from: "steps", indexes: refused.map((r) => r.index), steps: refused.map((r) => explainStep(r.title.slice(REFUSED.length), run?.workdir)) });
  }
  if (s.status === "failed" && s.reason && run?.state === "failed" && run.error === s.reason) {
    if (SIGN_IN.test(s.reason)) out.unshift({ from: "signIn", reason: s.reason });
    else if (SESSION_GONE.test(s.reason)) out.unshift({ from: "sessionGone", reason: s.reason });
  }
  // The chat's own question, unless it already wrote down what it needs as problems.
  if (s.status === "blocked" && s.reason && !said && !goesOnByItself(s) && !NO_QUESTION(s.reason)) {
    const permission = rights ? undefined : neededPermission({ title: s.reason }, provider);
    out.unshift({ from: "reason", reason: s.reason, ...(permission && { permission }) });
  }
  return out;
}

const asksRight = (a: PersonAsk) => a.from === "steps" || ((a.from === "issue" || a.from === "reason") && Boolean(a.permission));

/** In progress, watching what it started, and asking something now. */
const asksMeanwhile = (s: TaskSnapshot) => s.status === "in_progress" && openAsks(s.issues).length > 0;
const FOR_TASK = /^([A-Za-z0-9][\w.-]*): ([\s\S]+)$/;

/** The tasks only the person can move on, by id. */
export function needsPerson(view: PersonView): Map<string, PersonNeed> {
  const out = new Map<string, PersonNeed>();
  const on = Boolean(view.manager?.settings.enabled);
  const settings = view.manager?.settings;
  const waits = (s: TaskSnapshot) => s.status === "blocked" || s.status === "failed" || s.status === "review" || asksMeanwhile(s);
  const left = new Map<string, string>();
  if (on) {
    // The newest message about a task is the one that counts.
    for (const look of view.manager!.log.slice(0, 10)) {
      for (const text of look.forYou) {
        const m = FOR_TASK.exec(text);
        if (m && !left.has(m[1]!)) left.set(m[1]!, m[2]!.trim());
      }
    }
    for (const l of view.manager!.left) if (!left.has(l.task)) left.set(l.task, l.message);
  }
  for (const task of view.tasks) {
    const s = withoutAnswered(view, task);
    if (!waits(s)) continue;
    const add = (why: NeedWhy, asks: PersonAsk[], message?: string) => out.set(s.id, { task: s.id, why, asks, ...(message !== undefined && { message }) });
    const asks = asksOfTask(view, s);
    // The person talks with its chat themselves: its question or its report waits for them.
    const talk = view.withPerson?.[s.id];
    if (talk && (s.agent ?? view.planned.get(s.id)) === talk.agent) {
      add("talking", asks);
      continue;
    }
    if (on) {
      const message = left.get(s.id);
      const rights = settings?.fullAuthority ? [] : asks.filter(asksRight);
      if (message !== undefined) add("left", asks, message);
      else if (s.status === "review" && !managerReviews(settings)) add("review", rights);
      else if (rights.length) add("rights", rights);
      if (out.has(s.id)) continue;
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
    if (index >= 0) add("warning", [{ from: "issue", index, issue: s.issues[index]! }]);
    else if (!on) add("waits", asks);
  }
  return out;
}

/** The status as the app shows it: waiting for something that comes by itself, the person's, or watching what it started. */
export function shownAs(s: TaskSnapshot, needs: ReadonlyMap<string, unknown>): BoardStatus | "watching" | "needs_you" {
  if (waitsForTasks(s) || (s.status === "blocked" && parseLimitReason(s.reason))) return "waiting";
  if (needs.has(s.id) && (s.status === "blocked" || s.status === "failed" || s.status === "review")) return "needs_you";
  return s.status === "in_progress" && /^Watching:/.test(s.lastMessage ?? "") ? "watching" : s.status;
}

/** What a chat that waits for a reply asked: the last line of its message with a question mark, or its last line. */
export function lastQuestion(message: string | null | undefined): string {
  const lines = (message ?? "")
    .replace(/```[\s\S]*?(?:```|$)/g, "")
    .replace(/\*\*/g, "")
    .split("\n")
    .map((l) => l.replace(/^[-*>#\d.)\s]+/, "").trim())
    .filter(Boolean);
  const asked = [...lines].reverse().find((l) => l.includes("?")) ?? lines[lines.length - 1] ?? "";
  return asked.replace(/\s+/g, " ");
}
