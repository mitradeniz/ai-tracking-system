/**
 * The plan on several computers (docs/cloud/protocol.md, "The plan"). It is a document with revisions on the hub, and
 * each computer has a copy: its .aitrack file. What changed here is found by comparing that file with the newest
 * revision both sides had, so a change made offline, in an editor or by a chat goes out as well.
 *
 * A change goes "on top of revision N". When another came first, it is put on top of that one (core/plan-merge.ts), here
 * and not on the hub, which cannot read it. What does not go on top of it is kept with both versions for the person.
 *
 * Each revision says what is in it: up to which revision of each computer ("has", signed and closed with it). So a
 * revision that lacks something, because its writer could not read it or the hub put an older one back, is not taken
 * for one that undid it.
 */

import { createHash } from "node:crypto";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { checkProject, decideChange, EditError, localPlan, mergePlans, planValue, sameValue, sharedPlan, type Content, type HeldChange, type PlanJson, type Sealed } from "@aitrack/core";
import { readJson, writeSecretJson } from "./trust.ts";

/** Which revisions are in a plan: by computer, the number of its newest one. */
type Has = Record<string, number>;

/** What a revision holds. */
export interface PlanDoc {
  v: 1;
  has: Has;
  /** The computers its writer gave the key to: another one cannot open it. */
  to: string[];
  plan: PlanJson;
}

/** A revision as the hub gave it. "n" tells it from every other of its writer, also one that does not open. */
export interface Revision {
  rev: number;
  by?: string;
  n?: string;
  /** What is in it, when a computer that is trusted here wrote it, or this one, and it can be opened. */
  got: Content | null;
}

export interface PlanHub {
  /** This computer. */
  me: string;
  /** The newest revision, or a certain one; null: there is no such one. */
  read(project: string, rev?: number): Promise<Revision | null>;
  /** Closed for the computers trusted here, and for nobody else. */
  seal(project: string, seq: number, body: unknown): Promise<Sealed>;
  /** Puts it on top of a revision, and returns its number; null: another one came first. */
  put(project: string, base: number, sealed: Sealed): Promise<number | null>;
  /** The other computers that are trusted here. */
  computers(): string[];
  /** Whether the person took this device out here. */
  takenOut(kid: string): boolean;
}

/** The plan files of this computer. */
export interface PlanFiles {
  read(key: string): Promise<string>;
  /** Writes what "work" makes of the text; undefined: nothing. No other change of the app comes between, and "work" is asked again when the file changed meanwhile. */
  edit(key: string, work: (text: string) => Promise<string | undefined>): Promise<void>;
  /** The tasks that a chat has now: as in the app, they are not taken out of the plan. */
  busy(key: string): ReadonlySet<string>;
}

/** The newest revision that is also in this computer's plan. */
interface Common {
  rev: number;
  by: string;
  n: string;
  seq: number;
  to: string[];
  plan: PlanJson;
}

/** A change that waits for the person: with whose version it did not go together, and since when. */
interface Held {
  change: HeldChange;
  by: string;
  since: string;
}

interface Saved {
  /** The file here it is about: another copy of the project starts anew. */
  key: string;
  common?: Common;
  has: Has;
  held: Held[];
  /** A revision on its way into the file: on the disk before the file is written, and "text" says whether it was. */
  taking?: Pick<Saved, "has" | "held"> & { common: Common; text: string };
  /** What this computer sent last, until the hub's answer is there. */
  sending?: Omit<Common, "rev"> & { has: Has };
  /** The person said that the two plans belong together. */
  join?: true;
  /** The computers that this one wrote the plan for: once for each that its writer did not know. */
  gave?: string[];
}

/**
 * Why the plans are not brought together now:
 * - closed: its writer is not a computer that is trusted here, or its key did not come (yet)
 * - errors: the plan there has errors, or parts this version of the app does not know
 * - other: the two have nothing in common; they may be two projects with one id
 * - refused: the hub does not take this one
 */
export interface PlanTrouble {
  why: "closed" | "errors" | "other" | "refused";
  by?: string;
  detail?: string;
}

export interface PlanQuestion extends HeldChange {
  id: string;
  by: string;
  since: string;
  /** What stands in the plan now. */
  there?: unknown;
  choices: PlanChoice[];
}
export type PlanChoice = "mine" | "theirs" | "both";

const isObject = (v: unknown): v is PlanJson => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");
const idOf = ({ at, was, now }: HeldChange) => hashOf(JSON.stringify([at, was, now])).slice(0, 16);
const covers = (has: Has, by: string, seq: number) => (Object.hasOwn(has, by) ? has[by]! : 0) >= seq;
const newest = (...all: Has[]): Has => {
  const out = new Map<string, number>();
  for (const has of all) for (const [kid, seq] of Object.entries(has)) out.set(kid, Math.max(out.get(kid) ?? 0, seq));
  return Object.fromEntries(out);
};
export const errorsIn = (plan: PlanJson): string => checkProject(plan).issues.filter((i) => i.level === "error").map((i) => i.message).join(" ");
export const textOf = (plan: PlanJson) => JSON.stringify(plan, null, 2) + "\n";

/** The plan in a text, or undefined when it has errors: then nothing is taken into it, and it goes nowhere. */
function planIn(text: string): PlanJson | undefined {
  try {
    const plan = JSON.parse(text) as unknown;
    return isObject(plan) && !errorsIn(plan) ? plan : undefined;
  } catch {
    return undefined;
  }
}

export function docIn(got: Content | null): PlanDoc | null {
  const d = got?.body as Partial<PlanDoc> | null | undefined;
  if (!isObject(d) || d.v !== 1 || !Array.isArray(d.to) || !isObject(d.plan) || !isObject(d.has) || !Object.values(d.has).every((n) => Number.isSafeInteger(n) && (n as number) >= 0)) return null;
  return d as PlanDoc;
}

/** What is kept of a revision that is in the plan here now; undefined: it cannot be opened, or is not whole. */
function takenFrom(r: Revision): { common: Common; has: Has } | undefined {
  const doc = docIn(r.got);
  if (!doc || !r.got || !r.by || !r.n || !Number.isSafeInteger(r.got.seq)) return undefined;
  const { seq } = r.got;
  return { common: { rev: r.rev, by: r.by, n: r.n, seq, to: doc.to, plan: doc.plan }, has: newest(doc.has, { [r.by]: seq }) };
}

/** Whether two plans can be of one project: one has no tasks yet, or they share one. */
function related(a: PlanJson, b: PlanJson): boolean {
  const tasks = (p: PlanJson) => (Array.isArray(p.tasks) ? (p.tasks as PlanJson[]) : []);
  const known = new Set(tasks(a).map((t) => JSON.stringify([t.id, t.title])));
  return !known.size || !tasks(b).length || tasks(b).some((t) => known.has(JSON.stringify([t.id, t.title])));
}

/** The hub's answer says that it will not take this plan, however often it is sent. */
const refusal = (e: unknown): string | undefined => {
  const { status, message } = e as { status?: unknown; message?: string };
  return typeof status === "number" && (status === 507 || (status < 500 && ![401, 408, 425, 429].includes(status))) ? message : undefined;
};

/** How far back a revision is looked for that both sides had. */
const LOOK_BACK = 20;
/** How often another computer may come first before this one waits for the next change. */
const TRIES = 6;

type There = Pick<Revision, "rev" | "by"> &
  (
    | { is: "none" | "same" | "old" | "past" | "closed" }
    | { is: "new"; common: Common; has: Has }
  );

export class Plans {
  private readonly saved = new Map<string, Saved>();
  /** Where the hub was looked at since something new was heard of it. */
  private readonly looked = new Map<string, There>();
  private readonly trouble = new Map<string, PlanTrouble>();
  /** What the hub refused, until something changes. */
  private readonly refused = new Map<string, PlanJson>();
  private readonly turns = new Map<string, Promise<unknown>>();
  /** How often something new was heard of: what was seen before that is not the newest any more. */
  private heard = 0;
  private hub?: PlanHub;
  private stopped = false;
  /** Called with a project's id on the hub when what the person is shown about it changed. */
  onChange: (project: string) => void = () => undefined;

  constructor(
    private readonly dir: string,
    private readonly files: PlanFiles,
    private readonly log: (message: string) => void = () => undefined,
  ) {}

  /** Reads what is known of each project; the questions are there without a hub too. */
  async load(): Promise<this> {
    for (const name of await readdir(this.dir).catch(() => [] as string[])) {
      const project = /^([a-z0-9][a-z0-9-]*)\.json$/.exec(name)?.[1];
      const saved = project && (await readJson<Saved | null>(path.join(this.dir, name), null));
      if (project && saved && typeof saved.key === "string" && isObject(saved.has) && Array.isArray(saved.held)) this.saved.set(project, saved);
    }
    return this;
  }

  connect(hub: PlanHub): void {
    this.hub = hub;
  }

  stop(): void {
    this.stopped = true;
  }

  /** There may be something new on the hub: in a project, or anywhere. */
  stale(project?: string): void {
    this.heard += 1;
    for (const all of [this.looked, this.refused]) {
      if (project === undefined) all.clear();
      else all.delete(project);
    }
  }

  /** The projects whose copy is still open here, also one whose file has errors now and does not say which project it is. */
  async here(): Promise<string[]> {
    const out: string[] = [];
    for (const [project, { key }] of [...this.saved]) {
      try {
        await this.files.read(key);
        out.push(project);
      } catch {
        // Taken off the list, or its file is gone.
      }
    }
    return out;
  }

  /**
   * A new copy of a project comes from the hub, made of this revision: the one that was here before is not what it is
   * compared with. Known before the copy is in the list, so that what is changed in it at once is a change like every
   * other, and not one of two plans that nobody knows the older one of. What waits for the person stays.
   */
  anew(project: string, key: string, from: Revision): Promise<void> {
    return this.inTurn(project, async () => {
      const s = this.saved.get(project);
      await this.save(project, { key, has: {}, held: (s?.taking ?? s)?.held ?? [], ...takenFrom(from) });
      this.stale(project);
    });
  }

  /** One thing after the other for each project. */
  private inTurn<T>(project: string, work: () => Promise<T>): Promise<T> {
    const next = (this.turns.get(project) ?? Promise.resolve()).then(work);
    this.turns.set(project, next.catch(() => undefined));
    return next;
  }

  private async save(project: string, s: Saved): Promise<void> {
    if (this.stopped) throw new Error("the app is closing");
    await writeSecretJson(path.join(this.dir, `${project}.json`), s, true);
    this.saved.set(project, s);
  }

  private tell(project: string, trouble?: PlanTrouble): void {
    const before = this.trouble.get(project);
    if (JSON.stringify(before) === JSON.stringify(trouble)) return;
    if (trouble) this.trouble.set(project, trouble);
    else this.trouble.delete(project);
    if (trouble) this.log(`cloud: the plan of ${project} is not brought together with the one on the hub: ${{ closed: "it cannot be opened here", errors: `it has errors: ${trouble.detail}`, other: "they have nothing in common", refused: `the hub does not take it: ${trouble.detail}` }[trouble.why]}`);
    this.onChange(project);
  }

  /** What is known about a project here; anew for another copy of it, but for what waits for the person; and with what a crash left half done put right. */
  private async known(key: string, project: string): Promise<Saved> {
    const s = this.saved.get(project);
    if (s?.key !== key) return { key, has: {}, held: (s?.taking ?? s)?.held ?? [] };
    if (!s.taking) return s;
    const { taking, ...rest } = s;
    const written = hashOf(await this.files.read(key)) === taking.text;
    // Not written, or changed since: it is taken once more, and what was held then is not forgotten.
    const next: Saved = written ? { ...rest, common: taking.common, has: taking.has, held: taking.held } : { ...rest, held: unique([...rest.held, ...taking.held]) };
    await this.save(project, next);
    return next;
  }

  /** Brings what is new on the hub into the file here. */
  take(key: string, project: string): Promise<void> {
    return this.inTurn(project, async () => void (await this.bring(key, project)));
  }

  /** The same, and then sends what changed here. */
  sync(key: string, project: string): Promise<void> {
    return this.inTurn(project, async () => {
      for (let tries = 0; tries < TRIES && !this.stopped; tries += 1) {
        const there = await this.bring(key, project);
        if (!there || (await this.send(key, project, there))) return;
        this.stale(project);
      }
    });
  }

  /** Where the hub is, with all of it in the file here; null: that cannot be now. */
  private async bring(key: string, project: string): Promise<There | null> {
    let there = this.looked.get(project);
    if (!there) {
      const { heard } = this;
      there = await this.look(key, project);
      if (there.is === "new") {
        const taken = await this.merge(key, project, there);
        // The file here has errors: looked at again when it is repaired.
        if (taken === undefined) return null;
        if (taken) there = { rev: there.rev, by: there.by, is: "same" };
      }
      if (heard === this.heard) this.looked.set(project, there);
      if (there.is === "closed") this.tell(project, { why: "closed", by: there.by });
      else if (there.is !== "new") this.tell(project);
    }
    return there.is === "closed" || there.is === "new" ? null : there;
  }

  private async look(key: string, project: string): Promise<There> {
    const hub = this.hub!;
    const s = await this.known(key, project);
    const top = await hub.read(project);
    if (!top?.rev) return { rev: 0, is: "none" };
    for (let r: Revision | null = top; r?.rev; r = r.rev > 1 && top.rev - r.rev < LOOK_BACK ? await hub.read(project, r.rev - 1) : null) {
      const at = { rev: top.rev, by: r.by };
      const found = await this.compare(project, s, r);
      // Below one that says nothing here: what this computer has goes on top of it when there is a change, not before.
      if (found) return r === top || typeof found !== "string" ? (typeof found === "string" ? { ...at, is: found } : { ...at, is: "new", ...found }) : { ...at, is: "past" };
      // One of a device that was taken out does not count, nor does one of this computer that it cannot open any more.
      if (r.by === undefined || (r.by !== hub.me && !hub.takenOut(r.by))) return { ...at, is: "closed" };
    }
    return { rev: top.rev, by: top.by, is: "past" };
  }

  /** Whether a revision is the newest one here, an older one, or new; undefined: nobody knows, it cannot be opened. */
  private async compare(project: string, s: Saved, r: Revision): Promise<"same" | "old" | { common: Common; has: Has } | undefined> {
    const { common, sending } = s;
    if (common && r.by === common.by && r.n === common.n) return "same";
    if (sending && r.by === sending.by && r.n === sending.n) {
      // The hub had it, and its answer did not come.
      const { has, ...sent } = sending;
      await this.save(project, { ...s, common: { ...sent, rev: r.rev }, has, sending: undefined });
      return "same";
    }
    const taken = takenFrom(r);
    return taken && covers(s.has, taken.common.by, taken.common.seq) ? "old" : taken;
  }

  /** Puts what changed here on top of a new revision, in the file here. False: it was not taken; undefined: not now. */
  private async merge(key: string, project: string, there: Extract<There, { is: "new" }>): Promise<boolean | undefined> {
    const s = await this.known(key, project);
    const { common, has } = there;
    let base: PlanJson | null = null;
    if (s.sending && covers(has, s.sending.by, s.sending.seq)) base = s.sending.plan;
    else if (s.common && covers(has, s.common.by, s.common.seq)) base = s.common.plan;
    else {
      // Its writer did not know the newest one here, or this copy is new here: the newest one that is in both, if any.
      const file = s.common ? undefined : planIn(await this.files.read(key));
      const mine = file && sharedPlan(file);
      base = await this.before(project, there.rev, (by, seq, plan) => covers(has, by, seq) && (mine ? sameValue(plan, mine) : covers(s.has, by, seq)));
    }
    const by = common.by;
    let done: Saved | false | undefined;
    await this.files.edit(key, async (text) => {
      const file = planIn(text);
      done = file && false;
      if (!file) return undefined;
      const mine = sharedPlan(file);
      const theirs = sharedPlan(common.plan);
      const wrong = errorsIn(localPlan(theirs, file));
      if (wrong) return void this.tell(project, { why: "errors", by, detail: wrong.slice(0, 500) });
      if (!s.common && !s.join && !related(mine, theirs)) return void this.tell(project, { why: "other", by });
      const { plan, held } = mergePlans(base, mine, theirs, { file, again: s.held.map((h) => h.change), busy: this.files.busy(key) });
      const known = new Map(s.held.map((h) => [idOf(h.change), h]));
      const next = held.map((change): Held => ({ since: new Date().toISOString(), by, ...known.get(idOf(change)), change }));
      const here = localPlan(plan, file);
      const written = sameValue(here, file) ? text : textOf(here);
      const all = newest(s.has, has);
      if (written !== text) await this.save(project, { ...s, taking: { common, has: all, held: next, text: hashOf(written) } });
      done = { key, common, has: all, held: next, ...(s.gave && { gave: s.gave }) };
      return written;
    });
    if (!done) return done;
    await this.save(project, done);
    this.onChange(project);
    return true;
  }

  /** The newest plan before a revision that "is" says yes to; null: there is none that can be opened here. */
  private async before(project: string, from: number, is: (by: string, seq: number, plan: PlanJson) => boolean): Promise<PlanJson | null> {
    for (let rev = from - 1; rev > 0 && from - rev < LOOK_BACK; rev -= 1) {
      const r = await this.hub!.read(project, rev);
      if (!r) return null;
      const doc = docIn(r.got);
      if (doc && r.by && r.got && is(r.by, r.got.seq, sharedPlan(doc.plan))) return doc.plan;
    }
    return null;
  }

  /** Sends the plan when it is not what the hub has. False: another revision came first. */
  private async send(key: string, project: string, there: There): Promise<boolean> {
    const hub = this.hub!;
    const s = await this.known(key, project);
    const file = planIn(await this.files.read(key));
    if (!file) return true;
    const plan = sharedPlan(file);
    // Written once more when a computer may not be able to read it: its writer was taken out, or did not know that one.
    const of = hub.computers();
    const { common, gave = [] } = s;
    const read = common && !hub.takenOut(common.by) && of.every((kid) => kid === common.by || common.to.includes(kid) || gave.includes(kid));
    if (read && (there.is === "same" || there.is === "past") && sameValue(plan, common.plan)) return true;
    if (sameValue(plan, this.refused.get(project))) return true;
    // Grows over restarts, and when the clock is set back.
    const seq = Math.max(Date.now(), (s.has[hub.me] ?? 0) + 1);
    const has = { ...s.has, [hub.me]: seq };
    const sealed = await hub.seal(project, seq, { v: 1, has, to: of, plan } satisfies PlanDoc);
    const { heard } = this;
    // Before it goes: if no answer comes, it is known again by this.
    await this.save(project, { ...s, sending: { by: hub.me, n: sealed.n, seq, to: of, plan, has } });
    let rev: number | null;
    try {
      rev = await hub.put(project, there.rev, sealed);
    } catch (e) {
      const detail = refusal(e);
      // Whether the hub has it is not known.
      if (detail === undefined) {
        this.stale(project);
        throw e;
      }
      this.refused.set(project, plan);
      this.tell(project, { why: "refused", detail });
      return true;
    }
    if (rev === null) return false;
    await this.save(project, { ...s, common: { rev, by: hub.me, n: sealed.n, seq, to: of, plan }, has, gave: of, sending: undefined });
    if (heard === this.heard) this.looked.set(project, { rev, by: hub.me, is: "same" });
    this.tell(project);
    return true;
  }

  // --- for the person ----------------------------------------------------------------------------

  /** How much waits for the person, and why the plans are apart. */
  state(key: string, project: string): { questions: number; trouble?: PlanTrouble } | undefined {
    const s = this.saved.get(project);
    const questions = s?.key === key ? (s.taking ?? s).held.length : 0;
    const trouble = this.trouble.get(project);
    return questions || trouble ? { questions, ...(trouble && { trouble }) } : undefined;
  }

  /** The changes that wait for the person, each with both versions. */
  async questions(key: string, project: string): Promise<PlanQuestion[]> {
    return this.inTurn(project, async () => {
      const { held } = await this.known(key, project);
      if (!held.length) return [];
      const plan = JSON.parse(await this.files.read(key)) as PlanJson;
      return held.map(({ change, by, since }) => ({ ...change, id: idOf(change), by, since, there: planValue(plan, change.at), choices: choicesOf(change) }));
    });
  }

  /** The person's decision about one of them. */
  decide(key: string, project: string, id: string, take: PlanChoice): Promise<void> {
    return this.inTurn(project, async () => {
      const s = await this.known(key, project);
      const one = s.held.find((h) => idOf(h.change) === id);
      if (!one) throw new EditError("This was decided already.", "not_found");
      if (!choicesOf(one.change).includes(take)) throw new EditError("This cannot be chosen here.", "invalid_task");
      let held = s.held;
      await this.files.edit(key, async (text) => {
        const file = planIn(text);
        if (!file) throw new EditError("The project file has errors; repair them first.", "invalid_file");
        const next = decideChange(sharedPlan(file), s.held.map((h) => h.change), one.change, take, file);
        const known = new Map(s.held.map((h) => [idOf(h.change), h]));
        held = next.held.map((change) => ({ by: one.by, since: one.since, ...known.get(idOf(change)), change }));
        const here = localPlan(next.plan, file);
        return sameValue(here, file) ? undefined : textOf(here);
      });
      // After the file: when the app ends in between, the question is there once more and nothing else is wrong.
      await this.save(project, { ...s, held });
      this.onChange(project);
    });
  }

  /** The person says that the two plans are of one project. */
  async join(key: string, project: string): Promise<void> {
    await this.inTurn(project, async () => this.save(project, { ...(await this.known(key, project)), join: true }));
    this.stale(project);
  }
}

const unique = (held: Held[]): Held[] => [...new Map(held.map((h) => [idOf(h.change), h])).values()];

/** What the person can choose. What refers to another held change waits for the decision about that one. */
function choicesOf(change: HeldChange): PlanChoice[] {
  if (change.why === "with") return [];
  // One field of something that was removed since it was asked about: there is nothing to write it into.
  if (change.why === "gone" && change.at.field !== undefined) return ["theirs"];
  return change.why === "sameId" && change.at.part === "tasks" ? ["both", "mine", "theirs"] : ["mine", "theirs"];
}
