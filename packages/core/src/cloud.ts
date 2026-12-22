/**
 * Signed envelopes between the cloud hub, the computers (nodes) and the apps.
 *
 * Every message that makes a computer do something is signed by the key of the device that sent it,
 * and checked by the computer that does it. The hub only carries envelopes: it cannot write one, so a
 * hub that is taken over cannot make a computer run anything. See docs/cloud/protocol.md.
 *
 * ECDSA P-256 (ES256) everywhere: WebCrypto in browsers and Node, Secure Enclave on iOS, Android
 * Keystore, Go's crypto/ecdsa. A signature is the raw 64 bytes r‖s (WebCrypto's form; DER from a
 * platform API is converted). Uses only WebCrypto, so the same code runs in Node and in a browser.
 */

/** What every signature covers before the payload: no signature made for anything else can pass. */
export const ENVELOPE_CONTEXT = "aitrack-v1.";
/** The longest an envelope may be valid. */
export const MAX_ENVELOPE_MS = 5 * 60_000;
/** How far ahead of this clock an envelope's issue time may be. */
export const CLOCK_SKEW_MS = 60_000;
/** The largest payload accepted (base64url characters). */
export const MAX_PAYLOAD_CHARS = 64 * 1024;

export type EnvelopeType = "auth" | "command" | "device.trust" | "device.revoke";
export const ENVELOPE_TYPES: readonly EnvelopeType[] = ["auth", "command", "device.trust", "device.revoke"];

/** A public key as JSON (RFC 7517), P-256 only. */
export interface PublicJwk {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
}

export interface Envelope {
  v: 1;
  alg: "ES256";
  /** The signing device's id (see deviceId). */
  kid: string;
  /** base64url of the payload's UTF-8 JSON: signed as it is, so nothing has to be re-serialized the same way. */
  payload: string;
  /** base64url of the 64-byte r‖s signature over ENVELOPE_CONTEXT + payload. */
  sig: string;
}

export interface EnvelopePayload<B = unknown> {
  typ: EnvelopeType;
  /** Unique id: an envelope is accepted once. */
  jti: string;
  /** Issued and expires, epoch milliseconds. */
  iat: number;
  exp: number;
  /** Who it is for: a device id (a command), the hub's id (auth), "*" (device trust and revocation). */
  aud: string;
  body: B;
}

/** What a command asks a computer to do. */
export interface CommandBody {
  /** The project's id (the plan's project.id). */
  project: string;
  action: CommandAction;
  args?: Record<string, unknown>;
}

/**
 * The commands a computer may be sent. Each computer allows a subset of them in its own policy, and
 * "high" ones only from a key that asks for the person (Face ID, fingerprint) each time it signs.
 */
export const COMMAND_ACTIONS = {
  ping: "low",
  "task.run": "low",
  "task.reply": "low",
  "task.handBack": "low",
  "run.stop": "low",
  "manager.stop": "low",
  "manager.message": "low",
  "stop.all": "low",
  "access.set": "high",
} as const;
export type CommandAction = keyof typeof COMMAND_ACTIONS;

export interface DeviceTrustBody {
  device: { kid: string; name: string; kind: DeviceKind; jwk: PublicJwk; strong?: boolean };
}
export interface DeviceRevokeBody {
  kid: string;
}
/** A node runs chats; an app is the phone or desktop app; a browser is the web page. */
export type DeviceKind = "node" | "app" | "browser";
export const DEVICE_KINDS: readonly DeviceKind[] = ["node", "app", "browser"];

/** WebCrypto's key handle (the DOM's CryptoKey), declared here so this file needs no DOM library. */
export interface CryptoKeyLike {
  readonly type: string;
  readonly extractable: boolean;
  readonly algorithm: unknown;
  readonly usages: readonly string[];
}
export interface CryptoKeyPairLike {
  publicKey: CryptoKeyLike;
  privateKey: CryptoKeyLike;
}
/** A JWK as WebCrypto exports it (private keys have "d"). */
export interface JwkLike {
  kty?: string;
  crv?: string;
  x?: string;
  y?: string;
  d?: string;
}
interface SubtleLike {
  generateKey(algorithm: unknown, extractable: boolean, usages: string[]): Promise<unknown>;
  importKey(format: "jwk", key: JwkLike, algorithm: unknown, extractable: boolean, usages: string[]): Promise<CryptoKeyLike>;
  exportKey(format: "jwk", key: CryptoKeyLike): Promise<JwkLike>;
  sign(algorithm: unknown, key: CryptoKeyLike, data: ArrayBuffer): Promise<ArrayBuffer>;
  verify(algorithm: unknown, key: CryptoKeyLike, signature: ArrayBuffer, data: ArrayBuffer): Promise<boolean>;
  digest(algorithm: string, data: ArrayBuffer): Promise<ArrayBuffer>;
}
interface CryptoLike {
  subtle?: SubtleLike;
  getRandomValues<T extends Uint8Array>(array: T): T;
}
const webcrypto = (): CryptoLike => {
  const c = (globalThis as unknown as { crypto?: CryptoLike }).crypto;
  if (!c?.subtle) throw new Error("WebCrypto is not available here.");
  return c;
};
const subtle = (): SubtleLike => webcrypto().subtle!;

const B64URL = /^[A-Za-z0-9_-]*$/;

export function toBase64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64url(text: string): Uint8Array {
  if (!B64URL.test(text) || text.length % 4 === 1) throw new Error("Not base64url.");
  const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

const utf8 = (s: string) => new TextEncoder().encode(s);

/** A copy backed by a plain ArrayBuffer, as WebCrypto's typings want. */
const buf = (bytes: Uint8Array): ArrayBuffer => {
  const out = new ArrayBuffer(bytes.length);
  new Uint8Array(out).set(bytes);
  return out;
};

/** A P-256 public key in JWK form, checked (32-byte coordinates). */
export function validJwk(value: unknown): value is PublicJwk {
  if (!value || typeof value !== "object") return false;
  const o = value as Record<string, unknown>;
  if (o.kty !== "EC" || o.crv !== "P-256" || typeof o.x !== "string" || typeof o.y !== "string") return false;
  try {
    return fromBase64url(o.x).length === 32 && fromBase64url(o.y).length === 32;
  } catch {
    return false;
  }
}

/** Only the public parts, in a fixed order. */
export function publicJwk(jwk: PublicJwk): PublicJwk {
  return { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y };
}

/** SHA-256 over the uncompressed point (0x04‖x‖y). */
async function keyHash(jwk: PublicJwk): Promise<Uint8Array> {
  if (!validJwk(jwk)) throw new Error("Not a P-256 public key.");
  const point = new Uint8Array(65);
  point[0] = 4;
  point.set(fromBase64url(jwk.x), 1);
  point.set(fromBase64url(jwk.y), 33);
  return new Uint8Array(await subtle().digest("SHA-256", buf(point)));
}

/** A device's id: "d_" and 22 base64url characters of its key's hash. */
export async function deviceId(jwk: PublicJwk): Promise<string> {
  return `d_${toBase64url(await keyHash(jwk)).slice(0, 22)}`;
}

/** Crockford's base32: no I, L, O or U to mix up when a person types it. */
const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * The code a device shows to be approved: 16 characters made from its own key ("7Z9C-R8J2-…"), the
 * first 80 bits of the key's hash. The device works it out itself and the person types it where they
 * approve it, so the key they approve is the key of the device in their hand, whatever the hub
 * says. 80 bits, so nobody can search for another key with the same code.
 */
export async function deviceCode(jwk: PublicJwk): Promise<string> {
  const hash = await keyHash(jwk);
  let out = "";
  let bits = 0;
  let count = 0;
  for (const byte of hash.subarray(0, 10)) {
    bits = ((bits << 8) | byte) & 0xffff;
    count += 8;
    while (count >= 5) {
      count -= 5;
      out += CODE_ALPHABET[(bits >> count) & 31];
    }
  }
  return out.match(/.{4}/g)!.join("-");
}

/** A code as a person typed it, in the form deviceCode gives; null when it is not one. */
export function parseDeviceCode(text: string): string | null {
  const t = text
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  return t.length === 16 && [...t].every((c) => CODE_ALPHABET.includes(c)) ? t.match(/.{4}/g)!.join("-") : null;
}

/** A new signing key. Not extractable by default: the private key never leaves where it was made. */
export function generateDeviceKey(extractable = false): Promise<CryptoKeyPairLike> {
  return subtle().generateKey({ name: "ECDSA", namedCurve: "P-256" }, extractable, ["sign", "verify"]) as Promise<CryptoKeyPairLike>;
}

export async function exportPublicJwk(key: CryptoKeyLike): Promise<PublicJwk> {
  return publicJwk((await subtle().exportKey("jwk", key)) as PublicJwk);
}

export function importPublicJwk(jwk: PublicJwk): Promise<CryptoKeyLike> {
  if (!validJwk(jwk)) throw new Error("Not a P-256 public key.");
  return subtle().importKey("jwk", publicJwk(jwk), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
}

/** The private key as JWK, from a key made extractable (a node that keeps its key in a 0600 file). */
export async function exportPrivateJwk(key: CryptoKeyLike): Promise<PublicJwk & { d: string }> {
  const j = await subtle().exportKey("jwk", key);
  if (!j.d || !j.x || !j.y) throw new Error("Not an extractable private key.");
  return { kty: "EC", crv: "P-256", x: j.x, y: j.y, d: j.d };
}

/** A private key from JWK (with "d"), for a node that keeps its key in a file. */
export function importPrivateJwk(jwk: PublicJwk & { d: string }): Promise<CryptoKeyLike> {
  return subtle().importKey("jwk", { ...publicJwk(jwk), d: jwk.d }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

/** A random id (16 bytes, base64url). */
export function randomId(bytes = 16): string {
  const b = new Uint8Array(bytes);
  webcrypto().getRandomValues(b);
  return toBase64url(b);
}

/** A payload to sign: valid from now for ttlMs (at most MAX_ENVELOPE_MS). */
export function newPayload<B>(typ: EnvelopeType, aud: string, body: B, ttlMs = 60_000, now = Date.now()): EnvelopePayload<B> {
  return { typ, jti: randomId(), iat: now, exp: now + Math.min(Math.max(ttlMs, 1000), MAX_ENVELOPE_MS), aud, body };
}

export async function signEnvelope<B>(privateKey: CryptoKeyLike, kid: string, payload: EnvelopePayload<B>): Promise<Envelope> {
  const encoded = toBase64url(utf8(JSON.stringify(payload)));
  const sig = new Uint8Array(await subtle().sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, buf(utf8(ENVELOPE_CONTEXT + encoded))));
  return { v: 1, alg: "ES256", kid, payload: encoded, sig: toBase64url(sig) };
}

/** The envelope's shape, checked; nothing about its signature. */
export function parseEnvelope(value: unknown): Envelope | null {
  if (!value || typeof value !== "object") return null;
  const o = value as Record<string, unknown>;
  if (o.v !== 1 || o.alg !== "ES256") return null;
  if (typeof o.kid !== "string" || !/^d_[A-Za-z0-9_-]{22}$/.test(o.kid)) return null;
  if (typeof o.payload !== "string" || !o.payload || o.payload.length > MAX_PAYLOAD_CHARS || !B64URL.test(o.payload)) return null;
  if (typeof o.sig !== "string" || !B64URL.test(o.sig) || o.sig.length !== 86) return null;
  return { v: 1, alg: "ES256", kid: o.kid, payload: o.payload, sig: o.sig };
}

/** The payload, read without checking the signature (to route an envelope, never to act on it). */
export function peekPayload(envelope: Envelope): EnvelopePayload | null {
  try {
    const p = JSON.parse(new TextDecoder().decode(fromBase64url(envelope.payload))) as Record<string, unknown>;
    if (!p || typeof p !== "object") return null;
    if (!ENVELOPE_TYPES.includes(p.typ as EnvelopeType)) return null;
    if (typeof p.jti !== "string" || p.jti.length < 16 || p.jti.length > 64) return null;
    if (typeof p.iat !== "number" || typeof p.exp !== "number" || !Number.isFinite(p.iat) || !Number.isFinite(p.exp)) return null;
    if (typeof p.aud !== "string" || !p.aud) return null;
    if (!p.body || typeof p.body !== "object" || Array.isArray(p.body)) return null;
    return p as unknown as EnvelopePayload;
  } catch {
    return null;
  }
}

/** Envelope ids already accepted, kept until they expire: the same envelope is never accepted twice. */
export class NonceCache {
  private seen = new Map<string, number>();
  constructor(private readonly max = 100_000) {}
  has(jti: string, now = Date.now()): boolean {
    const until = this.seen.get(jti);
    return until !== undefined && until >= now;
  }
  add(jti: string, until: number, now = Date.now()): void {
    if (this.seen.size >= this.max) this.prune(now);
    this.seen.set(jti, until);
  }
  prune(now = Date.now()): void {
    for (const [k, until] of this.seen) if (until < now) this.seen.delete(k);
  }
  get size(): number {
    return this.seen.size;
  }
}

export interface VerifyOptions {
  /** Who this verifier is: the payload's "aud" must be this (or "*" when allowBroadcast). */
  aud: string;
  types: readonly EnvelopeType[];
  now?: number;
  /** Ids seen before: a replay is refused, and an accepted id is added. */
  seen?: NonceCache;
  allowBroadcast?: boolean;
}

export type Verified<B = unknown> = { ok: true; kid: string; payload: EnvelopePayload<B> } | { ok: false; error: string };

/**
 * Checks an envelope: its shape, that the signer is a known key, the signature, the type, who it is
 * for, its times, and that it was not accepted before. Only then is its payload to be acted on.
 */
export async function verifyEnvelope<B = unknown>(
  value: unknown,
  keyOf: (kid: string) => PublicJwk | undefined | Promise<PublicJwk | undefined>,
  options: VerifyOptions,
): Promise<Verified<B>> {
  const now = options.now ?? Date.now();
  const envelope = parseEnvelope(value);
  if (!envelope) return { ok: false, error: "malformed envelope" };
  const jwk = await keyOf(envelope.kid);
  if (!jwk) return { ok: false, error: "unknown or untrusted key" };
  if ((await deviceId(jwk)) !== envelope.kid) return { ok: false, error: "key does not match its id" };
  let good = false;
  try {
    const key = await importPublicJwk(jwk);
    good = await subtle().verify({ name: "ECDSA", hash: "SHA-256" }, key, buf(fromBase64url(envelope.sig)), buf(utf8(ENVELOPE_CONTEXT + envelope.payload)));
  } catch {
    good = false;
  }
  if (!good) return { ok: false, error: "bad signature" };
  const payload = peekPayload(envelope);
  if (!payload) return { ok: false, error: "malformed payload" };
  if (!options.types.includes(payload.typ)) return { ok: false, error: `unexpected type ${payload.typ}` };
  if (payload.aud !== options.aud && !(options.allowBroadcast && payload.aud === "*")) return { ok: false, error: "not for this device" };
  if (payload.exp < now) return { ok: false, error: "expired" };
  if (payload.iat > now + CLOCK_SKEW_MS) return { ok: false, error: "issued in the future" };
  if (payload.exp <= payload.iat || payload.exp - payload.iat > MAX_ENVELOPE_MS) return { ok: false, error: "validity too long" };
  if (options.seen) {
    if (options.seen.has(payload.jti, now)) return { ok: false, error: "replayed" };
    options.seen.add(payload.jti, payload.exp, now);
  }
  return { ok: true, kid: envelope.kid, payload: payload as EnvelopePayload<B> };
}

/** A command's body, checked. */
export function parseCommand(body: unknown): CommandBody | null {
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  if (typeof o.project !== "string" || !PROJECT_ID.test(o.project)) return null;
  if (typeof o.action !== "string" || !(o.action in COMMAND_ACTIONS)) return null;
  if (o.args !== undefined && (!o.args || typeof o.args !== "object" || Array.isArray(o.args))) return null;
  return { project: o.project, action: o.action as CommandAction, ...(o.args !== undefined && { args: o.args as Record<string, unknown> }) };
}

/** A project's id on the hub: the plan's project.id. */
export const PROJECT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Turns a plan's project.id into a hub project id (lower case, dashes). */
export function hubProjectId(id: string): string {
  const out = id
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return PROJECT_ID.test(out) ? out : "project";
}
