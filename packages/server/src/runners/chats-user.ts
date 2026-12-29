import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { chmod, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { HttpError, type ChatFiles } from "../manager.ts";
import { gitCommonDir, gitRoot } from "../repo.ts";
import { writePrivateAtomic } from "../store.ts";
import { writeTell } from "../tell.ts";

/**
 * Chats that run as a macOS user of their own (docs/chats-user.md): a project's setting, off unless the person turns it
 * on. Their programs are then started through "as-chats", which takes input, output, signals and the exit code there
 * and back. A project with it on never falls back to the person's user: what is missing is said, and no chat starts.
 */

/** Where macos/chats-user/setup.command puts it (names.sh has the same). */
const PLACE = "/Library/Application Support/AITracking";

export interface ChatsLook {
  uid: number;
  user: string;
  home: string;
  /** Where each program is for that user; null when it is not there. */
  programs: Record<string, string | null>;
  /** What that user may do in each folder. */
  folders: Record<string, "write" | "read" | null>;
}

/** Takes variables from its input, up to an empty line, and then becomes the program. */
const WITH_VARIABLES = 'while IFS= read -r v && [ -n "$v" ]; do export "$v"; done; exec "$@"';

/** Programs the app itself asks as that user, as git and gh. */
export interface AskedAs {
  chats: ChatsUser;
  look: ChatsLook;
}

const REPAIR = "Run macos/chats-user/setup.command (docs/chats-user.md)";

/** Who git takes the repository of this folder to belong to; undefined when there is none. */
function repositoryOwner(dir: string): number | undefined {
  const root = gitRoot(dir);
  if (!root) return undefined;
  try {
    return statSync(gitCommonDir(root) ?? path.join(root, ".git")).uid;
  } catch {
    return undefined;
  }
}

export class ChatsUser {
  constructor(
    private readonly dataDir: string,
    private readonly place = PLACE,
    /** The person's own user id. Tests, where both are one user, give another. */
    private readonly person: number | undefined = process.getuid?.(),
  ) {}

  private get program(): string {
    return path.join(this.place, "as-chats");
  }

  /** Whether the setup was run on this computer. */
  get here(): boolean {
    return existsSync(this.program);
  }

  /** What goes in front of a program and its arguments. It starts in the folder it is started in. */
  get through(): string[] {
    return [this.program, "--"];
  }

  /**
   * A program the app itself asks something, in a folder of that user. Its variables go in by its input ("input"): not
   * among the arguments, where other users of this computer could read them. Nothing else of the person's goes along.
   */
  asking(program: string, args: string[], cwd: string, variables: Record<string, string>): { file: string; args: string[]; input: string } {
    const lines = Object.entries(variables).map(([k, v]) => `${k}=${v.replace(/[\r\n\0].*$/s, "")}\n`);
    return { file: this.program, args: ["--in", cwd, "--", "/bin/sh", "-c", WITH_VARIABLES, "sh", program, ...args], input: `${lines.join("")}\n` };
  }

  /** Asks as that user. Fails with what is wrong, in words for the person. */
  async look(programs: string[], folders: string[]): Promise<ChatsLook> {
    if (!this.here) throw new HttpError(409, `The chats' own macOS user is not set up on this computer. ${REPAIR}, or turn the setting off for this project.`);
    const args = ["--look", ...programs.flatMap((p) => ["--program", p]), ...folders.flatMap((f) => ["--folder", f])];
    const said = await new Promise<string>((resolve, reject) =>
      execFile(this.program, args, { cwd: "/", timeout: 15_000, encoding: "utf8" }, (error, out, err) =>
        error ? reject(new HttpError(409, `The chats' own macOS user does not answer. ${REPAIR} again. ${err.trim().slice(0, 300)}`.trim())) : resolve(out),
      ),
    );
    const look = JSON.parse(said) as ChatsLook;
    // Set up wrongly, it would keep nothing apart.
    if (look.uid === this.person || look.uid === 0) throw new HttpError(409, `The chats' own macOS user is not one of its own (${look.user}). ${REPAIR} again.`);
    return look;
  }

  /** Why a chat cannot work in this folder as that user, or undefined. */
  refuses(dir: string, may: ChatsLook["folders"][string] | undefined, writes = true): string | undefined {
    if (!may) return `The chats' own macOS user cannot open ${dir}. Choose a folder in its Projects folder (docs/chats-user.md).`;
    if (writes && may !== "write") return `The chats' own macOS user cannot write in ${dir}. Choose a folder in its Projects folder (docs/chats-user.md).`;
    // git works for the person in a repository of theirs, and follows its settings and hooks, which a chat could write.
    if (repositoryOwner(dir) === this.person) return `The repository in ${dir} belongs to you, not to the chats' own macOS user: what a chat writes in its git settings could run as you. Clone it with as-chats (docs/chats-user.md).`;
    return undefined;
  }

  /** What these chats report with: the person's own data folder is closed to them. One place for each data folder. */
  files(chats: ChatFiles): ChatFiles {
    const dir = path.join(this.place, "for-chats", createHash("sha256").update(path.resolve(this.dataDir)).digest("hex").slice(0, 12));
    return { ...chats, tell: path.join(dir, "tell"), keyFile: path.join(dir, "chat-key") };
  }

  /** Puts them there. The folder belongs to the chats' group, which may read and not write. */
  async writeFiles(chats: ChatFiles): Promise<void> {
    const { tell, keyFile } = this.files(chats);
    const dir = path.dirname(tell);
    await mkdir(dir, { recursive: true, mode: 0o750 });
    await chmod(dir, 0o750);
    await writeTell(dir);
    const key = await readFile(chats.keyFile, "utf8");
    if ((await readFile(keyFile, "utf8").catch(() => null)) !== key) await writePrivateAtomic(keyFile, key);
    for (const [file, mode] of [[tell, 0o750], [`${tell}.mjs`, 0o640], [keyFile, 0o640]] as const) await chmod(file, mode);
  }
}
