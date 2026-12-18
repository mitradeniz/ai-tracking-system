import { openAsks, parseLimitReason, WINDOW_ASKS, type TaskSnapshot } from "@aitrack/core";
import { managerReviews, type ManagerRun, type ManagerSettings } from "./api.ts";
import type { T } from "./i18n.ts";
import { localReason, problemsOf, waitingFor, withPerson, type Model, type Problem } from "./model.ts";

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
}

/** Statuses in which a task still waits for something. */
const WAITING = new Set(["blocked", "failed", "review"]);
/** In progress, watching what it started, and asking something now (an open "needs-you" problem). */
export const asksWhileWatching = (s: Pick<TaskSnapshot, "status" | "issues"> | undefined): boolean => s?.status === "in_progress" && openAsks(s.issues).length > 0;
/** It waits for something: blocked, failed, finished, or asking while it watches. */
const waits = (s: TaskSnapshot | undefined): boolean => Boolean(s && (WAITING.has(s.status) || asksWhileWatching(s)));
const FOR_TASK = /^([A-Za-z0-9][\w.-]*): ([\s\S]+)$/;

/** A short, stable fingerprint of a text (FNV-1a). */
function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

const needsPerson = (p: Problem) => Boolean(p.permission || p.steps?.length || p.choices?.length || p.kind === "needs-you");

export function waitingForYou(
  model: Model,
  log: ManagerRun[],
  settings: Partial<ManagerSettings> | undefined,
  t: T,
  left: Array<{ task: string; message: string }> = [],
): WaitingItem[] {
  const items = new Map<string, Omit<WaitingItem, "id">>();
  const general: string[] = [];
  // Newest look first: the first message about a task is the one that counts.
  log.slice(0, 10).forEach((run, n) => {
    for (const text of run.forYou) {
      const m = FOR_TASK.exec(text);
      const task = m && model.task.has(m[1]!) ? m[1]! : undefined;
      if (!task) {
        // Notes about no task in particular: from the last look only, they are about now.
        if (n === 0 && !general.includes(text)) general.push(text);
        continue;
      }
      if (items.has(task)) continue;
      if (!waits(model.snap.get(task))) continue;
      items.set(task, { task, message: m![2]!.trim(), problems: [] });
    }
  });
  // What it left for the person in an older look, while the task still waits as it was then.
  for (const l of left) {
    if (items.has(l.task) || !model.task.has(l.task)) continue;
    if (waits(model.snap.get(l.task))) items.set(l.task, { task: l.task, message: l.message, problems: [] });
  }
  for (const s of model.snap.values()) {
    if (!waits(s)) continue;
    // The person talks with its chat themselves: it is theirs, and shown as such.
    if (withPerson(model, s.id)) {
      items.set(s.id, { task: s.id, message: t(s.status === "review" ? "withYou_review" : "withYou_wait"), problems: [] });
      continue;
    }
    const item = items.get(s.id);
    const problems = problemsOf(model, s, t).filter(needsPerson);
    // A permission is the person's to give unless the manager has full authority; the rest of a
    // task's problems are shown with what the manager wrote about it.
    const own = settings?.fullAuthority ? [] : problems.filter((p) => p.permission || p.steps?.length);
    // Finished work the person reviews themselves (the manager's review switch is off).
    const toReview = s.status === "review" && settings?.enabled !== undefined && !managerReviews(settings as ManagerSettings);
    if (!item && !own.length && !toReview) continue;
    items.set(s.id, { task: s.id, message: item?.message ?? (toReview ? t("needs_review") : undefined), problems: item ? problems : own });
  }
  const sign = (parts: string[]) => fingerprint(parts.join("\u0000"));
  return [
    ...[...items.values()].map((i) => ({ ...i, id: sign([i.task ?? "", i.message ?? "", ...i.problems.map((p) => p.title)]) })),
    ...general.slice(0, 3).map((message) => ({ id: sign(["", message]), message, problems: [] })),
  ];
}

const forYouCache = new WeakMap<Model, Map<string, string>>();

/**
 * The tasks only the person can move on, with why: what the manager left for them and the
 * permissions it may not give, finished work when the person reviews it, the full access warning;
 * with the manager off, every task that waits for an answer, failed or is finished. The board marks
 * them "Needs you"; other blocked tasks are the manager's to handle.
 */
export function needsYou(model: Model, t: T): Map<string, string> {
  const cached = forYouCache.get(model);
  if (cached) return cached;
  const out = new Map<string, string>();
  const manager = model.runners?.manager;
  const on = Boolean(manager?.settings.enabled);
  if (on && manager) {
    for (const w of waitingForYou(model, manager.log, manager.settings, t, manager.left)) if (w.task) out.set(w.task, w.message ?? w.problems[0]?.title ?? "");
  }
  for (const s of model.snap.values()) {
    if (out.has(s.id)) continue;
    // The person talks with its chat themselves: its question or its report waits for them.
    if (withPerson(model, s.id) && (s.status === "blocked" || s.status === "failed" || s.status === "review" || asksWhileWatching(s))) {
      out.set(s.id, t(s.status === "review" ? "withYou_review" : "withYou_wait"));
      continue;
    }
    // It asks something while it watches: with the manager off, the person answers it.
    if (asksWhileWatching(s)) {
      if (!on) out.set(s.id, openAsks(s.issues)[0]!.issue.title);
      continue;
    }
    if (s.status === "review" && !(on && managerReviews(manager?.settings))) {
      out.set(s.id, t("needs_review"));
      continue;
    }
    if (s.status !== "blocked" && s.status !== "failed") continue;
    if (waitingFor(s) || parseLimitReason(s.reason)) continue;
    // Claude Code's full access warning is the person's to accept, once.
    const warning = s.issues?.find((i) => !i.state && i.title.startsWith(WINDOW_ASKS) && /bypass permissions/i.test(i.title));
    if (warning) {
      out.set(s.id, warning.title.slice(WINDOW_ASKS.length));
      continue;
    }
    if (!on) out.set(s.id, s.reason ? localReason(s.reason, t) : t(`status_${s.status}`));
  }
  forYouCache.set(model, out);
  return out;
}

/** The line under a card that only the person can move on: what the manager wrote them, or that it waits for their review. */
export function needsYouNote(model: Model, id: string, status: string, t: T): string | null {
  const forYou = needsYou(model, t);
  if (!forYou.has(id)) return null;
  const why = forYou.get(id);
  if (withPerson(model, id) && why) return why;
  if (status === "review") return t("needs_review");
  return model.runners?.manager?.settings.enabled && why ? why : null;
}
