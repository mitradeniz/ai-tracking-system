import { describe, expect, it } from "vitest";
import { choiceMessage, computeBoard, PHONE_LIMITS, ProjectFileSchema, readPhoneBoard, WINDOW_ANSWER, WINDOW_ASKS, wordsMessage, type PhoneBoard, type TaskIssue, type TrackEvent } from "@aitrack/core";
import { boardDoc, waitingNow, type BoardState } from "../src/cloud/board.ts";
import { DEFAULT_POLICY } from "../src/cloud/node.ts";
import { taskActions } from "../src/cloud/tasks.ts";
import { HIDDEN, words } from "../src/cloud/words.ts";
import type { WindowQuestion } from "../src/runners/terminal.ts";

const NOW = Date.parse("2026-01-15T12:00:00.000Z");
const at = (minute: number) => new Date(NOW - 3 * 3_600_000 + minute * 60_000).toISOString();

const project = ProjectFileSchema.parse({
  format: "aitrack",
  version: 1,
  project: { id: "landing-page", name: "Example" },
  settings: { requireApproval: true },
  agents: [
    { id: "a", name: "Codex A", tool: "codex" },
    { id: "b", name: "Claude B", tool: "claude" },
  ],
  prompts: { p: { body: "PROMPT-TEXT" } },
  tasks: [
    { id: "T1", title: "One", agent: "a", alsoAgents: ["b"], prompts: ["p"], description: "PLAN-TEXT", instructions: "PLAN-TEXT", acceptance: "PLAN-TEXT", allowedPaths: ["PLAN-TEXT/"] },
    { id: "T2", title: "Two", agent: "b", dependsOn: ["T1"] },
    { id: "T3", title: "Three", agent: "b" },
  ],
});

type Ev = Partial<TrackEvent> & { type: TrackEvent["type"] };
const colour: TaskIssue = { title: "Red or orange?", detail: "Both are in the tokens.", kind: "needs-you", fix: "FIX-PROMPT", choices: [{ label: "Red", reply: "REPLY-TEXT red", recommended: true }, { label: "Orange", reply: "REPLY-TEXT orange" }] };
const blocked = (issues: TaskIssue[], extra: Partial<TrackEvent> = {}): Ev => ({ type: "blocked", reason: "Red or orange?", message: "The form works.", source: "runner", issues, ...extra });

/** The state after these events of T1 (a minute apart), with the app's own state as asked. */
function state(events: Ev[], more: { chats?: Record<string, object>; manager?: object; log?: object[]; left?: object[]; runs?: object[]; windows?: object[]; settings?: object; away?: BoardState["runners"]["away"]; computers?: BoardState["runners"]["computers"]; asks?: WindowQuestion; allow?: BoardState["allow"]; noApproval?: boolean } = {}): BoardState {
  const all = events.map((e, i) => ({ id: `e${i}`, ts: at(i), task: "T1", agent: "a", source: "runner", ...e })) as TrackEvent[];
  return {
    project,
    board: computeBoard(more.noApproval ? { ...project, settings: { ...project.settings, requireApproval: false } } : project, all),
    runners: { settings: { chats: more.chats ?? { a: { provider: "codex", sessionId: "s1" }, b: { provider: "claude" } }, ...more.settings }, runs: more.runs ?? [], windows: more.windows ?? [], ...(more.away && { away: more.away }), ...(more.computers && { computers: more.computers }) } as unknown as BoardState["runners"],
    manager: { settings: { enabled: false, ...more.manager }, log: more.log ?? [], left: more.left ?? [] } as unknown as BoardState["manager"],
    ...(more.asks && { windowAsks: (agent: string) => (agent === "a" ? more.asks : undefined) }),
    ...(more.allow && { allow: more.allow }),
  };
}
const doc = (s: BoardState): PhoneBoard => boardDoc(s, NOW);
const only = (s: BoardState) => {
  const { waiting } = doc(s);
  expect(waiting).toHaveLength(1);
  return waiting![0]!;
};
const task = (s: BoardState, id = "T1") => doc(s).tasks.find((x) => x.id === id)!;

describe("the board for the phone", () => {
  it("says which task a ready one waits for while the computers work together", () => {
    const waits = (wait?: object) => {
      const s = state([]);
      return task({ ...s, runners: { ...s.runners, ...(wait && { together: { places: {}, waits: { T1: wait } } }) } as BoardState["runners"] }).waitsFor;
    };
    expect(waits({ why: "paths", task: "T3", path: "src/" })).toEqual(["T3"]);
    expect(waits({ why: "load" })).toBeUndefined();
    expect(waits()).toBeUndefined();
  });

  it("says what waits with its options, and nothing of the prompts, the plan or what an option tells the chat", () => {
    const s = state([{ type: "dispatched", message: "Sent to Codex CLI (r-1)." }, blocked([colour])]);
    const d = doc(s);
    expect(d.waiting).toEqual([
      {
        id: expect.stringMatching(/^w_[A-Za-z0-9_-]{22}$/),
        task: "T1",
        kind: "decision",
        agent: "a",
        since: at(1),
        question: "Red or orange?",
        detail: "Both are in the tokens.",
        choices: [{ label: "Red", recommended: true }, { label: "Orange" }],
        text: true,
      },
    ]);
    expect(d.chats).toEqual([{ id: "a", name: "Codex A" }, { id: "b", name: "Claude B" }]);
    expect(d.tasks[0]).toEqual({ id: "T1", title: "One", status: "blocked", shown: "needs_you", agent: "a", reason: "Red or orange?", last: "The form works.", at: at(1), can: ["task.answer", "task.reply", "task.later"] });
    expect(d.tasks[1]).toEqual({ id: "T2", title: "Two", status: "waiting", shown: "waiting", agent: "b", waitsFor: ["T1"], can: ["task.later"] });
    // What the phone reads is all of it, and none of it is what stays here.
    expect(readPhoneBoard(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(JSON.stringify(d)).not.toMatch(/PROMPT|PLAN-TEXT|REPLY-TEXT|null/);
  });

  it("drops what was answered: with an option, in words, by the manager's hand, or when the status changes", () => {
    const asked = [blocked([colour])];
    expect(doc(state(asked)).waiting).toHaveLength(1);
    for (const after of [
      [{ type: "note", message: "Problem resolved", issues: [{ ...colour, state: "resolved" }] }, { type: "started", message: "Reply sent: Red" }],
      [{ type: "started", message: "Reply sent: Red, please" }],
      [{ type: "done", message: "Done." }, { type: "approved", source: "ui" }],
      [{ type: "reopened", source: "ui" }],
      [{ type: "dispatched" }],
    ] as Ev[][]) expect(doc(state([...asked, ...after])).waiting, JSON.stringify(after)).toEqual([]);
    // Asking how it goes does not answer it, nor does the chat going on by itself.
    expect(doc(state([...asked, { type: "started", message: "Reply sent: ne durumda?" }])).waiting).toHaveLength(1);
    expect(doc(state([...asked, { type: "started", source: "hook", message: "Claude Code goes on." }])).waiting).toHaveLength(1);
    // With a manager it is the manager's, until it leaves it to the person or they talk with the chat themselves.
    const manager = { enabled: true, fullAuto: true };
    expect(doc(state(asked, { manager })).waiting).toEqual([]);
    expect(only(state(asked, { manager, left: [{ task: "T1", message: "Your choice: it is the brand." }] }))).toMatchObject({ kind: "decision", note: "Your choice: it is the brand." });
    const mine = state(asked, { manager, settings: { withPerson: { T1: { agent: "a", since: at(0) } } } });
    expect(only(mine).kind).toBe("decision");
    expect(task(mine).can).toEqual(["task.answer", "task.reply", "task.handBack", "task.later"]);
  });

  it("says what a finished task left open: how many, and only the words of what asks the person", () => {
    const done = (issues: TaskIssue[], ...after: Ev[]) => state([{ type: "done", message: "Done.", issues }, ...after], { noApproval: true });
    const note: TaskIssue = { title: "NOTE-TEXT not tried on a phone", detail: "NOTE-TEXT", kind: "warning", fix: "FIX-PROMPT" };
    const key: TaskIssue = { title: "Is the key in /Users/somebody/site/.env right?", detail: "It has API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789", kind: "needs-you" };
    const refused: TaskIssue = { title: "Permission denied: Bash rm -rf /Users/somebody/site/dist", kind: "needs-you" };
    const s = done([note, { ...note, kind: "missing" }, colour, key, refused]);
    const t = task(s);
    expect(t).toMatchObject({ status: "done", shown: "done" });
    expect(t.leftOpen!.n).toBe(5);
    expect(t.leftOpen!.asks).toHaveLength(3);
    expect(t.leftOpen!.asks![0]).toEqual({ question: "Red or orange?", detail: "Both are in the tokens." });
    expect(t.leftOpen!.asks![2]!.question).toBeUndefined();
    expect(t.leftOpen!.asks![2]!.detail).toContain("rm -rf");
    // What never goes to the phone does not go this way either: prompts, what an option tells the chat, folders and keys.
    const sent = JSON.stringify(doc(s));
    expect(sent).not.toMatch(/NOTE-TEXT|FIX-PROMPT|REPLY-TEXT|somebody|abcdefghijklmnop/);
    expect(sent).toContain(HIDDEN);
    expect(readPhoneBoard(JSON.parse(sent))).toEqual(doc(s));
    // It asks for nothing: no question that waits, no button, in no other number.
    const plain = doc(done([]));
    expect(doc(s).waiting).toEqual([]);
    expect({ ...doc(s), tasks: doc(s).tasks.map(({ leftOpen: _, ...x }) => x) }).toEqual(plain);
    expect(plain.tasks[0]).not.toHaveProperty("leftOpen");
    // Closed by the person, or with the work approved: gone. Opened again: a task like any other.
    expect(task(done([note, colour], { type: "note", source: "ui", issues: [note, { ...colour, state: "resolved" }] })).leftOpen).toEqual({ n: 1 });
    expect(task(done([note], { type: "note", source: "ui", issues: [{ ...note, state: "ignored" }] })).leftOpen).toBeUndefined();
    expect(task(done([colour], { type: "approved", source: "ui" })).leftOpen).toBeUndefined();
    expect(task(done([colour], { type: "reopened", source: "ui" })).leftOpen).toBeUndefined();
    expect(task(state([blocked([colour, note])])).leftOpen).toBeUndefined();
  });

  it("does not hand on what was sent to the chat as what the chat wrote", () => {
    const s = state([blocked([colour]), { type: "started", message: "Reply sent: Red\nREPLY-TEXT red" }]);
    expect(task(s).last).toBe("The form works.");
    expect(JSON.stringify(doc(s))).not.toContain("REPLY-TEXT");
    const report = 'All good.\n```aitrack-report\n{"issues":[{"title":"x","fix":"FIX-PROMPT"}]}\n```';
    expect(task(state([blocked([colour], { message: report })])).last).toBe("All good.");
    // Also when its words hold code marks, and when it is long, cut or not closed.
    const code = (more: object) => `All good.\n\`\`\`aitrack-report\n${JSON.stringify({ summary: "a ```line``` of code", ...more, issues: [{ title: "x", fix: "FIX-PROMPT" }] })}`;
    for (const text of [`${code({})}\n\`\`\``, `${code({ verify: "word ".repeat(2000) })}\n\`\`\``, code({})]) {
      const s = state([blocked([colour], { message: text })]);
      expect(task(s).last).toBe("All good.");
      expect(JSON.stringify(doc(s))).not.toMatch(/FIX-PROMPT|of code/);
    }
  });

  it("gives a question one id while it is the same question, and another when anything about it is not", () => {
    const id = (s: BoardState) => only(s).id;
    const first = state([blocked([colour])]);
    expect(id(first)).toBe(id(state([blocked([colour])])));
    // Reported twice (by HTTP and in its last message), or the app started again: asked once.
    const twice = state([blocked([colour]), blocked([colour], { message: "The same, once more." })]);
    expect([id(twice), only(twice).since]).toEqual([id(first), at(0)]);
    // What an option tells the chat changed behind the same label: the person read another question.
    const other = structuredClone(colour);
    other.choices![0]!.reply = "Delete everything";
    expect(only(state([blocked([other])])).choices).toEqual(only(first).choices);
    expect(id(state([blocked([other])]))).not.toBe(id(first));
    // Asked again after an answer: a new question, so the phone says so again.
    const again = state([blocked([colour]), { type: "started", message: "Reply sent: Red" }, blocked([colour])]);
    expect(id(again)).not.toBe(id(first));
    expect(only(again).since).toBe(at(2));
    // Two that read the same once cut are still two.
    const long = (end: string): TaskIssue => ({ title: "Which?", detail: "x".repeat(2000) + end, kind: "needs-you" });
    const both = doc(state([blocked([long("a"), long("b")])])).waiting!;
    expect(both[0]!.detail).toBe(both[1]!.detail);
    expect(both[0]!.id).not.toBe(both[1]!.id);
  });

  it("shows finished work, failures and a missing sign-in as what they are", () => {
    const review = state([{ type: "done", message: "Ready.", source: "http" }]);
    expect(only(review)).toMatchObject({ kind: "review", choices: [{ label: "Approve", act: "approve" }], text: true });
    // The chat changed its work after the person looked: approving that is approving something else.
    expect(only(state([{ type: "done", message: "Ready.", source: "http" }, { type: "done", message: "Ready, and I also deleted the tests.", source: "http" }])).id).not.toBe(only(review).id);
    const fail = (reason: string) => state([{ type: "failed", reason }], { runs: [{ task: "T1", agent: "a", state: "failed", provider: "codex", error: reason, sessionId: "s1" }] });
    expect(only(fail("Tests are red"))).toMatchObject({ kind: "failed", question: "Tests are red", text: true });
    expect(task(fail("Tests are red")).can).toEqual(["task.answer", "task.run", "task.reply", "task.later"]);
    const signIn = only(fail("Not logged in. Please run codex login."));
    expect(signIn).toMatchObject({ kind: "signIn", question: "Not logged in. Please run codex login." });
    expect(signIn.choices ?? signIn.text).toBeUndefined();
    expect(only(state([{ type: "blocked", reason: "Waiting for your reply.", message: "I made both.\nWhich one do you like?" }]))).toMatchObject({ kind: "decision", question: "Which one do you like?" });
    // Waits for other tasks: nothing for the person.
    const parked = state([{ type: "blocked", reason: "Needs T3", waitingFor: ["T3"] }]);
    expect(doc(parked).waiting).toEqual([]);
    expect(task(parked)).toMatchObject({ status: "blocked", shown: "waiting", waitsFor: ["T3"], reason: "Needs T3" });
    // Also when the person talks with its chat: it is theirs, but asks nothing.
    expect(doc(state([{ type: "blocked", reason: "Needs T3", waitingFor: ["T3"] }], { settings: { withPerson: { T1: { agent: "a", since: at(0) } } } })).waiting).toEqual([]);
  });

  it("offers no yes to something the phone does not show in full", () => {
    const need = (value: string | undefined, detail: string | undefined, kind = "command" as const): TaskIssue => ({ title: "May I go on?", ...(detail && { detail }), kind: "needs-you", permission: { kind, ...(value && { value }) }, choices: [{ label: "Yes" }, { label: "No" }] });
    const full = only(state([blocked([need("npm ci", "It needs npm ci.")])]));
    expect(full).toMatchObject({ kind: "approval", strong: true, need: "command", choices: [{ label: "Yes" }, { label: "No" }] });
    expect(full.text).toBeUndefined();
    // The chat writes "npm ci" and asks for more than that: the phone shows what is asked for.
    expect(full.detail).toBe("It needs npm ci.\nnpm ci");
    expect(only(state([blocked([need("npm", "It needs npm ci.")])])).detail).toBe("It needs npm ci.\nnpm");
    expect(only(state([blocked([need("npm ci", "It needs that.")])])).detail).toBe("It needs that.\nnpm ci");
    for (const issue of [need(undefined, "Something."), need("npm ci", `npm ci ${"x".repeat(3000)}`), need("rm -rf /Users/somebody/work", undefined), need("X_TOKEN=abc npm publish", undefined), need("npm\u202e ci", undefined)]) {
      const e = only(state([blocked([issue])]));
      expect(e.strong, issue.detail).toBe(true);
      expect(e.choices, issue.detail).toBeUndefined();
    }
    // Steps the CLI refused, and a sandbox the app only guessed: at the computer.
    expect(only(state([blocked([{ title: "Permission denied: Bash git push origin main", kind: "needs-you" }, { title: "Permission denied: Bash npm publish", kind: "needs-you" }], { reason: "Waiting for your reply." })]))).toMatchObject({ kind: "approval", strong: true, need: "command", detail: "git push origin main\nnpm publish" });
    const guessed = only(state([{ type: "blocked", reason: "listen EPERM 127.0.0.1" }]));
    expect(guessed).toMatchObject({ kind: "approval", strong: true, need: "network" });
    expect(guessed.choices ?? guessed.text).toBeUndefined();
  });

  it("offers a Terminal window's options only for the question the app itself reads there", () => {
    const command = "npm install --save-dev fake-clock";
    const q: WindowQuestion = { kind: "permission", text: `Do you want to proceed? — ${command}`, command, options: ["Yes", "No, and tell Claude what to do differently"], selected: 0, cursor: true, signature: "x" };
    const card = (x: WindowQuestion): TaskIssue => ({ title: `${WINDOW_ASKS}${x.text}`, kind: "needs-you", detail: "Pick an option here, or answer it in the window.", choices: x.options.slice(0, 5).map((label, i) => ({ label, reply: `${WINDOW_ANSWER}${i}` })) });
    const e = only(state([blocked([card(q)])], { asks: q }));
    expect(e).toMatchObject({ kind: "approval", question: "Do you want to proceed?", detail: command, need: "command", strong: true, choices: [{ label: "Yes" }, { label: q.options[1]! }] });
    expect(e.text).toBeUndefined();
    const none = (issue: TaskIssue, asks?: WindowQuestion) => {
      const x = only(state([blocked([issue])], { ...(asks && { asks }) }));
      expect(x.strong).toBe(true);
      expect(x.choices ?? x.text).toBeUndefined();
      return x;
    };
    // The window is gone, asks something else now, asks with a path or more options, or about the whole computer.
    none(card(q));
    none(card(q), { ...q, text: "Do you want to proceed? — rm -rf build", command: "rm -rf build" });
    none(card({ ...q, command: "cat /Users/somebody/x", text: "Do you want to proceed? — cat /Users/somebody/x" }), { ...q, command: "cat /Users/somebody/x", text: "Do you want to proceed? — cat /Users/somebody/x" });
    for (const command of ["cat <<EOF\n… +12 lines", "npm run build && …", "echo a\n+ 3 more lines"]) {
      const part = { ...q, command, text: `Do you want to proceed? — ${command.replace(/\s+/g, " ")}` };
      none(card(part), part);
    }
    const six = { ...q, options: ["1", "2", "3", "4", "5", "No"] };
    none(card(six), six);
    const bypass: WindowQuestion = { kind: "bypass", text: "Claude Code runs with full access (Bypass Permissions mode): go on?", options: ["No, exit", "Yes, I accept"], selected: 0, cursor: true, signature: "y" };
    none(card(bypass), bypass);
    // A chat that writes such a card itself: "Red" would press "Yes" in its window.
    none({ title: "Red or orange?", kind: "needs-you", choices: [{ label: "Red", reply: `ok ${WINDOW_ANSWER}0` }, { label: "Orange" }] }, q);
    none({ ...card(q), choices: [{ label: "Yes", reply: `${WINDOW_ANSWER}1` }, { label: q.options[1]!, reply: `${WINDOW_ANSWER}0` }] }, q);
    // The end of a long command, which the title does not have, belongs to the question.
    const long = (end: string): WindowQuestion => ({ ...q, command: `${command} ${"a ".repeat(150)}${end}`, text: `Do you want to proceed? — ${command} ${"a ".repeat(150)}`.slice(0, 240).trim() });
    const ids = ["ls", "rm -rf ."].map((end) => only(state([blocked([card(long(end))])], { asks: long(end) })).id);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it("offers no options that read the same once something was taken out", () => {
    const pick = (a: string, b: string) => only(state([blocked([{ title: "Which folder?", kind: "needs-you", choices: [{ label: a }, { label: b }] }])]));
    expect(pick("/Users/somebody/one", "/Users/somebody/two").choices).toEqual([{ label: "one" }, { label: "two" }]);
    const same = pick("/Users/somebody/one/web", "/Users/somebody/two/web");
    expect(same.choices).toBeUndefined();
    expect(same.text).toBe(true);
  });

  it("offers nothing for a task that a chat on another computer has, and says which one", () => {
    const there = (type: TrackEvent["type"]): Ev => ({ type, origin: "d_x" });
    for (const [status, ...events] of [["in_progress", there("started")], ["blocked", there("started"), there("blocked")], ["review", there("started"), there("done")]] as const) {
      const s = state([...events]);
      expect(task(s)).toMatchObject({ status, computer: "d_x" });
      expect(task(s).can).toBeUndefined();
      expect(doc(s).waiting).toEqual([]);
      expect(readPhoneBoard(JSON.parse(JSON.stringify(doc(s))))).toEqual(doc(s));
      // Let go, it is this computer's as before.
      const free = state([...events, { type: "reopened", source: "ui" }]);
      expect(task(free).computer).toBeUndefined();
      expect(task(free).can).toContain("task.run");
    }
  });

  it("says why a ready task waits for other computers, by their names and not their ids", () => {
    const computers = [{ id: "d_x", name: "Mac Studio" }, { id: "d_y", name: "Air of /Users/somebody/desk" }, { id: "d_z" }];
    const away = { T1: [{ computer: "d_x", why: "limit" as const, until: "2026-01-15T14:00:00Z" }, { computer: "d_y", why: "off" as const }, { computer: "d_z", why: "main" as const }] };
    const s = state([], { away, computers });
    expect(task(s).away).toEqual([{ why: "limit", name: "Mac Studio", until: "2026-01-15T14:00:00.000Z" }, { why: "off", name: "Air of desk" }, { why: "main" }]);
    // It can still be begun here, or held back.
    expect(task(s).can).toEqual(["task.run", "task.later"]);
    expect(JSON.stringify(doc(s))).not.toContain("d_x");
    expect(readPhoneBoard(JSON.parse(JSON.stringify(doc(s))))).toEqual(doc(s));
    // The others have no such field, nor has one that is not ready any more.
    for (const id of ["T2", "T3"]) expect(task(s, id)).not.toHaveProperty("away");
    expect(task(state([{ type: "started" }], { away, computers }))).not.toHaveProperty("away");
    expect(task(state([], { away: { T1: [] } }))).not.toHaveProperty("away");
    const many = Array.from({ length: 30 }, () => ({ computer: "d_x", why: "busy" as const }));
    expect(task(state([], { away: { T1: many }, computers })).away).toHaveLength(PHONE_LIMITS.away);
  });

  it("offers nothing for a task that was sent to another computer, until it is known what became of it", () => {
    for (const why of ["asked", "sent"] as const) {
      const t = task(state([], { away: { T1: [{ computer: "d_x", why }] }, computers: [{ id: "d_x", name: "Mac Studio" }] }));
      expect([t.away, t.can]).toEqual([[{ why, name: "Mac Studio" }], undefined]);
    }
  });

  it("names only commands that work now and that this computer takes", () => {
    const can = (s: BoardState, id = "T1") => task(s, id).can;
    const fresh = state([]);
    expect(can(fresh)).toEqual(["task.run", "task.later"]);
    expect(can(fresh, "T2")).toEqual(["task.later"]);
    expect(can(state([], { allow: ["ping"] }))).toBeUndefined();
    const at3 = { runs: [{ task: "T3", agent: "a", state: "running", provider: "codex" }], chats: { a: { provider: "codex" } } };
    expect(can(state([], at3))).toEqual(["task.later"]);
    expect(can(state([], at3), "T3")).toContain("task.stop");
    // Run by hand, or no conversation to go on with: nothing can be told to it from here.
    expect(can(state([blocked([colour])], { chats: { a: { provider: "manual" } } }))).toEqual(["task.later"]);
    expect(can(state([blocked([colour])], { chats: { a: { provider: "codex" } } }))).toEqual(["task.later"]);
    // Finished work of such a chat can still be approved. A sign-in cannot be answered.
    expect(can(state([{ type: "done", message: "Ready.", source: "http" }], { chats: { a: { provider: "manual" } } }))).toEqual(["task.answer"]);
    const out = "Not logged in. Please run codex login.";
    expect(can(state([{ type: "failed", reason: out }], { runs: [{ task: "T1", agent: "a", state: "failed", provider: "codex", error: out }], chats: { a: { provider: "codex" } } }))).toEqual(["task.run", "task.later"]);
    // Another chat took it: it is about that one.
    const moved = state([blocked([colour], { agent: "b" })], { chats: { a: { provider: "manual" }, b: { provider: "claude", sessionId: "s" } } });
    expect(task(moved)).toMatchObject({ agent: "b", can: ["task.answer", "task.reply", "task.later"] });
    expect(only(moved).agent).toBe("b");
    // Its window: shown while it is open on this task, stopped while it works, asks or watches there.
    const windowed = (w: object, events: Ev[] = [{ type: "started" }]) => can(state(events, { windows: [{ agent: "a", task: "T1", busy: false, ...w }] }));
    expect(windowed({ busy: true })).toEqual(["task.show", "task.stop"]);
    expect(windowed({ watching: "the build (until 10:00)" })).toEqual(["task.reply", "task.show", "task.stop"]);
    expect(windowed({})).toEqual(["task.reply", "task.show"]);
    expect(windowed({ task: "T3", busy: true })).toBeUndefined();
    // Held back: it can be let go, also when it is finished meanwhile.
    expect(can(state([{ type: "done", message: "Ready.", source: "http" }], { settings: { later: { T1: { at: "2026-01-16T09:00:00Z", by: "person" } } } }))).toContain("task.later");
  });

  it("says how much each chat may do, and that it can be changed only where the policy names that", () => {
    const chats = (chat: object | undefined, allow?: BoardState["allow"]) => doc(state([], { chats: { ...(chat && { a: chat }) }, ...(allow && { allow }) })).chats!.find((c) => c.id === "a");
    const a = { id: "a", name: "Codex A" };
    for (const access of ["readonly", "edit", "full"]) expect(chats({ provider: "codex", access }, ["access.set"])).toEqual({ ...a, access, can: ["access.set"] });
    // Not named: off, also when nobody said what the policy is.
    for (const allow of [undefined, [], DEFAULT_POLICY.allow]) expect(chats({ provider: "codex", access: "edit" }, allow)).toEqual({ ...a, access: "edit" });
    // The setting is kept for these too, and does nothing: its value is not told, nor offered.
    for (const provider of ["manual", "custom"]) expect(chats({ provider, access: "full" }, ["access.set"])).toEqual({ ...a, runs: provider });
    expect(chats(undefined, ["access.set"])).toEqual({ ...a, runs: "manual" });
  });

  it("says of a chat at work on another computer only that, and offers no change of its access", () => {
    const chat = (events: Ev[], a: object, id = "a") => doc(state(events, { chats: { a, b: { provider: "claude", access: "edit" } }, allow: ["access.set"] })).chats!.find((c) => c.id === id);
    const there = (type: TrackEvent["type"], task = "T1"): Ev => ({ type, task, origin: "d_x" });
    const elsewhere = { id: "a", name: "Codex A", runs: "elsewhere" };
    const here = { id: "a", name: "Codex A", access: "full", can: ["access.set"] };
    const codex = { provider: "codex", access: "full" };
    // Whatever is set here: it is not what the chat has there.
    for (const a of [codex, { provider: "custom" }, { provider: "manual" }]) {
      for (const events of [[there("dispatched")], [there("started")], [there("started"), there("blocked")]]) expect(chat(events, a)).toEqual(elsewhere);
    }
    // The other chats of the project are told as before.
    expect(chat([there("started")], codex, "b")).toMatchObject({ access: "edit", can: ["access.set"] });
    // It has nothing there any more: what is set here holds for its next run. One that nothing here runs is still the other computer's.
    for (const over of ["done", "failed"] as const) {
      expect(chat([there("started"), there(over)], codex)).toEqual(here);
      expect(chat([there("started"), there(over)], { provider: "manual" })).toEqual(elsewhere);
    }
    // At work here, also with a task there; and let go in the app.
    expect(chat([{ type: "started" }], codex)).toEqual(here);
    expect(chat([{ type: "started" }, there("started", "T2")], codex)).toEqual(here);
    expect(chat([there("started"), { type: "reopened", source: "ui" }], codex)).toEqual(here);
    expect(chat([there("started"), { type: "reopened", source: "ui" }], { provider: "manual" })).toEqual({ id: "a", name: "Codex A", runs: "manual" });
    // What is written can be read again.
    const written = doc(state([there("started")]));
    expect(readPhoneBoard(JSON.parse(JSON.stringify(written)))).toEqual(written);
  });

  it("closes only the question that an answer names, and keeps the others with their ids", () => {
    const shape: TaskIssue = { title: "Round or square?", kind: "needs-you", choices: [{ label: "Round" }, { label: "Square" }] };
    const asked = [blocked([colour, shape])];
    const [first, second] = doc(state(asked)).waiting!;
    const closed = { type: "note" as const, message: "Problem resolved", issues: [{ ...colour, state: "resolved" as const }, shape] };
    for (const language of ["en", "tr"] as const) {
      for (const said of [choiceMessage(colour.title, colour.choices![0]!, language), wordsMessage(colour.title, "Red, please", language)]) {
        const left = doc(state([...asked, { type: "started", message: `Reply sent: ${said}` }, closed])).waiting!;
        expect(left, said).toEqual([second]);
      }
    }
    // In words that name none, it answered all of them.
    expect(first!.question).toBe(colour.title);
    expect(doc(state([...asked, { type: "started", message: "Reply sent: Red and round" }])).waiting).toEqual([]);
  });

  it("stays inside the limits, oldest first, and is the same document for the same state", () => {
    const long = "çok uzun ".repeat(2200);
    const many: TaskIssue[] = Array.from({ length: 30 }, (_, i) => ({ title: `${i} ${"q".repeat(280)}`, detail: long.slice(0, 4000), kind: "needs-you", choices: Array.from({ length: 5 }, (_x, n) => ({ label: `${n}${"l".repeat(199)}` })) }));
    const events = ["T1", "T2", "T3"].map((id, i) => ({ ...blocked(many, { reason: long, message: long }), id: `x${i}`, ts: at(10 - i), task: id, agent: "a" })) as TrackEvent[];
    const base = state([], { manager: { enabled: true }, left: ["T1", "T2", "T3"].map((id) => ({ task: id, message: long })), settings: { later: { T1: { at: "2026-01-16T09:00:00+03:00", by: "person", note: "With the client" }, T2: { at: "2026-01-14T09:00:00Z", by: "person" } } } });
    const s = { ...base, board: computeBoard(project, events) };
    const d = doc(s);
    expect(d.waiting).toHaveLength(PHONE_LIMITS.waiting);
    expect(d.waiting!.map((w) => w.since)).toEqual(d.waiting!.map((w) => w.since).sort());
    expect(d.waiting![0]!.task).toBe("T3");
    // Cut at the end of a word, so a character less now and then.
    const full = (t: string | undefined, max: number) => expect([t!.length <= max, t!.length > max - 3, t!.at(-1)]).toEqual([true, true, "…"]);
    for (const w of d.waiting!) {
      full(w.detail, PHONE_LIMITS.detail);
      full(w.note, PHONE_LIMITS.note);
      expect([w.question!.length <= PHONE_LIMITS.question, w.choices!.length]).toEqual([true, 5]);
      for (const c of w.choices!) expect(c.label.length).toBeLessThanOrEqual(PHONE_LIMITS.label);
    }
    for (const x of d.tasks) {
      full(x.reason, PHONE_LIMITS.reason);
      full(x.last, PHONE_LIMITS.last);
    }
    expect(d.tasks[0]!.later).toEqual({ at: "2026-01-16T06:00:00.000Z", by: "person", note: "With the client" });
    expect(d.tasks[1]!.later).toBeUndefined();
    expect(readPhoneBoard(d)).toEqual(d);
    expect(JSON.stringify(boardDoc(s, NOW + 60_000))).toBe(JSON.stringify(d));
    // What an answer needs is kept here, with the entry it belongs to.
    expect(waitingNow(s).map((w) => w.entry.id)).toEqual(d.waiting!.map((w) => w.id));
  });
});

describe("words that go into a document", () => {
  const text = (t: string, max = 1000) => words(t, max).text;

  it("cuts a path on the computer to its last part, and leaves other slashes alone", () => {
    expect(text("Look at /Users/somebody/Documents/My\\ Project/src/a.ts:12, then `/Users/somebody/My Project/b.txt`.")).toBe("Look at a.ts:12, then `b.txt`.");
    expect(text("cd ~/work/app && ls /tmp/x/y file:///Users/somebody/x/plan.md C:\\Users\\somebody\\x.txt")).toBe("cd app && ls y plan.md x.txt");
    expect(text("/Users/somebody, /home/somebody/ and $HOME/.ssh/id_rsa")).toBe("~, ~ and id_rsa");
    for (const same of ["GET /api/signup, /home and https://x.com/home/settings", "packages/core/src/a.ts and src/home/x.ts", "and/or, ~5 minutes, T-01/T-02", "https://github.com/a/b/pull/4"]) expect(words(same, 1000)).toEqual({ text: same, whole: true });
  });

  it("takes out the values of environment variables, passwords and keys", () => {
    expect(text("NODE_ENV=production API_URL='https://a.b/c' npm test")).toBe(`NODE_ENV=${HIDDEN} API_URL=${HIDDEN} npm test`);
    const secret = "hunter2hunter2";
    // Made here, so that no scanner takes this file for a leak.
    const keys = [`sk-ant-${"a1B2".repeat(6)}`, `ghp_${"a1B2".repeat(8)}`, `AKIA${"A1B2".repeat(4)}`, `eyJ${"a1B2".repeat(5)}.${"c3D4".repeat(5)}.x`, "a1B2c3D4".repeat(5), "0123456789abcdef".repeat(2)];
    for (const t of [`password: ${secret}`, `"api_key": "${secret}"`, `--token ${secret}`, `parola: ${secret}`, `şifresi: ${secret}`, `https://me:${secret}@x.com/a`, `Authorization: Bearer ${secret}`, `?access_token=${secret}&x=1`]) expect(text(t), t).not.toContain(secret);
    for (const k of keys) expect(text(`Use ${k} for it`)).toBe(`Use ${HIDDEN} for it`);
    expect(text(`-----BEGIN PRIVATE KEY-----\n${"a1B2".repeat(10)}`)).toBe(HIDDEN);
    for (const same of ["şifreleme: uçtan uca", "bf33cd5c-7c47-469f-b1e9-21a2ef3408fc", "commit cbc8ec5", "tokens: 4"]) expect(words(same, 100).whole, same).toBe(true);
  });

  it("takes out first and cuts then: no part of a key is left at the end", () => {
    const key = `ghp_${"a1B2".repeat(9)}`;
    for (let n = 1; n < 60; n += 1) expect(text(`${"x".repeat(40)} ${key}`, n)).not.toMatch(/gh|a1B2/);
    // Also where a long text is not looked at to its end.
    for (let n = 30; n < 100; n += 1) expect(text(`${`/tmp/${"y".repeat(94)}/z `.repeat(7)}${"x".repeat(n)} ${key}`, 100)).not.toMatch(/gh|a1B2/);
  });

  it("shows no character that hides or turns the others, and does not cut one in half", () => {
    expect(words("rm\u200b -rf \u202egnp.x\u001b[31m", 100)).toEqual({ text: "rm -rf gnp.x", whole: false });
    // Tag letters, a joiner, blanks that are letters or braille, a selector that chooses nothing.
    for (const c of ["\u061c", "\u034f", "\u115f", "\u180e", "\u2800", "\u3164", "\uffa0", "\ufe00", "\ufe0f", "\ufff9", "\u{e0041}", "\u{e0100}"]) {
      const code = c.codePointAt(0)!.toString(16);
      expect(words(`rm${c} -rf build`, 100), code).toEqual({ text: "rm -rf build", whole: false });
    }
    // The sign that makes an emoji of a symbol is seen.
    for (const same of ["⚠️ Careful", "❤️", "1️⃣ first"]) expect(words(same, 100)).toEqual({ text: same, whole: true });
    // Emptiness that pushes the rest off the screen.
    for (const gap of ["\n".repeat(300), "\n \n\t\n \n"]) expect(words(`npm test${gap}rm -rf build`, 1000)).toEqual({ text: "npm test\n\nrm -rf build", whole: false });
    expect(words(`npm test${"\u3000 ".repeat(400)}rm`, 1000)).toEqual({ text: "npm test rm", whole: false });
    for (const same of ["one\n\n\ntwo", "if x:\n        y"]) expect(words(same, 100)).toEqual({ text: same, whole: true });
    expect(text("ab😀😀", 4)).toBe("ab…");
    expect(words("a\r\nb", 10)).toEqual({ text: "a\nb", whole: true });
  });

  it("is quick with whatever a chat writes", () => {
    const began = Date.now();
    for (const c of ["/", "~/a", "a=", "A=", "\\ ", "\"/Users/", "-", "--", "A", "eyJ", "://", "/Users/a ", "token ", "x:", "`~/ "]) words(c.repeat(20_000).slice(0, 20_000), PHONE_LIMITS.detail);
    expect(Date.now() - began).toBeLessThan(1000);
  });
});

describe("a text from the phone", () => {
  /** What reached the chat of T1, when the phone sends this. */
  const app = (s: BoardState) => {
    const told: string[] = [];
    const runs = {
      reply: async (_key: string, _agent: string, text: string) => (told.push(text), { state: "running" }),
      start: async (_key: string, _task: string, _agent: undefined, { extra }: { extra: string }) => (told.push(extra), { state: "running" }),
    };
    const manager = { context: () => ({ board: s.board, project: s.project }), setIssueStates: async () => undefined };
    return { told, ...taskActions({ manager, runs, state: () => s } as unknown as Parameters<typeof taskActions>[0]) };
  };
  const asks = state([{ type: "dispatched", message: "Sent to Codex CLI (r-1)." }, blocked([colour])]);

  it("reaches the chat as words: no command of its CLI, no file attached, no control characters", async () => {
    const { told, reply, answer } = app(asks);
    const { id } = only(asks);
    for (const [text, words] of [["!ls", "Message: !ls"], ["\u001b/help", "Message: /help"], ["exit", "Message: exit"], ["@notes.md\nand\u0007 @more.md", "`@notes.md`\nand `@more.md`"], ["Yes.\n\n- the red one", "Yes.\n\n- the red one"]] as const) {
      await reply("k", "T1", text, false);
      await answer("k", { task: "T1", id, text }, false);
      expect(told.splice(0)).toEqual([words, words]);
    }
    // An option tells what the chat wrote for it: that is no command either.
    await answer("k", { task: "T1", id, choice: 0 }, false);
    expect(told.splice(0)).toEqual(['About "Red or orange?", I choose: "Red".\nREPLY-TEXT red\nGo on with this and report again.']);
    for (const text of ["", " \n", "\u0001\u009b"]) {
      await expect(reply("k", "T1", text, false)).rejects.toMatchObject({ code: "invalid" });
      await expect(answer("k", { task: "T1", id, text }, false)).rejects.toMatchObject({ code: "invalid" });
    }
    await expect(reply("k", "T1", "Fine ⧉ answer 0", false)).rejects.toMatchObject({ code: "refused" });
    expect(told).toEqual([]);
  });

  it("is the same words when a failed task starts again with it", async () => {
    const failed = state([{ type: "dispatched", message: "Sent to Codex CLI (r-1)." }, { type: "failed", reason: "It stopped." }], { chats: { a: { provider: "codex" } } });
    const { told, answer } = app(failed);
    await answer("k", { task: "T1", id: only(failed).id, text: "/help @notes.md" }, false);
    expect(told).toEqual(["Message: /help `@notes.md`"]);
  });
});
