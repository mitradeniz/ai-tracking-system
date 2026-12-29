import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, open, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { remoteOf } from "../project-info/github.ts";
import { HttpError } from "../manager.ts";
import { fewVariables, OtherUser, REPAIR, type ChatsUser, type UserLook } from "./chats-user.ts";

/**
 * The macOS user of the manager and the short jobs, where a project's chats have one of their own (docs/chats-user.md).
 * It reads what the chats write and decides about it, so no chat may write what it runs, what it is set to or what it is
 * given; and it may read the chats' folders, not write in them. Without it none of them starts: not as the person, and
 * not as the chats.
 */

/** What the manager gets for one look: a text, or the end of a file of the app's. */
export type Given = { name: string } & ({ text: string } | { from: string });
/** So much of a file it gets at most: images are smaller, and of a long log the end counts. */
const MOST_GIVEN = 12 * 1024 * 1024;

/** Where the manager looks at the history of a chat's folder. */
export interface History {
  /** A bare repository of the manager's own. */
  at: string;
  /** Its name for gh ("github.com/acme/shop"). */
  repo?: string;
  /** The folders it is of, with the branch each is on and its commit. */
  folders: { dir: string; branch?: string; commit: string }[];
}
/**
 * What the manager may run there without asking (Claude Code rules). It refuses "cd <folder> && git …" whatever the rules
 * say, so the folder is named in the command; and each rule holds for this one repository, not for a chat's.
 */
export const historyTools = ({ has }: Histories, commands = ["log", "diff", "show"]): string[] => has.flatMap(({ at }) => commands.map((c) => `Bash(git -C ${at} ${c}:*)`));

export interface Histories {
  has: History[];
  /** Folders whose history could not be carried over, and why. */
  lacks: { dir: string; why: string }[];
}

/** More than this much at once is not carried over. */
const MOST_HISTORY = 1024 * 1024 * 1024;
const HISTORY_MS = 3 * 60_000;
const QUIETLY = { GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_NOSYSTEM: "1", LC_ALL: "C" };

/** For each folder four lines, whatever stands there: its repository, its branch, its commit and its address; empty for what it has not. */
const FOLDERS = `git=$1; shift; one() { r=$("$git" -C "$d" "$@" 2>/dev/null) || r=; printf '%s\\n' "$r" | head -n 1; }
for d in "$@"; do
one rev-parse --path-format=absolute --git-common-dir
one symbolic-ref -q HEAD
one rev-parse -q --verify 'HEAD^{commit}'
one config --get remote.origin.url
done`;
const REFS = "for-each-ref --format='%(objectname) %(refname)' refs/heads refs/remotes";
/** The manager's: makes its repository when it is not there, and says what it has. */
const HAS = `[ -d "$2" ] || { mkdir -p "$2" && "$1" init -q --bare "$2"; } || exit 1; "$1" -C "$2" ${REFS} refs/detached`;
/** The chats': its branches, and after an empty line which of the manager's commits it knows. */
const OFFERS = `"$1" --git-dir="$2" ${REFS} && echo && "$1" --git-dir="$2" cat-file --batch-check='%(objecttype) %(objectname)'`;

const COMMIT = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
/** Names git allows and that mean nothing else in a line of update-ref. */
const REF = /^refs\/(?:heads|remotes|detached)\/[^\s\0-\x1f\x7f"\\~^:?*[]{1,250}$/;
const MOST_REFS = 20_000;

function refsOf(lines: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const l of lines) {
    const at = l.indexOf(" ");
    const [commit, ref] = [l.slice(0, at), l.slice(at + 1)];
    if (COMMIT.test(commit) && REF.test(ref) && out.size < MOST_REFS) out.set(ref, commit);
  }
  return out;
}

export class ManagerUser extends OtherUser {
  constructor(
    dataDir: string,
    place?: string,
    person?: number,
    /** Its name (names.sh has the same). Tests, where all are one user, give another. */
    private readonly name = "aitrack-manager",
  ) {
    super(dataDir, { who: "The manager's own macOS user", program: "as-manager", open: "for-manager" }, place, person);
  }

  /** Also not the chats' user: what sets the two apart would be gone. */
  override async look(programs: string[], folders: string[]): Promise<UserLook> {
    const look = await super.look(programs, folders);
    if (look.user !== this.name) throw new HttpError(409, `${this.who} is not one of its own (${look.user}). ${REPAIR} again.`);
    return look;
  }

  /** Why the manager cannot look at this folder. */
  refuses(dir: string, may: "write" | "read" | null | undefined): string | undefined {
    return may ? undefined : `${this.who} cannot open ${dir}. Choose a folder in the chats' Projects folder. ${REPAIR} again if it is one: it opens what lies there to the manager.`;
  }

  /**
   * The empty folder it starts in. Never one a chat can write in: an AI program takes settings from the folder it starts
   * in, and those can start programs, which would then run as the manager.
   */
  desk(): Promise<string> {
    return this.folder("desk");
  }

  /** Where the manager finds what it is given for a look at this project. */
  given(project: string): string {
    return path.join(this.open, "manager", project);
  }

  /** Copies of what the manager needs for one look, and nothing else: the data folder stays closed. They go when it ends (takeBack). */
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

  /**
   * Carries the history of the chats' folders over into repositories of the manager's own. git refuses the manager in the
   * chats' ones, and rightly so: their settings and hooks can start programs. Here the chats' user packs the commits, and the
   * manager's takes the pack in as git takes in what it fetches; nothing else of the chats' repository is read as the manager.
   */
  async histories(project: string, chats: ChatsUser, folders: string[]): Promise<Histories> {
    const out: Histories = { has: [], lacks: [] };
    if (!folders.length) return out;
    // Without the manager's user there is no look at all: this says why.
    const mine = await this.look(["git"], []);
    const all = (why: string): Histories => ({ has: [], lacks: folders.map((dir) => ({ dir, why })) });
    const git = mine.programs.git;
    if (!git) return all(`git was not found for ${lower(this.who)}`);
    const signal = AbortSignal.timeout(HISTORY_MS);
    const as = (user: OtherUser, script: string, ...args: string[]): Step => start(user, ["-c", script, "sh", ...args], signal);
    const repositories = new Map<string, { folders: (History["folders"][number] & { url: string })[] }>();
    let theirs: string | null;
    try {
      theirs = (await chats.look(["git"], [])).programs.git ?? null;
      if (!theirs) return all(`git was not found for ${lower(chats.who)}`);
      const lines = (await said(as(chats, FOLDERS, theirs, ...folders))).split("\n");
      folders.forEach((dir, i) => {
        const [common, head, commit, url] = lines.slice(i * 4, i * 4 + 4) as [string, string, string, string];
        if (!common?.startsWith("/")) out.lacks.push({ dir, why: "it is not in a git repository the chats' user can open" });
        else if (!COMMIT.test(commit)) out.lacks.push({ dir, why: "it has no commit yet" });
        else {
          const one = repositories.get(common) ?? { folders: [] };
          one.folders.push({ dir, commit, url, ...(REF.test(head) && head.startsWith("refs/heads/") && { branch: head.slice("refs/heads/".length) }) });
          repositories.set(common, one);
        }
      });
    } catch (e) {
      return all((e as Error).message);
    }
    for (const [common, { folders: of }] of repositories) {
      const at = path.join(mine.home, "Repositories", project, createHash("sha256").update(common).digest("hex").slice(0, 12));
      try {
        const has = refsOf((await said(as(this, HAS, git, at))).split("\n"));
        const offer = as(chats, OFFERS, theirs, common);
        offer.child.stdin!.end([...new Set(has.values())].map((c) => `${c}\n`).join(""));
        const [branches = "", known = ""] = (await said(offer)).split("\n\n");
        const wants = refsOf(branches.split("\n"));
        // A folder on no branch: its commit is kept under a name of its own.
        for (const f of of) if (!f.branch) wants.set(`refs/detached/${f.commit}`, f.commit);
        const had = new Set(has.values());
        const news = [...new Set(wants.values())].filter((c) => !had.has(c));
        if (news.length) {
          const both = known.split("\n").flatMap((l) => (l.startsWith("commit ") && COMMIT.test(l.slice(7)) ? [`^${l.slice(7)}`] : []));
          const packs = as(chats, '"$1" --git-dir="$2" pack-objects --revs --stdout -q', theirs, common);
          const takes = as(this, '"$1" -C "$2" index-pack --stdin --max-input-size="$3"', git, at, String(MOST_HISTORY));
          packs.child.stdout!.pipe(takes.child.stdin!);
          packs.child.stdin!.end([...news, ...both].map((l) => `${l}\n`).join(""));
          // One that ended early would leave the other waiting.
          takes.ended.catch(() => packs.child.kill("SIGTERM"));
          const [taken, packed] = await Promise.allSettled([said(takes), packs.ended]);
          for (const r of [taken, packed]) if (r.status === "rejected" && /maximum allowed size/.test(String(r.reason))) throw new Error("it is too large to carry over");
          for (const r of [packed, taken]) if (r.status === "rejected") throw r.reason;
        }
        const gone = [...has.keys()].filter((ref) => !wants.has(ref)).map((ref) => `delete ${ref}\n`);
        const now = [...wants].filter(([ref, c]) => has.get(ref) !== c).map(([ref, c]) => `update ${ref} ${c}\n`);
        // What goes first: a branch "a" may have made room for "a/b".
        const writes = as(this, '"$1" -C "$2" update-ref --stdin >/dev/null', git, at);
        writes.child.stdin!.end([gone, now].filter((l) => l.length).map((l) => `start\n${l.join("")}commit\n`).join(""));
        await said(writes);
        const first = of.find((f) => f.branch)?.branch;
        const remote = remoteOf(of[0]!.url);
        await said(
          as(
            this,
            '"$1" -C "$2" symbolic-ref HEAD "$3" || exit 1; "$1" -C "$2" -c gc.autoDetach=false gc --auto -q || true',
            git,
            at,
            first ? `refs/heads/${first}` : `refs/detached/${of[0]!.commit}`,
          ),
        );
        // Of the address no more than the name: it may hold a key, or name a program.
        out.has.push({ at, ...(remote && { repo: `${remote.host}/${remote.repo}` }), folders: of.map(({ url: _, ...f }) => f) });
      } catch (e) {
        for (const { dir } of of) out.lacks.push({ dir, why: signal.aborted ? "it took too long" : (e as Error).message });
      }
    }
    return out;
  }
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

interface Step {
  child: ChildProcess;
  /** Fails when it does, with its last words. */
  ended: Promise<void>;
}

/** A shell as that user. Its input stays open for what the caller has to say. */
function start(user: OtherUser, args: string[], signal: AbortSignal): Step {
  const { file, args: all, input } = user.asking("/bin/sh", args, "/", QUIETLY);
  const child = spawn(file, all, { cwd: "/", stdio: ["pipe", "pipe", "pipe"], env: fewVariables(), signal, killSignal: "SIGKILL" });
  // It may be over before it read everything.
  child.stdin.on("error", () => undefined);
  child.stdin.write(input);
  let err = "";
  child.stderr.setEncoding("utf8").on("data", (d: string) => (err = (err + d).slice(-2000)));
  const ended = new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err.replace(/\s+/g, " ").trim().slice(-300) || `git ended with ${code}`))));
  });
  // Looked at later, or not at all when another step failed first.
  ended.catch(() => undefined);
  return { child, ended };
}

/** What a step says, once it ended well. */
async function said({ child, ended }: Step): Promise<string> {
  let out = "";
  child.stdout!.setEncoding("utf8").on("data", (d: string) => {
    out += d;
    if (out.length > 16 * 1024 * 1024) child.kill("SIGKILL");
  });
  await ended;
  return out;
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
