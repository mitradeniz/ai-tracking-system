/**
 * The contract between a computer and the phone: what the hub document "board" says about the tasks
 * and about what waits for the person, and the commands the phone answers with. The rules are in
 * docs/cloud/protocol.md; the example both sides read in their tests is protocol/vectors/phone.json.
 *
 * The computer works everything out (who waits for the person, which buttons make sense); the phone
 * only shows it. A reader leaves out what it does not know, so a phone and a computer of different
 * versions go on working together.
 */

import { z } from "zod";
import type { CommandAction } from "./cloud.ts";
import { COMMAND_ACTIONS } from "./cloud.ts";
import { AWAY_WHY } from "./computers.ts";
import { UPDATE_PROBLEMS } from "./project-info.ts";
import { ID_PATTERN, PERMISSION_KINDS } from "./schema.ts";

/**
 * What the person is needed for:
 * - decision: a chat asks something; an answer moves it on
 * - approval: a chat needs a right it does not have (a command, a folder, a step that was refused)
 * - signIn: somebody has to sign in at the computer; no answer from the phone helps
 * - review: finished work the person looks at before it counts as done
 * - failed: the chat gave up, or its run failed
 */
export const WAITING_KINDS = ["decision", "approval", "signIn", "review", "failed"] as const;
export type WaitingKind = (typeof WAITING_KINDS)[number];

/** How long the texts and lists of the document may be: whoever writes it cuts them. */
export const PHONE_LIMITS = {
  title: 200,
  question: 500,
  detail: 1500,
  note: 1000,
  label: 200,
  reason: 300,
  /** What the chat wrote last: of an open task, and of one that is done or was not started. */
  last: 1000,
  lastClosed: 300,
  choices: 5,
  waiting: 50,
  waitsFor: 20,
  away: 10,
  /** What a finished task still asks: as many as one report may have. */
  leftAsks: 30,
} as const;

/** An entry that cannot be read is left out; the others still count. */
const list = <T extends z.ZodType>(item: T) =>
  z.array(z.unknown()).transform((all): z.output<T>[] =>
    all.flatMap((x) => {
      const r = item.safeParse(x);
      return r.success ? [r.data] : [];
    }),
  );
const time = z.iso.datetime({ offset: true });
const taskId = z.string().max(80).regex(ID_PATTERN);
/** Made by the computer from the question and when it was asked (at least 128 bits); the phone only gives it back. */
const waitingId = z.string().regex(/^[A-Za-z0-9_-]{22,64}$/);
const isAction = (a: string): a is CommandAction => Object.hasOwn(COMMAND_ACTIONS, a);

export const PhoneChoiceSchema = z.object({
  /** The option in the chat's words. What the chat is told when it is picked stays on the computer. */
  label: z.string().min(1),
  recommended: z.boolean().optional(),
  /** An option of the app's own, not of the chat: the phone says it in its own language. */
  act: z.enum(["approve"]).optional().catch(undefined),
});

/** How much a chat may do without asking: only look, change files, or everything this user can do. */
export const ACCESS_LEVELS = ["readonly", "edit", "full"] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

/** A chat of the project, and how much it may do on the computer that wrote the board. */
export const PhoneChatSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** What its next run may do. Missing: the setting has no effect ("runs" says why), or the computer's app is older. */
  access: z.enum(ACCESS_LEVELS).optional().catch(undefined),
  /**
   * In place of "access", why this computer's setting says nothing: nothing here runs the chat, a command of its own does,
   * which has no levels, or it runs on another computer, which has settings of its own.
   */
  runs: z.enum(["manual", "custom", "elsewhere"]).optional().catch(undefined),
  /** The commands that do something for this chat now, of the ones this computer takes: "access.set", or nothing. */
  can: z
    .array(z.string())
    .transform((all) => all.filter(isAction))
    .optional()
    .catch(undefined),
});

/** One question, piece of work or problem that only the person can move on. */
export const WaitingSchema = z.object({
  id: waitingId,
  task: taskId,
  /** A kind from a later version is shown like a question. */
  kind: z.enum(WAITING_KINDS).catch("decision"),
  /** The chat it is about. */
  agent: z.string().optional(),
  since: time,
  /** What the chat asks or reports, and what it adds to that. Missing: the phone has a sentence per kind. */
  question: z.string().optional(),
  detail: z.string().optional(),
  /** What the manager wrote to the person about it. */
  note: z.string().optional(),
  /** Picked by their place, so all of them or none: one left out would move the others up. */
  choices: z.array(PhoneChoiceSchema).optional().catch(undefined),
  /** An answer in words is taken too. */
  text: z.boolean().optional(),
  /**
   * Picking an option gives a chat a right: only from a key that asks for the person each time it
   * signs, and only offered when the question or its detail says exactly what is allowed.
   */
  strong: z.boolean().optional(),
  /** approval: the sort of right. */
  need: z.enum(PERMISSION_KINDS).optional().catch(undefined),
});

/** One computer that a ready task waits for. */
export const PhoneAwaySchema = z.object({
  /** Missing: a reason this version does not know. (Lazy: computers.ts reads this file too.) */
  why: z.lazy(() => z.enum(AWAY_WHY)).optional().catch(undefined),
  /** What the computer that wrote the board calls it. */
  name: z.string().optional().catch(undefined),
  /** With "limit": until when, if that is known. */
  until: time.optional().catch(undefined),
});

/** One thing a finished task still asks the person, in its chat's words. Without "question": steps it was refused, which "detail" lists. */
export const PhoneLeftAskSchema = z.object({
  question: z.string().optional().catch(undefined),
  detail: z.string().optional().catch(undefined),
});

export const PhoneTaskSchema = z.object({
  id: taskId,
  title: z.string(),
  /** As the board has it (BoardStatus). */
  status: z.string(),
  /** As the desktop app shows it: the status, or "watching" or "needs_you". */
  shown: z.string().optional(),
  /** The chat that has the task, else the one it is planned for. */
  agent: z.string().optional(),
  /** The tasks it waits for: planned before it, or the ones its chat stopped for. */
  waitsFor: z.array(z.string()).optional(),
  reason: z.string().optional(),
  /** What its chat wrote last. */
  last: z.string().optional(),
  /** When something last happened to it. */
  at: time.optional(),
  /** Held back until a time. */
  later: z.object({ at: time, by: z.enum(["person", "manager"]).catch("person"), note: z.string().optional() }).optional(),
  /** The person works on it with its chat themselves: the manager leaves it alone. "kept": until they hand it back, whatever becomes of it. */
  withPerson: z.object({ agent: z.string(), since: time, kept: z.literal(true).optional().catch(undefined) }).optional().catch(undefined),
  /** Its chat watches what it started (CI, a deploy, a command) and goes on by itself: what, and until when at most, if that is known. */
  watching: z.object({ what: z.string(), until: time.optional().catch(undefined) }).optional().catch(undefined),
  /** The device id of the computer its chat is on, when that is not the one that wrote the board. */
  computer: z.string().optional(),
  /** Why it is ready and waits for another computer, one entry for each. Missing: it does not, or the computer's app is older. */
  away: list(PhoneAwaySchema).optional().catch(undefined),
  /**
   * Only with status "done": what its chat left open. "n": how many, "asks": those of them that ask the person something. It
   * stands in nobody's way and is in no other number. Missing: nothing is open, or the computer's app is older.
   */
  leftOpen: z
    .object({ n: z.number().int().positive(), asks: list(PhoneLeftAskSchema).optional().catch(undefined) })
    .optional()
    .catch(undefined),
  /** The commands that do something for this task now. The computer checks again when one comes. */
  can: z
    .array(z.string())
    .transform((all) => all.filter(isAction))
    .optional(),
});

/** The hub document "board". */
export const PhoneBoardSchema = z.object({
  v: z.number(),
  project: z.object({
    id: z.string(),
    name: z.string(),
    /**
     * The commands that do something for the whole project, of the ones this computer takes: "project.refresh", or
     * nothing. Missing: it takes none, or its app is older.
     */
    can: z
      .array(z.string())
      .transform((all) => all.filter(isAction))
      .optional()
      .catch(undefined),
  }),
  counts: z.record(z.string(), z.number()),
  chats: list(PhoneChatSchema).optional(),
  tasks: list(PhoneTaskSchema),
  /** Missing: the computer's app is older and cannot tell. Empty: nothing waits for the person. */
  waiting: list(WaitingSchema).optional(),
});

export type PhoneChoice = z.infer<typeof PhoneChoiceSchema>;
export type Waiting = z.infer<typeof WaitingSchema>;
export type PhoneChat = z.infer<typeof PhoneChatSchema>;
export type PhoneTask = z.infer<typeof PhoneTaskSchema>;
export type PhoneAway = z.infer<typeof PhoneAwaySchema>;
export type PhoneBoard = z.infer<typeof PhoneBoardSchema>;

/** The document "board" as this version understands it; null when it is not one. */
export function readPhoneBoard(value: unknown): PhoneBoard | null {
  const r = PhoneBoardSchema.safeParse(value);
  return r.success ? r.data : null;
}

/** The longest answer in words. A longer one is refused, not cut: half an answer may say something else. */
export const MAX_ANSWER_CHARS = 4000;

/** What the commands of the phone's task screen take. More than this in "args" is ignored. */
export const TASK_COMMAND_ARGS = {
  /** Answers what waits: with one of its options (counted from 0), or in words. */
  "task.answer": z
    .object({
      task: taskId,
      id: waitingId,
      choice: z
        .number()
        .int()
        .min(0)
        .max(PHONE_LIMITS.choices - 1)
        .optional(),
      text: z.string().trim().min(1).max(MAX_ANSWER_CHARS).optional(),
    })
    .refine((a) => (a.choice === undefined) !== (a.text === undefined), "either an option or words"),
  /** Brings the Terminal window of the task's chat to the front on its computer. */
  "task.show": z.object({ task: taskId }),
  /** Holds the task back until a time, or (null) lets it go. */
  "task.later": z.object({ task: taskId, at: time.nullable(), note: z.string().trim().max(300).optional() }),
  /** Stops the chat of this task, and no other. */
  "task.stop": z.object({ task: taskId }),
} as const satisfies Partial<Record<CommandAction, z.ZodType>>;

export type TaskCommand = keyof typeof TASK_COMMAND_ARGS;
export type TaskCommandArgs<A extends TaskCommand> = z.infer<(typeof TASK_COMMAND_ARGS)[A]>;

/** The arguments of one of these commands, checked; null when they are not what it takes. */
export function parseTaskCommand<A extends TaskCommand>(action: A, args: unknown): TaskCommandArgs<A> | null {
  const r = TASK_COMMAND_ARGS[action].safeParse(args);
  return r.success ? (r.data as TaskCommandArgs<A>) : null;
}

/** What "access.set" takes. A level this version does not know is refused, never read as another one. */
const AccessArgsSchema = z.object({ chat: z.string().max(80).regex(ID_PATTERN), access: z.enum(ACCESS_LEVELS) });
export type AccessArgs = z.infer<typeof AccessArgsSchema>;

/** The arguments of "access.set", checked; null when they are not what it takes. */
export function parseAccessCommand(args: unknown): AccessArgs | null {
  const r = AccessArgsSchema.safeParse(args);
  return r.success ? r.data : null;
}

/**
 * Why a command was not done, for the phone to say in its own language ("detail" is English):
 * - gone: what it was about is not there any more (the question was answered or changed, the window closed)
 * - busy: not now: the chat is at work, or it was done a moment ago (project.refresh)
 * - elsewhere: another computer has that chat, or manages the project
 * - refused: this computer does not take it (its policy, or a key it does not trust)
 * - strong: it needs a key that asks for the person each time it signs
 * - invalid: the command or its arguments are not ones this version knows
 * - macAsks: "task.show" waits for the person: macOS asks on the computer's screen whether the app may control the terminal
 * - macRefused: "task.show" is not possible: macOS was told not to let the app control the terminal
 * - noFolder, tooWide, slow, failed: "project.refresh" collected nothing, and why (UPDATE_PROBLEMS)
 */
export const RESULT_CODES = ["gone", "busy", "elsewhere", "refused", "strong", "invalid", "macAsks", "macRefused", ...UPDATE_PROBLEMS] as const;
export type ResultCode = (typeof RESULT_CODES)[number];

/** What goes back to the sender of a command, in its box. */
export const CommandResultSchema = z.object({
  ok: z.boolean(),
  detail: z.string().catch(""),
  code: z.enum(RESULT_CODES).optional().catch(undefined),
});
export type CommandResult = z.infer<typeof CommandResultSchema>;
