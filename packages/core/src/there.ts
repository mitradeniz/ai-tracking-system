/**
 * What a chat asks of another computer of the person: how the app there is set up ("app.look"), and the simple things a
 * chat may do in it ("app.do"). docs/cloud/protocol.md, "What a chat asks of another computer".
 *
 * That computer goes by its own rules. What is said here of the chat that asks can only take rights away from it there.
 */

import { z } from "zod";
import { ACCESS_LEVELS } from "./phone.ts";
import { PROJECT_ID } from "./cloud.ts";
import { ID_PATTERN } from "./schema.ts";
import { parseFileRef, type FileRef } from "./seal.ts";

const AskerSchema = z.strictObject({
  /** Its project, by its id on the hub, and its id in it. */
  project: z.string().regex(PROJECT_ID),
  chat: z.string().max(80).regex(ID_PATTERN),
  /** What it may do where it runs: it gets no more than that on the other computer either. */
  access: z.enum(ACCESS_LEVELS),
  unattended: z.boolean(),
  network: z.boolean(),
  workCommands: z.boolean(),
  autoPermissions: z.boolean(),
});
/** The chat that asks, as its own computer says. */
export type Asker = z.infer<typeof AskerSchema>;

const LookSchema = z.strictObject({ all: z.literal(true).optional(), check: z.literal(true).optional() }).refine((a) => !(a.all && a.check));
/** "all": the whole app, and not only the project the command names; "check": also whether the computers are ready to work together on it. */
export type AppLook = z.infer<typeof LookSchema>;

/** The project is the command's own: with a second one here, which of them was looked at would not be clear. */
const DoSchema = z.strictObject({ by: AskerSchema, action: z.string().min(1).max(40), args: z.record(z.string().max(40), z.string().max(40_000)).refine((a) => !Object.hasOwn(a, "project")) });
export type AppDo = z.infer<typeof DoSchema>;

/** What "app.look" takes; null: something else. */
export function parseAppLook(args: unknown): AppLook | null {
  return LookSchema.safeParse(args ?? {}).data ?? null;
}

/** What "app.do" takes; null: something else. */
export function parseAppDo(args: unknown): AppDo | null {
  return DoSchema.safeParse(args).data ?? null;
}

/** So long an answer goes in the result itself; a longer one in a file (seal.ts), and the result has its key. */
const INLINE = 3500;

export const appAnswer = (said: object): { text: string } | { bytes: Uint8Array } => {
  const text = JSON.stringify({ said });
  return text.length <= INLINE ? { text } : { bytes: new TextEncoder().encode(JSON.stringify(said)) };
};

const object = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** What the other computer answered, or the file that has it; null when it is neither. */
export function readAppAnswer(text: string): { said: Record<string, unknown> } | { ref: FileRef } | null {
  try {
    const o = object(JSON.parse(text));
    const said = object(o?.said);
    const ref = said ? null : parseFileRef(o);
    return said ? { said } : ref ? { ref } : null;
  } catch {
    return null;
  }
}

/** The same out of a file; null when it is not an answer. */
export function readAppFile(bytes: Uint8Array): Record<string, unknown> | null {
  try {
    return object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  } catch {
    return null;
  }
}
