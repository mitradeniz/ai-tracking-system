import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boxJson, deviceCode, deviceId, encKeyRecord, exportPublicJwk, generateDeviceKey, generateEncKey, hubProjectId, newPayload, peekPayload, signEnvelope, signRecord, toBase64url, type DeviceKind, type Envelope, type PublicJwk } from "@aitrack/core";
import { cloudCommand } from "../src/cloud/cli.ts";
import { startServer } from "../src/index.ts";
import { CloudAdmin } from "../src/cloud/admin.ts";
import { Handover, type Seen } from "../src/cloud/handover.ts";
import { Lead } from "../src/cloud/lead.ts";
import { CloudNode, CommandRunner, DEFAULT_POLICY, deviceKey, HubError, NodeFiles, readPolicy, TrustStore, type HubDevice, type NodeActions } from "../src/cloud/node.ts";
import { Refusal } from "../src/cloud/tasks.ts";
import { goesWith, plainName } from "../src/cloud/trust.ts";
import { noTasks, STUCK, until } from "./hub.ts";

// What a hub that was taken over could do while the person approves a device: it answers as it likes.
let dir: string;
let server: Server;
let hub: string;
let devices: unknown[];
let approvals: unknown[];
/** The commands this computer answered, by their ids. */
let answered: string[];

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aitrack-trust-"));
  devices = [];
  approvals = [];
  answered = [];
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const say = (o: unknown) => res.end(JSON.stringify(o));
      if (req.url === "/v1/auth/challenge") return say({ challenge: "c" });
      if (req.url === "/v1/auth/session") return say({ token: "t" });
      if (req.url === "/v1/devices" && req.method === "GET") return say({ devices });
      if (req.url === "/v1/devices") return say({ state: "active", kid: "x" });
      if (req.url === "/v1/devices/approve") approvals.push(JSON.parse(body));
      const result = /^\/v1\/commands\/([^/]+)\/result$/.exec(req.url ?? "");
      if (result) answered.push(result[1]!);
      return say({});
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  hub = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await cloudCommand(["init", "--hub", hub, "--name", "Mac", "--setup-code", "x", "--data-dir", dir]);
});
afterEach(async () => {
  server.close();
  // What a node was writing when it was stopped may still come.
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const device = async () => {
  const pair = await generateDeviceKey();
  const jwk = await exportPublicJwk(pair.publicKey);
  const kid = await deviceId(jwk);
  return { kid, jwk, sign: pair.privateKey, enc: await encKeyRecord(pair.privateKey, kid, await exportPublicJwk((await generateEncKey()).publicKey)) };
};
type Device = Awaited<ReturnType<typeof device>>;
const trusted = async () => JSON.parse(await readFile(path.join(dir, "cloud", "trust.json"), "utf8").catch(() => '{"keys":[]}')).keys as { kid: string }[];

const row = (d: Pick<Device, "kid" | "jwk" | "enc">, more: object = {}) => ({ kid: d.kid, name: "Phone", kind: "app", jwk: d.jwk, enc: d.enc, state: "pending", ...more });

describe("approving a device over a hub that was taken over", () => {
  it("does not take the hub's own key under the phone's id", async () => {
    const phone = await device();
    const attacker = await device();
    const code = await deviceCode(phone.jwk);
    for (const [command, state] of [["approve", "pending"], ["trust", "active"]] as const) {
      devices = [row({ ...attacker, kid: phone.kid }, { state, pairCode: code })];
      await expect(cloudCommand([command, code, "--data-dir", dir])).rejects.toThrow(/do not approve anything/);
    }
    expect(await trusted()).toEqual([]);
    expect(approvals).toEqual([]);
  });

  it("takes the device whose key gives the code on its screen, whatever else the hub lists", async () => {
    const phone = await device();
    const attacker = await device();
    // The real phone is listed under a wrong id, next to a key of the hub under the phone's id.
    devices = [row({ ...attacker, kid: phone.kid }), row({ ...phone, kid: attacker.kid }), { kid: "x", jwk: null }];
    await cloudCommand(["approve", ...(await deviceCode(phone.jwk)).toLowerCase().split("-"), "--data-dir", dir]);
    expect((await trusted()).map((k) => k.kid)).toEqual([phone.kid]);
    // What it signed for the other computers is the phone's key too.
    const signed = peekPayload((approvals[0] as { envelope: Envelope }).envelope)!.body as { device: { kid: string; jwk: PublicJwk } };
    expect(signed.device).toMatchObject({ kid: phone.kid, jwk: phone.jwk });
  });

  it("takes no id and no short code any more, and grants a strong key only when the person says so", async () => {
    const phone = await device();
    devices = [row(phone, { strong: true })];
    await expect(cloudCommand(["approve", phone.kid, "--data-dir", dir])).rejects.toThrow(/16 characters/);
    await expect(cloudCommand(["approve", "123456", "--data-dir", dir])).rejects.toThrow(/16 characters/);
    await expect(cloudCommand(["approve", await deviceCode(phone.jwk), "--data-dir", dir])).rejects.toThrow(/Face ID/);
    expect(await trusted()).toEqual([]);
    await cloudCommand(["approve", await deviceCode(phone.jwk), "--strong", "--data-dir", dir]);
    expect(await trusted()).toMatchObject([{ kid: phone.kid, strong: true }]);
  });

  it("takes a device for a computer only when the person says so, whatever the device and the hub say", async () => {
    const [phone, mac] = [await device(), await device()];
    const [phoneCode, macCode] = [await deviceCode(phone.jwk), await deviceCode(mac.jwk)];
    for (const [command, state] of [["approve", "pending"], ["trust", "active"]] as const) {
      // A phone that calls itself a computer (or that the hub calls one): the person is asked first, and nothing is done.
      devices = [row(phone, { state, kind: "node" }), row(mac, { state, kind: "app" })];
      await expect(cloudCommand([command, phoneCode, "--data-dir", dir])).rejects.toThrow(/says it is a computer.*--computer/);
      // And the other way round: a computer the hub calls an app does not become one that may not change devices unseen.
      await expect(cloudCommand([command, macCode, "--computer", "--data-dir", dir])).rejects.toThrow(/did not register as a computer/);
    }
    expect(await trusted()).toEqual([]);
    expect(approvals).toEqual([]);
    devices = [row(phone), row(mac, { name: "Studio", kind: "node" })];
    await cloudCommand(["approve", phoneCode, "--data-dir", dir]);
    await cloudCommand(["approve", macCode, "--computer", "--data-dir", dir]);
    const [first, second] = await trusted();
    expect(first).toMatchObject({ kid: phone.kid, kind: "app" });
    expect(first).not.toHaveProperty("changesDevices");
    expect(second).toMatchObject({ kid: mac.kid, kind: "node", changesDevices: true });
    // The other computers hear it from the approval this one signed.
    expect(approvals.map((x) => (peekPayload((x as { envelope: Envelope }).envelope)!.body as { device: { kind: string } }).device.kind)).toEqual(["app", "node"]);
  });

  it("lets a vault's service onto the hub, and never into its own list", async () => {
    const service = await device();
    const code = await deviceCode(service.jwk);
    devices = [row(service, { kind: "vault", name: "Vault on the Mini" })];
    let said = "";
    const out = vi.spyOn(process.stdout, "write").mockImplementation((s) => ((said += String(s)), true));
    try {
      await cloudCommand(["approve", code, "--data-dir", dir]);
      devices = [row(service, { kind: "vault", name: "Vault on the Mini", state: "active" })];
      await cloudCommand(["devices", "--data-dir", dir]);
    } finally {
      out.mockRestore();
    }
    expect(said).toContain("as a vault's service");
    expect(said).toContain("only for its vault");
    expect((peekPayload((approvals[0] as { envelope: Envelope }).envelope)!.body as { device: object }).device).toMatchObject({ kid: service.kid, kind: "vault" });
    await expect(cloudCommand(["trust", code, "--data-dir", dir])).rejects.toThrow(/vault's service/);
    expect(await trusted()).toEqual([]);
  });

  it("does not approve a device whose encryption key the hub changed", async () => {
    const phone = await device();
    const attacker = await device();
    // Under the phone's own code, with an encryption key the phone did not sign: what this computer publishes would be the attacker's to read.
    for (const enc of [attacker.enc, { ...attacker.enc, kid: phone.kid }, undefined]) {
      devices = [row({ ...phone, enc: enc as Device["enc"] })];
      await expect(cloudCommand(["approve", await deviceCode(phone.jwk), "--data-dir", dir])).rejects.toThrow(/encryption key/);
    }
    expect(await trusted()).toEqual([]);
  });

  it("never prints a waiting device's code, and shows names without control characters", async () => {
    const phone = await device();
    devices = [row(phone, { name: "Pho\u001b[2Jne" })];
    let printed = "";
    const write = vi.spyOn(process.stdout, "write").mockImplementation((s) => ((printed += String(s)), true));
    try {
      await cloudCommand(["devices", "--data-dir", dir]);
    } finally {
      write.mockRestore();
    }
    expect(printed).toContain(phone.kid);
    expect(printed).toContain("Pho[2Jne");
    expect(printed).not.toContain(await deviceCode(phone.jwk));
    expect(printed).not.toContain("\u001b");
  });
});

describe("this computer's policy", () => {
  it("takes the phone's newer commands by itself only from someone who wrote no policy", async () => {
    const file = path.join(dir, "policy.json");
    const newer = ["task.answer", "task.show", "task.later", "task.stop"] as const;
    expect((await readPolicy(file)).allow).toEqual(expect.arrayContaining([...newer]));
    // How much a chat may do is changed from a phone only for who names that in the file.
    expect((await readPolicy(file)).allow).not.toContain("access.set");
    // Narrowed: to some commands, to some projects, or not at all yet. What came later is not among them.
    for (const text of ['{"allow": ["ping", "task.reply"]}', '{"projects": ["landing-page"]}', "{}"]) {
      await writeFile(file, text);
      const { allow } = await readPolicy(file);
      expect(allow, text).toContain("task.reply");
      for (const action of newer) expect(allow, text).not.toContain(action);
    }
    await writeFile(file, '{"allow": ["task.answer"]}');
    expect((await readPolicy(file)).allow).toEqual(["task.answer"]);
  });

  it("allows nothing but a ping when its file cannot be read as a policy", async () => {
    const file = path.join(dir, "policy.json");
    expect(await readPolicy(file)).toEqual(DEFAULT_POLICY);
    await writeFile(file, '{"allow": ["ping", "run.stop"], "projects": ["landing-page"]}');
    expect(await readPolicy(file)).toEqual({ allow: ["ping", "run.stop"], projects: ["landing-page"] });
    for (const bad of ['{"allow": ["ping"],}', "", "null", "[]", '{"allow": "ping"}', '{"projects": "landing-page"}']) {
      await writeFile(file, bad);
      expect(await readPolicy(file), bad).toEqual({ allow: ["ping"] });
    }
  });
});

describe("the trust list, from what the hub kept", () => {
  const minutes = (n: number) => Date.now() + n * 60_000;
  const trust = (by: Device, d: Device, at: number, more: object = {}) => signEnvelope(by.sign, by.kid, newPayload("device.trust", "*", { device: { kid: d.kid, name: "Pad", kind: "app", jwk: d.jwk, ...more } }, 60_000, at));
  const revoke = (by: Device, kid: string, at: number) => signEnvelope(by.sign, by.kid, newPayload("device.revoke", "*", { kid }, 60_000, at));
  const listed = (d: Device, more: Partial<HubDevice> = {}): HubDevice => ({ kid: d.kid, name: "Pad", kind: "app", jwk: d.jwk, enc: d.enc, state: "active", ...more });
  /** This computer's list, with one key the person added: another computer, unless something else is said. */
  const store = async (by: Device, options: { strong?: boolean; kind?: DeviceKind } = { kind: "node" }) => {
    const t = new TrustStore(path.join(dir, "t", "trust.json"));
    await t.addLocal(by.jwk, "Studio", options);
    return t;
  };

  it("takes approvals and revocations from while it was off, in the order they were signed", async () => {
    const [mac, pad, old, stranger] = [await device(), await device(), await device(), await device()];
    const t = await store(mac);
    // Listed the wrong way round; one approved and revoked again; one approved by nobody trusted here.
    const list = [
      listed(old, { state: "revoked", revocation: await revoke(mac, old.kid, minutes(-10)), approval: await trust(mac, old, minutes(-30)) }),
      listed(pad, { approval: await trust(mac, pad, minutes(-20)) }),
      listed(stranger, { approval: await trust(stranger, stranger, minutes(-5)) }),
    ];
    expect(await t.sync(list)).toBe(true);
    expect(t.list().map((k) => k.kid).sort()).toEqual([mac.kid, pad.kid].sort());
    expect(t.get(pad.kid)).toMatchObject({ via: mac.kid, enc: { kty: "EC" } });
    expect(await t.sync(list)).toBe(false);
  });

  it("never lets the hub bring a device back that was revoked or taken out here", async () => {
    const [mac, pad] = [await device(), await device()];
    const t = await store(mac);
    const approval = await trust(mac, pad, minutes(-30));
    expect(await t.apply(approval)).toBe("trusted");
    expect(await t.apply(await revoke(mac, pad.kid, minutes(-10)))).toBe("revoked 1");
    // The old approval again, also after a restart; and with the revocation held back.
    expect(await t.apply(approval)).toBe("taken out");
    const restarted = await new TrustStore(path.join(dir, "t", "trust.json")).load();
    await restarted.sync([listed(pad, { approval })]);
    expect(restarted.get(pad.kid)).toBeUndefined();
    // Taken out by the person here: an approval from before does not count either.
    await t.addLocal(pad.jwk, "Pad");
    await t.remove(pad.kid);
    expect(await t.apply(approval)).toBe("taken out");
    // Trusted again by the person: an old revocation does not take it away.
    await t.addLocal(pad.jwk, "Pad");
    expect(await t.apply(await revoke(mac, pad.kid, minutes(-10)))).toBe("trusted again since");
    expect(t.get(pad.kid)).toBeDefined();
  });

  it("drops with a device what it brought in, and keeps what the person added", async () => {
    const [mac, pad, watch] = [await device(), await device(), await device()];
    const t = await store(mac);
    await t.apply(await trust(mac, pad, minutes(-30), { strong: true }));
    await t.apply(await trust(pad, watch, minutes(-20)));
    // Strong only when a strong key says so; an approval of a device trusted already changes nothing.
    expect(t.get(pad.kid)?.strong).toBeUndefined();
    expect(t.get(watch.kid)?.via).toBe(pad.kid);
    expect(await t.apply(await trust(pad, mac, minutes(-10)))).toBe("trusted already");
    expect(t.get(mac.kid)?.via).toBe("local");
    await t.remove(pad.kid);
    expect(t.list().map((k) => k.kid)).toEqual([mac.kid]);
    expect(await t.apply(await trust(pad, watch, minutes(0)))).toBe("unknown or untrusted key");
  });

  it("does not take an encryption key the device did not sign", async () => {
    const [phone, attacker] = [await device(), await device()];
    const t = await store(phone);
    await t.sync([listed(phone, { enc: attacker.enc })]);
    expect(t.get(phone.kid)?.enc).toBeUndefined();
    await t.sync([listed(phone)]);
    expect(t.get(phone.kid)?.enc).toBeDefined();
  });

  it("takes an approval or a revocation from a phone only when its key asks for the person", async () => {
    const [phone, pad, mac] = [await device(), await device(), await device()];
    // Somebody holds the unlocked phone, or got its key: they cannot let their own device in, nor throw the others out.
    const t = await store(phone, { kind: "app" });
    await t.addLocal(mac.jwk, "Studio", { kind: "node" });
    for (const more of [{}, { strong: true }, { kind: "node" }]) expect(await t.apply(await trust(phone, pad, minutes(-5), more))).toBe("needs a key that asks for the person");
    expect(await t.apply(await revoke(phone, mac.kid, minutes(1)))).toBe("needs a key that asks for the person");
    // Nor by way of the hub's list, whatever it says about the phone there.
    const listing = [
      listed(phone, { kind: "node", strong: true }),
      listed(pad, { approval: await trust(phone, pad, minutes(-4)) }),
      listed(mac, { state: "revoked", revocation: await revoke(phone, mac.kid, minutes(1)) }),
    ];
    await t.sync(listing);
    expect(t.list().map((k) => k.kid).sort()).toEqual([phone.kid, mac.kid].sort());
    expect(t.get(phone.kid)).not.toHaveProperty("changesDevices");

    // The same phone with a key that asks: both are taken.
    const s = new TrustStore(path.join(dir, "s", "trust.json"));
    await s.addLocal(phone.jwk, "Phone", { kind: "app", strong: true });
    await s.addLocal(mac.jwk, "Studio", { kind: "node" });
    expect(await s.apply(await trust(phone, pad, minutes(-5)))).toBe("trusted");
    expect(await s.apply(await revoke(phone, mac.kid, minutes(1)))).toBe("revoked 1");
    expect(s.list().map((k) => k.kid).sort()).toEqual([phone.kid, pad.kid].sort());
    // What it let in is a phone without such a key: that one changes nothing.
    expect(await s.apply(await trust(pad, mac, minutes(1)))).toBe("needs a key that asks for the person");
  });

  it("takes a vault's service in from nobody, and nobody in from it", async () => {
    const [mac, service, pad] = [await device(), await device(), await device()];
    const t = await store(mac, { kind: "node" });
    expect(await t.apply(await trust(mac, service, minutes(-5), { kind: "vault" }))).toBe("a vault's service");
    // Nor one that also says it may change devices: that is no approval at all.
    expect(await t.apply(await trust(mac, service, minutes(-4), { kind: "vault", strong: true }))).toBe("malformed payload");
    expect(await t.apply(await trust(service, pad, minutes(-3)))).toMatch(/not trusted|unknown/);
    // The one after it in the hub's list is heard all the same, also one of a kind that a newer version made up.
    await t.sync([listed(service, { approval: await trust(mac, service, minutes(-5), { kind: "vault" }) }), listed(service, { approval: await trust(mac, service, minutes(-5), { kind: "something new" }) }), listed(pad, { approval: await trust(mac, pad, minutes(-4)) })]);
    expect(t.list().map((k) => k.kid).sort()).toEqual([mac.kid, pad.kid].sort());
  });

  it("goes by what the person said on a computer, not by what is only noted as the device's kind", async () => {
    const [phone, pad] = [await device(), await device()];
    const file = path.join(dir, "t", "trust.json");
    const t = await store(phone, { kind: "node" });
    // A list from before this was asked: it says "node", and nobody confirmed it.
    const saved = JSON.parse(await readFile(file, "utf8")) as { keys: Record<string, unknown>[] };
    await writeFile(file, JSON.stringify({ ...saved, keys: saved.keys.map(({ changesDevices: _, ...k }) => k) }));
    const approval = await trust(phone, pad, minutes(-5));
    expect(await t.apply(approval)).toBe("needs a key that asks for the person");
    // Nothing is lost by refusing: once the person says it, what the hub kept is taken.
    await t.addLocal(phone.jwk, "Studio", { kind: "node" });
    await t.sync([listed(pad, { approval })]);
    expect(t.get(pad.kid)?.via).toBe(phone.kid);
  });

  it("takes from another computer what the person did there: a phone let in, a lost one taken out, a third computer", async () => {
    const [mac, phone, pad, third] = [await device(), await device(), await device(), await device()];
    const t = await store(mac);
    await t.apply(await trust(mac, phone, minutes(-30), { strong: true }));
    await t.apply(await trust(mac, third, minutes(-29), { kind: "node" }));
    await t.apply(await trust(mac, pad, minutes(-28)));
    // The hub takes the strong phone's word too, so this computer does not fall behind it.
    expect([phone, third, pad].map((d) => Boolean(t.get(d.kid)?.changesDevices))).toEqual([true, true, false]);
    // Raising a chat's access here still needs that the person said "strong" here.
    expect(t.get(phone.kid)?.strong).toBeUndefined();
    expect(await t.apply(await revoke(third, pad.kid, minutes(-20)))).toBe("revoked 1");
    expect(await t.apply(await revoke(mac, phone.kid, minutes(-10)))).toBe("revoked 1");
    expect(t.list().map((k) => k.kid).sort()).toEqual([mac.kid, third.kid].sort());
  });

  it("lets any device take itself out, and nobody else with it", async () => {
    const [mac, phone, pad] = [await device(), await device(), await device()];
    const t = await store(mac);
    await t.apply(await trust(mac, phone, minutes(-30)));
    await t.apply(await trust(mac, pad, minutes(-30)));
    expect(await t.apply(await revoke(phone, phone.kid, minutes(-10)))).toBe("revoked 1");
    expect(t.list().map((k) => k.kid).sort()).toEqual([mac.kid, pad.kid].sort());
  });

  it("does not write back a device the person takes out while the hub's list is read", async () => {
    const [mac, phone, pad] = [await device(), await device(), await device()];
    const list = [listed(phone, { approval: await trust(mac, phone, minutes(-2)) }), listed(pad, { approval: await trust(mac, pad, minutes(-1)) })];
    // The node and the screen of the app each have a list of the same file. The node reads the file when it begins to look, when
    // it knows who is in the hub's list, and when it writes. The person takes the phone out at each of these moments in turn,
    // and in the last one before the node wrote anything: which comes first is not left to how fast the computer is.
    const load = TrustStore.prototype.load;
    for (const [at, known] of [[1, true], [2, true], [3, true], [3, false]] as const) {
      const file = path.join(dir, `both-${at}-${known}`, "trust.json");
      const [node, screen] = [new TrustStore(file), new TrustStore(file)];
      await node.addLocal(mac.jwk, "Studio", { kind: "node" });
      if (known) await node.sync(list.slice(0, 1));
      let reads = 0;
      let out: Promise<boolean> | undefined;
      const spy = vi.spyOn(TrustStore.prototype, "load").mockImplementation(async function (this: TrustStore) {
        const read = await load.call(this);
        reads += 1;
        // The node has the file for itself when it writes: then the person's change waits until it is through.
        if (reads === at) out = screen.remove(phone.kid);
        if (reads === at && at < 3) await out;
        return read;
      });
      try {
        await node.sync(list);
        expect(await out, `the phone was there, ${at}`).toBe(true);
      } finally {
        spy.mockRestore();
      }
      expect((await new TrustStore(file).load()).list().map((k) => k.kid), `taken out at ${at}`).toEqual([mac.kid, pad.kid]);
    }
  }, STUCK);

  it("follows what this computer itself revoked on the hub, and lets nobody in by its own approval there", async () => {
    const [me, phone, pad] = [await device(), await device(), await device()];
    const t = await store(phone, { kind: "app" });
    const list = [listed(phone, { state: "revoked", revocation: await revoke(me, phone.kid, minutes(1)) }), listed(pad, { approval: await trust(me, pad, minutes(-1)) })];
    // Only its own key makes it its own: for another computer this is a stranger's word.
    await t.sync(list, await device());
    expect(t.list().map((k) => k.kid)).toEqual([phone.kid]);
    await t.sync(list, me);
    expect(t.list()).toEqual([]);
  });
});

describe("the trust list, whatever the hub's list has in it", () => {
  const MIN = 60_000;
  const minutes = (n: number) => Date.now() + n * MIN;
  const say = (by: Device, typ: "device.trust" | "device.revoke", body: object, at: number) => signEnvelope(by.sign, by.kid, newPayload(typ, "*", body, MIN, at));
  const trust = (by: Device, d: Device, at: number, more: object = {}) => say(by, "device.trust", { device: { kid: d.kid, name: "Pad", kind: "app", jwk: d.jwk, ...more } }, at);
  const revoke = (by: Device, d: Device, at: number) => say(by, "device.revoke", { kid: d.kid }, at);
  const listed = (d: Device, more: Partial<HubDevice> = {}): HubDevice => ({ kid: d.kid, name: "Pad", kind: "app", jwk: d.jwk, enc: d.enc, state: "active", ...more });
  const file = () => path.join(dir, "t", "trust.json");
  const names = (t: TrustStore, all: Record<string, Device>) => Object.keys(all).filter((n) => t.get(all[n]!.kid));
  const store = async (by: Device) => {
    const t = new TrustStore(file());
    await t.addLocal(by.jwk, "Studio", { kind: "node" });
    return t;
  };

  it("checks each record by itself: one that cannot be read holds nothing else up", async () => {
    const [mac, phone, pad, watch] = [await device(), await device(), await device(), await device()];
    const t = await store(mac);
    await t.apply(await trust(mac, phone, minutes(-30)));
    // An ordinary phone signs what is no revocation of anybody; a trusted computer's own words can be damaged too.
    const odd = [{ kid: { toString: 7, valueOf: 7 } }, { kid: 7 }, { kid: ["x"] }, {}, { KID: phone.kid }];
    const list = [
      ...(await Promise.all(odd.map(async (body, i) => listed(phone, { revocation: await say(phone, "device.revoke", body, minutes(-20 + i)) })))),
      listed(watch, { approval: await trust(mac, watch, minutes(-9), { name: { toString: 7 } }) }),
      listed(watch, { approval: await signEnvelope(mac.sign, mac.kid, { ...peekPayload(await trust(mac, watch, minutes(-9)))!, iat: 9e15, exp: 9e15 + 1 }) }),
      listed(pad, { approval: await trust(mac, pad, minutes(-1)) }),
    ];
    await t.sync(list);
    expect(names(t, { mac, phone, pad, watch })).toEqual(["mac", "phone", "pad"]);

    // Whatever goes wrong with one of them, but not when the file cannot be written.
    const next = await device();
    const both = [listed(watch, { approval: await trust(mac, watch, minutes(-8)) }), listed(next, { approval: await trust(mac, next, minutes(-7)) })];
    const fails = vi.spyOn(t as unknown as { check(): Promise<string> }, "check").mockImplementationOnce(() => Promise.reject(new TypeError("odd")));
    await t.sync(both);
    expect(names(t, { watch, next })).toEqual(["next"]);
    fails.mockRestore();
    if (process.getuid?.() === 0) return;
    await chmod(path.dirname(file()), 0o500);
    try {
      await expect(t.sync(both)).rejects.toThrow(/EACCES/);
      // A look that brings nothing new writes nothing, and waits for nobody.
      expect(await t.sync([both[1]!])).toBe(false);
    } finally {
      await chmod(path.dirname(file()), 0o700);
    }
  });

  it("never has this computer itself in its list, nor whom its own old approvals would bring", async () => {
    const [me, mac, phone, pad] = [await device(), await device(), await device(), await device()];
    const t = await store(mac);
    // Another computer's true approval of this one, on another device's row; and what this one signed once.
    const list = [listed(phone, { approval: await trust(mac, me, minutes(-20), { kind: "node" }) }), listed(pad, { approval: await trust(me, pad, minutes(-10)) })];
    await t.sync(list, me);
    expect(await t.apply(list[0]!.approval, me)).toBe("this computer itself");
    expect(names(t, { me, mac, phone, pad })).toEqual(["mac"]);
    // A list from before that was refused is put right.
    await t.sync(list);
    expect(names(t, { me, mac, phone, pad })).toEqual(["me", "mac", "pad"]);
    expect(await t.sync(list, me)).toBe(true);
    expect(names(await new TrustStore(file()).load(), { me, mac, phone, pad })).toEqual(["mac"]);
    // Nobody was taken out by that: another computer's word about the pad still counts.
    await t.sync([listed(pad, { approval: await trust(mac, pad, minutes(-5)) })], me);
    expect(names(t, { me, mac, pad })).toEqual(["mac", "pad"]);
  });

  it("stays with the hub when an ordinary phone's word about itself is broken", async () => {
    const files = new NodeFiles(path.join(dir, "cloud"));
    const [mac, phone, pad] = [await device(), await device(), await device()];
    const own = new TrustStore(files.trust);
    await own.addLocal(mac.jwk, "Studio", { kind: "node" });
    await own.addLocal(phone.jwk, "Phone", { kind: "app" });
    devices = [listed(phone, { revocation: await say(phone, "device.revoke", { kid: { toString: 7 } }, minutes(-2)) }), listed(pad, { approval: await trust(mac, pad, minutes(-1)) })];
    const logs: string[] = [];
    const node = new CloudNode(files, dir, nothing(), (m) => logs.push(m));
    try {
      await node.start();
      await until(() => Boolean(node.trust.get(pad.kid)));
      expect(logs.join("\n")).not.toMatch(/convert|primitive/);
    } finally {
      node.stop();
    }
  });

  it("closes for a device only with a key on the curve, so one device cannot stop it for all", async () => {
    const [mac, phone] = [await device(), await device()];
    const t = await store(mac);
    const beside = { ...phone.jwk, y: phone.jwk.x };
    await t.addLocal(phone.jwk, "Phone");
    await t.sync([listed(phone, { enc: await signRecord(phone.sign, phone.kid, "device.enc", { enc: beside }) })]);
    expect(t.get(phone.kid)).not.toHaveProperty("enc");
    // One that an earlier version took: it goes, the device stays, and its record is read again.
    const saved = JSON.parse(await readFile(file(), "utf8")) as { keys: { kid: string }[] };
    await writeFile(file(), JSON.stringify({ ...saved, keys: saved.keys.map((k) => (k.kid === phone.kid ? { ...k, enc: beside } : k)) }));
    expect((await t.load()).get(phone.kid)).not.toHaveProperty("enc");
    await t.sync([listed(phone)]);
    expect(t.get(phone.kid)?.enc).toBeDefined();
  });

  it("lets no approval bring back who was taken out, whatever the clocks say", async () => {
    const [mac, other, pad, watch] = [await device(), await device(), await device(), await device()];
    const t = await store(mac);
    await t.addLocal(other.jwk, "Other", { kind: "node" });
    // Signed by a clock that is ahead of this computer's, then taken out here.
    const ahead = await trust(mac, pad, minutes(0.9));
    expect(await t.apply(ahead)).toBe("trusted");
    await t.remove(pad.kid);
    expect(await t.apply(ahead)).toBe("taken out");
    // Nor one that was held back, nor one signed later; after a restart too.
    const again = [ahead, await trust(other, pad, minutes(0.9)), await trust(mac, pad, minutes(0.5))];
    for (const list of [t, await new TrustStore(file()).load()]) {
      await list.sync(again.map((approval) => listed(pad, { approval })));
      expect(names(list, { mac, other, pad })).toEqual(["mac", "other"]);
    }
    // The revocation may stand before the approval, by the clocks they were signed with.
    await t.sync([listed(watch, { approval: await trust(mac, watch, minutes(0)), revocation: await revoke(other, watch, minutes(-4)) })]);
    expect(t.get(watch.kid)).toBeUndefined();
    // Only the person brings one back.
    await t.addLocal(pad.jwk, "Pad");
    expect(t.get(pad.kid)).toBeDefined();
  });

  it("takes a device out at once, by a clock that is behind or ahead", async () => {
    const [mac, other, pad, watch] = [await device(), await device(), await device(), await device()];
    const t = await store(mac);
    await t.addLocal(other.jwk, "Other", { kind: "node" });
    await t.apply(await trust(mac, pad, minutes(0)));
    expect(await t.apply(await revoke(other, pad, minutes(-4)))).toBe("revoked 1");
    await t.apply(await trust(mac, watch, minutes(0)));
    expect(await t.apply(await revoke(other, watch, minutes(10)))).toBe("revoked 1");
    // An approval from ahead waits for its time.
    const next = await device();
    expect(await t.apply(await trust(mac, next, minutes(10)))).toBe("issued in the future");
    // One the person added here: what was signed about then may be from after it, what is clearly older is not.
    const phone = await device();
    await t.addLocal(phone.jwk, "Phone");
    expect(await t.apply(await revoke(other, phone, minutes(-7)))).toBe("trusted again since");
    expect(await t.apply(await revoke(other, phone, minutes(-4)))).toBe("revoked 1");
  });

  it("hears in one look whoever came in, also with a clock that is behind", async () => {
    const [mac, third, pad] = [await device(), await device(), await device()];
    const t = await store(mac);
    await t.sync([listed(pad, { approval: await trust(third, pad, minutes(-3)) }), listed(third, { approval: await trust(mac, third, minutes(0), { kind: "node" }) })]);
    expect(names(t, { mac, third, pad })).toEqual(["mac", "third", "pad"]);
  });

  it("signs no name that nobody would take", () => {
    expect(plainName(`${"x".repeat(79)}📱`)).toBe("x".repeat(79));
    expect(plainName("Pad \ud83d")).toBe("Pad ");
    expect(plainName("Telefon 📱")).toBe("Telefon 📱");
  });

  describe("when its file is damaged", () => {
    afterEach(() => void vi.useRealTimers());

    it("trusts nobody, changes nothing by itself, and starts anew with the person's word, without who was taken out", async () => {
      const [me, mac, gone, later] = [await device(), await device(), await device(), await device()];
      const before = [listed(gone, { approval: await trust(mac, gone, minutes(-10)) }), listed(later, { state: "revoked", revocation: await revoke(me, later, minutes(-9)) })];
      const damaged = ["", "{", "null", "[]", "{}", '{"keys":{}}', `{"keys":[],"gone":{"${gone.kid}":"yesterday"}}`, '{"keys":[],"gone":["x"]}', '{"keys":[],"gone":{},"since":"now"}'];
      for (const text of damaged) {
        await rm(path.dirname(file()), { recursive: true, force: true });
        await mkdir(path.dirname(file()));
        await writeFile(file(), text);
        const t = await new TrustStore(file()).load();
        expect(t.broken, text).toBeDefined();
        await t.sync(before, me);
        expect(await t.remove(mac.kid)).toBe(false);
        expect([t.list(), await readFile(file(), "utf8"), await readdir(path.dirname(file()))], text).toEqual([[], text, ["trust.json"]]);

        await t.addLocal(mac.jwk, "Studio", { kind: "node" });
        expect(t.broken).toBeUndefined();
        const kept = (await readdir(path.dirname(file()))).filter((f) => /^trust\.json\.\d+\.old$/.test(f));
        expect(kept).toHaveLength(1);
        expect(await readFile(path.join(path.dirname(file()), kept[0]!), "utf8")).toBe(text);
        // Not even one from a clock that is ahead: it may be older than this list.
        const near = listed(later, { approval: await trust(mac, later, minutes(0.9)) });
        for (const list of [t, await new TrustStore(file()).load()]) {
          await list.sync([...before, near]);
          expect(names(list, { mac, gone, later }), text).toEqual(["mac"]);
        }
      }
      // What is approved from now on counts again.
      vi.useFakeTimers({ toFake: ["Date"], now: minutes(20) });
      const t = await new TrustStore(file()).load();
      expect(await t.apply(await trust(mac, later, minutes(0)))).toBe("trusted");
    });

    it("does the same when it may not be read, and takes a missing one for a new list", async () => {
      const [mac, pad] = [await device(), await device()];
      const approval = await trust(mac, pad, minutes(-10));
      const fresh = await new TrustStore(file()).load();
      expect(fresh.broken).toBeUndefined();
      await fresh.addLocal(mac.jwk, "Studio", { kind: "node" });
      expect(await fresh.apply(approval)).toBe("trusted");
      await fresh.remove(pad.kid);
      if (process.getuid?.() === 0) return;
      await chmod(file(), 0);
      const t = await new TrustStore(file()).load();
      expect([t.broken, t.list()]).toEqual([expect.stringMatching(/EACCES/), []]);
      await t.addLocal(mac.jwk, "Studio", { kind: "node" });
      expect(await t.apply(approval)).toBe("from before this list was started anew");
    });

    it("is said on the screen, in Terminal and in the log", async () => {
      const files = new NodeFiles(path.join(dir, "cloud"));
      expect(await new CloudAdmin(dir).view()).not.toHaveProperty("trustBroken");
      await writeFile(files.trust, "{");
      expect(await new CloudAdmin(dir).view()).toMatchObject({ trustBroken: true });
      let said = "";
      const out = vi.spyOn(process.stdout, "write").mockImplementation((s) => ((said += String(s)), true));
      await cloudCommand(["status", "--data-dir", dir]).finally(() => out.mockRestore());
      expect(said).toMatch(/damaged.*aitrack cloud trust/);
      const logs: string[] = [];
      const node = new CloudNode(files, dir, nothing(), (m) => logs.push(m));
      try {
        await node.start();
        await until(() => logs.some((m) => m.includes("cannot be read")));
        // Said once, not at each look.
        await node.trustChanged();
        await node.trustChanged();
        expect(logs.filter((m) => m.includes("cannot be read"))).toHaveLength(1);
      } finally {
        node.stop();
      }
    });
  });
});

describe("this computer's settings for the hub, when they are damaged", () => {
  const damaged = ["", "{", "null", "[]", "{}", '{"hub":"https://hub.test"}', '{"hub":"https://hub.test","hubId":"hub.test","name":"Mac","lead":"nevr"}', '{"hub":"https://hub.test","hubId":"hub.test","name":"Mac","enabled":"no"}'];
  const actions = { ...nothing(), projects: () => [{ key: "shared", hubId: hubProjectId("shared"), name: "S" }, { key: "own", hubId: hubProjectId("own"), name: "O" }] } as unknown as NodeActions;
  let files: NodeFiles;
  beforeEach(() => void (files = new NodeFiles(path.join(dir, "cloud"))));
  afterEach(() => void vi.useRealTimers());

  /** Who manages the two projects once it has settled. */
  const leads = async () => {
    vi.useFakeTimers({ toFake: ["Date", "performance", "setInterval", "clearInterval"] });
    const node = new CloudNode(files, dir, actions);
    try {
      await expect(node.start()).rejects.toThrow(/settings for the hub .* cannot be read/);
      const first = [node.leadOf("shared").here, node.leadOf("own").here];
      await vi.advanceTimersByTimeAsync(21_000);
      return [first, [node.leadOf("shared").here, node.leadOf("own").here]];
    } finally {
      node.stop();
      vi.useRealTimers();
    }
  };

  it("leaves a project to the other computer that wants it, as without a hub, and never counts as not set up", async () => {
    for (const text of damaged) {
      await writeFile(files.config, text);
      await writeFile(files.lead, JSON.stringify({ rivals: { [hubProjectId("shared")]: Date.now() } }));
      expect(await leads(), text).toEqual([[false, false], [false, true]]);
      expect(await readFile(files.config, "utf8")).toBe(text);
    }
    // One that was told never to manage does not begin with it now.
    await writeFile(files.lead, JSON.stringify({ role: "never", rivals: {} }));
    expect(await leads()).toEqual([[false, false], [false, false]]);
    // No settings at all: it was never set up.
    await rm(files.config);
    expect(await new CloudNode(files, dir, actions).start()).toBe(false);
  });

  it("does not make the app the manager of everything", async () => {
    await writeFile(files.config, "{");
    await writeFile(files.lead, JSON.stringify({ role: "never" }));
    const running = await startServer({ port: 0, dataDir: dir, watch: false });
    try {
      const plan = path.join(dir, "landing-page.aitrack");
      await copyFile(path.resolve("examples/landing-page.aitrack"), plan);
      const { key } = await running.manager.addProject(plan);
      expect(running.runs.lead(key).here).toBe(false);
    } finally {
      await running.close();
    }
  });

  it("is said on the screen and in Terminal, and setting it up again keeps the damaged file and what it may manage", async () => {
    const admin = new CloudAdmin(dir);
    await admin.change({ lead: "never" });
    // Noted when the app starts with it.
    const node = new CloudNode(files, dir, nothing());
    await node.start();
    node.stop();
    await writeFile(files.config, "{");
    expect(await admin.view()).toEqual({ configured: false, configBroken: true });
    for (const change of [() => admin.change({ enabled: false }), () => admin.approve("7Z9C-R8J2-4KQM-X0TB")]) await expect(change()).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/damaged/) });
    let said = "";
    const out = vi.spyOn(process.stdout, "write").mockImplementation((s) => ((said += String(s)), true));
    await cloudCommand(["status", "--data-dir", dir]).finally(() => out.mockRestore());
    expect(said).toMatch(/damaged.*aitrack cloud init/);
    expect(await readFile(files.config, "utf8")).toBe("{");

    await writeFile(files.state, '{"offsets":{"a":1}}');
    await admin.connect({ hub, name: "Mac" });
    expect(await admin.view()).toMatchObject({ configured: true, lead: "never" });
    // Whichever hub that was: the events go again.
    expect(await readFile(files.state, "utf8")).toBe("{}\n");
    const kept = (await readdir(path.dirname(files.config))).filter((f) => /^config\.json\.\d+\.old$/.test(f));
    expect(kept).toHaveLength(1);
    expect(await readFile(path.join(path.dirname(files.config), kept[0]!), "utf8")).toBe("{");
  });
});

describe("which computer manages a project", () => {
  /** One lease on a hub that can be cut off, with a clock the test moves. */
  class FakeHub {
    now = 1_000_000;
    down = new Set<string>();
    lease = { holder: "", until: 0, epoch: 0 };
    seekers = new Set<string>();
    client(me: string) {
      return {
        call: async <T,>(method: string, p: string): Promise<T> => {
          if (this.down.has(me)) throw new Error("no network");
          const l = this.lease;
          if (l.until < this.now) l.holder = "";
          if (method === "DELETE") {
            if (l.holder === me) l.holder = "";
            return {} as T;
          }
          if (method === "POST") {
            if (l.holder && l.holder !== me) {
              this.seekers.add(me);
              throw new HubError(409, "held");
            }
            this.lease = { holder: me, until: this.now + 30_000, epoch: l.epoch + 1 };
          } else if (p.endsWith("seek=1")) this.seekers.add(me);
          return { ...this.lease, holder: this.lease.holder || undefined, seekers: [...this.seekers].filter((k) => k !== this.lease.holder) } as T;
        },
      };
    }
  }
  const lead = (hub: FakeHub, me: string, role: "first" | "backup" | "never" = "first", clock = { wall: () => hub.now, steady: () => hub.now }) =>
    new Lead(hub.client(me), me, path.join(dir, `lead-${me}.json`), () => role, () => undefined, clock);
  const pass = async (hub: FakeHub, ms: number, ...all: Lead[]) => {
    for (let t = 0; t < ms; t += 10_000) {
      hub.now += 10_000;
      for (const l of all) await l.tick(["p"]);
    }
  };

  it("waits for the hub's first answer, and is alone when nobody else wants the project", async () => {
    const hub = new FakeHub();
    hub.down.add("a");
    const a = lead(hub, "a");
    await a.tick(["p"]);
    expect(a.state("p")).toEqual({ here: false, waiting: true });
    // The hub does not answer: a computer nobody shares the project with goes on without it.
    await pass(hub, 20_000, a);
    expect(a.leads("p")).toBe(true);
  });

  it("stops before another can take over when it loses the hub, and does not come back beside it", async () => {
    const hub = new FakeHub();
    const [a, b] = [lead(hub, "a"), lead(hub, "b")];
    await a.tick(["p"]);
    await b.tick(["p"]);
    await pass(hub, 20_000, a, b);
    expect([a.leads("p"), b.state("p")]).toEqual([true, { here: false, holder: "a" }]);
    hub.down.add("a");
    for (let i = 0; i < 12; i += 1) {
      await pass(hub, 10_000, a, b);
      expect(a.leads("p") && b.leads("p"), `both at ${i}`).toBe(false);
    }
    expect([a.leads("p"), b.leads("p")]).toEqual([false, true]);
    // Also after a restart without the hub: it remembers that another one wants the project.
    const restarted = await lead(hub, "a").load();
    await pass(hub, 20_000, restarted, b);
    expect(restarted.state("p")).toEqual({ here: false, waiting: true });
    hub.down.clear();
    await pass(hub, 10_000, restarted, b);
    expect([restarted.leads("p"), b.leads("p")]).toEqual([false, true]);
  });

  it("does not think it still leads after the computer slept", async () => {
    const hub = new FakeHub();
    let steady = 0;
    const a = lead(hub, "a", "first", { wall: () => hub.now, steady: () => steady });
    const b = lead(hub, "b");
    await a.tick(["p"]);
    await b.tick(["p"]);
    await a.tick(["p"]);
    // The steady clock stood still while it slept.
    hub.now += 3_600_000;
    steady += 5;
    expect(a.leads("p")).toBe(false);
  });

  it("says that it leads again when it did not notice that its time had run out", async () => {
    const hub = new FakeHub();
    const told: boolean[] = [];
    const a: Lead = new Lead(hub.client("a"), "a", path.join(dir, "lead-told.json"), () => "first", (p) => void told.push(a.leads(p)), { wall: () => hub.now, steady: () => hub.now });
    const b = lead(hub, "b");
    for (const l of [a, b, a]) await l.tick(["p"]);
    expect(told).toEqual([true]);
    // The computer slept, and nobody took the project meanwhile: what waited for the lead goes on, by what the others did.
    hub.now += 60_000;
    await a.tick(["p"]);
    expect(told).toEqual([true, false, true]);
    await a.tick(["p"]);
    expect(told).toHaveLength(3);
  });

  it("lets a backup in only when nobody else takes it, and one that never manages not at all", async () => {
    const hub = new FakeHub();
    const [backup, never] = [lead(hub, "backup", "backup"), lead(hub, "never", "never")];
    await backup.tick(["p"]);
    await never.tick(["p"]);
    expect([backup.leads("p"), never.leads("p")]).toEqual([true, false]);
    const other = new FakeHub();
    const [first, second] = [lead(other, "first"), lead(other, "second", "backup")];
    await second.tick(["p"]);
    await first.tick(["p"]);
    await second.tick(["p"]);
    expect([first.leads("p"), second.leads("p")]).toEqual([true, false]);
    // The holder knows that a backup waits, so without the hub it does not go on alone.
    await pass(other, 10_000, first, second);
    other.down.add("first");
    await pass(other, 40_000, first);
    expect(first.leads("p")).toBe(false);
    await pass(other, 40_000, second);
    expect(second.leads("p")).toBe(true);
  });

  /** Computers with a lease each and the way back from a backup, on one hub; each knows the others and what they did. */
  const team = async (hub: FakeHub, roles: Record<string, "first" | "backup" | "never">) => {
    const all: Record<string, { lead: Lead; hand: Handover; quiet: boolean; knows: boolean; gave: string[] }> = {};
    for (const [me, role] of Object.entries(roles)) {
      const mine = lead(hub, me, role);
      const c = { lead: mine, hand: undefined as unknown as Handover, quiet: true, knows: true, gave: [] as string[] };
      c.hand = new Handover(
        {
          role: () => role,
          holder: (p) => (mine.state(p).here ? undefined : mine.state(p).holder),
          ready: () => c.knows,
          seen: () => ({}),
          ask: async (to, p) => {
            if (hub.down.has(me) || hub.down.has(to)) return null;
            return all[to]!.hand.wanted(p).then((detail) => ({ ok: true, detail }), (e: Refusal) => ({ ok: false, detail: e.message, code: e.code }));
          },
          look: () => mine.tick(["p"]),
          holds: (p) => mine.holds(p),
          quiet: () => c.quiet,
          give: async (p) => (await mine.give(p)) && c.gave.push(String(hub.now)) > 0,
        },
        () => hub.now,
      );
      all[me] = c;
    }
    const here = () => Object.keys(all).filter((k) => all[k]!.lead.leads("p"));
    /** Time goes by for all that are on; never do two manage at once. Who managed, one after the other. */
    const go = async (ms: number, ...off: string[]) => {
      const was: string[] = [];
      for (let t = 0; t < ms; t += 10_000) {
        hub.now += 10_000;
        for (const [k, c] of Object.entries(all)) {
          if (off.includes(k)) continue;
          await c.lead.tick(["p"]);
          await c.hand.settle("p");
          await c.hand.want(["p"]);
          expect(here().length, `${here().join()} at ${hub.now}`).toBeLessThanOrEqual(1);
          const now = here()[0];
          if (now && was.at(-1) !== now) was.push(now);
        }
      }
      return was;
    };
    // Each asks the hub as soon as it is connected, and knows of the others.
    for (let i = 0; i < 2; i += 1) for (const c of Object.values(all)) await c.lead.tick(["p"]);
    return { all, go, here };
  };

  it("does not think it is alone while it asks who has the project, nor beside another backup that is new too", async () => {
    const hub = new FakeHub();
    const b = lead(hub, "b", "backup");
    await pass(hub, 40_000, b);
    const client = hub.client("a");
    const seen: boolean[] = [];
    const a: Lead = new Lead({ call: async <T,>(method: string, p: string): Promise<T> => (seen.push(a.leads("p")), client.call<T>(method, p)) }, "a", path.join(dir, "lead-asks.json"), () => "first", () => undefined, { wall: () => hub.now, steady: () => hub.now });
    await a.tick(["p"]);
    expect([seen, a.state("p")]).toEqual([[false, false], { here: false, holder: "b" }]);
    // Two backups that nobody knows of yet, on a hub where the project is free: one of them has it, after its time.
    const other = new FakeHub();
    const two = [lead(other, "c", "backup"), lead(other, "d", "backup")];
    for (let i = 0; i < 6; i += 1) {
      for (const l of two) {
        await l.tick(["p"]);
        expect(two.filter((x) => x.leads("p")).length, `at ${i}`).toBeLessThanOrEqual(1);
      }
      other.now += 10_000;
    }
    expect(two.filter((x) => x.leads("p"))).toHaveLength(1);
  });

  it("goes back from a backup to the computer that manages first, once that one stays and knows what happened", async () => {
    const hub = new FakeHub();
    const { all, go, here } = await team(hub, { first: "first", backup: "backup" });
    await go(20_000);
    expect(here()).toEqual(["first"]);
    // Its lease runs out first, then the backup waits its time.
    expect(await go(120_000, "first")).toEqual(["first", "backup"]);
    // It is there again, and does not know everything yet: the backup goes on, however long that takes.
    all.first!.hand.connected();
    all.first!.knows = false;
    expect(await go(600_000)).toEqual(["backup"]);
    all.first!.knows = true;
    // Not in the middle of something, and then without being asked again.
    all.backup!.quiet = false;
    expect(await go(60_000)).toEqual(["backup"]);
    all.backup!.quiet = true;
    expect(await all.backup!.hand.settle("p")).toBe(true);
    expect(await go(20_000)).toEqual(["first"]);
    expect(await go(3_600_000)).toEqual(["first"]);
    expect(all.backup!.gave).toHaveLength(1);
  });

  it("does not ask before it was there for half a minute", async () => {
    const hub = new FakeHub();
    const { all, go } = await team(hub, { first: "first", backup: "backup" });
    await go(60_000, "first");
    all.first!.hand.connected();
    expect(await go(20_000)).toEqual(["backup"]);
    expect(await go(10_000)).toEqual(["first"]);
  });

  it("does not go to and fro: not between two backups or two that manage first, and not with one that comes and goes", async () => {
    for (const roles of [{ a: "backup", b: "backup" }, { a: "first", b: "first" }, { a: "backup", b: "never" }] as const) {
      const { all, go } = await team(new FakeHub(), roles);
      expect(await go(4 * 3_600_000), JSON.stringify(roles)).toHaveLength(1);
      expect([all.a!.gave, all.b!.gave]).toEqual([[], []]);
    }
    // One that manages first is there for a minute and gone for a minute, for two hours: it gets the project at most every ten minutes.
    const { all, go } = await team(new FakeHub(), { first: "first", backup: "backup" });
    for (let i = 0; i < 60; i += 1) {
      await go(60_000, "first");
      all.first!.hand.connected();
      await go(60_000);
    }
    const { gave } = all.backup!;
    expect(gave.length).toBeGreaterThan(1);
    for (let i = 1; i < gave.length; i += 1) expect(Number(gave[i]) - Number(gave[i - 1])).toBeGreaterThanOrEqual(600_000);
  });

  it("a computer that does nothing with a project takes it when it is free, and gives it to one that asks", async () => {
    const hub = new FakeHub();
    let idle = true;
    const clock = { wall: () => hub.now, steady: () => hub.now };
    const mine = new Lead(hub.client("idle"), "idle", path.join(dir, "lead-idle.json"), () => "first", () => undefined, clock, () => idle);
    const works = lead(hub, "works");
    let quiet = false;
    const hand = new Handover(
      { role: () => (idle ? "backup" : "first"), holder: () => undefined, ready: () => true, seen: () => ({}), ask: async () => null, look: async () => undefined, holds: (p) => mine.holds(p), quiet: () => quiet, give: (p) => mine.give(p) },
      () => hub.now,
    );
    // Free: it does not wait like a backup, so what the person starts there begins at once as before.
    await mine.tick(["p"]);
    expect(mine.leads("p")).toBe(true);
    // Asked in the middle of something, it remembers the wish; turned on meanwhile, it keeps the project.
    await expect(hand.wanted("p")).rejects.toMatchObject({ code: "busy" });
    [idle, quiet] = [false, true];
    expect([await hand.settle("p"), mine.leads("p")]).toEqual([false, true]);
    await expect(hand.wanted("p")).rejects.toMatchObject({ code: "refused" });
    // It does nothing with it again: it lets it go, and does not take it back before the other one had its time.
    idle = true;
    expect(await hand.wanted("p")).toBe("given");
    await pass(hub, 10_000, mine);
    expect([mine.leads("p"), hub.lease.holder]).toEqual([false, ""]);
    await works.tick(["p"]);
    await pass(hub, 40_000, works, mine);
    expect([works.leads("p"), mine.leads("p")]).toEqual([true, false]);
    // That one is gone: the project is not without a computer.
    await pass(hub, 40_000, mine);
    expect(mine.leads("p")).toBe(true);
  });

  it("asks one that does not do this only once an hour, and another one at once", async () => {
    const now = { at: 1_000_000 };
    const asked: string[] = [];
    let holder = "old";
    const hand = new Handover(
      { role: () => "first", holder: () => holder, ready: () => true, seen: () => ({}), ask: async (to) => (asked.push(to), { ok: false, detail: "not a command this app knows", code: "invalid" }), look: async () => undefined, holds: () => false, quiet: () => true, give: async () => false },
      () => now.at,
    );
    for (let i = 0; i < 180; i += 1) {
      now.at += 10_000;
      await hand.want(["p"]);
    }
    expect(asked).toEqual(["old"]);
    holder = "other";
    await hand.want(["p"]);
    expect(asked).toEqual(["old", "other"]);
  });

  /** A computer that asks another one, which answers "says" and is there as "seen" says; how many minutes after the start it asked. */
  const asker = () => {
    const s = { at: 0, holder: "old" as string | undefined, seen: { app: "1", since: 1 } as Seen, says: "refused" as "refused" | "busy" | "ok" | null, asked: [] as number[] };
    const hand = new Handover(
      {
        role: () => "first",
        holder: () => s.holder,
        ready: () => true,
        seen: () => ({ ...s.seen }),
        ask: async () => {
          s.asked.push(s.at / 60_000);
          return s.says && (s.says === "ok" ? { ok: true, detail: "given" } : { ok: false, detail: "no", code: s.says });
        },
        look: async () => void (s.holder = undefined),
        holds: () => false,
        quiet: () => true,
        give: async () => false,
      },
      () => s.at,
    );
    /** Time goes by, and "each" is called before each look. */
    const go = async (minutes: number, each: () => void = () => undefined) => {
      for (const end = s.at + minutes * 60_000; s.at < end; ) {
        s.at += 10_000;
        each();
        await hand.want(["p"]);
      }
    };
    return { s, hand, go };
  };

  it("asks one that said no again soon after it is there anew, and has the project back within two minutes", async () => {
    for (const anew of [{ app: "1", since: 2 }, { app: "2", since: 1 }, { app: "2", since: 2 }]) {
      const { s, hand, go } = asker();
      await go(12);
      expect([s.asked, hand.keeps("p")]).toEqual([[0.5], true]);
      // Updated: from now on it gives the project back.
      s.seen = anew;
      s.says = "ok";
      await go(2);
      expect([s.asked.length, s.holder], JSON.stringify(anew)).toEqual([2, undefined]);
    }
    // Right after it said no: a minute later, not at once.
    const { s, go } = asker();
    await go(1);
    s.seen.since = 2;
    await go(30);
    expect(s.asked).toEqual([0.5, 1.5]);
  });

  it("does not ask one again and again that goes on saying no, however often it connects", async () => {
    // There anew once, and then it stays: once more, then every hour.
    const once = asker();
    await once.go(10);
    once.s.seen.since = 2;
    await once.go(130);
    expect(once.s.asked.map(Math.round)).toEqual([1, 10, 70, 130]);

    // New at each look, for eight hours; with the project free in between, or not.
    for (const free of [false, true]) {
      const { s, go } = asker();
      let n = 0;
      await go(8 * 60, () => {
        n += 1;
        s.seen.since = n;
        s.holder = free && n % 2 ? undefined : "old";
      });
      const gaps = s.asked.slice(1).map((at, i) => Math.round((at - s.asked[i]!) * 6) / 6);
      expect(s.asked.length).toBeLessThanOrEqual(14);
      gaps.forEach((gap, i) => expect(gap, `${free} ${gaps.join()}`).toBeGreaterThanOrEqual(Math.min(60, 2 ** i)));
      // It connects no more: then it counts anew from the next time on.
      const before = s.asked.length;
      s.holder = "old";
      await go(121);
      expect(s.asked.length - before).toBeLessThanOrEqual(3);
      s.seen.since = -1;
      s.says = "ok";
      await go(2);
      expect(s.holder).toBeUndefined();
    }
  });

  it("does not take no answer for a new beginning", async () => {
    const { s, go } = asker();
    let n = 0;
    // It connects all the time, and every other question is lost on the way.
    await go(8 * 60, () => {
      s.seen.since = n += 1;
      s.says = s.asked.length % 2 ? null : "refused";
    });
    // As often as without that, and each lost one once more.
    expect(s.asked.length).toBeLessThanOrEqual(2 * 14);
    // One that is only busy is asked as before, connected anew or not.
    const busy = asker();
    busy.s.says = "busy";
    await busy.go(5);
    expect(busy.s.asked).toEqual([0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]);
  });

  it("has it again when nobody takes it, and when the hub did not hear that it was let go", async () => {
    const hub = new FakeHub();
    const [first, backup] = [lead(hub, "first"), lead(hub, "backup", "backup")];
    await pass(hub, 40_000, backup);
    // One that manages first gives nothing away, nor one that has nothing.
    expect(await first.give("p")).toBe(false);
    expect(await backup.give("p")).toBe(true);
    expect(backup.state("p")).toEqual({ here: false, waiting: true });
    await pass(hub, 10_000, backup);
    expect(backup.leads("p")).toBe(false);
    await pass(hub, 20_000, backup);
    expect(backup.leads("p")).toBe(true);
    // Letting go while a renewal is still on its way: it is not taken again behind its back.
    const client = hub.client("slow");
    const slow = new Lead(
      { call: async <T,>(method: string, p: string): Promise<T> => (method === "POST" && (await new Promise((r) => setTimeout(r, 30))), client.call<T>(method, p)) },
      "slow", path.join(dir, "lead-slow.json"), () => "backup", () => undefined, { wall: () => hub.now, steady: () => hub.now },
    );
    await backup.leave();
    await pass(hub, 40_000, slow);
    expect(slow.holds("p")).toBe(true);
    const [, gave] = await Promise.all([slow.tick(["p"]), slow.give("p")]);
    expect([gave, hub.lease.holder, slow.leads("p")]).toEqual([true, "", false]);
    await pass(hub, 30_000, backup);
    hub.down.add("backup");
    expect(await backup.give("p")).toBe(false);
    expect(backup.leads("p")).toBe(false);
    hub.down.clear();
    await pass(hub, 10_000, backup, first);
    expect([backup.leads("p"), first.leads("p")]).toEqual([true, false]);
    // Also not when it has it.
    await backup.leave();
    await first.tick(["p"]);
    expect(first.holds("p")).toBe(true);
    expect(await first.give("p")).toBe(false);
    expect(first.holds("p")).toBe(true);
  });
});

/** An app without projects. */
const nothing = (): NodeActions => {
  const none = async () => "ok";
  return { projects: () => [], run: none, tasks: noTasks, handBack: none, stopRuns: none, stopLook: none, message: none, editMessage: none, unsend: none, addImage: none, readImage: async () => new Uint8Array(), board: () => null, manager: () => null };
};

describe("answers to commands", () => {
  const MIN = 60_000;
  afterEach(() => void vi.useRealTimers());
  /** Two devices and the computer; the hub has both in its list, and the phone is trusted. */
  const setUp = async () => {
    const files = (who: string) => new NodeFiles(path.join(dir, who));
    const [mac, phone, stranger] = [await deviceKey(files("mac")), await deviceKey(files("phone")), await deviceKey(files("stranger"))];
    const trust = new TrustStore(path.join(dir, "t3", "trust.json"));
    await trust.addLocal(phone.jwk, "Phone");
    const start = () => new CommandRunner(mac, trust, () => DEFAULT_POLICY, nothing(), () => true, undefined, async (kid) => (kid === stranger.kid ? stranger.jwk : undefined)).remember(path.join(dir, "seen3.jsonl"));
    const ping = async (from = phone, more: { at?: number; jti?: string; aud?: string; typ?: "auth" } = {}) =>
      signEnvelope(from.sign, from.kid, { ...newPayload(more.typ ?? "command", more.aud ?? mac.kid, { box: await boxJson("command", from.kid, mac.kid, mac.enc, { project: "demo", action: "ping" }) }, MIN, more.at), ...(more.jti && { jti: more.jti }) });
    return { mac, phone, stranger, trust, start, ping };
  };
  const pong = { ok: true, detail: "pong", final: true };

  it("signs none for what the sender did not sign, or did not send here: the command itself still counts", async () => {
    const { phone, stranger, start, ping } = await setUp();
    const runner = await start();
    const command = await ping();
    const { jti } = peekPayload(command)!;
    const other = await ping();
    const text = (o: object) => toBase64url(new TextEncoder().encode(JSON.stringify(o)));
    for (const [what, e] of Object.entries({
      "another signature": { ...command, sig: other.sig },
      "another's name on it": { ...command, kid: stranger.kid },
      "another text": { ...command, payload: other.payload },
      "for another device": await ping(phone, { jti, aud: stranger.kid }),
      "no command": await ping(phone, { jti, typ: "auth" }),
      "somebody nobody knows": await ping(await deviceKey(new NodeFiles(path.join(dir, "nobody"))), { jti }),
      "cannot be read": await signEnvelope(phone.sign, phone.kid, { ...peekPayload(command)!, KID: "x" } as never),
      "no envelope": { payload: text(peekPayload(command)!) },
    })) {
      const r = await runner.run(e);
      expect(r, what).toMatchObject({ ok: false, code: "refused" });
      expect(r, what).not.toHaveProperty("final");
    }
    expect(await runner.run(command)).toMatchObject(pong);
    // The hub sends it once more: it has its answer.
    const twice = await runner.run(command);
    expect(twice).toMatchObject({ detail: "refused: replayed" });
    expect(twice).not.toHaveProperty("final");
  });

  it("tells a device that is not trusted so, and what it was told stays true", async () => {
    const { phone, stranger, trust, start, ping } = await setUp();
    let runner = await start();
    const command = await ping(stranger);
    expect(await runner.run(command)).toMatchObject({ ok: false, detail: "refused: unknown or untrusted key", from: stranger.kid, final: true });
    // Trusted a moment later, also after a restart: it does not run after all.
    await trust.addLocal(stranger.jwk, "Laptop");
    expect(await runner.run(command)).toMatchObject({ detail: "refused: replayed" });
    runner = await start();
    expect(await runner.run(command)).toMatchObject({ detail: "refused: replayed" });
    expect(await runner.run(await ping(stranger))).toMatchObject(pong);
    // It cannot use up the id of somebody else's command.
    await trust.remove(stranger.kid);
    const wanted = await ping(phone);
    expect(await runner.run(await ping(stranger, { jti: peekPayload(wanted)!.jti }))).toMatchObject({ detail: "refused: unknown or untrusted key" });
    expect(await runner.run(wanted)).toMatchObject(pong);
  });

  it("says that a command came at the wrong time only when it does not run at the right one", async () => {
    const { phone, start, ping } = await setUp();
    const now = Date.now();
    let runner = await start();
    const early = await ping(phone, { at: now + 5 * MIN });
    expect(await runner.run(early)).toMatchObject({ detail: "refused: issued in the future", final: true });
    // This computer's clock is ahead, and is set right then.
    vi.useFakeTimers({ toFake: ["Date"], now: now + 10 * MIN });
    const late = await ping(phone, { at: now });
    expect(await runner.run(late)).toMatchObject({ detail: "refused: expired", final: true });
    // Also after a restart, before the clock was set or after it.
    for (const restarted of [runner, await start()]) {
      vi.setSystemTime(now + 5000);
      expect(await restarted.run(late)).toMatchObject({ detail: "refused: replayed" });
    }
    runner = await start();
    expect(await runner.run(late)).toMatchObject({ detail: "refused: replayed" });
    vi.setSystemTime(now + 5 * MIN);
    expect(await runner.run(early)).toMatchObject({ detail: "refused: replayed" });
  });

  it("signs none when the command's id could not be written down", async () => {
    const { stranger, start, ping } = await setUp();
    const runner = await start();
    await rm(path.join(dir, "seen3.jsonl"));
    await mkdir(path.join(dir, "seen3.jsonl"));
    for (const from of [undefined, stranger]) {
      const r = await runner.run(await ping(from));
      expect(r).toMatchObject({ ok: false, detail: expect.stringMatching(/could not be written down/) });
      expect(r).not.toHaveProperty("final");
    }
  });

  it("goes to the hub only for the command itself", async () => {
    const files = new NodeFiles(path.join(dir, "cloud"));
    const [mac, phone] = [await deviceKey(files), await deviceKey(new NodeFiles(path.join(dir, "phone")))];
    await new TrustStore(files.trust).addLocal(phone.jwk, "Phone", { enc: phone.enc });
    const node = new CloudNode(files, dir, nothing());
    try {
      await node.start();
      const write = async () => signEnvelope(phone.sign, phone.kid, newPayload("command", mac.kid, { box: await boxJson("command", phone.kid, mac.kid, mac.enc, { project: "demo", action: "ping" }) }));
      const [command, other] = [await write(), await write()];
      const hears = (envelope: unknown) => node.handle("command", JSON.stringify({ envelope }));
      await hears({ ...command, sig: other.sig });
      expect(answered).toEqual([]);
      await hears(command);
      await hears(command);
      expect(answered).toEqual([peekPayload(command)!.jti]);
      // The log has all three.
      expect((await readFile(files.log, "utf8")).match(/bad signature|pong|replayed/g)).toEqual(["bad signature", "pong", "replayed"]);
    } finally {
      node.stop();
    }
  });
});

describe("commands", () => {
  it("runs one only once, also when the hub sends it again after a restart", async () => {
    const mac = await deviceKey(new NodeFiles(path.join(dir, "mac")));
    const phone = await deviceKey(new NodeFiles(path.join(dir, "phone")));
    const trust = new TrustStore(path.join(dir, "t2", "trust.json"));
    await trust.addLocal(phone.jwk, "Phone");
    const ran: string[] = [];
    const none = async () => "ok";
    const actions: NodeActions = { projects: () => [{ key: "p", hubId: "demo", name: "Demo" }], run: async (_k, t) => (ran.push(t), "started"), tasks: noTasks, handBack: none, stopRuns: none, stopLook: none, message: none, editMessage: none, unsend: none, addImage: none, readImage: async () => new Uint8Array(), board: () => null, manager: () => null };
    const start = () => new CommandRunner(mac, trust, () => DEFAULT_POLICY, actions).remember(path.join(dir, "seen.jsonl"));
    const send = async (task: string, from = phone, body?: object) =>
      signEnvelope(from.sign, from.kid, newPayload("command", mac.kid, body ?? { box: await boxJson("command", from.kid, mac.kid, mac.enc, { project: "demo", action: "task.run", args: { task } }) }));
    const first = await send("T-01");
    let runner = await start();
    expect(await runner.run(first)).toMatchObject({ ok: true });
    expect(await runner.run(first)).toMatchObject({ ok: false, detail: "refused: replayed" });
    runner = await start();
    expect(await runner.run(first)).toMatchObject({ ok: false, detail: "refused: replayed" });
    expect(ran).toEqual(["T-01"]);
    // In the clear, or closed for somebody else: not a command.
    expect(await runner.run(await send("T-02", phone, { project: "demo", action: "task.run", args: { task: "T-02" } }))).toMatchObject({ ok: false });
    expect(await runner.run(await send("T-02", phone, { box: await boxJson("command", mac.kid, mac.kid, mac.enc, { project: "demo", action: "task.run", args: { task: "T-02" } }) }))).toMatchObject({ ok: false });
    expect(ran).toEqual(["T-01"]);
  });

  it("runs nothing for an id that two projects here have", async () => {
    const mac = await deviceKey(new NodeFiles(path.join(dir, "mac")));
    const phone = await deviceKey(new NodeFiles(path.join(dir, "phone")));
    const trust = new TrustStore(path.join(dir, "t-same", "trust.json"));
    await trust.addLocal(phone.jwk, "Phone");
    const ran: string[] = [];
    const none = async () => "ok";
    const here = [{ key: "p", hubId: "demo", name: "Demo" }, { key: "q", hubId: "demo", name: "Demo copy" }, { key: "r", hubId: "other", name: "Other" }];
    const actions: NodeActions = { projects: () => here, run: async (k) => (ran.push(k), "started"), tasks: noTasks, handBack: none, stopRuns: none, stopLook: none, message: none, editMessage: none, unsend: none, addImage: none, readImage: async () => new Uint8Array(), board: () => null, manager: () => null };
    const runner = new CommandRunner(mac, trust, () => DEFAULT_POLICY, actions);
    const send = async (project: string) => runner.run(await signEnvelope(phone.sign, phone.kid, newPayload("command", mac.kid, { box: await boxJson("command", phone.kid, mac.kid, mac.enc, { project, action: "task.run", args: { task: "T-01" } }) })));
    expect(await send("demo")).toMatchObject({ ok: false, code: "refused", detail: expect.stringMatching(/more than one project/) });
    expect(await send("other")).toMatchObject({ ok: true });
    here.splice(1, 1);
    expect(await send("demo")).toMatchObject({ ok: true });
    expect(ran).toEqual(["r", "p"]);
  });

  it("says that another computer has it when this one does not manage the project", async () => {
    const mac = await deviceKey(new NodeFiles(path.join(dir, "mac")));
    const phone = await deviceKey(new NodeFiles(path.join(dir, "phone")));
    const trust = new TrustStore(path.join(dir, "t2", "trust.json"));
    await trust.addLocal(phone.jwk, "Phone");
    const did: string[] = [];
    const none = async () => (did.push("other"), "ok");
    const tasks = {
      ...noTasks,
      later: none,
      // Its own chats it knows, also when it does not manage the project.
      show: async (_k: string, task: string) => (did.push(`show ${task}`), "in front"),
      stop: async () => {
        throw new Refusal("gone", "no chat is at work on T-01");
      },
      answer: async (_k: string, _a: object, strong: boolean) => {
        throw new Refusal("busy", `strong: ${strong}`);
      },
    };
    const actions: NodeActions = { projects: () => [{ key: "p", hubId: "demo", name: "Demo" }], run: none, tasks, handBack: none, stopRuns: none, stopLook: none, message: none, editMessage: none, unsend: none, addImage: none, readImage: async () => new Uint8Array(), board: () => null, manager: () => null };
    const runner = (leads: boolean) => new CommandRunner(mac, trust, () => DEFAULT_POLICY, actions, () => leads);
    const send = async (r: CommandRunner, action: string, args: object, project = "demo") =>
      r.run(await signEnvelope(phone.sign, phone.kid, newPayload("command", mac.kid, { box: await boxJson("command", phone.kid, mac.kid, mac.enc, { project, action, args }) })));
    const backup = runner(false);
    for (const [action, args] of [["task.run", { task: "T-01" }], ["task.handBack", { task: "T-01" }], ["task.later", { task: "T-01", at: null }], ["manager.message", { text: "x" }], ["task.stop", { task: "T-01" }]] as const) {
      expect(await send(backup, action, args), action).toMatchObject({ ok: false, code: "elsewhere" });
    }
    expect(did).toEqual([]);
    expect(await send(backup, "task.show", { task: "T-01" })).toMatchObject({ ok: true });
    const lead = runner(true);
    expect(await send(lead, "task.stop", { task: "T-01" })).toMatchObject({ ok: false, code: "gone" });
    expect(await send(lead, "task.stop", { task: "T-01" }, "other")).toMatchObject({ ok: false, code: "elsewhere" });
    expect(await send(lead, "access.set", {})).toMatchObject({ ok: false, code: "strong" });
    expect(await send(lead, "task.jump", {})).toMatchObject({ ok: false, code: "invalid" });
    // Whether the key is strong is what this computer noted, not what the command says.
    const answer = { task: "T-01", id: "w_0123456789012345678901", choice: 0, strong: true };
    expect(await send(lead, "task.answer", answer)).toMatchObject({ code: "busy", detail: "strong: false" });
    await trust.addLocal(phone.jwk, "Phone", { strong: true });
    expect(await send(lead, "task.answer", answer)).toMatchObject({ code: "busy", detail: "strong: true" });
  });

  it("raises a chat's access only for a key that asks for the person; answering, writing and stopping need none", async () => {
    const mac = await deviceKey(new NodeFiles(path.join(dir, "mac")));
    const phone = await deviceKey(new NodeFiles(path.join(dir, "phone")));
    const trust = new TrustStore(path.join(dir, "t2", "trust.json"));
    const did: string[] = [];
    const say = (what: string) => async () => (did.push(what), what);
    const access = vi.fn(async () => "done");
    const tasks = { ...noTasks, answer: say("answer"), reply: say("reply"), stop: say("stop"), access };
    const none = say("other");
    const actions: NodeActions = { projects: () => [{ key: "p", hubId: "demo", name: "Demo" }], run: none, tasks, handBack: none, stopRuns: say("stop all"), stopLook: none, message: say("message"), editMessage: none, unsend: none, addImage: none, readImage: async () => new Uint8Array(), board: () => null, manager: () => null };
    // The person allowed it in this computer's policy: what is left is the key.
    let policy = { allow: [...DEFAULT_POLICY.allow, "access.set" as const] };
    const runner = new CommandRunner(mac, trust, () => policy, actions);
    const send = async (action: string, args: object = {}) =>
      runner.run(await signEnvelope(phone.sign, phone.kid, newPayload("command", mac.kid, { box: await boxJson("command", phone.kid, mac.kid, mac.enc, { project: "demo", action, args }) })));
    // Neither saying it in the command nor being let in as a computer makes the key a strong one.
    for (const kind of ["app", "node"] as const) {
      await trust.addLocal(phone.jwk, "Phone", { kind });
      expect(await send("access.set", { chat: "a", access: "full", strong: true }), kind).toMatchObject({ ok: false, code: "strong" });
      expect(await send("access.set", { chat: "a", access: "readonly" }), kind).toMatchObject({ ok: false, code: "strong" });
    }
    await trust.addLocal(phone.jwk, "Phone", { kind: "app" });
    const everyday = [["task.answer", { task: "T-01", id: "w_0123456789012345678901", choice: 0 }], ["task.reply", { task: "T-01", text: "go on" }], ["manager.message", { text: "hi" }], ["task.stop", { task: "T-01" }], ["stop.all", {}]] as const;
    for (const [action, args] of everyday) expect(await send(action, args), action).toMatchObject({ ok: true });
    expect(did).toEqual(["answer", "reply", "message", "stop", "stop all"]);
    await trust.addLocal(phone.jwk, "Phone", { kind: "app", strong: true });
    for (const args of [{}, { access: "full" }, { chat: "a" }, { chat: "a", access: "admin" }, { chat: "a", access: "constructor" }]) expect(await send("access.set", args), JSON.stringify(args)).toMatchObject({ ok: false, code: "invalid" });
    expect(access).not.toHaveBeenCalled();
    expect(await send("access.set", { chat: "a", access: "full", more: 1 })).toMatchObject({ ok: true, detail: "done" });
    expect(access.mock.calls).toEqual([["p", { chat: "a", access: "full" }]]);
    // Who wrote no policy has not allowed it, whatever the key.
    policy = DEFAULT_POLICY as typeof policy;
    expect(await send("access.set", { chat: "a", access: "full" })).toMatchObject({ ok: false, code: "refused", detail: "refused: access.set is not allowed on this computer" });
    expect(access).toHaveBeenCalledTimes(1);
  });
});

describe("the app's own cloud screen", () => {
  it("shows nothing and changes nothing without the control token; with it, sets up, approves and takes out", { timeout: 30_000 }, async () => {
    const token = "0123456789abcdef0123456789abcdef";
    const data = path.join(dir, "app");
    const running = await startServer({ port: 0, dataDir: data, controlToken: token, watch: false });
    const call = async (method: string, p: string, body?: unknown, auth = true) => {
      const res = await fetch(`${running.url}${p}`, { method, headers: { "content-type": "application/json", ...(auth && { "x-aitrack-token": token }) }, ...(body !== undefined && { body: JSON.stringify(body) }) });
      return { status: res.status, json: (await res.json()) as Record<string, never> & { error?: string } };
    };
    try {
      for (const [m, p] of [["GET", ""], ["POST", "/connect"], ["POST", "/approve"], ["POST", "/trust"], ["POST", "/untrust"], ["POST", "/revoke"], ["POST", "/settings"]] as const) {
        expect((await call(m, `/api/cloud${p}`, m === "POST" ? { code: "x", kid: "x", hub, name: "x" } : undefined, false)).status, p).toBe(401);
      }
      expect((await call("GET", "/api/cloud")).json).toEqual({ configured: false });
      for (const bad of ["http://hub.example.com", "ftp://hub", "not a url", "https://me:secret@hub.example.com"]) expect((await call("POST", "/api/cloud/connect", { hub: bad, name: "Mac" })).status, bad).toBe(400);
      expect((await call("GET", "/api/cloud")).json).toEqual({ configured: false });
      expect((await call("POST", "/api/cloud/connect", { hub, name: "Mac", setupCode: "x" })).json).toMatchObject({ state: "active" });

      const phone = await device();
      devices = [row(phone)];
      const view = (await call("GET", "/api/cloud")).json as unknown as { code: string; devices: { kid: string; state: string }[] };
      expect(view).toMatchObject({ configured: true, enabled: true, name: "Mac", lead: "first" });
      expect(view.devices).toEqual([{ kid: phone.kid, name: "Phone", kind: "app", state: "pending" }]);
      // The waiting device's code is not in what the screen gets: it cannot be copied from there.
      expect(JSON.stringify(view)).not.toContain(await deviceCode(phone.jwk));
      // Nothing private of this computer is either.
      const secret = JSON.parse(await readFile(path.join(data, "cloud", "device.json"), "utf8")) as { d: string; enc: { d: string } };
      for (const s of [secret.d, secret.enc.d]) expect(JSON.stringify(view)).not.toContain(s);
      expect((await call("POST", "/api/cloud/approve", { code: view.code })).status).toBe(404);
      expect((await call("POST", "/api/cloud/approve", { code: await deviceCode(phone.jwk) })).json).toMatchObject({ kid: phone.kid, trusted: { by: "you" } });
      devices = [row(phone, { state: "active" })];
      expect((await call("GET", "/api/cloud")).json).toMatchObject({ devices: [{ kid: phone.kid, trusted: { name: "Phone" } }] });
      expect((await call("POST", "/api/cloud/untrust", { kid: phone.kid })).json).toMatchObject({ had: true });
      expect((await call("POST", "/api/cloud/settings", { lead: "always" })).status).toBe(400);
      expect((await call("POST", "/api/cloud/settings", { lead: "backup", enabled: false })).json).toMatchObject({ lead: "backup", enabled: false });
      expect(running.cloud).toBeNull();
    } finally {
      await running.close();
    }
  });

  it("takes a device for a computer only with the person's tick, also one that was paired before", { timeout: 30_000 }, async () => {
    const token = "0123456789abcdef0123456789abcdef";
    const data = path.join(dir, "box");
    const running = await startServer({ port: 0, dataDir: data, controlToken: token, watch: false });
    const call = async (method: string, p: string, body?: unknown) => {
      const res = await fetch(`${running.url}/api/cloud${p}`, { method, headers: { "content-type": "application/json", "x-aitrack-token": token }, ...(body !== undefined && { body: JSON.stringify(body) }) });
      return { status: res.status, json: (await res.json()) as { error?: string; devices?: { kid: string; trusted?: object }[] } };
    };
    const file = path.join(data, "cloud", "trust.json");
    const list = async () => JSON.parse(await readFile(file, "utf8").catch(() => '{"keys":[]}')) as { keys: Record<string, unknown>[] };
    const noted = async (kid: string) => (await list()).keys.find((k) => k.kid === kid);
    try {
      await call("POST", "/connect", { hub, name: "Mac", setupCode: "x" });
      for (const [at, state] of [["/approve", "pending"], ["/trust", "active"]] as const) {
        const [mac, phone] = [await device(), await device()];
        devices = [row(mac, { state, kind: "node", name: "Studio" }), row(phone, { state })];
        const [macCode, phoneCode] = [await deviceCode(mac.jwk), await deviceCode(phone.jwk)];
        const signed = approvals.length;
        // No tick, no field, or something that is not a yes: it says "computer" itself, and that is not enough.
        for (const said of [{}, { computer: false }, { computer: null }, { computer: "true" }, { computer: 1 }, { computer: ["true"] }, { computer: {} }]) {
          const r = await call("POST", at, { code: macCode, ...said });
          expect([r.status, r.json.error], `${at} ${JSON.stringify(said)}`).toEqual([409, expect.stringMatching(/^That device says it is a computer/)]);
        }
        expect(await noted(mac.kid)).toBeUndefined();
        expect(approvals.length).toBe(signed);
        expect(await call("POST", at, { code: macCode, computer: true })).toMatchObject({ status: 200, json: { kid: mac.kid, trusted: { computer: true } } });
        expect(await noted(mac.kid)).toMatchObject({ kind: "node", changesDevices: true });
        // A phone: with the tick it is refused, without it it is let in, and may not change devices.
        expect(await call("POST", at, { code: phoneCode, computer: true })).toMatchObject({ status: 409, json: { error: expect.stringMatching(/^That device did not register as a computer/) } });
        expect((await call("POST", at, { code: phoneCode })).json).not.toHaveProperty("trusted.computer");
        expect(await noted(phone.kid)).not.toHaveProperty("changesDevices");
      }

      // Paired by an older version: trusted, and nobody was asked whether it is a computer.
      const old = await device();
      const code = await deviceCode(old.jwk);
      const older = { kid: old.kid, jwk: old.jwk, name: "Old Mac", kind: "node", via: "local", addedAt: new Date().toISOString() };
      const { keys, ...rest } = (await list()) as { keys: Record<string, unknown>[] };
      await writeFile(file, JSON.stringify({ ...rest, keys: [...keys, older] }));
      devices = [row(old, { state: "active", kind: "node", name: "Old Mac" })];
      const shown = async () => (await call("GET", "")).json.devices!.find((d) => d.kid === old.kid)!.trusted;
      expect(await shown()).toEqual({ name: "Old Mac", by: "you", unconfirmed: true });
      // The screen asks for an approval first, and trusts it when nobody waits with that code.
      expect((await call("POST", "/approve", { code, computer: true })).status).toBe(404);
      expect((await call("POST", "/trust", { code })).status).toBe(409);
      expect(await noted(old.kid)).not.toHaveProperty("changesDevices");
      expect((await call("POST", "/trust", { code, computer: true })).status).toBe(200);
      expect(await noted(old.kid)).toMatchObject({ changesDevices: true });
      devices = [row(old, { state: "active", kind: "node", name: "Old Mac" })];
      expect(await shown()).toEqual({ name: "Old Mac", by: "you", computer: true });
      // What the hub says about a phone does not ask the person to make a computer of it.
      const phone = (await list()).keys.find((k) => k.kind === "app")!;
      devices = [{ ...row(await device()), kid: phone.kid, jwk: phone.jwk, state: "active", kind: "node" }];
      expect((await call("GET", "")).json.devices!.find((d) => d.kid === phone.kid)!.trusted).toEqual({ name: "Phone", by: "you" });
    } finally {
      await running.close();
    }
  });
});

describe("who goes with a device that is taken out (protocol/vectors/revoke.json, the hub and the phone read the same file)", async () => {
  type Listed = { approvedBy?: string; state: string };
  const v = JSON.parse(await readFile(new URL("../../../protocol/vectors/revoke.json", import.meta.url), "utf8")) as { devices: Record<string, Listed>; cases: { what: string; kid: string; by: string; with: string[] }[] };
  const list = Object.entries(v.devices).map(([kid, d]) => ({ kid, ...d }));
  it.each(v.cases)("$what", (c) => {
    expect(goesWith(list, c.kid, c.by).sort()).toEqual(c.with);
    expect(goesWith([...list].reverse(), c.kid, c.by).sort()).toEqual(c.with);
  });
});

describe("who stops being trusted with a device that the person takes out here", () => {
  it("is said by this computer's own list, and is who it is then, whatever the hub says about who let whom in", { timeout: 30_000 }, async () => {
    const names = ["Laptop", "Finger", "Pad", "Other", "Studio", "Watch"] as const;
    const [laptop, finger, pad, other, studio, watch] = await Promise.all(names.map(device)) as [Device, Device, Device, Device, Device, Device];
    const nameOf = (kid: string) => names[[laptop, finger, pad, other, studio, watch].findIndex((d) => d.kid === kid)]!;
    const key = (d: Device, via: string, more: object = {}) => ({ kid: d.kid, jwk: d.jwk, name: nameOf(d.kid), kind: "app", via, addedAt: "2026-12-01T10:00:00.000Z", ...more });
    const file = path.join(dir, "cloud", "trust.json");
    // The laptop let the finger's key in, and that one the pad. The other phone's code was typed here.
    // The later ones stand first: the order of the list says nothing.
    const list = JSON.stringify({ keys: [key(pad, finger.kid), key(finger, laptop.kid, { strong: true, changesDevices: true }), key(laptop, "local", { kind: "node", changesDevices: true }), key(other, "local"), key(studio, "local", { kind: "node", changesDevices: true }), key(watch, studio.kid)], gone: {} });
    const goes = { Laptop: ["Finger", "Pad"], Finger: ["Pad"], Pad: [], Other: [], Studio: ["Watch"], Watch: [] };

    const me = (await new CloudAdmin(dir).view()).kid!;
    const hubSays = (approvedBy: (d: Device) => string | undefined, state = "active") => [laptop, finger, pad, other, studio, watch].map((d) => row(d, { state, approvedBy: approvedBy(d) }));
    const looks: [string, unknown[]][] = [
      ["the hub names somebody else", hubSays((d) => (d === laptop ? me : laptop.kid))],
      ["the hub names nobody", hubSays(() => undefined)],
      ["the hub has them as revoked", hubSays(() => undefined, "revoked")],
      ["the hub lists none of them", []],
    ];
    for (const [what, said] of looks) {
      devices = said;
      await writeFile(file, list);
      const view = await new CloudAdmin(dir).view();
      const shown = Object.fromEntries(view.devices!.filter((d) => d.trusted).map((d) => [nameOf(d.kid), (d.trusted!.with ?? []).map(nameOf).sort()]));
      expect(shown, what).toEqual(goes);
      // Alone, there is nothing to say.
      expect(view.devices!.find((d) => d.kid === pad.kid)!.trusted, what).not.toHaveProperty("with");
    }
    // What revoking takes along stays the hub's to say.
    devices = looks[0]![1];
    expect((await new CloudAdmin(dir).view()).devices!.find((d) => d.kid === laptop.kid)!.with!.map(nameOf).sort()).toEqual(["Finger", "Other", "Pad", "Studio", "Watch"]);

    // Then each of them is taken out: the names were those of who is gone.
    for (const d of [laptop, finger, pad, other, studio, watch]) {
      await writeFile(file, list);
      const admin = new CloudAdmin(dir);
      const said = (await admin.view()).devices!.find((x) => x.kid === d.kid)!.trusted!.with ?? [];
      expect(await admin.untrust(d.kid)).toBe(true);
      const left = (await trusted()).map((k) => k.kid);
      const out = [laptop, finger, pad, other, studio, watch].map((x) => x.kid).filter((kid) => !left.includes(kid));
      expect(out.map(nameOf).sort(), nameOf(d.kid)).toEqual([d.kid, ...said].map(nameOf).sort());
    }
  });
});

describe("who is left, by clocks that are not right (protocol/vectors/trust-order.json, the hub and the phone read the same file)", async () => {
  type Step = { by: string; lets?: string; takes?: string; at: number };
  type Case = { what: string; typed: string[]; said: Step[]; trusted: string[] };
  const v = JSON.parse(await readFile(new URL("../../../protocol/vectors/trust-order.json", import.meta.url), "utf8")) as { devices: Record<string, { kind: DeviceKind; strong?: boolean }>; cases: Case[]; passedOn: Case[] };

  const play = async (c: Case, onlyAtOnce: boolean) => {
    const all: Record<string, Device> = Object.fromEntries(await Promise.all(Object.keys(v.devices).map(async (n) => [n, await device()] as const)));
    const now = Date.now();
    const said = await Promise.all(
      c.said.map((s) => {
        const d = s.lets && all[s.lets]!;
        const p: Parameters<typeof signEnvelope>[2] = d ? newPayload("device.trust", "*", { device: { kid: d.kid, name: s.lets!, jwk: d.jwk, ...v.devices[s.lets!] } }, 300_000, now + s.at * 1000) : newPayload("device.revoke", "*", { kid: all[s.takes!]!.kid }, 300_000, now + s.at * 1000);
        return signEnvelope(all[s.by]!.sign, all[s.by]!.kid, p);
      }),
    );
    // Any row can carry any record: whose it is, only the record says.
    const rows = (list: Envelope[]) => list.map((e): HubDevice => ({ kid: all.phone!.kid, name: "x", kind: "app", jwk: all.phone!.jwk, state: "active", approval: e }));
    const left = async (looks: Envelope[][]) => {
      const t = new TrustStore(path.join(await mkdtemp(path.join(dir, "case-")), "trust.json"));
      for (const n of c.typed) await t.addLocal(all[n]!.jwk, n, { kind: "node" });
      for (const look of looks) await t.sync(rows(look));
      return Object.keys(all).filter((n) => t.get(all[n]!.kid)).sort();
    };
    const want = [...c.trusted].sort();
    // It was off: all at once, whichever comes first in the list.
    for (let i = 0; i < said.length; i += 1) {
      const turned = [...said.slice(i), ...said.slice(0, i)];
      expect(await left([turned]), `from ${i}`).toEqual(want);
      expect(await left([[...turned].reverse()]), `back from ${i}`).toEqual(want);
    }
    // It was on: each as it happened, with all from before.
    if (!onlyAtOnce) expect(await left(said.map((_, i) => said.slice(0, i + 1)))).toEqual(want);
  };

  it.each(v.cases)("$what", (c) => play(c, false));
  it.each(v.passedOn)("$what", (c) => play(c, true));
});
