/**
 * What the chats prepared and the person decides (docs/cloud/protocol.md, "What a chat prepared"): the hub document that
 * each computer writes for the phones, one in each of its projects with a request, and the command that approves or
 * declines one. The example both sides read is "requests" in protocol/vectors/phone.json.
 *
 * What the phone sends back is what it showed. The computer compares that with what waits: a phone cannot approve what
 * it left out, be it because it was changed, or because it is of a version that this phone does not know.
 */

import { z } from "zod";
import { PROJECT_ID, type CommandAction } from "./cloud.ts";
import { ID_PATTERN } from "./schema.ts";

/** Which documents these are; the rest of the name is made from the computer's id. */
export const REQUESTS = "req-";

/** What a chat can prepare; the others it does itself. */
export const REQUEST_ACTIONS = ["open", "folder", "cowork", "dispatch", "remove"] as const;
export type RequestAction = (typeof REQUEST_ACTIONS)[number];

export const REQUEST_LIMITS = {
  requests: 20,
  name: 200,
  folder: 400,
  why: 300,
  /** Tasks that would change, and their paths and dependencies together. */
  changes: 30,
  lines: 100,
  path: 300,
  /** All of one, as JSON: it goes back in a command, which has room for that. */
  bytes: 16_000,
} as const;

/** What a task of the plan would get. */
export const PhoneChangeSchema = z.object({
  id: z.string().min(1).max(80),
  allowedPaths: z.array(z.string()).optional(),
  dependsOn: z.array(z.string()).optional(),
  mainOnly: z.literal(true).optional(),
});

export const PhoneRequestSchema = z.object({
  /** A request for the same that comes later has another one. */
  id: z.string().regex(/^[0-9a-f]{16}$/),
  at: z.iso.datetime({ offset: true }),
  action: z.enum(REQUEST_ACTIONS),
  /** The chat that prepared it, its project, and the computer it is on when that is not the one that wrote this. */
  by: z.object({ chat: z.string().max(80).regex(ID_PATTERN), name: z.string(), project: z.string(), computer: z.string().optional() }),
  /** The project as this computer calls it. */
  project: z.string().optional(),
  /** open: the project's id on the hub. It is not open there yet, so this stands in another one's document. */
  hub: z.string().regex(PROJECT_ID).optional(),
  /** open, folder: the whole of it, with "~" for the home folder. */
  folder: z.string().optional(),
  /** dispatch */
  auto: z.enum(["on", "off"]).optional(),
  /** cowork: what the plan would get. */
  changes: z.array(PhoneChangeSchema).optional(),
  /** The chat's own words. They are not what is approved. */
  why: z.string().optional(),
  /** Something of it was cut or hidden: it is decided at the computer. */
  cut: z.literal(true).optional(),
  /** "request.decide", or nothing. */
  can: z.array(z.string()).optional(),
});
export type PhoneRequest = z.infer<typeof PhoneRequestSchema>;

/** The hub document "req-…". */
export interface PhoneRequests {
  v: 1;
  requests: PhoneRequest[];
}

/** One as the phone shows it, and gives it back: all but what may be done with it. */
export type ShownRequest = Omit<PhoneRequest, "can">;
export const shownRequest = ({ can: _, ...shown }: PhoneRequest): ShownRequest => shown;

/** The document as this version understands it; null when it is not one. A request that cannot be read is left out. */
export function readPhoneRequests(value: unknown): PhoneRequests | null {
  const doc = z.object({ v: z.number(), requests: z.array(z.unknown()) }).safeParse(value);
  if (!doc.success) return null;
  return {
    v: 1,
    requests: doc.data.requests.flatMap((x) => {
      const r = PhoneRequestSchema.safeParse(x);
      return r.success ? [r.data] : [];
    }),
  };
}

/** What "request.decide" takes, and nothing more: something in it that this version does not know may have been shown. */
const DecideArgsSchema = z.strictObject({ approve: z.boolean(), shown: PhoneRequestSchema.omit({ can: true }).loose() });
export interface DecideArgs {
  approve: boolean;
  /** As it came, also with what this version does not know: it is compared, not read. */
  shown: ShownRequest;
}

/** The arguments of "request.decide", checked; null when they are not what it takes. */
export function parseDecideCommand(args: unknown): DecideArgs | null {
  const r = DecideArgsSchema.safeParse(args);
  return r.success ? r.data : null;
}

/** Whether this computer lets the phone decide one of these. */
export const takesDecisions = (allow: readonly CommandAction[]): boolean => allow.includes("request.decide");
