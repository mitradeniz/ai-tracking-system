import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ProjectManager } from "../src/manager.ts";
import { ask, readRuns, type Programs } from "../src/project-info/github.ts";
import { Readiness } from "../src/ready.ts";
import { gitCommonDir, gitRoot } from "../src/repo.ts";
import { which } from "../src/runners/env.ts";
import type { ChatRunner } from "../src/runners/providers.ts";
import { Store } from "../src/store.ts";
import { hasPython, startWay, type Way } from "./chats-way.ts";

/**
 * Names, paths, arguments and values from outside (a project's folder, its branches, a remote's address, a setting)
 * reach git and the other programs as they are, and none of it runs. Started directly there is no shell; as the
 * chats' own user there is one, with a fixed script (WITH_VARIABLES in chats-user.ts). Each of these would make a file "ran".
 */
const ODD = ["two words", "'; touch ran; '", '"; touch ran; "', "$(touch ran)", "`touch ran`", "; touch ran", "| touch ran", "&& touch ran #", "line\ntouch ran\n", "-rf", "-c touch ran", "--", "*", "\\", "ğ $HOME"];

const realGit = process.platform === "win32" ? "git" : execFileSync("which", ["git"], { encoding: "utf8" }).trim();

describe.skipIf(process.platform === "win32")("odd names, paths, arguments and values", { timeout: 60_000 }, () => {
  let dir: string;
  let way: Way | undefined;
  const plain = (): Programs => ({ path: process.env.PATH ?? "", away: "/", signal: AbortSignal.timeout(50_000) });
  /** Asked directly, and as the chats' own user. */
  const ways = async (programs: Record<string, string> = {}): Promise<[string, Programs][]> => {
    if (!way) return [["directly", plain()]];
    const chats = way.user(path.join(dir, "data"), programs);
    return [["directly", plain()], ["as the chats' user", { ...plain(), as: { chats, look: await chats.look(Object.keys(programs), []) } }]];
  };
  const nothingRan = async () => {
    for (const at of [dir, process.cwd()]) expect((await readdir(at, { recursive: at === dir })).filter((f) => path.basename(f) === "ran")).toEqual([]);
  };
  const script = async (at: string, body: string) => {
    await mkdir(path.dirname(at), { recursive: true });
    await writeFile(at, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return at;
  };

  beforeAll(async () => {
    // A socket's path is short.
    dir = await realpath(await mkdtemp(path.join(tmpdir(), "odd-")));
    if (hasPython) way = await startWay(dir);
  });
  afterAll(async () => {
    way?.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it("the files do show it when a shell takes one as a command", async () => {
    const cwd = path.join(dir, "shown");
    await mkdir(cwd);
    execFileSync("/bin/sh", ["-c", `true ${ODD[3]}`], { cwd });
    await expect(nothingRan()).rejects.toThrow();
    await rm(path.join(cwd, "ran"));
    await nothingRan();
  });

  it("reach the program word for word, whatever they are", async () => {
    for (const [how, programs] of await ways())
      for (const odd of ODD) {
        const file = await script(path.join(dir, "bin", odd, `x${odd}`), `printf '%s\\0' "$0" "$PWD" "$ODD" "\${MORE-none}" "$@"`);
        const cwd = path.join(dir, "in", odd);
        await mkdir(cwd, { recursive: true });
        const said = await ask(file, [odd, ...ODD], cwd, programs, { ODD: `${odd}\nMORE=1` });
        expect(said, `${how}: ${odd}`).toMatchObject({ ok: true, err: "" });
        // There a value ends with its line: the next one would be another variable.
        const value = programs.as ? odd.split("\n")[0] : `${odd}\nMORE=1`;
        expect(said.out.split("\0"), `${how}: ${odd}`).toEqual([file, cwd, value, "none", odd, ...ODD, ""]);
      }
    await nothingRan();
  });

  it("are no program when none has that name, and one that has it is found, not run", async () => {
    const bin = path.join(dir, "named");
    for (const odd of ODD) {
      expect(which(odd, bin)).toBeNull();
      await script(path.join(bin, odd), "touch ran");
      // One with "\\" is taken for a path, and not looked for by its name.
      expect(which(odd, bin)).toBe(odd.includes("\\") ? null : path.join(bin, odd));
      for (const [how, programs] of await ways()) expect(await ask(path.join(dir, "none", odd), [], dir, programs), `${how}: ${odd}`).toMatchObject({ ok: false, out: "" });
    }
    await nothingRan();
  });

  it("a variable's name is never one from outside: any other than a plain one is refused", async () => {
    if (!way) return;
    const user = way.user(path.join(dir, "data"));
    for (const name of ["", "a b", "a=b", "a[$(touch ran)]", "$(touch ran)", "`touch ran`", "-p", "-n X", "1a", "a\nb", "a\n", "ğ"]) expect(() => user.asking("/usr/bin/true", [], "/", { [name]: "1" }), JSON.stringify(name)).toThrow("Not the name of a variable");
    expect(user.asking("/usr/bin/true", [], "/", { GIT_CONFIG_KEY_0: "x", _a: "" }).input).toBe("GIT_CONFIG_KEY_0=x\n_a=\n\n");
    await nothingRan();
  });

  it("of a repository: its folder, its branch and its address are read, and none of it runs", async () => {
    const branch = "a;$(touch${IFS}ran)`touch${IFS}ran`'\"&";
    const git = await script(path.join(dir, "real", "git"), `exec '${realGit}' -c credential.helper= "$@"`);
    const gh = await script(path.join(dir, "real", "gh"), `case "$1 $2" in "repo view") echo '{"defaultBranchRef":{"name":"main"}}' ;; "run list") for a in "$@"; do case "$a" in --branch=*) printf '%s\\n' "\${a#--branch=}" >> '${dir}/asked' ;; esac; done; echo '[]' ;; esac`);
    const names = new Set<string>();
    for (const [i, odd] of ["two 'words' $(touch ran); `touch ran`", "-rf \"x\"\nline"].entries()) {
      const code = path.join(dir, "code", odd);
      await mkdir(path.join(code, "sub"), { recursive: true });
      const run = (...args: string[]) => execFileSync(realGit, ["-C", code, ...args], { stdio: "pipe" });
      run("init", "-q");
      run("symbolic-ref", "HEAD", `refs/heads/${branch}`);
      // Port 1: nobody answers there.
      run("remote", "add", "origin", "https://me:$(touch ran);'`touch ran`@github.com/acme/shop.git");
      run("remote", "set-url", "--push", "origin", "http://me:$(touch ran);'`touch ran`@127.0.0.1:1/acme/shop.git");
      expect([gitRoot(path.join(code, "sub")), gitCommonDir(code)]).toEqual([code, null]);
      for (const [how, programs] of await ways({ git, gh })) {
        const asking = programs.as && vi.spyOn(programs.as.chats, "asking");
        const runs = await readRuns(code, true, { ...programs, path: path.dirname(git) });
        expect(runs, how).toMatchObject({ repo: "github.com/acme/shop", branches: [{ name: "main" }, { name: branch }] });

        const file = path.join(code, "page.aitrack");
        await writeFile(file, JSON.stringify({ format: "aitrack", version: 1, project: { id: "page", name: "Page" }, agents: [{ id: "a", name: "a" }], tasks: [] }));
        const data = path.join(dir, `ready-${i}-${programs.as ? "as" : "me"}`);
        const manager = new ProjectManager(new Store(data));
        const { key } = await manager.addProject(file);
        const chats = { a: { provider: "claude", binary: "$(touch ran)" } } as unknown as Record<string, ChatRunner>;
        const ready = new Readiness(manager, () => chats, data, { path: async () => path.dirname(git), ...(programs.as && { chatsUser: () => programs.as!.chats }) });
        const look = await ready.look(key).finally(() => ready.close());
        expect(look, how).toMatchObject({ folders: [{ mark: expect.any(String) as string }], push: "unknown", chats: [{ chat: "a", signIn: "missing" }] });
        for (const [, , , variables] of asking?.mock.calls ?? []) for (const name of Object.keys(variables)) names.add(name);
      }
    }
    // Every name that went to the shell is one the app has written down.
    if (way) expect([...names].filter((n) => !/^(?:NO_COLOR|GH_PROMPT_DISABLED|GH_NO_UPDATE_NOTIFIER|SSH_ASKPASS(?:_REQUIRE)?|GCM_INTERACTIVE|GIT_(?:DIR|TERMINAL_PROMPT|OPTIONAL_LOCKS|ALLOW_PROTOCOL|CONFIG_(?:COUNT|KEY_0|VALUE_0)|(?:AUTHOR|COMMITTER)_(?:NAME|EMAIL)))$/.test(n))).toEqual([]);
    if (way) expect(names).toContain("GIT_CONFIG_VALUE_0");
    await nothingRan();
  });
});
