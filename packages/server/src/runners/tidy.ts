import { runProgram } from "./terminal.ts";

/**
 * Puts the chats' Terminal windows in order: each stays at the corner of the screen it is nearest to, and those at one
 * corner stand one behind the other so that every title bar can be seen and clicked. Where they go is worked out here
 * ("tidy", no AppleScript in it); below that is what asks Terminal and macOS.
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Corner = "tl" | "tr" | "bl" | "br";

export interface TidyWindow extends Box {
  id: number;
  /** The corner it was put at the last time, when it still stands there: a long row reaches past the middle of the screen. */
  corner?: Corner;
}

export interface Placed {
  id: number;
  x: number;
  y: number;
  corner: Corner;
}

/** How much of a title bar has to be free, from side to side: enough to read its start and to click it. */
const FREE = 160;
/** How far each window stands to the side of the one behind it. Less when there are many. */
const ASIDE = [24, 12, 6, 2];
/** How far the lower corners' windows move in, so that they look out from behind those of the upper corners. */
const INSET = [0, FREE, 2 * FREE];

type Groups = Map<Corner, TidyWindow[]>;

const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** The screen a window is on: the one that shows most of it, else the nearest. */
function screenOf(w: Box, screens: Box[]): number {
  const shown = screens.map((s) => overlap(w, s));
  const most = Math.max(...shown);
  if (most > 0) return shown.indexOf(most);
  const far = screens.map((s) => Math.hypot(w.x + w.w / 2 - (s.x + s.w / 2), w.y + w.h / 2 - (s.y + s.h / 2)));
  return far.indexOf(Math.min(...far));
}

/** Nearest corner: the nearer side, and the nearer of top and bottom. */
function cornerOf(w: Box, area: Box): Corner {
  const right = area.x + area.w - (w.x + w.w) < w.x - area.x;
  const low = area.y + area.h - (w.y + w.h) < w.y - area.y;
  return `${low ? "b" : "t"}${right ? "r" : "l"}` as Corner;
}

/**
 * The windows of one corner (front first), one behind the other. Whichever is further in front stands lower, so the
 * title bars of those behind it are free, and further towards the middle of the screen: to the left at a right corner, to
 * the right at a left one. When one row is full another begins beside it; when there is no room for that either, they
 * stand closer than a title bar is high.
 */
function cascade(windows: TidyWindow[], corner: Corner, area: Box, step: number, aside: number, inset: number): Array<Placed & Box> {
  const back = [...windows].reverse();
  const room = area.h - Math.max(...back.map((w) => w.h));
  const wide = area.w - Math.max(...back.map((w) => w.w));
  let per = Math.min(back.length, Math.floor(room / step) + 1);
  let down = step;
  const beside = () => FREE + aside * (per - 1);
  const rows = Math.max(1, Math.floor((wide - inset - aside * (per - 1)) / beside()) + 1);
  if (Math.ceil(back.length / per) > rows) {
    per = Math.ceil(back.length / rows);
    down = Math.min(step, room / Math.max(1, per - 1));
  }
  const out: Array<Placed & Box> = [];
  for (let from = 0, row = 0; from < back.length; from += per, row += 1) {
    const those = back.slice(from, from + per);
    // At a lower corner the whole row stands as low as it can.
    const top = corner[0] === "t" ? area.y : Math.min(...those.map((w, k) => area.y + area.h - w.h - down * k));
    those.forEach((w, k) => {
      const most = area.w - w.w;
      const inwards = Math.min(most, inset + row * beside() + aside * k);
      out.push({ id: w.id, corner, w: w.w, h: w.h, x: Math.round(area.x + (corner[1] === "l" ? inwards : most - inwards)), y: Math.floor(top + down * k) });
    });
  }
  return out;
}

/** Whether enough of a window's title bar is free of those in front of it. */
function titleFree(w: Box, front: Box[], title: number): boolean {
  const over = front
    .filter((f) => overlap({ ...w, h: title }, f) > 0)
    .map((f) => [f.x, f.x + f.w] as const)
    .sort((a, b) => a[0] - b[0]);
  let at = w.x;
  let free = 0;
  for (const [from, to] of over) {
    free = Math.max(free, from - at);
    at = Math.max(at, to);
  }
  return Math.max(free, w.x + w.w - at) >= Math.min(FREE, w.w);
}

/** How many title bars are free. The order of the windows is as given: front first. */
export function freeTitles(windows: Array<Box & { id: number }>, title: number): number {
  return windows.filter((w, i) => titleFree(w, windows.slice(0, i), title)).length;
}

/** The groups as they are; the two of a side in one, at the corner that has more; and all in one. */
function groupings(groups: Groups, order: TidyWindow[]): Groups[] {
  const join = (corners: Corner[], from: Groups): Groups => {
    const there = corners.filter((c) => from.has(c));
    if (there.length < 2) return from;
    const most = there.reduce((a, b) => (from.get(b)!.length > from.get(a)!.length ? b : a));
    const all = new Set(there.flatMap((c) => from.get(c)!));
    const out = new Map([...from].filter(([c]) => !there.includes(c)));
    return out.set(most, order.filter((w) => all.has(w)));
  };
  const sides = join(["tr", "br"], join(["tl", "bl"], groups));
  return [groups, sides, join(["tl", "tr", "bl", "br"], sides)].filter((g, i, all) => all.indexOf(g) === i);
}

/**
 * Where each window goes (front first, in points from the upper left of the main screen; "screens": the part of each
 * that the menu bar and the Dock leave free). Sizes and the order stay. A window that is as high or wider than that part
 * (a full screen one is) is left out: it stays where it is. The corners' rows may be in each other's way, as a
 * window further in front covers the title bars of another corner: then they are drawn in, and at last put together.
 */
export function tidy(windows: TidyWindow[], screens: Box[], title: number): Placed[] {
  if (!screens.length) return [];
  const step = title + 2;
  const out: Placed[] = [];
  screens.forEach((area, n) => {
    const here = windows.filter((w) => screenOf(w, screens) === n && w.h < area.h && w.w <= area.w);
    if (!here.length) return;
    const groups: Groups = new Map();
    for (const w of here) {
      const corner = w.corner ?? cornerOf(w, area);
      groups.set(corner, [...(groups.get(corner) ?? []), w]);
    }
    const place = new Map(here.map((w, i) => [w.id, i]));
    let best: Array<Placed & Box> = [];
    let most = -1;
    search: for (const grouping of groupings(groups, here)) {
      for (const inset of INSET) {
        for (const aside of ASIDE) {
          const all = [...grouping].flatMap(([corner, list]) => cascade(list, corner, area, step, aside, corner[0] === "b" ? inset : 0));
          all.sort((a, b) => place.get(a.id)! - place.get(b.id)!);
          const free = freeTitles(all, title);
          if (free > most) [best, most] = [all, free];
          if (free === here.length) break search;
        }
      }
    }
    out.push(...best.map(({ id, x, y, corner }) => ({ id, x, y, corner })));
  });
  return out;
}

// ---- asking Terminal and macOS -----------------------------------------------------------------

/**
 * The windows with a tab on one of the terminals (ttys) given in which a program runs, front first: id, place, size and
 * whether it is in the Dock. macOS gives a terminal's name out again, so an ended window may carry it too: not that one.
 */
const READ = `on run argv
  if application "Terminal" is not running then return ""
  set found to ""
  with timeout of 5 seconds
    tell application "Terminal"
      repeat with w in windows
        try
          set own to false
          repeat with b in tabs of w
            if argv contains (tty of b) and busy of b then set own to true
          end repeat
          if own then
            set {x1, y1, x2, y2} to bounds of w
            set found to found & (id of w) & " " & x1 & " " & y1 & " " & (x2 - x1) & " " & (y2 - y1) & " " & (miniaturized of w) & linefeed
          end if
        end try
      end repeat
    end tell
  end timeout
  return found
end run`;

/** Sets only the place: size and order stay, and no window or app comes to the front. */
const MOVE = `on run argv
  if application "Terminal" is not running then return "0"
  set moved to 0
  with timeout of 5 seconds
    tell application "Terminal"
      repeat with i from 1 to (count of argv) by 3
        try
          set position of window id ((item i of argv) as integer) to {(item (i + 1) of argv) as integer, (item (i + 2) of argv) as integer}
          set moved to moved + 1
        end try
      end repeat
    end tell
  end timeout
  return moved as text
end run`;

/** The free part of each screen, counted from the upper left of the main one as Terminal does, and how high a title bar is. */
const SCREENS = `function run() {
  ObjC.import("AppKit");
  const all = $.NSScreen.screens, screens = [];
  const main = all.objectAtIndex(0).frame;
  for (let i = 0; i < all.count; i++) {
    const v = all.objectAtIndex(i).visibleFrame;
    screens.push({ x: v.origin.x, y: main.size.height - v.origin.y - v.size.height, w: v.size.width, h: v.size.height });
  }
  const title = $.NSWindow.frameRectForContentRectStyleMask($.NSMakeRect(0, 0, 500, 500), 15).size.height - 500;
  return JSON.stringify({ screens, title });
}`;

export interface OnScreen {
  windows: Array<TidyWindow & { inDock: boolean }>;
  screens: Box[];
  title: number;
}

/** What is asked of the Mac (tests: a stand-in, so that no window moves). */
export interface TidyMac {
  read(ttys: string[], waitMs: number): Promise<OnScreen>;
  /** Gives how many were moved: a window may have been closed meanwhile. */
  move(placed: Placed[]): Promise<number>;
}

export const tidyMac = (run: typeof runProgram = runProgram): TidyMac => ({
  read: async (ttys, waitMs) => {
    const [list, screens] = await Promise.all([run("osascript", ["-e", READ, ...ttys], waitMs), run("osascript", ["-l", "JavaScript", "-e", SCREENS], 10_000)]);
    const windows = list.split("\n").flatMap((line) => {
      const m = /^(\d+) (-?\d+) (-?\d+) (\d+) (\d+) (true|false)$/.exec(line.trim());
      return m ? [{ id: Number(m[1]), x: Number(m[2]), y: Number(m[3]), w: Number(m[4]), h: Number(m[5]), inDock: m[6] === "true" }] : [];
    });
    return { windows, ...(JSON.parse(screens) as { screens: Box[]; title: number }) };
  },
  move: async (placed) => Number.parseInt(await run("osascript", ["-e", MOVE, ...placed.flatMap((p) => [p.id, p.x, p.y].map(String))], 15_000), 10) || 0,
});
