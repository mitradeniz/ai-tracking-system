import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boxJson, newPayload, signEnvelope, type CommandAction, type Envelope } from "@aitrack/core";
import { Lanes } from "../src/cloud/lanes.ts";
import { CommandRunner, DEFAULT_POLICY, deviceKey, NodeFiles, TrustStore, type CommandRun, type NodeActions } from "../src/cloud/node.ts";
import { Refusal, type TaskActions } from "../src/cloud/tasks.ts";
import { noTasks, until } from "./hub.ts";

const MIN = 60_000;

/** Longer than anything takes here that waits for nothing: time for what must not happen. */
const aMoment = () => new Promise((r) => setTimeout(r, 60));

describe("lanes", () => {
  it("do what is in one lane in its order, and what is in different ones at the same time", async () => {
    const lanes = new Lanes();
    const did: string[] = [];
    let go = () => undefined as void;
    const slow = lanes.enter(["a"], async (waited) => {
      await new Promise<void>((r) => (go = r));
      did.push(`slow ${waited}`);
    });
    const next = lanes.enter(["a", "b"], async (waited) => void did.push(`next ${waited}`));
    const last = lanes.enter(["b"], async (waited) => void did.push(`last ${waited}`));
    await lanes.enter(["c"], async (waited) => void did.push(`other ${waited}`));
    // It waits for a lane, and nothing waits for it.
    const beside = lanes.enter([], async () => void did.push("beside"), ["a"]);
    await aMoment();
    expect(did).toEqual(["other false"]);
    go();
    await Promise.all([slow, next, last, beside]);
    expect(did.slice(0, 2)).toEqual(["other false", "slow false"]);
    expect(did.indexOf("last true")).toBeGreaterThan(did.indexOf("next true"));
  });

  it("go on after something that failed, and are gone once they are empty", async () => {
    const lanes = new Lanes();
    const fails = lanes.enter(["a"], async () => {
      throw new Error("no");
    });
    const next = lanes.enter(["a"], async () => "yes");
    await expect(fails).rejects.toThrow("no");
    expect(await next).toBe("yes");
    await until(() => lanes.tail(["a"]) === undefined);
  });
});

describe("commands that come while another one takes long", () => {
  /** What the app was told to do, and what it did to the end. */
  let began: string[];
  let ended: string[];
  /** What does not end before the test says so; by what stands in "began". */
  let held: Map<string, () => void>;
  let hold: Set<string>;
  let runner: CommandRunner;
  let trust: TrustStore;
  let allow: CommandAction[];
  let seen: string;
  let keys: Awaited<ReturnType<typeof deviceKey>>[];
  /** Whether a chat is at work, by task: what there is to stop. */
  let atWork: Set<string>;

  const does = async (what: string): Promise<string> => {
    began.push(what);
    if (hold.has(what)) await new Promise<void>((r) => held.set(what, r));
    ended.push(what);
    return what;
  };

  beforeEach(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "aitrack-lanes-"));
    [began, ended, held, hold, atWork, allow] = [[], [], new Map(), new Set(), new Set(), [...DEFAULT_POLICY.allow, "access.set"]];
    keys = await Promise.all(["mac", "phone", "stranger"].map((n) => deviceKey(new NodeFiles(path.join(dir, n)))));
    trust = new TrustStore(path.join(dir, "trust.json"));
    await trust.addLocal(keys[1]!.jwk, "Phone", { strong: true });
    seen = path.join(dir, "seen.jsonl");
    const none = async () => "ok";
    const tasks: TaskActions = {
      ...noTasks,
      // T-1 and T-2 are the same chat's.
      chat: (_k, task) => (task === "T-3" ? "b" : "a"),
      answer: async (_k, a) => (await does(`answer ${a.task} ${a.text}`), atWork.add(a.task), "sent"),
      show: (_k, task) => does(`show ${task}`),
      stop: async (_k, task) => {
        await does(`stop ${task}`);
        if (!atWork.delete(task)) throw new Refusal("gone", `no chat is at work on ${task}`);
        return `${task} was stopped`;
      },
      access: (_k, a) => does(`access ${a.chat} ${a.access}`),
    };
    const actions: NodeActions = {
      projects: () => [{ key: "p", hubId: "demo", name: "Demo" }, { key: "q", hubId: "other", name: "Other" }],
      run: async (_k, task) => (await does(`run ${task}`), atWork.add(task), "started"),
      tasks, handBack: none, stopRuns: (k) => does(`stop all ${k}`), stopLook: none, message: (_k, text) => does(`message ${text}`), editMessage: none, unsend: none, addImage: none, readImage: async () => new Uint8Array(), board: () => null, manager: () => null,
    };
    runner = await new CommandRunner(keys[0]!, trust, () => ({ allow }), actions).remember(seen);
  });
  afterEach(() => void vi.useRealTimers());

  const write = async (action: CommandAction, args: object = {}, { from = keys[1]!, life = MIN, project = "demo" } = {}): Promise<Envelope> =>
    signEnvelope(from.sign, from.kid, newPayload("command", keys[0]!.kid, { box: await boxJson("command", from.kid, keys[0]!.kid, keys[0]!.enc, { project, action, args }) }, life));
  /** As the stream does it: the next one once this one was checked. */
  const hears = async (action: CommandAction, args?: object, more?: Parameters<typeof write>[2]) => (await runner.take(await write(action, args, more))).done;
  const comes = async (action: CommandAction, args?: object, more?: Parameters<typeof write>[2]): Promise<{ done: Promise<CommandRun> }> => runner.take(await write(action, args, more));
  const answer = (task: string, text: string) => ["task.answer", { task, id: "q".repeat(22), text }] as const;
  const under = (what: string) => until(() => held.has(what));

  it("stops, and answers, while a window waits for macOS and nobody says anything", async () => {
    hold.add("show T-1");
    atWork.add("T-1");
    const show = await comes("task.show", { task: "T-1" });
    await under("show T-1");
    expect(await hears(...answer("T-1", "yes"))).toMatchObject({ ok: true });
    expect(await hears("task.stop", { task: "T-1" })).toMatchObject({ ok: true, detail: "T-1 was stopped" });
    expect(await hears("stop.all")).toMatchObject({ ok: true });
    expect(await hears("run.stop")).toMatchObject({ ok: true });
    expect(await hears("manager.message", { text: "Hello" })).toMatchObject({ ok: true });
    expect(ended).toEqual(["answer T-1 yes", "stop T-1", "stop all p", "stop all p", "message Hello"]);
    held.get("show T-1")!();
    expect(await show.done).toMatchObject({ ok: true, detail: "show T-1" });
  });

  it("stops whatever else takes long: an answer, a task that is begun, a message to the manager", async () => {
    for (const what of ["answer T-1 a", "run T-3", "message m"]) hold.add(what);
    await comes(...answer("T-1", "a"));
    await comes("task.run", { task: "T-3" });
    await comes("manager.message", { text: "m" });
    await until(() => held.size === 3);
    expect(await hears("stop.all")).toMatchObject({ ok: true });
    expect(await hears("run.stop")).toMatchObject({ ok: true });
    expect(ended).toEqual(["stop all p", "stop all p"]);
    for (const go of held.values()) go();
  });

  it("gives a task's answers in their order, one chat's one after the other, and holds up no other chat", async () => {
    hold.add("answer T-1 first");
    const [first, second, same, other] = [await comes(...answer("T-1", "first")), await comes(...answer("T-1", "second")), await comes(...answer("T-2", "same chat")), await comes(...answer("T-3", "other chat"))];
    expect(await other!.done).toMatchObject({ ok: true });
    await aMoment();
    expect(began).toEqual(["answer T-1 first", "answer T-3 other chat"]);
    held.get("answer T-1 first")!();
    for (const c of [first, second, same]) expect(await c!.done).toMatchObject({ ok: true });
    expect(ended).toEqual(["answer T-3 other chat", "answer T-1 first", "answer T-1 second", "answer T-2 same chat"]);
  });

  it("does a command once, also when it comes again while it is under way or waits", async () => {
    hold.add("answer T-1 a");
    const [a, b] = [await write(...answer("T-1", "a")), await write(...answer("T-1", "b"))];
    const [first, second] = [await runner.take(a), await runner.take(b)];
    await under("answer T-1 a");
    for (const again of [a, b, a, b]) expect(await (await runner.take(again)).done).toMatchObject({ ok: false, detail: "refused: replayed" });
    held.get("answer T-1 a")!();
    expect([(await first.done).ok, (await second.done).ok]).toEqual([true, true]);
    expect(ended).toEqual(["answer T-1 a", "answer T-1 b"]);
    // Written down once each, before they were done.
    expect((await readFile(seen, "utf8")).trim().split("\n")).toHaveLength(2);
  });

  it("refuses all it refused before while something takes long", async () => {
    hold.add("show T-1");
    await comes("task.show", { task: "T-1" });
    await under("show T-1");
    const good = await write("stop.all");
    const forged = { ...good, sig: (await write("stop.all")).sig };
    expect(await runner.run(forged)).toMatchObject({ ok: false, detail: "refused: bad signature" });
    expect(await runner.run(await write("stop.all", {}, { from: keys[2]! }))).toMatchObject({ ok: false, detail: expect.stringMatching(/unknown or untrusted key/) });
    const late = await write("stop.all", {}, { life: 1000 });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 2 * MIN });
    expect(await runner.run(late)).toMatchObject({ ok: false, detail: "refused: expired" });
    vi.useRealTimers();
    allow = allow.filter((a) => a !== "stop.all");
    expect(await runner.run(good)).toMatchObject({ ok: false, detail: "refused: stop.all is not allowed on this computer" });
    expect(ended).toEqual([]);
  });

  it("looks again at a command that waited: its time, who sent it, and what is allowed now", async () => {
    const waits = async (meanwhile: () => unknown) => {
      hold = new Set(["answer T-1 slow"]);
      held.clear();
      ended = [];
      const slow = await comes(...answer("T-1", "slow"));
      await under("answer T-1 slow");
      const next = await comes(...answer("T-1", "next"));
      await meanwhile();
      held.get("answer T-1 slow")!();
      await slow.done;
      const outcome = await next.done;
      expect(ended).toEqual(["answer T-1 slow"]);
      expect(outcome).toMatchObject({ ok: false, code: "refused", final: true });
      return outcome.detail;
    };
    expect(await waits(() => vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 2 * MIN }))).toBe("refused: expired");
    vi.useRealTimers();
    expect(await waits(() => (allow = allow.filter((a) => a !== "task.answer")))).toBe("refused: task.answer is not allowed on this computer");
    allow.push("task.answer");
    // As the person does it at the computer: into the file, which is read again.
    expect(await waits(async () => (await new TrustStore((trust as unknown as { file: string }).file).load()).remove(keys[1]!.kid))).toBe("refused: unknown or untrusted key");
  });

  it("begins nothing any more that came before everything was stopped, and what comes after it once that is done", async () => {
    for (const what of ["answer T-1 slow", "stop all p"]) hold.add(what);
    const slow = await comes(...answer("T-1", "slow"));
    await under("answer T-1 slow");
    const [before, elsewhere] = [await comes(...answer("T-2", "before")), await comes("task.run", { task: "T-1" }, { project: "other" })];
    const stop = await comes("stop.all");
    await under("stop all p");
    const after = await comes("task.run", { task: "T-3" });
    await aMoment();
    expect(began).not.toContain("run T-3");
    held.get("answer T-1 slow")!();
    expect(await slow.done).toMatchObject({ ok: true });
    expect(await before.done).toMatchObject({ ok: false, code: "refused", detail: "it was stopped before it began" });
    // Another project's go on.
    expect(await elsewhere.done).toMatchObject({ ok: true });
    held.get("stop all p")!();
    expect(await stop.done).toMatchObject({ ok: true });
    expect(await after.done).toMatchObject({ ok: true });
    expect(began).not.toContain("answer T-2 before");
  });

  it("stops a task that the command before it was just about to begin", async () => {
    hold.add("run T-1");
    const run = await comes("task.run", { task: "T-1" });
    await under("run T-1");
    const queued = await comes(...answer("T-1", "queued"));
    const stop = await comes("task.stop", { task: "T-1" });
    const later = await comes(...answer("T-1", "later"));
    await until(() => ended.includes("stop T-1"));
    // Nothing was at work yet. It begins now, and is stopped.
    held.get("run T-1")!();
    expect(await run.done).toMatchObject({ ok: true });
    expect(await queued.done).toMatchObject({ ok: false, detail: "it was stopped before it began" });
    expect(await stop.done).toMatchObject({ ok: true, detail: "T-1 was stopped" });
    expect(await later.done).toMatchObject({ ok: true });
    expect(ended).toEqual(["stop T-1", "run T-1", "stop T-1", "answer T-1 later"]);
  });

  it("starts a task with the access that was set before it", async () => {
    hold.add("access b readonly");
    const access = await comes("access.set", { chat: "b", access: "readonly" });
    await under("access b readonly");
    // Whichever chat gets it: this one may be done by chat b too.
    const run = await comes("task.run", { task: "T-1" });
    await aMoment();
    expect(began).toEqual(["access b readonly"]);
    held.get("access b readonly")!();
    expect([(await access.done).ok, (await run.done).ok]).toEqual([true, true]);
  });
});
