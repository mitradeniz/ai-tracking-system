import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ProjectInfoState } from "@aitrack/core";
import { infoDoc } from "../src/cloud/info.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { ask } from "../src/project-info/github.ts";
import { Readiness } from "../src/ready.ts";
import { hasPython, startWay, type Way } from "./chats-way.ts";

/**
 * git and gh of a project whose chats have a macOS user of their own (docs/chats-user.md): asked as that user, and never
 * as the person. The person's own git and gh are traps here, which write down that they were started.
 */
process.env.AITRACK_NO_LOGIN_SHELL = "1";
const example = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../examples/landing-page.aitrack");
const realGit = execFileSync("/usr/bin/which", ["git"], { encoding: "utf8" }).trim();
const TOKEN = "0123456789abcdef0123456789abcdef";
const WAIT = 60_000;

let dir: string;
let code: string;
let bin: string;
let way: Way;
let app: RunningServer;
let key: string;

const script = async (at: string, body: string) => {
  await mkdir(path.dirname(at), { recursive: true });
  await writeFile(at, `#!/bin/sh\n${body}\n`);
  await chmod(at, 0o755);
};
const git = (cwd: string, ...args: string[]) => execFileSync(realGit, ["-C", cwd, "-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { stdio: "pipe", encoding: "utf8" });
const lines = (name: string) => (existsSync(path.join(dir, name)) ? readFileSync(path.join(dir, name), "utf8").split("\n").filter(Boolean) : []);
const call = async (method: string, at: string, body?: unknown) => {
  const res = await fetch(`${app.url}${at}`, { method, headers: { "x-aitrack-token": TOKEN, "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  return { status: res.status, json: (await res.json()) as any };
};
const own = (on: boolean) => call("POST", `/api/projects/${key}/chats-user`, { on });
const update = async (): Promise<ProjectInfoState> => {
  const at = `/api/projects/${key}/project-info`;
  await call("POST", `${at}/update`, {});
  for (;;) {
    const { json } = await call("GET", at);
    if (!json.updating) return json;
    await new Promise((r) => setTimeout(r, 30));
  }
};

describe.skipIf(!hasPython)("git and gh of a project whose chats have a user of their own", () => {
  beforeEach(async () => {
    dir = await realpath(await mkdtemp(path.join(tmpdir(), "cug-")));
    bin = path.join(dir, "bin");
    code = path.join(dir, "chats", "shop");
    await mkdir(code, { recursive: true });
    way = await startWay(dir);
    for (const name of ["git", "gh"]) await script(path.join(bin, name), `echo "${name} $*" >> "${dir}/person.log"; exit 1`);
    // What that user's gh answers with; it notes its variables too.
    await script(path.join(dir, "theirs/gh"), `echo "$PWD|$*|$GH_PROMPT_DISABLED|$(env | grep -c 'made-up\\|^GH_TOKEN=')" >> "${dir}/gh.log"
[ -f "${dir}/signed-out" ] && exit 4
case "$1 $2" in
  "repo view") echo '{"defaultBranchRef":{"name":"main"}}' ;;
  "run list") echo '[{"workflowName":"CI","status":"completed","conclusion":"success","createdAt":"2026-12-24T10:00:00Z"}]' ;;
esac`);
    const file = path.join(dir, "plan", "landing-page.aitrack");
    await mkdir(path.dirname(file));
    await copyFile(example, file);
    app = await startServer({ port: 0, dataDir: path.join(dir, "data"), projects: [file], watch: false, controlToken: TOKEN, ownCaller: async () => true, projectInfo: { path: async () => bin }, ready: { path: async () => bin } });
    app.runs.chatsUser = way.user(path.join(dir, "data"), { git: realGit, gh: path.join(dir, "theirs/gh") });
    key = app.manager.list()[0]!.key;
    const chat = app.manager.context(key).project.agents[0]!.id;
    expect((await call("POST", `/api/projects/${key}/runners/${chat}`, { runner: { provider: "codex", workdir: code } })).status).toBe(200);
    git(code, "init", "-q", "-b", "work");
    git(code, "remote", "add", "origin", "https://github.com/acme/shop.git");
  }, WAIT);
  afterEach(async () => {
    await app.close();
    way.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  it("are asked there, and give the branch and the results; the person's are left alone, and their keys stay", async () => {
    process.env.GH_TOKEN = "made-up";
    try {
      expect(await own(true)).toMatchObject({ status: 200, json: { chatsUser: true } });
      const { info } = await update();
      expect(info!.runs).toMatchObject({ repo: "github.com/acme/shop", chatsUser: true, branches: [{ name: "main", main: true }, { name: "work", current: true, results: [{ workflow: "CI", result: "success" }] }] });
      expect(info!.runs.problem).toBeUndefined();
    } finally {
      delete process.env.GH_TOKEN;
    }
    // Not in the project's folder, and with nothing of the person's.
    expect(lines("gh.log")).toHaveLength(3);
    for (const l of lines("gh.log")) expect(l).toMatch(/^\/\|.*\|1\|0$/);
    expect(lines("person.log")).toEqual([]);
    expect(way.went().filter((l) => l.includes(" -C "))).not.toHaveLength(0);
    // Nobody signed in there is said of that user, and nothing falls back.
    await writeFile(path.join(dir, "signed-out"), "");
    expect((await update()).info!.runs).toMatchObject({ problem: "signedOut", chatsUser: true, branches: [{ name: "main" }, { name: "work" }] });
    expect(lines("person.log")).toEqual([]);
  }, WAIT);

  it("are not asked at all while the way is missing, and why is said", async () => {
    await own(true);
    const good = (await update()).info!;
    await way.breaks();
    const { info } = await update();
    expect(info!.runs).toMatchObject({ problem: "failed", chatsUser: true, why: expect.stringContaining("does not answer"), at: good.runs.at, branches: good.runs.branches });
    await way.breaks(true);
    expect((await update()).info!.runs.why).toContain("not set up");
    expect(lines("person.log")).toEqual([]);
    // The phone gets the word it knows, and nothing of this computer's folders.
    expect(infoDoc(info!).runs).toEqual({ problem: "failed", at: good.runs.at, branches: expect.any(Array) });
  }, WAIT);

  it("refuse a repository that belongs to the person, and say so", async () => {
    await own(true);
    const user = app.runs.chatsUser;
    user.refuses = (at) => `The repository in ${at} belongs to you, not to the chats' own macOS user: made up`;
    expect((await update()).info!.runs).toMatchObject({ problem: "failed", why: expect.stringContaining(`The repository in ${code} belongs to you`), branches: [] });
    expect(lines("gh.log")).toEqual([]);
  }, WAIT);

  it("are the person's own as before while it is off", async () => {
    const before = way.went().length;
    await update();
    expect(way.went()).toHaveLength(before);
    // The code folder is the plan's here, which is no repository: the person's git is asked in the other look.
    await new Readiness(app.manager, (k) => app.runs.store.project(k).chats, path.join(dir, "data"), { path: async () => bin, chatsUser: (k) => app.runs.ownUser(k) }).look(key);
    expect(lines("person.log").length).toBeGreaterThan(0);
    expect(way.went()).toHaveLength(before);
  }, WAIT);

  it("say as that user whether the computer is ready, and as nobody else when they cannot", async () => {
    await own(true);
    const look = () => new Readiness(app.manager, (k) => app.runs.store.project(k).chats, path.join(dir, "data"), { path: async () => bin, chatsUser: (k) => app.runs.ownUser(k) }).look(key);
    // An address that nothing answers at, with a key in it: it is not among the arguments anybody can read.
    git(code, "remote", "set-url", "origin", "http://me:made-up-key@127.0.0.1:9/acme/shop.git");
    const before = new Set(await readdir(tmpdir()));
    const said = await look();
    expect(said.folders).toEqual([{ mark: expect.any(String) }]);
    expect(said.push).toBe("unknown");
    expect(way.went().some((l) => l.includes("push --dry-run"))).toBe(true);
    expect(way.went().join("\n")).not.toContain("made-up-key");
    // What it tried with is gone again.
    const made = way.went().flatMap((l) => / \/bin\/rm -rf -- (.+)$/.exec(l)?.[1] ?? []);
    expect(made).toHaveLength(1);
    expect(path.isAbsolute(made[0]!) && !existsSync(made[0]!) && !before.has(path.basename(made[0]!))).toBe(true);
    await way.breaks();
    expect(await look()).toMatchObject({ folders: [{ lacks: "unknown" }], push: "unknown", chats: [{ signIn: "unknown" }] });
    expect(lines("person.log")).toEqual([]);
  }, WAIT);

  it("make a missing code folder there, or nobody does", async () => {
    await own(true);
    const { filePath, project } = app.manager.context(key);
    const at = path.join(dir, "chats", "new", "shop");
    project.settings.repoPath = path.relative(path.dirname(filePath), at);
    expect(await call("POST", `/api/projects/${key}/code-folder`, {})).toMatchObject({ status: 200, json: { path: at, created: true, git: true } });
    expect(existsSync(path.join(at, ".git"))).toBe(true);
    expect(way.went().filter((l) => /mkdir -p -- |init -q$/.test(l))).toHaveLength(2);
    project.settings.repoPath = path.relative(path.dirname(filePath), `${at}-2`);
    await way.breaks();
    expect(await call("POST", `/api/projects/${key}/code-folder`, {})).toMatchObject({ status: 409, json: { error: expect.stringContaining("does not answer") } });
    expect(existsSync(`${at}-2`)).toBe(false);
  }, WAIT);

  it("get their variables as they are, and none of them runs", async () => {
    const chats = way.user(path.join(dir, "data"));
    const as = { chats, look: await chats.look(["env"], []) };
    const value = `a b"'$(touch ${dir}/ran)\`touch ${dir}/ran\`=\\n;`;
    const said = await ask("/usr/bin/env", [], code, { path: "", away: "/", signal: AbortSignal.timeout(10_000), as }, { GIT_ONE: value, GIT_TWO: "first\nsecond" });
    expect(said.out.split("\n")).toEqual(expect.arrayContaining([`GIT_ONE=${value}`, "GIT_TWO=first"]));
    expect(existsSync(path.join(dir, "ran"))).toBe(false);
    expect(await ask("/bin/sh", ["-c", "exit 7"], "/", { path: "", away: "/", signal: AbortSignal.timeout(10_000), as })).toMatchObject({ ok: false, code: 7 });
  }, WAIT);
});
