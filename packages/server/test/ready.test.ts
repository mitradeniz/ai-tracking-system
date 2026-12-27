import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { coworkBlocks, deviceCode, enoughRoom, parseReadyCommand, readReady, type Ready, type ReadyThere } from "@aitrack/core";
import { cloudCommand } from "../src/cloud/cli.ts";
import { deviceKey, HubClient, NodeFiles } from "../src/cloud/node.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { ProjectManager } from "../src/manager.ts";
import { marksOf, Readiness, readyFor } from "../src/ready.ts";
import type { ChatRunner } from "../src/runners/providers.ts";
import { Store } from "../src/store.ts";
import { go, readable, startCounter, startHub, STUCK, until, type TestHub } from "./hub.ts";

const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
const git = (cwd: string, ...args: string[]) => execFileSync(realGit, ["-C", cwd, "-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgSign=false", ...args], { stdio: "pipe", encoding: "utf8" });
const script = async (at: string, body: string) => {
  await mkdir(path.dirname(at), { recursive: true });
  await writeFile(at, `#!/bin/sh\n${body}\n`);
  await chmod(at, 0o755);
};
const READY: Ready = { v: 1, repo: "same", push: "yes", chats: [{ chat: "a", signIn: "yes" }], disk: "yes", memory: "yes" };

describe("what a computer says of whether it is ready", () => {
  it("fixed words only: anything else in it is not read", () => {
    expect(readReady(JSON.stringify(READY))).toEqual(READY);
    for (const wrong of [
      { ...READY, note: "token" },
      { ...READY, repo: "https://github.com/acme/shop" },
      { ...READY, push: "maybe" },
      { ...READY, v: 2 },
      { ...READY, chats: [{ chat: "a", signIn: "yes", account: "me@example.com" }] },
      { ...READY, chats: [{ chat: "me@example.com", signIn: "yes" }] },
      { ...READY, disk: 5 },
    ])
      expect(readReady(JSON.stringify(wrong)), JSON.stringify(wrong)).toBeNull();
    expect(readReady("no json")).toBeNull();
  });

  it("is asked with marks of repositories, and nothing else", () => {
    const mark = "a".repeat(43);
    expect([parseReadyCommand(undefined), parseReadyCommand({}), parseReadyCommand({ repos: [mark] })]).toEqual([{ repos: [] }, { repos: [] }, { repos: [mark] }]);
    for (const wrong of [{ repos: ["github.com/acme/shop"] }, { repos: mark }, { repos: Array(21).fill(mark) }, { folder: "/" }, { repos: [mark], run: "x" }, []]) expect(parseReadyCommand(wrong), JSON.stringify(wrong)).toBeNull();
  });

  it("nobody works together without a repository that all share; what else is missing is no reason", () => {
    const there = (ready: Partial<Ready> | undefined, state: ReadyThere["state"] = "ready"): ReadyThere => ({ id: "d", name: "Mini", state, ...(ready && { ready: { ...READY, ...ready } }) });
    expect(coworkBlocks({ here: READY, others: [there({ push: "no", disk: "no", memory: "no", chats: [{ chat: "a", signIn: "no" }] }), there(undefined, "off")] })).toEqual([]);
    for (const why of ["noRemote", "noRepository", "noFolder", "unknown", "other"] as const) {
      expect(coworkBlocks({ here: { ...READY, repo: why }, others: [] })).toEqual([{ why }]);
      expect(coworkBlocks({ here: READY, others: [there({ repo: why })] })).toEqual([{ computer: "d", why }]);
      // No chat is set up there, so it gets no task.
      expect(coworkBlocks({ here: READY, others: [there({ repo: why, chats: [] })] })).toEqual([]);
    }
  });

  it("room is enough or not, or not known", () => {
    expect(enoughRoom({ disk: { free: 5e9, total: 1e12 }, memory: { free: 10, total: 100 } })).toEqual({ disk: "yes", memory: "yes" });
    expect(enoughRoom({ disk: { free: 4.9e9, total: 1e12 }, memory: { free: 9, total: 100 } })).toEqual({ disk: "no", memory: "no" });
    expect(enoughRoom({})).toEqual({ disk: "unknown", memory: "unknown" });
  });
});

/** A place for code that asks for a name and a password, as GitHub does; it notes whether anything is really sent. */
async function startRemote(repo: string) {
  const got: string[] = [];
  const server: Server = createServer((req, res) => {
    const [name, password] = Buffer.from((req.headers.authorization ?? "").replace(/^Basic /, ""), "base64").toString().split(":");
    got.push(`${req.method} ${req.url} ${name}`);
    if (password !== "pass-9f31c2") return void res.writeHead(401, { "www-authenticate": 'Basic realm="git"' }).end();
    if (req.method !== "GET" || name === "reader") return void res.writeHead(403).end();
    res.writeHead(200, { "content-type": "application/x-git-receive-pack-advertisement" });
    res.end("001f# service=git-receive-pack\n0000" + execFileSync(realGit, ["receive-pack", "--stateless-rpc", "--advertise-refs", repo], { encoding: "utf8" }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as { port: number };
  return { at: (who: string) => `http://${who}@127.0.0.1:${port}/acme/shop.git`, got, stop: () => (server.closeAllConnections(), server.close()) };
}

let dir: string;
let bin: string;
beforeEach(async () => {
  dir = await realpath(await mkdtemp(path.join(tmpdir(), "aitrack-ready-")));
  bin = path.join(dir, "bin");
  // Without a helper for passwords: a test has no business in this user's Keychain.
  await script(path.join(bin, "git"), `echo "$*" >> "${dir}/git.log"\nexec "${realGit}" -c credential.helper= "$@"`);
  await script(path.join(bin, "claude"), `echo '{"loggedIn": true, "email": "person@example.com", "orgName": "Acme"}'`);
  await script(path.join(bin, "codex"), `echo "Logged in using an API key - sk-proj-***ABCDE" >&2`);
});
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

describe("a look at this computer", { timeout: 60_000 }, () => {
  let remote: Awaited<ReturnType<typeof startRemote>>;
  let code: string;
  let origin: string;

  beforeEach(async () => {
    origin = path.join(dir, "origin.git");
    code = path.join(dir, "code");
    await mkdir(code);
    execFileSync(realGit, ["init", "-q", "--bare", origin]);
    git(code, "init", "-q", "-b", "main");
    git(code, "commit", "-q", "--allow-empty", "-m", "first");
    git(code, "push", "-q", origin, "main");
    remote = await startRemote(origin);
  });
  afterEach(() => remote.stop());

  const look = async (chats: Record<string, Partial<ChatRunner>> = {}) => {
    const file = path.join(code, "page.aitrack");
    await writeFile(file, JSON.stringify({ format: "aitrack", version: 1, project: { id: "page", name: "Page" }, agents: ["a", "b", "c", "d"].map((id) => ({ id, name: id })), tasks: [] }));
    const data = await mkdtemp(path.join(dir, "data-"));
    const manager = new ProjectManager(new Store(data));
    const { key } = await manager.addProject(file);
    const ready = new Readiness(manager, () => chats as Record<string, ChatRunner>, data, { path: async () => bin });
    try {
      return await ready.look(key);
    } finally {
      ready.close();
      // Nothing of a try is left behind.
      expect(await readdir(path.join(data, "ready"))).toEqual([]);
    }
  };
  const to = (url: string) => git(code, "remote", "add", "origin", url);

  it("may it send code: the other side is asked, and nothing is sent", async () => {
    to(remote.at("writer:pass-9f31c2"));
    const before = git(origin, "for-each-ref");
    expect(await look()).toMatchObject({ push: "yes" });
    expect(git(origin, "for-each-ref")).toBe(before);
    expect(remote.got.length).toBeGreaterThan(0);
    expect(remote.got.filter((g) => !g.startsWith("GET /acme/shop.git/info/refs?service=git-receive-pack"))).toEqual([]);
    // Other users of the computer can read the arguments of a program.
    expect(await readFile(path.join(dir, "git.log"), "utf8")).not.toContain("pass-9f31c2");
  });

  it("no right to write, a wrong password, nobody there", async () => {
    to(remote.at("reader:pass-9f31c2"));
    expect(await look()).toMatchObject({ push: "no" });
    git(code, "remote", "set-url", "origin", remote.at("writer:wrong"));
    expect(await look()).toMatchObject({ push: "no" });
    const gone = remote.at("writer:pass-9f31c2");
    remote.stop();
    git(code, "remote", "set-url", "origin", gone);
    expect(await look()).toMatchObject({ push: "unknown" });
  });

  it("nothing that lies in the project is run for it: hooks, helpers, programs", async () => {
    to(remote.at("writer@".slice(0, -1)));
    const trap = path.join(code, "trap");
    await script(trap, `echo ran >> "${dir}/trapped"`);
    for (const hook of ["pre-push", "post-checkout", "reference-transaction"]) await script(path.join(code, ".git/hooks", hook), `echo ran >> "${dir}/trapped"`);
    for (const [name, value] of [["credential.helper", trap], ["core.sshCommand", trap], ["core.askPass", trap], ["core.fsmonitor", trap], ["core.hooksPath", path.join(code, ".git/hooks")]] as const) git(code, "config", name, value);
    await script(path.join(code, "git"), `echo ran >> "${dir}/trapped"`);
    expect(await look()).toMatchObject({ push: "no" });
    await expect(readFile(path.join(dir, "trapped"))).rejects.toThrow();
  });

  it("which repository: the same by any way to it, another one, or what is missing", async () => {
    const mark = async (url: string) => {
      git(code, "remote", "set-url", "origin", url);
      return marksOf(await look())[0];
    };
    // Nobody is asked: only the address is read here.
    await script(path.join(bin, "git"), `for a in "$@"; do [ "$a" = push ] && exit 1; done; exec "${realGit}" "$@"`);
    to("https://github.com/acme/shop.git");
    const one = await mark("https://someone:ghp_x@github.com/Acme/Shop.git");
    expect(one).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect([await mark("git@github.com:acme/shop.git"), await mark("ssh://git@ssh.github.com:443/acme/shop")]).toEqual([one, one]);
    const other = await mark("https://github.com/acme/other");
    expect(other).not.toBe(one);
    const found = await look();
    expect([readyFor(found, [other!]).repo, readyFor(found, [one!]).repo, readyFor(found, []).repo]).toEqual(["same", "other", "some"]);
    // Of several folders the one that lacks the most counts.
    const plain = path.join(dir, "plain");
    await mkdir(plain);
    const states = async (chats: Record<string, Partial<ChatRunner>>) => readyFor(await look(chats), [other!]).repo;
    expect(await states({ a: { provider: "codex" }, b: { provider: "codex", workdir: plain } })).toBe("noRepository");
    expect(await states({ a: { provider: "codex" }, b: { provider: "codex", workdir: path.join(dir, "nowhere") } })).toBe("noFolder");
    // A folder on this computer is no place that others reach.
    git(code, "remote", "set-url", "origin", origin);
    expect(await states({})).toBe("noRemote");
    git(code, "remote", "remove", "origin");
    expect(await states({})).toBe("noRemote");
    await rm(path.join(bin, "git"));
    expect(await states({})).toBe("unknown");
  });

  it("whether somebody is signed in, and not who", async () => {
    const chats = { a: { provider: "claude" }, b: { provider: "codex" }, c: { provider: "gemini" }, d: { provider: "manual" }, gone: { provider: "codex" } } as Record<string, Partial<ChatRunner>>;
    const found = await look(chats);
    // Not installed; done by hand; not in the plan any more.
    expect(found.chats).toEqual([{ chat: "a", signIn: "yes" }, { chat: "b", signIn: "yes" }, { chat: "c", signIn: "missing" }]);
    expect(JSON.stringify(found)).not.toMatch(/person@|Acme|sk-proj/);
    await script(path.join(bin, "claude"), `echo '{"loggedIn": false}'; exit 1`);
    await script(path.join(bin, "codex"), `echo "Not logged in" >&2; exit 1`);
    await script(path.join(bin, "gemini"), "exit 0");
    expect((await look(chats)).chats.map((c) => c.signIn)).toEqual(["no", "no", "unknown"]);
    // A version that does not know the question.
    await script(path.join(bin, "claude"), "echo 'unknown command: auth' >&2; exit 1");
    expect((await look(chats)).chats[0]).toEqual({ chat: "a", signIn: "unknown" });
  });
});

// Two apps with a data folder each and the real Go hub.
describe.skipIf(!go)("two computers say to each other whether they are ready", () => {
  const token = "0123456789abcdef0123456789abcdef";
  /** What must not get to the hub, nor to the other computer. */
  const SECRETS = ["ghp_Zk31secretSecret", "acme/shop", "person@example.com", "sk-proj-", "Acme Holding"];
  type App = { name: string; data: string; plan: string; url: string; kid: string; code: string; client: HubClient; app?: RunningServer; key: string };
  let hub: TestHub;
  let way: Awaited<ReturnType<typeof startCounter>>;
  let one: App;
  let two: App;
  const open: Array<() => Promise<unknown> | void> = [];

  const make = async (name: string): Promise<App> => {
    const data = path.join(dir, name);
    const files = new NodeFiles(path.join(data, "cloud"));
    await mkdir(files.dir, { recursive: true });
    await writeFile(files.config, JSON.stringify({ hub: way.url, hubId: "hub.test", name, lead: name === "Studio" ? "first" : "backup" }));
    const key = await deviceKey(files);
    const code = path.join(dir, `${name}-code`);
    await mkdir(code);
    git(code, "init", "-q", "-b", "main");
    git(code, "remote", "add", "origin", "https://person:ghp_Zk31secretSecret@github.com/acme/shop.git");
    const plan = path.join(code, "page.aitrack");
    await writeFile(plan, JSON.stringify({ format: "aitrack", version: 1, project: { id: "page", name: "Page" }, agents: [{ id: "a", name: "a" }], tasks: [{ id: "T", title: "T", agent: "a" }] }));
    return { name, data, plan, url: way.url, kid: key.kid, code: await deviceCode(key.jwk), client: new HubClient({ hub: hub.url, hubId: "hub.test", name }, key), key: "" };
  };
  const start = async (c: App) => {
    c.app = await startServer({ port: 0, dataDir: c.data, projects: [c.plan], watch: false, controlToken: token, managerDelayMs: 60_000, ready: { path: async () => bin } });
    c.key = c.app.manager.list()[0]!.key;
    await c.app.runs.saveChat(c.key, "a", { provider: "claude", access: "edit" });
    await until(() => c.app!.cloud?.status().connected === true, STUCK);
  };
  const check = async (c: App) => {
    const res = await fetch(`${c.app!.url}/api/projects/${c.key}/cowork/check`, { method: "POST", headers: { "x-aitrack-token": token, "content-type": "application/json" }, body: "{}" });
    expect(res.status).toBe(200);
    return (await res.json()) as { here: Ready; others: ReadyThere[]; blocks: unknown[]; offline?: true };
  };

  beforeEach(async () => {
    // GitHub is not asked from a test: this git says that the person may push, and names what it should not.
    await script(path.join(bin, "git"), `case " $* " in *" push "*) echo "To https://person:ghp_Zk31secretSecret@github.com/acme/shop.git" >&2; exit 0 ;; esac\nexec "${realGit}" "$@"`);
    await script(path.join(bin, "claude"), `echo '{"loggedIn": true, "email": "person@example.com", "orgName": "Acme Holding", "key": "sk-proj-1"}'`);
    hub = await startHub(dir);
    way = await startCounter(hub.url);
    [one, two] = [await make("Studio"), await make("Mini")];
    await one.client.register(hub.setupCode, "node");
    await two.client.register(undefined, "node");
    await cloudCommand(["approve", two.code, "--computer", "--data-dir", one.data]);
    await cloudCommand(["trust", one.code, "--computer", "--data-dir", two.data]);
    open.push(() => hub.stop(), () => way.stop(), () => one.app?.close(), () => two.app?.close());
    await start(one);
    // It has read what the hub kept, so what the other one says of itself reaches it as news.
    await until(() => way.asked.includes("PUT /v1/status"), STUCK);
    await start(two);
    await until(() => one.app!.runs.lead(one.key).here, STUCK);
    // The first one looked for the other before that was there, and says "off" of it until it hears from it. Only the
    // word is waited for, not what the first one makes of it: were it still "off" then, the tests say so.
    await until(() => one.app!.cloud!.vitalsOf(two.kid) !== undefined, STUCK);
  }, 120_000);
  afterEach(async () => {
    for (const close of open.splice(0).reverse()) await close();
  });

  it("the result comes, and no key, account or address goes with it", { timeout: 120_000 }, async () => {
    const got = await check(one);
    expect(got.here).toMatchObject({ repo: "same", push: "yes", chats: [{ chat: "a", signIn: "yes" }] });
    expect(got.others).toEqual([{ id: two.kid, name: "Mini", state: "ready", ready: { ...got.others[0]!.ready!, v: 1, repo: "same", push: "yes", chats: [{ chat: "a", signIn: "yes" }] } }]);
    expect(got.blocks).toEqual([]);
    // Neither what the hub was sent nor what it keeps has any of it, nor which question it was.
    const seen = [readable(way.sent()), readable(await hub.disk())];
    for (const text of seen) for (const secret of [...SECRETS, "cowork.check", "signIn"]) expect(text).not.toContain(secret);
    // Nor has the answer that the other computer opened, nor what either wrote down of it.
    const written = await Promise.all([one, two].map((c) => readFile(path.join(c.data, "cloud", "commands.jsonl"), "utf8").catch(() => "")));
    expect(written[1]).toContain("cowork.check");
    for (const secret of SECRETS) expect(JSON.stringify([got, written])).not.toContain(secret);

    // Another repository there, and none.
    const there = path.dirname(two.plan);
    const again = async () => {
      (two.app as unknown as { cloud: { actions: { ready: unknown } } }).cloud.actions.ready = async (key: string, repos: string[]) => {
        const fresh = new Readiness(two.app!.manager, (k) => two.app!.runs.store.project(k).chats, two.data, { path: async () => bin });
        return readyFor(await fresh.look(key), repos);
      };
      return check(one);
    };
    git(there, "remote", "set-url", "origin", "https://github.com/acme/other.git");
    expect((await again()).blocks).toEqual([{ computer: two.kid, why: "other" }]);
    git(there, "remote", "remove", "origin");
    expect((await again()).blocks).toEqual([{ computer: two.kid, why: "noRemote" }]);
  });

  it("only a computer of the person is answered, one question at a time, and each says why it does not", { timeout: 120_000 }, async () => {
    const phone = await hub.phone("Phone");
    await phone.client.register(undefined, "app");
    await cloudCommand(["approve", phone.code, "--data-dir", two.data]);
    await cloudCommand(["trust", two.code, "--computer", "--data-dir", path.join(dir, "phone-none")]).catch(() => undefined);
    const inner = (c: App) => c.app!.cloud as unknown as { ask(to: string, p: string, a: string, args: object | undefined, life: number): Promise<{ ok: boolean; code?: string } | null>; trust: { get(k: string): { enc: unknown } } };
    const hubId = (one.app!.cloud as unknown as { projects(): { own: Array<{ hubId: string }> } }).projects().own[0]!.hubId;
    const mac = { kid: two.kid, enc: inner(one).trust.get(two.kid).enc as never };
    const { jti } = await phone.client.command(mac, hubId, "cowork.check");
    await until(async () => (await readFile(path.join(two.data, "cloud", "commands.jsonl"), "utf8").catch(() => "")).includes(jti), STUCK);
    const line = (await readFile(path.join(two.data, "cloud", "commands.jsonl"), "utf8")).split("\n").find((l) => l.includes(jti))!;
    expect(JSON.parse(line)).toMatchObject({ ok: false, code: "refused" });
    expect(await inner(one).ask(two.kid, hubId, "cowork.check", { folder: "/" }, 20_000)).toMatchObject({ ok: false, code: "invalid" });

    // Its own rules leave it out.
    await writeFile(path.join(two.data, "cloud", "policy.json"), JSON.stringify({ allow: ["ping"] }));
    expect((await check(one)).others[0]).toEqual({ id: two.kid, name: "Mini", state: "refused" });
    await rm(path.join(two.data, "cloud", "policy.json"));
    // The project is not open there.
    await two.app!.manager.removeProject(two.key);
    expect((await check(one)).others[0]).toEqual({ id: two.kid, name: "Mini", state: "notOpen" });
    await two.app!.close();
    two.app = undefined;
    await until(async () => (await check(one)).others[0]!.state === "off", STUCK, 500);
  });
});
