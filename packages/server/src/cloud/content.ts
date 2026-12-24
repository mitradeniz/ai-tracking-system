/**
 * What this computer publishes is closed for the devices it trusts (packages/core/src/seal.ts). It
 * has a key of its own per project, gives it to them, and makes a new one when one of them is no
 * longer trusted. Who was given a key it knows by itself: it writes that down before the key goes out,
 * and nothing the hub says takes a device off that list. Kept in ~/.aitrack/cloud/keys.json (0600),
 * which is closed too when this computer's own keys are in the Keychain.
 */

import { newContentKey, openContent, openGrant, parseSealed, sealContent, trustedSeal, type Content, type ContentKey, type CryptoKeyLike, type PublicJwk } from "@aitrack/core";
import type { DeviceKey } from "./device-key.ts";
import type { Revision } from "./plans.ts";
import { isComputer, readJson, writeSecretJson, type TrustStore } from "./trust.ts";

interface Own extends ContentKey {
  /** Every device this key was ever on its way to: whoever may have it. It only grows. */
  gave: string[];
  /** The devices the hub says it keeps the key for: the others are sent it (again). Nothing else goes by it. */
  there: string[];
}

interface Saved {
  own?: Record<string, Own>;
  /**
   * The keys of versions before this one. Whom they were given to is what the hub said, so it may leave a
   * device out: they are not used any more, and each project gets a new key once.
   */
  mine?: unknown;
  /** Keys other devices gave this one: by project, then by the device whose content they open. */
  theirs?: Record<string, Record<string, ContentKey[]>>;
}

/** Where this computer's key for a project's plan stands: another one than for the board, as only computers get it. */
export const planKey = (project: string) => `${project}/plan`;

/** The place the file is closed for: no project of the hub's, so it opens as nothing else. */
const HERE = "this-computer";
const SLOT = "doc:keys";

export class ContentKeys {
  private saved: Saved | null = null;
  private saving: Promise<void> = Promise.resolve();
  constructor(
    private readonly file: string,
    /** This computer's keys; with "local" (they are in the Keychain) the file is closed with it. */
    private readonly me?: Pick<DeviceKey, "kid" | "jwk" | "sign" | "local">,
  ) {}

  /** Reads the file; one that is still open is closed now, when it can be. */
  async load(): Promise<this> {
    if (this.saved) return this;
    const raw = await readJson<unknown>(this.file, null);
    const closed = Boolean(parseSealed(raw));
    // Closed with a key that is gone: this computer starts over. Its own keys are made anew, and the hub
    // still has the ones other devices gave it.
    const saved = (closed ? await this.open(raw) : (raw as Saved | null)) ?? {};
    if (this.saved) return this;
    this.saved = saved;
    delete this.saved.mine;
    if (raw && !closed && this.me?.local) await this.save().catch(() => undefined);
    return this;
  }

  private async all(): Promise<Saved> {
    return (await this.load()).saved!;
  }

  private async open(value: unknown): Promise<Saved | null> {
    const { me } = this;
    if (!me?.local) return null;
    const got = await openContent<Saved>(value, HERE, SLOT, (kid) => (kid === me.kid ? me.jwk : undefined), (_kid, id) => (id === me.local!.id ? me.local : undefined));
    return got?.body ?? null;
  }

  /**
   * One after another: closing takes a moment, and an older state must not land on a newer one. "safe": it
   * is still there when the power goes right after.
   */
  private save(safe = false): Promise<void> {
    const write = async () => {
      const { me } = this;
      if (!me?.local) return writeSecretJson(this.file, this.saved, safe);
      const closed = await sealContent(me.sign, me.kid, me.local, HERE, SLOT, { at: Date.now(), seq: 0, body: this.saved });
      if (!(await this.open(closed))) throw new Error("This computer's content keys could not be closed.");
      await writeSecretJson(this.file, closed, safe);
    };
    const next = this.saving.then(write, write);
    this.saving = next.catch(() => undefined);
    return next;
  }

  /**
   * This computer's key for a project, and the devices the hub has to be sent it for. A device that may
   * have it and is not trusted any more: a new key, so what is published from now on is closed for it.
   */
  async mine(project: string, trusted: Set<string>): Promise<{ key: ContentKey; missing: string[] }> {
    const s = await this.all();
    const all = (s.own ??= {});
    let m = all[project];
    if (!m || m.gave.some((kid) => !trusted.has(kid))) {
      m = { ...newContentKey(), gave: [], there: [] };
      all[project] = m;
      await this.save();
    }
    return { key: { id: m.id, key: m.key }, missing: [...trusted].filter((kid) => !m.there.includes(kid)) };
  }

  /**
   * These devices are about to be sent it. On the disk before the key leaves this computer: whatever the
   * hub answers, or if nothing does, they may have it. Throws when it cannot be written; then nothing may go.
   */
  async giving(project: string, key: string, to: string[]): Promise<void> {
    const m = (await this.all()).own?.[project];
    if (!m || m.id !== key) throw new Error("There is a new content key since.");
    m.gave = [...new Set([...m.gave, ...to])];
    // Also when nobody is new: the write before this one may have failed.
    await this.save(true);
  }

  /**
   * The hub keeps it for these devices, "all" of them or some more. That decides what it is sent again, and
   * no more: a device it names may have the key too (this file may come from a backup), one it leaves out had it.
   */
  async kept(project: string, key: string, by: string[], all: boolean): Promise<void> {
    const m = (await this.all()).own?.[project];
    if (!m || m.id !== key) return;
    m.there = [...new Set([...(all ? [] : m.there), ...by])];
    m.gave = [...new Set([...m.gave, ...by])];
    await this.save();
  }

  /** This computer's key as it is now, for what it wrote itself. */
  async own(project: string): Promise<ContentKey[]> {
    const m = (await this.all()).own?.[project];
    return m ? [m] : [];
  }

  /** A key another device gave this one. */
  async add(from: string, project: string, key: ContentKey): Promise<void> {
    const s = await this.all();
    const list = (((s.theirs ??= {})[project] ??= {})[from] ??= []);
    if (list.some((k) => k.id === key.id)) return;
    list.push(key);
    if (list.length > 50) list.splice(0, list.length - 50);
    await this.save();
  }

  async theirs(project: string, from: string): Promise<ContentKey[]> {
    return (await this.all()).theirs?.[project]?.[from] ?? [];
  }
}

interface Caller {
  call<T>(method: string, p: string, body?: unknown): Promise<T>;
}

/** An event as the hub gave it, opened. "seq" is its writer's own number, which the writer signed; "place" the hub's. */
export type OpenedEvent<T> = Content<T> & { by: string; oid: string; place: number };

/** Reads what the devices this one trusts published: opened, or not there at all. */
export class HubReader {
  /** The newest seen of each document: an older one put back in its place is refused. */
  private newest = new Map<string, number>();
  constructor(
    private readonly client: Caller,
    private readonly me: { kid: string; jwk: PublicJwk; encPrivate: CryptoKeyLike },
    private readonly trust: TrustStore,
    private readonly keys: ContentKeys,
  ) {}

  /** Takes the keys other devices gave this one for a project. */
  async takeKeys(project: string): Promise<void> {
    const { grants } = await this.client.call<{ grants?: Array<{ kid?: string }> }>("GET", `v1/projects/${project}/keys`);
    for (const g of grants ?? []) {
      const got = await openGrant(g, this.trust.get(String(g?.kid))?.jwk, this.me.kid, this.me.encPrivate);
      if (got && got.project === project) await this.keys.add(got.from, project, got.key);
    }
  }

  private async open<T>(value: unknown, project: string, slot: string): Promise<(Content<T> & { by: string }) | null> {
    const kid = String((value as { kid?: unknown } | null)?.kid ?? "");
    const theirs = await this.keys.theirs(project, kid);
    return openContent<T>(value, project, slot, (k) => this.trust.get(k)?.jwk, (_k, id) => theirs.find((x) => x.id === id));
  }

  /** A document, when a trusted device wrote it and it is not older than the one seen before. */
  async doc<T = unknown>(project: string, name: string): Promise<(Content<T> & { by: string }) | null> {
    await this.trust.load();
    const rev = await this.client.call<{ rev?: number; body?: unknown }>("GET", `v1/projects/${project}/docs/${name}`);
    if (!rev.rev) return null;
    let got = await this.open<T>(rev.body, project, `doc:${name}`);
    if (!got) {
      await this.takeKeys(project);
      got = await this.open<T>(rev.body, project, `doc:${name}`);
    }
    if (!got) return null;
    const place = `${project}/${name}/${got.by}`;
    if (got.seq < (this.newest.get(place) ?? 0)) return null;
    this.newest.set(place, got.seq);
    return got;
  }

  /**
   * A revision of the plan, the newest one or a certain one: opened when a computer that is trusted here wrote it, or
   * this one. Null when the hub does not have it.
   */
  async plan(project: string, rev?: number): Promise<Revision | null> {
    await this.trust.load();
    const r = await this.client.call<{ rev?: unknown; body?: unknown }>("GET", `v1/projects/${project}/docs/plan${rev === undefined ? "" : `?rev=${rev}`}`).catch((e: unknown) => {
      if (rev !== undefined && (e as { status?: unknown }).status === 404) return null;
      throw e;
    });
    if (!r?.rev) return null;
    if (!Number.isSafeInteger(r.rev) || (r.rev as number) < 0) throw new Error("the hub's answer about the plan makes no sense");
    const s = parseSealed(r.body);
    const at = { rev: r.rev as number, ...(s && { by: s.kid, n: s.n }) };
    const mine = s?.kid === this.me.kid;
    const known = s ? this.trust.get(s.kid) : undefined;
    if (!s || !(mine || isComputer(known))) return { ...at, got: null };
    const open = async () => {
      const keys = mine ? await this.keys.own(planKey(project)) : await this.keys.theirs(project, s.kid);
      return openContent(r.body, project, "doc:plan", (k) => (k === this.me.kid ? this.me.jwk : k === s.kid ? known?.jwk : undefined), (_k, id) => keys.find((x) => x.id === id));
    };
    let got = await open();
    if (!got && !mine) {
      await this.takeKeys(project);
      got = await open();
    }
    return { ...at, got };
  }

  /**
   * The next events after a place, opened; "last" is the place this page ends at, "end" the newest one the hub has.
   * One that does not open is left out, and "last" goes past it. "closed": those that a device trusted here signed, and
   * closed with a key this one does not have (yet).
   */
  async events<T = unknown>(project: string, after = 0): Promise<{ events: OpenedEvent<T>[]; closed: Array<{ by: string; key: string; place: number }>; last: number; end: number }> {
    await this.trust.load();
    const r = await this.client.call<{ events: Array<{ seq: number; oid: string; event: unknown }>; last: number }>("GET", `v1/projects/${project}/events?after=${after}`);
    let asked = false;
    const events: OpenedEvent<T>[] = [];
    const closed: Array<{ by: string; key: string; place: number }> = [];
    let last = after;
    for (const e of r.events) {
      if (!Number.isSafeInteger(e?.seq)) continue;
      last = Math.max(last, e.seq);
      const slot = `event:${e.oid}`;
      const s = await trustedSeal(e.event, project, slot, (k) => this.trust.get(k)?.jwk);
      if (!s) continue;
      if (!asked && !(await this.has(project, s.kid, s.key))) {
        asked = true;
        await this.takeKeys(project);
      }
      const got = await this.open<T>(e.event, project, slot);
      if (got) events.push({ ...got, oid: e.oid, place: e.seq });
      else if (!(await this.has(project, s.kid, s.key))) closed.push({ by: s.kid, key: s.key, place: e.seq });
    }
    return { events, closed, last, end: r.last };
  }

  /** Whether this device has a key another one closed something with. */
  async has(project: string, from: string, key: string): Promise<boolean> {
    return (await this.keys.theirs(project, from)).some((k) => k.id === key);
  }
}
