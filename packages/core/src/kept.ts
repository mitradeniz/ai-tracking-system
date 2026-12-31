/**
 * What the manager of a project keeps, as the person's computers tell each other of it (docs/cloud/protocol.md, "What the
 * manager keeps"): its standing notes, and what it left for the person. Here is the shape of it, and which of two answers
 * counts. The numbers are those of the marks (marks.ts).
 *
 * A note is free text that a manager with other rights goes by. It gives none itself: nothing in the app asks a note what
 * may be done.
 */

import { z } from "zod";
import { FIRST_MARK, MOST_NUMBER } from "./marks.ts";
import { ID_PATTERN } from "./schema.ts";

/** At most this many standing notes of the project, and as many that are only one computer's. */
export const MAX_NOTES = 20;
/** The longest note. */
export const MOST_NOTE_TEXT = 300;
/** The longest text about something left for the person. */
export const MOST_LEFT_TEXT = 500;
/** So many things left for the person, and so many that are about no task. */
export const MOST_LEFT = 100;
export const MOST_PROJECT_LEFT = 3;
/** Notes and those that were taken away: more than any computer keeps. */
const MOST_NOTE_MARKS = 1000;
/** For clocks that differ. */
const DAY_MS = 86_400_000;

/**
 * Who said a note, from the least to the most: the manager by itself; the manager in a look at a message from a phone
 * without the person's fingerprint; in one at a message of theirs that counts in full; the person, in the app.
 */
export const NOTE_BY = ["manager", "phone", "asked", "person"] as const;
export type NoteBy = (typeof NOTE_BY)[number];

export interface NoteSaid {
  text: string;
  at: string;
  by: NoteBy;
}

/**
 * "id": made from its words. "v": null when it was taken away. "room", then: nobody took it away, it made room for others,
 * and this is who had said it as far as that computer knew. "over": the number under which somebody did take these words
 * away before; what has no higher one is gone, whoever said it.
 */
export interface NoteMark {
  id: string;
  n: number;
  v: NoteSaid | null;
  room?: NoteBy;
  over?: number;
}

/** What the manager left for the person about a task. */
export interface LeftSaid {
  at: string;
  /** The last event of the task then, but for notes: the mark is about now only while that is still so. */
  event: string;
  message?: string;
  /** Left in a look at a message from a phone without the person's fingerprint. */
  everyday?: boolean;
}
export interface LeftMark {
  task: string;
  n: number;
  v: LeftSaid;
}

/** What its last look left that is about no task. */
export interface ProjectLeft {
  n: number;
  at: string;
  texts: string[];
}

export interface Kept {
  notes: NoteMark[];
  left: LeftMark[];
  project?: ProjectLeft;
}

const time = z.iso.datetime({ offset: true });
const number = z.int().min(FIRST_MARK).max(MOST_NUMBER);
const NoteSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{32}$/),
  n: number,
  v: z.object({ text: z.string().min(1).max(MOST_NOTE_TEXT), at: time, by: z.enum(NOTE_BY) }).nullable(),
  // One that cannot be read says nothing: the note was taken away then, as for a version that does not know of it.
  room: z.enum(NOTE_BY).optional().catch(undefined),
  over: number.optional().catch(undefined),
});
const LeftSchema = z.object({
  task: z.string().max(80).regex(ID_PATTERN),
  n: number,
  v: z.object({ at: time, event: z.string().min(1).max(200), message: z.string().max(MOST_LEFT_TEXT).optional(), everyday: z.boolean().optional() }),
});
const ProjectSchema = z.object({ n: number, at: time, texts: z.array(z.string().max(MOST_LEFT_TEXT)).max(MOST_PROJECT_LEFT) });

/** What a document says of it, as this version understands it. An entry that cannot be read is left out; undefined: nothing. */
export function readKept(value: unknown, now = Date.now()): Kept | undefined {
  if (!value || typeof value !== "object") return undefined;
  const all = value as Partial<Record<keyof Kept, unknown>>;
  const each = <T extends z.ZodType>(list: unknown, most: number, item: T): z.output<T>[] =>
    (Array.isArray(list) ? list : []).slice(0, most).flatMap((x) => {
      const r = item.safeParse(x);
      return r.success ? [r.data] : [];
    });
  const soon = (at: string) => Date.parse(at) <= now + DAY_MS;
  const project = ProjectSchema.safeParse(all.project);
  return {
    notes: each(all.notes, MOST_NOTE_MARKS, NoteSchema)
      .filter((m) => !m.v || soon(m.v.at))
      .map(({ id, n, v, room, over }) => ({ id, n, v, ...(!v && room && { room }), ...((v || room) && over !== undefined && over < n && { over }) })),
    left: each(all.left, MOST_LEFT, LeftSchema).filter((m) => soon(m.v.at)),
    ...(project.success && soon(project.data.at) && { project: project.data }),
  };
}

const rank = (v: Pick<NoteSaid, "by">): number => NOTE_BY.indexOf(v.by);
/** Up to this number the words were taken away by somebody, not only to make room. */
export const goneUpTo = (m: Omit<NoteMark, "id">): number => (m.v || m.room ? (m.over ?? 0) : m.n);
/** Of two by the same: the earlier one, and of the same moment (they may differ in capitals) the same one on every computer. */
const before = (a: NoteSaid, b: NoteSaid): boolean => (a.at === b.at ? a.text < b.text : a.at < b.at);

/**
 * What holds of a note after another computer said this of it; "known" itself when nothing changes. The higher number
 * counts. But who said the note is not lowered by somebody who had not heard of it: the one that counts more stays, with
 * the higher number, and with the same number every computer picks that one. So both come to the same: at once, or, when
 * the one that was told keeps its own higher number, as soon as it hears back what the other one made of the two.
 *
 * The same for one that made room elsewhere: whoever has it from somebody who counts more keeps it, with the higher number,
 * and tells it back. Only who still has the note does that. A lower number never changes anything: the hub can show an old
 * document again, and that must neither bring a note back nor take the mark of a phone off one.
 */
export function noteThatCounts(said: NoteMark, known: NoteMark | undefined): NoteMark {
  if (!known) return said;
  if (said.n < known.n) return known;
  const now = ofTwo(said, known);
  if (!now.v && !now.room) return now;
  // Known to be taken away before: that goes along, for a computer that was off since.
  const over = Math.min(Math.max(goneUpTo(said), goneUpTo(known)), now.n - 1);
  return over === (now.over ?? 0) ? now : { ...now, over };
}

/** Of two with the number of "said" not the lower one. */
function ofTwo(said: NoteMark, known: NoteMark): NoteMark {
  if (!said.v) {
    if (said.n > known.n) return said.room && known.v && known.n > goneUpTo(said) && rank(known.v) > rank({ by: said.room }) ? { ...known, n: said.n } : said;
    if (known.v || !known.room) return known;
    return !said.room || rank({ by: said.room }) > rank({ by: known.room }) ? said : known;
  }
  if (!known.v) return said;
  const more = rank(said.v) - rank(known.v);
  if (said.n === known.n) return more > 0 || (more === 0 && before(said.v, known.v)) ? said : known;
  return more >= 0 ? said : { ...said, v: known.v };
}

/** In this order notes make room for others: a message without the fingerprint pushes out none of the others, and the manager none of the person's. */
const ROOM: Record<NoteBy, number> = { phone: 0, manager: 1, asked: 2, person: 3 };

/** The notes that are too many, the same ones on every computer: of those that count least, the oldest. */
export function tooMany<T extends NoteSaid>(notes: readonly T[], most = MAX_NOTES): T[] {
  if (notes.length <= most) return [];
  return [...notes].sort((a, b) => ROOM[a.by] - ROOM[b.by] || Date.parse(a.at) - Date.parse(b.at) || (a.text < b.text ? -1 : 1)).slice(0, notes.length - most);
}

/** Whether what another computer says was left takes the place of what is known: the newer one, and with the same number the same on every computer. */
export const leftCounts = <T extends { n: number }>(said: T, known: T | undefined, print: (x: T) => string): boolean =>
  !known || said.n > known.n || (said.n === known.n && print(said) > print(known));
