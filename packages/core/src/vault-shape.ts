/**
 * What the parts of a vault look like (docs/cloud/vault.md). Shape only: who signed it and whether it follows what was
 * there before is in vault.ts. The same rules are in hub/envelope/vault.go and Vault.kt, tried on the same examples
 * (protocol/vectors/vault.json).
 *
 * A name that is not known makes it malformed, unlike in other records: it may be a limit that a newer version set,
 * or something that somebody forgot to close. What is new gets another "v".
 */

import { isDeviceId, validJwk, type PublicJwk } from "./cloud.ts";
import { isObject } from "./payload.ts";
import type { Box } from "./seal.ts";
import { isBase64url } from "./webcrypto.ts";

export type VaultEnvelopeType = "vault.release" | "vault.fill" | "vault.unlock" | "vault.read" | "vault.remove";

export const VAULT_LIMITS = { members: 8, phones: 5, services: 2, gone: 32, items: 200, over: 8, seen: 40, parts: 8, textChars: 32 * 1024, scopeCount: 20, scopeSeconds: 900 } as const;

export type VaultRole = "phone" | "kit" | "service";
export interface VaultMember {
  /** The id of "jwk". */
  kid: string;
  role: VaultRole;
  /** What it signs with: a phone's strong key, the kit's, the service's. */
  jwk: PublicJwk;
  /** A phone's everyday key: it brings and fetches, declines and locks. */
  day?: PublicJwk;
  /** A phone's key that signs "vault.release" and "vault.fill", and nothing else. */
  release?: PublicJwk;
  /** What secrets are closed for. */
  open: { alg: "p256"; key: PublicJwk };
  /** Of a phone: whether its maker vouched for its keys, or only the person. */
  proof?: "hardware" | "word";
  /** Of the kit: when it was tried last. */
  tried?: number;
}
export interface VaultGrant {
  to: string;
  box: Box;
}
export interface RosterBody {
  v: 1;
  /** Not in the first one, whose hash the id is made of. */
  vault?: string;
  n: number;
  prev?: string;
  /** The hash of another roster after the same one, which this one joins again. */
  also?: string;
  members: VaultMember[];
  gone: Array<{ kid: string; last: number }>;
  list: { id: string; grants: VaultGrant[] };
  sweep: { id: string; key: PublicJwk; grants: VaultGrant[] };
}
export interface ChangeItem {
  item: string;
  ver?: string;
  over: string[];
  gone?: true;
  same?: true;
}
export interface ChangeBody {
  v: 1;
  vault: string;
  roster: string;
  n: number;
  prev?: string;
  seen: Array<{ kid: string; n: number; hash: string }>;
  items: ChangeItem[];
}
export type PartKind = "password" | "api" | "totp" | "note";
export interface VaultPart {
  id: string;
  kind: PartKind;
  by: string;
  n: string;
  c: string;
  wraps: VaultGrant[];
}
export interface ItemBody {
  v: 1;
  item: string;
  list: { key: string; n: string; c: string };
  parts: VaultPart[];
  card: Array<{ to: string; by: string; box: Box }>;
}
export interface JoinBody {
  v: 1;
  role: "phone" | "service";
  jwk: PublicJwk;
  day?: PublicJwk;
  release?: PublicJwk;
  open: { alg: "p256"; key: PublicJwk };
  /** The certificates by which the phone's maker vouches for each key, the key's own first (DER). */
  proof?: { jwk: string[]; release: string[]; open: string[] };
}
export interface ReleaseBody {
  vault: string;
  req: string;
  item: string;
  ver: string;
  part: string;
  scope: { count: number; seconds: number };
  box: Box;
}
/** What a phone lets go for one form in the Mac's browser. Which item it is from, it does not say. */
export interface FillBody {
  vault: string;
  req: string;
  box: Box;
}

/** An object with these names, and of the others only those in "may". */
const has = (v: unknown, need: string, may = ""): v is Record<string, unknown> => {
  if (!isObject(v)) return false;
  const [must, can] = [need.split(" "), may.split(" ")];
  return must.every((k) => Object.hasOwn(v, k)) && Object.keys(v).every((k) => must.includes(k) || can.includes(k));
};
const listOf = (v: unknown, most: number, each: (e: unknown) => boolean, least = 0): v is unknown[] => Array.isArray(v) && v.length >= least && v.length <= most && v.every(each);
const once = (names: unknown[]) => new Set(names).size === names.length;
const named = (list: unknown, name: string) => (list as Array<Record<string, unknown>>).map((e) => e[name]);
/** A whole number: readPayload lets no other through. */
const from = (v: unknown, least: number, most = Number.MAX_SAFE_INTEGER): v is number => typeof v === "number" && v >= least && v <= most;

export const isVaultId = (v: unknown): v is string => typeof v === "string" && /^v_[A-Za-z0-9_-]{22}$/.test(v);
/** The id of an item, a part, a list key or a sweep key. */
export const isHex = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{32}$/.test(v);
export const isHash = (v: unknown): v is string => isBase64url(v) && v.length === 43;
const isNonce = (v: unknown) => isBase64url(v) && v.length === 16;
const isCipher = (v: unknown) => isBase64url(v) && v.length > 0;
const isKey = (v: unknown): v is PublicJwk => has(v, "kty crv x y") && validJwk(v);
const isBox = (v: unknown): v is Box => has(v, "epk n c") && isKey(v.epk) && isNonce(v.n) && isCipher(v.c);
const isOpen = (v: unknown) => has(v, "alg key") && v.alg === "p256" && isKey(v.key);
const isGrant = (to: (v: unknown) => boolean) => (v: unknown) => has(v, "to box") && to(v.to) && isBox(v.box);

function isMember(m: unknown): boolean {
  if (!isObject(m)) return false;
  if (m.role !== "phone" && m.role !== "kit" && m.role !== "service") return false;
  if (!has(m, m.role === "phone" ? "kid role jwk day release open proof" : "kid role jwk open", m.role === "kit" ? "tried" : "") || !isDeviceId(m.kid) || !isKey(m.jwk) || !isOpen(m.open)) return false;
  if (m.tried !== undefined && !from(m.tried, 1)) return false;
  return m.role !== "phone" || (isKey(m.day) && isKey(m.release) && (m.proof === "hardware" || m.proof === "word"));
}

/** Every public key of a member. */
export const keysOf = (m: VaultMember): PublicJwk[] => [m.jwk, m.open.key, ...(m.day ? [m.day] : []), ...(m.release ? [m.release] : [])];

/** That each "kid" is the one its key gives is looked at in vault.ts, with the signature. */
export function isRoster(b: unknown): b is RosterBody {
  if (!has(b, "v n members gone list sweep", "vault prev also") || b.v !== 1 || !from(b.n, 1)) return false;
  // The first one has no id yet, and nothing before it.
  if (b.n === 1 ? b.vault !== undefined || b.prev !== undefined || b.also !== undefined : !isVaultId(b.vault) || !isHash(b.prev)) return false;
  if (b.also !== undefined && (!isHash(b.also) || b.also === b.prev)) return false;
  if (!listOf(b.members, VAULT_LIMITS.members, isMember, 1)) return false;
  const members = b.members as VaultMember[];
  const count = (role: VaultRole) => members.filter((m) => m.role === role).length;
  if (count("phone") < 1 || count("phone") > VAULT_LIMITS.phones || count("kit") > 1 || count("service") > VAULT_LIMITS.services) return false;
  if (!listOf(b.gone, VAULT_LIMITS.gone, (g) => has(g, "kid last") && isDeviceId(g.kid) && from(g.last, 0))) return false;
  if (!once([...named(members, "kid"), ...named(b.gone, "kid")])) return false;
  const isRing = (r: unknown, more: string) => has(r, `id grants${more}`) && isHex(r.id) && listOf(r.grants, VAULT_LIMITS.members, isGrant(isDeviceId)) && once(named(r.grants, "to"));
  if (!isRing(b.list, "") || !isRing(b.sweep, " key") || !isKey((b.sweep as RosterBody["sweep"]).key)) return false;
  // One key does one thing for one member.
  return once([...members.flatMap(keysOf), (b.sweep as RosterBody["sweep"]).key].map((k) => k.x));
}

export function isChange(b: unknown): b is ChangeBody {
  if (!has(b, "v vault roster n seen items", "prev") || b.v !== 1 || !isVaultId(b.vault) || !isHash(b.roster) || !from(b.n, 1)) return false;
  if (b.n === 1 ? b.prev !== undefined : !isHash(b.prev)) return false;
  if (!listOf(b.seen, VAULT_LIMITS.seen, (s) => has(s, "kid n hash") && isDeviceId(s.kid) && from(s.n, 1) && isHash(s.hash)) || !once(named(b.seen, "kid"))) return false;
  if (!listOf(b.items, VAULT_LIMITS.items, isChangeItem, 1) || !once(named(b.items, "item"))) return false;
  // One body belongs to one item, and does not take the place of itself.
  const items = b.items as ChangeItem[];
  return once(items.flatMap((i) => [...(i.ver === undefined ? [] : [i.ver]), ...i.over]));
}

function isChangeItem(i: unknown): boolean {
  if (!has(i, "item over", "ver gone same") || !isHex(i.item) || !listOf(i.over, VAULT_LIMITS.over, isHash)) return false;
  // Deleting names what it deletes; the same again has something it is the same as.
  if (i.gone !== undefined) return i.gone === true && i.ver === undefined && i.same === undefined && i.over.length > 0;
  return isHash(i.ver) && (i.same === undefined || (i.same === true && i.over.length > 0));
}

/** A wrap is for a member, or for a sweep key by its id. */
const isWrap = isGrant((to) => isDeviceId(to) || isHex(to));
const PART_KINDS: readonly unknown[] = ["password", "api", "totp", "note"] satisfies PartKind[];

export function isItem(b: unknown): b is ItemBody {
  if (!has(b, "v item list parts card") || b.v !== 1 || !isHex(b.item)) return false;
  if (!has(b.list, "key n c") || !isHex(b.list.key) || !isNonce(b.list.n) || !isCipher(b.list.c)) return false;
  const isPart = (p: unknown) =>
    has(p, "id kind by n c wraps") && isHex(p.id) && PART_KINDS.includes(p.kind) && isDeviceId(p.by) && isNonce(p.n) && isCipher(p.c) && listOf(p.wraps, VAULT_LIMITS.members, isWrap, 1) && once(named(p.wraps, "to"));
  if (!listOf(b.parts, VAULT_LIMITS.parts, isPart) || !once(named(b.parts, "id"))) return false;
  return listOf(b.card, VAULT_LIMITS.services, (c) => has(c, "to by box") && isDeviceId(c.to) && isDeviceId(c.by) && isBox(c.box)) && once(named(b.card, "to"));
}

export function isJoin(b: unknown): b is JoinBody {
  if (!isObject(b)) return false;
  const phone = b.role === "phone";
  if (!(phone ? has(b, "v role jwk day release open", "proof") : has(b, "v role jwk open")) || b.v !== 1 || !(phone || b.role === "service") || !isKey(b.jwk) || !isOpen(b.open)) return false;
  const join = b as unknown as JoinBody;
  if (!phone) return join.jwk.x !== join.open.key.x;
  const isChain = (c: unknown) => listOf(c, 8, isCipher, 1);
  if (b.proof !== undefined && !(has(b.proof, "jwk release open") && [b.proof.jwk, b.proof.release, b.proof.open].every(isChain))) return false;
  return isKey(b.day) && isKey(b.release) && once([join.jwk, b.day, b.release, join.open.key].map((k) => k.x));
}

/** Whether the body of an envelope for the vault has all it takes; true for one of another type. */
export function isVaultBody(typ: unknown, b: unknown): boolean {
  switch (typ) {
    case "vault.unlock":
    case "vault.read":
    case "vault.remove":
      return has(b, "vault") && isVaultId(b.vault);
    case "vault.release":
      return (
        has(b, "vault req item ver part scope box") && isVaultId(b.vault) && isHash(b.req) && isHex(b.item) && isHash(b.ver) && isHex(b.part) && isBox(b.box) &&
        has(b.scope, "count seconds") && from(b.scope.count, 1, VAULT_LIMITS.scopeCount) && from(b.scope.seconds, 1, VAULT_LIMITS.scopeSeconds)
      );
    case "vault.fill":
      return has(b, "vault req box") && isVaultId(b.vault) && isHash(b.req) && isBox(b.box);
    default:
      return true;
  }
}
