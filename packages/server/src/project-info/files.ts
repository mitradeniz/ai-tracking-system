/**
 * The only way to a project's files for what collects its information. It opens files with a known name and nothing
 * else, follows no link, and stops at a limit: whatever lies in the folder, no key or .env is opened, nothing outside
 * is read, and a folder that is far too large takes no longer than a project.
 */

import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import path from "node:path";
import { PROJECT_INFO_LIMITS, type FileProblem } from "@aitrack/core";

export const LIMITS = {
  /** Bytes of one file, and of all. */
  file: 512 * 1024,
  /** Of one workflow: taking YAML apart takes the square of its length, and the whole app waits meanwhile. */
  workflow: 64 * 1024,
  all: 16 * 1024 * 1024,
  files: 300,
  folders: 1000,
  /** Names that are looked at in one folder. */
  names: 5000,
  /** Folders below the code folder. */
  depth: 3,
};

/** Every name that is opened. */
const KNOWN = new Set([
  "package.json", "go.mod", "Cargo.toml", "pyproject.toml", "requirements.txt", "build.gradle", "build.gradle.kts", "libs.versions.toml",
  "gradle-wrapper.properties", "Dockerfile", "Containerfile", "Makefile", ".nvmrc", ".node-version", "README.md",
]);
/** Names that only have to be there: they are not opened. */
const TELLING = new Set(["tsconfig.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "gradlew", ".gitlab-ci.yml", "azure-pipelines.yml", "Jenkinsfile", "bitbucket-pipelines.yml", ".travis.yml"]);
export const WORKFLOWS = ".github/workflows";
const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/;

/** What others wrote, or a build made: no part of the project. */
const NOT_ITS_OWN = new Set(["node_modules", "vendor", "dist", "build", "out", "target", "coverage", "obj", "venv", "env", "Pods", "DerivedData", "__pycache__"]);
/** Folders whose packages are only there to be tried. */
const FOR_TRYING = new Set(["test", "tests", "testdata", "fixtures", "__fixtures__", "__tests__", "examples", "example", "samples"]);

export interface Folder {
  /** Relative to the code folder, with "/"; "" is that folder itself. */
  path: string;
  /** Known names of files in it. */
  files: Set<string>;
  /** Its folders, but hidden ones and what is not the project's own. */
  folders: string[];
}

export class ProjectFiles {
  readonly problems: Array<{ file: string; why: FileProblem }> = [];
  /** A limit was reached: there is more. */
  more = false;
  private read = 0;
  private bytes = 0;

  private constructor(
    /** The code folder, without links. */
    readonly root: string,
    private readonly signal: AbortSignal,
  ) {}

  /** The code folder may be given by a link: that is the person's choice. Throws when it is no folder. */
  static async at(folder: string, signal: AbortSignal): Promise<ProjectFiles> {
    const root = await realpath(folder);
    if (!(await lstat(root)).isDirectory()) throw new Error("not a folder");
    return new ProjectFiles(root, signal);
  }

  problem(file: string, why: FileProblem): void {
    if (!this.problems.some((p) => p.file === file)) this.problems.push({ file, why });
  }

  /** What is in a folder, by the names in it. Null: it is not there, or behind a link. */
  async folder(rel: string): Promise<Folder | null> {
    this.signal.throwIfAborted();
    const at = path.join(this.root, rel);
    try {
      if ((await realpath(at)) !== at) {
        this.problem(rel, "link");
        return null;
      }
      const found: Folder = { path: rel, files: new Set(), folders: [] };
      let seen = 0;
      for await (const e of await opendir(at)) {
        if ((seen += 1) > LIMITS.names) {
          this.more = true;
          break;
        }
        // A name with a character nobody sees, or a path too long to show.
        if (/\p{C}/u.test(e.name) || rel.length + e.name.length >= PROJECT_INFO_LIMITS.name) {
          this.more = true;
          continue;
        }
        const known = KNOWN.has(e.name) || TELLING.has(e.name) || WORKFLOW.test(join(rel, e.name));
        if (e.isDirectory() && !e.name.startsWith(".") && !NOT_ITS_OWN.has(e.name)) found.folders.push(e.name);
        else if (e.isFile() && known) found.files.add(e.name);
        else if (e.isSymbolicLink() && known) this.problem(join(rel, e.name), "link");
      }
      found.folders.sort();
      return found;
    } catch (e) {
      if (!gone(e)) this.problem(rel || ".", "unreadable");
      return null;
    }
  }

  /** The code folder and what is below it, the nearest first. A folder with a repository of its own is another project. */
  async walk(): Promise<Folder[]> {
    const out: Folder[] = [];
    let level = [""];
    for (let depth = 0; depth <= LIMITS.depth && level.length; depth += 1) {
      const next: string[] = [];
      for (const rel of level) {
        if (out.length >= LIMITS.folders) {
          this.more = true;
          return out;
        }
        const folder = await this.folder(rel);
        if (!folder || (rel && (await this.isRepository(rel)))) continue;
        out.push(folder);
        for (const name of folder.folders) if (!FOR_TRYING.has(name)) next.push(join(rel, name));
      }
      level = next;
    }
    return out;
  }

  async isRepository(rel: string): Promise<boolean> {
    const s = await lstat(path.join(this.root, rel, ".git")).catch(() => null);
    return Boolean(s && !s.isSymbolicLink());
  }

  /** Whether a file is there, which nobody opens. */
  async isThere(rel: string): Promise<boolean> {
    const at = path.join(this.root, rel);
    const folder = path.dirname(at);
    return (await realpath(folder).catch(() => null)) === folder && Boolean((await lstat(at).catch(() => null))?.isFile());
  }

  /** The text of a known file; null when it is not there or was left out ("problems" says why). */
  async text(rel: string): Promise<string | null> {
    this.signal.throwIfAborted();
    if (!KNOWN.has(path.posix.basename(rel)) && !WORKFLOW.test(rel)) throw new Error(`Not a file that is read: ${rel}`);
    if (this.read >= LIMITS.files || this.bytes >= LIMITS.all) {
      this.more = true;
      return null;
    }
    const at = path.join(this.root, rel);
    const most = WORKFLOW.test(rel) ? LIMITS.workflow : LIMITS.file;
    try {
      const folder = path.dirname(at);
      if ((await realpath(folder)) !== folder || (await lstat(at)).isSymbolicLink()) {
        this.problem(rel, "link");
        return null;
      }
      // Not through a link that came meanwhile, and without waiting for one that is a pipe.
      const file = await open(at, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        const s = await file.stat();
        if (!s.isFile()) throw new Error("not a file");
        const bytes = Buffer.alloc(Math.min(s.size, most) + 1);
        const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
        if (s.size > most || bytesRead > most) {
          this.problem(rel, "tooLarge");
          return null;
        }
        this.read += 1;
        this.bytes += bytesRead;
        return bytes.subarray(0, bytesRead).toString("utf8").replace(/^\ufeff/, "");
      } finally {
        await file.close();
      }
    } catch (e) {
      if (!gone(e)) this.problem(rel, (e as NodeJS.ErrnoException).code === "ELOOP" ? "link" : "unreadable");
      return null;
    }
  }

  /** The same, taken apart. What cannot be is a file with a mistake in it. */
  async parsed<T>(rel: string, parse: (text: string) => T): Promise<T | null> {
    const text = await this.text(rel);
    if (text === null) return null;
    try {
      return parse(text);
    } catch {
      this.problem(rel, "syntax");
      return null;
    }
  }
}

export const join = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name);
const gone = (e: unknown): boolean => ["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "");
