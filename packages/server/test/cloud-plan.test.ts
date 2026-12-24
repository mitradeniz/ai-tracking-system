import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { deviceCode, grantKey, newContentKey, sealContent, type HeldChange, type PlanJson } from "@aitrack/core";
import { cloudCommand } from "../src/cloud/cli.ts";
import { deviceKey, HubClient, NodeFiles } from "../src/cloud/node.ts";
import type { PlanQuestion } from "../src/cloud/plans.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { go, readable, repo, startCounter, startHub, STUCK, until, wordsIn, type TestHub } from "./hub.ts";

// Two apps with a data folder each and the real Go hub: the acceptance of ATS-39.
describe.skipIf(!go)("the plan of two computers", () => {
  const PROJECT = "shared-page";
  const token = "0123456789abcdef0123456789abcdef";
  let dir: string;
  let hub: TestHub;
  /** Between the second computer and the hub. */
  let between: Awaited<ReturnType<typeof startCounter>>;
  let one: Computer;
  const open: Array<() => Promise<void> | void> = [];

  interface Computer {
    name: string;
    kid: string;
    code: string;
    data: string;
    file: string;
    client: HubClient;
    app?: RunningServer;
    key: string;
  }
  type Plan = PlanJson & { project: { name: string; description?: string }; settings: Record<string, unknown>; tasks: Array<{ id: string; title: string; agent: string; dependsOn?: string[] }> };

  const computer = async (name: string, url: string, project = PROJECT): Promise<Computer> => {
    const data = path.join(dir, name);
    const files = new NodeFiles(path.join(data, "cloud"));
    const file = path.join(dir, `${name}-plan`, "page.aitrack");
    await mkdir(files.dir, { recursive: true });
    await mkdir(path.dirname(file), { recursive: true });
    const example = JSON.parse(await readFile(path.join(repo, "examples", "landing-page.aitrack"), "utf8")) as Plan;
    await writeFile(file, JSON.stringify({ ...example, project: { ...example.project, id: project }, settings: { ...example.settings, repoPath: `../code-of-${name}` } }, null, 2) + "\n");
    await writeFile(files.config, JSON.stringify({ hub: url, hubId: "hub.test", name, lead: name === "Studio" || name === "Night" ? "first" : "backup" }));
    const key = await deviceKey(files);
    return { name, kid: key.kid, code: await deviceCode(key.jwk), data, file, client: new HubClient({ hub: hub.url, hubId: "hub.test", name }, key), key: "" };
  };
  const aitrack = (c: Computer, ...args: string[]) => cloudCommand([...args, "--data-dir", c.data]);
  const start = async (c: Computer, connects = true) => {
    c.app = await startServer({ port: 0, dataDir: c.data, projects: [c.file], watch: false, controlToken: token, managerDelayMs: 60_000 });
    c.key = c.app.manager.list()[0]!.key;
    if (connects) await until(() => c.app!.cloud?.status().connected === true, STUCK);
  };
  const quit = async (c: Computer) => {
    await c.app?.close();
    c.app = undefined;
  };
  const plan = async (c: Computer) => JSON.parse(await readFile(c.file, "utf8")) as Plan;
  const title = async (c: Computer, id: string) => (await plan(c)).tasks.find((t) => t.id === id)?.title;
  /** What a task is in the app, as its screen gives it back with one field changed. */
  const change = (c: Computer, id: string, fields: object) => {
    const t = c.app!.manager.context(c.key).board.byId.get(id)!.task;
    return c.app!.manager.saveTask(c.key, { id, title: t.title, agent: t.agent, ...fields }, "update");
  };
  const add = (c: Computer, id: string, more: object = {}) => c.app!.manager.saveTask(c.key, { id, title: `${id} of ${c.name}`, agent: "codex-a", ...more }, "create");
  const same = async (a: Computer, b: Computer) => {
    const [x, y] = [await plan(a), await plan(b)];
    for (const p of [x, y]) delete p.settings.repoPath;
    return JSON.stringify(x) === JSON.stringify(y);
  };
  const ask = async <T>(c: Computer, method: string, at: string, body?: object) => {
    const r = await fetch(`${c.app!.url}/api/projects/${c.key}/plan-changes${at}`, { method, headers: { "x-aitrack-token": token, "content-type": "application/json" }, ...(body && { body: JSON.stringify(body) }) });
    return { status: r.status, ...((await r.json()) as T) };
  };
  const questions = async (c: Computer) => (await ask<{ changes: Array<PlanQuestion & { name?: string }> }>(c, "GET", "")).changes;
  const history = async (project = PROJECT) => (await one.client.call<{ revisions: Array<{ rev: number; by: string }> }>("GET", `v1/projects/${project}/docs/plan/history`)).revisions;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-plan-"));
    hub = await startHub(dir);
    between = await startCounter(hub.url);
    one = await computer("Studio", hub.url);
    await one.client.register(hub.setupCode, "node");
  }, 120_000);
  afterEach(async () => {
    between.state.mode = "pass";
    between.state.change = undefined;
    for (const close of open.splice(0).reverse()) await close();
  });
  afterAll(async () => {
    between?.stop();
    await hub?.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  /** The first computer and one more that trust each other, both with the plan as the first one has it now. */
  const both = async (name: string) => {
    const two = await computer(name, between.url);
    const now = await plan(one);
    await writeFile(two.file, JSON.stringify({ ...now, settings: { ...now.settings, repoPath: `../code-of-${name}` } }, null, 2) + "\n");
    await two.client.register(undefined, "node");
    await aitrack(one, "approve", two.code, "--computer");
    await aitrack(two, "trust", one.code, "--computer");
    open.push(() => quit(one), () => quit(two));
    return two;
  };
  /** Both have the plan of the hub: what changes from now on has a common version. */
  const met = (...all: Computer[]) =>
    until(async () => {
      const states = await Promise.all(all.map(async (c) => JSON.parse(await readFile(path.join(c.data, "cloud", "plans", `${PROJECT}.json`), "utf8").catch(() => "{}")) as { common?: { n: string } }));
      return Boolean(states[0]!.common) && states.every((s) => s.common?.n === states[0]!.common!.n);
    }, STUCK);
  const down = async (c: Computer) => {
    between.state.mode = "down";
    between.cut();
    await until(() => c.app!.cloud!.status().connected === false, STUCK);
  };

  it("keeps what both change, and leaves what belongs to a computer there", { timeout: 60_000 }, async () => {
    // Alone it sends none: nobody else has it.
    await start(one);
    await one.app!.cloud!.pushAll();
    expect(await history()).toEqual([]);
    const two = await both("Mini");
    await one.app!.cloud!.trustChanged();
    await start(two);
    await until(async () => (await history()).length === 1, 15_000);
    await change(one, "T-01", { title: "By the first" });
    await until(async () => (await title(two, "T-01")) === "By the first", 15_000);
    await change(two, "T-01", { acceptance: "By the second" });
    await add(two, "T-50");
    await until(async () => (await title(one, "T-50")) === "T-50 of Mini", 15_000);
    // In the same moment, in one task; and in an editor.
    await Promise.all([change(one, "T-02", { title: "Two" }), change(two, "T-02", { instructions: "Do it." }), add(one, "T-51"), add(two, "T-52")]);
    await until(async () => (await same(one, two)) && Boolean(await title(one, "T-52")) && Boolean(await title(two, "T-51")), 15_000);
    expect((await plan(two)).tasks.find((t) => t.id === "T-02")).toMatchObject({ title: "Two", instructions: "Do it." });
    const text = await readFile(two.file, "utf8");
    await writeFile(two.file, text.replace('"T-52 of Mini"', '"In an editor"'));
    await two.app!.manager.reload(two.key);
    await until(async () => (await title(one, "T-52")) === "In an editor", 15_000);
    expect([(await plan(one)).settings.repoPath, (await plan(two)).settings.repoPath]).toEqual(["../code-of-Studio", "../code-of-Mini"]);
    // The board follows, a moment after the file, and nobody has a question.
    await until(() => one.app!.manager.context(one.key).board.byId.get("T-52")?.task.title === "In an editor");
    expect([await questions(one), await questions(two), one.app!.runs.state(one.key).plan]).toEqual([[], [], undefined]);
    // Quiet once both have it.
    const [n, puts] = [(await history()).length, between.count(`PUT /v1/projects/${PROJECT}/docs/plan`)];
    for (const c of [one, two, one]) await c.app!.cloud!.pushAll();
    expect([(await history()).length, between.count(`PUT /v1/projects/${PROJECT}/docs/plan`)]).toEqual([n, puts]);
  });

  it("asks the person when both changed the same, and does what they say", { timeout: 60_000 }, async () => {
    const two = await both("Travel");
    await start(one);
    await start(two);
    await met(one, two);
    await down(two);
    await change(two, "T-03", { title: "Mine" });
    await add(two, "T-60");
    await change(one, "T-03", { title: "Theirs" });
    await add(one, "T-60");
    await one.app!.cloud!.pushAll();
    between.state.mode = "pass";
    await until(async () => two.app!.runs.state(two.key).plan?.questions === 2, 20_000);
    const asked = await questions(two);
    expect(asked.map((q) => [q.why, q.at, q.now, q.there, q.name])).toEqual([
      ["both", { part: "tasks", id: "T-03", field: "title" } satisfies HeldChange["at"], "Mine", "Theirs", "Studio"],
      ["sameId", { part: "tasks", id: "T-60" }, expect.objectContaining({ title: "T-60 of Travel" }), expect.objectContaining({ title: "T-60 of Studio" }), "Studio"],
    ]);
    // Until then both have the first one's, and the questions are still there after a restart without a hub.
    expect([await title(two, "T-03"), await title(two, "T-60")]).toEqual(["Theirs", "T-60 of Studio"]);
    await quit(two);
    const config = path.join(two.data, "cloud", "config.json");
    const settings = await readFile(config, "utf8");
    await writeFile(config, JSON.stringify({ ...(JSON.parse(settings) as object), enabled: false }));
    await start(two, false);
    expect([two.app!.cloud, two.app!.runs.state(two.key).plan, (await questions(two)).length]).toEqual([null, { questions: 2 }, 2]);
    await quit(two);
    await writeFile(config, settings);
    await start(two);
    const wrong = [ask(two, "POST", `/${asked[0]!.id}`, { take: "else" }), ask(two, "POST", `/${asked[0]!.id}`, { take: "both" }), ask(two, "POST", "/none", { take: "mine" })];
    expect((await Promise.all(wrong)).map((r) => r.status)).toEqual([400, 409, 404]);
    expect((await ask<{ changes: unknown[] }>(two, "POST", `/${asked[0]!.id}`, { take: "mine" })).changes).toHaveLength(1);
    await ask(two, "POST", `/${asked[1]!.id}`, { take: "both" });
    await until(async () => (await title(one, "T-03")) === "Mine" && (await same(one, two)), 15_000);
    const added = (await plan(one)).tasks.filter((t) => /^T-6\d/.test(t.id)).map((t) => [t.id, t.title]);
    expect(added.sort()).toEqual([["T-60", "T-60 of Studio"], ["T-61", "T-60 of Travel"]]);
    expect([await questions(two), two.app!.runs.state(two.key).plan]).toEqual([[], undefined]);
  });

  it("sends what was changed while the hub was away, also over a restart", { timeout: 60_000 }, async () => {
    const two = await both("Desk");
    await start(one);
    await start(two);
    await met(one, two);
    await down(two);
    await add(two, "T-70");
    await change(two, "T-04", { title: "Changed offline" });
    await two.app!.cloud!.pushAll();
    await quit(two);
    await change(one, "T-05", { title: "Changed meanwhile" });
    await one.app!.cloud!.pushAll();
    await start(two, false);
    expect(await title(two, "T-70")).toBe("T-70 of Desk");
    between.state.mode = "pass";
    await until(async () => (await title(one, "T-70")) === "T-70 of Desk" && (await same(one, two)), 30_000);
    expect([await title(one, "T-04"), await title(two, "T-05"), await questions(two)]).toEqual(["Changed offline", "Changed meanwhile", []]);
  });

  it("has the newest plan before it manages the project", { timeout: 180_000 }, async () => {
    const two = await both("Night");
    await start(one);
    await start(two);
    await met(one, two);
    await down(two);
    await change(one, "T-06", { title: "Newer" });
    await one.app!.cloud!.pushAll();
    let refuse = true;
    between.state.change = (at, json) => (refuse && at === `GET /v1/projects/${PROJECT}/docs/plan` ? undefined : json);
    between.state.mode = "pass";
    await quit(one);
    // However long it was off: the longer, the longer it would wait before it connects again.
    two.app!.cloud!.wake();
    // The hub gave it the project, and it still waits: it could not read the plan. (Without a connection it waits too, for the other one.)
    const { lead } = two.app!.cloud as unknown as { lead: { leads(project: string): boolean } };
    await until(() => two.app!.cloud!.status().connected && lead.leads(PROJECT), STUCK);
    expect([two.app!.runs.lead(two.key), await title(two, "T-06")]).toEqual([{ here: false, waiting: true }, expect.not.stringMatching("Newer")]);
    const leads: string[] = [];
    two.app!.cloud!.onLead = () => void leads.push(`${two.app!.runs.lead(two.key).here} ${two.app!.manager.context(two.key).board.byId.get("T-06")!.task.title}`);
    refuse = false;
    between.cut();
    // On a slow computer its time with the project can run out meanwhile: it says that it does not manage it, and gets it again.
    await until(() => leads.some((l) => l.startsWith("true")), STUCK);
    expect(leads.filter((l) => !l.startsWith("false"))).toEqual(["true Newer"]);
  });

  it("can be read by computers only, and only they can write it", { timeout: 90_000 }, async () => {
    const two = await both("Safe");
    const phone = await hub.phone("Pocket");
    await phone.client.register(undefined, "app", true);
    await start(one);
    await aitrack(one, "approve", phone.code, "--strong");
    await phone.trust.addLocal(one.client.key.jwk, "Studio", { enc: one.client.key.enc });
    await start(two);
    await add(two, "T-80", { title: "SecretOfThePlan", instructions: "SecretInstructions" });
    await until(async () => (await title(one, "T-80")) === "SecretOfThePlan", 15_000);
    await one.app!.cloud!.trustChanged();
    await until(() => Boolean(two.app!.cloud!.trust.get(phone.key.kid)), 15_000);
    await one.app!.cloud!.pushAll();
    // It has the board's key, and what it is given opens no plan.
    // (Who manages the project writes the board; one that was closed while it renewed its lease keeps it for its 30 seconds.)
    await until(async () => Boolean(await phone.reader.doc(PROJECT, "board")), 50_000, 300);
    expect(await phone.reader.doc(PROJECT, "plan")).toBeNull();
    const text = readable(await hub.disk());
    expect(wordsIn(text, ["SecretOfThePlan", "SecretInstructions", "code-of-Studio"])).toEqual([]);

    // The phone's session cannot write one; and one that it signed changes nothing here, whoever put it there.
    const rev = (await history())[0]!.rev;
    const key = newContentKey();
    await phone.client.call("POST", `v1/projects/${PROJECT}/keys`, { grants: await Promise.all([one, two].map((c) => grantKey(phone.key.sign, phone.key.kid, PROJECT, key, { kid: c.kid, enc: c.client.key.enc }))) });
    const evil = await plan(one);
    delete evil.settings.repoPath;
    evil.tasks[0]!.title = "By a phone";
    const signed = await sealContent(phone.key.sign, phone.key.kid, key, PROJECT, "doc:plan", { at: Date.now(), seq: Date.now() * 2, body: { v: 1, has: { [one.kid]: Date.now() * 2, [two.kid]: Date.now() * 2 }, to: [one.kid, two.kid], plan: evil } });
    await expect(phone.client.call("PUT", `v1/projects/${PROJECT}/docs/plan`, { base: rev, body: signed })).rejects.toMatchObject({ status: 403 });
    between.state.change = (at, json) => (at === `GET /v1/projects/${PROJECT}/docs/plan` ? { rev: rev + 1, at: Date.now(), by: one.kid, body: signed } : json);
    between.cut();
    await until(() => two.app!.runs.state(two.key).plan?.trouble?.why === "closed", 20_000);
    expect([await title(two, "T-01"), two.app!.runs.state(two.key).plan?.trouble]).toEqual([await title(one, "T-01"), { why: "closed", by: phone.key.kid, name: "Pocket" }]);
    between.state.change = undefined;
    between.cut();
    await until(() => two.app!.runs.state(two.key).plan === undefined, 20_000);

    // A computer that was taken out: what comes now is closed for it, and it reads and writes nothing.
    const kept = async (c: Computer) => Object.keys((JSON.parse(await readFile(path.join(c.data, "cloud", "keys.json"), "utf8")) as { theirs?: Record<string, Record<string, unknown>> }).theirs?.[PROJECT] ?? {});
    expect(await kept(two)).toContain(one.kid);
    const own = async () => (JSON.parse(await readFile(path.join(one.data, "cloud", "keys.json"), "utf8")) as { own: Record<string, { id: string; gave: string[] }> }).own;
    const before = await own();
    expect([before[PROJECT]!.gave.includes(phone.key.kid), before[`${PROJECT}/plan`]!.gave.includes(phone.key.kid), before[`${PROJECT}/plan`]!.gave.includes(two.kid)]).toEqual([true, false, true]);
    await aitrack(one, "revoke", two.kid);
    await one.app!.cloud!.trustChanged();
    await change(one, "T-07", { title: "Not for it" });
    await one.app!.cloud!.pushAll();
    expect(await title(two, "T-07")).not.toBe("Not for it");
    await expect(two.client.call("GET", `v1/projects/${PROJECT}/docs/plan`)).rejects.toMatchObject({ status: expect.any(Number) as number });
  });

  it("stays a file of this computer when the policy names other projects, or without the cloud", { timeout: 60_000 }, async () => {
    const two = await both("Quiet");
    await writeFile(path.join(two.data, "cloud", "policy.json"), JSON.stringify({ projects: ["else"] }));
    await start(one);
    await start(two);
    const before = await plan(two);
    await change(one, "T-08", { title: "Only here" });
    await one.app!.cloud!.pushAll();
    between.clear();
    await two.app!.cloud!.pushAll();
    await until(() => !(two.app!.cloud as unknown as { pushing: boolean }).pushing, 15_000);
    expect(between.asked.filter((a) => a.includes("/docs/plan"))).toEqual([]);
    expect([await plan(two), await readdir(path.join(two.data, "cloud", "plans")).catch(() => [])]).toEqual([before, []]);
    await quit(two);
    two.app = await startServer({ port: 0, dataDir: two.data, projects: [two.file], watch: false, controlToken: token, cloud: false });
    await change(two, "T-09", { title: "Without a cloud" });
    expect([await title(two, "T-09"), two.app.runs.state(two.key).plan, (await ask(two, "GET", "")).status]).toEqual(["Without a cloud", undefined, 404]);
  });
});
