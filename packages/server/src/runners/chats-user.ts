import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { chmod, mkdir, open, readFile, rm, writeFile } from "node:fs/promises";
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

/** What the manager gets for one look: a text, or the end of a file of the app's. */
export type Given = { name: string } & ({ text: string } | { from: string });
/** So much of a file it gets at most: images are smaller, and of a long log the end counts. */
const MOST_GIVEN = 12 * 1024 * 1024;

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

  private mustBeHere(): void {
    if (!this.here) throw new HttpError(409, `The chats' own macOS user is not set up on this computer. ${REPAIR}, or turn the setting off for this project.`);
  }

  /** Asks as that user. Fails with what is wrong, in words for the person. */
  async look(programs: string[], folders: string[]): Promise<ChatsLook> {
    this.mustBeHere();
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

  /** What that user may read of the app's, and not write. One place for each data folder, which itself is closed to it. */
  private get open(): string {
    return path.join(this.place, "for-chats", createHash("sha256").update(path.resolve(this.dataDir)).digest("hex").slice(0, 12));
  }

  /** What these chats report with. */
  files(chats: ChatFiles): ChatFiles {
    const dir = this.open;
    return { ...chats, tell: path.join(dir, "tell"), keyFile: path.join(dir, "chat-key") };
  }

  /** Puts them there. The folder belongs to the chats' group, which may read and not write. */
  async writeFiles(chats: ChatFiles): Promise<void> {
    const { tell, keyFile } = this.files(chats);
    const dir = await this.folder();
    await writeTell(dir);
    const key = await readFile(chats.keyFile, "utf8");
    if ((await readFile(keyFile, "utf8").catch(() => null)) !== key) await writePrivateAtomic(keyFile, key);
    for (const [file, mode] of [[tell, 0o750], [`${tell}.mjs`, 0o640], [keyFile, 0o640]] as const) await chmod(file, mode);
  }

  /** A folder there. It belongs to the chats' group, which may read and not write. */
  private async folder(...names: string[]): Promise<string> {
    let at = this.open;
    for (const name of ["", ...names]) {
      at = path.join(at, name);
      await mkdir(at, { recursive: true, mode: 0o750 });
      await chmod(at, 0o750);
    }
    return at;
  }

  /** Where the manager finds what it is given for a look at this project. */
  given(project: string): string {
    return path.join(this.open, "manager", project);
  }

  /**
   * Copies of what the manager needs for one look, and nothing else: the data folder stays closed. The chats share that
   * user and could read them too, so they are there only as long as the look goes on (takeBack).
   */
  async give(project: string, files: Given[]): Promise<void> {
    this.mustBeHere();
    await this.takeBack(project);
    const dir = await this.folder("manager", project);
    for (const f of files) {
      const at = path.join(dir, path.basename(f.name));
      const what = "text" in f ? f.text : await endOf(f.from);
      if (what === null) continue;
      await writeFile(at, what, { mode: 0o640 });
      await chmod(at, 0o640);
    }
  }

  /** Of one project, or of all: what an app that ended in the middle of a look left. */
  async takeBack(project = ""): Promise<void> {
    await rm(this.given(project), { recursive: true, force: true });
  }
}

/** The end of a file, as much of it as is given; null when it is not there. */
async function endOf(file: string): Promise<Buffer | null> {
  try {
    const f = await open(file, "r");
    try {
      const { size } = await f.stat();
      const from = Math.max(0, size - MOST_GIVEN);
      const bytes = Buffer.alloc(size - from);
      const { bytesRead } = await f.read(bytes, 0, bytes.length, from);
      return bytes.subarray(0, bytesRead);
    } finally {
      await f.close();
    }
  } catch {
    return null;
  }
}
