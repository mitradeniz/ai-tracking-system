/**
 * What the phone gets of a project's information (project-info.ts): the hub document "info", and the command that has it
 * collected again. The rules are in docs/cloud/protocol.md, the example both sides read is in protocol/vectors/phone.json.
 *
 * It is less than the computer keeps. The repository's address, the code folder, the scripts behind the commands and the
 * files something was read from stay there; packages/server/src/cloud/info.ts names what goes out, one by one.
 */

import { z } from "zod";
import { BranchRunsSchema, boundedList, CommandSchema, WorkflowEventSchema, FILE_PROBLEMS, JOB_KINDS, PartSchema, RUNS_PROBLEMS, TechSchema } from "./project-info.ts";

/** How long the texts and lists of the document may be: whoever writes it cuts them, and a reader takes no more. */
export const PHONE_INFO_LIMITS = {
  name: 120,
  about: 240,
  tech: 60,
  parts: 40,
  commands: 40,
  workflows: 20,
  /** Of one workflow. */
  jobs: 12,
  events: 6,
  /** Of one branch. */
  results: 20,
  problems: 10,
  /** Versions of one technology, languages of a part, branches of an event. */
  few: 3,
} as const;

const L = PHONE_INFO_LIMITS;
const time = z.iso.datetime({ offset: true });
const name = z.string().min(1).max(L.name);
const about = z.string().min(1).max(L.about);
const names = boundedList(name, L.few);

/** The hub document "info", with something in it. Everything is shown as plain text. */
export const PhoneInfoSchema = z.object({
  v: z.number(),
  /** When a computer collected it: the one that signed the document. */
  at: time,
  about: about.optional().catch(undefined),
  tech: boundedList(TechSchema.omit({ from: true }).extend({ name, versions: names }), L.tech),
  parts: boundedList(PartSchema.omit({ aboutFrom: true }).extend({ path: name, name: name.optional(), about: about.optional(), uses: names }), L.parts),
  commands: boundedList(CommandSchema.omit({ runs: true, from: true }).extend({ command: name, in: name.optional() }), L.commands),
  ci: z.object({
    workflows: boundedList(
      z.object({
        name,
        on: boundedList(WorkflowEventSchema.extend({ event: name, branches: names.optional(), tags: names.optional(), cron: names.optional() }), L.events),
        jobs: boundedList(z.object({ name, kinds: boundedList(z.enum(JOB_KINDS), JOB_KINDS.length) }), L.jobs),
      }),
      L.workflows,
    ),
    others: names,
  }),
  runs: z.object({
    /** Why there are no results, or only older ones. */
    problem: z.enum(RUNS_PROBLEMS).optional().catch("failed"),
    /** When GitHub was asked for the results that are here. */
    at: time.optional().catch(undefined),
    branches: boundedList(BranchRunsSchema.extend({ name }), 2).transform((all) => all.map((b) => ({ ...b, results: b.results.slice(0, L.results) }))),
  }),
  /** Files that were left out: their place in the code folder. */
  problems: boundedList(z.object({ file: name, why: z.enum(FILE_PROBLEMS).catch("unreadable") }), L.problems),
  /** The computer knows more than is here. */
  more: z.boolean().optional().catch(undefined),
});
export type PhoneInfo = z.infer<typeof PhoneInfoSchema>;

/** What stands in the place of the information of a project that is not told about any more. */
export const EMPTY_INFO = { v: 1 };

/** The document "info" as this version understands it; null when there is no information in it. */
export function readPhoneInfo(value: unknown): PhoneInfo | null {
  const r = PhoneInfoSchema.safeParse(value);
  return r.success ? r.data : null;
}

/**
 * Whether "project.refresh" came with nothing but the project, which is all it takes: the computer knows itself where
 * the project's files are and what it does with them. With anything else the command is refused.
 */
export const isRefreshCommand = (args: unknown): boolean => args === undefined || z.strictObject({}).safeParse(args).success;
