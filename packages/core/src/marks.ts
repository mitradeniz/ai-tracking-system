/**
 * What the person or the manager said about a task that is no event and not in the plan: held back until a time, with the
 * person, put first, last spoken to from a phone. The person's computers tell each other of it
 * (docs/cloud/protocol.md, "What was said about the tasks"), and here is which of two answers counts.
 *
 * Each mark has a number that grows with every change of it: the time of the change, or one more than the newest number
 * known of it, whichever is higher. So a change by somebody who had seen the other one always counts, whatever the clocks
 * say, and of two that did not know of each other the later one. One that was taken away stays as "nothing" with its
 * number: an older record cannot bring it back.
 */

import { z } from "zod";
import { ID_PATTERN } from "./schema.ts";

/** A task held back until a time. */
export interface HeldMark {
  at: string;
  by: "person" | "manager";
  note?: string;
  /** Said on a phone without the person's fingerprint. */
  everyday?: boolean;
}

/** A task the person works on with its chat. */
export interface PersonMark {
  agent: string;
  since: string;
  kept?: true;
}

/** "v": what is said of the task now; null: it was taken away. */
export interface Mark<T> {
  task: string;
  n: number;
  v: T | null;
}

export interface Marks {
  later: Mark<HeldMark>[];
  withPerson: Mark<PersonMark>[];
  /** When the person's newest words about it came from a phone without their fingerprint. */
  phoneWords: Mark<string>[];
  /** Put first: its place, from 0. */
  firstUp: Mark<number>[];
}
export const MARK_KINDS = ["later", "withPerson", "phoneWords", "firstUp"] as const satisfies ReadonlyArray<keyof Marks>;
export type MarkKind = (typeof MARK_KINDS)[number];

/** The number of what was said before there were numbers: everything said since counts more. */
export const FIRST_MARK = 1;
/** Far above any time, and far below where adding one stops working. */
export const MOST_NUMBER = 2 ** 52;
/** At most this many of a kind are read. */
const MOST_MARKS = 1000;
/** As in the app: at most a year ahead, and a day for clocks that differ. */
const FARTHEST_MS = 367 * 86_400_000;

/** The number for a change made now, over the one that is known. */
export const nextMark = (known: number | undefined, now = Date.now()): number => Math.max(now, (known ?? 0) + 1);

const time = z.iso.datetime({ offset: true });
const markOf = <T extends z.ZodType>(v: T) => z.object({ task: z.string().max(80).regex(ID_PATTERN), n: z.int().min(FIRST_MARK).max(MOST_NUMBER), v: v.nullable() });
const KINDS = {
  later: markOf(z.object({ at: time, by: z.enum(["person", "manager"]), note: z.string().max(300).optional(), everyday: z.boolean().optional() })),
  withPerson: markOf(z.object({ agent: z.string().min(1).max(80), since: time, kept: z.literal(true).optional() })),
  phoneWords: markOf(z.string().max(40)),
  firstUp: markOf(z.int().min(0).max(MOST_MARKS)),
};

/** The marks in a document, as this version understands them. An entry that cannot be read is left out; undefined: there are none. */
export function readMarks(value: unknown, now = Date.now()): Marks | undefined {
  if (!value || typeof value !== "object") return undefined;
  const all = value as Partial<Record<MarkKind, unknown>>;
  const each = <T extends z.ZodType>(list: unknown, item: T): z.output<T>[] =>
    (Array.isArray(list) ? list : []).slice(0, MOST_MARKS).flatMap((x) => {
      const r = item.safeParse(x);
      return r.success ? [r.data] : [];
    });
  return {
    later: each(all.later, KINDS.later).filter((m) => !m.v || Date.parse(m.v.at) <= now + FARTHEST_MS),
    withPerson: each(all.withPerson, KINDS.withPerson),
    phoneWords: each(all.phoneWords, KINDS.phoneWords),
    firstUp: each(all.firstUp, KINDS.firstUp),
  };
}

/** What two values are compared by. Not the note: its words are cleaned on their way, and are no other mark for that. */
const essence = (v: HeldMark | PersonMark | string | number): string =>
  typeof v !== "object" ? JSON.stringify(v) : "at" in v ? JSON.stringify([v.at, v.by, v.everyday === true]) : JSON.stringify([v.agent, v.since, v.kept === true]);

/**
 * Whether a mark takes the place of the one that is known. With the same number (two changes in the same millisecond, or
 * both from before there were numbers) every computer picks the same one, and rather the one that says something: then
 * nothing begins that should wait.
 */
export function markCounts<K extends MarkKind>(mark: Marks[K][number], known: { n: number; v: Marks[K][number]["v"] } | undefined): boolean {
  if (!known) return true;
  if (mark.n !== known.n) return mark.n > known.n;
  if (mark.v === null) return false;
  return known.v === null || essence(mark.v) > essence(known.v);
}

/** The tasks that are put first, in order: by their place, and at the same place the one said last. */
export const inPlace = (marks: ReadonlyArray<{ task: string; n: number; v: number }>): string[] =>
  [...marks].sort((a, b) => a.v - b.v || b.n - a.n || (a.task < b.task ? -1 : 1)).map((m) => m.task);
