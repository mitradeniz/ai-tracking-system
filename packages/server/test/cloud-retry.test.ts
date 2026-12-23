import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PublicJwk } from "@aitrack/core";
import { CloudAdmin } from "../src/cloud/admin.ts";
import { cloudCommand } from "../src/cloud/cli.ts";
import { CloudNode, deviceKey, HubClient, NodeFiles, type NodeActions } from "../src/cloud/node.ts";
import { go, noTasks, startHub, until, type TestHub } from "./hub.ts";

// Against the real Go hub, over a way to it that a test can close. No test waits for a time to pass: the
// node's timer is the test's own, which runs what waits when the test says so.
describe.skipIf(!go)("what did not reach the hub", () => {
  let dir: string;
  let hub: TestHub;
  let boss: HubClient;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-retry-"));
    hub = await startHub(dir);
    boss = new HubClient({ hub: hub.url, hubId: "hub.test", name: "Boss" }, await deviceKey(new NodeFiles(path.join(dir, "boss"))));
    await boss.register(hub.setupCode);
  }, 120_000);
  afterAll(() => hub?.stop());

  /** What stands in for the hub's answer: a status, or a connection that breaks. */
  type Closed = number | "down" | null;

  /** One more computer of the person's, running, with these projects; each has a board that says how often it changed. */
  async function computer(name: string, projects: string[], closed: (at: string) => Closed = () => null) {
    const data = path.join(dir, name);
    const files = new NodeFiles(path.join(data, "cloud"));
    await mkdir(files.dir, { recursive: true });
    await mkdir(path.join(data, "events"));
    await writeFile(files.config, JSON.stringify({ hub: hub.url, hubId: "hub.test", name }));
    const key = await deviceKey(files);
    await new HubClient({ hub: hub.url, hubId: "hub.test", name }, key).register();
    await boss.approve({ kid: key.kid, name, kind: "node", jwk: key.jwk });

    const way = { closed, asked: [] as string[], refused: [] as string[] };
    const over: typeof fetch = async (input, init) => {
      const at = `${init?.method ?? "GET"} ${new URL(String(input)).pathname.slice("/v1/".length)}`;
      way.asked.push(at);
      const how = way.closed(at);
      if (how !== null) way.refused.push(at);
      if (how === "down") throw new TypeError("fetch failed");
      if (how !== null) return new Response(JSON.stringify({ error: how === 429 ? "too many requests" : "no" }), { status: how });
      return fetch(input, init);
    };
    const waiting: Array<{ work: () => Promise<void>; ms: number }> = [];
    const waits: number[] = [];
    const later = (work: () => Promise<void>, ms: number) => {
      const one = { work, ms };
      waiting.push(one);
      waits.push(ms);
      return () => void waiting.splice(waiting.indexOf(one) >>> 0, 1);
    };

    const changes = { n: 1 };
    const none = async () => "ok";
    const actions: NodeActions = {
      projects: () => projects.map((id) => ({ key: `p-${id}`, hubId: id, name: id })),
      run: none, tasks: noTasks, handBack: none, stopRuns: none, stopLook: none, message: none, editMessage: none, unsend: none, addImage: none, readImage: async () => new Uint8Array(),
      board: () => ({ v: 1, n: changes.n }),
      manager: () => ({ v: 1, n: changes.n }),
    };
    const logs: string[] = [];
    const node = new CloudNode(files, path.join(data, "events"), actions, (m) => logs.push(m), over, { later, signIn: 0 });
    // pushAll and publishAll do not wait for one that is under way, as the first ones are while it connects.
    const doing = node as unknown as { pushing: boolean; publishing: boolean };
    let first: "connecting" | "events are up" | "over" = "connecting";
    const [push, publish] = [node.pushAll.bind(node), node.publishAll.bind(node)];
    node.pushAll = async () => {
      await push();
      if (first === "connecting") first = "events are up";
    };
    node.publishAll = () => {
      if (first === "events are up") first = "over";
      return publish();
    };
    const quiet = () => until(() => first === "over" && !doing.pushing && !doing.publishing, 8000, 5);
    /** Something changed in the app: what it does then, to its end. */
    const send = async () => {
      await node.pushAll();
      await node.publishAll();
      await quiet();
    };
    /** The time is up for what waits. */
    const tick = async () => {
      for (const w of waiting.splice(0)) await w.work();
      await quiet();
    };
    await node.start();
    await quiet();
    const rev = async (project: string, doc = "board") => (await boss.call<{ rev?: number }>("GET", `v1/projects/${project}/docs/${doc}`).catch(() => ({ rev: 0 }))).rev ?? 0;
    const event = (project: string, id: string) => writeFile(path.join(data, "events", `p-${project}.jsonl`), `${JSON.stringify({ id, type: "note" })}\n`, { flag: "a" });
    const events = async (project: string) => (await boss.call<{ last: number }>("GET", `v1/projects/${project}/events`).catch(() => ({ last: 0 }))).last;
    const admin = new CloudAdmin(data, { node: () => node, restart: async () => undefined }, files);
    return { data, files, key, node, admin, way, waiting, waits, send, tick, changes, logs, rev, event, events };
  }

  /** A phone that waits for approval and knows the computer by its code. */
  async function phone(name: string, mac: { key: { jwk: PublicJwk } }) {
    const p = await hub.phone(name);
    await p.client.register(undefined, "app");
    await p.trust.addLocal(mac.key.jwk, "Mac");
    const board = async (project: string) => (await p.reader.doc<{ n: number }>(project, "board").catch(() => null))?.body.n;
    return { ...p, board };
  }

  // The first trial with a real phone: approved in Settings → Cloud while the hub had too many requests from
  // that address. The phone was in, and got neither the key nor the board until the app was started again.
  it.each<[string, (at: string) => Closed]>([
    ["the key is refused", (at) => (/^POST projects\/[^/]+\/keys$/.test(at) ? 429 : null)],
    ["the connection breaks as the key is sent", (at) => (/^POST projects\/[^/]+\/keys$/.test(at) ? "down" : null)],
    ["the device list is refused", (at) => (at === "GET devices" ? 429 : null)],
    ["whatever stands before the hub answers for it", (at) => (at === "GET devices" ? 502 : null)],
    ["its session is over and the hub takes no new one", (at) => (at.startsWith("POST auth/") ? 429 : at === "GET stream" ? null : 401)],
  ])("a phone that was approved gets the board though nothing changes: %s", { timeout: 30_000 }, async (why, closed) => {
    const name = `trial ${why.length}`;
    const project = `trial-${why.length}`;
    const mac = await computer(name, [project]);
    try {
      const mi = await phone(`Phone ${why.length}`, mac);
      // From the moment the hub has the approval.
      let approved = false;
      mac.way.closed = (at) => {
        if (approved) return closed(at);
        approved = at === "POST devices/approve";
        return null;
      };
      expect(await mac.admin.approve(mi.code)).toMatchObject({ state: "active" });
      await until(() => mac.way.refused.length > 0);
      expect(await mi.board(project)).toBeUndefined();

      mac.way.closed = () => null;
      await until(async () => {
        await mac.tick();
        return (await mi.board(project)) === 1;
      });
      expect(mac.logs.filter((l) => /could not send/.test(l)).length).toBeGreaterThan(0);
    } finally {
      mac.node.stop();
    }
  });

  it("goes again after a wait that grows, by one timer, until all of it is there", { timeout: 30_000 }, async () => {
    const mac = await computer("grows", ["grows"]);
    try {
      const before = { board: await mac.rev("grows"), manager: await mac.rev("grows", "manager") };
      mac.way.closed = (at) => (/^(?:PUT|POST) projects\/grows\/(?:docs|events)/.test(at) ? 429 : null);
      mac.changes.n = 2;
      await mac.event("grows", "ev-1");
      await mac.send();
      const once = ["POST projects/grows/events", "PUT projects/grows/docs/board", "PUT projects/grows/docs/manager"];
      expect(mac.way.refused).toEqual(once);
      expect(mac.waits).toEqual([1000]);
      for (let i = 0; i < 6; i += 1) {
        // What changes meanwhile does not ask the hub again before the time is up.
        await mac.send();
        expect(mac.way.refused).toEqual(once);
        mac.way.refused.length = 0;
        expect(mac.waiting).toHaveLength(1);
        await mac.tick();
        // Each once, however many of them there are.
        expect(mac.way.refused).toEqual(once);
      }
      expect(mac.waits).toEqual([1000, 2000, 4000, 8000, 16_000, 30_000, 30_000]);
      // Told once, not at each try.
      expect(mac.logs.filter((l) => /could not send/.test(l))).toHaveLength(3);

      mac.way.closed = () => null;
      await mac.tick();
      expect([await mac.rev("grows"), await mac.rev("grows", "manager"), await mac.events("grows")]).toEqual([before.board + 1, before.manager + 1, 1]);
      expect(mac.waiting).toEqual([]);

      // All is there: nothing is asked any more, and the next failure starts with the short wait.
      mac.way.asked.length = 0;
      await mac.send();
      expect(mac.way.asked.filter((at) => !at.includes("/leases/"))).toEqual([]);
      mac.way.closed = (at) => (at === "PUT projects/grows/docs/board" ? "down" : null);
      mac.changes.n = 3;
      await mac.send();
      expect(mac.waits.at(-1)).toBe(1000);
      // The other document did not wait for it.
      expect(await mac.rev("grows", "manager")).toBe(before.manager + 2);
    } finally {
      mac.node.stop();
    }
  });

  it("does not hold up the other projects, not while it connects either", { timeout: 30_000 }, async () => {
    const mac = await computer("two", ["stuck", "free"], (at) => (at.includes("projects/stuck") ? 500 : null));
    try {
      await mac.event("free", "ev-1");
      await mac.send();
      expect(await mac.events("free")).toBe(1);
      expect(mac.node.status().connected).toBe(true);
      expect(await mac.rev("stuck")).toBe(0);

      // A change meanwhile goes for the free one at once; the other waits for its time, whatever changes.
      expect(mac.waiting).toHaveLength(1);
      const free = await mac.rev("free");
      expect(free).toBeGreaterThan(0);
      for (mac.changes.n = 2; mac.changes.n < 5; mac.changes.n += 1) await mac.send();
      expect(await mac.rev("free")).toBe(free + 3);
      expect(mac.waiting).toHaveLength(1);

      mac.way.closed = () => null;
      await until(async () => {
        await mac.tick();
        // Who manages a project is asked every ten seconds; here at once.
        await (mac.node as unknown as { leadTick(): Promise<void> }).leadTick();
        return (await mac.rev("stuck")) > 0;
      });
    } finally {
      mac.node.stop();
    }
  });

  it("is not sent any more once the app is closed", { timeout: 30_000 }, async () => {
    const mac = await computer("closes", ["closes"]);
    mac.way.closed = (at) => (at.startsWith("PUT ") ? 429 : null);
    mac.changes.n = 2;
    await mac.send();
    const [last] = mac.waiting;
    expect(last).toBeDefined();
    mac.node.stop();
    expect(mac.waiting).toEqual([]);
    mac.way.closed = () => null;
    mac.way.asked.length = 0;
    // Even one that was about to run.
    await last!.work();
    await mac.node.publishAll();
    await mac.node.pushAll();
    // It lets the project go, for another computer to take, and nothing else.
    expect(mac.way.asked.filter((at) => at !== "DELETE projects/closes/leases/lead")).toEqual([]);
    expect(mac.waiting).toEqual([]);
  });

  it("goes to nobody who was taken out meanwhile", { timeout: 30_000 }, async () => {
    const mac = await computer("careful", ["careful"]);
    try {
      const lost = await phone("Lost", mac);
      const kept = await phone("Kept", mac);
      mac.way.closed = (at) => (at === "POST projects/careful/keys" ? 429 : null);
      await mac.admin.approve(lost.code);
      await mac.admin.approve(kept.code);
      await mac.send();
      // The key is not offered with each change either, only when its time comes; the board goes up without it.
      const tries = mac.way.refused.length;
      expect(tries).toBeGreaterThan(0);
      const rev = await mac.rev("careful");
      for (mac.changes.n = 2; mac.changes.n < 4; mac.changes.n += 1) await mac.send();
      expect([mac.way.refused.length, await mac.rev("careful")]).toEqual([tries, rev + 2]);
      // Taken out here only: the hub still counts it as a device, and passes on whatever is given to it.
      await mac.admin.untrust(lost.key.kid);
      mac.way.closed = () => null;
      await until(async () => {
        await mac.tick();
        return (await kept.board("careful")) === 4;
      });
      expect(await lost.board("careful")).toBeUndefined();
      expect((await lost.client.call<{ grants: unknown[] }>("GET", "v1/projects/careful/keys")).grants).toEqual([]);
    } finally {
      mac.node.stop();
    }
  });

  it("a device trusted in Terminal while the app runs gets the board too, and one taken out there does not get the next", { timeout: 30_000 }, async () => {
    const mac = await computer("terminal", ["terminal"]);
    const look = () => (mac.node as unknown as { leadTick(): Promise<void> }).leadTick();
    try {
      const mi = await phone("Terminal", mac);
      await boss.approve({ kid: mi.key.kid, name: "Terminal", kind: "app", jwk: mi.key.jwk });
      await until(() => mac.way.asked.filter((at) => at === "GET devices").length > 1);
      expect(await mi.board("terminal")).toBeUndefined();
      await cloudCommand(["trust", mi.code, "--data-dir", mac.data]);
      await until(async () => {
        await look();
        return (await mi.board("terminal")) === 1;
      });
      const rev = await mac.rev("terminal");
      await cloudCommand(["untrust", mi.key.kid, "--data-dir", mac.data]);
      // Closed anew, without it, though nothing else changed.
      await until(async () => {
        await look();
        return (await mac.rev("terminal")) > rev;
      });
      expect(await mi.board("terminal")).toBeUndefined();
      // Once: the list is not asked for again when it stays as it is.
      mac.way.asked.length = 0;
      await look();
      expect(mac.way.asked.filter((at) => at === "GET devices")).toEqual([]);
    } finally {
      mac.node.stop();
    }
  });

  it("goes to a phone that was approved while an older device list was still on its way", { timeout: 30_000 }, async () => {
    const mac = await computer("late", ["late"]);
    try {
      const mi = await phone("Late", mac);
      // Asked for before the approval, answered after everything else.
      const older = await mac.node.session.devices();
      let answer!: () => void;
      const slow = new Promise<void>((resolve) => (answer = resolve));
      const session = mac.node.session as unknown as { devices(): Promise<unknown> };
      const devices = session.devices.bind(session);
      session.devices = async () => {
        session.devices = devices;
        await slow;
        return older;
      };
      const first = mac.node.trustChanged();
      // The approval's own look comes back first, and its board waits: the key is not there yet.
      mac.way.closed = (at) => (at === "POST projects/late/keys" ? 429 : null);
      await mac.admin.approve(mi.code);
      await until(() => mac.way.refused.length > 0);
      answer();
      await first;
      mac.way.closed = () => null;
      await until(async () => {
        await mac.tick();
        return (await mi.board("late")) === 1;
      });
    } finally {
      mac.node.stop();
    }
  });

  it("asks for no session for a while when the hub has no room for one, however many want it", async () => {
    const config = { hub: hub.url, hubId: "hub.test", name: "Boss" };
    const key = await deviceKey(new NodeFiles(path.join(dir, "boss")));
    let asked: string[] = [];
    let busy = true;
    const over: typeof fetch = async (input, init) => {
      asked.push(new URL(String(input)).pathname);
      return busy && String(input).endsWith("/auth/session") ? new Response('{"error":"too many requests"}', { status: 429 }) : fetch(input, init);
    };
    const many = (c: HubClient) => Promise.allSettled(Array.from({ length: 10 }, () => c.devices()));
    const patient = new HubClient(config, key, over, 3_600_000);
    await many(patient);
    for (const r of await many(patient)) expect(r).toMatchObject({ status: "rejected", reason: { status: 429, message: "too many requests" } });
    expect(asked).toEqual(["/v1/auth/challenge", "/v1/auth/session"]);
    // Once the while is over it asks, and goes on.
    asked = [];
    const ready = new HubClient(config, key, over, 0);
    await many(ready);
    busy = false;
    expect((await many(ready)).every((r) => r.status === "fulfilled")).toBe(true);
  });
});
