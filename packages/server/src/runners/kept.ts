/**
 * What the manager of one project keeps across its looks: its standing notes, and what it left for the person. The notes
 * of the project and what was left count on each of the person's computers (docs/cloud/protocol.md, "What the manager
 * keeps"); a note without a number is only this computer's and is never told.
 */

import {
  FIRST_MARK,
  goneUpTo,
  leftCounts,
  MOST_LEFT,
  MOST_NOTE_TEXT,
  MOST_PROJECT_LEFT,
  nextMark,
  noteThatCounts,
  NOTE_BY,
  tooMany,
  type Kept,
  type LeftMark,
  type LeftSaid,
  type NoteBy,
  type NoteMark,
  type NoteSaid,
  type ProjectLeft,
} from "@aitrack/core";
import { leftText, noteId, tellable } from "../cloud/kept.ts";

/**
 * Something that stays true across the manager's looks: a decision or rule of the person ("PR work
 * goes to Claude Control"), or a fact that changes how it decides. Written by the manager in its
 * answer ("remember"), or by the person; the manager drops what no longer holds.
 */
export interface ManagerNote {
  text: string;
  at: string;
  from: "manager" | "person";
  /** Kept in a look that read a message from a phone without the person's fingerprint. */
  everyday?: boolean;
  /** Only this computer's: the others are not told of it. */
  here?: boolean;
  /** It came from another computer. */
  there?: boolean;
}

interface Note extends NoteSaid {
  /** Its number, by which the computers agree on it. Without one it is only this computer's. */
  n?: number;
  /** Under this number the same words were taken away before (core/kept.ts). */
  over?: number;
  there?: boolean;
  /** The person said whose it is: the manager does not move it by itself. */
  placed?: boolean;
}

/** Taken away, or gone to make room for others. */
type Gone = Omit<NoteMark, "id" | "v">;

/** "there": the manager on another computer left it. "again": the manager here may look at it all the same. */
type Left = LeftMark & { there?: boolean; again?: boolean };

/**
 * With the same number, on two computers: the greater of these counts. All that is told is in it, or each would keep its
 * own for good; the mark of a phone, which only takes rights away, before none.
 */
const leftPrint = ({ v }: { v: LeftSaid }) => JSON.stringify([v.event, v.message, v.everyday === true, v.at]);
const projectPrint = (p: ProjectLeft) => JSON.stringify([p.texts, p.at]);

/** Taken away: so many are kept. */
const MAX_GONE = 300;

const clip = (s: string, n: number) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};
const isTime = (x: unknown): x is string => typeof x === "string" && !Number.isNaN(Date.parse(x));
const isNumber = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= FIRST_MARK;
const object = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});

export class KeptByManager {
  /** Oldest first. */
  private notes: Note[] = [];
  /** By id: those that were taken away, or made room. */
  private gone = new Map<string, Gone>();
  private left = new Map<string, Left>();
  private project: (ProjectLeft & { there?: boolean }) | undefined;

  /** "raw": the project's file of the manager, also of an older version. */
  constructor(raw: { notes?: unknown; kept?: unknown } = {}) {
    const kept = object(raw.kept);
    for (const x of Array.isArray(raw.notes) ? raw.notes : []) {
      const o = object(x);
      const text = typeof o.text === "string" ? clip(o.text, MOST_NOTE_TEXT) : "";
      if (!text || this.find(text)) continue;
      const by: NoteBy = o.from === "person" ? "person" : o.everyday === true ? "phone" : o.asked === true ? "asked" : "manager";
      // Before the computers told each other: the person's rules are about the project; of the manager's nobody said so.
      const n = isNumber(o.n) ? o.n : o.here !== true && by === "person" && tellable(text) ? FIRST_MARK : undefined;
      this.notes.push({ text, at: isTime(o.at) ? new Date(o.at).toISOString() : new Date(0).toISOString(), by, ...(n && { n, ...(isNumber(o.over) && o.over < n && { over: o.over }) }), ...(o.there === true && { there: true }), ...(o.placed === true && { placed: true }) });
    }
    // Which of them only made room stands beside the numbers, as an older version knows the numbers alone. It counts while the number is the same.
    const room = new Map(Object.entries(object(kept.room)).map(([id, x]) => [id, object(x)]));
    for (const [id, n] of Object.entries(object(kept.gone))) {
      if (!isNumber(n)) continue;
      const r = room.get(id);
      const by = r?.n === n ? NOTE_BY.find((x) => x === r.by) : undefined;
      this.gone.set(id, { n, ...(by && { room: by, ...(isNumber(r!.over) && r!.over < n && { over: r!.over }) }) });
    }
    for (const x of Array.isArray(kept.left) ? (kept.left as Left[]) : []) if (typeof x?.task === "string" && isNumber(x.n) && typeof x.v?.event === "string") this.left.set(x.task, x);
    const p = object(kept.project);
    if (isNumber(p.n) && isTime(p.at) && Array.isArray(p.texts)) this.project = { n: p.n, at: p.at, texts: p.texts.filter((t): t is string => typeof t === "string"), ...(p.there === true && { there: true }) };
    this.makeRoom();
  }

  /** As the project's file has it. The notes stand as they did, so that an older version still finds them. */
  file(): { notes: unknown[]; kept: unknown } {
    const room = [...this.gone].flatMap(([id, { n, room: by, over }]) => (by ? [[id, { n, by, ...(over && { over }) }] as const] : []));
    return {
      notes: this.notes.map(({ by, n, ...x }) => ({ ...x, from: by === "person" ? "person" : "manager", ...(by === "phone" && { everyday: true }), ...(by === "asked" && { asked: true }), ...(n === undefined ? { here: true } : { n }) })),
      kept: { gone: Object.fromEntries([...this.gone].map(([id, g]) => [id, g.n])), ...(room.length && { room: Object.fromEntries(room) }), left: [...this.left.values()], ...(this.project && { project: this.project }) },
    };
  }

  /** The notes as the app and the manager see them, oldest first. */
  list(): ManagerNote[] {
    return this.notes.map(({ text, at, by, n, there }) => ({ text, at, from: by === "person" ? "person" : "manager", ...(by === "phone" && { everyday: true }), ...(n === undefined && { here: true }), ...(there && { there: true }) }));
  }

  private find(text: string): Note | undefined {
    const low = text.toLowerCase();
    return this.notes.find((x) => x.text.toLowerCase() === low);
  }

  /** It is one of the project now, or was changed: it counts more than what any other computer says of it. */
  private tell(note: Note): void {
    const id = noteId(note.text);
    const was = this.gone.get(id);
    const over = was && goneUpTo({ ...was, v: null });
    if (over) note.over = over;
    note.n = nextMark(note.n ?? was?.n);
    this.gone.delete(id);
  }

  private takeAway(note: Note): void {
    this.notes = this.notes.filter((x) => x !== note);
    if (note.n !== undefined) this.forget(noteId(note.text), { n: nextMark(note.n) });
  }

  /** It goes to make room. The person may have written the same on a computer that this one has not heard of: it says whose note went, and there the person's stays. */
  private pushOut(note: Note): void {
    if (note.n === undefined || note.by === "person") return this.takeAway(note);
    this.notes = this.notes.filter((x) => x !== note);
    this.forget(noteId(note.text), { n: nextMark(note.n), room: note.by, ...(note.over && { over: note.over }) });
  }

  private forget(id: string, gone: Gone): void {
    this.gone.set(id, gone);
    if (this.gone.size <= MAX_GONE) return;
    // The same ones on every computer, so that they do not give each other back what one of them forgot.
    this.gone = new Map([...this.gone].sort((a, b) => b[1].n - a[1].n || (a[0] < b[0] ? -1 : 1)).slice(0, MAX_GONE));
  }

  /** The notes of the project and those of this computer do not push each other out. */
  private makeRoom(): void {
    for (const note of [...tooMany(this.notes.filter((x) => x.n !== undefined)), ...tooMany(this.notes.filter((x) => x.n === undefined))]) this.pushOut(note);
  }

  /**
   * Keeps a note; the same words again are not added twice, but become the person's when they add them. "here": only on this computer. Left out, nobody said so: it
   * stays where it is, and a new one is the project's only when the person wrote it. "alone": the person has no other
   * computer, and there is room for so many in all. Whether something was kept.
   */
  add(text: string, by: NoteBy, here?: boolean, alone = false): boolean {
    const clean = clip(text, MOST_NOTE_TEXT);
    if (!clean) return false;
    const same = this.find(clean);
    if (same) {
      // The person adds it in the app: it is theirs now, whoever wrote it first. Asked for again at the computer (or with a
      // strong key), one from a phone counts in full. Not when the manager only repeats it by itself, or for such a phone.
      const theirs = by === "person" && same.by !== "person";
      const full = theirs || (by === "asked" && same.by === "phone");
      const moves = here !== undefined && here !== (same.n === undefined) && (here || tellable(same.text)) && this.mayMove(same, by);
      if (moves && here) this.toHere(same);
      if (full) same.by = theirs ? "person" : "asked";
      if (theirs) {
        // As one that they write now: older ones of theirs make room before it, and it did not come from elsewhere.
        same.at = this.nextTime();
        delete same.there;
        this.notes = [...this.notes.filter((x) => x !== same), same];
      }
      if (moves && by === "person") same.placed = true;
      if ((full && same.n !== undefined) || (moves && !here)) this.tell(same);
      if (moves) this.makeRoom();
      return (full || moves) && this.notes.includes(same);
    }
    const note: Note = { text: clean, at: this.nextTime(), by, ...(here !== undefined && by === "person" && { placed: true }) };
    this.notes.push(note);
    if (here === false || (here === undefined && by === "person")) if (tellable(clean)) this.tell(note);
    this.makeRoom();
    // One at a time: there may be more from when there was another computer.
    if (alone) for (const x of tooMany(this.notes).slice(0, 1)) this.pushOut(x);
    return this.notes.includes(note);
  }

  /** In the order they were written, also within a millisecond: the oldest one makes room first. */
  private nextTime(): string {
    const last = Math.max(0, ...this.notes.map((x) => Date.parse(x.at)));
    return new Date(Math.max(Date.now(), last + 1)).toISOString();
  }

  /** The person says whose a note is. Who said it stays as it is, and so does the mark of a phone. */
  place(text: string, here: boolean): void {
    const note = this.find(text);
    if (!note || (!here && !tellable(note.text))) return;
    note.placed = true;
    if (here === (note.n === undefined)) return;
    if (here) this.toHere(note);
    else this.tell(note);
    this.makeRoom();
  }

  /** Only this computer's from now on: the others lose it. */
  private toHere(note: Note): void {
    this.forget(noteId(note.text), { n: nextMark(note.n) });
    delete note.n;
    delete note.over;
    delete note.there;
  }

  /** The person moves any. The manager none that the person placed, none for a message without the fingerprint, and one of the person's only when they ask. */
  private mayMove(note: Note, by: NoteBy): boolean {
    if (by === "person") return true;
    if (by === "phone" || note.placed) return false;
    return by === "asked" || note.by !== "person";
  }

  /** Takes a note away, everywhere when it is the project's. "may": looked at as it is now, not as somebody saw it before. */
  drop(text: string, may: (note: ManagerNote) => boolean = () => true): boolean {
    const note = this.find(text.trim());
    if (!note || !may({ text: note.text, at: note.at, from: note.by === "person" ? "person" : "manager", ...(note.by === "phone" && { everyday: true }) })) return false;
    this.takeAway(note);
    return true;
  }

  /** The manager left a task for the person, as its last event stood then. Kept as it is told: so it is the same when another computer tells it back. */
  leave(task: string, v: Omit<LeftSaid, "at">): void {
    const message = leftText(v.message);
    this.left.set(task, { task, n: nextMark(this.left.get(task)?.n), v: { at: new Date().toISOString(), event: v.event, ...(message && { message }), ...(v.everyday && { everyday: true }) } });
    this.fewLeft();
  }

  private fewLeft(): void {
    if (this.left.size > MOST_LEFT) this.left = new Map([...this.left].sort((a, b) => b[1].n - a[1].n).slice(0, MOST_LEFT));
  }

  /** What was left of a task by the manager on another computer, when its last event is still this one. */
  leftThere(task: string, event: string | undefined): (LeftSaid & { again?: boolean }) | undefined {
    const l = this.left.get(task);
    return l?.there && l.v.event === event ? { ...l.v, ...(l.again && { again: true }) } : undefined;
  }

  /** The manager here may do something else now than the one that left them: it looks at them all the same. The person still sees them. */
  lookAgain(): boolean {
    const all = [...this.left.values()].filter((l) => l.there && !l.again);
    for (const l of all) l.again = true;
    return all.length > 0;
  }

  /** A look ended, and this is what it left that is about no task. Whether that is news. */
  leaveProject(texts: string[]): boolean {
    const now = [...new Set(texts.map(leftText).filter(Boolean))].slice(0, MOST_PROJECT_LEFT);
    if (this.project ? !this.project.there && JSON.stringify(this.project.texts) === JSON.stringify(now) : !now.length) return false;
    this.project = { n: nextMark(this.project?.n), at: new Date().toISOString(), texts: now };
    return true;
  }

  /** What the last look left that is about no task, when that look was on another computer. */
  projectThere(): string[] | undefined {
    return this.project?.there ? [...this.project.texts] : undefined;
  }

  /** What the other computers are told. "event": the last event of a task but for notes, on the board here. */
  tells(event: (task: string) => string | undefined): Kept {
    return {
      notes: [
        ...this.notes.flatMap(({ text, at, by, n, over }): NoteMark[] => (n === undefined ? [] : [{ id: noteId(text), n, v: { text, at, by }, ...(over && { over }) }])),
        ...[...this.gone].map(([id, { n, room, over }]): NoteMark => ({ id, n, v: null, ...(room && { room, ...(over && { over }) }) })),
      ],
      left: [...this.left.values()].filter((l) => l.v.event === event(l.task)).map(({ task, n, v }) => ({ task, n, v })),
      ...(this.project && { project: { n: this.project.n, at: this.project.at, texts: this.project.texts } }),
    };
  }

  /** Takes what another computer says (cleaned: cloud/kept.ts), where it counts more than what is known here. What is another one now. */
  take(said: Kept): { notes: boolean; left: boolean } {
    const before = { notes: this.told(), left: JSON.stringify([[...this.left.values()], this.project]) };
    for (const m of said.notes) this.takeNote(m);
    this.notes.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    this.makeRoom();
    for (const m of said.left) if (leftCounts(m, this.left.get(m.task), leftPrint)) this.left.set(m.task, { ...m, there: true });
    this.fewLeft();
    if (said.project && leftCounts<ProjectLeft>(said.project, this.project, projectPrint)) this.project = { ...said.project, there: true };
    return { notes: this.told() !== before.notes, left: JSON.stringify([[...this.left.values()], this.project]) !== before.left };
  }

  private told(): string {
    return JSON.stringify([this.notes, [...this.gone].sort((a, b) => (a[0] < b[0] ? -1 : 1))]);
  }

  private takeNote(m: NoteMark): void {
    const same = this.notes.find((x) => noteId(x.text) === m.id);
    const was = this.gone.get(m.id);
    const known: NoteMark | undefined = same?.n !== undefined ? { id: m.id, n: same.n, v: { text: same.text, at: same.at, by: same.by }, ...(same.over && { over: same.over }) } : was ? { id: m.id, ...was, v: null } : undefined;
    let now = noteThatCounts(m, known);
    if (now === known) return;
    if (!now.v) {
      // One with the same words that is only this computer's stays.
      if (same?.n !== undefined) this.notes = this.notes.filter((x) => x !== same);
      this.forget(m.id, { n: now.n, ...(now.room && { room: now.room, ...(now.over && { over: now.over }) }) });
      return;
    }
    // The project has the rule now that was only this computer's: one note, and who said it here counts too.
    if (same && same.n === undefined) now = noteThatCounts(now, { id: m.id, n: FIRST_MARK, v: { text: same.text, at: same.at, by: same.by } });
    this.gone.delete(m.id);
    const theirs = now.v === m.v;
    this.notes = this.notes.filter((x) => x !== same);
    this.notes.push({ ...now.v!, n: now.n, ...(now.over && { over: now.over }), ...((theirs || same?.there) && { there: true }) });
  }
}
