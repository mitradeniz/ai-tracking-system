import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { deviceCode } from "@aitrack/core";
import { cloudCommand } from "../src/cloud/cli.ts";
import { deviceKey, HubClient, NodeFiles, type CommandOutcome } from "../src/cloud/node.ts";
import type { Offers } from "../src/cloud/offers.ts";
import { NotTakenError } from "../src/cloud/tasks.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { go, repo, startCounter, startHub, STUCK, until, type TestHub } from "./hub.ts";

const FAKE = path.join(repo, "packages/server/test/fixtures/fake-agent.mjs");

// Two apps with a data folder each and the real Go hub: the acceptance of ATS-40.
describe.skipIf(!go)("a task for a chat on another computer", () => {
  const PROJECT = "away-page";
  const token = "0123456789abcdef0123456789abcdef";
  let root: string;
  /** Each test has a hub and computers of its own. */
  let dir: string;
  let hub: TestHub;
  /** Between the second computer and the hub. */
  let between: Awaited<ReturnType<typeof startCounter>>;
  let one: Computer;
  let log: string;
  const open: Array<() => Promise<void> | void> = [];
  const env = { ...process.env };

  interface Computer {
    name: string;
    kid: string;
    code: string;
    data: string;
    plan: string;
    client: HubClient;
    app?: RunningServer;
    key: string;
  }
  type Asks = { ask: (to: string, project: string, action: string, args: object | undefined, life: number) => Promise<CommandOutcome | null>; offers: Offers };
  const inside = (c: Computer) => c.app!.cloud as unknown as Asks;

  /** The plan: "here" has a chat on the first computer, "there" one on the second. */
  const tasks = [
    { id: "H-1", title: "Here", agent: "here" },
    { id: "A-1", title: "There", agent: "there" },
  ];
  const computer = async (name: string, url: string, lead: "first" | "backup" = "first"): Promise<Computer> => {
    const data = path.join(dir, name);
    const files = new NodeFiles(path.join(data, "cloud"));
    const plan = path.join(dir, `${name}-plan`, "page.aitrack");
    await mkdir(files.dir, { recursive: true });
    await mkdir(path.dirname(plan), { recursive: true });
    await writeFile(files.config, JSON.stringify({ hub: url, hubId: "hub.test", name, lead }));
    const key = await deviceKey(files);
    return { name, kid: key.kid, code: await deviceCode(key.jwk), data, plan, client: new HubClient({ hub: hub.url, hubId: "hub.test", name }, key), key: "" };
  };
  const aitrack = (c: Computer, ...args: string[]) => cloudCommand([...args, "--data-dir", c.data]);
  const start = async (c: Computer) => {
    c.app = await startServer({ port: 0, dataDir: c.data, projects: [c.plan], watch: false, controlToken: token, managerDelayMs: 60_000 });
    c.key = c.app.manager.list()[0]!.key;
    await until(() => c.app!.cloud?.status().connected === true, STUCK);
  };
  const quit = async (c: Computer) => {
    const { app } = c;
    c.app = undefined;
    await app?.close();
    // A program that ends with the app is written down as ended a moment later. A real app's process is gone by the next start;
    // here the next one is in the same process, and would read the folder before that was written.
    const { runs } = (app?.runs ?? { runs: new Map() }) as unknown as { runs: Map<string, { state: string; begun?: string }> };
    const listed = async () => JSON.parse(await readFile(path.join(c.data, "runs", "active.json"), "utf8").catch(() => "[]")) as Array<{ begun?: string }>;
    await until(async () => [...runs.values()].every((r) => r.state !== "running" || r.begun === "no") && (await listed()).every((r) => r.begun), STUCK);
  };
  const view = (c: Computer, id: string) => c.app!.manager.context(c.key).board.byId.get(id)!;
  const status = (c: Computer, id: string) => view(c, id).status;
  const away = (c: Computer, id: string) => c.app!.runs.state(c.key).away?.[id];
  const auto = (c: Computer, on: boolean) => c.app!.runs.saveProject(c.key, { autoDispatch: on, maxConcurrent: 5 });
  const chat = (c: Computer, id: string, runner: object = {}) => c.app!.runs.saveChat(c.key, id, { provider: "codex", binary: FAKE, access: "edit", workdir: path.dirname(c.plan), ...runner });
  /** Which chats' programs were started for a task, by the folder they work in: one line each, whatever came of it. */
  const began = async (id: string) =>
    (await readFile(log, "utf8").catch(() => ""))
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { stdin: string; cwd: string })
      .filter((l) => l.stdin.includes(`TASK ${id} —`))
      .map((l) => path.basename(l.cwd).replace("-plan", ""));
  const hurry = (c: Computer) => Object.assign(inside(c).offers.times, { again: 300, most: 1000, there: 100 });
  const leads = (c: Computer) => until(() => c.app!.runs.lead(c.key).here, STUCK);

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "aitrack-away-"));
  });
  afterEach(async () => {
    if (between) Object.assign(between.state, { change: undefined, lose: undefined, hold: undefined, mode: "pass" });
    for (const close of open.splice(0).reverse()) await close();
    for (const k of ["FAKE_LOG", "FAKE_SCENARIO", "FAKE_WAIT"]) if (env[k] === undefined) delete process.env[k];
  });
  afterAll(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  /** The first computer, which manages, and a second one that it trusts, both with this plan and nothing done yet. */
  const both = async (name: string, plan: object[] = tasks, lead: "first" | "backup" = "backup", chats = ["here", "there"]) => {
    const project = PROJECT;
    dir = path.join(root, name);
    await mkdir(dir);
    log = path.join(dir, "began.log");
    process.env.FAKE_LOG = log;
    hub = await startHub(dir);
    open.push(() => hub.stop());
    between = await startCounter(hub.url);
    open.push(() => between.stop());
    one = await computer("Studio", hub.url);
    await one.client.register(hub.setupCode, "node");
    const two = await computer(name, between.url, lead);
    const text = JSON.stringify({ format: "aitrack", version: 1, project: { id: project, name }, agents: chats.map((id) => ({ id, name: id })), tasks: plan });
    for (const c of [one, two]) await writeFile(c.plan, text);
    await two.client.register(undefined, "node");
    await aitrack(one, "approve", two.code, "--computer");
    await aitrack(two, "trust", one.code, "--computer");
    open.push(() => quit(one), () => quit(two));
    return { two, project };
  };
  /** Both on, the first one manages, nothing goes out by itself yet. */
  const on = async (two: Computer) => {
    await start(one);
    await leads(one);
    await start(two);
    await until(() => two.app!.runs.lead(two.key).name === "Studio", STUCK);
    for (const c of [one, two]) hurry(c);
  };

  it("begins it there, and its report comes to the board here; each task runs once", { timeout: 60_000 }, async () => {
    const { two } = await both("Mini", [...tasks, { id: "A-2", title: "Then", agent: "there", dependsOn: ["A-1", "H-1"] }]);
    await on(two);
    await chat(one, "here");
    await chat(two, "there", { access: "readonly" });
    await auto(two, true);
    await auto(one, true);
    await until(() => ["H-1", "A-1", "A-2"].every((id) => status(one, id) === "done"), 30_000);
    expect([view(one, "H-1").runtime.computer, view(one, "A-1").runtime.computer, view(one, "A-2").runtime.computer]).toEqual([undefined, two.kid, two.kid]);
    expect([await began("H-1"), await began("A-1")]).toEqual([expect.arrayContaining(["Studio"]), ["Mini"]]);
    expect((await began("A-2")).filter((x) => x === "Studio")).toEqual([]);
    // It ran as it is set there, and with that computer's own plan.
    const line = (await readFile(log, "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l) as { args: string[]; cwd: string; stdin: string }).find((l) => l.cwd.endsWith("Mini-plan"))!;
    expect(line.args.join(" ")).toContain("read-only");
    await until(() => two.app!.manager.context(two.key).board.counts.done === 3, 15_000);
    expect(away(one, "A-1")).toBeUndefined();
    expect(JSON.parse(await readFile(path.join(one.data, "cloud", "sent.json"), "utf8"))).toEqual({});
  });

  /** What the second computer answers when the first one asks it by hand. */
  const ask = async (two: Computer, project: string, task = "A-1", chatId = "there", more: object = {}) => {
    const r = await inside(one).ask(two.kid, project, "task.take", { task, chat: chatId, ...more }, 20_000);
    return r && { ok: r.ok, code: r.code, ...(r.detail.startsWith("{") ? (JSON.parse(r.detail) as object) : { detail: r.detail }) };
  };

  it("the computer that gets it decides, by what the person set there", { timeout: 90_000 }, async () => {
    const { two, project } = await both("Decides", [
      { id: "A-1", title: "There", agent: "there" },
      { id: "A-2", title: "There too", agent: "there" },
      { id: "A-3", title: "With a sign-in", agent: "there", tags: ["needs-sign-in"] },
      { id: "A-4", title: "Later", agent: "there", dependsOn: ["A-1"] },
      { id: "B-1", title: "Another chat", agent: "here" },
    ]);
    await on(two);
    const no = (why: string) => ({ ok: false, code: "busy", why });
    expect(await ask(two, project)).toEqual(no("setup"));
    await chat(two, "there", { access: "full" });
    expect(await ask(two, project)).toEqual(no("auto"));
    await auto(two, true);
    // Not over the limit of that computer, and nothing in the command changes the limit, the chat or what it is told.
    await aitrack(two, "access", "edit");
    expect(await ask(two, project)).toEqual(no("access"));
    for (const more of [{ access: "full" }, { limit: "full" }, { workdir: "/" }, { text: "Do something else" }, { runner: { access: "full" } }]) expect(await ask(two, project, "A-1", "there", more), JSON.stringify(more)).toMatchObject({ ok: false, code: "invalid" });
    expect(two.app!.runs.store.chat(two.key, "there").access).toBe("full");
    // Limits that cannot be read are the strictest ones.
    const file = path.join(two.data, "cloud", "computer.json");
    const set = await readFile(file, "utf8");
    expect(JSON.parse(set)).toEqual({ access: "edit", main: false });
    await chat(two, "there", { access: "edit" });
    for (const bad of ["{", "null", '{"access":"admin"}', '{"access":"full","main":"yes"}']) {
      await writeFile(file, bad);
      expect(await ask(two, project), bad).toEqual(no("access"));
    }
    await writeFile(file, set);
    // Only the person's main computer takes a task that needs their sign-ins.
    expect(await ask(two, project, "A-3")).toEqual(no("main"));
    await expect(two.app!.runs.start(two.key, "A-3")).rejects.toThrow(/main computer/);
    // Not ready, unknown, or a chat it is not for.
    expect(await ask(two, project, "A-4")).toEqual(no("apart"));
    expect(await ask(two, project, "Z-9")).toEqual(no("apart"));
    expect(await ask(two, project, "A-1", "here")).toMatchObject({ ok: false, code: "busy" });
    const inner = two.app!.runs as unknown as { limits: Map<string, object> };
    const until1 = Date.now() + 3_600_000;
    inner.limits.set(`codex|${FAKE}`, { id: `codex|${FAKE}`, until: until1 });
    expect(await ask(two, project)).toEqual({ ...no("limit"), until: new Date(until1).toISOString() });
    inner.limits.clear();
    expect(await began("A-1")).toEqual([]);
    // The person at that computer wants it later.
    await two.app!.runs.store.setLater(two.key, "A-1", { at: new Date(Date.now() + 3_600_000).toISOString(), by: "person" });
    expect(await ask(two, project)).toEqual(no("busy"));
    await two.app!.runs.store.setLater(two.key, "A-1", null);
    // Within all of that it begins, once, however often it is asked; and a chat at work takes no second one.
    process.env.FAKE_SCENARIO = "sleep";
    const yes = await ask(two, project);
    expect(yes).toEqual({ ok: true, code: undefined, event: expect.any(String) });
    expect(await ask(two, project)).toEqual(yes);
    expect(await ask(two, project, "A-2")).toEqual(no("busy"));
    await chat(two, "here");
    // A chat that is free, for a task that is not for it.
    expect(await ask(two, project, "A-2", "here")).toEqual(no("apart"));
    await two.app!.runs.saveProject(two.key, { maxConcurrent: 1 });
    expect(await ask(two, project, "B-1", "here")).toEqual(no("full"));
    await until(async () => (await began("A-1")).length > 0);
    expect(await began("A-1")).toEqual(["Decides"]);
    // The main computer takes the marked one.
    await two.app!.runs.stopAll(two.key);
    await auto(two, true);
    await until(() => two.app!.runs.state(two.key).runs.every((r) => r.state !== "running"));
    await aitrack(two, "main", "yes");
    await two.app!.manager.addEvent(two.key, { type: "reopened", task: "A-1" }, "ui");
    await two.app!.manager.addEvent(two.key, { type: "done", task: "A-1" }, "ui");
    expect(await ask(two, project, "A-3")).toMatchObject({ ok: true });
  });

  it("no command but one of the computer that manages the project begins anything", { timeout: 60_000 }, async () => {
    const { two, project } = await both("Who");
    await on(two);
    await chat(two, "there");
    await auto(two, true);
    const args = { task: "A-1", chat: "there" };
    // A phone that may give tasks, and a third computer of the person, which does not manage the project.
    const phone = await hub.phone("Pocket");
    await phone.client.register(undefined, "app");
    await aitrack(two, "approve", phone.code);
    await two.app!.cloud!.publishAll();
    const third = await computer("Third", hub.url);
    await third.client.register(undefined, "node");
    await aitrack(two, "approve", third.code, "--computer");
    const to = { kid: two.kid, enc: (await deviceKey(new NodeFiles(path.join(two.data, "cloud")))).enc };
    const spy = two.app!.runs;
    const logged = async () => (await readFile(path.join(two.data, "cloud", "commands.jsonl"), "utf8").catch(() => "")).split("\n").filter((l) => l.includes("task.take"));
    await phone.client.command(to, project, "task.take", args);
    await third.client.command(to, project, "task.take", args);
    await until(async () => (await logged()).length >= 2, 15_000);
    expect((await logged()).map((l) => JSON.parse(l) as object)).toEqual([
      expect.objectContaining({ from: phone.key.kid, ok: false, code: "refused", detail: "only another computer of the person sends a task here" }),
      expect.objectContaining({ from: third.kid, ok: false, code: "elsewhere" }),
    ]);
    // One of the person's computers, while it does not manage the project: the second one asks the first.
    await chat(one, "there");
    await auto(one, true);
    const r = await (two.app!.cloud as unknown as Asks).ask(one.kid, project, "task.take", args, 20_000);
    expect(r).toMatchObject({ ok: false, code: "elsewhere" });
    // To one that is not trusted (any more) nothing goes, and the sender is told so: the task is free at once.
    await expect(inside(one).ask("d_takenOut", project, "task.take", args, 20_000)).rejects.toThrow(/not trusted here/);
    expect(spy.state(two.key).runs).toEqual([]);
  });

  it("waits for a computer that is off, says so, and goes there when it is on", { timeout: 90_000 }, async () => {
    const { two } = await both("Off");
    await on(two);
    await chat(one, "here");
    await chat(two, "there");
    await auto(two, true);
    await quit(two);
    await auto(one, true);
    await until(() => away(one, "A-1")?.[0]?.why === "off", 20_000);
    expect(away(one, "A-1")).toEqual([{ computer: two.kid, why: "off" }]);
    expect(one.app!.runs.state(one.key).computers).toContainEqual(expect.objectContaining({ id: two.kid, name: "Off" }));
    expect(status(one, "A-1")).toBe("ready");
    await start(two);
    await until(() => status(one, "A-1") === "done", 40_000);
    expect(await began("A-1")).toEqual(["Off"]);
    expect(away(one, "A-1")).toBeUndefined();
  });

  it("runs once when the answer is lost, and when the managing computer closes and opens meanwhile", { timeout: 120_000 }, async () => {
    const { two } = await both("Lost");
    await on(two);
    process.env.FAKE_SCENARIO = "sleep";
    await chat(one, "here");
    await chat(two, "there");
    await auto(two, true);
    Object.assign(inside(one).offers.times, { answer: 500 });
    // The first computer hears neither the answer nor the news: only what it wrote down before tells it.
    const deaf = one.app!.cloud as unknown as { handle: () => Promise<void>; answered: () => Promise<void>; takeAll: () => Promise<void> };
    await auto(one, true);
    await until(() => one.app!.manager.sentTo(one.key, "A-1") !== undefined || status(one, "A-1") !== "ready", 20_000);
    deaf.answered = deaf.takeAll = async () => undefined;
    await until(async () => (await began("A-1")).length > 0, 20_000);
    await quit(one);
    await start(one);
    await leads(one);
    await one.app!.runs.autoDispatch(one.key);
    await until(() => view(one, "A-1").runtime.computer === two.kid, 40_000);
    await one.app!.runs.autoDispatch(one.key);
    expect(one.app!.manager.sentTo(one.key, "A-1")).toBeUndefined();
    expect(await began("A-1")).toEqual(["Lost"]);
  });

  it("goes to nobody else when the other computer closes before anybody knows whether it began", { timeout: 120_000 }, async () => {
    const { two, project } = await both("Gone");
    await on(two);
    await chat(one, "here");
    await chat(two, "there");
    Object.assign(inside(one).offers.times, { answer: 500, there: 60_000 });
    await auto(one, true);
    await until(() => away(one, "A-1")?.[0]?.why === "auto", 20_000);
    // What it does no longer reaches the hub, and then it closes.
    between.state.lose = (at) => at === `POST /v1/projects/${project}/events` || at.endsWith("/result");
    await auto(two, true);
    await until(() => view(two, "A-1").runtime.history.some((e) => e.type === "dispatched"), 20_000);
    const closing = quit(two);
    await until(() => away(one, "A-1")?.[0]?.why === "asked", 10_000);
    await closing;
    // The chat can work here now, and the managing computer starts anew: the task still goes to nobody.
    await chat(one, "there");
    for (let i = 0; i < 2; i++) {
      await one.app!.runs.autoDispatch(one.key);
      expect(status(one, "A-1")).toBe("ready");
      expect(away(one, "A-1")).toEqual([{ computer: two.kid, why: "asked" }]);
      await expect(one.app!.runs.start(one.key, "A-1", "there")).rejects.toThrow(/was sent to another computer \(Gone\)/);
      if (i) break;
      await quit(one);
      await start(one);
      await leads(one);
    }
    hurry(one);
    const { sent } = inside(one).offers as unknown as { sent: Record<string, Record<string, { until: number }>> };
    expect(sent[project]!["A-1"]!.until).toBeGreaterThan(Date.now());
    expect(await began("A-1")).toEqual([]);
    // It is on again: its answer comes now (it did not begin), or it is asked once more. Then one of the two does it, once.
    between.state.lose = undefined;
    await start(two);
    const left = sent[project]?.["A-1"];
    if (left) left.until = 0;
    await until(() => status(one, "A-1") === "done", 40_000);
    expect(await began("A-1")).toHaveLength(1);
  });

  it("does not begin when the hub cannot be told, and the task is free again", { timeout: 90_000 }, async () => {
    const { two, project } = await both("Told");
    await on(two);
    await chat(two, "there");
    await auto(two, true);
    const events = `POST /v1/projects/${project}/events`;
    // The hub never got it, or got it and its answer was lost.
    for (const fault of [{ lose: (at: string) => at === events }, { change: (at: string, json: Record<string, unknown>) => (at === events ? undefined : json) }]) {
      Object.assign(between.state, fault);
      expect(await ask(two, project)).toEqual({ ok: false, code: "busy", why: "failed" });
      expect(await began("A-1")).toEqual([]);
      expect(status(two, "A-1")).toBe("ready");
      between.state.change = between.state.lose = undefined;
      await two.app!.cloud!.pushAll();
    }
    await auto(one, true);
    await until(() => status(one, "A-1") === "done", 40_000);
    expect(await began("A-1")).toEqual(["Told"]);
  });

  it("one that waited goes on where it began, when what it waited for is done here", { timeout: 60_000 }, async () => {
    const { two } = await both("Waits");
    await on(two);
    Object.assign(process.env, { FAKE_SCENARIO: "wait", FAKE_WAIT: "H-1" });
    await chat(two, "there");
    await auto(two, true);
    await auto(one, true);
    await until(() => status(one, "A-1") === "blocked", 20_000);
    process.env.FAKE_SCENARIO = "done";
    // Its chat is set up here too by now: it stays where it is all the same.
    await chat(one, "there");
    // It is offered too, and for that moment nobody marks it.
    await until(() => one.app!.manager.addEvent(one.key, { type: "done", task: "H-1" }, "ui").then(() => true, () => false), 10_000);
    await until(() => status(one, "A-1") === "done", 20_000);
    expect(view(one, "A-1").runtime.computer).toBe(two.kid);
    expect(new Set(await began("A-1"))).toEqual(new Set(["Waits"]));
  });

  it("does not begin when another computer manages the project by the time it is told", { timeout: 60_000 }, async () => {
    const { two, project } = await both("Moved");
    await on(two);
    await chat(two, "there");
    await auto(two, true);
    let told = false;
    between.state.change = (at, json) => {
      if (at === `POST /v1/projects/${project}/events`) told = true;
      return told && at === `GET /v1/projects/${project}/leases/lead` ? { ...json, holder: "d_another" } : json;
    };
    expect(await ask(two, project)).toEqual({ ok: false, code: "busy", why: "failed" });
    expect(told).toBe(true);
    expect(await began("A-1")).toEqual([]);
  });

  it("who takes over reads what the others began before it gives anything out", { timeout: 90_000 }, async () => {
    const { two } = await both("Heir", tasks, "first");
    await on(two);
    process.env.FAKE_SCENARIO = "sleep";
    for (const c of [one, two]) await chat(c, "there");
    await auto(two, true);
    // The hub's word that something is new does not get there.
    const deaf = two.app!.cloud as unknown as { handle: () => Promise<void> };
    deaf.handle = async () => undefined;
    await one.app!.runs.start(one.key, "A-1", "there");
    await until(async () => (await began("A-1")).length > 0, 20_000);
    await one.app!.cloud!.pushAll();
    await quit(one);
    await until(() => two.app!.runs.lead(two.key).here, 50_000);
    expect(view(two, "A-1").runtime.computer).toBe(one.kid);
    await two.app!.runs.autoDispatch(two.key);
    expect(await began("A-1")).toEqual(["Studio"]);
  });

  it("the limit and the main computer are set without losing the connection or the lead, and count at once", { timeout: 60_000 }, async () => {
    const { two } = await both("Settings", [{ id: "S-1", title: "In the store", agent: "here", tags: ["needs-sign-in"] }], "first");
    await on(two);
    await chat(one, "here");
    await auto(one, true);
    await one.app!.runs.autoDispatch(one.key);
    expect(status(one, "S-1")).toBe("ready");
    const node = one.app!.cloud;
    const set = async (body: object) => {
      const r = await fetch(`${one.app!.url}/api/cloud/settings`, { method: "POST", headers: { "content-type": "application/json", "x-aitrack-token": token }, body: JSON.stringify(body) });
      expect(one.app!.cloud).toBe(node);
      expect(one.app!.runs.lead(one.key).here).toBe(true);
      return { ...((await r.json()) as { access?: string; main?: boolean }), code: r.status };
    };
    expect(await set({ access: "edit" })).toMatchObject({ code: 200, access: "edit", main: false });
    expect(await set({ access: "admin" })).toMatchObject({ code: 400 });
    // Nothing else is about to look for work: it goes because of the setting.
    await new Promise((done) => setTimeout(done, 3000));
    expect(status(one, "S-1")).toBe("ready");
    expect(await set({ main: true })).toMatchObject({ code: 200, access: "edit", main: true });
    // At once, not at the next look some seconds later.
    await until(() => status(one, "S-1") !== "ready", 2_500);
    await until(() => status(one, "S-1") === "done", 15_000);
    expect(await began("S-1")).toEqual(["Studio"]);
  });

  it("the person takes back a task that nobody answered for", { timeout: 90_000 }, async () => {
    const { two } = await both("Back");
    await on(two);
    await chat(two, "there");
    await auto(two, true);
    // It is on, and never gets to the command.
    await chat(one, "here");
    const node = two.app!.cloud as unknown as { takeTask: () => Promise<string> };
    node.takeTask = () => new Promise(() => undefined);
    Object.assign(inside(one).offers.times, { answer: 500 });
    await auto(one, true);
    await until(() => away(one, "A-1")?.[0]?.why === "asked", 20_000);
    await chat(one, "there");
    await one.app!.runs.autoDispatch(one.key);
    await expect(one.app!.runs.start(one.key, "A-1")).rejects.toThrow(/take the task back first/);
    expect(await began("A-1")).toEqual([]);
    await one.app!.manager.addEvent(one.key, { type: "reopened", task: "A-1" }, "ui");
    await until(() => status(one, "A-1") === "done", 20_000);
    expect(await began("A-1")).toEqual(["Studio"]);
  });

  it("the waiting work of an account at its limit goes to another computer; without that, nothing does", { timeout: 90_000 }, async () => {
    const { two } = await both("Limit", [{ id: "A-1", title: "Both could", agent: "there" }]);
    await on(two);
    for (const c of [one, two]) await chat(c, "there");
    await auto(two, true);
    const inner = one.app!.runs as unknown as { limits: Map<string, object> };
    inner.limits.set(`codex|${FAKE}`, { id: `codex|${FAKE}`, cli: "Codex", until: Date.now() + 3_600_000, known: true, basis: "message", message: "" });
    await auto(one, true);
    await until(() => status(one, "A-1") === "done", 30_000);
    expect(await began("A-1")).toEqual(["Limit"]);
  });

  it("a task that the other computer does not take goes to a chat here that became free meanwhile", { timeout: 180_000 }, async () => {
    const { two } = await both("No", [{ id: "A-1", title: "Both could", agent: "there" }]);
    await on(two);
    for (const c of [one, two]) await chat(c, "there");
    await auto(two, true);
    let no: ((e: Error) => void) | undefined;
    (two.app!.cloud as unknown as { takeTask: () => Promise<string> }).takeTask = () => new Promise((_, reject) => (no = reject));
    // The chat here waits for its limit, so the other computer is asked. Before that one answers, the limit is over.
    const { limits, autoTimers } = one.app!.runs as unknown as { limits: Map<string, object>; autoTimers: Map<string, unknown> };
    limits.set(`codex|${FAKE}`, { id: `codex|${FAKE}`, cli: "Codex", until: Date.now() + 3_600_000, known: true, basis: "message", message: "" });
    await auto(one, true);
    await until(() => no !== undefined && away(one, "A-1")?.[0]?.why === "asked", STUCK);
    // Nor is a look at the tasks still to come from before.
    await until(() => !autoTimers.size, STUCK);
    limits.clear();
    // It may have begun there: nobody here takes it.
    expect(await one.app!.runs.autoDispatch(one.key)).toEqual([]);
    no!(new NotTakenError("busy"));
    // Nothing else happens in the project that would make the chat here look again.
    await until(() => status(one, "A-1") === "done", STUCK);
    expect(await began("A-1")).toEqual(["Studio"]);
  });

  it("a computer that gets the project before its own connection is back reads first what the others did", { timeout: 180_000 }, async () => {
    const { two } = await both("Late", tasks, "first");
    await on(two);
    process.env.FAKE_SCENARIO = "sleep";
    for (const c of [one, two]) await chat(c, "there");
    await auto(two, true);
    // Its connection breaks and does not come back at once; all else it asks the hub gets there.
    between.state.lose = (at) => at.endsWith("/stream");
    between.cut();
    const node = two.app!.cloud as unknown as { leadTick(): Promise<void>; lead: { holds(project: string): boolean } };
    await until(() => !two.app!.cloud!.status().connected, STUCK);
    await one.app!.runs.start(one.key, "A-1", "there");
    await until(async () => (await began("A-1")).length > 0, STUCK);
    await one.app!.cloud!.pushAll();
    await quit(one);
    await until(async () => (await node.leadTick(), node.lead.holds(PROJECT)), STUCK, 200);
    // The hub gave it the project. By what it knows the task is still free.
    expect([two.app!.cloud!.status().connected, status(two, "A-1"), two.app!.runs.lead(two.key)]).toEqual([false, "ready", { here: false, waiting: true }]);
    expect(await two.app!.runs.autoDispatch(two.key)).toEqual([]);
    between.state.lose = undefined;
    await until(() => two.app!.runs.lead(two.key).here, STUCK);
    expect(view(two, "A-1").runtime.computer).toBe(one.kid);
    await two.app!.runs.autoDispatch(two.key);
    expect(await began("A-1")).toEqual(["Studio"]);
  });

  /** The second computer manages, with the first one there to take over. Its connection can be broken ("between"). */
  const managedBySecond = async (name: string, plan: object[], chats?: string[]) => {
    const { two } = await both(name, plan, "first", chats);
    await start(two);
    await leads(two);
    await start(one);
    await until(() => one.app!.runs.lead(one.key).name === name, STUCK);
    // With its next look at the lease it knows that another one would take the project.
    const node = two.app!.cloud as unknown as { leadTick(): Promise<void>; lead: { rivals: Map<string, number>; holds(project: string): boolean } };
    await until(async () => (await node.leadTick(), node.lead.rivals.has(PROJECT)), STUCK, 200);
    for (const c of [one, two]) await chat(c, "there");
    return { two, node };
  };

  // As it was seen on two real computers: the connection of the one that manages is lost, and a moment later it has a task to give out.
  for (const [how, mode] of [["breaks", "down"], ["is dead without a word", "silent"]] as const)
    it(`a task begins once when the connection ${how} before it begins, and another computer takes over`, { timeout: 240_000 }, async () => {
      const { two } = await managedBySecond(`Cut-${mode}`, [{ id: "A-1", title: "Both could", agent: "there" }]);
      process.env.FAKE_SCENARIO = "sleep";
      await auto(one, true);
      between.state.mode = mode;
      if (mode === "down") between.cut();
      expect(two.app!.runs.lead(two.key).here).toBe(true);
      await auto(two, true);
      await two.app!.runs.autoDispatch(two.key);
      await until(async () => (await began("A-1")).includes("Studio"), STUCK);
      expect(await began("A-1")).toEqual(["Studio"]);
      // The connection is back: it is known here where the task is, and nothing begins again.
      between.state.mode = "pass";
      between.cut();
      await until(() => view(two, "A-1").runtime.computer === one.kid, STUCK);
      await two.app!.runs.autoDispatch(two.key);
      await until(() => view(one, "A-1").runtime.computer === undefined && two.app!.cloud!.status().connected, STUCK);
      expect([status(one, "A-1"), await began("A-1")]).toEqual([expect.stringMatching(/dispatched|started|progress/), ["Studio"]]);
    });

  it("without the hub what runs goes on, a new task waits and says why, the person can start one, and the rest goes on by itself", { timeout: 240_000 }, async () => {
    const { two, node } = await managedBySecond("Waiting", [
      { id: "H-1", title: "At work", agent: "here" },
      { id: "A-1", title: "Next", agent: "there" },
      { id: "B-1", title: "By hand", agent: "hand" },
    ], ["here", "there", "hand"]);
    // The other one is off, so that it does not take the project over.
    await quit(one);
    const hold = path.join(dir, "finish");
    Object.assign(process.env, { FAKE_UNTIL: hold });
    open.push(() => void delete process.env.FAKE_UNTIL);
    await chat(two, "here");
    await two.app!.runs.saveChat(two.key, "there", { provider: "manual" });
    await auto(two, true);
    await until(async () => (await began("H-1")).length === 1, STUCK);
    between.state.mode = "down";
    between.cut();
    await until(() => !two.app!.cloud!.status().connected && two.app!.cloud!.status().error !== undefined, STUCK);
    await chat(two, "there");
    await two.app!.runs.autoDispatch(two.key);
    await until(() => away(two, "A-1") !== undefined, STUCK);
    expect(away(two, "A-1")).toEqual([{ why: "hub" }]);
    expect([status(two, "A-1"), view(two, "A-1").runtime.history, two.app!.runs.state(two.key).errors]).toEqual(["ready", [], {}]);
    // The same once the time of its lease is over, and for the manager; not for what the person starts.
    (node.lead as unknown as { held: Map<string, unknown> }).held.clear();
    await node.leadTick();
    expect(two.app!.runs.lead(two.key)).toMatchObject({ here: false, waiting: true });
    expect(away(two, "A-1")).toEqual([{ why: "hub" }]);
    await expect(two.app!.runs.start(two.key, "A-1", undefined, { auto: true })).rejects.toThrow(/^The hub cannot be reached, so A-1 waits/);
    await chat(two, "hand");
    await two.app!.runs.start(two.key, "B-1", undefined, { person: "strong" });
    await until(async () => (await began("B-1")).length === 1, STUCK);
    expect([await began("A-1"), two.app!.runs.state(two.key).runs.filter((r) => r.state === "running").map((r) => r.task).sort()]).toEqual([[], ["B-1", "H-1"]]);
    // Nobody does anything here: the connection comes back.
    between.state.mode = "pass";
    await until(async () => (await began("A-1")).length === 1, STUCK);
    expect(away(two, "A-1")).toBeUndefined();
    await writeFile(hold, "");
    await until(() => ["H-1", "A-1", "B-1"].every((id) => status(two, id) === "done"), STUCK);
    for (const id of ["H-1", "A-1", "B-1"]) expect(await began(id), id).toEqual(["Waiting"]);
  });

  /** The second computer has the project and manages it; the first one is trusted there. */
  const managed = async (name: string, chats = ["there"]) => {
    const { two } = await both(name, chats.map((agent, i) => ({ id: `A-${i + 1}`, title: "Both could", agent })), "first", chats);
    await start(two);
    await leads(two);
    for (const id of chats) await chat(two, id);
    return two;
  };

  it("another computer opens the project for the first time, and the one that manages it closes before it heard of that: a task begins once", { timeout: 240_000 }, async () => {
    const two = await managed("Unheard");
    // It hears of the other one only when it renews its lease: here not at all before it closes.
    const { lead } = two.app!.cloud as unknown as { lead: { rivals: Map<string, number>; sawRival: () => Promise<void> } };
    lead.sawRival = async () => undefined;
    lead.rivals.clear();
    await start(one);
    await until(() => one.app!.runs.lead(one.key).name === "Unheard", STUCK);
    await chat(one, "there");
    // And what it tells the hub is still on its way then.
    let sent = 0;
    let over = () => undefined as void;
    const gate = new Promise<void>((done) => (over = done));
    between.state.hold = (at) => (at.startsWith("POST") && at.endsWith("/events") ? ((sent += 1), gate) : undefined);
    open.push(() => ((between.state.hold = undefined), over()));
    await auto(two, true);
    await until(() => sent > 0, STUCK);
    await new Promise((r) => setTimeout(r, 1500));
    await quit(two);
    await auto(one, true);
    await until(async () => (await began("A-1")).includes("Studio"), STUCK);
    expect(await began("A-1")).toEqual(["Studio"]);
  });

  // Nobody is known to want the project: then the hub is told when it can be, and nothing waits for it for long.
  for (const [how, mode] of [["is lost", "lose"], ["is never answered", "hold"]] as const)
    it(`a task begins all the same when what the hub is told ${how}, while no other computer has wanted the project`, { timeout: 180_000 }, async () => {
      const two = await managed(`Told-${mode}`, ["a", "b", "c"]);
      let sent = 0;
      let over = () => undefined as void;
      const gate = new Promise<void>((done) => (over = done));
      open.push(() => ((between.state.hold = undefined), over()));
      const events = (at: string) => at.startsWith("POST") && at.endsWith("/events") && Boolean((sent += 1));
      if (mode === "lose") between.state.lose = events;
      else between.state.hold = (at) => (events(at) ? gate : undefined);
      const from = Date.now();
      await auto(two, true);
      const all = async () => (await Promise.all(["A-1", "A-2", "A-3"].map(began))).flat();
      await until(async () => (await all()).length === 3, STUCK);
      expect(sent).toBeGreaterThan(0);
      // Not so long for each: once a request is over without an answer (twenty seconds), the others begin at once.
      expect(Date.now() - from).toBeLessThan(28_000);
      expect([await all(), away(two, "A-1"), two.app!.runs.state(two.key).errors]).toEqual([Array(3).fill(`Told-${mode}`), undefined, {}]);
    });

  it("a task waits when the hub cannot be told and it is heard in that moment that another computer wants the project", { timeout: 180_000 }, async () => {
    const two = await managed("Heard");
    const { lead } = two.app!.cloud as unknown as { lead: { sawRival: (project: string) => Promise<void> } };
    let sent = 0;
    between.state.lose = (at) => {
      if (!at.startsWith("POST") || !at.endsWith("/events")) return false;
      if ((sent += 1) === 1) void lead.sawRival(PROJECT);
      return true;
    };
    await auto(two, true);
    await until(() => sent > 0 && away(two, "A-1") !== undefined, STUCK);
    expect([away(two, "A-1"), status(two, "A-1"), await began("A-1")]).toEqual([[{ why: "hub" }], "ready", []]);
    between.state.lose = undefined;
    await until(async () => (await began("A-1")).length > 0, STUCK);
    expect(await began("A-1")).toEqual(["Heard"]);
  });

  it("without another trusted computer, or with a project that stays off the hub, nothing is told first and nothing waits", { timeout: 240_000 }, async () => {
    const two = await managed("Own");
    const tells = () => two.app!.cloud!.tellsFirst(two.key);
    expect(tells()).toEqual({ tell: expect.any(Function) });
    // The person keeps the project off the hub.
    await quit(two);
    const policy = path.join(two.data, "cloud", "policy.json");
    await writeFile(policy, JSON.stringify({ projects: ["another-project"] }));
    await start(two);
    await leads(two);
    expect(tells()).toBeUndefined();
    await quit(two);
    await rm(policy);
    // The only computer the person has.
    await aitrack(two, "untrust", one.kid);
    await start(two);
    await leads(two);
    expect(tells()).toBeUndefined();
    let sent = 0;
    between.state.lose = (at) => at.startsWith("POST") && at.endsWith("/events") && Boolean((sent += 1));
    between.state.mode = "down";
    between.cut();
    await until(() => !two.app!.cloud!.status().connected, STUCK);
    expect(tells()).toBeUndefined();
    await auto(two, true);
    await until(() => status(two, "A-1") === "done", STUCK);
    expect(await began("A-1")).toEqual(["Own"]);
  });

  it("without the hub a task begins as ever where no other computer could take the project over", { timeout: 180_000 }, async () => {
    const { two } = await both("Alone", [1, 2].map((n) => ({ id: `A-${n}`, title: "Mine", agent: "there" })), "first");
    // The other computer is trusted, and never had this project.
    await start(two);
    await leads(two);
    await chat(two, "there");
    between.state.mode = "down";
    between.cut();
    await until(() => !two.app!.cloud!.status().connected, STUCK);
    await auto(two, true);
    await until(() => ["A-1", "A-2"].every((id) => status(two, id) === "done"), STUCK);
    expect([await began("A-1"), await began("A-2"), away(two, "A-1")]).toEqual([["Alone"], ["Alone"], undefined]);
    // One that had it, and is not trusted any more, takes nothing over either.
    const node = two.app!.cloud as unknown as { lead: { rivals: Map<string, number> } };
    node.lead.rivals.set(PROJECT, Date.now() - 48 * 3_600_000);
    expect(two.app!.cloud!.tellsFirst(two.key)).toBe("wait");
    await aitrack(two, "untrust", one.kid);
    await two.app!.cloud!.trust.load();
    expect(two.app!.cloud!.tellsFirst(two.key)).toBeUndefined();
  });

  it("many tasks, two computers that both could do them, and connections that break: each runs once", { timeout: 300_000 }, async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `M-${i + 1}`);
    // Every third task is for a chat that only the second computer has: so some go there in every run, whoever is faster.
    const plan = ids.map((id, i) => ({ id, title: id, ...(i % 3 === 2 ? { agent: "away" } : { agent: ["here", "there"][i % 3], alsoAgents: ["here", "there"] }) }));
    const { two } = await both("Many", plan, "backup", ["here", "there", "away"]);
    await on(two);
    for (const c of [one, two]) for (const id of ["here", "there"]) await chat(c, id);
    await chat(two, "away");
    await auto(two, true);
    await one.app!.runs.saveProject(one.key, { autoDispatch: true, maxConcurrent: 1 });
    // What breaks goes by what is asked, not by the clock: between two breaks a slow computer gets as far as a fast one. And it
    // breaks so many times, before the first computer is restarted and again after it: then all comes to an end, however slow.
    const n = { asked: 0, results: 0, events: 0, cut: 0, lost: 0, spoiled: 0 };
    let [cuts, faults] = [3, 8];
    let spoil = "";
    between.state.lose = (at) => {
      if ((n.asked += 1) % 20 === 0 && cuts > 0) setImmediate(() => (between.cut(), (n.cut += 1), (cuts -= 1)));
      const hit = at.endsWith("/result") ? (n.results += 1) % 3 === 1 : at.endsWith("/events") && (n.events += 1) % 10 === 1;
      if (!hit || faults <= 0) return false;
      faults -= 1;
      // In turn: it does not get there at all, or it does, and the computer does not hear of it.
      if (faults % 2) return Boolean((n.lost += 1));
      spoil = at;
      return false;
    };
    between.state.change = (at, json) => {
      if (at !== spoil) return json;
      spoil = "";
      n.spoiled += 1;
      return undefined;
    };
    /** The first computer looks every ten seconds what it can send. Here all the time: that wait is not what this is about. */
    const once = (check: () => boolean) => until(() => (one.app!.cloud!.offer(one.key), check()), STUCK, 300);
    try {
      await once(() => ids.filter((id) => status(one, id) === "done").length >= 4);
      await quit(one);
      [cuts, faults] = [3, 8];
      await start(one);
      hurry(one);
      // A task that it sent and heard nothing of before it closed is asked about once the command cannot be taken any more, after
      // two minutes. That time is over at once here; the command itself may still get there, and begins nothing twice.
      for (const s of Object.values((inside(one).offers as unknown as { sent: Record<string, Record<string, { until: number }>> }).sent[PROJECT] ?? {})) s.until = 0;
      // A chat that was at work on the computer that closed waits for the person's word, as without the cloud.
      const over = (id: string) => status(one, id) === "done" || (status(one, id) === "blocked" && /stopped when the app closed/.test(view(one, id).runtime.reason ?? ""));
      await once(() => ids.every(over) && ids.filter((id) => status(one, id) !== "done").length <= 1).catch(() => { throw new Error(JSON.stringify([ids.map((i) => [i, status(one, i), status(two, i), view(one, i).runtime.computer, view(one, i).runtime.reason]), one.app!.runs.state(one.key).away, (inside(one).offers as any).sent, one.app!.cloud!.status(), two.app!.cloud!.status(), Date.now(), one.app!.runs.lead(one.key), [...(two.app!.cloud as any).held]])); });
    } finally {
      between.state.change = between.state.lose = undefined;
    }
    // It did break, in each way.
    expect(Math.min(n.cut, n.lost, n.spoiled), JSON.stringify(n)).toBeGreaterThan(0);
    const by = await Promise.all(ids.map(began));
    for (const [i, where] of by.entries()) {
      if (i % 3 === 2) expect(where, ids[i]).toContain("Many");
      // One that was cut off may have been closed before its program wrote a word: then it ran nowhere else either.
      const times = new Set(where).size;
      expect(status(one, ids[i]!) === "done" ? times : Math.max(times, 1), `${ids[i]}: ${where.join(", ")}`).toBe(1);
    }
  });
});
