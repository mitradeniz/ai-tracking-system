/**
 * Makes protocol/vectors/vault.json: rosters, changes, items, joins and envelopes of a made-up vault, right and wrong ones,
 * with keys that are made anew each time and used nowhere else. Run it only when the format changes, and then in every
 * language that reads it: npx tsx scripts/vault-vectors.ts
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  closeCard,
  closeList,
  closeFill,
  closeOffer,
  closePart,
  closeRelease,
  closeRing,
  deviceCode,
  deviceId,
  exportPrivateJwk,
  exportPublicJwk,
  generateDeviceKey,
  generateEncKey,
  itemText,
  newPayload,
  newVaultId,
  readRoster,
  signEnvelope,
  signRecord,
  sweepHalf,
  toBase64url,
  vaultCode,
  vaultHash,
  type ChangeBody,
  type ChangeItem,
  type CryptoKeyLike,
  type Envelope,
  type EnvelopeType,
  type ItemBody,
  type PublicJwk,
  type RecordType,
  type RingKey,
  type RosterBody,
  type VaultMember,
  type VaultProblem,
  type VaultRoster,
} from "../packages/core/src/index.ts";

const NOW = 1_800_000_001_000;
const AT = NOW - 1_000;

interface Pair {
  sign: CryptoKeyLike;
  jwk: PublicJwk;
  full: PublicJwk & { d: string };
  kid: string;
}
async function pair(what: "sign" | "open"): Promise<Pair> {
  const p = await (what === "sign" ? generateDeviceKey(true) : generateEncKey(true));
  const jwk = await exportPublicJwk(p.publicKey);
  return { sign: p.privateKey, jwk, full: await exportPrivateJwk(p.privateKey), kid: await deviceId(jwk) };
}
interface Who {
  strong: Pair;
  day: Pair;
  release: Pair;
  open: Pair;
}
const who = async (): Promise<Who> => ({ strong: await pair("sign"), day: await pair("sign"), release: await pair("sign"), open: await pair("open") });
const [a, b, c, kit, kit2, service, stranger] = [await who(), await who(), await who(), await who(), await who(), await who(), await who()];

const phone = (w: Who): VaultMember => ({ kid: w.strong.kid, role: "phone", jwk: w.strong.jwk, day: w.day.jwk, release: w.release.jwk, open: { alg: "p256", key: w.open.jwk }, proof: "hardware" });
const plain = (w: Who, role: "kit" | "service"): VaultMember => ({ kid: w.strong.kid, role, jwk: w.strong.jwk, open: { alg: "p256", key: w.open.jwk } });

const [A, B, C, KIT, KIT2, SERVICE] = [phone(a), phone(b), phone(c), plain(kit, "kit"), plain(kit2, "kit"), plain(service, "service")];

interface Ring extends RingKey {
  jwk?: PublicJwk & { d: string };
}
const listKey = (n: number): Ring => ({ id: newVaultId(), key: new Uint8Array(32).map((_, i) => (i * 7 + n) & 255) });
const sweepKey = async (): Promise<Ring> => {
  const p = await pair("open");
  return { id: newVaultId(), key: sweepHalf(p.full), jwk: p.full };
};
const [list1, list2, list3, list4] = [listKey(1), listKey(2), listKey(3), listKey(4)];
const [sweep1, sweep2, sweep3, sweep4] = [await sweepKey(), await sweepKey(), await sweepKey(), await sweepKey()];
const publicOf = (r: Ring): PublicJwk => ({ kty: "EC", crv: "P-256", x: r.jwk!.x, y: r.jwk!.y });

const grants = async (what: "list" | "sweep", keys: Ring[], from: Who, to: VaultMember[]) => Promise.all(to.map(async (m) => ({ to: m.kid, box: await closeRing(what, keys, from.strong.kid, m) })));
interface Make {
  members: VaultMember[];
  gone?: RosterBody["gone"];
  lists: Ring[];
  sweeps: Ring[];
  /** Who gets the keys in this one. */
  list: VaultMember[];
  sweep: VaultMember[];
  by: Who;
}
const rosterBody = async (prev: VaultRoster | null, m: Make): Promise<RosterBody> => ({
  v: 1,
  ...(prev && { vault: prev.vault }),
  n: (prev?.body.n ?? 0) + 1,
  ...(prev && { prev: prev.hash }),
  members: m.members,
  gone: m.gone ?? [],
  list: { id: m.lists[0]!.id, grants: await grants("list", m.lists, m.by, m.list) },
  sweep: { id: m.sweeps[0]!.id, key: publicOf(m.sweeps[0]!), grants: await grants("sweep", m.sweeps, m.by, m.sweep) },
});
const record = (by: Pair, typ: RecordType, body: unknown, at = AT): Promise<Envelope> => signRecord(by.sign, by.kid, typ, body, at);

// --- rosters -------------------------------------------------------------------------------------

interface RosterCase {
  name: string;
  /** The name of the one before it; missing: none. */
  prev?: string;
  record: Envelope;
  hash?: string;
  vault?: string;
  error?: VaultProblem;
}
const rosters: { valid: RosterCase[]; invalid: RosterCase[] } = { valid: [], invalid: [] };
const made = new Map<string, VaultRoster>();
async function good(name: string, prev: string | undefined, by: Pair, body: RosterBody): Promise<VaultRoster> {
  const e = await record(by, "vault.roster", body);
  const r = await readRoster(e, prev ? made.get(prev)! : null, NOW);
  if (!r.ok) throw new Error(`${name}: ${r.error}`);
  if (!made.has(name)) made.set(name, r.value);
  rosters.valid.push({ name, ...(prev && { prev }), record: e, hash: r.value.hash, vault: r.value.vault });
  return r.value;
}

const body1 = await rosterBody(null, { members: [A, KIT], lists: [list1], sweeps: [sweep1], list: [A, KIT], sweep: [A], by: a });
const r1 = await good("first", undefined, a.strong, body1);
const withB: Make = { members: [A, KIT, B], lists: [list1], sweeps: [sweep1], list: [B], sweep: [B], by: a };
const body2 = await rosterBody(r1, withB);
const r2 = await good("a second phone", "first", a.strong, body2);
const withService: Make = { members: [A, KIT, B, SERVICE], lists: [list1], sweeps: [sweep1], list: [], sweep: [], by: b };
const body3 = await rosterBody(r2, withService);
const r3 = await good("the service, let in by the second phone", "a second phone", b.strong, body3);
const goneB = [{ kid: B.kid, last: 2 }];
const withoutB: Make = { members: [A, { ...KIT, tried: AT }, SERVICE], gone: goneB, lists: [list2, list1], sweeps: [sweep2, sweep1], list: [A, KIT], sweep: [A], by: a };
const body4 = await rosterBody(r3, withoutB);
const r4 = await good("a phone is out, and the kit was tried", "the service, let in by the second phone", a.strong, body4);
const recovery: Make = { members: [C, KIT2], gone: [...goneB, { kid: A.kid, last: 3 }, { kid: KIT.kid, last: 0 }, { kid: SERVICE.kid, last: 0 }], lists: [list3, list2, list1], sweeps: [sweep3], list: [C, KIT2], sweep: [C], by: kit };
const body5 = await rosterBody(r4, recovery);
await good("recovery: the kit lets one phone in, with a new kit", "a phone is out, and the kit was tried", kit.strong, body5);
await good("no kit any more", "a second phone", a.strong, await rosterBody(r2, { members: [A, B], gone: [{ kid: KIT.kid, last: 0 }], lists: [list2, list1], sweeps: [sweep1], list: [A, B], sweep: [], by: a }));
await good("a phone takes itself out", "a second phone", a.strong, await rosterBody(r2, { members: [KIT, B], gone: [{ kid: A.kid, last: 0 }], lists: [list2, list1], sweeps: [sweep2, sweep1], list: [KIT, B], sweep: [B], by: a }));
// Two after the same one, and one that joins them: with only those that both have.
const fork = await good("another one after the first", "a second phone", b.strong, await rosterBody(r2, { members: [A, KIT, B, C], lists: [list1], sweeps: [sweep1], list: [C], sweep: [C], by: b }));
const joining: Make = { members: [A, KIT, B], gone: [{ kid: SERVICE.kid, last: 0 }, { kid: C.kid, last: 0 }], lists: [list4, list1], sweeps: [sweep4, sweep1], list: [A, KIT, B], sweep: [A, B], by: a };
const joined: RosterBody = { ...(await rosterBody(r3, joining)), also: fork.hash };
const joinedRecord = await record(a.strong, "vault.roster", joined);
for (const prev of ["the service, let in by the second phone", "another one after the first"]) {
  const r = await readRoster(joinedRecord, made.get(prev)!, NOW);
  if (!r.ok) throw new Error(`joined: ${r.error}`);
  made.set("joined", r.value);
  rosters.valid.push({ name: `joined, seen from: ${prev}`, prev, record: joinedRecord, hash: r.value.hash, vault: r.value.vault });
}

const bad = async (error: VaultProblem, name: string, prev: string | undefined, by: Pair, body: unknown, at = AT, typ: RecordType = "vault.roster") => void rosters.invalid.push({ name, ...(prev && { prev }), record: await record(by, typ, body, at), error });
const [m1, m2] = [body1.members[0]!, body1.members[1]!];
const first = (over: object) => ({ ...body1, ...over });
const box = body1.list.grants[0]!.box;
const without = (o: object, name: string) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== name));

for (const [name, body] of [
  ["a name nobody knows", first({ note: "x" })],
  ["another version", first({ v: 2 })],
  ["without a list key", without(body1, "list")],
  ["the first with an id", first({ vault: r1.vault })],
  ["the first with one before it", first({ prev: r1.hash })],
  ["numbered 0", first({ n: 0 })],
  ["nobody in it", first({ members: [] })],
  ["only a kit", first({ members: [m2] })],
  ["somebody twice", first({ members: [m1, m2, m1] })],
  ["a role nobody knows", first({ members: [m1, { ...m2, role: "computer" }] })],
  ["a role that is a word of the language", first({ members: [m1, { ...m2, role: "constructor" }] })],
  ["a phone without its everyday key", first({ members: [without(m1, "day"), m2] })],
  ["a phone without a key for letting go", first({ members: [without(m1, "release"), m2] })],
  ["a phone that says nothing of its proof", first({ members: [without(m1, "proof"), m2] })],
  ["a proof nobody knows", first({ members: [{ ...m1, proof: "software" }, m2] })],
  ["a kit with an everyday key", first({ members: [m1, { ...m2, day: stranger.day.jwk }] })],
  ["a phone with a time of a trial", first({ members: [{ ...m1, tried: AT }, m2] })],
  ["an algorithm nobody knows", first({ members: [{ ...m1, open: { ...m1.open, alg: "rsa3072" } }, m2] })],
  ["a key beside the curve", first({ members: [{ ...m1, open: { alg: "p256", key: { ...m1.open.key, y: m1.open.key.x } } }, m2] })],
  ["a private key in it", first({ members: [{ ...m1, open: { alg: "p256", key: { ...m1.open.key, d: "A".repeat(43) } } }, m2] })],
  ["an id that is not of its key", first({ members: [{ ...m1, kid: stranger.strong.kid }, m2] })],
  ["one key for two things", first({ members: [{ ...m1, release: m1.jwk }, m2] })],
  ["the sweep key is somebody's", first({ sweep: { ...body1.sweep, key: m1.open.key } })],
  ["a list key without a proper id", first({ list: { ...body1.list, id: "x" } })],
  ["a grant that is not closed", first({ list: { ...body1.list, grants: [{ to: A.kid, box: { ...box, c: "" } }, body1.list.grants[1]] } })],
  ["a grant with something beside it", first({ list: { ...body1.list, grants: [{ ...body1.list.grants[0], key: "x" }, body1.list.grants[1]] } })],
  ["a grant twice", first({ list: { ...body1.list, grants: [body1.list.grants[0], body1.list.grants[0]] } })],
  ["gone and in it", first({ gone: [{ kid: A.kid, last: 0 }] })],
  ["null for what is left out", first({ also: null })],
] as Array<[string, object]>)
  await bad("malformed", name, undefined, a.strong, body);
await bad("malformed", "another record", undefined, a.strong, body1, AT, "vault.join");
await bad("malformed", "the second without an id", "first", a.strong, without(body2, "vault"));
await bad("malformed", "the second without the one before it", "first", a.strong, without(body2, "prev"));
await bad("malformed", "joined with the one before it", "first", a.strong, { ...body2, also: body2.prev });
await bad("malformed", "an id that was gone comes back", "a phone is out, and the kit was tried", a.strong, await rosterBody(r4, { ...withoutB, members: [...body4.members, B], gone: goneB, list: [B], sweep: [B] }));
await bad("malformed", "two kits", "first", a.strong, { ...body2, members: [A, KIT, KIT2] });

await bad("signer", "signed by somebody else", undefined, stranger.strong, body1);
await bad("signer", "the first, signed by the kit", undefined, kit.strong, body1);
await bad("signer", "signed by the one who wants in", "first", b.strong, body2);
await bad("signer", "signed with the everyday key", "first", a.day, body2);
await bad("signer", "signed with the key for letting go", "first", a.release, body2);
await bad("signer", "signed by the service", "the service, let in by the second phone", service.strong, body4);
await bad("signer", "signed by a phone that is out", "a phone is out, and the kit was tried", b.strong, await rosterBody(r4, { ...withoutB, members: [...body4.members, C], list: [C], sweep: [C], by: b }));
await bad("signer", "two joined by the kit", "the service, let in by the second phone", kit.strong, joined);
rosters.invalid.push({ name: "signed with another key under this id", prev: "first", record: { ...(await record(stranger.strong, "vault.roster", body2)), kid: A.kid }, error: "signature" });
rosters.invalid.push({ name: "changed after it was signed", prev: "first", record: { ...(await record(a.strong, "vault.roster", body2)), payload: (await record(a.strong, "vault.roster", { ...body2, members: [A, KIT, { ...B, proof: "word" }] })).payload }, error: "signature" });
{
  // Signed as an envelope is: the same bytes, another beginning.
  const e = await signEnvelope(a.strong.sign, a.strong.kid, { typ: "vault.roster", iat: AT, body: body1 } as never);
  rosters.invalid.push({ name: "signed as an envelope", record: e, error: "signature" });
}
await bad("signature", "from the future", undefined, a.strong, body1, NOW + 61_000);

await bad("order", "the first of a vault that is there", "first", a.strong, body1);
await bad("order", "the second as the first", undefined, a.strong, body2);
await bad("order", "a number left out", "first", a.strong, { ...body2, n: 3 });
await bad("order", "not after the newest", "the service, let in by the second phone", a.strong, body2);
await bad("order", "after another one", "first", a.strong, { ...body2, prev: r2.hash });
await bad("order", "of another vault", "first", a.strong, { ...body2, vault: `v_${"A".repeat(22)}` });
await bad("order", "joined, but neither is this one", "first", a.strong, joined);
await bad("order", "joined with a number that is not above both", "the service, let in by the second phone", a.strong, { ...joined, n: 3 });

await bad("members", "the first with a second phone", undefined, a.strong, await rosterBody(null, { ...withB, list: [A, KIT, B], sweep: [A, B] }));
await bad("members", "the first with the service", undefined, a.strong, { ...body1, members: [A, KIT, SERVICE] });
await bad("members", "a phone missing without a word", "a second phone", a.strong, await rosterBody(r2, { ...withoutB, members: [A, KIT], gone: [] }));
await bad("members", "somebody gone who was not there", "first", a.strong, { ...body2, gone: [{ kid: C.kid, last: 0 }] });
await bad("members", "one that was gone is forgotten", "a phone is out, and the kit was tried", a.strong, { ...(await rosterBody(r4, { ...withoutB, list: [], sweep: [] })), gone: [] });
await bad("members", "the last change of one that is gone is moved", "a phone is out, and the kit was tried", a.strong, { ...(await rosterBody(r4, { ...withoutB, list: [], sweep: [] })), gone: [{ kid: B.kid, last: 9 }] });
await bad("members", "a kit with changes", "a second phone", a.strong, await rosterBody(r2, { members: [A, B], gone: [{ kid: KIT.kid, last: 1 }], lists: [list2, list1], sweeps: [sweep1], list: [A, B], sweep: [], by: a }));
await bad("members", "another opening key for a phone that is in", "a second phone", a.strong, await rosterBody(r2, { ...withB, members: [A, KIT, { ...B, open: { alg: "p256", key: stranger.open.jwk } }], list: [], sweep: [] }));
await bad("members", "a phone becomes the service", "a second phone", a.strong, { ...body3, members: [A, KIT, { kid: B.kid, role: "service", jwk: B.jwk, open: B.open }] });
await bad("members", "a phone's proof gets better by itself", "a second phone", a.strong, await rosterBody(r2, { ...withB, members: [A, KIT, { ...B, proof: "word" }], list: [], sweep: [] }));
await bad("members", "the trial of the kit is taken back", "a phone is out, and the kit was tried", a.strong, await rosterBody(r4, { ...withoutB, members: [A, KIT, SERVICE], list: [], sweep: [] }));
const kitBody = (over: Partial<Make>) => rosterBody(r4, { ...recovery, ...over });
await bad("members", "the kit lets two phones in", "a phone is out, and the kit was tried", kit.strong, await kitBody({ members: [C, phone(stranger), KIT2], list: [C, phone(stranger), KIT2], sweep: [C, phone(stranger)] }));
await bad("members", "the kit lets a service in", "a phone is out, and the kit was tried", kit.strong, await kitBody({ members: [C, KIT2, plain(stranger, "service")] }));
await bad("members", "the kit stays after it was used", "a phone is out, and the kit was tried", kit.strong, await kitBody({ members: [C, { ...KIT, tried: AT }], gone: recovery.gone!.filter((g) => g.kid !== KIT.kid), list: [C] }));
await bad("members", "the kit makes no new kit", "a phone is out, and the kit was tried", kit.strong, await kitBody({ members: [C], list: [C] }));
await bad("members", "the kit only takes a phone out", "a second phone", kit.strong, await rosterBody(r2, { members: [A, KIT2], gone: [{ kid: B.kid, last: 0 }, { kid: KIT.kid, last: 0 }], lists: [list2, list1], sweeps: [sweep2], list: [A, KIT2], sweep: [A], by: kit }));
await bad("members", "joined with one that only this side has", "the service, let in by the second phone", a.strong, { ...(await rosterBody(r3, { ...joining, members: [A, KIT, B, C], gone: [{ kid: SERVICE.kid, last: 0 }], list: [A, KIT, B, C], sweep: [A, B, C] })), also: fork.hash });

await bad("keys", "the old list key after a phone went", "a second phone", a.strong, await rosterBody(r2, { ...withoutB, members: [A, KIT], lists: [list1], sweeps: [sweep2, sweep1], list: [] }));
await bad("keys", "the old sweep key after a phone went", "a second phone", a.strong, await rosterBody(r2, { ...withoutB, members: [A, KIT], sweeps: [sweep1], sweep: [] }));
await bad("keys", "an earlier list key again", "a phone is out, and the kit was tried", a.strong, await rosterBody(r4, { ...withoutB, lists: [list1], list: [A, KIT], sweep: [] }));
await bad("keys", "an earlier sweep key again", "a phone is out, and the kit was tried", a.strong, await rosterBody(r4, { ...withoutB, sweeps: [sweep1], list: [], sweep: [A] }));
await bad("keys", "another sweep key under the same id", "first", a.strong, { ...body2, sweep: { ...body2.sweep, key: publicOf(sweep2) } });
await bad("keys", "the same sweep key under another id", "a second phone", a.strong, { ...(await rosterBody(r2, { ...withoutB, members: [A, KIT], sweeps: [{ ...sweep1, id: newVaultId() }] })) });
await bad("keys", "a new phone without the list key", "first", a.strong, { ...body2, list: { ...body2.list, grants: [] } });
await bad("keys", "a list key for the service", "a second phone", b.strong, await rosterBody(r2, { ...withService, list: [SERVICE] }));
await bad("keys", "a list key for somebody who is not in it", "first", a.strong, await rosterBody(r1, { ...withB, list: [B, C] }));
await bad("keys", "a sweep key for the kit", undefined, a.strong, await rosterBody(null, { members: [A, KIT], lists: [list1], sweeps: [sweep1], list: [A, KIT], sweep: [A, KIT], by: a }));
await bad("keys", "after recovery the sweep key of before", "a phone is out, and the kit was tried", kit.strong, await kitBody({ sweeps: [sweep2, sweep1] }));
await bad("keys", "joined with the list key of before", "the service, let in by the second phone", a.strong, { ...(await rosterBody(r3, { ...joining, lists: [list1], list: [] })), also: fork.hash });

// --- items ---------------------------------------------------------------------------------------

interface ItemCase {
  name: string;
  roster: string;
  item: string;
  ver: string;
  text: string;
  /** What is in it, for those who may open it. */
  content?: { list: object; parts: object[]; card?: object };
  error?: VaultProblem;
}
const items: { valid: ItemCase[]; invalid: ItemCase[] } = { valid: [], invalid: [] };
const [item1, item2] = [newVaultId(), newVaultId()];
const title1 = { title: "Example shop", account: "me@example.com", sites: ["https://shop.example.com"], apps: [], tags: [], changed: AT };
const secret1 = { secret: "made-up password: ğüşiöç 1", at: AT };
const totp1 = { secret: "MADEUPTOTPSECRET", digits: 6, period: 30, at: AT };
const title2 = { title: "Example API", account: "", sites: [], apps: [], tags: ["work"], changed: AT };
const secret2 = { secret: "made-up-api-key-for-tests", at: AT };
const card2 = { title: "Example API", part: "", hosts: ["api.example.com"], methods: ["GET"], paths: ["/v1/"], header: "Authorization" };
const add = async (name: string, roster: string, item: string, body: ItemBody, content: ItemCase["content"]) => {
  const t = await itemText(body);
  items.valid.push({ name, roster, item, ...t, content });
  return t;
};
const [SERVICE_IN, B_OUT] = ["the service, let in by the second phone", "a phone is out, and the kit was tried"];
const [pass, totp] = [await closePart(r3, item1, A.kid, "password", secret1), await closePart(r3, item1, A.kid, "totp", totp1)];
const own: ItemBody = { v: 1, item: item1, list: await closeList(r3.vault, item1, list1, title1), parts: [pass, totp], card: [] };
const ownText = await add("a password and a one-time code", SERVICE_IN, item1, own, { list: title1, parts: [secret1, totp1] });
const api = await closePart(r3, item2, B.kid, "api", secret2);
const cardFor = { ...card2, part: api.id };
const open: ItemBody = { v: 1, item: item2, list: await closeList(r3.vault, item2, list1, title2), parts: [api], card: [await closeCard(r3.vault, item2, B.kid, SERVICE, cardFor)] };
const openText = await add("open to chats", SERVICE_IN, item2, open, { list: title2, parts: [secret2], card: cardFor });
// B is out: the title is closed anew, the secret is taken over as it is, but for what was for B.
const renamed = { ...title1, title: "Example shop, new" };
const kept = [pass, totp].map((p) => ({ ...p, wraps: p.wraps.filter((w) => w.to !== B.kid) }));
const later: ItemBody = { ...own, list: await closeList(r4.vault, item1, list2, renamed), parts: kept };
const laterText = await add("a new title after a phone went, the secret as it was", B_OUT, item1, later, { list: renamed, parts: [secret1, totp1] });
await add("no secret yet", SERVICE_IN, item1, { ...own, parts: [] }, { list: title1, parts: [] });

const wrong = async (error: VaultProblem, name: string, body: object, roster = SERVICE_IN, item = item1) => void items.invalid.push({ name, roster, item, ...(await itemText(body as ItemBody)), error });
for (const [name, body] of [
  ["a name nobody knows", { ...own, title: "Example shop" }],
  ["another version", { ...own, v: 2 }],
  ["without a card list", without(own, "card")],
  ["an id that is none", { ...own, item: "shop" }],
  ["a part of a kind nobody knows", { ...own, parts: [{ ...pass, kind: "card" }] }],
  ["a part twice", { ...own, parts: [pass, pass] }],
  ["a part that nobody can open", { ...own, parts: [{ ...pass, wraps: [] }] }],
  ["a part that is not closed", { ...own, parts: [{ ...pass, c: "" }] }],
  ["a part with its secret beside it", { ...own, parts: [{ ...pass, secret: "x" }] }],
  ["a wrap twice", { ...own, parts: [{ ...pass, wraps: [pass.wraps[0], pass.wraps[0]] }] }],
  ["a nonce that is too short", { ...own, list: { ...own.list, n: "AAAA" } }],
  ["nine parts", { ...own, parts: Array.from({ length: 9 }, () => ({ ...pass, id: newVaultId() })) }],
] as Array<[string, object]>)
  await wrong("malformed", name, body);
await wrong("malformed", "longer than a body may be", { ...own, list: { ...own.list, c: toBase64url(new Uint8Array(24_000)) } });
items.invalid.push({ name: "another text than the change names", roster: SERVICE_IN, item: item1, ver: ownText.ver, text: openText.text, error: "hash" });
items.invalid.push({ name: "the same bytes in another spelling", roster: SERVICE_IN, item: item1, ver: ownText.ver, text: `${ownText.text}=`, error: "hash" });
await wrong("item", "the body of another item", open);
await wrong("wraps", "a secret for the service", { ...own, parts: [{ ...pass, wraps: [...pass.wraps, { to: SERVICE.kid, box: pass.wraps[0]!.box }] }] });
await wrong("wraps", "a secret for a stranger", { ...own, parts: [{ ...pass, wraps: [...pass.wraps, { to: stranger.strong.kid, box: pass.wraps[0]!.box }] }] });
await wrong("wraps", "a secret for a sweep key nobody made", { ...own, parts: [{ ...pass, wraps: [{ to: newVaultId(), box: pass.wraps[0]!.box }] }] });
await wrong("wraps", "a secret for a phone that is out", { ...later, parts: [pass] }, B_OUT);
await wrong("wraps", "a title under the list key of before", { ...later, list: own.list }, B_OUT);
await wrong("wraps", "a card for a phone", { ...own, card: [{ ...open.card[0]!, to: B.kid }] });

// --- changes -------------------------------------------------------------------------------------

interface ChangeCase {
  name: string;
  /** The names of the rosters so far. */
  chain: string[];
  /** What this reader took last of each phone. */
  last: Record<string, { n: number; hash: string }>;
  record: Envelope;
  hash?: string;
  error?: VaultProblem;
}
const changes: { valid: ChangeCase[]; invalid: ChangeCase[] } = { valid: [], invalid: [] };
const upTo3 = ["first", "a second phone", SERVICE_IN];
const upTo4 = [...upTo3, B_OUT];
const change = (roster: VaultRoster, n: number, prev: string | undefined, list: ChangeItem[], seen: ChangeBody["seen"] = []): ChangeBody => ({ v: 1, vault: roster.vault, roster: roster.hash, n, ...(prev && { prev }), seen, items: list });
const right = async (name: string, chain: string[], last: ChangeCase["last"], by: Pair, body: ChangeBody) => {
  const e = await record(by, "vault.change", body);
  const hash = await vaultHash(e.payload);
  changes.valid.push({ name, chain, last, record: e, hash });
  return hash;
};
const c1 = change(r3, 1, undefined, [{ item: item1, ver: ownText.ver, over: [] }]);
const h1 = await right("a new item", upTo3, {}, a.strong, c1);
const lastA = { [A.kid]: { n: 1, hash: h1 } };
const h2 = await right("the first of another phone, which saw that", upTo3, lastA, b.strong, change(r3, 1, undefined, [{ item: item2, ver: openText.ver, over: [] }], [{ kid: A.kid, n: 1, hash: h1 }]));
const gone2 = change(r3, 2, h2, [{ item: item2, over: [openText.ver], gone: true }]);
const h3 = await right("deleted", upTo3, { ...lastA, [B.kid]: { n: 1, hash: h2 } }, b.strong, gone2);
const c4 = change(r4, 2, h1, [{ item: item1, ver: laterText.ver, over: [ownText.ver] }], [{ kid: B.kid, n: 2, hash: h3 }]);
await right("another title, after a phone went", upTo4, lastA, a.strong, c4);
await right("a phone that is out, up to its last change", upTo4, { [B.kid]: { n: 1, hash: h2 } }, b.strong, gone2);
await right("only closed for others too", upTo3, lastA, a.strong, change(r3, 2, h1, [{ item: item1, ver: laterText.ver, over: [ownText.ver], same: true }]));

const off = async (error: VaultProblem, name: string, by: Pair, body: unknown, chain = upTo3, last: ChangeCase["last"] = {}, at = AT) => void changes.invalid.push({ name, chain, last, record: await record(by, "vault.change", body, at), error });
const entry = c1.items[0]!;
for (const [name, body] of [
  ["a name nobody knows", { ...c1, title: "x" }],
  ["another version", { ...c1, v: 3 }],
  ["with nothing in it", { ...c1, items: [] }],
  ["more than 200 items", { ...c1, items: Array.from({ length: 201 }, (_, i) => ({ item: i.toString(16).padStart(32, "0"), over: [ownText.ver.slice(0, 40) + "AAA"], gone: true })) }],
  ["the first after another one", { ...c1, prev: h1 }],
  ["the second after nothing", { ...c1, n: 2 }],
  ["an item twice", { ...c1, items: [entry, { ...entry, ver: openText.ver }] }],
  ["one body for two items", { ...c1, items: [entry, { ...entry, item: item2 }] }],
  ["a body in place of itself", { ...c1, items: [{ ...entry, over: [ownText.ver] }] }],
  ["deleted, and a new body", { ...c1, items: [{ ...entry, gone: true }] }],
  ["deleted without saying what", { ...c1, items: [{ item: item1, over: [], gone: true }] }],
  ["neither a new body nor deleted", { ...c1, items: [{ item: item1, over: [ownText.ver] }] }],
  ["deleted: false", { ...c1, items: [{ ...entry, gone: false }] }],
  ["the same as nothing", { ...c1, items: [{ ...entry, same: true }] }],
  ["what it saw twice", { ...c1, seen: [1, 2].map((n) => ({ kid: B.kid, n, hash: h1 })) }],
  ["a hash that is too short", { ...c1, items: [{ ...entry, ver: "abc" }] }],
] as Array<[string, object]>)
  await off("malformed", name, a.strong, body);
await off("roster", "by a roster this reader does not have", a.strong, c4, upTo3, lastA);
await off("roster", "of another vault", a.strong, { ...c1, vault: `v_${"A".repeat(22)}` });
await off("signer", "with the everyday key", a.day, c1);
await off("signer", "with the key for letting go", a.release, c1);
await off("signer", "by the kit", kit.strong, c1);
await off("signer", "by the service", service.strong, c1);
await off("signer", "by a stranger, a computer for one", stranger.strong, c1);
await off("signer", "by a phone that was not in yet", b.strong, change(r1, 1, undefined, [entry]));
await off("signer", "by a phone that is out, with the newest roster", b.strong, change(r4, 3, h3, [entry]), upTo4, { [B.kid]: { n: 2, hash: h3 } });
changes.invalid.push({ name: "with another key under this id", chain: upTo3, last: {}, record: { ...(await record(stranger.strong, "vault.change", c1)), kid: A.kid }, error: "signature" });
await off("signature", "from the future", a.strong, c1, upTo3, {}, NOW + 61_000);
await off("late", "by a phone that is out, with a roster and a date from before", b.strong, change(r3, 3, h3, [{ item: item1, over: [ownText.ver], gone: true }]), upTo4, { [B.kid]: { n: 2, hash: h3 } }, AT - 86_400_000);
await off("order", "one left out", a.strong, change(r3, 3, h1, [entry]), upTo3, lastA);
await off("order", "once more", a.strong, c1, upTo3, lastA);
await off("order", "after another history", a.strong, change(r3, 2, h2, [entry]), upTo3, lastA);

// --- joins ---------------------------------------------------------------------------------------

const joins: { valid: object[]; invalid: object[] } = { valid: [], invalid: [] };
const joinC = { v: 1, role: "phone", jwk: C.jwk, day: C.day, release: C.release, open: C.open };
const cert = toBase64url(new TextEncoder().encode("a made-up certificate"));
for (const [name, by, body] of [
  ["a phone", c, joinC],
  ["a phone whose maker vouches for its keys", c, { ...joinC, proof: { jwk: [cert], release: [cert], open: [cert, cert] } }],
  ["the service", service, { v: 1, role: "service", jwk: SERVICE.jwk, open: SERVICE.open }],
] as Array<[string, Who, object]>) {
  const e = await record(by.strong, "vault.join", body);
  joins.valid.push({ name, record: e, code: await vaultCode(e) });
}
for (const [name, error, by, body] of [
  ["a kit", "malformed", kit.strong, { v: 1, role: "kit", jwk: KIT.jwk, open: KIT.open }],
  ["a phone without its everyday key", "malformed", c.strong, without(joinC, "day")],
  ["a service with an everyday key", "malformed", service.strong, { v: 1, role: "service", jwk: SERVICE.jwk, open: SERVICE.open, day: stranger.day.jwk }],
  ["one key for two things", "malformed", c.strong, { ...joinC, release: C.open.key }],
  ["a proof for one key only", "malformed", c.strong, { ...joinC, proof: { open: [cert] } }],
  ["a name nobody knows", "malformed", c.strong, { ...joinC, note: "x" }],
  ["signed by somebody else", "signer", stranger.strong, joinC],
  ["signed with the everyday key", "signer", c.day, joinC],
] as Array<[string, VaultProblem, Pair, object]>)
  joins.invalid.push({ name, record: await record(by, "vault.join", body), error });
joins.invalid.push({ name: "with another key under this id", record: { ...(await record(stranger.strong, "vault.join", joinC)), kid: C.kid }, error: "signature" });

// --- envelopes -----------------------------------------------------------------------------------

const envelopes: { valid: object[]; invalid: object[] } = { valid: [], invalid: [] };
const HUB = "hub.example.com";
const request = await pair("open");
const ask = { v: 1, vault: r3.vault, roster: 3, item: item2, ver: openText.ver, part: api.id, use: "api", host: "api.example.com", method: "GET", path: "/v1/things", scope: { count: 1, seconds: 120 }, by: { project: "example", chat: "one", task: "T-1" }, why: "made up", epk: request.jwk, at: AT, until: AT + 43_200_000 };
const askText = toBase64url(new TextEncoder().encode(JSON.stringify(ask)));
const req = await vaultHash(askText);
const partKey = new Uint8Array(32).map((_, i) => i + 1);
const release = { vault: r3.vault, req, item: item2, ver: openText.ver, part: api.id, scope: { count: 1, seconds: 120 }, box: await closeRelease({ vault: r3.vault, req, part: api.id }, A.kid, SERVICE.kid, request.jwk, partKey) };

// A form in the Mac's browser: the question names an address and no item, and the answer has what goes into the form.
const fillAsk = { v: 1, vault: r3.vault, roster: 3, use: "fill", host: "shop.example.com", epk: request.jwk, at: AT, until: AT + 120_000 };
const fillText = toBase64url(new TextEncoder().encode(JSON.stringify(fillAsk)));
const fillReq = await vaultHash(fillText);
const filledIn = { account: "someone@example.com", secret: "a made-up password", code: "123456" };
const fill = { vault: r3.vault, req: fillReq, box: await closeFill({ vault: r3.vault, req: fillReq }, A.kid, SERVICE.kid, request.jwk, filledIn) };
// The other way: a new password that the browser offers a phone.
const saveAsk = { v: 1, vault: r3.vault, roster: 3, use: "save", host: "shop.example.com", at: AT, until: AT + 600_000 };
const saveText = toBase64url(new TextEncoder().encode(JSON.stringify(saveAsk)));
const saveReq = await vaultHash(saveText);
const typed = { account: "someone@example.com", secret: "another made-up password" };
const envelope = (by: Pair, typ: EnvelopeType, aud: string, body: unknown, at = AT) => signEnvelope(by.sign, by.kid, { ...newPayload(typ, aud, body, 60_000, at) });
const only = { vault: r3.vault };
for (const [name, by, typ, aud, body] of [
  ["one secret let go", a.release, "vault.release", SERVICE.kid, release],
  ["a form filled in", a.release, "vault.fill", SERVICE.kid, fill],
  ["unlocked", a.strong, "vault.unlock", SERVICE.kid, only],
  ["read with the kit", kit.strong, "vault.read", HUB, only],
  ["removed", a.strong, "vault.remove", HUB, only],
] as Array<[string, Pair, EnvelopeType, string, object]>)
  envelopes.valid.push({ name, jwk: by.jwk, aud, types: [typ], envelope: await envelope(by, typ, aud, body) });
for (const [name, typ, body] of [
  ["let go without the request", "vault.release", without(release, "req")],
  ["let go with a name nobody knows", "vault.release", { ...release, everything: true }],
  ["let go for as often as one likes", "vault.release", { ...release, scope: { count: 21, seconds: 120 } }],
  ["let go for longer than 15 minutes", "vault.release", { ...release, scope: { count: 1, seconds: 901 } }],
  ["let go not once", "vault.release", { ...release, scope: { count: 0, seconds: 120 } }],
  ["let go in clear", "vault.release", { ...release, box: { ...release.box, c: "" } }],
  ["a form filled in without the request", "vault.fill", without(fill, "req")],
  ["a form filled in, and the item named", "vault.fill", { ...fill, item: item2 }],
  ["a form filled in for a while", "vault.fill", { ...fill, scope: { count: 2, seconds: 120 } }],
  ["a form filled in in clear", "vault.fill", { ...fill, box: { ...fill.box, c: "" } }],
  ["unlocked without saying which", "vault.unlock", {}],
  ["read what is no vault", "vault.read", { vault: "example" }],
  ["removed, and something beside it", "vault.remove", { ...only, item: item1 }],
] as Array<[string, EnvelopeType, object]>)
  envelopes.invalid.push({ name, jwk: a.strong.jwk, aud: HUB, types: [typ], envelope: await envelope(a.strong, typ, HUB, body), error: "malformed payload" });
envelopes.invalid.push({ name: "a removal is no command", jwk: a.strong.jwk, aud: HUB, types: ["command"], envelope: await envelope(a.strong, "vault.remove", HUB, only), error: "unexpected type vault.remove" });

// --- what the service hears ----------------------------------------------------------------------

const answers: { valid: object[]; invalid: object[] } = { valid: [], invalid: [] };
for (const [name, by, typ] of [
  ["one secret let go", a.release, "vault.release"],
  ["unlocked", b.strong, "vault.unlock"],
  ["a form filled in", a.release, "vault.fill"],
] as Array<[string, Pair, EnvelopeType]>)
  answers.valid.push({ name, roster: SERVICE_IN, from: name === "unlocked" ? B.kid : A.kid, envelope: await envelope(by, typ, SERVICE.kid, typ === "vault.release" ? release : typ === "vault.fill" ? fill : only) });
for (const [name, roster, by, typ, aud, body, error] of [
  ["let go with the everyday key", SERVICE_IN, a.day, "vault.release", SERVICE.kid, release, "unknown or untrusted key"],
  ["let go with the strong key, which is for other things", SERVICE_IN, a.strong, "vault.release", SERVICE.kid, release, "unknown or untrusted key"],
  ["let go by the kit", SERVICE_IN, kit.strong, "vault.release", SERVICE.kid, release, "unknown or untrusted key"],
  ["let go by a phone that is out", B_OUT, b.release, "vault.release", SERVICE.kid, release, "unknown or untrusted key"],
  ["unlocked with the key for letting go", SERVICE_IN, a.release, "vault.unlock", SERVICE.kid, only, "unknown or untrusted key"],
  ["a form filled in with the everyday key", SERVICE_IN, a.day, "vault.fill", SERVICE.kid, fill, "unknown or untrusted key"],
  ["a form filled in with the strong key", SERVICE_IN, a.strong, "vault.fill", SERVICE.kid, fill, "unknown or untrusted key"],
  ["a form filled in by a phone that is out", B_OUT, b.release, "vault.fill", SERVICE.kid, fill, "unknown or untrusted key"],
  ["for another service", SERVICE_IN, a.release, "vault.release", stranger.strong.kid, release, "not for this device"],
  ["for another vault", SERVICE_IN, a.strong, "vault.unlock", SERVICE.kid, { vault: `v_${"A".repeat(22)}` }, "for another vault"],
] as Array<[string, string, Pair, EnvelopeType, string, object, string]>)
  answers.invalid.push({ name, roster, envelope: await envelope(by, typ, aud, body), error });

const privateOf = (w: Who) => ({ kid: w.strong.kid, jwk: w.strong.full, day: w.day.full, release: w.release.full, open: w.open.full });
const ringOf = (r: Ring) => ({ id: r.id, key: toBase64url(r.key), ...(r.jwk && { jwk: publicOf(r) }) });
const out = {
  note: "Test vectors for the vault (docs/cloud/vault.md). Every key and secret below was made for them by scripts/vault-vectors.ts and is used nowhere else.",
  now: NOW,
  vault: r1.vault,
  code: await vaultCode(rosters.valid[0]!.record),
  keys: { phone: privateOf(a), second: privateOf(b), third: privateOf(c), kit: { kid: KIT.kid, jwk: kit.strong.full, open: kit.open.full }, service: { kid: SERVICE.kid, jwk: service.strong.full, open: service.open.full }, request: request.full },
  /** The rings in the grants of the fourth roster. */
  rings: { roster: B_OUT, list: [list2, list1].map(ringOf), sweep: [sweep2, sweep1].map(ringOf) },
  rosters,
  changes,
  items,
  joins,
  envelopes,
  answers,
  release: { ask: askText, req, from: A.kid, key: toBase64url(partKey) },
  fill: { ask: fillText, req: fillReq, from: A.kid, value: filledIn },
  offer: { offer: saveText, req: saveReq, to: A.kid, box: await closeOffer(r3.vault, saveReq, SERVICE.kid, A, typed), value: typed },
};
if ((await deviceCode(A.jwk)) === out.code) throw new Error("a vault's code is not its phone's");
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "../protocol/vectors/vault.json");
writeFileSync(file, `${JSON.stringify(out, null, 1)}\n`);
console.log(`${file}: ${rosters.valid.length}+${rosters.invalid.length} rosters, ${changes.valid.length}+${changes.invalid.length} changes, ${items.valid.length}+${items.invalid.length} items`);
