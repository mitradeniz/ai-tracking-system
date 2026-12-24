import { spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { REPLY_SENT, stoppedBy } from "@aitrack/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, type RunningServer } from "../src/index.ts";
import { repo, until } from "./hub.ts";

const FAKE = path.join(repo, "packages/server/test/fixtures/fake-agent.mjs");

describe("a task sent on this computer, when the app's process ends while it begins", () => {
  let dir: string;
  let app: RunningServer;
  let key: string;
  let opened: string[];
  /** Copies of the data, one for each moment something was written: what a process that ended then would leave. */
  let moments: Array<{ at: string; data: string }>;
  let copies: number;
  const open: RunningServer[] = [];
  const others: ChildProcess[] = [];
  const env = { ...process.env };

  const start = async (data: string, here: boolean) => {
    const a = await startServer({ port: 0, dataDir: data, projects: [path.join(dir, "plan", "demo.aitrack")], watch: false, cloud: false });
    open.push(a);
    a.runs.lead = () => ({ here });
    a.runs.terminalPlatform = "darwin";
    a.runs.pythonHere = () => true;
    a.runs.windowGapMs = 0;
    a.runs.openTerminal = async (_app, file) => {
      if (a === app) moment("right before its window opens");
      opened.push(file);
    };
    return a;
  };
  /** All at once, so nothing is written meanwhile. */
  const moment = (at: string) => {
    // Never the same folder twice: the app that closes may still write when these are being looked at.
    const data = path.join(dir, `moment-${(copies += 1)}`);
    cpSync(path.join(dir, "data"), data, { recursive: true, filter: (from) => !from.endsWith(".tmp") });
    moments.push({ at, data });
  };
  /** From now on a copy at every step of a start. */
  const watch = () => {
    app.manager.on("changed", () => moment(`after "${task().runtime.history.at(-1)?.type}" was written`));
    const inner = app.runs as unknown as { writeActive: () => Promise<void> };
    const write = inner.writeActive.bind(app.runs);
    inner.writeActive = async () => {
      moment("before the list of runs was written");
      await write();
      moment("after the list of runs was written");
    };
  };
  const task = (id = "T1", a = app) => a.manager.context(key).board.byId.get(id)!;
  /** How often a chat's program ran. */
  const ran = async (chat: string) => (await readFile(path.join(dir, "ran.log"), "utf8").catch(() => "")).split("\n").filter((l) => l && JSON.parse(l).chat === chat).length;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-sent-"));
    [moments, copies, opened] = [[], 0, []];
    await mkdir(path.join(dir, "plan"));
    await writeFile(
      path.join(dir, "plan", "demo.aitrack"),
      JSON.stringify({ format: "aitrack", version: 1, project: { id: "demo", name: "Demo" }, agents: [{ id: "a", name: "A" }, { id: "b", name: "B" }], tasks: [{ id: "T1", title: "One", agent: "a" }, { id: "T2", title: "Two", agent: "b" }] }),
    );
    process.env.FAKE_LOG = path.join(dir, "ran.log");
    // Nothing begins by itself in this first one.
    app = await start(path.join(dir, "data"), false);
    key = app.manager.list()[0]!.key;
    for (const chat of ["a", "b"]) await app.runs.saveChat(key, chat, { provider: "codex", binary: FAKE, access: "edit", workdir: path.join(dir, "plan") });
    await app.runs.saveProject(key, { autoDispatch: true });
  });
  afterEach(async () => {
    for (const a of open.splice(0)) await a.close();
    for (const c of others.splice(0)) c.kill("SIGKILL");
    for (const k of ["FAKE_LOG", "FAKE_SCENARIO"]) if (env[k] === undefined) delete process.env[k];
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  type Left = { at: string; app: RunningServer; view: ReturnType<typeof task>; says: string[] };
  /** Starts the app with what each moment left. Automatic dispatch is on there: it has given the other chat its task by the end of this. */
  async function startAgain(): Promise<Left[]> {
    await app.close();
    delete process.env.FAKE_SCENARIO;
    const all = moments.splice(0);
    const before = await ran("b");
    const left = await Promise.all(
      all.map(async ({ at, data }) => {
        const a = await start(data, true);
        await until(() => task("T2", a).status === "done");
        const view = task("T1", a);
        return { at, app: a, view, says: view.runtime.history.map((e) => e.message ?? "") };
      }),
    );
    expect(await ran("b")).toBe(before + all.length);
    return left;
  }
  /** They wait for the person, and the reason says that the app closed (see stoppedBy). There is more than one such moment. */
  const waitAsClosed = (left: Left[]) => {
    expect(left.length).toBeGreaterThan(1);
    for (const { at, view } of left) expect([view.status, stoppedBy(view.runtime.reason)], at).toEqual(["blocked", "app"]);
  };
  /** Marked as sent by the app that ended. The next one may send one that was not. */
  const wasSent = ({ says }: Left) => says.some((m) => m.startsWith("Sent to"));

  it("waits for the person as stopped by the closing, whatever the moment, and does not begin by itself", async () => {
    process.env.FAKE_SCENARIO = "sleep";
    watch();
    await app.runs.start(key, "T1", "a");
    await until(async () => (await ran("a")) === 1);
    const left = await startAgain();
    waitAsClosed(left.filter(wasSent));
    const free = left.filter((l) => !wasSent(l));
    await until(() => free.every((l) => task("T1", l.app).status === "done"));
    expect(await ran("a")).toBe(1 + free.length);
  });

  it("the same when the app closes and its process ends before that is written, as the desktop app does", async () => {
    app.manager.once("changed", () => {
      void app.close();
      moment("closing");
      moment("closing");
    });
    await app.runs.start(key, "T1", "a");
    waitAsClosed(await startAgain());
    expect(await ran("a")).toBe(0);
  });

  it("the same for a message to a chat: its task does not stay at work with nobody on it", async () => {
    process.env.FAKE_SCENARIO = "ask";
    await app.runs.start(key, "T1", "a");
    await until(() => task().status === "blocked" && !app.runs.state(key).runs.some((r) => r.state === "running"));
    const asked = task().runtime.reason;
    process.env.FAKE_SCENARIO = "sleep";
    watch();
    await app.runs.reply(key, "a", "Use the first one.", "T1");
    await until(async () => (await ran("a")) === 2);
    const left = await startAgain();
    const told = ({ says }: Left) => says.some((m) => m.startsWith(REPLY_SENT));
    waitAsClosed(left.filter(told));
    // Before the message was written down its question is still the one that waits.
    for (const { at, view } of left.filter((l) => !told(l))) expect(view, at).toMatchObject({ status: "blocked", runtime: { reason: asked } });
    expect(await ran("a")).toBe(2);
  });

  describe("in a Terminal window", () => {
    beforeEach(() => app.runs.saveChat(key, "a", { provider: "claude", binary: FAKE, access: "edit", workdir: path.join(dir, "plan"), terminal: true }));
    const opening = () => moments.findIndex((m) => m.at === "right before its window opens");

    it("that did not open yet: the same, and it does not open later either", async () => {
      watch();
      await app.runs.start(key, "T1", "a");
      expect(opened).toHaveLength(1);
      // After that Terminal was told to open it, and the next start knows the window.
      moments.splice(opening() + 1);
      const left = await startAgain();
      waitAsClosed(left.filter(wasSent));
      for (const l of left.filter(wasSent)) expect(l.app.runs.terminals.list(), l.at).toEqual([]);
      expect(opened).toHaveLength(1 + left.filter((l) => !wasSent(l)).length);
    });

    it("that did not open yet, for a task that another computer sent: it is free again, and no window opens for it later", async () => {
      watch();
      await app.runs.take(key, { task: "T1", chat: "a" }, { access: "full", main: false }, () => Promise.resolve());
      moments = moments.slice(0, opening());
      // Its window is known from before it opens; from then until right before that, the list says that nothing began.
      moments = moments.filter(({ data }) => existsSync(path.join(data, "runs", "terminal", path.basename(opened[0]!)))).slice(0, 1);
      expect(moments).toHaveLength(1);
      const [left] = await startAgain();
      expect(left!.view.runtime.history.map((e) => e.type).slice(0, 2)).toEqual(["dispatched", "reopened"]);
      expect(left!.app.runs.terminals.list().filter((w) => w.current === path.basename(opened[0]!, ".command"))).toEqual([]);
    });

    it("that just opened, which the app could not write down any more: its chat works on there", async () => {
      watch();
      await app.runs.start(key, "T1", "a");
      moments = moments.slice(opening(), opening() + 2);
      expect(moments.map((m) => m.at)).toEqual(["right before its window opens", "before the list of runs was written"]);
      // What the launcher does first: it takes itself away and leaves its process id.
      const session = spawn("sleep", ["60"], { stdio: "ignore" });
      others.push(session);
      for (const { data } of moments) {
        const launcher = path.join(data, "runs", "terminal", path.basename(opened[0]!));
        expect(existsSync(launcher)).toBe(true);
        rmSync(launcher);
        writeFileSync(launcher.replace(/command$/, "pid"), String(session.pid));
      }
      for (const l of await startAgain()) {
        expect(l.view.status, l.at).toBe("dispatched");
        expect(l.app.runs.terminals.list(), l.at).toMatchObject([{ agent: "a", task: "T1" }]);
      }
      expect(opened).toHaveLength(1);
    });
  });

  it("one that could not be marked as sent is not taken for stopped later", async () => {
    const add = app.manager.addEvent.bind(app.manager);
    app.manager.addEvent = () => Promise.reject(new Error("the disk is full"));
    await expect(app.runs.start(key, "T1", "a")).rejects.toThrow("the disk is full");
    app.manager.addEvent = add;
    // The person does it by hand instead.
    await app.manager.addEvent(key, { type: "started", task: "T1", agent: "a" }, "ui");
    moment("at work by hand");
    const [left] = await startAgain();
    expect(left!.view.status).toBe("in_progress");
  });
});
