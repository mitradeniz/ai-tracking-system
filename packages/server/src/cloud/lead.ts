/**
 * One computer at a time manages a project (the manager and automatic dispatch): the one that holds
 * the project's lead lease on the hub. It renews the lease every 10 seconds; when it stops, another
 * computer that has the project takes over after 30.
 *
 * The hub is not needed by a computer that is alone with a project: a hub that is down does not stop
 * its manager. Where another computer wants the same project, only the lease decides: without it
 * nothing new is started, because two managers would do the same work twice. The lease alone does not
 * see to that: it lasts for some seconds after the connection is lost. So a new task also begins only
 * once the hub has it that it does (node.ts, "tellsFirst").
 */

import { readJson, writeSecretJson } from "./trust.ts";

export type LeadRole = "first" | "backup" | "never";

export interface LeadState {
  /** This computer manages the project now. */
  here: boolean;
  /** The device that does, when it is another one. */
  holder?: string;
  /** Not known yet (just started), or the hub cannot be reached while another computer wants it. */
  waiting?: boolean;
}

interface Lease {
  holder?: string;
  until?: number;
  epoch: number;
  /** Other devices that asked for it in the last minute. */
  seekers?: string[];
}

interface Caller {
  call<T>(method: string, p: string, body?: unknown): Promise<T>;
}

export const LEASE_MS = 30_000;
export const RENEW_MS = 10_000;
/** A backup computer lets the others go first this long after the lease is free. */
const BACKUP_WAIT_MS = 20_000;
/** It stops leading this long before the hub gives the lease to another. */
const MARGIN_MS = 5_000;
/** How long another computer counts as wanting the project after it was seen. */
const RIVAL_MS = 24 * 3_600_000;
/** At the start, how long to wait for the hub's answer before a computer counts as alone. */
const SETTLE_MS = 10_000;

interface Saved {
  rivals?: Record<string, number>;
  role?: LeadRole;
}

export const LEAD_ROLES: readonly LeadRole[] = ["first", "backup", "never"];

/** The role this computer had last, for when its settings cannot be read. */
export async function lastRole(file: string): Promise<LeadRole | undefined> {
  const { role } = (await readJson<Saved | null>(file, null)) ?? {};
  return LEAD_ROLES.find((r) => r === role);
}

interface Clock {
  wall(): number;
  /** Never goes back; may stand still while the computer sleeps, so the wall clock counts as well. */
  steady(): number;
}

interface Held {
  wall: number;
  steady: number;
}

export class Lead {
  private held = new Map<string, Held>();
  private holder = new Map<string, string>();
  private freeSince = new Map<string, number>();
  /** Let go for another computer that asked, and nobody has it yet. */
  private readonly gave = new Set<string>();
  /** When another computer was last seen wanting a project. */
  private rivals = new Map<string, number>();
  private asked = new Set<string>();
  private was = new Map<string, boolean>();
  /** What is said to the hub about the leases: one thing after the other, so that none is taken again while it is let go. */
  private turn: Promise<unknown> = Promise.resolve();
  private readonly began: number;

  constructor(
    private readonly client: Caller,
    private readonly me: string,
    private readonly file: string,
    private readonly role: () => LeadRole,
    private readonly changed: (project: string) => void,
    private readonly clock: Clock = { wall: () => Date.now(), steady: () => performance.now() },
    /** Whether it lets a project go when another computer asks for it. */
    private readonly gives: (project: string) => boolean = () => role() === "backup",
  ) {
    this.began = clock.steady();
  }

  async load(): Promise<this> {
    const saved = await readJson<Saved | null>(this.file, null);
    this.rivals = new Map(Object.entries(saved?.rivals ?? {}).filter(([, at]) => typeof at === "number"));
    if (saved?.role !== this.role()) await this.save();
    return this;
  }

  private async save(): Promise<void> {
    await writeSecretJson(this.file, { role: this.role(), rivals: Object.fromEntries(this.rivals) }).catch(() => undefined);
  }

  private rival(project: string): boolean {
    return this.clock.wall() - (this.rivals.get(project) ?? -Infinity) < RIVAL_MS;
  }

  /** Another computer has wanted the project at some time: it may take it over, however long it was off. */
  shared(project: string): boolean {
    return this.rivals.has(project);
  }

  private async sawRival(project: string): Promise<void> {
    const before = this.rivals.get(project);
    const now = this.clock.wall();
    this.rivals.set(project, now);
    if (before === undefined || now - before > 3_600_000) await this.save();
  }

  state(project: string): LeadState {
    if (this.role() === "never") return { here: false, ...(this.holder.has(project) && { holder: this.holder.get(project)! }) };
    if (this.holds(project)) return { here: true };
    const holder = this.holder.get(project);
    if (holder) return { here: false, holder };
    if (!this.asked.has(project) && this.clock.steady() - this.began < SETTLE_MS) return { here: false, waiting: true };
    return this.rival(project) ? { here: false, waiting: true } : { here: true };
  }

  leads(project: string): boolean {
    return this.state(project).here;
  }

  /** The hub gave it to this computer, and it has not run out. */
  holds(project: string): boolean {
    const h = this.held.get(project);
    return h !== undefined && this.clock.wall() < h.wall && this.clock.steady() < h.steady;
  }

  /** Renews, takes or leaves the lease of each project. Called every RENEW_MS, and when a lease changes. */
  async tick(projects: string[]): Promise<void> {
    for (const project of projects) {
      // It may have run out unseen (the computer slept): then it is new when it comes back, and whoever goes by it is told.
      if (this.was.get(project)) this.tell(project);
      await this.inTurn(() => this.look(project)).catch(() => undefined);
      this.tell(project);
    }
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.turn.then(work);
    this.turn = next.catch(() => undefined);
    return next;
  }

  private tell(project: string): void {
    const now = this.leads(project);
    if (this.was.get(project) === now) return;
    this.was.set(project, now);
    this.changed(project);
  }

  private async look(project: string): Promise<void> {
    const set = this.role();
    // What it let go for another computer it takes back like a backup: not before that one had its time.
    const role = set === "first" && this.gave.has(project) ? "backup" : set;
    const url = `v1/projects/${project}/leases/lead`;
    if (role === "never" || (role === "backup" && !this.held.has(project))) {
      // "seek": the one that has it learns that another computer would take over.
      const l = await this.client.call<Lease>("GET", role === "backup" ? `${url}?seek=1` : url);
      // Another one that waits for it too: neither goes on as if it were alone.
      if (l.seekers?.some((k) => k !== this.me)) await this.sawRival(project);
      this.asked.add(project);
      if (l.holder && l.holder !== this.me) {
        this.holder.set(project, l.holder);
        this.freeSince.delete(project);
        this.gave.delete(project);
        await this.sawRival(project);
        return;
      }
      this.holder.delete(project);
      if (role === "never") {
        if (l.holder === this.me) await this.client.call("DELETE", url);
        this.held.delete(project);
        return;
      }
      const since = this.freeSince.get(project) ?? this.clock.steady();
      this.freeSince.set(project, since);
      // Its own lease from before a restart is taken back at once.
      if (l.holder !== this.me && this.clock.steady() - since < BACKUP_WAIT_MS) return;
    }
    // From before the request: the hub counts from when it got it, which is later.
    const wall = this.clock.wall();
    const steady = this.clock.steady();
    try {
      const l = await this.client.call<Lease>("POST", url, { ttlMs: LEASE_MS });
      this.asked.add(project);
      this.held.set(project, { wall: wall + LEASE_MS - MARGIN_MS, steady: steady + LEASE_MS - MARGIN_MS });
      this.holder.delete(project);
      this.freeSince.delete(project);
      this.gave.delete(project);
      if (l.seekers?.some((k) => k !== this.me)) await this.sawRival(project);
    } catch (e) {
      const status = (e as { status?: unknown }).status;
      if (status !== 409) throw e;
      this.held.delete(project);
      // Known before anything is waited for: until the hub says who has it, this computer is not alone.
      await this.sawRival(project);
      this.asked.add(project);
      const l = await this.client.call<Lease>("GET", url);
      if (l.holder && l.holder !== this.me) this.holder.set(project, l.holder);
    }
  }

  /** Whether another computer manages a project, as the hub says at this moment. */
  async isWith(project: string, kid: string): Promise<boolean> {
    const l = await this.client.call<Lease>("GET", `v1/projects/${project}/leases/lead`);
    // Another one that has it or wants it is known from here on, not only with the next look.
    if ((l.holder && l.holder !== this.me) || l.seekers?.some((k) => k !== this.me)) await this.sawRival(project);
    return l.holder === kid;
  }

  /** The hub says a lease changed: another device took it, or it is free. */
  noted(project: string, holder: string | undefined): void {
    if (holder === this.me) return;
    if (holder) {
      this.held.delete(project);
      this.holder.set(project, holder);
      void this.sawRival(project);
    } else this.holder.delete(project);
    this.tell(project);
  }

  /**
   * A backup lets one project go, for a computer that manages first (handover.ts), and so does a computer that does
   * nothing with it ("gives"). It waits then like for any free one: when nobody takes it, it has it again. False when it
   * is not its to give, or the hub did not hear of it.
   */
  give(project: string): Promise<boolean> {
    return this.inTurn(async () => {
      if (!this.gives(project) || !this.holds(project)) return false;
      // Another one is there: without the lease this computer does not go on by itself.
      await this.sawRival(project);
      this.held.delete(project);
      this.gave.add(project);
      this.freeSince.set(project, this.clock.steady());
      this.tell(project);
      return this.client.call("DELETE", `v1/projects/${project}/leases/lead`).then(() => true, () => false);
    });
  }

  /** Lets the leases go, so another computer need not wait for them to run out. */
  async leave(): Promise<void> {
    const mine = [...this.held.keys()];
    this.held.clear();
    await Promise.all(mine.map((p) => this.client.call("DELETE", `v1/projects/${p}/leases/lead`).catch(() => undefined)));
  }
}
