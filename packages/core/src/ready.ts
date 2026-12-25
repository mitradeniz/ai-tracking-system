/**
 * Whether the person's computers are ready to work together on a project (docs/cloud/protocol.md, "Before they work
 * together"). A computer says it in words from the lists below and in numbers of nothing: no address, no folder, no
 * account and no text of a program has a place in it.
 */

import { z } from "zod";
import type { Vitals } from "./vitals.ts";
import { LEFT_MEMORY } from "./cowork.ts";

/**
 * The code that the chats of a computer work in:
 * - same: a clone of the repository that was asked about
 * - some: a clone with a remote; nobody said which one it should be
 * - other: a clone of another one
 * - noRemote: a repository that is nowhere else
 * - noRepository, noFolder: no git there, or no such folder
 * - unknown: git is not installed, or did not answer
 */
export const REPO_STATES = ["same", "some", "unknown", "other", "noRemote", "noRepository", "noFolder"] as const;
export type RepoState = (typeof REPO_STATES)[number];
export const ANSWERS = ["yes", "no", "unknown"] as const;
export type YesNo = (typeof ANSWERS)[number];
/** Whether somebody is signed in to a chat's program; "missing": the program is not installed. */
export const SIGN_INS = ["yes", "no", "unknown", "missing"] as const;
export type SignIn = (typeof SIGN_INS)[number];

export interface ReadyChat {
  /** Its id in the plan. */
  chat: string;
  signIn: SignIn;
}

export interface Ready {
  v: 1;
  /** Of several folders, the one that lacks the most. */
  repo: RepoState;
  /** Whether it may send code to where the clone came from. */
  push: YesNo;
  /** The chats that are set up on that computer. */
  chats: ReadyChat[];
  /** Whether there is room enough. */
  disk: YesNo;
  memory: YesNo;
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const ReadySchema = z.strictObject({
  v: z.literal(1),
  repo: z.enum(REPO_STATES),
  push: z.enum(ANSWERS),
  chats: z.array(z.strictObject({ chat: z.string().regex(ID), signIn: z.enum(SIGN_INS) })).max(100),
  disk: z.enum(ANSWERS),
  memory: z.enum(ANSWERS),
});

/** What another computer answered, checked; null when it is nothing this version knows. */
export function readReady(text: string): Ready | null {
  try {
    const r = ReadySchema.safeParse(JSON.parse(text));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

/** The most repositories that are asked about. */
const REPOS = 20;

/** What "cowork.check" takes: the marks of the repositories the asking computer works in, or nothing. Null: something else. */
export function parseReadyCommand(args: unknown): { repos: string[] } | null {
  const r = z.strictObject({ repos: z.array(z.string().regex(/^[A-Za-z0-9_-]{43}$/)).max(REPOS).optional() }).safeParse(args ?? {});
  return r.success ? { repos: r.data.repos ?? [] } : null;
}

/** So much of the disk has to be free, in bytes: for a worktree with its packages and a build. */
export const ENOUGH_DISK = 5e9;

export function enoughRoom(v: Pick<Vitals, "disk" | "memory">): Pick<Ready, "disk" | "memory"> {
  const says = (enough: boolean | undefined): YesNo => (enough === undefined ? "unknown" : enough ? "yes" : "no");
  return { disk: says(v.disk && v.disk.free >= ENOUGH_DISK), memory: says(v.memory && (100 * v.memory.free) / v.memory.total >= LEFT_MEMORY) };
}

/**
 * Another computer as the check found it: it answered ("ready"), or why not. "off": it is not connected; "silent": no
 * answer came; "old": its app does not know the question; "refused": its own rules leave the question out; "notOpen":
 * it does not have the project; "failed": it could not look.
 */
export const THERE_STATES = ["ready", "off", "silent", "old", "refused", "notOpen", "failed"] as const;
export interface ReadyThere {
  id: string;
  name: string;
  state: (typeof THERE_STATES)[number];
  /** Only with "ready". */
  ready?: Ready;
}

export interface ReadyCheck {
  at: string;
  here: Ready;
  others: ReadyThere[];
  /** This computer has no connection to the hub: it could ask nobody. */
  offline?: true;
}

/** Why the computers may not work together yet. Without "computer": this one. */
export interface CoworkBlock {
  computer?: string;
  why: Exclude<RepoState, "same" | "some">;
}

/**
 * What has to be put right first: the work of one computer reaches the others only over the repository they share. This
 * computer always needs one; another one when chats are set up there, as it would get tasks. All else that is missing is
 * said and is no reason: the tasks go to who can take them.
 */
export function coworkBlocks({ here, others }: Pick<ReadyCheck, "here" | "others">): CoworkBlock[] {
  const why = (r: Ready) => (r.repo === "same" || r.repo === "some" ? undefined : r.repo);
  const mine = why(here);
  return [
    ...(mine ? [{ why: mine }] : []),
    ...others.flatMap(({ id, ready }) => {
      const theirs = ready?.chats.length ? why(ready) : undefined;
      return theirs ? [{ computer: id, why: theirs }] : [];
    }),
  ];
}
