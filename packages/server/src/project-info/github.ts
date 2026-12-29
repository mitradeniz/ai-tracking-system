/**
 * The last results on GitHub, of the main branch and of the one the code folder is on. git and gh are asked with commands
 * that only read, without a shell and with a limit in time. gh does not run in the project's folder and gets the
 * repository's name, so nothing in the folder has a say in what it does.
 *
 * Where a project's chats have a macOS user of their own (docs/chats-user.md), both are asked as that user: git refuses
 * the person there, and rightly so. What they say is then the word of a user the chats share.
 */

import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { PROJECT_INFO_LIMITS as L, type BranchRuns, type ProjectInfo, type RunResult, type RunsProblem } from "@aitrack/core";
import { fewVariables, type AskedAs } from "../runners/chats-user.ts";
import { which } from "../runners/env.ts";
import { line } from "./text.ts";

type Runs = ProjectInfo["runs"];

export interface Programs {
  /** Where to look for git and gh. */
  path: string;
  /** An empty folder of the app's own, in which gh runs ("/" with "as": that user cannot open the app's). */
  away: string;
  /** They are asked as the chats' own user, and never as the person. */
  as?: AskedAs;
  signal: AbortSignal;
  timeout?: number;
  /** The most it may say, in bytes. */
  most?: number;
}

export interface Said {
  ok: boolean;
  out: string;
  err: string;
  code: number | string | undefined;
}

/** They ask nothing back, and write as little as they can. */
const QUIETLY = { NO_COLOR: "1", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" };

/** What the person set for themselves stays; what would point git or gh to another place goes. */
function environment(searchPath: string): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(?:GIT_|GH_(?!TOKEN$|CONFIG_DIR$))/i.test(k)));
  return { ...env, PATH: searchPath, ...QUIETLY };
}

/** Runs a program without a shell and reads what it says. "more": added to its environment, which other users cannot see, as they can its arguments. */
export function ask(program: string, args: string[], cwd: string, { path: searchPath, signal, timeout = 15_000, most = 2 * 1024 * 1024, as }: Programs, more: Record<string, string> = {}): Promise<Said> {
  const there = as?.chats.asking(program, args, cwd, { ...QUIETLY, ...more });
  // as-chats passes a few variables on by itself: it gets no others to begin with.
  const env = there ? fewVariables() : { ...environment(searchPath), ...more };
  return new Promise((resolve) => {
    const child = execFile(there?.file ?? program, there?.args ?? args, { cwd: there ? "/" : cwd, timeout, signal, killSignal: "SIGKILL", maxBuffer: most, encoding: "utf8", env, windowsHide: true }, (error, out, err) =>
      resolve({ ok: !error, out, err, code: error?.code ?? undefined }),
    );
    // It may be over before it read anything.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(there?.input);
  });
}

/** A program that is not a part of the project: one lying in its folder is never started. The chats' own user has its own. */
export async function program(name: string, root: string, { path: searchPath, as }: Pick<Programs, "path" | "as">): Promise<string | null> {
  if (as) return as.look.programs[name] ?? null;
  const outside = searchPath.split(path.delimiter).filter((dir) => path.isAbsolute(dir));
  for (const dir of outside) {
    const found = which(name, dir);
    const real = found && (await realpath(found).catch(() => null));
    if (found && real && ![found, real].some((p) => p.startsWith(root + path.sep))) return found;
  }
  return null;
}

/** The host and the name of a repository in a remote's address. Who signs in there is left out at once. */
export function remoteOf(url: string): { host: string; repo: string } | null {
  const m = /^(?:[a-z][a-z0-9+.-]{0,20}:\/\/)(?:[^/]*@)?([^/@:]{1,200})(?::\d{1,5})?\/([^?#]{1,300})/i.exec(url) ?? /^(?:[^/@:]{1,200}@)?([^/@:]{2,200}):(?!\/\/)([^?#]{1,300})/.exec(url);
  if (!m || /^file:/i.test(url)) return null;
  const repo = m[2]!.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
  const host = m[1]!.toLowerCase().replace(/^(?:www|ssh)\.(?=github\.com$)/, "");
  return /^[\w.-]+(?:\/[\w.~-]+)+$/.test(repo) && /^[\w.-]+$/.test(host) ? { host, repo } : null;
}

function resultOf(status: unknown, conclusion: unknown): RunResult {
  if (typeof status === "string" && status !== "completed") return "running";
  if (conclusion === "success" || conclusion === "cancelled" || conclusion === "skipped") return conclusion;
  return conclusion === "failure" || conclusion === "timed_out" || conclusion === "startup_failure" ? "failure" : "other";
}

/** gh ends with 4 when nobody is signed in. Its words are only looked at, and not kept: they may name anything. */
function problemOf({ code, err }: Said): RunsProblem {
  if (code === 4 || /HTTP 401|Bad credentials|gh auth login/i.test(err)) return "signedOut";
  if (/HTTP 40[34]|Could not resolve to a Repository/i.test(err)) return "noAccess";
  if (/error connecting|dial tcp|no such host|network is unreachable|check your internet/i.test(err)) return "offline";
  return "failed";
}

export async function readRuns(root: string, isRepository: boolean, programs: Programs): Promise<Runs> {
  const none = (problem: RunsProblem, repo?: string): Runs => ({ ...(repo && { repo }), problem, branches: [] });
  const git = isRepository ? await program("git", root, programs) : null;
  if (!git) return none("noGit");
  const read = async (...args: string[]) => {
    const said = await ask(git, ["-C", root, ...args], programs.away, { ...programs, timeout: 5000 });
    return said.ok ? said.out.trim() : "";
  };
  const url = (await read("config", "--get", "remote.origin.url")) || (await read("config", "--get-regexp", "^remote\\..*\\.url$")).split("\n")[0]!.replace(/^\S+\s+/, "");
  const remote = remoteOf(url);
  if (!remote) return none("noRemote");
  const repo = line(`${remote.host}/${remote.repo}`);
  if (remote.host !== "github.com" || !/^[\w.-]+\/[\w.-]+$/.test(remote.repo)) return none("otherHost", repo);
  const current = await read("symbolic-ref", "--quiet", "--short", "HEAD");

  const gh = await program("gh", root, programs);
  if (!gh) return none("noGh", repo);
  const about = await ask(gh, ["repo", "view", `github.com/${remote.repo}`, "--json", "defaultBranchRef"], programs.away, programs);
  if (!about.ok) return none(problemOf(about), repo);
  try {
    const main = (JSON.parse(about.out) as { defaultBranchRef?: { name?: unknown } | null }).defaultBranchRef?.name;
    const wanted = [...new Set([main, current].filter((b): b is string => typeof b === "string" && b !== "" && b.length <= 250))];
    const branches: BranchRuns[] = [];
    for (const branch of wanted) {
      const said = await ask(gh, ["run", "list", "-R", `github.com/${remote.repo}`, `--branch=${branch}`, "--limit=60", "--json", "workflowName,status,conclusion,createdAt"], programs.away, programs);
      if (!said.ok) return none(problemOf(said), repo);
      const name = line(branch);
      const results = new Map<string, BranchRuns["results"][number]>();
      // The newest first.
      for (const r of JSON.parse(said.out) as Array<Record<string, unknown>>) {
        const workflow = line(r.workflowName);
        const at = typeof r.createdAt === "string" ? new Date(r.createdAt) : undefined;
        if (workflow && at && !Number.isNaN(+at) && !results.has(workflow) && results.size < L.results) results.set(workflow, { workflow, result: resultOf(r.status, r.conclusion), at: at.toISOString() });
      }
      if (name) branches.push({ name, ...(branch === main && { main: true }), ...(branch === current && { current: true }), results: [...results.values()] });
    }
    return { repo, at: new Date().toISOString(), branches };
  } catch {
    return none("failed", repo);
  }
}
