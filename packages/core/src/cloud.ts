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

import { isObject, readPayload } from "./payload.ts";
import { isVaultBody, type VaultEnvelopeType } from "./vault-shape.ts";
import { buf, fromBase64url, isBase64url, randomBytes, subtle, toBase64url, utf8, type CryptoKeyLike, type CryptoKeyPairLike } from "./webcrypto.ts";

export { fromBase64url, toBase64url };
export type { CryptoKeyLike, CryptoKeyPairLike, JwkLike } from "./webcrypto.ts";

/** What every signature covers before the payload: no signature made for anything else can pass. */
export const ENVELOPE_CONTEXT = "aitrack-v1.";
/** The longest an envelope may be valid. */
export const MAX_ENVELOPE_MS = 5 * 60_000;
/** How far ahead of this clock an envelope's issue time may be. */
export const CLOCK_SKEW_MS = 60_000;
/** The largest payload accepted (base64url characters). */
export const MAX_PAYLOAD_CHARS = 64 * 1024;

/** The "vault" ones are for the vault's service on a Mac and for the hub (vault.ts); a computer takes none of them. */
export type EnvelopeType = "auth" | "command" | "device.trust" | "device.revoke" | "project.remove" | VaultEnvelopeType;
export const ENVELOPE_TYPES: readonly EnvelopeType[] = ["auth", "command", "device.trust", "device.revoke", "project.remove", "vault.release", "vault.fill", "vault.unlock", "vault.read", "vault.remove"];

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

/** What a command asks a computer to do. It travels in a box for that computer (seal.ts): the hub cannot read it. */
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
  // Answering what waits for the person, the chat's window, "look at it later", stopping one chat (phone.ts).
  "task.answer": "low",
  "task.show": "low",
  "task.later": "low",
  "task.stop": "low",
  "run.stop": "low",
  "manager.stop": "low",
  "manager.message": "low",
  "manager.edit": "low",
  "manager.unsend": "low",
  "manager.image": "low",
  "stop.all": "low",
  "access.set": "high",
  // What a chat prepared for the person, approved or declined from a phone (phone-requests.ts).
  "request.decide": "high",
  // What the project is made of, collected again from its files (phone-info.ts). It takes nothing but the project.
  "project.refresh": "low",
  // From one computer to another: a chat there begins a task (computers.ts).
  "task.take": "low",
  // From the computer that manages a project: its manager answers a plain question of a chat there (asks.ts).
  "task.decide": "low",
  // From a computer that manages projects first to a backup that has one: it lets the project go. Nothing but the project.
  "project.handover": "low",
  // From one computer to another: whether that one is ready to work together on a project (ready.ts). It answers in fixed words.
  "cowork.check": "low",
  // From one computer to another: a chat there asks how the app here is set up, or for one of the simple things a chat
  // may do in it (there.ts). What it gets is up to what the person allowed here.
  "app.look": "low",
  "app.do": "low",
} as const;
export type CommandAction = keyof typeof COMMAND_ACTIONS;

/**
 * An approval. "kind" and "strong" are the word of the person who typed the device's code, not only the
 * device's own: whoever signs "node" or "strong" asked them first. A verifier takes it only from a
 * computer or a strong key, and from the approved device only if it is one of these itself.
 */
export interface DeviceTrustBody {
  device: { kid: string; name: string; kind: DeviceKind; jwk: PublicJwk; strong?: boolean };
}
export interface DeviceRevokeBody {
  kid: string;
}
/**
 * A node runs chats; an app is the phone or desktop app; a browser is the web page; a vault is the vault's service
 * on a Mac (docs/cloud/vault.md): no computer and no phone, it changes no devices and gets nothing of the projects.
 */
export type DeviceKind = "node" | "app" | "browser" | "vault";
export const DEVICE_KINDS: readonly DeviceKind[] = ["node", "app", "browser", "vault"];

const P = 2n ** 256n - 2n ** 224n + 2n ** 192n + 2n ** 96n - 1n;
const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const coordinate = (text: string) => fromBase64url(text).reduce((n, byte) => (n << 8n) | BigInt(byte), 0n);

/**
 * A P-256 public key in JWK form, checked: 32-byte coordinates of a point on the curve. With any other
 * point the key does nothing but fail where it is used, which is too late: with a device's encryption
 * key that is when something is closed for all devices.
 */
export function validJwk(value: unknown): value is PublicJwk {
  if (!isObject(value) || value.kty !== "EC" || value.crv !== "P-256") return false;
  const { x: a, y: b } = value;
  if (!isBase64url(a) || !isBase64url(b) || a.length !== 43 || b.length !== 43) return false;
  const [x, y] = [coordinate(a), coordinate(b)];
  return x < P && y < P && (y * y - (x * x * x - 3n * x + B)) % P === 0n;
}

/** Whether this has the form of a device's id. */
export const isDeviceId = (value: unknown): value is string => typeof value === "string" && /^d_[A-Za-z0-9_-]{22}$/.test(value);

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
  return codeOfHash(await keyHash(jwk));
}

/** The first 80 bits of a hash, as a person reads and types them. */
export function codeOfHash(hash: Uint8Array): string {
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
  return toBase64url(randomBytes(bytes));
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
  if (o.v !== 1 || o.alg !== "ES256" || !isDeviceId(o.kid)) return null;
  if (!o.payload || !isBase64url(o.payload) || o.payload.length > MAX_PAYLOAD_CHARS) return null;
  if (!isBase64url(o.sig) || o.sig.length !== 86) return null;
  return { v: 1, alg: "ES256", kid: o.kid, payload: o.payload, sig: o.sig };
}

/** The payload, read without checking the signature (to route an envelope, never to act on it). */
export function peekPayload(envelope: Envelope): EnvelopePayload | null {
  const p = readPayload(envelope.payload);
  if (!p || !ENVELOPE_TYPES.includes(p.typ as EnvelopeType)) return null;
  if (typeof p.jti !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(p.jti)) return null;
  // Whole numbers from 0 (readPayload).
  if (typeof p.iat !== "number" || typeof p.exp !== "number") return null;
  if (typeof p.aud !== "string" || !p.aud || !isObject(p.body)) return null;
  if (p.typ === "device.revoke" && !isDeviceId(p.body.kid)) return null;
  if (p.typ === "device.trust" && !isDevice(p.body.device)) return null;
  if (p.typ === "project.remove" && !(typeof p.body.project === "string" && PROJECT_ID.test(p.body.project))) return null;
  if (!isVaultBody(p.typ, p.body)) return null;
  return p as unknown as EnvelopePayload;
}

/** The device in an approval, all of it: what is missing or of another kind is not guessed. Its id is checked with the signature. */
function isDevice(value: unknown): value is DeviceTrustBody["device"] {
  if (!isObject(value) || !isDeviceId(value.kid) || typeof value.name !== "string" || !validJwk(value.jwk)) return false;
  // A strong key may change devices, whatever its kind: a vault's service never has one.
  if (value.kind === "vault" && value.strong === true) return false;
  return DEVICE_KINDS.includes(value.kind as DeviceKind) && (value.strong === undefined || typeof value.strong === "boolean");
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
  /**
   * An approval or a revocation kept by the hub, read later: it may have expired since. Only for
   * those two; whoever takes them has to remember what was revoked.
   */
  stored?: boolean;
  allowBroadcast?: boolean;
}

/**
 * What verifyEnvelope says of an envelope that comes at the wrong time, and has nothing else wrong with it so
 * far: the signer did sign it, for this device.
 */
export const WRONG_TIME: readonly string[] = ["expired", "issued in the future", "validity too long"];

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
  if (!validJwk(jwk) || (await deviceId(jwk)) !== envelope.kid) return { ok: false, error: "key does not match its id" };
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
  if (payload.typ === "device.trust") {
    const { device } = payload.body as DeviceTrustBody;
    if ((await deviceId(device.jwk)) !== device.kid) return { ok: false, error: "malformed payload" };
  }
  if (!options.types.includes(payload.typ)) return { ok: false, error: `unexpected type ${payload.typ}` };
  if (payload.aud !== options.aud && !(options.allowBroadcast && payload.aud === "*")) return { ok: false, error: "not for this device" };
  if (options.stored && payload.typ !== "device.trust" && payload.typ !== "device.revoke") return { ok: false, error: `unexpected type ${payload.typ}` };
  if (payload.exp < now && !options.stored) return { ok: false, error: "expired" };
  // Not a revocation: a clock that is ahead is no reason to go on trusting whoever was taken out.
  if (payload.iat > now + CLOCK_SKEW_MS && !(options.stored && payload.typ === "device.revoke")) return { ok: false, error: "issued in the future" };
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
  if (typeof o.action !== "string" || !Object.hasOwn(COMMAND_ACTIONS, o.action)) return null;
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
