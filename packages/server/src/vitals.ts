/** What this computer can say of how it is doing: its processor, memory and disk. The rest comes from the app. */

import { statfs } from "node:fs/promises";
import { availableMemory } from "node:process";
import { cpus, totalmem } from "node:os";
import type { Room, Vitals } from "@aitrack/core";

interface Times {
  busy: number;
  all: number;
  at: number;
}

function times(): Times {
  let busy = 0;
  let all = 0;
  for (const { times: t } of cpus()) {
    const work = t.user + t.nice + t.sys + t.irq;
    busy += work;
    all += work + t.idle;
  }
  return { busy, all, at: performance.now() };
}

/** So long at least it looks at the processor, to say how busy it is. */
const LOOK_MS = 500;

export class Meter {
  private last?: Times;
  constructor(
    /** A folder on the disk that counts: the one the app keeps its data on. */
    private readonly folder: string,
  ) {}

  /** As it is now; the processor since the last look, or for half a second when there was none or it was just now. */
  async look(): Promise<Pick<Vitals, "cpu" | "cores" | "memory" | "disk">> {
    let from = this.last;
    if (!from || performance.now() - from.at < LOOK_MS) {
      from = times();
      await new Promise((r) => setTimeout(r, LOOK_MS));
    }
    const now = (this.last = times());
    // The counters may start again, after a sleep for one.
    const cpu = now.all > from.all && now.busy >= from.busy ? Math.min(100, Math.round((100 * (now.busy - from.busy)) / (now.all - from.all))) : undefined;
    const total = totalmem();
    // What a program can get: on a Mac almost nothing is "free", as the system keeps files in what nobody uses.
    const free = Math.min(total, availableMemory());
    const disk = await this.disk();
    return { ...(cpu !== undefined && { cpu }), cores: cpus().length, memory: { free, total }, ...(disk && { disk }) };
  }

  private async disk(): Promise<Room | undefined> {
    try {
      const s = await statfs(this.folder);
      return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
    } catch {
      return undefined;
    }
  }
}
