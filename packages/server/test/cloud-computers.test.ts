import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { deviceCode, openStatus, statusRecord, VITALS_AGAIN_MS, VITALS_EVERY_MS, VITALS_OLD_MS, type Envelope, type Vitals } from "@aitrack/core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { cloudCommand } from "../src/cloud/cli.ts";
import type { ComputersView, ComputerView } from "../src/cloud/admin.ts";
import { Computers } from "../src/cloud/computers.ts";
import { deviceKey, HubClient, HubError, NodeFiles, type DeviceKey } from "../src/cloud/node.ts";
import type { TrustedKey } from "../src/cloud/trust.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { Meter } from "../src/vitals.ts";
import { allText, go, readable, startHub, until, wordsIn, type TestHub } from "./hub.ts";

let root: string;
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "aitrack-computers-"));
});
afterAll(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

describe("what a computer says of itself", () => {
  it("is what the system tells", async () => {
    const meter = new Meter(root);
    for (const v of [await meter.look(), await meter.look()]) {
      expect(v.cpu).toBeGreaterThanOrEqual(0);
      expect(v.cpu).toBeLessThanOrEqual(100);
      expect(v.cores).toBeGreaterThan(0);
      for (const r of [v.memory!, v.disk!]) {
        expect(r.free).toBeGreaterThan(0);
        expect(r.free).toBeLessThanOrEqual(r.total);
      }
    }
    // A folder that is not there: the rest is known all the same.
    const none = await new Meter(path.join(root, "none")).look();
    expect(none.disk).toBeUndefined();
    expect(none.memory).toBeDefined();
  });
});

describe("telling the others", () => {
  const vitals = (more: Partial<Vitals> = {}): Vitals => ({ v: 1, app: "0.3.0", cpu: 10, cores: 8, memory: { free: 8e9, total: 16e9 }, disk: { free: 100e9, total: 500e9 }, chats: 1, limits: [], ...more });
  const keyOf = (name: string) => deviceKey(new NodeFiles(path.join(root, name)));
  const trusted = (k: DeviceKey, more: Partial<TrustedKey> = {}): TrustedKey => ({ kid: k.kid, jwk: k.jwk, enc: k.enc, name: k.kid, kind: "node", changesDevices: true, via: "local", addedAt: "", ...more });

  const setUp = async () => {
    const [me, mini, phone] = [await keyOf("me"), await keyOf("mini"), await keyOf("phone")];
    const s = {
      now: Date.now(),
      is: vitals(),
      list: [trusted(mini), trusted(phone, { kind: "app", changesDevices: false })],
      puts: [] as Envelope[][],
      has: [] as unknown[],
      fails: null as Error | null,
      log: [] as string[],
    };
    const hub = {
      call: async <T,>(method: string, at: string, body?: unknown): Promise<T> => {
        expect(at).toBe("v1/status");
        if (s.fails) throw s.fails;
        if (method === "PUT") s.puts.push((body as { records: Envelope[] }).records);
        return (method === "GET" ? { records: s.has } : {}) as T;
      },
    };
    const c = new Computers(hub, me, { get: (kid) => s.list.find((d) => d.kid === kid), list: () => s.list }, async () => s.is, (m) => s.log.push(m), () => s.now);
    /** So many looks, as the timer makes them. */
    const minutes = async (n: number) => {
      for (let i = 0; i < n; i += 1) {
        s.now += VITALS_EVERY_MS;
        await c.tick();
      }
    };
    return { s, c, me, mini, phone, minutes };
  };

  it("goes out closed for each device, and seldom: with news at the next look, else every few minutes", async () => {
    const { s, c, me, mini, phone, minutes } = await setUp();
    await minutes(3);
    expect(s.puts).toHaveLength(0); // Not connected.
    await c.connected();
    expect(s.puts).toHaveLength(1);
    expect(await Promise.all([openStatus(s.puts[0]![0], me.jwk, mini.kid, mini.encPrivate, s.now), openStatus(s.puts[0]![1], me.jwk, phone.kid, phone.encPrivate, s.now)])).toMatchObject([{ at: s.now, status: s.is }, { status: s.is }]);

    // And since when it is connected: the same for as long as it is, another time after the next connection.
    const since = async (i: number) => ((await openStatus(s.puts.at(-1)![i], me.jwk, mini.kid, mini.encPrivate, s.now))!.status as Vitals).since;
    const began = s.now;
    expect(await since(0)).toBe(began);

    // An hour in which nothing happens but the usual ups and downs: once every five minutes.
    let i = 0;
    for (; i < 60; i += 1) {
      s.is = vitals({ cpu: 10 + (i % 15), disk: { free: 100e9 - i * 1e7, total: 500e9 } });
      await minutes(1);
    }
    expect(s.puts).toHaveLength(1 + (60 * VITALS_EVERY_MS) / VITALS_AGAIN_MS);
    expect(await since(0)).toBe(began);
    // As busy as can be, it is once a minute at most.
    s.puts = [];
    for (; i < 70; i += 1) {
      s.is = vitals({ cpu: i % 2 ? 100 : 0, chats: i });
      await minutes(1);
    }
    expect(s.puts).toHaveLength(10);
    // Several looks at once are one.
    s.is = vitals({ chats: 99 });
    await Promise.all([c.tick(), c.tick(), c.tick()]);
    expect(s.puts).toHaveLength(11);
    c.disconnected();
    s.is = vitals({ chats: 1 });
    await minutes(10);
    expect(s.puts).toHaveLength(11);
    await c.connected();
    expect(await since(0)).toBe(s.now);
  });

  it("follows the trust list at once, and is silent when nobody is there", async () => {
    const { s, c, mini, phone } = await setUp();
    const both = s.list;
    s.list = [];
    await c.connected();
    expect(s.puts).toHaveLength(0);
    s.list = both;
    await c.tick();
    expect(s.puts.at(-1)).toHaveLength(2);
    s.list = both.filter((d) => d.kid === mini.kid);
    await c.tick();
    expect(s.puts.at(-1)).toHaveLength(1);
    s.list = [];
    await c.tick();
    expect(s.puts.at(-1)).toHaveLength(0);
    await c.tick();
    expect(s.puts).toHaveLength(3);
    // One whose encryption key is not known gets nothing.
    s.list = [trusted(phone, { enc: undefined })];
    await c.tick();
    expect(s.puts).toHaveLength(3);
  });

  it("gives up on a hub that does not know it, without a word, until the next connection", async () => {
    const { s, c, minutes } = await setUp();
    s.fails = new HubError(404, "404 page not found");
    await c.connected();
    expect(c.hubOld).toBe(true);
    s.fails = null;
    await minutes(10);
    expect([s.puts.length, s.log.length]).toEqual([0, 0]);
    await c.connected();
    expect([c.hubOld, s.puts.length]).toEqual([false, 1]);
    // Another fault is said once, and it goes again.
    s.fails = new HubError(503, "a fault");
    s.is = vitals({ chats: 5 });
    await minutes(3);
    expect(s.log).toEqual([expect.stringContaining("a fault")]);
    s.fails = null;
    await minutes(1);
    expect(s.puts).toHaveLength(2);
  });

  it("takes only the newest from a computer that is trusted here", async () => {
    const { s, c, me, mini, phone } = await setUp();
    const from = (k: DeviceKey, at: number, v: object, to = me) => statusRecord(k.sign, k.kid, { kid: to.kid, enc: to.enc }, v, at);
    const second = await from(mini, s.now, vitals({ chats: 2 }));
    s.has = [second, null, 7, { kid: mini.kid }];
    await c.connected();
    expect(c.of(mini.kid)).toEqual({ at: s.now, vitals: vitals({ chats: 2 }) });
    // The hub brings back an older one, or the same again.
    expect(await c.take(await from(mini, s.now - 1, vitals({ chats: 1 })))).toBe(false);
    expect(await c.take(second)).toBe(false);
    // Of a phone, of somebody unknown, for another device, from the time to come, in another version.
    expect(await c.take(await from(phone, s.now + 1, vitals()))).toBe(false);
    expect(await c.take(await from(await keyOf("stranger"), s.now + 1, vitals()))).toBe(false);
    expect(await c.take(await from(mini, s.now + 1, vitals(), phone))).toBe(false);
    expect(await c.take(await from(mini, s.now + 3_600_000, vitals()))).toBe(false);
    expect(await c.take(await from(mini, s.now + 1, { ...vitals(), v: 2 }))).toBe(false);
    expect(c.of(mini.kid)!.vitals.chats).toBe(2);
    expect(await c.take(await from(mini, s.now + 1, vitals({ chats: 3 })))).toBe(true);
    // Taken out: nothing is shown of it any more.
    s.list = [];
    expect(c.of(mini.kid)).toBeUndefined();
  });
});

describe.skipIf(!go)("two computers and the hub", () => {
  const token = "0123456789abcdef0123456789abcdef";
  const open: Array<() => Promise<void> | void> = [];
  afterEach(async () => {
    for (const close of open.splice(0).reverse()) await close();
  });

  it("each shows both; the hub, its disk and the logs have nothing of it", { timeout: 90_000 }, async () => {
    const dir = path.join(root, "both");
    await mkdir(dir);
    const hub: TestHub = await startHub(dir);
    open.push(() => hub.stop());
    const computer = async (name: string) => {
      const data = path.join(dir, name);
      const files = new NodeFiles(path.join(data, "cloud"));
      const plan = path.join(dir, `${name}-plan`, "page.aitrack");
      await mkdir(files.dir, { recursive: true });
      await mkdir(path.dirname(plan), { recursive: true });
      await writeFile(files.config, JSON.stringify({ hub: hub.url, hubId: "hub.test", name }));
      await writeFile(plan, JSON.stringify({ format: "aitrack", version: 1, project: { id: "load-page", name: "Load" }, agents: [{ id: "a", name: "a" }], tasks: [{ id: "L-1", title: "Amber page", agent: "a" }] }));
      const key = await deviceKey(files);
      const client = new HubClient({ hub: hub.url, hubId: "hub.test", name }, key);
      return { name, data, plan, key, client, kid: key.kid, code: await deviceCode(key.jwk), app: undefined as RunningServer | undefined };
    };
    type Computer = Awaited<ReturnType<typeof computer>>;
    const start = async (c: Computer) => {
      const app = (c.app = await startServer({ port: 0, dataDir: c.data, projects: [c.plan], watch: false, controlToken: token }));
      open.push(() => app.close());
      await until(() => app.cloud?.status().connected === true, 15_000);
    };
    const screen = async (c: Computer) => (await (await fetch(`${c.app!.url}/api/computers`, { headers: { "x-aitrack-token": token } })).json()) as Omit<ComputersView, "computers"> & { computers: Array<ComputerView & { tasks: object[] }> };
    const [one, two, old] = [await computer("Studio"), await computer("Mini"), await computer("Attic")];
    await one.client.register(hub.setupCode, "node");
    for (const c of [two, old]) {
      await c.client.register(undefined, "node");
      await cloudCommand(["approve", c.code, "--computer", "--data-dir", one.data]);
    }
    await cloudCommand(["trust", one.code, "--computer", "--data-dir", two.data]);
    const phone = await hub.phone("Pocket");
    await phone.client.register(undefined, "app");
    await cloudCommand(["approve", phone.code, "--data-dir", one.data]);

    await start(one);
    // The account's own words have an address in them: they stay here.
    const waits = { id: "claude|", cli: "Claude Code", until: Date.now() + 3_600_000, known: true, basis: "session", message: "limit of person@example.com" };
    await start(two);
    (two.app!.runs as unknown as { setLimit(l: object, save: boolean): void }).setLimit(waits, false);
    const report = await fetch(`${two.app!.url}/api/report`, { method: "POST", headers: { "content-type": "application/json", "x-aitrack-token": token }, body: JSON.stringify({ project: "load-page", task: "L-1", agent: "a", status: "started" }) });
    expect(report.status).toBeLessThan(300);
    await (two.app!.cloud as unknown as { fleet: Computers }).fleet.tick();

    let v = await screen(one);
    const of = (name: string) => v.computers.find((c) => c.name === name)!;
    await until(async () => ((v = await screen(one)), of("Mini").vitals?.limits?.length === 1 && of("Mini").tasks.length === 1), 20_000, 200);
    expect(v).toMatchObject({ cloud: true, connected: true });
    expect(v.computers.map((c) => c.name)).toEqual(["Studio", "Attic", "Mini"]); // No phone.
    expect(of("Studio")).toMatchObject({ me: true, now: true, tasks: [], vitals: { app: expect.any(String), chats: 0 } });
    expect(of("Mini")).toMatchObject({ kid: two.kid, online: true, now: true, tasks: [{ project: "Load", task: "L-1", title: "Amber page" }], vitals: { v: 1, cpu: expect.any(Number), memory: { free: expect.any(Number) }, disk: { free: expect.any(Number) }, limits: [{ cli: "Claude Code", known: true, until: new Date(waits.until).toISOString() }] } });
    // One whose app says nothing: no error, and nothing made up.
    expect(of("Attic")).toMatchObject({ online: false, now: false, tasks: [] });
    expect(of("Attic").vitals).toBeUndefined();
    await until(async () => (await screen(two)).computers.some((c) => c.name === "Studio" && c.now), 20_000, 200);

    // The phone gets its own, and opens it; the other computer's does not open for it.
    const { records } = await phone.client.call<{ records: Envelope[] }>("GET", "v1/status");
    const mine = records.find((r) => r.kid === one.kid)!;
    expect(await openStatus(mine, one.key.jwk, phone.key.kid, phone.key.encPrivate)).toMatchObject({ status: { v: 1, chats: 0 } });
    const theirs = (await one.client.call<{ records: Envelope[] }>("GET", "v1/status")).records;
    expect(theirs.map((r) => r.kid)).toEqual([two.kid]);
    expect(await openStatus(theirs[0], two.key.jwk, phone.key.kid, phone.key.encPrivate)).toBeNull();
    // What the hub has in its hands says who, for whom and when, and is as long for one as for the other.
    expect(wordsIn(readable(JSON.stringify([...records, ...theirs])), ["Claude", "cores", "memory", "person@example.com", "0.3.0"])).toEqual([]);
    expect(theirs[0]!.payload.length).toBe(mine.payload.length);
    const kept = await hub.disk();
    for (const r of [...records, ...theirs]) expect(kept).not.toContain(r.sig);
    // Everything both apps wrote down, their logs among it.
    for (const c of [one, two]) {
      expect(await allText(path.join(c.data, "cloud"))).not.toMatch(/Claude Code|"cores"/);
      expect(await allText(c.data)).not.toContain("example.com");
    }
    expect(JSON.stringify(v)).not.toContain("example.com");

    // Off: what it said stays, as something from before.
    await two.app!.close();
    await until(async () => ((v = await screen(one)), of("Mini").online === false), 20_000, 200);
    expect(of("Mini")).toMatchObject({ now: false, seenAt: expect.any(Number), at: expect.any(Number), vitals: { chats: expect.any(Number) } });
    // By the hub's word alone, an old one is not from now either.
    const fleet = (one.app!.cloud as unknown as { fleet: { told: Map<string, { at: number }> } }).fleet;
    fleet.told.get(two.kid)!.at = Date.now() - VITALS_OLD_MS;
    expect(((v = await screen(one)), of("Mini").now)).toBe(false);
  });

  it("without a hub only this computer is there", async () => {
    const app = await startServer({ port: 0, dataDir: path.join(root, "alone"), watch: false, controlToken: token });
    open.push(() => app.close());
    const get = async (at: string) => (await fetch(`${app.url}${at}`, { headers: { "x-aitrack-token": token } })).json() as Promise<Record<string, unknown>>;
    const v = (await get("/api/computers")) as unknown as ComputersView;
    expect(v).toMatchObject({ cloud: false, connected: false, computers: [{ me: true, now: true, vitals: { v: 1, chats: 0, limits: [] } }] });
    expect(v.computers).toHaveLength(1);
    expect(await get("/api/projects")).toEqual({ projects: [], cloud: false });
    expect((await fetch(`${app.url}/api/computers`)).status).toBe(401);
  });
});
