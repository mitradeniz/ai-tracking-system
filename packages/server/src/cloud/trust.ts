/**
 * Which devices this computer trusts: the ones it takes commands from, and gives what it publishes to.
 * Kept in ~/.aitrack/cloud/trust.json. It changes by the person's choice on this computer, or by an
 * approval or a revocation signed by a key trusted here that may change devices (changesDevices);
 * nothing the hub says by itself changes it.
 */

import { constants, copyFile, link, mkdir, open, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { CLOCK_SKEW_MS, deviceId, encKeyOf, MAX_ENVELOPE_MS, parseEnvelope, peekPayload, publicJwk, validJwk, verifyEnvelope, type DeviceKind, type DeviceRevokeBody, type DeviceTrustBody, type Envelope, type PublicJwk } from "@aitrack/core";

export interface TrustedKey {
  kid: string;
  jwk: PublicJwk;
  /** Its encryption key, which it signed: what is for this device is closed for it. */
  enc?: PublicJwk;
  name: string;
  kind?: DeviceKind;
  /** Its key asks for the person each time it signs: it may send the commands marked "high". */
  strong?: boolean;
  /**
   * What it signs about other devices (device.trust, device.revoke) counts here. A computer may do
   * that, and a key that asks for the person; a phone with another key may not, as whoever holds the
   * phone could sign with it. Which of them it is, the person said on a computer when they typed its
   * code: here, or on the one whose approval brought it. Missing (also in an older list): it may not.
   */
  changesDevices?: boolean;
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
  /** The id of the device that let it in, as the hub has it. Only for saying who goes with whom: nothing is trusted by it. */
  approvedBy?: string;
  enc?: Envelope;
  approval?: Envelope;
  revocation?: Envelope;
}

/**
 * The active devices that the hub takes out together with "kid" when "by" signs that: those it let in, and those let in by
 * them, also through one that is out already. "by" stays, and so do those it let in. The hub's own rule (Revoke in
 * hub/server/store.go), said before the person confirms; the cases in protocol/vectors/revoke.json hold for both.
 */
export function goesWith(devices: Pick<HubDevice, "kid" | "state" | "approvedBy">[], kid: string, by: string): string[] {
  const out = new Set([kid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const d of devices) {
      if (out.has(d.kid) || d.kid === by || !d.approvedBy || !out.has(d.approvedBy)) continue;
      out.add(d.kid);
      grew = true;
    }
  }
  return devices.filter((d) => d.kid !== kid && d.state === "active" && out.has(d.kid)).map((d) => d.kid);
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
  // The folder says which of the two it is. Not every system lets one be synced.
  if (safe) await open(path.dirname(file), "r").then((d) => d.sync().finally(() => d.close())).catch(() => undefined);
}

/** A name that came from elsewhere, without what could move a cursor or hide text. */
export const plainName = (s: unknown) =>
  String(s ?? "")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim()
    .slice(0, 80)
    // Half of a character that takes two, also one that was just cut: nobody takes a signed name with it.
    .replace(/\p{Cs}/gu, "") || "device";

const NEEDS_STRONG = "needs a key that asks for the person";
const UNKNOWN = "unknown or untrusted key";
const TRUSTED = "trusted";

/**
 * How far the time in two envelopes the hub took can be from the order they were signed in: it takes one
 * from a clock that is a minute ahead, and as long as it is valid.
 */
const CLOCKS_MS = MAX_ENVELOPE_MS + CLOCK_SKEW_MS;

interface Saved {
  keys: TrustedKey[];
  gone: Record<string, number>;
  since?: number;
}

/** What the file says; an error when there is one and it cannot be told what it says. Only without a file is it an empty list. */
async function readTrust(file: string): Promise<Saved | Error> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? { keys: [], gone: {} } : (e as Error);
  }
  try {
    const o = JSON.parse(text) as Partial<Saved> | null;
    const gone = o?.gone ?? {};
    const whole = Array.isArray(o?.keys) && typeof gone === "object" && !Array.isArray(gone) && Object.values(gone).every((at) => typeof at === "number") && ["undefined", "number"].includes(typeof o?.since);
    return whole ? { ...(o as Saved), gone } : new Error("it is not a list of devices");
  } catch (e) {
    return e as Error;
  }
}

/** The changes to each list that wait for their turn: the app's screen and its node each hold a TrustStore of the same file. */
const turns = new Map<string, Promise<unknown>>();

/**
 * The trust list. The file is the truth: `aitrack cloud …` and the app both change it, so it is read
 * again before each decision (a key taken out stops counting at once), and each change is made to
 * what the file says at that moment, so nobody writes back a key that was taken out meanwhile.
 *
 * A file that cannot be read trusts nobody, and nothing but the person changes that: an empty list in its
 * place would no longer know who was taken out, and the hub still has their approvals.
 */
export class TrustStore {
  private keys = new Map<string, TrustedKey>();
  /** Keys revoked or taken out, and when: no approval brings one back, only the person does. */
  private gone = new Map<string, number>();
  /** This list was started in place of one that could not be read, at this time: who was taken out before is not known. */
  private since?: number;
  /** Why the file cannot be read; there is one. */
  broken?: string;
  constructor(private readonly file: string) {}

  async load(): Promise<this> {
    const saved = await readTrust(this.file);
    this.broken = saved instanceof Error ? saved.message : undefined;
    const { keys, gone, since } = saved instanceof Error ? { keys: [], gone: {}, since: undefined } : saved;
    // An encryption key from before it was checked to be on the curve: the device's record is read again.
    this.keys = new Map(keys.filter((k) => validJwk(k?.jwk)).map(({ enc, ...k }) => [k.kid, { ...k, ...(validJwk(enc) && { enc }) }]));
    this.gone = new Map(Object.entries(gone));
    this.since = since;
    return this;
  }

  /**
   * Reads the list, changes it and writes it, one after the other within this process. "work" waits for
   * nothing (signatures are checked before), so that `aitrack cloud …`, another process, has no more
   * than the moment between reading and writing to come in between. A file that cannot be read stays as it
   * is, unless "anew": it is put aside then.
   */
  private change<T>(work: () => T, anew = false): Promise<T> {
    const turn = (turns.get(this.file) ?? Promise.resolve()).then(async () => {
      const fresh = await new TrustStore(this.file).load();
      const before = fresh.text();
      this.keys = fresh.keys;
      this.gone = fresh.gone;
      this.since = fresh.since;
      this.broken = fresh.broken;
      const result = work();
      if (this.broken !== undefined) {
        if (!anew) return result;
        // Put aside before it is replaced, in one step: without a file the list would start as a new one.
        const aside = `${this.file}.${new Date().toISOString().replace(/\D/g, "")}.old`;
        await link(this.file, aside).catch(() => copyFile(this.file, aside, constants.COPYFILE_EXCL));
        this.since = Date.now();
        this.broken = undefined;
      }
      if (this.text() !== before) await writeSecretJson(this.file, this.content(), true);
      return result;
    });
    const settled = turn.catch(() => undefined);
    turns.set(this.file, settled);
    void settled.then(() => turns.get(this.file) === settled && turns.delete(this.file));
    return turn;
  }

  private content() {
    return { keys: [...this.keys.values()], gone: Object.fromEntries(this.gone), ...(this.since !== undefined && { since: this.since }) };
  }

  private text(): string {
    return JSON.stringify(this.content());
  }

  list(): TrustedKey[] {
    return [...this.keys.values()];
  }

  get(kid: string): TrustedKey | undefined {
    return this.keys.get(kid);
  }

  /**
   * The person trusts a key on this computer (after typing the code the other device shows). The
   * options are the person's word, not the device's: "strong", its key asks for them each time it
   * signs; "node", it is a computer. With a list that cannot be read, this starts a new one.
   */
  async addLocal(jwk: PublicJwk, name: string, options: { strong?: boolean; kind?: DeviceKind; enc?: PublicJwk } = {}): Promise<TrustedKey> {
    const kid = await deviceId(jwk);
    const key: TrustedKey = {
      kid,
      jwk: publicJwk(jwk),
      ...(options.enc && { enc: publicJwk(options.enc) }),
      name: plainName(name),
      ...(options.kind && { kind: options.kind }),
      ...(options.strong && { strong: true }),
      ...((options.strong || options.kind === "node") && { changesDevices: true }),
      via: "local",
      addedAt: new Date().toISOString(),
    };
    return this.change(() => {
      this.keys.set(kid, key);
      this.gone.delete(kid);
      return key;
    }, true);
  }

  /** The person takes a key out here, with the keys it brought in. */
  async remove(kid: string): Promise<boolean> {
    return this.change(() => {
      const had = this.keys.has(kid);
      this.drop(kid, Date.now());
      return had;
    });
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
   * when a key trusted here signed it that may change devices; any other key can only take itself
   * out. The hub refuses the same ones, so that nothing is done there that computers do not follow;
   * it is checked here all the same. A revocation is stronger than an approval, whatever the times in
   * them: they are from the clocks of different devices, and the hub lets no key in again that was taken
   * out. So an approval never brings one back; only the person does, on this computer, and a revocation that
   * is clearly from before that leaves the key. The hub can hold one back; it cannot make one up or bring
   * an old one back to life.
   * "me": this computer's own key. What the person revoked here is revoked here, whatever kept it in the
   * list; an approval of its own adds nothing, as the person's choice here is in the list already.
   */
  async apply(value: unknown, me?: { kid: string; jwk: PublicJwk }): Promise<string> {
    await this.load();
    const ok = await verifyEnvelope(value, (kid) => (kid === me?.kid ? me.jwk : this.keys.get(kid)?.jwk), { aud: "*", types: ["device.trust", "device.revoke"], allowBroadcast: true, stored: true });
    if (!ok.ok) return ok.error;
    const at = ok.payload.iat;
    const own = ok.kid === me?.kid;
    if (ok.payload.typ === "device.trust") {
      const d = (ok.payload.body as DeviceTrustBody).device;
      return this.change(() => {
        // This computer itself is not in its list: its own approval changes nothing here.
        const signer = this.keys.get(ok.kid);
        if (!signer) return UNKNOWN;
        if (!signer.changesDevices) return NEEDS_STRONG;
        // Trusted already (by the person here, or by another key): it stays as it is.
        if (this.keys.has(d.kid)) return "trusted already";
        if (this.gone.has(d.kid)) return "taken out";
        if (this.since !== undefined && at <= this.since + CLOCKS_MS) return "from before this list was started anew";
        // A key that is not "strong" cannot bring in one that is: a computer cannot give a key more here
        // than it has itself. Changing devices it may do itself, so it can pass that on.
        const strong = Boolean(d.strong) && Boolean(signer.strong);
        const changesDevices = Boolean(d.strong) || d.kind === "node";
        this.keys.set(d.kid, {
          kid: d.kid,
          jwk: publicJwk(d.jwk),
          name: plainName(d.name),
          kind: d.kind,
          ...(strong && { strong }),
          ...(changesDevices && { changesDevices }),
          via: ok.kid,
          addedAt: new Date(at).toISOString(),
        });
        return TRUSTED;
      });
    }
    const { kid } = ok.payload.body as DeviceRevokeBody;
    return this.change(() => {
      const signer = this.keys.get(ok.kid);
      if (!signer && !own) return UNKNOWN;
      // A device may always take itself out: it only gives up what it had.
      if (!own && !signer?.changesDevices && kid !== ok.kid) return NEEDS_STRONG;
      const key = this.keys.get(kid);
      if (key?.via === "local" && Date.parse(key.addedAt) - at > CLOCKS_MS) return "trusted again since";
      if (!key && this.gone.has(kid)) return "taken out already";
      return `revoked ${this.drop(kid, at)}`;
    });
  }

  /**
   * What the hub's device list says now: the approvals and revocations in it, in the order they were
   * signed, and the encryption keys of the devices trusted here. Each is checked by itself: one that
   * cannot be holds none of the others up. "me": see apply. Returns whether anything changed.
   */
  async sync(devices: HubDevice[], me?: { kid: string; jwk: PublicJwk }): Promise<boolean> {
    const before = this.text();
    const signed = devices.flatMap((d) => [d.approval, d.revocation]).filter((e): e is Envelope => Boolean(e && parseEnvelope(e)));
    const at = (e: Envelope) => peekPayload(e)?.iat ?? 0;
    signed.sort((a, b) => at(a) - at(b));
    // Again when somebody came in: by a clock that is behind, what they signed can stand before their approval.
    for (let more = true; more; ) {
      more = false;
      for (const e of signed) {
        try {
          if ((await this.apply(e, me)) === TRUSTED) more = true;
        } catch (error) {
          // The file could not be read or written: that is not about this one.
          if (typeof (error as NodeJS.ErrnoException).code === "string") throw error;
        }
      }
    }
    await this.load();
    const found = new Map<string, PublicJwk>();
    for (const d of devices) {
      const key = validJwk(d.jwk) ? this.keys.get(await deviceId(d.jwk)) : undefined;
      const enc = key && !key.enc ? await encKeyOf(d.enc, key.jwk) : null;
      if (key && enc) found.set(key.kid, enc);
    }
    if (found.size) {
      await this.change(() => {
        for (const [kid, enc] of found) {
          const key = this.keys.get(kid);
          if (key && !key.enc) key.enc = enc;
        }
      });
    }
    return this.text() !== before;
  }
}
