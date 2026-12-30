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
  askedAt,
  askKey,
  givesRight,
  goesOnByItself,
  heldElsewhere,
  hubProjectId,
  lastQuestion,
  leftOnDone,
  leftThere,
  MANAGER_LAST,
  MOST_WATCHED,
  needsPerson,
  onlyPersonGives,
  PHONE_LIMITS,
  plainQuestion,
  problemsOfTask,
  serializeBoard,
  shownAs,
  stoppedBy,
  talksWithChat,
  WAITING_FOR_REPLY,
  waitsForTasks,
  waitsThere,
  watching,
  windowAnswer,
  WINDOW_ANSWER,
  WINDOW_ASKS,
  withWatch,
  type Asked,
  type Board,
  type ChatsDoc,
  type CommandAction,
  type Kept,
  type Marks,
  type PersonAsk,
  type PersonNeed,
  type PhoneAway,
  type PhoneBoard,
  type PhoneChat,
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
import { HIDDEN, words, type Words } from "./words.ts";

export interface BoardState {
  project: ProjectFile;
  board: Board;
  /** "lead": only when this computer does not manage the project. "asks": what the chats on the others ask (asks.ts). */
  runners: Pick<RunnerState, "settings" | "runs" | "windows" | "lead" | "asks" | "watches" | "away" | "computers" | "together">;
  manager: Pick<ManagerState, "settings" | "log" | "left">;
  /** The person just asked the task's chat how it goes: it is left alone while they read the answer. */
  glancing?: (task: string) => boolean;
  /** What a chat's Terminal window asks now, as the app read it from the window itself. */
  windowAsks?: (agent: string) => WindowQuestion | undefined;
  /** The commands this computer takes (its policy). Left out: the ones it knows. */
  allow?: readonly CommandAction[];
  /** What was said about the tasks, for the person's other computers (marks.ts). */
  marks?: Marks;
  /** What the project's manager keeps, for them too (kept.ts). */
  kept?: Kept;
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
  // The app's mark for picking an option in a window, anywhere in what the chat would be told.
  const picks = [issue.title, ...(issue.choices ?? []).flatMap((c) => [c.label, c.reply])].some((t) => t && windowAnswer(t) !== undefined);
  if (issue.title.startsWith(WINDOW_ASKS) || picks) return windowDraft(issue, ownCard(issue, q));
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

type Runners = BoardState["runners"];

/** Whether a chat cannot take a message now: it is at work, or its Terminal window asks something. */
export const chatBusy = (r: Runners, agent: string): boolean => r.runs.some((x) => x.agent === agent && x.state === "running") || r.windows.some((w) => w.agent === agent && (w.busy || Boolean(w.question)));

/** What is at work on a task: a run in the background, or a Terminal window that works, asks or watches what it started. */
export function atWorkOn(r: Runners, task: string): { run: string } | { window: string } | undefined {
  const run = r.runs.find((x) => x.task === task && x.state === "running");
  if (run) return { run: run.id };
  const w = r.windows.find((x) => x.task === task && (x.busy || x.question || x.watching));
  return w && { window: w.agent };
}

const runsHere = (r: Runners, agent: string) => (r.settings.chats[agent]?.provider ?? "manual") !== "manual";
const HAS_CHAT: ReadonlySet<string> = new Set(["in_progress", "blocked", "review", "failed"]);

/** Whether a message about this task can go to its chat now: it has a conversation to go on with, and is free. */
export function takesReply(r: Runners, view: TaskView): boolean {
  const task = view.task.id;
  const agent = view.runtime.agent ?? view.task.agent;
  const session = r.settings.chats[agent]?.sessionId || r.runs.some((x) => x.agent === agent && x.task === task && x.sessionId);
  return HAS_CHAT.has(view.status) && runsHere(r, agent) && Boolean(session) && !chatBusy(r, agent);
}

/** Whether the task can be sent now, to the chat runs.start picks: one that can take it, else the first that can run it. */
export function canStart(r: Runners, view: TaskView): boolean {
  if (view.status !== "ready" && view.status !== "failed") return false;
  const chat = view.candidates.find((a) => runsHere(r, a)) ?? [view.task.agent, ...view.task.alsoAgents].find((a) => runsHere(r, a));
  return Boolean(chat && !chatBusy(r, chat));
}

/** An option that is picked in the chat's Terminal window itself, not told to the chat. */
export const inWindow = (from: WaitingItem["from"]): boolean => from.from === "issue" && from.issue.title.startsWith(WINDOW_ASKS);

/** Whether a task was sent to another computer, and may have begun there: nothing here moves it on until that is known. */
const wasSent = (state: BoardState, task: string): boolean => state.runners.away?.[task]?.some((w) => w.why === "asked" || w.why === "sent") === true;

/** Why a ready task waits for other computers, by the names the person knows them by. */
function awayOf(state: BoardState, view: TaskView): PhoneAway[] {
  if (view.status !== "ready") return [];
  return (state.runners.away?.[view.task.id] ?? []).slice(0, PHONE_LIMITS.away).map((w) => {
    const name = words(state.runners.computers?.find((c) => c.id === w.computer)?.name, PHONE_LIMITS.title).text;
    const until = iso(w.until);
    return { why: w.why, ...(name && { name }), ...(until && { until }) };
  });
}

/** The commands that do something for a task now. */
function commandsFor(state: BoardState, view: TaskView, waiting: readonly WaitingItem[]): CommandAction[] {
  // Its chat is on another computer, which says whether it takes an answer: that goes there. No more can be done for it.
  if (heldElsewhere(view.runtime)) {
    const asked = state.runners.asks?.[view.task.id];
    return asked?.answer && waitsThere(view.task.id, asked, managerHere(state)) ? ["task.answer"] : [];
  }
  if (wasSent(state, view.task.id)) return [];
  const { settings, windows } = state.runners;
  const task = view.task.id;
  const agent = view.runtime.agent ?? view.task.agent;
  const busy = chatBusy(state.runners, agent);
  const starts = canStart(state.runners, view);
  const replies = takesReply(state.runners, view);
  const out: CommandAction[] = [];
  // Finished work is approved, and a window's option picked, without a message to the chat.
  const answerable = ({ entry, from }: WaitingItem) => (entry.choices && (from.from === "review" || inWindow(from))) || ((entry.choices || entry.text) && (replies || (starts && view.status === "failed")));
  if (waiting.some((w) => w.entry.task === task && answerable(w))) out.push("task.answer");
  if (starts) out.push("task.run");
  if (replies) out.push("task.reply");
  if (view.status !== "done" && settings.withPerson?.[task]?.agent === agent && state.manager.settings.enabled) out.push("task.handBack");
  if (windows.some((w) => w.agent === agent && w.task === task)) out.push("task.show");
  const holds = view.status === "waiting" || view.status === "ready" || view.status === "failed" || (view.status === "blocked" && !busy);
  if (holds || settings.later?.[task]) out.push("task.later");
  if (atWorkOn(state.runners, task)) out.push("task.stop");
  return state.allow ? out.filter((a) => state.allow!.includes(a)) : out;
}

/**
 * Whether a chat runs on another computer, where the settings it has here say nothing: the tasks it has now are all
 * there, or it has none, its last one was there and nothing here runs it.
 */
export function runsElsewhere(board: BoardState["board"], chat: string, provider: string): boolean {
  const view = board.agents.find((a) => a.agent.id === chat);
  if (view?.computer === undefined) return false;
  return view.holding.length ? view.holding.every((id) => heldElsewhere(board.byId.get(id)!.runtime)) : provider === "manual";
}

/** A chat's access here, by the rules of the command that changes it (access in tasks.ts). */
function accessOf(state: BoardState, chat: string): Pick<PhoneChat, "access" | "runs" | "can"> {
  const runner = state.runners.settings.chats[chat];
  const provider = runner?.provider ?? "manual";
  if (runsElsewhere(state.board, chat, provider)) return { runs: "elsewhere" };
  if (provider === "manual" || provider === "custom") return { runs: provider };
  // Named only when the policy does: unlike the others, no computer takes this one by itself.
  return runner?.access ? { access: runner.access, ...(state.allow?.includes("access.set") && { can: ["access.set"] }) } : {};
}

/** How the chats run, for the rules about what a task asks. */
const howItRuns = (state: BoardState) => ({
  planned: new Map(state.board.tasks.map((v) => [v.task.id, v.task.agent])),
  runs: state.runners.runs,
  chats: state.runners.settings.chats,
});

/**
 * Whether a chat asks for a right in any of its tasks that are not done. From their open problems themselves, not from
 * what waits for the person: that list leaves out what the manager may give, and it ends somewhere. Refused steps
 * are none of these: they stay refused whatever is written.
 */
export function asksForRight(state: BoardState, agent: string): boolean {
  const view = howItRuns(state);
  return serializeBoard(state.board).tasks.some(
    (s) =>
      s.status !== "done" &&
      (s.agent ?? view.planned.get(s.id)) === agent &&
      problemsOfTask(view, s).some((p) => (p.from === "issue" && (p.permission || givesRight(p.issue))) || (p.from === "reason" && p.permission)),
  );
}

/** The manager, when it looks at this project: elsewhere nobody but the person answers these chats, or a manager that says so (task.decide). */
const managerHere = (state: BoardState): BoardState["manager"] | undefined => (state.runners.lead?.here === false ? undefined : state.manager);

/** What waits for the person here and the tasks they are about, before they become a document. */
function worked(state: BoardState) {
  const snaps = new Map(serializeBoard(state.board).tasks.map((s) => [s.id, withWatch(s, state.runners.watches?.[s.id])]));
  const times = new Map<string, Asked>();
  const askedOf = (view: TaskView): Asked => {
    const known = times.get(view.task.id) ?? askedAt(view.runtime.history);
    times.set(view.task.id, known);
    return known;
  };
  const needs = needsPerson({
    tasks: [...snaps.values()],
    ...howItRuns(state),
    withPerson: state.runners.settings.withPerson,
    manager: managerHere(state),
  });
  return { snaps, needs, waiting: waitingItems(state, needs, snaps, askedOf) };
}

/** What waits for the person now, with what each entry was made from. */
export const waitingNow = (state: BoardState): WaitingItem[] => worked(state).waiting;

/** The words of a question as the chat wrote them, with what its options tell it. "last": when it is only in what the chat wrote last. */
const rawWords = (from: WaitingItem["from"], last: string): Array<string | undefined> =>
  from.from === "issue" ? [from.issue.title, from.issue.detail, ...(from.issue.choices ?? []).flatMap((c) => [c.label, c.reply])] : [last];

/**
 * Why the manager of the project, on another computer, may not answer what a task's chat asks here; undefined when it
 * may. It says so in the document for the others, and looks again when an answer comes. A task is the manager's only when
 * all it asks are plain questions, and the person neither stopped it, nor talks with its chat, nor put it off.
 */
export function notForManager(state: BoardState, task: string, { needs, waiting } = worked(state)): string | undefined {
  const view = state.board.byId.get(task);
  const asks = waiting.filter((w) => w.entry.task === task);
  if (!view || heldElsewhere(view.runtime) || (view.status !== "blocked" && view.status !== "in_progress") || !asks.length) return "its chat asks nothing here";
  if (state.allow && !state.allow.includes("task.decide")) return "this computer takes no answers of a manager";
  if (needs.get(task)?.why === "talking") return "they talk with its chat about it themselves";
  if (state.glancing?.(task)) return "they just asked its chat how it goes";
  if (stoppedBy(view.runtime.reason) === "person") return "they stopped it";
  if (Date.parse(state.runners.settings.later?.[task]?.at ?? "") > Date.now()) return "it is held back until a time";
  if (asksForRight(state, view.runtime.agent ?? view.task.agent)) return "its chat asks for a right";
  const last = lastOfChat(view.runtime.history) ?? "";
  if (onlyPersonGives(view.runtime.reason) || !asks.every(({ entry, from }) => plainQuestion(entry) && !rawWords(from, last).some(onlyPersonGives))) return "it is about a right, an account or a sign-in";
  // What was cut out of its words may be what it is about.
  const texts = asks.flatMap(({ entry }) => [entry.question, entry.detail, ...(entry.choices ?? []).map((c) => c.label)]);
  if (texts.some((t) => t?.includes(HIDDEN)) || asks.some(({ from }) => cutShort(from)) || last.length > MANAGER_LAST) return "it is too long, or has a secret in it";
  return undefined;
}

/** A question that is longer than what the others get of it. */
const cutShort = (from: WaitingItem["from"]): boolean =>
  from.from === "issue" && (from.issue.title.length > PHONE_LIMITS.question || (from.issue.detail?.length ?? 0) > PHONE_LIMITS.detail || (from.issue.choices ?? []).some((c) => c.label.length > PHONE_LIMITS.label));

/**
 * What the chats on this computer ask, for the person's other computers: the same words as on the board. What would
 * give a chat a right comes without its options: it is answered here only, as whoever shows it elsewhere could write
 * something else above them (docs/cloud/security.md).
 */
export function chatsDoc(state: BoardState): ChatsDoc {
  const now = worked(state);
  const { waiting } = now;
  const theirs = waiting.filter((w) => !w.entry.strong);
  return {
    v: 1,
    // Each with when something last happened to it. So this changes with all that the chats do, not only when one asks.
    tasks: state.board.tasks
      .filter((view) => HAS_CHAT.has(view.status) && view.runtime.computer === undefined)
      .map((view) => {
        const agent = view.runtime.agent ?? view.task.agent;
        const at = iso(view.runtime.updatedAt);
        // One that failed may begin on any computer by now: which one, is for whoever manages the project.
        const answer = view.status !== "failed" && commandsFor(state, view, theirs).includes("task.answer");
        const manager = answer && notForManager(state, view.task.id, now) === undefined;
        const last = manager ? words(lastOfChat(view.runtime.history), MANAGER_LAST).text : "";
        const watching = watchOf(state, view);
        return { id: view.task.id, status: view.status, ...(agent && { agent }), ...(at && { at }), ...(answer && { answer }), ...(manager && { manager, ...(last && { last }) }), ...(watching && { watching }) };
      }),
    waiting: waiting.map(({ entry: { choices, ...entry } }) => ({ ...entry, ...(choices && !entry.strong && { choices }) })),
    ...(state.marks && { marks: state.marks }),
    ...(state.kept && { kept: state.kept }),
  };
}

/** What the chat of a task watches, here or by the word of the computer it is on, and until when. */
function watchOf(state: BoardState, view: TaskView): { what: string; until?: string } | undefined {
  if (view.status !== "in_progress") return undefined;
  if (view.runtime.computer !== undefined) {
    const there = state.runners.watches?.[view.task.id];
    return there && { what: there.what, ...(there.until && { until: there.until }) };
  }
  const agent = view.runtime.agent ?? view.task.agent;
  const w = state.runners.windows.find((x) => x.agent === agent && x.task === view.task.id)?.watch;
  // Without a window only its own words say so, and not until when.
  const said = /^Watching:\s*([^\n]*)/.exec(view.runtime.lastMessage ?? "")?.[1];
  if (!w && said === undefined) return undefined;
  const what = words(w?.what ?? said!.replace(/ \(until \d\d:\d\d\)[\s\S]*$/, ""), MOST_WATCHED).text || "what it started";
  return { what, ...(w && { until: w.until }) };
}

/**
 * What a finished task's chat left open: how many, and the words of what asks the person something. Of the rest only the number
 * goes out, and nothing can be picked: it is read and closed at the computer.
 */
function leftOpenOf(state: BoardState, view: TaskView, s: TaskSnapshot): PhoneTask["leftOpen"] {
  const left = leftOnDone(howItRuns(state), s);
  if (!left.length) return undefined;
  const q = state.windowAsks?.(view.runtime.agent ?? view.task.agent);
  const asks = left.filter((x) => x.asks).slice(0, PHONE_LIMITS.leftAsks).map((x) => {
    const d = "note" in x ? { question: x.note.title, detail: x.note.detail } : draftOf(x.problem as PersonAsk, q);
    const [question, detail] = [words(d.question, PHONE_LIMITS.question).text, words(d.detail, PHONE_LIMITS.detail).text];
    return { ...(question && { question }), ...(detail && { detail }) };
  });
  return { n: left.length, ...(asks.length && { asks }) };
}

/** What waits, with what the chats on other computers ask and the manager here does not answer, oldest first. */
function withTheirs(own: Waiting[], state: BoardState): Waiting[] {
  const out = own.map((w) => {
    // It gave up there, and this board only knew that it did.
    const there = w.kind === "failed" && !w.question && state.runners.asks?.[w.task]?.waiting[0];
    return there ? { ...w, kind: there.kind, ...(there.question && { question: there.question }), ...(there.detail && { detail: there.detail }) } : w;
  });
  for (const [task, asked] of Object.entries(state.runners.asks ?? {})) {
    const view = state.board.byId.get(task);
    if (!view || !heldElsewhere(view.runtime) || !waitsThere(task, asked, managerHere(state))) continue;
    const note = words(leftThere(task, managerHere(state)), PHONE_LIMITS.note).text;
    out.push(...asked.waiting.map((w) => (note ? { ...w, note } : w)));
  }
  return out.sort((a, b) => (a.since < b.since ? -1 : a.since > b.since ? 1 : 0)).slice(0, PHONE_LIMITS.waiting);
}

/** The document. The same state gives the same document, so it is published only when something changed. */
export function boardDoc(state: BoardState, now = Date.now()): PhoneBoard {
  const { project, board, runners } = state;
  const { snaps, needs, waiting } = worked(state);
  const all = withTheirs(waiting.map((w) => w.entry), state);
  const mine = new Map([...needs.keys(), ...all.map((w) => w.task)].map((id) => [id, true]));
  const one = (text: string | undefined, max: number) => words(text, max).text;
  return {
    v: 1,
    project: { id: hubProjectId(project.project.id), name: one(project.project.name, PHONE_LIMITS.title), ...(state.allow?.includes("project.refresh") && { can: ["project.refresh"] }) },
    counts: { ...board.counts },
    chats: project.agents.map((a) => ({ id: a.id, name: one(a.name, PHONE_LIMITS.title), ...accessOf(state, a.id) })),
    tasks: board.tasks.map((view): PhoneTask => {
      const s = snaps.get(view.task.id)!;
      const agent = view.runtime.agent ?? view.task.agent;
      const open = view.status !== "done" && view.status !== "waiting" && view.status !== "ready";
      // While the computers work together a ready task may wait for the one that changes the same files.
      const inWay = view.status === "ready" ? runners.together?.waits[view.task.id] : undefined;
      const waitsFor = inWay?.why === "paths" ? [inWay.task] : waitsForTasks(s) ?? (view.status === "waiting" ? view.reasons.flatMap((r) => (r.kind === "dependency" ? [r.task] : [])) : []);
      const reason = view.status === "blocked" || view.status === "failed" ? one(view.runtime.reason, PHONE_LIMITS.reason) : "";
      const last = one(lastOfChat(view.runtime.history) ?? (s.elsewhere && watching(s) ? s.lastMessage! : undefined), open ? PHONE_LIMITS.last : PHONE_LIMITS.lastClosed);
      const at = iso(view.runtime.updatedAt);
      const held = runners.settings.later?.[view.task.id];
      const until = iso(held?.at);
      const note = one(held?.note, PHONE_LIMITS.reason);
      const away = awayOf(state, view);
      const can = commandsFor(state, view, waiting);
      const yours = talksWithChat({ planned: new Map([[view.task.id, view.task.agent]]), withPerson: runners.settings.withPerson }, s);
      const watched = watchOf(state, view);
      const leftOpen = leftOpenOf(state, view, s);
      return {
        id: view.task.id,
        title: one(view.task.title, PHONE_LIMITS.title),
        status: view.status,
        shown: shownAs(s, mine),
        ...(agent && { agent }),
        ...(s.elsewhere && { computer: s.computer }),
        ...(waitsFor.length && { waitsFor: waitsFor.slice(0, PHONE_LIMITS.waitsFor) }),
        ...(reason && { reason }),
        ...(last && { last }),
        ...(at && { at }),
        ...(yours && { withPerson: { agent: yours.agent, since: iso(yours.since) ?? new Date(0).toISOString(), ...(yours.kept && { kept: true as const }) } }),
        ...(watched && { watching: watched }),
        ...(held && until && Date.parse(until) > now && { later: { at: until, by: held.by, ...(note && { note }) } }),
        ...(away.length && { away }),
        ...(leftOpen && { leftOpen }),
        ...(can.length && { can }),
      };
    }),
    waiting: all,
  };
}
