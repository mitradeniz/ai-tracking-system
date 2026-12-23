import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  deviceCode,
  deviceId,
  exportPublicJwk,
  fromBase64url,
  generateDeviceKey,
  hubProjectId,
  importPrivateJwk,
  newPayload,
  NonceCache,
  parseCommand,
  parseDeviceCode,
  parseEnvelope,
  peekPayload,
  signEnvelope,
  toBase64url,
  validJwk,
  verifyEnvelope,
  verifyRecord,
  type PublicJwk,
} from "../src/index.ts";

const vectors = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../protocol/vectors/envelope.json"), "utf8"));

describe("signed envelopes", () => {
  it("base64url round-trips and refuses other alphabets", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    expect(fromBase64url(toBase64url(bytes))).toEqual(bytes);
    expect(toBase64url(new Uint8Array([251, 255]))).toBe("-_8");
    expect(() => fromBase64url("ab+/")).toThrow();
    expect(() => fromBase64url("abcde")).toThrow();
  });

  it("matches the shared test vectors (Go and Kotlin check the same file)", async () => {
    const keys: Record<string, PublicJwk> = { [vectors.key.kid]: vectors.key.public, [vectors.other.kid]: vectors.other.public };
    expect(await deviceId(vectors.key.public)).toBe(vectors.key.kid);
    for (const k of [vectors.key, vectors.other]) expect(await deviceCode(k.public)).toBe(k.code);
    for (const v of vectors.valid) {
      const r = await verifyEnvelope(v.envelope, (kid) => keys[kid], { aud: v.aud, types: v.types, now: vectors.now });
      expect(r).toMatchObject({ ok: true, kid: vectors.key.kid });
      if (r.ok) expect(r.payload).toEqual(v.payload);
    }
    for (const v of vectors.invalid) {
      const r = await verifyEnvelope(v.envelope, (kid) => keys[kid], { aud: v.aud, types: v.types, now: v.now ?? vectors.now });
      expect(r, v.name).toEqual({ ok: false, error: v.error });
    }
    // As encKeyOf reads them, at the time of these.
    const enc = async (record: unknown) => {
      const p = await verifyRecord<{ enc?: unknown }>(record, vectors.key.public, "device.enc", vectors.now);
      return p && validJwk(p.body.enc) ? p.body.enc : null;
    };
    for (const v of vectors.records.valid) expect(await enc(v.record), v.name).toEqual(v.enc);
    for (const v of vectors.records.invalid) expect(await enc(v.record), v.name).toBeNull();
  });

  it("takes a point on the curve for a key, and nothing beside it", async () => {
    for (let i = 0; i < 20; i += 1) {
      const jwk = await exportPublicJwk((await generateDeviceKey()).publicKey);
      expect(validJwk(jwk)).toBe(true);
      expect(validJwk({ ...jwk, x: jwk.y, y: jwk.x })).toBe(false);
    }
    const zero = "A".repeat(43);
    expect(validJwk({ kty: "EC", crv: "P-256", x: zero, y: zero })).toBe(false);
    // p itself is 0 again, and no coordinate.
    const p = Buffer.from("ffffffff00000001000000000000000000000000ffffffffffffffffffffffff", "hex").toString("base64url");
    const root = "ZkhceA4vg9ckM71dhKBrtlQcKvMdrocXKL-FahdPk_Q";
    expect(validJwk({ kty: "EC", crv: "P-256", x: zero, y: root })).toBe(true);
    expect(validJwk({ kty: "EC", crv: "P-256", x: p, y: root })).toBe(false);
  });

  it("signs with a key that never leaves, verifies, and refuses replays, strangers, and long or future envelopes", async () => {
    const pair = await generateDeviceKey();
    expect(pair.privateKey.extractable).toBe(false);
    const jwk = await exportPublicJwk(pair.publicKey);
    const kid = await deviceId(jwk);
    expect(kid).toMatch(/^d_[A-Za-z0-9_-]{22}$/);
    const lookup = (k: string) => (k === kid ? jwk : undefined);
    const seen = new NonceCache();
    const env = await signEnvelope(pair.privateKey, kid, newPayload("command", "d_target0000000000000000", { project: "demo", action: "ping" }));
    const opts = { aud: "d_target0000000000000000", types: ["command"] as const, seen };
    expect(await verifyEnvelope(env, lookup, opts)).toMatchObject({ ok: true });
    expect(await verifyEnvelope(env, lookup, opts)).toEqual({ ok: false, error: "replayed" });
    expect(await verifyEnvelope(env, () => undefined, { ...opts, seen: undefined })).toEqual({ ok: false, error: "unknown or untrusted key" });
    // A key that is not the one its id names.
    const other = await exportPublicJwk((await generateDeviceKey()).publicKey);
    expect(await verifyEnvelope(env, () => other, { ...opts, seen: undefined })).toEqual({ ok: false, error: "key does not match its id" });
    // Made to last too long, or issued in the future.
    const now = Date.now();
    const long = await signEnvelope(pair.privateKey, kid, { ...newPayload("command", opts.aud, {}, 60_000, now), exp: now + 10 * 60_000 });
    expect(await verifyEnvelope(long, lookup, { ...opts, seen: undefined })).toEqual({ ok: false, error: "validity too long" });
    const ahead = await signEnvelope(pair.privateKey, kid, newPayload("command", opts.aud, {}, 60_000, now + 5 * 60_000));
    expect(await verifyEnvelope(ahead, lookup, { ...opts, seen: undefined })).toEqual({ ok: false, error: "issued in the future" });
    // Broadcasts only when asked for.
    const all = await signEnvelope(pair.privateKey, kid, newPayload("device.revoke", "*", { kid }));
    expect(await verifyEnvelope(all, lookup, { aud: "d_me", types: ["device.revoke"] })).toEqual({ ok: false, error: "not for this device" });
    expect(await verifyEnvelope(all, lookup, { aud: "d_me", types: ["device.revoke"], allowBroadcast: true })).toMatchObject({ ok: true });
  });

  it("a node can keep its key in a file and sign with it", async () => {
    const signer = await importPrivateJwk(vectors.key.private);
    const env = await signEnvelope(signer, vectors.key.kid, newPayload("auth", "hub.test", { challenge: "abc" }));
    expect(await verifyEnvelope(env, () => vectors.key.public, { aud: "hub.test", types: ["auth"] })).toMatchObject({ ok: true });
  });

  it("checks shapes before anything else", () => {
    expect(parseEnvelope(null)).toBeNull();
    expect(parseEnvelope({ ...vectors.valid[0].envelope, alg: "none" })).toBeNull();
    expect(parseEnvelope({ ...vectors.valid[0].envelope, kid: "../etc" })).toBeNull();
    expect(parseEnvelope({ ...vectors.valid[0].envelope, sig: "short" })).toBeNull();
    expect(peekPayload(vectors.valid[0].envelope)).toEqual(vectors.valid[0].payload);
    expect(parseCommand({ project: "landing-page", action: "task.run", args: { task: "T-1" } })).toEqual({ project: "landing-page", action: "task.run", args: { task: "T-1" } });
    expect(parseCommand({ project: "landing-page", action: "rm -rf" })).toBeNull();
    expect(parseCommand({ project: "Bad Id", action: "ping" })).toBeNull();
    expect(hubProjectId("Shop & Blog demo")).toBe("shop-blog-demo");
    expect(hubProjectId("!!!")).toBe("project");
  });

  it("reads a device's code the way people type it", () => {
    expect(parseDeviceCode("zb67 5247 bfsa 60hd")).toBe("ZB67-5247-BFSA-60HD");
    expect(parseDeviceCode("ZB675247BFSA6OHD")).toBe("ZB67-5247-BFSA-60HD");
    expect(parseDeviceCode("lIoO-0000-0000-0000")).toBe("1100-0000-0000-0000");
    for (const bad of ["", "123456", "ZB67-5247-BFSA-60H", "ZB67-5247-BFSA-60HU", "d_-sxyiIdb8qMCLU2KbNMK4A"]) expect(parseDeviceCode(bad), bad).toBeNull();
  });
});
