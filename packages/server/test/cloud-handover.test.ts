import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deviceCode, type CommandAction, type CommandResult } from "@aitrack/core";
import { cloudCommand } from "../src/cloud/cli.ts";
import { deviceKey, HubClient, NodeFiles, type CommandOutcome } from "../src/cloud/node.ts";
import { Refusal } from "../src/cloud/tasks.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { go, repo, startHub, STUCK, until, wholeLines, type TestHub } from "./hub.ts";

const FAKE = path.join(repo, "packages/server/test/fixtures/fake-agent.mjs");
const PROJECT = "back-page";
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

// Two apps with a data folder each and the real Go hub.
describe.skipIf(!go)("a project comes back from a backup", () => {
  let dir: string;
  let hub: TestHub;
  let main: Computer;
  let backup: Computer;
  let log: string;
  const env = { ...process.env };

  const computer = async (name: string, lead: "first" | "backup"): Promise<Computer> => {
    const data = path.join(dir, name);
    const files = new NodeFiles(path.join(data, "cloud"));
    const plan = path.join(dir, `${name}-plan`, "page.aitrack");
    await mkdir(files.dir, { recursive: true });
    await mkdir(path.dirname(plan), { recursive: true });
    await writeFile(files.config, JSON.stringify({ hub: hub.url, hubId: "hub.test", name, lead }));
    const chats = ["a", "b"].map((id) => ({ id, name: id }));
    const tasks = [
      { id: "T-1", title: "Long", agent: "a" },
      { id: "T-2", title: "After", agent: "b", dependsOn: ["T-1"] },
      { id: "T-3", title: "By hand", agent: "b" },
    ];
    await writeFile(plan, JSON.stringify({ format: "aitrack", version: 1, project: { id: PROJECT, name: "Back" }, agents: chats, tasks }));
    const key = await deviceKey(files);
    return { name, kid: key.kid, code: await deviceCode(key.jwk), data, plan, client: new HubClient({ hub: hub.url, hubId: "hub.test", name }, key), key: "" };
  };
  const aitrack = (c: Computer, ...args: string[]) => cloudCommand([...args, "--data-dir", c.data]);
  const start = async (c: Computer) => {
    c.app = await startServer({ port: 0, dataDir: c.data, projects: [c.plan], watch: false, controlToken: TOKEN, managerDelayMs: 60_000 });
    c.key = c.app.manager.list()[0]!.key;
    await until(() => c.app!.cloud?.status().connected === true, STUCK);
  };
  const lead = (c: Computer) => c.app!.runs.lead(c.key);
  const status = (c: Computer, id: string) => c.app!.manager.context(c.key).board.byId.get(id)!.status;
  const chats = (c: Computer) => Promise.all(["a", "b"].map((id) => c.app!.runs.saveChat(c.key, id, { provider: "codex", binary: FAKE, access: "edit", workdir: path.dirname(c.plan) })));
  const began = async (id: string) =>
    (await wholeLines(log)).map((l) => JSON.parse(l) as { stdin: string; cwd: string }).filter((l) => l.stdin.includes(`TASK ${id} —`)).map((l) => path.basename(l.cwd).replace("-plan", ""));
  /** What one computer answers when another asks it by hand. */
  const ask = (from: Computer, to: Computer, args?: object) =>
    (from.app!.cloud as unknown as { ask(to: string, p: string, a: CommandAction, args: object | undefined, life: number): Promise<CommandOutcome | null> }).ask(to.kid, PROJECT, "project.handover", args, 20_000);
  const holder = async () => (await main.client.call<{ holder?: string }>("GET", `v1/projects/${PROJECT}/leases/lead`)).holder;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-handover-"));
    log = path.join(dir, "began.log");
    Object.assign(process.env, { AITRACK_NO_LOGIN_SHELL: "1", FAKE_FORMAT: "codex", FAKE_LOG: log, FAKE_SCENARIO: "done", FAKE_UNTIL: path.join(dir, "finish") });
    hub = await startHub(dir);
    main = await computer("Main", "first");
    await main.client.register(hub.setupCode, "node");
    backup = await computer("Backup", "backup");
    await backup.client.register(undefined, "node");
    await aitrack(main, "approve", backup.code, "--computer");
    await aitrack(backup, "trust", main.code, "--computer");
  }, 120_000);

  afterAll(async () => {
    for (const c of [main, backup]) await c?.app?.close();
    await hub?.stop();
    for (const k of ["AITRACK_NO_LOGIN_SHELL", "FAKE_FORMAT", "FAKE_LOG", "FAKE_SCENARIO", "FAKE_UNTIL"]) if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it("when the one that manages first is back and has read what happened; what runs goes on, and nothing begins twice", { timeout: 180_000 }, async () => {
    // The backup is alone for a while: it manages, and one of its chats works.
    await start(backup);
    await until(async () => (await holder()) === backup.kid && lead(backup).here, STUCK);
    await chats(backup);
    await backup.app!.runs.saveProject(backup.key, { autoDispatch: true, maxConcurrent: 1 });
    await until(async () => (await began("T-1")).length === 1, STUCK);

    // Whether both managed at any moment, and what the first one knew when it began to.
    let both = 0;
    let knew: string | undefined;
    const watch = setInterval(() => {
      if (!main.app?.cloud || !main.key) return;
      if (lead(main).here && lead(backup).here) both += 1;
      if (lead(main).here) knew ??= status(main, "T-1");
    }, 5);
    try {
      // A look of the manager is under way there: it is not taken from under it.
      const busy = (backup.app!.supervisor as unknown as { busy: Set<string> }).busy;
      busy.add(backup.key);
      await start(main);
      await until(() => lead(main).name === "Backup", STUCK);
      expect(lead(main).here).toBe(false);
      await chats(main);
      await main.app!.runs.saveProject(main.key, { autoDispatch: true, maxConcurrent: 2 });
      // Here it is asked by hand only.
      main.app!.cloud!.handover.times.steady = 1e9;

      // It takes nothing but the project, and only from a computer of the person.
      expect(await ask(main, backup, { task: "T-1" })).toMatchObject({ ok: false, code: "invalid" });
      const phone = await hub.phone("Pocket");
      await phone.client.register(undefined, "app");
      await aitrack(backup, "approve", phone.code);
      const mac = { kid: backup.kid, enc: (await deviceKey(new NodeFiles(path.join(backup.data, "cloud")))).enc };
      const { jti } = await phone.client.command(mac, PROJECT, "project.handover");
      let said: CommandResult | null = null;
      await until(async () => Boolean((said = await phone.client.result(jti, { kid: backup.kid, jwk: backup.client.key.jwk }))), STUCK);
      expect(said).toMatchObject({ ok: false, code: "refused" });

      expect(await ask(main, backup)).toMatchObject({ ok: false, code: "busy" });
      expect(await holder()).toBe(backup.kid);
      expect(lead(backup).here).toBe(true);

      // It is over: the project goes at once, without being asked again and before the next look at the leases.
      Object.assign(backup.app!.cloud!, { leadTick: async () => undefined });
      busy.delete(backup.key);
      // Told each time that something ends, as in the app: at the first time something else may still be under way there.
      await until(() => (backup.app!.supervisor.emit("manager", { key: backup.key }), lead(main).here), STUCK, 250);
      expect(await holder()).toBe(main.kid);
      delete (backup.app!.cloud as unknown as { leadTick?: unknown }).leadTick;
      expect(lead(backup)).toMatchObject({ here: false, name: "Main" });
      expect(knew).toBe("dispatched");
      // The chat there works on, and the next free one begins here: each task once.
      await until(async () => (await began("T-3")).length === 1, STUCK);
      expect([await began("T-1"), await began("T-3")]).toEqual([["Backup"], ["Main"]]);
      expect(backup.app!.runs.state(backup.key).runs.filter((r) => r.state === "running").map((r) => r.task)).toEqual(["T-1"]);

      // The backup gets nothing back while the first one is there, and the other way round it is not asked for again.
      expect(await ask(backup, main)).toMatchObject({ ok: false, code: "refused" });
      expect(await ask(main, backup)).toMatchObject({ ok: false, code: "elsewhere" });
      // What it began ends there, and its end counts for the one that manages.
      await writeFile(path.join(dir, "finish"), "");
      await until(() => status(main, "T-1") === "done", STUCK);
      await until(async () => (await began("T-2")).length === 1, STUCK);
      expect([await began("T-1"), await began("T-2")]).toEqual([["Backup"], ["Main"]]);
      expect(await holder()).toBe(main.kid);
      expect(both).toBe(0);
    } finally {
      clearInterval(watch);
    }
  });

  it("not before the hub has all that happened at the backup", { timeout: 120_000 }, async () => {
    // The first one goes: the backup has the project again.
    await main.app!.close();
    main.app = undefined;
    await until(() => lead(backup).here, 60_000);
    const node = backup.app!.cloud as unknown as { hubHas(p: string): Promise<boolean>; handover: { times: { stays: number }; wished: Map<string, number> } };
    // Given a moment ago: it stays for a while, however often it is asked.
    await start(main);
    Object.assign(main.app!.cloud!.handover.times, { steady: 200, again: 1000 });
    expect(await ask(main, backup)).toMatchObject({ ok: false, code: "busy" });
    expect(await holder()).toBe(backup.kid);
    const known = node.hubHas.bind(node);
    let during: boolean | undefined;
    let kept = true;
    node.hubHas = async (p) => {
      during = lead(backup).here;
      return kept ? false : known(p);
    };
    node.handover.times.stays = 0;
    expect(await ask(main, backup)).toMatchObject({ ok: false, code: "busy" });
    // Nothing began there while it was about to go; it manages on now.
    expect([during, lead(backup).here, await holder()]).toEqual([false, true, backup.kid]);
    kept = false;
    // The first one asks by itself.
    node.handover.wished.clear();
    await until(() => lead(main).here, 30_000);
    expect(await holder()).toBe(main.kid);
    expect(lead(backup).here).toBe(false);
  });

  it("soon after the one that said no is updated, not an hour after it said so", { timeout: 180_000 }, async () => {
    await main.app!.close();
    main.app = undefined;
    await until(() => lead(backup).here, 60_000);
    // An app from before this.
    let asked = 0;
    backup.app!.cloud!.handover.wanted = async () => {
      asked += 1;
      throw new Refusal("invalid", "not a command this app knows");
    };
    await start(main);
    const { handover } = main.app!.cloud!;
    Object.assign(handover.times, { steady: 200, anew: 1000 });
    await until(() => handover.keeps(PROJECT), STUCK);
    // It does not ask again while the other one just goes on.
    await new Promise((r) => setTimeout(r, 12_000));
    expect([asked, await holder()]).toEqual([1, backup.kid]);
    // Ended for the update without a word to the hub, and there again before its lease is over: the project is still with it.
    const { lead: leases } = backup.app!.cloud as unknown as { lead: { leave(): Promise<void> } };
    leases.leave = async () => undefined;
    await backup.app!.close();
    expect(await holder()).toBe(backup.kid);
    await start(backup);
    await until(() => lead(main).here, 60_000);
    expect(await holder()).toBe(main.kid);
    expect(backup.app!.cloud!.handover).toMatchObject({ given: new Map([[PROJECT, expect.any(Number)]]) });
  });
});
