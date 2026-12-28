import { chmod, lstat, mkdir, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { FILE_EXTENSION } from "@aitrack/core";

/**
 * What the app keeps is for its user only: a folder nobody else can open, files nobody else can read.
 * Whoever writes into the data folder gives these; a file that is there already keeps the rights it has.
 */
export const PRIVATE_DIR = 0o700;
export const PRIVATE_FILE = 0o600;

/** The app's own folders in the data folder, with all that is in them. */
const FOLDERS = ["events", "manager", "runs", "cloud", "project-info"];
/** Made by the app too, for what is not its own: the example project, Electron's data (which sees to its files itself). */
const FOLDERS_ALONE = ["example", "electron"];
/** The app's own files beside them, and what an interrupted write left of one ("<name>.….tmp"). */
const FILES = ["registry.json", "runners.json", "chat-actions.json", "models.json", "limits.json", "app-key", "control-token", "report-key", "chat-key", "tell", "tell.mjs", "install.json", "update-status.json", "update.log"];

/**
 * Takes the rights of others off what versions before this one wrote. Only what is the app's own: the
 * person may have given a folder with other things in it, and a project's file stays as it is wherever it
 * lies. No link is followed, so nothing outside is touched. Never throws: returns what could not be changed.
 */
export async function closeDataFolder(dataDir: string): Promise<string[]> {
  const failed: string[] = [];

  /** The kind of what is there now, closed to others; null when it is a link, a project's file or gone. */
  const close = async (at: string): Promise<"dir" | "file" | null> => {
    try {
      const s = await lstat(at);
      const dir = s.isDirectory();
      if (!dir && (!s.isFile() || at.endsWith(FILE_EXTENSION))) return null;
      // A launcher stays one that its user can start.
      const mode = s.mode & 0o777;
      const wanted = dir ? PRIVATE_DIR : mode & 0o700;
      if (mode !== wanted) await chmod(at, wanted);
      return dir ? "dir" : "file";
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") failed.push(at);
      return null;
    }
  };
  // A folder first, then what is in it: from then on nobody else can put a link in the place of a file.
  const closeAll = async (at: string): Promise<void> => {
    if ((await close(at)) !== "dir") return;
    for (const name of await readdir(at).catch(() => [])) await closeAll(path.join(at, name));
  };

  try {
    await mkdir(dataDir, { recursive: true, mode: PRIVATE_DIR });
    // The data folder itself may be a link: then the folder it names is the data folder.
    const root = await realpath(dataDir);
    await close(root);
    for (const name of await readdir(root)) {
      const at = path.join(root, name);
      if (FOLDERS.includes(name)) await closeAll(at);
      else if (FOLDERS_ALONE.includes(name)) await close(at);
      else if (FILES.some((f) => name === f || (name.startsWith(`${f}.`) && name.endsWith(".tmp")))) await close(at);
    }
  } catch {
    failed.push(dataDir);
  }
  return failed;
}
