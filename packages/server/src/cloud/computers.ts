/**
 * How the person's computers are doing (docs/cloud/protocol.md, "How a computer is doing"). This one tells the devices
 * it trusts, at most once a minute and only when there is news, closed for each of them; and it keeps what the
 * others said last. In memory only: the hub says it again to whoever connects.
 */

import { openStatus, readVitals, statusRecord, VITALS_AGAIN_MS, VITALS_EVERY_MS, vitalsChanged, type Envelope, type Vitals } from "@aitrack/core";
import type { DeviceKey } from "./device-key.ts";
import { isComputer, type TrustStore } from "./trust.ts";

/** What a computer said of itself, and when, in milliseconds by its own clock. */
export interface Told {
  at: number;
  vitals: Vitals;
}

interface Hub {
  call<T>(method: string, path: string, body?: unknown): Promise<T>;
}

export class Computers {
  private readonly told = new Map<string, Told>();
  /** What was sent last, when, and to whom. */
  private last?: { vitals: Vitals; at: number; to: string };
  private going: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private on = false;
  private since = 0;
  /** The hub does not know this yet: not asked again before the next connection. */
  private old = false;
  private said = "";

  constructor(
    private readonly hub: Hub,
    private readonly key: DeviceKey,
    private readonly trust: Pick<TrustStore, "get" | "list">,
    private readonly look: () => Promise<Vitals>,
    private readonly log: (message: string) => void,
    private readonly now: () => number = Date.now,
  ) {}

  /** The hub is older than this: nobody hears from anybody how they are doing. */
  get hubOld(): boolean {
    return this.old;
  }

  start(): void {
    this.timer = setInterval(() => void this.tick(), VITALS_EVERY_MS);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.on = false;
  }

  disconnected(): void {
    this.on = false;
  }

  /** Connected (again): what the others said meanwhile, and this one's own, which a hub that started anew does not have. */
  async connected(): Promise<void> {
    this.on = true;
    this.since = this.now();
    this.old = false;
    this.last = undefined;
    await this.quietly(async () => {
      const { records } = await this.hub.call<{ records?: unknown }>("GET", "v1/status");
      for (const r of Array.isArray(records) ? records : []) await this.take(r);
    });
    await this.tick();
  }

  /** Looks at this computer and tells the others when it is news to them. One at a time. */
  tick(): Promise<void> {
    if (!this.on || this.old) return Promise.resolve();
    return (this.going ??= this.quietly(() => this.tell()).finally(() => (this.going = null)));
  }

  private async tell(): Promise<void> {
    const to = this.trust.list().filter((d) => d.enc && d.kid !== this.key.kid);
    const names = to.map((d) => d.kid).sort().join(" ");
    // Nobody to tell; and nobody was told who should not hear more.
    if (!to.length && !this.last?.to) return;
    const vitals: Vitals = { ...(await this.look()), since: this.since };
    const at = this.now();
    // Also when the clock was set back since.
    const again = !this.last || Math.abs(at - this.last.at) >= VITALS_AGAIN_MS;
    if (!again && names === this.last!.to && !vitalsChanged(this.last!.vitals, vitals)) return;
    const records: Envelope[] = [];
    for (const d of to) records.push(await statusRecord(this.key.sign, this.key.kid, { kid: d.kid, enc: d.enc! }, vitals, at));
    if (!this.on) return;
    await this.hub.call("PUT", "v1/status", { records });
    this.last = { vitals, at, to: names };
  }

  /** What another computer says of itself. Whether it is news: it is from one that is trusted here, and newer than what is known. */
  async take(record: unknown): Promise<boolean> {
    const from = this.trust.get(String((record as Partial<Envelope> | null)?.kid));
    if (!from || !isComputer(from)) return false;
    const got = await openStatus(record, from.jwk, this.key.kid, this.key.encPrivate, this.now());
    const vitals = got && readVitals(got.status);
    // The hub may hold one back or bring an old one: it never takes the place of a newer one.
    if (!vitals || got.at <= (this.told.get(from.kid)?.at ?? -Infinity)) return false;
    this.told.set(from.kid, { at: got.at, vitals });
    return true;
  }

  /** What a computer said last, while it is trusted here; it may be long ago. */
  of(kid: string): Told | undefined {
    return isComputer(this.trust.get(kid)) ? this.told.get(kid) : undefined;
  }

  /** None of this is worth a connection, nor a line in the log each minute. */
  private async quietly(work: () => Promise<void>): Promise<void> {
    try {
      await work();
      this.said = "";
    } catch (e) {
      const { status, message } = e as Error & { status?: number };
      // A hub from before this has no such place.
      if (status === 404 || status === 405) this.old = true;
      else if (this.on && message !== this.said) this.log(`cloud: could not say how this computer is doing: ${message}; it goes again by itself`);
      this.said = message;
    }
  }
}
