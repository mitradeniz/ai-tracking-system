import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { deviceCode, inTheWay, type Vitals } from "@aitrack/core";
import { cloudCommand } from "../src/cloud/cli.ts";
import { deviceKey, HubClient, NodeFiles } from "../src/cloud/node.ts";
import type { Offers } from "../src/cloud/offers.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { go, repo, startCounter, startHub, until, wholeLines, type TestHub } from "./hub.ts";

const FAKE = path.join(repo, "packages/server/test/fixtures/fake-agent.mjs");
const GB = 1024 ** 3;
/** Long enough on a busy computer; what takes longer is stuck. */
const SOON = 25_000;

// Two apps with a data folder each and the real Go hub: the acceptance of ATS-62.
describe.skipIf(!go)("two computers work together on a project", () => {
  const token = "0123456789abcdef0123456789abcdef";
  let root: string;
  let dir: string;
  let hub: TestHub;
  /** Between the second computer and the hub. */
  let between: Awaited<ReturnType<typeof startCounter>>;
  /** Between the managing one and the hub. */
  let before: Awaited<ReturnType<typeof startCounter>>;
  let one: Computer;
  let two: Computer;
  let log: string;
  let gate: string;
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
    /** How busy it says it is. */
    is: Pick<Vitals, "cpu" | "memory">;
  }
  type Inner = { offers: Offers; actions: { load: () => Promise<Vitals> }; fleet: { tick(): Promise<void>; look: () => Promise<Vitals> }; ask: (to: string, project: string, action: string, args: object, life: number) => Promise<{ ok: boolean; code?: string; detail: string } | null> };
  const inside = (c: Computer) => c.app!.cloud as unknown as Inner;
  type T = { id: string; agent: string; alsoAgents?: string[]; allowedPaths?: string[]; dependsOn?: string[]; tags?: string[] };

  const computer = async (name: string, lead: "first" | "backup", url: string): Promise<Computer> => {
    const data = path.join(dir, name);
    const files = new NodeFiles(path.join(data, "cloud"));
    const plan = path.join(dir, `${name}-plan`, "page.aitrack");
    await mkdir(files.dir, { recursive: true });
    await mkdir(path.dirname(plan), { recursive: true });
    await writeFile(files.config, JSON.stringify({ hub: url, hubId: "hub.test", name, lead }));
    const key = await deviceKey(files);
    return { name, kid: key.kid, code: await deviceCode(key.jwk), data, plan, client: new HubClient({ hub: hub.url, hubId: "hub.test", name }, key), key: "", is: { cpu: 5, memory: { free: 8 * GB, total: 16 * GB } } };
  };
  const start = async (c: Computer) => {
    c.app = await startServer({ port: 0, dataDir: c.data, projects: [c.plan], watch: false, controlToken: token, managerDelayMs: 60_000, ready: { path: async () => path.join(dir, "bin") } });
    c.key = c.app.manager.list()[0]!.key;
    // This test's computer may be busy itself: each says what the test wants.
    const { actions, fleet } = inside(c);
    actions.load = fleet.look = async () => ({ v: 1, ...c.is, chats: c.app?.runs.activeTotal() ?? 0, limits: [] });
    Object.assign(inside(c).offers.times, { again: 300, most: 1000, there: 100 });
    await until(() => c.app!.cloud?.status().connected === true, SOON);
  };
  const quit = async (c: Computer) => {
    const { app } = c;
    c.app = undefined;
    await app?.close();
  };
  const view = (c: Computer, id: string) => c.app!.manager.context(c.key).board.byId.get(id)!;
  const status = (c: Computer, id: string) => view(c, id).status;
  const state = (c: Computer) => c.app!.runs.state(c.key);
  const auto = (c: Computer, on = true, most = 5) => c.app!.runs.saveProject(c.key, { autoDispatch: on, maxConcurrent: most });
  const chat = (c: Computer, id: string, runner: object = {}) => c.app!.runs.saveChat(c.key, id, { provider: "codex", binary: FAKE, access: "edit", workdir: path.dirname(c.plan), ...runner });
  /** It says how busy it is now, and the other one hears it. */
  const says = async (c: Computer, is: Computer["is"]) => {
    c.is = is;
    // Said also when it is hardly news.
    const other = c === one ? two : one;
    const heard = () => (other.app!.cloud as unknown as { vitalsOf(k: string): { vitals: Vitals } | undefined }).vitalsOf(c.kid)?.vitals.cpu === is.cpu;
    // One that is being said right now may still be the one before.
    await until(async () => {
      if (heard()) return true;
      Object.assign(inside(c), { busy: undefined });
      Object.assign(inside(c).fleet, { last: undefined });
      await inside(c).fleet.tick();
      return heard();
    }, SOON, 300);
  };
  /** Every start of a chat's program: which task, and on which computer. */
  const began = async () =>
    (await wholeLines(log))
      .map((l) => JSON.parse(l) as { stdin: string; cwd: string; args: string[] })
      .flatMap((l) => {
        const task = /TASK (\S+) —/.exec(l.stdin)?.[1];
        return task ? [`${task} ${path.basename(l.cwd).replace("-plan", "")}`] : [];
      });
  const finish = () => writeFile(gate, "");

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "aitrack-cowork-"));
  });
  afterEach(async () => {
    for (const c of [before, between]) if (c) Object.assign(c.state, { change: undefined, lose: undefined, mode: "pass" });
    if (gate) await finish();
    for (const close of open.splice(0).reverse()) await close();
    for (const k of ["FAKE_LOG", "FAKE_SCENARIO", "FAKE_UNTIL"]) if (env[k] === undefined) delete process.env[k];
  });
  afterAll(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  /** Both are on with this plan; the first one manages. Chats are at work until "finish". */
  const both = async (name: string, tasks: T[], { cowork = true, chats = ["a", "b", "c"] }: { cowork?: boolean; chats?: string[] } = {}) => {
    dir = path.join(root, name);
    await mkdir(dir);
    log = path.join(dir, "began.log");
    gate = path.join(dir, "go");
    Object.assign(process.env, { FAKE_LOG: log, FAKE_UNTIL: gate, FAKE_SCENARIO: "done" });
    hub = await startHub(dir);
    open.push(() => hub.stop());
    [before, between] = [await startCounter(hub.url), await startCounter(hub.url)];
    open.push(() => before.stop(), () => between.stop());
    one = await computer("Studio", "first", before.url);
    two = await computer("Mini", "backup", between.url);
    await one.client.register(hub.setupCode, "node");
    await two.client.register(undefined, "node");
    const text = JSON.stringify({ format: "aitrack", version: 1, project: { id: "page", name: "Page" }, settings: { ...(cowork && { cowork }) }, agents: chats.map((id) => ({ id, name: id })), tasks: tasks.map((t) => ({ title: t.id, ...t })) });
    for (const c of [one, two]) await writeFile(c.plan, text);
    await cloudCommand(["approve", two.code, "--computer", "--data-dir", one.data]);
    await cloudCommand(["trust", one.code, "--computer", "--data-dir", two.data]);
    open.push(() => quit(one), () => quit(two));
    await start(one);
    await until(() => one.app!.runs.lead(one.key).here, SOON);
    await start(two);
    await until(() => two.app!.runs.lead(two.key).name === "Studio", SOON);
    await says(one, { ...one.is, cpu: 6 });
    await says(two, { ...two.is, cpu: 6 });
  };
  const everywhere = async (...chats: string[]) => {
    for (const c of [one, two]) for (const id of chats) await chat(c, id);
  };

  /**
   * Whether two run beside each other that must not: by the programs that run on both computers at that moment, not by a
   * board, which still has a task at work on a computer that is off. Looked at whenever something changes, and all the time.
   */
  const watched = (): string[] => {
    const wrong: string[] = [];
    const look = () => {
      const on = [one, two].filter((c) => c.app);
      if (!on.length) return;
      const placed = on.flatMap((c) =>
        [...(c.app!.runs as unknown as { runs: Map<string, { task: string; state: string; begun?: string }> }).runs.values()]
          .filter((r) => r.state === "running" && r.begun !== "no")
          .map((r) => ({ task: r.task, computer: c.kid, works: true })),
      );
      const { board } = on[0]!.app!.manager.context(on[0]!.key);
      for (const p of placed) for (const w of inTheWay(board, p.task, p.computer, placed)) wrong.push(`${p.task} beside ${w.task}`);
    };
    for (const c of [one, two]) c.app!.manager.on("changed", look);
    const timer = setInterval(look, 20);
    open.push(() => clearInterval(timer));
    return wrong;
  };

  it("two tasks that have nothing to do with each other begin at the same time, one on each; the reason is known", { timeout: 90_000 }, async () => {
    await both("Two", [
      { id: "X", agent: "a", allowedPaths: ["site/"] },
      { id: "Y", agent: "b", allowedPaths: ["api/"] },
    ]);
    await everywhere("a", "b");
    await auto(two);
    await auto(one);
    await until(async () => (await began()).length === 2, SOON);
    // Neither is done: they run at the same time.
    expect((await began()).sort()).toEqual(["X Studio", "Y Mini"]);
    await until(() => status(one, "Y") === "in_progress" || status(one, "Y") === "dispatched", SOON);
    expect([view(one, "X").runtime.computer, view(one, "Y").runtime.computer]).toEqual([undefined, two.kid]);
    // Why is written down once a start is on the disk; the chats' programs do not wait for that.
    await until(() => ["X", "Y"].every((id) => state(one).together?.places[id] !== undefined), SOON);
    expect(state(one).together).toEqual({ places: { X: { why: "freest" }, Y: { why: "freest", computer: two.kid } }, waits: {} });
    // The other one knows who gave it.
    await until(() => state(two).together?.places.Y !== undefined, SOON);
    expect(state(two).together!.places).toEqual({ Y: { why: "given" } });
    await finish();
    await until(() => ["X", "Y"].every((id) => status(one, id) === "done" && status(two, id) === "done"), SOON);
    expect(await began()).toHaveLength(2);
    expect(state(one).together).toEqual({ places: {}, waits: {} });
  });

  it("off, everything stays on the managing computer while its chats are free, as before", { timeout: 90_000 }, async () => {
    await both(
      "Off",
      [
        { id: "X", agent: "a", allowedPaths: ["site/"] },
        { id: "Y", agent: "b", allowedPaths: ["site/"] },
        { id: "Z", agent: "c" },
        { id: "Z2", agent: "c" },
      ],
      { cowork: false },
    );
    await everywhere("a", "b", "c");
    // Not even its load counts.
    await says(one, { cpu: 99, memory: { free: GB / 2, total: 16 * GB } });
    await auto(two);
    await auto(one);
    await until(async () => (await began()).length === 3, SOON);
    await new Promise((r) => setTimeout(r, 1500));
    expect((await began()).sort()).toEqual(["X Studio", "Y Studio", "Z Studio"]);
    expect(state(one)).not.toHaveProperty("together");
    expect(state(one).away ?? {}).toEqual({});
  });

  it("turned on at one computer it holds on both, without a restart, and off again as well", { timeout: 90_000 }, async () => {
    await both("Switch", [{ id: "X", agent: "a", allowedPaths: ["x/"] }, { id: "Y", agent: "b", allowedPaths: ["y/"] }], { cowork: false });
    await everywhere("a", "b");
    const settings = (c: Computer) => c.app!.manager.context(c.key).project.settings.cowork === true;
    // Both have a clone of the same repository; this git sends nothing anywhere.
    const git = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    await mkdir(path.join(dir, "bin"));
    await writeFile(path.join(dir, "bin", "git"), `#!/bin/sh\ncase " $* " in *" push "*) exit 0 ;; esac\nexec "${git}" "$@"\n`, { mode: 0o755 });
    for (const c of [one, two]) {
      const at = path.dirname(c.plan);
      execFileSync(git, ["-C", at, "init", "-q"]);
      execFileSync(git, ["-C", at, "remote", "add", "origin", "https://github.com/acme/shop.git"]);
    }
    const post = async (at: string, body: object) => {
      const r = await fetch(`${one.app!.url.replace(/\/$/, "")}/api/projects/${one.key}/${at}`, { method: "POST", headers: { "content-type": "application/json", "x-aitrack-token": token }, body: JSON.stringify(body) });
      expect(r.status).toBe(200);
      return (await r.json()) as { at: string; blocks: unknown[]; others: Array<{ state: string; ready?: { repo: string } }> };
    };
    const flip = async (cowork: boolean) => {
      // On goes over setting it up: what the computers say, and the approval.
      if (cowork) {
        const check = await post("cowork/check", {});
        expect([check.blocks, check.others.map((o) => [o.state, o.ready?.repo])]).toEqual([[], [["ready", "same"]]]);
        await post("cowork/apply", { at: check.at, changes: [] });
      } else await post("info", { cowork });
      await until(() => settings(one) === cowork && settings(two) === cowork, SOON);
    };
    await flip(true);
    expect(state(one).together).toBeDefined();
    await flip(false);
    expect(state(one)).not.toHaveProperty("together");
    expect(await readFile(two.plan, "utf8")).not.toContain("cowork");
    await flip(true);
    await auto(two);
    await auto(one);
    await until(async () => (await began()).length === 2, SOON);
    expect((await began()).map((x) => x.split(" ")[1]).sort()).toEqual(["Mini", "Studio"]);
  });

  it("the same chat works on both, each in a conversation and a folder of its own", { timeout: 90_000 }, async () => {
    await both("Same", ["P", "Q", "R"].map((id) => ({ id, agent: "a", allowedPaths: [`${id}/`] })));
    await everywhere("a");
    await auto(two);
    await auto(one);
    await until(async () => (await began()).length === 2, SOON);
    await new Promise((r) => setTimeout(r, 1500));
    // One on each, and the third one waits for either.
    expect((await began()).sort()).toEqual(["P Studio", "Q Mini"]);
    expect(status(one, "R")).toBe("ready");
    await finish();
    await until(() => ["P", "Q", "R"].every((id) => status(one, id) === "done"), SOON);
    expect(await began()).toHaveLength(3);
    const [here, there] = [one, two].map((c) => c.app!.runs.store.chat(c.key, "a"));
    expect(here!.workdir).not.toBe(there!.workdir);
    expect(state(one).runs.map((r) => r.task).some((t) => t === "Q")).toBe(false);
  });

  it("tasks that change the same paths wait for each other, wherever they are, and the card can say for which", { timeout: 90_000 }, async () => {
    await both("Paths", [
      { id: "X", agent: "a", allowedPaths: ["src/"] },
      { id: "Y", agent: "b", allowedPaths: ["src/api/"] },
      { id: "Z", agent: "c", allowedPaths: ["docs/"] },
    ]);
    await everywhere("a", "b", "c");
    await auto(two);
    await auto(one);
    await until(async () => (await began()).length === 2, SOON);
    await new Promise((r) => setTimeout(r, 1500));
    expect((await began()).sort()).toEqual(["X Studio", "Z Mini"]);
    expect(state(one).together!.waits).toEqual({ Y: { why: "paths", task: "X", path: "src/api/" } });
    // Neither the manager here nor the other computer begins it; the person can.
    await expect(one.app!.runs.start(one.key, "Y", "b", { auto: true })).rejects.toThrow("Y waits for X: both change src/api/.");
    await until(() => status(two, "X") !== "ready", SOON);
    const r = await inside(one).ask(two.kid, "page", "task.take", { task: "Y", chat: "b" }, 20_000);
    expect(r).toMatchObject({ ok: false, code: "busy", detail: '{"why":"paths"}' });
    expect(status(one, "Y")).toBe("ready");
    await finish();
    await until(() => status(one, "Y") === "done", SOON);
    expect((await began()).filter((x) => x.startsWith("Y"))).toHaveLength(1);
  });

  it("a task that names no paths waits for work on another computer, and goes on when that one is off", { timeout: 120_000 }, async () => {
    await both("Alone", [
      { id: "N5", agent: "a", allowedPaths: ["f1/"] },
      { id: "N7", agent: "b", allowedPaths: ["f3/"] },
      { id: "N9", agent: "c" },
    ]);
    // The first two can run on the managing computer only, the third one on the other only.
    await chat(one, "a");
    await chat(one, "b");
    await chat(two, "c");
    const wrong = watched();
    await auto(two);
    await auto(one);
    await until(async () => (await began()).length === 2, SOON);
    await until(() => state(one).together!.waits.N9 !== undefined, SOON);
    await new Promise((r) => setTimeout(r, 1500));
    expect((await began()).sort()).toEqual(["N5 Studio", "N7 Studio"]);
    await quit(one);
    // Nobody works there any more, though the board still has both at work: it knows no better until that one is back.
    await until(async () => (await began()).includes("N9 Mini"), 80_000);
    expect(status(two, "N5")).toMatch(/dispatched|in_progress/);
    expect(await began()).toHaveLength(3);
    expect(wrong).toEqual([]);
  });

  it("no task goes to a computer at its limit, not even to the managing one; it goes on when there is less to do", { timeout: 120_000 }, async () => {
    await both("Load", ["P", "Q"].map((id) => ({ id, agent: id === "P" ? "a" : "b", allowedPaths: [`${id}/`] })));
    await everywhere("a", "b");
    await says(two, { cpu: 97, memory: { free: 8 * GB, total: 16 * GB } });
    await says(one, { cpu: 7, memory: { free: GB, total: 16 * GB } });
    await auto(two);
    await auto(one);
    await until(() => Object.keys(state(one).together!.waits).length === 2, SOON);
    await new Promise((r) => setTimeout(r, 1000));
    expect(state(one).together!.waits).toEqual({ P: { why: "load" }, Q: { why: "load" } });
    expect(await began()).toEqual([]);
    // Asked all the same, it looks at itself and says no.
    expect(await inside(one).ask(two.kid, "page", "task.take", { task: "P", chat: "a" }, 20_000)).toMatchObject({ ok: false, detail: '{"why":"load"}' });
    // The other one has less to do now: both go there, without anything else happening.
    await says(two, { cpu: 20, memory: { free: 8 * GB, total: 16 * GB } });
    await until(async () => (await began()).length === 2, SOON);
    expect((await began()).sort()).toEqual(["P Mini", "Q Mini"]);
  });

  it("a computer's number of chats holds for all its projects, and what needs a sign-in stays on the main computer", { timeout: 90_000 }, async () => {
    await both("Rights", [
      { id: "S", agent: "a", allowedPaths: ["s/"], tags: ["needs-sign-in"] },
      { id: "P", agent: "b", allowedPaths: ["p/"] },
      { id: "Q", agent: "c", allowedPaths: ["q/"] },
    ]);
    await everywhere("a", "b", "c");
    await cloudCommand(["main", "yes", "--data-dir", one.data]);
    await (one.app!.cloud as unknown as { hereChanged(): Promise<void> }).hereChanged();
    await two.app!.runs.setAtOnce(1);
    // The managing one has much more at work: all but the sign-in would go to the other one.
    await one.app!.runs.setAtOnce(1);
    await auto(two);
    await auto(one);
    await until(async () => (await began()).length === 2, SOON);
    await new Promise((r) => setTimeout(r, 1500));
    const now = await began();
    expect(now).toHaveLength(2);
    expect(now).toContain("S Studio");
    expect(now.filter((x) => x.endsWith("Mini"))).toHaveLength(1);
    expect([one, two].map((c) => c.app!.runs.activeTotal())).toEqual([1, 1]);
    expect(state(one).together!.places.S).toEqual({ why: "signIn" });
    await finish();
    await until(() => ["S", "P", "Q"].every((id) => status(one, id) === "done"), SOON);
  });

  it("the access limit of the other computer and 'Stop everything' hold as before", { timeout: 90_000 }, async () => {
    await both("Limits", ["P", "Q", "R"].map((id, i) => ({ id, agent: ["a", "b", "c"][i]!, allowedPaths: [`${id}/`] })));
    await everywhere("a", "b", "c");
    await cloudCommand(["access", "readonly", "--data-dir", two.data]);
    await auto(two);
    await auto(one, true, 1);
    await until(async () => (await began()).length === 1, SOON);
    await until(() => state(one).away?.Q?.[0]?.why === "access" && state(one).away?.R?.[0]?.why === "access", SOON);
    expect(await began()).toEqual(["P Studio"]);
    // Stopped here: nothing is given out any more, also not to the other one, which would take it now.
    await one.app!.runs.stopAll(one.key);
    await cloudCommand(["access", "full", "--data-dir", two.data]);
    await new Promise((r) => setTimeout(r, 2500));
    expect(await began()).toEqual(["P Studio"]);
    // Stopped there: it takes nothing, and what is here goes on.
    await two.app!.runs.stopAll(two.key);
    await auto(one, true, 1);
    await until(async () => (await began()).length === 2, SOON);
    await until(() => Object.values(state(one).away ?? {}).some((w) => w[0]?.why === "auto"), SOON);
    expect((await began()).every((x) => x.endsWith("Studio"))).toBe(true);
  });

  it("nothing begins on the managing computer before the hub knows of it, from the first moment on", { timeout: 90_000 }, async () => {
    await both("First", [{ id: "X", agent: "a" }]);
    await chat(one, "a");
    // It has not heard yet that the other one wants the project too: that comes only when it renews its lease.
    const lead = (one.app!.cloud as unknown as { lead: { rivals: Map<string, number>; sawRival: () => Promise<void> } }).lead;
    lead.sawRival = async () => undefined;
    lead.rivals.clear();
    let lost = 0;
    before.state.lose = (at) => at.endsWith("/events") && Boolean((lost += 1));
    await auto(one);
    await until(() => lost > 0, SOON);
    await new Promise((r) => setTimeout(r, 2000));
    expect(await began()).toEqual([]);
    before.state.lose = undefined;
    await until(async () => (await began()).length === 1, 60_000);
    expect(await began()).toEqual(["X Studio"]);
  });

  it("a computer that is taken for on and does not answer gets nothing: what was for it begins here", { timeout: 90_000 }, async () => {
    await both("Silent", [{ id: "X", agent: "a", allowedPaths: ["x/"] }, { id: "Y", agent: "b", allowedPaths: ["y/"] }]);
    await everywhere("a", "b");
    const { offers } = inside(one);
    // As long as in the app: only the answer that does not come can bring it here within the test.
    Object.assign(offers.times, { again: 60_000, most: 60_000, there: 0, pong: 1000 });
    await quit(two);
    const node = one.app!.cloud as unknown as { on: Map<string, boolean>; lookWhoIsOn: () => Promise<void> };
    node.lookWhoIsOn = async () => undefined;
    node.on.set(two.kid, true);
    await auto(one);
    await until(async () => (await began()).length === 2, SOON);
    expect((await began()).sort()).toEqual(["X Studio", "Y Studio"]);
  });

  it("connections that break change nothing: each task runs once, and none beside one in its way", { timeout: 200_000 }, async () => {
    const tasks: T[] = Array.from({ length: 12 }, (_, i) => ({ id: `B${i}`, agent: ["a", "b", "c"][i % 3]!, allowedPaths: [`f${i % 2}/`] }));
    await both("Breaks", tasks);
    // One chat is set up there only, so that some go there however the connection is.
    await everywhere("a", "b");
    await chat(two, "c");
    await finish();
    const wrong = watched();
    const n = { asked: 0, cut: 0, lost: 0 };
    // By what is asked and not by the clock, and so many times only: then it comes to an end.
    between.state.lose = (at) => {
      if ((n.asked += 1) % 25 === 0 && n.cut < 4) setImmediate(() => (between.cut(), (n.cut += 1)));
      return /\/(result|events)$/.test(at) && n.asked % 4 === 1 && n.lost < 8 ? Boolean((n.lost += 1)) : false;
    };
    for (const c of [one, two]) await auto(c);
    // One that was sent and of which nothing was heard is asked about again when its command is over; here that is at once.
    const old = () => {
      for (const s of Object.values((inside(one).offers as unknown as { sent: Record<string, Record<string, { until: number; jti?: string }>> }).sent.page ?? {})) if (s.jti) s.until = 0;
      one.app!.cloud!.offer(one.key);
    };
    const settled = () => tasks.every((x) => status(one, x.id) === "done");
    await until(() => (settled() ? true : (old(), false)), 170_000, 1000);
    expect(Math.min(n.cut, n.lost), JSON.stringify(n)).toBeGreaterThan(0);
    const all = await began();
    expect(all.map((x) => x.split(" ")[0]).sort()).toEqual(tasks.map((x) => x.id).sort());
    expect(new Set(all.map((x) => x.split(" ")[1])).size).toBe(2);
    expect(wrong).toEqual([]);
  });

  it("what a hub sends in place of a computer's word changes nothing", { timeout: 90_000 }, async () => {
    await both("Words", [{ id: "P", agent: "a" }]);
    const { handle } = one.app!.cloud as unknown as { handle: (name: string, data: string) => unknown };
    const seen: unknown[] = [];
    const note = (e: unknown) => void seen.push(e);
    process.on("unhandledRejection", note);
    const known = (one.app!.cloud as unknown as { vitalsOf(k: string): unknown }).vitalsOf(two.kid);
    for (const record of [null, undefined, 7, {}, { kid: two.kid }, { kid: two.kid, box: "x", iat: Date.now() }]) await handle.call(one.app!.cloud, "status", JSON.stringify({ record }));
    await new Promise((r) => setTimeout(r, 300));
    process.off("unhandledRejection", note);
    expect(seen).toEqual([]);
    expect((one.app!.cloud as unknown as { vitalsOf(k: string): unknown }).vitalsOf(two.kid)).toEqual(known);
  });

  it("the managing computer goes off in the middle: the other one goes on, and nothing begins twice or beside what is in its way", { timeout: 240_000 }, async () => {
    const tasks: T[] = Array.from({ length: 14 }, (_, i) => ({ id: `N${i}`, agent: ["a", "b", "c"][i % 3]!, allowedPaths: i % 5 === 4 ? [] : [`f${i % 4}/`], ...(i > 9 && { dependsOn: [`N${i - 9}`] }) }));
    await both("Many", tasks);
    await everywhere("a", "b", "c");
    await finish();
    const wrong = watched();
    for (const c of [one, two]) await auto(c);
    await until(() => view(one, "N0").status === "done" && one.app!.manager.context(one.key).board.counts.done >= 4, SOON);
    await quit(one);
    // The other one goes on with all there is. What is left waits for a task that is with the one that is off: its change is not in.
    const left = () => two.app!.manager.context(two.key).board.tasks.filter((v) => v.status !== "done");
    const waitsForOne = (id: string): boolean => {
      const v = view(two, id);
      if (v.runtime.computer === one.kid && v.status !== "ready") return true;
      if (v.status === "waiting") return v.reasons.some((r) => r.kind === "dependency" && waitsForOne(r.task));
      const w = state(two).together?.waits[id];
      return v.status === "ready" && w?.why === "paths" && waitsForOne(w.task);
    };
    await until(() => two.app!.runs.lead(two.key).here && left().every((v) => waitsForOne(v.task.id)), 90_000).catch(() => {
      throw new Error(JSON.stringify([left().map((v) => [v.task.id, v.status, v.runtime.computer, v.runtime.reason]), state(two).together, state(two).away, state(two).lead, state(two).errors, state(two).held], null, 1));
    });
    await start(one);
    await auto(one);
    // What was at work when the app closed waits for the person, who sends it on.
    await until(async () => {
      for (const c of [one, two]) for (const v of c.app!.manager.context(c.key).board.tasks) if (v.status === "blocked" && v.runtime.computer === undefined && c.app!.runs.lead(c.key).here) await c.app!.manager.addEvent(c.key, { type: "done", task: v.task.id }, "ui").catch(() => undefined);
      return [one, two].every((c) => c.app!.manager.context(c.key).board.counts.done === tasks.length);
    }, 150_000);
    const all = await began();
    expect(new Set(all.map((x) => x.split(" ")[0])).size).toBe(all.length);
    expect(new Set(all.map((x) => x.split(" ")[1]))).toEqual(new Set(["Studio", "Mini"]));
    expect(wrong).toEqual([]);
  });
});
