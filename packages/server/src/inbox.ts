import { constants, type Stats } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { gitRoot, gitWorktrees } from "./repo.ts";

/**
 * The folders in which chats leave report files. Whoever made the project, or a chat that may write in its own folder
 * only, decides what lies there, and the tracker may do more than they: so it reads and moves files in the inbox and
 * nowhere else, follows no link, and gives what it puts away a name that no program takes for its settings.
 */

/** Used when the project says nothing. */
export const INBOX = ".aitrack/inbox";

export interface Inbox {
  /** The checkout, or the folder of the project's file. */
  root: string;
  dir: string;
}

/** The inbox in this folder. Null: the project names a place that is not in it. */
function inboxIn(root: string, inboxDir: string): Inbox | null {
  const rel = path.normalize(inboxDir).replace(/[\\/]+$/, "");
  if (rel === "." || rel === "" || rel === ".." || rel.startsWith(`..${path.sep}`)) return null;
  // In a home folder, or above it, what lies beside the project is not the project's.
  const wide = `${homedir()}${path.sep}`.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
  if (wide && rel !== path.normalize(INBOX)) return null;
  return { root, dir: path.join(root, rel) };
}

/**
 * The inboxes that are looked through: of the repository holding the project file, and of every worktree of
 * `settings.repoPath` (relative to the project file).
 */
export function discoverInboxes(projectFile: string, inboxDir: string, repoPath?: string): Inbox[] {
  const fileDir = path.dirname(path.resolve(projectFile));
  const roots = new Set<string>([gitRoot(fileDir) ?? fileDir]);
  if (repoPath) {
    const repo = path.resolve(fileDir, repoPath);
    roots.add(repo);
    for (const tree of gitWorktrees(repo)) roots.add(tree);
  }
  return [...roots].flatMap((root) => inboxIn(root, inboxDir) ?? []);
}

/** Whether a folder lies where its name says, with no link on the way from the root. */
async function isItself(root: string, dir: string): Promise<boolean> {
  try {
    return (await realpath(dir)) === path.join(await realpath(root), path.relative(root, dir)) && (await lstat(dir)).isDirectory();
  } catch {
    return false;
  }
}

export interface InboxFile {
  file: string;
  text: string;
  /** When it was written. */
  at: number;
}

/** Reads pending report files (*.json) from an inbox, oldest first. */
export async function readInbox({ root, dir }: Inbox, maxBytes = 256 * 1024): Promise<InboxFile[]> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  if (!names.length || !(await isItself(root, dir))) return [];
  const files: { file: string; stat: Stats }[] = [];
  for (const name of names) {
    const file = path.join(dir, name);
    // Not a link, a folder or a pipe; and it may have vanished meanwhile.
    const stat = await lstat(file).catch(() => null);
    if (stat?.isFile()) files.push({ file, stat });
  }
  files.sort((a, b) => a.stat.mtimeMs - b.stat.mtimeMs);
  const out: InboxFile[] = [];
  for (const { file, stat } of files) {
    if (stat.size > maxBytes) {
      out.push({ file, text: "", at: stat.mtimeMs });
      continue;
    }
    try {
      const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        out.push({ file, text: await handle.readFile("utf8"), at: stat.mtimeMs });
      } finally {
        await handle.close();
      }
    } catch {
      // Ignore; it will be retried on the next scan.
    }
  }
  return out;
}

/**
 * Moves a processed report file to `processed/` or `rejected/` next to it, as "<name>.txt": were one of these folders
 * exchanged for a link at this very moment, a file of that name still changes no program's settings.
 */
export async function archiveInboxFile({ root, dir }: Inbox, file: string, ok: boolean, error?: string): Promise<void> {
  const target = path.join(dir, ok ? "processed" : "rejected");
  await mkdir(target).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== "EEXIST") throw e;
  });
  if (!(await isItself(root, target))) throw new Error(`Report files cannot be put away: ${target} is not a folder of its own (a link?).`);
  const dest = path.join(target, `${path.basename(file)}.txt`);
  await rename(file, dest);
  // "wx": into a new file only, never through a link.
  if (!ok && error) await writeFile(path.join(target, `${path.basename(file)}.error.txt`), error + "\n", { encoding: "utf8", flag: "wx" }).catch(() => undefined);
}
