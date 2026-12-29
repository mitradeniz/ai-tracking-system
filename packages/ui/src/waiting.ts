import { asksWhileWatching, leftThere, needsPerson, notesForPerson, openAsks, waitsThere, WINDOW_ASKS, withoutAnswered, type PersonNeed, type PersonView, type Waiting } from "@aitrack/core";
import type { ManagerRun, ManagerSettings } from "./api.ts";
import type { T } from "./i18n.ts";
import { localReason, problemCard, viewOf, withPerson, type Model, type Problem } from "./model.ts";

/**
 * What waits for the person while a manager runs the project: what the manager left for them
 * (one message per task, the newest), and permissions a chat needs that the manager may not give.
 * Shown by the eye with a count, and answered there.
 */
export interface WaitingItem {
  /** Changes when the item says something new: an item the person marked seen comes back then. */
  id: string;
  task?: string;
  /** What the manager wrote to the person about it. */
  message?: string;
  /** The task's problems that need the person: a permission, refused steps, a decision, a question. */
  problems: Problem[];
  /** What to call it when neither says it: what a chat on another computer asks, or how the task stands. */
  what?: string;
}

/** What a chat on another computer asks, in a line. */
export const askText = (w: Waiting, t: T): string => w.question ?? t(`asks_${w.kind}`);

/**
 * The manager, when it looks at this project here: while another computer manages it, it does nothing for the chats on
 * this one, and only what the one there left for the person counts.
 */
const managerHere = (model: Model, manager: PersonView["manager"]): PersonView["manager"] =>
  manager && model.runners?.lead?.here === false ? { settings: { ...manager.settings, enabled: false }, log: [], left: manager.left?.filter((l) => l.there) } : manager;

/**
 * The manager as it counts for the tasks of this computer: also while another computer manages the project for the moment,
 * as it comes back here by itself then. When it does not, nobody here looks at them but the person.
 */
const managerOfOurs = (model: Model, manager: PersonView["manager"]): PersonView["manager"] => (model.runners?.lead?.returns ? manager : managerHere(model, manager));

/** Finished work waits for the person's review; and why, when the manager would do it but another computer manages the project. */
const reviewText = (model: Model, t: T): string => {
  const { lead, manager } = model.runners ?? {};
  return lead?.here === false && !lead.returns && lead.name && manager?.settings.enabled ? t("needs_reviewLead", { name: lead.name }) : t("needs_review");
};

/** Whether the manager here answers what a chat on another computer asks about this task. */
export function managerAnswersThere(model: Model, id: string): boolean {
  const asked = model.runners?.asks?.[id];
  return Boolean(asked && model.snap.get(id)?.elsewhere && !waitsThere(id, asked, managerHere(model, model.runners?.manager)));
}

/**
 * What the tasks ask the person that chats on other computers have, by task, with what the manager wrote when it left
 * them the question. (One that failed there is not theirs any more.)
 */
const askedElsewhere = (model: Model, manager = managerHere(model, model.runners?.manager)): Array<{ task: string; asks: Waiting[]; message?: string }> =>
  Object.entries(model.runners?.asks ?? {}).flatMap(([task, asked]) =>
    model.snap.get(task)?.elsewhere && waitsThere(task, asked, manager) ? [{ task, asks: asked.waiting, message: asked.manager && leftThere(task, manager) }] : [],
  );

/** A short, stable fingerprint of a text (FNV-1a). */
function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** The task's problems that a need shows, in the person's language. A task they talk with its chat about shows none: the talk is there. */
const cards = (model: Model, need: PersonNeed, t: T): Problem[] => (need.why === "talking" ? [] : need.asks.map((p) => problemCard(model, model.snap.get(need.task)!, p, t)));

export function waitingForYou(
  model: Model,
  log: ManagerRun[],
  settings: Partial<ManagerSettings> | undefined,
  t: T,
  left?: Array<{ task: string; message: string; there?: boolean }>,
): WaitingItem[] {
  const view = viewOf(model);
  const state = { settings: { ...settings, enabled: true }, log, left };
  const manager = managerHere(model, state);
  const needs = needsPerson({ ...view, tasks: [...model.snap.values()], manager: managerOfOurs(model, state) });
  const sign = (parts: string[]) => fingerprint(parts.join("\u0000"));
  // The full access warning is on the board and in its window; the eye does not list it.
  const items = [...needs.values()].filter((need) => need.why !== "warning").map((need) => {
    const review = model.snap.get(need.task)!.status === "review";
    const message = need.why === "talking" ? t(review ? "withYou_review" : "withYou_wait") : need.why === "review" ? reviewText(model, t) : need.message;
    const problems = cards(model, need, t);
    const what = message === undefined && !problems.length ? whyText(model, need, t) : undefined;
    return { id: sign([need.task, message ?? what ?? "", ...problems.map((p) => p.title)]), task: need.task, message, problems, ...(what && { what }) };
  });
  const theirs = askedElsewhere(model, manager).map(({ task, asks, message }) => ({ id: sign([task, ...asks.map((w) => w.id), ...(message ? [message] : [])]), task, ...(message && { message }), problems: [], what: askText(asks[0]!, t) }));
  return [...items, ...theirs, ...notesForPerson(log, view.planned, model.runners?.manager?.leftThere).map((message) => ({ id: sign(["", message]), message, problems: [] }))];
}

const forYouCache = new WeakMap<Model, Map<string, string>>();

/**
 * The tasks only the person can move on, with why: what the manager left for them and the
 * permissions it may not give, finished work when the person reviews it, the full access warning;
 * with the manager off, every task that waits for an answer, failed or is finished. The board marks
 * them "Needs you"; other blocked tasks are the manager's to handle. Which they are is worked out in
 * packages/core (needsPerson), for the phone too; here it gets its words.
 */
export function needsYou(model: Model, t: T): Map<string, string> {
  const cached = forYouCache.get(model);
  if (cached) return cached;
  const out = new Map<string, string>();
  for (const need of needsPerson({ ...viewOf(model), tasks: [...model.snap.values()], manager: managerOfOurs(model, model.runners?.manager) }).values()) out.set(need.task, whyText(model, need, t));
  for (const { task, asks, message } of askedElsewhere(model)) out.set(task, message ?? askText(asks[0]!, t));
  forYouCache.set(model, out);
  return out;
}

function whyText(model: Model, need: PersonNeed, t: T): string {
  const s = withoutAnswered(viewOf(model), model.snap.get(need.task)!);
  switch (need.why) {
    case "left":
      return need.message ?? "";
    case "talking":
      return t(s.status === "review" ? "withYou_review" : "withYou_wait");
    case "review":
      return reviewText(model, t);
    case "rights":
      return cards(model, need, t)[0]?.title ?? "";
    case "warning":
      return cards(model, need, t)[0]!.title.slice(WINDOW_ASKS.length);
    case "waits":
      if (asksWhileWatching(s)) return openAsks(s.issues)[0]!.issue.title;
      if (s.reason) return localReason(s.reason, t);
      // It gave up on another computer, which says why.
      return ((there) => (there ? askText(there, t) : t(`status_${s.status}`)))(model.runners?.asks?.[need.task]?.waiting[0]);
  }
}

/** The line under a card that only the person can move on: what the manager wrote them, or that it waits for their review. */
export function needsYouNote(model: Model, id: string, status: string, t: T): string | null {
  const forYou = needsYou(model, t);
  if (!forYou.has(id)) return null;
  const why = forYou.get(id);
  if (withPerson(model, id) && why) return why;
  if (status === "review") return reviewText(model, t);
  // Of a chat on another computer only this says what it asks.
  const manager = model.runners?.manager;
  return (manager?.settings.enabled || manager?.left?.some((l) => l.there && l.task === id) || model.runners?.asks?.[id]) && why ? why : null;
}
