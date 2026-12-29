import { createHash } from "node:crypto";
import { copyFile, lstat, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { ask, program, type Programs } from "../project-info/github.ts";
import { gitFolders, gitRoot } from "../repo.ts";
import { agentPath } from "./env.ts";
import type { Histories } from "./manager-user.ts";

/**
 * Where a manager that runs as the person looks at the git history of the chats' folders (docs/agent-runners.md).
 *
 * In a chat's folder itself git goes by the repository's settings, and those name programs that log, show, diff and
 * status start (textconv, clean filters, fsmonitor, gpg, …). A chat may have written them, and no rule for a command
 * keeps git from it. So for each checkout the app makes a small git folder of its own: it takes the commits from the
 * chat's repository and shows the files of the chat's folder, and its settings are the app's. The person's own settings
 * count there as everywhere.
 */

const MS = 60_000;
const AT_ONCE = 6;
const COMMIT = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
/** No commit is fetched for a look: the address, and the program that fetches, would be the repository's word. */
const HERE_ONLY = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none" };

const quoted = (value: string) => `"${value.replace(/[\\"]/g, "\\$&")}"`;
/** A link is not followed: a chat could have put one to a file of the person's there, or something that never ends. */
const isFile = (at: string) => lstat(at).then((s) => s.isFile(), () => false);

export class LookRepos {
  constructor(private readonly dataDir: string) {}

  /** Where those of a project lie while its manager looks. */
  at(project: string): string {
    return path.join(this.dataDir, "look", project.replace(/[^\w.-]/g, "_"));
  }

  async takeBack(project: string): Promise<void> {
    await rm(this.at(project), { recursive: true, force: true, maxRetries: 3 });
  }

  /** Makes them anew: branches, commits and what is staged are as they were when the look began, the files as they are. */
  async make(project: string, folders: string[]): Promise<Histories> {
    const out: Histories = { has: [], lacks: [] };
    await this.takeBack(project);
    const roots = new Map<string, string[]>();
    for (const dir of folders) {
      // One that is gone, or in no repository, has no history to miss.
      const root = gitRoot(dir);
      if (root) roots.set(root, [...(roots.get(root) ?? []), dir]);
    }
    if (!roots.size) return out;
    const programs: Programs = { path: await agentPath(), away: "/", signal: AbortSignal.timeout(MS), most: 64 * 1024 * 1024 };
    const refs = new Map<string, Promise<string>>();
    const left = [...roots];
    const next = async () => {
      for (let one = left.shift(); one; one = left.shift()) {
        const [root, dirs] = one;
        try {
          const made = await this.one(project, root, programs, refs);
          out.has.push({ at: made.at, folders: dirs.map((dir) => ({ dir, commit: made.commit, ...(made.branch && { branch: made.branch }) })) });
        } catch (e) {
          for (const dir of dirs) out.lacks.push({ dir, why: programs.signal.aborted ? "it took too long" : (e as Error).message });
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, next));
    const order = (dir: string) => folders.indexOf(dir);
    out.has.sort((a, b) => order(a.folders[0]!.dir) - order(b.folders[0]!.dir));
    out.lacks.sort((a, b) => order(a.dir) - order(b.dir));
    return out;
  }

  private async one(project: string, root: string, programs: Programs, refs: Map<string, Promise<string>>): Promise<{ at: string; branch?: string; commit: string }> {
    const git = await program("git", root, programs);
    if (!git) throw new Error("git was not found");
    const run = async (...args: string[]) => {
      const said = await ask(git, args, programs.away, programs, HERE_ONLY);
      if (!said.ok) throw new Error(said.err.replace(/\s+/g, " ").trim().slice(-300) || `git ended with ${said.code}`);
      return said.out;
    };
    // Part of a rule and of a command, where a space or a quote would mean something else.
    if (!/^[\w./@+-]+$/.test(this.at(project))) throw new Error("the path of the app's data folder has a space or a special character");
    const its = gitFolders(root);
    if (!its) throw new Error("its .git names a repository that does not name it");
    if (/[\r\n]/.test(root + its.common)) throw new Error("its name has a line break");
    // Reading the names of branches starts none of the programs above.
    if (!refs.has(its.common)) refs.set(its.common, run(`--git-dir=${its.common}`, "for-each-ref", "--format=%(objectname) %(refname)"));
    const lines = (await refs.get(its.common)!).split("\n").filter((l) => COMMIT.test(l.split(" ")[0]!));
    if (!(await isFile(path.join(its.own, "HEAD")))) throw new Error("its HEAD is not a file");
    const head = (await readFile(path.join(its.own, "HEAD"), "utf8")).trim();
    const ref = /^ref: (refs\/\S+)$/.exec(head)?.[1];
    if (ref === "refs/heads/.invalid") throw new Error("it keeps its branches in a way that is not read here (reftable)");
    const commit = ref ? lines.find((l) => l.endsWith(` ${ref}`))?.split(" ")[0] : head;
    if (!commit || !COMMIT.test(commit)) throw new Error("it has no commit yet");

    // A name to tell them apart by; no space, which would need quotes in a rule.
    const at = path.join(this.at(project), `${path.basename(root).replace(/[^\w.-]/g, "_")}-${createHash("sha256").update(root).digest("hex").slice(0, 6)}`);
    await mkdir(path.join(at, "objects", "info"), { recursive: true, mode: 0o700 });
    await mkdir(path.join(at, "refs"));
    await mkdir(path.join(at, "info"));
    const sha256 = commit.length === 64;
    const settings = [
      `repositoryformatversion = ${sha256 ? 1 : 0}`,
      "bare = false",
      `worktree = ${quoted(root)}`,
      "fsmonitor = false",
      "hooksPath = /dev/null",
      ...(process.platform === "darwin" ? ["ignorecase = true", "precomposeunicode = true"] : []),
    ];
    await writeFile(path.join(at, "config"), `[core]\n${settings.map((l) => `\t${l}\n`).join("")}${sha256 ? "[extensions]\n\tobjectformat = sha256\n" : ""}[diff]\n\tsubmodule = short\n`);
    await writeFile(path.join(at, "objects", "info", "alternates"), `${quoted(path.join(its.common, "objects"))}\n`);
    await writeFile(path.join(at, "packed-refs"), `# pack-refs with: sorted \n${lines.map((l) => `${l}\n`).join("")}`);
    await writeFile(path.join(at, "HEAD"), ref ? `ref: ${ref}\n` : `${commit}\n`);
    // Text only: which files are not worth a word, and where a shallow clone ends.
    for (const [from, to] of [[path.join(its.common, "info", "exclude"), path.join(at, "info", "exclude")], [path.join(its.common, "shallow"), path.join(at, "shallow")]] as const) if (await isFile(from)) await copyFile(from, to);
    if (await isFile(path.join(its.own, "index"))) await copyFile(path.join(its.own, "index"), path.join(at, "index"));
    // git would look into a submodule by starting itself there, where that one's settings count. With "--submodule" it does
    // so for commits too: the manager may not use that (NOT_GIT in supervisor.ts).
    const modules = (await run("-C", at, "ls-files", "-s", "-z")).split("\0").flatMap((l) => (l.startsWith("160000 ") ? [l.slice(l.indexOf("\t") + 1)] : []));
    if (modules.length) await run("-C", at, "update-index", "--force-remove", "--", ...modules);
    return { at, commit, ...(ref?.startsWith("refs/heads/") && { branch: ref.slice("refs/heads/".length) }) };
  }
}
