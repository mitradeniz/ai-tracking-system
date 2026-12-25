/**
 * Giving a task to a chat on another computer (docs/cloud/protocol.md, "A task for another computer"): what the
 * command says, what comes back, and which tasks only the person's main computer takes.
 */

import { z } from "zod";
import { ACCESS_LEVELS, type AccessLevel } from "./phone.ts";
import { ID_PATTERN, type Task } from "./schema.ts";

/**
 * The mark of a task that needs the person's own sign-ins (a store, a bank, a console in the browser): a tag, so every
 * version of the app and of the file format keeps it. With several computers it goes to the main one only.
 */
export const SIGN_IN_TAG = "needs-sign-in";
export const needsSignIn = (task: Pick<Task, "tags">): boolean => task.tags.includes(SIGN_IN_TAG);

/** Whether a chat's access is within a computer's limit. A chat without levels (a command of its own) may do anything. */
export const withinAccess = (access: AccessLevel | undefined, limit: AccessLevel): boolean => ACCESS_LEVELS.indexOf(access ?? "full") <= ACCESS_LEVELS.indexOf(limit);

/**
 * What "task.take" takes: which task, and which chat. Nothing else, and a command with more in it is refused: how the
 * chat works, how much it may do and what it is told are for the computer it is on.
 */
const TakeArgsSchema = z.strictObject({ task: z.string().max(80).regex(ID_PATTERN), chat: z.string().max(80).regex(ID_PATTERN) });
export type TakeArgs = z.infer<typeof TakeArgsSchema>;

/** The arguments of "task.take", checked; null when they are not what it takes. */
export function parseTakeCommand(args: unknown): TakeArgs | null {
  const r = TakeArgsSchema.safeParse(args);
  return r.success ? r.data : null;
}

/**
 * Why a computer does not take a task:
 * - setup: the chat is not set up to run there
 * - auto: automatic dispatch is off there (the person turned it off, or stopped everything)
 * - busy: the chat is at work, or its window asks something
 * - full: as many chats work there as may at once
 * - limit: the chat's account waits for its usage limit ("until")
 * - access: the chat may do more there than that computer lets others start
 * - main: the task needs the person's sign-ins, and that computer is not the main one
 * - apart: the task is not ready there: it does not have the same plan or the same news yet
 * - failed: the chat could not be started; that computer says why
 * - load: that computer is at its limit now (cowork.ts)
 * - paths: a task that it may not run beside is in its way, by what that computer knows (cowork.ts)
 */
export const NOT_TAKEN = ["setup", "auto", "busy", "full", "limit", "access", "main", "apart", "failed", "load", "paths"] as const;
export type NotTaken = (typeof NOT_TAKEN)[number];

const TakenSchema = z.object({ event: z.string().min(1).max(128) });
const NotTakenSchema = z.object({ why: z.enum(NOT_TAKEN), until: z.iso.datetime().optional().catch(undefined) });

/** The "detail" of the answer: the event that says the task began there, or why it did not. */
export function readTakeAnswer(ok: boolean, detail: string): { event: string } | { why: NotTaken; until?: string } | null {
  try {
    const r = (ok ? TakenSchema : NotTakenSchema).safeParse(JSON.parse(detail));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

/**
 * Why a ready task waits for another computer, as the one that manages the project knows it. Besides the answers above:
 * - asked: it was sent there, and nobody knows yet whether it began: until then it goes to nobody else
 * - sent: it began there, and the news of it are on their way
 * - off: that computer is not on, or does not answer
 * - refused: it does not take this command (its policy, or it does not trust this computer)
 * - old: its version of the app does not know the command
 * - hub: the hub cannot be reached; also of a task for a chat of this computer, when another one could take the project over
 */
export const AWAY_WHY = [...NOT_TAKEN, "asked", "sent", "off", "refused", "old", "hub"] as const;
export interface AwayWait {
  /** The other computer's device id; left out with "hub". */
  computer?: string;
  why: (typeof AWAY_WHY)[number];
  until?: string;
}
