import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { deviceCode } from "@aitrack/core";
import { cloudCommand } from "../src/cloud/cli.ts";
import { deviceKey, HubClient, NodeFiles, type CommandOutcome } from "../src/cloud/node.ts";
import type { Offers } from "../src/cloud/offers.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { go, repo, startCounter, startHub, until, type TestHub } from "./hub.ts";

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
    await until(() => c.app!.cloud?.status().connected === true, 15_000);
  };
  const quit = async (c: Computer) => {
    await c.app?.close();
    c.app = undefined;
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
  const leads = (c: Computer) => until(() => c.app!.runs.lead(c.key).here, 50_000);

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "aitrack-away-"));
  });
  afterEach(async () => {
    between.state.change = undefined;
    for (const close of open.splice(0).reverse()) await close();
    for (const k of ["FAKE_LOG", "FAKE_SCENARIO", "FAKE_WAIT"]) if (env[k] === undefined) delete process.env[k];
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  /** The first computer, which manages, and a second one that it trusts, both with this plan and nothing done yet. */
  const both = async (name: string, plan: object[] = tasks, lead: "first" | "backup" = "backup") => {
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
    const text = JSON.stringify({ format: "aitrack", version: 1, project: { id: project, name }, agents: ["here", "there"].map((id) => ({ id, name: id })), tasks: plan });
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
    await until(() => two.app!.runs.lead(two.key).name === "Studio", 15_000);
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

  it("many tasks, two computers that both could do them, and connections that break: each runs once", { timeout: 200_000 }, async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `M-${i + 1}`);
    const { two } = await both("Many", ids.map((id, i) => ({ id, title: id, agent: ["here", "there"][i % 2], alsoAgents: ["here", "there"] })));
    await on(two);
    for (const c of [one, two]) for (const id of ["here", "there"]) await chat(c, id);
    await auto(two, true);
    await one.app!.runs.saveProject(one.key, { autoDispatch: true, maxConcurrent: 1 });
    let n = 0;
    const cutter = setInterval(() => {
      n++;
      if (n % 3 === 0) between.cut();
      between.state.lose = n % 4 === 3 ? (at) => at.endsWith("/result") || at.endsWith("/events") : undefined;
      between.state.change = n % 4 === 1 ? (at, json) => (at.endsWith("/result") || at.endsWith("/events") ? undefined : json) : undefined;
    }, 400);
    try {
      await until(() => ids.filter((id) => status(one, id) === "done").length >= 4, 60_000);
      await quit(one);
      await start(one);
      hurry(one);
      // A chat that was at work on the computer that closed waits for the person's word, as without the cloud.
      const over = (id: string) => status(one, id) === "done" || (status(one, id) === "blocked" && /stopped when the app closed/.test(view(one, id).runtime.reason ?? ""));
      await until(() => ids.every(over) && ids.filter((id) => status(one, id) !== "done").length <= 1, 40_000).catch(() => { throw new Error(JSON.stringify([ids.map((i) => [i, status(one, i), status(two, i), view(one, i).runtime.computer]), one.app!.runs.state(one.key).away, (inside(one).offers as any).sent, one.app!.cloud!.status(), two.app!.cloud!.status(), Date.now(), one.app!.runs.lead(one.key), [...(two.app!.cloud as any).held]])); });
    } finally {
      clearInterval(cutter);
      between.state.change = between.state.lose = undefined;
    }
    const by = await Promise.all(ids.map(began));
    for (const [i, where] of by.entries()) {
      // One that was cut off may have been closed before its program wrote a word: then it ran nowhere else either.
      const times = new Set(where).size;
      expect(status(one, ids[i]!) === "done" ? times : Math.max(times, 1), `${ids[i]}: ${where.join(", ")}`).toBe(1);
    }
  });
});
