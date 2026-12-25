/**
 * Working together on one project (docs/cloud/protocol.md, "Working together"): which computer a ready task goes to,
 * and which tasks do not run at the same time. Rules only: who may start what stays with each computer.
 */

import { byUrgency, type Board, type TaskView } from "./board.ts";
import { needsSignIn } from "./computers.ts";
import type { ProjectFile } from "./schema.ts";
import type { Vitals } from "./vitals.ts";

/** Whether the person wants the tasks of this project shared out over its computers. */
export const worksTogether = (project: Pick<ProjectFile, "settings">): boolean => project.settings.cowork === true;

// ---------------------------------------------------------------------------------------------
// Tasks in each other's way

/**
 * The folder or file a path of the plan is about, in parts; none: everything. A pattern counts as the folder it
 * begins in. What cannot be told (it leads out, or leaves something out) counts as everything.
 */
function partsOf(path: string): string[] {
  const p = path.trim().replaceAll("\\", "/");
  if (p.startsWith("!")) return [];
  const wild = p.search(/[*?[{]/);
  const parts = (wild < 0 ? p : p.slice(0, p.lastIndexOf("/", wild) + 1)).split("/").filter((x) => x && x !== ".");
  return parts.includes("..") ? [] : parts.map((x) => x.normalize("NFC").toLowerCase());
}

/** Whether a path of the plan counts as everything, so that naming it says nothing. */
export const isEverywhere = (path: string): boolean => partsOf(path).length === 0;

/** The paths a task names; none when it says nothing of them. */
const pathsOf = (task: { allowedPaths: string[] }): string[] => task.allowedPaths.filter((p) => p.trim());

/** The path that two lists share, as the plan has it: the narrower one of the two that meet. */
export function sharedPath(a: string[], b: string[]): string | undefined {
  for (const x of a) {
    const px = partsOf(x);
    for (const y of b) {
      const py = partsOf(y);
      const [short, long, path] = px.length <= py.length ? [px, py, y] : [py, px, x];
      if (short.every((part, i) => part === long[i])) return path.trim();
    }
  }
  return undefined;
}

/** A task that was given out: where it is (left out: this computer), and whether its chat is at work on it. */
export interface Placed {
  task: string;
  computer?: string;
  works: boolean;
  /** Not given out yet: it is its turn as soon as what is in its way is done. */
  next?: true;
}

/** Where the tasks of a project are that were given out and are not done. Nobody works on a computer that is off. */
export function placedOn(board: Board, off: (computer: string) => boolean = () => false): Placed[] {
  return board.tasks.flatMap((v): Placed[] => {
    const { status, computer } = v.runtime;
    if (status !== "dispatched" && status !== "in_progress" && status !== "blocked" && status !== "review") return [];
    return [{ task: v.task.id, ...(computer !== undefined && { computer }), works: (status === "dispatched" || status === "in_progress") && !(computer !== undefined && off(computer)) }];
  });
}

/** What a task waits for, and what that waits for: as its chat said, and by the plan. */
function waitsFor(board: Board, id: string): Set<string> {
  const seen = new Set<string>();
  const next = [id];
  while (next.length) {
    const v = board.byId.get(next.pop()!);
    if (!v || v.runtime.status === "done") continue;
    for (const to of [...(v.runtime.status === "blocked" ? (v.runtime.waitingFor ?? []) : []), ...v.task.dependsOn]) {
      if (seen.has(to)) continue;
      seen.add(to);
      next.push(to);
    }
  }
  return seen;
}

/** A task in another one's way, and the path they share; without one, either names no paths. */
export interface InTheWay extends Placed {
  path?: string;
}

/** The tasks that a task may not run beside on that computer. */
export function inTheWay(board: Board, id: string, computer: string | undefined, placed: readonly Placed[]): InTheWay[] {
  const view = board.byId.get(id);
  if (!view) return [];
  const mine = pathsOf(view.task);
  return placed.flatMap((o): InTheWay[] => {
    const other = o.task === id ? undefined : board.byId.get(o.task);
    // One that goes on waits for those at work only: else two that wait could wait for each other.
    if (!other || (view.resumes && !o.works)) return [];
    const theirs = pathsOf(other.task);
    // It may touch anything: beside others on one computer, as ever, and beside nothing on two.
    if (!mine.length || !theirs.length) return o.works && o.computer !== computer ? [{ ...o }] : [];
    const path = sharedPath(mine, theirs);
    if (path === undefined || (!o.works && waitsFor(board, o.task).has(id))) return [];
    return [{ ...o, path }];
  });
}

/** The ready tasks in the order they are given out: those put first, then the most urgent. One that goes on elsewhere too. */
export function readyInOrder(board: Board, first: readonly string[] = []): TaskView[] {
  const ready = board.tasks.filter((v) => v.status === "ready").sort(byUrgency(board.graph));
  const put = first.flatMap((id) => ready.find((v) => v.task.id === id) ?? []);
  return [...new Set([...put, ...ready])];
}

// ---------------------------------------------------------------------------------------------
// Which computer

/** From here on a computer is at its limit, in percent: this busy, or with less memory than this left. */
export const BUSY_CPU = 90;
export const LEFT_MEMORY = 10;

/** Whether a computer has as much to do as it can. What it does not say is not held against it. */
export const atItsLimit = (v: Pick<Vitals, "cpu" | "memory"> | undefined): boolean =>
  (v?.cpu ?? 0) >= BUSY_CPU || (v?.memory !== undefined && (100 * v.memory.free) / v.memory.total < LEFT_MEMORY);

/** A computer that is on and may get tasks of the project. */
export interface Place {
  /** Its device id; left out: this one. */
  computer?: string;
  /** How it is now; left out: not known. */
  vitals?: Pick<Vitals, "cpu" | "memory" | "chats">;
  /** The chats at work there as far as this computer knows, when that is more than it says. */
  chats: number;
}

/**
 * Why a task is where it is:
 * - freest: more could have taken it, and this one had the least to do
 * - only: no other could take it then
 * - paths: elsewhere it would have been beside a task that is in its way
 * - signIn: it needs the person's sign-ins, and that is their main computer
 * - begun: it was begun there before
 * - person: the person started it there
 * - manager: the manager sent it to a chat there
 * - given: the computer that manages the project gave it to this one, and knows why
 */
export const PLACE_WHY = ["freest", "only", "paths", "signIn", "begun", "person", "manager", "given"] as const;
export type PlaceWhy = (typeof PLACE_WHY)[number];

export interface Given {
  task: string;
  chat: string;
  computer?: string;
  why: PlaceWhy;
}

/** Why a ready task waits although a chat is free for it: the computers are at their limit, or a task is in its way. */
export type TogetherWait = { why: "load" } | { why: "paths"; task: string; path?: string; next?: true };

export interface ShareInput {
  board: Board;
  /** The ready tasks in the order they are given out, each with the chats that may have it, the first one first. */
  tasks: ReadonlyArray<{ task: string; chats: readonly string[] }>;
  places: readonly Place[];
  /** Whether a chat there can take the task now, by all that this computer knows but the load and the other tasks. */
  can(place: Place, task: TaskView, chat: string): boolean;
  /** Where a chat worked last; undefined: here, or nowhere yet. */
  lastAt(chat: string): string | undefined;
  /** Given out a moment ago, and not on the board yet. */
  under: readonly Placed[];
  /** A computer that is known to be off. */
  off?(computer: string): boolean;
}

export interface Shared {
  gives: Given[];
  waits: Record<string, TogetherWait>;
}

/** Shares the ready tasks out: each to the freest computer that can take it now, and none beside one that is in its way. */
export function shareOut({ board, tasks, places, can, lastAt, under, off }: ShareInput): Shared {
  const gives: Given[] = [];
  const waits: Shared["waits"] = {};
  const onBoard = placedOn(board, off);
  const placed: Placed[] = [...onBoard, ...under.filter((u) => !onBoard.some((o) => o.task === u.task && o.works))];
  const taken = new Set<string>();
  const given = new Map<string | undefined, number>();
  const count = (p: Place) => Math.max(p.chats, p.vitals?.chats ?? 0) + (given.get(p.computer) ?? 0);
  const steps = (p: Place) => Math.floor((p.vitals?.cpu ?? 0) / 20);
  for (const { task, chats } of tasks) {
    const view = board.byId.get(task);
    if (!view || placed.some((p) => p.task === task && p.works)) continue;
    const able = places.flatMap((place) => chats.filter((chat) => !taken.has(`${place.computer ?? ""}\n${chat}`) && can(place, view, chat)).map((chat) => ({ place, chat })));
    if (!able.length) continue;
    const order = [...able].sort(
      (a, b) =>
        Number(!a.place.vitals) - Number(!b.place.vitals) ||
        count(a.place) - count(b.place) ||
        steps(a.place) - steps(b.place) ||
        Number(lastAt(a.chat) !== a.place.computer) - Number(lastAt(b.chat) !== b.place.computer) ||
        Number(a.place.computer !== undefined) - Number(b.place.computer !== undefined) ||
        chats.indexOf(a.chat) - chats.indexOf(b.chat),
    );
    const free = order.filter((o) => !atItsLimit(o.place.vitals));
    if (!free.length) {
      waits[task] = { why: "load" };
      continue;
    }
    const ways = free.map((o) => inTheWay(board, task, o.place.computer, placed));
    const at = ways.findIndex((w) => !w.length);
    if (at < 0) {
      const [first] = ways[0]!;
      waits[task] = { why: "paths", task: first!.task, ...(first!.path !== undefined && { path: first!.path }), ...(first!.next && { next: true as const }) };
      // Its turn comes when those at work are done: nobody behind it gets in its way meanwhile. Not for a wait that has no such end.
      if (ways[0]!.every((w) => w.works)) placed.push({ task, ...(free[0]!.place.computer !== undefined && { computer: free[0]!.place.computer }), works: true, next: true });
      continue;
    }
    const { place, chat } = free[at]!;
    const computers = new Set(able.map((o) => o.place.computer));
    const why: PlaceWhy = view.resumes ? "begun" : needsSignIn(view.task) ? "signIn" : computers.size === 1 ? "only" : ways.slice(0, at).some((w) => w.length) ? "paths" : "freest";
    gives.push({ task, chat, ...(place.computer !== undefined && { computer: place.computer }), why });
    taken.add(`${place.computer ?? ""}\n${chat}`);
    given.set(place.computer, (given.get(place.computer) ?? 0) + 1);
    placed.push({ task, ...(place.computer !== undefined && { computer: place.computer }), works: true });
  }
  return { gives, waits };
}
