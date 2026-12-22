import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deviceCode, deviceId, exportPublicJwk, generateDeviceKey, peekPayload, type Envelope, type PublicJwk } from "@aitrack/core";
import { cloudCommand } from "../src/cloud/cli.ts";
import { DEFAULT_POLICY, readPolicy } from "../src/cloud/node.ts";

// What a hub that was taken over could do while the person approves a device: it answers as it likes.
let dir: string;
let server: Server;
let hub: string;
let devices: unknown[];
let approvals: unknown[];

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aitrack-trust-"));
  devices = [];
  approvals = [];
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
      return say({});
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  hub = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await cloudCommand(["init", "--hub", hub, "--name", "Mac", "--setup-code", "x", "--data-dir", dir]);
});
afterEach(async () => {
  server.close();
  await rm(dir, { recursive: true, force: true });
});

const device = async (): Promise<{ kid: string; jwk: PublicJwk }> => {
  const jwk = await exportPublicJwk((await generateDeviceKey()).publicKey);
  return { kid: await deviceId(jwk), jwk };
};
const trusted = async () => JSON.parse(await readFile(path.join(dir, "cloud", "trust.json"), "utf8").catch(() => '{"keys":[]}')).keys as { kid: string }[];

const row = (d: { kid: string; jwk: PublicJwk }, more: object = {}) => ({ kid: d.kid, name: "Phone", kind: "app", jwk: d.jwk, state: "pending", ...more });

describe("approving a device over a hub that was taken over", () => {
  it("does not take the hub's own key under the phone's id", async () => {
    const phone = await device();
    const attacker = await device();
    const code = await deviceCode(phone.jwk);
    for (const [command, state] of [["approve", "pending"], ["trust", "active"]] as const) {
      devices = [row({ kid: phone.kid, jwk: attacker.jwk }, { state, pairCode: code })];
      await expect(cloudCommand([command, code, "--data-dir", dir])).rejects.toThrow(/do not approve anything/);
    }
    expect(await trusted()).toEqual([]);
    expect(approvals).toEqual([]);
  });

  it("takes the device whose key gives the code on its screen, whatever else the hub lists", async () => {
    const phone = await device();
    const attacker = await device();
    // The real phone is listed under a wrong id, next to a key of the hub under the phone's id.
    devices = [row({ kid: phone.kid, jwk: attacker.jwk }), row({ kid: attacker.kid, jwk: phone.jwk }), { kid: "x", jwk: null }];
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
    await expect(cloudCommand(["approve", await deviceCode(phone.jwk), "--data-dir", dir])).rejects.toThrow(/--strong/);
    expect(await trusted()).toEqual([]);
    await cloudCommand(["approve", await deviceCode(phone.jwk), "--strong", "--data-dir", dir]);
    expect(await trusted()).toMatchObject([{ kid: phone.kid, strong: true }]);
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
