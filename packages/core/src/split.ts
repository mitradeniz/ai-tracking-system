/**
 * Getting a plan ready for several computers (docs/cloud/protocol.md, "Before they work together"): the manager says
 * which paths the tasks change and which wait for which, the person takes what they want of it, and the rules here say what can
 * be done at the same time. Nothing here changes a plan.
 */

import { z } from "zod";
import { isEverywhere, sharedPath } from "./cowork.ts";
import { SIGN_IN_TAG } from "./computers.ts";
import { EditError, updateProjectInfoInFile, upsertTaskInFile } from "./edit.ts";
import { jsonObjectsIn, parseProjectFile } from "./io.ts";
import type { ProjectFile, Task } from "./schema.ts";

/** What a task would get. It only gets more: nothing that stands in the plan is taken away or replaced. */
export interface SplitChange {
  id: string;
  /** Only for a task that names none. */
  allowedPaths?: string[];
  /** More tasks that it waits for. */
  dependsOn?: string[];
  /** It needs the person's sign-ins, a phone or a tool that only their main computer has. */
  mainOnly?: true;
  /** Why, in a few words. */
  why?: string;
}

export interface SplitPlan {
  tasks: SplitChange[];
  summary?: string;
}

const list = (max: number) => z.array(z.string().max(max)).max(30);
const ChangeSchema = z.object({ id: z.string().min(1).max(80), allowedPaths: list(300).optional(), dependsOn: list(80).optional(), mainOnly: z.boolean().optional(), why: z.string().max(400).optional() });
const SplitSchema = z.object({ tasks: z.array(ChangeSchema).max(300), summary: z.string().max(2000).optional() });

const noNulls = (v: unknown): unknown =>
  Array.isArray(v) ? v.filter((x) => x !== null).map(noNulls) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).flatMap(([k, x]) => (x === null ? [] : [[k, noNulls(x)]]))) : v;

/** Reads the manager's answer: the last JSON object in it that has "tasks". */
export function parseSplit(text: string): SplitPlan {
  const last = jsonObjectsIn(text).filter((o) => "tasks" in o.value).at(-1);
  if (!last) throw new Error('The answer has no JSON object with "tasks".');
  const r = SplitSchema.safeParse(noNulls(last.value));
  if (!r.success) throw new Error(`The answer is not valid: ${r.error.issues.map((i) => `${i.path.join(".") || "answer"}: ${i.message}`).join("; ")}`);
  const { tasks, summary } = r.data;
  return { tasks: tasks.map(({ mainOnly, ...t }) => ({ ...t, ...(mainOnly && { mainOnly: true as const }) })), ...(summary && { summary }) };
}

/** Why a part of an answer is left out: the task is not in the plan, is at work or done, or what is said of it cannot be. */
export interface SplitDropped {
  task: string;
  why: "unknown" | "begun" | "hasPaths" | "path" | "dependency" | "circle";
  what?: string;
}

const usable = (path: string) => path.length > 0 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(path) && !/^(?:[/\\~!]|[A-Za-z]:)/.test(path) && !isEverywhere(path);

/** The tasks that nobody has begun: only these may change. "statusOf": as on the board; without one, not begun. */
export type StatusOf = (task: string) => string | undefined;
const OPEN = new Set(["ready", "waiting", undefined]);

/** What of an answer can be done to this plan. Each task once, and only with what it does not have. */
export function checkSplit(project: Pick<ProjectFile, "tasks">, statusOf: StatusOf, split: SplitPlan): { changes: SplitChange[]; dropped: SplitDropped[] } {
  const byId = new Map(project.tasks.map((t) => [t.id, t]));
  const waits = new Map(project.tasks.map((t) => [t.id, new Set(t.dependsOn)]));
  const dropped: SplitDropped[] = [];
  const changes = new Map<string, SplitChange>();
  const reaches = (from: string, to: string): boolean => {
    const seen = new Set<string>();
    const next = [from];
    while (next.length) {
      const id = next.pop()!;
      if (id === to) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      next.push(...(waits.get(id) ?? []));
    }
    return false;
  };
  for (const { id, allowedPaths = [], dependsOn = [], mainOnly, why } of split.tasks) {
    const task = byId.get(id);
    const drop = (reason: SplitDropped["why"], what?: string) => void dropped.push({ task: id, why: reason, ...(what !== undefined && { what }) });
    if (!task || changes.has(id)) {
      if (!task) drop("unknown");
      continue;
    }
    if (!OPEN.has(statusOf(id))) {
      drop("begun");
      continue;
    }
    const paths: string[] = [];
    if (task.allowedPaths.some((p) => p.trim())) {
      if (allowedPaths.length) drop("hasPaths");
    } else
      for (const p of new Set(allowedPaths.map((x) => x.trim()))) {
        if (usable(p)) paths.push(p);
        else drop("path", p);
      }
    const deps: string[] = [];
    for (const d of new Set(dependsOn.map((x) => x.trim()))) {
      if (waits.get(id)!.has(d) || statusOf(d) === "done") continue;
      if (!byId.has(d) || d === id) drop("dependency", d);
      else if (reaches(d, id)) drop("circle", d);
      else {
        deps.push(d);
        waits.get(id)!.add(d);
      }
    }
    const main = mainOnly === true && !task.tags.includes(SIGN_IN_TAG);
    if (paths.length || deps.length || main) changes.set(id, { id, ...(paths.length && { allowedPaths: paths }), ...(deps.length && { dependsOn: deps }), ...(main && { mainOnly: true as const }), ...(why && { why }) });
  }
  return { changes: [...changes.values()], dropped };
}

/** A task as it would be with a change. */
const changed = (task: Task, c: SplitChange | undefined): Task =>
  c ? { ...task, allowedPaths: c.allowedPaths ?? task.allowedPaths, dependsOn: [...task.dependsOn, ...(c.dependsOn ?? [])], tags: c.mainOnly ? [...task.tags, SIGN_IN_TAG] : task.tags } : task;

export const withChanges = (tasks: readonly Task[], changes: readonly SplitChange[]): Task[] => {
  const by = new Map(changes.map((c) => [c.id, c]));
  return tasks.map((t) => changed(t, by.get(t.id)));
};

/**
 * The open tasks in rounds: those of one round can run at the same time, by the rules of cowork.ts. A task goes into
 * the first round after all it waits for in which nothing is in its way. One that names no paths stands alone. A chat has one task at a time on each
 * of "computers". It is a forecast, for the person to see: who gets what is settled when a task is ready.
 */
export function sideBySide(tasks: readonly Task[], statusOf: StatusOf, computers = 2): string[][] {
  const left = new Map(tasks.filter((t) => statusOf(t.id) !== "done").map((t) => [t.id, t]));
  const names = (t: Task) => t.allowedPaths.filter((p) => p.trim());
  const rounds: string[][] = [];
  while (left.size) {
    const ready = [...left.values()].filter((t) => !t.dependsOn.some((d) => left.has(d)));
    // They wait for each other: the plan says so itself elsewhere.
    if (!ready.length) break;
    const round: Task[] = [];
    for (const t of ready) {
      if (!names(t).length || round.filter((o) => o.agent === t.agent).length >= computers) continue;
      if (round.every((o) => sharedPath(names(o), names(t)) === undefined)) round.push(t);
    }
    if (!round.length) round.push(ready[0]!);
    for (const t of round) left.delete(t.id);
    rounds.push(round.map((t) => t.id));
  }
  return rounds;
}

/**
 * The plan's text with what the person approved, and with the mode on: both or neither. Throws when the plan is not
 * the one they saw any more, so that a change of it fits: they look at it again.
 */
export function applySplitInFile(text: string, changes: SplitChange[], statusOf: StatusOf): string {
  const { project } = parseProjectFile(text);
  if (!project) throw new EditError("The project file cannot be read.", "invalid_file");
  const { changes: now, dropped } = checkSplit(project, statusOf, { tasks: changes });
  const same = (a: SplitChange, b: SplitChange | undefined) => JSON.stringify([a.allowedPaths ?? [], a.dependsOn ?? [], a.mainOnly === true]) === JSON.stringify([b?.allowedPaths ?? [], b?.dependsOn ?? [], b?.mainOnly === true]);
  if (dropped.length || changes.length !== now.length || changes.some((c, i) => !same(c, now[i]))) throw new EditError("The plan changed meanwhile, so nothing was written. Look at the suggestion again.", "stale");
  const tasks = new Map(project.tasks.map((t) => [t.id, t]));
  let out = text;
  for (const c of now) {
    const t = tasks.get(c.id)!;
    const n = changed(t, c);
    out = upsertTaskInFile(out, { id: t.id, title: t.title, agent: t.agent, ...(c.allowedPaths && { allowedPaths: n.allowedPaths }), ...(c.dependsOn && { dependsOn: n.dependsOn }), ...(c.mainOnly && { tags: n.tags }) }, "update");
  }
  return updateProjectInfoInFile(out, { cowork: true });
}
