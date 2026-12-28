/**
 * A computer that manages projects first gets one back from a backup (docs/cloud/protocol.md, "Back from a backup"). It
 * asks the one that has the project once it knows what happened meanwhile, with a signed command; that one lets go when
 * nothing that only the managing computer does is under way. The hub has no part in it but the lease: it does not know
 * whom a computer trusts, nor what the person set on it.
 *
 * Two backups never ask each other, one that manages first gives nothing away, and a project goes back at most once in
 * a while. So it does not go to and fro.
 *
 * A computer where the manager and automatic dispatch of a project are off gives it like a backup, whatever the person
 * set, and does not ask: it would hold the project and do nothing with it, while the one that works on it waits (node.ts, "roleIn").
 */

import { performance } from "node:perf_hooks";
import type { CommandOutcome } from "./node.ts";
import { Refusal } from "./tasks.ts";
import type { LeadRole } from "./lead.ts";

export interface Hands {
  /** How this computer takes part in a project: as the person set it, and as a backup where it would do nothing by itself. */
  role(project: string): LeadRole;
  /** The trusted computer that manages a project, when it is another one. */
  holder(project: string): string | undefined;
  /** This computer knows all that the others did, and the newest plan. */
  ready(project: string): boolean;
  /** Asks that computer; null when no answer came. */
  ask(to: string, project: string): Promise<CommandOutcome | null>;
  /** Looks who manages the projects: one may be free now. */
  look(): Promise<void>;
  /** This computer has the project by the hub's word. */
  holds(project: string): boolean;
  /** Nothing is under way in it that only the managing computer does. */
  quiet(project: string): boolean;
  /** Starts nothing more in it, tells the hub all that happened here, and lets it go. Whether it did. */
  give(project: string): Promise<boolean>;
}

export class Handover {
  /**
   * How long this computer is connected before it asks; how long until it asks again, and until it asks one again that
   * does not do this; how long a wish counts that could not be met at once; how long a project stays after it was given.
   */
  readonly times = { steady: 30_000, again: 30_000, refused: 3_600_000, wish: 90_000, stays: 600_000 };
  private since = performance.now();
  /** By project: whom it asked last, and until when it asks that one no more. */
  private readonly asked = new Map<string, { of: string; until: number; never: boolean }>();
  private readonly asking = new Set<string>();
  /** By project: until when another computer wants it. */
  private readonly wished = new Map<string, number>();
  private readonly given = new Map<string, number>();
  private readonly giving = new Set<string>();

  constructor(
    private readonly hands: Hands,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.since = this.now();
  }

  /** The connection is new: one that comes and goes gets nothing until it stays. */
  connected(): void {
    this.since = this.now();
  }

  /** Asks for the projects that a backup may have. Called now and then. */
  async want(projects: string[]): Promise<void> {
    if (this.now() - this.since < this.times.steady) return;
    await Promise.all(projects.filter((p) => this.hands.role(p) === "first").map((p) => this.wantOne(p)));
  }

  private async wantOne(project: string): Promise<void> {
    const of = this.hands.holder(project);
    if (!of) return void this.asked.delete(project);
    const last = this.asked.get(project);
    if (this.asking.has(project) || (last?.of === of && this.now() < last.until) || !this.hands.ready(project)) return;
    this.asking.add(project);
    try {
      const r = await this.hands.ask(of, project).catch(() => null);
      // A version from before this, one that manages first itself, or one whose policy leaves this out.
      const never = r?.ok === false && (r.code === "refused" || r.code === "invalid");
      this.asked.set(project, { of, never, until: this.now() + (never ? this.times.refused : this.times.again) });
      if (r?.ok) await this.hands.look();
    } finally {
      this.asking.delete(project);
    }
  }

  /** The computer that manages a project has said that it goes on doing so: it is not asked again for a while. */
  keeps(project: string): boolean {
    const last = this.asked.get(project);
    return last !== undefined && last.never && last.of === this.hands.holder(project);
  }

  /** Another computer of the person asks for a project. What it is told; a Refusal when it does not get it now. */
  async wanted(project: string): Promise<string> {
    if (this.hands.role(project) !== "backup") throw new Refusal("refused", "this computer is no backup");
    if (!this.hands.holds(project)) throw new Refusal("elsewhere", "this computer does not manage the project now");
    if (this.now() - (this.given.get(project) ?? -Infinity) < this.times.stays) throw new Refusal("busy", "the project changed hands a moment ago: it stays here for a while");
    this.wished.set(project, this.now() + this.times.wish);
    if (await this.settle(project)) return "given";
    throw new Refusal("busy", "something is under way: the project is given when it is over");
  }

  /** Lets a project go that another computer wants, if it can be now and this one is still one that gives. Called whenever something may be over. */
  async settle(project: string): Promise<boolean> {
    if (this.now() >= (this.wished.get(project) ?? -Infinity) || this.giving.has(project) || this.hands.role(project) !== "backup" || !this.hands.holds(project) || !this.hands.quiet(project)) return false;
    this.giving.add(project);
    try {
      if (!(await this.hands.give(project))) return false;
      this.wished.delete(project);
      this.given.set(project, this.now());
      return true;
    } finally {
      this.giving.delete(project);
    }
  }
}
