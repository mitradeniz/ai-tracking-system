/**
 * What the chats on one computer ask, as that computer tells the person's others (docs/cloud/protocol.md, "What the
 * chats on a computer ask"). The texts are cut and cleaned like those of the phone's board before they leave.
 */

import { z } from "zod";
import { PHONE_LIMITS, WaitingSchema, type Waiting } from "./phone.ts";
import { ID_PATTERN } from "./schema.ts";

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
});

/** A task that a chat on that computer has. */
export type TaskThere = z.infer<typeof ThereSchema>;

/** The document: the tasks its chats have, and what of them waits for the person. */
export interface ChatsDoc {
  v: 1;
  tasks: TaskThere[];
  waiting: Waiting[];
}

const MOST_TASKS = 2000;

/** The document as this version understands it; null when it is not one. An entry that cannot be read is left out. */
export function readChatsDoc(value: unknown): ChatsDoc | null {
  const d = value as { v?: unknown; tasks?: unknown; waiting?: unknown } | null | undefined;
  if (d?.v !== 1 || !Array.isArray(d.tasks) || !Array.isArray(d.waiting)) return null;
  const each = <T extends z.ZodType>(all: unknown[], most: number, item: T) =>
    all.slice(0, most).flatMap((x): z.output<T>[] => {
      const r = item.safeParse(x);
      return r.success ? [r.data] : [];
    });
  return { v: 1, tasks: each(d.tasks, MOST_TASKS, ThereSchema), waiting: each(d.waiting, PHONE_LIMITS.waiting, WaitingSchema) };
}

/** What a task asks whose chat is on another computer. */
export interface AskedThere {
  /** That computer's device id. */
  computer: string;
  waiting: Waiting[];
  /** It takes an answer from here. What gives a chat a right is answered at that computer only. */
  answer?: true;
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
