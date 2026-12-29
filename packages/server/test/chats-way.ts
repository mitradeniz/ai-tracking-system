import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ChatsUser } from "../src/runners/chats-user.ts";
import { shq } from "../src/runners/terminal.ts";

/**
 * The way to the chats' own macOS user (docs/chats-user.md) for tests: the real as-chats and starter, with this user at
 * both ends. What went through it is written down. The person has another id here.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const hasPython = process.platform !== "win32" && spawnSync("python3", ["-c", "import sys; sys.exit(sys.version_info < (3, 9))"]).status === 0;
const me = process.getuid?.() ?? -1;

export async function startWay(dir: string) {
  const place = path.join(dir, "place");
  const ask = path.join(place, "ask");
  const log = path.join(dir, "went");
  await mkdir(path.join(place, "for-chats"), { recursive: true });
  await writeFile(path.join(place, "as-chats"), `#!/bin/sh\nprintf '%s\\n' "$*" >> ${shq(log)}\nexec python3 -I ${shq(path.join(root, "macos/chats-user/as-chats.py"))} --socket ${shq(ask)} "$@"\n`, { mode: 0o755 });
  const starter = spawn("python3", ["-I", path.join(root, "macos/chats-user/starter.py"), String(me), "--listen", ask, "--myself"], { stdio: "inherit" });
  for (const end = Date.now() + 10_000; !existsSync(ask); await new Promise((r) => setTimeout(r, 25))) if (Date.now() > end) throw new Error("the starter did not begin");
  return {
    place,
    /** "programs": what that user has by these names, in the place of what is installed here. */
    user(dataDir: string, programs: Record<string, string | null> = {}): ChatsUser {
      const user = new ChatsUser(dataDir, place, me + 1);
      const look = user.look.bind(user);
      user.look = async (names, folders) => {
        const said = await look(names, folders);
        for (const name of names) if (name in programs) said.programs[name] = programs[name]!;
        return said;
      };
      return user;
    },
    /** How as-chats was called, one line for each time. */
    went: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []),
    /** The service does not run any more; with "all" the setup was never made. */
    async breaks(all = false): Promise<void> {
      starter.kill("SIGKILL");
      if (all) await rename(path.join(place, "as-chats"), path.join(place, "gone"));
    },
    stop: () => void starter.kill("SIGKILL"),
  };
}
export type Way = Awaited<ReturnType<typeof startWay>>;
