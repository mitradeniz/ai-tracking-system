import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { boxJson, deviceCode, newPayload, readPhoneBoard, readPhoneRequests, REQUEST_LIMITS, shownRequest, signEnvelope, type CommandResult, type PhoneRequest } from "@aitrack/core";
import type { ActionRequest, ActionsView } from "../src/chat-actions.ts";
import { cloudCommand } from "../src/cloud/cli.ts";
import { CommandRunner, DEFAULT_POLICY, deviceKey, HubClient, NodeFiles, readPolicy, TrustStore, type NodeActions } from "../src/cloud/node.ts";
import { phoneRequest, requestsHere, requestsName } from "../src/cloud/requests.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { DEFAULT_RUNNER } from "../src/runners/providers.ts";
import { go, noTasks, readable, startCounter, startHub, STUCK, until, type TestHub } from "./hub.ts";

// What a chat prepared, approved or declined on the phone (ATS-67-F1), and what somebody who is not the person cannot do with it.

const HOME = "/Users/somebody";
const REQUEST: ActionRequest = {
  id: "0123456789abcdef",
  at: "2026-01-15T08:20:00.000Z",
  by: { key: "k", chat: "a", name: "Claude A", project: "Shop" },
  action: "dispatch",
  target: { name: "Shop", key: "k", file: `${HOME}/shop/shop.aitrack` },
  args: { auto: "on" },
};
const of = (r: Partial<ActionRequest>) => phoneRequest({ ...REQUEST, ...r }, ["request.decide"], HOME);

describe("a request on the phone", () => {
  it("says who asks, what for and what changes, and nothing of where the project's file is", () => {
    expect(of({})).toEqual({ id: REQUEST.id, at: REQUEST.at, action: "dispatch", by: { chat: "a", name: "Claude A", project: "Shop" }, project: "Shop", auto: "on", can: ["request.decide"] });
    const changes = [{ id: "X", allowedPaths: ["src/"], dependsOn: ["Y"], mainOnly: true as const, why: "they meet" }];
    expect(of({ action: "cowork", args: { changes } }).changes).toEqual([{ id: "X", allowedPaths: ["src/"], dependsOn: ["Y"], mainOnly: true }]);
    const there = of({ action: "open", target: { name: "shop", hub: "shop" }, args: { folder: `${HOME}/code/shop` }, by: { ...REQUEST.by, computer: { id: "d_x", name: "Mini" } }, why: `see ${HOME}/notes.txt` });
    expect(there).toMatchObject({ hub: "shop", folder: "~/code/shop", by: { computer: "Mini" }, why: "see notes.txt", can: ["request.decide"] });
    expect(there).not.toHaveProperty("project");
    expect(of({ action: "folder", args: { folder: "/Volumes/Work/shop" } }).folder).toBe("/Volumes/Work/shop");
    expect(of({ action: "folder", args: { folder: `${HOME}else/shop` } }).folder).toBe(`${HOME}else/shop`);
  });

  it("is not offered when not all of it can be seen there, or when this computer does not take that", () => {
    const long = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `T-${i}`, dependsOn: ["X"] }));
    const cut: Array<Partial<ActionRequest>> = [
      { action: "folder", args: { folder: `${HOME}/a\u202eb` } },
      { action: "folder", args: { folder: `${HOME}/a\u200bb` } },
      { action: "folder", args: { folder: `${HOME}/a  b` } },
      { action: "folder", args: { folder: `/x/${"a".repeat(REQUEST_LIMITS.folder)}` } },
      { by: { ...REQUEST.by, name: "sk-0123456789abcdefghij" } },
      { target: { ...REQUEST.target, name: `${HOME}/Shop` } },
      { action: "cowork", args: { changes: long(REQUEST_LIMITS.changes + 1) } },
      { action: "cowork", args: { changes: [{ id: "X", allowedPaths: Array.from({ length: REQUEST_LIMITS.lines + 1 }, () => "a") }] } },
      { action: "cowork", args: { changes: [{ id: "X", allowedPaths: [`${HOME}/secret`] }] } },
      { action: "cowork", args: { changes: [{ id: "X", allowedPaths: Array.from({ length: 90 }, (_, i) => `${i}${"ş".repeat(290)}`) }] } },
    ];
    for (const r of cut) {
      expect(of(r), JSON.stringify(r).slice(0, 200)).toMatchObject({ cut: true });
      expect(of(r)).not.toHaveProperty("can");
    }
    expect(of({ action: "cowork", args: { changes: long(REQUEST_LIMITS.changes) } })).toHaveProperty("can");
    const off = phoneRequest(REQUEST, ["ping"], HOME);
    expect([off.can, off.cut]).toEqual([undefined, undefined]);
  });
});

describe("where a request goes", () => {
  const docs = (requests: ActionRequest[], own: string[], told = (_: string) => true) => [...requestsHere({ open: () => requests, decide: async () => undefined }, (key) => ({ k: "shop", o: "own" })[key]).docs(own, [], told)].map(([p, d]) => [p, d.requests.length]);
  const opens = (by: string): ActionRequest => ({ ...REQUEST, action: "open", target: { name: "new", hub: "new" }, by: { ...REQUEST.by, key: by }, args: { folder: "/x" } });

  it("is a project that is open here and goes to the hub", () => {
    expect(docs([REQUEST, REQUEST], ["own", "shop"])).toEqual([["shop", 2]]);
    expect(docs([REQUEST], ["own"])).toEqual([]);
    expect(docs([opens("k")], ["own", "shop"])).toEqual([["shop", 1]]);
    // The chat is on another computer, in a project that is not open here.
    expect(docs([opens("")], ["own", "shop"])).toEqual([["own", 1]]);
    expect(docs([opens("")], [])).toEqual([]);
    expect(docs([opens("k")], ["own", "shop"], (p) => p !== "new")).toEqual([]);
  });
});

describe("the person's word from a phone", () => {
  let dir: string;
  const did: string[] = [];
  let waiting: ActionRequest[];
  const chats = {
    open: () => waiting,
    decide: async (id: string, yes: boolean) => {
      waiting = waiting.filter((r) => r.id !== id);
      did.push(`${id} ${yes}`);
    },
  };
  let mac: Awaited<ReturnType<typeof deviceKey>>;
  let finger: typeof mac;
  let phone: typeof mac;
  let trust: TrustStore;
  let runner: CommandRunner;
  let allow = DEFAULT_POLICY;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-word-"));
    [mac, finger, phone] = await Promise.all(["mac", "finger", "phone"].map((n) => deviceKey(new NodeFiles(path.join(dir, n))))) as [typeof mac, typeof mac, typeof mac];
    trust = new TrustStore(path.join(dir, "trust.json"));
    await trust.addLocal(phone.jwk, "Phone");
    await trust.addLocal(finger.jwk, "Finger", { strong: true });
    did.length = 0;
    waiting = [REQUEST];
    allow = DEFAULT_POLICY;
    const none = async () => "ok";
    const actions: NodeActions = { projects: () => [{ key: "k", hubId: "shop", name: "Shop" }, { key: "o", hubId: "other", name: "Other" }], run: none, tasks: noTasks, handBack: none, stopRuns: none, stopLook: none, message: none, editMessage: none, unsend: none, addImage: none, readImage: async () => new Uint8Array(), board: () => null, manager: () => null, requests: requestsHere(chats, (key) => (key === "k" ? "shop" : undefined), HOME) };
    runner = new CommandRunner(mac, trust, () => allow, actions);
  });
  afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  const sign = async (from: typeof mac, args: object, { project = "shop", at = Date.now() } = {}) =>
    signEnvelope(from.sign, from.kid, { ...newPayload("command", mac.kid, { box: await boxJson("command", from.kid, mac.kid, mac.enc, { project, action: "request.decide", args: args as Record<string, unknown> }) }), iat: at, exp: at + 60_000 });
  const run = async (envelope: unknown) => {
    const r = await runner.run(envelope);
    return (await r.later) ?? r;
  };
  const shown = () => shownRequest(of({}));
  const send = async (from: typeof mac, args: object, more?: object) => run(await sign(from, args, more));

  it("does it once, with the key that asks for a fingerprint", async () => {
    const yes = await sign(finger, { approve: true, shown: shown() });
    expect(await run(yes)).toMatchObject({ ok: true });
    expect(did).toEqual([`${REQUEST.id} true`]);
    // The same signature again, and a new one for what was decided.
    expect(await run(yes)).toMatchObject({ ok: false, detail: "refused: replayed" });
    waiting = [REQUEST];
    expect(await run(yes)).toMatchObject({ ok: false, detail: "refused: replayed" });
    waiting = [];
    expect(await send(finger, { approve: true, shown: shown() })).toMatchObject({ ok: false, code: "gone" });
    expect(did).toHaveLength(1);
  });

  it("declines without doing it", async () => {
    expect(await send(finger, { approve: false, shown: shown() })).toMatchObject({ ok: true, detail: "declined" });
    expect(did).toEqual([`${REQUEST.id} false`]);
  });

  it("takes neither from the everyday key, whatever it says of itself", async () => {
    for (const approve of [true, false]) expect(await send(phone, { approve, shown: shown() })).toMatchObject({ ok: false, code: "strong" });
    expect(await send(phone, { approve: true, shown: shown(), strong: true })).toMatchObject({ ok: false, code: "strong" });
    expect(did).toEqual([]);
  });

  it("not when it is something else than what waits here", async () => {
    const others: object[] = [{ auto: "off" }, { id: "1123456789abcdef" }, { action: "remove" }, { project: "Bank" }, { why: "other words" }, { by: { ...shown().by, name: "Claude B" } }, { sudo: true }, { at: "2026-01-15T08:20:01.000Z" }];
    for (const o of others) expect(await send(finger, { approve: true, shown: { ...shown(), ...o } }), JSON.stringify(o)).toMatchObject({ ok: false, code: "gone" });
    const { auto: _, ...less } = shown();
    expect(await send(finger, { approve: true, shown: less })).toMatchObject({ ok: false, code: "gone" });
    // Changed here after the phone showed it.
    const before = shown();
    waiting = [{ ...REQUEST, target: { ...REQUEST.target, name: "Bank" } }];
    expect(await send(finger, { approve: true, shown: before })).toMatchObject({ ok: false, code: "gone" });
    waiting = [REQUEST];
    // It waits in another project.
    expect(await send(finger, { approve: true, shown: shown() }, { project: "other" })).toMatchObject({ ok: false, code: "gone" });
    expect(await send(finger, { approve: true })).toMatchObject({ ok: false, code: "invalid" });
    expect(did).toEqual([]);
  });

  it("not when not all of it was to be seen on the phone", async () => {
    waiting = [{ ...REQUEST, by: { ...REQUEST.by, name: "sk-0123456789abcdefghij" } }];
    expect(await send(finger, { approve: true, shown: shownRequest(phoneRequest(waiting[0]!, [], HOME)) })).toMatchObject({ ok: false, code: "refused" });
    expect(did).toEqual([]);
  });

  it("not after its time, and not from a key that was taken out", async () => {
    expect(await send(finger, { approve: true, shown: shown() }, { at: Date.now() - 10 * 60_000 })).toMatchObject({ ok: false, detail: "refused: expired" });
    await trust.remove(finger.kid);
    expect(await send(finger, { approve: true, shown: shown() })).toMatchObject({ ok: false, detail: "refused: unknown or untrusted key" });
    expect(did).toEqual([]);
  });

  it("not where the policy does not name it: a file from before it says nothing of it", async () => {
    const file = path.join(dir, "policy.json");
    await writeFile(file, "{}");
    allow = await readPolicy(file);
    expect(await send(finger, { approve: true, shown: shown() })).toMatchObject({ ok: false, code: "refused" });
    allow = { ...DEFAULT_POLICY, projects: ["other"] };
    expect(await send(finger, { approve: true, shown: shown() })).toMatchObject({ ok: false, code: "refused" });
    expect(did).toEqual([]);
  });
});

// Two apps with a data folder each, the real Go hub, and a phone with both its keys.
describe.skipIf(!go)("what a chat prepared, over the hub", () => {
  const token = "0123456789abcdef0123456789abcdef";
  type App = { name: string; data: string; kid: string; code: string; client: HubClient; app: RunningServer };
  type Phone = Awaited<ReturnType<TestHub["phone"]>>;
  let dir: string;
  let hub: TestHub;
  let way: Awaited<ReturnType<typeof startCounter>>;
  let studio: App;
  let mini: App;
  let everyday: Phone;
  let finger: Phone;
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
      await writeFile(fileOf({ name }, id), JSON.stringify({ format: "aitrack", version: 1, project: { id, name: `Project ${id}` }, agents: [{ id: "a", name: "Quiet harbour" }], tasks: [{ id: "X", title: "The form", agent: "a" }] }));
    }
    return { name, data, kid: key.kid, code: await deviceCode(key.jwk), client: new HubClient({ hub: hub.url, hubId: "hub.test", name }, key) } as App;
  };
  const start = async (c: App, projects: string[]) => {
    c.app = await startServer({ port: 0, dataDir: c.data, projects: projects.map((id) => fileOf(c, id)), watch: false, controlToken: token, managerDelayMs: 60_000, managerProviders: async () => [] });
    await until(() => c.app.cloud?.status().connected === true, STUCK);
  };
  const call = async (c: App, method: string, at: string, body?: object) => {
    const r = await fetch(`${c.app.url}/api/chat-actions${at}`, { method, headers: { "x-aitrack-token": token, "content-type": "application/json" }, ...(body && { body: JSON.stringify(body) }) });
    return { status: r.status, body: (await r.json()) as ActionsView };
  };
  const view = async (c: App) => (await call(c, "GET", "")).body;
  /** What chat "a" of "own" types there. */
  const ask = (c: App, ...args: string[]) =>
    new Promise<string>((resolve, reject) =>
      execFile(path.join(c.data, "tell"), ["do", ...args, "--server", c.app.url], { env: { PATH: process.env.PATH, AITRACK_CHAT: "a", AITRACK_CHAT_TOKEN: `${keyOf(c, "own")}.${c.app.manager.chats!.token!(keyOf(c, "own"), "a")}` }, cwd: dir }, (e, out, err) => (e ? reject(new Error(err)) : resolve(out))),
    );
  /** What the phone shows of a project from one computer; null: that one never wrote anything there. */
  const seen = async (c: App, project: string, by = everyday): Promise<PhoneRequest[] | null> => {
    const doc = await by.reader.doc(project, requestsName(c.kid));
    return doc && readPhoneRequests(doc.body)!.requests;
  };
  const comes = async (c: App, project: string, n: number) => {
    let all: PhoneRequest[] | null = null;
    await until(async () => (all = await seen(c, project))?.length === n, 30_000, 200);
    return all!;
  };
  const decide = async (from: Phone, c: App, project: string, r: PhoneRequest, approve: boolean): Promise<CommandResult> => {
    const { enc, jwk } = c.client.key;
    const { jti } = await from.client.command({ kid: c.kid, enc }, project, "request.decide", { approve, shown: shownRequest(r) });
    let said: CommandResult | null = null;
    await until(async () => Boolean((said = await from.client.result(jti, { kid: c.kid, jwk }))), STUCK, 200);
    return said!;
  };
  const cli = (c: { data: string }, ...args: string[]) => cloudCommand([...args, "--data-dir", c.data]);

  beforeEach(async () => {
    dir = await realpath(await mkdtemp(path.join(tmpdir(), "aitrack-asked-")));
    hub = await startHub(dir);
    way = await startCounter(hub.url);
    studio = await make("Studio", ["own", "shop"]);
    mini = await make("Mini", ["own"]);
    [everyday, finger] = [await hub.phone("Pocket"), await hub.phone("Finger")];
    await studio.client.register(hub.setupCode, "node");
    await mini.client.register(undefined, "node");
    await everyday.client.register(undefined, "app");
    await finger.client.register(undefined, "app", true);
    await cli(studio, "approve", mini.code, "--computer");
    await cli(studio, "approve", everyday.code);
    await cli(studio, "approve", finger.code, "--strong");
    await cli(mini, "trust", studio.code, "--computer");
    await cli(mini, "trust", everyday.code);
    await cli(mini, "trust", finger.code, "--strong");
    for (const p of [everyday, finger]) for (const c of [studio, mini]) await p.trust.addLocal(c.client.key.jwk, c.name, { kind: "node" });
    open.push(() => hub.stop(), () => way.stop(), () => studio.app?.close(), () => mini.app?.close());
    await start(studio, ["own", "shop"]);
    await start(mini, ["own"]);
    // Connected is not yet that: a backup that asks the hub before the first one has taken the project sees nobody, and goes on as if it were alone until it asks again.
    await until(() => mini.app.cloud!.leadOf(keyOf(mini, "own")).holder === studio.kid, STUCK);
    for (const c of [studio, mini]) await c.app.runs.store.setChat(keyOf(c, "own"), "a", { ...DEFAULT_RUNNER, provider: "claude" });
  }, 120_000);
  afterEach(async () => {
    for (const close of open.splice(0).reverse()) await close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it("is done once on the computer where it waits, and leaves the phone and the desktop together", { timeout: 120_000 }, async () => {
    const auto = () => mini.app.runs.store.project(keyOf(mini, "own")).autoDispatch;
    await call(mini, "POST", "/allow", { key: keyOf(mini, "own"), allow: true });
    await ask(mini, "dispatch", "--project", "own", "--auto", "on", "--why", "so that nobody waits");
    // This computer does not manage the project: the board comes from the other one.
    expect(mini.app.cloud!.leadOf(keyOf(mini, "own"))).toMatchObject({ here: false, holder: studio.kid });
    const [r] = await comes(mini, "own", 1);
    expect(r).toMatchObject({ action: "dispatch", auto: "on", by: { chat: "a", name: "Quiet harbour", project: "Project own" }, why: "so that nobody waits", can: ["request.decide"] });
    expect(await seen(studio, "own")).toBeNull();
    // Neither the hub nor the other computer can say yes, nor the phone in a pocket.
    expect(`${readable(way.sent())}\n${readable(await hub.disk())}`).not.toMatch(/Quiet harbour|nobody waits/);
    expect(await decide(everyday, mini, "own", r!, true)).toMatchObject({ ok: false, code: "strong" });
    expect(await decide(finger, mini, "own", { ...r!, auto: "off" }, true)).toMatchObject({ ok: false, code: "gone" });
    expect(auto()).toBe(false);

    expect(await decide(finger, mini, "own", r!, true)).toMatchObject({ ok: true });
    expect(auto()).toBe(true);
    expect((await view(mini)).requests).toEqual([]);
    expect(await seen(mini, "own")).toEqual([]);
    expect(await decide(finger, mini, "own", r!, true)).toMatchObject({ ok: false, code: "gone" });
    expect((await view(mini)).log.map((e) => e.outcome)).toEqual(["approved", "asked", "allowed"]);
  });

  it("goes from the phone when it is declined at the computer, and from the computer when it is declined on the phone", { timeout: 120_000 }, async () => {
    await call(studio, "POST", "/allow", { key: keyOf(studio, "shop"), allow: true });
    await ask(studio, "remove", "--project", "shop");
    const [first] = await comes(studio, "shop", 1);
    await call(studio, "POST", `/requests/${first!.id}`, { approve: false });
    await comes(studio, "shop", 0);
    await ask(studio, "dispatch", "--project", "shop", "--auto", "on");
    const [second] = await comes(studio, "shop", 1);
    expect(await decide(finger, studio, "shop", second!, false)).toMatchObject({ ok: true });
    expect((await view(studio)).requests).toEqual([]);
    expect(studio.app.runs.store.project(keyOf(studio, "shop")).autoDispatch).toBe(false);
    expect(studio.app.manager.list().map((p) => p.id)).toContain("shop");
  });

  it("opens a project that is not open there, and takes one off the list, and nothing stays behind", { timeout: 120_000 }, async () => {
    const folder = path.join(dir, "Mini-code", "new");
    await mkdir(path.join(folder, ".git"), { recursive: true });
    await until(async () => readPhoneBoard((await everyday.reader.doc("shop", "board"))?.body) !== null, STUCK, 200);
    await call(mini, "POST", "/allow", { hub: "shop", allow: true });
    const before = way.asked.length;
    expect(await ask(mini, "open", "--project", "shop", "--folder", folder)).toContain("waitsForThePerson");
    // In the project of the chat: this computer is not one that shares the other until it has it open.
    const [r] = await comes(mini, "own", 1);
    expect(r).toMatchObject({ action: "open", hub: "shop", folder, can: ["request.decide"] });
    expect(way.asked.slice(before).filter((x) => x.includes("/projects/shop/docs/req-"))).toEqual([]);
    expect(await decide(finger, mini, "own", r!, true)).toMatchObject({ ok: true });
    expect(mini.app.manager.list().find((p) => p.id === "shop")?.filePath).toBe(path.join(folder, "shop.aitrack"));
    await comes(mini, "own", 0);

    await ask(mini, "remove", "--project", "shop");
    const [out] = await comes(mini, "shop", 1);
    expect(await decide(finger, mini, "shop", out!, true)).toMatchObject({ ok: true });
    expect(mini.app.manager.list().map((p) => p.id)).toEqual(["own"]);
    await comes(mini, "shop", 0);
    await until(async () => (await readFile(path.join(mini.data, "cloud", "requests.json"), "utf8")).trim() === "[]", STUCK);
  });

  it("is taken back also when the app was closed meanwhile and does not have the project any more", { timeout: 120_000 }, async () => {
    await call(studio, "POST", "/allow", { key: keyOf(studio, "shop"), allow: true });
    await ask(studio, "remove", "--project", "shop");
    const [r] = await comes(studio, "shop", 1);
    await studio.app.close();
    await rm(path.join(studio.data, "registry.json"));
    await start(studio, ["own"]);
    expect(studio.app.manager.list().map((p) => p.id)).toEqual(["own"]);
    await comes(studio, "shop", 0);
    expect(await decide(finger, studio, "shop", r!, true)).toMatchObject({ ok: false, code: "gone" });
  });

  it("not from a phone that was taken out", { timeout: 120_000 }, async () => {
    await call(studio, "POST", "/allow", { key: keyOf(studio, "own"), allow: true });
    await ask(studio, "dispatch", "--project", "own", "--auto", "on");
    const [r] = await comes(studio, "own", 1);
    const { enc } = studio.client.key;
    await cli(studio, "revoke", finger.key.kid);
    await finger.client.command({ kid: studio.kid, enc }, "own", "request.decide", { approve: true, shown: shownRequest(r!) }).catch(() => undefined);
    expect((await view(studio)).requests).toHaveLength(1);
    expect(studio.app.runs.store.project(keyOf(studio, "own")).autoDispatch).toBe(false);
  });
});
