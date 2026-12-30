import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { EVENT_TYPES, EventSchema, readPhoneBoard, type Content } from "@aitrack/core";
import { cloudCommand } from "../src/cloud/cli.ts";
import { CloudNode, deviceKey, eventDoc, HubClient, managerDoc, NodeFiles, TrustStore, type NodeActions } from "../src/cloud/node.ts";
import { HIDDEN } from "../src/cloud/words.ts";
import { startServer, type GenerateJob, type RunningServer } from "../src/index.ts";
import { go, noTasks, repo, startHub, until, type TestHub } from "./hub.ts";

// What the board hides (docs/cloud/protocol.md, "What never goes in"), looked for in all that leaves this
// computer for its devices. Made here, so that no scanner takes this file for a leak.
const SECRETS = { password: "hunter2hunter2", value: "eu-west-value-1", token: `ghp_${"a1B2".repeat(8)}`, folder: "/Users/someone/clients", fix: "FIX-PROMPT", reply: "REPLY-TEXT" };
// With a character that nobody sees in it.
const TELLING = `password: ${SECRETS.password}, AWS_KEY=${SECRETS.value}, ${SECRETS.token} in\u3164 ${SECRETS.folder}/plan.txt`;
const CLEANED = `password: ${HIDDEN}, AWS_KEY=${HIDDEN}, ${HIDDEN} in plan.txt`;
const leaks = (value: unknown) => Object.entries(SECRETS).flatMap(([name, s]) => (JSON.stringify(value).includes(s) ? [name] : []));

describe("an event on its way to the hub", () => {
  const full = {
    id: "ev-1", ts: "2026-01-15T09:00:00Z", task: "T-01", agent: "codex-a", type: "blocked", message: TELLING, reason: TELLING, pr: TELLING, verify: TELLING, source: "runner",
    issues: [{ title: TELLING, detail: TELLING, fix: SECRETS.fix, choices: [{ label: TELLING, reply: SECRETS.reply }], permission: { kind: "folder", value: SECRETS.folder } }],
    waitingFor: ["T-02"], followUps: [{ title: TELLING, detail: TELLING }], proposals: [{ id: "p", state: "open" }],
  };

  it("says what happened to which task, when and by whom, and nothing that anybody wrote", () => {
    // Every field an event can have: one that comes later has to be thought about here.
    expect(Object.keys(full).sort()).toEqual(Object.keys(EventSchema.shape).sort());
    expect(EventSchema.safeParse(full).success).toBe(true);
    expect(eventDoc("ev-1", full)).toEqual({ id: "ev-1", ts: "2026-01-15T09:00:00.000Z", task: "T-01", agent: "codex-a", type: "blocked", source: "runner", waitsFor: ["T-02"] });
    // The tasks it waits for by their ids, and nothing in their place.
    expect(eventDoc("e", { type: "blocked", waitingFor: ["T-02", TELLING, SECRETS.token, 7, "T-03"] })).toEqual({ id: "e", type: "blocked", waitsFor: ["T-02", "T-03"] });
    expect(eventDoc("ev-1", { ...full, later: TELLING })).not.toHaveProperty("later");
    for (const type of EVENT_TYPES) expect(eventDoc("e", { type })).toEqual({ id: "e", type });
  });

  it("takes no text in the place of a name, a time or a kind", () => {
    for (const bad of [TELLING, SECRETS.token, SECRETS.folder, `AWS_KEY=${SECRETS.value}`, "x".repeat(81), 7, null, { a: SECRETS.password }]) {
      expect(eventDoc("e", { type: "note", task: bad, agent: bad, ts: bad === 7 ? undefined : bad, source: bad }), String(bad)).toEqual({ id: "e", type: "note" });
      expect(eventDoc("e", { type: bad })).toBeNull();
    }
  });
});

describe("the manager's state on its way to the hub", () => {
  const run = { id: "r1", state: "failed", trigger: "manual", startedAt: "2026-01-15T09:00:00.000Z" };

  it("is cleaned like the board, but for what the person wrote", () => {
    const mine = { id: "m1", text: `Look into ${SECRETS.folder}`, at: run.startedAt };
    const doc = managerDoc({
      settings: { enabled: true, provider: "claude" },
      running: true,
      live: { run: "r1", startedAt: run.startedAt, steps: 4, last: `Bash cat ${TELLING}`, long: { command: TELLING, ms: 1, until: "" }, acting: true, about: ["T-01"] } as { startedAt: string; acting?: boolean },
      log: [{ ...run, message: mine.text, messages: [mine], reply: TELLING, summary: TELLING, error: TELLING, trail: [TELLING], forYou: [TELLING] } as typeof run],
      queued: [mine],
      left: [{ task: "T-01", message: TELLING }],
    });
    expect(doc).toEqual({
      v: 1, enabled: true, provider: "claude", running: true,
      live: { startedAt: run.startedAt, acting: true },
      queued: [mine],
      log: [{ ...run, message: mine.text, messages: [mine], reply: CLEANED, summary: CLEANED, error: CLEANED }],
      left: [{ task: "T-01", message: CLEANED }],
    });
  });
});

// The app itself with a copy of the example project, the real Go hub, and an everyday phone that opens all it can.
describe.skipIf(!go)("what a phone can open on the hub", () => {
  const PROJECT = "studio-page";
  const token = "0123456789abcdef0123456789abcdef";
  let dir: string;
  let hub: TestHub;
  let app: RunningServer | undefined;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-out-"));
    hub = await startHub(dir);
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await hub?.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it("has nothing that the board hides: not in an event, nor in any revision of a document", { timeout: 60_000 }, async () => {
    const data = path.join(dir, "studio");
    const plan = path.join(dir, "plan", "page.aitrack");
    await mkdir(path.dirname(plan), { recursive: true });
    const example = JSON.parse(await readFile(path.join(repo, "examples", "landing-page.aitrack"), "utf8")) as { project: object };
    await writeFile(plan, JSON.stringify({ ...example, project: { ...example.project, id: PROJECT } }));
    const files = new NodeFiles(path.join(data, "cloud"));
    await mkdir(files.dir, { recursive: true });
    await writeFile(files.config, JSON.stringify({ hub: hub.url, hubId: "hub.test", name: "Studio" }));
    const studio = new HubClient({ hub: hub.url, hubId: "hub.test", name: "Studio" }, await deviceKey(files));
    await studio.register(hub.setupCode, "node");
    const phone = await hub.phone("Pocket");
    await phone.client.register(undefined, "app");
    await cloudCommand(["approve", phone.code, "--data-dir", data]);
    await phone.trust.addLocal(studio.key.jwk, "Studio");
    await phone.trust.sync(await phone.client.devices());
    app = await startServer({ port: 0, dataDir: data, projects: [plan], watch: false, controlToken: token, managerDelayMs: 60_000 });
    const key = app.manager.list()[0]!.key;

    const res = await fetch(`${app.url}/api/report`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-aitrack-token": token },
      body: JSON.stringify({
        project: PROJECT, task: "T-01", agent: "codex-a", status: "blocked", reason: `Which one? ${TELLING}`, summary: `It is there. ${TELLING}`, verify: TELLING, pr: `https://example.com/${SECRETS.token}`,
        issues: [{ title: `Red or orange? ${TELLING}`, detail: TELLING, kind: "needs-you", fix: SECRETS.fix, choices: [{ label: "Red", reply: SECRETS.reply, recommended: true }, { label: "Orange" }] }],
        followUps: [{ title: TELLING, detail: TELLING }],
      }),
    });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    // The manager answers a message, with what it found.
    const job = (state: GenerateJob["state"], more: object = {}) => ({ id: "look", provider: "claude", state, startedAt: new Date().toISOString(), activity: [`Bash cat ${TELLING}`], tools: 1, ...more }) as GenerateJob;
    const spies = [
      vi.spyOn(app.generator, "startPrompt").mockImplementation(async () => job("running")),
      vi.spyOn(app.generator, "get").mockImplementation(() => job("running")),
      vi.spyOn(app.generator, "wait").mockImplementation(async () => job("done", { answer: JSON.stringify({ actions: [], reply: `I looked. ${TELLING}`, summary: TELLING, forYou: [`T-01: ${TELLING}`] }) })),
    ];
    await app.supervisor.message(key, "What is T-01 waiting for?", { strong: true });

    type Manager = { log: Array<{ reply?: string; message?: string }> };
    const doc = async <T>(name: string) => (await phone.reader.doc<T>(PROJECT, name).catch(() => null))?.body;
    await until(async () => (await doc<Manager>("manager"))?.log[0]?.reply !== undefined, 15_000, 200);
    await until(async () => Boolean(readPhoneBoard(await doc("board"))?.waiting?.length), 15_000, 200);
    const written = (await readFile(path.join(data, "events", `${key}.jsonl`), "utf8")).trim().split("\n");
    await until(async () => (await phone.reader.events(PROJECT)).events.length >= written.length, 15_000, 200);
    for (const s of spies) s.mockRestore();

    // It is all in what this computer keeps for itself, and none of it in what the phone opens.
    expect(leaks(written)).toEqual(Object.keys(SECRETS));
    const { events } = await phone.reader.events<Record<string, unknown>>(PROJECT);
    expect(events.map((e) => e.body.id)).toEqual(written.map((l) => (JSON.parse(l) as { id: string }).id));
    expect(leaks(events)).toEqual([]);
    expect(events.map((e) => e.body)).toContainEqual({ id: expect.any(String), ts: expect.any(String), task: "T-01", agent: "codex-a", type: "blocked", source: "http", prev: expect.any(Number) });
    const opens = phone.reader as unknown as { open(value: unknown, project: string, slot: string): Promise<Content<unknown> | null> };
    for (const name of ["board", "manager"]) {
      const { revisions } = await phone.client.call<{ revisions: Array<{ rev: number }> }>("GET", `v1/projects/${PROJECT}/docs/${name}/history`);
      expect(revisions.length).toBeGreaterThan(0);
      for (const { rev } of revisions) {
        const { body } = await phone.client.call<{ body: unknown }>("GET", `v1/projects/${PROJECT}/docs/${name}?rev=${rev}`);
        const opened = await opens.open(body, PROJECT, `doc:${name}`);
        expect(opened, `${name} ${rev}`).not.toBeNull();
        expect(leaks(opened), `${name} ${rev}`).toEqual([]);
      }
    }

    // And its screens have what they show: the question with its options, the conversation, the answer.
    const waiting = readPhoneBoard(await doc("board"))!.waiting!;
    expect(waiting).toMatchObject([{ task: "T-01", kind: "decision", question: `Red or orange? ${CLEANED}`, choices: [{ label: "Red", recommended: true }, { label: "Orange" }] }]);
    expect((await doc<Manager>("manager"))!.log[0]).toMatchObject({ message: "What is T-01 waiting for?", reply: `I looked. ${CLEANED}` });

    // What a command could not do is told without the folder too.
    const start = vi.spyOn(app.runs, "start").mockRejectedValue(new Error(`Folder not found: ${SECRETS.folder}/site`));
    const mac = { kid: studio.key.kid, jwk: studio.key.jwk, enc: studio.key.enc };
    const { jti } = await phone.client.command(mac, PROJECT, "task.run", { task: "T-01" });
    let answer: Awaited<ReturnType<HubClient["result"]>> = null;
    await until(async () => Boolean((answer = await phone.client.result(jti, mac))), 10_000, 100);
    start.mockRestore();
    expect(answer).toMatchObject({ ok: false, detail: "Folder not found: site" });
  });
});

describe.skipIf(!go)("the projects a policy names", () => {
  let dir: string;
  let hub: TestHub;
  let node: CloudNode | undefined;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-named-"));
    hub = await startHub(dir);
  }, 120_000);
  afterEach(() => node?.stop());
  afterAll(async () => {
    await hub?.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it("are the ones that go to the hub; the others' documents are emptied, and nothing goes out by a policy that cannot be read", { timeout: 60_000 }, async () => {
    const files = new NodeFiles(path.join(dir, "mac", "cloud"));
    const eventsDir = path.join(dir, "mac", "events");
    await mkdir(files.dir, { recursive: true });
    await mkdir(eventsDir);
    await writeFile(files.config, JSON.stringify({ hub: hub.url, hubId: "hub.test", name: "Mac" }));
    const key = await deviceKey(files);
    await new HubClient({ hub: hub.url, hubId: "hub.test", name: "Mac" }, key).register(hub.setupCode, "node");
    const phone = await hub.phone("Phone");
    await phone.client.register(undefined, "app");
    await new HubClient({ hub: hub.url, hubId: "hub.test", name: "Mac" }, key).approve({ kid: phone.key.kid, name: "Phone", kind: "app", jwk: phone.key.jwk });
    await new TrustStore(files.trust).addLocal(phone.key.jwk, "Phone", { enc: phone.key.enc });
    await phone.trust.addLocal(key.jwk, "Mac");

    const projects = ["named", "other", "never"];
    let n = 1;
    const none = async () => "ok";
    const actions: NodeActions = {
      projects: () => projects.map((id) => ({ key: `p-${id}`, hubId: id, name: `Name of ${id}` })),
      run: none, tasks: noTasks, handBack: none, stopRuns: none, stopLook: none, message: none, editMessage: none, unsend: none, addImage: none, readImage: async () => new Uint8Array(),
      board: (k) => ({ v: 1, project: { id: k.slice(2), name: "Its name" }, counts: { total: n }, tasks: [] }),
      manager: () => ({ v: 1, enabled: true, running: false, log: [{ id: "r", state: "done", startedAt: "", message: `Talk ${n}` }], left: [] }),
    };
    const logs: string[] = [];
    node = new CloudNode(files, eventsDir, actions, (m) => void logs.push(m));
    const inner = node as unknown as { leadTick(): Promise<void>; pushing: boolean; publishing: boolean };
    /** Something changed in each project: an event, the board, the conversation. Then what the node does, to its end. */
    const change = async () => {
      n += 1;
      for (const id of projects) await writeFile(path.join(eventsDir, `p-${id}.jsonl`), `${JSON.stringify({ id: `ev-${n}`, type: "note", task: "T-1" })}\n`, { flag: "a" });
      await sent();
    };
    const sent = async () => {
      await node!.pushAll();
      await node!.publishAll();
      await until(() => !inner.pushing && !inner.publishing, 10_000, 10);
    };
    const policy = (text: string) => writeFile(files.policy, text);
    const doc = async (id: string, name: string) => (await phone.reader.doc<Record<string, unknown>>(id, name).catch(() => null))?.body;
    /** What the phone has of a project: how often it changed, by its board and its conversation, and its events. */
    const has = async (id: string) => {
      const [board, manager] = [await doc(id, "board"), await doc(id, "manager")];
      const events = (await phone.reader.events<{ id: string }>(id).catch(() => ({ events: [] }))).events.map((e) => e.body.id);
      return [board && (board.counts as { total?: number }).total, manager && ((manager.log as Array<{ message: string }>)[0]?.message ?? "empty"), events];
    };

    // From the start: a project that is not named has never been there.
    await policy('{"projects": ["named", "other"]}');
    await node.start();
    await until(async () => (await has("other"))[1] === "Talk 1", 15_000, 100);
    await change();
    for (const id of ["named", "other"]) expect(await has(id)).toEqual([2, "Talk 2", ["ev-2"]]);
    expect(await has("never")).toEqual([undefined, undefined, []]);

    // Taken out of the list in the file: seen by itself, though nothing changed in the project.
    await inner.leadTick();
    await policy('{"projects": ["named"]}');
    await inner.leadTick();
    await until(async () => (await has("other"))[1] === "empty", 10_000, 50);
    await change();
    expect(await has("named")).toEqual([3, "Talk 3", ["ev-2", "ev-3"]]);
    expect(await has("other")).toEqual([undefined, "empty", ["ev-2"]]);
    expect(await has("never")).toEqual([undefined, undefined, []]);
    // The phone reads it as a project with nothing in it; its name does not go out either.
    expect(readPhoneBoard(await doc("other", "board"))).toEqual({ v: 1, project: { id: "other", name: "other" }, counts: {}, tasks: [], waiting: [] });
    // Written once, not with each change.
    const rev = async (id: string) => (await phone.client.call<{ rev: number }>("GET", `v1/projects/${id}/docs/board`)).rev;
    const before = [await rev("named"), await rev("other")];
    await change();
    expect([await rev("named"), await rev("other")]).toEqual([before[0]! + 1, before[1]]);

    // A comma too many: it may have named fewer. Nothing goes out, what is there stays, and the person is told once.
    await policy('{"projects": ["named"],}');
    await change();
    await change();
    expect(await has("named")).toEqual([4, "Talk 4", ["ev-2", "ev-3", "ev-4"]]);
    expect(await has("other")).toEqual([undefined, "empty", ["ev-2"]]);
    expect(logs.filter((l) => l.includes("cannot be read as a policy"))).toHaveLength(1);

    // Without a policy all of them go out, with what happened meanwhile.
    await rm(files.policy);
    await sent();
    const all = ["ev-2", "ev-3", "ev-4", "ev-5", "ev-6"];
    for (const id of projects) expect(await has(id), id).toEqual([6, "Talk 6", all]);
  });
});
