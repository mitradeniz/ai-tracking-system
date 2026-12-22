import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deviceCode, deviceId, exportPublicJwk, generateDeviceKey, newPayload, signEnvelope } from "@aitrack/core";
import { cloudCommand } from "../src/cloud/cli.ts";
import { CloudNode, deviceKey, HubClient, NodeFiles, TrustStore, type NodeActions } from "../src/cloud/node.ts";

// The TypeScript node against the real Go hub: built here when Go is installed, skipped otherwise.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
let go = true;
try {
  execFileSync("go", ["version"], { stdio: "ignore" });
} catch {
  go = false;
}

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

const until = async (check: () => boolean | Promise<boolean>, ms = 8000) => {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
};

describe.skipIf(!go)("cloud node and the Go hub", () => {
  let dir: string;
  let hub: ChildProcess;
  let url: string;
  let setupCode: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-cloud-"));
    const bin = path.join(dir, "aitrack-hub");
    execFileSync("go", ["build", "-o", bin, "."], { cwd: path.join(repo, "hub"), stdio: "inherit" });
    const port = await freePort();
    url = `http://127.0.0.1:${port}`;
    hub = spawn(bin, ["-addr", `127.0.0.1:${port}`, "-data", path.join(dir, "hub"), "-id", "hub.test", "-open-limit", "1000"], { stdio: "ignore" });
    await until(async () => (await fetch(`${url}/v1/health`).catch(() => null))?.ok === true, 15000);
    setupCode = (await readFile(path.join(dir, "hub", "setup-code"), "utf8")).trim();
  }, 120_000);

  afterAll(() => {
    hub?.kill();
  });

  it("pairs, sends events once, and runs only commands signed by keys this computer trusts", { timeout: 60_000 }, async () => {
    // This computer (the node): registered with the setup code, so it is the first device.
    const nodeFiles = new NodeFiles(path.join(dir, "node", "cloud"));
    await mkdir(nodeFiles.dir, { recursive: true });
    await writeFile(nodeFiles.config, JSON.stringify({ hub: url, hubId: "hub.test", name: "Mac mini" }));
    const node = new HubClient({ hub: url, hubId: "hub.test", name: "Mac mini" }, await deviceKey(nodeFiles));
    expect(await node.register(setupCode)).toMatchObject({ state: "active" });

    // The phone: waits, shows a code; this computer approves it after comparing, and trusts it.
    const phoneFiles = new NodeFiles(path.join(dir, "phone"));
    const phone = new HubClient({ hub: url, hubId: "hub.test", name: "Phone" }, await deviceKey(phoneFiles));
    const waiting = await phone.register(undefined, "app");
    expect(waiting.state).toBe("pending");
    // The hub makes no code: the phone shows the one of its own key, and the person types it here.
    expect(waiting).not.toHaveProperty("pairCode");
    const aitrack = (...args: string[]) => cloudCommand([...args, "--data-dir", path.join(dir, "node")]);
    await aitrack("approve", await deviceCode(phone.key.jwk));
    expect((await new TrustStore(nodeFiles.trust).load()).get(phone.key.kid)).toMatchObject({ name: "Phone", via: "local" });

    // The node runs with fake actions and one project with two events.
    const eventsDir = path.join(dir, "node", "events");
    await mkdir(eventsDir, { recursive: true });
    await writeFile(path.join(eventsDir, "p-local.jsonl"), [{ id: "ev-1", type: "started", task: "T-01" }, { id: "ev-2", type: "done", task: "T-01" }].map((e) => JSON.stringify(e)).join("\n") + "\n");
    const calls: string[] = [];
    const actions: NodeActions = {
      projects: () => [{ key: "p-local", hubId: "landing-page", name: "Landing page" }],
      run: async (key, task) => (calls.push(`run ${key} ${task}`), `started ${task}`),
      reply: async (key, task, text) => (calls.push(`reply ${task} ${text}`), "sent"),
      handBack: async (_k, task) => (calls.push(`handBack ${task}`), "ok"),
      stopRuns: async () => (calls.push("stop"), "stopped 0"),
      stopLook: async (_k, then) => (calls.push(`look ${then}`), "stopped"),
      message: async (_k, text) => (calls.push(`message ${text}`), "the manager reads it now"),
      board: () => board,
      manager: () => ({ v: 1, enabled: true, running: false, log: [] }),
    };
    let board: unknown = { v: 1, counts: { total: 2, done: 1 }, tasks: [{ id: "T-01", status: "done" }, { id: "T-02", status: "blocked", reason: "Waiting for CI" }] };
    const logs: string[] = [];
    const cloud = new CloudNode(nodeFiles, eventsDir, actions, (m) => logs.push(m));
    expect(await cloud.start()).toBe(true);
    try {
      await phone.signIn();
      await until(async () => (await phone.call<{ last: number }>("GET", "v1/projects/landing-page/events").catch(() => ({ last: 0 }))).last === 2);
      // Sent again (a restart that forgot how far it got): nothing twice.
      await writeFile(nodeFiles.state, "{}");
      await cloud.pushAll();
      expect((await phone.call<{ last: number }>("GET", "v1/projects/landing-page/events")).last).toBe(2);
      // New lines go up when they come.
      await writeFile(path.join(eventsDir, "p-local.jsonl"), JSON.stringify({ id: "ev-3", type: "note", task: "T-02" }) + "\n", { flag: "a" });
      await cloud.pushAll();
      expect((await phone.call<{ last: number }>("GET", "v1/projects/landing-page/events")).last).toBe(3);

      // The board and the manager's state are published for the phone; the same content is not written twice.
      await until(async () => (await phone.call<{ rev: number }>("GET", "v1/projects/landing-page/docs/board")).rev === 1);
      expect((await phone.call<{ body: unknown }>("GET", "v1/projects/landing-page/docs/board")).body).toEqual(board);
      await cloud.publishAll();
      expect((await phone.call<{ rev: number }>("GET", "v1/projects/landing-page/docs/board")).rev).toBe(1);
      board = { ...(board as object), counts: { total: 2, done: 2 } };
      await cloud.publishAll();
      expect((await phone.call<{ rev: number }>("GET", "v1/projects/landing-page/docs/board")).rev).toBe(2);
      expect((await phone.call<{ body: { enabled: boolean } }>("GET", "v1/projects/landing-page/docs/manager")).body.enabled).toBe(true);
      // The phone writes to the manager.
      const said = await phone.command(node.key.kid, "landing-page", "manager.message", { text: "T-02 ne durumda?" });
      await until(async () => (await phone.call<{ state: string }>("GET", `v1/commands/${said.jti}`)).state === "done");
      expect(calls).toContain("message T-02 ne durumda?");
      calls.length = 0;

      // The phone sends a command: this computer runs it, and the phone gets the result.
      const sent = await phone.command(node.key.kid, "landing-page", "task.run", { task: "T-02" });
      await until(async () => (await phone.call<{ state: string }>("GET", `v1/commands/${sent.jti}`)).state === "done");
      const done = await phone.call<{ result: { ok: boolean; detail: string } }>("GET", `v1/commands/${sent.jti}`);
      expect(done.result).toMatchObject({ ok: true, detail: "started T-02" });
      expect(calls).toEqual(["run p-local T-02"]);

      // A device the phone approves is trusted here too (signed by a key trusted here).
      const tabletFiles = new NodeFiles(path.join(dir, "tablet"));
      const tablet = new HubClient({ hub: url, hubId: "hub.test", name: "Tablet" }, await deviceKey(tabletFiles));
      await tablet.register(undefined, "app", true);
      // The approval must sign what registered: a different strength is refused.
      await expect(phone.approve({ kid: tablet.key.kid, name: "Tablet", kind: "app", jwk: tablet.key.jwk })).rejects.toThrow(/strength/);
      await phone.approve({ kid: tablet.key.kid, name: "Tablet", kind: "app", jwk: tablet.key.jwk, strong: true });
      await until(() => Boolean(cloud.trust.get(tablet.key.kid)));
      // A key that is not strong cannot bring in a strong one.
      expect(cloud.trust.get(tablet.key.kid)).toMatchObject({ via: phone.key.kid });
      expect(cloud.trust.get(tablet.key.kid)?.strong).toBeUndefined();
      const fromTablet = await tablet.command(node.key.kid, "landing-page", "manager.stop", { then: "again" });
      await until(async () => (await tablet.call<{ state: string }>("GET", `v1/commands/${fromTablet.jti}`)).state === "done");
      expect(calls).toContain("look again");
      // Commands marked "high" need a strong key.
      const high = await tablet.command(node.key.kid, "landing-page", "access.set", { access: "full" });
      await until(async () => (await tablet.call<{ state: string }>("GET", `v1/commands/${high.jti}`)).state === "done");
      expect((await tablet.call<{ result: { ok: boolean; detail: string } }>("GET", `v1/commands/${high.jti}`)).result).toMatchObject({ ok: false, detail: expect.stringMatching(/Face ID/) });

      // Revoked by the phone: gone here, with what it brought in.
      await phone.revoke(tablet.key.kid);
      await until(() => !cloud.trust.get(tablet.key.kid)).catch((e) => {
        throw new Error(`${(e as Error).message}: ${logs.join(" | ")}`);
      });

      // An active device that this computer does not trust: the hub carries its command, this computer refuses it.
      const strangerFiles = new NodeFiles(path.join(dir, "stranger"));
      const stranger = new HubClient({ hub: url, hubId: "hub.test", name: "Laptop" }, await deviceKey(strangerFiles));
      await stranger.register(undefined, "app");
      await node.approve({ kid: stranger.key.kid, name: "Laptop", kind: "app", jwk: stranger.key.jwk });
      const refused = await stranger.command(node.key.kid, "landing-page", "task.run", { task: "T-03" });
      await until(async () => (await stranger.call<{ state: string }>("GET", `v1/commands/${refused.jti}`)).state === "done");
      expect((await stranger.call<{ result: { ok: boolean; detail: string } }>("GET", `v1/commands/${refused.jti}`)).result).toEqual({
        jti: refused.jti,
        from: node.key.kid,
        ok: false,
        detail: "refused: unknown or untrusted key",
        at: expect.any(Number),
      });
      expect(calls).not.toContain("run p-local T-03");
      // Trusted here with the code on its screen while the app runs: taken from now on. Taken out again: refused at once.
      const outcome = async () => {
        const c = await stranger.command(node.key.kid, "landing-page", "task.run", { task: "T-04" });
        await until(async () => (await stranger.call<{ state: string }>("GET", `v1/commands/${c.jti}`)).state === "done");
        return (await stranger.call<{ result: { detail: string } }>("GET", `v1/commands/${c.jti}`)).result.detail;
      };
      await aitrack("trust", await deviceCode(stranger.key.jwk));
      expect(await outcome()).toBe("started T-04");
      await aitrack("untrust", stranger.key.kid);
      expect(await outcome()).toBe("refused: unknown or untrusted key");
      // The app does not bring it back when it writes the list itself.
      const pad = new HubClient({ hub: url, hubId: "hub.test", name: "Pad" }, await deviceKey(new NodeFiles(path.join(dir, "pad"))));
      await pad.register(undefined, "app");
      await phone.approve({ kid: pad.key.kid, name: "Pad", kind: "app", jwk: pad.key.jwk });
      await until(async () => Boolean((await new TrustStore(nodeFiles.trust).load()).get(pad.key.kid)));
      expect((await new TrustStore(nodeFiles.trust).load()).get(stranger.key.kid)).toBeUndefined();

      // This computer's policy: only what it allows.
      await writeFile(nodeFiles.policy, JSON.stringify({ allow: ["ping"] }));
      cloud.stop();
      const again = new CloudNode(nodeFiles, eventsDir, actions);
      await again.start();
      try {
        const blocked = await phone.command(node.key.kid, "landing-page", "task.reply", { task: "T-02", text: "go on" });
        await until(async () => (await phone.call<{ state: string }>("GET", `v1/commands/${blocked.jti}`)).state === "done");
        expect((await phone.call<{ result: { detail: string } }>("GET", `v1/commands/${blocked.jti}`)).result.detail).toBe("refused: task.reply is not allowed on this computer");
        const ping = await phone.command(node.key.kid, "landing-page", "ping");
        await until(async () => (await phone.call<{ state: string }>("GET", `v1/commands/${ping.jti}`)).state === "done");
        expect((await phone.call<{ result: { detail: string } }>("GET", `v1/commands/${ping.jti}`)).result.detail).toBe("pong");
      } finally {
        again.stop();
      }
      // Every command is in this computer's own log.
      const log = (await readFile(nodeFiles.log, "utf8")).trim().split("\n").map((l) => JSON.parse(l) as { detail: string });
      expect(log.map((l) => l.detail)).toEqual(expect.arrayContaining(["started T-02", "refused: unknown or untrusted key", "pong"]));
    } finally {
      cloud.stop();
    }
  });

  it("refuses an envelope the hub could have made up: a key it says is someone's but this computer never trusted", async () => {
    const files = new NodeFiles(path.join(dir, "lone", "cloud"));
    const trust = await new TrustStore(files.trust).load();
    const pair = await generateDeviceKey();
    const jwk = await exportPublicJwk(pair.publicKey);
    const kid = await deviceId(jwk);
    const env = await signEnvelope(pair.privateKey, kid, newPayload("device.trust", "*", { device: { kid, name: "x", kind: "app", jwk } }));
    const { NonceCache } = await import("@aitrack/core");
    expect(await trust.apply(env, new NonceCache())).toBe("unknown or untrusted key");
    expect(trust.list()).toEqual([]);
  });
});
