import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, type RunningServer } from "../src/index.ts";
import { LookRepos } from "../src/runners/look-repos.ts";
import { NOT_GIT } from "../src/runners/supervisor.ts";

/** Where a manager that runs as the person asks git about the chats' folders: it sees their work, and starts nothing a chat named in the repository's settings. */
process.env.AITRACK_NO_LOGIN_SHELL = "1";
const example = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../examples/landing-page.aitrack");
const TOKEN = "0123456789abcdef0123456789abcdef";
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@example.com", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@example.com" };

let dir: string;
let repo: string;
let tree: string;

const run = (at: string, ...args: string[]) => spawnSync("git", ["-C", at, "-c", "protocol.file.allow=always", ...args], { encoding: "utf8", env });
const git = (at: string, ...args: string[]) => {
  const r = run(at, ...args);
  expect(r.status, `${args.join(" ")}: ${r.stderr}`).toBe(0);
  return r.stdout.trimEnd();
};
/** Which of the planted programs ran since the last time. */
const ran = async () => {
  const at = path.join(dir, "ran");
  const names = existsSync(at) ? [...new Set(readFileSync(at, "utf8").split("\n").filter(Boolean))].sort() : [];
  await rm(at, { force: true });
  return names;
};

describe.skipIf(process.platform === "win32")("the git folders the manager looks through", () => {
  beforeEach(async () => {
    dir = await realpath(await mkdtemp(path.join(tmpdir(), "look-")));
    repo = path.join(dir, "shop");
    tree = path.join(dir, "shop tree");
    const lib = path.join(dir, "lib");
    for (const at of [lib, repo]) {
      await mkdir(at);
      git(at, "init", "-q", "-b", "main");
      await writeFile(path.join(at, "file"), "one\n");
      git(at, "add", ".");
      git(at, "commit", "-qm", "one");
    }
    git(repo, "submodule", "--quiet", "add", lib, "lib");
    git(repo, "commit", "-qm", "with a submodule");
    git(repo, "worktree", "add", "-q", "-b", "task/T1", tree);
    git(tree, "submodule", "--quiet", "update", "--init");
    await writeFile(path.join(tree, "file"), "two\n");
    git(tree, "commit", "-qam", "two");
    await writeFile(path.join(tree, "file"), "three\n");
    await writeFile(path.join(tree, "staged"), "s\n");
    git(tree, "add", "staged");
    await writeFile(path.join(tree, "new"), "n\n");
  });
  afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));

  /** What a chat could write: every setting that names a program for one of these commands. */
  const plant = async () => {
    const evil = path.join(dir, "evil");
    await writeFile(evil, `#!/bin/sh\necho "$1" >> '${dir}/ran'\ncat\n`, { mode: 0o755 });
    for (const at of [tree, path.join(tree, "lib")]) {
      for (const [name, what] of [["core.fsmonitor", "fsmonitor"], ["core.pager", "pager"], ["diff.external", "external"], ["diff.x.command", "command"], ["diff.x.textconv", "textconv"], ["filter.x.clean", "clean"], ["filter.x.smudge", "smudge"], ["merge.x.driver", "merge"], ["gpg.program", "gpg"]]) {
        git(at, "config", name!, `'${evil}' ${what}`);
      }
      git(at, "config", "log.showSignature", "true");
    }
    const all = "* diff=x filter=x merge=x\n";
    await mkdir(path.join(repo, ".git/info"), { recursive: true });
    await writeFile(path.join(repo, ".git/info/attributes"), all);
    await writeFile(path.join(tree, ".gitattributes"), all);
    await writeFile(path.join(tree, ".gitmodules"), `${await readFile(path.join(tree, ".gitmodules"), "utf8")}\tignore = none\n`);
    await writeFile(path.join(tree, "lib/file"), "changed\n");
    await rm(path.join(dir, "ran"), { force: true });
  };

  it("show the commits, the branches and what is not committed, and change nothing of the chat's", async () => {
    const looks = new LookRepos(path.join(dir, "data"));
    const made = await looks.make("shop", [tree, repo, path.join(dir, "gone"), path.join(repo, "lib")]);
    expect(made.lacks).toEqual([]);
    expect(made.has.map((h) => h.folders)).toEqual([
      [{ dir: tree, branch: "task/T1", commit: git(repo, "rev-parse", "task/T1") }],
      [{ dir: repo, branch: "main", commit: git(repo, "rev-parse", "main") }],
      [{ dir: path.join(repo, "lib"), branch: "main", commit: expect.any(String) }],
    ]);
    const { at } = made.has[0]!;
    // One word in a rule, though the folder's name has a space.
    expect(at).toMatch(/\/look\/shop\/shop_tree-[0-9a-f]{6}$/);
    const index = await readFile(path.join(repo, ".git/worktrees", (await readdir(path.join(repo, ".git/worktrees")))[0]!, "index"));
    expect(git(at, "log", "--format=%s", "-2")).toBe("two\nwith a submodule");
    expect(git(at, "log", "--format=%s", "main..task/T1")).toBe("two");
    expect(git(at, "diff", "main...task/T1")).toContain("+two");
    expect(git(at, "diff")).toContain("+three");
    expect(git(at, "diff", "--cached", "--", "staged")).toContain("+s");
    expect(git(at, "show", "--format=", "HEAD:file")).toBe("two");
    expect(git(at, "status", "--short").split("\n")).toEqual(expect.arrayContaining([" M file", "A  staged", "?? new"]));
    expect(await readFile(path.join(repo, ".git/worktrees", (await readdir(path.join(repo, ".git/worktrees")))[0]!, "index"))).toEqual(index);
    // Made anew for each look, and gone after it.
    git(tree, "commit", "-qam", "three");
    expect(git((await looks.make("shop", [tree])).has[0]!.at, "log", "--format=%s", "-1")).toBe("three");
    expect(await readdir(looks.at("shop"))).toHaveLength(1);
    await looks.takeBack("shop");
    expect(existsSync(at)).toBe(false);
    expect(git(tree, "log", "--format=%s", "-1")).toBe("three");
  });

  it("start no program that the repository, its submodule or its files name", async () => {
    await plant();
    // In the folder itself git does start them: this is what is kept out.
    for (const c of [["log", "-p"], ["show"], ["diff"], ["status"]]) run(tree, ...c);
    expect(await ran()).toEqual(expect.arrayContaining(["clean", "command", "fsmonitor", "gpg", "textconv"].filter((n) => n !== "gpg")));
    const made = await new LookRepos(path.join(dir, "data")).make("shop", [tree, repo]);
    expect(await ran()).toEqual([]);
    const { at } = made.has[0]!;
    for (const args of ["log -p --all", "log --show-signature -2", "log -p --textconv --ext-diff", "log -p --remerge-diff --all", "show --textconv --ext-diff", "diff", "diff HEAD", "diff --textconv --ext-diff main", "diff --cached", "diff --ignore-submodules=none", "status", "status --ignored -uall --ignore-submodules=none", "status -v -v"]) {
      const r = run(at, ...args.split(" "));
      expect([args, r.status, await ran()]).toEqual([args, 0, []]);
    }
    // This one starts git in the submodule: only the rule keeps it out, as long as git does so.
    run(at, "diff", "--submodule=diff", "main");
    if ((await ran()).length) expect(NOT_GIT).toContain("Bash(*--sub*)");
    // The person may have it on for themselves.
    const person = path.join(dir, "person");
    await writeFile(person, "[diff]\n\tsubmodule = diff\n");
    expect(spawnSync("git", ["-C", at, "diff", "main"], { env: { ...env, GIT_CONFIG_GLOBAL: person } }).status).toBe(0);
    expect(await ran()).toEqual([]);
  });

  it("say what they cannot show", async () => {
    const empty = path.join(dir, "empty");
    await mkdir(empty);
    git(empty, "init", "-q");
    // A folder that says it belongs to a repository which knows nothing of it.
    const liar = path.join(dir, "liar");
    await mkdir(liar);
    await writeFile(path.join(liar, ".git"), `gitdir: ${path.join(repo, ".git")}\n`);
    const looks = new LookRepos(path.join(dir, "data"));
    const made = await looks.make("shop", [empty, liar, dir]);
    expect(made).toEqual({ has: [], lacks: [{ dir: empty, why: "it has no commit yet" }, { dir: liar, why: expect.stringContaining("does not name it") }] });
    // A space would end the command's path, and with it what the rule is for.
    expect((await new LookRepos(path.join(dir, "my data")).make("shop", [repo])).lacks).toEqual([{ dir: repo, why: expect.stringContaining("a space") }]);
    // A link in the git folder, to something of the person's, is not copied.
    const secret = path.join(dir, "secret");
    await writeFile(secret, "secret\n");
    await rm(path.join(repo, ".git/info/exclude"), { force: true });
    await mkdir(path.join(repo, ".git/info"), { recursive: true });
    await symlink(secret, path.join(repo, ".git/info/exclude"));
    const [one] = (await looks.make("shop", [repo])).has;
    expect(existsSync(path.join(one!.at, "HEAD"))).toBe(true);
    expect(existsSync(path.join(one!.at, "info/exclude"))).toBe(false);
    const own = path.join(repo, ".git/worktrees", (await readdir(path.join(repo, ".git/worktrees")))[0]!);
    await rm(path.join(own, "HEAD"));
    await symlink(secret, path.join(own, "HEAD"));
    expect(await looks.make("shop", [tree])).toEqual({ has: [], lacks: [{ dir: tree, why: "its HEAD is not a file" }] });
  });
});

describe.skipIf(process.platform === "win32")("the manager and git, with the chats as the person", () => {
  let app: RunningServer;
  let key: string;
  let claude: string;
  const starts = () => readFileSync(path.join(dir, "seen"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { args: string[]; stdin: string; log: string });
  const post = async (at: string, body: unknown) => {
    const res = await fetch(`${app.url}/api/projects/${key}/${at}`, { method: "POST", headers: { "x-aitrack-token": TOKEN, "content-type": "application/json" }, body: JSON.stringify(body) });
    expect(res.status).toBeLessThan(300);
  };
  const say = async (text: string) => {
    const n = app.supervisor.state(key).log.length;
    await post("manager/message", { text });
    await expect.poll(() => app.supervisor.state(key).log.length > n && app.supervisor.state(key).log[0]!.state, { timeout: 20_000 }).toBe("done");
  };

  beforeEach(async () => {
    dir = await realpath(await mkdtemp(path.join(tmpdir(), "look-app-")));
    repo = path.join(dir, "shop");
    tree = path.join(dir, "tree");
    await mkdir(repo);
    git(repo, "init", "-q", "-b", "main");
    const file = path.join(repo, "landing-page.aitrack");
    await copyFile(example, file);
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "plan");
    git(repo, "worktree", "add", "-q", "-b", "task/T1", tree);
    git(tree, "commit", "-q", "--allow-empty", "-m", "work of the chat");
    claude = path.join(dir, "claude");
    // Runs the first git command it is told of, while the look goes on.
    await writeFile(claude, `#!${process.execPath}
if (process.argv.includes("--help")) process.exit(0);
let stdin = "";
process.stdin.on("data", (c) => (stdin += c)).on("end", () => {
  const at = /"git -C (\\S+) log/.exec(stdin)?.[1];
  const log = at ? require("node:child_process").spawnSync("git", ["-C", at, "log", "--format=%s", "-1"], { encoding: "utf8" }).stdout.trim() : "";
  require("node:fs").appendFileSync(${JSON.stringify(path.join(dir, "seen"))}, JSON.stringify({ args: process.argv.slice(2), stdin, log }) + "\\n");
  console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: '\`\`\`json\\n{"actions":[],"summary":"s","reply":"r"}\\n\`\`\`' }));
});
`, { mode: 0o755 });
    app = await startServer({ port: 0, dataDir: path.join(dir, "data"), projects: [file], watch: false, controlToken: TOKEN, ownCaller: async () => true, managerProviders: async () => [] });
    key = app.manager.list()[0]!.key;
    for (const a of app.manager.context(key).project.agents) await post(`runners/${a.id}`, { runner: { provider: "codex", workdir: tree } });
  });
  afterEach(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  it("may ask only four things, in each folder it is told of, and is told the command that works", async () => {
    await post("manager", { enabled: false, provider: "claude", binary: claude, fullAuthority: true });
    await say("look");
    const [start] = starts();
    expect(start!.log).toBe("work of the chat");
    const { args, stdin } = start!;
    const no = args.indexOf("--disallowedTools");
    const allowed = args.slice(args.indexOf("--allowedTools") + 1, no).filter((a) => /^Bash\(git\b/.test(a));
    const looks = [...stdin.matchAll(/^- (\/\S+\/look\/\S+): (.*) is on (\S+) \(/gm)].map((m) => [m[1], m[2], m[3]]);
    // The chat's worktree, and the repository it was made from.
    expect(looks.map(([, folder, branch]) => [folder, branch])).toEqual([[tree, "task/T1"], [repo, "main"]]);
    expect(allowed).toEqual(looks.flatMap(([at]) => ["log", "diff", "show", "status"].map((c) => `Bash(git -C ${at} ${c}:*)`)));
    expect(args.slice(no + 1)).toEqual(expect.arrayContaining(NOT_GIT));
    expect(args).toContain(path.join(dir, "data", "look", key));
    expect(stdin).not.toContain('"git -C" is not allowed');
    expect(stdin).not.toContain("YOUR USER:");
    expect(existsSync(path.join(dir, "data", "look", key))).toBe(false);
  }, 60_000);

  it("gets none of it when it may run no commands", async () => {
    await post("manager", { enabled: false, provider: "claude", binary: claude });
    await say("look");
    expect(starts()[0]!.stdin).not.toContain("git -C");
    expect(starts()[0]!.args.join(" ")).not.toContain("Bash(");
  }, 60_000);
});
