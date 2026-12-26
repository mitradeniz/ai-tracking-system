/**
 * Projects that are on the hub and not on this computer: which ones there are, and opening one of them with its plan
 * (docs/cloud/protocol.md, "Opening a project that is not here"). The hub says no more than an id. Everything else is
 * from the plan, and only from one that a computer signed that the person trusts here. The person shows the code
 * folder; the project file is written into it, and never over another one.
 */

import { readdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { FILE_EXTENSION, hubProjectId, localPlan, PROJECT_ID, sharedPlan, type PlanJson } from "@aitrack/core";
import { HttpError } from "../manager.ts";
import { docIn, errorsIn, textOf, type Revision } from "./plans.ts";
import { isComputer, type TrustedKey } from "./trust.ts";

/**
 * Why a project cannot be opened here:
 * - policy: this computer's policy.json names others
 * - none: no computer has put its plan on the hub
 * - untrusted: its newest plan is not from a computer that is trusted here
 * - closed: it is, but it does not open here: its key did not come (yet)
 * - errors: it has errors, or parts this version of the app does not know
 */
export type NotHere = "policy" | "none" | "untrusted" | "closed" | "errors";

export interface HubProject {
  /** Its id on the hub. */
  id: string;
  /** What the plan calls it; only of one that can be opened. */
  name?: string;
  tasks?: number;
  /** The computer that wrote the newest plan, by its name here, and whether it is this one. */
  by?: string;
  mine?: true;
  why?: NotHere;
  detail?: string;
}

/** What it needs of the running node. */
export interface Elsewhere {
  /** This computer. */
  me: string;
  /** The ids of the projects on the hub, as it gives them. */
  list(): Promise<unknown[]>;
  /** The ids of the projects that are open here, also of one whose file has errors now. */
  here(): Promise<string[]>;
  /** Whether the policy lets this project be shared; undefined: the policy cannot be read. */
  goesOut(project: string): Promise<boolean | undefined>;
  /** The newest plan, opened only when a computer that is trusted here wrote it, or this one. */
  read(project: string): Promise<Revision | null>;
  trusted(kid: string): TrustedKey | undefined;
  /** This file is a new copy of the project, made of this revision: what is known of one that was here before says nothing about it. */
  anew(project: string, file: string, from: Revision): Promise<void>;
  /** Done when nothing this computer began to send about the project is on its way any more. */
  over(project: string): Promise<void>;
  /** The project is open now: what the others did is taken, and this computer takes part. */
  opened(): Promise<void>;
}

const NO_POLICY = "This computer's policy.json cannot be read, so no project is taken from the hub.";

/** What can be said about one of them, and its plan as this computer's file has it, when it can be opened. */
async function look(hub: Elsewhere, id: string): Promise<{ project: HubProject; plan?: PlanJson; from?: Revision }> {
  const out = await hub.goesOut(id);
  if (out === undefined) throw new HttpError(409, NO_POLICY);
  // Not even asked for.
  if (!out) return { project: { id, why: "policy" } };
  const top = await hub.read(id);
  if (!top) return { project: { id, why: "none" } };
  const mine = top.by !== undefined && top.by === hub.me;
  const known = top.by === undefined ? undefined : hub.trusted(top.by);
  const project: HubProject = { id, ...(known && { by: known.name }), ...(mine && { mine }) };
  if (!mine && !isComputer(known)) return { project: { ...project, why: "untrusted" } };
  if (!top.got) return { project: { ...project, why: "closed" } };
  const doc = docIn(top.got);
  if (!doc) return { project: { ...project, why: "errors" } };
  // "." is the folder it is written into. What else belongs to a computer is left out, whatever the plan says.
  const plan = localPlan(sharedPlan(doc.plan), { format: "aitrack", version: 1, project: { id }, settings: { repoPath: "." } });
  const wrong = errorsIn(plan);
  if (wrong) return { project: { ...project, why: "errors", detail: wrong.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 500) } };
  const { name } = plan.project as { name: string };
  return { project: { ...project, name, tasks: Array.isArray(plan.tasks) ? plan.tasks.length : 0 }, plan, from: top };
}

/** The projects on the hub that are not on this computer. */
export async function projectsElsewhere(hub: Elsewhere): Promise<HubProject[]> {
  const here = new Set(await hub.here());
  const out: HubProject[] = [];
  // An id becomes a file's name: what is none is left out. One after the other, as the hub counts what a device asks.
  for (const id of new Set(await hub.list())) if (typeof id === "string" && PROJECT_ID.test(id) && !here.has(id)) out.push((await look(hub, id)).project);
  // Those that can be opened first.
  return out.sort((a, b) => Number(Boolean(a.why)) - Number(Boolean(b.why)));
}

/** The file in a folder that is this project already, under whatever name. */
async function fileOf(folder: string, id: string): Promise<string | undefined> {
  for (const name of (await readdir(folder)).filter((f) => f.endsWith(FILE_EXTENSION)).sort()) {
    const file = path.join(folder, name);
    try {
      const own = (JSON.parse(await readFile(file, "utf8")) as { project?: { id?: unknown } } | null)?.project?.id;
      if (typeof own === "string" && hubProjectId(own) === id) return file;
    } catch {
      // Not a plan that can be read: it says nothing about its project.
    }
  }
  return undefined;
}

/** The ones that are being opened: a second click finds the first. */
const opening = new Set<string>();

/**
 * Opens a project that is not here: writes its plan into the code folder and puts it in the list ("add"). All is
 * looked at again, as the plan, the trust list and the policy may be others than when the list was made.
 */
export async function openElsewhere<T>(hub: Elsewhere, id: string, folder: string, add: (file: string) => Promise<T>): Promise<T> {
  if (!PROJECT_ID.test(id)) throw new HttpError(400, "That is not a project's id.");
  const file = path.join(folder, `${id}${FILE_EXTENSION}`);
  if (opening.has(id)) throw new HttpError(409, "This project is being opened already.");
  opening.add(id);
  try {
    if ((await hub.here()).includes(id)) throw new HttpError(409, "This project is on this computer already.");
    const { project, plan, from } = await look(hub, id);
    if (!plan || !from) throw new HttpError(409, `This project cannot be opened here now: ${project.why}.`);
    const same = await fileOf(folder, id);
    if (same) throw new HttpError(409, `The project's file is in this folder already: ${same}`);
    try {
      // "wx": only when there is nothing under that name, also when it comes in this moment.
      await writeFile(file, textOf(plan), { flag: "wx" });
    } catch (e) {
      const { code } = e as NodeJS.ErrnoException;
      if (code === "EEXIST") throw new HttpError(409, `Another file has this name already: ${file}`);
      // It was made here a moment ago and is not whole.
      if (code === "ENOSPC" || code === "EIO" || code === "EDQUOT") await unlink(file).catch(() => undefined);
      throw new HttpError(500, `The project file could not be written: ${(e as Error).message}`);
    }
    // Before it is in the list, where it can be changed.
    try {
      await hub.anew(id, file, from);
    } catch (e) {
      // It was made here a moment ago, and nobody has seen it: the next try makes it again.
      await unlink(file).catch(() => undefined);
      throw new HttpError(500, `The project could not be opened: ${(e as Error).message}`);
    }
    const added = await add(file);
    // Not waited for: it may take the hub a while, and what fails there goes again by itself.
    void hub.opened().catch(() => undefined);
    return added;
  } finally {
    opening.delete(id);
  }
}
