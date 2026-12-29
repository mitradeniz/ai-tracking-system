import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The way a program goes to the chats' own user and back (macos/chats-user). Here both ends are this user, so it shows
 * that starting, reading, stopping and windows work as without it; that the two are kept apart is tried with two
 * users (scripts/trial/chats-user).
 */
const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../macos/chats-user");
const python = spawnSync("python3", ["-c", "import sys; sys.exit(sys.version_info < (3, 9))"]).status === 0;

const until = async (what: () => boolean, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) if (what()) return true;
  return false;
};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe.skipIf(!python || process.platform === "win32")("the way to the chats' own user", () => {
  // A socket's path is short.
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "cu-")));
  const socket = path.join(dir, "ask");
  let starter: ChildProcess;
  const as = (...args: string[]) => ["-I", path.join(here, "as-chats.py"), "--socket", socket, ...args];
  const run = (args: string[], options: { input?: string; env?: Record<string, string> } = {}) =>
    spawnSync("python3", as("--in", dir, "--", ...args), { encoding: "utf8", input: options.input ?? "", env: { ...process.env, ...options.env }, timeout: 20_000 });

  beforeAll(async () => {
    starter = spawn("python3", ["-I", path.join(here, "starter.py"), String(process.getuid!()), "--listen", socket, "--myself"], { stdio: "inherit" });
    expect(await until(() => existsSync(socket))).toBe(true);
  });
  afterAll(() => {
    starter.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  });

  it("gives the program its arguments, its input and its folder, and brings back what it says and its code", () => {
    const odd = ["two words", "", "'\"$HOME", "satır\nsonu", "--in"];
    const r = run(["sh", "-c", 'pwd; cat; for a in "$@"; do printf "[%s]" "$a"; done; echo oops >&2; exit 7', "sh", ...odd], { input: "typed\n" });
    expect(r.stdout).toBe(`${dir}\ntyped\n${odd.map((a) => `[${a}]`).join("")}`);
    expect(r.stderr).toBe("oops\n");
    expect(r.status).toBe(7);
  });

  it("takes a long prompt and a long answer", () => {
    const long = "ğ".repeat(300_000);
    expect(run(["cat"], { input: long }).stdout).toBe(long);
    expect(run(["sh", "-c", 'printf %s "${#1}"', "sh", "x".repeat(120_000)]).stdout).toBe("120000");
  });

  it("takes nothing of this user's environment along but what the tracker sets", () => {
    const r = run(["env"], { env: { AITRACK_CHAT: "web", AITRACK_CHAT_TOKEN: "p.t", GH_TOKEN: "made-up", SSH_AUTH_SOCK: "/x", ANTHROPIC_API_KEY: "made-up", AITRACK_DATA_DIR: "/x", LC_ALL: "C", PATH: `/somewhere:${process.env.PATH}` } });
    const env = Object.fromEntries(r.stdout.split("\n").map((l) => [l.split("=")[0], l.slice(l.indexOf("=") + 1)]));
    expect(env).toMatchObject({ AITRACK_CHAT: "web", AITRACK_CHAT_TOKEN: "p.t", LC_ALL: "C" });
    for (const name of ["GH_TOKEN", "SSH_AUTH_SOCK", "ANTHROPIC_API_KEY", "AITRACK_DATA_DIR"]) expect(env).not.toHaveProperty(name);
    expect(env.PATH).not.toContain("/somewhere");
  });

  it("says what is missing: the program, the folder, the service", () => {
    expect(run(["no-such-program"])).toMatchObject({ status: 127, stderr: expect.stringContaining("no-such-program was not found") });
    const gone = spawnSync("python3", as("--in", "/no/such/folder", "--", "true"), { encoding: "utf8" });
    expect(gone).toMatchObject({ status: 126, stderr: expect.stringContaining("/no/such/folder") });
    const none = spawnSync("python3", [path.join(here, "as-chats.py"), "--socket", path.join(dir, "none"), "--", "true"], { encoding: "utf8" });
    expect(none).toMatchObject({ status: 125, stderr: expect.stringContaining("not set up") });
  });

  it("tells who it is, and which programs and folders it can use", () => {
    const r = spawnSync("python3", as("--look", "--program", "sh", "--program", "no-such-program", "--folder", dir, "--folder", "/no/such/folder"), { encoding: "utf8" });
    expect(JSON.parse(r.stdout)).toMatchObject({ uid: process.getuid!(), programs: { sh: expect.stringMatching(/\/sh$/), "no-such-program": null }, folders: { [dir]: "write", "/no/such/folder": null } });
  });

  /** A chat with a program below it, in a session of its own as the app starts one; "stubborn": that one heeds no request to end. */
  const chat = async (stubborn: boolean) => {
    const note = path.join(dir, `pids-${Math.random().toString(36).slice(2)}`);
    const child = spawn("python3", as("--in", dir, "--", "sh", "-c", `sh -c '${stubborn ? 'trap "" TERM HUP; ' : ""}while :; do sleep 0.1; done' & echo "$$ $!" > '${note}'; wait`), { detached: true, stdio: "pipe" });
    const ended = new Promise<{ code: number | null; signal: string | null }>((resolve) => child.on("close", (code, signal) => resolve({ code, signal })));
    expect(await until(() => existsSync(note) && readFileSync(note, "utf8").trim().split(" ").length === 2)).toBe(true);
    return { child, ended, pids: readFileSync(note, "utf8").trim().split(" ").map(Number) };
  };

  it("stops the chat with all it started, as the app stops one", async () => {
    const { child, ended, pids } = await chat(false);
    process.kill(-child.pid!, "SIGTERM");
    expect((await ended).code).toBe(128 + 15);
    expect(await until(() => !pids.some(alive))).toBe(true);
  });

  it("ends what heeds no request too", async () => {
    const { child, ended, pids } = await chat(true);
    process.kill(-child.pid!, "SIGTERM");
    await ended;
    expect(await until(() => !pids.some(alive))).toBe(true);
  });

  it("ends the chat when the one who asked is ended hard", async () => {
    const { child, ended, pids } = await chat(true);
    process.kill(-child.pid!, "SIGKILL");
    await ended;
    expect(await until(() => !pids.some(alive))).toBe(true);
  });

  it("gives the program in a window a terminal of its own, with the window's size, and passes keys on", () => {
    const script = `
import json, os, pty, select, struct, fcntl, termios, sys, time
pid, fd = pty.fork()
if pid == 0:
    time.sleep(0.3)
    print("OUT", os.ttyname(0), flush=True)
    os.execvp("python3", ["python3"] + json.loads(sys.argv[1]))
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("4H", 33, 101, 0, 0))
seen, typed, end = b"", 0, time.time() + 15
while time.time() < end:
    if select.select([fd], [], [], 0.1)[0]:
        try: data = os.read(fd, 65536)
        except OSError: break
        if not data: break
        seen += data
    if typed == 0 and b"READY" in seen:
        os.write(fd, b"hello\\r"); typed = 1
    if typed == 1 and b"GOT hello" in seen:
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("4H", 40, 120, 0, 0)); time.sleep(0.3); os.write(fd, b"\\x03"); typed = 2
_, status = os.waitpid(pid, 0)
print(json.dumps({"seen": seen.decode(), "code": os.waitstatus_to_exitcode(status)}))
`;
    const inner = `echo IN $(tty); stty size; echo READY; read line; echo "GOT $line"; trap 'stty size; exit 5' INT; while :; do sleep 0.1; done`;
    const r = spawnSync("python3", ["-c", script, JSON.stringify(as("--in", dir, "--", "sh", "-c", inner))], { encoding: "utf8", timeout: 20_000 });
    const { seen, code } = JSON.parse(r.stdout) as { seen: string; code: number };
    expect(seen).toContain("33 101");
    expect(seen).toContain("GOT hello");
    expect(seen).toContain("40 120");
    expect(code).toBe(5);
    const name = (what: string) => new RegExp(`${what} (/dev/\\S+)`).exec(seen)?.[1];
    expect(name("IN")).toBeTruthy();
    expect(name("IN")).not.toBe(name("OUT"));
  });

  it("does not run as the person unless a test says so", () => {
    const r = spawnSync("python3", [path.join(here, "starter.py"), String(process.getuid!()), "--listen", path.join(dir, "other")], { encoding: "utf8", timeout: 5000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("not as the person");
  });
});
