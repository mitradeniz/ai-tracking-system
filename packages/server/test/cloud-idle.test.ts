import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deviceCode, type CommandAction, type CommandResult } from "@aitrack/core";
import { cloudCommand } from "../src/cloud/cli.ts";
import { deviceKey, HubClient, NodeFiles, type CommandOutcome } from "../src/cloud/node.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { go, repo, startHub, STUCK, until, wholeLines, type TestHub } from "./hub.ts";

const FAKE = path.join(repo, "packages/server/test/fixtures/fake-agent.mjs");
const PROJECT = "idle-page";
const TOKEN = "0123456789abcdef0123456789abcdef";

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

/**
 * Two computers as they come out of the box: both are set to "this one first". On one of them the project is only open,
 * with its manager and automatic dispatch off, as it is after "From another computer…". While the other one sleeps, the
 * lease goes there. (26 December 2026: it stayed there for a day and a half, and nothing was reviewed or sent anywhere.)
 */
describe.skipIf(!go)("a computer where the project is only open", () => {
  let dir: string;
  let hub: TestHub;
  let works: Computer;
  let idle: Computer;
  let log: string;
  const env = { ...process.env };

  const computer = async (name: string): Promise<Computer> => {
    const data = path.join(dir, name);
    const files = new NodeFiles(path.join(data, "cloud"));
    const plan = path.join(dir, `${name}-plan`, "page.aitrack");
    await mkdir(files.dir, { recursive: true });
    await mkdir(path.dirname(plan), { recursive: true });
    await writeFile(files.config, JSON.stringify({ hub: hub.url, hubId: "hub.test", name }));
    const chats = ["a", "b"].map((id) => ({ id, name: id }));
    const tasks = [
      { id: "T-1", title: "Runs when the computer falls asleep", agent: "a" },
      { id: "T-2", title: "Ready since", agent: "b", dependsOn: ["T-1"] },
    ];
    await writeFile(plan, JSON.stringify({ format: "aitrack", version: 1, project: { id: PROJECT, name: "Idle" }, agents: chats, tasks, settings: { requireApproval: true } }));
    const key = await deviceKey(files);
    return { name, kid: key.kid, code: await deviceCode(key.jwk), data, plan, client: new HubClient({ hub: hub.url, hubId: "hub.test", name }, key), key: "" };
  };
  const aitrack = (c: Computer, ...args: string[]) => cloudCommand([...args, "--data-dir", c.data]);
  const start = async (c: Computer) => {
    c.app = await startServer({ port: 0, dataDir: c.data, projects: [c.plan], watch: false, controlToken: TOKEN, managerDelayMs: 200, managerProviders: async () => [] });
    c.key = c.app.manager.list()[0]!.key;
    await until(() => c.app!.cloud?.status().connected === true, STUCK);
  };
  const lead = (c: Computer) => c.app!.runs.lead(c.key);
  const status = (c: Computer, id: string) => c.app!.manager.context(c.key).board.byId.get(id)!.status;
  const looks = (c: Computer) => c.app!.supervisor.state(c.key).log;
  const began = async (id: string) =>
    (await wholeLines(log)).map((l) => JSON.parse(l) as { stdin: string; cwd: string }).filter((l) => l.stdin.includes(`TASK ${id} —`)).map((l) => path.basename(l.cwd).replace("-plan", ""));
  const ask = (from: Computer, to: Computer) =>
    (from.app!.cloud as unknown as { ask(to: string, p: string, a: CommandAction, args: object | undefined, life: number): Promise<CommandOutcome | null> }).ask(to.kid, PROJECT, "project.handover", undefined, 20_000);
  const holder = async () => (await works.client.call<{ holder?: string }>("GET", `v1/projects/${PROJECT}/leases/lead`)).holder;
  /** The computer sleeps: it renews nothing, and its lease runs out (here at once) until "wake". */
  const sleep = async (c: Computer) => {
    const node = c.app!.cloud! as unknown as { leadTick?: unknown; lead: { held: Map<string, unknown> } };
    Object.assign(node, { leadTick: async () => undefined });
    node.lead.held.clear();
    await c.client.call("DELETE", `v1/projects/${PROJECT}/leases/lead`);
    return () => void delete node.leadTick;
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-idle-"));
    log = path.join(dir, "began.log");
    Object.assign(process.env, {
      AITRACK_NO_LOGIN_SHELL: "1",
      FAKE_FORMAT: "codex",
      FAKE_LOG: log,
      FAKE_SCENARIO: "done",
      FAKE_UNTIL: path.join(dir, "finish"),
      FAKE_MANAGER_ANSWER: JSON.stringify({ summary: "looked", actions: [{ type: "approve", task: "T-1", note: "The report covers the task." }] }),
    });
    hub = await startHub(dir);
    works = await computer("Works");
    await works.client.register(hub.setupCode, "node");
    idle = await computer("Idle");
    await idle.client.register(undefined, "node");
    await aitrack(works, "approve", idle.code, "--computer");
    await aitrack(idle, "trust", works.code, "--computer");
  }, 120_000);

  afterAll(async () => {
    for (const c of [works, idle]) await c?.app?.close();
    await hub?.stop();
    for (const k of ["AITRACK_NO_LOGIN_SHELL", "FAKE_FORMAT", "FAKE_LOG", "FAKE_SCENARIO", "FAKE_UNTIL", "FAKE_MANAGER_ANSWER"]) if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it("gives it back to the one that works on it: what finished meanwhile is reviewed and the ready task begins, without a word of the person", { timeout: 180_000 }, async () => {
    await start(works);
    await until(async () => lead(works).here && (await holder()) === works.kid, STUCK);
    const { runs, supervisor } = works.app!;
    for (const id of ["a", "b"]) await runs.saveChat(works.key, id, { provider: "codex", binary: FAKE, access: "edit", workdir: path.dirname(works.plan) });
    await supervisor.setSettings(works.key, { enabled: true, provider: "codex", binary: FAKE, fullAuthority: true });
    await until(async () => (await began("T-1")).length === 1, STUCK);

    await start(idle);
    Object.assign(works.app!.cloud!.handover.times, { steady: 200, again: 500 });
    // It has no lease to ask for: it would do nothing with it.
    Object.assign(idle.app!.cloud!.handover.times, { steady: 200, again: 500 });
    const asked: string[] = [];
    const theirs = idle.app!.cloud! as unknown as { ask(...a: unknown[]): Promise<unknown> };
    const askThere = theirs.ask.bind(theirs);
    theirs.ask = (...a) => (a[2] === "project.handover" && asked.push(String(a[1])), askThere(...a));

    // The lid is closed while T-1 runs: the other computer has the project from now on.
    const wake = await sleep(works);
    await until(async () => (await holder()) === idle.kid, STUCK);
    // Awake again, and T-1 ends: its chat worked on.
    wake();
    await until(() => lead(works).name === "Idle", STUCK);
    await writeFile(path.join(dir, "finish"), "");
    await until(() => status(works, "T-1") !== "in_progress" && status(works, "T-1") !== "dispatched", STUCK);

    // Nobody writes anything.
    await until(() => status(works, "T-1") === "done", 60_000);
    expect(looks(works).filter((r) => r.trigger === "manual")).toEqual([]);
    expect(looks(works).some((r) => r.trigger === "auto" && r.actions.some((a) => a.type === "approve" && a.task === "T-1" && a.ok))).toBe(true);
    await until(async () => (await began("T-2")).length === 1, 60_000);
    expect(await began("T-2")).toEqual(["Works"]);
    expect(await holder()).toBe(works.kid);
    expect(lead(idle)).toMatchObject({ here: false, name: "Works" });
    expect(asked).toEqual([]);
  });

  it("gives it to nobody but a trusted computer, and keeps it once something there works on it", { timeout: 120_000 }, async () => {
    const wake = await sleep(works);
    await until(async () => (await holder()) === idle.kid && lead(idle).here, STUCK);
    // Asked by hand only, from here on.
    works.app!.cloud!.handover.times.steady = 1e9;
    wake();
    await until(() => lead(works).name === "Idle", STUCK);
    idle.app!.cloud!.handover.times.stays = 0;

    // A phone the person approved may write to the manager, but it manages nothing.
    const phone = await hub.phone("Pocket");
    await phone.client.register(undefined, "app");
    await aitrack(idle, "approve", phone.code);
    const mac = { kid: idle.kid, enc: (await deviceKey(new NodeFiles(path.join(idle.data, "cloud")))).enc };
    const { jti } = await phone.client.command(mac, PROJECT, "project.handover");
    let said: CommandResult | null = null;
    await until(async () => Boolean((said = await phone.client.result(jti, { kid: idle.kid, jwk: (await deviceKey(new NodeFiles(path.join(idle.data, "cloud")))).jwk }))), STUCK);
    expect(said).toMatchObject({ ok: false, code: "refused" });
    expect(await holder()).toBe(idle.kid);

    // Its person switches automatic dispatch on there: it is one that manages first, as it is set.
    await idle.app!.runs.saveProject(idle.key, { autoDispatch: true });
    expect(await ask(works, idle)).toMatchObject({ ok: false, code: "refused" });
    expect(await holder()).toBe(idle.kid);
    // And off again: it is given.
    await idle.app!.runs.saveProject(idle.key, { autoDispatch: false });
    await until(async () => (await ask(works, idle))?.ok === true, STUCK, 500);

    // No longer trusted there: its word moves nothing any more.
    await until(async () => (await holder()) === works.kid, STUCK);
    const again = await sleep(works);
    await until(async () => (await holder()) === idle.kid, STUCK);
    again();
    await aitrack(idle, "untrust", works.kid);
    const answer = await ask(works, idle).catch(() => null);
    expect(answer?.ok ?? false).toBe(false);
    expect(await holder()).toBe(idle.kid);
  });
});
