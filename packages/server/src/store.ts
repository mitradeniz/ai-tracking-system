import { createHash } from "node:crypto";
import { appendFile, chmod, mkdir, readdir, readFile, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { EventSchema, type TrackEvent } from "@aitrack/core";
import { PRIVATE_DIR, PRIVATE_FILE } from "./private.ts";

export function defaultDataDir(): string {
  return process.env.AITRACK_DATA_DIR ?? path.join(homedir(), ".aitrack");
}

export interface RegistryEntry {
  key: string;
  filePath: string;
  addedAt: string;
  /** Shown at the top of the list. */
  pinned?: boolean;
  /** Position in the list, set when projects are reordered. */
  order?: number;
}

/** Stable key for a project file path. */
export function projectKey(filePath: string): string {
  return "p-" + createHash("sha1").update(path.resolve(filePath)).digest("hex").slice(0, 12);
}

/**
 * Temp files of atomic writes that never got renamed (the app quit, or two writes once shared one):
 * removed from these folders when they are older than an hour.
 */
export async function sweepTempFiles(dirs: string[], olderThanMs = 3_600_000): Promise<number> {
  let removed = 0;
  for (const dir of dirs) {
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!/\.\d+\.\d+(?:\.\d+)?\.tmp$/.test(name)) continue;
      const file = path.join(dir, name);
      try {
        if (Date.now() - (await stat(file)).mtimeMs < olderThanMs) continue;
        await unlink(file);
        removed += 1;
      } catch {
        // Gone already.
      }
    }
  }
  return removed;
}

/**
 * Whether a file is, or would be written, inside a folder. Told by the folders themselves, not by their
 * names: a link, or other capitals on a Mac's disk, lead to the same place.
 */
export async function insideFolder(folder: string, file: string): Promise<boolean> {
  const same = (a: { dev: number; ino: number }, b: { dev: number; ino: number }) => a.dev === b.dev && a.ino === b.ino;
  const home = await stat(folder).catch(() => null);
  if (!home) return false;
  let at = path.dirname(path.resolve(file));
  // Folders that are not there yet are made inside the first one that is.
  while (!(await stat(at).catch(() => null)) && path.dirname(at) !== at) at = path.dirname(at);
  for (at = await realpath(at); ; at = path.dirname(at)) {
    if (same(await stat(at), home)) return true;
    if (path.dirname(at) === at) return false;
  }
}

/** The write going on for each file, so the next one waits for it. */
const writing = new Map<string, Promise<void>>();
let written = 0;

/**
 * Writes a file atomically: temp file in the same directory, then rename. Writes of the same file go
 * one after another, in the order they were asked for, each with a temp file of its own: two in the
 * same millisecond do not share one (the second then failed, and the file kept the older content),
 * and an older content never lands after a newer one.
 *
 * A file that is there keeps its rights (a project's file is the person's); a new one gets the usual ones.
 * What the app keeps for itself goes through writePrivateAtomic.
 */
export function writeFileAtomic(target: string, content: string): Promise<void> {
  return write(target, content);
}

/** The same for the app's own files in the data folder: only this user can read them, the temp file too. PRIVATE_DIR's rights: one this user can start. */
export function writePrivateAtomic(target: string, content: string, mode: typeof PRIVATE_FILE | typeof PRIVATE_DIR = PRIVATE_FILE): Promise<void> {
  return write(target, content, mode);
}

function write(target: string, content: string, mode?: number): Promise<void> {
  const before = writing.get(target) ?? Promise.resolve();
  const next = before
    .catch(() => undefined)
    .then(async () => {
      await mkdir(path.dirname(target), { recursive: true, ...(mode !== undefined && { mode: PRIVATE_DIR }) });
      const kept = mode ?? (await stat(target).then((s) => s.mode & 0o777, () => undefined));
      const tmp = `${target}.${process.pid}.${Date.now()}.${(written += 1)}.tmp`;
      try {
        await writeFile(tmp, content, { encoding: "utf8", ...(kept !== undefined && { mode: PRIVATE_FILE }) });
        if (kept !== undefined && kept !== PRIVATE_FILE) await chmod(tmp, kept).catch(() => undefined);
        await rename(tmp, target);
      } catch (e) {
        await unlink(tmp).catch(() => undefined);
        throw e;
      }
    });
  writing.set(target, next);
  next
    .finally(() => {
      if (writing.get(target) === next) writing.delete(target);
    })
    .catch(() => undefined);
  return next;
}

/** The JSON lines of a file. A torn or corrupted one is skipped; the rest of the log stays usable. */
async function readLines(file: string): Promise<unknown[]> {
  const text = await readFile(file, "utf8").catch(() => "");
  return text.split("\n").flatMap((line) => {
    if (!line.trim()) return [];
    try {
      return [JSON.parse(line) as unknown];
    } catch {
      return [];
    }
  });
}

async function appendLines(file: string, values: unknown[]): Promise<void> {
  if (values.length === 0) return;
  await mkdir(path.dirname(file), { recursive: true, mode: PRIVATE_DIR });
  await appendFile(file, values.map((v) => JSON.stringify(v)).join("\n") + "\n", { encoding: "utf8", mode: PRIVATE_FILE });
}

export class Store {
  constructor(readonly dataDir: string) {}

  private get registryPath(): string {
    return path.join(this.dataDir, "registry.json");
  }

  private eventsPath(key: string): string {
    return path.join(this.dataDir, "events", `${key}.jsonl`);
  }

  /** What other computers did (cloud version). A file of its own: what stands in the one above goes to the hub as this computer's. */
  private othersPath(key: string): string {
    return path.join(this.dataDir, "events", `${key}.others.jsonl`);
  }

  async readRegistry(): Promise<RegistryEntry[]> {
    try {
      const raw = JSON.parse(await readFile(this.registryPath, "utf8")) as { projects?: RegistryEntry[] };
      return Array.isArray(raw.projects) ? raw.projects.filter((p) => p && p.key && p.filePath) : [];
    } catch {
      return [];
    }
  }

  async writeRegistry(projects: RegistryEntry[]): Promise<void> {
    await writePrivateAtomic(this.registryPath, JSON.stringify({ projects }, null, 2) + "\n");
  }

  async readEvents(key: string): Promise<TrackEvent[]> {
    return (await readLines(this.eventsPath(key))).flatMap((value) => {
      const parsed = EventSchema.safeParse(value);
      return parsed.success ? [parsed.data] : [];
    });
  }

  async appendEvents(key: string, events: TrackEvent[]): Promise<void> {
    await appendLines(this.eventsPath(key), events);
  }

  /** The events of other computers, each with the one it came from. */
  async readOthers(key: string): Promise<TrackEvent[]> {
    return (await readLines(this.othersPath(key))).flatMap((value) => {
      const parsed = EventSchema.safeParse(value);
      const origin = (value as { origin?: unknown } | null)?.origin;
      return parsed.success && typeof origin === "string" && origin ? [{ ...parsed.data, origin }] : [];
    });
  }

  async appendOthers(key: string, events: TrackEvent[]): Promise<void> {
    await appendLines(this.othersPath(key), events);
  }
}
