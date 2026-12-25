import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  boxJson,
  closeFile,
  deviceId,
  encKeyOf,
  encKeyRecord,
  exportPublicJwk,
  generateDeviceKey,
  generateEncKey,
  grantKey,
  importEncPrivateJwk,
  MAX_FILE_BYTES,
  newContentKey,
  newPayload,
  openContent,
  openFile,
  openGrant,
  openStatus,
  parseFileRef,
  readVitals,
  sealContent,
  signEnvelope,
  signRecord,
  statusRecord,
  unboxJson,
  verifyEnvelope,
  verifyRecord,
  type ContentKey,
  type CryptoKeyLike,
  type PublicJwk,
  type Sealed,
} from "../src/index.ts";

const vectors = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../protocol/vectors/seal.json"), "utf8"));

interface Dev {
  kid: string;
  jwk: PublicJwk;
  sign: CryptoKeyLike;
  enc: PublicJwk;
  encPrivate: CryptoKeyLike;
}
async function device(): Promise<Dev> {
  const s = await generateDeviceKey();
  const e = await generateEncKey();
  const jwk = await exportPublicJwk(s.publicKey);
  return { kid: await deviceId(jwk), jwk, sign: s.privateKey, enc: await exportPublicJwk(e.publicKey), encPrivate: e.privateKey };
}

/** The same text with another first character (one that is "A" already must not stay as it is). */
const damaged = (text: string) => `${text[0] === "A" ? "B" : "A"}${text.slice(1)}`;

describe("records", () => {
  it("states a device's encryption key, and only that device can", async () => {
    const [a, b] = [await device(), await device()];
    const record = await encKeyRecord(a.sign, a.kid, a.enc);
    expect(await encKeyOf(record, a.jwk)).toEqual(a.enc);
    // Somebody else's signature under its id, or its record under another key.
    expect(await encKeyOf({ ...(await encKeyRecord(b.sign, b.kid, b.enc)), kid: a.kid }, a.jwk)).toBeNull();
    expect(await encKeyOf(record, b.jwk)).toBeNull();
    expect(await encKeyOf({ ...record, payload: record.payload.slice(0, -2) + "AA" }, a.jwk)).toBeNull();
  });

  it("never passes for an envelope, nor an envelope for a record", async () => {
    const a = await device();
    const record = await signRecord(a.sign, a.kid, "device.enc", { enc: a.enc });
    expect(await verifyEnvelope(record, () => a.jwk, { aud: "*", types: ["device.trust"], allowBroadcast: true, stored: true })).toMatchObject({ ok: false, error: "bad signature" });
    const envelope = await signEnvelope(a.sign, a.kid, newPayload("command", a.kid, {}));
    expect(await verifyRecord(envelope, a.jwk, "device.enc")).toBeNull();
    // A record of one kind is not one of another; one from the future is refused.
    expect(await verifyRecord(record, a.jwk, "key.grant")).toBeNull();
    expect(await verifyRecord(await signRecord(a.sign, a.kid, "result", {}, Date.now() + 3_600_000), a.jwk, "result")).toBeNull();
  });

  it("takes an expired approval only when it is read back as stored, and never a command so", async () => {
    const a = await device();
    const old = Date.now() - 24 * 3_600_000;
    const trust = await signEnvelope(a.sign, a.kid, newPayload("device.trust", "*", { device: { kid: a.kid, name: "Phone", kind: "app", jwk: a.jwk } }, 60_000, old));
    const o = { aud: "*", types: ["device.trust", "command"] as const, allowBroadcast: true };
    expect(await verifyEnvelope(trust, () => a.jwk, o)).toMatchObject({ error: "expired" });
    expect(await verifyEnvelope(trust, () => a.jwk, { ...o, stored: true })).toMatchObject({ ok: true });
    const command = await signEnvelope(a.sign, a.kid, newPayload("command", "*", {}, 60_000, old));
    expect(await verifyEnvelope(command, () => a.jwk, { ...o, stored: true })).toMatchObject({ ok: false });
  });
});

describe("content and boxes", () => {
  it("opens for a device that was given the key, at its own place, and nowhere else", async () => {
    const [writer, reader, other] = [await device(), await device(), await device()];
    const key = newContentKey();
    const sealed = await sealContent(writer.sign, writer.kid, key, "landing-page", "doc:board", { at: 1000, seq: 3, body: { title: "Gizli plan" } });
    expect(JSON.stringify(sealed)).not.toContain("Gizli");
    const grant = await grantKey(writer.sign, writer.kid, "landing-page", key, reader);
    const got = await openGrant(grant, writer.jwk, reader.kid, reader.encPrivate);
    expect(got).toEqual({ from: writer.kid, project: "landing-page", key });
    // Not for another device, also when it says the grant is for it.
    expect(await openGrant(grant, writer.jwk, other.kid, other.encPrivate)).toBeNull();
    expect(await openGrant(grant, other.jwk, reader.kid, reader.encPrivate)).toBeNull();

    const jwkOf = (kid: string) => (kid === writer.kid ? writer.jwk : undefined);
    const keyOf = (kid: string, id: string): ContentKey | undefined => (kid === writer.kid && id === key.id ? key : undefined);
    const open = (v: unknown, project = "landing-page", slot = "doc:board") => openContent(v, project, slot, jwkOf, keyOf);
    expect(await open(sealed)).toEqual({ at: 1000, seq: 3, body: { title: "Gizli plan" }, by: writer.kid });
    // Put somewhere else by the hub, changed, or without a key: nothing.
    expect(await open(sealed, "other-project")).toBeNull();
    expect(await open(sealed, "landing-page", "doc:manager")).toBeNull();
    for (const [k, v] of Object.entries({ c: damaged(sealed.c), n: "AAAAAAAAAAAAAAAA", key: "x".repeat(22), kid: other.kid, sig: "A".repeat(86) })) expect(await open({ ...sealed, [k]: v }), k).toBeNull();
    expect(await openContent(sealed, "landing-page", "doc:board", jwkOf, () => undefined)).toBeNull();
    // A reader has the key too, but cannot write in the writer's name.
    const forged: Sealed = { ...(await sealContent(reader.sign, reader.kid, key, "landing-page", "doc:board", { at: 2000, seq: 4, body: {} })), kid: writer.kid };
    expect(await open(forged)).toBeNull();
    await expect(sealContent(writer.sign, writer.kid, key, "landing-page", "doc:a\nb", { at: 0, seq: 0, body: 0 })).rejects.toThrow();
  });

  it("boxes a command for one computer; a box moved to another message opens nowhere", async () => {
    const [phone, mac, other] = [await device(), await device(), await device()];
    const body = { project: "landing-page", action: "manager.message", args: { text: "Şifre değişti mi?" } };
    const box = await boxJson("command", phone.kid, mac.kid, mac.enc, body);
    expect(await unboxJson("command", phone.kid, mac.kid, mac.encPrivate, box)).toEqual(body);
    // Another device sends the same box as its own command; or it comes back as a result.
    expect(await unboxJson("command", other.kid, mac.kid, mac.encPrivate, box)).toBeUndefined();
    expect(await unboxJson("result:abc", phone.kid, mac.kid, mac.encPrivate, box)).toBeUndefined();
    expect(await unboxJson("command", phone.kid, other.kid, other.encPrivate, box)).toBeUndefined();
    for (const bad of [null, {}, { ...box, epk: { kty: "EC", crv: "P-256", x: "AA", y: "AA" } }, { ...box, epk: { ...box.epk, x: box.epk.y } }, { ...box, n: "AA" }]) {
      expect(await unboxJson("command", phone.kid, mac.kid, mac.encPrivate, bad)).toBeUndefined();
    }
  });

  it("closes a file with a key of its own, for one project and one place", async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const { ref, closed } = await closeFile("landing-page", bytes);
    expect(parseFileRef({ ...ref, more: 1 })).toEqual(ref);
    expect(await openFile("landing-page", ref, closed)).toEqual(bytes);
    expect(await openFile("other", ref, closed)).toBeNull();
    expect(await openFile("landing-page", { ...ref, file: "0".repeat(32) }, closed)).toBeNull();
    expect(await openFile("landing-page", { ...ref, key: (await closeFile("landing-page", bytes)).ref.key }, closed)).toBeNull();
    for (const bad of [null, {}, { ...closed, c: damaged(closed.c) }, { ...closed, n: "AA" }]) expect(await openFile("landing-page", ref, bad)).toBeNull();
    for (const bad of [null, "x", { file: "../devices", key: ref.key }, { file: ref.file, key: "short" }]) expect(parseFileRef(bad)).toBeNull();
    await expect(closeFile("landing-page", new Uint8Array(MAX_FILE_BYTES + 1))).rejects.toThrow("too large");
  });

  it("says how a computer is doing to one device, in the same length whatever it says", async () => {
    const [mac, phone, other] = [await device(), await device(), await device()];
    const small = await statusRecord(mac.sign, mac.kid, phone, { v: 1 }, 5000);
    const large = await statusRecord(mac.sign, mac.kid, phone, { v: 1, app: "0.3.0", limits: [{ cli: "Claude Code", until: "2026-12-25T18:00:00.000Z", known: true }] }, 5000);
    expect(large.payload).not.toContain("Claude");
    // The coordinates of the one-use key are always 43 characters.
    expect(large.payload.length).toBe(small.payload.length);
    expect(await openStatus(large, mac.jwk, phone.kid, phone.encPrivate)).toMatchObject({ from: mac.kid, at: 5000, status: { v: 1, app: "0.3.0" } });
    // For another device, by another one, from the time to come, or something else that was signed.
    expect(await openStatus(large, mac.jwk, other.kid, other.encPrivate)).toBeNull();
    expect(await openStatus(large, mac.jwk, phone.kid, other.encPrivate)).toBeNull();
    expect(await openStatus(large, other.jwk, phone.kid, phone.encPrivate)).toBeNull();
    expect(await openStatus(large, mac.jwk, phone.kid, phone.encPrivate, 5000 - 10 * 60_000)).toBeNull();
    const body = JSON.parse(Buffer.from(large.payload, "base64url").toString("utf8")).body;
    expect(await openStatus(await signRecord(mac.sign, mac.kid, "result", body), mac.jwk, phone.kid, phone.encPrivate)).toBeNull();
    // Its box, signed by somebody else as their own.
    expect(await openStatus(await signRecord(other.sign, other.kid, "status", body), other.jwk, phone.kid, phone.encPrivate)).toBeNull();
  });

  it("matches the shared test vectors (Kotlin checks the same file)", async () => {
    const { mac, phone, record, grant, doc, command, result } = vectors;
    expect(await deviceId(mac.jwk)).toBe(mac.kid);
    expect(await encKeyOf(record, mac.jwk)).toEqual(mac.enc);
    const priv = await importEncPrivateJwk({ ...phone.enc, d: phone.encD });
    const got = await openGrant(grant, mac.jwk, phone.kid, priv);
    expect(got).toMatchObject({ project: vectors.project, from: mac.kid });
    const opened = await openContent(doc, vectors.project, "doc:board", (k) => (k === mac.kid ? mac.jwk : undefined), (k, id) => (k === mac.kid && id === got!.key.id ? got!.key : undefined));
    expect(opened).toEqual({ ...vectors.content, by: mac.kid });
    const macPriv = await importEncPrivateJwk({ ...mac.enc, d: mac.encD });
    expect(await unboxJson("command", phone.kid, mac.kid, macPriv, command)).toEqual(vectors.commandBody);
    expect(await unboxJson(`result:${vectors.commandId}`, mac.kid, phone.kid, priv, result)).toEqual(vectors.resultBody);
    const told = await openStatus(vectors.status, mac.jwk, phone.kid, priv);
    expect(told).toMatchObject({ from: mac.kid, at: vectors.statusAt });
    expect(readVitals(told!.status)).toEqual(vectors.statusBody);
    expect(new TextDecoder().decode((await openFile(vectors.project, vectors.file.ref, vectors.file.closed))!)).toBe(vectors.file.text);
  });
});
