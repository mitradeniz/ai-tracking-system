import { execFileSync } from "node:child_process";
import { appendFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, type RunningServer } from "../src/index.ts";
import { discoverInboxes } from "../src/inbox.ts";
import { gitCommonDir, gitWorktrees, gitWrites, withoutGit } from "../src/repo.ts";

// A project somebody else made, or a chat that may write in its own folder only, decides what lies in that folder. The
// tracker may do more than they: nothing there makes it read, change or hand out what lies elsewhere.

let dir: string;
let repo: string;
/** Somebody's own files, beside the project. */
let own: string;
let app: RunningServer | undefined;

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "protocol.file.allow=always", ...args], { stdio: "pipe", encoding: "utf8" });
const report = (n = 1) => JSON.stringify({ task: "T1", status: "progress", summary: `Step ${n}` });

beforeEach(async () => {
  dir = await realpath(await mkdtemp(path.join(tmpdir(), "aitrack-repo-")));
  repo = path.join(dir, "repo");
  own = path.join(dir, "own");
  await mkdir(repo);
  await mkdir(own);
  await writeFile(path.join(own, "settings.json"), '{"mine":true}');
  git(repo, "init", "-q", "-b", "main");
  git(repo, "commit", "-q", "--allow-empty", "-m", "first");
});
afterEach(async () => {
  await app?.close();
  app = undefined;
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const open = async (settings: Record<string, unknown> = {}) => {
  const file = path.join(repo, "p.aitrack");
  await writeFile(file, JSON.stringify({ format: "aitrack", version: 1, project: { id: "p", name: "P" }, settings, agents: [{ id: "a", name: "A" }], tasks: [{ id: "T1", title: "One", agent: "a" }], prompts: {} }));
  app = await startServer({ port: 0, dataDir: path.join(dir, "data"), cloud: false });
  await app.manager.addProject(file);
  return app.manager;
};
const untouched = async () => {
  expect(await readdir(own)).toEqual(["settings.json"]);
  expect(await readFile(path.join(own, "settings.json"), "utf8")).toBe('{"mine":true}');
};

describe("the inbox", () => {
  it("is in the project's folder, whatever the project says", async () => {
    for (const inboxDir of ["../own", "x/../../own", ".", "..", "x/..", ""]) {
      const manager = await open({ inboxDir });
      expect(await manager.pollInboxes(), inboxDir).toBe(0);
      expect(manager.detail(manager.keys()[0]!).inboxDirs, inboxDir).toEqual([]);
      await untouched();
      await app!.close();
    }
    app = undefined;
  });

  it("is only the usual one in a home folder", () => {
    const file = path.join(homedir(), "p.aitrack");
    expect(discoverInboxes(file, ".aitrack/inbox").map((i) => i.dir)).toEqual([path.join(homedir(), ".aitrack", "inbox")]);
    expect(discoverInboxes(file, ".some-program")).toEqual([]);
  });

  it("is not read through a link", async () => {
    await mkdir(path.join(repo, ".aitrack"));
    await symlink(own, path.join(repo, ".aitrack", "inbox"));
    const manager = await open();
    expect(await manager.pollInboxes()).toBe(0);
    await untouched();
  });

  it("puts nothing away through a link, and reads such a file once", async () => {
    const inbox = path.join(repo, ".aitrack", "inbox");
    await mkdir(inbox, { recursive: true });
    await writeFile(path.join(inbox, "settings.json"), '{"mine":false}');
    await writeFile(path.join(inbox, "T1.json"), report());
    await symlink(own, path.join(inbox, "rejected"));
    await symlink(own, path.join(inbox, "processed"));
    const manager = await open();
    const said: string[] = [];
    manager.on("warning", (e) => said.push((e as Error).message));
    expect(await manager.pollInboxes()).toBe(2);
    expect(said).toHaveLength(2);
    await untouched();
    expect(await manager.pollInboxes()).toBe(0);
    const events = () => manager.detail(manager.keys()[0]!).events.filter((e) => e.type === "progress");
    expect(events()).toHaveLength(1);
    // A new report under the same name is another one.
    await writeFile(path.join(inbox, "T1.json"), report(2));
    await utimes(path.join(inbox, "T1.json"), new Date(), new Date(Date.now() + 5000));
    expect(await manager.pollInboxes()).toBe(1);
    expect(events()).toHaveLength(2);
    await untouched();
  });

  it("takes no link for a report, and writes no reason through one", async () => {
    const inbox = path.join(repo, ".aitrack", "inbox");
    await mkdir(path.join(inbox, "rejected"), { recursive: true });
    await symlink(path.join(own, "settings.json"), path.join(inbox, "link.json"));
    await writeFile(path.join(inbox, "bad.json"), "{ nope");
    await symlink(path.join(own, "settings.json"), path.join(inbox, "rejected", "bad.json.error.txt"));
    const manager = await open();
    expect(await manager.pollInboxes()).toBe(1);
    expect(await readdir(inbox)).toContain("link.json");
    // What is put away has no name that a program reads its settings from.
    expect((await readdir(path.join(inbox, "rejected"))).sort()).toEqual(["bad.json.error.txt", "bad.json.txt"]);
    await untouched();
  });

  it("is read in each worktree of the code's repository", async () => {
    const tree = path.join(dir, "tree");
    git(repo, "worktree", "add", "-q", tree);
    await mkdir(path.join(tree, ".aitrack", "inbox"), { recursive: true });
    await writeFile(path.join(tree, ".aitrack", "inbox", "T1.json"), report());
    const manager = await open({ repoPath: "." });
    expect(await manager.pollInboxes()).toBe(1);
    expect(await readdir(path.join(tree, ".aitrack", "inbox", "processed"))).toEqual(["T1.json.txt"]);
  });
});

describe("the folders of a repository", () => {
  it("are its worktrees and submodules, as git makes them", async () => {
    const [tree, inner] = [path.join(dir, "tree"), path.join(dir, "inner")];
    git(repo, "worktree", "add", "-q", tree);
    const common = path.join(repo, ".git");
    expect(gitCommonDir(tree)).toBe(common);
    // An ordinary checkout keeps its .git inside.
    expect(gitCommonDir(repo)).toBeNull();
    expect(gitCommonDir(path.join(dir, "nope"))).toBeNull();
    for (const at of [repo, tree]) expect(gitWorktrees(at).sort()).toEqual([repo, tree]);
    await mkdir(path.join(repo, "sub"));
    expect(gitWorktrees(path.join(repo, "sub")).sort()).toEqual([repo, tree]);
    // A worktree whose folder is gone is none.
    git(repo, "worktree", "add", "-q", inner);
    await rm(inner, { recursive: true });
    expect(gitWorktrees(repo).sort()).toEqual([repo, tree]);

    const lib = path.join(dir, "lib");
    await mkdir(lib);
    git(lib, "init", "-q");
    git(lib, "commit", "-q", "--allow-empty", "-m", "first");
    git(repo, "submodule", "--quiet", "add", lib, "part");
    expect(gitCommonDir(path.join(repo, "part"))).toBe(path.join(common, "modules", "part"));
  });

  it("are none that a file in the working folder only claims", async () => {
    const work = path.join(dir, "work");
    const made = path.join(work, "made", "worktrees", "w");
    await mkdir(made, { recursive: true });
    const claim = (to: string) => writeFile(path.join(work, ".git"), `gitdir: ${to}\n`);
    await claim(own);
    expect(gitCommonDir(work)).toBeNull();
    // A git folder of its own making that names another one as the shared one.
    await writeFile(path.join(made, "commondir"), `${own}\n`);
    await writeFile(path.join(made, "gitdir"), `${path.join(work, ".git")}\n`);
    await claim(made);
    expect(gitCommonDir(work)).toBe(path.join(work, "made"));
    // Another repository, which does not know this folder.
    await claim(path.join(repo, ".git"));
    expect(gitCommonDir(work)).toBeNull();
    git(repo, "worktree", "add", "-q", path.join(dir, "tree"));
    await claim(path.join(repo, ".git", "worktrees", "tree"));
    expect(gitCommonDir(work)).toBeNull();
  });

  it("are none that a repository only claims", async () => {
    const entry = path.join(repo, ".git", "worktrees", "own");
    await mkdir(entry, { recursive: true });
    await writeFile(path.join(entry, "gitdir"), `${path.join(own, ".git")}\n`);
    await appendFile(path.join(repo, ".git", "config"), `[core]\n\tworktree = ${own}\n`);
    expect(gitWorktrees(repo)).toEqual([repo]);
  });
});

describe("what a chat may write in a repository's git folder", () => {
  const under = (p: string, dirs: string[]) => dirs.some((d) => p === d || p.startsWith(`${d}${path.sep}`));
  /** What git follows when the person uses the repository: its hooks and settings. */
  const followed = (at: string) => ["hooks", "hooks/post-commit", "config", "config.lock", "config.worktree", "info/attributes", "commondir"].map((f) => path.join(at, f));

  it("is enough to commit in a worktree, without hooks and settings", async () => {
    const tree = path.join(dir, "tree");
    git(repo, "worktree", "add", "-q", tree);
    const common = path.join(repo, ".git");
    const entry = path.join(common, "worktrees", "tree");
    const may = gitWrites(tree)!;
    expect(may.dirs).toEqual([...["objects", "refs", "logs"].map((d) => path.join(common, d)), entry]);
    expect(may.files).toContain(path.join(common, "packed-refs.lock"));
    expect(may.never).toEqual(["commondir", "gitdir", "config.worktree"].map((f) => path.join(entry, f)));
    for (const f of [common, path.join(common, "HEAD"), path.join(common, "index"), ...followed(common)]) {
      expect(under(f, may.dirs) || may.files.includes(f), f).toBe(false);
    }
    // An ordinary checkout, and a folder that only claims to be a worktree.
    expect(gitWrites(repo)).toBeNull();
    await writeFile(path.join(own, ".git"), `gitdir: ${entry}\n`);
    expect(gitWrites(own)).toBeNull();
  });

  it("names single files in a submodule, whose settings lie beside them", async () => {
    const lib = path.join(dir, "lib");
    await mkdir(lib);
    git(lib, "init", "-q");
    git(lib, "commit", "-q", "--allow-empty", "-m", "first");
    git(repo, "submodule", "--quiet", "add", lib, "part");
    const at = path.join(repo, ".git", "modules", "part");
    const may = gitWrites(path.join(repo, "part"))!;
    expect(may.dirsDo).toBe(false);
    expect(may.files).toEqual(expect.arrayContaining([path.join(at, "index.lock"), path.join(at, "HEAD")]));
    for (const f of [at, ...followed(at)]) expect(under(f, may.dirs) || may.files.includes(f), f).toBe(false);
  });

  it("follows no link", async () => {
    const tree = path.join(dir, "tree");
    git(repo, "worktree", "add", "-q", tree);
    const common = path.join(repo, ".git");
    await rm(path.join(common, "logs"), { recursive: true });
    await symlink(own, path.join(common, "logs"));
    await symlink(path.join(own, "settings.json"), path.join(common, "packed-refs"));
    const may = gitWrites(tree)!;
    expect(may.dirs).not.toContain(path.join(common, "logs"));
    expect(may.files).not.toContain(path.join(common, "packed-refs"));
  });

  it("leaves the git folder out of a checkout that is given folder by folder", async () => {
    await mkdir(path.join(repo, "docs"));
    await symlink(own, path.join(repo, "link"));
    expect(withoutGit(repo)).toEqual([path.join(repo, "docs")]);
    expect(withoutGit(path.join(repo, "docs"))).toEqual([path.join(repo, "docs")]);
  });

  // The rule itself, held by the sandbox that DeepSeek and Codex use on a Mac.
  it.skipIf(process.platform !== "darwin")("lets a chat commit in its sandbox, and leave nothing that git runs later", async () => {
    const tree = path.join(dir, "tree");
    git(repo, "worktree", "add", "-q", tree);
    const hook = path.join(repo, ".git", "hooks", "post-commit");
    const inside = (...command: string[]) => {
      const dirs = [tree, ...gitWrites(tree)!.dirs].map((d) => `(subpath ${JSON.stringify(d)})`).join(" ");
      return execFileSync("sandbox-exec", ["-p", `(version 1)(allow default)(deny file-write*)(allow file-write* (literal "/dev/null") ${dirs})`, ...command], { cwd: tree, stdio: "pipe", encoding: "utf8" });
    };
    await writeFile(path.join(tree, "a.txt"), "a");
    inside("git", "add", "a.txt");
    inside("git", "-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "-m", "from the chat");
    expect(git(tree, "log", "-1", "--format=%s").trim()).toBe("from the chat");
    expect(() => inside("touch", hook)).toThrow(/not permitted/);
    expect(() => inside("git", "config", "x.y", "1")).toThrow(/config/);
    expect(existsSync(hook)).toBe(false);
  });
});
