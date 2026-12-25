import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { NotTakenError } from "../src/cloud/tasks.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { appSettingsText } from "../src/runners/supervisor.ts";
import { repo, STUCK, until } from "./hub.ts";

// How many chats work on this computer at once, over all its projects.
process.env.AITRACK_NO_LOGIN_SHELL = "1";
const FAKE = path.join(repo, "packages/server/test/fixtures/fake-agent.mjs");
const token = "0123456789abcdef0123456789abcdef";
const CHATS = ["a", "b", "c"];

let dir: string;
let app: RunningServer;
let keys: string[];
let gate: string;
const env = { ...process.env };

const start = async () => {
  app = await startServer({ port: 0, dataDir: path.join(dir, "data"), projects: ["one", "two"].map((id) => path.join(dir, `${id}.aitrack`)), watch: false, controlToken: token, managerDelayMs: 60_000 });
  keys = ["one", "two"].map((id) => app.manager.list().find((p) => p.name === id)!.key);
};
const post = (at: string, body: object, headers: object = { "x-aitrack-token": token }) =>
  fetch(`http://127.0.0.1:${app.port}${at}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const status = (key: string, id: string) => app.manager.context(key).board.byId.get(id)!.status;
const done = (key: string) => app.manager.context(key).board.counts.done;
/** The most chats that were at work at the same time, looked at whenever one begins or ends. */
const peak = () => {
  const seen = { most: 0 };
  app.runs.on("run", () => (seen.most = Math.max(seen.most, app.runs.activeTotal())));
  return seen;
};
const auto = () => Promise.all(keys.map((k) => app.runs.saveProject(k, { autoDispatch: true, maxConcurrent: 5 })));

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aitrack-at-once-"));
  gate = path.join(dir, "go");
  Object.assign(process.env, { FAKE_FORMAT: "codex", FAKE_SCENARIO: "done", FAKE_UNTIL: gate });
  for (const id of ["one", "two"]) {
    const tasks = CHATS.flatMap((c) => [1, 2].map((n) => ({ id: `${c.toUpperCase()}-${n}`, title: `${c} ${n}`, agent: c })));
    await writeFile(path.join(dir, `${id}.aitrack`), JSON.stringify({ format: "aitrack", version: 1, project: { id, name: id }, agents: CHATS.map((c) => ({ id: c, name: c })), tasks }));
  }
  await start();
  for (const k of keys) for (const c of CHATS) await app.runs.saveChat(k, c, { provider: "codex", binary: FAKE, access: "edit", workdir: dir });
});
afterEach(async () => {
  await app.close();
  for (const k of ["FAKE_FORMAT", "FAKE_SCENARIO", "FAKE_UNTIL"]) if (env[k] === undefined) delete process.env[k];
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

it("not set, only each project's own number counts", { timeout: 60_000 }, async () => {
  const seen = peak();
  await auto();
  await until(() => app.runs.activeTotal() === 6, STUCK);
  await writeFile(gate, "");
  await until(() => keys.every((k) => done(k) === 6), STUCK);
  expect(seen.most).toBeGreaterThanOrEqual(6);
});

it("no more begin by themselves than the person wants, over all projects, and each project has its turn", { timeout: 60_000 }, async () => {
  await app.runs.setAtOnce(2);
  const seen = peak();
  const order: string[] = [];
  app.runs.on("run", ({ key, run }: { key: string; run: { id: string } }) => !order.includes(`${key} ${run.id}`) && order.push(`${key} ${run.id}`));
  await auto();
  await until(() => app.runs.activeTotal() === 2, STUCK);
  // Long enough for the others to have tried.
  await new Promise((r) => setTimeout(r, 1200));
  expect(app.runs.activeTotal()).toBe(2);
  await writeFile(gate, "");
  await until(() => keys.every((k) => done(k) === 6), STUCK);
  expect(seen.most).toBe(2);
  // The project that is looked at first does not take every place until it is through.
  expect(order).toHaveLength(12);
  for (const k of keys) expect(order.slice(0, 6).filter((x) => x.startsWith(`${k} `)).length).toBeGreaterThanOrEqual(2);
  // A chat that had to wait did nothing wrong.
  for (const k of keys) expect(app.runs.state(k).errors).toEqual({});
});

it("what the person starts begins and counts; the manager and another computer wait", { timeout: 60_000 }, async () => {
  const [one, two] = keys as [string, string];
  await app.runs.setAtOnce(1);
  await app.runs.start(one, "A-1");
  await app.runs.start(one, "B-1");
  expect(app.runs.activeTotal()).toBe(2);
  await expect(app.runs.start(two, "A-1", "a", { auto: true })).rejects.toThrow(/As many chats work on this computer as may at once \(1,/);
  expect(status(two, "A-1")).toBe("ready");
  await app.runs.store.setProject(two, { autoDispatch: true });
  const no = await app.runs.take(two, { task: "A-1", chat: "a" }, { access: "full", main: false }, async () => undefined).catch((e: unknown) => e);
  expect(no).toBeInstanceOf(NotTakenError);
  expect((no as NotTakenError).message).toBe('{"why":"full"}');
  // More room: it goes on by itself.
  await app.runs.setAtOnce(3);
  await until(() => status(two, "A-1") !== "ready", STUCK);
  await writeFile(gate, "");
});

it("a task that waited for its usage limit goes on when there is room", { timeout: 60_000 }, async () => {
  const [one, two] = keys as [string, string];
  process.env.FAKE_SCENARIO = "limitonce";
  await writeFile(gate, "");
  await app.runs.start(one, "A-1");
  await until(() => status(one, "A-1") === "blocked", STUCK);
  await rm(gate);
  process.env.FAKE_SCENARIO = "done";
  await app.runs.start(two, "B-1");
  await app.runs.setAtOnce(1);
  await app.runs.retryLimit(one, "a");
  await new Promise((r) => setTimeout(r, 1000));
  expect([status(one, "A-1"), app.runs.activeTotal()]).toEqual(["blocked", 1]);
  await writeFile(gate, "");
  await until(() => status(one, "A-1") === "done", STUCK);
});

it("the place that 'Stop everything' makes is not taken by a task that waited for it", { timeout: 60_000 }, async () => {
  const [one] = keys as [string, string];
  process.env.FAKE_SCENARIO = "limitonce";
  await writeFile(gate, "");
  await app.runs.start(one, "A-1");
  await until(() => status(one, "A-1") === "blocked", STUCK);
  await rm(gate);
  process.env.FAKE_SCENARIO = "done";
  await app.runs.start(one, "B-1");
  await app.runs.setAtOnce(1);
  await app.runs.retryLimit(one, "a");
  await app.runs.stopAll(one);
  await until(() => app.runs.activeTotal() === 0, STUCK);
  await writeFile(gate, "");
  await new Promise((r) => setTimeout(r, 1000));
  expect([status(one, "A-1"), status(one, "B-1"), app.runs.activeTotal()]).toEqual(["blocked", "blocked", 0]);
});

it("is set in the app only, is still there after a restart, and the manager is told whose it is", { timeout: 60_000 }, async () => {
  expect((await post("/api/computers/at-once", { atOnce: 2 }, {})).status).toBe(401);
  for (const bad of [0, 31, 1.5, "2", undefined]) expect((await post("/api/computers/at-once", { atOnce: bad })).status, String(bad)).toBe(400);
  expect(app.runs.store.atOnce).toBeUndefined();
  expect(await (await post("/api/computers/at-once", { atOnce: 2 })).json()).toEqual({ atOnce: 2 });
  await app.close();
  await start();
  expect(app.runs.store.atOnce).toBe(2);
  const view = (await (await fetch(`http://127.0.0.1:${app.port}/api/computers`, { headers: { "x-aitrack-token": token } })).json()) as { computers: Array<{ me?: true; atOnce?: number }> };
  expect(view.computers).toEqual([expect.objectContaining({ me: true, atOnce: 2 })]);
  expect(await (await post("/api/computers/at-once", { atOnce: null })).json()).toEqual({ atOnce: null });
  const settings = { autoDispatch: true, atOnce: 3, saving: false, review: "manager" as const };
  expect(appSettingsText({ ...settings, computerAtOnce: 2 })).toContain("at once: 3 chats (and 2 on this computer over all projects; only the person changes that)");
  expect(appSettingsText(settings)).toContain("at once: 3 chats · saving mode");
});
