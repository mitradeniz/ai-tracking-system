import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CloudAdmin, type CloudView, type DeviceView } from "../src/cloud/admin.ts";
import { cloudCommand } from "../src/cloud/cli.ts";
import { deviceKey, HubClient, HubError, hubProblem, NodeFiles, type CloudNode } from "../src/cloud/node.ts";
import { startServer } from "../src/index.ts";
import { go, startCounter, startHub, until, type TestHub } from "./hub.ts";

const TOKEN = "0123456789abcdef0123456789abcdef";

/** The wait after a look that failed, over. */
const waited = (admin: CloudAdmin) => void ((admin as unknown as { seen: { failed: { until: number } } }).seen.failed.until = 0);

describe.skipIf(!go)("Settings → Cloud and the hub's limit", () => {
  let dir: string;
  let hub: TestHub;
  let between: Awaited<ReturnType<typeof startCounter>>;
  let app: Awaited<ReturnType<typeof startServer>>;
  const screen = async (): Promise<CloudView> => (await fetch(`${app.url}/api/cloud`, { headers: { "x-aitrack-token": TOKEN } })).json() as Promise<CloudView>;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-cloud-admin-"));
    // The hub as it runs for real: 30 open requests a minute from one address, 10 at once.
    hub = await startHub(dir, 0);
    between = await startCounter(hub.url);
    const data = path.join(dir, "mac");
    await mkdir(path.join(data, "cloud"), { recursive: true });
    await cloudCommand(["init", "--hub", between.url, "--hub-id", "hub.test", "--name", "Mac mini", "--setup-code", hub.setupCode, "--data-dir", data]);
    app = await startServer({ port: 0, dataDir: data, projects: [], watch: false, controlToken: TOKEN });
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    between?.stop();
    await hub?.stop();
  });

  it("does not sign in again however long the screen is open", { timeout: 60_000 }, async () => {
    await until(async () => (await screen()).status?.connected === true);
    between.clear();
    // Three minutes of it: it looks every 5 seconds.
    const views: CloudView[] = [];
    for (let i = 0; i < 36; i += 1) views.push(await screen());
    expect({ signIns: between.count("POST /v1/auth/session"), open: between.open(), lists: between.count("GET /v1/devices") }).toEqual({ signIns: 0, open: 0, lists: 36 });
    expect(views.map((v) => v.error).filter(Boolean)).toEqual([]);
    expect(views.at(-1)!.devices).toMatchObject([{ name: "Mac mini", state: "active", me: true }]);
  });
});

describe.skipIf(!go)("Settings → Cloud", () => {
  let dir: string;
  let hub: TestHub;
  let between: Awaited<ReturnType<typeof startCounter>>;
  let app: Awaited<ReturnType<typeof startServer>>;
  const ask = async <T>(method: string, at: string, body?: unknown): Promise<T> => {
    const res = await fetch(`${app.url}${at}`, { method, headers: { "content-type": "application/json", "x-aitrack-token": TOKEN }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const json = (await res.json()) as T;
    expect(res.status, JSON.stringify(json)).toBe(200);
    return json;
  };
  const screen = () => ask<CloudView>("GET", "/api/cloud");
  const device = (v: CloudView, kid: string): DeviceView | undefined => v.devices?.find((d) => d.kid === kid);
  /** The admin of a computer whose app does not run a node, as after a start without its hub. */
  const alone = (name: string) => {
    const admin = new CloudAdmin(path.join(dir, name), { node: () => null, restart: async () => undefined });
    admin.times.pause = 60_000;
    return admin;
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-cloud-screen-"));
    hub = await startHub(dir);
    between = await startCounter(hub.url);
    const data = path.join(dir, "mac");
    await mkdir(path.join(data, "cloud"), { recursive: true });
    await cloudCommand(["init", "--hub", between.url, "--hub-id", "hub.test", "--name", "Mac mini", "--setup-code", hub.setupCode, "--data-dir", data]);
    app = await startServer({ port: 0, dataDir: data, projects: [], watch: false, controlToken: TOKEN });
    await until(async () => (await screen()).status?.connected === true);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    between?.stop();
    await hub?.stop();
  });

  it("shows a device as approved, trusted, not trusted and revoked at once, also when the hub refuses the next look", { timeout: 30_000 }, async () => {
    const phone = await hub.phone("Phone");
    await phone.client.register(undefined, "app");
    const kid = phone.key.kid;
    expect(device(await screen(), kid)).toMatchObject({ state: "pending" });
    between.clear();

    /** Does something, then looks: with the hub, and with a hub that refuses the look. */
    const after = async (what: string, body: unknown) => {
      await ask("POST", `/api/cloud/${what}`, body);
      between.state.mode = "busy";
      const refused = await screen();
      between.state.mode = "pass";
      expect(refused).toMatchObject({ problem: "busy", listedAt: expect.any(String) });
      // Something else the person does ends the wait after a refusal.
      await ask("POST", "/api/cloud/settings", { lead: "first" });
      await until(async () => (await screen()).status?.connected === true);
      const v = await screen();
      expect(v.problem).toBeUndefined();
      // Whether it is connected, and when it was let in or taken out, only the hub can say.
      const { online: _, approvedAt, revokedAt, ...known } = device(v, kid)!;
      if (what === "approve" || what === "revoke") expect(Math.abs((what === "approve" ? approvedAt! : revokedAt!) - Date.now())).toBeLessThan(60_000);
      const { online: __, approvedAt: ___, revokedAt: ____, ...said } = device(refused, kid)!;
      expect(known).toEqual(said);
      return device(v, kid);
    };
    expect(await after("approve", { code: phone.code })).toMatchObject({ state: "active", trusted: { name: "Phone", by: "you" } });
    const untrusted = await after("untrust", { kid });
    expect(untrusted).toMatchObject({ state: "active" });
    expect(untrusted).not.toHaveProperty("trusted");
    expect(await after("trust", { code: phone.code })).toMatchObject({ state: "active", trusted: { name: "Phone" } });
    const revoked = await after("revoke", { kid });
    expect(revoked).toMatchObject({ state: "revoked" });
    expect(revoked).not.toHaveProperty("trusted");
  });

  it("says who goes with a device, and shows all of them revoked at once, also when the hub refuses the next look", { timeout: 30_000 }, async () => {
    const [finger, pad, other] = [await hub.phone("Finger"), await hub.phone("Pad"), await hub.phone("Other")];
    await finger.client.register(undefined, "app", true);
    await pad.client.register(undefined, "app");
    await other.client.register(undefined, "app");
    await ask("POST", "/api/cloud/approve", { code: finger.code, strong: true });
    await ask("POST", "/api/cloud/approve", { code: other.code });
    await finger.client.approve({ kid: pad.key.kid, name: "Pad", kind: "app", jwk: pad.key.jwk });
    const before = await screen();
    expect(device(before, finger.key.kid)!.with).toEqual([pad.key.kid]);
    expect(before.devices!.find((d) => d.me)).not.toHaveProperty("with");
    for (const kid of [pad.key.kid, other.key.kid]) expect(device(before, kid)).not.toHaveProperty("with");

    await ask("POST", "/api/cloud/revoke", { kid: finger.key.kid });
    between.state.mode = "busy";
    const refused = await screen();
    between.state.mode = "pass";
    expect(refused).toMatchObject({ problem: "busy" });
    const states = (v: CloudView) => [finger, pad, other].map((d) => device(v, d.key.kid)!.state);
    expect(states(refused)).toEqual(["revoked", "revoked", "active"]);
    expect(device(refused, finger.key.kid)).not.toHaveProperty("with");
    // Something else the person does ends the wait after a refusal: the hub says the same.
    await ask("POST", "/api/cloud/settings", { lead: "first" });
    await until(async () => (await screen()).problem === undefined);
    expect(states(await screen())).toEqual(["revoked", "revoked", "active"]);
    await expect(pad.client.devices()).rejects.toThrow();
  });

  it("says who is connected and when the others were seen last, and nothing of itself or of one that is out", { timeout: 30_000 }, async () => {
    const phone = await hub.phone("Seen");
    await phone.client.register(undefined, "app");
    const kid = phone.key.kid;
    expect(device(await screen(), kid)).not.toHaveProperty("online");
    await ask("POST", "/api/cloud/approve", { code: phone.code });
    // Approved, and never there yet.
    const fresh = device(await screen(), kid)!;
    expect(fresh.online).toBe(false);
    expect(fresh).not.toHaveProperty("seenAt");

    const open = new AbortController();
    await phone.client.stream("", open.signal);
    await until(async () => device(await screen(), kid)?.online === true);
    expect(device(await screen(), kid)).not.toHaveProperty("seenAt");
    const left = Date.now();
    open.abort();
    await until(async () => device(await screen(), kid)?.online === false);
    const gone = device(await screen(), kid)!;
    expect(gone.seenAt).toBeLessThanOrEqual(Date.now());
    expect(Math.abs(gone.seenAt! - left)).toBeLessThan(5000);
    const me = (await screen()).devices!.find((d) => d.me)!;
    expect("online" in me || "seenAt" in me).toBe(false);

    await ask("POST", "/api/cloud/revoke", { kid });
    const out = device(await screen(), kid)!;
    expect(out.state).toBe("revoked");
    expect("online" in out || "seenAt" in out).toBe(false);
  });

  it("says until when a device may be approved, and in Terminal that its registration ran out", { timeout: 30_000 }, async () => {
    const phone = await hub.phone("Waits");
    await phone.client.register(undefined, "app");
    const kid = phone.key.kid;
    const MIN = 60_000;
    const print = async () => {
      const said: string[] = [];
      const log = vi.spyOn(process.stdout, "write").mockImplementation((line) => said.push(String(line)) > 0);
      try {
        await cloudCommand(["devices", "--data-dir", path.join(dir, "mac")]);
      } finally {
        log.mockRestore();
      }
      return said.find((line) => line.includes(kid));
    };
    const left = device(await screen(), kid)!.pairUntil! - Date.now();
    expect(left).toBeGreaterThan(9 * MIN);
    expect(left).toBeLessThan(10 * MIN + 5000);
    expect(await print()).toContain("waits: approve it");
    /** The hub's list, with another end of the wait for this device. */
    const ends = (pairUntil: unknown) => (between.state.change = (what, json) => (what === "GET /v1/devices" ? { ...json, devices: (json as { devices: Array<{ kid: string }> }).devices.map((d) => (d.kid === kid ? { ...d, pairUntil } : d)) } : json));
    try {
      ends(Date.now() - MIN);
      expect(device(await screen(), kid)!.pairUntil).toBeLessThan(Date.now());
      expect(await print()).toContain("its registration ran out: connect again on that device");
      // Not said, or nothing that could be a time: as before.
      for (const odd of [undefined, null, "soon", -1, 1e300]) {
        ends(odd);
        expect(device(await screen(), kid), String(odd)).not.toHaveProperty("pairUntil");
      }
      expect(await print()).toContain("waits: approve it");
    } finally {
      between.state.change = undefined;
    }
    await ask("POST", "/api/cloud/approve", { code: phone.code });
    expect(device(await screen(), kid)).toMatchObject({ state: "active" });
    expect(device(await screen(), kid)).not.toHaveProperty("pairUntil");
  });

  it("does not let a list that was asked for before a change undo it on the screen", async () => {
    const phone = await hub.phone("Slow");
    await phone.client.register(undefined, "app");
    const admin = new CloudAdmin(path.join(dir, "mac"));
    await admin.view();
    // The hub answers this look with the list from before; it arrives after the approval.
    const client = await admin.client();
    const real = client.devices.bind(client);
    let arrive = () => undefined as void;
    const held = new Promise<void>((resolve) => (arrive = resolve));
    client.devices = async () => {
      const list = await real();
      await held;
      return list;
    };
    const early = admin.view();
    await until(() => between.asked.at(-1) === "GET /v1/devices");
    await new Promise((r) => setTimeout(r, 100));
    client.devices = real;
    await admin.approve(phone.code);
    arrive();
    expect((await early).devices?.find((d) => d.kid === phone.key.kid)).toMatchObject({ state: "active" });
  });

  it("renews a session the hub has ended by itself, once for all who ask at that moment", async () => {
    const session = app.cloud!.session;
    // What an ended one looks like: the hub does not know its token any more.
    await session.call("DELETE", "v1/auth/session");
    between.clear();
    const views = await Promise.all([screen(), screen(), screen(), screen()]);
    expect(views.map((v) => v.error)).toEqual([undefined, undefined, undefined, undefined]);
    expect(between.count("POST /v1/auth/session")).toBe(1);
    expect(between.open()).toBe(2);
    between.clear();
    await screen();
    expect(between.open()).toBe(0);
  });

  it("keeps the last list and says why when the hub is off, busy or silent, and does not ask it at each look", { timeout: 30_000 }, async () => {
    const admin = alone("mac");
    admin.times.answer = 300;
    const listed = (await admin.view()).devices!;
    expect(listed.length).toBeGreaterThan(1);
    for (const [mode, problem, error] of [
      ["down", "unreachable", /^The hub cannot be reached: /],
      ["busy", "busy", /^The hub: too many requests$/],
      ["silent", "unreachable", /^The hub cannot be reached: it does not answer$/],
    ] as const) {
      between.state.mode = mode;
      between.clear();
      const began = Date.now();
      const views = [await admin.view(), await admin.view(), await admin.view()];
      expect(Date.now() - began, mode).toBeLessThan(3000);
      for (const v of views) expect(v, mode).toMatchObject({ problem, error: expect.stringMatching(error), listedAt: expect.any(String), devices: listed });
      expect(between.count("GET /v1/devices"), mode).toBe(1);
      // The hub is there again: seen once the wait is over.
      between.state.mode = "pass";
      expect((await admin.view()).problem, mode).toBe(problem);
      waited(admin);
      const back = await admin.view();
      expect([back.problem, back.error], mode).toEqual([undefined, undefined]);
    }
  });

  it("looks again as soon as the node has found the hub again, but not when the node was there all along", async () => {
    const node = { connected: false };
    const admin = new CloudAdmin(path.join(dir, "mac"), { node: () => ({ status: () => node, strangers: () => [], session: app.cloud!.session }) as unknown as CloudNode, restart: async () => undefined });
    admin.times.pause = 60_000;
    between.state.mode = "down";
    expect((await admin.view()).problem).toBe("unreachable");
    between.state.mode = "pass";
    expect((await admin.view()).problem).toBe("unreachable");
    node.connected = true;
    expect((await admin.view()).problem).toBeUndefined();
    between.state.mode = "busy";
    expect((await admin.view()).problem).toBe("busy");
    between.clear();
    expect((await admin.view()).problem).toBe("busy");
    expect(between.asked.filter((a) => a === "GET /v1/devices")).toEqual([]);
    between.state.mode = "pass";
  });

  it("tells a computer the hub has not let in from one whose hub is off, and signs in once it is approved", async () => {
    const admin = alone("laptop");
    const r = await admin.connect({ hub: between.url, name: "Laptop", hubId: "hub.test" });
    expect(r.state).toBe("pending");
    between.clear();
    for (let i = 0; i < 5; i += 1) expect(await admin.view()).toMatchObject({ problem: "waiting", error: "The hub: not an active device", devices: [] });
    expect(between.open()).toBe(1);
    // Another computer: only when the person says that it is one. Without that nothing happens, on the hub either.
    const mac = new CloudAdmin(path.join(dir, "mac"));
    await expect(mac.approve(r.code!)).rejects.toThrow(/says it is a computer.*--computer/);
    expect((await mac.view()).devices?.find((d) => d.kid === r.kid)).toMatchObject({ state: "pending" });
    expect(await mac.approve(r.code!, false, true)).toMatchObject({ state: "active", trusted: { computer: true } });
    waited(admin);
    const v = await admin.view();
    expect(v.problem).toBeUndefined();
    expect(v.devices?.find((d) => d.me)).toMatchObject({ name: "Laptop", state: "active" });
  });

  it("says until when a registration waits, by the hub's own limit, and forgets it once the computer was let in", async () => {
    const MIN = 60_000;
    const until = (v: CloudView) => (v.waitsUntil ?? NaN) - Date.now();
    const at = path.join(dir, "late", "cloud", "wait.json");
    const admin = alone("late");
    const again = () => admin.connect({ hub: between.url, name: "Late", hubId: "hub.test" });
    /** The hub's answer to a registration, with another end of the wait. */
    const ends = (pairUntil: unknown) => (between.state.change = (what, json) => (what === "POST /v1/devices" ? { ...json, pairUntil } : json));
    try {
      const { code } = await again();
      const first = await admin.view();
      expect(first.problem).toBe("waiting");
      expect(until(first)).toBeGreaterThan(9 * MIN);
      expect(until(first)).toBeLessThan(10 * MIN + 5000);
      // After a restart too; and registered again meanwhile it is the same registration, no longer one.
      expect((await alone("late").view()).waitsUntil).toBe(first.waitsUntil);
      await again();
      expect(Math.abs((await admin.view()).waitsUntil! - first.waitsUntil!)).toBeLessThan(5000);
      // Not of another hub.
      const config = await readFile(admin.files.config, "utf8");
      await writeFile(admin.files.config, JSON.stringify({ ...JSON.parse(config), hub: "http://127.0.0.1:9/" }));
      expect((await admin.view()).waitsUntil).toBeUndefined();
      await writeFile(admin.files.config, config);
      // It ran out: still told, so the screen can say what to do.
      ends(Date.now() - MIN);
      await again();
      const late = await admin.view();
      expect(late).toMatchObject({ problem: "waiting", code });
      expect(until(late)).toBeLessThan(-MIN + 5000);
      // Nothing that could be a time: nothing is told.
      for (const odd of [undefined, "soon", 1e300, null]) {
        ends(odd);
        await again();
        const v = await admin.view();
        expect(v.problem, String(odd)).toBe("waiting");
        expect(v.waitsUntil, String(odd)).toBeUndefined();
      }
      between.state.change = undefined;
      await again();
      expect((await admin.view()).waitsUntil).toBeDefined();
      const mac = new CloudAdmin(path.join(dir, "mac"));
      await mac.approve(code, false, true);
      waited(admin);
      expect((await admin.view()).waitsUntil).toBeUndefined();
      expect(existsSync(at)).toBe(false);
      // Taken out later, it did not run out.
      await mac.revoke((await admin.view()).kid!);
      await expect.poll(async () => (await admin.view()).problem).toBe("waiting");
      expect((await admin.view()).waitsUntil).toBeUndefined();
    } finally {
      between.state.change = undefined;
    }
  });

  it("says that a registration may have run out when no device has the code, and still not to approve another one", async () => {
    const phone = await hub.phone("Dropped");
    const mac = new CloudAdmin(path.join(dir, "mac"));
    await expect(mac.approve(phone.code)).rejects.toMatchObject({ status: 404, message: expect.stringMatching(/may have run out.*10 minutes.*Register it again.*do not approve anything/) });
    // A device that waits under another code is not taken for it.
    await phone.client.register(undefined, "app");
    const other = await hub.phone("Other");
    await expect(mac.approve(other.code)).rejects.toMatchObject({ status: 404 });
    expect((await mac.view()).devices?.find((d) => d.kid === phone.key.kid)).toMatchObject({ state: "pending" });
  });

  it("lets a computer whose key is gone in as a new device, as its screen says", { timeout: 60_000 }, async () => {
    // The folder of another Mac: the key it names is not here, on any system.
    const data = path.join(dir, "copied");
    const at = path.join(data, "cloud");
    await mkdir(at, { recursive: true });
    await writeFile(path.join(at, "device.json"), JSON.stringify({ kid: "d_x", keychain: { account: "d_x", file: path.join(dir, "none.keychain-db") } }));
    await writeFile(path.join(at, "config.json"), JSON.stringify({ hub: new URL(between.url).href, hubId: "hub.test", name: "Copied", enabled: true }));
    const other = await startServer({ port: 0, dataDir: data, projects: [], watch: false, controlToken: TOKEN });
    const send = (method: string, p: string, body?: unknown, token = TOKEN) => fetch(`${other.url}${p}`, { method, headers: { "content-type": "application/json", ...(token && { "x-aitrack-token": token }) }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const call = async (method: string, p: string, body?: unknown) => (await (await send(method, p, body)).json()) as CloudView & { state?: string; aside?: string };
    try {
      const v = await call("GET", "/api/cloud");
      expect(v).toMatchObject({ configured: true, problem: "key-missing" });
      expect(v.code).toBeUndefined();
      // Like all that is done on this screen, only with the app's own token.
      const lost = await readFile(path.join(at, "device.json"), "utf8");
      for (const token of ["", "f".repeat(32)]) expect((await send("POST", "/api/cloud/new-key", {}, token)).ok).toBe(false);
      expect(await readdir(at)).toContain("device.json");
      expect(await readFile(path.join(at, "device.json"), "utf8")).toBe(lost);
      // 1. The button. The screen has a code again, without a restart, and offers to register.
      const made = await call("POST", "/api/cloud/new-key", {});
      expect(await readFile(path.join(at, made.aside!), "utf8")).toBe(lost);
      const fresh = await call("GET", "/api/cloud");
      expect(fresh.code).toBe(made.code);
      expect(fresh).toMatchObject({ problem: "waiting", keys: "file", code: expect.stringMatching(/^\w{4}(-\w{4}){3}$/) });
      // 2. Register again. 3. Approve its code on a computer that is connected.
      expect(await call("POST", "/api/cloud/connect", { hub: fresh.hub, name: fresh.name })).toMatchObject({ state: "pending", code: fresh.code });
      expect((await call("GET", "/api/cloud")).waitsUntil).toBeGreaterThan(Date.now());
      await ask("POST", "/api/cloud/approve", { code: fresh.code, computer: true });
      // The node itself forgets the wait, whether the screen is open or not.
      await until(() => !existsSync(path.join(at, "wait.json")), 30_000);
      await until(async () => (await call("GET", "/api/cloud")).status?.connected === true, 30_000);
      // It works now: a request that comes late changes nothing.
      expect((await send("POST", "/api/cloud/new-key", {})).status).toBe(409);
      expect(await call("GET", "/api/cloud")).toMatchObject({ code: made.code, status: { connected: true } });
    } finally {
      await other.close();
    }
  });

  it("does not show another hub's devices, nor use its session there", async () => {
    const admin = alone("mac");
    const before = await admin.client();
    expect((await admin.view()).devices!.length).toBeGreaterThan(1);
    const config = (await admin.config())!;
    try {
      await writeFile(admin.files.config, JSON.stringify({ ...config, hub: "http://127.0.0.1:9/" }));
      const v = await admin.view();
      expect(v).toMatchObject({ problem: "unreachable" });
      expect(v.listedAt).toBeUndefined();
      expect(v.devices!.every((d) => d.state === "unlisted")).toBe(true);
      expect(await admin.client()).not.toBe(before);
    } finally {
      await writeFile(admin.files.config, JSON.stringify(config));
    }
  });
});

describe("why the hub gave nothing", () => {
  it("knows the hub's times by this computer's clock, also when that one is wrong", async () => {
    const MIN = 60_000;
    for (const off of [0, 7 * MIN, -7 * MIN]) {
      const client = new HubClient({ hub: "http://hub.test", hubId: "hub.test", name: "x" }, {} as never, (async () => new Response("{}", { headers: { date: new Date(Date.now() - off).toUTCString() } })) as unknown as typeof fetch);
      await client.call("GET", "v1/health", undefined, false);
      const hubNow = Date.now() - off;
      expect(Math.abs(client.hereAt(hubNow + 10 * MIN) - (Date.now() + 10 * MIN)), String(off)).toBeLessThan(2500);
    }
  });

  it("takes when a device was seen by this computer's clock, only when it makes sense, and does without it from an older hub", async () => {
    const jwk = (await deviceKey(new NodeFiles(await mkdtemp(path.join(tmpdir(), "aitrack-seen-"))))).jwk;
    const MIN = 60_000;
    const off = 7 * MIN; // this computer is ahead
    const list = async (more: object) => {
      const answer = async () => new Response(JSON.stringify({ devices: [{ kid: "x", name: "P", kind: "app", state: "active", jwk, ...more }] }), { headers: { date: new Date(Date.now() - off).toUTCString() } });
      const client = new HubClient({ hub: "http://hub.test", hubId: "hub.test", name: "x" }, {} as never, answer as unknown as typeof fetch);
      (client as unknown as { token: string }).token = "t";
      const [d] = await client.devices();
      return { online: d!.online, seenAt: d!.seenAt };
    };
    const seen = await list({ online: false, seenAt: Date.now() - off - 30 * MIN });
    expect(seen.online).toBe(false);
    expect(Math.abs(seen.seenAt! - (Date.now() - 30 * MIN))).toBeLessThan(2500);
    expect((await list({ online: false, seenAt: Date.now() + 60 * MIN })).seenAt).toBeLessThanOrEqual(Date.now());
    const nothing = { online: undefined, seenAt: undefined };
    expect(await list({})).toEqual(nothing);
    for (const online of [null, "yes", 1]) expect(await list({ online, seenAt: 5 })).toEqual(nothing);
    for (const seenAt of [undefined, null, "5", -1, 0, 1e300]) expect(await list({ online: false, seenAt })).toEqual({ online: false, seenAt: undefined });
    expect(await list({ online: true, seenAt: 5 })).toEqual({ online: true, seenAt: undefined });
  });

  it("has a word for what the screen explains, and none for the rest", () => {
    expect([429, 500, 502, 403, 401, 409].map((s) => hubProblem(new HubError(s, "x")))).toEqual(["busy", "unreachable", "unreachable", undefined, undefined, undefined]);
    expect(hubProblem(new HubError(403, "not an active device"))).toBe("waiting");
    expect(hubProblem(new TypeError("fetch failed"))).toBe("unreachable");
    expect(hubProblem(new DOMException("late", "TimeoutError"))).toBe("unreachable");
    expect(hubProblem(new Error("This computer's key file cannot be read"))).toBeUndefined();
    // A hub cannot make the screen say that this computer's key is gone, and that it should be deleted.
    for (const s of [400, 403, 404, 429, 500]) for (const said of ["key-missing", "This computer's key is not in the Keychain"]) expect(hubProblem(new HubError(s, said)) ?? "").not.toMatch(/^key-/);
  });

  it("keeps the session another request has renewed when its own refusal comes late", async () => {
    let late = () => undefined as void;
    const answers = [new Promise<void>((resolve) => (late = resolve)), Promise.resolve()];
    const client = new HubClient({ hub: "http://hub.test", hubId: "hub.test", name: "x" }, {} as never, (async (_url: string, init: { headers: Record<string, string> }) => {
      if (init.headers.authorization !== "Bearer old") return new Response('{"devices":[]}');
      await answers.shift();
      return new Response('{"error":"session expired"}', { status: 401 });
    }) as unknown as typeof fetch);
    const inside = client as unknown as { token: string; newSession(): Promise<void> };
    inside.token = "old";
    let sessions = 0;
    inside.newSession = async () => void (inside.token = `new ${(sessions += 1)}`);
    const first = client.devices();
    expect(await client.devices()).toEqual([]);
    late();
    expect(await first).toEqual([]);
    expect([sessions, inside.token]).toEqual([1, "new 1"]);
  });

  it("signs in once more for a session that ended, and gives up when that one is refused too", async () => {
    const asked: string[] = [];
    const client = new HubClient({ hub: "http://hub.test", hubId: "hub.test", name: "x" }, {} as never, (async (url: string) => {
      asked.push(new URL(url).pathname);
      return new Response('{"error":"session expired"}', { status: 401 });
    }) as unknown as typeof fetch);
    let sessions = 0;
    (client as unknown as { newSession(): Promise<void> }).newSession = async () => {
      sessions += 1;
      (client as unknown as { token: string }).token = `t${sessions}`;
    };
    await expect(client.devices()).rejects.toMatchObject({ status: 401 });
    expect([sessions, asked]).toEqual([2, ["/v1/devices", "/v1/devices"]]);
  });
});
