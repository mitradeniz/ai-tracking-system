import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { blockingChanges, checkForUpdates, findRepo, installedCommit, readProgress, startUpdate } from "../src/updater.ts";

const dirs: string[] = [];
const temp = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "aitrack-upd-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

/** A "GitHub" remote plus two clones: the installed one and one that pushes new versions. */
function setup() {
  const root = temp();
  const remote = path.join(root, "remote.git");
  git(root, "init", "--bare", "-q", remote);
  const dev = path.join(root, "dev");
  git(root, "clone", "-q", remote, dev);
  writeFileSync(path.join(dev, "update-macos.command"), "#!/bin/bash\n");
  writeFileSync(path.join(dev, "package-lock.json"), "{}\n");
  git(dev, "add", ".");
  git(dev, "commit", "-q", "-m", "first");
  git(dev, "push", "-q", "-u", "origin", "main");
  const app = path.join(root, "app");
  git(root, "clone", "-q", remote, app);
  const publish = (subject: string) => {
    writeFileSync(path.join(dev, `${subject}.txt`), subject);
    git(dev, "add", ".");
    git(dev, "commit", "-q", "-m", subject);
    git(dev, "push", "-q");
  };
  return { root, app, publish };
}

/**
 * For the tests that work with real clones: they start up to about 40 git processes, one after another. That takes
 * a second on an idle computer and can take longer than vitest's 5 seconds on a busy one.
 */
const WITH_GIT = { timeout: 120_000 };

const opts = (repo: string | null) => ({ repo, platform: "darwin", packaged: true });

describe("updater", () => {
  it("ignores a lone package-lock.json change", () => {
    expect(blockingChanges(" M package-lock.json")).toEqual([]);
    expect(blockingChanges(" M package-lock.json\n M src/a.ts")).toHaveLength(2);
    expect(blockingChanges("")).toEqual([]);
  });

  it("finds the clone from install.json", WITH_GIT, () => {
    const { app } = setup();
    const data = temp();
    expect(findRepo(data)).toBeNull();
    writeFileSync(path.join(data, "install.json"), JSON.stringify({ repo: app }));
    expect(findRepo(data)).toBe(app);
    writeFileSync(path.join(data, "install.json"), JSON.stringify({ repo: temp() }));
    expect(findRepo(data)).toBeNull();
  });

  it("reports current, available and the new commits", WITH_GIT, async () => {
    const { app, publish } = setup();
    const none = await checkForUpdates(opts(null));
    expect(none).toMatchObject({ state: "unsupported", reason: "no-repo" });
    expect(await checkForUpdates(opts(app))).toMatchObject({ state: "current", behind: 0, ahead: 0, branch: "main", upstream: "origin/main" });
    publish("second");
    publish("third");
    const info = await checkForUpdates(opts(app));
    expect(info).toMatchObject({ state: "available", behind: 2, ahead: 0 });
    expect(info.commits.map((c) => c.subject)).toEqual(["third", "second"]);
    expect(info.current?.subject).toBe("first");
    expect(await checkForUpdates({ ...opts(app), platform: "linux" })).toMatchObject({ state: "unsupported", reason: "not-mac" });
    expect(await checkForUpdates({ ...opts(app), packaged: false })).toMatchObject({ state: "unsupported", reason: "dev" });
  });

  it("blocks on local changes, diverged history and a branch without upstream", WITH_GIT, async () => {
    const { app, publish } = setup();
    publish("second");
    writeFileSync(path.join(app, "package-lock.json"), '{"changed":true}\n');
    expect((await checkForUpdates(opts(app))).state).toBe("available");
    writeFileSync(path.join(app, "update-macos.command"), "#!/bin/bash\necho changed\n");
    const dirty = await checkForUpdates(opts(app));
    expect(dirty).toMatchObject({ state: "blocked", reason: "local-changes" });
    expect(dirty.detail).toContain("update-macos.command");
    git(app, "checkout", "--", ".");
    writeFileSync(path.join(app, "local.txt"), "mine");
    git(app, "add", ".");
    git(app, "commit", "-q", "-m", "local");
    expect(await checkForUpdates(opts(app))).toMatchObject({ state: "blocked", reason: "diverged", ahead: 1, behind: 1 });
    git(app, "switch", "-q", "-c", "topic");
    expect(await checkForUpdates(opts(app))).toMatchObject({ state: "blocked", reason: "no-upstream" });
  });

  it("offers code that an earlier update fetched and did not install", WITH_GIT, async () => {
    const { app, publish } = setup();
    const installed = git(app, "rev-parse", "--short", "HEAD").trim();
    publish("second");
    publish("third");
    git(app, "pull", "-q", "--ff-only");
    expect(await checkForUpdates({ ...opts(app), installed })).toMatchObject({
      state: "available",
      behind: 2,
      ahead: 0,
      current: { sha: installed, subject: "first" },
      commits: [{ subject: "third" }, { subject: "second" }],
    });
    // Together with what came to GitHub since.
    publish("fourth");
    expect(await checkForUpdates({ ...opts(app), installed })).toMatchObject({ state: "available", behind: 3 });
    git(app, "pull", "-q", "--ff-only");
    expect(await checkForUpdates({ ...opts(app), installed: git(app, "rev-parse", "HEAD").trim() })).toMatchObject({ state: "current", behind: 0 });
    // A commit the clone does not know (another branch or clone): the clone counts, as without a record.
    expect(await checkForUpdates({ ...opts(app), installed: "0123456" })).toMatchObject({ state: "current", current: { subject: "fourth" } });
    // The person's own commits are not offered as an update.
    writeFileSync(path.join(app, "local.txt"), "mine");
    git(app, "add", ".");
    git(app, "commit", "-q", "-m", "local");
    expect(await checkForUpdates({ ...opts(app), installed })).toMatchObject({ state: "current", ahead: 1, behind: 0 });
  });

  it("reads the installed commit, and only a commit", () => {
    const data = temp();
    expect(installedCommit(data)).toBeUndefined();
    for (const [commit, expected] of [["a30cd27", "a30cd27"], ["", undefined], ["local", undefined], ["--output=x", undefined], [7, undefined]] as const) {
      writeFileSync(path.join(data, "install.json"), JSON.stringify({ commit }));
      expect(installedCommit(data)).toBe(expected);
    }
  });

  it("reads progress without colour codes", () => {
    const data = temp();
    expect(readProgress(data)).toEqual({ state: "idle", log: [], message: undefined, at: undefined, from: undefined, to: undefined });
    writeFileSync(path.join(data, "update-status.json"), JSON.stringify({ state: "running", message: "2/4  Building", from: "abc", to: "def" }));
    writeFileSync(path.join(data, "update.log"), "\u001b[1mChecking\u001b[0m\n\n2/4  Building\n");
    expect(readProgress(data)).toMatchObject({ state: "running", message: "2/4  Building", from: "abc", to: "def", log: ["Checking", "2/4  Building"] });
  });
  it("says that an update failed when its updater is gone", () => {
    const data = temp();
    const write = (status: object) => writeFileSync(path.join(data, "update-status.json"), JSON.stringify(status));
    const now = new Date().toISOString();
    write({ state: "running", message: "2/4  Building", at: now, pid: process.pid });
    expect(readProgress(data)).toMatchObject({ state: "running" });
    const gone = spawnSync(process.execPath, ["-e", ""]).pid;
    write({ state: "running", message: "2/4  Building", at: now, to: "def", pid: gone });
    expect(readProgress(data)).toMatchObject({ state: "failed", message: "The update stopped before it was done.", at: now, to: "def" });
    // The computer was started again since: the process id means nothing any more.
    write({ state: "running", message: "2/4  Building", at: "2001-01-01T00:00:00Z", pid: process.pid });
    expect(readProgress(data).state).toBe("failed");
    write({ state: "done", message: "Installed def", at: now, pid: gone });
    expect(readProgress(data).state).toBe("done");
  });
});

/**
 * The real scripts, in a clone and a home folder made for the test. In the clone the installer is a stand-in that only
 * writes what the real one writes; where the real one runs, npm is a stand-in that never lets it past its first step.
 */
describe.skipIf(process.platform === "win32")("the update scripts", () => {
  const source = path.resolve(import.meta.dirname, "../../..");
  const INSTALLER = `#!/bin/bash
commit="$(git rev-parse --short HEAD)"
echo "$AITRACK_FROM $AITRACK_TO" >>"$HOME/installs"
printf '{"repo":"%s","app":"x","commit":"%s","installedAt":"x"}\\n' "$PWD" "$commit" >"$HOME/.aitrack/install.json"
printf '{"state":"done","message":"Installed %s","at":"2026-01-01T00:00:00Z","from":"","to":""}\\n' "$commit" >"$HOME/.aitrack/update-status.json"
`;

  function scripts(installer = INSTALLER) {
    const { root, app, publish } = setup();
    const dev = path.join(root, "dev");
    copyFileSync(path.join(source, "update-macos.command"), path.join(dev, "update-macos.command"));
    writeFileSync(path.join(dev, "install-macos.command"), installer);
    for (const f of ["update-macos.command", "install-macos.command"]) chmodSync(path.join(dev, f), 0o755);
    publish("scripts");
    git(app, "pull", "-q", "--ff-only");
    const home = path.join(root, "home");
    const data = path.join(home, ".aitrack");
    mkdirSync(data, { recursive: true });
    const head = () => git(app, "rev-parse", "--short", "HEAD").trim();
    const install = (commit: string) => writeFileSync(path.join(data, "install.json"), `{"repo":"${app}","app":"x","commit":"${commit}","installedAt":"x"}\n`);
    install(head());
    const env = { ...process.env, HOME: home, AITRACK_UNATTENDED: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
    const run = (script = "update-macos.command", more: NodeJS.ProcessEnv = {}) =>
      spawnSync("/bin/bash", [path.join(app, script)], { env: { ...env, ...more }, encoding: "utf8", timeout: 60_000 });
    const status = () => JSON.parse(readFileSync(path.join(data, "update-status.json"), "utf8")) as { state: string; message: string; pid?: number };
    const installs = () => (existsSync(path.join(home, "installs")) ? readFileSync(path.join(home, "installs"), "utf8").trim().split("\n") : []);
    return { root, dev, app, data, home, env, publish, head, install, run, status, installs };
  }

  /** Many commits at once, with long subjects: more than a pipe holds, so a reader that stops early is always noticed. */
  function publishMany(dev: string, n: number) {
    const subject = "x".repeat(1000);
    let stream = "";
    for (let i = 1; i <= n; i += 1) {
      const message = `change ${i} ${subject}`;
      stream += `commit refs/heads/main\ncommitter t <t@example.com> ${1_700_000_000 + i} +0000\ndata ${message.length}\n${message}\n`;
      if (i === 1) stream += "from refs/heads/main^0\n";
    }
    execFileSync("git", ["fast-import", "--quiet"], { cwd: dev, input: stream });
    git(dev, "push", "-q", "origin", "main");
  }

  it("gets to the installer with more than 20 changes", WITH_GIT, () => {
    const s = scripts();
    const before = s.head();
    publishMany(s.dev, 300);
    const r = s.run();
    expect(r.status, r.stderr).toBe(0);
    expect(s.head()).not.toBe(before);
    expect(s.installs()).toEqual([`${before} ${s.head()}`]);
    expect(s.status()).toMatchObject({ state: "done", message: `Installed ${s.head()}` });
    expect(r.stdout.match(/^[0-9a-f]+ change \d+/gm)).toHaveLength(20);
  });

  it("installs what an earlier update fetched and did not install, once", WITH_GIT, () => {
    const s = scripts();
    const before = s.head();
    s.publish("second");
    git(s.app, "pull", "-q", "--ff-only");
    expect(s.run().status).toBe(0);
    expect(s.installs()).toEqual([`${before} ${s.head()}`]);
    expect(s.run().stdout).toContain("already up to date");
    expect(s.status()).toMatchObject({ state: "current" });
    expect(s.installs()).toHaveLength(1);
    // An installed commit that this clone does not have.
    s.install("0123456");
    expect(s.run().status).toBe(0);
    expect(s.installs()[1]).toBe(`0123456 ${s.head()}`);
    // No record: only what the pull brings.
    rmSync(path.join(s.data, "install.json"));
    s.run();
    expect(s.installs()).toHaveLength(2);
  });

  it("says that it failed however the updater stops", WITH_GIT, async () => {
    // A git of the test's own, for a step that fails without a message and for one that never ends.
    const s = scripts();
    s.publish("second");
    const functions = path.join(s.root, "functions.sh");
    writeFileSync(functions, 'git() { if [ "$1 ${2:-}" = "rev-parse HEAD" ]; then return 3; fi; command git "$@"; }\n');
    expect(s.run("update-macos.command", { BASH_ENV: functions }).status).toBe(3);
    expect(s.status()).toMatchObject({ state: "failed", message: "The update stopped before it was done." });
    expect(readProgress(s.data)).toMatchObject({ state: "failed" });

    for (const signal of ["TERM", "HUP", "INT"]) {
      writeFileSync(functions, `git() { if [ "$1" = pull ]; then kill -${signal} $$; fi; command git "$@"; }\n`);
      writeFileSync(path.join(s.data, "update-status.json"), "{}");
      expect(s.run("update-macos.command", { BASH_ENV: functions }).status, signal).toBeGreaterThan(128);
      expect(s.status(), signal).toMatchObject({ state: "failed" });
    }
    expect(s.installs()).toEqual([]);

    // Killed: the script cannot write anything, the app sees that it is gone.
    writeFileSync(functions, 'git() { if [ "$1" = pull ]; then kill -KILL $$; fi; command git "$@"; }\n');
    s.run("update-macos.command", { BASH_ENV: functions });
    expect(s.status()).toMatchObject({ state: "running" });
    expect(readProgress(s.data)).toMatchObject({ state: "failed", message: "The update stopped before it was done." });
  });

  it("says that it failed however the installer stops", WITH_GIT, () => {
    const s = scripts(readFileSync(path.join(source, "install-macos.command"), "utf8"));
    s.publish("second");
    const functions = path.join(s.root, "functions.sh");
    // Nothing of this may reach the computer the test runs on: every command that builds or installs is a stand-in.
    const none = "uname() { echo Darwin; }\nnode() { echo 22.12.0; }\n" + ["npx", "ditto", "codesign", "osascript", "ps", "open", "xattr", "hdiutil", "find", "rm"].map((c) => `${c}() { exit 99; }\n`).join("");
    const stops: [string, string][] = [
      ["return 1", "Installation stopped because a step failed (see the messages above)."],
      ["kill -TERM $$", "The installation stopped before it was done."],
      ['echo "$not_set"', "The installation stopped before it was done."],
    ];
    for (const [how, message] of stops) {
      writeFileSync(functions, `${none}npm() { ${how}; }\n`);
      writeFileSync(path.join(s.data, "update-status.json"), "{}");
      expect(s.run("update-macos.command", { BASH_ENV: functions }).status, how).not.toBe(0);
      expect(s.status(), how).toMatchObject({ state: "failed", message });
    }
  });

  describe("the installer's last step", () => {
    const NAME = "AI Tracking System.app";
    const NEW = `.${NAME.replace(".app", ".new.app")}`;
    const OLD = `.${NAME.replace(".app", ".old.app")}`;

    /** An app that can be started: it says which one it is, if all of it is there. */
    function makeApp(at: string, says: string) {
      mkdirSync(path.join(at, "Contents/MacOS"), { recursive: true });
      mkdirSync(path.join(at, "Contents/Resources"));
      writeFileSync(path.join(at, "Contents/Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleExecutable</key><string>app</string><key>CFBundleIdentifier</key><string>test.aitrack</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>
`);
      writeFileSync(path.join(at, "Contents/MacOS/app"), '#!/bin/bash\ncat "$(dirname "$0")/../Resources/says"\n', { mode: 0o755 });
      writeFileSync(path.join(at, "Contents/Resources/says"), says);
    }

    /** The real installer in a folder of its own that stands for Applications. Nothing it runs reaches this computer's own. */
    function installer() {
      const s = scripts();
      const applications = path.join(s.root, "Applications");
      mkdirSync(applications);
      const real = readFileSync(path.join(source, "install-macos.command"), "utf8");
      const text = real.replace('\ndest_dir="/Applications"\n', `\ndest_dir="${applications}"\n`).replace(/^.*\/lsregister -f .*$/m, "");
      const left = text.split("\n").filter((l) => !l.trim().startsWith("#") && /\/Applications|lsregister/.test(l) && !l.includes(applications));
      // What is left of it: the folder in the home folder, which is the test's own, and the disk image.
      expect(left.filter((l) => !/HOME\/Applications|stage|warning: ad hoc|"\/Applications\/\$APP_NAME.app" "\$commit"/i.test(l))).toEqual([]);
      writeFileSync(path.join(s.dev, "install-macos.command"), text);
      s.publish("installer");
      const functions = path.join(s.root, "functions.sh");
      const log = path.join(s.root, "log");
      const target = path.join(applications, NAME);
      /** The app that runs, as `ps` tells it: the old one goes on for so many looks after it was asked to quit. */
      const state = (name: string) => path.join(s.root, name);
      const go = (more = "", script = "install-macos.command", { looks = 1, prepare = (_app: string) => {} } = {}) => {
        rmSync(path.join(s.app, "apps"), { recursive: true, force: true });
        mkdirSync(path.join(s.app, "apps/desktop"), { recursive: true });
        makeApp(path.join(s.root, "built.app"), "new");
        prepare(path.join(s.root, "built.app"));
        for (const f of [log, state("slept")]) writeFileSync(f, "");
        for (const f of ["old-runs", "new-runs", "asked"]) rmSync(state(f), { force: true });
        if (existsSync(target)) writeFileSync(state("old-runs"), `${looks}\n`);
        writeFileSync(functions, `
uname() { echo Darwin; }
node() { echo 22.12.0; }
npm() { :; }
npx() { mkdir -p release/mac && mv "${path.join(s.root, "built.app")}" "release/mac/${NAME}"; }
ditto() { cp -R "$1" "$2"; }
xattr() { :; }
codesign() { :; }
ps() {
  if [ -e "${state("old-runs")}" ]; then
    local left="$(cat "${state("old-runs")}")"
    if [ "$left" -gt 0 ]; then
      echo "${target}/Contents/MacOS/AI Tracking System"
      if [ -e "${state("asked")}" ]; then echo $((left - 1)) >"${state("old-runs")}"; fi
    else
      echo ended >>"${log}"
      command rm "${state("old-runs")}"
    fi
  fi
  if [ -e "${state("new-runs")}" ]; then echo "${target}/Contents/MacOS/AI Tracking System"; fi
}
osascript() { echo quit >>"${log}"; : >"${state("asked")}"; }
sleep() { echo "$1" >>"${state("slept")}"; command sleep 0.01; }
# As the app does: a second one ends at once while the first is there.
open() { echo "open $1" >>"${log}"; [ -e "${state("old-runs")}" ] || : >"${state("new-runs")}"; }
${more}`);
        writeFileSync(path.join(s.data, "update-status.json"), "{}");
        const r = s.run(script, { BASH_ENV: functions });
        rmSync(path.join(s.root, "built.app"), { recursive: true, force: true });
        return r;
      };
      const start = () => execFileSync(path.join(target, "Contents/MacOS/app"), { encoding: "utf8" });
      const slept = () => readFileSync(state("slept"), "utf8").split("\n").reduce((sum, n) => sum + Number(n), 0);
      return { ...s, applications, target, go, start, state, slept, there: () => readdirSync(applications).sort(), log: () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean) };
    }

    it("leaves only the new app, also through the updater and the first time", WITH_GIT, () => {
      const s = installer();
      git(s.app, "pull", "-q", "--ff-only");
      const first = s.go();
      expect(first.status, first.stderr).toBe(0);
      expect([s.there(), s.start()]).toEqual([[NAME], "new"]);

      writeFileSync(path.join(s.target, "Contents/Resources/says"), "old");
      writeFileSync(path.join(s.target, "Contents/Resources/only-in-the-old-one"), "");
      s.install("0123456");
      const r = s.go("", "update-macos.command");
      expect(r.status, r.stderr).toBe(0);
      expect([s.there(), s.start()]).toEqual([[NAME], "new"]);
      expect(existsSync(path.join(s.target, "Contents/Resources/only-in-the-old-one"))).toBe(false);
      expect(s.log()).toEqual(["quit", "ended", `open ${s.target}`]);
      expect(s.status()).toEqual(expect.objectContaining({ state: "done", message: `Installed ${s.head()}` }));
      expect(installedCommit(s.data)).toBe(s.head());
    });

    it("keeps the old app when a step fails or is interrupted", WITH_GIT, () => {
      const s = installer();
      git(s.app, "pull", "-q", "--ff-only");
      makeApp(s.target, "old");
      const half = 'mkdir -p "$2/Contents" && echo half >"$2/Contents/Info.plist"';
      // Each one: how it stops, whether the app that runs was asked to quit, and the message.
      const stops: [string, boolean, RegExp][] = [
        [`ditto() { ${half}; echo "No space left on device" >&2; return 1; }`, false, /could not be copied/],
        [`ditto() { ${half}; kill -TERM $$; }`, false, /stopped before it was done/],
        [`ditto() { ${half}; kill -HUP $$; }`, false, /stopped before it was done/],
        ["codesign() { echo refused >&2; return 1; }", false, /could not be signed/],
        ["codesign() { kill -TERM $$; }", false, /stopped before it was done/],
        [`sleep() { until [ -e "${s.state("asked")}" ]; do command sleep 0.01; done; kill -INT $$; }`, true, /stopped before it was done/],
        // The old one is aside already, and the new one does not get into its place.
        [`mv() { case "$1" in *.new.app) return 1 ;; esac; command mv "$@"; }`, true, /a step failed/],
        [`mv() { command mv "$@"; case "$2" in *.old.app) kill -TERM $$ ;; esac; }`, true, /stopped before it was done/],
      ];
      for (const [how, quit, message] of stops) {
        const r = s.go(how);
        expect(r.status, how).not.toBe(0);
        expect([s.there(), s.start()], how).toEqual([[NAME], "old"]);
        expect(s.log().filter((l) => l !== "ended"), how).toEqual(quit ? ["quit"] : []);
        expect(s.status(), how).toMatchObject({ state: "failed", message: expect.stringMatching(message) });
      }
    });

    /** Notes when the old app is moved away. */
    const SWAP = (log: string) => `mv() { case "$2" in *.old.app) echo swap >>"${log}" ;; esac; command mv "$@"; }`;

    it("waits for an old app that takes its time to quit, and only then replaces and opens", WITH_GIT, () => {
      const s = installer();
      git(s.app, "pull", "-q", "--ff-only");
      makeApp(s.target, "old");
      const r = s.go(SWAP(s.state("log")), undefined, { looks: 60 });
      expect(r.status, r.stderr).toBe(0);
      // Half a second between two looks: some 30 seconds.
      expect(s.slept()).toBeGreaterThan(25);
      expect(s.log()).toEqual(["quit", "ended", "swap", `open ${s.target}`]);
      expect([s.there(), s.start()]).toEqual([[NAME], "new"]);
      expect(s.status()).toMatchObject({ state: "done", message: `Installed ${s.head()}` });
    });

    it("gives up on an app that does not quit: it is not killed, nothing is replaced, and it says so", WITH_GIT, () => {
      const s = installer();
      git(s.app, "pull", "-q", "--ff-only");
      makeApp(s.target, "old");
      s.install("0123456");
      const r = s.go('kill() { echo "kill $*" >>"$HOME/kills"; }', undefined, { looks: 1_000_000 });
      expect(r.status).toBe(1);
      expect(s.slept()).toBe(60);
      expect(s.log()).toEqual(["quit"]);
      expect(existsSync(path.join(s.home, "kills"))).toBe(false);
      expect([s.there(), s.start()]).toEqual([[NAME], "old"]);
      expect(s.status()).toMatchObject({ state: "failed", message: expect.stringMatching(/did not quit within 60 seconds, so the new version was not installed\. Quit it yourself/) });
      // The next update offers it again.
      expect(installedCommit(s.data)).toBe("0123456");
    });

    it("opens again when the app did not start or ended at once, three times at most", WITH_GIT, () => {
      const s = installer();
      git(s.app, "pull", "-q", "--ff-only");
      makeApp(s.target, "old");
      const nth = (n: number, other: string) => `open() { echo "open $1" >>"${s.state("log")}"; if [ "$(grep -c open "${s.state("log")}")" -ge ${n} ]; then : >"${s.state("new-runs")}"; else ${other}; fi; }`;
      const opens = () => s.log().filter((l) => l === `open ${s.target}`).length;
      // Nothing came of it, or macOS refused it.
      for (const other of [":", "return 1"]) {
        const r = s.go(nth(2, other));
        expect([r.status, opens()], r.stderr).toEqual([0, 2]);
        expect(s.status()).toMatchObject({ state: "done", message: `Installed ${s.head()}` });
      }
      // It was there, and gone a moment later.
      const gone = `sleep() { echo "$1" >>"${s.state("slept")}"; if [ "$1" = 5 ] && [ "$(grep -c open "${s.state("log")}")" -lt 3 ]; then command rm "${s.state("new-runs")}"; fi; }`;
      expect([s.go(gone).status, opens()]).toEqual([0, 3]);
      expect(s.status()).toMatchObject({ state: "done", message: `Installed ${s.head()}` });
      // Never: it is installed, and has to be opened by hand.
      const never = s.go(nth(99, ":"));
      expect([never.status, opens()]).toEqual([0, 3]);
      expect(s.slept()).toBeLessThan(60);
      expect([s.there(), s.start()]).toEqual([[NAME], "new"]);
      expect(installedCommit(s.data)).toBe(s.head());
      expect(s.status()).toMatchObject({ state: "done", message: `Installed ${s.head()}. The app did not open by itself: open it from ${s.applications}.` });
      expect(never.stdout).toContain("it did not open by itself. Open it from there");
      expect(never.stdout).not.toContain("Done.");
    });

    it.skipIf(process.platform !== "darwin")("waits for the installed app only, with real processes: not for another copy, nor for a command that names it", WITH_GIT, () => {
      const s = installer();
      git(s.app, "pull", "-q", "--ff-only");
      // A program that runs for a while, under the app's own name.
      const program = (app: string) => path.join(app, "Contents/MacOS/AI Tracking System");
      const runs = (app: string) => symlinkSync("/bin/sleep", program(app));
      const started: number[] = [];
      const background = (command: string, ...args: string[]) => {
        const pid = Number(execFileSync("/bin/bash", ["-c", '"$@" >/dev/null 2>&1 & echo $!', "x", command, ...args], { encoding: "utf8" }));
        started.push(pid);
        return pid;
      };
      const alive = (pid: number) => {
        try {
          return process.kill(pid, 0);
        } catch {
          return false;
        }
      };
      const other = path.join(s.root, "elsewhere", NAME);
      for (const app of [s.target, other]) {
        makeApp(app, "old");
        runs(app);
      }
      try {
        const [old, copy, words] = [background(program(s.target), "60"), background(program(other), "60"), background("/bin/bash", "-c", "sleep 60; :", program(s.target))];
        // The old one needs three seconds to end; the new one starts as the app does, only when no other is there.
        const r = s.go(`unset -f ps sleep
osascript() { echo quit >>"${s.state("log")}"; sleep 3; kill ${old}; echo ended >>"${s.state("log")}"; }
${SWAP(s.state("log"))}
open() { echo "open $1" >>"${s.state("log")}"; if kill -0 ${old} 2>/dev/null; then return 0; fi; "$1/Contents/MacOS/AI Tracking System" 60 >/dev/null 2>&1 & echo $! >"${s.state("pid")}"; }`, undefined, { prepare: runs });
        started.push(Number(readFileSync(s.state("pid"), "utf8")));
        expect(r.status, r.stderr).toBe(0);
        expect(s.log()).toEqual(["quit", "ended", "swap", `open ${s.target}`]);
        expect(s.status()).toMatchObject({ state: "done", message: `Installed ${s.head()}` });
        expect([old, copy, words, started[3]!].map(alive)).toEqual([false, true, true, true]);
        // The other copy alone is no reason to ask anybody to quit.
        process.kill(started[3]!);
        rmSync(s.target, { recursive: true });
        expect(s.go("unset -f ps").status).toBe(0);
        expect(s.log().filter((l) => l === "quit")).toEqual([]);
      } finally {
        for (const pid of started) if (alive(pid)) process.kill(pid);
      }
    });

    it("clears up after an installer that was killed", WITH_GIT, () => {
      const s = installer();
      git(s.app, "pull", "-q", "--ff-only");
      makeApp(s.target, "old");
      // While it copied: the old app is not touched.
      s.go('ditto() { mkdir -p "$2/Contents"; kill -KILL $$; }');
      expect([s.there(), s.start()]).toEqual([[NEW, NAME].sort(), "old"]);
      // Between the two renames, the only moment without an app: the next run puts it back before anything else.
      s.go(`mv() { command mv "$@"; case "$2" in *.old.app) kill -KILL $$ ;; esac; }`);
      expect(s.there()).toEqual([NEW, OLD].sort());
      expect(s.go("ditto() { return 1; }").status).not.toBe(0);
      expect([s.there(), s.start()]).toEqual([[NAME], "old"]);
      // And one that succeeds leaves nothing of it.
      renameSync(s.target, path.join(s.applications, OLD));
      expect(s.go().status).toBe(0);
      expect([s.there(), s.start()]).toEqual([[NAME], "new"]);
    });

    it.skipIf(process.platform !== "darwin")("is signed under the hidden name and stays valid under its own, with the tools of macOS", WITH_GIT, () => {
      const s = installer();
      git(s.app, "pull", "-q", "--ff-only");
      makeApp(s.target, "old");
      // A note of Finder on a file, with which codesign refuses it.
      const note = `ditto() { command ditto "$1" "$2" && command xattr -wx com.apple.FinderInfo ${"41".repeat(32)} "$2/Contents/MacOS/app"; }`;
      const r = s.go(`unset -f xattr codesign\n${note}`);
      expect(r.status, r.stderr).toBe(0);
      expect([s.there(), s.start()]).toEqual([[NAME], "new"]);
      execFileSync("codesign", ["--verify", "--deep", "--strict", s.target], { stdio: "pipe" });
    });
  });

  it("is started by the app and followed to its end", WITH_GIT, async () => {
    const s = scripts('#!/bin/bash\nexit 7\n');
    s.publish("second");
    writeFileSync(path.join(s.data, "update-status.json"), JSON.stringify({ state: "failed", message: "the one before", at: new Date().toISOString() }));
    const home = process.env.HOME;
    process.env.HOME = s.home;
    try {
      startUpdate(s.app, s.data);
    } finally {
      process.env.HOME = home;
    }
    // The result of the update before is gone at once.
    expect(readProgress(s.data)).toMatchObject({ state: "running", message: "" });
    for (let i = 0; i < 600 && readProgress(s.data).state === "running"; i += 1) await new Promise((r) => setTimeout(r, 50));
    // This installer ended without a word.
    expect(readProgress(s.data)).toMatchObject({ state: "failed", message: "The update stopped before it was done." });
    expect(readProgress(s.data).log.join("\n")).toContain("Updating");
  });
});
