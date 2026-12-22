/**
 * The hub document "board" (docs/cloud/protocol.md): what every task is doing and what waits for the
 * person, for the phone. Everything is worked out here, by the app's own rule (needsPerson in
 * @aitrack/core); the phone only shows it.
 *
 * What chats and people wrote goes through words(): cut, and without paths, environment variables and
 * keys. Prompts, plan texts, a problem's "fix" and what an option tells the chat never go in.
 */

import { createHash } from "node:crypto";
import {
  asksStatus,
  goesOnByItself,
  hubProjectId,
  lastQuestion,
  needsPerson,
  PHONE_LIMITS,
  serializeBoard,
  shownAs,
  WAITING_FOR_REPLY,
  waitsForTasks,
  windowAnswer,
  WINDOW_ANSWER,
  WINDOW_ASKS,
  type Board,
  type CommandAction,
  type PersonAsk,
  type PersonNeed,
  type PhoneBoard,
  type PhoneTask,
  type ProjectFile,
  type TaskIssue,
  type TaskSnapshot,
  type TaskView,
  type TrackEvent,
  type Waiting,
} from "@aitrack/core";
import type { RunnerState } from "../runners/runs.ts";
import type { ManagerState } from "../runners/supervisor.ts";
import type { WindowQuestion } from "../runners/terminal.ts";
import { words, type Words } from "./words.ts";

export interface BoardState {
  project: ProjectFile;
  board: Board;
  runners: Pick<RunnerState, "settings" | "runs" | "windows">;
  manager: Pick<ManagerState, "settings" | "log" | "left">;
  /** What a chat's Terminal window asks now, as the app read it from the window itself. */
  windowAsks?: (agent: string) => WindowQuestion | undefined;
  /** The commands this computer takes (its policy). Left out: the ones it knows. */
  allow?: readonly CommandAction[];
}

/** One entry of "waiting", with what it was made from: an answer to its id is about that, and only that. */
export interface WaitingItem {
  entry: Waiting;
  from: PersonAsk | { from: "review" } | { from: "status" };
}

const iso = (ts: string | undefined): string | undefined => {
  const at = Date.parse(ts ?? "");
  return Number.isNaN(at) ? undefined : new Date(at).toISOString();
};

/** The app's clip for a window's question (runners/runs.ts, cardFor). */
const cardClip = (s: string, n: number) => {
  const t = s.trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** What a problem asks, without what the person did with it. */
const askKey = (i: TaskIssue) => JSON.stringify([i.title, i.detail ?? "", i.kind ?? "", i.permission ?? null, (i.choices ?? []).map((c) => [c.label, c.reply ?? "", c.recommended ?? false])]);

/** The person's (or the manager's) words went to the chat: what it asked before that is answered. "How is it going?" answers nothing. */
const isReply = (e: TrackEvent) => {
  const said = e.type === "started" && e.source === "runner" ? /^Reply sent: ([\s\S]*)$/.exec(e.message ?? "")?.[1] : undefined;
  return said !== undefined && !asksStatus(said);
};

/**
 * When each open problem was asked, and since when the task waits as it does. A question that is
 * reported twice was asked once; one that comes back after the chat went on is asked anew.
 */
function askedAt(history: readonly TrackEvent[]) {
  let issues = new Map<string, { at: string; said: number }>();
  let status = { key: "", at: "" };
  let went = false;
  let reply = -1;
  history.forEach((e, i) => {
    if (e.type === "dispatched" || e.type === "started" || e.type === "reopened" || e.type === "approved") went = true;
    if (isReply(e)) reply = i;
    const states = e.type === "blocked" || e.type === "failed" || e.type === "review" || e.type === "done";
    if (e.issues) {
      const next = new Map<string, { at: string; said: number }>();
      for (const issue of e.issues) {
        if (issue.state) continue;
        const key = askKey(issue);
        const was = issues.get(key);
        // A note only marks problems resolved or open: nothing is asked again.
        if (was && e.type === "note") next.set(key, was);
        else next.set(key, { at: was && was.said > reply && !(went && states) ? was.at : e.ts, said: i });
      }
      issues = next;
    } else if (e.type === "dispatched" || e.type === "done" || e.type === "approved" || e.type === "reopened") issues.clear();
    if (states) {
      const key = JSON.stringify([e.type === "done" ? "review" : e.type, e.reason ?? "", e.message ?? ""]);
      if (key !== status.key || went) status = { key, at: e.ts };
      went = false;
    }
  });
  return {
    issue: (issue: TaskIssue) => issues.get(askKey(issue))?.at,
    /** Asked before the last reply to the chat. */
    answered: (issue: TaskIssue) => (issues.get(askKey(issue))?.said ?? history.length) < reply,
    status: status.at,
  };
}

type Asked = ReturnType<typeof askedAt>;

/** What the chat itself wrote last: not what was sent to it, nor what the app or the manager notes. */
function lastOfChat(history: readonly TrackEvent[]): string | undefined {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const e = history[i]!;
    if (!e.message || e.type === "note" || e.type === "dispatched" || e.type === "approved" || e.type === "reopened") continue;
    if (e.source === "manager" || (e.type === "started" && (e.source === "runner" || e.source === "hook" || e.source === "ui"))) continue;
    return e.message;
  }
  return undefined;
}

/** An entry before its texts are cut and cleaned. */
interface Draft {
  kind: Waiting["kind"];
  question?: string;
  detail?: string;
  choices?: Array<{ label: string; recommended?: boolean; act?: "approve" }>;
  text?: boolean;
  need?: Waiting["need"];
  /** Picking an option gives the chat a right. "exact": the texts say all of what it allows. */
  strong?: { exact: boolean };
}

/** The question a chat's window asks now, when this problem is the app's own card for it, option by option. */
function ownCard(issue: TaskIssue, q: WindowQuestion | undefined): WindowQuestion | undefined {
  if (!q || issue.title !== `${WINDOW_ASKS}${cardClip(q.text, 240)}`) return undefined;
  const options = q.options.slice(0, 5);
  const same = issue.choices?.length === options.length && options.every((o, i) => issue.choices![i]!.label === cardClip(o, 200) && issue.choices![i]!.reply === `${WINDOW_ANSWER}${i}`);
  return same ? q : undefined;
}

/** Claude Code shows only a part of a long command. */
const SHORTENED = /…|\.\.\.\s*$|\+\s?\d+\s(?:more\s)?lines?\b/im;

/**
 * A question of a Terminal window. An option there may let the chat do anything, so it is always
 * strong, and it has its options only when the app sees the question and the whole command. A chat that
 * writes such a card itself (its option would be picked in the window) gets no options.
 */
function windowDraft(issue: TaskIssue, q: WindowQuestion | undefined): Draft {
  const title = issue.title.startsWith(WINDOW_ASKS) ? issue.title.slice(WINDOW_ASKS.length) : issue.title;
  const command = q?.kind === "permission" ? q.command : undefined;
  const at = command ? title.indexOf(` — ${command.replace(/\s+/g, " ").slice(0, 24)}`) : -1;
  const about = command ?? q?.folder;
  const need = command ? "command" : q?.folder ? "folder" : undefined;
  return {
    // A question the app does not know as one about a right may still be one: strong, but not called that.
    kind: q?.kind === "other" || q?.kind === "account" ? "decision" : "approval",
    question: at > 0 ? title.slice(0, at) : title,
    ...(about && { detail: about }),
    ...(need && { need }),
    choices: (issue.choices ?? []).map((c) => ({ label: c.label })),
    strong: { exact: Boolean(command && command.length < 4000 && !SHORTENED.test(command) && q!.options.length <= PHONE_LIMITS.choices) },
  };
}

function draftOf(ask: PersonAsk, q: WindowQuestion | undefined): Draft {
  // Somebody has to do something at the computer: an answer from the phone changes nothing.
  if (ask.from === "signIn" || ask.from === "sessionGone") return { kind: ask.from === "signIn" ? "signIn" : "failed", question: ask.reason };
  if (ask.from === "steps") {
    const commands = ask.steps.every((s) => s.tool.startsWith("Bash "));
    return { kind: "approval", detail: ask.steps.map((s) => s.shown).join("\n"), ...(commands && { need: "command" as const }), strong: { exact: false } };
  }
  if (ask.from === "reason") {
    const question = ask.reason.replace(/^Needs you: /, "");
    return ask.permission ? { kind: "approval", question, need: ask.permission.kind, strong: { exact: false } } : { kind: "decision", question, text: true };
  }
  const { issue, permission } = ask;
  const choices = (issue.choices ?? []).map((c) => ({ label: c.label, ...(c.recommended && { recommended: true }) }));
  if (issue.title.startsWith(WINDOW_ASKS) || issue.choices?.some((c) => windowAnswer(c.reply ?? c.label) !== undefined)) return windowDraft(issue, ownCard(issue, q));
  if (permission) {
    const what = permission.value?.trim();
    // What is asked for stands on a line of its own: a chat may write "npm ci" and ask for all of "npm".
    const detail = [issue.detail?.trim(), issue.detail?.trim() !== what && what].filter(Boolean).join("\n");
    return { kind: "approval", question: issue.title, ...(detail && { detail }), need: permission.kind, choices, strong: { exact: Boolean(what && !permission.inferred) } };
  }
  return { kind: "decision", question: issue.title, ...(issue.detail && { detail: issue.detail }), choices, text: true };
}

/** The options as the phone may offer them; none when they could be mistaken, or say yes to something not shown. */
function offered(d: Draft, shown: Words[]): Waiting["choices"] {
  const all = (d.choices ?? []).slice(0, PHONE_LIMITS.choices).map((c) => ({ c, label: words(c.label, PHONE_LIMITS.label) }));
  if (!all.length || all.some((x) => !x.label.text) || new Set(all.map((x) => x.label.text)).size < all.length) return undefined;
  if (d.strong && !(d.strong.exact && [...shown, ...all.map((x) => x.label)].every((w) => w.whole))) return undefined;
  return all.map(({ c, label }) => ({ label: label.text, ...(c.recommended && { recommended: true }), ...(c.act && { act: c.act }) }));
}

/** What waits for the person, oldest first: a question each, so a task may have several. */
function waitingItems(state: BoardState, needs: ReadonlyMap<string, PersonNeed>, snaps: ReadonlyMap<string, TaskSnapshot>, askedOf: (view: TaskView) => Asked): WaitingItem[] {
  const items = new Map<string, WaitingItem>();
  for (const view of state.board.tasks) {
    const task = view.task.id;
    const need = needs.get(task);
    const s = snaps.get(task);
    if (!need || !s) continue;
    const agent = view.runtime.agent ?? view.task.agent;
    const q = state.windowAsks?.(agent);
    const asked = askedOf(view);
    const note = need.why === "left" ? words(need.message, PHONE_LIMITS.note).text : "";
    const add = (from: WaitingItem["from"], d: Draft, source: unknown, at: string | undefined) => {
      const since = iso(at) ?? iso(view.runtime.updatedAt) ?? new Date(0).toISOString();
      const question = words(d.question, PHONE_LIMITS.question);
      // A question that is too long for its place is all in the detail, as far as that goes.
      const detail = words(d.detail ?? (d.question && !question.whole && d.question.length > PHONE_LIMITS.question ? d.question : ""), PHONE_LIMITS.detail);
      const choices = offered(d, [question, detail]);
      // From the words as they were written: another question that reads the same here has another id.
      const id = `w_${createHash("sha256").update(JSON.stringify([state.project.project.id, task, agent, from.from, source, since])).digest("base64url").slice(0, 22)}`;
      if (items.has(id)) return;
      items.set(id, {
        from,
        entry: {
          id,
          task,
          kind: d.kind,
          ...(agent && { agent }),
          since,
          ...(question.text && { question: question.text }),
          ...(detail.text && { detail: detail.text }),
          ...(note && { note }),
          ...(choices && { choices }),
          ...(d.text && { text: true }),
          ...(d.strong && { strong: true }),
          ...(d.need && { need: d.need }),
        },
      });
    };
    if (view.status === "review") add({ from: "review" }, { kind: "review", choices: [{ label: "Approve", act: "approve" }], text: true }, view.runtime.summary ?? "", asked.status);
    for (const ask of need.asks) {
      if (ask.from === "issue") {
        const live = ownCard(ask.issue, q);
        // The title has the beginning of a command: the rest of a long one belongs to the question too.
        const rest = live?.command && !ask.issue.title.includes(live.command) ? live.command : "";
        add(ask, draftOf(ask, q), [askKey(ask.issue), rest], asked.issue(ask.issue));
      } else if (ask.from === "steps") {
        const at = ask.indexes.map((i) => asked.issue(view.runtime.issues[i]!)).filter((x): x is string => Boolean(x)).sort()[0];
        add(ask, draftOf(ask, q), ask.steps.map((x) => x.tool), at);
      } else add(ask, draftOf(ask, q), ask.reason, asked.status);
    }
    // Nothing written down that the person could answer: what the task's status says.
    if (!need.asks.length && (view.status === "failed" || (view.status === "blocked" && (note || !goesOnByItself(s))))) {
      const reason = view.runtime.reason ?? "";
      const question = reason === WAITING_FOR_REPLY ? lastQuestion(lastOfChat(view.runtime.history)) : reason.replace(/^Needs you: /, "");
      add({ from: "status" }, { kind: view.status === "failed" ? "failed" : "decision", question, text: true }, [reason, reason === WAITING_FOR_REPLY ? lastOfChat(view.runtime.history) : ""], asked.status);
    }
  }
  return [...items.values()].sort((a, b) => (a.entry.since < b.entry.since ? -1 : a.entry.since > b.entry.since ? 1 : 0)).slice(0, PHONE_LIMITS.waiting);
}

/** The commands that do something for a task now, of the ones this version does. */
function commandsFor(state: BoardState, view: TaskView): CommandAction[] {
  const { settings, runs, windows } = state.runners;
  const agent = view.runtime.agent ?? view.task.agent;
  const runsHere = (a: string) => (settings.chats[a]?.provider ?? "manual") !== "manual";
  const busy = (a: string) => runs.some((r) => r.agent === a && r.state === "running") || windows.some((w) => w.agent === a && (w.busy || w.question));
  const out: CommandAction[] = [];
  // As runs.start picks the chat: one that can take it now, else the first that can run it.
  if (view.status === "ready" || view.status === "failed") {
    const chat = view.candidates.find(runsHere) ?? [view.task.agent, ...view.task.alsoAgents].find(runsHere);
    if (chat && !busy(chat)) out.push("task.run");
  }
  const session = settings.chats[agent]?.sessionId || runs.some((r) => r.agent === agent && r.task === view.task.id && r.sessionId);
  const has = view.status === "in_progress" || view.status === "blocked" || view.status === "review" || view.status === "failed";
  if (has && runsHere(agent) && session && !busy(agent)) out.push("task.reply");
  if (view.status !== "done" && settings.withPerson?.[view.task.id]?.agent === agent && state.manager.settings.enabled) out.push("task.handBack");
  return state.allow ? out.filter((a) => state.allow!.includes(a)) : out;
}

/** What waits for the person and the tasks they are about, before they become a document. */
function worked(state: BoardState) {
  const snaps = new Map(serializeBoard(state.board).tasks.map((s) => [s.id, s]));
  const times = new Map<string, Asked>();
  const askedOf = (view: TaskView): Asked => {
    const known = times.get(view.task.id) ?? askedAt(view.runtime.history);
    times.set(view.task.id, known);
    return known;
  };
  const needs = needsPerson({
    tasks: [...snaps.values()],
    planned: new Map(state.board.tasks.map((v) => [v.task.id, v.task.agent])),
    runs: state.runners.runs,
    chats: state.runners.settings.chats,
    answered: (task, issue) => askedOf(state.board.byId.get(task)!).answered(issue),
    withPerson: state.runners.settings.withPerson,
    manager: state.manager,
  });
  return { snaps, needs, waiting: waitingItems(state, needs, snaps, askedOf) };
}

/** What waits for the person now, with what each entry was made from. */
export const waitingNow = (state: BoardState): WaitingItem[] => worked(state).waiting;

/** The document. The same state gives the same document, so it is published only when something changed. */
export function boardDoc(state: BoardState, now = Date.now()): PhoneBoard {
  const { project, board, runners } = state;
  const { snaps, needs, waiting } = worked(state);
  const one = (text: string | undefined, max: number) => words(text, max).text;
  return {
    v: 1,
    project: { id: hubProjectId(project.project.id), name: one(project.project.name, PHONE_LIMITS.title) },
    counts: { ...board.counts },
    chats: project.agents.map((a) => ({ id: a.id, name: one(a.name, PHONE_LIMITS.title) })),
    tasks: board.tasks.map((view): PhoneTask => {
      const s = snaps.get(view.task.id)!;
      const agent = view.runtime.agent ?? view.task.agent;
      const open = view.status !== "done" && view.status !== "waiting" && view.status !== "ready";
      const waitsFor = waitsForTasks(s) ?? (view.status === "waiting" ? view.reasons.flatMap((r) => (r.kind === "dependency" ? [r.task] : [])) : []);
      const reason = view.status === "blocked" || view.status === "failed" ? one(view.runtime.reason, PHONE_LIMITS.reason) : "";
      const last = one(lastOfChat(view.runtime.history), open ? PHONE_LIMITS.last : PHONE_LIMITS.lastClosed);
      const at = iso(view.runtime.updatedAt);
      const held = runners.settings.later?.[view.task.id];
      const until = iso(held?.at);
      const note = one(held?.note, PHONE_LIMITS.reason);
      const can = commandsFor(state, view);
      return {
        id: view.task.id,
        title: one(view.task.title, PHONE_LIMITS.title),
        status: view.status,
        shown: shownAs(s, needs),
        ...(agent && { agent }),
        ...(waitsFor.length && { waitsFor: waitsFor.slice(0, PHONE_LIMITS.waitsFor) }),
        ...(reason && { reason }),
        ...(last && { last }),
        ...(at && { at }),
        ...(held && until && Date.parse(until) > now && { later: { at: until, by: held.by, ...(note && { note }) } }),
        ...(can.length && { can }),
      };
    }),
    waiting: waiting.map((w) => w.entry),
  };
}
