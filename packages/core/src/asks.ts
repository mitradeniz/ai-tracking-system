/**
 * What the chats on one computer ask, as that computer tells the person's others (docs/cloud/protocol.md, "What the
 * chats on a computer ask"). The texts are cut and cleaned like those of the phone's board before they leave.
 */

import { z } from "zod";
import { readKept, type Kept } from "./kept.ts";
import { readMarks, type Marks } from "./marks.ts";
import { onlyPersonGives } from "./person.ts";
import { PHONE_LIMITS, WaitingSchema, type Waiting } from "./phone.ts";
import { ID_PATTERN } from "./schema.ts";

/** How long "what it watches" may be. */
export const MOST_WATCHED = 200;

const ThereSchema = z.object({
  id: z.string().max(80).regex(ID_PATTERN),
  /** As that computer has it (BoardStatus): what it asks counts only while the reader has the task the same way. */
  status: z.string().max(40),
  /** The chat that has it. */
  agent: z.string().max(80).optional(),
  /** When something last happened to it. */
  at: z.string().max(40).optional(),
  /** Its chat takes an answer now. */
  answer: z.boolean().optional(),
  /** The manager of the project may answer it too: a plain question, and the person has not kept the task for themselves there. */
  manager: z.boolean().optional(),
  /** With "manager": what its chat wrote last, which the question may be about. */
  last: z.string().optional(),
  /** It watches what it started (CI, a deploy, a command) and goes on by itself: what, and until when, if that is known. */
  watching: z.object({ what: z.string().min(1).max(MOST_WATCHED), until: z.iso.datetime({ offset: true }).optional() }).optional().catch(undefined),
});

/** A task that a chat on that computer has. */
export type TaskThere = z.infer<typeof ThereSchema>;

/** The document: the tasks its chats have, and what of them waits for the person. */
export interface ChatsDoc {
  v: 1;
  tasks: TaskThere[];
  waiting: Waiting[];
  /** What was said about the project's tasks, wherever it was said, as far as that computer knows it. Left out: nothing, or its app is older. */
  marks?: Marks;
  /** What the project's manager keeps, on whichever computer (kept.ts). Left out: nothing, or its app is older. */
  kept?: Kept;
}

const MOST_TASKS = 2000;

/** The longest last message of a chat that the manager on another computer gets. A longer one is not cut: the person reads it. */
export const MANAGER_LAST = 4000;

/**
 * Whether a manager may answer it: an option or words that only say how the work goes on. Not what gives a chat a right, a
 * sign-in, finished work, nor a question whose words are about what only the person gives. The computer the chat runs on
 * goes by this, and so does the one whose manager would answer.
 */
export const plainQuestion = (w: Waiting): boolean =>
  w.kind === "decision" &&
  !w.strong &&
  !w.need &&
  Boolean(w.question && (w.text || w.choices?.length)) &&
  !w.choices?.some((c) => c.act) &&
  ![w.question, w.detail, ...(w.choices ?? []).map((c) => c.label)].some(onlyPersonGives);

/** The document as this version understands it; null when it is not one. An entry that cannot be read is left out. */
export function readChatsDoc(value: unknown): ChatsDoc | null {
  const d = value as { v?: unknown; tasks?: unknown; waiting?: unknown; marks?: unknown; kept?: unknown } | null | undefined;
  if (d?.v !== 1 || !Array.isArray(d.tasks) || !Array.isArray(d.waiting)) return null;
  const each = <T extends z.ZodType>(all: unknown[], most: number, item: T) =>
    all.slice(0, most).flatMap((x): z.output<T>[] => {
      const r = item.safeParse(x);
      return r.success ? [r.data] : [];
    });
  const marks = readMarks(d.marks);
  const kept = readKept(d.kept);
  return { v: 1, tasks: each(d.tasks, MOST_TASKS, ThereSchema), waiting: each(d.waiting, PHONE_LIMITS.waiting, WaitingSchema), ...(marks && { marks }), ...(kept && { kept }) };
}

/** What the chat of a task watches that is on another computer. */
export interface WatchedThere {
  /** That computer's device id. */
  computer: string;
  what: string;
  /** ISO time. Left out: it is not known. */
  until?: string;
}

/** What a task asks whose chat is on another computer. */
export interface AskedThere {
  /** That computer's device id. */
  computer: string;
  waiting: Waiting[];
  /** It takes an answer from here. What gives a chat a right is answered at that computer only. */
  answer?: true;
  /** The manager may answer it too, when it is on and manages the project here. */
  manager?: true;
  /** With "manager": what its chat wrote last. */
  last?: string;
}

/**
 * What became of an answer to a chat on another computer:
 * - sent: its chat has it
 * - gone: the question was answered or changed meanwhile
 * - busy: the chat is at work
 * - strong: it would give the chat a right, or the chat asks for one now
 * - refused: that computer does not take it from this one
 * - off: it is off, or does not answer: nothing was sent
 * - unknown: it was sent, and no answer came. Sending it again is safe: a question is answered once
 * - hub: this computer has no connection to the hub
 * - failed: the chat did not take it
 */
export const ANSWERED = ["sent", "gone", "busy", "strong", "refused", "off", "unknown", "hub", "failed"] as const;
export type Answered = (typeof ANSWERED)[number];
