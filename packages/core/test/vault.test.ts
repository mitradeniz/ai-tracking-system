import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import {
  codeOfHash,
  deviceCode,
  fromBase64url,
  importEncPrivateJwk,
  memberOf,
  NonceCache,
  openCard,
  openList,
  openPart,
  openFill,
  openOffer,
  openRelease,
  openRing,
  openWrap,
  parseCommand,
  readAnswer,
  readChange,
  readItem,
  readJoin,
  readRoster,
  sweepJwk,
  toBase64url,
  vaultCode,
  vaultHash,
  verifyEnvelope,
  type CryptoKeyLike,
  type ItemBody,
  type FillBody,
  type ReleaseBody,
  type RingKey,
  type VaultRoster,
} from "../src/index.ts";

const v = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../protocol/vectors/vault.json"), "utf8"));
const rosters = new Map<string, VaultRoster>();
let open: Record<"phone" | "second" | "third" | "kit" | "service" | "request", CryptoKeyLike>;
/** The keys that a phone gets with one opening: by id. */
let list: Map<string, RingKey>;
let sweep: Map<string, RingKey>;

beforeAll(async () => {
  for (const c of v.rosters.valid) {
    const r = await readRoster(c.record, c.prev ? rosters.get(c.prev)! : null, v.now);
    if (!r.ok) throw new Error(`${c.name}: ${r.error}`);
    rosters.set(c.name, r.value);
  }
  open = Object.fromEntries(await Promise.all(["phone", "second", "third", "kit", "service"].map(async (k) => [k, await importEncPrivateJwk(v.keys[k].open)] as const))) as typeof open;
  open.request = await importEncPrivateJwk(v.keys.request);
  const byId = (keys: Array<{ id: string; key: string }>) => new Map(keys.map((k) => [k.id, { id: k.id, key: fromBase64url(k.key) }]));
  [list, sweep] = [byId(v.rings.list), byId(v.rings.sweep)];
});

describe("the vault's format, as Go and Kotlin read it (protocol/vectors/vault.json)", () => {
  it("takes the right rosters and no other", async () => {
    expect(v.rosters.valid.length).toBeGreaterThanOrEqual(10);
    for (const c of v.rosters.valid) expect(rosters.get(c.name), c.name).toMatchObject({ hash: c.hash, vault: c.vault });
    expect(rosters.get("first")!.vault).toBe(v.vault);
    expect(v.rosters.invalid.length).toBeGreaterThanOrEqual(80);
    for (const c of v.rosters.invalid) expect(await readRoster(c.record, c.prev ? rosters.get(c.prev)! : null, v.now), c.name).toEqual({ ok: false, error: c.error });
  });

  it("takes the right changes and no other", async () => {
    const read = (c: { chain: string[]; last: Record<string, { n: number; hash: string }>; record: unknown }) => readChange(c.record, c.chain.map((n) => rosters.get(n)!), (kid) => c.last[kid], v.now);
    for (const c of v.changes.valid) expect(await read(c), c.name).toMatchObject({ ok: true, value: { hash: c.hash } });
    expect(v.changes.invalid.length).toBeGreaterThanOrEqual(30);
    for (const c of v.changes.invalid) expect(await read(c), c.name).toEqual({ ok: false, error: c.error });
  });

  it("takes the right items, opens them for those they are for, and takes no other", async () => {
    for (const c of v.items.valid) {
      const roster = rosters.get(c.roster)!;
      const r = await readItem(c.text, c.ver, c.item, roster);
      if (!r.ok) throw new Error(`${c.name}: ${r.error}`);
      const body = r.value;
      expect(await openList(roster.vault, body, list.get(body.list.key)!), c.name).toEqual(c.content.list);
      for (const [i, part] of body.parts.entries()) {
        for (const who of ["phone", "kit"] as const) {
          const key = await openWrap(roster.vault, body.item, part, v.keys[who].kid, open[who]);
          expect(await openPart(roster.vault, body.item, part, key!), `${c.name}, ${who}`).toEqual(c.content.parts[i]);
        }
        // With one opening of the sweep key, all parts.
        const ring = sweep.get(part.wraps.find((w) => sweep.has(w.to))!.to)!;
        const half = sweepJwk(v.rings.sweep.find((k: { id: string }) => k.id === ring.id).jwk, ring.key);
        expect(await openWrap(roster.vault, body.item, part, ring.id, await importEncPrivateJwk(half)), c.name).toEqual(await openWrap(roster.vault, body.item, part, v.keys.phone.kid, open.phone));
        // The service has no way in, whatever name it gives.
        expect(await openWrap(roster.vault, body.item, part, v.keys.service.kid, open.service)).toBeNull();
        expect(await openWrap(roster.vault, body.item, part, v.keys.phone.kid, open.service)).toBeNull();
      }
      expect(await openCard(roster.vault, body, v.keys.service.kid, open.service), c.name).toEqual(c.content.card ?? null);
    }
    expect(v.items.invalid.length).toBeGreaterThanOrEqual(20);
    for (const c of v.items.invalid) expect(await readItem(c.text, c.ver, c.item, rosters.get(c.roster)!), c.name).toEqual({ ok: false, error: c.error });
  });

  it("gives a phone all list keys and all sweep keys with one opening each", async () => {
    const roster = rosters.get(v.rings.roster)!;
    for (const what of ["list", "sweep"] as const) {
      const ring = roster.body[what];
      const box = ring.grants.find((g) => g.to === v.keys.phone.kid)!.box;
      const keys = await openRing(what, ring.id, roster.by, v.keys.phone.kid, open.phone, box);
      expect(keys?.map((k) => ({ id: k.id, key: toBase64url(k.key) }))).toEqual(v.rings[what].map((k: { id: string; key: string }) => ({ id: k.id, key: k.key })));
      // Not as the other ring, not by another signer, and not for the phone that is out.
      expect(await openRing(what === "list" ? "sweep" : "list", ring.id, roster.by, v.keys.phone.kid, open.phone, box)).toBeNull();
      expect(await openRing(what, ring.id, v.keys.second.kid, v.keys.phone.kid, open.phone, box)).toBeNull();
      expect(ring.grants.some((g) => g.to === v.keys.second.kid || g.to === v.keys.service.kid)).toBe(false);
      expect(await openRing(what, ring.id, roster.by, v.keys.phone.kid, open.second, box)).toBeNull();
    }
  });

  it("opens no part, title or card in another place", async () => {
    const roster = rosters.get("the service, let in by the second phone")!;
    const body = JSON.parse(new TextDecoder().decode(fromBase64url(v.items.valid[0].text))) as ItemBody;
    const chats = JSON.parse(new TextDecoder().decode(fromBase64url(v.items.valid[1].text))) as ItemBody;
    const [password, totp] = [body.parts[0]!, body.parts[1]!];
    const me = v.keys.phone.kid;
    const key = (await openWrap(roster.vault, body.item, password, me, open.phone))!;
    for (const [vault, item, part] of [["v_AAAAAAAAAAAAAAAAAAAAAA", body.item, password], [roster.vault, chats.item, password], [roster.vault, body.item, { ...password, kind: "note" }], [roster.vault, body.item, { ...password, id: totp.id }], [roster.vault, body.item, { ...password, by: v.keys.second.kid }]] as const) expect(await openPart(vault, item, part, key)).toBeNull();
    // The wraps of two parts exchanged; the title or the card of another item.
    expect(await openWrap(roster.vault, body.item, { ...password, wraps: totp.wraps }, me, open.phone)).toBeNull();
    expect(await openList(roster.vault, { ...body, list: chats.list }, list.get(chats.list.key)!)).toBeNull();
    expect(await openCard(roster.vault, { ...body, card: chats.card }, v.keys.service.kid, open.service)).toBeNull();
  });

  it("reads what somebody says who wants in, and gives its code", async () => {
    for (const c of v.joins.valid) {
      expect(await readJoin(c.record, v.now), c.name).toMatchObject({ ok: true });
      expect(await vaultCode(c.record)).toBe(c.code);
    }
    for (const c of v.joins.invalid) expect(await readJoin(c.record, v.now), c.name).toEqual({ ok: false, error: c.error });
    // Another key in it is another code: the one a person compares covers all of them, and is not the device's.
    expect(new Set(v.joins.valid.map((c: { code: string }) => c.code)).size).toBe(v.joins.valid.length);
    const phone = v.joins.valid[0];
    expect(phone.code).not.toBe(await deviceCode(v.keys.third.jwk));
    expect(await vaultCode(v.rosters.valid[0].record)).toBe(v.code);
    expect(codeOfHash(fromBase64url(await vaultHash(v.rosters.valid[0].record.payload)))).toBe(v.code);
  });

  it("takes the four envelopes for what they are", async () => {
    const check = (c: { jwk: never; aud: string; types: never; envelope: unknown }) => verifyEnvelope(c.envelope, () => c.jwk, { aud: c.aud, types: c.types, now: v.now });
    for (const c of v.envelopes.valid) expect(await check(c), c.name).toMatchObject({ ok: true });
    for (const c of v.envelopes.invalid) expect(await check(c), c.name).toEqual({ ok: false, error: c.error });
  });
});

describe("what a phone tells the vault's service", () => {
  it("counts only with the key that is for it, by the newest roster, and once", async () => {
    const me = v.keys.service.kid;
    for (const c of v.answers.valid) {
      const seen = new NonceCache();
      expect(await readAnswer(c.envelope, rosters.get(c.roster)!, me, { now: v.now, seen }), c.name).toMatchObject({ ok: true, from: c.from });
      expect(await readAnswer(c.envelope, rosters.get(c.roster)!, me, { now: v.now, seen }), c.name).toEqual({ ok: false, error: "replayed" });
    }
    for (const c of v.answers.invalid) expect(await readAnswer(c.envelope, rosters.get(c.roster)!, me, { now: v.now }), c.name).toEqual({ ok: false, error: c.error });
  });

  it("gives the key of one secret for one request", async () => {
    const c = v.answers.valid[0];
    const r = await readAnswer(c.envelope, rosters.get(c.roster)!, v.keys.service.kid, { now: v.now });
    if (!r.ok) throw new Error(r.error);
    const body = r.payload.body as ReleaseBody;
    expect(body.req).toBe(await vaultHash(v.release.ask));
    expect(toBase64url((await openRelease(body, v.release.from, v.keys.service.kid, open.request))!)).toBe(v.release.key);
    // On another request, for another part, by another phone, or with the service's own key: nothing.
    expect(await openRelease({ ...body, req: await vaultHash("another") }, v.release.from, v.keys.service.kid, open.request)).toBeNull();
    expect(await openRelease({ ...body, part: "0".repeat(32) }, v.release.from, v.keys.service.kid, open.request)).toBeNull();
    expect(await openRelease(body, v.keys.second.kid, v.keys.service.kid, open.request)).toBeNull();
    expect(await openRelease(body, v.release.from, v.keys.service.kid, open.service)).toBeNull();
  });

  it("fills in one form, and offers one password: for just that and nobody else", async () => {
    const c = v.answers.valid.find((a: { name: string }) => a.name === "a form filled in");
    const me = v.keys.service.kid;
    const r = await readAnswer(c.envelope, rosters.get(c.roster)!, me, { now: v.now });
    if (!r.ok) throw new Error(r.error);
    const body = r.payload.body as FillBody;
    expect(body.req).toBe(await vaultHash(v.fill.ask));
    expect(await openFill(body, v.fill.from, me, open.request)).toEqual(v.fill.value);
    expect(await openFill({ ...body, req: await vaultHash("another") }, v.fill.from, me, open.request)).toBeNull();
    expect(await openFill(body, v.keys.second.kid, me, open.request)).toBeNull();
    expect(await openFill(body, v.fill.from, me, open.service)).toBeNull();
    // Nor does the one pass for the other, whatever name it is given.
    const release = v.answers.valid[0].envelope;
    const letGo = (await readAnswer(release, rosters.get(c.roster)!, me, { now: v.now })) as { payload: { body: ReleaseBody } };
    expect(await openFill(letGo.payload.body, v.release.from, me, open.request)).toBeNull();
    expect(await openRelease({ ...letGo.payload.body, req: body.req, part: "fill", box: body.box }, v.fill.from, me, open.request)).toBeNull();

    const o = v.offer;
    expect(o.req).toBe(await vaultHash(o.offer));
    const vault = rosters.get(c.roster)!.vault;
    expect(await openOffer(vault, o.req, me, o.to, open.phone, o.box)).toEqual(o.value);
    expect(await openOffer(vault, o.req, me, o.to, open.second, o.box)).toBeNull();
    expect(await openOffer(vault, await vaultHash("another"), me, o.to, open.phone, o.box)).toBeNull();
    expect(await openOffer(vault, o.req, v.keys.second.kid, o.to, open.phone, o.box)).toBeNull();
  });

  it("is nothing a computer does", () => {
    for (const action of ["vault.request", "vault.settled", "vault.answer", "vault.offer", "vault.saved", "vault.deny", "vault.lock", "vault.unlock"]) expect(parseCommand({ project: "example", action })).toBeNull();
    expect(memberOf(rosters.get("first")!, v.keys.service.kid)).toBeUndefined();
  });
});
