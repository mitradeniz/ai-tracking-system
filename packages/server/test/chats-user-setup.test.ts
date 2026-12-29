import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * How the setup of the chats' own user waits for its services (macos/chats-user/wait.sh). The setup itself makes users
 * and needs root, so its functions are tried alone, with the real programs of the way and services of this user.
 */
const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../macos/chats-user");
const python = spawnSync("python3", ["-c", "import sys; sys.exit(sys.version_info < (3, 9))"]).status === 0;
const me = userInfo().username;

/** Runs a program with a terminal as its input, output and errors, as in the person's window. */
const WINDOW = `
import os, pty, sys
pid, fd = pty.fork()
if pid == 0:
    os.execvp(sys.argv[1], sys.argv[1:])
while True:
    try:
        data = os.read(fd, 4096)
    except OSError:
        break
    if not data:
        break
    os.write(1, data)
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
`;

describe.skipIf(!python || process.platform === "win32")("the setup of the chats' own user waits", { timeout: 60_000 }, () => {
  let dir: string;
  let way: string;
  const ends: (() => void)[] = [];

  /** Runs a piece of the setup, as the setup does (set -euo pipefail), and says what it printed and how long it took. */
  const setup = (script: string, wait = 30, window = false) =>
    new Promise<{ code: number | null; out: string; ms: number }>((done) => {
      const from = Date.now();
      const all = `set -euo pipefail\nDRY=0\nPY="$(command -v python3)"\ncd "$1"\n. ./names.sh\n. ./wait.sh\nWAIT=${wait}\nroot() { "$@"; }\nway="$2"\nme="$3"\n${script}`;
      const bash = ["bash", "-c", all, "bash", here, way, me];
      const [program, ...args] = window ? ["python3", "-I", "-c", WINDOW, ...bash] : bash;
      const child = spawn(program!, args, { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
      let out = "";
      for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (out += d));
      child.on("close", (code) => done({ code, out: out.replaceAll("\r\n", "\n"), ms: Date.now() - from }));
    });
  const starter = () => {
    const child: ChildProcess = spawn("python3", ["-I", path.join(here, "starter.py"), String(process.getuid!()), "--listen", path.join(dir, "ask"), "--myself"], { stdio: "ignore" });
    ends.push(() => child.kill("SIGKILL"));
  };
  const program = (name: string, text: string) => {
    writeFileSync(path.join(dir, name), text);
    chmodSync(path.join(dir, name), 0o755);
  };
  /** A socket that is there, with somebody behind it who takes the question and says nothing. */
  const silent = async (): Promise<Server> => {
    const server = createServer(() => {});
    await new Promise<void>((r) => server.listen(path.join(dir, "ask"), r));
    ends.push(() => server.close());
    return server;
  };
  const ASK = 'wait_for "the service" answers "$way" "$me" && echo ready || echo "gave up"';

  beforeEach(() => {
    // A socket's path is short.
    dir = realpathSync(mkdtempSync(path.join(tmpdir(), "cs-")));
    way = path.join(dir, "as-chats");
    program("as-chats", `#!/bin/sh\nexec python3 -I "${here}/as-chats.py" --socket "${dir}/ask" "$@"\n`);
  });
  afterEach(() => {
    for (const end of ends.splice(0)) end();
    rmSync(dir, { recursive: true, force: true });
  });

  it("not at all when the service answers", async () => {
    starter();
    await setup(ASK);
    expect((await setup(ASK)).out).toBe("ready\n");
  });

  it("for a socket that comes late, and says so once", async () => {
    const running = setup(ASK);
    await new Promise((r) => setTimeout(r, 2500));
    starter();
    const { out, ms } = await running;
    expect(out).toBe("Waiting for the service (up to 30 seconds) ...\nready\n");
    expect(ms).toBeGreaterThan(2400);
  });

  it("for one that never comes only as long as it may", async () => {
    const { out, ms } = await setup(ASK, 2);
    expect(out).toBe("Waiting for the service (up to 2 seconds) ...\ngave up\n");
    expect(ms).toBeGreaterThan(1000);
    expect(ms).toBeLessThan(20_000);
  });

  it("also when a socket is there: an old one with nobody behind it is no answer", async () => {
    spawnSync("python3", ["-c", "import socket, sys; socket.socket(socket.AF_UNIX).bind(sys.argv[1])", path.join(dir, "ask")]);
    expect((await setup('[ -S "$(dirname "$way")/ask" ] && echo there\n' + ASK, 2)).out).toBe("there\nWaiting for the service (up to 2 seconds) ...\ngave up\n");
  });

  it("not forever for a service that takes the question and does not answer", async () => {
    await silent();
    const { out, ms } = await setup(ASK, 3);
    expect(out).toContain("gave up");
    expect(ms).toBeLessThan(25_000);
  });

  it("and does not take the answer of another user", async () => {
    starter();
    expect((await setup('wait_for "the service" answers "$way" somebody-else && echo ready || echo "gave up"', 2)).out).toContain("gave up");
  });

  it("until an old service is gone before it starts the new one", async () => {
    const log = path.join(dir, "log");
    // launchctl as it is with a service that takes its time: "bootout" returns at once, "print" still finds it for a while.
    const slow = (after: string) =>
      program("launchctl", `#!/bin/sh\necho "$1" >> "${log}"\ncase "$1" in print) [ ! -e "${dir}/out" ] || [ "$(grep -c print "${log}")" -lt ${after} ];; bootout) touch "${dir}/out"; exit 36;; esac\n`);
    slow("4");
    expect(await setup('end_service system/x.y && echo "start it"')).toMatchObject({ code: 0, out: "Waiting for the old service y to end (up to 30 seconds) ...\nstart it\n".replace("service y", "service x.y") });
    expect(readFileSync(log, "utf8").split("\n").filter(Boolean)).toEqual(["print", "bootout", "print", "print", "print"]);
    // One that never ends is not started a second time.
    rmSync(log);
    rmSync(path.join(dir, "out"));
    slow("999999");
    expect((await setup('end_service system/x.y && echo "start it" || echo "gave up"', 2)).out).toContain("gave up");
    // None there: nothing to end.
    rmSync(log);
    program("launchctl", `#!/bin/sh\necho "$1" >> "${log}"\nexit 113\n`);
    expect(await setup("end_service system/x.y")).toMatchObject({ code: 0, out: "" });
    expect(readFileSync(log, "utf8")).toBe("print\n");
  });

  it("and understands the answers in a Terminal window, where it is started", async () => {
    starter();
    writeFileSync(path.join(dir, "try"), "ok\n");
    const script = `[ -t 0 ] && [ -t 1 ] && [ -t 2 ] && echo "in a window"
${ASK}
for at in / /no/such/folder; do yes_or_no "$way" '/bin/ls "$1" >/dev/null 2>&1' "$at" && echo || echo "no answer"; done
[ "$(says "$way" /bin/cat "$(dirname "$way")/try")" = ok ] && echo "read it" || echo "read something else"`;
    await setup(ASK);
    expect(await setup(script, 30, true)).toMatchObject({ code: 0, out: "in a window\nready\nyes\nno\nread it\n" });
  });

  it("and takes a way that fails for no answer, not for a folder that is closed", async () => {
    const LOOK = `yes_or_no "$way" '/bin/ls "$1" >/dev/null 2>&1' "$at" && echo || echo "no answer"`;
    expect((await setup(`at=/\n${LOOK}`)).out).toBe("no answer\n");
    starter();
    await setup(ASK);
    expect((await setup(`at=/\n${LOOK}\nat=/no/such/folder\n${LOOK}`)).out).toBe("yes\nno\n");
  });
});
