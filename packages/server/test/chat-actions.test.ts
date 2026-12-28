import { execFile } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionRequest, ActionsView } from "../src/chat-actions.ts";
import { ChatActions, within } from "../src/chat-actions.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { DEFAULT_RUNNER, type ChatRunner } from "../src/runners/providers.ts";

// What a chat may do in the app for the person (`tell do`), and what one that was fooled cannot.

const TOKEN = "0123456789abcdef0123456789abcdef";
let dir: string;
let data: string;
let app: RunningServer;
/** The project of the chat that acts, one the person allowed, and one they did not. */
let own: string;
let shop: string;
let bank: string;

const plan = (id: string, agents = [{ id: "a", name: "A" }, { id: "b", name: "B" }]) => JSON.stringify({ format: "aitrack", version: 1, project: { id, name: id.toUpperCase() }, agents, tasks: [{ id: "X", title: "The form", agent: "a" }] });
const fileOf = (id: string) => path.join(dir, id, `${id}.aitrack`);
const start = () => startServer({ port: 0, dataDir: data, projects: ["own", "shop", "bank"].map(fileOf), watch: false, controlToken: TOKEN, cloud: false, managerProviders: async () => [] });
const keyOf = (id: string) => app.manager.list().find((p) => p.filePath === fileOf(id))!.key;

beforeEach(async () => {
  dir = realpathSync(await mkdtemp(path.join(tmpdir(), "aitrack-do-")));
  data = path.join(dir, "data");
  for (const id of ["own", "shop", "bank"]) {
    await mkdir(path.join(dir, id, ".git"), { recursive: true });
    await writeFile(fileOf(id), plan(id));
  }
  app = await start();
  [own, shop, bank] = ["own", "shop", "bank"].map(keyOf) as [string, string, string];
  await app.runs.store.setChat(own, "a", { ...DEFAULT_RUNNER, provider: "claude" });
  // It was started in its project's folder.
  vi.spyOn(app.runs, "foldersOf").mockImplementation((key, chat) => (key === own && chat === "a" ? [path.join(dir, "own")] : []));
});
afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const tokenOf = (key: string, chat: string) => `${key}.${app.manager.chats!.token!(key, chat)}`;
const run = (args: string[], env: Record<string, string>) =>
  new Promise<{ code: number; out: string; err: string }>((resolve) => execFile(path.join(data, "tell"), ["do", ...args, "--server", app.url], { env: { PATH: process.env.PATH, ...env }, cwd: dir }, (e, out, err) => resolve({ code: e ? Number(e.code) : 0, out, err })));
/** Chat "a" of the project "own". */
const chat = (...args: string[]) => run(args, { AITRACK_CHAT: "a", AITRACK_CHAT_TOKEN: tokenOf(own, "a") });
const post = (at: string, body: object, headers: Record<string, string> = { "x-aitrack-token": TOKEN }) => fetch(`${app.url}${at}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const view = async () => (await (await fetch(`${app.url}/api/chat-actions`, { headers: { "x-aitrack-token": TOKEN } })).json()) as ActionsView;
const allow = (key: string, yes = true) => post("/api/chat-actions/allow", { key, allow: yes });
const decide = (r: ActionRequest | undefined, approve: boolean) => post(`/api/chat-actions/requests/${r!.id}`, { approve });
const agents = (key: string) => app.manager.context(key).project.agents;
const refused = (said: string) => ({ code: 1, out: "", err: expect.stringContaining(said) as string });

describe("what a chat may do in the app", { timeout: 60_000 }, () => {
  it("does the simple things in a project the person allowed, without asking, and writes them down", async () => {
    await allow(shop);
    await mkdir(path.join(dir, "own", "code"));
    expect(await chat("add-chat", "--project", "shop", "--name", "Tasarım", "--tool", "claude", "--role", "Draws", "--why", "for the form")).toMatchObject({ code: 0 });
    expect(agents(shop)).toContainEqual(expect.objectContaining({ id: "tasarim", name: "Tasarım", tool: "claude", role: "Draws" }));
    expect(app.runs.store.chat(shop, "tasarim")).toMatchObject({ provider: "claude", access: "edit", unattended: false });
    expect(await chat("set-chat", "--project", "shop", "--chat", "tasarim", "--effort", "high", "--session", "perTask")).toMatchObject({ code: 0 });
    expect(app.runs.store.chat(shop, "tasarim")).toMatchObject({ effort: "high", session: "perTask" });
    expect(await chat("set-chat", "--project", "shop", "--chat", "b", "--tool", "codex")).toMatchObject({ code: 0 });
    expect(app.runs.store.chat(shop, "b")).toMatchObject({ provider: "codex", access: "edit" });
    // A path as the chat would type it.
    expect(await chat("folder", "--project", "shop", "--folder", "own/code")).toMatchObject({ code: 0 });
    expect(app.manager.context(shop).project.settings.repoPath).toBe("../own/code");

    const { log, requests } = await view();
    expect(requests).toEqual([]);
    expect(log.map((e) => [e.outcome, e.action, e.target?.name])).toEqual([
      ["done", "folder", "SHOP"],
      ["done", "set-chat", "SHOP"],
      ["done", "set-chat", "SHOP"],
      ["done", "add-chat", "SHOP"],
      ["allowed", undefined, "SHOP"],
    ]);
    for (const e of log.slice(0, 4)) expect(e.by).toEqual({ key: own, chat: "a", name: "A", project: "OWN" });
    expect(log[3]!.why).toBe("for the form");
    expect((await stat(path.join(data, "chat-actions.json"))).mode & 0o777).toBe(0o600);
  });

  it("only prepares cowork, automatic dispatch and removing: the person's click does it", async () => {
    await allow(shop);
    const auto = () => app.runs.store.project(shop).autoDispatch;
    expect(JSON.parse((await chat("dispatch", "--project", "shop", "--auto", "on", "--why", "you\u202E asked")).out)).toMatchObject({ done: false, waitsForThePerson: true });
    expect(auto()).toBe(false);
    const first = (await view()).requests[0];
    expect(first).toMatchObject({ action: "dispatch", args: { auto: "on" }, why: "you asked", by: { name: "A" }, target: { name: "SHOP", file: fileOf("shop") } });
    // Asked again: what the person saw before is not what a click on it does now.
    await chat("dispatch", "--project", "shop", "--auto", "on");
    expect((await decide(first, true)).status).toBe(409);
    expect(auto()).toBe(false);
    const { requests } = await view();
    expect(requests).toHaveLength(1);
    expect((await decide(requests[0], true)).status).toBe(200);
    expect(auto()).toBe(true);
    expect((await decide(requests[0], true)).status).toBe(409);

    await chat("remove", "--project", "shop");
    expect((await decide((await view()).requests[0], false)).status).toBe(200);
    // A no is a no for a while.
    expect(await chat("remove", "--project", "shop")).toEqual(refused("said no"));
    expect(app.manager.keys()).toContain(shop);
    expect((await view()).log.map((e) => e.outcome).slice(0, 5)).toEqual(["refused", "declined", "asked", "approved", "asked"]);
  });

  it("takes a project off the list on the person's click, and its permission goes with it", async () => {
    await allow(shop);
    await chat("remove", "--project", "shop");
    expect((await decide((await view()).requests[0], true)).status).toBe(200);
    expect(app.manager.keys()).not.toContain(shop);
    expect(existsSync(fileOf("shop"))).toBe(true);
    await post("/api/projects", { filePath: fileOf("shop") });
    expect(app.manager.keys()).toContain(shop);
    expect((await view()).allowed.projects).toEqual([]);
    expect(await chat("add-chat", "--project", "shop", "--name", "C")).toEqual(refused("not allowed"));
  });

  it("turns cowork on with the changes the person saw, looking at the computers again", async () => {
    await allow(shop);
    const seen: string[] = [];
    const actions = await new ChatActions({
      manager: app.manager,
      runs: app.runs,
      dataDir: path.join(dir, "other"),
      cowork: {
        look: async () => ({ blocks: [] }) as never,
        preview: (_key, answer) => ({ changes: (JSON.parse(answer) as { tasks: [] }).tasks, dropped: [] }),
        check: async () => ({ at: "now", blocks: [] }) as never,
        apply: async (key, at, changes) => void seen.push(`${key} ${at} ${JSON.stringify(changes)}`),
      },
    }).load();
    await actions.allow({ key: shop }, true);
    const changes = [{ id: "X", allowedPaths: ["src/"] }];
    await actions.do({ key: own, chat: "a" }, "cowork", { project: "shop", changes: JSON.stringify(changes) });
    expect(seen).toEqual([]);
    const { requests } = actions.view();
    expect(requests[0]!.args.changes).toEqual(changes);
    await actions.decide(requests[0]!.id, true);
    expect(seen).toEqual([`${shop} now ${JSON.stringify(changes)}`]);
    // With the real one: a computer that cannot take part is said at once, and nothing is asked of the person.
    expect((await chat("cowork", "--project", "shop")).code).toBe(1);
    expect((await view()).requests).toEqual([]);
  });

  it("knows a chat the app started by what it gave its program", async () => {
    vi.restoreAllMocks();
    await allow(shop);
    const script = path.join(dir, "own", "agent.sh");
    await writeFile(script, `#!/bin/sh\n"${path.join(data, "tell")}" do folder --project shop --folder "$PWD" > out.txt 2>&1\n`);
    await app.runs.store.setChat(own, "a", { ...DEFAULT_RUNNER, provider: "custom", command: `/bin/sh ${script}` });
    await app.runs.start(own, "X");
    await vi.waitFor(async () => expect(await readFile(path.join(dir, "own", "out.txt"), "utf8")).toContain('"done": true'), { timeout: 20_000, interval: 100 });
    expect(app.manager.context(shop).project.settings.repoPath).toBe("../own");
    expect((await view()).log[0]).toMatchObject({ outcome: "done", by: { chat: "a", project: "OWN" } });
    // It does not work there any more: the same is the person's to decide.
    await vi.waitFor(() => expect(app.runs.foldersOf(own, "a")).toEqual([]), { timeout: 20_000, interval: 100 });
  });
});

describe("a chat that was fooled", { timeout: 60_000 }, () => {
  const before = async () => JSON.stringify([await readFile(fileOf("bank"), "utf8"), app.runs.store.project(bank), app.manager.keys()]);

  it("does nothing in a project that is not allowed, whatever it calls itself", async () => {
    await allow(shop);
    const was = await before();
    for (const args of [["add-chat", "--name", "C"], ["set-chat", "--chat", "a", "--tool", "claude"], ["folder", "--folder", path.join(dir, "own")], ["cowork"], ["dispatch", "--auto", "on"], ["remove"]]) {
      expect(await chat(args[0]!, "--project", "bank", ...args.slice(1)), args[0]).toEqual(refused("not allowed"));
    }
    expect(await chat("open", "--project", "hidden", "--folder", path.join(dir, "own"))).toEqual(refused("not allowed"));
    // Its own project gets the name of the allowed one: that is no permission, and the name is nobody's then.
    await writeFile(fileOf("own"), plan("shop"));
    await app.manager.reload(own);
    expect(await chat("add-chat", "--project", "shop", "--name", "C")).toEqual(refused("Several projects"));
    expect(await chat("add-chat", "--project", own, "--name", "C")).toEqual(refused("not allowed"));
    expect(await before()).toBe(was);
    const { requests, log } = await view();
    expect(requests).toEqual([]);
    expect(log.filter((e) => e.outcome === "refused" && e.target?.name === "BANK").map((e) => e.action).sort()).toEqual(["add-chat", "cowork", "dispatch", "folder", "remove", "set-chat"]);
  });

  it("is not offered what is the person's, and refused when it asks for it", async () => {
    await allow(shop);
    const { out } = await chat("list");
    expect(JSON.parse(out)).toEqual({ withoutAsking: ["open", "folder", "add-chat", "set-chat"], whenThePersonClicks: ["cowork", "dispatch", "remove"], allowedProjects: [{ id: "shop", name: "SHOP" }], allowedOnTheHub: [], waitingForThePerson: [] });
    for (const action of ["approve", "trust", "revoke", "main", "access", "connect", "sign-in", "remove-from-hub", "allow", "decide", "constructor", "__proto__"]) {
      expect(await chat(action, "--project", "shop"), action).toEqual(refused("not something a chat can do"));
    }
    // Its key and its token open none of the person's doors.
    const chatKey = (await readFile(path.join(data, "chat-key"), "utf8")).trim();
    const doors = ["/api/cloud/approve", "/api/cloud/trust", "/api/cloud/revoke", "/api/cloud/settings", "/api/cloud/connect", "/api/cloud/projects/remove", "/api/chat-actions/allow", "/api/chat-actions/requests/x", `/api/projects/${shop}/runners/a`];
    for (const at of doors) for (const key of [chatKey, tokenOf(own, "a").split(".")[1]!]) expect((await post(at, { allow: true, approve: true, key: bank }, { "x-aitrack-token": key })).status, at).toBe(401);
    expect((await fetch(`${app.url}/api/chat-actions`)).status).toBe(401);
    const { log } = await view();
    expect(log.filter((e) => e.outcome === "refused")).toHaveLength(12);
  });

  it("cannot give itself a permission or approve its own request", async () => {
    await allow(shop);
    await chat("remove", "--project", "shop");
    const { id } = (await view()).requests[0]!;
    for (const args of [["allow", "--project", "bank"], ["approve", "--project", "shop"], ["remove", "--project", "shop", "--approve", "true"], ["dispatch", "--project", "shop", "--auto", "on", "--request", id]]) expect((await chat(...args)).code, args.join(" ")).toBe(1);
    expect(app.manager.keys()).toContain(shop);
    expect((await view()).allowed).toEqual({ projects: [shop], hub: [] });
    // Taken back: what it had prepared is gone too, and stays so when the app starts again.
    await allow(shop, false);
    expect(await view()).toMatchObject({ allowed: { projects: [] }, requests: [] });
    await app.close();
    app = await start();
    expect(await chat("add-chat", "--project", "shop", "--name", "C")).toEqual(refused("not allowed"));
    expect((await view()).log.map((e) => e.outcome)).toContain("withdrawn");
  });

  it("has to show which chat it is", async () => {
    await allow(shop);
    const add = ["add-chat", "--project", "shop", "--name", "C"];
    expect(await run(add, { AITRACK_CHAT: "a" })).toEqual(refused("only a chat that the app started"));
    // Another chat's name with its own token, a made up one, and one of another project.
    for (const env of [{ AITRACK_CHAT: "b", AITRACK_CHAT_TOKEN: tokenOf(own, "a") }, { AITRACK_CHAT: "a", AITRACK_CHAT_TOKEN: `${own}.${"0".repeat(64)}` }, { AITRACK_CHAT: "a", AITRACK_CHAT_TOKEN: `${bank}.${tokenOf(own, "a").split(".")[1]}` }]) {
      expect(await run(add, env)).toEqual(refused("has not shown"));
    }
    expect(await run(add, { AITRACK_CHAT: "gone", AITRACK_CHAT_TOKEN: tokenOf(own, "gone") })).toEqual(refused("in no project"));
    for (const headers of [{}, { "x-aitrack-token": TOKEN }]) expect((await post("/api/do", { action: "add-chat" }, headers as Record<string, string>)).status).toBe(401);
    expect(agents(shop)).toHaveLength(2);
    expect((await view()).log[1]).toMatchObject({ outcome: "refused", action: "add-chat", times: 3 });
    expect((await view()).log[1]).not.toHaveProperty("by");
  });

  it("widens nobody's access", async () => {
    await allow(shop);
    for (const [name, value] of Object.entries({ access: "full", unattended: "true", network: "true", workdir: "/", extraDirs: "/", allowedTools: "Bash", command: "sh", extraArgs: "-x", binary: "/bin/sh", terminal: "true", locks: "" })) {
      for (const args of [["set-chat", "--chat", "a"], ["add-chat", "--name", "C"]]) expect(await chat(args[0]!, "--project", "shop", ...args.slice(1), `--${name}`, value), name).toEqual(refused("cannot set"));
    }
    expect(await chat("add-chat", "--project", "shop", "--name", "C", "--tool", "custom")).toEqual(refused("not one of the programs"));
    // New chats start with full access here, but this one has none of that itself.
    const much: ChatRunner = { ...DEFAULT_RUNNER, provider: "claude", access: "full", unattended: true, network: true, terminal: true, extraDirs: "/etc", allowedTools: "Bash", extraArgs: "-x", binary: "/bin/sh" };
    await app.runs.store.setNewChat(shop, "project", much);
    // A chat that was here once left its rights behind under this id.
    await app.runs.store.setChat(shop, "c", { ...much, provider: "manual" });
    expect(await chat("add-chat", "--project", "shop", "--name", "C")).toMatchObject({ code: 0 });
    expect(agents(shop).map((a) => a.id)).toEqual(["a", "b", "c-2"]);
    const little = { provider: "claude", access: "edit", unattended: false, network: false };
    const made = app.runs.store.chat(shop, "c-2");
    expect(made).toMatchObject(little);
    for (const k of ["terminal", "extraDirs", "allowedTools", "extraArgs", "binary"] as const) expect(made[k], k).toBeUndefined();
    // Nor does one get more by being set up: not even from a chat that has it all.
    await app.runs.store.setChat(own, "a", much);
    await app.runs.store.setChat(shop, "b", { ...DEFAULT_RUNNER, access: "readonly" });
    expect(await chat("set-chat", "--project", "shop", "--chat", "b", "--tool", "claude")).toMatchObject({ code: 0 });
    expect(app.runs.store.chat(shop, "b")).toMatchObject({ ...little, access: "readonly" });
    // One that is set up keeps its program, and one the person locked keeps everything.
    expect(await chat("set-chat", "--project", "shop", "--chat", "b", "--tool", "codex")).toEqual(refused("the person's to choose"));
    await app.runs.store.setChat(shop, "a", { ...DEFAULT_RUNNER, locks: ["model"] });
    expect(await chat("set-chat", "--project", "shop", "--chat", "a", "--tool", "claude")).toEqual(refused("locked"));
    expect(within({ ...much, provider: "custom", command: "sh" }, much)).toMatchObject({ provider: "manual", command: undefined });
  });

  it("chooses only a folder that it may write in itself; any other one is the person's click", async () => {
    await allow(shop);
    const to = (folder: string) => chat("folder", "--project", "shop", "--folder", folder);
    const code = () => app.manager.context(shop).project.settings.repoPath;
    await mkdir(path.join(dir, "plain"));
    await symlink(path.join(dir, "bank"), path.join(dir, "own", "link"));
    for (const folder of ["/", homedir(), path.dirname(homedir()), data, dir, path.join(dir, "own", ".git")]) expect((await to(folder)).code, folder).toBe(1);
    expect(await to(path.join(dir, "gone"))).toEqual(refused("no such folder"));
    expect(await to(path.join(dir, "plain"))).toEqual(refused("not in a git repository"));
    expect((await view()).requests).toEqual([]);
    // Through a link it is still the other project's folder.
    expect(JSON.parse((await to(path.join(dir, "own", "link"))).out)).toMatchObject({ waitsForThePerson: true });
    expect(code()).toBeUndefined();
    const { requests } = await view();
    expect(requests[0]).toMatchObject({ action: "folder", args: { folder: path.join(dir, "bank") } });
    // The folder is another one when the person clicks.
    await rm(path.join(dir, "bank", ".git"), { recursive: true });
    expect((await decide(requests[0], true)).status).toBe(409);
    expect(code()).toBeUndefined();
    await mkdir(path.join(dir, "bank", ".git"));
    expect((await decide(requests[0], true)).status).toBe(200);
    expect(code()).toBe("../bank");
    // One that may only read writes nowhere, and one with full access everywhere.
    await app.runs.store.setChat(own, "a", { ...DEFAULT_RUNNER, provider: "claude", access: "readonly" });
    expect(JSON.parse((await to(path.join(dir, "own"))).out)).toMatchObject({ waitsForThePerson: true });
    await app.runs.store.setChat(own, "a", { ...DEFAULT_RUNNER, provider: "claude", access: "full" });
    expect(JSON.parse((await to(path.join(dir, "bank"))).out)).toMatchObject({ done: true });
  });

  it("does not hide what it did behind many tries, and does not go on without end", async () => {
    const actions = await new ChatActions({ manager: app.manager, runs: app.runs, dataDir: path.join(dir, "other") }).load();
    await actions.allow({ key: shop }, true);
    const a = { key: own, chat: "a" };
    await actions.do(a, "add-chat", { project: "shop", name: "C" });
    for (let i = 0; i < 130; i += 1) await actions.do(a, `try-${i}`, {}).catch(() => undefined);
    const { log } = actions.view();
    expect(log.filter((e) => e.outcome === "refused")).toHaveLength(100);
    expect(log.map((e) => e.outcome)).toContain("done");
    for (let i = 0; i < 59; i += 1) await actions.do(a, "folder", { project: "shop", folder: path.join(dir, "own") });
    await expect(actions.do(a, "folder", { project: "shop", folder: path.join(dir, "own") })).rejects.toThrow("last hour");
  });
});
