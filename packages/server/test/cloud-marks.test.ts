import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { deviceCode, readPhoneBoard, watchKind, withWatch, type ChatsDoc } from "@aitrack/core";
import { chatsName } from "../src/cloud/asks.ts";
import { cloudCommand } from "../src/cloud/cli.ts";
import { deviceKey, HubClient, NodeFiles } from "../src/cloud/node.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { go, readable, repo, startCounter, startHub, until, wholeLines, wordsIn, type TestHub } from "./hub.ts";

// Two apps with a data folder each and the real Go hub: what was said about the tasks, and what chats wait for (ATS-76).
describe.skipIf(!go)("what was said about the tasks counts on every computer", () => {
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
  const FAKE = path.join(repo, "packages/server/test/fixtures/fake-agent.mjs");
  const PROJECT = "marks-page";
  const token = "0123456789abcdef0123456789abcdef";
  const env = { ...process.env };
  const HOUR = 3_600_000;
  const open: Array<() => Promise<void> | void> = [];
  let root: string;
  let dir: string;
  let hub: TestHub;
  /** Between each computer and the hub. */
  let lines: Array<Awaited<ReturnType<typeof startCounter>>>;
  let one: Computer;
  let two: Computer;
  let log: string;

  const computer = async (name: string, url: string, lead: "first" | "backup"): Promise<Computer> => {
    const data = path.join(dir, name);
    const files = new NodeFiles(path.join(data, "cloud"));
    const plan = path.join(dir, `${name}-plan`, "page.aitrack");
    await mkdir(files.dir, { recursive: true });
    await mkdir(path.dirname(plan), { recursive: true });
    await writeFile(files.config, JSON.stringify({ hub: url, hubId: "hub.test", name, lead }));
    const tasks = ["T-1", "T-2", "T-3", "T-4"].map((id, i) => ({ id, title: `Task ${id}`, agent: i % 2 ? "b" : "a" }));
    await writeFile(plan, JSON.stringify({ format: "aitrack", version: 1, project: { id: PROJECT, name: "Marks" }, agents: ["a", "b"].map((id) => ({ id, name: id })), tasks }));
    const key = await deviceKey(files);
    return { name, kid: key.kid, code: await deviceCode(key.jwk), data, plan, client: new HubClient({ hub: hub.url, hubId: "hub.test", name }, key), key: "" };
  };
  const aitrack = (c: Computer, ...args: string[]) => cloudCommand([...args, "--data-dir", c.data]);
  const connected = (c: Computer) => until(() => c.app!.cloud?.status().connected === true, 20_000);
  const start = async (c: Computer, wait = true) => {
    c.app = await startServer({ port: 0, dataDir: c.data, projects: [c.plan], watch: false, controlToken: token, managerDelayMs: 100 });
    c.key = c.app.manager.list()[0]!.key;
    if (wait) await connected(c);
  };
  const quit = async (c: Computer) => {
    await c.app?.close();
    c.app = undefined;
  };
  const report = async (c: Computer, body: object) => {
    const res = await fetch(`${c.app!.url}/api/report`, { method: "POST", headers: { "content-type": "application/json", "x-aitrack-token": token }, body: JSON.stringify({ project: PROJECT, ...body }) });
    expect(res.status, await res.text()).toBeLessThan(300);
  };
  const view = (c: Computer, id: string) => c.app!.manager.context(c.key).board.byId.get(id)!;
  const status = (c: Computer, id: string) => view(c, id).status;
  const held = (c: Computer, id: string) => c.app!.runs.heldBack(c.key).get(id);
  const theirs = (c: Computer, id: string) => c.app!.runs.withPerson(c.key).get(id);
  const leads = (c: Computer) => until(() => c.app!.runs.lead(c.key).here, 50_000);
  const at = (ms: number) => new Date(Date.now() + ms).toISOString();
  /** The tasks that chats were given, on any computer. */
  const given = async () => (await wholeLines(log)).map((l) => (JSON.parse(l) as { stdin: string }).stdin).flatMap((s) => /\bT-\d\b/.exec(s)?.[0] ?? []);
  const auto = async (c: Computer) => {
    for (const chat of ["a", "b"]) await c.app!.runs.saveChat(c.key, chat, { provider: "codex", binary: FAKE, workdir: path.dirname(c.plan) });
    await c.app!.runs.saveProject(c.key, { autoDispatch: true });
  };
  const doc = async (of: Computer, by: Computer) => {
    const cloud = by.app!.cloud as unknown as { asks: { reader: { doc: (p: string, name: string) => Promise<{ body: ChatsDoc } | null> } } };
    return (await cloud.asks.reader.doc(PROJECT, chatsName(of.kid)))?.body;
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "aitrack-marks-"));
  });
  afterEach(async () => {
    for (const close of open.splice(0).reverse()) await close();
    for (const k of ["FAKE_LOG", "FAKE_SCENARIO", "AITRACK_NO_LOGIN_SHELL"]) if (env[k] === undefined) delete process.env[k];
  });
  afterAll(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  /** Both on, each trusts the other, and the first one manages. */
  const both = async (name: string) => {
    dir = path.join(root, name);
    await mkdir(dir);
    log = path.join(dir, "told.log");
    Object.assign(process.env, { FAKE_LOG: log, FAKE_SCENARIO: "done", AITRACK_NO_LOGIN_SHELL: "1" });
    hub = await startHub(dir);
    open.push(() => hub.stop());
    lines = [await startCounter(hub.url), await startCounter(hub.url)];
    for (const l of lines) open.push(() => l.stop());
    one = await computer("Studio", lines[0]!.url, "first");
    await one.client.register(hub.setupCode, "node");
    two = await computer("Mini", lines[1]!.url, "backup");
    await two.client.register(undefined, "node");
    await aitrack(one, "approve", two.code, "--computer");
    await aitrack(two, "trust", one.code, "--computer");
    open.push(() => quit(one), () => quit(two));
    await start(one);
    await leads(one);
    await start(two);
    await until(() => two.app!.runs.lead(two.key).name === "Studio", 20_000);
  };

  it("a task put off on one is put off on the other with its time, who and why, and does not begin early after a handover", { timeout: 120_000 }, async () => {
    await both("Later");
    const when = at(HOUR);
    await two.app!.runs.holdUntil(two.key, "T-1", when, "phone", "after the release, see /Users/somebody/notes/release.md");
    await one.app!.runs.holdUntil(one.key, "T-2", at(2 * HOUR), "manager");
    await until(() => held(one, "T-1") !== undefined && held(two, "T-2") !== undefined, 15_000);
    expect(held(one, "T-1")).toEqual({ at: when, by: "person", everyday: true, note: "after the release, see release.md" });
    expect(held(two, "T-2")).toEqual(held(one, "T-2"));
    expect(one.app!.runs.state(one.key).settings.later).toHaveProperty("T-1");

    // The one that manages the project gives out what is ready, and not that.
    await auto(one);
    await until(() => status(one, "T-3") === "done" && status(one, "T-4") === "done", 30_000);
    expect(new Set(await given())).toEqual(new Set(["T-3", "T-4"]));
    await until(() => status(two, "T-3") === "done" && status(two, "T-4") === "done", 20_000);
    // The other one takes over, with nothing but what it was told.
    await quit(one);
    await auto(two);
    await leads(two);
    await new Promise((r) => setTimeout(r, 1500));
    expect([status(two, "T-1"), status(two, "T-2")]).toEqual(["ready", "ready"]);
    expect(new Set(await given())).toEqual(new Set(["T-3", "T-4"]));
    // Let go there: it begins, and on the first one it is not put off any more either, whatever that one had written down.
    await two.app!.runs.holdUntil(two.key, "T-1", null, "person");
    await until(() => status(two, "T-1") === "done", 30_000);
    expect(JSON.parse(await readFile(path.join(one.data, "runners.json"), "utf8")).projects[one.key].later).toHaveProperty("T-1");
    await start(one);
    await until(() => status(one, "T-1") === "done" && !("T-1" in one.app!.runs.store.later(one.key)), 20_000);
    expect(held(one, "T-2")).toBeDefined();
    expect("T-1" in two.app!.runs.store.later(two.key)).toBe(false);
  });

  it("one that its chat lets go for later is not given out in between, however slowly the word of it travels", { timeout: 120_000 }, async () => {
    await both("LetGo");
    await report(two, { task: "T-1", agent: "a", status: "started" });
    await report(two, { task: "T-1", agent: "a", status: "blocked", reason: "Which colour?" });
    await until(() => status(one, "T-1") === "blocked", 15_000);
    await auto(one);
    // The chat of T-1 takes no other work while it waits there.
    await until(() => ["T-2", "T-4"].every((t) => status(one, t) === "done"), 40_000);
    // For a while the word of it does not get to the hub, and the first computer is slow to read it.
    let lost = 0;
    const from = Date.now();
    lines[1]!.state.lose = (what) => what.startsWith("PUT") && what.includes("/docs/chats-") && Date.now() - from < 2500 && ++lost > 0;
    lines[0]!.state.hold = (what) => (what.startsWith("GET") && what.includes("/docs/chats-") ? new Promise((r) => setTimeout(r, 700)) : undefined);
    await two.app!.runs.holdUntil(two.key, "T-1", at(HOUR), "person");
    await until(() => status(one, "T-1") === "ready", 40_000);
    // In the same moment as it is free there it is known to be put off.
    expect(held(one, "T-1")).toBeDefined();
    expect(lost).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 1000));
    expect([status(one, "T-1"), await given()]).toEqual(["ready", expect.not.arrayContaining(["T-1"])]);
  });

  it("a chat that waits for CI shows there what it waits for and until when, and is not taken for stuck", { timeout: 120_000 }, async () => {
    await both("Watch");
    await report(two, { task: "T-1", agent: "a", status: "started" });
    await report(two, { task: "T-1", agent: "a", status: "progress", summary: "Watching: CI of PR #42 in /Users/somebody/site" });
    const watched = () => one.app!.runs.state(one.key).watches?.["T-1"];
    // Without a window it is not known until when.
    await until(() => watched() !== undefined, 15_000);
    expect(watched()).toEqual({ computer: two.kid, what: "CI of PR #42 in site" });
    // Also an approval that the person gives on the phone: it is watched like the rest, and no state of its own.
    await report(two, { task: "T-1", agent: "a", status: "progress", summary: "Watching: vault approval on the phone" });
    await until(() => watched()?.what === "vault approval on the phone", 15_000);
    expect(status(one, "T-1")).toBe("in_progress");
    expect(watchKind(withWatch({ status: "in_progress", elsewhere: true, lastMessage: null }, watched()!).lastMessage)).toBe("vault");
    await report(two, { task: "T-1", agent: "a", status: "progress", summary: "Watching: CI of PR #42 in /Users/somebody/site" });
    await until(() => watched()?.what === "CI of PR #42 in site", 15_000);
    // As its Terminal window has it.
    const until_ = Date.now() + 20 * 60_000;
    const { terminals } = two.app!.runs;
    const list = terminals.list.bind(terminals);
    terminals.list = () => [...list(), { key: two.key, agent: "a", task: "T-1", busy: false, openedAt: at(0), watchWhat: "CI of PR #42", watchUntil: until_ } as never];
    two.app!.runs.emit("runners", { key: two.key });
    await until(() => watched()?.until !== undefined, 15_000);
    expect(watched()).toEqual({ computer: two.kid, what: "CI of PR #42", until: new Date(until_).toISOString() });
    // On the phone, from the computer that manages the project.
    const phone = await hub.phone("Pocket");
    await phone.client.register(undefined, "app");
    await aitrack(one, "approve", phone.code);
    await phone.trust.addLocal(one.client.key.jwk, "Studio", { enc: one.client.key.enc, kind: "node" });
    const card = async () => readPhoneBoard((await phone.reader.doc(PROJECT, "board").catch(() => null))?.body)?.tasks.find((t) => t.id === "T-1");
    await until(async () => (await card())?.watching?.until !== undefined, 20_000, 200);
    expect(await card()).toMatchObject({ shown: "watching", computer: two.kid, watching: { what: "CI of PR #42", until: new Date(until_).toISOString() } });

    // The manager here is told that it is not stuck; and the computer it is on may go: nobody begins the task again.
    process.env.FAKE_MANAGER_ANSWER = JSON.stringify({ actions: [{ type: "start", task: "T-1" }], summary: "Looked." });
    try {
      await auto(one);
      await one.app!.supervisor.setSettings(one.key, { enabled: true, provider: "codex", binary: FAKE, fullAuthority: true });
      await one.app!.supervisor.message(one.key, "How is T-1?", { strong: true });
      await until(() => one.app!.supervisor.state(one.key).log.some((r) => r.state === "done"), 20_000);
      const prompt = (await wholeLines(log)).map((l) => (JSON.parse(l) as { stdin: string }).stdin).find((s) => s.includes("You are the manager of the project"))!;
      expect(prompt).toMatch(/^T-1 \|.*ON ANOTHER COMPUTER \(Mini\).*WATCHING there what it started: "CI of PR #42", until .*is not stuck/m);
    } finally {
      delete process.env.FAKE_MANAGER_ANSWER;
    }
    await quit(two);
    await new Promise((r) => setTimeout(r, 1000));
    expect([status(one, "T-1"), view(one, "T-1").runtime.computer, watched()?.what]).toEqual(["in_progress", two.kid, "CI of PR #42"]);
  });

  it("a task with the person is theirs on both, stays so after a handover, and goes back from either", { timeout: 120_000 }, async () => {
    await both("Person");
    await report(two, { task: "T-1", agent: "a", status: "started" });
    await report(two, { task: "T-1", agent: "a", status: "blocked", reason: "Which colour?" });
    await two.app!.runs.setWithPerson(two.key, "T-1", true);
    await one.app!.runs.setWithPerson(one.key, "T-2", true);
    await until(() => theirs(one, "T-1") !== undefined && theirs(two, "T-2") !== undefined, 20_000);
    expect(theirs(one, "T-1")).toEqual(theirs(two, "T-1"));
    expect(theirs(two, "T-2")).toEqual({ agent: "b", since: expect.any(String), kept: true });
    // The second one looks at its own board often: that the task is elsewhere there takes nothing away.
    for (const c of [one, two]) for (let i = 0; i < 3; i += 1) c.app!.runs.state(c.key);

    // No work goes to the chats they talk with, neither where they do nor after the other one took over.
    await auto(one);
    await auto(two);
    await new Promise((r) => setTimeout(r, 500));
    await quit(one);
    await leads(two);
    await new Promise((r) => setTimeout(r, 1500));
    expect([theirs(two, "T-1")?.kept, theirs(two, "T-2")?.kept, status(two, "T-2"), status(two, "T-4")]).toEqual([true, true, "ready", "ready"]);

    // Handed back on the second one, while the first one was off with its old record.
    await two.app!.runs.setWithPerson(two.key, "T-2", false);
    await until(() => status(two, "T-2") === "done" && status(two, "T-4") === "done", 40_000);
    await start(one);
    await until(() => !("T-2" in one.app!.runs.store.withPerson(one.key)), 20_000);
    // And the one whose chat is on the second one, from the first one.
    expect(theirs(one, "T-1")).toBeDefined();
    await one.app!.runs.setWithPerson(one.key, "T-1", false);
    await until(() => theirs(two, "T-1") === undefined, 20_000);
    expect([one, two].map((c) => Object.keys(c.app!.runs.store.withPerson(c.key)))).toEqual([[], []]);
    // The project goes back to the first one: what was said just before is known there once it manages it.
    const cloud = two.app!.cloud as unknown as { give: (p: string) => Promise<boolean> };
    const last = at(HOUR);
    await two.app!.runs.holdUntil(two.key, "T-3", last, "person");
    await until(async () => !two.app!.runs.lead(two.key).here || cloud.give(PROJECT), 20_000);
    await leads(one);
    expect(held(one, "T-3")?.at).toBe(last);
  });

  it("without a connection each goes on, and once it is back both come to the same", { timeout: 120_000 }, async () => {
    await both("Apart");
    await one.app!.runs.holdUntil(one.key, "T-1", at(HOUR), "person");
    await one.app!.runs.setWithPerson(one.key, "T-2", true);
    await one.app!.runs.setFirstUp(one.key, ["T-3"]);
    await until(() => held(two, "T-1") !== undefined && theirs(two, "T-2") !== undefined && two.app!.runs.firstUp(two.key)[0] === "T-3", 20_000);
    lines[1]!.state.mode = "down";
    lines[1]!.cut();
    await until(() => two.app!.cloud!.status().connected === false, 20_000);
    // Both change the same: the second one last.
    const [first, last] = [at(2 * HOUR), at(3 * HOUR)];
    await one.app!.runs.holdUntil(one.key, "T-1", first, "person", "the first");
    await two.app!.runs.holdUntil(two.key, "T-1", last, "person", "the second");
    await two.app!.runs.setWithPerson(two.key, "T-2", false);
    await one.app!.runs.holdUntil(one.key, "T-4", first, "person");
    await two.app!.runs.setFirstUp(two.key, ["T-4", "T-3"]);
    expect([held(one, "T-1")!.at, held(two, "T-1")!.at]).toEqual([first, last]);
    lines[1]!.state.mode = "pass";
    const says = (c: Computer) => {
      const { store } = c.app!.runs;
      return { later: { ...store.later(c.key) }, withPerson: { ...store.withPerson(c.key) }, first: store.firstUp(c.key) };
    };
    const same = { later: { "T-1": { at: last, by: "person", note: "the second" }, "T-4": { at: first, by: "person" } }, withPerson: {}, first: ["T-4", "T-3"] };
    await until(() => [one, two].every((c) => JSON.stringify(Object.keys(says(c).later).sort()) === '["T-1","T-4"]' && says(c).later["T-1"]!.at === last && !says(c).withPerson["T-2"] && says(c).first.length === 2), 60_000);
    expect([says(one), says(two)]).toEqual([same, same]);
    // It stays so, and they do not go on writing to each other.
    await new Promise((r) => setTimeout(r, 4000));
    for (const l of lines) l.clear();
    await new Promise((r) => setTimeout(r, 4000));
    expect(lines.flatMap((l) => l.asked.filter((a) => a.startsWith("PUT") && a.includes("/docs/")))).toEqual([]);
    expect([says(one), says(two)]).toEqual([same, same]);
  });

  it("asks the hub for what another computer said only when that may be new: named as changed, or before it manages", { timeout: 120_000 }, async () => {
    await both("Asked");
    await one.app!.runs.holdUntil(one.key, "T-1", at(HOUR), "person");
    await until(() => held(two, "T-1") !== undefined, 15_000);
    await new Promise((r) => setTimeout(r, 4000));
    const reads = () => lines[1]!.count(`GET /v1/projects/${PROJECT}/docs/${chatsName(one.kid)}`);
    // All is looked at again, and that document is as it was.
    lines[1]!.clear();
    await two.app!.cloud!.trustChanged();
    expect(reads()).toBe(0);
    await one.app!.runs.holdUntil(one.key, "T-2", at(HOUR), "person");
    await until(() => held(two, "T-2") !== undefined, 15_000);
    expect(reads()).toBeGreaterThan(0);
    // The hub's word of the newest one may still be on its way when this one takes over: it asks by itself.
    await quit(one);
    lines[1]!.clear();
    await leads(two);
    expect(reads()).toBeGreaterThan(0);
  });

  it("says nothing of this computer's settings, and counts only while its computer is trusted; an old document changes nothing", { timeout: 120_000 }, async () => {
    await both("Closed");
    await auto(two);
    await two.app!.runs.saveProject(two.key, { autoDispatch: false, extraDirs: "/tmp/kestane" });
    await two.app!.runs.saveChat(two.key, "a", { provider: "codex", binary: FAKE, sessionId: "findik-session", access: "full" });
    await two.app!.runs.store.addFacts(two.key, ["Badem is installed"], { agent: "a" });
    await two.app!.runs.holdUntil(two.key, "T-1", at(HOUR), "person", "Ceviz gelince");
    await until(() => held(one, "T-1") !== undefined, 15_000);
    const said = (await doc(two, one))!;
    expect(Object.keys(said).sort()).toEqual(["fill", "marks", "tasks", "v", "waiting"]);
    expect(said.marks!.later).toEqual([{ task: "T-1", n: expect.any(Number), v: { at: held(two, "T-1")!.at, by: "person", note: "Ceviz gelince" } }]);
    expect(wordsIn(JSON.stringify(said), ["kestane", "findik", "Badem", "autoDispatch", "access", "sessionId", "workdir", FAKE])).toEqual([]);
    expect(one.app!.runs.store.project(one.key)).toMatchObject({ autoDispatch: false, chats: {} });

    // The hub gives the old document out again, after the mark was taken away. It cannot read either.
    const place = `v1/projects/${PROJECT}/docs/${chatsName(two.kid)}`;
    const old = await one.client.call<Record<string, unknown>>("GET", place);
    await two.app!.runs.holdUntil(two.key, "T-1", null, "person");
    const kept = async () => JSON.stringify((JSON.parse(await readFile(path.join(one.data, "runners.json"), "utf8")) as { projects: Record<string, object> }).projects[one.key]);
    await until(async () => held(one, "T-1") === undefined && !(await kept()).includes("Ceviz"), 15_000);
    lines[0]!.state.change = (what, json) => (what.endsWith(chatsName(two.kid)) ? old : json);
    await quit(one);
    await start(one);
    await leads(one);
    expect(held(one, "T-1")).toBeUndefined();
    lines[0]!.state.change = undefined;
    expect(wordsIn(readable(await hub.disk()), ["Ceviz", "gelince"])).toEqual([]);

    // A phone has no part in it: what it writes in a computer's place is nobody's word. Nor what a computer says that was taken out.
    await aitrack(one, "revoke", two.kid);
    await until(() => one.app!.cloud!.trust.get(two.kid) === undefined, 20_000);
    await two.app!.runs.holdUntil(two.key, "T-3", at(HOUR), "person");
    await new Promise((r) => setTimeout(r, 1500));
    expect(held(one, "T-3")).toBeUndefined();
  });
});

describe("what another computer says of a task that is with a chat here", () => {
  it("does not put off one that has begun, and tells the others so; without another computer all is as it was", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "aitrack-marks-one-"));
    const plan = path.join(dir, "page.aitrack");
    await writeFile(plan, JSON.stringify({ format: "aitrack", version: 1, project: { id: "alone", name: "Alone" }, agents: [{ id: "a", name: "a" }], tasks: ["T-1", "T-2"].map((id) => ({ id, title: id, agent: "a" })) }));
    const app = await startServer({ port: 0, dataDir: path.join(dir, "data"), projects: [plan], watch: false, cloud: false });
    try {
      const key = app.manager.list()[0]!.key;
      const { runs } = app;
      await app.manager.addEvent(key, { type: "started", task: "T-1", agent: "a" }, "http");
      const n = Date.now() + 60_000;
      const v = { at: new Date(Date.now() + 3_600_000).toISOString(), by: "person" as const };
      expect(await runs.takeMarks(key, { later: ["T-1", "T-2"].map((task) => ({ task, n, v })), withPerson: [], phoneWords: [], firstUp: [] })).toBe(true);
      expect([...runs.heldBack(key).keys()]).toEqual(["T-2"]);
      expect(runs.store.marks(key).later).toContainEqual({ task: "T-1", n: n + 1, v: null });
      // One whose task is not in the plan here yet stays: this computer may be behind. Alone it is forgotten, as always.
      await runs.store.setWithPerson(key, "T-9", { agent: "a", since: v.at });
      runs.tellsOthers = () => true;
      expect([runs.withPerson(key).size, "T-9" in runs.store.withPerson(key)]).toEqual([0, true]);
      runs.tellsOthers = () => false;
      runs.withPerson(key);
      expect("T-9" in runs.store.withPerson(key)).toBe(false);
    } finally {
      await app.close();
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });
});
