/** What the app knows of the other computers while they work together on a project (docs/cloud/protocol.md, "Working together"). */

import type { InTheWay, Place, PlaceWhy, TogetherWait } from "@aitrack/core";
import type { Wish } from "../cloud/offers.ts";
import { HttpError } from "../manager.ts";

/** The computers that share a project's tasks, as the node knows them. */
export interface ComputersOf {
  /** This one first, then those that are not known to be off. */
  places: Place[];
  /** Tasks that were sent and are not known to be anywhere yet. */
  under: Array<{ task: string; computer: string }>;
  off(computer: string): boolean;
  /** Whether a computer may be asked for a task now. */
  may(wish: Wish, computer: string): boolean;
  /** Looks how busy this computer is, when that was not done just now. */
  look(): Promise<void>;
}

/** What the person sees of it: why the tasks are where they are, and what ready ones wait for. */
export interface TogetherState {
  places: Record<string, { why: PlaceWhy; computer?: string }>;
  waits: Record<string, TogetherWait>;
}

/** A task does not begin by itself now: this computer is at its limit, or a task is in its way. No fault of its chat. */
export class NotNow extends HttpError {
  constructor(
    task: string,
    readonly way?: InTheWay,
  ) {
    super(
      409,
      way
        ? `${task} waits for ${way.task}: ${way.path === undefined ? "one of them names no paths, so they do not run on two computers at once" : `both change ${way.path}`}.`
        : `${task} waits: this computer is at its limit now (its processor or its memory).`,
    );
  }
}
