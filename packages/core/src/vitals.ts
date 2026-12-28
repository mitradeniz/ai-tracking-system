/**
 * How a computer of the person is doing (docs/cloud/protocol.md, "How a computer is doing"): what it says of itself
 * to the devices it trusts, closed for each of them. Read on the other computers, and on the phone.
 */

import { z } from "zod";

/** How often a computer looks at itself, and so the most often it says something. */
export const VITALS_EVERY_MS = 60_000;
/** Said again after this long, also when nothing changed: that is how a reader knows it still holds. */
export const VITALS_AGAIN_MS = 5 * 60_000;
/** What is older than this is not how the computer is now, whatever the hub says of its connection. */
export const VITALS_OLD_MS = 2 * VITALS_AGAIN_MS + VITALS_EVERY_MS;

const LIMITS = 6;

export interface Room {
  /** In bytes. */
  free: number;
  total: number;
}

export interface VitalLimit {
  /** The program whose account waits, by its name ("Claude Code"). Never whose account it is. */
  cli: string;
  /** When it goes on; "known" when the program said so itself, else it is worked out. */
  until: string;
  known: boolean;
}

/** Whatever is left out is not known: an older or newer version may not say it. */
export interface Vitals {
  v: 1;
  /** The app's version. */
  app?: string;
  /** When its connection to the hub began, in milliseconds by its own clock: another one means that it connected again. */
  since?: number;
  /** How busy the processor was since the last look, all cores together, in percent. */
  cpu?: number;
  cores?: number;
  memory?: Room;
  /** Of the disk the app keeps its data on. */
  disk?: Room;
  /** Chats at work now, in all projects of that computer. */
  chats?: number;
  /** Accounts that wait for their usage limit. Empty: none does. */
  limits?: VitalLimit[];
}

const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const RoomSchema = z.object({ free: count, total: count.min(1) }).refine((r) => r.free <= r.total);
/** One line without control characters, as it is shown to the person. */
const line = (max: number) => z.string().min(1).max(max).regex(/^[^\p{C}\p{Zl}\p{Zp}]+$/u);
const LimitSchema = z.object({ cli: line(60), until: z.iso.datetime(), known: z.boolean() });

// Each for itself: one that cannot be read leaves the others.
const VitalsSchema = z.object({
  v: z.literal(1),
  app: line(40).optional().catch(undefined),
  since: count.optional().catch(undefined),
  cpu: z.number().int().min(0).max(100).optional().catch(undefined),
  cores: count.min(1).max(4096).optional().catch(undefined),
  memory: RoomSchema.optional().catch(undefined),
  disk: RoomSchema.optional().catch(undefined),
  chats: count.max(10_000).optional().catch(undefined),
  limits: z.array(LimitSchema).max(LIMITS).optional().catch(undefined),
});

/** What a computer said of itself, checked; null when it is nothing this version knows. */
export function readVitals(value: unknown): Vitals | null {
  const r = VitalsSchema.safeParse(value);
  return r.success ? (Object.fromEntries(Object.entries(r.data).filter(([, v]) => v !== undefined)) as unknown as Vitals) : null;
}

const apart = (a: number | undefined, b: number | undefined, by: number): boolean => (a === undefined || b === undefined ? a !== b : Math.abs(a - b) >= by);
const share = (r: Room | undefined): number | undefined => r && (100 * r.free) / r.total;
const GB = 1e9;

/** Whether this is news to somebody who knows "last": not every percent is, but each chat and each limit. */
export function vitalsChanged(last: Vitals, now: Vitals): boolean {
  const limits = (v: Vitals) => JSON.stringify(v.limits?.map((l) => [l.cli, l.until, l.known]));
  return (
    last.app !== now.app ||
    last.cores !== now.cores ||
    last.chats !== now.chats ||
    limits(last) !== limits(now) ||
    apart(last.cpu, now.cpu, 20) ||
    apart(share(last.memory), share(now.memory), 10) ||
    // A tenth of what is free, and 1 GB at least: little room is told finely, much is not.
    apart(last.disk?.free, now.disk?.free, Math.max(GB, (last.disk?.free ?? 0) / 10))
  );
}

/** At most so many accounts, those that wait longest left out: they say the least about now. */
export const limitsSaid = (all: VitalLimit[]): VitalLimit[] => [...all].sort((a, b) => a.until.localeCompare(b.until) || a.cli.localeCompare(b.cli)).slice(0, LIMITS);
