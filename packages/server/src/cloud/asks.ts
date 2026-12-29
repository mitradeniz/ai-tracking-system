/**
 * What the chats on the person's other computers ask (docs/cloud/protocol.md, "What the chats on a computer ask").
 * Each computer has a document of its own for it, which only the computers it trusts can open. Kept in memory: the
 * hub has it, also while that computer is off.
 */

import { createHash } from "node:crypto";
import { heldElsewhere, MANAGER_LAST, MOST_WATCHED, PHONE_LIMITS, plainQuestion, readChatsDoc, stillWatches, type AskedThere, type Board, type ChatsDoc, type Waiting, type WatchedThere } from "@aitrack/core";
import type { HubReader } from "./content.ts";
import { words } from "./words.ts";

/** Which documents these are, and the one of a computer. (The hub takes no capital letters in a name, and an id has some.) */
export const CHATS = "chats-";
export const chatsName = (kid: string): string => `${CHATS}${createHash("sha256").update(kid).digest("hex").slice(0, 32)}`;

/** Closed content is as long as what is in it: filled up to the next 4 KB, it does not tell how much somebody asked. */
const STEP = 4096;
export function filled<T extends object>(doc: T): T & { fill: string } {
  const size = Buffer.byteLength(JSON.stringify({ ...doc, fill: "" }));
  return { ...doc, fill: "-".repeat((STEP - (size % STEP)) % STEP) };
}

/** An entry with its texts cleaned here too, and only what this version knows of it. */
function again(w: Waiting): Waiting {
  const question = words(w.question, PHONE_LIMITS.question).text;
  const detail = words(w.detail, PHONE_LIMITS.detail).text;
  const note = words(w.note, PHONE_LIMITS.note).text;
  const labels = (w.choices ?? []).map((c) => words(c.label, PHONE_LIMITS.label).text);
  // Picked by their place: all of them or none.
  const whole = labels.length > 0 && labels.length <= PHONE_LIMITS.choices && labels.every(Boolean) && new Set(labels).size === labels.length;
  return {
    id: w.id,
    task: w.task,
    kind: w.kind,
    ...(w.agent && { agent: w.agent }),
    since: w.since,
    ...(question && { question }),
    ...(detail && { detail }),
    ...(note && { note }),
    // Never for what gives a right, whatever that computer says: it is answered there.
    ...(whole && !w.strong && { choices: w.choices!.map((c, i) => ({ label: labels[i]!, ...(c.recommended && { recommended: true }), ...(c.act && { act: c.act }) })) }),
    ...(w.text && !w.strong && { text: true }),
    ...(w.strong && { strong: true }),
    ...(w.need && { need: w.need }),
  };
}

/**
 * What the tasks of a board ask whose chats are on other computers. A computer speaks only for the tasks it has by this
 * board, for the chat that has them, and while both see them the same way: else one of the two is behind.
 */
export function askedThere(board: Board, docs: ReadonlyMap<string, ChatsDoc>): Record<string, AskedThere> {
  const out: Record<string, AskedThere> = {};
  if (!docs.size) return out;
  for (const { task, status, runtime } of board.tasks) {
    const { computer, agent } = runtime;
    const doc = computer === undefined ? undefined : docs.get(computer);
    const there = doc?.tasks.find((t) => t.id === task.id);
    if (!there || there.status !== status || there.agent !== agent) continue;
    const held = heldElsewhere(runtime);
    if (!held && status !== "failed") continue;
    const waiting = doc!.waiting.filter((w) => w.task === task.id && w.agent === agent).map(again);
    if (!waiting.length) continue;
    if (held) {
      // Looked at here too: the word of that computer is not enough for the manager here to answer it.
      const manager = there.answer && there.manager && waiting.every(plainQuestion);
      const last = manager ? words(there.last, MANAGER_LAST).text : "";
      out[task.id] = { computer: computer!, waiting, ...(there.answer && { answer: true }), ...(manager && { manager: true, ...(last && { last }) }) };
    }
    // It gave up, and may go on anywhere: only why is of use here.
    else out[task.id] = { computer: computer!, waiting: waiting.map(({ choices: _c, text: _t, ...w }) => w) };
  }
  return out;
}

/** What the chats on other computers watch, by the same rule. Not once its time is over: then only that computer knows how it stands. */
export function watchedThere(board: Board, docs: ReadonlyMap<string, ChatsDoc>, now = Date.now()): Record<string, WatchedThere> {
  const out: Record<string, WatchedThere> = {};
  if (!docs.size) return out;
  for (const { task, status, runtime } of board.tasks) {
    const { computer, agent } = runtime;
    if (computer === undefined || status !== "in_progress") continue;
    const there = docs.get(computer)?.tasks.find((t) => t.id === task.id);
    if (!there?.watching || there.status !== status || there.agent !== agent || !stillWatches(there.watching, now)) continue;
    out[task.id] = { computer, what: words(there.watching.what, MOST_WATCHED).text || "what it started", ...(there.watching.until && { until: there.watching.until }) };
  }
  return out;
}

export class Asks {
  /** By project (its id on the hub) and computer. */
  private readonly docs = new Map<string, Map<string, ChatsDoc>>();

  constructor(
    private readonly reader: Pick<HubReader, "doc">,
    /** The other computers trusted here now. */
    private readonly computers: () => string[],
  ) {}

  /** Reads what the chats on a computer ask in a project. Whether that is something new. */
  async take(project: string, kid: string): Promise<boolean> {
    const got = await this.reader.doc(project, chatsName(kid));
    // Nothing there, closed for this one, or older than what was seen: what is known stays.
    const doc = got?.by === kid && this.computers().includes(kid) ? readChatsDoc(got.body) : null;
    if (!doc) return false;
    const all = this.docs.get(project) ?? new Map<string, ChatsDoc>();
    const same = JSON.stringify(all.get(kid)) === JSON.stringify(doc);
    this.docs.set(project, all.set(kid, doc));
    return !same;
  }

  /** What is known of a project, of the computers that are trusted here now. */
  of(project: string): ReadonlyMap<string, ChatsDoc> {
    const trusted = this.computers();
    return new Map([...(this.docs.get(project) ?? [])].filter(([kid]) => trusted.includes(kid)));
  }

  /** Forgets those that are not trusted any more. Whether there was one. */
  forget(): boolean {
    const trusted = this.computers();
    let some = false;
    for (const all of this.docs.values()) for (const kid of [...all.keys()]) if (!trusted.includes(kid)) some = all.delete(kid) || some;
    return some;
  }
}
