/**
 * What the hub stores and carries is closed to it: content is encrypted for the devices that may
 * read it and signed by the device that wrote it. The hub sees who, when and how much, never what.
 * See docs/cloud/protocol.md ("Records", "Content", "Boxes").
 *
 * P-256 for agreement (WebCrypto, Secure Enclave, Android Keystore), HKDF-SHA256, AES-256-GCM.
 */

import { CLOCK_SKEW_MS, deviceId, parseEnvelope, publicJwk, validJwk, importPublicJwk, PROJECT_ID, randomId, type Envelope, type PublicJwk } from "./cloud.ts";
import { isObject, readPayload } from "./payload.ts";
import { B64URL, buf, fromBase64url, randomBytes, subtle, toBase64url, utf8, type CryptoKeyLike, type CryptoKeyPairLike } from "./webcrypto.ts";

/** Before a record's payload in its signature: a record never passes for an envelope, nor the other way. */
export const RECORD_CONTEXT = "aitrack-rec-v1.";
const SEAL_CONTEXT = "aitrack-seal-v1";
const GRANT_CONTEXT = "aitrack-grant-v1";
const BOX_CONTEXT = "aitrack-box-v1";
const FILE_CONTEXT = "aitrack-file-v1";

/**
 * A record is a signed statement that stays true: it has no expiry, so it must never make anybody do
 * something. "device.enc": this is my encryption key. "key.grant": the key of my content, for one
 * device. "result": how the command you sent me went. "status": how this computer was doing then, for one device.
 * The "vault" ones are in vault.ts.
 */
export type RecordType = "device.enc" | "key.grant" | "result" | "status" | "vault.roster" | "vault.change" | "vault.join";
const RECORD_TYPES: readonly RecordType[] = ["device.enc", "key.grant", "result", "status", "vault.roster", "vault.change", "vault.join"];

export interface RecordPayload<B = Record<string, unknown>> {
  typ: RecordType;
  iat: number;
  body: B;
}

async function sign(key: CryptoKeyLike, text: string): Promise<string> {
  return toBase64url(new Uint8Array(await subtle().sign({ name: "ECDSA", hash: "SHA-256" }, key, buf(utf8(text)))));
}

async function signedBy(jwk: PublicJwk, kid: string, sig: string, text: string): Promise<boolean> {
  try {
    if ((await deviceId(jwk)) !== kid) return false;
    return await subtle().verify({ name: "ECDSA", hash: "SHA-256" }, await importPublicJwk(jwk), buf(fromBase64url(sig)), buf(utf8(text)));
  } catch {
    return false;
  }
}

export async function signRecord<B>(key: CryptoKeyLike, kid: string, typ: RecordType, body: B, now = Date.now()): Promise<Envelope> {
  const payload = toBase64url(utf8(JSON.stringify({ typ, iat: now, body } satisfies RecordPayload<B>)));
  return { v: 1, alg: "ES256", kid, payload, sig: await sign(key, RECORD_CONTEXT + payload) };
}

/** A record's payload when the given key signed it, else null. */
export async function verifyRecord<B = Record<string, unknown>>(value: unknown, jwk: PublicJwk | undefined, typ: RecordType, now = Date.now()): Promise<RecordPayload<B> | null> {
  const e = parseEnvelope(value);
  if (!e || !jwk || !(await signedBy(jwk, e.kid, e.sig, RECORD_CONTEXT + e.payload))) return null;
  const p = readPayload(e.payload);
  if (!p || !RECORD_TYPES.includes(p.typ as RecordType) || p.typ !== typ || typeof p.iat !== "number" || p.iat > now + CLOCK_SKEW_MS) return null;
  return isObject(p.body) ? (p as unknown as RecordPayload<B>) : null;
}

// --- encryption keys ---------------------------------------------------------------------------

const ECDH = { name: "ECDH", namedCurve: "P-256" };

/** A device's encryption key pair: separate from the key it signs with. */
export function generateEncKey(extractable = false): Promise<CryptoKeyPairLike> {
  return subtle().generateKey(ECDH, extractable, ["deriveBits"]) as Promise<CryptoKeyPairLike>;
}

export function importEncPrivateJwk(jwk: PublicJwk & { d: string }): Promise<CryptoKeyLike> {
  return subtle().importKey("jwk", { ...publicJwk(jwk), d: jwk.d }, ECDH, false, ["deriveBits"]);
}

/** "This is my encryption key", signed by the device: what others encrypt to. */
export function encKeyRecord(signKey: CryptoKeyLike, kid: string, enc: PublicJwk): Promise<Envelope> {
  return signRecord(signKey, kid, "device.enc", { enc: publicJwk(enc) });
}

/** The encryption key a device's record states, when that device (its signing key) signed it. */
export async function encKeyOf(record: unknown, jwk: PublicJwk): Promise<PublicJwk | null> {
  const p = await verifyRecord<{ enc?: unknown }>(record, jwk, "device.enc");
  return p && validJwk(p.body.enc) ? publicJwk(p.body.enc) : null;
}

/** A one-use key from an ephemeral key and a static one, bound to what it is for (info). */
async function deriveKey(priv: CryptoKeyLike, pub: PublicJwk, info: string): Promise<CryptoKeyLike> {
  const peer = await subtle().importKey("jwk", publicJwk(pub), ECDH, false, []);
  const shared = await subtle().deriveBits({ name: "ECDH", public: peer }, priv, 256);
  const ikm = await subtle().importKey("raw", shared, "HKDF", false, ["deriveBits"]);
  const bits = await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt: new ArrayBuffer(32), info: buf(utf8(info)) }, ikm, 256);
  return aesKey(new Uint8Array(bits));
}

export const aesKey = (raw: Uint8Array) => subtle().importKey("raw", buf(raw), "AES-GCM", false, ["encrypt", "decrypt"]);

export async function encrypt(key: CryptoKeyLike, nonce: Uint8Array, aad: string, plain: Uint8Array): Promise<string> {
  return toBase64url(new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv: buf(nonce), additionalData: buf(utf8(aad)) }, key, buf(plain))));
}

export async function decrypt(key: CryptoKeyLike, nonce: string, aad: string, cipher: string): Promise<Uint8Array> {
  return new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: buf(fromBase64url(nonce)), additionalData: buf(utf8(aad)) }, key, buf(fromBase64url(cipher))));
}

// --- boxes: for one device ---------------------------------------------------------------------

/** Something only one device can open (a command's content, a result, a content key). */
export interface Box {
  /** The ephemeral public key. */
  epk: PublicJwk;
  n: string;
  c: string;
}

const boxInfo = (context: string, purpose: string, from: string, to: string, epk: PublicJwk) => [context, purpose, from, to, epk.x, epk.y].join("\n");

export async function closeBox(context: string, purpose: string, from: string, to: string, toEnc: PublicJwk, plain: Uint8Array): Promise<Box> {
  const eph = await generateEncKey();
  const epk = publicJwk((await subtle().exportKey("jwk", eph.publicKey)) as PublicJwk);
  const info = boxInfo(context, purpose, from, to, epk);
  const nonce = randomBytes(12);
  return { epk, n: toBase64url(nonce), c: await encrypt(await deriveKey(eph.privateKey, toEnc, info), nonce, info, plain) };
}

export async function openBox(context: string, purpose: string, from: string, to: string, encPrivate: CryptoKeyLike, value: unknown): Promise<Uint8Array | null> {
  const b = value as Box | null;
  if (!b || typeof b !== "object" || !validJwk(b.epk) || typeof b.n !== "string" || b.n.length !== 16 || typeof b.c !== "string" || !B64URL.test(b.c)) return null;
  try {
    const info = boxInfo(context, purpose, from, to, b.epk);
    return await decrypt(await deriveKey(encPrivate, b.epk, info), b.n, info, b.c);
  } catch {
    return null;
  }
}

/**
 * JSON for one device. "purpose" is what it is ("command", "result:<id>"), and with both ids part of
 * the key: a box taken out of one message opens in no other. Whoever sends it signs around it.
 */
export function boxJson(purpose: string, from: string, to: string, toEnc: PublicJwk, value: unknown): Promise<Box> {
  return closeBox(BOX_CONTEXT, purpose, from, to, toEnc, utf8(JSON.stringify(value)));
}

export async function unboxJson(purpose: string, from: string, to: string, encPrivate: CryptoKeyLike, box: unknown): Promise<unknown> {
  const plain = await openBox(BOX_CONTEXT, purpose, from, to, encPrivate, box);
  if (!plain) return undefined;
  try {
    return JSON.parse(new TextDecoder().decode(plain)) as unknown;
  } catch {
    return undefined;
  }
}

// --- how a computer is doing --------------------------------------------------------------------

/** As long as this whatever is in it, so that its length says nothing. More than there can be to say. */
const STATUS_BYTES = 2048;

/** How a computer is doing, closed for one device. The hub sees who, for whom and when. */
export async function statusRecord(signKey: CryptoKeyLike, from: string, to: { kid: string; enc: PublicJwk }, status: object, now = Date.now()): Promise<Envelope> {
  const size = utf8(JSON.stringify({ ...status, fill: "" })).length;
  const box = await boxJson("status", from, to.kid, to.enc, { ...status, fill: "-".repeat(Math.max(0, STATUS_BYTES - size)) });
  return signRecord(signKey, from, "status", { to: to.kid, box }, now);
}

/** What a computer says of itself to this device, and when it said it; null when it is not from it or not for this one. */
export async function openStatus(value: unknown, fromJwk: PublicJwk | undefined, me: string, encPrivate: CryptoKeyLike, now = Date.now()): Promise<{ from: string; at: number; status: unknown } | null> {
  const p = await verifyRecord<{ to?: unknown; box?: unknown }>(value, fromJwk, "status", now);
  if (!p || p.body.to !== me) return null;
  const from = (value as Envelope).kid;
  const status = await unboxJson("status", from, me, encPrivate, p.body.box);
  return status === undefined ? null : { from, at: p.iat, status };
}

// --- content: what a device publishes for a project ----------------------------------------------

/**
 * The key a device encrypts its own content of one project with. Each device has its own, and gives
 * it to the devices it trusts: nobody has to agree on a common key, and when a device stops being
 * trusted the others make a new one that it does not get.
 */
export interface ContentKey {
  id: string;
  key: string;
}

export function newContentKey(): ContentKey {
  return { id: randomId(), key: toBase64url(randomBytes(32)) };
}

export interface GrantBody {
  project: string;
  key: string;
  to: string;
  box: Box;
}

/** Gives one device the key of this device's content in a project. */
export async function grantKey(signKey: CryptoKeyLike, from: string, project: string, key: ContentKey, to: { kid: string; enc: PublicJwk }): Promise<Envelope> {
  const box = await closeBox(GRANT_CONTEXT, `${project}\n${key.id}`, from, to.kid, to.enc, fromBase64url(key.key));
  return signRecord<GrantBody>(signKey, from, "key.grant", { project, key: key.id, to: to.kid, box });
}

/** The content key in a grant for this device, given by the device whose content it opens. */
export async function openGrant(value: unknown, fromJwk: PublicJwk | undefined, me: string, encPrivate: CryptoKeyLike): Promise<{ from: string; project: string; key: ContentKey } | null> {
  const p = await verifyRecord<Partial<GrantBody>>(value, fromJwk, "key.grant");
  if (!p || p.body.to !== me || typeof p.body.project !== "string" || !PROJECT_ID.test(p.body.project) || typeof p.body.key !== "string" || !/^[\w-]{16,64}$/.test(p.body.key)) return null;
  const from = (value as Envelope).kid;
  const raw = await openBox(GRANT_CONTEXT, `${p.body.project}\n${p.body.key}`, from, me, encPrivate, p.body.box);
  return raw?.length === 32 ? { from, project: p.body.project, key: { id: p.body.key, key: toBase64url(raw) } } : null;
}

// --- files: an image that goes with a command --------------------------------------------------

/** Where a file is on the hub and what opens it. This travels only in a box (a command, a result). */
export interface FileRef {
  file: string;
  key: string;
}

/** A file as the hub keeps it for a while. */
export interface ClosedFile {
  n: string;
  c: string;
}

export const FILE_ID = /^[0-9a-f]{32}$/;
/** What a file may hold (closed, the hub takes 8 MB). */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
const FILE_KEY = /^[A-Za-z0-9_-]{43}$/;
const fileHeader = (project: string, file: string, n: string) => [FILE_CONTEXT, project, file, n].join("\n");

/** What a command or a result says about a file, checked. */
export function parseFileRef(value: unknown): FileRef | null {
  const r = value as Partial<FileRef> | null;
  return r && typeof r === "object" && typeof r.file === "string" && FILE_ID.test(r.file) && typeof r.key === "string" && FILE_KEY.test(r.key) ? { file: r.file, key: r.key } : null;
}

/**
 * Closes a file with a key of its own, used once. It needs no signature: the key comes in a box from
 * the device that closed it, and nothing else opens with it.
 */
export async function closeFile(project: string, bytes: Uint8Array): Promise<{ ref: FileRef; closed: ClosedFile }> {
  if (bytes.length > MAX_FILE_BYTES) throw new Error("The file is too large to send.");
  const file = Array.from(randomBytes(16), (b) => b.toString(16).padStart(2, "0")).join("");
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  const n = toBase64url(nonce);
  return { ref: { file, key: toBase64url(key) }, closed: { n, c: await encrypt(await aesKey(key), nonce, fileHeader(project, file, n), bytes) } };
}

/** The file, or null when what is there is not what was put there. */
export async function openFile(project: string, ref: FileRef, value: unknown): Promise<Uint8Array | null> {
  const f = value as Partial<ClosedFile> | null;
  if (!f || typeof f !== "object" || typeof f.n !== "string" || f.n.length !== 16 || typeof f.c !== "string" || !B64URL.test(f.n)) return null;
  try {
    return await decrypt(await aesKey(fromBase64url(ref.key)), f.n, fileHeader(project, ref.file, f.n), f.c);
  } catch {
    return null;
  }
}

/** Content as the hub stores it. */
export interface Sealed {
  v: 1;
  /** The device that wrote it. */
  kid: string;
  /** Its content key's id. */
  key: string;
  n: string;
  c: string;
  sig: string;
}

/** What a sealed content holds: when it was written, its place in the writer's order, and the content. */
export interface Content<T = unknown> {
  at: number;
  /** Grows with each content the device writes to the same place: an older one put back is noticed. */
  seq: number;
  body: T;
}

const SLOT = /^(doc|event):[\w.:-]{1,128}$/;
const header = (project: string, slot: string, kid: string, key: string, n: string) => [SEAL_CONTEXT, project, slot, kid, key, n].join("\n");

/** Closes content for a place in a project ("doc:board", "event:<id>"): it opens at no other place. */
export async function sealContent(signKey: CryptoKeyLike, kid: string, contentKey: ContentKey, project: string, slot: string, content: Content): Promise<Sealed> {
  if (!SLOT.test(slot) || !PROJECT_ID.test(project)) throw new Error("Bad project or slot.");
  const nonce = randomBytes(12);
  const n = toBase64url(nonce);
  const h = header(project, slot, kid, contentKey.id, n);
  const c = await encrypt(await aesKey(fromBase64url(contentKey.key)), nonce, h, utf8(JSON.stringify(content)));
  return { v: 1, kid, key: contentKey.id, n, c, sig: await sign(signKey, `${h}\n${c}`) };
}

export function parseSealed(value: unknown): Sealed | null {
  const s = value as Record<string, unknown> | null;
  if (!s || typeof s !== "object" || s.v !== 1) return null;
  if (typeof s.kid !== "string" || typeof s.key !== "string" || typeof s.n !== "string" || typeof s.c !== "string" || typeof s.sig !== "string") return null;
  if (!B64URL.test(s.key) || !B64URL.test(s.n) || s.n.length !== 16 || !B64URL.test(s.c) || !B64URL.test(s.sig) || s.sig.length !== 86) return null;
  return { v: 1, kid: s.kid, key: s.key, n: s.n, c: s.c, sig: s.sig };
}

/** Content that a device this one trusts wrote for exactly this place, by its signature; not opened. Null for anything else. */
export async function trustedSeal(value: unknown, project: string, slot: string, jwkOf: (kid: string) => PublicJwk | undefined): Promise<Sealed | null> {
  const s = parseSealed(value);
  const jwk = s && jwkOf(s.kid);
  return s && jwk && (await signedBy(jwk, s.kid, s.sig, `${header(project, slot, s.kid, s.key, s.n)}\n${s.c}`)) ? s : null;
}

/**
 * Opens content: only when a device this one trusts wrote it for exactly this place, and gave this
 * device its key. Anything else is null, never content with a warning.
 */
export async function openContent<T = unknown>(
  value: unknown,
  project: string,
  slot: string,
  jwkOf: (kid: string) => PublicJwk | undefined,
  keyOf: (kid: string, key: string) => ContentKey | undefined,
): Promise<(Content<T> & { by: string }) | null> {
  const s = await trustedSeal(value, project, slot, jwkOf);
  const key = s && keyOf(s.kid, s.key);
  if (!s || !key) return null;
  try {
    const o = JSON.parse(new TextDecoder().decode(await decrypt(await aesKey(fromBase64url(key.key)), s.n, header(project, slot, s.kid, s.key, s.n), s.c))) as Content<T>;
    return typeof o?.at === "number" && typeof o.seq === "number" ? { at: o.at, seq: o.seq, body: o.body, by: s.kid } : null;
  } catch {
    return null;
  }
}
