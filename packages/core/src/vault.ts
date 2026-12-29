/**
 * The vault's stored format (docs/cloud/vault.md): who is in it (rosters), what happened (changes) and the items
 * (bodies), all of it closed or signed by a phone, so that the hub can neither read nor make up any of it.
 *
 * Every reader checks the whole chain for itself, by the same rules in the same order: hub/envelope/vault.go, Vault.kt
 * and the vault's service. The examples all of them hold to, right and wrong ones: protocol/vectors/vault.json. The
 * desktop app opens no item; this is what the examples are made with and what tells it that there is a vault.
 */

import { codeOfHash, deviceId, parseEnvelope, verifyEnvelope, type Envelope, type NonceCache, type PublicJwk, type Verified } from "./cloud.ts";
import { isObject, readPayload } from "./payload.ts";
import { aesKey, closeBox, decrypt, encrypt, openBox, verifyRecord, type Box, type RecordType } from "./seal.ts";
import { isChange, isItem, isJoin, isRoster, keysOf, VAULT_LIMITS, type ChangeBody, type FillBody, type ItemBody, type JoinBody, type PartKind, type ReleaseBody, type RosterBody, type VaultMember, type VaultPart } from "./vault-shape.ts";
import { fromBase64url, randomBytes, subtle, buf, toBase64url, utf8, type CryptoKeyLike } from "./webcrypto.ts";

export * from "./vault-shape.ts";

const CONTENT = "aitrack-vault-v1";
const WRAP = "aitrack-vault-wrap-v1";
const RELEASE = "aitrack-vault-release-v1";
const OFFER = "aitrack-vault-offer-v1";

/**
 * Why something of a vault does not count. In the order they are looked at:
 * "malformed"; "roster": it names one that is not in the chain; "signer": not somebody who may sign this;
 * "signature": not signed by them, or in the future; "late": by a phone after its last change that counts;
 * "order": it does not follow what was there; "members": somebody comes or goes who may not;
 * "keys": the list key or the sweep key is not new when it has to be, or not given to just those who get it;
 * "hash": the text is not the one the change names; "item": it is for another item;
 * "wraps": something is closed for somebody who may not have it.
 */
export type VaultProblem = "malformed" | "roster" | "signer" | "signature" | "late" | "order" | "members" | "keys" | "hash" | "item" | "wraps";
export type VaultRead<T> = { ok: true; value: T } | { ok: false; error: VaultProblem };
const no = (error: VaultProblem): { ok: false; error: VaultProblem } => ({ ok: false, error });

/** SHA-256 over a record's payload or a body's text, exactly as sent: 43 characters. */
export const vaultHash = async (text: string): Promise<string> => toBase64url(await digest(text));
const digest = async (text: string) => new Uint8Array(await subtle().digest("SHA-256", buf(utf8(text))));

/** The code of a "vault.join" record, or of a vault (by its first roster): what a person reads on one screen and types on the other. */
export const vaultCode = async (record: Envelope): Promise<string> => codeOfHash(await digest(record.payload));

/** What a record says before anybody looked at its signature: to find out whose it has to be. */
const bodyOf = (e: Envelope | null, typ: RecordType): Record<string, unknown> | null => {
  const p = e && readPayload(e.payload);
  return p && p.typ === typ && typeof p.iat === "number" && isObject(p.body) ? p.body : null;
};

// --- rosters -----------------------------------------------------------------------------------

/** A roster that counts, with what its chain had before. */
export interface VaultRoster {
  hash: string;
  vault: string;
  /** Who signed it, and when by their clock. */
  by: string;
  at: number;
  body: RosterBody;
  /** The ids of all list keys and sweep keys so far. After a vault that was split: of those since. */
  lists: string[];
  sweeps: string[];
}

export const memberOf = (r: VaultRoster, kid: string): VaultMember | undefined => r.body.members.find((m) => m.kid === kid);
const sameKeys = (a: VaultMember, b: VaultMember) => a.role === b.role && a.proof === b.proof && keysOf(a).map((k) => `${k.x}.${k.y}`).join() === keysOf(b).map((k) => `${k.x}.${k.y}`).join();

/**
 * Checks a roster on top of the one before it ("prev"; null: it is the first of a vault). One that joins two that came
 * after the same one ("also") counts on top of either.
 */
export async function readRoster(value: unknown, prev: VaultRoster | null, now = Date.now()): Promise<VaultRead<VaultRoster>> {
  const e = parseEnvelope(value);
  const body = bodyOf(e, "vault.roster");
  if (!e || !isRoster(body)) return no("malformed");
  for (const m of body.members) if ((await deviceId(m.jwk)) !== m.kid) return no("malformed");

  const signer = (prev?.body ?? body).members.find((m) => m.kid === e.kid);
  if (!signer || signer.role === "service" || (signer.role === "kit" && (!prev || body.also !== undefined))) return no("signer");
  const record = await verifyRecord(e, signer.jwk, "vault.roster", now);
  if (!record) return no("signature");

  const hash = await vaultHash(e.payload);
  if (!prev ? body.n !== 1 : body.vault !== prev.vault || (body.also === undefined ? body.prev !== prev.hash || body.n !== prev.body.n + 1 : ![body.prev, body.also].includes(prev.hash) || body.n <= prev.body.n)) return no("order");
  if (!mayFollow(prev, body, signer)) return no("members");
  if (!keysFit(prev, body, signer)) return no("keys");
  const before = prev && body.also === undefined ? prev : { lists: [], sweeps: [] };
  const and = (ids: string[], id: string) => (ids.includes(id) ? ids : [...ids, id]);
  return { ok: true, value: { hash, vault: prev?.vault ?? `v_${hash.slice(0, 22)}`, by: e.kid, at: record.iat, body, lists: and(before.lists, body.list.id), sweeps: and(before.sweeps, body.sweep.id) } };
}

/** Whether the members of a roster can come after those of the one before, by the word of whoever signed it. */
function mayFollow(prev: VaultRoster | null, next: RosterBody, signer: VaultMember): boolean {
  // The first: the phone that makes it, and maybe the kit.
  if (!prev) return next.gone.length === 0 && next.members.every((m) => m.kid === signer.kid || m.role === "kit");
  const old = prev.body;
  const [was, gone] = [new Map(old.members.map((m) => [m.kid, m])), new Map(next.gone.map((g) => [g.kid, g.last]))];
  const added = next.members.filter((m) => !was.has(m.kid));
  // Whoever stays, stays as they were; only that the kit was tried again is noted.
  for (const m of next.members) {
    const before = was.get(m.kid);
    if (before && (!sameKeys(before, m) || (before.tried ?? 0) > (m.tried ?? 0))) return false;
  }
  // Whoever is out stays out, with the same last change; of two rosters that are joined the earlier one counts.
  const joins = next.also !== undefined;
  if (!old.gone.every((g) => gone.has(g.kid) && (joins ? gone.get(g.kid)! <= g.last : gone.get(g.kid) === g.last))) return false;
  const left = old.members.filter((m) => !next.members.some((n) => n.kid === m.kid));
  if (!left.every((m) => gone.has(m.kid) && (m.role === "phone" || gone.get(m.kid) === 0))) return false;
  if (joins) return added.length === 0;
  if (next.gone.length !== old.gone.length + left.length) return false;
  // The kit lets one new phone in, with a new kit in its own place, and nobody else.
  if (signer.role === "kit") return added.length === 2 && added.some((m) => m.role === "phone") && added.some((m) => m.role === "kit") && left.includes(signer);
  return true;
}

/** Whether both keys are new when somebody who had them left, and each is given to just those who get it and do not have it. */
function keysFit(prev: VaultRoster | null, next: RosterBody, signer: VaultMember): boolean {
  const old = prev?.body;
  const stays = (m: VaultMember) => next.members.some((n) => n.kid === m.kid);
  const anew = !old || next.also !== undefined || signer.role === "kit";
  const without = (role: string) => old?.members.some((m) => m.role === role && !stays(m)) ?? false;
  const [list, sweep] = [next.list.id !== old?.list.id, next.sweep.id !== old?.sweep.id];
  if ((anew || without("phone") || without("kit")) && !list) return false;
  if ((anew || without("phone")) && !sweep) return false;
  if (list && prev?.lists.includes(next.list.id)) return false;
  if (sweep ? prev?.sweeps.includes(next.sweep.id) || next.sweep.key.x === old?.sweep.key.x : next.sweep.key.x !== old?.sweep.key.x || next.sweep.key.y !== old.sweep.key.y) return false;
  const given = (grants: Array<{ to: string }>, all: boolean, roles: string[]) => {
    const to = next.members.filter((m) => roles.includes(m.role) && (all || !old?.members.some((o) => o.kid === m.kid))).map((m) => m.kid);
    return grants.length === to.length && grants.every((g) => to.includes(g.to));
  };
  return given(next.list.grants, list, ["phone", "kit"]) && given(next.sweep.grants, sweep, ["phone"]);
}

// --- changes and bodies ------------------------------------------------------------------------

export interface VaultChange {
  hash: string;
  by: string;
  at: number;
  body: ChangeBody;
}

/**
 * Checks a change. "chain": the rosters so far, the newest last. "last": the last change of that phone that this reader
 * took; none: nothing yet.
 */
export async function readChange(value: unknown, chain: VaultRoster[], last: (kid: string) => { n: number; hash: string } | undefined, now = Date.now()): Promise<VaultRead<VaultChange>> {
  const e = parseEnvelope(value);
  const body = bodyOf(e, "vault.change");
  if (!e || !isChange(body)) return no("malformed");
  const roster = chain.find((r) => r.hash === body.roster);
  if (!roster || roster.vault !== body.vault) return no("roster");
  const signer = memberOf(roster, e.kid);
  if (signer?.role !== "phone") return no("signer");
  const record = await verifyRecord(e, signer.jwk, "vault.change", now);
  if (!record) return no("signature");
  const out = chain.at(-1)!.body.gone.find((g) => g.kid === e.kid);
  if (out && body.n > out.last) return no("late");
  const before = last(e.kid);
  if (body.n !== (before?.n ?? 0) + 1 || body.prev !== before?.hash) return no("order");
  return { ok: true, value: { hash: await vaultHash(e.payload), by: e.kid, at: record.iat, body } };
}

/** Checks the text of a body that a change names as the new one ("ver") of an item. "roster": the one the change names. */
export async function readItem(text: unknown, ver: string, item: string, roster: VaultRoster): Promise<VaultRead<ItemBody>> {
  if (typeof text !== "string" || text.length > VAULT_LIMITS.textChars) return no("malformed");
  if ((await vaultHash(text)) !== ver) return no("hash");
  const body = readPayload(text);
  if (!isItem(body)) return no("malformed");
  if (body.item !== item) return no("item");
  // The title is closed for those who are in now. A secret may be closed for a sweep key from before: its part was taken over as it is.
  const opens = (to: string) => ["phone", "kit"].includes(memberOf(roster, to)?.role ?? "") || roster.sweeps.includes(to);
  if (body.list.key !== roster.body.list.id || !body.parts.every((p) => p.wraps.every((w) => opens(w.to)))) return no("wraps");
  if (!body.card.every((c) => memberOf(roster, c.to)?.role === "service")) return no("wraps");
  return { ok: true, value: body };
}

/** Checks what somebody who wants in says of itself. That it is the device in the person's hand, only its code tells. */
export async function readJoin(value: unknown, now = Date.now()): Promise<VaultRead<JoinBody>> {
  const e = parseEnvelope(value);
  const body = bodyOf(e, "vault.join");
  if (!e || !isJoin(body)) return no("malformed");
  if ((await deviceId(body.jwk)) !== e.kid) return no("signer");
  return (await verifyRecord(e, body.jwk, "vault.join", now)) ? { ok: true, value: body } : no("signature");
}

/**
 * What a phone tells the vault's service ("me"), by the newest roster it knows. A secret is let go, for a request or
 * for a form in the browser, only with the key that is for nothing else ("release"); everything is unlocked only with the strong key; no other key counts for either.
 */
export async function readAnswer(value: unknown, roster: VaultRoster, me: string, options: { now?: number; seen?: NonceCache } = {}): Promise<Verified<ReleaseBody | FillBody | { vault: string }> & { from?: string }> {
  const typ = readPayload(parseEnvelope(value)?.payload ?? "")?.typ;
  const lets = typ === "vault.release" || typ === "vault.fill";
  const keys = new Map<string, { from: string; jwk: PublicJwk }>();
  for (const m of roster.body.members) if (m.role === "phone") keys.set(lets ? await deviceId(m.release!) : m.kid, { from: m.kid, jwk: lets ? m.release! : m.jwk });
  const r = await verifyEnvelope<ReleaseBody | FillBody | { vault: string }>(value, (kid) => keys.get(kid)?.jwk, { aud: me, types: ["vault.release", "vault.fill", "vault.unlock"], ...options });
  if (!r.ok) return r;
  return r.payload.body.vault === roster.vault ? { ...r, from: keys.get(r.kid)!.from } : { ok: false, error: "for another vault" };
}

// --- opening and closing -----------------------------------------------------------------------

/** A list key or the private half of a sweep key, with its id. */
export interface RingKey {
  id: string;
  key: Uint8Array;
}
const hexBytes = (id: string) => Uint8Array.from(id.match(/../g)!, (h) => Number.parseInt(h, 16));
const hexOf = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
export const newVaultId = (): string => hexOf(randomBytes(16));

/** All list keys, or all sweep keys, in one box, the newest first: one opening gives them all. "from" signs the roster it stands in. */
export function closeRing(what: "list" | "sweep", keys: RingKey[], from: string, to: VaultMember): Promise<Box> {
  const plain = new Uint8Array(keys.length * 48);
  keys.forEach((k, i) => {
    plain.set(hexBytes(k.id), i * 48);
    plain.set(k.key, i * 48 + 16);
  });
  return closeBox(WRAP, `${what}\n${keys[0]!.id}`, from, to.kid, to.open.key, plain);
}

export async function openRing(what: "list" | "sweep", id: string, from: string, me: string, open: CryptoKeyLike, box: unknown): Promise<RingKey[] | null> {
  const plain = await openBox(WRAP, `${what}\n${id}`, from, me, open, box);
  if (!plain || plain.length === 0 || plain.length % 48 !== 0) return null;
  const keys = Array.from({ length: plain.length / 48 }, (_, i) => ({ id: hexOf(plain.subarray(i * 48, i * 48 + 16)), key: plain.slice(i * 48 + 16, i * 48 + 48) }));
  return keys[0]!.id === id ? keys : null;
}

/** JSON made longer until it is a multiple of "step" bytes: its length says little of what is in it. */
function filled(value: object, step: number): Uint8Array {
  const size = utf8(JSON.stringify({ ...value, fill: "" })).length;
  return utf8(JSON.stringify({ ...value, fill: "-".repeat((step - (size % step)) % step) }));
}
/** What was closed is read as strictly as what is signed. */
const unfilled = (plain: Uint8Array | null): Record<string, unknown> | null => {
  const value = plain && readPayload(toBase64url(plain));
  if (!value) return null;
  delete value.fill;
  return value;
};

const listHeader = (vault: string, item: string, key: string, n: string) => [CONTENT, "list", vault, item, key, n].join("\n");
const partHeader = (vault: string, item: string, p: Pick<VaultPart, "id" | "kind" | "by" | "n">) => [CONTENT, "part", vault, item, p.id, p.kind, p.by, p.n].join("\n");
const wrapPurpose = (vault: string, item: string, part: string) => [vault, item, part].join("\n");

async function opened(key: Uint8Array, n: string, header: string, c: string): Promise<Record<string, unknown> | null> {
  try {
    return unfilled(await decrypt(await aesKey(key), n, header, c));
  } catch {
    return null;
  }
}

/** The title, account and sites of an item. */
export async function closeList(vault: string, item: string, key: RingKey, value: object): Promise<ItemBody["list"]> {
  const nonce = randomBytes(12);
  const n = toBase64url(nonce);
  return { key: key.id, n, c: await encrypt(await aesKey(key.key), nonce, listHeader(vault, item, key.id, n), filled(value, 1024)) };
}
export const openList = (vault: string, body: ItemBody, key: RingKey) => opened(key.key, body.list.n, listHeader(vault, body.item, body.list.key, body.list.n), body.list.c);

/** Closes one secret with a new key, and that key for each phone, the kit and the sweep key of the newest roster: for nobody else. */
export async function closePart(roster: VaultRoster, item: string, by: string, kind: PartKind, value: object): Promise<VaultPart> {
  const [key, nonce] = [randomBytes(32), randomBytes(12)];
  const head = { id: newVaultId(), kind, by, n: toBase64url(nonce) };
  const c = await encrypt(await aesKey(key), nonce, partHeader(roster.vault, item, head), filled(value, 256));
  const to = [...roster.body.members.filter((m) => m.role !== "service").map((m) => ({ to: m.kid, key: m.open.key })), { to: roster.body.sweep.id, key: roster.body.sweep.key }];
  const wraps = await Promise.all(to.map(async (t) => ({ to: t.to, box: await closeBox(WRAP, wrapPurpose(roster.vault, item, head.id), by, t.to, t.key, key) })));
  return { ...head, c, wraps };
}

/** The key of one secret, with the key it is closed for: a member's, or a sweep key (its id as "to"). */
export async function openWrap(vault: string, item: string, part: VaultPart, to: string, open: CryptoKeyLike): Promise<Uint8Array | null> {
  const wrap = part.wraps.find((w) => w.to === to);
  const key = wrap ? await openBox(WRAP, wrapPurpose(vault, item, part.id), part.by, to, open, wrap.box) : null;
  return key?.length === 32 ? key : null;
}
export const openPart = (vault: string, item: string, part: VaultPart, key: Uint8Array) => opened(key, part.n, partHeader(vault, item, part), part.c);

/** What the service may know of an item that is open to chats. */
export async function closeCard(vault: string, item: string, by: string, to: VaultMember, value: object): Promise<ItemBody["card"][number]> {
  return { to: to.kid, by, box: await closeBox(WRAP, wrapPurpose(vault, item, "card"), by, to.kid, to.open.key, filled(value, 256)) };
}
export async function openCard(vault: string, body: ItemBody, me: string, open: CryptoKeyLike): Promise<Record<string, unknown> | null> {
  const card = body.card.find((c) => c.to === me);
  return card ? unfilled(await openBox(WRAP, wrapPurpose(vault, body.item, "card"), card.by, me, open, card.box)) : null;
}

/** A body as it is sent and named. */
export async function itemText(body: ItemBody): Promise<{ ver: string; text: string }> {
  const text = toBase64url(utf8(JSON.stringify(body)));
  return { ver: await vaultHash(text), text };
}

/** The key of one secret for one request: closed for the key the service made for just that request ("epk" in the question). */
export const closeRelease = (r: Pick<ReleaseBody, "vault" | "req" | "part">, from: string, service: string, epk: PublicJwk, key: Uint8Array): Promise<Box> => closeBox(RELEASE, wrapPurpose(r.vault, r.req, r.part), from, service, epk, key);

/** "from": the member's id, not that of the key which signed the envelope. */
export async function openRelease(r: ReleaseBody, from: string, service: string, request: CryptoKeyLike): Promise<Uint8Array | null> {
  const key = await openBox(RELEASE, wrapPurpose(r.vault, r.req, r.part), from, service, request, r.box);
  return key?.length === 32 ? key : null;
}

/** What goes into one form: account, secret and the code of the moment, closed for the key the service made for just that form. */
export const closeFill = (r: Pick<FillBody, "vault" | "req">, from: string, service: string, epk: PublicJwk, value: object): Promise<Box> => closeBox(RELEASE, wrapPurpose(r.vault, r.req, "fill"), from, service, epk, filled(value, 256));
export async function openFill(r: FillBody, from: string, service: string, request: CryptoKeyLike): Promise<Record<string, unknown> | null> {
  return unfilled(await openBox(RELEASE, wrapPurpose(r.vault, r.req, "fill"), from, service, request, r.box));
}

/** A new password that the browser offers a phone ("vault.offer"), closed for what the phone opens secrets with. "req": the offer's hash. */
export const closeOffer = (vault: string, req: string, service: string, to: VaultMember, value: object): Promise<Box> => closeBox(OFFER, wrapPurpose(vault, req, "save"), service, to.kid, to.open.key, filled(value, 256));
export async function openOffer(vault: string, req: string, service: string, me: string, open: CryptoKeyLike, box: unknown): Promise<Record<string, unknown> | null> {
  return unfilled(await openBox(OFFER, wrapPurpose(vault, req, "save"), service, me, open, box));
}

/** The private half of a sweep key as WebCrypto takes it. */
export const sweepJwk = (key: PublicJwk, half: Uint8Array): PublicJwk & { d: string } => ({ ...key, d: toBase64url(half) });
export const sweepHalf = (jwk: { d: string }): Uint8Array => fromBase64url(jwk.d);
