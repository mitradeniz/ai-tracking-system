/**
 * Whether this computer is ready to work together with the person's others on a project (packages/core/src/ready.ts,
 * docs/cloud/protocol.md, "Before they work together"). git and the chats' programs are asked with commands that change
 * nothing. What they say is only looked at: it may name an account or hold a key, and none of it leaves this file.
 */

import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import path from "node:path";
import { enoughRoom, REPO_STATES, type Ready, type ReadyChat, type RepoState, type SignIn, type YesNo } from "@aitrack/core";
import type { ProjectManager } from "./manager.ts";
import { PRIVATE_DIR } from "./private.ts";
import { ask, program, remoteOf, type Programs } from "./project-info/github.ts";
import { gitRoot } from "./repo.ts";
import type { ChatsUser } from "./runners/chats-user.ts";
import { agentPath, parseAgyModels, resolveBinary } from "./runners/env.ts";
import { PROVIDER_INFO, type ChatRunner } from "./runners/providers.ts";
import { defaultWorkdir } from "./runners/runs.ts";
import { Meter } from "./vitals.ts";

/** The longest a look may take, all in all, and one program. */
const MOST_MS = 35_000;
const ONE_MS = 15_000;
/** So long a look counts for whoever asks next: nobody keeps the computer busy by asking. */
const KEPT_MS = 10_000;

/** What stands for a repository between two computers: its host and name, and not who signs in there. */
export const repoMark = ({ host, repo }: { host: string; repo: string }): string => createHash("sha256").update(`aitrack repository\n${host}/${repo}`.toLowerCase()).digest("base64url");

/** What was found, before it is known which repositories the asking computer works in. */
export interface Look {
  /** Of each folder the chats work in: its repository's mark, or what is missing. */
  folders: Array<{ mark: string } | { lacks: Exclude<RepoState, "same" | "some" | "other"> }>;
  push: YesNo;
  chats: ReadyChat[];
  disk: YesNo;
  memory: YesNo;
}

export const marksOf = (look: Look): string[] => [...new Set(look.folders.flatMap((f) => ("mark" in f ? [f.mark] : [])))].slice(0, 20);

/** What this computer says to one that works in these repositories; none named: it is not compared. */
export function readyFor({ folders, push, chats, disk, memory }: Look, repos: readonly string[]): Ready {
  const states = folders.map((f): RepoState => ("lacks" in f ? f.lacks : !repos.length ? "some" : repos.includes(f.mark) ? "same" : "other"));
  const repo = states.reduce((worst, s) => (REPO_STATES.indexOf(s) > REPO_STATES.indexOf(worst) ? s : worst), states[0] ?? "unknown");
  return { v: 1, repo, push, chats, disk, memory };
}

const isDir = async (p: string) => (await stat(p).catch(() => null))?.isDirectory() === true;
/** No window and no question: whoever would have to answer may not be at this computer. */
const NO_QUESTIONS = { SSH_ASKPASS_REQUIRE: "never", SSH_ASKPASS: "", GCM_INTERACTIVE: "never" };

/** Where a folder's code comes from, and where it is sent to. */
async function cloneOf(folder: string, git: string | null, programs: Programs): Promise<{ mark: string; to: string } | { lacks: "noFolder" | "noRepository" | "noRemote" | "unknown" }> {
  if (!(await isDir(folder))) return { lacks: "noFolder" };
  const root = gitRoot(folder);
  if (!root) return { lacks: "noRepository" };
  if (!git) return { lacks: "unknown" };
  const read = (...args: string[]) => ask(git, ["-C", root, ...args], programs.away, programs);
  const names = await read("remote");
  if (!names.ok) return { lacks: "unknown" };
  const all = names.out.split("\n").filter(Boolean);
  const name = all.includes("origin") ? "origin" : all[0];
  if (!name) return { lacks: "noRemote" };
  const [from, to] = [await read("remote", "get-url", "--", name), await read("remote", "get-url", "--push", "--", name)];
  // An address on this computer's own disk is no place that others reach.
  const remote = from.ok && remoteOf(from.out.trim());
  return remote ? { mark: repoMark(remote), to: to.ok ? to.out.trim().split("\n")[0]! : "" } : { lacks: "noRemote" };
}

const OFFLINE = /could not resolve host|name or service not known|nodename nor servname|temporary failure in name|connection (?:refused|timed out|reset)|operation timed out|network is (?:unreachable|down)|no route to host|failed to connect|couldn't connect|could not connect/i;
const NO_RIGHT = /denied|not granted|authentication failed|invalid (?:username|credentials)|could not read (?:username|password)|terminal prompts disabled|\b40[134]\b|not found|read.only|archived|host key verification failed|publickey|not (?:allowed|permitted|authorized)/i;

/**
 * Whether this user may send code to an address. A push that is only tried: the other side is asked for the right to
 * write, and gets nothing. It goes out from an empty repository of the app's own, so no hook and no setting that somebody left in the
 * project's repository has a say in it; the person's own settings for git count.
 */
async function mayPush(to: string, git: string, programs: Programs): Promise<YesNo> {
  if (!remoteOf(to)) return "no";
  // The chats' own user makes one of its own: it cannot open the app's folder.
  const made = programs.as && (await ask("/usr/bin/mktemp", ["-d"], "/", programs)).out.trim();
  if (programs.as && !(made && path.isAbsolute(made))) return "unknown";
  const at = made || (await mkdtemp(path.join(programs.away, "push-")));
  try {
    const own = (args: string[], more: Record<string, string> = {}) => ask(git, ["-c", "core.hooksPath=/dev/null", ...args], at, programs, { GIT_DIR: at, ...NO_QUESTIONS, ...more });
    const by = Object.fromEntries(["AUTHOR", "COMMITTER"].flatMap((who) => [[`GIT_${who}_NAME`, "check"], [`GIT_${who}_EMAIL`, "check@localhost"]]));
    if (!(await own(["init", "-q", "--bare", "--template=", "."])).ok) return "unknown";
    const tree = await own(["hash-object", "-w", "-t", "tree", "--stdin"]);
    const commit = tree.ok ? await own(["-c", "commit.gpgSign=false", "commit-tree", "-m", "check", tree.out.trim()], by) : tree;
    if (!commit.ok) return "unknown";
    const branch = `refs/heads/aitrack-check-${randomBytes(6).toString("hex")}`;
    // The address may have a key in it: not among the arguments, where other users of this computer could read it.
    const address = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "remote.check.url", GIT_CONFIG_VALUE_0: to, GIT_ALLOW_PROTOCOL: "https:http:ssh" };
    const said = await own(["push", "--dry-run", "--no-verify", "--no-signed", "--no-follow-tags", "check", `${commit.out.trim()}:${branch}`], address);
    if (said.ok) return "yes";
    return OFFLINE.test(said.err) ? "unknown" : NO_RIGHT.test(said.err) ? "no" : "unknown";
  } finally {
    if (programs.as) await ask("/bin/rm", ["-rf", "--", at], "/", programs);
    else await rm(at, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Whether somebody is signed in to a chat's program, for those that can say so without being given work. */
async function signedIn(runner: ChatRunner, searchPath: string, programs: Programs): Promise<SignIn> {
  const provider = runner.provider as keyof typeof PROVIDER_INFO;
  const bin = PROVIDER_INFO[provider]?.bin;
  // The person's own command: only they know what it needs.
  if (!bin) return "unknown";
  const file = programs.as ? programs.as.look.programs[runner.binary || bin] : await resolveBinary(provider, runner.binary || bin, runner.binary, searchPath);
  if (!file) return "missing";
  const say = (...args: string[]) => ask(file, args, programs.away, { ...programs, path: searchPath }, NO_QUESTIONS);
  switch (provider) {
    case "claude": {
      // It also says whose account it is; only this one field is read.
      const { out } = await say("auth", "status", "--json");
      try {
        const { loggedIn } = JSON.parse(out) as { loggedIn?: unknown };
        return loggedIn === true ? "yes" : loggedIn === false ? "no" : "unknown";
      } catch {
        return "unknown";
      }
    }
    case "codex": {
      const { ok, out, err } = await say("login", "status");
      return /not logged in/i.test(out + err) ? "no" : ok && /logged in/i.test(out + err) ? "yes" : "unknown";
    }
    case "cursor": {
      const { out, err } = await say("status");
      return /not (?:logged in|authenticated)/i.test(out + err) ? "no" : /logged in/i.test(out + err) ? "yes" : "unknown";
    }
    case "antigravity":
      // It lists models only to who is signed in; without a list it may just have no connection.
      return parseAgyModels((await say("models")).out).length ? "yes" : "unknown";
    default:
      return "unknown";
  }
}

export interface ReadinessOptions {
  /** Where git and the chats' programs are looked for (tests). */
  path?: () => Promise<string>;
  /** The macOS user of a project's chats, where they have one of their own: git and their programs are asked as that user. */
  chatsUser?: (key: string) => ChatsUser | undefined;
}

/** Looks whether this computer is ready, once at a time for each project. */
export class Readiness {
  private readonly kept = new Map<string, { until: number; look: Promise<Look> }>();
  private readonly closing = new AbortController();

  constructor(
    private readonly manager: ProjectManager,
    private readonly chats: (key: string) => Record<string, ChatRunner>,
    private readonly dataDir: string,
    private readonly options: ReadinessOptions = {},
  ) {}

  close(): void {
    this.closing.abort();
  }

  look(key: string): Promise<Look> {
    const kept = this.kept.get(key);
    if (kept && performance.now() < kept.until) return kept.look;
    const entry = { until: Infinity, look: this.now(key) };
    this.kept.set(key, entry);
    entry.look.then(
      () => (entry.until = performance.now() + KEPT_MS),
      () => this.kept.delete(key),
    );
    return entry.look;
  }

  private async now(key: string): Promise<Look> {
    const { filePath, project } = this.manager.plan(key);
    if (!project) throw new Error("the project's file cannot be read");
    const base = defaultWorkdir(filePath, project.settings.repoPath);
    const known = new Set(project.agents.map((a) => a.id));
    const runners = Object.entries(this.chats(key)).filter(([id, r]) => known.has(id) && r.provider !== "manual").slice(0, 100);
    const away = path.join(this.dataDir, "ready");
    await mkdir(away, { recursive: true, mode: PRIVATE_DIR });
    const searchPath = await (this.options.path ?? agentPath)();
    const places = [...new Set(runners.length ? runners.map(([, r]) => r.workdir || base) : [base])];
    let programs: Programs = { path: searchPath, away, signal: AbortSignal.any([this.closing.signal, AbortSignal.timeout(MOST_MS)]), timeout: ONE_MS };
    const own = this.options.chatsUser?.(key);
    if (own) {
      const wanted = runners.flatMap(([, r]) => r.binary || PROVIDER_INFO[r.provider as keyof typeof PROVIDER_INFO]?.bin || []);
      try {
        programs = { ...programs, away: "/", as: { chats: own, look: await own.look([...new Set(["git", ...wanted])], places) } };
      } catch (e) {
        // Nobody else is asked in its place: what the person could do says nothing of these chats.
        this.manager.emit("warning", e);
        const folders = await Promise.all(places.map(async (p) => ({ lacks: (await isDir(p)) ? ("unknown" as const) : ("noFolder" as const) })));
        return { folders, push: "unknown", chats: runners.map(([chat]) => ({ chat, signIn: "unknown" })), ...enoughRoom(await new Meter((await isDir(base)) ? base : this.dataDir).look()) };
      }
    }
    // A git that lies in the project itself is not started.
    const git = await program("git", gitRoot(base) ?? base, programs);
    // Chats that use the same program with the same account are asked about once.
    const asked = new Map<string, Promise<SignIn>>();
    const signIn = (r: ChatRunner) => {
      const name = `${r.provider}\n${r.binary ?? ""}`;
      if (!asked.has(name)) asked.set(name, signedIn(r, searchPath, programs));
      return asked.get(name)!;
    };
    const [clones, chats, room] = await Promise.all([
      Promise.all(places.map((p) => cloneOf(p, git, programs))),
      Promise.all(runners.map(async ([chat, r]): Promise<ReadyChat> => ({ chat, signIn: await signIn(r) }))),
      new Meter((await isDir(base)) ? base : this.dataDir).look(),
    ]);
    const to = [...new Set(clones.flatMap((c) => ("to" in c ? [c.to] : [])))];
    const pushes = git ? await Promise.all(to.map((url) => mayPush(url, git, programs))) : [];
    const push: YesNo = pushes.includes("no") ? "no" : !pushes.length || pushes.includes("unknown") ? "unknown" : "yes";
    return { folders: clones.map((c) => ("mark" in c ? { mark: c.mark } : c)), push, chats, ...enoughRoom(room) };
  }
}
