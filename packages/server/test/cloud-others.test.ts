import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { deviceCode, grantKey, newContentKey, readPhoneBoard, sealContent, type ContentKey } from "@aitrack/core";
import { boardDoc } from "../src/cloud/board.ts";
import { cloudCommand } from "../src/cloud/cli.ts";
import { deviceKey, EventPusher, HubClient, NodeFiles } from "../src/cloud/node.ts";
import { eventOf, follow, Others } from "../src/cloud/others.ts";
import type { OpenedEvent } from "../src/cloud/content.ts";
import type { TrustStore } from "../src/cloud/trust.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import type { ManagerSettings } from "../src/runners/store.ts";
import { managerPrompt } from "../src/runners/supervisor.ts";
import { go, repo, startCounter, startHub, until, type TestHub } from "./hub.ts";

const AT = Date.parse("2026-01-15T09:00:00Z");
const opened = (body: unknown, extra: Partial<OpenedEvent<unknown>> = {}): OpenedEvent<unknown> => ({ by: "d_x", at: AT, seq: 1, oid: "ev-1", place: 1, body, ...extra });

describe("an event of another computer", () => {
  it("is taken with the fields named, and with who signed it, whatever it says itself", () => {
    const body = { id: "ev-1", type: "blocked", task: "T-01", agent: "codex-a", ts: "2026-01-15T08:00:00Z", source: "runner", waitsFor: ["T-02", "../x", 7], origin: "d_other", reason: "a text", issues: [{ title: "a text" }], prev: 0 };
    expect(eventOf(opened(body))).toEqual({ id: "ev-1", type: "blocked", task: "T-01", agent: "codex-a", ts: "2026-01-15T08:00:00.000Z", source: "runner", waitingFor: ["T-02"], origin: "d_x" });
  });

  it("is not the person's word when it does not say so, and did not happen after it was signed", () => {
    expect(eventOf(opened({ id: "e", type: "approved", task: "T-01", ts: "2099-01-01T00:00:00Z", source: "me" }))).toMatchObject({ source: "http", ts: new Date(AT).toISOString() });
    expect(eventOf(opened({ id: "e", type: "done", task: "T-01" }, { at: AT * 2 }), AT + 5)).toMatchObject({ ts: new Date(AT + 5).toISOString() });
  });

  it("is left out when it is none", () => {
    for (const bad of [null, "text", {}, { id: "e", type: "done" }, { id: "e", type: "else", task: "T" }, { id: "a b", type: "done", task: "T" }, { id: 7, type: "done", task: "T" }, { id: "e", type: "done", task: "x".repeat(81) }]) expect(eventOf(opened(bad)), JSON.stringify(bad)).toBeNull();
  });
});

describe("the row of a computer's events", () => {
  const row = (...events: Array<[seq: number, prev: number | undefined, place: number]>) => {
    const s = { last: 0, place: 0 } as Parameters<typeof follow>[0];
    return { s, found: events.map(([seq, prev, place]) => follow(s, seq, prev, place)) };
  };

  it("has a hole where one names an event that did not come, until that is there", () => {
    const { s, found } = row([1, 0, 1], [2, 1, 2], [7, 6, 9]);
    expect(found).toEqual([false, false, true]);
    expect(s).toEqual({ last: 7, place: 9, gaps: [{ after: 2, upTo: 6, from: 2, to: 9 }] });
    // One from the middle leaves what is before it (it names it) and after it.
    expect(follow(s, 4, 3, 5)).toBe(false);
    expect(s.gaps).toEqual([{ after: 2, upTo: 3, from: 2, to: 9 }, { after: 4, upTo: 6, from: 2, to: 9 }]);
    follow(s, 3, 2, 4);
    follow(s, 6, 4, 7);
    expect(s).toEqual({ last: 7, place: 9 });
  });

  it("has none for lines that were never sent, an older version that names nothing, or numbers that begin anew", () => {
    expect(row([1, 0, 1], [5, 1, 2], [9, 5, 3]).s).toEqual({ last: 9, place: 3 });
    expect(row([1, undefined, 1], [5, undefined, 2]).s).toEqual({ last: 5, place: 2 });
    expect(row([1, 0, 1], [2, 1, 2], [1, 0, 3], [2, 1, 4], [3, 2, 5]).s).toEqual({ last: 3, place: 5 });
  });
});

describe("reading what the others did", () => {
  let dir: string;
  beforeAll(async () => void (dir = await mkdtemp(path.join(tmpdir(), "aitrack-row-"))));
  afterAll(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  /** A hub with these events, two at a time; "without": the places it leaves out. */
  const reading = async (file: string) => {
    const hub = { events: [] as OpenedEvent<unknown>[], without: [] as number[], closed: [] as number[], key: false, asked: [] as number[] };
    const trusted = [{ kid: "d_x", name: "Mac X", kind: "node", changesDevices: true }, { kid: "d_new", name: "New", kind: "node" }, { kid: "d_phone", name: "Phone", kind: "app", strong: true, changesDevices: true }];
    const log = new Map<string, string>();
    const told: string[] = [];
    const reader = {
      takeKeys: async () => undefined,
      has: async () => hub.key,
      events: async (_p: string, after = 0) => {
        hub.asked.push(after);
        const page = hub.events.filter((e) => e.place > after).slice(0, 2);
        const last = page.at(-1)?.place ?? after;
        const there = page.filter((e) => !hub.without.includes(e.place));
        const shut = (e: OpenedEvent<unknown>) => hub.closed.includes(e.place) && !hub.key;
        return { events: there.filter((e) => !shut(e)), closed: there.filter(shut).map((e) => ({ by: e.by, key: "k1", place: e.place })), last, end: hub.events.at(-1)?.place ?? 0 };
      },
    };
    const open = async (at = "https://hub.example.com hub") =>
      new Others(path.join(dir, file), at, reader as never, { load: async () => undefined, list: () => trusted, get: (kid: string) => trusted.find((t) => t.kid === kid) } as unknown as TrustStore, async (_k, events) => {
        for (const e of events) log.set(e.id, `${e.origin} ${e.type}`);
      }, (m) => void told.push(m)).load();
    /** A computer does things one after the other. */
    const does = (by: string, ...ids: string[]) => {
      for (const id of ids) {
        const seq = hub.events.filter((e) => e.by === by).length + 1;
        hub.events.push({ by, at: AT, seq, oid: id, place: (hub.events.at(-1)?.place ?? 0) + 1, body: { id, type: "note", task: "T-01", prev: seq - 1 } });
      }
    };
    return { hub, trusted, log, told, open, does, ids: () => [...log.keys()].sort().join() };
  };

  it("takes each once, page by page, and goes on where it was after a restart", async () => {
    const { hub, does, open, ids } = await reading("once.json");
    does("d_x", "a", "b", "c");
    const others = await open();
    await others.take("p", "demo");
    expect([ids(), hub.asked]).toEqual(["a,b,c", [0, 2]]);
    does("d_x", "d");
    hub.asked = [];
    await (await open()).take("p", "demo");
    expect([ids(), hub.asked, others.missing("demo")]).toEqual(["a,b,c,d", [3], []]);
    // Another hub, another log here, or one whose numbers began anew: from the start.
    for (const [at, key] of [["https://other hub", "p"], ["https://other hub", "p2"]] as const) {
      hub.asked = [];
      await (await open(at)).take(key, "demo");
      expect(hub.asked[0]).toBe(0);
    }
    hub.events = hub.events.slice(0, 1);
    hub.asked = [];
    await (await open("https://other hub")).take("p2", "demo");
    expect(hub.asked).toEqual([4, 0]);
  });

  it("is not kept busy by a hub that says there is less than nothing", async () => {
    const { hub, does, open, ids } = await reading("less.json");
    does("d_x", "a");
    const others = await open();
    const reader = (others as unknown as { reader: { events: (p: string, after?: number) => Promise<{ end: number }> } }).reader;
    const { events } = reader;
    reader.events = async (p, after) => ({ ...(await events(p, after)), end: -1 });
    await others.take("p", "demo");
    await others.take("p", "demo");
    expect([ids(), hub.asked]).toEqual(["a", [0, 1, 0]]);
  });

  it("takes nothing of a phone, of a computer nobody confirmed or of one that was taken out, and asks for nothing then", async () => {
    const { hub, trusted, does, open, ids } = await reading("who.json");
    does("d_x", "a");
    does("d_phone", "p1");
    does("d_new", "n1");
    const others = await open();
    await others.take("p", "demo");
    expect([ids(), others.computers(), others.seen("demo")]).toEqual(["a", ["d_x"], ["d_x"]]);
    const [x] = trusted.splice(0, 1);
    does("d_x", "b");
    hub.asked = [];
    await others.take("p", "demo");
    expect([ids(), hub.asked]).toEqual(["a", []]);
    // Trusted again, or confirmed as a computer: also what it did before.
    trusted.push(x!);
    Object.assign(trusted[0]!, { changesDevices: true });
    await others.take("p", "demo");
    expect(ids()).toBe("a,b,n1");
  });

  it("finds out when the hub leaves one out, says so, and asks again from there", async () => {
    const { hub, told, does, open, ids } = await reading("hole.json");
    does("d_x", "a", "b", "c", "d", "e");
    hub.without = [3];
    const others = await open();
    await others.take("p", "demo");
    expect([ids(), others.missing("demo")]).toEqual(["a,b,d,e", ["d_x"]]);
    // To the end, and once more from the last one before the hole.
    expect(hub.asked).toEqual([0, 2, 4, 2]);
    expect(told).toEqual([expect.stringContaining("what Mac X did in demo is missing")]);
    // Not with each look, but with a new connection; and it is known after a restart too.
    hub.asked = [];
    await others.take("p", "demo");
    expect([hub.asked, others.due("demo")]).toEqual([[5], false]);
    hub.without = [];
    const later = await open();
    expect([later.missing("demo"), later.due("demo")]).toEqual([["d_x"], true]);
    others.connected();
    await others.take("p", "demo");
    expect([ids(), others.missing("demo"), others.due("demo"), told.length]).toEqual(["a,b,c,d,e", [], false, 1]);
  });

  it("reads on from the first closed one once its key is there", async () => {
    const { hub, does, open, ids } = await reading("key.json");
    does("d_x", "a", "b", "c");
    hub.closed = [2, 3];
    const others = await open();
    await others.take("p", "demo");
    expect([ids(), others.missing("demo")]).toEqual(["a", ["d_x"]]);
    hub.key = true;
    await (await open()).take("p", "demo");
    expect(ids()).toBe("a,b,c");
    await others.take("p", "demo");
    expect(others.missing("demo")).toEqual([]);
  });

  it("reads them once more when they could not be written down", async () => {
    const { does, open, log } = await reading("again.json");
    does("d_x", "a");
    const others = await open();
    const set = log.set.bind(log);
    log.set = () => {
      throw new Error("disk full");
    };
    await expect(others.take("p", "demo")).rejects.toThrow("disk full");
    log.set = set;
    await others.take("p", "demo");
    expect([...log]).toEqual([["a", "d_x note"]]);
  });
});

describe("a computer that is trusted later", () => {
  it("is sent all once more when it cannot open the first of it, and only then", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "aitrack-push-"));
    const files = new NodeFiles(path.join(dir, "cloud"));
    await mkdir(files.dir);
    const add = (...ids: string[]) => writeFile(path.join(dir, "p.jsonl"), ids.map((id) => `${JSON.stringify({ id, type: "note", task: "T-01" })}\n`).join(""), { flag: "a" });
    let key = "k1";
    const sent: Array<[oid: string, id: string, seq: number, prev?: number]> = [];
    const client = { call: async (_m: string, _p: string, body: { events: Array<{ oid: string; event: { body: { id: string; prev?: number }; seq: number } }> }) => (sent.push(...body.events.map(({ oid, event: e }): [string, string, number, number?] => [oid, e.body.id, e.seq, e.body.prev])), { accepted: body.events.length }) };
    const push = async (...of: string[]) => {
      sent.length = 0;
      await new EventPusher(client as never, files, dir, async (_h, _s, seq, body) => ({ key, seq, body })).push("p", "demo", of.length ? { of, key } : undefined);
      return sent.splice(0);
    };
    await add("a", "b");
    await writeFile(path.join(dir, "p.jsonl"), "not an event\n", { flag: "a" });
    expect(await push()).toEqual([["a", "a", 1, 0], ["b", "b", 2, 1]]);
    // It gets the key they were closed with.
    expect(await push("x")).toEqual([]);
    await add("c");
    expect(await push("x")).toEqual([["c", "c", 4, 2]]);
    // Another key since: whoever was there has the first one, a new one has not.
    key = "k2";
    expect(await push("x")).toEqual([]);
    expect(await push("x", "y")).toEqual([["1.a", "a", 1, 0], ["1.b", "b", 2, 1], ["1.c", "c", 4, 2]]);
    expect(await push("x", "y")).toEqual([]);
    // Taken out and trusted again: like a new one.
    key = "k3";
    expect(await push("y")).toEqual([]);
    expect((await push("x", "y")).map(([oid]) => oid)).toEqual(["2.a", "2.b", "2.c"]);
    // What an older version sent names nothing before it, and nobody knows its key.
    await writeFile(files.state, JSON.stringify({ offsets: { p: 1 }, lines: { p: 1 } }));
    await writeFile(path.join(dir, "p.jsonl"), "\n");
    await add("d");
    expect(await push()).toEqual([["d", "d", 2, undefined]]);
    expect((await push("x")).map(([oid, , , prev]) => [oid, prev])).toEqual([["1.d", 0]]);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
});

// Two apps with a data folder each and the real Go hub: the acceptance of ATS-38.
describe.skipIf(!go)("two computers with one project", () => {
  const PROJECT = "two-page";
  const token = "0123456789abcdef0123456789abcdef";
  let dir: string;
  let hub: TestHub;
  /** Between the second computer and the hub. */
  let between: Awaited<ReturnType<typeof startCounter>>;
  let one: Computer;
  const open: Array<() => Promise<void> | void> = [];

  interface Computer {
    name: string;
    kid: string;
    code: string;
    data: string;
    plan: string;
    url: string;
    client: HubClient;
    app?: RunningServer;
    key: string;
  }

  /** A computer that is registered at the hub, with a copy of the plan; its app is not started. */
  const computer = async (name: string, url: string, lead: "first" | "backup" = "first"): Promise<Computer> => {
    const data = path.join(dir, name);
    const files = new NodeFiles(path.join(data, "cloud"));
    const plan = path.join(dir, `${name}-plan`, "page.aitrack");
    await mkdir(files.dir, { recursive: true });
    await mkdir(path.dirname(plan), { recursive: true });
    const example = JSON.parse(await readFile(path.join(repo, "examples", "landing-page.aitrack"), "utf8")) as { project: object };
    await writeFile(plan, JSON.stringify({ ...example, project: { ...example.project, id: PROJECT } }));
    await writeFile(files.config, JSON.stringify({ hub: url, hubId: "hub.test", name, lead }));
    const key = await deviceKey(files);
    return { name, kid: key.kid, code: await deviceCode(key.jwk), data, plan, url, client: new HubClient({ hub: hub.url, hubId: "hub.test", name }, key), key: "" };
  };
  const aitrack = (c: Computer, ...args: string[]) => cloudCommand([...args, "--data-dir", c.data]);
  const start = async (c: Computer) => {
    c.app = await startServer({ port: 0, dataDir: c.data, projects: [c.plan], watch: false, controlToken: token, managerDelayMs: 60_000 });
    c.key = c.app.manager.list()[0]!.key;
    await until(() => c.app!.cloud?.status().connected === true, 15_000);
  };
  const quit = async (c: Computer) => {
    await c.app?.close();
    c.app = undefined;
  };
  const does = (c: Computer, type: string, task: string, source: "runner" | "ui" = "runner", extra: object = {}) => c.app!.manager.addEvent(c.key, { type, task, ...extra }, source);
  const task = (c: Computer, id: string) => c.app!.manager.context(c.key).board.byId.get(id)!;
  const status = (c: Computer, id: string) => task(c, id).status;
  const about = (c: Computer, other: Computer) => c.app!.runs.state(c.key).computers?.find((x) => x.id === other.kid);
  const lines = async (c: Computer, file = `${c.key}.others.jsonl`) => (await readFile(path.join(c.data, "events", file), "utf8").catch(() => "")).split("\n").filter(Boolean).map((l) => JSON.parse(l) as { id: string; type: string; origin?: string });

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-two-"));
    hub = await startHub(dir);
    between = await startCounter(hub.url);
    one = await computer("Studio", hub.url);
    await one.client.register(hub.setupCode, "node");
  }, 120_000);
  afterEach(async () => {
    between.state.mode = "pass";
    between.state.change = undefined;
    for (const close of open.splice(0).reverse()) await close();
  });
  afterAll(async () => {
    between?.stop();
    await hub?.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  /** The first computer and one more that trust each other; each test has a second one of its own. */
  const both = async (name: string, lead: "first" | "backup" = "backup") => {
    const two = await computer(name, between.url, lead);
    await two.client.register(undefined, "node");
    await aitrack(one, "approve", two.code, "--computer");
    await aitrack(two, "trust", one.code, "--computer");
    open.push(() => quit(one), () => quit(two));
    return two;
  };

  it("finishes on the other's board what is finished on one, once, and lets nobody else change it", { timeout: 60_000 }, async () => {
    const two = await both("Mini");
    const phone = await hub.phone("Pocket");
    await phone.client.register(undefined, "app");
    await aitrack(one, "approve", phone.code);
    await start(one);
    await does(one, "started", "T-01", "runner", { agent: "codex-b" });
    await does(one, "done", "T-01", "runner", { agent: "codex-b" });
    await start(two);
    await until(() => status(two, "T-01") === "done", 15_000);
    expect(task(two, "T-01").runtime.computer).toBe(one.kid);

    // While both are on; and the other way round.
    await does(one, "dispatched", "T-02", "runner", { agent: "claude-a" });
    await does(one, "started", "T-02", "runner", { agent: "claude-a" });
    await does(two, "started", "T-03", "runner", { agent: "codex-a" });
    await until(() => status(two, "T-02") === "in_progress" && status(one, "T-03") === "in_progress", 15_000);
    await until(() => about(two, one)?.on === true, 15_000);
    expect(about(two, one)).toEqual({ id: one.kid, name: "Studio", on: true });
    expect(two.app!.manager.context(two.key).board.agents.map((a) => [a.agent.id, a.computer])).toEqual([["claude-a", one.kid], ["codex-a", undefined], ["codex-b", one.kid]]);
    // Each tells the phone of the chats that run on the other one, and nothing of the access they would have here.
    const runs = (c: Computer) => boardDoc({ project: c.app!.manager.context(c.key).project, board: c.app!.manager.context(c.key).board, runners: c.app!.runs.state(c.key), manager: c.app!.supervisor.state(c.key), allow: ["access.set"] }).chats!.filter((x) => x.runs === "elsewhere");
    expect(runs(two).map((x) => x.id)).toEqual(["claude-a", "codex-b"]);
    expect(runs(one).map((x) => x.id)).toEqual(["codex-a"]);
    for (const x of [...runs(one), ...runs(two)]) expect(x).toEqual({ id: x.id, name: expect.any(String), runs: "elsewhere" });

    // What it did not do itself does not come back to it, and stands nowhere twice.
    await two.app!.cloud!.pushAll();
    expect((await lines(two)).map((e) => [e.type, e.origin])).toEqual(["started", "done", "dispatched", "started"].map((t) => [t, one.kid]));
    expect((await lines(one)).map((e) => [e.type, e.origin])).toEqual([["started", two.kid]]);
    expect((await lines(two, `${two.key}.jsonl`)).map((e) => e.type)).toEqual(["started"]);

    // A phone both trust, and a computer that the person took out on the second one: what they sign changes nothing there.
    const strange = await computer("Stranger", hub.url);
    await strange.client.register(undefined, "node");
    await aitrack(one, "approve", strange.code, "--computer");
    await one.app!.cloud!.trustChanged();
    await until(() => Boolean(two.app!.cloud!.trust.get(strange.kid)), 15_000);
    await aitrack(two, "untrust", strange.kid);
    await two.app!.cloud!.trustChanged();
    expect([one, two].map((c) => [phone.key.kid, strange.kid].map((kid) => Boolean(c.app!.cloud!.trust.get(kid))))).toEqual([[true, true], [true, false]]);
    const signs = async (from: HubClient, id: string) => {
      const key: ContentKey = newContentKey();
      const to = [one, two].map((c) => ({ kid: c.kid, enc: c.client.key.enc }));
      await from.call("POST", `v1/projects/${PROJECT}/keys`, { grants: await Promise.all(to.map((d) => grantKey(from.key.sign, from.key.kid, PROJECT, key, d))) });
      const event = await sealContent(from.key.sign, from.key.kid, key, PROJECT, `event:${id}`, { at: Date.now(), seq: 1, body: { id, type: "done", task: "T-04", agent: "codex-b", source: "ui", ts: new Date().toISOString(), prev: 0 } });
      return from.call<{ accepted: number }>("POST", `v1/projects/${PROJECT}/events`, { events: [{ oid: id, event }] });
    };
    expect((await signs(phone.client, "by-phone")).accepted).toBe(1);
    await does(one, "progress", "T-02", "runner", { agent: "claude-a" });
    await until(async () => (await lines(two)).some((e) => e.type === "progress"), 15_000);
    expect(status(one, "T-04")).toBe("ready");
    expect((await signs(strange.client, "by-stranger")).accepted).toBe(1);
    // One of the first computer's after them is there: so theirs were read.
    await does(one, "note", "T-02", "ui", { message: "nice" });
    await until(async () => (await lines(two)).some((e) => e.type === "note"), 15_000);
    expect([status(two, "T-04"), (await lines(two)).filter((e) => e.id.startsWith("by-"))]).toEqual(["ready", []]);
    // The first one does trust it.
    await until(() => status(one, "T-04") === "done", 15_000);
    expect((await lines(one)).filter((e) => e.id.startsWith("by-")).map((e) => e.origin)).toEqual([strange.kid]);
    await aitrack(one, "revoke", strange.kid);

    // It is there after a restart, with the cloud off too.
    await quit(two);
    const off = await startServer({ port: 0, dataDir: two.data, projects: [two.plan], watch: false, controlToken: token, cloud: false });
    open.push(() => off.close());
    expect(off.manager.context(two.key).board.byId.get("T-02")).toMatchObject({ status: "in_progress", dispatchable: false });
  });

  it("misses nothing when the connection was gone, and manages nothing before it has caught up", { timeout: 60_000 }, async () => {
    const two = await both("Travel", "first");
    await start(one);
    await start(two);
    await does(one, "started", "T-04", "runner", { agent: "codex-b" });
    await until(() => status(two, "T-04") === "in_progress", 15_000);
    // The first it hears of that one, long after it looked who is on: it is asked at once, not with the next look.
    await until(() => about(two, one)?.on === true, 5_000);

    between.state.mode = "down";
    between.cut();
    await until(() => two.app!.cloud!.status().connected === false, 15_000);
    await does(one, "done", "T-04", "runner", { agent: "codex-b" });
    await does(two, "started", "T-05", "runner", { agent: "claude-a" });
    await one.app!.cloud!.pushAll();
    // It connects again and could manage the project now, but it does not get to see the events: so it does not.
    let refuse = true;
    between.state.change = (at, json) => (refuse && at === `GET /v1/projects/${PROJECT}/events` ? undefined : json);
    between.state.mode = "pass";
    await quit(one);
    await until(() => two.app!.runs.lead(two.key).waiting === true, 15_000);
    expect(two.app!.cloud!.status().connected).toBe(true);
    const leads: string[] = [];
    two.app!.cloud!.onLead = () => void leads.push(`${two.app!.runs.lead(two.key).here} ${status(two, "T-04")}`);
    expect([status(two, "T-04"), leads]).toEqual(["in_progress", []]);
    refuse = false;
    await until(() => leads.length > 0, 20_000);
    expect(leads).toEqual(["true done"]);
    await start(one);
    await until(() => status(one, "T-05") === "in_progress", 15_000);
  });

  it("says when the hub leaves an event out, and takes it as soon as it is there", { timeout: 60_000 }, async () => {
    const two = await both("Desk");
    let without = "";
    between.state.change = (at, json) => (at === `GET /v1/projects/${PROJECT}/events` ? { ...json, events: (json.events as Array<{ oid: string }>).filter((e) => !without || !e.oid.endsWith(without)) } : json);
    await start(one);
    await start(two);
    await does(one, "started", "T-06", "runner", { agent: "codex-a" });
    await until(() => status(two, "T-06") === "in_progress", 15_000);
    without = (await does(one, "done", "T-06", "runner", { agent: "codex-a" })).id;
    await does(one, "note", "T-06", "ui", { message: "nice" });
    await until(() => about(two, one)?.missing === true, 15_000);
    expect(status(two, "T-06")).toBe("in_progress");
    without = "";
    between.cut();
    await until(() => status(two, "T-06") === "done", 15_000);
    await until(() => about(two, one)?.missing === undefined, 5_000);
  });

  it("has all of it for a computer that comes later, also what was closed with an earlier key", { timeout: 60_000 }, async () => {
    const old = await hub.phone("Old");
    await old.client.register(undefined, "app");
    await aitrack(one, "approve", old.code);
    await start(one);
    open.push(() => quit(one));
    await does(one, "started", "T-07", "runner", { agent: "codex-a" });
    await does(one, "done", "T-07", "runner", { agent: "codex-a" });
    await one.app!.cloud!.pushAll();
    // The phone is taken out: what comes now is closed with a new key.
    await aitrack(one, "revoke", old.key.kid);
    await one.app!.cloud!.trustChanged();
    await does(one, "started", "T-08", "runner", { agent: "codex-b" });
    await one.app!.cloud!.pushAll();
    const two = await both("Later");
    await one.app!.cloud!.trustChanged();
    await start(two);
    await until(() => status(two, "T-07") === "done" && status(two, "T-08") === "in_progress", 20_000);
    expect(about(two, one)?.missing).toBeUndefined();
    const ids = (await lines(two)).map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("leaves a task of the other alone until the person lets it go, and shows the phone where it is", { timeout: 60_000 }, async () => {
    const two = await both("Side");
    const phone = await hub.phone("Hand");
    await phone.client.register(undefined, "app");
    await start(one);
    await aitrack(one, "approve", phone.code);
    await phone.trust.addLocal(one.client.key.jwk, "Studio", { enc: one.client.key.enc });
    await start(two);
    await does(two, "started", "T-09", "runner", { agent: "claude-a" });
    await until(() => status(one, "T-09") === "in_progress", 15_000);
    const { runs } = one.app!;
    const elsewhere = /with a chat on another computer/;
    for (const type of ["done", "blocked", "failed", "started", "dispatched"]) await expect(does(one, type, "T-09", "ui", { reason: "x" })).rejects.toThrow(elsewhere);
    await expect(runs.start(one.key, "T-09", "claude-a")).rejects.toThrow(elsewhere);
    await expect(runs.setWithPerson(one.key, "T-09", true)).rejects.toThrow(elsewhere);
    await expect(runs.holdUntil(one.key, "T-09", new Date(Date.now() + 3_600_000).toISOString(), "person")).rejects.toThrow(elsewhere);
    // The manager is told where it is, and nothing it decides moves it on, not when it stops there either.
    await does(two, "blocked", "T-09", "runner", { agent: "claude-a", reason: "Which colour?" });
    await until(() => status(one, "T-09") === "blocked", 15_000);
    const { project, board } = one.app!.manager.context(one.key);
    const boss = one.app!.supervisor as unknown as { attention: (key: string, b: typeof board, s: object, withLeft: boolean) => Array<{ view: { task: { id: string } } }>; settle: (...a: unknown[]) => Promise<string>; assign: (...a: unknown[]) => Promise<string>; settings: (key: string) => ManagerSettings };
    const settings = { ...boss.settings(one.key), enabled: true, fullAuthority: true, fullAuto: true, approveDone: true };
    expect(boss.attention(one.key, board, settings, true).map((a) => a.view.task.id)).toEqual([]);
    await expect(boss.settle(one.key, "T-09", "ready", "it stopped")).rejects.toThrow(elsewhere);
    await expect(boss.assign(one.key, "T-09", { to: "codex-a" })).rejects.toThrow(elsewhere);
    expect(managerPrompt(project, board, [], settings, [], [], [], { elsewhere: { "T-09": "Side" } })).toMatch(/^T-09 \| .* \| blocked .*ON ANOTHER COMPUTER \(Side\)/m);
    await does(two, "started", "T-09", "runner", { agent: "claude-a" });
    await until(() => status(one, "T-09") === "in_progress", 15_000);
    // A restart does not take it for a window that is gone.
    await runs.saveChat(one.key, "claude-a", { provider: "claude", terminal: true });
    await quit(one);
    await start(one);
    expect((await lines(one, `${one.key}.jsonl`)).filter((e) => (e as { task?: string }).task === "T-09")).toEqual([]);
    await one.app!.cloud!.pushAll();
    await until(() => one.app!.runs.lead(one.key).here, 40_000);
    await phone.trust.sync(await phone.client.devices());
    const shown = async () => readPhoneBoard((await phone.reader.doc(PROJECT, "board"))?.body)?.tasks.find((t) => t.id === "T-09");
    await until(async () => (await shown())?.status === "in_progress", 15_000, 200);
    expect(await shown()).toMatchObject({ computer: two.kid, agent: "claude-a" });
    expect(await shown()).not.toHaveProperty("can");

    await one.app!.manager.addEvent(one.key, { type: "reopened", task: "T-09" }, "ui");
    await until(() => status(two, "T-09") !== "in_progress", 15_000);
    expect([task(one, "T-09").runtime.computer, task(two, "T-09").runtime.computer]).toEqual([undefined, undefined]);
    await until(async () => !(await shown())?.computer, 15_000, 200);
  });
});
