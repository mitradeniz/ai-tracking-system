import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, type RunningServer } from "../src/index.ts";
import { repo, until } from "./hub.ts";

const FAKE = path.join(repo, "packages/server/test/fixtures/fake-agent.mjs");
const never = () => new Promise<void>(() => undefined);

describe("a task that another computer sent, when the app closes while it begins", () => {
  let dir: string;
  let data: string;
  let app: RunningServer;
  let key: string;
  let starts: number;
  const open: RunningServer[] = [];
  const env = { ...process.env };
  const start = async () => {
    app = await startServer({ port: 0, dataDir: data, projects: [path.join(dir, "plan", "demo.aitrack")], watch: false, cloud: false });
    open.push(app);
    key = app.manager.list()[0]!.key;
    // The other computer manages the project: nothing begins by itself here.
    app.runs.lead = () => ({ here: false });
  };
  /** The app starts again with what is on the disk now: its process ended here, whatever it would still have written. */
  const endsHere = async () => {
    const left = path.join(dir, `data-${(starts += 1)}`);
    // The app may still write: the list of runs first, as it says that one is over only after the events do.
    const runs = path.join(data, "runs");
    await cp(runs, path.join(left, "runs"), { recursive: true, filter: (from) => !from.endsWith(".tmp") });
    await cp(data, left, { recursive: true, filter: (from) => !from.endsWith(".tmp") && from !== runs });
    data = left;
  };
  const task = () => app.manager.context(key).board.byId.get("T1")!;
  const types = () => task().runtime.history.map((e) => e.type);
  /** How often the chat's program ran. */
  const ran = async () => (await readFile(path.join(dir, "ran.log"), "utf8").catch(() => "")).split("\n").filter(Boolean).length;
  const take = (told: () => Promise<void>) => app.runs.take(key, { task: "T1", chat: "a" }, { access: "full", main: false }, told).then(() => "yes", (e: { why?: string }) => e.why ?? String(e));
  const runOf = () => app.runs.state(key).runs.find((r) => r.task === "T1")!;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-take-"));
    [data, starts] = [path.join(dir, "data"), 0];
    await mkdir(path.join(dir, "plan"));
    await writeFile(
      path.join(dir, "plan", "demo.aitrack"),
      JSON.stringify({ format: "aitrack", version: 1, project: { id: "demo", name: "Demo" }, agents: [{ id: "a", name: "A" }], tasks: [{ id: "T1", title: "One", agent: "a" }] }),
    );
    process.env.FAKE_LOG = path.join(dir, "ran.log");
    await start();
    await app.runs.saveChat(key, "a", { provider: "codex", binary: FAKE, access: "edit", workdir: path.join(dir, "plan") });
    await app.runs.saveProject(key, { autoDispatch: true });
  });
  afterEach(async () => {
    for (const a of open.splice(0)) await a.close();
    for (const k of ["FAKE_LOG", "FAKE_SCENARIO"]) if (env[k] === undefined) delete process.env[k];
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  it.each([
    ["closes, and the others know that it began", async () => void (await app.close())],
    ["closes, and the others cannot be told", async () => (await app.close(), Promise.reject(new Error("no hub")))],
    ["closes before the others answer", async () => (await app.close(), await endsHere(), never())],
    ["ends without closing", async () => (await endsHere(), never())],
  ] as Array<[string, () => Promise<void>]>)("%s: its program did not start, so it can be sent again, and runs once", async (_how, told) => {
    let asked = false;
    const answer = take(async () => {
      expect(task().status).toBe("dispatched");
      await told().finally(() => (asked = true));
    });
    await until(() => asked || starts > 0);
    if (!starts) await answer, await endsHere();
    expect(await ran()).toBe(0);
    await start();
    expect(task().status).toBe("ready");
    expect(types()).toEqual(["dispatched", "reopened"]);
    expect(await take(() => Promise.resolve())).toBe("yes");
    await until(() => task().status === "done");
    expect(await ran()).toBe(1);
  });

  it("another computer began it meanwhile, by the person's word: it stays there", async () => {
    await take(() => app.close());
    await endsHere();
    // Taken back there and begun, before this computer starts again.
    const ts = new Date(Date.now() + 5).toISOString();
    await writeFile(path.join(data, "events", `${key}.others.jsonl`), `${JSON.stringify({ id: "e-there", ts, task: "T1", agent: "a", type: "started", source: "runner", origin: "d_there" })}\n`);
    await start();
    expect(types()).toEqual(["dispatched", "reopened", "started"]);
    expect(task()).toMatchObject({ status: "in_progress", runtime: { computer: "d_there" } });
    expect(await ran()).toBe(0);
  });

  it.each([
    ["closes", async () => void (await app.close())],
    ["ends without closing", async () => undefined],
  ] as Array<[string, () => Promise<void>]>)("%s while its program runs: it waits for the person, as before", async (_how, end) => {
    process.env.FAKE_SCENARIO = "sleep";
    expect(await take(() => Promise.resolve())).toBe("yes");
    await until(async () => (await ran()) === 1);
    await end();
    await endsHere();
    await start();
    expect(task().status).toBe("blocked");
    expect(task().runtime.reason).toMatch(/stopped when the app closed/);
    expect(types()).not.toContain("reopened");
  });

  it("ends right when its program may start: nobody can say whether it did, so it waits for the person", async () => {
    const inner = app.runs as unknown as { writeActive: () => Promise<void> };
    const write = inner.writeActive.bind(app.runs);
    let writes = 0;
    inner.writeActive = async () => {
      await write();
      // The first one is from before it was marked as sent.
      if ((writes += 1) === 2) await endsHere();
    };
    await take(() => Promise.resolve());
    await start();
    expect(task().status).toBe("blocked");
    expect(types()).not.toContain("reopened");
  });

  it("closes right then: this process knows that it did not start", async () => {
    const inner = app.runs as unknown as { writeActive: () => Promise<void> };
    const write = inner.writeActive.bind(app.runs);
    let writes = 0;
    inner.writeActive = async () => {
      await write();
      if ((writes += 1) === 2) await app.close();
    };
    await take(() => Promise.resolve());
    await endsHere();
    await start();
    expect(task().status).toBe("ready");
    expect(await ran()).toBe(0);
  });

  it("does not start its program when that cannot be written down first", async () => {
    const inner = app.runs as unknown as { writeActive: () => Promise<void> };
    await take(async () => {
      inner.writeActive = () => Promise.reject(new Error("the disk is full"));
    });
    expect(task().status).toBe("failed");
    expect(task().runtime.reason).toContain("the disk is full");
    expect(await ran()).toBe(0);
  });

  it("the person stopped it before the app closed: that counts, and it goes to nobody by itself", async () => {
    await take(async () => {
      app.runs.stop(runOf().id);
      await app.close();
    });
    expect(task().status).toBe("blocked");
    await endsHere();
    await start();
    expect(task().status).toBe("blocked");
    expect(types()).not.toContain("reopened");
    expect(await ran()).toBe(0);
  });

  it("the same for a chat that opens in a Terminal window: none opens", async () => {
    const opened: string[] = [];
    app.runs.terminalPlatform = "darwin";
    app.runs.pythonHere = () => true;
    app.runs.openTerminal = async (_app, file) => void opened.push(file);
    await app.runs.saveChat(key, "a", { provider: "claude", binary: FAKE, access: "edit", workdir: path.join(dir, "plan"), terminal: true });
    await take(() => app.close());
    await endsHere();
    await start();
    expect(task().status).toBe("ready");
    expect(types()).toEqual(["dispatched", "reopened"]);
    expect(opened).toEqual([]);
  });

  it("the person sends it here in the same moment: it begins once", async () => {
    const mine = () => app.runs.start(key, "T1", "a").then(() => "yes", (e: Error) => e.message);
    const got = await Promise.all([take(() => Promise.resolve()), mine(), mine()]);
    expect(got.filter((x) => x === "yes")).toHaveLength(1);
    await until(() => task().status === "done");
    expect(await ran()).toBe(1);
    expect(types().filter((t) => t === "dispatched")).toHaveLength(1);
  });

  it("one that was sent here, on this computer, waits as before", async () => {
    app.manager.once("changed", () => void app.close());
    await app.runs.start(key, "T1", "a");
    await endsHere();
    await start();
    expect(task().status).toBe("blocked");
    expect(types()).toEqual(["dispatched", "blocked"]);
    expect(await ran()).toBe(0);
  });
});
