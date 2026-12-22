/**
 * What this computer publishes is closed for the devices it trusts (packages/core/src/seal.ts). It
 * has a key of its own per project, gives it to them, and makes a new one when one of them is no
 * longer trusted. Kept in ~/.aitrack/cloud/keys.json (0600), which is closed too when this computer's
 * own keys are in the Keychain.
 */

import { newContentKey, openContent, openGrant, parseSealed, sealContent, type Content, type ContentKey, type CryptoKeyLike, type PublicJwk } from "@aitrack/core";
import type { DeviceKey } from "./device-key.ts";
import { readJson, writeSecretJson, type TrustStore } from "./trust.ts";

interface Mine extends ContentKey {
  /** The devices that were given it. */
  to: string[];
}

interface Saved {
  mine?: Record<string, Mine>;
  /** Keys other devices gave this one: by project, then by the device whose content they open. */
  theirs?: Record<string, Record<string, ContentKey[]>>;
}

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
    if (parseSealed(raw)) {
      // Closed with a key that is gone: this computer starts over. Its own keys are made anew, and the hub
      // still has the ones other devices gave it.
      this.saved ??= (await this.open(raw)) ?? {};
    } else {
      this.saved ??= (raw as Saved | null) ?? {};
      if (raw && this.me?.local) await this.save().catch(() => undefined);
    }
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

  /** One after another: closing takes a moment, and an older state must not land on a newer one. */
  private save(): Promise<void> {
    const write = async () => {
      const { me } = this;
      if (!me?.local) return writeSecretJson(this.file, this.saved);
      const closed = await sealContent(me.sign, me.kid, me.local, HERE, SLOT, { at: Date.now(), seq: 0, body: this.saved });
      if (!(await this.open(closed))) throw new Error("This computer's content keys could not be closed.");
      await writeSecretJson(this.file, closed);
    };
    const next = this.saving.then(write, write);
    this.saving = next.catch(() => undefined);
    return next;
  }

  /**
   * This computer's key for a project, and the devices still to be given it. A device that had it and
   * is not trusted any more: a new key, so what is published from now on is closed for it.
   */
  async mine(project: string, trusted: Set<string>): Promise<{ key: ContentKey; missing: string[] }> {
    const s = await this.all();
    const all = (s.mine ??= {});
    let m = all[project];
    if (!m || m.to.some((kid) => !trusted.has(kid))) {
      m = { ...newContentKey(), to: [] };
      all[project] = m;
      await this.save();
    }
    return { key: { id: m.id, key: m.key }, missing: [...trusted].filter((kid) => !m.to.includes(kid)) };
  }

  /** These devices have it now (the hub took the grants, or says it still has them). */
  async given(project: string, key: string, to: string[]): Promise<void> {
    const m = (await this.all()).mine?.[project];
    if (!m || m.id !== key) return;
    m.to = [...new Set(to)];
    await this.save();
  }

  async givenTo(project: string): Promise<string[]> {
    return (await this.all()).mine?.[project]?.to ?? [];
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

  /** Events after a number, opened; one that does not open is left out, and "last" goes past it. */
  async events<T = unknown>(project: string, after = 0): Promise<{ events: Array<Content<T> & { by: string; oid: string }>; last: number }> {
    await this.trust.load();
    const r = await this.client.call<{ events: Array<{ seq: number; oid: string; event: unknown }>; last: number }>("GET", `v1/projects/${project}/events?after=${after}`);
    if (r.events.length) await this.takeKeys(project);
    const events: Array<Content<T> & { by: string; oid: string }> = [];
    let last = after;
    for (const e of r.events) {
      const got = await this.open<T>(e.event, project, `event:${e.oid}`);
      if (got) events.push({ ...got, oid: e.oid });
      last = Math.max(last, e.seq);
    }
    return { events, last };
  }
}
