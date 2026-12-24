import { EditError, nextTaskId, removeAgentFromFile, removePromptFromFile, removeTaskFromFile } from "./edit.ts";
import { checkProject } from "./io.ts";

/**
 * One plan on several computers (cloud version): what changed here is put on top of the version another computer
 * wrote. Field by field: two computers may change one task, as long as it is not the same field in two ways. A change
 * that does not go on top of the other version, or that would break a rule of the plan (graph.ts), is held back with
 * both versions and never dropped: the person decides about it.
 *
 * The plan is plain JSON here, as in edit.ts: fields this version does not know stay in it.
 */

export type PlanJson = Record<string, unknown>;

/** Lists of things with an id, and the prompts, which stand under theirs. */
const ITEMS = ["agents", "milestones", "tasks", "prompts"] as const;
/** Parts with fields of their own. */
const FIELDS = ["project", "settings", "templates"] as const;
type ItemPart = (typeof ITEMS)[number];
type FieldPart = (typeof FIELDS)[number];

/** Where something stands in the plan. "field" without "id" in a list: "order", the order its things stand in. "plan": the file's own fields. */
export interface PlanPlace {
  part: ItemPart | FieldPart | "plan";
  id?: string;
  field?: string;
}

/** One change: what was there and what is there now. Left out: nothing. */
export interface PlanChange {
  at: PlanPlace;
  was?: unknown;
  now?: unknown;
  /** A new thing of a list stands after this one; left out: at the top. */
  after?: string;
}

/**
 * Why a change could not be made on top of the other version:
 * - both: the same was changed there in another way, or it is in both in two ways
 * - gone: what was changed here was removed there
 * - sameId: something else has this id there; both are new
 * - with: it refers to one of those ("needs"), and would mean the other computer's
 * - left: the same, and the person decided for the other computer's: only they can say what becomes of this one
 * - rules: the plan would break one of its rules ("detail")
 */
export interface HeldChange extends PlanChange {
  why: "both" | "gone" | "sameId" | "with" | "left" | "rules";
  needs?: Array<{ part: ItemPart; id: string }>;
  detail?: string;
}

const isObject = (v: unknown): v is PlanJson => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const own = (o: unknown, key: string): unknown => (isObject(o) && Object.hasOwn(o, key) ? o[key] : undefined);
/** Sets a field, also one that is called like something every object has ("__proto__"). */
const put = (o: PlanJson, key: string, value: unknown): void => {
  if (value === undefined) delete o[key];
  else Object.defineProperty(o, key, { value, enumerable: true, configurable: true, writable: true });
};
/** Not written, or written as nothing: the same to the plan. */
const isEmpty = (v: unknown): boolean => v === undefined || (Array.isArray(v) && v.length === 0) || (isObject(v) && Object.keys(v).length === 0);

/** Whether two values are the same to the plan, in whatever order their fields are written. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (isEmpty(a) || isEmpty(b)) return isEmpty(a) && isEmpty(b);
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  if (!isObject(a) || !isObject(b)) return a === b;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => sameValue(own(a, k), own(b, k)));
}

// ---------------------------------------------------------------------------------------------
// What belongs to a computer

/**
 * What stands in a plan's file for the computer it is on: its folders, what happened there (an exported file), the
 * file's own schema line. And the project's id: the file here says which project it is.
 */
const LOCAL: Array<[part: string | null, field: string]> = [
  [null, "$schema"],
  [null, "state"],
  ["project", "id"],
  ["settings", "repoPath"],
  ["settings", "inboxDir"],
];

/** The part of a plan that all computers share: a copy without what belongs to this one. */
export function sharedPlan(plan: PlanJson): PlanJson {
  const out = structuredClone(plan);
  for (const [part, field] of LOCAL) {
    const at = part ? own(out, part) : out;
    if (isObject(at)) delete at[field];
  }
  return out;
}

/** The things of a list by their id; a second one with the same id (milestones may) stands under a name of its own. */
function itemsOf(plan: PlanJson, part: ItemPart): Map<string, unknown> {
  const list = own(plan, part);
  if (part === "prompts") return new Map(isObject(list) ? Object.entries(list) : []);
  const out = new Map<string, unknown>();
  for (const item of Array.isArray(list) ? list : []) {
    const id = String(own(item, "id"));
    let key = id;
    for (let n = 2; out.has(key); n += 1) key = `${id}#${n}`;
    out.set(key, item);
  }
  return out;
}

function setItems(plan: PlanJson, part: ItemPart, items: Map<string, unknown>): void {
  if (part === "prompts") {
    const prompts: PlanJson = {};
    for (const [id, prompt] of items) put(prompts, id, prompt);
    put(plan, part, prompts);
  } else put(plan, part, [...items.values()]);
}

/** Writes the fields in the order another version of the same has them, so that a file changes only where the plan did. */
function arrange(value: unknown, model: unknown): unknown {
  if (Array.isArray(value)) {
    if (!Array.isArray(model)) return value;
    const known = new Map(model.flatMap((m) => (isObject(m) && typeof m.id === "string" ? [[m.id, m] as const] : [])));
    return value.map((v) => arrange(v, isObject(v) ? known.get(String(v.id)) : undefined));
  }
  if (!isObject(value) || !isObject(model)) return value;
  const out: PlanJson = {};
  for (const k of [...Object.keys(model).filter((k) => Object.hasOwn(value, k)), ...Object.keys(value).filter((k) => !Object.hasOwn(model, k))]) put(out, k, arrange(own(value, k), own(model, k)));
  return out;
}

/** The shared plan as this computer's file has it: with what belongs to this computer, from "file". */
export function localPlan(shared: PlanJson, file: PlanJson): PlanJson {
  const out = structuredClone(shared);
  for (const [part, field] of LOCAL) {
    const value = part ? own(own(file, part), field) : own(file, field);
    if (value === undefined) continue;
    if (part && !isObject(own(out, part))) put(out, part, {});
    put(part ? (own(out, part) as PlanJson) : out, field, value);
  }
  return arrange(out, file) as PlanJson;
}

// ---------------------------------------------------------------------------------------------
// Changes

const orderOf = (ids: Iterable<string>, among: { has(id: string): boolean }): string[] => [...ids].filter((id) => among.has(id));

/** What changed from one version to the next. */
export function planChanges(was: PlanJson, now: PlanJson): PlanChange[] {
  const out: PlanChange[] = [];
  const fields = (a: unknown, b: unknown, at: (field: string) => PlanPlace, skip: (field: string) => boolean = () => false) => {
    for (const field of new Set([...Object.keys(isObject(a) ? a : {}), ...Object.keys(isObject(b) ? b : {})])) {
      if (!skip(field) && !sameValue(own(a, field), own(b, field))) out.push({ at: at(field), was: own(a, field), now: own(b, field) });
    }
  };
  fields(was, now, (field) => ({ part: "plan", field }), (f) => ([...ITEMS, ...FIELDS] as string[]).includes(f));
  for (const part of FIELDS) fields(own(was, part), own(now, part), (field) => ({ part, field }));
  // Chats, milestones and prompts before the tasks, which name them.
  for (const part of ["prompts", "agents", "milestones", "tasks"] as const) {
    const [a, b] = [itemsOf(was, part), itemsOf(now, part)];
    let after: string | undefined;
    for (const [id, item] of b) {
      if (a.has(id)) fields(a.get(id), item, (field) => ({ part, id, field }));
      else out.push({ at: { part, id }, now: item, ...(after !== undefined && { after }) });
      after = id;
    }
    // The order of the prompts says nothing.
    if (part !== "prompts") {
      const [before, order] = [orderOf(a.keys(), b), orderOf(b.keys(), a)];
      if (before.join("\n") !== order.join("\n")) out.push({ at: { part, field: "order" }, was: before, now: order });
    }
  }
  // What was removed goes last: by then nothing names it any more.
  for (const part of ["tasks", "milestones", "agents", "prompts"] as const) {
    const b = itemsOf(now, part);
    for (const [id, item] of itemsOf(was, part)) if (!b.has(id)) out.push({ at: { part, id }, was: item });
  }
  return out;
}

const placeOf = ({ part, id, field }: PlanPlace): string => JSON.stringify([part, id, field]);
const bare = ({ at, was, now, after }: PlanChange): PlanChange => ({ at, was, now, ...(after !== undefined && { after }) });

const isItem = (part: PlanPlace["part"]): part is ItemPart => (ITEMS as readonly string[]).includes(part);

/** What stands at a place of a plan now. Also of one that was read with its defaults. */
export function planValue(plan: PlanJson, { part, id, field }: PlanPlace): unknown {
  if (part === "plan") return own(plan, field!);
  if (!isItem(part)) return own(own(plan, part), field!);
  if (id === undefined) return [...itemsOf(plan, part).keys()];
  const item = itemsOf(plan, part).get(id);
  return field === undefined ? item : own(item, field);
}

/** Makes a change, whatever stands there. */
function make(plan: PlanJson, { at: { part, id, field }, now, after }: PlanChange): void {
  if (!isItem(part)) {
    if (part !== "plan" && !isObject(own(plan, part))) put(plan, part, {});
    put(part === "plan" ? plan : (own(plan, part) as PlanJson), field!, structuredClone(now));
    return;
  }
  const items = itemsOf(plan, part);
  if (id === undefined) {
    // The things it names change places among themselves; the others stay where they are.
    const order = (now as string[]).filter((x) => items.has(x));
    const named = new Set(order);
    setItems(plan, part, new Map([...items.keys()].map((key) => (named.has(key) ? order.shift()! : key)).map((key) => [key, items.get(key)])));
  } else if (field !== undefined) {
    put(items.get(id) as PlanJson, field, structuredClone(now));
  } else if (now === undefined) {
    items.delete(id);
    setItems(plan, part, items);
  } else if (items.has(id) || (after !== undefined && !items.has(after))) {
    items.set(id, structuredClone(now));
    setItems(plan, part, items);
  } else if (after === undefined) setItems(plan, part, new Map([[id, structuredClone(now)], ...items]));
  else setItems(plan, part, new Map([...items].flatMap(([key, item]) => (key === after ? [[key, item], [id, structuredClone(now)]] : [[key, item]]))));
}

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string") && new Set(v).size === v.length;

/**
 * A list of names that both changed (what a task waits for, its prompts, its paths): what either added is in it, what
 * either took out is not. Null when both put it in another order.
 */
function mergeNames(was: unknown, now: unknown, there: unknown): string[] | null {
  const [a, b, c] = [was ?? [], now ?? [], there ?? []];
  if (!isStrings(a) || !isStrings(b) || !isStrings(c)) return null;
  const both = new Set(b.filter((x) => c.includes(x)));
  const [mine, theirs] = [orderOf(b, both).join("\n"), orderOf(c, both).join("\n")];
  const before = orderOf(a, both);
  const known = before.length === both.size && before.join("\n");
  if (mine !== theirs && known !== mine && known !== theirs) return null;
  const [onto, other] = mine === theirs || known === mine ? [c, b] : [b, c];
  const out = onto.filter((x) => !a.includes(x) || other.includes(x));
  other.forEach((x, i) => {
    if (a.includes(x) || out.includes(x)) return;
    const before = other.slice(0, i).reverse().find((y) => out.includes(y));
    out.splice(before === undefined ? 0 : out.indexOf(before) + 1, 0, x);
  });
  return out;
}

/** The things a new or changed value names: a task its chats, prompts, milestone and the tasks before it; a chat its prompts. */
function names({ at, was, now }: PlanChange): Array<{ part: ItemPart; id: string }> {
  const REFERS: Record<string, ItemPart> = at.part === "tasks" ? { dependsOn: "tasks", agent: "agents", alsoAgents: "agents", prompts: "prompts", milestone: "milestones" } : at.part === "agents" ? { bootstrapPrompts: "prompts", quickPrompts: "prompts" } : {};
  const all = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const of = (field: string, before: unknown, after: unknown) => (Object.hasOwn(REFERS, field) ? all(after).filter((id) => !all(before).includes(id)).map((id) => ({ part: REFERS[field]!, id })) : []);
  if (at.id === undefined || now === undefined) return [];
  return at.field === undefined ? Object.keys(REFERS).flatMap((f) => of(f, own(was, f), own(now, f))) : of(at.field, was, now);
}

type Checked = { make: PlanChange } | { hold: HeldChange } | null;

/** Whether a change can be made on top of this version. Null: it is so there already. */
function check(plan: PlanJson, change: PlanChange): Checked {
  const { at, was, now } = change;
  const there = planValue(plan, at);
  if (isItem(at.part) && at.id === undefined) {
    const common = new Set(orderOf(there as string[], new Set(now as string[])));
    const is = (order: unknown) => orderOf(there as string[], common).join("\n") === orderOf(order as string[], common).join("\n");
    return is(now) ? null : is(was) ? { make: change } : { hold: { ...change, why: "both" } };
  }
  if (isItem(at.part) && at.field !== undefined && planValue(plan, { part: at.part, id: at.id }) === undefined) return { hold: { ...change, why: "gone" } };
  if (sameValue(there, now)) return null;
  if (sameValue(there, was)) return { make: change };
  if (at.field === undefined) {
    const two = was === undefined && !(at.part === "tasks" && own(there, "title") === own(now, "title"));
    return { hold: { ...change, why: two ? "sameId" : now !== undefined && there === undefined ? "gone" : "both" } };
  }
  const merged = mergeNames(was, now, there);
  return merged ? { make: { ...change, now: merged } } : { hold: { ...change, why: "both" } };
}

const errorsOf = (plan: PlanJson, file: PlanJson): string[] =>
  checkProject(localPlan(plan, file))
    .issues.filter((i) => i.level === "error")
    .map((i) => i.message);

/**
 * Makes changes on top of a version of the plan, those that can be made; the others come back held. "file" is this
 * computer's own file, for what belongs to it.
 */
export function applyChanges(plan: PlanJson, changes: PlanChange[], file: PlanJson): { plan: PlanJson; held: HeldChange[] } {
  const held: HeldChange[] = [];
  let todo: Array<{ change: PlanChange; make: PlanChange }> = [];
  for (const change of changes) {
    const checked = check(plan, change);
    if (!checked) continue;
    if ("hold" in checked) held.push(checked.hold);
    else todo.push({ change, make: checked.make });
  }
  // What names a new thing of this computer whose id is taken there would mean the other one.
  const taken = held.filter((h) => h.why === "sameId").map((h) => h.at);
  todo = todo.filter(({ change }) => {
    const needs = names(change).filter((n) => taken.some((t) => t.part === n.part && t.id === n.id));
    if (needs.length) held.push({ ...change, why: "with", needs });
    return !needs.length;
  });

  // All at once when the rules allow it; else by halves, so that only those stay back that break one. What stays back
  // may go on top of what was made after it: again, as long as that helps.
  const tryAll = (on: PlanJson, list: typeof todo): [PlanJson, typeof todo] => {
    if (!list.length) return [on, []];
    const next = structuredClone(on);
    for (const { make: change } of list) make(next, change);
    if (!errorsOf(next, file).length) return [next, []];
    if (list.length === 1) return [on, list];
    const half = list.length >> 1;
    const [a, first] = tryAll(on, list.slice(0, half));
    const [b, second] = tryAll(a, list.slice(half));
    return [b, [...first, ...second]];
  };
  let out = plan;
  for (let left = todo.length + 1; todo.length && todo.length < left; ) {
    left = todo.length;
    [out, todo] = tryAll(out, todo);
  }
  for (const { change, make: how } of todo) {
    const next = structuredClone(out);
    make(next, how);
    held.push({ ...change, why: "rules", detail: errorsOf(next, file).join(" ").slice(0, 1000) });
  }
  return { plan: out, held };
}

/**
 * Puts what changed here since "base" on top of "theirs". Without a base nobody knows which of the two is newer: then
 * all that is in either stays in, and only what differs is asked. "again": the changes held so far, to be tried once
 * more. "busy": tasks a chat works on here; as in the app, those cannot be removed, there either.
 */
export function mergePlans(base: PlanJson | null, mine: PlanJson, theirs: PlanJson, more: { file: PlanJson; again?: HeldChange[]; busy?: ReadonlySet<string> }): { plan: PlanJson; held: HeldChange[] } {
  const { file, again = [], busy } = more;
  // Changed here, removed there: one question about the whole of it, not one for each of its fields.
  const gone = new Map<string, PlanChange>();
  let changes = planChanges(base ?? {}, mine)
    // New on both, or both have it and nobody knows since when: one thing when no field speaks against it. Else it may
    // be two, so nothing of one gets into the other.
    .flatMap((c) => {
      if (!isItem(c.at.part) || c.at.field !== undefined || c.was !== undefined || !isObject(c.now) || planValue(theirs, c.at) === undefined) return [c];
      const fields = Object.entries(c.now).map(([field, now]): PlanChange => ({ at: { ...c.at, field }, now }));
      return fields.some((f) => "hold" in (check(theirs, f) ?? {})) ? [c] : fields;
    })
    .filter(({ at }) => {
      if (!isItem(at.part) || at.id === undefined || at.field === undefined || planValue(theirs, { part: at.part, id: at.id }) !== undefined) return true;
      const place = { part: at.part, id: at.id };
      gone.set(placeOf(place), { at: place, was: planValue(base!, place), now: planValue(mine, place) });
      return false;
    });
  changes.push(...gone.values());
  const tasks = [...itemsOf(mine, "tasks")];
  const stays = (id: string) => busy?.has(id) === true && planValue(theirs, { part: "tasks", id }) === undefined;
  const kept = tasks.flatMap(([id, item], i): PlanChange[] => {
    if (!stays(id)) return [];
    // Without what went with it there: it is at work, so it waits for nothing.
    const task = structuredClone(item) as PlanJson;
    for (const [field, part] of [["dependsOn", "tasks"], ["prompts", "prompts"]] as const) {
      const list = own(task, field);
      if (Array.isArray(list)) put(task, field, list.filter((x: unknown) => planValue(theirs, { part, id: String(x) }) !== undefined || (part === "tasks" && stays(String(x)))));
    }
    return [{ at: { part: "tasks", id }, now: task, ...(i > 0 && { after: tasks[i - 1]![0] }) }];
  });
  const isKept = ({ at }: PlanChange) => at.part === "tasks" && at.field === undefined && at.id !== undefined && stays(at.id);
  changes = [...kept, ...changes.filter((c) => !isKept(c))];
  // One that the person left open and changed here since: what they did last goes, and the older one stays a question.
  const newer = new Set(changes.map((c) => placeOf(c.at)));
  const waits = (h: HeldChange) => h.why === "left" || newer.has(placeOf(h.at));
  const { plan, held } = applyChanges(theirs, [...changes, ...again.filter((h) => !waits(h)).map(bare)], file);
  const open = again.filter((h) => waits(h) && (h.why === "left" || !sameValue(planValue(plan, h.at), h.now)));
  const all = new Map([...held, ...open].map((h) => [`${placeOf(h.at)} ${JSON.stringify(h.now)}`, h]));
  return { plan, held: [...all.values()] };
}

// ---------------------------------------------------------------------------------------------
// The person's word on a held change

/** Makes a held change after all, over what stands there now. Throws an EditError when the plan's rules do not allow it. */
export function forceChange(plan: PlanJson, change: HeldChange, file: PlanJson): PlanJson {
  const { at, now } = change;
  if (at.id !== undefined && at.field === undefined && now === undefined) {
    // Removed the way the app does it: what named it follows.
    if (planValue(plan, at) === undefined) return plan;
    const text = JSON.stringify(localPlan(plan, file));
    if (at.part === "tasks") return sharedPlan(JSON.parse(removeTaskFromFile(text, at.id)) as PlanJson);
    if (at.part === "agents") return sharedPlan(JSON.parse(removeAgentFromFile(text, at.id)) as PlanJson);
    if (at.part === "prompts") return sharedPlan(JSON.parse(removePromptFromFile(text, at.id)) as PlanJson);
  }
  if (at.id !== undefined && at.field !== undefined && planValue(plan, { part: at.part, id: at.id }) === undefined) throw new EditError(`${at.id} is not in the plan any more.`, "not_found");
  const next = structuredClone(plan);
  make(next, change);
  const errors = errorsOf(next, file);
  if (errors.length) throw new EditError(`The plan does not allow it now: ${errors.join(" ")}`, "invalid_result");
  return next;
}

/** Gives a new task whose id is taken another one, there and in what refers to it. */
function renamed(plan: PlanJson, held: HeldChange[], change: HeldChange): HeldChange[] {
  const old = change.at.id!;
  const id = nextTaskId([...itemsOf(plan, "tasks").keys(), ...held.flatMap((h) => (h.at.part === "tasks" && h.at.id !== undefined ? [h.at.id] : []))]);
  const swap = (v: unknown) => (Array.isArray(v) ? v.map((x: unknown) => (x === old ? id : x)) : v);
  return held.map((was) => {
    const h = was.after === old ? { ...was, after: id } : was;
    if (was === change) return { ...h, at: { ...h.at, id }, now: { ...(h.now as PlanJson), id } };
    if (!needs(h, change)) return h;
    return { ...h, now: h.at.field === undefined ? { ...(h.now as PlanJson), dependsOn: swap(own(h.now, "dependsOn")) } : swap(h.now) };
  });
}

const needs = (h: HeldChange, change: HeldChange): boolean => change.why === "sameId" && h.needs?.some((n) => n.part === change.at.part && n.id === change.at.id) === true;

/**
 * What the person decided about one of the held changes: "mine" makes it after all, "theirs" leaves it out, "both"
 * (two new tasks with one id) puts this one in under another id. What waited for the decision follows it.
 */
export function decideChange(plan: PlanJson, held: HeldChange[], change: HeldChange, take: "mine" | "theirs" | "both", file: PlanJson): { plan: PlanJson; held: HeldChange[] } {
  const rest = held.filter((h) => h !== change);
  if (take === "theirs") return { plan, held: rest.map((h) => (needs(h, change) ? { ...h, why: "left" } : h)) };
  if (take === "mine") {
    const next = applyChanges(forceChange(plan, change, file), rest.filter((h) => needs(h, change)).map(bare), file);
    return { plan: next.plan, held: [...rest.filter((h) => !needs(h, change)), ...next.held] };
  }
  if (change.why !== "sameId" || change.at.part !== "tasks") throw new EditError("Only two new tasks can both stay.", "invalid_task");
  const list = renamed(plan, held, change);
  const goes = held.map((h) => h === change || needs(h, change));
  const next = applyChanges(plan, list.filter((_, i) => goes[i]).map(bare), file);
  return { plan: next.plan, held: [...list.filter((_, i) => !goes[i]), ...next.held] };
}
