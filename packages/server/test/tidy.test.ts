import { describe, expect, it } from "vitest";
import { freeTitles, reorder, tidy, tidyMac, type Box, type Place, type TidyWindow } from "../src/runners/tidy.ts";

const TITLE = 32;
/** What the menu bar and the Dock leave of a screen. */
const AREA: Box = { x: 0, y: 39, w: 2056, h: 1236 };
const SMALL: Box = { x: 0, y: 25, w: 1440, h: 800 };
const win = (id: number, project: string, since: number, more: Partial<TidyWindow> = {}): TidyWindow => ({ id, project, since, x: (id * 97) % 900, y: 60 + ((id * 53) % 600), w: 860, h: 499, shown: true, ...more });
/** "n" windows of each project; the later ones began later. */
const many = (projects: string[], n: number, more: Partial<TidyWindow> = {}) => projects.flatMap((p, i) => Array.from({ length: n }, (_, k) => win(100 * (i + 1) + k, p, 1000 + k, more)));
const inside = (b: Box, area: Box) => b.x >= area.x && b.y >= area.y && b.x + b.w <= area.x + area.w && b.y + b.h <= area.y + area.h;
type Before = ReadonlyMap<string, Place>;

/** The windows where they are put, front first: all of them, on a screen, the one that began last in front within its project. */
const put = (windows: TidyWindow[], areas = [AREA], before?: Before) => {
  const { placed, places } = tidy(windows, areas, TITLE, ["a", "b", "c", "d", "e", "f"], before);
  const now = placed.map((p) => ({ ...windows.find((w) => w.id === p.id)!, ...p })).reverse();
  expect(now).toHaveLength(windows.length);
  for (const w of now) expect(areas.some((a) => inside(w, a)), JSON.stringify(w)).toBe(true);
  for (const p of new Set(windows.map((w) => w.project))) {
    const since = now.filter((w) => w.project === p && w.shown).map((w) => w.since);
    expect(since).toEqual([...since].sort((a, b) => b - a));
  }
  return { now, places };
};
/** Besides, every title bar can be seen and clicked. */
const good = (windows: TidyWindow[], areas = [AREA], before?: Before) => {
  const result = put(windows, areas, before);
  for (const shown of [true, false]) {
    const those = result.now.filter((w) => w.shown === shown);
    expect(freeTitles(those, TITLE)).toBe(those.length);
  }
  return result;
};
const places = (now: TidyWindow[]) => Object.fromEntries(now.map((w) => [w.id, [w.x, w.y]]));
/** What a project's title bars take up. */
const strip = (now: TidyWindow[], project: string) => {
  const own = now.filter((w) => w.project === project);
  return { x: Math.min(...own.map((w) => w.x)), y: Math.min(...own.map((w) => w.y)), below: Math.max(...own.map((w) => w.y + TITLE)) };
};

describe("where Terminal windows go", () => {
  it("puts one project's windows one behind the other: the task that began last in front, lower and to the right", () => {
    const { now } = good([win(1, "a", 300), win(2, "a", 100), win(3, "a", 200)]);
    expect(now.map((w) => [w.id, w.x, w.y])).toEqual([
      [1, 48, 39 + 68],
      [3, 24, 39 + 34],
      [2, 0, 39],
    ]);
  });

  it("gives up to four projects a corner each, in the order of the list of projects", () => {
    const windows = many(["d", "c", "b", "a"], 3);
    const { now } = good(windows);
    const [right, low] = [2056 - 860 - 48, 39 + 1236 - 499 - 68];
    expect(["a", "b", "c", "d"].map((p) => strip(now, p))).toEqual([
      { x: 0, y: 39, below: 39 + 68 + TITLE },
      { x: right, y: 39, below: 39 + 68 + TITLE },
      { x: 0, y: low, below: low + 68 + TITLE },
      { x: right, y: low, below: low + 68 + TITLE },
    ]);
  });

  it("keeps more than four projects apart, also on a small screen", () => {
    for (const [areas, n] of [[[AREA], 4], [[SMALL], 1], [[SMALL], 2]] as const) {
      const all = ["a", "b", "c", "d", "e", "f"];
      const { now } = good(many(all, n), [...areas]);
      // No title bar of a project is between those of another: beside it, or above all of it, or below.
      for (const p of all) {
        for (const q of all.slice(all.indexOf(p) + 1)) {
          const [s, t] = [strip(now, p), strip(now, q)];
          expect(Math.abs(s.x - t.x) >= 160 || s.below < t.y || t.below < s.y, `${p} ${q} ${JSON.stringify([s, t])}`).toBe(true);
        }
      }
    }
  });

  it("takes a window whose task's beginning is not known at all for the oldest, and goes by its number at the same time", () => {
    expect(good([win(1, "a", 0), win(2, "a", 500), win(4, "a", 400), win(3, "a", 400)]).now.map((w) => w.id)).toEqual([2, 4, 3, 1]);
  });

  it("keeps every title bar free with many windows, and stays on the screen however many there are", () => {
    good(many(["a"], 30));
    good([...many(["a"], 25), ...many(["b"], 1).map((w) => ({ ...w, id: 900 })), ...many(["c"], 2).map((w) => ({ ...w, id: w.id + 900 }))]);
    good(many(["a"], 12, { h: 1000 }));
    good(many(["a", "b"], 4), [{ x: 0, y: 25, w: 900, h: 800 }]);
    put(many(["a", "b", "c"], 70));
    put(many(["a"], 9, { w: 1440, h: 760 }), [SMALL]);
  });

  it("manages windows of different sizes", () => {
    good([win(1, "a", 1, { w: 900, h: 300 }), win(2, "a", 2, { w: 700, h: 700 }), win(3, "c", 1, { w: 500, h: 900 }), win(4, "c", 2, { h: 200 }), win(5, "b", 1, { w: 1100 })]);
  });

  it("changes nothing when it is done again", () => {
    for (const windows of [many(["a", "b", "c"], 3), many(["a", "b", "c", "d", "e", "f"], 4), many(["a"], 30), many(["a", "b", "c"], 70)]) {
      const first = put(windows);
      const again = put(first.now, [AREA], first.places);
      expect(again).toEqual(first);
      // Also after the app was started anew: it does not know then where they were.
      expect(put(first.now).now).toEqual(first.now);
    }
  });

  it("leaves a project at its place when others come and go", () => {
    const first = good(many(["a", "b", "c", "d"], 2));
    // "a" has no window any more: "b" to "d" do not move up. "e" takes what became free.
    const without = good(first.now.filter((w) => w.project !== "a"), [AREA], first.places);
    expect(places(without.now)).toEqual(places(first.now.filter((w) => w.project !== "a")));
    const more = good([...without.now, ...many(["e"], 2).map((w) => ({ ...w, id: w.id + 900 }))], [AREA], without.places);
    expect(strip(more.now, "e")).toEqual(strip(first.now, "a"));
    expect(strip(more.now, "d")).toEqual(strip(first.now, "d"));
  });

  it("puts a project on one screen: where it was, else where most of its windows are", () => {
    const left = { x: -1920, y: 25, w: 1920, h: 1055 };
    const windows = [win(1, "a", 1, { x: 100, y: 100 }), win(2, "a", 2, { x: -1900, y: 80 }), win(3, "a", 3, { x: -900, y: 500 }), win(4, "b", 1, { x: 200, y: 200 }), win(5, "b", 2, { x: -3000, y: 5000 }), win(6, "b", 3, { x: 300, y: 300 })];
    const first = good(windows, [AREA, left]);
    for (const w of first.now) expect(inside(w, w.project === "a" ? left : AREA)).toBe(true);
    // New ones on the main screen, and more of them: the project stays where it is.
    const later = good([...first.now, ...[7, 8, 9, 10].map((id) => win(id, "a", id, { x: 500, y: 100 }))], [AREA, left], first.places);
    for (const w of later.now.filter((x) => x.project === "a")) expect(inside(w, left)).toBe(true);
  });

  it("arranges the windows of another desktop by themselves, each project at the same place", () => {
    const { now } = good([...many(["a", "b"], 2), ...many(["a", "b"], 3, { shown: false }).map((w) => ({ ...w, id: w.id + 900 }))]);
    for (const p of ["a", "b"]) {
      const [here, there] = [true, false].map((shown) => strip(now.filter((w) => w.shown === shown), p));
      expect([here!.y, Math.abs(here!.x - there!.x) <= 24]).toEqual([there!.y, true]);
    }
  });

  it("leaves a window alone that is about as high as the screen, as a full screen one is, or wider", () => {
    const left = [win(1, "a", 1, { x: 0, y: 39, w: 2056, h: 1290 }), win(2, "a", 2, { x: 0, y: 39, w: 1028, h: 1236 }), win(3, "a", 3, { x: 0, y: 39, w: 2036, h: 1234 }), win(4, "a", 4, { w: 2100 })];
    expect(tidy([...left, win(5, "a", 5)], [AREA], TITLE, ["a"]).placed.map((p) => p.id)).toEqual([5]);
    expect(tidy(left, [AREA], TITLE, ["a"])).toEqual({ placed: [], places: new Map() });
    expect(tidy([], [AREA], TITLE, ["a"]).placed).toEqual([]);
    expect(tidy([win(1, "a", 1)], [], TITLE, ["a"]).placed).toEqual([]);
  });
});

describe("which window is in front", () => {
  /** What Terminal does with "set index": takes the window out, and puts it in at that place. */
  const terminal = (row: number[], steps: Array<{ id: number; to: number }>) => {
    const now = [...row];
    for (const { id, to } of steps) {
      now.splice(now.indexOf(id), 1);
      now.splice(to - 1, 0, id);
    }
    return now;
  };
  const check = (row: number[], order: number[]) => {
    const steps = reorder(order, new Map(order.map((id) => [id, row.indexOf(id) + 1])));
    // Only the chats' windows are touched, and every other keeps its place.
    for (const s of steps) expect(order).toContain(s.id);
    const ours = [...order];
    expect(terminal(row, steps)).toEqual(row.map((id) => (order.includes(id) ? ours.shift()! : id)));
    return steps;
  };

  it("has the chats' windows change places among themselves, and leaves the person's where they are", () => {
    // 90 and more: the person's.
    check([1, 2, 3], [3, 2, 1]);
    check([91, 1, 92, 2, 93, 94, 3, 95], [3, 1, 2]);
    check([1, 2, 91, 92, 3, 4, 93, 5], [5, 4, 3, 2, 1]);
    check([4, 91, 2, 92, 1, 93, 3], [1, 2, 3, 4]);
  });

  it("does nothing when they are in order already", () => {
    expect(check([91, 1, 92, 2, 3], [1, 2, 3])).toEqual([]);
    expect(reorder([], new Map())).toEqual([]);
    expect(reorder([7], new Map([[7, 4]]))).toEqual([]);
  });
});

describe("asking Terminal for its windows", () => {
  it("reads places, sizes, order and screens, and sets places and order only", async () => {
    const asked: string[][] = [];
    const mac = tidyMac(async (_command, args) => {
      asked.push(args);
      if (args.includes("JavaScript")) return '{"screens":[{"x":0,"y":39,"w":2056,"h":1236}],"title":32,"shown":[70,11]}\n';
      return args.includes("/dev/ttys001") ? "1 11 -20 39 860 499 false /dev/ttys001\n4 12 1179 685 860 589 true /dev/ttys002 /dev/ttys003\nnonsense\n\n" : "2\n";
    });
    expect(await mac.read(["/dev/ttys001"], 1000)).toEqual({
      windows: [
        { at: 1, id: 11, x: -20, y: 39, w: 860, h: 499, inDock: false, shown: true, ttys: ["/dev/ttys001"] },
        { at: 4, id: 12, x: 1179, y: 685, w: 860, h: 589, inDock: true, shown: false, ttys: ["/dev/ttys002", "/dev/ttys003"] },
      ],
      screens: [AREA],
      title: 32,
    });
    expect(await mac.move([{ id: 11, x: 0, y: 39 }, { id: 13, x: -5, y: 73 }], [{ id: 13, to: 2 }])).toBe(2);
    expect(asked.at(-1)!.slice(2)).toEqual(["11", "0", "39", "13", "-5", "73", "order", "13", "2"]);
    // The order is not touched while the person types in Terminal.
    expect(asked.at(-1)![1]).toMatch(/if frontmost then exit repeat[^]*set index of/);
    // Nothing that would bring Terminal to the front, type into a window or change its size.
    for (const script of asked.map((a) => a.find((x) => x.includes("on run"))).filter(Boolean)) expect(script).not.toMatch(/activate|set frontmost|do script|keystroke|set bounds|set size|close/);
  });
});
