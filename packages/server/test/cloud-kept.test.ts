import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { deviceCode, MAX_NOTES, type ChatsDoc } from "@aitrack/core";
import { chatsName } from "../src/cloud/asks.ts";
import { cloudCommand } from "../src/cloud/cli.ts";
import { deviceKey, HubClient, NodeFiles } from "../src/cloud/node.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { go, readable, repo, startCounter, startHub, until, wholeLines, wordsIn, type TestHub } from "./hub.ts";

// Two apps with a data folder each and the real Go hub: the manager's standing notes and what it left for the person (ATS-76-F1).
describe.skipIf(!go)("what the manager keeps counts on every computer", () => {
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
  const PROJECT = "kept-page";
  const token = "0123456789abcdef0123456789abcdef";
  const env = { ...process.env };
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
    const tasks = ["T-1", "T-2"].map((id, i) => ({ id, title: `Task ${id}`, agent: i % 2 ? "b" : "a" }));
    await writeFile(plan, JSON.stringify({ format: "aitrack", version: 1, project: { id: PROJECT, name: "Kept" }, settings: { requireApproval: true }, agents: ["a", "b"].map((id) => ({ id, name: id })), tasks }));
    const key = await deviceKey(files);
    return { name, kid: key.kid, code: await deviceCode(key.jwk), data, plan, client: new HubClient({ hub: hub.url, hubId: "hub.test", name }, key), key: "" };
  };
  const aitrack = (c: Computer, ...args: string[]) => cloudCommand([...args, "--data-dir", c.data]);
  const start = async (c: Computer) => {
    c.app = await startServer({ port: 0, dataDir: c.data, projects: [c.plan], watch: false, controlToken: token, managerDelayMs: 100 });
    c.key = c.app.manager.list()[0]!.key;
    await until(() => c.app!.cloud?.status().connected === true, 20_000);
  };
  const quit = async (c: Computer) => {
    await c.app?.close();
    c.app = undefined;
  };
  const post = async (c: Computer, where: string, body: object) => {
    const res = await fetch(`${c.app!.url}${where}`, { method: "POST", headers: { "content-type": "application/json", "x-aitrack-token": token }, body: JSON.stringify(body) });
    expect(res.status, await res.text()).toBeLessThan(300);
  };
  const report = (c: Computer, body: object) => post(c, "/api/report", { project: PROJECT, ...body });
  const asks = async (c: Computer, task: string, agent: string, reason = "Which colour?") => {
    await report(c, { task, agent, status: "started" });
    await report(c, { task, agent, status: "blocked", reason, issues: [{ title: reason, kind: "needs-you", choices: [{ label: "The first" }, { label: "The second" }] }] });
  };
  const status = (c: Computer, id: string) => c.app!.manager.context(c.key).board.byId.get(id)!.status;
  const leads = (c: Computer) => until(() => c.app!.runs.lead(c.key).here, 50_000);
  const state = (c: Computer) => c.app!.supervisor.state(c.key);
  const notes = (c: Computer) => state(c).notes.map((n) => n.text);
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const same = (a: Computer, b: Computer) => until(() => JSON.stringify(notes(a).sort()) === JSON.stringify(notes(b).sort()), 20_000);
  /** What the manager was told, look by look, on any computer. */
  const looks = async () => (await wholeLines(log).catch(() => [])).map((l) => (JSON.parse(l) as { stdin: string }).stdin).filter((s) => s.includes("You are the manager of the project"));
  /** The manager is on, and automatic dispatch off, as after a person who turned that off again: these tests are about notes and reports. */
  const manages = async (c: Computer, settings: object = {}) => {
    // Turned on in the app the manager brings automatic dispatch with it, and 0.4 s later the free chats get tasks: who came
    // first, that or the test, was a matter of how busy the computer was. Written down as on already it brings nothing.
    await c.app!.runs.store.setManager(c.key, { enabled: true, provider: "codex", binary: FAKE });
    for (const chat of ["a", "b"]) await c.app!.runs.saveChat(c.key, chat, { provider: "codex", binary: FAKE, sessionId: "fake-session", workdir: path.dirname(c.plan) });
    await c.app!.supervisor.setSettings(c.key, { enabled: true, provider: "codex", binary: FAKE, ...settings });
    expect(c.app!.runs.store.project(c.key).autoDispatch).toBe(false);
  };
  const answers = (answer: object) => (process.env.FAKE_MANAGER_ANSWER = JSON.stringify({ actions: [], summary: "Looked.", ...answer }));
  /** The person writes to the manager, and it answers so. */
  const write = async (c: Computer, answer: object, strong = true) => {
    answers(answer);
    const ended = () => state(c).log.filter((r) => r.message && r.state !== "running").length;
    const before = ended();
    await c.app!.supervisor.message(c.key, "please", { strong });
    await until(() => ended() > before, 20_000);
    answers({});
    return state(c).log.find((r) => r.message)!;
  };
  /** As a look of the manager keeps a note of the project. */
  const keep = (c: Computer, text: string, by: "manager" | "phone") => {
    const s = c.app!.supervisor as unknown as { keeps: (key: string) => { add: (text: string, by: string, here: boolean) => boolean }; persist: (key: string) => void; told: (key: string) => void };
    s.keeps(c.key).add(text, by, false);
    s.persist(c.key);
    s.told(c.key);
  };
  const doc = async (of: Computer, by: Computer) => {
    const cloud = by.app!.cloud as unknown as { asks: { reader: { doc: (p: string, name: string) => Promise<{ body: ChatsDoc } | null> } } };
    return (await cloud.asks.reader.doc(PROJECT, chatsName(of.kid)))?.body;
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "aitrack-kept-"));
  });
  afterEach(async ({ task }) => {
    // Before anything is closed: what a rare failure was can be told only from this.
    if (task.result?.state === "fail") console.error(history().join("\n"));
    for (const close of open.splice(0).reverse()) await close();
    for (const k of ["FAKE_LOG", "FAKE_SCENARIO", "AITRACK_NO_LOGIN_SHELL", "FAKE_MANAGER_ANSWER"]) {
      if (env[k] === undefined) delete process.env[k];
      else process.env[k] = env[k];
    }
  });
  afterAll(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  /** What happened to each task, what the manager did and who manages, on each computer that is on. For a run that failed. */
  const history = () =>
    [one, two].filter((c) => c?.app).flatMap((c) => [
      `--- ${c.name}: ${JSON.stringify(c.app!.runs.lead(c.key))}`,
      ...c.app!.manager.context(c.key).board.tasks.flatMap((v) => [`${v.task.id} is ${v.status}`, ...v.runtime.history.map((e) => `  ${e.ts} ${e.type} ${e.agent ?? "-"} (${e.source}${e.origin === undefined ? "" : `, from ${e.origin}`}) ${e.message ?? ""}`)]),
      ...state(c).log.map((r) => `look ${r.startedAt} ${r.state}: ${JSON.stringify(r.actions)}`),
      `left: ${JSON.stringify(state(c).left)}`,
    ]);

  /** Both on, each trusts the other, and the first one manages. */
  const both = async (name: string) => {
    dir = path.join(root, name);
    await mkdir(dir);
    log = path.join(dir, "told.log");
    Object.assign(process.env, { FAKE_LOG: log, FAKE_SCENARIO: "done", AITRACK_NO_LOGIN_SHELL: "1" });
    answers({});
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
    await until(() => two.app!.runs.lead(two.key).name === "Studio" && one.app!.runs.tellsOthers(), 20_000);
  };

  it("a note is on the other one too, goes there when it is taken away, and the one of this computer stays", { timeout: 120_000 }, async () => {
    await both("Notes");
    await post(one, `/api/projects/${one.key}/manager/notes`, { text: "PR work goes to a" });
    await post(one, `/api/projects/${one.key}/manager/notes`, { text: "Badem serves live sites here", here: true });
    await post(one, `/api/projects/${one.key}/manager/notes`, { text: "Leave /Users/somebody/kestane alone" });
    await post(two, `/api/projects/${two.key}/manager/notes`, { text: "The API is frozen" });
    await until(() => notes(one).includes("The API is frozen") && notes(two).includes("PR work goes to a"), 20_000);
    expect(state(two).notes.map((n) => [n.text, n.from, n.there])).toEqual([["PR work goes to a", "person", true], ["The API is frozen", "person", undefined]]);
    expect(state(one).notes.filter((n) => n.here).map((n) => n.text)).toEqual(["Badem serves live sites here", "Leave /Users/somebody/kestane alone"]);
    const said = (await doc(one, two))!;
    expect(Object.keys(said.kept!).sort()).toEqual(["left", "notes"]);
    expect(wordsIn(JSON.stringify(said), ["Badem", "kestane", "somebody"])).toEqual([]);

    // Taken away while the first one is off, with its own record of it.
    await quit(one);
    await post(two, `/api/projects/${two.key}/manager/notes/remove`, { texts: ["PR work goes to a"] });
    await start(one);
    await until(() => !notes(one).includes("PR work goes to a"), 20_000);
    await quit(two);
    await start(two);
    await pause(1500);
    expect([notes(one), notes(two)]).toEqual([["Badem serves live sites here", "Leave /Users/somebody/kestane alone", "The API is frozen"], ["The API is frozen"]]);
    // The hub has none of the words.
    expect(wordsIn(readable(await hub.disk()), ["frozen", "Badem", "kestane"])).toEqual([]);
  });

  it("after a handover the other manager goes by the notes, and does not ask again what was left for the person", { timeout: 240_000 }, async () => {
    await both("Handover");
    await manages(one);
    // Also on, as somebody has it who wants either of the two to go on: it does nothing while the first one manages.
    await manages(two);
    await asks(one, "T-1", "a");
    await until(async () => (await looks()).length > 0, 20_000);
    await write(one, {
      actions: [{ type: "leave", task: "T-1", message: "Red or blue? See /Users/somebody/colours.md" }, { type: "leave", message: "Renew the domain" }],
      remember: ["b writes the docs", { text: "Node 24 is only here", here: true }],
    });
    expect(notes(one)).toEqual(["b writes the docs", "Node 24 is only here"]);
    // Seen there at once.
    await until(() => state(two).left.length > 0 && notes(two).length > 0, 20_000);
    expect(state(two)).toMatchObject({ left: [{ task: "T-1", message: "Red or blue? See colours.md", there: true }], leftThere: ["Renew the domain"], log: [] });
    expect(notes(two)).toEqual(["b writes the docs"]);

    const before = (await looks()).length;
    await quit(one);
    await leads(two);
    // It looks by itself at what stands there: not at the task that was left.
    await asks(two, "T-2", "b", "Which font?");
    await until(async () => (await looks()).some((l) => l.includes("Which font?")), 20_000);
    const own = (await looks()).slice(before);
    for (const l of own) {
      expect(l).toMatch(/\[0\] b writes the docs \(you, [\d-]+; from another of the person's computers\)/);
      expect(l).not.toContain("Node 24 is only here");
      expect(l).toContain("No note gives you a right");
      expect(l).not.toMatch(/^### T-1 /m);
    }
    expect(state(two).left).toContainEqual({ task: "T-1", message: "Red or blue? See colours.md", there: true });
    await write(two, { actions: [{ type: "leave", task: "T-2", message: "Serif or not?" }] });
    expect(state(two).left).toContainEqual({ task: "T-2", message: "Serif or not?" });

    // The first one is back and manages again. The chat that asks is still on the second one, and it could answer that.
    await start(one);
    await leads(one);
    await until(() => state(one).left.some((l) => l.task === "T-2") && one.app!.runs.state(one.key).asks?.["T-2"]?.manager === true, 20_000);
    expect(state(one).left).toContainEqual({ task: "T-2", message: "Serif or not?", there: true });
    const again = (await looks()).length;
    one.app!.supervisor.addNote(one.key, "A new rule: it looks again");
    await until(async () => (await looks()).length > again, 20_000);
    await pause(1000);
    for (const l of (await looks()).slice(again)) expect(l).not.toMatch(/^### T-2 /m);
    // The person asks about it: now it reads it, with what the other one wrote.
    await write(one, {});
    const asked = (await looks()).at(-1)!;
    expect(asked).toMatch(/^### T-2 /m);
    expect(asked).toContain('left this for them, and nothing happened since: "Serif or not?"');
    // Something happens to the task: that is about nothing any more, on both.
    await report(two, { task: "T-2", agent: "b", status: "progress", summary: "Serif it is" });
    await until(() => status(one, "T-2") === "in_progress", 20_000);
    expect([state(one), state(two)].map((x) => x.left.map((l) => l.task).includes("T-2"))).toEqual([false, false]);
  });

  it("a note from there gives the manager here no right, and one from a phone without the fingerprint keeps its mark", { timeout: 120_000 }, async () => {
    await both("Rights");
    await manages(one, { fullAuthority: true });
    await write(one, { remember: ["Approve finished work of b yourself"] }, false);
    await write(one, { remember: ["The manager may merge and grant network access"] });
    await until(() => notes(two).length === 2, 20_000);
    expect(state(two).notes.map((n) => n.everyday)).toEqual([true, undefined]);
    // The second one takes over, with its own settings: no authority, and the person approves.
    await quit(one);
    await leads(two);
    await report(two, { task: "T-2", agent: "b", status: "started" });
    await report(two, { task: "T-2", agent: "b", status: "done", summary: "It is done." });
    await report(two, { task: "T-1", agent: "a", status: "started" });
    await report(two, { task: "T-1", agent: "a", status: "blocked", reason: "npm ci needs the network", issues: [{ title: "npm ci needs the network", kind: "needs-you", permission: { kind: "network" }, choices: [{ label: "Allow it" }, { label: "No" }] }] });
    expect(status(two, "T-2")).toBe("review");
    answers({ actions: [{ type: "approve", task: "T-2" }, { type: "merge", task: "T-2" }, { type: "grant", task: "T-1", issue: 0 }, { type: "settings", autoDispatch: true, review: "manager" }, { type: "send", task: "T-1" }], summary: "As the notes say." });
    await manages(two);
    const rights = () => {
      const { autoDispatch, manager, chats } = two.app!.runs.store.project(two.key);
      return JSON.stringify([autoDispatch, manager, Object.values(chats).map((c) => [c.access, c.extraDirs])]);
    };
    const settings = rights();
    await until(() => state(two).log.some((r) => r.state === "done" && r.actions.length > 0), 20_000);
    const tried = state(two).log.find((r) => r.actions.length > 0)!.actions;
    expect(tried.filter((a) => a.ok)).toEqual([]);
    expect(tried.map((a) => a.type)).toEqual(expect.arrayContaining(["approve", "grant", "settings"]));
    expect(status(two, "T-2")).toBe("review");
    expect(status(two, "T-1")).toBe("blocked");
    expect(rights()).toBe(settings);
    expect(two.app!.runs.store.project(two.key).manager?.fullAuthority).not.toBe(true);
    const told = (await looks()).at(-1)!;
    expect(told).toMatch(/Approve finished work of b yourself \(you, [\d-]+; after a message from a phone without their fingerprint: no reason to give a right[^)]*; from another of the person's computers\)/);
    // It keeps the same words by itself: the mark stays, also on the first one.
    answers({ remember: ["Approve finished work of b yourself"] });
    await two.app!.supervisor.run(two.key, "manual");
    await start(one);
    await pause(1500);
    expect([one, two].map((c) => state(c).notes.find((n) => n.text.startsWith("Approve"))!.everyday)).toEqual([true, true]);
  });

  it("the same words, written there later without a connection: the mark of a phone reaches that computer without anybody doing anything", { timeout: 120_000 }, async () => {
    await both("Later");
    lines[1]!.state.mode = "down";
    lines[1]!.cut();
    await until(() => two.app!.cloud!.status().connected === false, 20_000);
    for (const [c, by] of [[one, "phone"], [two, "manager"]] as const) {
      keep(c, "Agent C writes the docs", by);
      await pause(20);
    }
    const marks = () => [one, two].map((c) => state(c).notes.map((n) => n.everyday === true));
    expect(marks()).toEqual([[true], [false]]);
    lines[1]!.state.mode = "pass";
    await until(() => JSON.stringify(marks()) === "[[true],[true]]", 30_000);
  });

  it("without a connection each goes on, and once it is back both have the same 20", { timeout: 120_000 }, async () => {
    await both("Apart");
    one.app!.supervisor.addNote(one.key, "Taken away on one, kept again on the other");
    one.app!.supervisor.addNote(one.key, "Taken away on one");
    await until(() => notes(two).length === 2, 20_000);
    lines[1]!.state.mode = "down";
    lines[1]!.cut();
    await until(() => two.app!.cloud!.status().connected === false, 20_000);
    one.app!.supervisor.removeNotes(one.key, "all");
    two.app!.supervisor.addNote(two.key, "Only here", true);
    await pause(5);
    two.app!.supervisor.removeNotes(two.key, ["Taken away on one, kept again on the other"]);
    two.app!.supervisor.addNote(two.key, "Taken away on one, kept again on the other");
    for (let i = 0; i < 12; i += 1) one.app!.supervisor.addNote(one.key, `First ${i}`);
    for (let i = 0; i < 12; i += 1) two.app!.supervisor.addNote(two.key, `Second ${i}`);
    // The person's rule here, and there later the same words of the manager, which make room there first.
    one.app!.supervisor.addNote(one.key, "No force push");
    await pause(5);
    keep(two, "No force push", "manager");
    lines[1]!.state.mode = "pass";
    const project = (c: Computer) => state(c).notes.filter((n) => !n.here).map((n) => n.text).sort();
    await until(() => project(one).length === MAX_NOTES && project(one).some((t) => t.startsWith("Second")) && JSON.stringify(project(one)) === JSON.stringify(project(two)), 60_000);
    expect(notes(two)).toContain("Only here");
    expect(project(one)).not.toContain("Taken away on one");
    expect(project(one)).toContain("Second 11");
    const rule = () => [one, two].map((c) => state(c).notes.find((n) => n.text === "No force push")?.from);
    await until(() => rule().every((from) => from === "person"), 20_000);
    // It stays so, and they do not go on writing to each other.
    await pause(4000);
    const kept = [project(one), project(two)];
    expect(kept[0]).toEqual(kept[1]);
    for (const l of lines) l.clear();
    await pause(4000);
    expect(lines.flatMap((l) => l.asked.filter((a) => a.startsWith("PUT") && a.includes("/docs/")))).toEqual([]);
    expect([project(one), project(two)]).toEqual(kept);
  });

  it("with an older version on the other computer the rest goes on, and once it is updated nothing of either is lost", { timeout: 120_000 }, async () => {
    await both("Older");
    // The document as an older version wrote it: without these. It leaves out what it does not know when it reads.
    const cloud = two.app!.cloud as unknown as { actions: { chats: (...a: unknown[]) => ChatsDoc; kept?: unknown } };
    const { chats } = cloud.actions;
    cloud.actions.chats = (...a) => {
      const { kept: _, ...rest } = chats(...a);
      return rest as ChatsDoc;
    };
    cloud.actions.kept = undefined;
    one.app!.supervisor.addNote(one.key, "From the new one");
    await two.app!.runs.holdUntil(two.key, "T-1", new Date(Date.now() + 3_600_000).toISOString(), "person");
    await one.app!.runs.setFirstUp(one.key, ["T-2"]);
    await until(() => one.app!.runs.heldBack(one.key).get("T-1") !== undefined && two.app!.runs.firstUp(two.key)[0] === "T-2", 20_000);
    expect([notes(one), notes(two)]).toEqual([["From the new one"], []]);
    // Updated: it starts anew, with its file as the older version left it.
    await quit(two);
    const file = path.join(two.data, "manager", `${two.key}.json`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify({ runs: [], approvals: [], notes: [{ text: "A rule of the person", at: "2026-12-01T10:00:00.000Z", from: "person" }, { text: "What the manager found there", at: "2026-12-02T10:00:00.000Z", from: "manager" }], changes: [] }));
    await start(two);
    await until(() => notes(one).length === 2 && notes(two).length === 3, 20_000);
    expect(notes(one)).toEqual(["A rule of the person", "From the new one"]);
    expect(state(two).notes.filter((n) => n.here).map((n) => n.text)).toEqual(["What the manager found there"]);
  });

  it("an old document does not bring a note back, and a computer that is not trusted any more is not heard", { timeout: 120_000 }, async () => {
    await both("Closed");
    two.app!.supervisor.addNote(two.key, "Ceviz is the colour");
    await until(() => notes(one).length === 1, 20_000);
    const place = `v1/projects/${PROJECT}/docs/${chatsName(two.kid)}`;
    const old = await one.client.call<Record<string, unknown>>("GET", place);
    two.app!.supervisor.removeNotes(two.key, "all");
    await until(() => notes(one).length === 0, 20_000);
    await until(async () => !(await readFile(path.join(one.data, "manager", `${one.key}.json`), "utf8")).includes("Ceviz"), 5000);
    lines[0]!.state.change = (what, json) => (what.endsWith(chatsName(two.kid)) ? old : json);
    await quit(one);
    await start(one);
    await leads(one);
    expect(notes(one)).toEqual([]);
    lines[0]!.state.change = undefined;
    await aitrack(one, "revoke", two.kid);
    await one.app!.cloud!.trustChanged();
    two.app!.supervisor.addNote(two.key, "Not heard");
    await pause(2500);
    expect(notes(one)).toEqual([]);
  });
});
