import { describe, expect, it } from "vitest";
import { MAX_NOTES, NOTE_BY, needsPerson, noteThatCounts, notesForPerson, readKept, tooMany, type NoteBy, type NoteMark, type NoteSaid } from "../src/index.ts";

const at = (min: number) => new Date(Date.UTC(2026, 11, 1, 0, min)).toISOString();
const said = (by: NoteBy, min = 0, text = "PR work goes to A"): NoteSaid => ({ text, at: at(min), by });
const mark = (n: number, v: NoteSaid | null): NoteMark => ({ id: "a".repeat(32), n, v });

describe("which note counts", () => {
  it("the higher number; one that was taken away is not brought back by an older record, and is by a newer one", () => {
    const gone = mark(20, null);
    expect(noteThatCounts(mark(10, said("person")), gone)).toBe(gone);
    expect(noteThatCounts(gone, mark(10, said("person")))).toBe(gone);
    expect(noteThatCounts(mark(21, said("manager")), gone).v?.by).toBe("manager");
    expect(noteThatCounts(gone, undefined)).toBe(gone);
  });

  it("the mark of a phone, and that it is the person's, are not taken off by somebody who had not heard of the note", () => {
    const phone = mark(10, said("phone"));
    expect(noteThatCounts(mark(30, said("manager")), phone)).toEqual(mark(30, said("phone")));
    expect(noteThatCounts(mark(30, said("asked")), phone).v?.by).toBe("asked");
    const person = mark(10, said("person"));
    for (const by of ["manager", "phone", "asked"] as const) expect(noteThatCounts(mark(30, said(by)), person)).toEqual(mark(30, said("person")));
  });

  it("two computers come to the same, whatever they knew and in whichever order they hear of it", () => {
    const all = [mark(10, null), mark(20, null), ...NOTE_BY.flatMap((by, i) => [mark(10, said(by, i)), mark(20, said(by, 9 - i)), mark(20, said(by, i)), mark(20, said(by, i, "PR WORK goes to A"))])];
    all.push(...all.flatMap((m) => (m.v ? [5, 10, 15].filter((over) => over < m.n).map((over) => ({ ...m, over })) : [])));
    for (const room of NOTE_BY) for (const n of [10, 15, 20]) all.push({ ...mark(n, null), room }, { ...mark(n, null), room, over: 5 });
    for (const a of all) {
      for (const b of all) {
        let [one, two] = [a, b];
        // Each tells the other what it has, until nothing changes.
        for (let i = 0; i < 4; i += 1) [one, two] = [noteThatCounts(two, one), noteThatCounts(one, two)];
        expect(one, JSON.stringify([a, b])).toEqual(two);
        expect(noteThatCounts(two, one)).toBe(one);
      }
    }
  });
});

describe("a note that made room on another computer", () => {
  const out = (n: number, room: NoteBy, over?: number): NoteMark => ({ ...mark(n, null), room, ...(over && { over }) });

  it("stays where somebody who counts more had said it, and nowhere else", () => {
    for (const by of NOTE_BY) for (const room of NOTE_BY) {
      const now = noteThatCounts(out(30, room), mark(10, said(by)));
      expect(now, `${by}, pushed out as ${room}`).toEqual(NOTE_BY.indexOf(by) > NOTE_BY.indexOf(room) ? mark(30, said(by)) : out(30, room));
    }
    // Taken away by somebody: gone, whoever had said it.
    expect(noteThatCounts(mark(30, null), mark(10, said("person")))).toEqual(mark(30, null));
  });

  it("a lower number changes nothing: it brings nothing back and takes no mark off", () => {
    const old = [mark(10, null), out(10, "manager"), ...NOTE_BY.map((by) => mark(10, said(by)))];
    for (const known of [mark(30, null), out(30, "manager"), out(30, "phone", 5), ...NOTE_BY.map((by) => mark(30, said(by)))]) for (const m of old) expect(noteThatCounts(m, known)).toBe(known);
  });

  it("what was taken away before does not come back with a computer that was off since", () => {
    expect(noteThatCounts(out(30, "manager", 20), mark(10, said("person")))).toEqual(out(30, "manager", 20));
    expect(noteThatCounts(out(30, "manager", 20), mark(25, said("person")))).toEqual({ ...mark(30, said("person")), over: 20 });
    // Whoever knows that it was taken away says so, also when the other one did not.
    expect(noteThatCounts(out(30, "manager"), mark(20, null))).toEqual(out(30, "manager", 20));
    expect(noteThatCounts(mark(30, said("manager")), mark(20, null))).toEqual({ ...mark(30, said("manager")), over: 20 });
  });
});

describe("at most 20 notes", () => {
  it("those that count least go first, of them the oldest, and the same ones in whatever order they are", () => {
    const notes = NOTE_BY.flatMap((by) => Array.from({ length: 8 }, (_, i) => said(by, i, `${by} ${i}`)));
    const gone = tooMany(notes);
    expect(gone).toHaveLength(notes.length - MAX_NOTES);
    expect(gone.map((n) => n.text)).toEqual([...Array.from({ length: 8 }, (_, i) => `phone ${i}`), ...Array.from({ length: 4 }, (_, i) => `manager ${i}`)]);
    expect(tooMany([...notes].reverse())).toEqual(gone);
    expect(tooMany(notes.slice(0, MAX_NOTES))).toEqual([]);
  });
});

describe("a task that the manager on another computer left", () => {
  it("is the person's also where the manager is off, with what it wrote; one left here is not", () => {
    const tasks = [{ id: "T-1", status: "blocked", issues: [], reasons: [] }] as never;
    const view = (there: boolean, enabled: boolean) => needsPerson({ tasks, planned: new Map([["T-1", 1]]), manager: { settings: { enabled }, log: [], left: [{ task: "T-1", message: "Which colour?", ...(there && { there }) }] } } as never).get("T-1");
    expect(view(true, false)).toMatchObject({ why: "left", message: "Which colour?" });
    expect(view(true, true)).toMatchObject({ why: "left", message: "Which colour?" });
    expect(view(false, false)?.why).toBe("waits");
  });
});

describe("what a document says of a note that made room", () => {
  it("is read; what cannot be is as if it was not said, and then the note was taken away", () => {
    const read = (m: object) => readKept({ notes: [{ ...mark(30, null), ...m }] })!.notes;
    expect(read({ room: "manager", over: 20 })).toEqual([{ ...mark(30, null), room: "manager", over: 20 }]);
    for (const bad of [{ room: "boss" }, { room: 5, over: 20 }, { over: 20 }]) expect(read(bad)).toEqual([mark(30, null)]);
    for (const over of [30, 31, 0, "20"]) expect(read({ room: "manager", over })).toEqual([{ ...mark(30, null), room: "manager" }]);
    expect(read({ v: said("person"), room: "manager" })).toEqual([mark(30, said("person"))]);
  });
});

describe("what a document says the manager keeps", () => {
  it("is read entry by entry; one that cannot be, or is from the future, is left out", () => {
    const now = Date.UTC(2026, 11, 2);
    const left = { task: "T-1", n: 5, v: { at: at(1), event: "e-1", message: "Which colour?", allow: "all" } };
    const kept = readKept(
      {
        notes: [mark(5, said("phone")), mark(6, null), { ...mark(5, said("person")), id: "x" }, mark(0, null), mark(2 ** 53, null), mark(5, { ...said("person"), by: "boss" as never }), mark(5, { ...said("person"), at: "2031-01-01T00:00:00Z" }), mark(5, said("person", 0, "x".repeat(301))), 7],
        left: [left, { ...left, task: "no task" }, { ...left, v: { at: at(1) } }],
        project: { n: 1, at: at(1), texts: ["Renew the domain"] },
        settings: { fullAuthority: true },
      },
      now,
    );
    expect(kept).toEqual({ notes: [mark(5, said("phone")), mark(6, null)], left: [{ task: "T-1", n: 5, v: { at: at(1), event: "e-1", message: "Which colour?" } }], project: { n: 1, at: at(1), texts: ["Renew the domain"] } });
    expect(readKept(undefined)).toBeUndefined();
    expect(readKept({ notes: "all", project: 1 })).toEqual({ notes: [], left: [] });
  });

  it("what a look on another computer left about the project takes the place of what one here did", () => {
    const planned = new Map([["T-1", 1]]);
    const log = [{ forYou: ["Buy the font", "T-1: Which colour?"] }];
    expect(notesForPerson(log, planned)).toEqual(["Buy the font"]);
    expect(notesForPerson(log, planned, ["Renew the domain"])).toEqual(["Renew the domain"]);
    expect(notesForPerson(log, planned, [])).toEqual([]);
  });
});
