/**
 * What a project is made of, as its files say it: technologies, parts, commands, and what runs on GitHub. A computer
 * collects it when the person asks for it (packages/server/src/project-info) and keeps it with the time. The app reads
 * this form; what the phone gets of it is in phone-info.ts.
 *
 * Everything in it is shown as plain text. Nobody guesses: what the files do not say is missing, and a reader says so.
 */

import { z } from "zod";

/** How long the texts and lists may be: whoever collects cuts them, so the whole stays small enough to send. */
export const PROJECT_INFO_LIMITS = {
  /** A name, a path, a command. */
  name: 160,
  /** What a file says about a part of the project. */
  about: 240,
  tech: 120,
  parts: 60,
  commands: 60,
  workflows: 30,
  /** Of one workflow. */
  jobs: 30,
  events: 12,
  /** Workflows with a result, of one branch. */
  results: 30,
  problems: 30,
  /** Versions of one technology, files it stands in, branches of an event. */
  few: 6,
} as const;

export const TECH_KINDS = ["language", "library", "tool"] as const;
export const COMMAND_KINDS = ["test", "build", "check"] as const;
/** What a job does. "deploy": it publishes something, or brings it to a server. */
export const JOB_KINDS = ["test", "build", "check", "deploy"] as const;
export const RUN_RESULTS = ["success", "failure", "cancelled", "skipped", "running", "other"] as const;
/**
 * Why there are no results from GitHub, or only older ones: the folder is no git repository, it has no remote, or one
 * that is not on github.com; the GitHub CLI is missing, nobody is signed in, the account may not see the repository;
 * no connection; anything else.
 */
export const RUNS_PROBLEMS = ["noGit", "noRemote", "otherHost", "noGh", "signedOut", "noAccess", "offline", "failed"] as const;
/** Why a file was left out: it is not in the form it should be, too large, a link (none is followed), or cannot be read. */
export const FILE_PROBLEMS = ["syntax", "tooLarge", "link", "unreadable"] as const;
/** Why nothing was collected: no code folder, one that holds far more than a project, it took too long, or anything else. */
export const UPDATE_PROBLEMS = ["noFolder", "tooWide", "slow", "failed"] as const;

export type TechKind = (typeof TECH_KINDS)[number];
export type CommandKind = (typeof COMMAND_KINDS)[number];
export type JobKind = (typeof JOB_KINDS)[number];
export type RunResult = (typeof RUN_RESULTS)[number];
export type RunsProblem = (typeof RUNS_PROBLEMS)[number];
export type FileProblem = (typeof FILE_PROBLEMS)[number];
export type UpdateProblem = (typeof UPDATE_PROBLEMS)[number];

const L = PROJECT_INFO_LIMITS;
/** A list of at most so many. An entry that this version cannot read is left out; the others still count. */
export const boundedList = <T extends z.ZodType>(item: T, most: number) =>
  z.array(z.unknown()).transform((all): z.output<T>[] =>
    all.slice(0, most).flatMap((x) => {
      const r = item.safeParse(x);
      return r.success ? [r.data] : [];
    }),
  );
const time = z.iso.datetime({ offset: true });
const name = z.string().min(1).max(L.name);
const about = z.string().min(1).max(L.about);
/** Paths are relative to the code folder, with "/". */
const names = boundedList(name, L.few);

export const TechSchema = z.object({
  kind: z.enum(TECH_KINDS),
  name,
  /** As the files say it, so it may be a range ("^4.1"). Empty: they name none. */
  versions: names,
  /** The files it stands in. */
  from: names,
});

export const PartSchema = z.object({
  path: name,
  /** Its name in its own file, when that is another one than the folder's. */
  name: name.optional(),
  about: about.optional(),
  /** The file "about" stands in. */
  aboutFrom: name.optional(),
  /** The languages its own files name. */
  uses: names,
});

export const CommandSchema = z.object({
  kind: z.enum(COMMAND_KINDS),
  /** What one types. */
  command: name,
  /** The folder to type it in; missing: the code folder itself. */
  in: name.optional(),
  /** What the project's file has behind it. */
  runs: about.optional(),
  /** The file it stands in. */
  from: name,
  /** It does not stand there: it is what everybody types with this tool. */
  usual: z.boolean().optional(),
});

export const WorkflowEventSchema = z.object({
  /** GitHub's word for it: "push", "pull_request", "schedule". */
  event: name,
  branches: names.optional(),
  tags: names.optional(),
  /** Times in cron's form, by UTC. */
  cron: names.optional(),
});

const WorkflowSchema = z.object({
  file: name,
  name,
  on: boundedList(WorkflowEventSchema, L.events),
  jobs: boundedList(z.object({ id: name, name, /** Empty: its steps do not tell. */ kinds: boundedList(z.enum(JOB_KINDS), JOB_KINDS.length) }), L.jobs),
});

export const BranchRunsSchema = z.object({
  name,
  /** The repository's main branch; the one the code folder is on. */
  main: z.boolean().optional(),
  current: z.boolean().optional(),
  /** The last run of each workflow. */
  results: boundedList(z.object({ workflow: name, result: z.enum(RUN_RESULTS).catch("other"), at: time }), L.results),
});

export const ProjectInfoSchema = z.object({
  v: z.literal(1),
  /** When it was collected. */
  at: time,
  about: about.optional(),
  aboutFrom: name.optional(),
  tech: boundedList(TechSchema, L.tech),
  parts: boundedList(PartSchema, L.parts),
  commands: boundedList(CommandSchema, L.commands),
  ci: z.object({
    workflows: boundedList(WorkflowSchema, L.workflows),
    /** Other services the project has a file for. Only that it is there is known. */
    others: names,
  }),
  runs: z.object({
    /** "github.com/owner/name": never who signs in there. */
    repo: name.optional(),
    /** Missing: the results are of this collection. */
    problem: z.enum(RUNS_PROBLEMS).optional().catch("failed"),
    /** git and gh were asked as the chats' own macOS user (docs/chats-user.md). "why": that user could not be asked, with "problem". Both stay on this computer. */
    chatsUser: z.boolean().optional(),
    why: z.string().min(1).max(2000).optional().catch(undefined),
    /** When the results were read. With "problem" it is an earlier time. */
    at: time.optional(),
    branches: boundedList(BranchRunsSchema, 2),
  }),
  /** Files that were left out. */
  problems: boundedList(z.object({ file: name, why: z.enum(FILE_PROBLEMS).catch("unreadable") }), L.problems),
  /** The project has more than was looked at or is listed. */
  more: z.boolean().optional(),
});

export type ProjectInfo = z.infer<typeof ProjectInfoSchema>;
export type ProjectTech = z.infer<typeof TechSchema>;
export type ProjectPart = z.infer<typeof PartSchema>;
export type ProjectCommand = z.infer<typeof CommandSchema>;
export type ProjectWorkflow = z.infer<typeof WorkflowSchema>;
export type WorkflowEvent = z.infer<typeof WorkflowEventSchema>;
export type BranchRuns = z.infer<typeof BranchRunsSchema>;

/** What the app shows: the information, whether it is being collected now, and why that failed last. */
export interface ProjectInfoState {
  /** Null: never collected. */
  info: ProjectInfo | null;
  updating: boolean;
  /** The last try, when it failed: "info" is still the one from before. */
  failed?: { at: string; why: UpdateProblem; folder?: string };
}

/** The information as this version understands it; null when it is none. */
export function readProjectInfo(value: unknown): ProjectInfo | null {
  const r = ProjectInfoSchema.safeParse(value);
  return r.success ? r.data : null;
}
