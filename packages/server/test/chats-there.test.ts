import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appAnswer, COMMAND_ACTIONS, deviceCode, parseAppDo, parseAppLook, readAppAnswer, readAppFile, type Asker } from "@aitrack/core";
import type { ActionsView } from "../src/chat-actions.ts";
import { cloudCommand } from "../src/cloud/cli.ts";
import { deviceKey, HubClient, NodeFiles } from "../src/cloud/node.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { DEFAULT_RUNNER, type ChatRunner } from "../src/runners/providers.ts";
import { go, readable, startCounter, startHub, STUCK, until, type TestHub } from "./hub.ts";

// A chat on one computer looks at another one of the person, and does there what that one allows (ATS-68).

const BY: Asker = { project: "own", chat: "a", access: "full", unattended: true, network: true, workCommands: true, autoPermissions: true };

describe("what a chat asks of another computer", () => {
  it("is taken only in the form it has", () => {
    expect([parseAppLook(undefined), parseAppLook({ all: true }), parseAppLook({ check: true })]).toEqual([{}, { all: true }, { check: true }]);
    for (const wrong of [{ all: true, check: true }, { all: false }, { project: "x" }, { path: "/" }, []]) expect(parseAppLook(wrong), JSON.stringify(wrong)).toBeNull();
    const good = { by: BY, action: "add-chat", args: { name: "C" } };
    expect(parseAppDo(good)).toEqual(good);
    for (const wrong of [undefined, { ...good, args: { project: "bank" } }, { ...good, args: { auto: true } }, { ...good, allowed: true }, { ...good, by: { ...BY, access: "all" } }, { ...good, by: { ...BY, allowed: true } }, { ...good, by: { ...BY, chat: "a b" } }, { ...good, action: "" }]) expect(parseAppDo(wrong), JSON.stringify(wrong)).toBeNull();
  });

  it("is answered in the result, or in a file when it is long", () => {
    const short = appAnswer({ done: true });
    expect("text" in short && readAppAnswer(short.text)).toEqual({ said: { done: true } });
    const long = appAnswer({ x: "ş".repeat(4000) });
    expect("bytes" in long && readAppFile(long.bytes)).toEqual({ x: "ş".repeat(4000) });
    for (const wrong of ["", "[]", '"done"', "{}", '{"said":[]}', '{"file":"../x","key":"k"}']) expect(readAppAnswer(wrong), wrong).toBeNull();
    expect(readAppFile(new Uint8Array([0xff, 0x7b]))).toBeNull();
  });
});

// Two apps with a data folder each, their own `tell`, and the real Go hub.
describe.skipIf(!go)("a chat asks another computer over the hub", () => {
  const token = "0123456789abcdef0123456789abcdef";
  type App = { name: string; data: string; kid: string; code: string; client: HubClient; app: RunningServer };
  let dir: string;
  let hub: TestHub;
  let way: Awaited<ReturnType<typeof startCounter>>;
  let studio: App;
  let mini: App;
  const open: Array<() => Promise<unknown> | void> = [];

  const fileOf = (c: { name: string }, id: string) => path.join(dir, `${c.name}-code`, id, `${id}.aitrack`);
  const keyOf = (c: App, id: string) => c.app.manager.list().find((p) => p.id === id)!.key;
  const make = async (name: string, projects: string[]) => {
    const data = path.join(dir, name);
    const files = new NodeFiles(path.join(data, "cloud"));
    await mkdir(files.dir, { recursive: true });
    await writeFile(files.config, JSON.stringify({ hub: way.url, hubId: "hub.test", name, lead: name === "Studio" ? "first" : "backup" }));
    const key = await deviceKey(files);
    for (const id of projects) {
      await mkdir(path.join(path.dirname(fileOf({ name }, id)), ".git"), { recursive: true });
      await writeFile(fileOf({ name }, id), JSON.stringify({ format: "aitrack", version: 1, project: { id, name: `Project ${id}` }, agents: [{ id: "a", name: "A" }, { id: "b", name: "B" }], tasks: [{ id: "X", title: "Quiet harbour", agent: "a" }] }));
    }
    return { name, data, kid: key.kid, code: await deviceCode(key.jwk), client: new HubClient({ hub: hub.url, hubId: "hub.test", name }, key) } as App;
  };
  const start = async (c: App, projects: string[]) => {
    c.app = await startServer({ port: 0, dataDir: c.data, projects: projects.map((id) => fileOf(c, id)), watch: false, controlToken: token, managerDelayMs: 60_000, managerProviders: async () => [] });
    await until(() => c.app.cloud?.status().connected === true, STUCK);
  };
  const setUp = (c: App, id: string, chat: string, runner: Partial<ChatRunner>) => c.app.runs.store.setChat(keyOf(c, id), chat, { ...DEFAULT_RUNNER, provider: "claude", ...runner });
  const chatIn = (c: App, id: string, chat: string) => c.app.runs.store.chat(keyOf(c, id), chat);
  /** What chat "a" of "own" on the Studio types. */
  const tell = (...args: string[]) =>
    new Promise<{ code: number; out: string; err: string }>((resolve) =>
      execFile(path.join(studio.data, "tell"), args, { env: { PATH: process.env.PATH, AITRACK_SERVER: studio.app.url, AITRACK_CHAT: "a", AITRACK_CHAT_TOKEN: `${keyOf(studio, "own")}.${studio.app.manager.chats!.token!(keyOf(studio, "own"), "a")}` }, cwd: dir }, (e, out, err) => resolve({ code: e ? Number(e.code) : 0, out, err })),
    );
  const there = (...args: string[]) => tell("do", ...args, "--computer", "mini");
  const call = async (c: App, method: string, at: string, body?: object) => {
    const r = await fetch(`${c.app.url}/api/chat-actions${at}`, { method, headers: { "x-aitrack-token": token, "content-type": "application/json" }, ...(body && { body: JSON.stringify(body) }) });
    return { status: r.status, body: (await r.json()) as ActionsView & { error?: string } };
  };
  const view = async (c: App) => (await call(c, "GET", "")).body;
  const allow = (c: App, id: string) => call(c, "POST", "/allow", { key: keyOf(c, id), allow: true });
  const refused = (said: string) => ({ code: 1, out: "", err: expect.stringContaining(said) as string });
  /** What the hub was sent and what it keeps, also inside the envelopes. */
  const hubSaw = async () => `${readable(way.sent())}\n${readable(await hub.disk())}`;

  beforeEach(async () => {
    dir = await realpath(await mkdtemp(path.join(tmpdir(), "aitrack-there-")));
    hub = await startHub(dir);
    way = await startCounter(hub.url);
    studio = await make("Studio", ["own", "shop"]);
    mini = await make("Mini", ["own", "bank"]);
    await studio.client.register(hub.setupCode, "node");
    await mini.client.register(undefined, "node");
    await cloudCommand(["approve", mini.code, "--computer", "--data-dir", studio.data]);
    await cloudCommand(["trust", studio.code, "--computer", "--data-dir", mini.data]);
    open.push(() => hub.stop(), () => way.stop(), () => studio.app?.close(), () => mini.app?.close());
    await start(studio, ["own", "shop"]);
    await setUp(studio, "own", "a", { access: "full", unattended: true });
    await until(() => way.asked.includes("PUT /v1/status"), STUCK);
    await start(mini, ["own", "bank"]);
    await until(() => studio.app.cloud!.vitalsOf(mini.kid) !== undefined, STUCK);
  }, 120_000);
  afterEach(async () => {
    for (const close of open.splice(0).reverse()) await close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it("reads how the app there is set up, and the hub cannot read what was asked or said", { timeout: 120_000 }, async () => {
    const all = await tell("look", "--computer", "Mini");
    expect(all).toMatchObject({ code: 0 });
    const said = JSON.parse(all.out) as { projects: Array<{ id: string }> };
    expect(said).toMatchObject({ onComputer: "Mini", computer: "Mini", hub: { connected: true }, onHubButNotOpenHere: [{ id: "shop" }] });
    expect(said.projects.map((p) => p.id).sort()).toEqual(["bank", "own"]);

    // One with so much to say that it goes as a file, which is gone from the hub afterwards.
    const plan = JSON.parse(await readFile(fileOf(mini, "bank"), "utf8")) as { tasks: object[] };
    await writeFile(fileOf(mini, "bank"), JSON.stringify({ ...plan, tasks: Array.from({ length: 25 }, (_, i) => ({ id: `B${i}`, title: `Quiet harbour ${i} ${"wide ".repeat(25)}`, agent: "a" })) }));
    await mini.app.manager.reload(keyOf(mini, "bank"));
    for (let i = 0; i < 25; i += 1) expect((await fetch(`${mini.app.url}/api/report`, { method: "POST", headers: { "x-aitrack-token": token, "content-type": "application/json" }, body: JSON.stringify({ project: "bank", task: `B${i}`, agent: "a", status: "blocked", reason: "Which lighthouse?" }) })).status).toBe(201);
    const one = await tell("look", "--computer", "Mini", "--project", "bank");
    expect(one.err).toBe("");
    const { project } = JSON.parse(one.out) as { project: { stuck: object[]; codeFolder: object } };
    expect(project.codeFolder).toMatchObject({ path: path.dirname(fileOf(mini, "bank")) });
    expect(project.stuck).toHaveLength(25);
    const files = (verb: string) => way.asked.filter((a) => a.startsWith(`${verb} /v1/projects/bank/files/`)).length;
    expect([files("PUT"), files("GET"), files("DELETE")]).toEqual([1, 1, 1]);

    const seen = await hubSaw();
    for (const secret of ["app.look", "Quiet harbour", "Which lighthouse", "codeFolder", path.dirname(fileOf(mini, "bank"))]) expect(seen).not.toContain(secret);
    // Nor is what was said in the other computer's list of commands.
    const written = await readFile(path.join(mini.data, "cloud", "commands.jsonl"), "utf8");
    expect(written).toContain("app.look");
    expect(written).not.toContain("codeFolder");
  });

  it("does there what the person allowed there; what they allowed here does not count", { timeout: 120_000 }, async () => {
    await allow(studio, "own");
    const add = (name: string, ...more: string[]) => there("add-chat", "--project", "own", "--name", name, "--tool", "claude", ...more);
    expect(await add("Harbour")).toEqual(refused("not allowed"));
    expect((await view(mini)).log[0]).toMatchObject({ outcome: "refused", action: "add-chat", by: { chat: "a", name: "A", project: "Project own", computer: { id: studio.kid, name: "Studio" } } });

    // Allowed there. Nobody set this chat up there: whatever it is here, it hands nothing on.
    await allow(mini, "own");
    expect(await add("Harbour", "--why", "lighthouse keeper")).toMatchObject({ code: 0, err: "" });
    expect(chatIn(mini, "own", "harbour")).toMatchObject({ provider: "claude", access: "readonly", unattended: false, workCommands: false });
    expect(chatIn(studio, "own", "harbour").provider).toBe("manual");

    // Set up there: what it is there counts, and never more than the person lets others have a chat there do.
    await setUp(mini, "own", "a", { access: "edit", unattended: false });
    await add("Second");
    expect(chatIn(mini, "own", "second")).toMatchObject({ access: "edit", unattended: false });
    await writeFile(path.join(mini.data, "cloud", "computer.json"), JSON.stringify({ access: "readonly" }));
    await add("Third");
    expect(chatIn(mini, "own", "third").access).toBe("readonly");
    await rm(path.join(mini.data, "cloud", "computer.json"));
    // And what it is here can only take something away.
    await setUp(studio, "own", "a", { access: "readonly" });
    await add("Fourth");
    expect(chatIn(mini, "own", "fourth").access).toBe("readonly");

    const listed = JSON.parse((await there("list")).out) as object;
    expect(listed).toMatchObject({ onComputer: "Mini", allowedProjects: [{ id: "own" }] });
    const seen = await hubSaw();
    for (const secret of ["app.do", "add-chat", "lighthouse keeper", "allowedProjects"]) expect(seen).not.toContain(secret);
  });

  it("what needs the person's click waits for it on that computer, and not from one that is trusted no more", { timeout: 120_000 }, async () => {
    await allow(mini, "own");
    const auto = () => mini.app.runs.store.project(keyOf(mini, "own")).autoDispatch;
    const asks = async () => {
      expect(JSON.parse((await there("dispatch", "--project", "own", "--auto", "on")).out)).toMatchObject({ done: false, waitsForThePerson: true });
      return (await view(mini)).requests[0]!;
    };
    const first = await asks();
    expect(first).toMatchObject({ action: "dispatch", by: { computer: { name: "Studio" } } });
    expect((await view(studio)).requests).toEqual([]);
    // There is no way to say yes to it from here.
    expect((await call(studio, "POST", `/requests/${first.id}`, { approve: true })).status).toBe(409);
    for (const word of ["approve", "allow", "decide", "access", "main", "trust", "revoke"]) expect(await there(word, "--project", "own")).toEqual(refused("is not something a chat can do"));
    expect(await there("set-chat", "--project", "own", "--chat", "a", "--access", "full")).toEqual(refused("cannot set"));
    expect(auto()).toBe(false);
    expect((await call(mini, "POST", `/requests/${first.id}`, { approve: true })).status).toBe(200);
    expect(auto()).toBe(true);

    await mini.app.runs.saveProject(keyOf(mini, "own"), { autoDispatch: false });
    const second = await asks();
    await cloudCommand(["revoke", studio.kid, "--data-dir", mini.data]);
    expect(await call(mini, "POST", `/requests/${second.id}`, { approve: true })).toMatchObject({ status: 409, body: { error: expect.stringContaining("not one of yours any more") as string } });
    expect(auto()).toBe(false);
    expect((await view(mini)).requests).toEqual([]);
  });

  it("opens a project of the hub there once the person clicked there", { timeout: 120_000 }, async () => {
    const folder = path.join(dir, "Mini-code", "new");
    await mkdir(path.join(folder, ".git"), { recursive: true });
    const openIt = () => there("open", "--project", "shop", "--folder", folder);
    await allow(studio, "shop");
    expect(await openIt()).toEqual(refused("not allowed"));
    await call(mini, "POST", "/allow", { hub: "shop", allow: true });
    const asked = await openIt();
    expect(asked).toMatchObject({ code: 0, err: "" });
    expect(JSON.parse(asked.out)).toMatchObject({ done: false, waitsForThePerson: true, onComputer: "Mini" });
    expect(mini.app.manager.list().map((p) => p.id)).not.toContain("shop");
    expect((await call(mini, "POST", `/requests/${(await view(mini)).requests[0]!.id}`, { approve: true })).status).toBe(200);
    expect(mini.app.manager.list().find((p) => p.id === "shop")?.filePath).toBe(path.join(folder, "shop.aitrack"));
  });

  it("only a computer of the person is answered, for the projects that computer shares, and by its own rules", { timeout: 120_000 }, async () => {
    const rules = (policy: object) => writeFile(path.join(mini.data, "cloud", "policy.json"), JSON.stringify(policy));
    await allow(mini, "own");
    const phone = await hub.phone("Phone");
    await phone.client.register(undefined, "app");
    await cloudCommand(["approve", phone.code, "--data-dir", mini.data]);
    const enc = studio.app.cloud!.trust.get(mini.kid)!.enc!;
    for (const [action, args] of [["app.look", { all: true }], ["app.do", { by: BY, action: "add-chat", args: { name: "Intruder" } }]] as const) {
      const { jti } = await phone.client.command({ kid: mini.kid, enc }, "own", action, args);
      const line = async () => (await readFile(path.join(mini.data, "cloud", "commands.jsonl"), "utf8").catch(() => "")).split("\n").find((l) => l.includes(jti));
      await until(async () => (await line()) !== undefined, STUCK);
      expect(JSON.parse((await line())!)).toMatchObject({ ok: false, code: "refused" });
    }
    expect(mini.app.manager.context(keyOf(mini, "own")).project.agents).toHaveLength(2);

    await rules({ allow: ["ping", "app.look", "app.do"], projects: ["own", "shop"] });
    const { projects } = JSON.parse((await tell("look", "--computer", "Mini")).out) as { projects: Array<{ id: string }> };
    expect(projects.map((p) => p.id)).toEqual(["own"]);
    await allow(mini, "bank");
    expect(JSON.parse((await there("list")).out)).toMatchObject({ allowedProjects: [{ id: "own" }] });
    expect(await there("add-chat", "--project", "bank", "--name", "C")).toEqual(refused("does not take commands for that project"));
    // A file that names no commands is from before these.
    await rules({});
    expect(await tell("look", "--computer", "Mini")).toEqual(refused("app.look is not allowed on this computer"));
    expect(await there("list")).toEqual(refused("app.do is not allowed on this computer"));
  });

  it("says so when the other computer is off, too old, unknown or without the project", { timeout: 120_000 }, async () => {
    expect(await tell("look", "--computer", "Attic")).toEqual(refused("There are: Mini"));
    expect(await tell("look", "--computer", "Mini", "--project", "shop")).toEqual(refused("not open on this computer"));
    expect(await tell("look", "--computer", "Mini", "--check")).toEqual(refused("Name the project"));
    expect(await there("add-chat", "--name", "C")).toEqual(refused("Name the project"));
    // Without a name it is not taken for a question to this computer, where the same may be allowed.
    await allow(studio, "own");
    for (const none of [["--computer"], ["--computer", ""], ["--computer", "--why", "x"]]) expect((await tell("do", "add-chat", "--project", "own", "--name", "C", ...none)).code, none.join(" ")).toBe(2);
    expect((await tell("look", "--computer", "")).code).toBe(2);
    expect(studio.app.manager.context(keyOf(studio, "own")).project.agents).toHaveLength(2);
    // As an app from before these commands: it does not know them.
    const known = COMMAND_ACTIONS as Record<string, string>;
    const { "app.look": look, "app.do": act } = known;
    delete known["app.look"];
    delete known["app.do"];
    try {
      expect(await tell("look", "--computer", "Mini")).toEqual(refused("has to be updated there"));
      expect(await there("list")).toEqual(refused("has to be updated there"));
    } finally {
      Object.assign(known, { "app.look": look, "app.do": act });
    }
    await mini.app.close();
    await until(async () => (await tell("look", "--computer", "Mini")).err.includes('"Mini" is off or not connected to the hub'), STUCK, 500);
    expect(await there("list")).toEqual(refused('"Mini" is off'));
  });
});
