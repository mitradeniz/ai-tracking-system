import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { boxJson, newPayload, peekPayload, signEnvelope, type Envelope, type PublicJwk } from "@aitrack/core";
import { CloudAdmin } from "../src/cloud/admin.ts";
import { cloudCommand } from "../src/cloud/cli.ts";
import { clockOff, CloudNode, deviceKey, HubClient, NodeFiles, readEvents, type NodeActions } from "../src/cloud/node.ts";
import { go, noTasks, startHub, until, type TestHub } from "./hub.ts";

const newLine = () => ({ dead: false, left: false });

/** Collects garbage, as Node does by itself some time. */
async function collect() {
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void;
  for (let i = 0; i < 3; i += 1) {
    gc();
    await new Promise((r) => setTimeout(r, 5));
  }
}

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

  /** What stands in for the hub's answer: a status, a connection that breaks (before the hub has it, or after), or nothing at all. */
  type Closed = number | "down" | "lost" | "silent" | null;

  /**
   * One more computer of the person's, running, with these projects; each has a board that says how often it
   * changed. "byHand": how long it waits for the hub is the test's too ("alarms").
   */
  async function computer(name: string, projects: string[], closed: (at: string) => Closed = () => null, byHand = false) {
    const data = path.join(dir, name);
    const files = new NodeFiles(path.join(data, "cloud"));
    await mkdir(files.dir, { recursive: true });
    await mkdir(path.join(data, "events"));
    await writeFile(files.config, JSON.stringify({ hub: hub.url, hubId: "hub.test", name }));
    const key = await deviceKey(files);
    await new HubClient({ hub: hub.url, hubId: "hub.test", name }, key).register();
    await boss.approve({ kid: key.kid, name, kind: "node", jwk: key.jwk });

    // "line": the connection of the stream there is now; dead, it brings nothing more, and nobody is told.
    // "left": the node let go of it. "deaf": fetch does not hear that a request is called off.
    // "hubAhead": how far the time in the hub's answers is ahead of the real one (ms).
    const way = { closed, asked: [] as string[], refused: [] as string[], line: newLine(), deaf: false, hubAhead: 0 };
    const over: typeof fetch = async (input, init) => {
      const at = `${init?.method ?? "GET"} ${new URL(String(input)).pathname.slice("/v1/".length)}`;
      way.asked.push(at);
      const how = way.closed(at);
      if (how !== null) way.refused.push(at);
      if (how === "lost") await fetch(input, init);
      if (how === "down" || how === "lost") throw new TypeError("fetch failed");
      if (how === "silent") return new Promise((_, failed) => init!.signal!.addEventListener("abort", () => failed(init!.signal!.reason)));
      if (how !== null) return new Response(JSON.stringify({ error: how === 429 ? "too many requests" : "no" }), { status: how });
      const res = await fetch(input, way.deaf ? { ...init, signal: null } : init);
      const headers = new Headers(res.headers);
      headers.set("date", new Date(Date.parse(headers.get("date")!) + way.hubAhead).toUTCString());
      if (at !== "GET stream" || !res.body) return new Response(res.body, { status: res.status, headers });
      const line = (way.line = newLine());
      const pass = new TransformStream<Uint8Array, Uint8Array>({ transform: (piece, on) => (line.dead ? undefined : on.enqueue(piece)), cancel: () => void (line.left = true) });
      return new Response(res.body.pipeThrough(pass), { status: res.status, headers });
    };
    const alarms: Array<{ ring: () => void; ms: number }> = [];
    const set: Array<() => void> = [];
    /** The next time it starts to wait for this long; ask before what leads to it. */
    const nextAlarm = async (ms: number) => {
      for (;;) {
        await new Promise<void>((r) => set.push(r));
        if (alarms.at(-1)?.ms === ms) return;
      }
    };
    const alarm = (ring: () => void, ms: number) => {
      const one = { ring, ms };
      alarms.push(one);
      for (const tell of set.splice(0)) tell();
      return () => void (alarms.includes(one) && alarms.splice(alarms.indexOf(one), 1));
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
    /** The messages to the manager that came as commands, each time one is carried out. */
    const ran: string[] = [];
    const none = async () => "ok";
    const actions: NodeActions = {
      projects: () => projects.map((id) => ({ key: `p-${id}`, hubId: id, name: id })),
      run: none, tasks: noTasks, handBack: none, stopRuns: none, stopLook: none, editMessage: none, unsend: none, addImage: none, readImage: async () => new Uint8Array(),
      message: async (_key, text) => (ran.push(text), `read: ${text}`),
      board: () => ({ v: 1, n: changes.n }),
      manager: () => ({ v: 1, n: changes.n }),
    };
    const logs: string[] = [];
    const node = new CloudNode(files, path.join(data, "events"), actions, (m) => logs.push(m), over, { later, signIn: 0, ...(byHand && { alarm }) });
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
    return { data, files, key, node, actions, admin, way, alarms, nextAlarm, waiting, waits, send, tick, changes, ran, logs, rev, event, events };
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

  it("two projects with one id send nothing, say so, and hold up no other", { timeout: 30_000 }, async () => {
    const mac = await computer("copies", ["copied", "copied", "single"]);
    try {
      await mac.event("copied", "ev-1");
      await mac.event("single", "ev-1");
      await mac.send();
      expect([await mac.events("copied"), await mac.rev("copied"), await mac.rev("copied", "manager")]).toEqual([0, 0, 0]);
      expect(await mac.events("single")).toBe(1);
      expect(await mac.rev("single")).toBeGreaterThan(0);
      expect(mac.node.status()).toMatchObject({ connected: true, sameId: ["copied", "copied"] });
      expect(mac.logs.filter((l) => /same id/.test(l))).toHaveLength(1);
      // Once one of them is gone, the other goes to the hub.
      mac.actions.projects = () => ["copied", "single"].map((id) => ({ key: `p-${id}`, hubId: id, name: id }));
      await mac.send();
      expect(await mac.events("copied")).toBe(1);
      expect(await mac.rev("copied")).toBeGreaterThan(0);
      expect(mac.node.status().sameId).toBeUndefined();
    } finally {
      mac.node.stop();
    }
  });

  it("is not sent any more once the app is closed", { timeout: 30_000 }, async () => {
    const mac = await computer("closes", ["closes"]);
    const mi = await writer("Closes", mac, "closes");
    mac.way.closed = (at) => (at.startsWith("PUT ") || RESULT.test(at) ? 429 : null);
    await mi.say("Bye");
    await until(() => mac.way.refused.some((at) => RESULT.test(at)));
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

  const RESULT = /^POST commands\/[^/]+\/result$/;
  /** A phone this computer let in, which sends it messages for the manager and reads the answers. */
  async function writer(name: string, mac: Awaited<ReturnType<typeof computer>>, project: string) {
    const p = await phone(name, mac);
    await mac.admin.approve(p.code);
    await mac.send();
    const say = async (text: string) => (await p.client.command({ kid: mac.key.kid, enc: mac.key.enc }, project, "manager.message", { text })).jti;
    return { ...p, say, answer: (jti: string) => p.client.result(jti, mac.key) };
  }

  it.each<[string, Closed]>([
    ["the hub has too many requests", 429],
    ["whatever stands before the hub answers for it", 503],
    ["the connection breaks", "down"],
  ])("an answer to a command reaches the phone, and the command runs once: %s", { timeout: 30_000 }, async (why, how) => {
    const project = `answers-${why.length}`;
    const mac = await computer(project, [project]);
    try {
      const mi = await writer(`Asks ${why.length}`, mac, project);
      mac.way.refused.length = 0;
      mac.way.closed = (at) => (RESULT.test(at) ? how : null);
      const jti = await mi.say("Hello");
      await until(() => mac.way.refused.length > 0);
      expect(await mi.answer(jti)).toBeNull();
      // Once at each try, by the one timer that a board that waits has too.
      mac.way.closed = (at) => (RESULT.test(at) || at.endsWith("/docs/board") ? how : null);
      mac.changes.n = 2;
      await mac.send();
      for (let i = 0; i < 3; i += 1) {
        expect(mac.waiting).toHaveLength(1);
        mac.way.refused.length = 0;
        await mac.tick();
        expect(mac.way.refused.filter((at) => RESULT.test(at))).toEqual([`POST commands/${jti}/result`]);
      }
      // A change to the trusted devices starts everything anew; the answer is not forgotten.
      await mac.node.trustChanged();
      mac.way.closed = (at) => (at.endsWith("/docs/board") ? how : null);
      await mac.tick();
      expect(await mi.answer(jti)).toEqual({ ok: true, detail: "read: Hello" });
      expect(mac.ran).toEqual(["Hello"]);
      // It is there: the board alone goes again.
      mac.way.asked.length = 0;
      await mac.tick();
      expect([mac.waiting.length, mac.way.asked.filter((at) => RESULT.test(at))]).toEqual([1, []]);
      mac.way.closed = () => null;
      await mac.tick();
      expect(mac.waiting).toEqual([]);
    } finally {
      mac.node.stop();
    }
  });

  it("an answer that a broken connection kept back goes after the next one, and not a refusal in its place", { timeout: 30_000 }, async () => {
    const mac = await computer("breaks", ["breaks"]);
    try {
      const mi = await writer("Breaks", mac, "breaks");
      const streams = () => mac.way.asked.filter((at) => at === "GET stream").length;
      const before = streams();
      mac.way.refused.length = 0;
      mac.way.closed = (at) => (RESULT.test(at) ? "down" : null);
      const jti = await mi.say("Once");
      await until(() => mac.way.refused.length > 0);
      // The stream ends as well, and the timer runs out before there is a new one.
      (mac.node as unknown as { abort: AbortController }).abort.abort();
      await until(() => !mac.node.status().connected);
      await Promise.all(mac.waiting.splice(0).map((w) => w.work()));
      mac.way.closed = () => null;
      // The hub sends every command again that it has no answer to.
      await until(async () => streams() > before && (await mi.answer(jti)) !== null);
      expect(await mi.answer(jti)).toEqual({ ok: true, detail: "read: Once" });
      expect(mac.ran).toEqual(["Once"]);
      // So it does when the answer still cannot be sent then: the command counts as taken, and is not answered anew.
      mac.way.closed = (at) => (RESULT.test(at) ? 429 : null);
      const second = await mi.say("Twice");
      await until(() => mac.way.refused.length > 1);
      await mac.node.handle("command", JSON.stringify({ envelope: await sentTo(mac, second) }));
      mac.way.closed = () => null;
      await mac.tick();
      expect(await mi.answer(second)).toEqual({ ok: true, detail: "read: Twice" });
      expect(mac.ran).toEqual(["Once", "Twice"]);
    } finally {
      mac.node.stop();
    }
  });

  it("a command that comes again after the app was started anew gets no refusal for an answer", { timeout: 30_000 }, async () => {
    const mac = await computer("anew", ["anew"]);
    const mi = await writer("Anew", mac, "anew");
    mac.way.closed = (at) => (RESULT.test(at) ? "down" : null);
    const before = await mi.say("Before");
    await until(() => mac.waiting.length === 1);
    mac.node.stop();
    // The answer is gone with the app; what it took is written down.
    const next = new CloudNode(mac.files, path.join(mac.data, "events"), mac.actions);
    await next.start();
    try {
      await until(async () => (await readFile(mac.files.log, "utf8")).includes("refused: replayed"));
      // One after the other: with this answer the first command has been seen to.
      const after = await mi.say("After");
      await until(async () => (await mi.answer(after)) !== null);
      expect(await mi.answer(after)).toEqual({ ok: true, detail: "read: After" });
      // "Nobody knows", as the phone says after its time, and not "refused".
      expect(await mi.answer(before)).toBeNull();
      expect(mac.ran).toEqual(["Before", "After"]);
    } finally {
      next.stop();
    }
  });

  /** A command as the hub gives it to a computer that connects. */
  async function sentTo(mac: Awaited<ReturnType<typeof computer>>, jti: string): Promise<unknown> {
    const abort = new AbortController();
    try {
      for await (const e of readEvents(await new HubClient({ hub: hub.url, hubId: "hub.test", name: "Again" }, mac.key).stream("", abort.signal))) {
        const { envelope } = JSON.parse(e.data) as { envelope?: { payload: string } };
        if (e.name === "command" && envelope && peekPayload(envelope as Envelope)?.jti === jti) return envelope;
      }
      throw new Error("the hub does not have it");
    } finally {
      abort.abort();
    }
  }

  it("an answer that the hub does not want is not sent again, and one whose command is over neither", { timeout: 30_000 }, async () => {
    const mac = await computer("ends", ["ends"]);
    const tries = () => mac.way.asked.filter((at) => RESULT.test(at)).length;
    try {
      const mi = await writer("Ends", mac, "ends");
      for (const how of [404, 409, 400, 403, 413] as const) {
        mac.way.asked.length = 0;
        mac.way.closed = (at) => (RESULT.test(at) ? how : null);
        await mi.say(`No ${how}`);
        await until(() => tries() > 0);
        await mac.send();
        expect([how, tries(), mac.waiting]).toEqual([how, 1, []]);
      }
      // The hub had it, and only its word got lost: it says so at the second try, and that is the end.
      mac.way.asked.length = 0;
      mac.way.closed = (at) => (RESULT.test(at) ? "lost" : null);
      const jti = await mi.say("Lost word");
      await until(() => mac.waiting.length === 1);
      expect(await mi.answer(jti)).toEqual({ ok: true, detail: "read: Lost word" });
      mac.way.closed = () => null;
      await mac.tick();
      expect([tries(), mac.waiting]).toEqual([2, []]);

      // The command is valid for a minute. The clocks may differ by one more; after that there is nobody to tell.
      mac.way.asked.length = 0;
      mac.way.closed = (at) => (RESULT.test(at) ? 429 : null);
      const sent = Date.now();
      await mi.say("Too late");
      await until(() => mac.waiting.length === 1);
      const at = async (ms: number) => {
        vi.useFakeTimers({ toFake: ["Date"], now: ms });
        await mac.tick().finally(() => vi.useRealTimers());
      };
      await at(sent + 110_000);
      expect([tries(), mac.waiting.length]).toEqual([2, 1]);
      await at(sent + 130_000);
      expect([tries(), mac.waiting]).toEqual([2, []]);
      expect(mac.ran).toHaveLength(7);
    } finally {
      mac.node.stop();
    }
  });

  it("an answer goes to nobody who was taken out meanwhile, and none is kept for a key this computer does not know", { timeout: 30_000 }, async () => {
    const mac = await computer("closed", ["closed"]);
    const tries = () => mac.way.asked.filter((at) => RESULT.test(at)).length;
    try {
      const mi = await writer("Taken out", mac, "closed");
      mac.way.closed = (at) => (RESULT.test(at) ? 429 : null);
      const jti = await mi.say("Secret");
      await until(() => mac.waiting.length === 1);
      // Taken out in Terminal: another process, of which the running app has heard nothing yet. The hub still counts it as a device.
      await cloudCommand(["untrust", mi.key.kid, "--data-dir", mac.data]);
      mac.way.closed = () => null;
      mac.way.asked.length = 0;
      await mac.tick();
      expect([tries(), mac.waiting]).toEqual([0, []]);
      expect((await mi.client.call<{ state: string }>("GET", `v1/commands/${jti}`)).state).toBe("delivered");

      // A refusal is told, as it says nothing of what is here; but only once, as a hub could make up any number of these.
      const told = await mi.say("Not any more");
      await until(async () => (await mi.answer(told)) !== null);
      expect(await mi.answer(told)).toMatchObject({ ok: false, code: "refused" });
      mac.way.asked.length = 0;
      mac.way.closed = (at) => (RESULT.test(at) ? 429 : null);
      await mi.say("Nor this");
      await until(() => tries() > 0);
      await mac.send();
      expect([tries(), mac.waiting]).toEqual([1, []]);
      expect(mac.ran).toEqual(["Secret"]);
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

  describe("a connection that is dead, and nobody said so", () => {
    type Mac = Awaited<ReturnType<typeof computer>>;
    /** It waits for one thing, and this long. */
    const waits = (mac: Mac, ms: number) =>
      until(() => mac.alarms.length === 1 && mac.alarms[0]!.ms === ms).catch(() => expect(mac.alarms.map((a) => a.ms)).toEqual([ms]));
    /** And now the time is up. */
    async function ring(mac: Mac, ms: number) {
      await waits(mac, ms);
      mac.alarms.splice(0)[0]!.ring();
    }

    it("is given up after a minute of silence, and what went into it is done once", { timeout: 30_000 }, async () => {
      const mac = await computer("dead", ["dead"], undefined, true);
      try {
        const mi = await writer("Dead", mac, "dead");
        mac.way.line.dead = true;
        const jti = await mi.say("Into the void");
        await mac.send();
        // What it sends arrives, so everybody takes it for connected.
        expect([mac.node.status().connected, mac.ran]).toEqual([true, []]);
        await ring(mac, 60_000);
        await ring(mac, 1000);
        await until(async () => (await mi.answer(jti)) !== null);
        expect(await mi.answer(jti)).toEqual({ ok: true, detail: "read: Into the void" });
        expect(mac.ran).toEqual(["Into the void"]);
        expect(mac.logs.filter((l) => /nothing came from the hub for 60 s/.test(l))).toHaveLength(1);
      } finally {
        mac.node.stop();
      }
    });

    it("is not one over which something came; it is listened to while a command takes long, and may even break then", { timeout: 30_000 }, async () => {
      const mac = await computer("long", ["long"], undefined, true);
      try {
        const mi = await writer("Long", mac, "long");
        await until(() => mac.alarms.length === 1);
        const [first] = mac.alarms;
        let done: (() => void) | undefined;
        mac.actions.message = async (_key, text) => {
          mac.ran.push(text);
          await new Promise<void>((r) => (done = r));
          return `read: ${text}`;
        };
        const jti = await mi.say("A long one");
        await until(() => done !== undefined);
        await until(() => mac.alarms.length === 1);
        expect(mac.alarms[0]!.ms).toBe(60_000);
        expect(mac.alarms[0]).not.toBe(first);
        expect(mac.way.asked.filter((at) => at === "GET stream")).toHaveLength(1);
        // The connection dies meanwhile. The hub sends the command again over the new one, and it is not done again.
        const streams = () => mac.way.asked.filter((at) => at === "GET stream").length;
        const log = () => readFile(mac.files.log, "utf8").catch(() => "");
        mac.way.line.dead = true;
        mac.alarms[0]!.ring();
        await until(() => !mac.node.status().connected || streams() > 1);
        for (const a of mac.alarms.filter((x) => x.ms < 60_000)) a.ring();
        await until(async () => streams() === 2 && /replayed/.test(await log()));
        expect(await mi.answer(jti)).toBeNull();
        done!();
        await until(async () => (await mi.answer(jti)) !== null);
        expect(await mi.answer(jti)).toEqual({ ok: true, detail: "read: A long one" });
        expect(mac.ran).toEqual(["A long one"]);
      } finally {
        mac.node.stop();
      }
    });

    it("is made anew at once when the computer wakes up, and nothing is done twice", { timeout: 30_000 }, async () => {
      const mac = await computer("wakes", ["wakes"], undefined, true);
      try {
        const mi = await writer("Wakes", mac, "wakes");
        // Done before the sleep, and the answer did not get out any more.
        mac.way.closed = (at) => (RESULT.test(at) ? "down" : null);
        mac.way.refused.length = 0;
        const before = await mi.say("Before the sleep");
        await until(() => mac.way.refused.length > 0);
        mac.way.line.dead = true;
        const during = await mi.say("During the sleep");
        mac.way.closed = () => null;
        mac.node.wake();
        // No alarm rang: it did not wait for anything.
        await until(async () => (await mi.answer(before)) !== null && (await mi.answer(during)) !== null);
        expect(await mi.answer(before)).toEqual({ ok: true, detail: "read: Before the sleep" });
        expect(await mi.answer(during)).toEqual({ ok: true, detail: "read: During the sleep" });
        expect(mac.ran).toEqual(["Before the sleep", "During the sleep"]);
        expect(mac.way.asked.filter((at) => at === "GET stream")).toHaveLength(2);
      } finally {
        mac.node.stop();
      }
    });

    // Node 22 forgets the signal of a request once it collects garbage (nodejs/undici#4627): woken up, or
    // after a minute of silence, the node went on reading from a connection that brought nothing more.
    it.each(["fetch does not hear of it", "garbage was collected since it was opened"])("is given up also when %s", { timeout: 30_000 }, async (why) => {
      const garbage = why.startsWith("garbage");
      const mac = await computer(garbage ? "garbage" : "deaf", [], undefined, true);
      const opened = () => mac.way.asked.filter((at) => at === "GET stream").length;
      /** A connection that is open, and what became of its signal. */
      const open = async (n: number) => {
        await until(() => opened() === n && mac.node.status().connected).catch(() => expect(`${opened()} opened`).toBe(`${n} opened`));
        await waits(mac, 60_000);
        if (garbage) await collect();
        return mac.way.line;
      };
      try {
        mac.way.deaf = !garbage;
        // The first one was opened before that.
        if (!garbage) mac.node.wake();
        const n = garbage ? 1 : 2;
        const slept = await open(n);
        mac.node.wake();
        const silent = await open(n + 1);
        await ring(mac, 60_000);
        await ring(mac, 1000);
        await open(n + 2);
        // Nor does the hub go on sending into the old ones.
        if (!garbage) expect([slept.left, silent.left, mac.way.line.left]).toEqual([true, true, false]);
      } finally {
        mac.node.stop();
      }
    });

    it("a request whose time is up ends too, and an answer that comes after all is closed", async () => {
      const up = new AbortController();
      const time = vi.spyOn(AbortSignal, "timeout").mockReturnValue(up.signal);
      try {
        let answer!: (res: Response) => void;
        const client = new HubClient({ hub: hub.url, hubId: "hub.test", name: "Late" }, await deviceKey(new NodeFiles(path.join(dir, "late"))), () => new Promise((r) => (answer = r)));
        const asked = client.call("GET", "v1/health", undefined, false);
        up.abort(new DOMException("the time is up", "TimeoutError"));
        await expect(asked).rejects.toMatchObject({ name: "TimeoutError" });
        await new Promise<void>((closed) => answer(new Response(new ReadableStream({ cancel: () => closed() }))));
      } finally {
        time.mockRestore();
      }
    });

    it("waking up it goes on soon when its network is not there yet", { timeout: 30_000 }, async () => {
      const mac = await computer("network", ["network"], undefined, true);
      const tries = () => mac.way.asked.filter((at) => at === "GET stream").length;
      try {
        mac.way.closed = () => "down";
        mac.node.wake();
        for (const ms of [1000, 2000, 4000]) await ring(mac, ms);
        await waits(mac, 8000);
        // Woken up in the middle of a long wait: tried at once, and then from the short one again.
        const before = tries();
        mac.node.wake();
        await waits(mac, 1000);
        expect(tries()).toBe(before + 1);
        // A connection that is opened over a dead one gets no answer either.
        mac.way.closed = (at) => (at === "GET stream" ? "silent" : null);
        await ring(mac, 1000);
        await ring(mac, 20_000);
        mac.way.closed = () => null;
        await ring(mac, 2000);
        await until(() => mac.node.status().connected);
      } finally {
        mac.node.stop();
      }
      // Closed, it is not woken up any more.
      const over = tries();
      mac.node.wake();
      expect(tries()).toBe(over);
    });
  });

  describe("a clock that is wrong", () => {
    const MIN = 60_000;
    const real = Date.now;
    /** Everybody's clock but the hub's, which is a process of its own. */
    const setClock = (off: number) => vi.spyOn(Date, "now").mockImplementation(() => real() + off);
    afterEach(() => void vi.restoreAllMocks());

    it("is told apart from an answer that takes long", () => {
      const at = Date.parse("2026-12-23T10:00:00Z");
      const date = new Date(at).toUTCString();
      // The hub's second is not over at once, and the answer was on its way for a while.
      for (const [before, after] of [[0, 0], [0, 999], [999, 1100], [-4000, 5000], [-9000, 900]] as const) expect(clockOff(date, at + before, at + after), `${before}`).toBe(0);
      expect(clockOff(date, at + 10 * MIN, at + 10 * MIN + 3000)).toBe(10 * MIN - 1000);
      expect(clockOff(date, at - 10 * MIN - 3000, at - 10 * MIN)).toBe(-10 * MIN);
      // Says nothing: no time, none that can be read, an answer that took very long, a clock that was set meanwhile.
      expect(clockOff(null, at, at)).toBeUndefined();
      expect(clockOff("soon", at, at)).toBeUndefined();
      expect(clockOff(date, at - 60_000, at + 60_000)).toBeUndefined();
      expect(clockOff(date, at + 10 * MIN, at)).toBeUndefined();
    });

    it("is told while it is wrong by more than a minute, and not any more once it is right", { timeout: 30_000 }, async () => {
      const mac = await computer("clock", ["clock"]);
      try {
        expect((await mac.admin.view()).clockOff).toBeUndefined();
        for (const off of [10 * MIN, -10 * MIN, 0, 55_000, -55_000, 65_000, 0]) {
          setClock(off);
          const view = await mac.admin.view();
          if (Math.abs(off) <= MIN) expect(view.clockOff, `${off}`).toBeUndefined();
          else expect(Math.abs(view.clockOff! - off), `${off}`).toBeLessThan(3000);
          expect(view.status?.connected).toBe(true);
        }
      } finally {
        mac.node.stop();
      }
    });

    it.each([10 * MIN, -10 * MIN])("is told also when the hub does not let the computer in for it, and it is back once it is right (%i)", { timeout: 30_000 }, async (off) => {
      const mac = await computer(`refused ${off > 0}`, [], undefined, true);
      /** Does this, until the node waits for so long: 60 s once it reads the stream, less before it tries again. */
      const then = async (ms: number, what: () => unknown) => {
        const waits = mac.nextAlarm(ms);
        await what();
        await waits;
      };
      const ring = () => mac.alarms.splice(0)[0]!.ring();
      try {
        setClock(off);
        // The hub was started anew: the session is over.
        (mac.node.session as unknown as { token: string | null }).token = null;
        await then(1000, () => mac.node.wake());
        const view = await mac.admin.view();
        expect(view).toMatchObject({ problem: "clock", status: { connected: false, problem: "clock" } });
        expect(Math.abs(view.clockOff! - off)).toBeLessThan(3000);
        // As long as it is wrong each try ends the same way, after a longer wait.
        for (const ms of [2000, 4000]) {
          await then(ms, ring);
          expect(mac.node.status()).toMatchObject({ connected: false, problem: "clock" });
        }
        vi.restoreAllMocks();
        // The first answer that shows it right ends the wait: no alarm rings for it.
        await then(60_000, () => mac.node.session.devices());
        expect(mac.node.status()).toMatchObject({ connected: true });
        expect(mac.node.status().problem).toBeUndefined();
        const after = await mac.admin.view();
        expect([after.clockOff, after.problem]).toEqual([undefined, undefined]);
      } finally {
        mac.node.stop();
      }
    });

    it("does not keep the screen waiting for as long as it was ahead", { timeout: 30_000 }, async () => {
      const mac = await computer("ahead", []);
      // Nothing but the screen asks the hub, and after a look that failed it leaves it alone for a moment.
      mac.node.stop();
      const admin = new CloudAdmin(mac.data, { node: () => null, restart: async () => undefined }, mac.files);
      admin.times.pause = 200;
      setClock(10 * MIN);
      expect(await admin.view()).toMatchObject({ problem: "clock", clockOff: expect.any(Number) });
      vi.restoreAllMocks();
      await until(async () => (await admin.view()).clockOff === undefined);
      expect((await admin.view()).error).toBeUndefined();
    });

    it("is not told of a hub that is out of reach: its time may be an old one", { timeout: 30_000 }, async () => {
      const mac = await computer("gone", []);
      try {
        setClock(10 * MIN);
        expect((await mac.admin.view()).clockOff).toBeDefined();
        mac.way.closed = () => "down";
        const view = await mac.admin.view();
        expect([view.problem, view.clockOff]).toEqual(["unreachable", undefined]);
      } finally {
        mac.node.stop();
      }
    });

    it("a hub that lies about the time gets a sentence on the screen and no command that is over", { timeout: 30_000 }, async () => {
      const mac = await computer("lies", ["lies"]);
      try {
        const mi = await writer("Lies", mac, "lies");
        const old = async (signed: number) => {
          const box = await boxJson("command", mi.key.kid, mac.key.kid, mac.key.enc, { project: "lies", action: "manager.message", args: { text: `signed ${signed}` } });
          return signEnvelope(mi.key.sign, mi.key.kid, newPayload("command", mac.key.kid, { box }, MIN, Date.now() + signed));
        };
        for (const ahead of [-10 * MIN, 10 * MIN]) {
          mac.way.hubAhead = ahead;
          expect(Math.sign((await mac.admin.view()).clockOff!)).toBe(-Math.sign(ahead));
          // One from the time the hub says it is: not valid by this computer's own clock.
          await mac.node.handle("command", JSON.stringify({ envelope: await old(ahead) }));
        }
        expect(mac.ran).toEqual([]);
        expect((await readFile(mac.files.log, "utf8")).match(/refused: (expired|issued in the future)/g)).toEqual(["refused: expired", "refused: issued in the future"]);
        // And one that is valid is done, whatever the hub says.
        const jti = await mi.say("Now");
        await until(async () => (await mi.answer(jti)) !== null);
        expect(mac.ran).toEqual(["Now"]);
      } finally {
        mac.node.stop();
      }
    });
  });
});
