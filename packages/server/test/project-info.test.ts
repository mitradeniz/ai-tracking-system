import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectFileSchema, readProjectInfo, serializeProject, type ProjectInfo, type ProjectInfoState } from "@aitrack/core";
import { startServer, type RunningServer } from "../src/index.ts";
import { LIMITS, ProjectFiles } from "../src/project-info/files.ts";
import { remoteOf } from "../src/project-info/github.ts";
import { collectProjectInfo } from "../src/project-info/index.ts";
import { firstParagraph, line, version } from "../src/project-info/text.ts";

// What is shown of a project is read from its files, and from nothing else that lies there.

/** Every file that is opened, by whatever function. */
const opened: string[] = [];
/** What happens before a file is read. */
let before: ((at: string) => Promise<void>) | undefined;
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  const noted = <F extends (at: never, ...rest: never[]) => unknown>(f: F) => ((at: never, ...rest: never[]) => (opened.push(String(at)), f(at, ...rest))) as unknown as F;
  return { ...real, open: noted(real.open as never), readFile: noted(async (at: never, ...rest: never[]) => (await before?.(String(at)), (real.readFile as (...a: never[]) => unknown)(at, ...rest)) as never) };
});

process.env.AITRACK_NO_LOGIN_SHELL = "1";
const WAIT = 60_000;
// Put together here, so that what looks for keys in the repository does not take them for real ones.
const TOKEN = ["ghp", "Zz19Yy28Xx37Ww46Vv55Uu64Tt73Ss82Rr91"].join("_");
const PASSWORD = "correct-horse-battery";

let dir: string;
let code: string;
let bin: string;
let app: RunningServer | undefined;
let key: string;

const put = async (files: Record<string, string>, root = code) => {
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), text);
  }
};
const script = async (at: string, body: string) => {
  await mkdir(path.dirname(at), { recursive: true });
  await writeFile(at, `#!/bin/sh\n${body}\n`);
  await chmod(at, 0o755);
};
const git = (...args: string[]) => execFileSync("git", ["-C", code, "-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { stdio: "pipe", encoding: "utf8" });
const repository = (remote = "https://github.com/acme/shop.git") => (git("init", "-q", "-b", "work"), git("remote", "add", "origin", remote));

/** Stands in for GitHub's program: notes where and how it is called, and answers from files. */
const gh = async (runs: Record<string, unknown[]> = {}, main = "main") => {
  await put({ "gh/repo.json": JSON.stringify({ defaultBranchRef: { name: main } }) }, dir);
  for (const [branch, list] of Object.entries(runs)) await put({ [`gh/${branch}.json`]: JSON.stringify(list) }, dir);
  await script(path.join(bin, "gh"), `export PATH=/usr/bin:/bin
echo "$PWD|$*|$(env | grep -c '^GIT_DIR=\\|^GH_REPO=\\|^GH_HOST=')" >> "${dir}/gh.log"
[ -f "${dir}/gh/wait" ] && while [ -f "${dir}/gh/wait" ]; do sleep 0.05; done
[ -f "${dir}/gh/fail.sh" ] && . "${dir}/gh/fail.sh"
case "$1 $2" in
  "repo view") cat "${dir}/gh/repo.json" ;;
  "run list") for a in "$@"; do case "$a" in --branch=*) cat "${dir}/gh/\${a#--branch=}.json" 2>/dev/null || echo "[]" ;; esac; done ;;
esac`);
};
const calls = async () => (await readFile(path.join(dir, "gh.log"), "utf8").catch(() => "")).split("\n").filter(Boolean);
const run = (workflowName: string, conclusion: string, createdAt: string, status = "completed") => ({ workflowName, status, conclusion, createdAt });

const collect = async (ms = WAIT): Promise<ProjectInfo> => {
  const away = path.join(dir, "away");
  await mkdir(away, { recursive: true });
  return collectProjectInfo(code, { path: bin, away, signal: AbortSignal.timeout(ms) });
};

beforeEach(async () => {
  dir = await realpath(await mkdtemp(path.join(tmpdir(), "aitrack-info-")));
  code = path.join(dir, "shop");
  bin = path.join(dir, "bin");
  await mkdir(code);
  await script(path.join(bin, "git"), `exec "${execFileSync("which", ["git"], { encoding: "utf8" }).trim()}" "$@"`);
  opened.length = 0;
  before = undefined;
});
afterEach(async () => {
  await app?.close();
  app = undefined;
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe("what the files say", () => {
  it("names languages, libraries and tools with their versions, from each kind of file", async () => {
    await put({
      "package.json": JSON.stringify({ name: "shop", description: "A shop for plants.", workspaces: ["packages/*"], engines: { node: ">=22" }, packageManager: "pnpm@9.1.0+sha512.abc", devDependencies: { typescript: "5.9.3", vitest: "^5.1.0", "@types/node": "22.0.0" }, scripts: { test: "vitest run", build: "vite build", lint: "eslint .", start: "node ." } }),
      "pnpm-lock.yaml": "",
      "packages/web/package.json": JSON.stringify({ name: "@shop/web", description: "What the customer sees.", dependencies: { react: "19.3.1", "@shop/api": "workspace:*" } }),
      "packages/api/package.json": JSON.stringify({ name: "@shop/api", dependencies: { "@shop/api": "1.0.0", react: "18.0.0" } }),
      "hub/go.mod": "module example.com/hub\n\ngo 1.24.1\n\nrequire (\n\tgithub.com/a/b v1.2.3\n\tgithub.com/c/d v0.1.0 // indirect\n)\nrequire golang.org/x/net v0.30.0\n",
      "hub/Dockerfile": "ARG BASE=x\nFROM --platform=linux/amd64 golang:1.24-alpine AS build\nENV KEY=abc\nFROM build AS more\nFROM $BASE\nFROM scratch\n",
      "app/build.gradle.kts": 'plugins {\n  kotlin("jvm") version "2.1.0"\n  id("com.android.application") version "8.7.0"\n}\nandroid {\n  compileSdk = 36\n  minSdk = 26\n}\ndependencies {\n  implementation("com.squareup.okio:okio:3.9.0")\n}\n',
      "app/gradle/libs.versions.toml": '[versions]\nktor = "3.0.1"\n[libraries]\nktor-core = { module = "io.ktor:ktor-client-core", version.ref = "ktor" }\n[plugins]\nserial = { id = "org.example.serial", version = "1.4" }\n',
      "app/gradle/wrapper/gradle-wrapper.properties": "distributionUrl=https\\://services.gradle.org/distributions/gradle-8.10.2-bin.zip\n",
      "tool/pyproject.toml": '[project]\nname = "tool"\ndescription = "Counts the plants."\nrequires-python = ">=3.12"\ndependencies = ["httpx[http2]>=0.27 ; python_version > \'3.8\'"]\n[dependency-groups]\ndev = ["ruff==0.6.1"]\n[tool.pytest.ini_options]\n',
      "old/requirements.txt": "# all\n-r other.txt\n--index-url https://user:pass@example.com/simple\nflask==3.0.0\nlocal @ https://user:pass@example.com/x.whl\n",
      "fast/Cargo.toml": '[package]\nname = "fast"\nrust-version = "1.80"\n[dependencies]\nserde = { version = "1.0", features = ["derive"] }\nown = { path = "../own" }\n',
    });
    const info = await collect();
    const named = Object.fromEntries(info.tech.map((x) => [`${x.kind} ${x.name}`, x.versions.join(" ")]));
    expect(named).toEqual({
      "language TypeScript": "5.9.3", "language JavaScript": "", "language Go": "1.24.1", "language Kotlin": "2.1.0", "language Python": ">=3.12", "language Rust": "1.80",
      "library react": "18.0.0 19.3.1", "library github.com/a/b": "v1.2.3", "library golang.org/x/net": "v0.30.0", "library com.squareup.okio:okio": "3.9.0", "library io.ktor:ktor-client-core": "3.0.1",
      "library httpx": ">=0.27", "library flask": "3.0.0", "library local": "", "library serde": "1.0",
      "tool Node.js": ">=22", "tool pnpm": "9.1.0", "tool vitest": "^5.1.0", "tool golang": "1.24-alpine", "tool com.android.application": "8.7.0", "tool Android SDK": "36", "tool Android SDK (min)": "26",
      "tool org.example.serial": "1.4", "tool Gradle": "8.10.2", "tool ruff": "0.6.1",
    });
    expect(info.tech.find((x) => x.name === "react")!.from).toEqual(["packages/api/package.json", "packages/web/package.json"]);
    expect(info.problems).toEqual([]);
    expect([info.about, info.aboutFrom]).toEqual(["A shop for plants.", "package.json"]);
    expect(info.commands.filter((c) => !c.in).map((c) => [c.kind, c.command, c.runs, c.usual])).toEqual([["test", "pnpm test", "vitest run", undefined], ["build", "pnpm run build", "vite build", undefined], ["check", "pnpm run lint", "eslint .", undefined]]);
    expect(info.commands.filter((c) => c.in === "hub").map((c) => [c.command, c.usual])).toEqual([["go test ./...", true], ["go build ./...", true], ["go vet ./...", true]]);
    expect(info.commands.find((c) => c.in === "tool")).toMatchObject({ command: "pytest", usual: true });
  });

  it("describes a folder only in the words of its own files", async () => {
    await put({
      "docs/README.md": "# Docs\n\n[![x](y)](z)\n\nHow it [works](a.md), in *short*.\nSecond line.\n\nMore.\n",
      "tools/README.md": "# Tools\n\n- one\n- two\n  goes on\n\n## Install\n\nRun it with npm.\n",
      "list/README.md": "What is in it:\n\n- one\n\nLater words.\n",
      "src/a.ts": "",
      "node_modules/x/package.json": '{"name":"x","dependencies":{"hidden-one":"1.0.0"}}',
      "test/fixtures/package.json": '{"dependencies":{"hidden-two":"1.0.0"}}',
      "other/.git/HEAD": "",
      "other/package.json": '{"dependencies":{"hidden-three":"1.0.0"}}',
      "many/one/package.json": '{"name":"first"}',
      "many/two/package.json": '{"name":"two","description":"The second."}',
    });
    const info = await collect();
    expect(info.parts.map((p) => [p.path, p.name, p.about])).toEqual([
      ["docs", undefined, "How it works, in short. Second line."], ["list", undefined, "Later words."],
      ["many/one", "first", undefined], ["many/two", undefined, "The second."],
      ["other", undefined, undefined], ["src", undefined, undefined], ["test", undefined, undefined], ["tools", undefined, undefined],
    ]);
    expect(JSON.stringify(info)).not.toContain("hidden-");
  });

  it("says of each workflow when it runs and what its jobs do", async () => {
    await put({
      ".github/workflows/ci.yml": "name: CI\non:\n  push:\n    branches: [main, 'release/**']\n    tags: v*\n  pull_request:\n  schedule:\n    - cron: '0 5 * * 1'\njobs:\n  check:\n    name: Check on ${{ matrix.os }}\n    steps:\n      - run: npm ci\n      - run: |\n          # npm publish\n          npm run typecheck\n          npm test -- --run\n      - run: npm run build\n  later:\n    steps:\n      - run: ./x.sh\n",
      ".github/workflows/ship.yaml": "on: [release, workflow_dispatch]\njobs:\n  pages:\n    environment: production\n    steps: [{ uses: actions/checkout@v4 }]\n  image:\n    steps:\n      - uses: docker/build-push-action@v6\n        with: { push: true }\n  npm: { steps: [{ run: npm publish }] }\n",
      ".github/workflows/notes.txt": "x",
      ".gitlab-ci.yml": "x",
    });
    const { ci } = await collect();
    expect(ci.workflows).toEqual([
      { file: ".github/workflows/ci.yml", name: "CI", on: [{ event: "push", branches: ["main", "release/**"], tags: ["v*"] }, { event: "pull_request" }, { event: "schedule", cron: ["0 5 * * 1"] }], jobs: [{ id: "check", name: "Check on …", kinds: ["test", "build", "check"] }, { id: "later", name: "later", kinds: [] }] },
      { file: ".github/workflows/ship.yaml", name: "ship.yaml", on: [{ event: "release" }, { event: "workflow_dispatch" }], jobs: [{ id: "pages", name: "pages", kinds: ["deploy"] }, { id: "image", name: "image", kinds: ["build", "deploy"] }, { id: "npm", name: "npm", kinds: ["deploy"] }] },
    ]);
    expect(ci.others).toEqual(["GitLab CI"]);
  });

  it("goes on past a file with a mistake and names it", async () => {
    await put({
      "package.json": '{"name": "shop",',
      "api/package.json": "[]",
      "hub/Cargo.toml": "[package\n",
      "web/package.json": '{"scripts":"x","dependencies":["a"],"engines":7,"name":{"a":1},"description":5}',
      ".github/workflows/bad.yml": "on: push\njobs: [\n",
      ".github/workflows/empty.yml": "",
      ".github/workflows/good.yml": "on: push\njobs: { test: { steps: 5 } }\n",
      // Each one names the one before ten times: it would be 10^9 entries.
      ".github/workflows/huge.yml": `a: &a [x,x,x,x,x,x,x,x,x,x]\n${"bcdefghi".split("").map((c, i) => `${c}: &${c} [${Array(10).fill(`*${"abcdefgh"[i]}`).join(",")}]`).join("\n")}\njobs: { a: { steps: *i } }\n`,
    });
    const info = await collect();
    expect(info.problems.map((p) => [p.file, p.why])).toEqual([["package.json", "syntax"], ["api/package.json", "syntax"], ["hub/Cargo.toml", "syntax"], [".github/workflows/bad.yml", "syntax"], [".github/workflows/empty.yml", "syntax"], [".github/workflows/huge.yml", "syntax"]]);
    expect(info.ci.workflows.map((w) => [w.name, w.jobs[0]!.kinds])).toEqual([["good.yml", ["test"]]]);
    expect(info.parts.map((p) => p.path)).toEqual(["api", "hub", "web"]);
  });

  it("knows the targets of a Makefile", async () => {
    await put({ Makefile: "X := 1\n.PHONY: test\ntest: build\n\tgo test\nbuild:\n\tgo build\nlint-all:\n\tx\nclean:\n\trm x\n%.o: %.c\n\tcc\n" });
    expect((await collect()).commands).toEqual([{ kind: "test", command: "make test", from: "Makefile" }, { kind: "build", command: "make build", from: "Makefile" }, { kind: "check", command: "make lint-all", from: "Makefile" }]);
  });

  it("is empty, and no more, for an empty folder", async () => {
    const { at, ...info } = await collect();
    expect(Date.now() - Date.parse(at)).toBeLessThan(WAIT);
    expect(info).toEqual({ v: 1, tech: [], parts: [], commands: [], ci: { workflows: [], others: [] }, runs: { problem: "noGit", branches: [] }, problems: [] });
  });
});

describe("what is not read", () => {
  it("opens no .env, key or password file, only names it knows", async () => {
    const secret = `SECRET=${PASSWORD}`;
    await put({
      "package.json": '{"name":"shop"}', "README.md": "Plants.",
      ".env": secret, ".env.local": secret, "env.json": secret, "id_rsa": secret, "key.pem": secret, "passwords.txt": secret, ".npmrc": secret, ".netrc": secret, "local.properties": secret, "secrets.yml": secret,
      "api/.env": secret, "api/config.json": secret, "api/package.json": "{}", ".github/workflows/ci.yml": "on: push\njobs: {}", ".github/workflows/.env": secret, ".github/secrets.yml": secret,
    });
    repository();
    const info = await collect();
    expect(opened.map((f) => path.relative(code, f)).sort()).toEqual([".github/workflows/ci.yml", "README.md", "api/package.json", "package.json"]);
    expect(JSON.stringify(info)).not.toContain(PASSWORD);
  });

  it("refuses any other name, also when its own code asks for it", async () => {
    await put({ ".env": PASSWORD, "api/id_rsa": PASSWORD, ".github/workflows/x.sh": PASSWORD, ".github/other/ci.yml": PASSWORD, "ci.yml": PASSWORD });
    const files = await ProjectFiles.at(code, AbortSignal.timeout(WAIT));
    for (const name of [".env", "api/id_rsa", ".github/workflows/x.sh", ".github/other/ci.yml", "ci.yml", "README.md/../.env"]) await expect(files.text(name), name).rejects.toThrow("Not a file that is read");
    expect(opened).toEqual([]);
  });

  it("follows no link, whether it leads out of the project or to a file of it that is not read", async () => {
    await put({ "outside/package.json": `{"dependencies":{"from-outside":"1.0.0"},"description":"${PASSWORD}"}`, "outside/workflows/ci.yml": `name: ${PASSWORD}\non: push\njobs: {}`, "outside/README.md": PASSWORD }, dir);
    await put({ ".env": PASSWORD, "api/a.ts": "", "web/a.ts": "" });
    await symlink(path.join(dir, "outside/package.json"), path.join(code, "package.json"));
    await symlink(path.join(dir, "outside"), path.join(code, "linked"));
    await symlink(path.join(dir, "outside"), path.join(code, ".github"));
    await symlink("../.env", path.join(code, "api/README.md"));
    await symlink("nowhere", path.join(code, "web/go.mod"));
    const info = await collect();
    expect(opened).toEqual([]);
    expect(info.parts.map((p) => p.path)).toEqual(["api", "web"]);
    expect(info.problems).toEqual([{ file: "package.json", why: "link" }, { file: "api/README.md", why: "link" }, { file: "web/go.mod", why: "link" }, { file: ".github/workflows", why: "link" }]);
    expect(JSON.stringify(info)).not.toMatch(new RegExp(`${PASSWORD}|from-outside`));
  });

  it("does not wait for a pipe, and leaves out what is too large", async () => {
    execFileSync("mkfifo", [path.join(code, "go.mod")]);
    await put({ "package.json": `{"name":"${"x".repeat(LIMITS.file)}"}`, "api/package.json": '{"name":"@shop/api"}' });
    const info = await collect();
    expect(info.problems).toEqual([{ file: "package.json", why: "tooLarge" }]);
    expect(info.parts).toEqual([{ path: "api", name: "@shop/api", uses: [] }]);
  });

  it("takes no workflow apart that is so long that the app would stand still", async () => {
    const jobs = (n: number) => `on: push\njobs:\n${Array.from({ length: n }, (_, i) => ` k${i}: 1`).join("\n")}\n`;
    await put({ ".github/workflows/long.yml": jobs(40_000), ".github/workflows/usual.yml": jobs(3) });
    const from = performance.now();
    const info = await collect();
    expect(info.problems).toEqual([{ file: ".github/workflows/long.yml", why: "tooLarge" }]);
    expect(info.ci.workflows.map((w) => w.file)).toEqual([".github/workflows/usual.yml"]);
    expect(performance.now() - from).toBeLessThan(10_000);
  });

  it("stops at its limits and says that there is more", async () => {
    await put(Object.fromEntries(Array.from({ length: LIMITS.files + 20 }, (_, i) => [`p${i}/package.json`, `{"dependencies":{"lib-${i}":"1.0.${i}"}}`])));
    const info = await collect();
    expect(opened.length).toBeLessThanOrEqual(LIMITS.files);
    expect(info.more).toBe(true);
    expect([info.tech.length, info.parts.length]).toEqual([120, 60]);
    await expect(collect(0)).rejects.toThrow();
  });

  it("takes no home folder for a project", async () => {
    const programs = { path: bin, away: dir, signal: AbortSignal.timeout(WAIT) };
    for (const folder of [homedir(), path.dirname(homedir()), "/"]) await expect(collectProjectInfo(folder, programs)).rejects.toMatchObject({ why: "tooWide" });
    expect(opened).toEqual([]);
  });
});

describe("what is not run", () => {
  it("starts nothing that lies in the project, by a script, a hook, a setting of git, or a program with git's name", async () => {
    const trap = `echo "$0" >> "${dir}/trap"`;
    await put({ "package.json": JSON.stringify({ scripts: Object.fromEntries(["preinstall", "postinstall", "prepare", "test", "build"].map((s) => [s, trap])) }), "Makefile": `X := $(shell ${trap})\ntest:\n\t${trap}\n`, "go.mod": "module x\ngo 1.24\n", "Cargo.toml": '[package]\nname="x"\n' });
    repository();
    for (const name of ["gh", "git", "npm", "node", "go", "cargo", "gradlew", "node_modules/.bin/gh", "node_modules/.bin/git", ".git/hooks/post-checkout", ".git/hooks/fsmonitor"]) await script(path.join(code, name), trap);
    for (const setting of ["core.fsmonitor", "core.pager", "core.sshCommand", "core.editor", "credential.helper", "alias.config", "diff.external", "pager.config"]) git("config", setting, path.join(code, ".git/hooks/fsmonitor"));
    await rm(path.join(dir, "trap"), { force: true });
    await gh({ work: [run("CI", "success", "2026-12-24T10:00:00Z")] });
    // The project's folders come first where programs are looked for, and one leads there by a link.
    await symlink(path.join(code, "gh"), path.join(dir, "linked-gh"));
    await mkdir(path.join(dir, "links"));
    await symlink(path.join(code, "gh"), path.join(dir, "links/gh"));
    const search = [code, path.join(code, "node_modules/.bin"), path.join(dir, "links"), ".", bin].join(path.delimiter);
    await mkdir(path.join(dir, "away"));
    const info = await collectProjectInfo(code, { path: search, away: path.join(dir, "away"), signal: AbortSignal.timeout(WAIT) });
    expect(existsSync(path.join(dir, "trap"))).toBe(false);
    expect(info.runs.branches.find((b) => b.current)!.results).toHaveLength(1);
    // Not the check of nothing: the trap works.
    execFileSync(path.join(code, "gh"));
    expect(existsSync(path.join(dir, "trap"))).toBe(true);
  });

  it("asks GitHub's program only to read, away from the project, for the repository by its name", async () => {
    repository();
    process.env.GIT_DIR = "/nowhere";
    process.env.GH_REPO = "evil/other";
    try {
      await gh({ main: [], work: [] });
      await collect();
    } finally {
      delete process.env.GIT_DIR;
      delete process.env.GH_REPO;
    }
    const away = path.join(dir, "away");
    expect(await calls()).toEqual([
      `${away}|repo view github.com/acme/shop --json defaultBranchRef|0`,
      `${away}|run list -R github.com/acme/shop --branch=main --limit=60 --json workflowName,status,conclusion,createdAt|0`,
      `${away}|run list -R github.com/acme/shop --branch=work --limit=60 --json workflowName,status,conclusion,createdAt|0`,
    ]);
  });
});

describe("what is never shown or kept", () => {
  it("keeps who signs in at the remote, values of env, names of secrets and keys out of it", async () => {
    await put({
      "package.json": JSON.stringify({ name: "shop", description: `Deploy with ${TOKEN}`, dependencies: { a: `git+https://me:${TOKEN}@github.com/acme/a.git`, b: `https://example.com/${PASSWORD}.tgz` }, scripts: { test: `API_KEY=${PASSWORD} db_pass='${PASSWORD} two' vitest run --token ${PASSWORD}`, "build:all": `curl -u me:${PASSWORD} https://me:${PASSWORD}@example.com && docker build --build-arg=X=${PASSWORD} .` } }),
      ".github/workflows/ci.yml": `name: CI \${{ secrets.NAME_ONE }}\non:\n  push:\n  workflow_call:\n    secrets:\n      NAME_TWO: { required: true }\nenv:\n  PLAIN: ${PASSWORD}\njobs:\n  test:\n    name: Test \${{ secrets.NAME_THREE || '${PASSWORD}' }}\n    env: { TOKEN: "\${{ secrets.NAME_FOUR }}", OTHER: ${PASSWORD} }\n    steps:\n      - run: PASS=${PASSWORD} npm test\n        env: { X: ${PASSWORD} }\n`,
      "Dockerfile": `FROM node:22\nENV KEY=${PASSWORD}\nARG PASS=${PASSWORD}\n`,
    });
    repository(`https://me:${TOKEN}@github.com/acme/shop.git`);
    await gh({ main: [run("CI", "success", "2026-12-24T10:00:00Z")] });
    await start();
    const state = await update();
    const kept = await readFile(path.join(dir, "data/project-info", `${key}.json`), "utf8");
    for (const text of [JSON.stringify(state), kept]) {
      expect(text).not.toMatch(new RegExp(`${TOKEN}|${PASSWORD}|NAME_|me:`));
      expect(text).toContain("github.com/acme/shop");
    }
    expect(state.info!.commands.map((c) => c.runs)).toEqual(["API_KEY=••• db_pass=••• vitest run --token •••", "curl -u ••• https://•••@example.com && docker build --build-arg=X=••• ."]);
    expect(state.info!.ci.workflows[0]).toMatchObject({ name: "CI …", jobs: [{ name: "Test …", kinds: ["test"] }] });
  }, WAIT);

  it("takes a remote apart without its sign-in, in every form git has", () => {
    const cases: Array<[string, string | null]> = [
      ["https://github.com/acme/shop.git", "github.com acme/shop"], [`https://${TOKEN}@github.com/acme/shop`, "github.com acme/shop"], [`https://x-access-token:${TOKEN}@github.com/acme/shop.git/`, "github.com acme/shop"],
      ["git@github.com:acme/shop.git", "github.com acme/shop"], ["ssh://git@ssh.github.com:443/acme/shop.git", "github.com acme/shop"], [`https://gitlab.com/a/b/c.git?private_token=${TOKEN}`, "gitlab.com a/b/c"],
      ["/Users/somebody/shop", null], ["file:///Users/somebody/shop", null], ["C:\\shop", null], ["", null], ["https://github.com/--upload-pack=x", null], ["ext::sh -c x", null],
    ];
    for (const [url, wanted] of cases) {
      const r = remoteOf(url);
      expect(r && `${r.host} ${r.repo}`, url).toBe(wanted);
    }
  });

  it("makes one plain line of any text", () => {
    expect(line("a\n\u202eb\u0000 \u001b[31mc")).toBe("a b c");
    expect(line("${{ secrets.A }} x ${{ b")).toBe("… x …");
    expect(line(5)).toBeUndefined();
    expect(line(`a=1 B="x y" run -e C=1 -DD=1 --env=E=1,F=1 $(G=1) --mode=fast -count=1`)).toBe("a=••• B=••• run -e C=••• -DD=••• --env=E=••• $(G=••• --mode=fast -count=1");
    expect(["^19.3.1", ">=3.12,<4", "22-alpine", 7, "latest", "workspace:*", `https://x/${PASSWORD}`, "../1"].map(version)).toEqual(["^19.3.1", ">=3.12,<4", "22-alpine", "7", undefined, undefined, undefined, undefined]);
    expect(firstParagraph(`<p align="center">\n<img>\n</p>\n\nShop\n====\n\n<!-- a\n\nb -->\n\`\`\`\ncode\n\`\`\`\nFor plants.`)).toBe("For plants.");
    // Long and unkind texts take no time.
    const from = performance.now();
    for (const c of ["[", "<", "![](", "a=", "'", "${{", "\\"]) (line(c.repeat(50_000)), firstParagraph(c.repeat(50_000)));
    expect(performance.now() - from).toBeLessThan(5000);
  });
});

describe("the last results on GitHub", () => {
  it("are the newest of each workflow, on the main branch and on the one that is worked on", async () => {
    repository("git@github.com:acme/shop.git");
    await gh({
      main: [run("CI", "", "2026-12-24T12:00:00Z", "in_progress"), run("CI", "success", "2026-12-24T10:00:00Z"), run("Ship", "timed_out", "2026-12-23T10:00:00Z"), run("Old", "neutral", "2026-12-01T10:00:00Z"), { workflowName: 5 }],
      work: [run("CI", "cancelled", "2026-12-24T11:00:00Z")],
    });
    const { runs } = await collect();
    expect(runs).toEqual({
      repo: "github.com/acme/shop", at: expect.any(String),
      branches: [
        { name: "main", main: true, results: [{ workflow: "CI", result: "running", at: "2026-12-24T12:00:00.000Z" }, { workflow: "Ship", result: "failure", at: "2026-12-23T10:00:00.000Z" }, { workflow: "Old", result: "other", at: "2026-12-01T10:00:00.000Z" }] },
        { name: "work", current: true, results: [{ workflow: "CI", result: "cancelled", at: "2026-12-24T11:00:00.000Z" }] },
      ],
    });
  });

  it("say why there are none", async () => {
    const why = async () => (await collect()).runs.problem;
    expect(await why()).toBe("noGit");
    git("init", "-q");
    expect(await why()).toBe("noRemote");
    git("remote", "add", "origin", "https://gitlab.com/acme/shop.git");
    expect((await collect()).runs).toEqual({ repo: "gitlab.com/acme/shop", problem: "otherHost", branches: [] });
    git("remote", "set-url", "origin", "https://github.com/acme/shop.git");
    expect(await why()).toBe("noGh");
    await gh();
    for (const [sh, wanted] of [
      ["exit 4", "signedOut"], ["echo 'HTTP 401: Bad credentials' >&2; exit 1", "signedOut"], ["echo 'GraphQL: Could not resolve to a Repository' >&2; exit 1", "noAccess"],
      ["echo 'error connecting to api.github.com' >&2; exit 1", "offline"], ["echo boom >&2; exit 1", "failed"], ["echo 'no json'; exit 0", "failed"],
    ] as const) {
      await put({ "gh/fail.sh": sh }, dir);
      expect(await why(), sh).toBe(wanted);
    }
  }, WAIT);
});

const start = async (projectInfo: { mostMs?: number } = {}) => {
  const file = path.join(dir, "demo.aitrack");
  if (!existsSync(file)) await writeFile(file, serializeProject(ProjectFileSchema.parse({ format: "aitrack", version: 1, project: { id: "demo", name: "Demo" }, settings: { repoPath: "shop" }, agents: [{ id: "a", name: "A" }], tasks: [] })));
  app = await startServer({ port: 0, dataDir: path.join(dir, "data"), projects: [file], watch: false, cloud: false, projectInfo: { path: async () => bin, ...projectInfo } });
  key = app.manager.list()[0]!.key;
};
const call = async (method: "GET" | "POST", token = app!.controlToken, k = key) => {
  const res = await fetch(`${app!.url}/api/projects/${k}/project-info${method === "POST" ? "/update" : ""}`, { method, headers: { "content-type": "application/json", ...(token && { "x-aitrack-token": token }) }, ...(method === "POST" && { body: "{}" }) });
  return { status: res.status, state: (await res.json()) as ProjectInfoState };
};
const settled = async () => {
  for (;;) {
    const { state } = await call("GET");
    if (!state.updating) return state;
    await new Promise((r) => setTimeout(r, 20));
  }
};
const update = async () => (await call("POST"), settled());

describe("in the app", () => {
  it("collects only when asked, keeps it with its date, and has it when the app opens again", async () => {
    await put({ "package.json": '{"dependencies":{"react":"19.3.1"}}' });
    await start();
    expect(await call("GET")).toEqual({ status: 200, state: { info: null, updating: false } });
    expect(opened.filter((f) => f.startsWith(code))).toEqual([]);
    expect(await call("POST")).toMatchObject({ status: 202, state: { info: null, updating: true } });
    const first = await settled();
    expect(first.info!.tech.map((x) => x.name)).toEqual(["JavaScript", "react"]);

    await put({ "package.json": '{"dependencies":{"react":"20.0.0"}}' });
    expect((await call("GET")).state).toEqual(first);
    const second = await update();
    expect(second.info!.tech[1]!.versions).toEqual(["20.0.0"]);
    expect(Date.parse(second.info!.at)).toBeGreaterThan(Date.parse(first.info!.at));

    await app!.close();
    opened.length = 0;
    await start();
    expect((await call("GET")).state).toEqual(second);
    expect(opened.filter((f) => f.startsWith(code))).toEqual([]);
    expect((await stat(path.join(dir, "data/project-info", `${key}.json`))).mode & 0o777).toBe(0o600);
  }, WAIT);

  it("begins no second collection while one goes on", async () => {
    repository();
    await gh();
    await put({ "gh/wait": "" }, dir);
    await start();
    for (let i = 0; i < 5; i += 1) expect((await call("POST")).state.updating).toBe(true);
    await expect.poll(calls, { timeout: WAIT }).toHaveLength(1);
    await call("POST");
    await rm(path.join(dir, "gh/wait"));
    expect((await settled()).info!.runs.branches.map((b) => b.name)).toEqual(["main", "work"]);
    expect(await calls()).toHaveLength(3);
  }, WAIT);

  it("never calls older information the new one: who asks right before the end is told to ask again", async () => {
    await put({ "package.json": '{"name":"one","description":"One."}' });
    await start();
    await update();
    await put({ "package.json": '{"name":"two","description":"Two."}' });
    const file = path.join(dir, "data/project-info", `${key}.json`);
    // The information is read, and only then the collection ends.
    const late: ProjectInfoState[] = [];
    repository();
    await gh();
    await put({ "gh/wait": "" }, dir);
    await call("POST");
    await expect.poll(calls, { timeout: WAIT }).toHaveLength(1);
    const kept = await readFile(file, "utf8");
    before = async (at) => {
      if (at !== file) return;
      before = undefined;
      await rm(path.join(dir, "gh/wait"));
      await expect.poll(async () => (await stat(file)).size !== kept.length, { timeout: WAIT }).toBe(true);
      await new Promise((r) => setTimeout(r, 100));
    };
    late.push((await call("GET")).state);
    expect(late[0]!.updating).toBe(true);
    expect((await settled()).info!.about).toBe("Two.");
  }, WAIT);

  it("keeps the older information and its date when it does not work, and says why", async () => {
    await put({ "package.json": '{"name":"shop"}' });
    await start();
    const good = await update();
    expect(good.failed).toBeUndefined();

    await rm(code, { recursive: true });
    const gone = await update();
    expect(gone).toEqual({ info: good.info, updating: false, failed: { at: expect.any(String), why: "noFolder", folder: code } });

    // The result cannot be written: a folder is in its place.
    await mkdir(code);
    const file = path.join(dir, "data/project-info", `${key}.json`);
    const kept = await readFile(file, "utf8");
    await rm(file);
    await mkdir(path.join(file, "x"), { recursive: true });
    expect((await update()).failed).toMatchObject({ why: "failed" });
    await rm(file, { recursive: true });
    await writeFile(file, kept);

    await app!.close();
    repository();
    await gh();
    await put({ "gh/wait": "" }, dir);
    await start({ mostMs: 300 });
    expect(await update()).toEqual({ info: good.info, updating: false, failed: { at: expect.any(String), why: "slow" } });
    await rm(path.join(dir, "gh/wait"));
    await app!.close();
    await start();
    expect((await update()).failed).toBeUndefined();
  }, WAIT);

  it("keeps what GitHub said before, with its time, while GitHub cannot be asked", async () => {
    repository();
    await gh({ main: [run("CI", "success", "2026-12-24T10:00:00Z")] });
    await start();
    const before = (await update()).info!;
    await put({ "gh/fail.sh": "echo 'error connecting to api.github.com' >&2; exit 1" }, dir);
    const { info } = await update();
    expect(info!.runs).toEqual({ ...before.runs, problem: "offline" });
    expect(Date.parse(info!.at)).toBeGreaterThan(Date.parse(before.at));
    // Not of another repository.
    git("remote", "set-url", "origin", "https://github.com/acme/other.git");
    expect((await update()).info!.runs).toEqual({ repo: "github.com/acme/other", problem: "offline", branches: [] });
  }, WAIT);

  it("answers nobody without the app's key, and knows no other project", async () => {
    await put({ "package.json": '{"name":"shop"}' });
    await start();
    const chats = (await readFile(path.join(dir, "data/chat-key"), "utf8")).trim();
    for (const method of ["GET", "POST"] as const) {
      for (const token of ["", "0".repeat(48), chats]) expect((await call(method, token)).status, `${method} ${token.length}`).toBe(401);
      for (const other of ["p-000000000000", "..%2f..%2fregistry", "__proto__"]) expect((await call(method, undefined, other)).status, `${method} ${other}`).toBe(404);
    }
    expect((await call("GET")).state.info).toBeNull();
    expect(existsSync(path.join(dir, "data/project-info"))).toBe(false);
  }, WAIT);

  it("takes a damaged file for none", async () => {
    await start();
    await put({ [`data/project-info/${key}.json`]: '{"v":1,"at":' }, dir);
    expect((await call("GET")).state.info).toBeNull();
    expect(readProjectInfo({ v: 2 })).toBeNull();
  }, WAIT);
});
