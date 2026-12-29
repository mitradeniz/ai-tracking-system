import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ChatsUser, type OtherUser } from "../src/runners/chats-user.ts";
import { ManagerUser } from "../src/runners/manager-user.ts";
import type { RunManager } from "../src/runners/runs.ts";
import { shq } from "../src/runners/terminal.ts";

/**
 * The ways to the chats' own macOS user and to the manager's (docs/chats-user.md) for tests: the real as-chats and
 * starter, with this user at all ends. What went through each is written down. The person has another id here.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const hasPython = process.platform !== "win32" && spawnSync("python3", ["-c", "import sys; sys.exit(sys.version_info < (3, 9))"]).status === 0;
const me = process.getuid?.() ?? -1;

type Programs = Record<string, string | null>;

async function oneWay(dir: string, place: string, name: string, socket: string) {
  const ask = path.join(place, socket);
  const log = path.join(dir, `went-${name}`);
  const program = path.join(place, name);
  await writeFile(program, `#!/bin/sh\nprintf '%s\\n' "$*" >> ${shq(log)}\nexec python3 -I ${shq(path.join(root, "macos/chats-user/as-chats.py"))} --socket ${shq(ask)} "$@"\n`, { mode: 0o755 });
  const starter = spawn("python3", ["-I", path.join(root, "macos/chats-user/starter.py"), String(me), "--listen", ask, "--myself"], { stdio: "inherit" });
  for (const end = Date.now() + 10_000; !existsSync(ask); await new Promise((r) => setTimeout(r, 25))) if (Date.now() > end) throw new Error("the starter did not begin");
  return {
    /** How it was called, one line for each time. */
    went: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []),
    /** The service does not run any more; with "all" the setup was never made. */
    async breaks(all = false): Promise<void> {
      starter.kill("SIGKILL");
      if (all) await rename(program, path.join(place, `gone-${name}`));
    },
    stop: () => void starter.kill("SIGKILL"),
  };
}

/** "programs": what that user has by these names, in the place of what is installed here. */
function having<U extends OtherUser>(user: U, programs: Programs): U {
  const look = user.look.bind(user);
  user.look = async (names, folders) => {
    const said = await look(names, folders);
    for (const name of names) if (name in programs) said.programs[name] = programs[name]!;
    return said;
  };
  return user;
}

export async function startWay(dir: string) {
  const place = path.join(dir, "place");
  await mkdir(path.join(place, "for-chats"), { recursive: true });
  await mkdir(path.join(place, "for-manager"));
  const chats = await oneWay(dir, place, "as-chats", "ask");
  const manager = await oneWay(dir, place, "as-manager", "ask-manager");
  return {
    place,
    ...chats,
    /** The way to the manager's user alone. */
    manager,
    user: (dataDir: string, programs: Programs = {}): ChatsUser => having(new ChatsUser(dataDir, place, me + 1), programs),
    managerUser: (dataDir: string, programs: Programs = {}): ManagerUser => having(new ManagerUser(dataDir, place, me + 1, userInfo().username), programs),
    /** Has an app use both. */
    use(runs: RunManager, dataDir: string, programs: Programs = {}): void {
      runs.chatsUser = this.user(dataDir, programs);
      runs.managerUser = this.managerUser(dataDir, programs);
    },
    stop(): void {
      chats.stop();
      manager.stop();
    },
  };
}
export type Way = Awaited<ReturnType<typeof startWay>>;
