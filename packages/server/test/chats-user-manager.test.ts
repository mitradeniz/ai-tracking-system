import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, type RunningServer } from "../src/index.ts";
import { ManagerUser } from "../src/runners/manager-user.ts";
import { hasPython, startWay, type Way } from "./chats-way.ts";

/**
 * The manager and the short jobs of a project whose chats have a macOS user of their own (docs/chats-user.md): they start
 * as another one, are given no more than they need, and none of them starts as the person or as the chats when that cannot
 * be. All users are this one here; that they are kept apart is tried with real ones (scripts/trial/chats-user).
 */
process.env.AITRACK_NO_LOGIN_SHELL = "1";
const example = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../examples/landing-page.aitrack");
const TOKEN = "0123456789abcdef0123456789abcdef";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("made up")]);
const WAIT = 60_000;

let dir: string;
let data: string;
let code: string;
let seen: string;
let way: Way;
let app: RunningServer;
let key: string;
let chat: string;
let task: string;

interface Start {
  pid: number;
  parent: number;
  cwd: string;
  args: string[];
  stdin: string;
  env: Record<string, string>;
  given: Record<string, { mode: string; text: string }> | null;
}
const starts = (): Start[] => (existsSync(seen) ? readFileSync(seen, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

/** Claude Code's stand-in: writes down how it was started and what lies in the folder it was given, and answers at once, or never when "slow" is there. */
const CLAUDE = () => `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path");
if (process.argv.includes("--help")) { console.log("  --include-partial-messages  x"); process.exit(0); }
let stdin = "";
process.stdin.on("data", (c) => (stdin += c)).on("end", () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(AITRACK_|GH_|ANTHROPIC_|BASH_)/.test(k)));
  const at = /YOUR USER: .*? person\\. (\\/.+?) has copies/s.exec(stdin)?.[1];
  const mode = (p) => (fs.statSync(p).mode & 0o777).toString(8);
  const given = at ? Object.fromEntries([".", ...fs.readdirSync(at)].map((n) => [n, { mode: mode(path.join(at, n)), text: n === "." ? at : fs.readFileSync(path.join(at, n), "latin1") }])) : null;
  fs.appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ pid: process.pid, parent: process.ppid, cwd: process.cwd(), args: process.argv.slice(2), stdin, env, given }) + "\\n");
  console.log(JSON.stringify({ type: "system", subtype: "init", session_id: "s", model: "m" }));
  if (fs.existsSync(${JSON.stringify(path.join(dir, "slow"))})) return setInterval(() => undefined, 1000);
  console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: '\`\`\`json\\n{"actions":[],"summary":"looked","reply":"all well"}\\n\`\`\`' }));
});
`;
/** A chat that says something and works on. */
const CODEX = `#!${process.execPath}
if (process.argv.includes("--help")) process.exit(0);
console.log(JSON.stringify({ type: "thread.started", thread_id: "conv-1" }));
console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "words of the chat" } }));
setInterval(() => undefined, 1000);
`;

const call = async (method: string, at: string, body?: unknown) => {
  const bytes = Buffer.isBuffer(body);
  const res = await fetch(`${app.url}${at}`, { method, headers: { "x-aitrack-token": TOKEN, "content-type": bytes ? "image/png" : "application/json" }, ...(body !== undefined && { body: bytes ? new Uint8Array(body) : JSON.stringify(body) }) });
  return { status: res.status, json: (await res.json()) as any };
};
const project = (at: string, body?: unknown) => call("POST", `/api/projects/${key}/${at}`, body ?? {});
const until = async (what: () => Promise<boolean> | boolean, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 40))) if (await what()) return;
  throw new Error(`Timed out: ${what}`);
};
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
/** The person writes to the manager; its look, once it is over. */
const say = async (text: string, images: string[] = []) => {
  const n = app.supervisor.state(key).log.length;
  expect((await project("manager/message", { text, images })).status).toBe(202);
  await until(() => app.supervisor.state(key).log.length > n && app.supervisor.state(key).log[0]!.state !== "running");
  return app.supervisor.state(key).log[0]!;
};
const job = async (r: { status: number; json: any }) => {
  expect(r, JSON.stringify(r.json)).toMatchObject({ status: 201 });
  let now: any;
  await until(async () => (now = (await call("GET", `/api/authoring/generate/${r.json.id}`)).json).state !== "running");
  return now;
};

describe.skipIf(!hasPython)("the manager and the short jobs of a project whose chats have a user of their own", () => {
  let claude: string;
  const wizard = (cwd: string) => call("POST", "/api/authoring/generate", { provider: "claude", binary: claude, cwd, input: { name: "Shop", plan: "a shop", chats: [], canReadRepository: true, language: "en" } });

  beforeEach(async () => {
    dir = await realpath(await mkdtemp(path.join(tmpdir(), "cum-")));
    data = path.join(dir, "data");
    code = path.join(dir, "chats", "shop");
    seen = path.join(dir, "seen");
    claude = path.join(dir, "claude");
    await mkdir(code, { recursive: true });
    await writeFile(claude, CLAUDE(), { mode: 0o755 });
    await writeFile(path.join(dir, "codex"), CODEX, { mode: 0o755 });
    way = await startWay(dir);
    const file = path.join(dir, "plan", "landing-page.aitrack");
    await mkdir(path.dirname(file));
    await copyFile(example, file);
    app = await startServer({ port: 0, dataDir: data, projects: [file], watch: false, controlToken: TOKEN, ownCaller: async () => true, managerProviders: async () => [], managerRetryMs: [WAIT] });
    way.use(app.runs, data);
    key = app.manager.list()[0]!.key;
    const ready = app.manager.context(key).board.tasks.find((t) => t.status === "ready")!;
    [task, chat] = [ready.task.id, ready.task.agent];
    await project(`runners/${chat}`, { runner: { provider: "codex", binary: path.join(dir, "codex"), workdir: code } });
    // Not enabled: it looks only when the person writes to it.
    await project("manager", { enabled: false, provider: "claude", binary: claude, fullAuthority: true });
  }, WAIT);
  afterEach(async () => {
    await app.close();
    way.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const own = (on: boolean) => project("chats-user", { on });

  it("the manager starts as that user, with copies of what it needs and nothing of the person's folder", async () => {
    Object.assign(process.env, { GH_TOKEN: "made-up", AITRACK_CHAT_TOKEN: "made-up" });
    try {
      expect(await own(true)).toMatchObject({ status: 200, json: { chatsUser: true } });
      expect((await project(`tasks/${task}/run`)).status).toBeLessThan(300);
      await until(() => app.runs.health(key)[0]?.last.join().includes("words of the chat") === true);
      await until(() => readFileSync(app.runs.health(key)[0]!.log!, "utf8").includes("words of the chat"));
      const image = (await call("POST", `/api/projects/${key}/manager/images`, PNG)).json.id as string;
      expect(await say("look at this", [image])).toMatchObject({ state: "done", reply: "all well" });
      const [start] = starts();
      expect(start!.parent).not.toBe(process.pid);
      // Neither the key of the app nor of a chat, nor the person's; the time its commands have goes along.
      expect(start!.env).toEqual({ BASH_DEFAULT_TIMEOUT_MS: "120000", BASH_MAX_TIMEOUT_MS: "600000" });
      expect(start!.args).toContain("--include-partial-messages");
      // Nothing it is told or started with names the data folder.
      expect(start!.stdin + start!.args.join("\n")).not.toContain(data);
      const { ".": folder, ...files } = start!.given!;
      expect(folder!.text.startsWith(path.join(way.place, "for-manager") + path.sep)).toBe(true);
      const log = Object.keys(files).find((n) => n.endsWith(".log"))!;
      expect(Object.keys(files).sort()).toEqual([image, log, "plan.aitrack"].sort());
      expect(files[log]!.text).toContain("words of the chat");
      expect(start!.stdin).toContain(`log: ${path.join(folder!.text, log)}`);
      expect(start!.stdin).toContain(path.join(folder!.text, image));
      expect(Buffer.from(files[image]!.text, "latin1").equals(PNG)).toBe(true);
      expect(JSON.parse(files["plan.aitrack"]!.text).tasks.length).toBeGreaterThan(0);
      // To read, not to write.
      expect([folder!.mode, ...Object.values(files).map((f) => f.mode)]).toEqual(["750", "640", "640", "640"]);
      const dirs = start!.args.flatMap((a, i) => (a === "--add-dir" ? [start!.args[i + 1]!] : [])).concat(start!.args);
      expect(dirs).toContain(folder!.text);
      // Gone once the look is over.
      expect(existsSync(folder!.text)).toBe(false);
    } finally {
      delete process.env.GH_TOKEN;
      delete process.env.AITRACK_CHAT_TOKEN;
    }
  }, WAIT);

  it("the manager starts not at all while the way is missing, and why is shown; off again, it starts as the person", async () => {
    await own(true);
    await way.manager.breaks();
    const look = await say("look");
    expect(look).toMatchObject({ state: "failed", error: expect.stringMatching(/^The manager's own macOS user does not answer/) });
    expect(starts()).toHaveLength(0);
    // Nothing of the look lies about.
    expect(existsSync(app.runs.managerUser.given(key))).toBe(false);
    await way.manager.breaks(true);
    expect((await say("look once more")).error).toMatch(/^The manager's own macOS user is not set up/);
    expect(starts()).toHaveLength(0);
    // The chats' user is there all the while, and nothing of the manager's went to it.
    expect((await app.runs.chatsUser.look([], [code])).folders[code]).toBe("write");
    expect(way.went().join("\n")).not.toContain(claude);
    await own(false);
    expect((await say("and now")).state).toBe("done");
    expect(starts().map((s) => s.parent)).toEqual([process.pid]);
  }, WAIT);

  it("changes nothing while it is off", async () => {
    const image = (await call("POST", `/api/projects/${key}/manager/images`, PNG)).json.id as string;
    expect((await say("look", [image])).state).toBe("done");
    expect((await job(await wizard(code))).state).toBe("done");
    const [look, plan] = starts();
    expect([look!.parent, plan!.parent]).toEqual([process.pid, process.pid]);
    expect(look!.stdin).not.toContain("YOUR USER:");
    expect(look!.stdin).toContain(path.join(data, "manager", "images", key, image));
    expect(look!.args.join("\n")).toContain(path.join(data, "runs"));
    expect(look!.cwd).toBe(path.join(dir, "plan"));
    expect([...way.went(), ...way.manager.went()]).toEqual([]);
  }, WAIT);

  it("the person stops a look there", async () => {
    await writeFile(path.join(dir, "slow"), "");
    await own(true);
    await project("manager/message", { text: "look" });
    await until(() => starts().length === 1);
    const [start] = starts();
    expect(alive(start!.pid)).toBe(true);
    expect((await project("manager/stop")).status).toBe(202);
    await until(() => app.supervisor.state(key).log[0]!.state === "stopped");
    await until(() => !alive(start!.pid));
    expect(existsSync(app.runs.managerUser.given(key))).toBe(false);
  }, WAIT);

  it("short jobs start as that user, or not at all", async () => {
    const report = { project: app.manager.context(key).project.project.id, task, agent: chat, status: "review", summary: "s", followUps: [{ title: "Later", detail: "d" }] };
    expect((await call("POST", "/api/report", report)).status).toBe(201);
    await own(true);
    const jobs = () => [project("cowork/suggest", { provider: "claude", binary: claude }), project("proposals/integrate", { provider: "claude", binary: claude }), wizard(code), wizard(path.dirname(code))];
    for (const r of await Promise.all(jobs())) expect((await job(r)).state).toBe("done");
    expect(starts()).toHaveLength(4);
    for (const s of starts()) expect(s.parent).not.toBe(process.pid);
    // Whoever plans a project in another folder does it as before.
    expect((await job(await wizard(path.join(dir, "plan")))).state).toBe("done");
    expect(starts()[4]!.parent).toBe(process.pid);
    expect(await project("cowork/suggest", { provider: "deepseek", binary: claude })).toMatchObject({ status: 400, json: { error: expect.stringMatching(/^DeepSeek Harness cannot run as the manager's own/) } });
    expect(await project("cowork/suggest", { provider: "claude", binary: "/no/such" })).toMatchObject({ status: 400, json: { error: expect.stringContaining("was not found for the manager's own macOS user") } });
    for (const s of starts().slice(0, 4)) {
      // Not in a folder a chat can write in, whose settings would count; it is told where to look.
      expect(s.cwd.startsWith(path.join(way.place, "for-manager") + path.sep)).toBe(true);
      expect(s.args.join(" ")).toContain("--setting-sources user");
      expect(s.stdin).toMatch(/^You are started in an empty folder\. .* is \//);
    }
    expect(way.went().join("\n")).not.toContain(claude);
    await way.manager.breaks();
    for (const r of await Promise.all(jobs())) expect(r).toMatchObject({ status: 409, json: { error: expect.stringContaining("does not answer") } });
    expect(starts()).toHaveLength(5);
  }, WAIT);

  it("works in a folder that user can open, when the plan's is closed to it", async () => {
    await own(true);
    const user = app.runs.managerUser;
    const look = user.look.bind(user);
    user.look = async (programs, folders) => {
      const said = await look(programs, folders);
      for (const f of folders) if (f.startsWith(path.join(dir, "plan"))) said.folders[f] = null;
      return said;
    };
    expect((await say("look")).state).toBe("done");
    expect(starts()[0]!.cwd).toBe(await user.desk());
    expect(starts()[0]!.stdin).toContain(`is ${user.given(key)}: read there`);
    expect(starts()[0]!.args).not.toContain(path.join(dir, "plan"));
  }, WAIT);

  it("is given no file a chat could have put a link in the place of, and an ended app leaves none", async () => {
    const user = app.runs.managerUser;
    await writeFile(path.join(dir, "secret"), "made up");
    const { filePath } = app.manager.context(key);
    await rm(filePath);
    await symlink(path.join(dir, "secret"), filePath);
    await own(true);
    await say("look");
    expect(starts()[0]!.given!["plan.aitrack"]!.text).not.toContain("made up");
    await user.give(key, [{ name: "../../out", text: "x" }, { name: "none", from: path.join(dir, "nothing") }]);
    expect(await readFile(path.join(user.given(key), "out"), "utf8")).toBe("x");
    await user.takeBack();
    expect(existsSync(user.given(key))).toBe(false);
  }, WAIT);

  it("gets the chats' commits in a repository of its own, and nothing else of theirs", async () => {
    const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
    const git = (at: string, ...args: string[]) => {
      const r = spawnSync("git", ["-C", at, "-c", "user.name=a", "-c", "user.email=a@example.com", ...args], { encoding: "utf8", env });
      expect(r.status, r.stderr).toBe(0);
      return r.stdout.trim();
    };
    const commit = async (text: string) => {
      await writeFile(path.join(code, "file"), text);
      git(code, "add", "file");
      git(code, "commit", "-q", "-m", text);
      return git(code, "rev-parse", "HEAD");
    };
    git(code, "init", "-q", "-b", "main");
    const user = app.runs.managerUser;
    const look = user.look.bind(user);
    user.look = async (programs, folders) => ({ ...(await look(programs, folders)), home: path.join(dir, "home") });
    const carry = (...folders: string[]) => user.histories(key, app.runs.chatsUser, folders);
    expect(await carry(code, dir)).toEqual({ has: [], lacks: [{ dir: code, why: "it has no commit yet" }, { dir, why: expect.stringContaining("not in a git repository") }] });

    const one = await commit("one");
    // An address of two lines does not pass for something else either.
    git(code, "config", "remote.origin.url", "https://someone:made-up@github.com/acme/shop.git\n/elsewhere");
    git(code, "config", "core.fsmonitor", path.join(dir, "planted"));
    await writeFile(path.join(code, ".git/hooks/reference-transaction"), "#!/bin/sh\n", { mode: 0o755 });
    git(code, "branch", "a");
    const tree = path.join(dir, "chats", "tree");
    git(code, "worktree", "add", "-q", "--detach", tree);
    const first = await carry(code, tree);
    expect(first).toMatchObject({ lacks: [], has: [{ repo: "github.com/acme/shop", folders: [{ dir: code, branch: "main", commit: one }, { dir: tree, commit: one }] }] });
    const { at } = first.has[0]!;
    expect(at.startsWith(path.join(dir, "home", "Repositories", key) + path.sep)).toBe(true);
    expect(git(at, "log", "--format=%s")).toBe("one");
    // Neither their settings nor their hooks; of the address no key.
    expect(readFileSync(path.join(at, "config"), "utf8")).not.toMatch(/made-up|fsmonitor|remote/);
    expect(JSON.stringify(first)).not.toContain("made-up");
    expect(existsSync(path.join(at, "hooks/reference-transaction"))).toBe(false);

    // Later only what is new; a branch that went goes, and one takes its place.
    git(code, "branch", "-D", "a");
    git(code, "checkout", "-q", "-b", "a/b");
    const two = await commit("two");
    const before = way.went().filter((l) => l.includes("pack-objects")).length;
    expect((await carry(code)).has).toEqual([{ at, repo: "github.com/acme/shop", folders: [{ dir: code, branch: "a/b", commit: two }] }]);
    expect(git(at, "for-each-ref", "--format=%(refname) %(objectname)").split("\n")).toEqual([`refs/heads/a/b ${two}`, `refs/heads/main ${one}`]);
    expect(git(at, "diff", "main...a/b")).toContain("+two");
    expect(way.went().filter((l) => l.includes("pack-objects"))).toHaveLength(before + 1);
    await carry(code);
    expect(way.went().filter((l) => l.includes("pack-objects"))).toHaveLength(before + 1);

    // The manager is told where they are, and may read there.
    await own(true);
    expect((await say("look")).state).toBe("done");
    const [start] = starts();
    expect(start!.stdin).toContain(`- ${at} (for gh: -R github.com/acme/shop): ${code} is on a/b (${two.slice(0, 12)})`);
    expect(start!.args).toContain(at);
    // Only these, only there, and none that writes a file.
    const allowed = start!.args.filter((a) => /^Bash\((?:cd|git)/.test(a));
    expect(allowed).toEqual(["log", "diff", "show"].map((c) => `Bash(git -C ${at} ${c}:*)`));
    expect(start!.args[start!.args.indexOf("--disallowedTools") + 4]).toBe("Bash(*--output*)");
    // Without git for the chats' user it looks all the same, and knows what it lacks.
    const chats = app.runs.chatsUser;
    const theirs = chats.look.bind(chats);
    chats.look = async (programs, folders) => ({ ...(await theirs(programs, folders)), programs: {} });
    expect((await say("again")).state).toBe("done");
    expect(starts()[1]!.stdin).toContain(`Without their history, so say what you could not check: ${code} (git was not found for the chats' own macOS user)`);
  }, WAIT);

  it("is not the chats' user under another name", async () => {
    await own(true);
    app.runs.managerUser = new ManagerUser(data, way.place, -1);
    expect((await say("look")).error).toMatch(/^The manager's own macOS user is not one of its own/);
    expect(starts()).toHaveLength(0);
  }, WAIT);
});
