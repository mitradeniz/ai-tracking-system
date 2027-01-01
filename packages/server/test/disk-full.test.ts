import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, constants, existsSync, openSync, readFileSync, writeSync } from "node:fs";
import { chmod, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isRelay, RELAY, sessionOf } from "../src/runners/terminal.ts";
import { turnEnded } from "../src/runners/models.ts";
import { TerminalWindows, type LiveWindow } from "../src/runners/windows.ts";

/**
 * A window's relay when the disk is full, or when the relay itself breaks: the real relay in a terminal of its own.
 * No disk is filled: what writes in the relay gets the error the system would give, while the file "disk-full" is there.
 */
const python = ["/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/usr/bin/python3"].find((p) => existsSync(p));
const LONG = 20_000;

/** Stands before the relay's last line, main(). "broken" there ends its loop with an error nobody thought of. */
const FAKES = String.raw`
import builtins, errno
_there = lambda name: os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), name))
def _room():
    if _there("disk-full"):
        raise OSError(errno.ENOSPC, "No space left on device")
class _File:
    def __init__(self, f):
        self.f = f
    def write(self, data):
        _room()
        return self.f.write(data)
    def __getattr__(self, name):
        return getattr(self.f, name)
    def __enter__(self):
        return self
    def __exit__(self, *_):
        self.f.close()
def open(name, mode="r", *args, **more):
    if mode[0] in "wax" and not os.path.exists(name):
        _room()
    return _File(builtins.open(name, mode, *args, **more))
class select:
    import select as real
    @staticmethod
    def select(*args):
        if _there("broken"):
            raise RuntimeError("made to break")
        return select.real.select(*args)
`;

/** A terminal around the relay: what it shows goes to "seen", and "press" is typed in it. */
const DRIVER = String.raw`import fcntl, os, pty, select, struct, sys, termios
work, *argv = sys.argv[1:]
pid, fd = pty.fork()
if pid == 0:
    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("4H", 40, 100, 0, 0))
    os.execv(argv[0], argv)
seen = open(work + "/seen", "ab", buffering=0)
while True:
    if os.path.exists(work + "/press"):
        os.write(fd, open(work + "/press", "rb").read())
        os.unlink(work + "/press")
    if not select.select([fd], [], [], 0.05)[0]:
        continue
    try:
        data = os.read(fd, 4096)
    except OSError:
        break
    if not data:
        break
    seen.write(data)
os.waitpid(pid, 0)
`;

/**
 * Answers each line it is given, and ends in order at "bye". It draws its screen anew when its window changes: in
 * Python, as some versions of bash do so only once they have read a line.
 */
const ANSWERS = `exec ${python} -u -c '
import os, signal, sys
signal.signal(signal.SIGWINCH, lambda *_: os.write(1, b"drawn anew\\n"))
open(sys.argv[1], "w").write(str(os.getpid()) + "\\n")
os.write(1, b"ready\\n")
for line in iter(sys.stdin.readline, ""):
    if line.strip() == "bye":
        sys.exit(3)
    os.write(1, ("got:" + line).encode())
' "$(dirname "$0")/cli.pid"`;
/** Stands in for a Claude Code that does not end when its window is hung up. */
const STAYS = `trap '' HUP TERM\necho $$ > "$(dirname "$0")/cli.pid"\necho ready\nwhile true; do sleep 0.1; done`;

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function until(check: () => boolean, what: string, ms = LONG): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`waited ${ms} ms for: ${what}`);
    await new Promise((r) => setTimeout(r, 30));
  }
}

interface Session {
  at: (name: string) => string;
  read: (name: string) => string;
  /** What the tracker writes into the window. */
  tell: (text: string) => void;
  set: (name: string) => Promise<void>;
  unset: (name: string) => Promise<void>;
  relay: number;
  cli: number;
  over: Promise<unknown>;
}

describe.skipIf(!python)("a window on a full disk", () => {
  const drivers: ChildProcess[] = [];
  const pids: number[] = [];
  const works: string[] = [];
  afterEach(async () => {
    for (const pid of pids.splice(0)) if (alive(pid)) process.kill(pid, "SIGKILL");
    for (const d of drivers.splice(0)) d.kill("SIGKILL");
    for (const w of works.splice(0)) await rm(w, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  async function session(cli: string, before: string[] = []): Promise<Session> {
    const work = await mkdtemp(path.join(tmpdir(), "aitrack-full-"));
    works.push(work);
    const at = (name: string) => path.join(work, name);
    const read = (name: string) => (existsSync(at(name)) ? readFileSync(at(name), "utf8") : "");
    let relay = RELAY;
    for (const [was, now] of [["AGAIN_S = 2", "AGAIN_S = 0.2"], ["SURE_S = 10", "SURE_S = 0.5"], ["ENDS_S = 5", "ENDS_S = 0.5"]] as const) relay = relay.replace(was, now);
    expect(relay.endsWith("\nmain()\n")).toBe(true);
    await writeFile(at("relay.py"), `${relay.slice(0, -"main()\n".length)}${FAKES}\nmain()\n`);
    await writeFile(at("driver.py"), DRIVER);
    await writeFile(at("cli.sh"), `#!/bin/bash\n${cli}\n`);
    await chmod(at("cli.sh"), 0o755);
    for (const name of before) await writeFile(at(name), "");
    const child = spawn(python!, [at("driver.py"), work, python!, at("relay.py"), at("r-1"), "--", at("cli.sh")], { stdio: "ignore", env: { ...process.env, TERM_PROGRAM: "test" } });
    drivers.push(child);
    const over = new Promise((r) => child.on("close", r));
    await until(() => read("cli.pid").endsWith("\n") && read("seen").includes("ready"), "the session");
    const cliPid = Number(read("cli.pid"));
    pids.push(cliPid);
    await until(() => before.includes("disk-full") || read("r-1.relay") !== "", "the relay");
    const relayPid = Number(read("r-1.relay"));
    if (relayPid) pids.push(relayPid);
    return {
      at,
      read,
      tell: (text) => {
        const fd = openSync(at("r-1.in"), constants.O_WRONLY | constants.O_NONBLOCK);
        writeSync(fd, text);
        closeSync(fd);
      },
      set: (name) => writeFile(at(name), ""),
      unset: (name) => rm(at(name)),
      relay: relayPid,
      cli: cliPid,
      over,
    };
  }

  it("goes on drawing, takes keys and messages and ends in order; its record goes on once there is room", { timeout: 60_000 }, async () => {
    const s = await session(ANSWERS);
    await until(() => s.read("r-1.screen").includes("ready"), "the record");
    await s.set("disk-full");
    s.tell("one\r");
    await until(() => s.read("seen").includes("got:one"), "the answer to the tracker's message in the window");
    await writeFile(s.at("press.new"), "two\r");
    await rename(s.at("press.new"), s.at("press"));
    await until(() => s.read("seen").includes("got:two"), "the answer to what was typed in the window");
    expect(s.read("r-1.screen")).not.toContain("got:");
    // Told without a new file: on a full disk there may be no room for one.
    await until(() => existsSync(s.at("r-1.full")), "the mark");
    // Nothing is drawn any more: it still notices by itself that there is room, and has the chat draw its screen anew.
    await s.unset("disk-full");
    await until(() => !existsSync(s.at("r-1.full")), "the mark to go");
    await until(() => s.read("r-1.screen").includes("drawn anew"), "the screen drawn anew");
    s.tell("three\r");
    await until(() => s.read("r-1.screen").includes("got:three"), "the record going on");
    expect(s.read("r-1.screen")).not.toContain("got:one");
    s.tell("bye\r");
    await s.over;
    expect(s.read("r-1.exit")).toBe("3");
    for (const name of ["r-1.in", "r-1.relay", "r-1.full", "r-1.spare"]) expect(existsSync(s.at(name)), name).toBe(false);
  });

  it("starts on a full disk too, and is known to the tracker once there is room", { timeout: 60_000 }, async () => {
    const s = await session(ANSWERS, ["disk-full"]);
    await writeFile(s.at("press.new"), "one\r");
    await rename(s.at("press.new"), s.at("press"));
    await until(() => s.read("seen").includes("got:one"), "the answer to what was typed in the window");
    expect(s.read("r-1.relay")).toBe("");
    await s.unset("disk-full");
    await until(() => s.read("r-1.relay") !== "", "the relay's mark");
    pids.push(Number(s.read("r-1.relay")));
    await until(() => s.read("r-1.screen").includes("drawn anew"), "the record");
    s.tell("bye\r");
    await s.over;
    expect(s.read("r-1.exit")).toBe("3");
  });

  it("ends in order when not even its end can be written down", { timeout: 60_000 }, async () => {
    const s = await session(ANSWERS);
    await s.set("disk-full");
    s.tell("bye\r");
    await s.over;
    expect(alive(s.cli)).toBe(false);
    for (const name of ["r-1.exit", "r-1.in", "r-1.relay", "r-1.full", "r-1.spare"]) expect(existsSync(s.at(name)), name).toBe(false);
  });

  it("ends the session when the relay itself fails, also one that ignores that, and says why", { timeout: 60_000 }, async () => {
    const s = await session(STAYS);
    await s.set("broken");
    await s.over;
    expect(alive(s.cli)).toBe(false);
    expect(alive(s.relay)).toBe(false);
    expect(s.read("r-1.exit")).toBe("137");
    for (const name of ["r-1.screen", "seen"]) expect(s.read(name)).toContain("The window's relay failed (RuntimeError: made to break), so its session was ended.");
  });

  /** The tracker's side of a session: the window as it knows it. */
  async function tracked(s: Session): Promise<{ windows: TerminalWindows; w: LiveWindow }> {
    const windows = new TerminalWindows(path.dirname(s.at("r-1")));
    await writeFile(s.at("r-1.pid"), String(s.relay));
    const w = windows.add({ run: "r-1", key: "p", agent: "b", task: "T3", workdir: "/w", dirs: [], openedAt: new Date().toISOString() });
    w.relay = true;
    return { windows, w };
  }

  it("ends a session that does not end as asked only when nothing is left to do in it, and no other one", { timeout: 60_000 }, async () => {
    const [s, other] = await Promise.all([session(STAYS), session(STAYS)]);
    const { windows, w } = await tracked(s!);
    expect(await sessionOf(s!.relay, s!.at("r-1"))).toBe(s!.cli);
    // Another window's files: not its relay.
    expect(await isRelay(s!.relay, other!.at("r-1"))).toBe(false);
    expect(await sessionOf(s!.relay, other!.at("r-1"))).toBeNull();

    // At work: it stays.
    expect(await windows.close(w, 500)).toBe(false);
    expect(alive(s!.cli) && alive(s!.relay)).toBe(true);
    expect(w.closing).toBeUndefined();
    // It is given something to do in the moment it is to be ended: it stays too.
    let asked = 0;
    windows.mayEnd = () => (asked += 1) === 1;
    expect(await windows.close(w, 500)).toBe(false);
    expect(asked).toBe(2);
    expect(alive(s!.cli) && alive(s!.relay)).toBe(true);

    windows.mayEnd = (which) => which === w;
    expect(await windows.close(w, 500)).toBe(true);
    await s!.over;
    expect(alive(s!.cli) || alive(s!.relay)).toBe(false);
    expect(windows.list()).toEqual([]);
    expect(alive(other!.cli) && alive(other!.relay)).toBe(true);
  });

  it("takes what is written for a window on a full disk for unknown, not for quiet", { timeout: 60_000 }, async () => {
    const s = await session(ANSWERS);
    const { windows, w } = await tracked(s);
    w.busy = true;
    w.changedAt = Date.now() - 3600_000;
    expect(windows.settled(w)).toBe(true);
    await s.set("disk-full");
    s.tell("one\r");
    await until(() => windows.unkept(w), "the mark");
    w.unkept = true;
    expect(windows.settled(w)).toBe(false);
    expect(await windows.lineProblem(w)).toMatch(/^the disk is full/);
  });
});

describe("the end of a turn in a conversation's record", () => {
  const line = (o: object) => `${JSON.stringify(o)}\n`;
  const said = (stop: string | null, more: object = {}) => line({ type: "assistant", message: { stop_reason: stop }, ...more });
  const user = line({ type: "user", message: { content: "go" } });
  it.each([
    ["an answer that ends it", user + said("end_turn"), true],
    ["notes of Claude Code after it", user + said("end_turn") + line({ type: "system", subtype: "turn_duration" }), true],
    ["a helper agent at work after it", user + said("end_turn") + said("tool_use", { isSidechain: true }), true],
    ["a tool used", user + said("tool_use"), false],
    ["what a tool gave", user + said("tool_use") + user, false],
    ["a new message", said("end_turn") + user, false],
    ["an answer being written", user + said(null), false],
    ["a line cut short", said("end_turn") + '{"type":"assis', false],
    ["nothing", "", false],
  ])("%s", async (_, text, over) => {
    const dir = await mkdtemp(path.join(tmpdir(), "aitrack-turn-"));
    await writeFile(path.join(dir, "c.jsonl"), text);
    expect(turnEnded(path.join(dir, "c.jsonl"))).toBe(over);
    await rm(dir, { recursive: true, force: true });
  });
});
