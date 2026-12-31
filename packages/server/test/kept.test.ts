import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_NOTES, type Kept } from "@aitrack/core";
import { cleanKept, keptDoc, noteId, tellable } from "../src/cloud/kept.ts";
import { KeptByManager } from "../src/runners/kept.ts";

const NONE = () => undefined;
const texts = (k: KeptByManager) => k.list().map((n) => n.text);
/** What one tells the other, by way of the document. */
const tell = (from: KeptByManager, to: KeptByManager, event: (task: string) => string | undefined = NONE) => to.take(cleanKept(JSON.parse(JSON.stringify(keptDoc(from.tells(event)) ?? { notes: [], left: [] })) as Kept));
const restart = (k: KeptByManager) => new KeptByManager(JSON.parse(JSON.stringify(k.file())) as object);

describe("the manager's notes on two computers", () => {
  it("a note counts on both, one that is taken away stays away, also for a computer that was off", () => {
    const [one, two] = [new KeptByManager(), new KeptByManager()];
    one.add("PR work goes to A", "person");
    one.add("The API is frozen", "manager", false);
    tell(one, two);
    expect(two.list()).toEqual(one.list().map((n) => ({ ...n, there: true })));
    const off = restart(two);
    expect(two.drop("pr work goes to a")).toBe(true);
    tell(two, one);
    expect(texts(one)).toEqual(["The API is frozen"]);
    // The one that was off comes with its old record, and is told.
    tell(off, one);
    tell(off, two);
    tell(one, off);
    expect([one, two, off].map(texts)).toEqual([["The API is frozen"], ["The API is frozen"], ["The API is frozen"]]);
    // Written again, it is there again everywhere; and nothing goes back and forth then.
    two.add("PR work goes to A", "person");
    tell(two, one);
    expect(texts(one)).toContain("PR work goes to A");
    for (const [a, b] of [[one, two], [two, one], [restart(one), two]] as const) expect(tell(a, b)).toEqual({ notes: false, left: false });
  });

  it("one that is only this computer's, or could not be told as it stands, is never told", () => {
    const [one, two] = [new KeptByManager(), new KeptByManager()];
    one.add("Docker here serves live sites: never restart it", "person", true);
    one.add("Leave /Users/somebody/kestane alone", "person");
    one.add("The token=findik123456 is for tests", "manager", false);
    one.add("Docs live in docs/guide", "manager", false);
    expect(one.list().map((n) => n.here === true)).toEqual([true, true, true, false]);
    const doc = JSON.stringify(keptDoc(one.tells(NONE)));
    for (const word of ["Docker", "kestane", "findik", "alone"]) expect(doc).not.toContain(word);
    tell(one, two);
    expect(texts(two)).toEqual(["Docs live in docs/guide"]);
    // Moved here it goes there; moved back it comes back.
    one.place("Docs live in docs/guide", true);
    tell(one, two);
    expect([texts(two), restart(one).list().at(-1)!.here]).toEqual([[], true]);
    one.place("Docs live in docs/guide", false);
    one.place("Leave /Users/somebody/kestane alone", false);
    tell(one, two);
    expect(texts(two)).toEqual(["Docs live in docs/guide"]);
    // The manager does not move by itself what the person placed.
    expect(one.add("Docker here serves live sites: never restart it", "manager", false)).toBe(false);
    expect(one.add("Docs live in docs/guide", "manager", true)).toBe(false);
    // The same rule for the project, from there: one note here, and still the person's.
    two.add("Docker here serves live sites: never restart it", "manager", false);
    tell(two, one);
    expect(one.list().filter((n) => n.text.startsWith("Docker"))).toEqual([{ text: "Docker here serves live sites: never restart it", at: expect.any(String), from: "person" }]);
  });

  // A note's number is made from the clock, so it matters which computer wrote last. The clock stands still here and is
  // set for each note: on a real one it was chance whether both wrote within the same millisecond.
  describe("the same words, written on both before either has heard of the other's", () => {
    const START = Date.parse("2026-12-31T10:00:00.000Z");
    beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: START }));
    afterEach(() => void vi.useRealTimers());

    /** The first one writes, and the second one so much later (or, below 0, earlier). */
    const written = (first: () => void, second: () => void, later: number) => {
      const now = Date.now() + 10_000;
      vi.setSystemTime(now);
      first();
      vi.setSystemTime(now + later);
      second();
      vi.setSystemTime(now + 10_000);
    };
    /** Each tells the other once. Whether that changed anything. */
    const round = (a: KeptByManager, b: KeptByManager) => [tell(a, b), tell(b, a)].some((news) => news.notes);

    // Where the second one wrote later its number is the higher one: it hears what counts only when the first one, which
    // put the two together, tells it on. The app does that by itself (cloud-kept.test.ts).
    it.each([
      ["at the same moment", 0, 1],
      ["the second one 1 ms before", -1, 1],
      ["the second one 5 s before", -5000, 1],
      ["the second one 1 ms later", 1, 2],
      ["the second one 5 s later", 5000, 2],
    ])("%s: the mark of a phone goes along, and only the person's word in full takes it off, wherever that is", (_, later, rounds) => {
      const [one, two] = [new KeptByManager(), new KeptByManager()];
      const agree = () => {
        for (let i = 0; i < rounds; i += 1) round(one, two);
        const all = [one, two].map((k) => JSON.stringify(keptDoc(k.tells(NONE))));
        expect(all[1]).toBe(all[0]);
        // And it stays so.
        expect(round(one, two)).toBe(false);
      };
      // The manager on the second one thinks of the same by itself.
      written(() => one.add("Agent C writes the docs", "phone", false), () => two.add("Agent C writes the docs", "manager", false), later);
      agree();
      expect([one, two].map((k) => k.list()[0]!.everyday)).toEqual([true, true]);
      expect(restart(two).list()[0]!.everyday).toBe(true);
      expect(two.add("agent c writes the docs", "manager", false)).toBe(false);
      expect(two.add("agent c writes the docs", "asked", false)).toBe(true);
      // It had heard of the note: once is enough, whatever the clock says.
      tell(two, one);
      expect([one, two].map((k) => k.list()[0]!.everyday)).toEqual([undefined, undefined]);
      // The person's own is not made less by a message without the fingerprint on a computer that did not know of it.
      written(() => one.add("No force push", "person"), () => two.add("No force push", "phone", false), later);
      agree();
      expect([one, two].map((k) => k.list().at(-1))).toEqual([expect.objectContaining({ from: "person" }), expect.objectContaining({ from: "person" })]);
      expect([one, two].map((k) => k.list().at(-1)!.everyday)).toEqual([undefined, undefined]);
    });

    it("at the same moment, by the same, with other capitals: both keep the same ones", () => {
      const [one, two] = [new KeptByManager(), new KeptByManager()];
      one.add("agent C writes the docs", "person");
      two.add("Agent C writes the docs", "person");
      round(one, two);
      expect([one, two].map(texts)).toEqual([["Agent C writes the docs"], ["Agent C writes the docs"]]);
      expect(round(one, two)).toBe(false);
    });
  });

  it("stays at 20 for the project on both, the same ones, and keeps those of one computer besides", () => {
    const [one, two] = [new KeptByManager(), new KeptByManager()];
    for (let i = 0; i < 12; i += 1) one.add(`Rule ${i} of the person`, "person");
    for (let i = 0; i < 15; i += 1) two.add(`Fact ${i} of the manager`, "manager", false);
    for (let i = 0; i < 25; i += 1) two.add(`Only here ${i}`, "person", true);
    const own = two.list().filter((n) => n.here);
    expect(own).toHaveLength(MAX_NOTES);
    for (let i = 0; i < 2; i += 1) {
      tell(one, two);
      tell(two, one);
    }
    const project = (k: KeptByManager) => k.list().filter((n) => !n.here).map((n) => n.text).sort();
    expect(project(one)).toHaveLength(MAX_NOTES);
    expect(project(two)).toEqual(project(one));
    expect(project(one).filter((t) => t.startsWith("Rule"))).toHaveLength(12);
    expect(project(one)).not.toContain("Fact 0 of the manager");
    expect(two.list().filter((n) => n.here)).toEqual(own);
    // What was pushed out does not come back when there is room again.
    one.drop("Fact 14 of the manager");
    tell(one, two);
    tell(two, one);
    expect([project(one), project(two)].map((l) => l.length)).toEqual([MAX_NOTES - 1, MAX_NOTES - 1]);
    // The manager by itself pushes out none of the person's.
    const full = new KeptByManager();
    for (let i = 0; i < MAX_NOTES; i += 1) full.add(`Rule ${i}`, "person");
    expect(full.add("One more", "manager", false)).toBe(false);
    expect(full.add("Mine", "person")).toBe(true);
    expect(texts(full)).not.toContain("Rule 0");
  });

  // The clock is set for each note: it was the later number of the manager's copy that took the person's along.
  describe("a rule of the person, and the same words of the manager on another computer", () => {
    const START = Date.parse("2026-12-31T10:00:00.000Z");
    beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: START }));
    afterEach(() => void vi.useRealTimers());
    const RULE = "No force push";
    const at = (s: number) => void vi.setSystemTime(START + s * 1000);
    const rules = (k: KeptByManager, n: number) => {
      for (let i = 0; i < n; i += 1) k.add(`Rule ${i}`, "person");
    };
    /** All tell all, until nothing changes. */
    const settle = (...all: KeptByManager[]) => {
      for (let i = 0; i < 6; i += 1) if (!all.flatMap((a) => all.map((b) => a !== b && tell(a, b).notes)).includes(true)) break;
      const docs = all.map((k) => JSON.stringify(keptDoc(k.tells(NONE))));
      expect(new Set(docs).size).toBe(1);
    };
    const ofPerson = (k: KeptByManager) => k.list().filter((n) => n.from === "person").map((n) => n.text);

    it("stays on both when they come together and there are too many", () => {
      const [one, two] = [new KeptByManager(), new KeptByManager()];
      rules(one, MAX_NOTES - 1);
      at(10);
      one.add(RULE, "person");
      at(15);
      two.add(RULE, "manager", false);
      at(20);
      two.add("Node 24 is installed", "manager", false);
      settle(one, two);
      for (const k of [one, two]) {
        expect(ofPerson(k)).toHaveLength(MAX_NOTES);
        expect(ofPerson(k)).toContain(RULE);
        expect(k.list()).toHaveLength(MAX_NOTES);
      }
    });

    it("stays when the manager's was pushed out there before anybody heard of the other's", () => {
      const [one, two] = [new KeptByManager(), new KeptByManager()];
      one.add(RULE, "person");
      at(10);
      two.add(RULE, "manager", false);
      at(20);
      for (let i = 0; i < MAX_NOTES; i += 1) two.add(`Fact ${i}`, "manager", false);
      expect(texts(two)).not.toContain(RULE);
      settle(one, restart(two));
      expect(ofPerson(one)).toEqual([RULE]);
      settle(one, two);
      expect(ofPerson(two)).toEqual([RULE]);
    });

    const said = (k: KeptByManager) => k.list().find((n) => n.text.toLowerCase() === RULE.toLowerCase());

    it.each(["manager", "asked", "phone"] as const)("the person adds what is there already by \"%s\": it is theirs on both, and stays when room is made", (by) => {
      const [one, two] = [new KeptByManager(), new KeptByManager()];
      one.add(RULE, by, false);
      settle(one, two);
      // On the computer that only heard of it, in other capitals. The clock there stands still: the number is a new one all the same.
      const n = two.tells(NONE).notes[0]!.n;
      expect(two.add("no force push", "person")).toBe(true);
      expect(two.tells(NONE).notes[0]!.n).toBeGreaterThan(n);
      expect(said(two)).toMatchObject({ from: "person" });
      expect(tell(two, one).notes).toBe(true);
      for (const k of [one, two, restart(one), restart(two)]) expect([ofPerson(k), said(k)!.everyday, said(k)!.here]).toEqual([[RULE], undefined, undefined]);
      settle(one, two);
      // It is theirs already: nothing new.
      expect(two.add(RULE, "person")).toBe(false);
      at(10);
      for (let i = 0; i < MAX_NOTES + 5; i += 1) one.add(`Fact ${i}`, "manager", false);
      settle(one, two);
      for (const k of [one, two]) expect([k.list().length, ofPerson(k)]).toEqual([MAX_NOTES, [RULE]]);
    });

    it("counts from when the person said it: older rules of theirs make room before it", () => {
      const [one, two] = [new KeptByManager(), new KeptByManager()];
      one.add(RULE, "manager", false);
      at(10);
      rules(one, MAX_NOTES - 1);
      settle(one, two);
      at(20);
      expect(one.add(RULE, "person")).toBe(true);
      at(30);
      one.add("One more", "person");
      settle(one, two);
      for (const k of [one, two]) expect([k.list().length, texts(k).includes("Rule 0"), texts(k).slice(-2)]).toEqual([MAX_NOTES, false, [RULE, "One more"]]);
    });

    it("one that is only this computer's becomes the person's there, and goes to the project only when they say so", () => {
      const [one, two] = [new KeptByManager(), new KeptByManager()];
      one.add(RULE, "manager", true);
      expect(one.add(RULE, "person")).toBe(true);
      expect([one, restart(one)].map(said)).toEqual([expect.objectContaining({ from: "person", here: true }), expect.objectContaining({ from: "person", here: true })]);
      expect(tell(one, two).notes).toBe(false);
      expect(texts(two)).toEqual([]);
      // The manager by itself neither moves it nor pushes it out.
      expect(one.add(RULE, "manager", false)).toBe(false);
      for (let i = 0; i < MAX_NOTES + 5; i += 1) one.add(`Fact ${i}`, "manager", true);
      expect(said(one)).toMatchObject({ from: "person", here: true });
      expect(one.add(RULE, "person", false)).toBe(true);
      settle(one, two);
      expect([one, two].map(ofPerson)).toEqual([[RULE], [RULE]]);
    });

    it("a phone without the fingerprint, or the manager by itself, makes no note the person's and changes nobody's", () => {
      for (const by of ["manager", "phone", "asked", "person"] as const) for (const here of [true, false]) {
        const [one, two] = [new KeptByManager(), new KeptByManager()];
        one.add(RULE, by, here);
        settle(one, two);
        const before = [one, two].map((k) => JSON.stringify(k.file()));
        at(10);
        for (const again of ["phone", "manager"] as const) for (const where of [undefined, here]) expect(one.add(RULE, again, where)).toBe(false);
        // Nor one that is to put it somewhere else, from such a phone.
        expect(one.add(RULE, "phone", !here)).toBe(false);
        expect(tell(one, two).notes).toBe(false);
        expect([one, two].map((k) => JSON.stringify(k.file()))).toEqual(before);
      }
    });

    const doc = (k: KeptByManager) => JSON.stringify(keptDoc(k.tells(NONE)));
    const show = (said: string, to: KeptByManager) => to.take(cleanKept(JSON.parse(said) as Kept));
    const facts = (k: KeptByManager, name: string) => {
      for (let i = 0; i < MAX_NOTES; i += 1) k.add(`${name} ${i}`, "manager", false);
    };

    it("an old document that the hub shows again takes no mark of a phone off, and brings no note back", () => {
      const [one, two] = [new KeptByManager(), new KeptByManager()];
      one.add(RULE, "person");
      settle(one, two);
      const old = doc(one);
      at(10);
      expect(two.drop(RULE)).toBe(true);
      settle(one, two);
      for (const k of [one, two]) expect([show(old, k).notes, texts(k)]).toEqual([false, []]);
      // The same words again, from a phone without the fingerprint.
      at(20);
      two.add(RULE, "phone", false);
      settle(one, two);
      for (const k of [one, two]) expect([show(old, k).notes, k.list()[0]!.everyday]).toEqual([false, true]);
      // Then it makes room: that is no reason to believe the old document either.
      const marked = doc(two);
      at(30);
      facts(two, "Fact");
      for (const said of [old, marked]) expect([show(said, two).notes, texts(two).includes(RULE)]).toEqual([false, false]);
      settle(one, two);
      for (const k of [one, two, restart(one), restart(two)]) for (const said of [old, marked]) expect([show(said, k).notes, texts(k).includes(RULE)]).toEqual([false, false]);
    });

    it("one that the person took away does not come back with a computer that was off, also when it made room later", () => {
      const [one, two, off] = [new KeptByManager(), new KeptByManager(), new KeptByManager()];
      off.add(RULE, "person");
      settle(one, two, off);
      at(10);
      one.drop(RULE);
      settle(one, two);
      at(20);
      two.add(RULE, "manager", false);
      settle(one, two);
      // The one that pushes it out was not the one that heard the person.
      at(30);
      const last = restart(one);
      facts(last, "Fact");
      settle(last, two, off);
      for (const k of [last, two, off]) expect(texts(k)).not.toContain(RULE);
      // But one that the person wrote after that does stay.
      at(40);
      off.add(RULE, "person");
      settle(last, two, off);
      for (const k of [last, two, off]) expect(ofPerson(k)).toEqual([RULE]);
    });

    it("goes together with a version that does not know of this: as before there, and nothing goes back and forth", () => {
      const strip = (said: string) => JSON.stringify(JSON.parse(said), (key, x: unknown) => (key === "room" || key === "over" ? undefined : x));
      const [one, older] = [new KeptByManager(), new KeptByManager()];
      one.add(RULE, "person");
      at(10);
      older.add(RULE, "manager", false);
      at(20);
      facts(older, "Fact");
      // It says no more than that the note is gone, and that is believed, as it was.
      for (let i = 0; i < 3; i += 1) {
        show(strip(doc(older)), one);
        show(strip(doc(one)), older);
      }
      expect([one, older].map((k) => texts(k).includes(RULE))).toEqual([false, false]);
      expect([show(strip(doc(older)), one).notes, show(strip(doc(one)), older).notes]).toEqual([false, false]);
      // Its file has the numbers where they were, and a file from it is read.
      const file = JSON.parse(JSON.stringify(older.file())) as { kept: { gone: Record<string, number>; room?: object } };
      expect(file.kept.gone[noteId(RULE)]).toEqual(expect.any(Number));
      expect(doc(restart(older))).toBe(doc(older));
      delete file.kept.room;
      expect(strip(doc(new KeptByManager(file)))).toBe(strip(doc(older)));
    });
  });

  it("while the person has one computer: 20 in all, and the manager's do not go to one that comes later", () => {
    const [one, two] = [new KeptByManager(), new KeptByManager()];
    for (let i = 0; i < 5; i += 1) one.add(`Rule ${i}`, "person", undefined, true);
    for (let i = 0; i < 30; i += 1) one.add(`Fact ${i}`, i % 2 ? "manager" : "phone", undefined, true);
    expect(one.list()).toHaveLength(MAX_NOTES);
    expect(texts(one).slice(0, 5)).toEqual([0, 1, 2, 3, 4].map((i) => `Rule ${i}`));
    tell(one, two);
    expect(texts(two)).toEqual([0, 1, 2, 3, 4].map((i) => `Rule ${i}`));
    // There was another one, and it is gone: they do not all go at once.
    for (let i = 0; i < MAX_NOTES; i += 1) one.add(`More ${i}`, "person", false);
    const n = one.list().length;
    one.add("The last one", "person", undefined, true);
    expect([n > MAX_NOTES + 1, one.list().length >= n - 1, texts(one).includes("The last one")]).toEqual([true, true, true]);
  });

  it("notes from before this version: the person's are the project's, the manager's stay until it keeps them again", () => {
    const old = { notes: [{ text: "PR work goes to A", at: "2026-12-01T10:00:00.000Z", from: "person" }, { text: "Node 24 is installed", at: "2026-12-02T10:00:00.000Z", from: "manager" }, { text: "C writes the docs", at: "2026-12-03T10:00:00.000Z", from: "manager", everyday: true }, { text: "  " }, 5] };
    const [one, two] = [new KeptByManager(old), new KeptByManager(old)];
    expect(one.list().map((n) => n.here === true)).toEqual([false, true, true]);
    expect(tell(one, two)).toEqual({ notes: false, left: false });
    expect(one.add("Node 24 is installed", "manager")).toBe(false);
    expect(one.add("Node 24 is installed", "manager", false)).toBe(true);
    // Nor does a message without the fingerprint make its own a rule for the others.
    expect(one.add("C writes the docs", "phone", false)).toBe(false);
    expect(one.add("C writes the docs", "manager", false)).toBe(true);
    const three = new KeptByManager();
    tell(one, three);
    expect(three.list().map((n) => [n.text, n.everyday])).toEqual([["PR work goes to A", undefined], ["Node 24 is installed", undefined], ["C writes the docs", true]]);
    // An older version finds its notes in the file, and what it does not know there does no harm.
    expect((one.file().notes as Array<{ text: string; from: string }>).map((n) => [n.text, n.from])).toEqual([["PR work goes to A", "person"], ["Node 24 is installed", "manager"], ["C writes the docs", "manager"]]);
    for (const broken of [{ kept: 5 }, { kept: { gone: [1], left: [null, {}], project: { n: "1" } } }, { notes: {} }]) expect(new KeptByManager(broken).list()).toEqual([]);
  });

  it("takes no note whose words were changed or are not those of its id", () => {
    const at = "2026-12-01T10:00:00.000Z";
    const v = (text: string) => ({ text, at, by: "person" as const });
    const good = { id: noteId("No force push"), n: 5, v: v("No force push") };
    const said = cleanKept({ notes: [good, { ...good, id: noteId("Other") }, { id: noteId("See /Users/somebody/x"), n: 5, v: v("See /Users/somebody/x") }], left: [] });
    expect(said.notes).toEqual([good]);
    expect([tellable("Use packages/core first"), tellable("Use ~/old/core first")]).toEqual([true, false]);
  });
});

describe("what was left for the person on two computers", () => {
  it("counts there while the task stands as it did, and is not told once something happened", () => {
    const [one, two] = [new KeptByManager(), new KeptByManager()];
    let last = "e-1";
    one.leave("T-1", { event: "e-1", message: "Which colour? See /Users/somebody/site/colours.md", everyday: true });
    tell(one, two, () => last);
    expect(two.leftThere("T-1", "e-1")).toMatchObject({ message: "Which colour? See colours.md", everyday: true });
    expect([one.leftThere("T-1", "e-1"), two.leftThere("T-1", "e-2"), two.leftThere("T-1", undefined)]).toEqual([undefined, undefined, undefined]);
    // The manager may do more there now: it looks again, and the person still sees it.
    expect([two.lookAgain(), two.lookAgain(), restart(two).leftThere("T-1", "e-1")?.again]).toEqual([true, false, true]);
    // Left again there, that counts on the first one.
    two.leave("T-1", { event: "e-1", message: "Red or blue?" });
    tell(two, one, () => last);
    expect([one.leftThere("T-1", "e-1")?.message, two.leftThere("T-1", "e-1")]).toEqual(["Red or blue?", undefined]);
    last = "e-2";
    expect(keptDoc(two.tells(() => last))).toBeUndefined();
  });

  it("left on both in the same millisecond, in the same words: the mark of a phone stays on both", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-31T10:00:00.000Z") });
    try {
      for (const marked of [0, 1]) {
        const both = [new KeptByManager(), new KeptByManager()] as const;
        both.forEach((k, i) => k.leave("T-1", { event: "e-1", message: "Which colour?", ...(i === marked && { everyday: true }) }));
        const event = () => "e-1";
        tell(both[0], both[1], event);
        tell(both[1], both[0], event);
        expect(both.map((k) => k.tells(event).left[0]!.v.everyday)).toEqual([true, true]);
        expect([tell(both[0], both[1], event), tell(both[1], both[0], event)]).toEqual([{ notes: false, left: false }, { notes: false, left: false }]);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays its own on the computer that left it, when the other one tells it back without the folder in it", () => {
    const [one, two] = [new KeptByManager(), new KeptByManager()];
    one.leave("T-1", { event: "e-1", message: "Which colour? See /Users/somebody/site/colours.md" });
    one.leaveProject(["Renew the domain, see /Users/somebody/domains.txt"]);
    const event = () => "e-1";
    tell(one, two, event);
    expect(tell(two, one, event)).toEqual({ notes: false, left: false });
    expect([one.leftThere("T-1", "e-1"), one.projectThere(), two.projectThere()]).toEqual([undefined, undefined, ["Renew the domain, see domains.txt"]]);
    expect(one.leaveProject(["Renew the domain, see /Users/somebody/domains.txt"])).toBe(false);
  });

  it("about no task: the look that ended last, on whichever computer, takes the place of the one before", () => {
    const [one, two] = [new KeptByManager(), new KeptByManager()];
    expect([one.leaveProject([]), one.leaveProject(["Renew the domain"]), one.leaveProject(["Renew the domain"])]).toEqual([false, true, false]);
    tell(one, two);
    expect([one.projectThere(), two.projectThere()]).toEqual([undefined, ["Renew the domain"]]);
    expect(two.leaveProject([])).toBe(true);
    tell(two, one);
    expect([one.projectThere(), two.projectThere()]).toEqual([[], undefined]);
  });
});
