/**
 * One process at a time changes a file that the app and `aitrack cloud …` both write. Who has it stands in
 * "<file>.lock", which only one can make. Node has no lock that ends with its process, so one that a process
 * left behind (it crashed, the power went) is taken away by the next one that needs it.
 */

import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rm, stat } from "node:fs/promises";
import { uptime } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

/** How long to wait for another process, in ms. A change takes some 50. */
export const LOCK = { patience: 10_000 };

/** The locks this process has now: one with its own number that is not among them is from an earlier process. */
const held = new Set<string>();

const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";

/** What a lock says: whose it is. Null: there is none any more. */
async function read(lock: string): Promise<{ text: string; pid: number; madeAt: number } | null> {
  try {
    const [text, s] = await Promise.all([readFile(lock, "utf8"), stat(lock)]);
    return { text, pid: Number(/^(\d+) /.exec(text)?.[1] ?? 0), madeAt: s.mtimeMs };
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

function runs(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // Another user's process runs too.
    return (e as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

/** Whether nobody has it any more. Never because of its age alone: a computer that slept wakes up with whoever has it. */
function left(l: { text: string; pid: number; madeAt: number }): boolean {
  if (l.madeAt < Date.now() - uptime() * 1000 - 1000) return true;
  if (!l.pid) return false;
  return l.pid === process.pid ? !held.has(l.text) : !runs(l.pid);
}

/** Does "work" while no other process has the lock of this file; an error when it does not get free. */
export async function locked<T>(file: string, work: () => Promise<T>): Promise<T> {
  const lock = `${file}.lock`;
  const mine = `${process.pid} ${randomUUID()}\n`;
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const began = performance.now();
  held.add(mine);
  try {
    for (;;) {
      try {
        const fh = await open(lock, "wx", 0o600);
        try {
          await fh.writeFile(mine);
        } catch (e) {
          await rm(lock, { force: true });
          throw e;
        } finally {
          await fh.close();
        }
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      }
      const other = await read(lock);
      if (!other) continue;
      const waited = performance.now() - began;
      // Without a number: whoever made it is about to write it, or never will.
      if (left(other) || (!other.pid && waited > LOCK.patience / 2)) {
        // One at a time here too, and looked at again: else the second would take away the lock the first one just got.
        await locked(lock, async () => {
          if ((await read(lock))?.text === other.text) await rm(lock, { force: true });
        });
        continue;
      }
      if (waited > LOCK.patience) throw new Error(`${file} is in use by another program${other.pid ? ` (process ${other.pid})` : ""} and does not get free. Quit the app and open it again; if that does not help, delete ${lock}`);
      await sleep(5 + Math.random() * 20);
    }
    try {
      return await work();
    } finally {
      if ((await read(lock).catch(() => null))?.text === mine) await rm(lock, { force: true });
    }
  } finally {
    held.delete(mine);
  }
}
