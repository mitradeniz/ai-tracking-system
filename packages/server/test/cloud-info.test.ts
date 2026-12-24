import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PHONE_INFO_LIMITS as L, ProjectInfoSchema, readPhoneBoard, readPhoneInfo, type CommandResult, type PhoneInfo, type ProjectInfo, type ProjectInfoState } from "@aitrack/core";
import { cloudCommand } from "../src/cloud/cli.ts";
import { infoActions, infoDoc, REFRESH_PAUSE_MS } from "../src/cloud/info.ts";
import { CloudNode, deviceKey, HubClient, NodeFiles, TrustStore, type NodeActions } from "../src/cloud/node.ts";
import { HIDDEN } from "../src/cloud/words.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { go, noTasks, readable, repo, startHub, STUCK, until, wordsIn, type TestHub } from "./hub.ts";

// Put together here, so that what looks for keys in the repository does not take them for real ones.
const TOKEN = ["ghp", "Zz19Yy28Xx37Ww46Vv55Uu64Tt73Ss82Rr91"].join("_");
const PASSWORD = "correct-horse-battery";
const HOME = "/Users/someone/clients/shop";

const at = "2026-01-15T08:00:00.000Z";
const info = (more: Partial<ProjectInfo>): ProjectInfo => ({ v: 1, at, tech: [], parts: [], commands: [], ci: { workflows: [], others: [] }, runs: { branches: [] }, problems: [], ...more });

describe("a project's information on its way to the phone", () => {
  /** Every field there is, with something in each text that must not go out. */
  const TELLING = `KEY=${PASSWORD} ${TOKEN} ${HOME}/a.txt https://example.com/x git@example.com:o/r.git github.com/acme/shop (acme/shop)`;
  const CLEANED = `KEY=${HIDDEN} ${HIDDEN} a.txt ${HIDDEN} ${HIDDEN} ${HIDDEN} ${HIDDEN}`;
  const SHORT = `KEY=${PASSWORD} ${HOME}/a git@example.com:o/r acme/shop`;
  const CUT = `KEY=${HIDDEN} a ${HIDDEN} ${HIDDEN}`;
  const full: ProjectInfo = {
    v: 1, at, about: TELLING, aboutFrom: "README.md", more: true,
    tech: [{ kind: "library", name: "react", versions: ["19.3.1"], from: ["web/package.json"] }, { kind: "library", name: "github.com/acme/shop/kit", versions: [], from: ["go.mod"] }],
    parts: [{ path: "hub", name: "github.com/acme/shop/hub", about: TELLING, aboutFrom: "hub/README.md", uses: ["Go"] }, { path: `${HOME}/api`, uses: [] }, { path: "api", name: "@shop/api", uses: [] }],
    commands: [{ kind: "test", command: "npm test", in: "api", runs: TELLING, from: "api/package.json", usual: true }, { kind: "build", command: "make build", in: `${HOME}/api`, from: "Makefile" }],
    ci: { workflows: [{ file: ".github/workflows/ci.yml", name: SHORT, on: [{ event: "push", branches: [SHORT], tags: ["v*"], cron: ["0 5 * * 1"] }], jobs: [{ id: "check", name: SHORT, kinds: ["test"] }] }], others: ["GitLab CI"] },
    runs: { repo: "github.com/acme/shop", problem: "offline", at, branches: [{ name: "main", main: true, current: true, results: [{ workflow: SHORT, result: "success", at }] }] },
    problems: [{ file: "web/package.json", why: "syntax" }, { file: `${HOME}/go.mod`, why: "link" }],
  };

  it("names what goes out, and has no folder, no address and no secret in it", () => {
    // Every field the information can have: one that comes later has to be thought about here.
    expect(ProjectInfoSchema.parse(full)).toEqual(full);
    expect(Object.keys(full).sort()).toEqual(Object.keys(ProjectInfoSchema.shape).sort());
    const doc = infoDoc(full);
    expect(doc).toEqual({
      v: 1, at, about: CLEANED, more: true,
      tech: [{ kind: "library", name: "react", versions: ["19.3.1"] }],
      parts: [{ path: "hub", about: CLEANED, uses: ["Go"] }, { path: "api", name: "@shop/api", uses: [] }],
      commands: [{ kind: "test", command: "npm test", in: "api", usual: true }],
      ci: { workflows: [{ name: CUT, on: [{ event: "push", branches: [CUT], tags: ["v*"], cron: ["0 5 * * 1"] }], jobs: [{ name: CUT, kinds: ["test"] }] }], others: ["GitLab CI"] },
      runs: { problem: "offline", at, branches: [{ name: "main", main: true, current: true, results: [{ workflow: CUT, result: "success", at }] }] },
      problems: [{ file: "web/package.json", why: "syntax" }],
    });
    expect(JSON.stringify(doc)).not.toMatch(new RegExp(`${PASSWORD}|${TOKEN}|someone|clients|example\\.com|acme|"(?:repo|folder|from|aboutFrom|file":"\\.github)`));
    expect(readPhoneInfo(doc)).toEqual(doc);
    expect(infoDoc({ ...full, later: TELLING } as ProjectInfo)).toEqual(doc);
  });

  it("finds an address also with a character in it that nobody sees, and a module's when the repository is not known", () => {
    expect(infoDoc(info({ about: "From git\u200bhub.com/ac\u200bme/shop and ac\u200bme/shop.", runs: { repo: "github.com/acme/shop", branches: [] } })).about).toBe(`From ${HIDDEN} and ${HIDDEN}`);
    expect(infoDoc(info({ parts: [{ path: "hub", name: "gitlab.example.org/team/hub", uses: [] }] })).parts).toEqual([{ path: "hub", uses: [] }]);
  });

  it("does not take a name for an address", () => {
    const about = "A Node.js/Express app, with ASP.NET/C#/F# and and/or: see README.md, 24/7, npm:react and @shop/web.";
    expect(infoDoc(info({ about })).about).toBe(about);
    const commands = ["go test ./...", "npm run build:web", "./gradlew :app:test", "make docs/site.html"].map((command) => ({ kind: "test" as const, command, from: "Makefile" }));
    expect(infoDoc(info({ commands })).commands.map((c) => c.command)).toEqual(commands.map((c) => c.command));
    const addresses = ["ssh://git@example.com/o/r", "git@example.com:o/r", "gitlab.example.com/o/r", "(https://example.com)", "example.com:8443/o/r"];
    for (const a of addresses) expect(infoDoc(info({ about: `See ${a}` })).about, a).toBe(`See ${HIDDEN}`);
  });

  it("is cut to its limits, and says that there is more", () => {
    const many = Array.from({ length: 60 }, (_, i) => `p${i}`);
    const doc = infoDoc(info({ about: "word ".repeat(48), parts: many.map((p) => ({ path: p, uses: many.slice(0, 6) })), commands: many.map((c) => ({ kind: "test", command: `npm run ${c}`, from: "package.json" })) }));
    expect([doc.parts.length, doc.commands.length, doc.parts[0]!.uses.length, doc.more]).toEqual([L.parts, L.commands, L.few, true]);
    // A folder with half of its name is another folder: left out, and said.
    const long = infoDoc(info({ parts: [{ path: "x".repeat(L.name + 1), uses: [] }] }));
    expect([long.parts, long.more]).toEqual([[], true]);
    expect(infoDoc(info({ parts: [{ path: "api", uses: [] }] }))).not.toHaveProperty("more");
  });
});

describe("asking for it again and again", () => {
  /** A collector whose collections end when the test says so. */
  const scene = () => {
    let now = Date.parse(at);
    const began: string[] = [];
    const states = new Map<string, ProjectInfoState>();
    const running = new Map<string, { done: Promise<void>; end: () => void }>();
    const infos = {
      state: async (key: string) => ({ ...(states.get(key) ?? { info: null }), updating: running.has(key) }),
      update: async (key: string) => {
        if (!running.has(key)) {
          began.push(key);
          let end = () => {};
          running.set(key, { done: new Promise<void>((r) => (end = r)), end: () => (running.delete(key), end()) });
        }
        return infos.state(key);
      },
      settled: async (key: string) => running.get(key)?.done,
      going: () => [...running.keys()],
    };
    const end = (key: string, failed?: "noFolder") => {
      const time = new Date(now).toISOString();
      states.set(key, { info: failed ? (states.get(key)?.info ?? null) : info({ at: time }), updating: false, ...(failed && { failed: { at: time, why: failed, folder: HOME } }) });
      running.get(key)!.end();
    };
    return { began, end, pass: (ms: number) => void (now += ms), actions: infoActions(infos, () => now) };
  };

  it("collects once for all that ask meanwhile, and not again for a minute", async () => {
    const s = scene();
    const asked = Promise.all([s.actions.refresh("a"), s.actions.refresh("a"), s.actions.refresh("a")]);
    await until(() => s.began.length > 0, 1000, 1);
    const later = s.actions.refresh("a");
    s.end("a");
    expect(new Set([...(await asked), await later])).toEqual(new Set(["the project's information was collected"]));
    await expect(s.actions.refresh("a")).rejects.toMatchObject({ code: "busy" });
    s.pass(REFRESH_PAUSE_MS - 1);
    await expect(s.actions.refresh("a")).rejects.toMatchObject({ code: "busy" });
    expect(s.began).toEqual(["a"]);
    s.pass(1);
    const again = s.actions.refresh("a");
    await until(() => s.began.length === 2, 1000, 1);
    s.end("a");
    await again;
    // A clock that is put back does not stop it for good.
    s.pass(-3_600_000);
    const back = s.actions.refresh("a");
    await until(() => s.began.length === 3, 1000, 1);
    s.end("a");
    await back;
  });

  it("collects for one project at a time", async () => {
    const s = scene();
    const first = s.actions.refresh("a");
    await until(() => s.began.length > 0, 1000, 1);
    await expect(s.actions.refresh("b")).rejects.toMatchObject({ code: "busy" });
    s.end("a");
    await first;
    const second = s.actions.refresh("b");
    await until(() => s.began.length === 2, 1000, 1);
    s.end("b");
    await second;
    expect(s.began).toEqual(["a", "b"]);
  });

  it("says why it did not work in a fixed word, without the folder, and waits after that too", async () => {
    const s = scene();
    const asked = s.actions.refresh("a");
    await until(() => s.began.length > 0, 1000, 1);
    s.end("a", "noFolder");
    const e = (await asked.catch((e: unknown) => e)) as Error;
    expect(e).toMatchObject({ code: "noFolder" });
    expect(e.message).not.toContain("someone");
    await expect(s.actions.refresh("a")).rejects.toMatchObject({ code: "busy" });
  });
});

// The app itself with a copy of the example project, a code folder with a git remote, the real Go hub and phones.
describe.skipIf(!go)("what a project is made of, over the real hub", () => {
  type Phone = Awaited<ReturnType<TestHub["phone"]>>;
  const PROJECT = "studio-page";
  const token = "0123456789abcdef0123456789abcdef";
  const before = process.env.AITRACK_NO_LOGIN_SHELL;
  let dir: string;
  let code: string;
  let hub: TestHub;
  let app: RunningServer;
  let key: string;
  let files: NodeFiles;
  let mac: { kid: string; jwk: HubClient["key"]["jwk"]; enc: HubClient["key"]["enc"] };
  let phone: Phone;
  let stranger: Phone;

  beforeAll(async () => {
    process.env.AITRACK_NO_LOGIN_SHELL = "1";
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-cloud-info-"));
    hub = await startHub(dir);
    code = path.join(dir, "secret-client", "code");
    await mkdir(path.join(code, "hub"), { recursive: true });
    await writeFile(path.join(code, "package.json"), JSON.stringify({ name: "shop", description: `Plants, from github.com/acme/shop with ${TOKEN}.`, dependencies: { react: "19.3.1" }, scripts: { test: `API_KEY=${PASSWORD} vitest run` } }));
    await writeFile(path.join(code, "hub", "go.mod"), "module github.com/acme/shop/hub\n\ngo 1.24.1\n");
    await writeFile(path.join(code, ".env"), `SECRET=${PASSWORD}`);
    const git = (...args: string[]) => execFileSync("git", ["-C", code, ...args], { stdio: "pipe" });
    git("init", "-q", "-b", "work");
    git("remote", "add", "origin", `https://me:${TOKEN}@github.com/acme/shop.git`);
    // Stands in for GitHub's program: it waits while there is a file, and counts how often it is asked.
    const bin = path.join(dir, "bin");
    await mkdir(bin);
    await writeFile(path.join(bin, "gh"), `#!/bin/sh\nexport PATH=/usr/bin:/bin\necho "$1 $2" >> "${dir}/gh.log"\nwhile [ -f "${dir}/wait" ]; do sleep 0.05; done\necho "error connecting to api.github.com from ${dir}" >&2\nexit 1\n`);
    await chmod(path.join(bin, "gh"), 0o755);
    const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    await writeFile(path.join(bin, "git"), `#!/bin/sh\nexec "${realGit}" "$@"\n`);
    await chmod(path.join(bin, "git"), 0o755);

    const data = path.join(dir, "studio");
    const plan = path.join(dir, "studio-plan", "page.aitrack");
    await mkdir(path.dirname(plan), { recursive: true });
    const example = JSON.parse(await readFile(path.join(repo, "examples", "landing-page.aitrack"), "utf8")) as { project: object; settings: object };
    await writeFile(plan, JSON.stringify({ ...example, project: { ...example.project, id: PROJECT }, settings: { ...example.settings, repoPath: code } }));
    files = new NodeFiles(path.join(data, "cloud"));
    await mkdir(files.dir, { recursive: true });
    await writeFile(files.config, JSON.stringify({ hub: hub.url, hubId: "hub.test", name: "Studio" }));
    const studio = new HubClient({ hub: hub.url, hubId: "hub.test", name: "Studio" }, await deviceKey(files));
    await studio.register(hub.setupCode, "node");
    mac = { kid: studio.key.kid, jwk: studio.key.jwk, enc: studio.key.enc };
    [phone, stranger] = [await hub.phone("Pocket"), await hub.phone("Laptop")];
    await phone.client.register(undefined, "app");
    await cloudCommand(["approve", phone.code, "--data-dir", data]);
    // On the hub, but not trusted by this computer.
    await stranger.client.register(undefined, "app");
    await studio.approve({ kid: stranger.key.kid, name: "Laptop", kind: "app", jwk: stranger.key.jwk });
    for (const p of [phone, stranger]) {
      await p.trust.addLocal(mac.jwk, "Studio");
      await p.trust.sync(await p.client.devices());
    }
    app = await startServer({ port: 0, dataDir: data, projects: [plan], watch: false, controlToken: token, managerDelayMs: 60_000, projectInfo: { path: async () => bin } });
    key = app.manager.list()[0]!.key;
  }, 120_000);

  afterAll(async () => {
    await rm(path.join(dir, "wait"), { force: true });
    await app?.close();
    await hub?.stop();
    if (before === undefined) delete process.env.AITRACK_NO_LOGIN_SHELL;
    else process.env.AITRACK_NO_LOGIN_SHELL = before;
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  const body = async (name: string, from = phone) => (await from.reader.doc(PROJECT, name).catch(() => null))?.body;
  const seen = async () => readPhoneInfo(await body("info"));
  const can = async () => readPhoneBoard(await body("board"))?.project.can;
  const outcome = async (jti: string, from = phone): Promise<CommandResult> => {
    let r: CommandResult | null = null;
    await until(async () => Boolean((r = await from.client.result(jti, mac))), STUCK, 100);
    return r!;
  };
  const ask = async (args?: object, from = phone, project = PROJECT) => (await from.client.command(mac, project, "project.refresh", args as Record<string, unknown>)).jti;
  const refresh = async (args?: object, from = phone, project = PROJECT) => outcome(await ask(args, from, project), from);
  const asked = async () => (await readFile(path.join(dir, "gh.log"), "utf8").catch(() => "")).split("\n").filter(Boolean).length;
  /** As if the last collection was longer ago. */
  const older = async () => {
    const file = path.join(dir, "studio", "project-info", `${key}.json`);
    const kept = JSON.parse(await readFile(file, "utf8")) as ProjectInfo;
    const at = new Date(Date.parse(kept.at) - REFRESH_PAUSE_MS).toISOString();
    await writeFile(file, JSON.stringify({ ...kept, at }));
    return at;
  };

  it("is collected when the phone asks, and comes closed, with the time of now", { timeout: 120_000 }, async () => {
    await until(async () => (await can())?.includes("project.refresh") === true, 30_000, 100);
    // Nobody asked for it yet: there is no document, only the word that this computer takes the command.
    expect(await body("info")).toBeUndefined();
    const t0 = Date.now();
    expect(await refresh()).toEqual({ ok: true, detail: "the project's information was collected" });
    await until(async () => Date.parse((await seen())?.at ?? "") >= t0, 20_000, 50);
    const doc = (await seen())!;
    expect(doc).toEqual({
      v: 1, at: doc.at, about: `Plants, from ${HIDDEN} with ${HIDDEN}.`,
      tech: [{ kind: "language", name: "Go", versions: ["1.24.1"] }, { kind: "language", name: "JavaScript", versions: [] }, { kind: "library", name: "react", versions: ["19.3.1"] }],
      parts: [{ path: "hub", uses: ["Go"] }],
      commands: doc.commands, ci: { workflows: [], others: [] }, runs: { problem: "offline", branches: [] }, problems: [],
    } satisfies PhoneInfo);
    expect(doc.commands).toContainEqual({ kind: "test", command: "npm test" });
    // The computer itself knows them.
    const here = await readFile(path.join(dir, "studio", "project-info", `${key}.json`), "utf8");
    expect(here).toContain("github.com/acme/shop");
    const secrets = ["secret-client", "github.com/acme", "acme/shop", TOKEN, PASSWORD, "vitest run", "error connecting", "package.json"];
    expect(wordsIn(JSON.stringify(doc), secrets)).toEqual([]);
    // And the hub can read none of it, not even what the phone may.
    expect(wordsIn(readable(await hub.disk()), [...secrets, "Plants", "react", "npm test", "JavaScript"])).toEqual([]);
    expect(await body("info", stranger)).toBeUndefined();
  });

  it("takes nothing but the project, only from a trusted device, for a project it has, and as its policy says", { timeout: 120_000 }, async () => {
    const at = await older();
    const n = await asked();
    for (const args of [{ path: "/etc" }, { command: "rm" }, { project: "other" }, { "": 1 }]) expect(await refresh(args), JSON.stringify(args)).toMatchObject({ ok: false, code: "invalid" });
    expect(await refresh(undefined, phone, "another-project")).toMatchObject({ ok: false, code: "elsewhere" });
    expect(await refresh(undefined, stranger)).toEqual({ ok: false, code: "refused", detail: "refused: unknown or untrusted key" });
    // Someone who narrowed this computer before there was such a command: it does not open by itself, and the phone is told.
    for (const policy of [{ projects: [PROJECT] }, { allow: ["ping", "task.run"] }]) {
      await writeFile(files.policy, JSON.stringify(policy));
      expect(await refresh()).toEqual({ ok: false, code: "refused", detail: "refused: project.refresh is not allowed on this computer" });
      await app.cloud!.publishAll();
      await until(async () => (await body("board")) !== undefined && (await can()) === undefined, 15_000, 100);
      // What is known of the project is still told.
      expect((await seen())?.about).toContain("Plants");
    }
    expect(await asked()).toBe(n);
    expect(JSON.parse(await readFile(path.join(dir, "studio", "project-info", `${key}.json`), "utf8"))).toMatchObject({ at });
    await writeFile(files.policy, JSON.stringify({ allow: ["project.refresh"] }));
    expect(await refresh({})).toMatchObject({ ok: true });
    expect(await asked()).toBe(n + 1);
    await rm(files.policy);
    await app.cloud!.publishAll();
    await until(async () => (await can())?.includes("project.refresh") === true, 15_000, 100);
  });

  it("collects once for many that ask, does other commands meanwhile, and waits before the next time", { timeout: 120_000 }, async () => {
    await older();
    const n = await asked();
    await writeFile(path.join(dir, "wait"), "");
    const all = [await ask(), await ask(), await ask()];
    await until(async () => (await asked()) === n + 1, 30_000);
    // Something that has to be stopped is not kept waiting.
    const { jti } = await phone.client.command(mac, PROJECT, "stop.all", {});
    expect(await outcome(jti)).toMatchObject({ ok: true });
    for (const j of all) expect(await phone.client.result(j, mac)).toBeNull();
    await rm(path.join(dir, "wait"));
    for (const j of all) expect(await outcome(j)).toMatchObject({ ok: true });
    expect(await refresh()).toMatchObject({ ok: false, code: "busy" });
    expect(await asked()).toBe(n + 1);
    const log = (await readFile(files.log, "utf8")).trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(log.filter((l) => all.includes(String(l.jti)))).toHaveLength(3);
    expect(log.at(-1)).toEqual({ at: expect.any(String), ok: false, code: "busy", detail: expect.any(String), jti: expect.any(String), from: phone.key.kid, action: "project.refresh", project: PROJECT });
  });

  it("comes from the computer that manages the project; one that never collected it leaves what is there", { timeout: 60_000 }, async () => {
    const boss = new HubClient({ hub: hub.url, hubId: "hub.test", name: "Studio" }, await deviceKey(files));
    const none = async () => "ok";
    const start = async (name: string, known: ProjectInfo | null) => {
      const own = new NodeFiles(path.join(dir, name, "cloud"));
      await mkdir(own.dir, { recursive: true });
      await writeFile(own.config, JSON.stringify({ hub: hub.url, hubId: "hub.test", name }));
      const client = new HubClient({ hub: hub.url, hubId: "hub.test", name }, await deviceKey(own));
      await client.register(undefined, "node");
      await boss.approve({ kid: client.key.kid, name, kind: "node", jwk: client.key.jwk });
      await new TrustStore(own.trust).addLocal(phone.key.jwk, "Pocket", { enc: phone.key.enc });
      await phone.trust.addLocal(client.key.jwk, name);
      const collected: string[] = [];
      const actions: NodeActions = {
        projects: () => [{ key: "p-shared", hubId: "shared", name: "Shared" }],
        run: none, tasks: noTasks, handBack: none, stopRuns: none, stopLook: none, message: none, editMessage: none, unsend: none, addImage: none, readImage: async () => new Uint8Array(),
        board: () => ({ v: 1, project: { id: "shared", name }, counts: {}, tasks: [] }),
        manager: () => null,
        info: async () => known && infoDoc(known),
        refresh: async () => {
          collected.push(name);
          known = info({ about: `By ${name}` });
          return "collected";
        },
      };
      const node = new CloudNode(own, path.join(dir, name, "events"), actions, () => undefined);
      await node.start();
      const { kid, jwk, enc } = client.key;
      const send = async () => {
        const { jti } = await phone.client.command({ kid, enc }, "shared", "project.refresh");
        let r: CommandResult | null = null;
        await until(async () => Boolean((r = await phone.client.result(jti, { kid, jwk }))), 20_000, 50);
        return r!;
      };
      return { node, kid, send, collected };
    };
    const doc = async <T>(name: string) => (await phone.reader.doc<T>("shared", name).catch(() => null)) as { by: string; body: T } | null;
    const boardOf = async () => (await doc<{ project: { name: string } }>("board"))?.body.project.name;
    const about = async () => readPhoneInfo((await doc("info"))?.body)?.about;
    const one = await start("one", info({ about: "Kept by one" }));
    await until(async () => (await about()) === "Kept by one", 20_000, 50);
    const two = await start("two", null);
    try {
      await until(() => Boolean(two.node.leadOf("p-shared").holder), 20_000);
      // Not the one that manages it: it says so, and collects nothing.
      expect(await two.send()).toMatchObject({ ok: false, code: "elsewhere" });
      expect(await one.send()).toMatchObject({ ok: true });
      await until(async () => (await about()) === "By one", 20_000, 50);
      expect([one.collected, two.collected]).toEqual([["one"], []]);
      one.node.stop();
      await until(async () => (await boardOf()) === "two", 20_000, 50);
      await two.node.publishAll();
      expect(await about()).toBe("By one");
      expect(await two.send()).toMatchObject({ ok: true });
      await until(async () => (await about()) === "By two", 20_000, 50);
    } finally {
      one.node.stop();
      two.node.stop();
    }
  });

  it("tells the phone of what was collected in the app too, and why it did not work, without the folder", { timeout: 120_000 }, async () => {
    // Whatever else changes takes it along: nothing else is left to be told.
    let last = Date.now();
    const heard = () => void (last = Date.now());
    const sources = [[app.runs, "run"], [app.runs, "runners"], [app.manager, "changed"], [app.supervisor, "manager"]] as const;
    for (const [from, event] of sources) from.on(event as never, heard);
    await until(() => Date.now() - last >= 4000, 30_000, 100).finally(() => sources.forEach(([from, event]) => from.off(event as never, heard)));
    const before = (await seen())!.at;
    const res = await fetch(`${app.url}/api/projects/${key}/project-info/update`, { method: "POST", headers: { "content-type": "application/json", "x-aitrack-token": token }, body: "{}" });
    expect(res.status).toBe(202);
    await until(async () => (await seen())!.at > before, 30_000, 100);
    // The code folder is gone: what was known before stays.
    const { at } = (await seen())!;
    await older();
    await rm(code, { recursive: true });
    const r = await refresh();
    expect(r).toEqual({ ok: false, code: "noFolder", detail: "the project's information could not be collected" });
    expect((await seen())!.at).toBe(at);
  });

  it("is taken away with the project that is not told about any more", { timeout: 60_000 }, async () => {
    await writeFile(files.policy, JSON.stringify({ projects: ["something-else"] }));
    await app.cloud!.publishAll();
    await until(async () => JSON.stringify(await body("info")) === '{"v":1}', 15_000, 100);
    expect(await refresh()).toMatchObject({ ok: false, code: "refused" });
  });
});
