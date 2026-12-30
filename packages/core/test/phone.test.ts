import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ACCESS_LEVELS,
  AWAY_WHY,
  COMMAND_ACTIONS,
  CommandResultSchema,
  MAX_ANSWER_CHARS,
  parseAccessCommand,
  parseCommand,
  parseDecideCommand,
  parseTaskCommand,
  PHONE_LIMITS,
  readPhoneBoard,
  readPhoneRequests,
  REQUEST_ACTIONS,
  shownRequest,
  TASK_COMMAND_ARGS,
  WAITING_KINDS,
  type PhoneBoard,
  type TaskCommand,
} from "../src/index.ts";

const vectors = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../protocol/vectors/phone.json"), "utf8"));
const board = vectors.board as PhoneBoard;

/** Every value in a document, with the names of the fields on the way to it. */
function* walk(value: unknown, at: string[] = []): Generator<{ at: string[]; value: unknown }> {
  yield { at, value };
  if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) yield* walk(v, [...at, k]);
}

describe("what the phone reads (protocol/vectors/phone.json, Kotlin reads the same file)", () => {
  it("knows every field of the example", () => {
    expect(readPhoneBoard(board)).toEqual(board);
    // The example shows each kind, so both sides try them all.
    expect(new Set(board.waiting!.map((w) => w.kind))).toEqual(new Set(WAITING_KINDS));
  });

  it("the example keeps the document's own rules", () => {
    const tasks = new Map(board.tasks.map((t) => [t.id, t]));
    const chats = new Set(board.chats!.map((c) => c.id));
    const ids = board.waiting!.map((w) => w.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(board.waiting!.map((w) => w.since)).toEqual(board.waiting!.map((w) => w.since).sort());
    for (const w of board.waiting!) {
      expect(tasks.has(w.task), w.id).toBe(true);
      // Something that can be answered says so in the task's commands, and the other way round.
      expect(Boolean(w.choices?.length || w.text), w.task).toBe(tasks.get(w.task)!.can?.includes("task.answer") ?? false);
      // No blind yes: an option that gives a right comes with what it allows.
      if (w.strong) expect([w.kind, Boolean(w.detail)]).toEqual(["approval", true]);
      if (w.kind === "signIn") expect(w.choices ?? w.text).toBeUndefined();
    }
    for (const t of board.tasks) {
      expect(chats.has(t.agent!), t.id).toBe(true);
      for (const id of t.waitsFor ?? []) expect(tasks.has(id), `${t.id} waits for ${id}`).toBe(true);
      if (t.shown === "needs_you") expect(board.waiting!.some((w) => w.task === t.id), t.id).toBe(true);
    }
    // A task its chat stopped until others are done counts as waiting, like on the desktop.
    const counted: Record<string, number> = {};
    for (const t of board.tasks) {
      const s = t.shown === "waiting" ? "waiting" : t.status;
      counted[s] = (counted[s] ?? 0) + 1;
    }
    for (const [status, n] of Object.entries(board.counts)) expect(n, status).toBe(status === "total" ? board.tasks.length : (counted[status] ?? 0));
  });

  it("the example stays inside the limits and says nothing the phone must not get", () => {
    const max = (text: string | undefined, n: number) => expect((text ?? "").length).toBeLessThanOrEqual(n);
    expect(board.waiting!.length).toBeLessThanOrEqual(PHONE_LIMITS.waiting);
    for (const w of board.waiting!) {
      max(w.question, PHONE_LIMITS.question);
      max(w.detail, PHONE_LIMITS.detail);
      max(w.note, PHONE_LIMITS.note);
      expect((w.choices ?? []).length).toBeLessThanOrEqual(PHONE_LIMITS.choices);
      for (const c of w.choices ?? []) max(c.label, PHONE_LIMITS.label);
    }
    for (const t of board.tasks) {
      max(t.title, PHONE_LIMITS.title);
      max(t.reason, PHONE_LIMITS.reason);
      max(t.last, t.status === "done" || t.status === "waiting" ? PHONE_LIMITS.lastClosed : PHONE_LIMITS.last);
      expect((t.waitsFor ?? []).length).toBeLessThanOrEqual(PHONE_LIMITS.waitsFor);
    }
    for (const { at, value } of walk(board)) {
      const field = at.at(-1) ?? "";
      // Prompts and plan text: what a problem's fix says, what an option tells the chat, a task's texts.
      expect(["fix", "reply", "prompts", "instructions", "description", "acceptance", "allowedPaths", "permission", "value"], at.join(".")).not.toContain(field);
      // A field that is not there is left out: "null" makes a reader in Kotlin give the whole document up.
      expect(value, at.join(".")).not.toBeNull();
      if (typeof value === "string") expect(value, at.join(".")).not.toMatch(/(?:^|\s)(?:~|\/(?:Users|home|private|tmp|var|opt))\//);
    }
  });

  it("reads the board of an older app, and can tell that it does not know who waits", () => {
    const old = readPhoneBoard(vectors.older)!;
    expect(old).toEqual(vectors.older);
    expect(old.waiting).toBeUndefined();
    expect(old.tasks.some((t) => t.can)).toBe(false);
  });

  it("leaves out what a later app adds, and keeps the rest", () => {
    expect(readPhoneBoard(vectors.newer)).toEqual(vectors.newerRead);
    expect(readPhoneBoard({})).toBeNull();
    expect(readPhoneBoard(null)).toBeNull();
  });

  it("says of each chat what it may do, or why that setting has no effect", () => {
    for (const c of board.chats!) expect([c.id, Boolean(c.access)]).toEqual([c.id, !c.runs]);
    expect(new Set(board.chats!.map((c) => c.runs))).toEqual(new Set([undefined, "manual", "custom", "elsewhere"]));
    // Offered only where there is something to change.
    for (const c of board.chats!) if (c.can) expect([c.can, Boolean(c.access)]).toEqual([["access.set"], true]);
    // One value that cannot be read does not take the chat's name with it.
    expect(readPhoneBoard({ ...vectors.older, chats: [{ id: "a", name: "A", access: 7, runs: {}, can: [3] }] })!.chats).toEqual([{ id: "a", name: "A" }]);
  });

  it("says why a ready task waits for another computer, and names every reason for the phone", () => {
    // Kotlin reads the same list: a new reason fails there until the phone has words for it.
    expect(vectors.awayWhy).toEqual(AWAY_WHY);
    expect(board.tasks.filter((t) => t.away).map((t) => [t.status, t.away!.length <= PHONE_LIMITS.away])).toEqual([["ready", true]]);
    for (const why of AWAY_WHY) expect(readPhoneBoard({ ...vectors.older, tasks: [{ id: "T-1", title: "x", status: "ready", away: [{ why }] }] })!.tasks[0]!.away).toEqual([{ why }]);
  });

  it("says what a finished task left open, and an app of either age reads the rest without it", () => {
    const left = board.tasks.filter((t) => t.leftOpen);
    expect(left.map((t) => [t.id, t.status, t.leftOpen!.n, t.leftOpen!.asks?.length])).toEqual([["T-02", "done", 1, undefined], ["T-03", "done", 3, 2]]);
    for (const t of left) for (const a of t.leftOpen!.asks ?? []) expect([a.question?.length ?? 0, a.detail?.length ?? 0].every((n, i) => n <= [PHONE_LIMITS.question, PHONE_LIMITS.detail][i]!)).toBe(true);
    // It stands in no list and no number of what waits.
    expect(board.waiting!.some((w) => left.some((t) => t.id === w.task))).toBe(false);
    expect(new Set(left.map((t) => t.shown))).toEqual(new Set(["done"]));
    // From an older computer: the same board without the field.
    const older = { ...board, tasks: board.tasks.map(({ leftOpen: _, ...t }) => t) };
    expect(readPhoneBoard(older)).toEqual(older);
    // One that cannot be read does not take the task with it.
    const read = (leftOpen: unknown) => readPhoneBoard({ ...vectors.older, tasks: [{ id: "T-1", title: "x", status: "done", leftOpen }] })!.tasks[0]!;
    for (const none of [null, 7, "2", [], {}, { n: 0 }, { n: -1 }, { n: "2" }, { n: 1.5 }]) expect(read(none), JSON.stringify(none)).toEqual({ id: "T-1", title: "x", status: "done" });
    expect(read({ n: 2, asks: "many" }).leftOpen).toEqual({ n: 2 });
  });

  it("never moves an option up into the place of one it cannot read", () => {
    const item = { id: "w_0123456789012345678901", task: "T-06", kind: "decision", since: "2026-01-15T09:00:00Z", question: "Delete it?", text: true };
    const read = (choices: unknown) => readPhoneBoard({ ...vectors.older, waiting: [{ ...item, choices }] })!.waiting![0]!;
    expect(read([{ label: "Keep it" }, { label: "Delete it" }]).choices).toHaveLength(2);
    // "Delete it" would be option 0 here, which the computer takes for "Keep it" (or the other way round).
    expect(read([{ title: "Keep it" }, { label: "Delete it" }]).choices).toBeUndefined();
    expect(read([{ title: "Keep it" }, { label: "Delete it" }]).question).toBe("Delete it?");
  });
});

describe("the commands of the task screen", () => {
  it("takes the examples", () => {
    const seen = new Set<string>();
    for (const c of vectors.commands) {
      const cmd = parseCommand(c.body)!;
      expect(cmd, c.name).toEqual(c.body);
      expect(parseTaskCommand(cmd.action as TaskCommand, cmd.args), c.name).toEqual(c.body.args);
      expect(["chat", "lead"], c.name).toContain(c.to);
      seen.add(cmd.action);
    }
    expect(seen).toEqual(new Set(Object.keys(TASK_COMMAND_ARGS)));
    for (const action of seen) expect(COMMAND_ACTIONS[action as TaskCommand]).toBe("low");
  });

  it("refuses arguments that do not say one thing", () => {
    for (const c of vectors.invalid) expect(parseTaskCommand(c.body.action as TaskCommand, c.body.args), c.name).toBeNull();
    for (const action of Object.keys(TASK_COMMAND_ARGS) as TaskCommand[]) for (const args of [undefined, null, [], "T-06"]) expect(parseTaskCommand(action, args)).toBeNull();
    const words = (text: string) => parseTaskCommand("task.answer", { task: "T-06", id: "w_0123456789012345678901", text });
    expect(words("a".repeat(MAX_ANSWER_CHARS))).not.toBeNull();
    // Refused, not cut: "do it, but not …" must not become "do it".
    expect(words("a".repeat(MAX_ANSWER_CHARS + 1))).toBeNull();
  });

  it("takes a chat's access only as one of the three levels", () => {
    for (const c of vectors.access.commands) {
      const cmd = parseCommand(c.body)!;
      expect(cmd, c.name).toEqual(c.body);
      expect(COMMAND_ACTIONS[cmd.action]).toBe("high");
      expect(parseAccessCommand(cmd.args), c.name).toEqual(c.body.args);
    }
    expect((vectors.access.commands as Array<{ body: { args: { access: string } } }>).map((c) => c.body.args.access)).toEqual([...ACCESS_LEVELS]);
    for (const c of vectors.access.invalid) expect(parseAccessCommand(c.body.args), c.name).toBeNull();
    for (const args of [undefined, null, [], "full"]) expect(parseAccessCommand(args)).toBeNull();
  });

  it("reads what the chats prepared, and takes the person's word only with what they were shown", () => {
    const { doc, empty, newer, commands, invalid } = vectors.requests;
    expect(readPhoneRequests(doc)).toEqual(doc);
    expect(doc.requests.map((r: { action: string }) => r.action).sort()).toEqual([...REQUEST_ACTIONS].sort());
    expect(readPhoneRequests(empty)).toEqual({ v: 1, requests: [] });
    expect(readPhoneRequests(newer)!.requests.map((r) => r.id)).toEqual([newer.requests[0].id]);
    for (const wrong of [null, [], {}, { v: 1 }, { requests: [] }]) expect(readPhoneRequests(wrong)).toBeNull();
    for (const c of commands) {
      const cmd = parseCommand(c.body)!;
      expect(COMMAND_ACTIONS[cmd.action]).toBe("high");
      expect(parseDecideCommand(cmd.args), c.name).toEqual({ approve: c.name === "approves", shown: shownRequest(doc.requests[0]) });
    }
    for (const c of invalid) expect(parseDecideCommand(c.body.args), c.name).toBeNull();
    // What this version does not know stays, so that it can be seen to be something else than what waits here.
    expect(parseDecideCommand({ approve: true, shown: { ...doc.requests[0], sudo: true } })?.shown).toHaveProperty("sudo", true);
  });

  it("a name every object has is not a command", () => {
    for (const action of ["constructor", "toString", "hasOwnProperty", "__proto__"]) expect(parseCommand({ project: "landing-page", action }), action).toBeNull();
  });

  it("reads a result, also with a reason it does not know", () => {
    for (const r of vectors.results) expect(CommandResultSchema.parse(r.body), r.name).toEqual(r.read);
  });
});
