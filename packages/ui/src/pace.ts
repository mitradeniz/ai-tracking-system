/** What is needed of the element whose animations are paced. */
type Animated = Pick<Element, "getAnimations">;

/** Looked for again this often while nothing moves (reduced motion, no chat at work). */
const IDLE_MS = 1000;

/** Frames a second of the rings of chats at work: one grows by 5 points in two seconds. */
export const RING_FPS = 20;
/**
 * Frames a second of the eye's window. Calm, a ring goes less than half a point between two of 30;
 * the rings of a busy eye and the light over the projection are faster.
 */
export const EYE_FPS = { calm: 30, lively: 60 };

export interface Pace {
  /** Everything stays as it is (the window went to the background), and goes on from there. */
  rest(on: boolean): void;
  /** The animations go on by themselves again. */
  end(): void;
}

/**
 * Shows the endless animations under an element so many times a second, not on each refresh of the
 * screen (120 a second on many Macs). Most of what a frame costs is the same however little moves:
 * the eye alone took 27 % of a processor in the graphics process and 14 % in its window, the rings
 * of the chats at work 33 % and 5 %. The style sheet still says what moves and how; each frame is
 * the one that would have shown at that moment. What runs once (opening) is left alone.
 */
export function paceAnimations(root: Animated, fps: number, resting = false): Pace {
  const now = () => performance.now();
  /** Each animation held here, and when it would have begun. */
  let held = new Map<Animation, number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = () => {
    const at = now();
    const next = new Map<Animation, number>();
    for (const a of root.getAnimations({ subtree: true })) {
      let began = held.get(a);
      if (began === undefined) {
        // One that has not begun yet, or that the style sheet pauses, is not ours to move.
        if (a.playState !== "running" || a.currentTime === null || a.effect?.getComputedTiming().iterations !== Infinity) continue;
        began = at - Number(a.currentTime);
        a.pause();
      }
      a.currentTime = at - began;
      next.set(a, began);
    }
    held = next;
    timer = setTimeout(tick, next.size ? Math.max(0, 1000 / fps - (now() - at)) : IDLE_MS);
  };
  if (!resting) tick();
  return {
    rest(on) {
      if (on === resting) return;
      resting = on;
      clearTimeout(timer);
      if (on) return;
      // One whose element went meanwhile has no time any more; the next look leaves it out.
      for (const a of held.keys()) held.set(a, now() - Number(a.currentTime ?? 0));
      tick();
    },
    end() {
      clearTimeout(timer);
      // One whose element is gone is "idle": playing it would bring it back.
      for (const a of held.keys()) if (a.playState === "paused") a.play();
    },
  };
}
