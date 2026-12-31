import { runProgram } from "./terminal.ts";

/**
 * Puts the chats' Terminal windows in order: those of one project stand together, one behind the other, the one whose
 * task began last in front, and each project has its own place on the screen. Where they go is worked out here ("tidy"
 * and "reorder", no AppleScript in them); below that is what asks Terminal and macOS.
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TidyWindow extends Box {
  id: number;
  project: string;
  /** When the task it works on now began (ms). */
  since: number;
  /** On the desktop that is seen now, not on another one. */
  shown: boolean;
}

export interface Placed {
  id: number;
  x: number;
  y: number;
}

/** Where a project stands: the screen, and its number there (0 upper left, 1 upper right, 2 and 3 below them, and so on). */
export interface Place {
  screen: number;
  slot: number;
}

/** How much of a title bar has to be free, from side to side: enough to read its start and to click it. */
const FREE = 160;
/** How far each window stands to the right of the one behind it. Less when there are many. */
const ASIDE = [24, 12, 6, 2, 0];

const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** The screen a window is on: the one that shows most of it, else the nearest. */
function screenOf(w: Box, screens: Box[]): number {
  const shown = screens.map((s) => overlap(w, s));
  const most = Math.max(...shown);
  if (most > 0) return shown.indexOf(most);
  const far = screens.map((s) => Math.hypot(w.x + w.w / 2 - (s.x + s.w / 2), w.y + w.h / 2 - (s.y + s.h / 2)));
  return far.indexOf(Math.min(...far));
}

/** The windows of one project that stand in one row, the oldest first; "at": how far down the column (0 top, 1 bottom). */
interface Row {
  windows: TidyWindow[];
  at: number;
}

/**
 * How far down each window of a column stands, or null when it is not high enough for them. Each is a step lower than
 * the one behind it, so that every title bar is free, and a project's first is two steps below the project above it.
 */
function heights(column: Row[], area: Box, step: number): number[] | null {
  const all = column.flatMap((r) => r.windows);
  const top: number[] = [];
  column.forEach((r, n) => r.windows.forEach((_, k) => top.push(!top.length ? 0 : top.at(-1)! + (n && !k ? 2 : 1) * step)));
  const low = all.map((w) => area.h - w.h);
  for (let i = low.length - 2; i >= 0; i--) low[i] = Math.min(low[i]!, low[i + 1]! - (top[i + 1]! - top[i]!));
  if (low.some((l, i) => l < top[i]!)) return null;
  let first = 0;
  return column.flatMap(({ windows, at }) => {
    const y = Math.floor(top[first]! + at * (low[first]! - top[first]!));
    first += windows.length;
    return windows.map((_, k) => y + k * step);
  });
}

/** Puts the columns side by side, or gives null when the screen is too narrow or too low. The windows furthest back come first. */
function columns(list: Row[][], area: Box, step: number): Placed[] | null {
  const rows = list.flat();
  const wide = area.w - Math.max(...rows.flatMap((r) => r.windows.map((w) => w.w)));
  const longest = Math.max(...rows.map((r) => r.windows.length)) - 1;
  // A column covers what is behind it: the one to its left has to look out far enough.
  const apart = (aside: number) => (list.length > 1 ? (wide - aside * longest) / (list.length - 1) : 0);
  const aside = ASIDE.find((a) => (list.length > 1 ? apart(a) >= FREE + a * longest : wide >= a * longest));
  if (aside === undefined) return null;
  const out: Placed[] = [];
  for (const [c, column] of list.entries()) {
    const down = heights(column, area, step);
    if (!down) return null;
    let i = 0;
    for (const { windows } of column) {
      windows.forEach((w, k) => out.push({ id: w.id, x: Math.round(area.x + c * apart(aside) + k * aside), y: Math.floor(area.y + down[i++]!) }));
    }
  }
  return out;
}

/** Fills one column after the other, project by project; only a project that is too long for a column goes on in the next. */
function flow(projects: TidyWindow[][], area: Box, step: number): Row[][] {
  const list: Row[][] = [];
  const fits = (rows: TidyWindow[][]) => heights(rows.map((windows) => ({ windows, at: 0 })), area, step) !== null;
  let column: TidyWindow[][] = [];
  const end = () => {
    if (column.length) list.push(column.map((windows, i) => ({ windows, at: i / Math.max(1, column.length - 1) })));
    column = [];
  };
  for (const windows of projects) {
    if (!fits([...column, windows])) end();
    let rest = windows;
    while (!fits([rest])) {
      let n = rest.length - 1;
      while (n > 1 && !fits([rest.slice(0, n)])) n -= 1;
      column = [rest.slice(0, n)];
      end();
      rest = rest.slice(n);
    }
    column.push(rest);
  }
  end();
  return list;
}

/** One desktop of one screen: up to four projects at its corners, more of them between those at the sides. */
function arrange(projects: Array<{ slot: number; windows: TidyWindow[] }>, area: Box, title: number): Placed[] {
  const step = title + 2;
  const last = Math.floor(Math.max(...projects.map((p) => p.slot)) / 2);
  const sides = [0, 1].map((side) => projects.filter((p) => p.slot % 2 === side).map(({ slot, windows }) => ({ windows, at: Math.floor(slot / 2) / Math.max(1, last) })));
  const corners = columns(sides.map((s) => (s.length ? s : [{ windows: [], at: 0 }])), area, step);
  if (corners) return corners;
  // Too many for that, or the screen is small: as many columns as it takes, and closer than a title bar is high at last.
  for (let down = step; down > 0; down--) {
    const placed = columns(flow(projects.map((p) => p.windows), area, down), area, down);
    if (placed) return placed;
  }
  return columns([[{ windows: projects.flatMap((p) => p.windows), at: 0 }]], area, 0)!;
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

/**
 * Where each window goes, those furthest back first (in points from the upper left of the main screen; "screens": the part
 * of each that the menu bar and the Dock leave free). Sizes stay. A project keeps the place it had ("before"); one that had
 * none takes the first free one, in the order of "projects". All its windows go to one screen. Left out, so they stay where
 * they are: windows about as high as the screen or wider than it, as a full screen one is. Windows of other desktops
 * are arranged by themselves, as they do not cover these.
 */
export function tidy(windows: TidyWindow[], screens: Box[], title: number, projects: string[], before: ReadonlyMap<string, Place> = new Map()): { placed: Placed[]; places: Map<string, Place> } {
  const places = new Map<string, Place>();
  // Terminal makes a window as high as whole lines are: one that fills the screen can be a little lower than it.
  const fits = (w: Box, s: Box) => w.w <= s.w && w.h + title <= s.h;
  const free = screens.length ? windows.filter((w) => fits(w, screens[screenOf(w, screens)]!)) : [];
  const of = (project: string) => free.filter((w) => w.project === project);
  const there = [...new Set([...projects, ...free.map((w) => w.project)])].filter((p) => of(p).length);
  const screen = new Map<string, number>();
  for (const p of there) {
    const on = of(p).map((w) => screenOf(w, screens));
    const count = screens.map((_, n) => on.filter((o) => o === n).length);
    const was = before.get(p)?.screen;
    screen.set(p, was !== undefined && count[was] ? was : count.indexOf(Math.max(...count)));
  }
  const stays = (p: string) => before.get(p)?.screen === screen.get(p);
  for (const p of there.filter(stays)) places.set(p, before.get(p)!);
  for (const p of there.filter((q) => !stays(q))) {
    const taken = [...places.values()].filter((q) => q.screen === screen.get(p)).map((q) => q.slot);
    let slot = 0;
    while (taken.includes(slot)) slot += 1;
    places.set(p, { screen: screen.get(p)!, slot });
  }
  const placed = screens.flatMap((area, n) =>
    [false, true].flatMap((shown) => {
      const here = there
        .filter((p) => screen.get(p) === n)
        .map((p) => ({ slot: places.get(p)!.slot, windows: of(p).filter((w) => w.shown === shown && fits(w, area)).sort((a, b) => a.since - b.since || a.id - b.id) }))
        .filter((p) => p.windows.length)
        .sort((a, b) => a.slot - b.slot);
      return here.length ? arrange(here, area, title) : [];
    }),
  );
  return { placed, places };
}

/**
 * The steps that bring windows into an order (front first). "at": the places they have now in the order of all of
 * Terminal's windows. They change places among themselves only: every other window keeps its place in that order.
 */
export function reorder(order: number[], at: ReadonlyMap<number, number>): Array<{ id: number; to: number }> {
  const spots = order.map((id) => at.get(id)!).sort((a, b) => a - b);
  if (!spots.length) return [];
  const [first, last] = [spots[0]!, spots.at(-1)!];
  const row = <T>(value: (n: number) => T) => Array.from({ length: last - first + 1 }, (_, i) => value(first + i));
  const now = row((n) => order.find((id) => at.get(id) === n));
  const goal = row((n) => (spots.includes(n) ? order[spots.indexOf(n)] : undefined));
  const steps: Array<{ id: number; to: number }> = [];
  const move = (id: number, to: number) => {
    now.splice(now.indexOf(id), 1);
    now.splice(to, 0, id);
    steps.push({ id, to: first + to });
  };
  for (let i = 0; i < goal.length; ) {
    if (now[i] === goal[i]) i += 1;
    // Another's place: ours that stands there goes behind all of them, and gets its place later.
    else if (goal[i] === undefined) move(now[i]!, goal.length - 1);
    else move(goal[i]!, i);
  }
  return steps;
}

// ---- asking Terminal and macOS -----------------------------------------------------------------

/**
 * The windows with a tab on one of the terminals (ttys) given in which a program runs: the place in the order of
 * Terminal's windows (1 is in front), id, place, size, whether it is in the Dock, and those ttys. macOS gives a terminal's
 * name out again, so an ended window may carry it too: not that one.
 */
const READ = `on run argv
  if application "Terminal" is not running then return ""
  set found to ""
  with timeout of 5 seconds
    tell application "Terminal"
      set n to 0
      repeat with w in windows
        set n to n + 1
        try
          set own to ""
          repeat with b in tabs of w
            if argv contains (tty of b) and busy of b then set own to own & " " & (tty of b)
          end repeat
          if own is not "" then
            set {x1, y1, x2, y2} to bounds of w
            set found to found & n & " " & (id of w) & " " & x1 & " " & y1 & " " & (x2 - x1) & " " & (y2 - y1) & " " & (miniaturized of w) & own & linefeed
          end if
        end try
      end repeat
    end tell
  end timeout
  return found
end run`;

/**
 * Sets only the places, and after "order" the places in the order of Terminal's windows: sizes stay, and Terminal does not
 * come to the front. While the person is in Terminal the order is left alone: a window that comes first there would take
 * what they type.
 */
const MOVE = `on run argv
  if application "Terminal" is not running then return "0"
  set moved to 0
  with timeout of 5 seconds
    tell application "Terminal"
      set i to 1
      repeat while item i of argv is not "order"
        try
          set position of window id ((item i of argv) as integer) to {(item (i + 1) of argv) as integer, (item (i + 2) of argv) as integer}
          set moved to moved + 1
        end try
        set i to i + 3
      end repeat
      repeat with k from (i + 1) to (count of argv) by 2
        if frontmost then exit repeat
        try
          set index of window id ((item k of argv) as integer) to ((item (k + 1) of argv) as integer)
        end try
      end repeat
    end tell
  end timeout
  return moved as text
end run`;

/**
 * The free part of each screen, counted from the upper left of the main one as Terminal does, how high a title bar is, and
 * the windows (their ids) on the desktops that are seen now. Only their numbers are read, which macOS asks nothing for.
 */
const SCREENS = `function run() {
  ObjC.import("AppKit");
  ObjC.import("CoreGraphics");
  const all = $.NSScreen.screens, screens = [];
  const main = all.objectAtIndex(0).frame;
  for (let i = 0; i < all.count; i++) {
    const v = all.objectAtIndex(i).visibleFrame;
    screens.push({ x: v.origin.x, y: main.size.height - v.origin.y - v.size.height, w: v.size.width, h: v.size.height });
  }
  const title = $.NSWindow.frameRectForContentRectStyleMask($.NSMakeRect(0, 0, 500, 500), 15).size.height - 500;
  const seen = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0)));
  return JSON.stringify({ screens, title, shown: seen.map((w) => w.kCGWindowNumber) });
}`;

/** A window as Terminal and macOS tell of it. */
export interface MacWindow extends Box {
  id: number;
  /** Its place in the order of Terminal's windows: 1 is in front. Known for the desktop that is seen only. */
  at: number;
  inDock: boolean;
  shown: boolean;
  ttys: string[];
}

export interface OnScreen {
  windows: MacWindow[];
  screens: Box[];
  title: number;
}

/** What is asked of the Mac (tests: a stand-in, so that no window moves). */
export interface TidyMac {
  read(ttys: string[], waitMs: number): Promise<OnScreen>;
  /** Gives how many were moved: a window may have been closed meanwhile. */
  move(placed: Placed[], order: ReturnType<typeof reorder>): Promise<number>;
}

export const tidyMac = (run: typeof runProgram = runProgram): TidyMac => ({
  read: async (ttys, waitMs) => {
    const [list, mac] = await Promise.all([run("osascript", ["-e", READ, ...ttys], waitMs), run("osascript", ["-l", "JavaScript", "-e", SCREENS], 10_000)]);
    const { screens, title, shown } = JSON.parse(mac) as { screens: Box[]; title: number; shown: number[] };
    const windows = list.split("\n").flatMap((line) => {
      const m = /^(\d+) (\d+) (-?\d+) (-?\d+) (\d+) (\d+) (true|false)((?: \S+)+)$/.exec(line.trim());
      if (!m) return [];
      const [at, id, x, y, w, h] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number];
      return [{ at, id, x, y, w, h, inDock: m[7] === "true", shown: shown.includes(id), ttys: m[8]!.trim().split(" ") }];
    });
    return { windows, screens, title };
  },
  move: async (placed, order) => {
    const args = [...placed.flatMap((p) => [p.id, p.x, p.y]), "order", ...order.flatMap((o) => [o.id, o.to])].map(String);
    return Number.parseInt(await run("osascript", ["-e", MOVE, ...args], 15_000), 10) || 0;
  },
});
