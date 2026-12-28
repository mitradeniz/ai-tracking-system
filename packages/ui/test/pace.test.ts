import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { paceAnimations } from "../src/pace.ts";

/** An animation as the browser has it: runs by the clock until it is paused, and counts the frames it is given. */
function animation(options: { begun?: number; iterations?: number; state?: AnimationPlayState } = {}) {
  let paused: number | null = null;
  let from = performance.now() - (options.begun ?? 0);
  const a = {
    frames: 0,
    playState: options.state ?? ("running" as AnimationPlayState),
    effect: { getComputedTiming: () => ({ iterations: options.iterations ?? Infinity }) },
    get currentTime() {
      return paused ?? performance.now() - from;
    },
    set currentTime(at: number) {
      if (paused === null) throw new Error("moved while it runs by itself");
      paused = at;
      a.frames += 1;
    },
    pause() {
      paused = performance.now() - from;
      a.playState = "paused";
    },
    play() {
      from = performance.now() - (paused ?? 0);
      paused = null;
      a.playState = "running";
    },
  };
  return a;
}
type Pretend = ReturnType<typeof animation>;
const under = (list: () => Pretend[]) => ({ getAnimations: () => list() as unknown as Animation[] });

describe("the pace of the eye's window", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] }));
  afterEach(() => void vi.useRealTimers());

  it("shows so many frames a second, each the one of its moment, and lets go in place", () => {
    for (const fps of [30, 60]) {
      const ring = animation({ begun: 700 });
      const { end } = paceAnimations(under(() => [ring]), fps);
      vi.advanceTimersByTime(2000);
      expect(ring.frames / 2).toBeGreaterThan(fps * 0.9);
      expect(ring.frames / 2).toBeLessThan(fps * 1.1);
      expect(Math.abs(ring.currentTime - 2700)).toBeLessThanOrEqual(1000 / fps + 1);
      end();
      const { frames, currentTime } = ring;
      vi.advanceTimersByTime(500);
      expect([ring.playState, ring.frames, ring.currentTime]).toEqual(["running", frames, currentTime + 500]);
    }
  });

  it("leaves alone what runs once and what the style sheet pauses, and takes what comes later", () => {
    const opening = animation({ iterations: 1 });
    const resting = animation({ state: "paused" });
    const list = [animation(), opening, resting];
    const { end } = paceAnimations(under(() => list), 30);
    vi.advanceTimersByTime(100);
    const later = animation();
    list.push(later);
    vi.advanceTimersByTime(1000);
    expect([opening.playState, opening.frames, resting.frames]).toEqual(["running", 0, 0]);
    expect(later.frames).toBeGreaterThan(25);
    end();
  });

  it("stands still while its window is in the background, and goes on from there", () => {
    const ring = animation({ begun: 300 });
    const look = vi.fn(() => [ring]);
    const pace = paceAnimations(under(look), 20, true);
    vi.advanceTimersByTime(3000);
    expect([look.mock.calls.length, ring.playState]).toEqual([0, "running"]);
    pace.rest(false);
    vi.advanceTimersByTime(1000);
    pace.rest(true);
    const { frames, currentTime } = ring;
    const looks = look.mock.calls.length;
    vi.advanceTimersByTime(60_000);
    expect([ring.frames, ring.currentTime, look.mock.calls.length]).toEqual([frames, currentTime, looks]);
    pace.rest(false);
    vi.advanceTimersByTime(1000);
    expect(ring.frames).toBeGreaterThan(frames + 17);
    expect(Math.abs(ring.currentTime - currentTime - 1000)).toBeLessThanOrEqual(51);
  });

  it("hardly looks while nothing moves, and does not bring back what is gone", () => {
    const ring = animation();
    let list: Pretend[] = [];
    const look = vi.fn(() => list);
    const { end } = paceAnimations(under(look), 60);
    vi.advanceTimersByTime(5000);
    expect(look.mock.calls.length).toBeLessThan(8);
    list = [ring];
    vi.advanceTimersByTime(1100);
    expect(ring.frames).toBeGreaterThan(0);
    ring.playState = "idle";
    end();
    expect(ring.playState).toBe("idle");
  });
});

describe("a window in the background", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  /** Starts the page as a window does, with nothing drawn in it. */
  async function page(search: string, desktop: boolean) {
    for (const part of ["App", "Eye", "Mini"]) vi.doMock(`../src/${part}.tsx`, () => ({ App: null, EyeApp: null, MiniApp: null }));
    const marks = new Set<string>();
    let active: ((on: boolean) => void) | undefined;
    let focused = true;
    const listeners: Record<string, () => void> = {};
    const looks = vi.fn(() => []);
    const listen = (name: string, f: () => void) => void (listeners[name] = f);
    const root = { dataset: {}, style: { setProperty: () => undefined }, getAnimations: looks, setAttribute: () => undefined, toggleAttribute: (name: string, on: boolean) => (on ? marks.add(name) : marks.delete(name), on) };
    vi.stubGlobal("document", { documentElement: root, hidden: false, hasFocus: () => focused, addEventListener: listen, getElementById: () => null });
    vi.stubGlobal("window", { location: { search, hash: "" }, addEventListener: listen, matchMedia: () => ({ matches: false, addEventListener: () => undefined }), ...(desktop && { aitrackDesktop: { isDesktop: true, onActive: (f: typeof active) => void (active = f) } }) });
    vi.stubGlobal("location", { search, hash: "" });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined });
    vi.resetModules();
    await import("../src/main.tsx");
    const front = (on: boolean) => {
      focused = on;
      if (active) active(on);
      else listeners[on ? "focus" : "blur"]!();
    };
    return { front, inactive: () => marks.has("data-inactive"), looks };
  }

  it("is marked as such in the app and in a browser, whichever page it shows", async () => {
    for (const desktop of [true, false]) {
      for (const search of ["", "?mini=1", "?eye=1"]) {
        const { front, inactive } = await page(search, desktop);
        front(false);
        expect([desktop, search, inactive()]).toEqual([desktop, search, true]);
        front(true);
        expect([desktop, search, inactive()]).toEqual([desktop, search, false]);
        front(false);
      }
    }
  });

  it("paces the rings only in the app's own windows, and only in front", async () => {
    const own = await page("", true);
    own.front(false);
    const before = own.looks.mock.calls.length;
    own.front(true);
    expect(own.looks.mock.calls.length).toBe(before + 1);
    own.front(false);
    for (const [search, desktop] of [["?eye=1", true], ["", false]] as const) {
      const other = await page(search, desktop);
      other.front(false);
      other.front(true);
      expect(other.looks).not.toHaveBeenCalled();
    }
  });
});
