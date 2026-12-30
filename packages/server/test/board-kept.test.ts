import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { computeBoard, serializeBoard, type TrackEvent } from "@aitrack/core";
import { HubClient, NodeFiles, deviceKey } from "../src/cloud/node.ts";
import { words } from "../src/cloud/words.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { ProjectManager } from "../src/manager.ts";
import { Store } from "../src/store.ts";
import { go, repo, startHub, STUCK, until, type TestHub } from "./hub.ts";

// The server runs in the desktop app's main process: while it makes a board of a long log, the window does not move.
// How long that takes depends on the computer; how often it is done does not, so that is what is counted here.

const EXAMPLE = path.join(repo, "examples", "landing-page.aitrack");
const counting = () => vi.spyOn(ProjectManager.prototype as unknown as { compute: () => unknown }, "compute");

let dir: string;
beforeAll(async () => void (dir = await mkdtemp(path.join(tmpdir(), "aitrack-kept-"))));
afterAll(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

describe("the board of a project", () => {
  const open = async (name: string) => {
    const plan = path.join(dir, `${name}.aitrack`);
    await writeFile(plan, await readFile(EXAMPLE, "utf8"));
    const store = new Store(path.join(dir, name));
    const manager = new ProjectManager(store);
    await manager.init();
    return { plan, store, manager, key: (await manager.addProject(plan)).key };
  };

  it("is made once for all who ask, and again only when something changed", async () => {
    const { plan, manager, key } = await open("once");
    const made = counting();
    try {
      const all = () => {
        for (let i = 0; i < 20; i += 1) {
          manager.context(key);
          manager.list();
          manager.detail(key);
          manager.busyTasks(key);
          manager.next(key, "claude-a");
        }
        return made.mock.calls.length;
      };
      all();
      made.mockClear();
      expect(all()).toBe(0);
      await manager.addEvent(key, { type: "started", task: "T-01", agent: "claude-a" }, "runner");
      expect([all(), manager.context(key).board.byId.get("T-01")!.status]).toEqual([1, "in_progress"]);
      await manager.addOthers(key, [{ id: "ev-x", ts: new Date().toISOString(), task: "T-01", type: "note", message: "x", origin: "d_x", source: "ui" }]);
      expect(all()).toBe(2);
      // The plan: in the app, and by hand in its file.
      const { agent } = manager.context(key).board.byId.get("T-01")!.task;
      await manager.saveTask(key, { id: "T-01", title: "Another title", agent }, "update");
      expect([all(), manager.context(key).board.byId.get("T-01")!.task.title]).toEqual([3, "Another title"]);
      await writeFile(plan, (await readFile(plan, "utf8")).replace("Another title", "By hand"));
      await utimes(plan, new Date(), new Date((await stat(plan)).mtimeMs + 5000));
      await manager.reload(key);
      expect([all(), manager.context(key).board.byId.get("T-01")!.task.title]).toEqual([4, "By hand"]);
    } finally {
      made.mockRestore();
    }
  });

  it("does not have to be made to know which projects are open", async () => {
    const { manager, key } = await open("names");
    await manager.addEvent(key, { type: "started", task: "T-01", agent: "claude-a" }, "runner");
    const made = counting();
    try {
      expect(manager.names()).toEqual(manager.list().map(({ key, id, name }) => ({ key, id, name })));
      await manager.addEvent(key, { type: "note", task: "T-01", message: "x" }, "ui");
      made.mockClear();
      expect([manager.names().length, manager.plan(key).project?.project.id, made.mock.calls.length]).toEqual([1, "landing-page", 0]);
    } finally {
      made.mockRestore();
    }
  });

  it("is the one made of the whole log anew, in whatever order events come", async () => {
    const { manager, key } = await open("order");
    const { project } = manager.context(key);
    const ids = project.tasks.map((t) => t.id);
    const start = Date.now() - 3_600_000;
    let seed = 11;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const mine: TrackEvent[] = [];
    const theirs: TrackEvent[] = [];
    const log = (manager as unknown as { handles: Map<string, { events: TrackEvent[] }> }).handles.get(key)!.events;
    for (let i = 0; i < 300; i += 1) {
      // Mostly newer than all before; now and then as old as the last one, or older.
      const at = new Date(start + i * 1000 - (next(5) === 0 ? next(8) * 1000 : 0)).toISOString();
      const type = (["dispatched", "started", "progress", "blocked", "done", "approved", "reopened", "failed", "note"] as const)[next(9)]!;
      const e: TrackEvent = { id: `e${i}`, ts: at, task: ids[next(ids.length)]!, type, message: `m${i}`, source: next(2) ? "ui" : "runner", ...(next(6) === 0 && { followUps: [{ title: `later ${i}` }] }) };
      if (next(3) === 0) {
        theirs.push({ ...e, origin: "d_x" });
        await manager.addOthers(key, [theirs.at(-1)!]);
      } else {
        mine.push(e);
        log.push(e);
      }
      if (next(3)) continue;
      const fresh = computeBoard(project, [...mine, ...theirs]);
      expect(serializeBoard(manager.context(key).board)).toEqual(serializeBoard(fresh));
    }
    expect(manager.detail(key).events.map((e) => e.ts)).toEqual([...mine, ...theirs].map((e) => e.ts).sort());
  });

  it("stays what it was for whoever holds an earlier one", async () => {
    const { manager, key } = await open("held");
    const before = manager.context(key).board;
    const was = JSON.stringify(serializeBoard(before));
    await manager.addEvent(key, { type: "started", task: "T-01", agent: "claude-a" }, "runner");
    expect([JSON.stringify(serializeBoard(before)) === was, manager.context(key).board === before]).toEqual([true, false]);
  });
});

it("words that were looked at before come back the same, each time as one's own", () => {
  const text = "TOKEN=abcdefgh123 in /Users/somebody/work/file.ts, and more of it";
  const first = words(text, 40);
  const said = { ...first };
  first.text = "changed";
  expect([words(text, 40), words(text, 12).text.length <= 12, words(text, 40)]).toEqual([said, true, said]);
  expect(said.text).not.toMatch(/abcdefgh123|somebody/);
  expect([words("", 5), words(undefined, 5), words(null, 5)]).toEqual(Array(3).fill({ text: "", whole: true }));
});

describe.skipIf(!go)("with the hub", () => {
  let hub: TestHub;
  let app: RunningServer;
  let key: string;

  beforeAll(async () => {
    hub = await startHub(dir);
    const data = path.join(dir, "hubbed");
    const files = new NodeFiles(path.join(data, "cloud"));
    await mkdir(files.dir, { recursive: true });
    await writeFile(files.config, JSON.stringify({ hub: hub.url, hubId: "hub.test", name: "Mac" }));
    await new HubClient({ hub: hub.url, hubId: "hub.test", name: "Mac" }, await deviceKey(files)).register(hub.setupCode, "node");
    const plan = path.join(dir, "hubbed.aitrack");
    await writeFile(plan, await readFile(EXAMPLE, "utf8"));
    app = await startServer({ port: 0, dataDir: data, projects: [plan], watch: false, managerDelayMs: 60_000 });
    key = app.manager.keys()[0]!;
    await until(() => app.cloud?.status().connected === true, STUCK);
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await hub?.stop();
  });

  it("neither who manages a project nor sending what did not change makes a board", { timeout: STUCK }, async () => {
    const { cloud, manager, runs, supervisor } = app;
    await cloud!.publishAll();
    manager.context(key);
    const made = counting();
    try {
      for (let i = 0; i < 20; i += 1) {
        cloud!.status();
        runs.lead(key);
        runs.state(key);
        supervisor.state(key);
        await cloud!.publishAll();
      }
      expect(made.mock.calls.length).toBe(0);
      // One event: one board, for the screen, the hub and the phone together.
      await manager.addEvent(key, { type: "started", task: "T-01", agent: "claude-a" }, "runner");
      await cloud!.pushAll();
      await cloud!.publishAll();
      runs.state(key);
      manager.list();
      expect(made.mock.calls.length).toBe(1);
    } finally {
      made.mockRestore();
    }
  });
});
