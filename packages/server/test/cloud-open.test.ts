import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { deviceCode } from "@aitrack/core";
import type { ActionsView } from "../src/chat-actions.ts";
import { cloudCommand } from "../src/cloud/cli.ts";
import { deviceKey, HubClient, HubError, NodeFiles } from "../src/cloud/node.ts";
import { openElsewhere, projectsElsewhere, type Elsewhere, type HubProject } from "../src/cloud/open-project.ts";
import type { TrustedKey } from "../src/cloud/trust.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { go, repo, startCounter, startHub, until, type TestHub } from "./hub.ts";

const example = async () => JSON.parse(await readFile(path.join(repo, "examples", "landing-page.aitrack"), "utf8")) as Record<string, unknown> & { project: object; settings?: object; tasks: Array<{ id: string; title: string; agent: string }> };

// The acceptance of ATS-39-F1: two apps with a data folder each and the real Go hub; the second one has no copy.
describe.skipIf(!go)("opening a project of another computer", () => {
  const token = "0123456789abcdef0123456789abcdef";
  let dir: string;
  let hub: TestHub;
  /** Between the second computer and the hub. */
  let between: Awaited<ReturnType<typeof startCounter>>;
  let one: Computer;
  const open: Computer[] = [];

  interface Computer {
    name: string;
    code: string;
    data: string;
    client: HubClient;
    app?: RunningServer;
  }
  const computer = async (name: string, url: string): Promise<Computer> => {
    const data = path.join(dir, name);
    const files = new NodeFiles(path.join(data, "cloud"));
    await mkdir(files.dir, { recursive: true });
    await writeFile(files.config, JSON.stringify({ hub: url, hubId: "hub.test", name, lead: name === "Studio" ? "first" : "backup" }));
    const key = await deviceKey(files);
    return { name, code: await deviceCode(key.jwk), data, client: new HubClient({ hub: hub.url, hubId: "hub.test", name }, key) };
  };
  const aitrack = (c: Computer, ...args: string[]) => cloudCommand([...args, "--data-dir", c.data]);
  const start = async (c: Computer, projects: string[] = []) => {
    c.app = await startServer({ port: 0, dataDir: c.data, projects, watch: false, controlToken: token, managerDelayMs: 60_000 });
    open.push(c);
    await until(() => c.app!.cloud?.status().connected === true, 15_000);
  };
  const ask = async <T = object>(c: Computer, method: string, at: string, body?: object) => {
    const r = await fetch(`${c.app!.url}/api/cloud/projects${at}`, { method, headers: { "x-aitrack-token": token, "content-type": "application/json" }, ...(body && { body: JSON.stringify(body) }) });
    return { status: r.status, body: (await r.json()) as T & { error?: string } };
  };
  const look = async (c: Computer) => {
    const { stdout } = await promisify(execFile)(path.join(c.data, "tell"), ["look", "--server", c.app!.url]);
    return JSON.parse(stdout) as { hub: { devices: object[] } };
  };
  const list = async (c: Computer) => (await ask<{ projects: HubProject[] }>(c, "GET", "")).body.projects;
  const openIt = (c: Computer, id: string, folder: string) => ask<{ key: string; filePath: string; name: string }>(c, "POST", "/open", { id, folder });
  /** A project of the first computer. */
  const project = async (id: string) => {
    const file = path.join(dir, "Studio-plans", `${id}.aitrack`);
    await mkdir(path.dirname(file), { recursive: true });
    const plan = await example();
    await writeFile(file, JSON.stringify({ ...plan, project: { ...plan.project, id, name: `Page ${id}` }, settings: { ...plan.settings, repoPath: "../code-of-Studio" } }));
    return { file, key: (await one.app!.manager.addProject(file)).key };
  };
  const folder = async (name: string) => {
    const at = path.join(dir, name);
    await mkdir(at, { recursive: true });
    return at;
  };
  const title = async (file: string, id: string) => (JSON.parse(await readFile(file, "utf8")) as { tasks: Array<{ id: string; title: string }> }).tasks.find((t) => t.id === id)?.title;
  const change = (c: Computer, key: string, id: string, to: string) => {
    const t = c.app!.manager.context(key).board.byId.get(id)!.task;
    return c.app!.manager.saveTask(key, { id, title: to, agent: t.agent }, "update");
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-open-"));
    hub = await startHub(dir);
    between = await startCounter(hub.url);
    one = await computer("Studio", hub.url);
    await one.client.register(hub.setupCode, "node");
  }, 120_000);
  beforeEach(() => start(one));
  afterEach(async () => {
    between.state.change = between.state.hold = undefined;
    for (const c of open.splice(0).reverse()) await c.app?.close();
  });
  afterAll(async () => {
    between?.stop();
    await hub?.stop();
    // An app that was closed does not wait for its last writes to its own files, and each makes its folder anew: one that
    // comes while the folder is deleted leaves it not empty (ENOTEMPTY). So again, until they are over.
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  /** A second computer that both sides call one. */
  const second = async (name: string) => {
    const two = await computer(name, between.url);
    await two.client.register(undefined, "node");
    await aitrack(one, "approve", two.code, "--computer");
    await aitrack(two, "trust", one.code, "--computer");
    await one.app!.cloud!.trustChanged();
    return two;
  };

  it("says what is missing until both trust each other, then opens it without a copy, and the plan is shared both ways", { timeout: 60_000 }, async () => {
    const { file, key } = await project("first-page");
    const two = await computer("Mini", between.url);
    await two.client.register(undefined, "node");
    // Let in on the hub, but the first one's own list does not have it: it keeps its plan.
    const { kid, jwk } = two.client.key;
    await one.client.approve({ kid, name: two.name, kind: "node", jwk });
    await start(two);
    await until(async () => (await list(two)).some((p) => p.id === "first-page"), 15_000);
    expect(await list(two)).toEqual([{ id: "first-page", why: "none" }]);

    await aitrack(one, "trust", two.code, "--computer");
    await one.app!.cloud!.trustChanged();
    await until(async () => (await list(two))[0]?.why !== "none", 15_000);
    // Its writer is not trusted here yet: nothing of the plan is shown or taken.
    expect(await list(two)).toEqual([{ id: "first-page", why: "untrusted" }]);
    const code = await folder("code-of-Mini");
    await writeFile(path.join(code, "index.html"), "<h1>mine</h1>");
    expect(await openIt(two, "first-page", code)).toMatchObject({ status: 409, body: { error: expect.stringContaining("untrusted") as string } });
    expect(await readdir(code)).toEqual(["index.html"]);

    await aitrack(two, "trust", one.code, "--computer");
    expect(await list(two)).toEqual([{ id: "first-page", name: "Page first-page", tasks: (await example()).tasks.length, by: "Studio" }]);
    // A chat there finds out as well why the project is not to be seen.
    const seen = await look(two);
    expect(seen).toMatchObject({ computer: "Mini", projects: [], hub: { connected: true }, onHubButNotOpenHere: [{ id: "first-page", name: "Page first-page", planFrom: "Studio" }] });
    expect(seen.hub.devices).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Mini", kind: "computer", me: true, trusted: true }), expect.objectContaining({ name: "Studio", kind: "computer", trusted: true, online: true })]));
    for (const secret of [one.code, two.code, one.client.key.kid, two.client.key.kid, token]) expect(JSON.stringify(seen)).not.toContain(secret);
    const opened = await openIt(two, "first-page", code);
    const here = path.join(code, "first-page.aitrack");
    expect(opened).toMatchObject({ status: 201, body: { filePath: here, name: "Page first-page" } });
    expect((await readdir(code)).sort()).toEqual(["first-page.aitrack", "index.html"]);
    const made = JSON.parse(await readFile(here, "utf8")) as { project: { id: string }; settings: { repoPath: string } };
    expect([made.project.id, made.settings.repoPath]).toEqual(["first-page", "."]);
    expect(two.app!.runs.state(opened.body.key).defaultWorkdir).toBe(code);
    expect(await list(two)).toEqual([]);
    expect(await openIt(two, "first-page", await folder("elsewhere"))).toMatchObject({ status: 409, body: { error: "This project is on this computer already." } });

    await change(one, key, "T-01", "By the first");
    await until(async () => (await title(here, "T-01")) === "By the first", 15_000);
    await change(two, opened.body.key, "T-02", "By the second");
    await until(async () => (await title(file, "T-02")) === "By the second", 15_000);
    expect([one.app!.runs.state(key).plan, two.app!.runs.state(opened.body.key).plan]).toEqual([undefined, undefined]);
    // The first one manages it: the new copy sends nothing out.
    await until(() => two.app!.cloud!.leadOf(opened.body.key).name === "Studio", 15_000);

    // Its file has errors for now, and no longer says which project it is: it is here all the same.
    const good = await readFile(here, "utf8");
    await writeFile(here, "{");
    await two.app!.manager.reload(opened.body.key);
    expect(two.app!.manager.list()[0]!.id).toBeNull();
    expect(await list(two)).toEqual([]);
    expect((await openIt(two, "first-page", await folder("elsewhere"))).status).toBe(409);
    expect(await readdir(path.join(dir, "elsewhere"))).toEqual([]);
    await writeFile(here, good);
    await two.app!.manager.reload(opened.body.key);

    // Taken off the list and opened again in the same place: with what changed meanwhile, and as no change of its own.
    await two.app!.manager.removeProject(opened.body.key);
    await rm(here);
    await change(one, key, "T-01", "Later");
    expect(await openIt(two, "first-page", code)).toMatchObject({ status: 201 });
    await until(async () => (await title(here, "T-01")) === "Later", 15_000);
    await two.app!.cloud!.pushAll();
    expect([await title(file, "T-01"), await title(file, "T-02")]).toEqual(["Later", "By the second"]);
  });

  /** Opens it, and changes both copies before the new one has looked at the hub once more; then it may look. */
  const openAndChange = async (two: Computer, id: string, key: string, meanwhile: (mine: string) => Promise<unknown>) => {
    let over = () => undefined as void;
    const gate = new Promise<void>((done) => (over = done));
    let reads = 0;
    // The first one is the opening itself.
    between.state.hold = (at) => (at.startsWith("GET") && at.includes("/docs/plan") && (reads += 1) > 1 ? gate : undefined);
    try {
      const opened = await openIt(two, id, await folder(`code-of-${two.name}`));
      expect(opened.status).toBe(201);
      await meanwhile(opened.body.key);
      await one.app!.cloud!.pushAll();
      return { key: opened.body.key, file: opened.body.filePath };
    } finally {
      over();
      between.state.hold = undefined;
    }
  };
  /** As a page of the app does it. */
  const role = async (c: Computer, key: string, id: string, to: string) => {
    const { name, tool } = c.app!.manager.context(key).project.agents.find((a) => a.id === id)!;
    const r = await fetch(`${c.app!.url}/api/projects/${key}/agents`, { method: "POST", headers: { "x-aitrack-token": token, "content-type": "application/json" }, body: JSON.stringify({ mode: "update", agent: { id, name, tool, role: to } }) });
    expect(r.status).toBe(200);
  };
  const roleIn = async (file: string, id: string) => (JSON.parse(await readFile(file, "utf8")) as { agents: Array<{ id: string; role?: string }> }).agents.find((a) => a.id === id)?.role;
  const plansAlike = async (a: string, b: string) => {
    const [x, y] = await Promise.all([a, b].map(async (f) => JSON.parse(await readFile(f, "utf8")) as Record<string, unknown>));
    return JSON.stringify([x!.agents, x!.tasks]) === JSON.stringify([y!.agents, y!.tasks]);
  };

  it("is opened by a chat when the person allowed this project, in its own folder at once and elsewhere on their click", { timeout: 60_000 }, async () => {
    for (const id of ["by-chat", "by-click", "not-allowed"]) await project(id);
    const two = await second("Chatty");
    const own = path.join(await folder("chatty-own"), "own.aitrack");
    await mkdir(path.join(dir, "chatty-own", ".git"));
    await mkdir(path.join(await folder("chatty-other"), ".git"));
    await writeFile(own, JSON.stringify({ format: "aitrack", version: 1, project: { id: "own", name: "Own" }, agents: [{ id: "a", name: "A" }], tasks: [] }));
    await start(two, [own]);
    const app = two.app!;
    await until(async () => (await list(two)).filter((p) => !p.why && p.id.startsWith("by-")).length === 2, 20_000);
    const key = app.manager.list()[0]!.key;
    app.runs.foldersOf = () => [path.join(dir, "chatty-own")];
    const post = async <T>(at: string, body: object) => (await (await fetch(`${app.url}/api/chat-actions/${at}`, { method: "POST", headers: { "x-aitrack-token": token, "content-type": "application/json" }, body: JSON.stringify(body) })).json()) as T;
    const chat = (id: string, to: string) =>
      promisify(execFile)(path.join(two.data, "tell"), ["do", "open", "--project", id, "--folder", path.join(dir, to), "--server", app.url], { env: { ...process.env, AITRACK_CHAT: "a", AITRACK_CHAT_TOKEN: `${key}.${app.manager.chats!.token!(key, "a")}` } }).then((r) => JSON.parse(r.stdout) as object);
    const ids = () => app.manager.list().map((p) => p.id);

    await expect(chat("not-allowed", "chatty-own")).rejects.toThrow("not allowed");
    for (const hub of ["by-chat", "by-click"]) await post("allow", { hub, allow: true });
    expect(await chat("by-chat", "chatty-own")).toMatchObject({ done: true, project: "by-chat" });
    expect(ids()).toEqual(["own", "by-chat"]);
    expect(await chat("by-click", "chatty-other")).toMatchObject({ done: false, waitsForThePerson: true });
    expect(await readdir(path.join(dir, "chatty-other"))).toEqual([".git"]);
    const seen = await post<ActionsView>("allow", { hub: "by-click", allow: true });
    expect(seen.requests).toMatchObject([{ action: "open", target: { hub: "by-click" } }]);
    const after = await post<ActionsView>(`requests/${seen.requests[0]!.id}`, { approve: true });
    expect(ids()).toEqual(["own", "by-chat", "by-click"]);
    // What was allowed for them on the hub goes on here, and nothing is left of it there.
    expect(after).toMatchObject({ requests: [], allowed: { hub: [], projects: app.manager.list().slice(1).map((p) => p.key) } });
    expect(after.log.slice(0, 3).map((e) => e.outcome)).toEqual(["approved", "asked", "done"]);
  });

  it("keeps what is changed right after it was opened, and what the other computer changed in that moment", { timeout: 60_000 }, async () => {
    const { file, key } = await project("at-once");
    const two = await second("Prompt");
    await start(two);
    await until(async () => (await list(two)).some((p) => p.id === "at-once" && !p.why), 15_000);
    const here = await openAndChange(two, "at-once", key, async (mine) => {
      await role(two, mine, "codex-a", "Right after opening");
      await change(two, mine, "T-01", "Mine at once");
      await change(one, key, "T-02", "Theirs meanwhile");
    });
    expect(await roleIn(here.file, "codex-a")).toBe("Right after opening");
    await until(async () => (await title(here.file, "T-02")) === "Theirs meanwhile", 15_000);
    await two.app!.cloud!.pushAll();
    // Nobody is asked: only one side changed each of them.
    expect([await two.app!.cloud!.planQuestions(here.key), await roleIn(here.file, "codex-a"), await title(here.file, "T-01")]).toEqual([[], "Right after opening", "Mine at once"]);
    await until(async () => (await roleIn(file, "codex-a")) === "Right after opening", 15_000);
    expect([await title(file, "T-01"), await title(file, "T-02")]).toEqual(["Mine at once", "Theirs meanwhile"]);
    expect(await plansAlike(file, here.file)).toBe(true);
    expect(one.app!.runs.state(key).plan).toBeUndefined();
  });

  it("asks the person when both changed the same right after it was opened", { timeout: 60_000 }, async () => {
    const { file, key } = await project("both-at-once");
    const two = await second("Eager");
    await start(two);
    await until(async () => (await list(two)).some((p) => p.id === "both-at-once" && !p.why), 15_000);
    const here = await openAndChange(two, "both-at-once", key, async (mine) => {
      await role(two, mine, "codex-a", "Mine");
      await change(two, mine, "T-01", "Only mine");
      await role(one, key, "codex-a", "Theirs");
    });
    await until(async () => (await two.app!.cloud!.planQuestions(here.key)).length > 0, 15_000);
    const asked = await two.app!.cloud!.planQuestions(here.key);
    expect(asked.map((q) => [q.why, q.at, q.now, q.there])).toEqual([["both", { part: "agents", id: "codex-a", field: "role" }, "Mine", "Theirs"]]);
    await until(async () => (await title(file, "T-01")) === "Only mine", 15_000);
    await two.app!.cloud!.planDecide(here.key, asked[0]!.id, "mine");
    await until(async () => (await roleIn(file, "codex-a")) === "Mine", 15_000);
    expect(await plansAlike(file, here.file)).toBe(true);
  });

  it("never writes over a file, and opens nothing the policy leaves out", { timeout: 60_000 }, async () => {
    await project("second-page");
    const two = await second("Travel");
    await start(two);
    const of = async () => (await list(two)).find((p) => p.id === "second-page");
    await until(async () => (await of())?.name === "Page second-page", 15_000);

    // The repository brings the project's file along, under another name.
    const cloned = await folder("cloned");
    const theirs = JSON.stringify({ ...(await example()), project: { id: "Second Page", name: "Cloned" } });
    await writeFile(path.join(cloned, "plan.aitrack"), theirs);
    expect(await openIt(two, "second-page", cloned)).toMatchObject({ status: 409, body: { error: `The project's file is in this folder already: ${path.join(cloned, "plan.aitrack")}` } });
    expect([await readdir(cloned), await readFile(path.join(cloned, "plan.aitrack"), "utf8")]).toEqual([["plan.aitrack"], theirs]);
    // Something else has the name; also a link that leads nowhere.
    const other = await folder("other");
    await writeFile(path.join(other, "second-page.aitrack"), "notes");
    expect(await openIt(two, "second-page", other)).toMatchObject({ status: 409, body: { error: `Another file has this name already: ${path.join(other, "second-page.aitrack")}` } });
    expect(await readFile(path.join(other, "second-page.aitrack"), "utf8")).toBe("notes");
    const linked = await folder("linked");
    await symlink(path.join(dir, "made-by-link"), path.join(linked, "second-page.aitrack"));
    expect((await openIt(two, "second-page", linked)).status).toBe(409);
    expect(await readdir(dir)).not.toContain("made-by-link");
    for (const at of [path.join(dir, "not-there"), "code", ""]) expect((await openIt(two, "second-page", at)).status, at).toBe(400);
    expect((await openIt(two, "../second-page", await folder("fresh"))).status).toBe(400);

    const policy = path.join(two.data, "cloud", "policy.json");
    await writeFile(policy, JSON.stringify({ projects: ["else"] }));
    between.clear();
    expect(await of()).toEqual({ id: "second-page", why: "policy" });
    expect((await openIt(two, "second-page", await folder("fresh"))).status).toBe(409);
    // Its plan was not even asked for.
    expect(between.count("GET /v1/projects/second-page/docs/plan")).toBe(0);
    await writeFile(policy, "{");
    for (const r of [await ask(two, "GET", ""), await openIt(two, "second-page", await folder("fresh"))]) expect(r).toMatchObject({ status: 409, body: { error: expect.stringContaining("policy.json cannot be read") as string } });
    expect(await readdir(path.join(dir, "fresh"))).toEqual([]);
    await writeFile(policy, JSON.stringify({ projects: ["second-page"] }));
    // Two clicks: one file, one project.
    const both = await Promise.all([1, 2].map(async () => openIt(two, "second-page", await folder("fresh"))));
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(two.app!.manager.list().map((p) => p.id)).toEqual(["second-page"]);

    // Only the app itself may ask.
    expect((await fetch(`${two.app!.url}/api/cloud/projects`)).status).toBe(401);
    expect((await fetch(`${two.app!.url}/api/cloud/projects/open`, { method: "POST", body: "{}" })).status).toBe(401);
  });

  it("says that the key did not come, and opens it once it is there", { timeout: 60_000 }, async () => {
    await project("third-page");
    const two = await second("Desk");
    between.state.change = (at, json) => (at.endsWith("/keys") && at.startsWith("GET") ? { ...json, grants: [] } : json);
    await start(two);
    const of = async () => (await list(two)).find((p) => p.id === "third-page");
    await until(async () => (await of())?.why === "closed", 15_000);
    expect(await of()).toEqual({ id: "third-page", by: "Studio", why: "closed" });
    const code = await folder("code-of-Desk");
    expect((await openIt(two, "third-page", code)).status).toBe(409);
    expect(await readdir(code)).toEqual([]);
    between.state.change = undefined;
    expect(await of()).toMatchObject({ name: "Page third-page" });
    expect((await openIt(two, "third-page", code)).status).toBe(201);
    // Without a connection there is no list, and the reason is said.
    await two.app!.close();
    const config = path.join(two.data, "cloud", "config.json");
    await writeFile(config, JSON.stringify({ ...(JSON.parse(await readFile(config, "utf8")) as object), enabled: false }));
    two.app = await startServer({ port: 0, dataDir: two.data, watch: false, controlToken: token });
    expect(await ask(two, "GET", "")).toMatchObject({ status: 409, body: { error: "This computer is not connected to the hub now." } });
  });

  const remove = (c: Computer, id: string) => ask(c, "POST", "/remove", { id });
  const onHub = async () => (await one.client.call<{ projects: Array<{ id: string }> }>("GET", "v1/projects")).projects.map((p) => p.id);
  const eventsOf = async (id: string) => (await one.client.call<{ events: Array<{ oid: string }> }>("GET", `v1/projects/${id}/events?after=0`)).events.map((e) => e.oid);

  it("removes a project of a computer that was taken out, from every list, and it does not come back", { timeout: 90_000 }, async () => {
    const old = await second("Old");
    await start(old);
    const file = path.join(await folder("code-of-Old"), "left-page.aitrack");
    await writeFile(file, JSON.stringify({ ...(await example()), project: { id: "left-page", name: "Left" } }));
    const { key } = await old.app!.manager.addProject(file);
    await old.app!.manager.addEvent(key, { type: "started", task: "T-01" }, "ui");
    await until(async () => (await eventsOf("left-page").catch(() => [])).length > 0, 15_000);
    const phone = await hub.phone("Finger");
    await phone.client.register(undefined, "app", true);
    await aitrack(one, "approve", phone.code, "--strong");
    const weak = await hub.phone("Weak");
    await weak.client.register(undefined, "app");
    await aitrack(one, "approve", weak.code);

    // It is still shared: refused, and the computer that has it is named.
    expect(await remove(one, "left-page")).toMatchObject({ status: 409, body: { error: "A computer still shares this project: Old" } });
    await expect(phone.client.removeProject("left-page")).rejects.toMatchObject({ status: 409, computers: [old.client.key.kid] });
    await old.app!.close();
    await aitrack(one, "revoke", old.client.key.kid);
    expect((await list(one)).find((p) => p.id === "left-page")).toMatchObject({ why: "untrusted" });
    await expect(weak.client.removeProject("left-page")).rejects.toMatchObject({ status: 403 });
    expect(await onHub()).toContain("left-page");

    await phone.client.removeProject("left-page");
    expect(await onHub()).not.toContain("left-page");
    expect((await list(one)).map((p) => p.id)).not.toContain("left-page");
    // Gone already: as the person wants it.
    expect((await remove(one, "left-page")).status).toBe(200);
    // Neither with a new connection, nor by the one that was taken out.
    await one.app!.close();
    await start(one);
    await expect(old.client.call("PUT", "v1/projects/left-page", { name: "left-page" })).rejects.toThrow();
    expect((await list(one)).map((p) => p.id)).not.toContain("left-page");
    expect(await hub.disk().then((text) => text.includes('"project":"left-page","name"'))).toBe(false);
  });

  it("removes what this computer does not have open any more, and sends all of it again when it is opened anew", { timeout: 90_000 }, async () => {
    const { file, key } = await project("own-page");
    await one.app!.manager.addEvent(key, { type: "started", task: "T-01" }, "ui");
    await one.app!.manager.addEvent(key, { type: "done", task: "T-01" }, "ui");
    await until(async () => (await eventsOf("own-page").catch(() => [])).length >= 2, 15_000);
    const sent = await eventsOf("own-page");
    const board = async () => (await one.client.call<{ rev: number }>("GET", "v1/projects/own-page/docs/board")).rev;
    await until(async () => (await board()) > 0, 15_000);
    // Open here: refused, and nothing is asked of the hub.
    expect(await remove(one, "own-page")).toMatchObject({ status: 409, body: { error: "This project is on this computer already." } });
    expect((await remove(one, "../own-page")).status).toBe(400);
    expect(await eventsOf("own-page")).toEqual(sent);

    await one.app!.manager.removeProject(key);
    expect((await list(one)).map((p) => p.id)).toContain("own-page");
    expect((await remove(one, "own-page")).status).toBe(200);
    expect(await onHub()).not.toContain("own-page");
    await one.app!.cloud!.pushAll();
    await one.app!.cloud!.publishAll();
    expect(await onHub()).not.toContain("own-page");

    await one.app!.manager.addProject(file);
    await until(async () => (await eventsOf("own-page").catch(() => [])).length >= sent.length, 15_000);
    expect(await eventsOf("own-page")).toEqual(sent);
    await until(async () => (await board()) > 0, 15_000);
    // Only the app itself may ask.
    expect((await fetch(`${one.app!.url}/api/cloud/projects/remove`, { method: "POST", body: "{}" })).status).toBe(401);
  });

  // Whatever was on its way when the project was closed and removed: the request that makes it on the hub, or one before
  // the next of those. Held at the hub's door for as long as the test wants, so that no computer has to be slow for it.
  it.each([
    ["the project itself", "PUT", ""],
    ["its events", "POST", "/events"],
    ["its board", "PUT", "/docs/board"],
  ])("does not bring a removed project back with what was on its way: %s", { timeout: 90_000 }, async (what, method, at) => {
    const id = `way-${at.split("/").at(-1) || "itself"}`;
    const two = await second(`Way ${what}`);
    const file = path.join(await folder(`code-of-${id}`), `${id}.aitrack`);
    await writeFile(file, JSON.stringify({ ...(await example()), project: { id, name: "On its way" } }));
    await start(two, [file]);
    const { manager } = two.app!;
    const { key } = manager.list()[0]!;
    await manager.addEvent(key, { type: "started", task: "T-01" }, "ui");
    await until(async () => (await eventsOf(id).catch(() => [])).length > 0, 15_000);
    const put = `PUT /v1/projects/${id}`;
    // It reads what the hub says once its first round is over: that the project was removed, too.
    const { kid, jwk, enc } = two.client.key;
    const { jti } = await one.client.command({ kid, enc }, id, "ping");
    await until(async () => (await one.client.result(jti, { kid, jwk })) !== null, 15_000);

    let release = (): void => undefined;
    const door = new Promise<void>((r) => (release = r));
    let held = false;
    const way = `${method} /v1/projects/${id}${at}`;
    between.state.hold = (asked) => (asked === way && !held ? ((held = true), door) : undefined);
    // Late, but it does get there: the hub answers it before it is asked to remove the project.
    let late: string | undefined;
    between.state.change = (asked, json) => {
      if (asked === way) late ??= between.count("POST /v1/projects/remove") ? "after the removal" : "before the removal";
      return json;
    };
    // With a new connection the hub is told of each project anew.
    if (at === "") between.cut();
    else await manager.addEvent(key, { type: "done", task: "T-01" }, "ui");
    await until(() => held && two.app!.cloud!.status().connected, 15_000);
    await manager.removeProject(key);
    between.clear();
    let over = false;
    const gone = remove(two, id).finally(() => (over = true));
    await until(() => over, 1500).catch(() => undefined);
    // The hub is not asked to remove it while something for it is still on its way.
    const early = between.count("POST /v1/projects/remove");
    release();
    expect(await gone).toEqual({ status: 200, body: expect.anything() as unknown });
    await two.app!.cloud!.pushAll();
    await two.app!.cloud!.publishAll();
    await new Promise((r) => setTimeout(r, 1500));
    expect({ early, late, again: between.count(put), there: (await onHub()).includes(id) }).toEqual({ early: 0, late: "before the removal", again: 0, there: false });

    // Shared again on purpose.
    await manager.addProject(file);
    await until(async () => (await eventsOf(id).catch(() => [])).length >= (at === "" ? 1 : 2), 15_000);
    await until(async () => (await one.client.call<{ rev: number }>("GET", `v1/projects/${id}/docs/board`)).rev > 0, 15_000);
  });

  it("shares a project again whose removal came while the hub was still being asked about it", { timeout: 60_000 }, async () => {
    const two = await second("Quick");
    await start(two);
    const { manager } = two.app!;
    const file = path.join(await folder("code-of-quick"), "quick-page.aitrack");
    await writeFile(file, JSON.stringify({ ...(await example()), project: { id: "quick-page", name: "Quick" } }));
    let release = (): void => undefined;
    const door = new Promise<void>((r) => (release = r));
    let held = false;
    // The answer to what follows the first request about a project: it is on the hub by then, and this computer about to note that.
    between.state.change = (at, json) => (at === "GET /v1/projects/quick-page/keys" && !held ? ((held = true), door.then(() => json)) : json);
    const { key } = await manager.addProject(file);
    await until(() => held, 15_000);
    await manager.removeProject(key);
    expect((await remove(two, "quick-page")).status).toBe(200);
    // The hub's word of the removal came before this, on the same connection.
    const { kid, jwk, enc } = two.client.key;
    const { jti } = await one.client.command({ kid, enc }, "quick-page", "ping");
    await until(async () => (await one.client.result(jti, { kid, jwk })) !== null, 15_000);
    release();
    expect(await onHub()).not.toContain("quick-page");
    const again = await manager.addProject(file);
    await manager.addEvent(again.key, { type: "started", task: "T-01" }, "ui");
    await until(async () => (await eventsOf("quick-page").catch(() => [])).length > 0, 15_000);
  });

  it("goes to the hub again when it was removed there while it is open here", { timeout: 60_000 }, async () => {
    const { key } = await project("open-page");
    await one.app!.manager.addEvent(key, { type: "started", task: "T-01" }, "ui");
    await until(async () => (await eventsOf("open-page").catch(() => [])).length > 0, 15_000);
    const sent = await eventsOf("open-page");
    // Not through the app, which refuses it: with this computer's key alone.
    await one.client.removeProject("open-page");
    await until(async () => (await eventsOf("open-page").catch(() => [])).length >= sent.length, 15_000);
    expect(await eventsOf("open-page")).toEqual(sent);
    await until(async () => (await one.client.call<{ rev: number }>("GET", "v1/projects/open-page/docs/board")).rev > 0, 15_000);
  });

  it("says that an older hub cannot remove a project, and that one it does not reach did not", { timeout: 60_000 }, async () => {
    const two = await second("Late");
    await start(two);
    const real = HubClient.prototype.removeProject;
    try {
      HubClient.prototype.removeProject = () => Promise.reject(new HubError(405, "HTTP 405"));
      expect((await remove(two, "gone-page")).body.error).toBe("The hub cannot remove projects yet: it has to be updated.");
      HubClient.prototype.removeProject = () => Promise.reject(new HubError(409, "a computer still shares this project", ["d_nobody", 7]));
      expect((await remove(two, "gone-page")).body.error).toBe("A computer still shares this project: one that is not trusted here");
      HubClient.prototype.removeProject = () => Promise.reject(new Error("fetch failed"));
      expect(await remove(two, "gone-page")).toMatchObject({ status: 502, body: { error: "The hub cannot be reached: fetch failed" } });
    } finally {
      HubClient.prototype.removeProject = real;
    }
  });
});

describe("what the hub says about projects", () => {
  const computer = { kid: "d_mac", name: "Studio", kind: "node", changesDevices: true } as TrustedKey;
  const plan = async (more: object = {}) => ({ ...(await example()), ...more });
  const doc = (p: unknown) => ({ v: 1, has: { d_mac: 5 }, to: ["d_me"], plan: p });
  const hub = (body: unknown, more: Partial<Elsewhere> = {}): Elsewhere => ({
    me: "d_me",
    list: async () => ["page"],
    here: async () => [],
    goesOut: async () => true,
    read: async () => ({ rev: 1, by: "d_mac", n: "n", got: body === undefined ? null : { at: 1, seq: 5, body } }),
    trusted: (kid) => (kid === "d_mac" ? computer : undefined),
    anew: async () => undefined,
    over: async () => undefined,
    opened: async () => undefined,
    ...more,
  });

  it("is an id at most: what is none is left out, and what is here too", async () => {
    const ids = ["page", "page", "../page", "Page", "", 7, null, undefined, "a/b", "here"];
    expect(await projectsElsewhere(hub(undefined, { list: async () => ids, here: async () => ["here"] }))).toEqual([{ id: "page", by: "Studio", why: "closed" }]);
  });

  it("puts the ones that can be opened first", async () => {
    const good = doc(await plan());
    const list = await projectsElsewhere(hub(good, { list: async () => ["a", "b", "c", "d"], goesOut: async (p) => p === "b" || p === "d" }));
    expect(list.map((p) => [p.id, p.why])).toEqual([["b", undefined], ["d", undefined], ["a", "policy"], ["c", "policy"]]);
  });

  it("does not count when a phone wrote it, or a computer the person did not confirm", async () => {
    const good = doc(await plan());
    for (const known of [{ ...computer, kind: "app" }, { ...computer, changesDevices: undefined }] as TrustedKey[]) expect(await projectsElsewhere(hub(good, { trusted: () => known }))).toEqual([{ id: "page", by: "Studio", why: "untrusted" }]);
    expect(await projectsElsewhere(hub(good, { read: async () => ({ rev: 1, got: null }) }))).toEqual([{ id: "page", why: "untrusted" }]);
  });

  it("does not open a plan with errors or from a newer version, and says so", async () => {
    const broken = await plan({ tasks: [{ id: "T-01", title: "x", agent: "nobody" }] });
    for (const body of [doc(broken), { ...doc(await plan()), v: 2 }, doc("no plan"), "text", null]) {
      const [p] = await projectsElsewhere(hub(body));
      expect(p, JSON.stringify(body)?.slice(0, 60)).toMatchObject({ id: "page", by: "Studio", why: "errors" });
      expect(p!.name).toBeUndefined();
    }
    expect((await projectsElsewhere(hub(doc(broken))))[0]!.detail).toContain("nobody");
  });

  it("is known by the revision it was made of before it is in the list, and leaves no file when that cannot be kept", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "aitrack-open-"));
    const file = path.join(dir, "page.aitrack");
    try {
      const did: string[] = [];
      const from = doc(await plan());
      const add = async () => did.push("in the list");
      await expect(openElsewhere(hub(from, { anew: async () => Promise.reject(new Error("the disk is full")) }), "page", dir, add)).rejects.toMatchObject({ status: 500, message: expect.stringContaining("the disk is full") as string });
      expect([did, await readdir(dir)]).toEqual([[], []]);
      const known = async (id: string, at: string, r: { rev: number; got: { body: unknown } | null }) => void did.push(`${id} ${path.basename(at)} ${r.rev} ${(await readdir(dir)).join()} ${JSON.stringify(r.got?.body) === JSON.stringify(from)}`);
      await openElsewhere(hub(from, { anew: known }), "page", dir, add);
      expect(did).toEqual(["page page.aitrack 1 page.aitrack true", "in the list"]);
      expect(await readdir(dir)).toEqual([path.basename(file)]);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it("writes the folders of this computer into the file, whatever the plan says", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "aitrack-open-"));
    try {
      const sent = await plan({ project: { id: "other", name: "Page" }, settings: { repoPath: "/etc", inboxDir: "../../elsewhere" }, state: { events: [{ id: "e", ts: "2026-01-01T00:00:00Z", type: "done", task: "T-01" }] } });
      const file = await openElsewhere(hub(doc(sent)), "page", dir, async (f) => f);
      const text = await readFile(file, "utf8");
      const made = JSON.parse(text) as Record<string, unknown>;
      expect([file, made.project, made.settings, made.state]).toEqual([path.join(dir, "page.aitrack"), { id: "page", name: "Page" }, { repoPath: "." }, undefined]);
      expect(Object.keys(made).slice(0, 4)).toEqual(["format", "version", "project", "settings"]);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });
});
