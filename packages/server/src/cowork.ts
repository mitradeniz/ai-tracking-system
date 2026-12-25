/**
 * Setting up that the person's computers work together on a project (docs/cloud/protocol.md, "Before they work
 * together"): first every computer says whether it is ready.
 */

import { coworkBlocks, type CoworkBlock, type ReadyCheck, type ReadyThere } from "@aitrack/core";
import { marksOf, readyFor, type Readiness } from "./ready.ts";

/** The person's other computers, as the node reaches them. */
export interface Others {
  readyThere(key: string, repos: string[]): Promise<{ others: ReadyThere[]; offline?: true }>;
}

export type CheckedComputers = ReadyCheck & { blocks: CoworkBlock[] };

export class CoworkSetup {
  constructor(
    private readonly readiness: Pick<Readiness, "look">,
    private readonly others: () => Others | null,
  ) {}

  /** Looks at this computer, and then asks all others at the same time: they are told which repository it is about. */
  async check(key: string): Promise<CheckedComputers> {
    const look = await this.readiness.look(key);
    const repos = marksOf(look);
    const there = (await this.others()?.readyThere(key, repos)) ?? { others: [], offline: true as const };
    const check: ReadyCheck = { at: new Date().toISOString(), here: readyFor(look, repos), ...there };
    return { ...check, blocks: coworkBlocks(check) };
  }
}
