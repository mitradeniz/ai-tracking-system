/**
 * Which devices this computer trusts: the ones it takes commands from, and gives what it publishes to.
 * Kept in ~/.aitrack/cloud/trust.json. It grows by the person's choice on this computer, or by an
 * approval signed by a key already trusted here; nothing the hub says by itself changes it.
 */

import { mkdir, open, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { deviceId, encKeyOf, parseEnvelope, peekPayload, publicJwk, validJwk, verifyEnvelope, type DeviceKind, type DeviceRevokeBody, type DeviceTrustBody, type Envelope, type PublicJwk } from "@aitrack/core";

export interface TrustedKey {
  kid: string;
  jwk: PublicJwk;
  /** Its encryption key, which it signed: what is for this device is closed for it. */
  enc?: PublicJwk;
  name: string;
  kind?: DeviceKind;
  /** Its key asks for the person each time it signs: it may send the commands marked "high". */
  strong?: boolean;
  /** "local": the person added it on this computer; else the id of the trusted key that approved it. */
  via: string;
  /** When the person added it, or when the approval was signed. */
  addedAt: string;
}

/** A device as the hub lists it. Its id is worked out from its key, never taken from the hub. */
export interface HubDevice {
  kid: string;
  name: string;
  kind: DeviceKind;
  jwk: PublicJwk;
  state: string;
  strong?: boolean;
  enc?: Envelope;
  approval?: Envelope;
  revocation?: Envelope;
}

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

/** Writes a file only its owner can read, whole, renamed into place. "safe": on the disk before it replaces the old one, also when the power goes. */
let written = 0;
export async function writeSecretJson(file: string, value: unknown, safe = false): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${(written += 1)}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  if (safe) {
    const fh = await open(tmp, "r+");
    await fh.sync().finally(() => fh.close());
  }
  await rename(tmp, file);
}

/** A name that came from elsewhere, without what could move a cursor or hide text. */
export const plainName = (s: unknown) => String(s ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 80) || "device";

/**
 * The trust list. The file is the truth: `aitrack cloud …` and the app both change it, so it is read
 * again before each decision (a key taken out stops counting at once, and nobody writes back one
 * that was taken out).
 */
export class TrustStore {
  private keys = new Map<string, TrustedKey>();
  /** Keys revoked or taken out, and when: an approval signed before that never brings them back. */
  private gone = new Map<string, number>();
  constructor(private readonly file: string) {}

  async load(): Promise<this> {
    const saved = await readJson<{ keys?: TrustedKey[]; gone?: Record<string, number> }>(this.file, {});
    this.keys = new Map((Array.isArray(saved.keys) ? saved.keys : []).filter((k) => validJwk(k?.jwk)).map((k) => [k.kid, k]));
    this.gone = new Map(Object.entries(saved.gone ?? {}).filter(([, at]) => typeof at === "number"));
    return this;
  }

  private async save(): Promise<void> {
    await writeSecretJson(this.file, { keys: [...this.keys.values()], gone: Object.fromEntries(this.gone) });
  }

  list(): TrustedKey[] {
    return [...this.keys.values()];
  }

  get(kid: string): TrustedKey | undefined {
    return this.keys.get(kid);
  }

  /** The person trusts a key on this computer (after typing the code the other device shows). */
  async addLocal(jwk: PublicJwk, name: string, options: { strong?: boolean; kind?: DeviceKind; enc?: PublicJwk } = {}): Promise<TrustedKey> {
    await this.load();
    const kid = await deviceId(jwk);
    const key: TrustedKey = {
      kid,
      jwk: publicJwk(jwk),
      ...(options.enc && { enc: publicJwk(options.enc) }),
      name: plainName(name),
      ...(options.kind && { kind: options.kind }),
      ...(options.strong && { strong: true }),
      via: "local",
      addedAt: new Date().toISOString(),
    };
    this.keys.set(kid, key);
    this.gone.delete(kid);
    await this.save();
    return key;
  }

  /** The person takes a key out here, with the keys it brought in. */
  async remove(kid: string): Promise<boolean> {
    await this.load();
    const had = this.keys.has(kid);
    this.drop(kid, Date.now());
    await this.save();
    return had;
  }

  /** Takes a key out, and every key it brought in; returns how many were trusted. */
  private drop(kid: string, at: number): number {
    const out = new Set([kid]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const k of this.keys.values()) {
        if (!out.has(k.kid) && out.has(k.via)) {
          out.add(k.kid);
          grew = true;
        }
      }
    }
    let n = 0;
    for (const k of out) {
      if (this.keys.delete(k)) n += 1;
      this.gone.set(k, Math.max(this.gone.get(k) ?? 0, at));
    }
    return n;
  }

  /**
   * An approval or a revocation the hub passed on, now or later (this computer was off): taken only
   * when a key trusted here signed it. Its age does not matter, its order does: an approval signed
   * before the key was taken out is refused, and a revocation from before the person trusted the key
   * again leaves it. The hub can hold one back; it cannot make one up or bring an old one back to life.
   */
  async apply(value: unknown): Promise<string> {
    const env = parseEnvelope(value);
    if (!env || !peekPayload(env)) return "malformed";
    await this.load();
    const ok = await verifyEnvelope(env, (kid) => this.keys.get(kid)?.jwk, { aud: "*", types: ["device.trust", "device.revoke"], allowBroadcast: true, stored: true });
    if (!ok.ok) return ok.error;
    const at = ok.payload.iat;
    if (ok.payload.typ === "device.trust") {
      const d = (ok.payload.body as DeviceTrustBody).device;
      if (!d || !validJwk(d.jwk) || (await deviceId(d.jwk)) !== d.kid) return "malformed device";
      // Trusted already (by the person here, or by another key): it stays as it is.
      if (this.keys.has(d.kid)) return "trusted already";
      if (at <= (this.gone.get(d.kid) ?? 0)) return "taken out since";
      // A key that is not "strong" cannot bring in one that is.
      const strong = Boolean(d.strong) && Boolean(this.keys.get(ok.kid)?.strong);
      this.keys.set(d.kid, { kid: d.kid, jwk: publicJwk(d.jwk), name: plainName(d.name), ...(d.kind && { kind: d.kind }), ...(strong && { strong }), via: ok.kid, addedAt: new Date(at).toISOString() });
      await this.save();
      return "trusted";
    }
    const kid = String((ok.payload.body as Partial<DeviceRevokeBody>).kid ?? "");
    const key = this.keys.get(kid);
    if (key && Date.parse(key.addedAt) > at) return "trusted again since";
    if (!key && (this.gone.get(kid) ?? 0) >= at) return "taken out already";
    const n = this.drop(kid, at);
    await this.save();
    return `revoked ${n}`;
  }

  /**
   * What the hub's device list says now: the approvals and revocations in it, in the order they were
   * signed, and the encryption keys of the devices trusted here. Returns whether anything changed.
   */
  async sync(devices: HubDevice[]): Promise<boolean> {
    const before = JSON.stringify([this.list(), [...this.gone]]);
    const signed = devices.flatMap((d) => [d.approval, d.revocation]).filter((e): e is Envelope => Boolean(e && parseEnvelope(e)));
    const at = (e: Envelope) => peekPayload(e)?.iat ?? 0;
    for (const e of signed.sort((a, b) => at(a) - at(b))) await this.apply(e);
    await this.load();
    let filled = false;
    for (const d of devices) {
      const key = validJwk(d.jwk) ? this.keys.get(await deviceId(d.jwk)) : undefined;
      if (!key || key.enc) continue;
      const enc = await encKeyOf(d.enc, key.jwk);
      if (!enc) continue;
      key.enc = enc;
      filled = true;
    }
    if (filled) await this.save();
    return JSON.stringify([this.list(), [...this.gone]]) !== before;
  }
}
