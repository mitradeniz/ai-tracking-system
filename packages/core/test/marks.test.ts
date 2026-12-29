import { describe, expect, it } from "vitest";
import { inPlace, markCounts, nextMark, readMarks, withWatch, type HeldMark, type Mark } from "../src/index.ts";

const NOW = Date.parse("2026-01-15T12:00:00.000Z");
const AT = "2026-01-16T09:00:00.000Z";
const held = (n: number, v: HeldMark | null): Mark<HeldMark> => ({ task: "T-1", n, v });
const by = (who: "person" | "manager", more: Partial<HeldMark> = {}): HeldMark => ({ at: AT, by: who, ...more });

describe("which of two marks counts", () => {
  it("a change made after seeing the other one, whatever the clocks say", () => {
    // The other computer's clock is an hour ahead; this one takes away what it saw.
    const theirs = NOW + 3_600_000;
    expect(nextMark(theirs, NOW)).toBe(theirs + 1);
    expect(nextMark(undefined, NOW)).toBe(NOW);
    expect(markCounts<"later">(held(nextMark(theirs, NOW), null), held(theirs, by("person")))).toBe(true);
    expect(markCounts<"later">(held(theirs, by("person")), held(nextMark(theirs, NOW), null))).toBe(false);
  });

  it("with the same number the same one on both, and rather the one that holds back", () => {
    const wins = (a: HeldMark | null, b: HeldMark | null) => [markCounts<"later">(held(5, a), held(5, b)), markCounts<"later">(held(5, b), held(5, a))];
    expect(wins(by("person"), null)).toEqual([true, false]);
    expect(wins(by("person"), by("manager"))).toEqual([true, false]);
    // Rather the one that gives the manager fewer rights.
    expect(wins(by("person", { everyday: true }), by("person"))).toEqual([true, false]);
    expect(markCounts<"later">(held(5, by("person")), held(5, by("person")))).toBe(false);
    // Only the words are others, as they are cleaned on their way: nothing to change.
    expect([markCounts<"later">(held(5, by("person", { note: "a" })), held(5, by("person", { note: "b" }))), markCounts<"later">(held(5, by("person", { note: "b" })), held(5, by("person", { note: "a" })))]).toEqual([false, false]);
  });

  it("puts first in the same order everywhere", () => {
    const all = [{ task: "A", n: 3, v: 0 }, { task: "B", n: 9, v: 0 }, { task: "C", n: 1, v: 1 }, { task: "D", n: 1, v: 1 }];
    expect(inPlace(all)).toEqual(["B", "A", "C", "D"]);
    expect(inPlace([...all].reverse())).toEqual(["B", "A", "C", "D"]);
  });
});

describe("the marks in a document", () => {
  it("are read one by one: what makes no sense is left out", () => {
    const good = { task: "T-1", n: 5, v: { at: AT, by: "person", note: "soon", everyday: true } };
    const later = [
      good,
      { ...good, task: "../x" },
      { ...good, task: "__proto__" },
      { ...good, n: 0 },
      { ...good, n: 1.5 },
      { ...good, n: Number.MAX_SAFE_INTEGER },
      { ...good, v: { ...good.v, at: "tomorrow" } },
      { ...good, v: { ...good.v, by: "phone" } },
      { ...good, v: { ...good.v, note: "x".repeat(301) } },
      // Farther than anybody can put something off in the app.
      { ...good, v: { ...good.v, at: "2099-01-01T00:00:00.000Z" } },
      { task: "T-2", n: 6 },
      null,
      { task: "T-3", n: 7, v: null, more: "?" },
    ];
    expect(readMarks({ later, withPerson: [{ task: "T-1", n: 5, v: { agent: "a", since: AT, kept: true, sessionId: "s" } }, { task: "T-2", n: 5, v: { agent: "", since: AT } }], firstUp: [{ task: "T-1", n: 5, v: -1 }], phoneWords: "x" }, NOW)).toEqual({
      later: [good, { task: "T-3", n: 7, v: null }],
      withPerson: [{ task: "T-1", n: 5, v: { agent: "a", since: AT, kept: true } }],
      phoneWords: [],
      firstUp: [],
    });
    for (const x of [undefined, null, 7, "x"]) expect(readMarks(x)).toBeUndefined();
  });
});

describe("a task that watches something on another computer", () => {
  const s = { status: "in_progress", elsewhere: true as const, lastMessage: null };
  it("looks like one that watches here, until its time is over", () => {
    const until = new Date(NOW + 60_000).toISOString();
    expect(withWatch(s, { what: "CI of #42", until }, NOW).lastMessage).toMatch(/^Watching: CI of #42 \(until \d\d:\d\d\)\.$/);
    expect(withWatch(s, { what: "CI of #42" }, NOW).lastMessage).toBe("Watching: CI of #42.");
    expect(withWatch(s, { what: "CI of #42", until }, NOW + 60_000)).toBe(s);
    expect(withWatch({ ...s, elsewhere: undefined }, { what: "x" }, NOW).lastMessage).toBeNull();
    expect(withWatch({ ...s, status: "blocked" }, { what: "x" }, NOW).lastMessage).toBeNull();
  });
});
