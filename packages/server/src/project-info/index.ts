/**
 * The information about each project (the form is in packages/core/src/project-info.ts): collected only when the person
 * asks for it, kept in the data folder with its time, and there again when the app opens. A try that fails changes
 * nothing of what is kept.
 */

import { EventEmitter } from "node:events";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { PROJECT_INFO_LIMITS as L, ProjectInfoSchema, readProjectInfo, type ProjectInfo, type ProjectInfoState, type ProjectPart, type ProjectTech, type UpdateProblem } from "@aitrack/core";
import type { ProjectManager } from "../manager.ts";
import { PRIVATE_DIR } from "../private.ts";
import type { AskedAs, ChatsUser } from "../runners/chats-user.ts";
import { agentPath } from "../runners/env.ts";
import { defaultWorkdir } from "../runners/runs.ts";
import { writePrivateAtomic } from "../store.ts";
import { readCi } from "./ci.ts";
import { ProjectFiles, type Folder } from "./files.ts";
import { readRuns, type Programs } from "./github.ts";
import { readFolder, type Said } from "./parse.ts";
import { firstParagraph } from "./text.ts";

/** The folder in the data folder. */
export const INFO_DIR = "project-info";
/** The longest a collection may take, all in all. */
const MOST_MS = 60_000;

class CannotUpdate extends Error {
  constructor(readonly why: UpdateProblem) {
    super(why);
  }
}

export interface ProjectInfosOptions {
  /** Where git and gh are looked for (tests). */
  path?: () => Promise<string>;
  mostMs?: number;
  /** The macOS user of a project's chats, where they have one of their own, and the folders they work in: git and gh are asked as that user. */
  own?: (key: string) => OwnUser | undefined;
}

export interface OwnUser {
  chats: ChatsUser;
  folders: string[];
}

/** "collected": there is newer information about a project. */
export class ProjectInfos extends EventEmitter<{ collected: [key: string] }> {
  private readonly running = new Map<string, Promise<void>>();
  private readonly failed = new Map<string, NonNullable<ProjectInfoState["failed"]>>();
  private readonly closing = new AbortController();

  constructor(
    private readonly manager: ProjectManager,
    private readonly dataDir: string,
    private readonly options: ProjectInfosOptions = {},
  ) {
    super();
  }

  /** The projects that something is collected about now. */
  going(): string[] {
    return [...this.running.keys()];
  }

  /** The file by the project's own key, which the manager knows: no other name gets here. */
  private file(key: string): string {
    return path.join(this.dataDir, INFO_DIR, `${key}.json`);
  }

  async state(key: string): Promise<ProjectInfoState> {
    this.manager.plan(key);
    // Both before the file is read: when it ends meanwhile, whoever asks is told to ask again, and never that older information is the new one.
    const [updating, failed] = [this.running.has(key), this.failed.get(key)];
    return { info: await this.kept(key), updating, ...(failed && { failed }) };
  }

  private async kept(key: string): Promise<ProjectInfo | null> {
    try {
      return readProjectInfo(JSON.parse(await readFile(this.file(key), "utf8")));
    } catch {
      return null;
    }
  }

  /** Begins to collect. While one goes on for this project, no second one begins. */
  async update(key: string): Promise<ProjectInfoState> {
    this.manager.plan(key);
    if (!this.running.has(key) && !this.closing.signal.aborted) {
      const work = this.collect(key).finally(() => this.running.delete(key));
      this.running.set(key, work);
    }
    return this.state(key);
  }

  /** Until what goes on for this project is over. */
  async settled(key: string): Promise<void> {
    await this.running.get(key);
  }

  close(): void {
    this.closing.abort();
  }

  private async collect(key: string): Promise<void> {
    const { filePath, project } = this.manager.plan(key);
    const folder = defaultWorkdir(filePath, project?.settings.repoPath);
    const late = AbortSignal.timeout(this.options.mostMs ?? MOST_MS);
    try {
      const before = await this.kept(key);
      const away = path.join(this.dataDir, INFO_DIR, "empty");
      await mkdir(away, { recursive: true, mode: PRIVATE_DIR });
      const signal = AbortSignal.any([this.closing.signal, late]);
      const info = await collectProjectInfo(folder, { path: await (this.options.path ?? agentPath)(), away, signal }, this.options.own?.(key));
      signal.throwIfAborted();
      // What GitHub said of the same repository before stays, with its time, while it cannot be asked. With "why" nobody could say which one it is.
      const { runs } = info;
      if (runs.problem && before?.runs.at && (runs.why || (runs.repo && before.runs.repo === runs.repo))) info.runs = { ...before.runs, problem: runs.problem, chatsUser: runs.chatsUser, why: runs.why };
      await writePrivateAtomic(this.file(key), JSON.stringify(info) + "\n");
      this.failed.delete(key);
      this.emit("collected", key);
    } catch (e) {
      if (this.closing.signal.aborted) return;
      const why = late.aborted ? "slow" : e instanceof CannotUpdate ? e.why : "failed";
      if (why === "failed") this.manager.emit("warning", e);
      this.failed.set(key, { at: new Date().toISOString(), why, ...((why === "noFolder" || why === "tooWide") && { folder }) });
    }
  }
}

/** Reads a code folder. Throws only when there is nothing to read; a file with a mistake is one of the "problems". */
export async function collectProjectInfo(folder: string, programs: Programs, own?: OwnUser): Promise<ProjectInfo> {
  // The code folder may still be the person's own clone, while the chats work in one of theirs: that one counts then.
  const there = own && (await askedThere(own.chats, own.folders.includes(folder) ? [...new Set([folder, ...own.folders])] : [...own.folders, folder]));
  if (there?.folder) folder = there.folder;
  const files = await ProjectFiles.at(folder, programs.signal).catch(() => {
    throw new CannotUpdate("noFolder");
  });
  // A home folder, or one above it, is no project: its names are nobody's business.
  const home = await realpath(homedir()).catch(() => homedir());
  if (`${home}${path.sep}`.startsWith(files.root.endsWith(path.sep) ? files.root : files.root + path.sep)) throw new CannotUpdate("tooWide");
  const folders = await files.walk();
  const root = folders[0];
  if (!root) throw new CannotUpdate("noFolder");
  const runner = root.files.has("pnpm-lock.yaml") ? "pnpm" : root.files.has("yarn.lock") ? "yarn" : root.files.has("bun.lock") || root.files.has("bun.lockb") ? "bun" : "npm";

  const said = new Map<string, Said>();
  for (const f of folders) said.set(f.path, await readFolder(files, f, runner));
  for (const f of folders) {
    const s = said.get(f.path)!;
    if (s.about || !f.files.has("README.md") || f.path.split("/").length > 2) continue;
    const from = f.path ? `${f.path}/README.md` : "README.md";
    const about = firstParagraph((await files.text(from)) ?? "");
    if (about) [s.about, s.aboutFrom] = [about, from];
  }
  const ci = await readCi(files, root);
  const repository = await files.isRepository("");
  // Where the chats' user cannot be asked, it is said, and nobody else is asked in its place.
  const runs: ProjectInfo["runs"] = there?.why ? { problem: "failed", why: there.why, branches: [] } : await readRuns(files.root, repository, { ...programs, ...(there?.as && { away: "/", as: there.as }) });
  if (there) runs.chatsUser = true;
  programs.signal.throwIfAborted();

  const { about, aboutFrom } = said.get("")!;
  const commands = folders.flatMap((f) => said.get(f.path)!.commands);
  const tech = techOf(folders, said);
  const parts = partsOf(folders, said);
  if (tech.length > L.tech || parts.length > L.parts || commands.length > L.commands || files.problems.length > L.problems) files.more = true;
  return ProjectInfoSchema.parse({ v: 1, at: new Date().toISOString(), about, aboutFrom, tech, parts, commands, ci, runs, problems: files.problems, ...(files.more && { more: true }) });
}

/** The first of these folders that the chats' own user can be asked about, or why there is none. */
async function askedThere(chats: ChatsUser, folders: string[]): Promise<{ folder?: string; as?: AskedAs; why?: string }> {
  try {
    const look = await chats.look(["git", "gh"], folders);
    const wrong = folders.map((f) => chats.refuses(f, look.folders[f], false));
    const at = wrong.indexOf(undefined);
    return at < 0 ? { why: wrong[0]!.slice(0, 2000) } : { folder: folders[at]!, as: { chats, look } };
  } catch (e) {
    return { why: (e as Error).message.slice(0, 2000) };
  }
}

/** Each technology once, with the versions and files it stands in; what stands in most files first. */
function techOf(folders: Folder[], said: Map<string, Said>): ProjectTech[] {
  const own = new Set([...said.values()].flatMap((s) => s.own));
  const found = new Map<string, ProjectTech>();
  for (const t of folders.flatMap((f) => said.get(f.path)!.tech)) {
    if (own.has(t.name)) continue;
    // What one part only builds with may be a library of another: it stands there once.
    const id = `${t.kind === "language"} ${t.name}`;
    const one = found.get(id) ?? { kind: t.kind, name: t.name, versions: [], from: [] };
    if (t.kind === "library") one.kind = "library";
    if (t.version && !one.versions.includes(t.version) && one.versions.length < L.few) one.versions.push(t.version);
    if (!one.from.includes(t.from) && one.from.length < L.few) one.from.push(t.from);
    found.set(id, one);
  }
  const rank = { language: 0, library: 1, tool: 2 };
  return [...found.values()].sort((a, b) => rank[a.kind] - rank[b.kind] || b.from.length - a.from.length || a.name.localeCompare(b.name));
}

/** The folders of the code folder, and the packages in them. One that is there only to hold packages ("packages") is left out. */
function partsOf(folders: Folder[], said: Map<string, Said>): ProjectPart[] {
  const packages = folders.filter((f) => f.path && said.get(f.path)!.built).map((f) => f.path);
  const parts = folders[0]!.folders.flatMap((top) => {
    const below = packages.filter((p) => p.startsWith(`${top}/`));
    const s = said.get(top);
    return s && !s.built && !s.about && below.some((p) => p.split("/").length === 2) ? below : [top, ...below];
  });
  return parts.map((at) => {
    const s = said.get(at);
    const uses = [...new Set((s?.tech ?? []).filter((t) => t.kind === "language").map((t) => t.name))];
    return { path: at, ...(s?.name && s.name !== at.slice(at.lastIndexOf("/") + 1) && { name: s.name }), ...(s?.about && { about: s.about, aboutFrom: s.aboutFrom }), uses };
  });
}
