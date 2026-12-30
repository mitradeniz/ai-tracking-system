import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { computeBoard, deviceCode, openContent, PHONE_LIMITS, plainQuestion, ProjectFileSchema, readChatsDoc, readPhoneBoard, REFUSED, WINDOW_ASKS, type AskedThere, type ChatsDoc, type CommandResult, type PhoneBoard, type TaskIssue, type TrackEvent, type Waiting } from "@aitrack/core";
import { askedThere, Asks, chatsName, filled } from "../src/cloud/asks.ts";
import { boardDoc, chatsDoc, notForManager, waitingNow, type BoardState } from "../src/cloud/board.ts";
import { cloudCommand } from "../src/cloud/cli.ts";
import { deviceKey, HubClient, NodeFiles } from "../src/cloud/node.ts";
import { HIDDEN } from "../src/cloud/words.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { GLANCE_MS } from "../src/runners/runs.ts";
import { go, readable, repo, startCounter, startHub, until, wholeLines, wordsIn, type TestHub } from "./hub.ts";

const NOW = Date.parse("2026-01-15T12:00:00.000Z");
const at = (minute: number) => new Date(NOW - 3_600_000 + minute * 60_000).toISOString();
const project = ProjectFileSchema.parse({
  format: "aitrack",
  version: 1,
  project: { id: "page", name: "Page" },
  settings: { requireApproval: true },
  agents: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
  tasks: [
    { id: "T1", title: "One", agent: "a", instructions: "PLAN-TEXT" },
    { id: "T2", title: "Two", agent: "b" },
  ],
});
const colour: TaskIssue = { title: "Red or orange?", detail: "Both are in /Users/somebody/site/tokens.css.", kind: "needs-you", fix: "FIX-PROMPT", choices: [{ label: "Red", reply: "REPLY-TEXT", recommended: true }, { label: "Orange", reply: "REPLY-TEXT" }] };
const right: TaskIssue = { title: "I need npm ci", kind: "needs-you", permission: { kind: "command", value: "npm ci" }, choices: [{ label: "Allow", reply: "yes" }, { label: "No", reply: "no" }] };

/** The state of a computer after these events of T1; "there": they happened on another one. */
function state(events: Array<Partial<TrackEvent> & { type: TrackEvent["type"] }>, more: { there?: boolean; manager?: boolean; left?: string; leads?: boolean; asks?: Record<string, AskedThere>; allow?: BoardState["allow"]; withPerson?: boolean; later?: string; provider?: string; glancing?: boolean } = {}): BoardState {
  const all = events.map((e, i) => ({ id: `e${i}`, ts: at(i), task: "T1", agent: "a", source: "runner", ...(more.there && { origin: "d_x" }), ...e })) as TrackEvent[];
  return {
    project,
    board: computeBoard(project, all),
    runners: { settings: { chats: { a: { provider: more.provider ?? "codex", sessionId: "s1" }, b: { provider: "claude" } }, ...(more.withPerson && { withPerson: { T1: { agent: "a", since: at(2) } } }), ...(more.later && { later: { T1: { at: more.later, by: "person" } } }) }, runs: [], windows: [], ...(more.leads === false && { lead: { here: false, name: "Studio" } }), ...(more.asks && { asks: more.asks }) } as unknown as BoardState["runners"],
    manager: { settings: { enabled: more.manager === true }, log: [], left: more.left ? [{ task: "T1", message: more.left }] : [] } as unknown as BoardState["manager"],
    ...(more.glancing && { glancing: () => true }),
    ...(more.allow && { allow: more.allow }),
  };
}
const asks = (...issues: TaskIssue[]) => [{ type: "started" as const }, { type: "blocked" as const, reason: "A question", message: "The form works.", issues }];
const stopped = [{ type: "started" as const }, { type: "blocked" as const }];

describe("what the chats on a computer ask, for the others", () => {
  it("has the question as the board has it, and nothing of the plan or of what an option tells the chat", () => {
    const s = state(asks(colour));
    const doc = chatsDoc(s);
    expect(doc.tasks).toEqual([{ id: "T1", status: "blocked", agent: "a", at: at(1), answer: true, manager: true, last: "The form works." }]);
    expect(doc.waiting).toEqual(boardDoc(s, NOW).waiting);
    expect(doc.waiting).toEqual([expect.objectContaining({ task: "T1", kind: "decision", question: "Red or orange?", detail: "Both are in tokens.css.", text: true })]);
    expect(JSON.stringify(doc)).not.toMatch(/PLAN-TEXT|FIX-PROMPT|REPLY-TEXT|somebody/);
    expect(readChatsDoc(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
  });

  it("says that something gives a right, without the options for it", () => {
    const doc = chatsDoc(state(asks(right)));
    // Here it has them: on this computer's own board, for the person's strong key.
    expect(boardDoc(state(asks(right)), NOW).waiting![0]!.choices).toHaveLength(2);
    expect(doc.waiting).toEqual([expect.objectContaining({ kind: "approval", question: "I need npm ci", detail: "npm ci", strong: true })]);
    expect(doc.waiting[0]).not.toHaveProperty("choices");
    expect(doc.tasks[0]).not.toHaveProperty("answer");
    // With an ordinary question beside it, that one can be answered.
    expect(chatsDoc(state(asks(right, colour))).tasks[0]).toMatchObject({ answer: true });
  });

  it("says which questions a manager elsewhere may answer: plain ones, that the person did not keep", () => {
    const may = (events: Parameters<typeof state>[0], more: Parameters<typeof state>[1] = {}) => {
      const s = state(events, { leads: false, ...more });
      const there = chatsDoc(s).tasks[0];
      // What it tells the others and what it goes by when an answer comes are the same.
      expect(there?.manager === true).toBe(notForManager(s, "T1") === undefined && there?.answer === true);
      return there?.manager === true;
    };
    const says = (title: string, more: Partial<TaskIssue> = {}) => may(asks({ title, kind: "needs-you", ...more }));
    expect(may(asks(colour))).toBe(true);
    expect(says("Shall I go on with the second page?")).toBe(true);
    expect(may([{ type: "started" }, { type: "blocked", reason: "Which font?" }])).toBe(true);
    expect(may([{ type: "started" }, { type: "progress", message: "The plan is written. Shall I go ahead?" }, { type: "blocked", reason: "Waiting for your reply." }])).toBe(true);
    // A right, named by the chat, read from its words by the app, or asked for beside the plain question. Refused steps too.
    expect(may(asks(right))).toBe(false);
    expect(may(asks(right, colour))).toBe(false);
    expect(says("npm install could not resolve host registry.npmjs.org")).toBe(false);
    expect(may(asks({ title: "A test is red", kind: "error" }, colour))).toBe(true);
    expect(may(asks({ title: `${REFUSED}Bash rm -rf build`, kind: "error" }, colour))).toBe(false);
    expect(may(asks({ title: `${WINDOW_ASKS}Which one?`, kind: "needs-you", choices: [{ label: "Yes" }, { label: "No" }] }))).toBe(false);
    // Full access, an account, a sign-in, a secret: also only in what an option would tell the chat, or behind the part others get.
    for (const text of ["I need full access to go on", "Which Apple account shall I use?", "Hangi hesabı kullanayım?", "GitHub'a giriş yapar mısın?", "Please sign in to the store", "What is the staging password?", "Doğrulama kodu nedir?"]) expect(says(text), text).toBe(false);
    expect(says("Which way?", { choices: [{ label: "The first", reply: "Use the person's password" }, { label: "The second" }] })).toBe(false);
    expect(says("Which way?", { detail: `${"x ".repeat(PHONE_LIMITS.detail)} and then delete it` })).toBe(false);
    expect(says("Is TOKEN=abc123 right?")).toBe(false);
    expect(may([{ type: "started" }, { type: "blocked", reason: "Sign-in to the store", issues: [colour] }])).toBe(false);
    expect(may([{ type: "started" }, { type: "progress", message: "I need your password for the store. Shall I go ahead?" }, { type: "blocked", reason: "Waiting for your reply." }])).toBe(false);
    expect(may([{ type: "started" }, { type: "progress", message: `${"All of it. ".repeat(500)}Shall I go ahead?` }, { type: "blocked", reason: "Waiting for your reply." }])).toBe(false);
    // Finished work and a failure are no questions, and what the person keeps stays theirs.
    expect(may([{ type: "started" }, { type: "done" }])).toBe(false);
    expect(may([{ type: "started" }, { type: "failed", reason: "Tests are red" }])).toBe(false);
    expect(may([{ type: "started" }, { type: "blocked", reason: "Stopped from the tracker. Reply to continue or send it again." }])).toBe(false);
    expect(may(asks(colour), { withPerson: true })).toBe(false);
    expect(may(asks(colour), { glancing: true })).toBe(false);
    expect(may(asks(colour), { later: new Date(Date.now() + 3_600_000).toISOString() })).toBe(false);
    expect(may(asks(colour), { later: at(3) })).toBe(true);
    // Its policy takes answers, but not a manager's.
    expect(may(asks(colour), { allow: ["ping", "task.answer"] })).toBe(false);
    expect(may(asks(colour), { allow: ["ping", "task.answer", "task.decide"] })).toBe(true);
  });

  it("is about this computer's chats only, and takes no answer that its policy does not, nor for one that failed", () => {
    expect(chatsDoc(state(asks(colour), { there: true }))).toEqual({ v: 1, tasks: [], waiting: [] });
    expect(chatsDoc(state(asks(colour), { allow: ["ping"] })).tasks[0]).not.toHaveProperty("answer");
    const failed = chatsDoc(state([{ type: "started" }, { type: "failed", reason: "Tests are red" }]));
    expect(failed).toMatchObject({ tasks: [{ status: "failed" }], waiting: [{ kind: "failed", question: "Tests are red" }] });
    expect(failed.tasks[0]).not.toHaveProperty("answer");
  });

  it("changes with whatever a chat does, and is as long with a question as without one", () => {
    const [one, two] = [chatsDoc(state([{ type: "started" }])), chatsDoc(state([{ type: "started" }, { type: "progress", message: "Half" }]))];
    expect([one.waiting, two.waiting]).toEqual([[], []]);
    expect(one).not.toEqual(two);
    const long = (d: ChatsDoc) => Buffer.byteLength(JSON.stringify(filled(d)));
    expect([long(one), long(two), long(chatsDoc(state(asks({ ...colour, title: "Kırmızı mı, turuncu mu? 🎨" }))))]).toEqual([4096, 4096, 4096]);
    expect(readChatsDoc(filled(one))).toEqual(one);
  });

  it("the manager is on and another computer manages the project: nobody but the person answers here", () => {
    const events = asks(colour);
    expect(waitingNow(state(events, { manager: true }))).toEqual([]);
    expect(waitingNow(state(events, { manager: true, leads: false }))).toHaveLength(1);
    expect(chatsDoc(state(events, { manager: true, leads: false })).waiting).toHaveLength(1);
    // Finished work too.
    expect(chatsDoc(state([{ type: "started" }, { type: "done" }], { manager: true, leads: false })).waiting).toMatchObject([{ kind: "review", choices: [{ act: "approve" }] }]);
  });
});

describe("what the chats on the other computers ask", () => {
  const doc = chatsDoc(state(asks(colour)));
  const board = state(stopped, { there: true }).board;
  const read = (d: ChatsDoc, b = board, kid = "d_x") => askedThere(b, new Map([[kid, d]]));

  it("is with the task that computer has, and with no other", () => {
    expect(read(doc)).toEqual({ T1: { computer: "d_x", waiting: doc.waiting, answer: true, manager: true, last: "The form works." } });
    // Another computer's word about it, a task that is here, one the chat went on with, another chat's.
    expect(read(doc, board, "d_y")).toEqual({});
    expect(read(doc, state(stopped).board)).toEqual({});
    expect(read(doc, state([{ type: "started" }], { there: true }).board)).toEqual({});
    expect(read({ ...doc, tasks: [{ ...doc.tasks[0]!, agent: "b" }] })).toEqual({});
    expect(read({ ...doc, waiting: [{ ...doc.waiting[0]!, agent: "b" }] })).toEqual({});
    expect(read({ ...doc, waiting: [{ ...doc.waiting[0]!, task: "T2" }] })).toEqual({});
    expect(read({ ...doc, tasks: [] })).toEqual({});
  });

  it("is cleaned here too, and never has options for what gives a right", () => {
    const w: Waiting = { ...doc.waiting[0]!, question: "Is API_KEY=abc123 right?", detail: "/Users/somebody/.ssh/key", note: `${"x".repeat(2000)}` };
    const [got] = read({ ...doc, waiting: [w] }).T1!.waiting;
    expect(got).toMatchObject({ question: `Is API_KEY=${HIDDEN} right?`, detail: "key" });
    expect(got!.note!.length).toBeLessThanOrEqual(PHONE_LIMITS.note);
    const strong = read({ ...doc, waiting: [{ ...w, strong: true, text: true }] }).T1!.waiting[0]!;
    expect(strong).toMatchObject({ strong: true });
    expect([strong.choices, strong.text]).toEqual([undefined, undefined]);
    // Options that read the same are none, and so are more than there can be.
    expect(read({ ...doc, waiting: [{ ...w, choices: [{ label: "/tmp/a/x" }, { label: "/tmp/b/x" }] }] }).T1!.waiting[0]!.choices).toBeUndefined();
    expect(read({ ...doc, waiting: [{ ...w, choices: ["1", "2", "3", "4", "5", "6"].map((label) => ({ label })) }] }).T1!.waiting[0]!.choices).toBeUndefined();
  });

  it("is the manager's only when it is a plain question by this computer's look too", () => {
    const [w] = doc.waiting;
    const of = (more: Partial<Waiting>, task: Partial<ChatsDoc["tasks"][number]> = {}) => read({ ...doc, tasks: [{ ...doc.tasks[0]!, ...task }], waiting: [{ ...w!, ...more }] }).T1!.manager;
    expect(of({})).toBe(true);
    // Whatever that computer says.
    expect(of({ strong: true })).toBeUndefined();
    expect([plainQuestion(w!), plainQuestion({ ...w!, strong: true })]).toEqual([true, false]);
    expect(of({ kind: "approval" })).toBeUndefined();
    expect(of({ kind: "signIn" })).toBeUndefined();
    expect(of({ need: "command" })).toBeUndefined();
    expect(of({ question: "Which account?" })).toBeUndefined();
    expect(of({ detail: "It needs full access." })).toBeUndefined();
    expect(of({ choices: [{ label: "Approve", act: "approve" }] })).toBeUndefined();
    expect(of({}, { answer: undefined })).toBeUndefined();
    expect(of({}, { manager: undefined })).toBeUndefined();
    expect(read({ ...doc, tasks: [{ ...doc.tasks[0]!, last: "Its key is in /Users/somebody/.ssh/key, API_KEY=abc123" }] }).T1!.last).toBe(`Its key is in key, API_KEY=${HIDDEN}`);
  });

  it("waits for nobody on the board while the manager answers it, and for the person once it left it to them", () => {
    const shown = (more: Parameters<typeof state>[1]) => {
      const b = boardDoc(state(stopped, { there: true, asks: read(doc), ...more }), NOW);
      return { waiting: b.waiting!, task: b.tasks[0]! };
    };
    const quiet = shown({ manager: true });
    expect(quiet.waiting).toEqual([]);
    expect(quiet.task).toMatchObject({ shown: "blocked", computer: "d_x" });
    expect(quiet.task).not.toHaveProperty("can");
    expect(shown({ manager: true, left: "Which red is yours to say." })).toMatchObject({ waiting: [{ question: "Red or orange?", note: "Which red is yours to say." }], task: { shown: "needs_you", can: ["task.answer"] } });
    // Not the manager's: it is off, or another computer manages the project.
    for (const more of [{ manager: false }, { manager: true, leads: false }]) expect(shown(more)).toMatchObject({ waiting: [{ question: "Red or orange?" }], task: { shown: "needs_you", can: ["task.answer"] } });
    expect(shown({ manager: true, asks: read({ ...doc, tasks: [{ ...doc.tasks[0]!, manager: undefined }] }) }).waiting).toHaveLength(1);
  });

  it("goes on the phone's board, marked as the person's, with the one button that does something there", () => {
    const s = state(stopped, { there: true, asks: read(doc) });
    const b = boardDoc(s, NOW);
    expect(b.waiting).toEqual(doc.waiting);
    expect(b.tasks[0]).toMatchObject({ shown: "needs_you", computer: "d_x", can: ["task.answer"] });
    expect(readPhoneBoard(JSON.parse(JSON.stringify(b)))).toEqual(b);
    // It is not this computer's to answer.
    expect(waitingNow(s)).toEqual([]);
    // Nothing known: as before.
    expect(boardDoc(state(stopped, { there: true }), NOW).waiting).toEqual([]);
  });

  it("of one that failed there only why, and what can be done is done here", () => {
    const failed = [{ type: "started" as const }, { type: "failed" as const, reason: "Tests are red" }];
    const there = chatsDoc(state(failed));
    const s = state([{ type: "started" }, { type: "failed" }], { there: true });
    const known = askedThere(s.board, new Map([["d_x", { ...there, tasks: [{ ...there.tasks[0]!, answer: true }] }]]));
    expect(known.T1).toEqual({ computer: "d_x", waiting: [expect.objectContaining({ kind: "failed", question: "Tests are red" })] });
    expect(known.T1!.waiting[0]).not.toHaveProperty("text");
    const own = boardDoc(s, NOW).waiting![0]!;
    const [w, ...more] = boardDoc({ ...s, runners: { ...s.runners, asks: known } }, NOW).waiting!;
    expect(more).toEqual([]);
    expect(own).not.toHaveProperty("question");
    expect(w).toEqual({ ...own, question: "Tests are red" });
  });

  it("stands in the order it was asked, and stays inside the limit", () => {
    const many = Array.from({ length: 60 }, (_, i): Waiting => ({ ...doc.waiting[0]!, id: `w_${String(i).padStart(22, "0")}`, since: at(60 - i) }));
    const all = boardDoc(state(stopped, { there: true, asks: { T1: { computer: "d_x", waiting: many } } }), NOW).waiting!;
    expect(all).toHaveLength(PHONE_LIMITS.waiting);
    expect(all.map((w) => w.since)).toEqual(all.map((w) => w.since).sort());
    expect(readChatsDoc({ v: 1, tasks: [], waiting: many })!.waiting).toHaveLength(PHONE_LIMITS.waiting);
  });

  it("leaves out what it cannot read, and is none of a later kind", () => {
    expect(readChatsDoc({ v: 1, tasks: [null, { id: "../x", status: "blocked" }, doc.tasks[0]], waiting: [7, { id: "short" }, doc.waiting[0]] })).toEqual(doc);
    for (const x of [null, 7, [], {}, { v: 2, tasks: [], waiting: [] }, { v: 1, tasks: {}, waiting: [] }, { v: 1, tasks: [] }]) expect(readChatsDoc(x)).toBeNull();
  });

  it("is taken from the computer whose place it is, while that one is trusted", async () => {
    let got: { by: string; body: unknown } | null = { by: "d_x", body: doc };
    let trusted = ["d_x", "d_y"];
    const asked: string[] = [];
    const asks = new Asks({ doc: (async (p: string, name: string) => (asked.push(`${p}/${name}`), got && { ...got, at: 0, seq: 1 })) as never }, () => trusted);
    // Signed by another one, though that is trusted too.
    expect(await asks.take("page", "d_y")).toBe(false);
    expect(asks.of("page").size).toBe(0);
    expect(await asks.take("page", "d_x")).toBe(true);
    expect(await asks.take("page", "d_x")).toBe(false);
    expect(asked[1]).toBe(`page/${chatsName("d_x")}`);
    expect(chatsName("d_x")).toMatch(/^chats-[0-9a-f]{32}$/);
    // One that does not open takes nothing away.
    got = null;
    expect(await asks.take("page", "d_x")).toBe(false);
    expect([...asks.of("page").keys()]).toEqual(["d_x"]);
    trusted = ["d_y"];
    expect(asks.of("page").size).toBe(0);
    expect([asks.forget(), asks.forget()]).toEqual([true, false]);
    trusted = ["d_x"];
    expect(asks.of("page").size).toBe(0);
  });
});

// Two apps with a data folder each, a phone, and the real Go hub: the acceptance of ATS-38-F1.
describe.skipIf(!go)("a chat on another computer asks", () => {
  type Phone = Awaited<ReturnType<TestHub["phone"]>>;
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
  const PROJECT = "asks-page";
  const token = "0123456789abcdef0123456789abcdef";
  const env = { ...process.env };
  const open: Array<() => Promise<void> | void> = [];
  let root: string;
  let dir: string;
  let hub: TestHub;
  /** Between the second computer and the hub. */
  let between: Awaited<ReturnType<typeof startCounter>>;
  let one: Computer;
  let two: Computer;
  let phone: Phone;
  let strong: Phone;
  let log: string;

  const computer = async (name: string, url: string, lead: "first" | "backup"): Promise<Computer> => {
    const data = path.join(dir, name);
    const files = new NodeFiles(path.join(data, "cloud"));
    const plan = path.join(dir, `${name}-plan`, "page.aitrack");
    await mkdir(files.dir, { recursive: true });
    await mkdir(path.dirname(plan), { recursive: true });
    await writeFile(files.config, JSON.stringify({ hub: url, hubId: "hub.test", name, lead }));
    await writeFile(plan, JSON.stringify({ format: "aitrack", version: 1, project: { id: PROJECT, name: "Asks" }, agents: ["here", "there"].map((id) => ({ id, name: id })), tasks: [{ id: "H-1", title: "Here", agent: "here" }, { id: "A-1", title: "There", agent: "there" }, { id: "A-2", title: "There too", agent: "there" }] }));
    const key = await deviceKey(files);
    return { name, kid: key.kid, code: await deviceCode(key.jwk), data, plan, client: new HubClient({ hub: hub.url, hubId: "hub.test", name }, key), key: "" };
  };
  const aitrack = (c: Computer, ...args: string[]) => cloudCommand([...args, "--data-dir", c.data]);
  const start = async (c: Computer, more: { managerDelayMs?: number; managerRetryMs?: number[] } = {}) => {
    c.app = await startServer({ port: 0, dataDir: c.data, projects: [c.plan], watch: false, controlToken: token, managerDelayMs: 60_000, ...more });
    c.key = c.app.manager.list()[0]!.key;
    await until(() => c.app!.cloud?.status().connected === true, 15_000);
  };
  const quit = async (c: Computer) => {
    await c.app?.close();
    c.app = undefined;
  };
  const post = async (c: Computer, at: string, body: object) => {
    const res = await fetch(`${c.app!.url}${at}`, { method: "POST", headers: { "content-type": "application/json", "x-aitrack-token": token }, body: JSON.stringify(body) });
    const json = (await res.json()) as Record<string, unknown>;
    expect(res.status, `${at}: ${JSON.stringify(json)}`).toBeLessThan(300);
    return json;
  };
  const status = (c: Computer, id: string) => c.app!.manager.context(c.key).board.byId.get(id)!.status;
  /** The person's chat asks, as its report says it. */
  const ask = async (c: Computer, task: string, agent: string, ...issues: TaskIssue[]) => {
    if (status(c, task) === "ready") await post(c, "/api/report", { project: PROJECT, task, agent, status: "started" });
    await post(c, "/api/report", { project: PROJECT, task, agent, status: "blocked", reason: "Karar bekliyor", summary: "Sayfa hazır.", issues });
  };
  const known = (c: Computer, task: string) => c.app!.runs.state(c.key).asks?.[task];
  /** What a computer knows of a question on the other one, once it does. */
  const asked = async (c: Computer, task: string, about: string) => {
    await until(() => known(c, task)?.waiting.some((w) => w.question === about) === true, 15_000);
    return known(c, task)!;
  };
  const board = async (by: Phone = phone) => readPhoneBoard((await by.reader.doc(PROJECT, "board").catch(() => null))?.body);
  const shown = async (task: string, about: string): Promise<{ w: Waiting; b: PhoneBoard }> => {
    let b: PhoneBoard | null = null;
    const find = () => b?.waiting?.find((w) => w.task === task && w.question === about);
    await until(async () => ((b = await board()), Boolean(find())), 15_000, 200);
    return { w: find()!, b: b! };
  };
  const send = async (from: Phone, to: Computer, action: "task.answer" | "task.reply" | "task.decide", args: object): Promise<CommandResult> => {
    const { enc, jwk } = to.client.key;
    const { jti } = await from.client.command({ kid: to.kid, enc }, PROJECT, action, args as Record<string, unknown>);
    let r: CommandResult | null = null;
    await until(async () => Boolean((r = await from.client.result(jti, { kid: to.kid, jwk }))), 15_000, 200);
    return r!;
  };
  /** It did what was sent. If not, the message has the code and the words it was refused with. */
  const taken = (r: CommandResult) => expect(r, `refused with "${r.code}": ${r.detail}`).toMatchObject({ ok: true });
  /** What chats were told, with the folder they work in. */
  const spoken = async () => (await wholeLines(log)).map((l) => JSON.parse(l) as { stdin: string; cwd: string }).map((l) => `${path.basename(l.cwd)}: ${l.stdin}`);
  const told = async () => (await spoken()).filter((l) => !l.includes("You are the manager of the project"));
  const prompts = async () => (await spoken()).filter((l) => l.includes("You are the manager of the project"));
  /** What the chat on the second computer was told. */
  const there = async () => (await told()).filter((l) => l.startsWith("Mini-plan: "));
  /** What a manager answers with from now on, whatever it is shown. */
  const decides = (...actions: object[]) => void (process.env.FAKE_MANAGER_ANSWER = JSON.stringify({ actions, summary: "Looked." }));
  const managerOn = (c: Computer, more: object = {}) => c.app!.supervisor.setSettings(c.key, { enabled: true, provider: "codex", binary: FAKE, ...more });
  /** A look that ended, the newest first, once there are this many. */
  const looks = async (c: Computer, n: number) => {
    const ended = () => c.app!.supervisor.state(c.key).log.filter((r) => r.state === "done");
    await until(() => ended().length >= n, 20_000);
    return ended();
  };
  /** An answer as a manager's, sent without asking the app here whether it may be: the other computer has to see to it. */
  const asManager = (from: Computer, to: Computer, args: object) =>
    (from.app!.cloud as unknown as { ask: (to: string, project: string, action: string, args: object, life: number) => Promise<CommandResult | null> }).ask(to.kid, PROJECT, "task.decide", args, 20_000);
  const leads = (c: Computer) => until(() => c.app!.runs.lead(c.key).here, 50_000);

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "aitrack-asks-"));
  });
  afterEach(async () => {
    for (const close of open.splice(0).reverse()) await close();
    for (const k of ["FAKE_LOG", "FAKE_SCENARIO", "FAKE_MANAGER_ANSWER", "AITRACK_NO_LOGIN_SHELL"]) if (env[k] === undefined) delete process.env[k];
  });
  afterAll(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  /** Both on, the first one manages, each trusts the other, and two phones that both trust. The chat "there" is set up on the second. */
  const both = async (name: string, more: Parameters<typeof start>[1] = {}) => {
    dir = path.join(root, name);
    await mkdir(dir);
    log = path.join(dir, "told.log");
    Object.assign(process.env, { FAKE_LOG: log, FAKE_SCENARIO: "done", AITRACK_NO_LOGIN_SHELL: "1" });
    hub = await startHub(dir);
    open.push(() => hub.stop());
    between = await startCounter(hub.url);
    open.push(() => between.stop());
    one = await computer("Studio", hub.url, "first");
    await one.client.register(hub.setupCode, "node");
    two = await computer("Mini", between.url, "backup");
    await two.client.register(undefined, "node");
    await aitrack(one, "approve", two.code, "--computer");
    await aitrack(two, "trust", one.code, "--computer");
    [phone, strong] = [await hub.phone("Pocket"), await hub.phone("Finger")];
    await phone.client.register(undefined, "app");
    await aitrack(one, "approve", phone.code);
    await strong.client.register(undefined, "app", true);
    await aitrack(one, "approve", strong.code, "--strong");
    // A right can be given with it on a computer only once the person said so there too.
    await aitrack(two, "trust", strong.code, "--strong");
    for (const p of [phone, strong]) {
      await p.trust.addLocal(one.client.key.jwk, "Studio", { enc: one.client.key.enc, kind: "node" });
      await p.trust.sync(await p.client.devices());
    }
    open.push(() => quit(one), () => quit(two));
    await start(one, more);
    await leads(one);
    await start(two, more);
    await until(() => two.app!.runs.lead(two.key).name === "Studio", 15_000);
    for (const [c, chat] of [[one, "here"], [two, "there"]] as const) await c.app!.runs.saveChat(c.key, chat, { provider: "codex", binary: FAKE, sessionId: "fake-session", workdir: path.dirname(c.plan) });
  };

  it("on the other's board and on the phone, and each answer reaches the chat that asked", { timeout: 90_000 }, async () => {
    await both("Answer");
    // Its manager is on, but does not manage the project.
    await two.app!.supervisor.setSettings(two.key, { enabled: true }).catch(() => undefined);
    await ask(two, "A-1", "there", colour);
    const { w, b } = await shown("A-1", "Red or orange?");
    expect(await asked(one, "A-1", "Red or orange?")).toMatchObject({ computer: two.kid, answer: true, waiting: [{ id: w.id, detail: "Both are in tokens.css." }] });
    expect(b.tasks.find((t) => t.id === "A-1")).toMatchObject({ shown: "needs_you", computer: two.kid, can: ["task.answer"] });
    // From the phone, to the computer the board names. The one that shows it cannot answer it.
    expect(await send(phone, one, "task.answer", { task: "A-1", id: w.id, choice: 1 })).toMatchObject({ ok: false, code: "gone" });
    taken(await send(phone, two, "task.answer", { task: "A-1", id: w.id, choice: 1 }));
    await until(async () => (await told()).length === 1, 15_000);
    expect((await told())[0]).toMatch(/^Mini-plan: [\s\S]*Red or orange\?[\s\S]*Orange[\s\S]*REPLY-TEXT/);
    await until(() => status(one, "A-1") === "done", 15_000);
    await until(() => known(one, "A-1") === undefined, 15_000);
    await until(async () => (await board())?.waiting?.length === 0, 15_000, 200);
    // Once: the same answer again finds no question, and that computer knows that nobody else has it.
    expect(await send(phone, two, "task.answer", { task: "A-1", id: w.id, choice: 0 })).toMatchObject({ ok: false, code: "gone" });
    expect(await send(phone, two, "task.answer", { task: "H-1", id: w.id, choice: 0 })).toMatchObject({ ok: false, code: "elsewhere" });

    // The other way round, answered on the computer's own screen: the first one's chat asks, the person is at the second.
    await ask(one, "H-1", "here", { ...colour, title: "Which font?" });
    const there = await asked(two, "H-1", "Which font?");
    const id = there.waiting[0]!.id;
    expect(there.computer).toBe(one.kid);
    const at = (task: string) => `/api/projects/${two.key}/tasks/${task}/answer`;
    expect(await post(two, at("H-1"), { id: `${id}x`, text: "Serif" })).toEqual({ answered: "gone" });
    expect(await post(two, at("H-1"), { id, text: "Serif, please" })).toEqual({ answered: "sent" });
    await until(async () => (await told()).length === 2, 15_000);
    expect((await told())[1]).toMatch(/^Studio-plan: [\s\S]*Serif, please/);
    await until(() => status(two, "H-1") === "done" && known(two, "H-1") === undefined, 15_000);
    expect(await told()).toHaveLength(2);
  });

  it("the hub, a phone and a computer that was taken out cannot read it", { timeout: 90_000 }, async () => {
    await both("Closed");
    const third = await computer("third", hub.url, "backup");
    await third.client.register(undefined, "node");
    await aitrack(one, "approve", third.code, "--computer");
    // It reads as a computer of the person does, with its own keys.
    const reads = async () => {
      const eyes = await hub.phone("third/cloud");
      await eyes.trust.addLocal(one.client.key.jwk, "Studio", { enc: one.client.key.enc, kind: "node" });
      await eyes.trust.addLocal(two.client.key.jwk, "Mini", { enc: two.client.key.enc, kind: "node" });
      return eyes;
    };
    const eyes = await reads();
    expect(eyes.key.kid).toBe(third.kid);
    await until(() => two.app!.cloud!.trust.get(third.kid) !== undefined, 15_000);
    const of = (who: Phone) => who.reader.doc(PROJECT, chatsName(two.kid)).catch(() => null);
    const has = (doc: unknown, text: string) => JSON.stringify(doc ?? null).includes(text);
    await ask(two, "A-1", "there", { ...colour, title: "Kehribar mı, turkuaz mı?" });
    await until(async () => has(await of(eyes), "turkuaz"), 15_000, 200);
    await shown("A-1", "Kehribar mı, turkuaz mı?");
    // The phone has the words from the board of the computer it trusts, and this document opens for no phone.
    for (const p of [phone, strong]) expect(await of(p)).toBeNull();

    // Taken out on the first computer: the second one hears of it, and what is asked from then on has another key.
    await aitrack(one, "revoke", third.kid);
    await until(() => two.app!.cloud!.trust.get(third.kid) === undefined, 20_000);
    await ask(two, "A-1", "there", { ...colour, title: "Zümrüt mü, safir mi?" });
    await asked(one, "A-1", "Zümrüt mü, safir mi?");
    // What the hub hands out now, given to it all the same: it does not open with the keys it has.
    const raw = await one.client.call<{ body: { n: string } }>("GET", `v1/projects/${PROJECT}/docs/${chatsName(two.kid)}`);
    const keys = JSON.parse(await readFile(path.join(third.data, "cloud", "keys.json"), "utf8")) as { theirs: Record<string, Record<string, Array<{ id: string; key: string }>>> };
    const had = keys.theirs[PROJECT]![two.kid]!;
    expect(had.length).toBeGreaterThan(0);
    for (const key of had) expect(await openContent(raw.body, PROJECT, `doc:${chatsName(two.kid)}`, () => two.client.key.jwk, () => key as never)).toBeNull();

    const disk = readable(await hub.disk());
    expect(wordsIn(disk, ["Kehribar", "turkuaz", "Zümrüt", "safir", "tokens.css", "Orange", "Karar bekliyor"])).toEqual([]);
    // It is in what was looked through.
    expect(disk).toContain(raw.body.n);
  });

  it("what one asks that was taken out is gone from the board, and it takes no answer to a chat elsewhere", { timeout: 90_000 }, async () => {
    await both("Out");
    await ask(two, "A-1", "there", colour);
    await ask(one, "H-1", "here", { ...colour, title: "Which font?" });
    await shown("A-1", "Red or orange?");
    const { waiting } = await asked(two, "H-1", "Which font?");
    await aitrack(one, "revoke", two.kid);
    await until(() => known(one, "A-1") === undefined, 20_000);
    await until(async () => (await board())?.waiting?.every((w) => w.task !== "A-1") === true, 15_000, 200);
    // It still has the question, and knows how to ask: nothing comes of it.
    const answered = await post(two, `/api/projects/${two.key}/tasks/H-1/answer`, { id: waiting[0]!.id, choice: 0 });
    expect(answered.answered).not.toBe("sent");
    await new Promise((r) => setTimeout(r, 500));
    expect(await told()).toEqual([]);
    expect(status(one, "H-1")).toBe("blocked");
  });

  it("what gives a right is seen everywhere and answered at its computer only", { timeout: 120_000 }, async () => {
    await both("Right");
    await ask(two, "A-1", "there", right);
    const { w, b } = await shown("A-1", "I need npm ci");
    expect(w).toMatchObject({ kind: "approval", detail: "npm ci", strong: true });
    expect(w).not.toHaveProperty("choices");
    expect(b.tasks.find((t) => t.id === "A-1")).not.toHaveProperty("can");
    await asked(one, "A-1", "I need npm ci");
    expect(await post(one, `/api/projects/${one.key}/tasks/A-1/answer`, { id: w.id, choice: 0 })).toEqual({ answered: "gone" });
    // Sent all the same, also by the key that asks for the person, as an option and as words.
    for (const from of [phone, strong]) {
      expect(await send(from, two, "task.answer", { task: "A-1", id: w.id, choice: 0 })).toMatchObject({ ok: false, code: "strong" });
      expect(await send(from, two, "task.reply", { task: "A-1", text: "yes, do it" })).toMatchObject({ ok: false, code: "strong" });
    }
    expect(await two.app!.cloud!.answerThere(two.key, one.kid, { task: "A-1", id: w.id, choice: 0 })).toBe("gone");
    expect(await one.app!.cloud!.answerThere(one.key, two.kid, { task: "A-1", id: w.id, choice: 0 })).toBe("strong");
    expect(await told()).toEqual([]);
    // Once that computer manages the project, the phone reads it there: its own board, with the options.
    await quit(one);
    await leads(two);
    await until(async () => (await board(strong))?.waiting?.some((x) => x.id === w.id && x.choices?.length === 2) === true, 20_000, 200);
    expect(await send(phone, two, "task.answer", { task: "A-1", id: w.id, choice: 0 })).toMatchObject({ ok: false, code: "strong" });
    taken(await send(strong, two, "task.answer", { task: "A-1", id: w.id, choice: 0 }));
    await until(async () => (await told()).length === 1, 15_000);
  });

  it("while its computer is off the question stays, and nothing is sent; an answer that got lost may be sent again", { timeout: 120_000 }, async () => {
    await both("Off");
    await ask(two, "A-1", "there", colour);
    const { id } = (await asked(one, "A-1", "Red or orange?")).waiting[0]!;
    const at = `/api/projects/${one.key}/tasks/A-1/answer`;
    await quit(two);
    expect(await post(one, at, { id, text: "Red" })).toEqual({ answered: "off" });
    // Also for one that was not on when it was asked: the hub has it.
    await quit(one);
    await start(one);
    expect((await asked(one, "A-1", "Red or orange?")).waiting[0]!.id).toBe(id);
    // One that does not manage the project reads what was asked while it was off.
    await ask(one, "H-1", "here", { ...colour, title: "Which font?" });
    await until(async () => (await one.client.call<{ rev?: number }>("GET", `v1/projects/${PROJECT}/docs/${chatsName(one.kid)}`)).rev !== undefined, 10_000);
    await one.app!.cloud!.publishAll();
    await start(two);
    await asked(two, "H-1", "Which font?");
    await until(async () => (await post(one, at, { id: "w_0000000000000000000000", text: "x" })).answered === "gone");
    expect(await told()).toEqual([]);

    // The answer arrives, and the word of it does not come back.
    const cloud = one.app!.cloud as unknown as { ask: (to: string, project: string, action: string, ...rest: unknown[]) => Promise<unknown> };
    const really = cloud.ask.bind(cloud);
    cloud.ask = async (...a) => (await really(...a), a[2] === "ping" ? { ok: true, detail: "pong" } : null);
    expect(await post(one, at, { id, text: "Red" })).toEqual({ answered: "unknown" });
    cloud.ask = really;
    await until(async () => (await told()).length === 1, 15_000);
    expect(["gone", "busy"]).toContain((await post(one, at, { id, text: "Red" })).answered);
    await until(() => status(one, "A-1") === "done", 15_000);
    expect(await told()).toHaveLength(1);

    // The screen here is told at once, also of what comes with no event: that its chat takes no answer now, and that it was taken out.
    await ask(two, "A-2", "there", colour);
    expect(await asked(one, "A-2", "Red or orange?")).toMatchObject({ answer: true });
    const toldOf = async (what: () => boolean, change: () => Promise<unknown>) => {
      let [seen, news] = [0, 0];
      const heard = () => void (news ||= what() ? performance.now() : 0);
      one.app!.runs.on("runners", heard);
      await change();
      await until(what, 20_000, 10);
      seen = performance.now();
      await until(() => news > 0, 20_000, 10);
      one.app!.runs.off("runners", heard);
      expect(news - seen).toBeLessThan(1500);
    };
    await toldOf(() => known(one, "A-2")?.answer === undefined, () => two.app!.runs.saveChat(two.key, "there", { provider: "manual" }));
    await quit(two);
    // Not by the look at who is on, which comes now and then and would tell it too.
    Object.assign(one.app!.cloud!, { lookWhoIsOn: async () => undefined });
    await toldOf(() => known(one, "A-2") === undefined, () => aitrack(one, "revoke", two.kid));
  });

  it("the manager of the project answers a plain question there once, and it closes on both", { timeout: 90_000 }, async () => {
    await both("Manager", { managerDelayMs: 100 });
    decides({ type: "choose", task: "A-1", issue: 0, choice: 1 });
    await ask(two, "A-1", "there", colour);
    expect(await asked(one, "A-1", "Red or orange?")).toMatchObject({ manager: true, last: "Sayfa hazır." });
    // Off, it looks at nothing. The person asks it all the same: that task is not among those it may act on.
    await one.app!.supervisor.setSettings(one.key, { enabled: false, provider: "codex", binary: FAKE });
    await one.app!.supervisor.message(one.key, "Answer A-1", { strong: true });
    expect((await looks(one, 1))[0]!.actions).toMatchObject([{ type: "choose", task: "A-1", ok: false }]);
    expect(await there()).toEqual([]);
    expect((await prompts())[0]).toMatch(/^A-1 \|.*ON ANOTHER COMPUTER \(Mini\).*do nothing on it/m);

    await managerOn(one);
    expect((await looks(one, 2))[0]).toMatchObject({ trigger: "auto", forYou: [], actions: [{ type: "choose", task: "A-1", ok: true, detail: "Red or orange? → Orange" }] });
    await until(async () => (await there()).length === 1, 15_000);
    expect((await there())[0]).toMatch(/Red or orange\?[\s\S]*Orange[\s\S]*REPLY-TEXT/);
    const [, prompt] = await prompts();
    expect(prompt).toMatch(/^### A-1 · There · chat there ON ANOTHER COMPUTER \(Mini\) · blocked · IT ASKS/m);
    expect(prompt).toContain("Last message: Sayfa hazır.\nQuestions:\n  [0] Red or orange? — Both are in tokens.css. | options: [0] Red (recommended), [1] Orange");
    expect(prompt).toMatch(/^A-1 \|.*answer what it asks \(under ATTENTION\), and do nothing else on it/m);
    await until(() => status(one, "A-1") === "done" && known(one, "A-1") === undefined, 15_000);
    // In the task's history on the computer it is on.
    const notes = (c: Computer, task: string) => c.app!.manager.context(c.key).board.byId.get(task)!.runtime.history.flatMap((e) => (e.type === "note" ? [e.message] : []));
    expect(notes(two, "A-1")).toContain('Manager: chose "Orange" for "Red or orange?"');
    // The manager's words: the task did not become the person's by them.
    expect(two.app!.runs.withPerson(two.key).size).toBe(0);

    // In words. The person was asked neither time.
    decides({ type: "reply", task: "A-2", text: "Yes, the second page too." });
    await until(async () => (await board())?.waiting?.length === 0, 15_000, 200);
    const asking = new Set<string | undefined>();
    const watch = setInterval(() => void board().then((b) => b?.waiting?.forEach((w) => asking.add(w.question ?? w.kind))), 100);
    await ask(two, "A-2", "there", { title: "Shall I go on with the second page?", kind: "needs-you" });
    await until(async () => (await there()).length === 2, 20_000);
    expect((await there())[1]).toMatch(/^Mini-plan: Yes, the second page too\./);
    await until(() => status(one, "A-2") === "done", 15_000);
    clearInterval(watch);
    expect([...asking]).toEqual([]);
    expect(notes(two, "A-2")).toContain("Manager: replied — Yes, the second page too.");
    // Nothing is left to decide: no more looks at it.
    await new Promise((r) => setTimeout(r, 700));
    expect((await prompts()).filter((l) => /^### A-/m.test(l))).toHaveLength(2);
    expect(await there()).toHaveLength(2);
  });

  it("what gives a right, or is about an account, waits for the person whatever a manager says", { timeout: 90_000 }, async () => {
    await both("ManagerRight", { managerDelayMs: 100 });
    decides({ type: "choose", task: "A-1", issue: 0, choice: 0 }, { type: "reply", task: "A-2", text: "Yes, do it." });
    await ask(two, "A-1", "there", right);
    // A plain one, but its chat asks for a right in another task: it would take a "yes" for that too.
    await ask(two, "A-2", "there", colour);
    await managerOn(one, { fullAuthority: true });
    const first = (await shown("A-1", "I need npm ci")).w;
    const second = (await shown("A-2", "Red or orange?")).w;
    expect([(await asked(one, "A-1", "I need npm ci")).manager, (await asked(one, "A-2", "Red or orange?")).manager]).toEqual([undefined, undefined]);
    await one.app!.supervisor.message(one.key, "Answer A-1 and A-2", { strong: true });
    expect((await looks(one, 1))[0]!.actions).toMatchObject([{ task: "A-1", ok: false }, { task: "A-2", ok: false }]);
    // Sent all the same: that computer refuses it.
    expect(await one.app!.cloud!.answerThere(one.key, two.kid, { task: "A-1", id: first.id, choice: 0 }, "manager")).toBe("refused");
    for (const args of [{ task: "A-1", id: first.id, choice: 0 }, { task: "A-1", id: first.id, text: "Yes" }, { task: "A-2", id: second.id, choice: 0 }, { task: "A-2", id: second.id, text: "Yes" }])
      expect(await asManager(one, two, args)).toMatchObject({ ok: false, code: "refused", detail: expect.stringContaining("the person answers this themselves") });
    // Without the right beside it: an account.
    await ask(two, "A-1", "there", { title: "Which Apple account shall I use?", kind: "needs-you", choices: [{ label: "The old one" }, { label: "The new one" }] });
    const { id } = (await asked(one, "A-1", "Which Apple account shall I use?")).waiting[0]!;
    expect(known(one, "A-1")).not.toHaveProperty("manager");
    expect(await asManager(one, two, { task: "A-1", id, choice: 0 })).toMatchObject({ ok: false, code: "refused" });
    expect(await there()).toEqual([]);
    // The one beside it is the manager's now, and only that.
    await until(() => known(one, "A-2")?.manager === true, 15_000);
    await until(async () => (await there()).length === 1, 20_000);
    expect((await there())[0]).toContain("Yes, do it.");
    expect(status(two, "A-1")).toBe("blocked");
    // The person answers what waited for them, once the chat is free: while it still works on the other task it takes no
    // answer ("busy"), and it was told of that task a moment before it is done with it.
    await until(() => !two.app!.runs.isBusy(two.key, "there"), 20_000);
    taken(await send(phone, two, "task.answer", { task: "A-1", id, choice: 1 }));
  });

  it("no manager answers but the one of the computer that manages the project", { timeout: 90_000 }, async () => {
    await both("ManagerElsewhere", { managerDelayMs: 100 });
    decides({ type: "choose", task: "H-1", issue: 0, choice: 0 });
    await ask(one, "H-1", "here", colour);
    expect(await asked(two, "H-1", "Red or orange?")).toMatchObject({ computer: one.kid });
    const { id } = known(two, "H-1")!.waiting[0]!;
    // The second one's manager is on, and is asked by the person.
    await managerOn(two, { fullAuthority: true });
    await two.app!.supervisor.message(two.key, "Answer H-1", { strong: true });
    expect((await looks(two, 1))[0]!.actions).toMatchObject([{ task: "H-1", ok: false }]);
    // It was not even shown the question, and nothing is sent.
    expect((await prompts())[0]).toMatch(/^H-1 \|.*ON ANOTHER COMPUTER \(Studio\).*do nothing on it/m);
    const cloud = two.app!.cloud as unknown as { ask: (...a: unknown[]) => Promise<unknown> };
    const [ask0, sent] = [cloud.ask, [] as unknown[]];
    cloud.ask = (...a) => (sent.push(a[2]), ask0.apply(cloud, a));
    expect(await two.app!.cloud!.answerThere(two.key, one.kid, { task: "H-1", id, choice: 0 }, "manager")).toBe("refused");
    expect(sent).toEqual([]);
    cloud.ask = ask0;
    expect(await asManager(two, one, { task: "H-1", id, choice: 0 })).toMatchObject({ ok: false, code: "elsewhere" });
    // A third computer that both trust, to the one that does not manage it either; and the phones, which are no computer.
    const third = await computer("third", hub.url, "backup");
    await third.client.register(undefined, "node");
    await aitrack(one, "approve", third.code, "--computer");
    await until(() => two.app!.cloud!.trust.get(third.kid) !== undefined, 15_000);
    await ask(two, "A-1", "there", colour);
    const theirs = (await asked(one, "A-1", "Red or orange?")).waiting[0]!.id;
    const { jti } = await third.client.command({ kid: two.kid, enc: two.client.key.enc }, PROJECT, "task.decide", { task: "A-1", id: theirs, choice: 0 });
    let r: CommandResult | null = null;
    await until(async () => Boolean((r = await third.client.result(jti, { kid: two.kid, jwk: two.client.key.jwk }))), 15_000, 200);
    expect(r).toMatchObject({ ok: false, code: "elsewhere" });
    for (const p of [phone, strong]) expect(await send(p, two, "task.decide", { task: "A-1", id: theirs, choice: 0 })).toMatchObject({ ok: false, code: "refused" });
    // The policy of that computer has the last word.
    await writeFile(new NodeFiles(path.join(two.data, "cloud")).policy, JSON.stringify({ allow: ["ping", "task.answer"] }));
    expect(await asManager(one, two, { task: "A-1", id: theirs, choice: 0 })).toMatchObject({ ok: false, code: "refused" });
    await until(() => known(one, "A-1")?.manager === undefined && known(one, "A-1")?.answer === true, 20_000);
    expect(await told()).toEqual([]);
    expect([status(one, "H-1"), status(two, "A-1")]).toEqual(["blocked", "blocked"]);
  });

  it("the person was first: the manager's answer comes to nothing, and what the person keeps is theirs", { timeout: 120_000 }, async () => {
    await both("ManagerSecond", { managerDelayMs: 100 });
    decides({ type: "choose", task: "A-1", issue: 0, choice: 1 });
    await ask(two, "A-1", "there", colour);
    const { id } = (await asked(one, "A-1", "Red or orange?")).waiting[0]!;
    // On the phone, while the manager's answer is on its way.
    const really = one.app!.runs.answerThere;
    one.app!.runs.answerThere = async (...a) => {
      taken(await send(phone, two, "task.answer", { task: "A-1", id, choice: 0 }));
      return really(...a);
    };
    await managerOn(one);
    expect((await looks(one, 1))[0]!.actions).toMatchObject([{ type: "choose", task: "A-1", ok: true, detail: expect.stringContaining("nothing was sent") }]);
    one.app!.runs.answerThere = really;
    await until(() => status(one, "A-1") === "done", 15_000);
    expect(await there()).toHaveLength(1);
    expect((await there())[0]).toContain("Red");
    expect((await there())[0]).not.toContain('"Orange"');

    // Both at the same moment: one of them.
    await one.app!.supervisor.setSettings(one.key, { enabled: false });
    await ask(two, "A-2", "there", colour);
    const next = (await asked(one, "A-2", "Red or orange?")).waiting[0]!.id;
    const got = await Promise.all([asManager(one, two, { task: "A-2", id: next, choice: 1 }), send(phone, two, "task.answer", { task: "A-2", id: next, choice: 0 })]);
    expect(got.filter((r) => r!.ok)).toHaveLength(1);
    expect(["gone", "busy"]).toContain(got.find((r) => !r!.ok)!.code);
    await until(() => status(one, "A-2") === "done", 15_000);
    expect(await there()).toHaveLength(2);
  });

  it("a task the person works on there is theirs until they hand it back", { timeout: 90_000 }, async () => {
    await both("ManagerWithPerson", { managerDelayMs: 100 });
    decides({ type: "reply", task: "A-1", text: "Red." });
    await ask(two, "A-1", "there", colour);
    await two.app!.runs.setWithPerson(two.key, "A-1", true);
    await until(() => known(one, "A-1") !== undefined && known(one, "A-1")!.manager === undefined, 15_000);
    await managerOn(one);
    const { w } = await shown("A-1", "Red or orange?");
    expect(await asManager(one, two, { task: "A-1", id: w.id, text: "Red." })).toMatchObject({ ok: false, code: "refused" });
    // Handed back, but they just asked its chat how it goes: it is left alone while they read the answer.
    const { glances } = two.app!.runs as unknown as { glances: Map<string, { agent: string; at: number; answered?: number }> };
    // In one moment: that it was handed back, the other one hears at once.
    const back = two.app!.runs.setWithPerson(two.key, "A-1", false);
    glances.set(`${two.key}\u0000A-1`, { agent: "there", at: Date.now(), answered: Date.now() });
    await back;
    expect(await asManager(one, two, { task: "A-1", id: w.id, text: "Red." })).toMatchObject({ ok: false, code: "refused", detail: expect.stringContaining("how it goes") });
    expect(await there()).toEqual([]);
    expect(await prompts()).toEqual([]);
    // They have read it: nothing happens there then, and still it is the manager's again, and off the phone's list.
    glances.clear();
    glances.set(`${two.key}\u0000A-1`, { agent: "there", at: Date.now(), answered: Date.now() - GLANCE_MS + 6000 });
    two.app!.runs.emit("runners", { key: two.key });
    await until(async () => (await there()).length === 1, 20_000);
    expect((await there())[0]).toContain("Red.");
    await until(async () => (await board())?.waiting?.length === 0, 15_000, 200);
  });

  it("an answer that does not get there is decided again a few times, and then it is the person's", { timeout: 90_000 }, async () => {
    await both("ManagerUnheard", { managerDelayMs: 50, managerRetryMs: [1200] });
    decides({ type: "reply", task: "A-1", text: "Red, please." });
    await ask(two, "A-1", "there", colour);
    await asked(one, "A-1", "Red or orange?");
    // Its computer is off: nobody looks at it, and it comes back by itself.
    const [computer, really] = [one.app!.runs.computer, one.app!.runs.answerThere];
    one.app!.runs.computer = (...a) => ({ ...computer(...a), on: false });
    await managerOn(one);
    await new Promise((r) => setTimeout(r, 600));
    expect(await prompts()).toEqual([]);
    one.app!.runs.computer = computer;
    let sent = 0;
    one.app!.runs.answerThere = async () => ((sent += 1), "unknown");
    one.app!.cloud!.onComputers();
    const log = await looks(one, 3);
    expect(log.map((r) => r.forYou.length)).toEqual([1, 0, 0]);
    for (const n of [0, 1]) expect(Date.parse(log[n]!.startedAt) - Date.parse(log[n + 1]!.endedAt!)).toBeGreaterThan(1000);
    expect(log[2]!.actions).toMatchObject([{ ok: false, detail: expect.stringContaining("Not now: Mini did not say") }]);
    // On the phone with why, and the manager does not look at it again by itself.
    await until(async () => (await board())?.waiting?.some((w) => w.task === "A-1" && /3 tries/.test(w.note ?? "")) === true, 15_000, 200);
    await new Promise((r) => setTimeout(r, 700));
    expect([sent, (await prompts()).length]).toEqual([3, 3]);
    // It stays theirs when the app starts again; another question is a new one.
    one.app!.runs.answerThere = really;
    await quit(one);
    await start(one, { managerDelayMs: 50 });
    await leads(one);
    await asked(one, "A-1", "Red or orange?");
    await shown("A-1", "Red or orange?");
    await new Promise((r) => setTimeout(r, 700));
    expect([await there(), (await prompts()).length]).toEqual([[], 3]);
    await ask(two, "A-1", "there", { ...colour, title: "Which font?" });
    await until(async () => (await there()).length === 1, 20_000);
    await until(() => status(one, "A-1") === "done", 15_000);
  });

  it("without another computer nothing of it goes out, and with one that the policy leaves out neither", { timeout: 90_000 }, async () => {
    dir = path.join(root, "Alone");
    await mkdir(dir);
    hub = await startHub(dir);
    open.push(() => hub.stop());
    one = await computer("Studio", hub.url, "first");
    await one.client.register(hub.setupCode, "node");
    open.push(() => quit(one));
    await start(one);
    await leads(one);
    await ask(one, "H-1", "here", colour);
    const docs = async (c: Computer) => (await one.client.call<{ rev?: number }>("GET", `v1/projects/${PROJECT}/docs/${chatsName(c.kid)}`)).rev ?? 0;
    await one.app!.cloud!.publishAll();
    expect(await docs(one)).toBe(0);
    // One comes: it is told what waits here already.
    two = await computer("Mini", hub.url, "backup");
    await two.client.register(undefined, "node");
    await aitrack(one, "approve", two.code, "--computer");
    await aitrack(two, "trust", one.code, "--computer");
    open.push(() => quit(two));
    await start(two);
    await asked(two, "H-1", "Red or orange?");
    // Left out later: what was there is replaced, and the other one shows it no more.
    await writeFile(new NodeFiles(path.join(one.data, "cloud")).policy, JSON.stringify({ allow: ["ping"], projects: ["another"] }));
    await until(() => known(two, "H-1") === undefined, 25_000);
  });
});
