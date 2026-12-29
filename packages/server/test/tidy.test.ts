import { describe, expect, it } from "vitest";
import { freeTitles, tidy, tidyMac, type Box, type Placed, type TidyWindow } from "../src/runners/tidy.ts";

const TITLE = 32;
/** What the menu bar and the Dock leave of a screen. */
const AREA: Box = { x: 0, y: 39, w: 2056, h: 1236 };
const win = (id: number, x: number, y: number, w = 860, h = 499): TidyWindow => ({ id, x, y, w, h });
const at = (placed: Placed[], windows: TidyWindow[]) =>
  windows.flatMap((w) => {
    const p = placed.find((q) => q.id === w.id);
    return p ? [{ ...w, ...p }] : [];
  });
const inside = (b: Box, area: Box) => b.x >= area.x && b.y >= area.y && b.x + b.w <= area.x + area.w && b.y + b.h <= area.y + area.h;
/** All windows are placed, on the screen, with a title bar that can be seen and clicked. */
const good = (windows: TidyWindow[], areas = [AREA]) => {
  const placed = tidy(windows, areas, TITLE);
  const now = at(placed, windows);
  expect(now).toHaveLength(windows.length);
  for (const w of now) expect(areas.some((a) => inside(w, a)), JSON.stringify(w)).toBe(true);
  expect(freeTitles(now, TITLE)).toBe(windows.length);
  return placed;
};

describe("where Terminal windows go", () => {
  it("puts those at a corner one behind the other: the one in front lower, and further to the middle", () => {
    // Front first. At the right the front one is to the left of those behind it, at the left to the right.
    const placed = good([win(1, 1100, 200), win(2, 1150, 60), win(3, 1190, 90), win(4, 100, 60), win(5, 20, 100)]);
    expect(placed).toEqual([
      { id: 1, corner: "tr", x: 1196 - 48, y: 39 + 68 },
      { id: 2, corner: "tr", x: 1196 - 24, y: 39 + 34 },
      { id: 3, corner: "tr", x: 1196, y: 39 },
      { id: 4, corner: "tl", x: 24, y: 39 + 34 },
      { id: 5, corner: "tl", x: 0, y: 39 },
    ]);
  });

  it("stands at the bottom at the lower corners, also with windows of different sizes", () => {
    const windows = [win(1, 1000, 800, 900, 300), win(2, 1100, 700), win(3, 30, 700), win(4, 10, 760, 700, 400)];
    const placed = good(windows);
    expect(placed.map((p) => p.corner)).toEqual(["br", "br", "bl", "bl"]);
    const now = at(placed, windows);
    for (const side of ["br", "bl"]) expect(Math.max(...now.filter((w) => w.corner === side).map((w) => w.y + w.h))).toBe(39 + 1236);
  });

  it("puts a single window into its corner, and none anywhere without a screen or a window", () => {
    expect(tidy([win(1, 500, 300)], [AREA], TITLE)).toEqual([{ id: 1, corner: "tl", x: 0, y: 39 }]);
    expect(tidy([], [AREA], TITLE)).toEqual([]);
    expect(tidy([win(1, 0, 0)], [], TITLE)).toEqual([]);
  });

  it("brings back what reaches past the screen", () => {
    good([win(1, -300, 39), win(2, 1900, 1100), win(3, -3000, 5000)]);
  });

  it("keeps the title bars free where the rows of two corners would be in each other's way", () => {
    // Every other window is at the top: those in front cover the title bars of the lower corner's.
    const many = (n: number, x: number) => Array.from({ length: n }, (_, i) => win(x + i, x, i % 2 ? 60 : 700));
    const placed = good(many(12, 1180));
    expect(new Set(placed.map((p) => p.corner))).toEqual(new Set(["tr", "br"]));
    good([...many(8, 1180), ...many(8, 20)]);
    // Upper and lower do not fit any more on a small screen: together at one corner then.
    good(many(9, 500).map((w) => ({ ...w, h: 560 })), [{ x: 0, y: 25, w: 1440, h: 800 }]);
  });

  it("begins another row beside a full one, and never leaves the screen however many there are", () => {
    good(Array.from({ length: 30 }, (_, i) => win(i, 1180, 50)));
    good(Array.from({ length: 12 }, (_, i) => win(i, 30, 50, 860, 1000)));
    const crowd = Array.from({ length: 200 }, (_, i) => win(i, (i * 97) % 1100, 39 + ((i * 53) % 700)));
    const placed = tidy(crowd, [AREA], TITLE);
    expect(placed).toHaveLength(200);
    for (const w of at(placed, crowd)) expect(inside(w, AREA)).toBe(true);
  });

  it("arranges each screen by itself, also one to the left of or above the main one", () => {
    const left = { x: -1920, y: 25, w: 1920, h: 1055 };
    const above = { x: 0, y: -1080, w: 1920, h: 1080 };
    const windows = [win(1, 100, 100), win(2, -1900, 80), win(3, -900, 500), win(4, 200, -1000), win(5, -200, 100)];
    const placed = good(windows, [AREA, left, above]);
    const now = at(placed, windows);
    expect(now.map((w) => [AREA, left, above].findIndex((a) => inside(w, a)))).toEqual([0, 1, 1, 2, 0]);
    expect(now.map((w) => w.corner)).toEqual(["tl", "tl", "br", "tl", "tl"]);
  });

  it("leaves a window alone that fills the height of the screen, as a full screen one does", () => {
    const placed = tidy([win(1, 0, 39, 2056, 1290), win(2, 0, 39, 1028, 1290), win(3, 100, 100)], [AREA], TITLE);
    expect(placed.map((p) => p.id)).toEqual([3]);
  });

  it("changes nothing when it is done again", () => {
    // 18 at one corner reach past the middle of the screen.
    let windows = Array.from({ length: 18 }, (_, i) => win(i, 20, 50));
    const first = good(windows);
    windows = at(first, windows).map(({ corner, ...w }) => ({ ...w, corner }));
    expect(tidy(windows, [AREA], TITLE)).toEqual(first);
  });
});

describe("asking Terminal for its windows", () => {
  it("reads places, sizes and screens, and sets places only", async () => {
    const asked: string[][] = [];
    const mac = tidyMac(async (_command, args) => {
      asked.push(args);
      if (args.includes("JavaScript")) return '{"screens":[{"x":0,"y":39,"w":2056,"h":1236}],"title":32}\n';
      return args.includes("/dev/ttys001") ? "11 -20 39 860 499 false\n12 1179 685 860 589 true\nnonsense\n\n" : "2\n";
    });
    expect(await mac.read(["/dev/ttys001"], 1000)).toEqual({
      windows: [
        { id: 11, x: -20, y: 39, w: 860, h: 499, inDock: false },
        { id: 12, x: 1179, y: 685, w: 860, h: 589, inDock: true },
      ],
      screens: [AREA],
      title: 32,
    });
    expect(await mac.move([{ id: 11, x: 0, y: 39, corner: "tl" }, { id: 13, x: -5, y: 73, corner: "tl" }])).toBe(2);
    expect(asked.at(-1)!.slice(2)).toEqual(["11", "0", "39", "13", "-5", "73"]);
    // Nothing that would bring a window to the front, type into it or change its size.
    for (const script of asked.map((a) => a.find((x) => x.includes("on run"))).filter(Boolean)) expect(script).not.toMatch(/activate|set index|do script|keystroke|set bounds|set size|close/);
  });
});
