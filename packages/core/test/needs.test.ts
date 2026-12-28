import { describe, expect, it } from "vitest";
import { asksOfTask, asksPersonFor, asksWhileWatching, lastQuestion, limitReason, managerReviews, needsPerson, notesForPerson, parseLimitReason, problemsOfTask, shownAs, talksWithChat, WINDOW_ASKS, type ManagerRights, type PersonView, type TaskIssue, type TaskSnapshot } from "../src/index.ts";

const snap = (extra: Partial<TaskSnapshot>) => ({ id: "T1", status: "blocked", agent: "a", reason: null, reasons: [], issues: [], lastMessage: null, ...extra }) as TaskSnapshot;

const ask: TaskIssue = { title: "Red or orange?", kind: "needs-you", choices: [{ label: "Red", recommended: true }, { label: "Orange" }] };
const npmCi: TaskIssue = { title: "npm ci is not allowed", kind: "needs-you", permission: { kind: "command", value: "npm ci" } };
const refused: TaskIssue[] = [{ title: "Permission denied: Bash git push origin main", kind: "needs-you" }, { title: "Permission denied: Bash ls /x", kind: "needs-you" }];
const fullAccess: TaskIssue = { title: `${WINDOW_ASKS}Claude Code runs with full access (Bypass Permissions mode): go on?`, kind: "needs-you", choices: [{ label: "No, exit", reply: "⧉ answer 0" }] };
const rights = { enabled: true, approveDone: false, fullAuto: false, fullAuthority: false };

/** What the tracker writes for a chat that stopped without a question, word for word (also what older events have). */
const trackersOwn = [
  "Waiting for your reply.",
  "Stopped from the tracker.",
  "Stopped from the tracker. Reply to continue or send it again.",
  "The run stopped when the app closed. Reply to continue or send it again.",
  "The run stopped when the app closed. Send it again or reply to continue.",
  "Usage limit: Codex CLI · until 2026-01-15T12:00:00.000Z",
];
/** What a chat may write that begins like it, and asks something. */
const onlyBeginLikeIt = [
  "Waiting for your reply. May I delete the backups?",
  "Stopped from the tracker. May I delete the backups?",
  "Stopped from the tracker.\nMay I delete the backups?",
  "Stopped from the tracker. Reply to continue or send it again. May I delete the backups?",
  "Stopped from pushing by a hook: may I skip it?",
  "The run stopped when the app closed. May I start it again?",
  "The run stopped at step 3: which database is the right one?",
  "Usage limit: may I buy more credits? · until 2026-01-15T12:00:00.000Z",
  "Usage limit: Codex CLI · until 2026-01-15T12:00:00.000Z\nMay I go on with another CLI?",
];

describe("what only the person can move on", () => {
  /** One project as the app shows it: several tasks, the manager, and what each task asks. */
  const board = (tasks: Array<Partial<TaskSnapshot> & { id: string }>, extra: Partial<PersonView> = {}): PersonView => ({
    tasks: tasks.map((x) => snap(x)),
    planned: new Map(tasks.map((x) => [x.id, "a"])),
    runs: [],
    chats: { a: { provider: "claude" } },
    ...extra,
  });
  const marked = (v: PersonView) => [...needsPerson(v).keys()];
  /** Why each task is the person's, what the manager wrote, and how many of its problems need them. */
  const listed = (v: PersonView) => [...needsPerson(v).values()].map((n) => [n.task, n.why, n.message ?? null, n.asks.length]);
  const manager = (settings: Partial<ManagerRights> = {}, log: string[][] = [], left?: Array<{ task: string; message: string }>): PersonView["manager"] => ({
    settings: { ...rights, ...settings },
    log: log.map((forYou) => ({ forYou })),
    ...(left && { left }),
  });

  type Shown = Partial<TaskSnapshot> & { id: string };
  const decision: Shown = { id: "D", status: "blocked", reason: "Red or orange?", issues: [ask] };
  const permission: Shown = { id: "P", status: "blocked", reason: "npm ci is not allowed", issues: [npmCi] };
  const signIn: Shown = { id: "S", status: "failed", reason: "Not logged in. Please run codex login.", issues: [] };
  const review: Shown = { id: "R", status: "review", issues: [] };
  const failed: Shown = { id: "F", status: "failed", reason: "Tests are red", issues: [{ title: "2 tests are red", kind: "error" }] };
  const all = [decision, permission, signIn, review, failed];
  const signInRun = [{ task: "S", state: "failed", provider: "codex", error: signIn.reason! }];

  it("without a manager: a decision, a permission, a sign-in, a review and a failure are all the person's", () => {
    expect(marked(board(all, { runs: signInRun }))).toEqual(["D", "P", "S", "R", "F"]);
    expect(marked(board(all, { runs: signInRun, manager: manager({ enabled: false }) }))).toEqual(["D", "P", "S", "R", "F"]);
  });

  it("with a manager: only the permission it may not give, and the review the person kept", () => {
    expect(marked(board(all, { runs: signInRun, manager: manager() }))).toEqual(["P", "R"]);
    expect(marked(board(all, { runs: signInRun, manager: manager({ fullAuto: true }) }))).toEqual(["P"]);
    expect(marked(board(all, { runs: signInRun, manager: manager({ fullAuto: true, review: false }) }))).toEqual(["P", "R"]);
    expect(marked(board(all, { runs: signInRun, manager: manager({ fullAuthority: true }) }))).toEqual([]);
  });

  it("with a manager: what it left for the person comes first, in the order it wrote it, with all the task asks", () => {
    const v = board(all, { runs: signInRun, manager: manager({ fullAuto: true }, [["S: Sign in yourself.", "Buy the domain.", "X9: no such task", "Buy the domain."], ["D: Your colours.", "S: older words", "An older note"]], [{ task: "F", message: "Look at the tests." }, { task: "D", message: "even older" }, { task: "S", message: "Sign in yourself." }]) });
    expect(marked(v)).toEqual(["S", "D", "F", "P"]);
    expect(listed(v)).toEqual([
      ["S", "left", "Sign in yourself.", 1],
      ["D", "left", "Your colours.", 1],
      ["F", "left", "Look at the tests.", 0],
      ["P", "rights", null, 1],
    ]);
    // About no task of the plan: from the last look only, each once, three at most.
    expect(notesForPerson(v.manager!.log, v.planned)).toEqual(["Buy the domain.", "X9: no such task"]);
    expect(notesForPerson([{ forYou: ["1", "2", "3", "4"] }], v.planned)).toEqual(["1", "2", "3"]);
    expect(notesForPerson([], v.planned)).toEqual([]);
  });

  it("forgets what the manager left once the task went on: finished work is its to review, a new question its to answer", () => {
    const log = [["R: Which colour is yours to say.", "D: Press the button on your phone."]];
    // The app says what still waits as it was left. Both tasks went on since.
    expect(marked(board([review, decision], { manager: manager({ fullAuthority: true }, log, []) }))).toEqual([]);
    expect(listed(board([review, decision], { manager: manager({ fullAuthority: true }, log, [{ task: "R", message: "Which colour…" }]) }))).toEqual([["R", "left", "Which colour is yours to say.", 0]]);
  });

  it("leaves out what goes on by itself or is over, and a message about it", () => {
    const tasks = [
      { id: "W", status: "blocked", reason: "Needs T2", reasons: [{ kind: "waiting_for", tasks: ["T2"] }] },
      { id: "L", status: "blocked", reason: limitReason("Codex CLI", Date.parse("2026-01-15T12:00:00Z")) },
      { id: "O", status: "done", issues: [ask] },
      { id: "G", status: "in_progress", lastMessage: "Watching: the gate" },
      { id: "Q", status: "in_progress", lastMessage: "Watching: the gate", issues: [ask] },
    ] as Shown[];
    expect(marked(board(tasks))).toEqual(["Q"]);
    expect(marked(board(tasks, { manager: manager() }))).toEqual([]);
    expect(marked(board(tasks, { manager: manager({}, [["O: done already", "G: works", "Q: Your choice."]]) }))).toEqual(["Q"]);
  });

  it("marks Claude Code's full access warning, with a manager after the rest", () => {
    const v = board([{ id: "B", issues: [fullAccess] }, permission], { manager: manager({ fullAuto: true }) });
    expect(marked(v)).toEqual(["P", "B"]);
    expect(listed(v)).toEqual([["P", "rights", null, 1], ["B", "warning", null, 1]]);
    expect(marked({ ...v, manager: undefined })).toEqual(["B", "P"]);
  });

  it("gives a task the person talks about with its chat to them, but not what is finished and the manager reviews", () => {
    const v = board([{ ...review }, { ...decision, agent: "b" }], { withPerson: { R: { agent: "a" }, D: { agent: "a" } }, manager: manager({ fullAuthority: true }) });
    // The manager reviews what is finished once they write no more: only a task they kept for themselves waits for them.
    expect(marked(v)).toEqual([]);
    const kept = { ...v, withPerson: { R: { agent: "a", kept: true }, D: { agent: "a" } } };
    expect(listed(kept)).toEqual([["R", "talking", null, 0]]);
    // So does its question, and its report where they review finished work.
    expect(listed({ ...v, tasks: [snap({ ...decision, agent: "a" })] })).toEqual([["D", "talking", null, 1]]);
    for (const m of [manager({ fullAuthority: true, review: false }), manager({ enabled: false }), undefined]) expect(marked({ ...v, manager: m })).toContain("R");
    // Its chat has it now, or the task is over: not theirs any more.
    expect(v.tasks.map((s) => talksWithChat(v, s)?.agent)).toEqual(["a", undefined]);
    expect(talksWithChat(v, snap({ ...review, status: "done" }))).toBeUndefined();
  });

  const problems = (s: Partial<TaskSnapshot>, runs: PersonView["runs"] = [], provider = "claude") => problemsOfTask(board([{ id: "T1", ...s }], { runs, chats: { a: { provider } } }), snap(s));
  const run = (error: string, provider = "claude") => [{ task: "T1", state: "failed", provider, error, workdir: "/w" }];

  it("knows what a task asks: decisions, permissions, refused steps, the chat's own question", () => {
    expect(problems({ reason: "Red or orange?", issues: [ask] })).toEqual([{ from: "issue", index: 0, issue: ask }]);
    expect(problems({ reason: "npm ci is not allowed", issues: [npmCi] })).toEqual([{ from: "issue", index: 0, issue: npmCi, permission: { kind: "command", value: "npm ci" } }]);
    // Steps the CLI refused are one problem, after the others; the chat's question comes first.
    const mixed = problems({ reason: "What now?", issues: [refused[0]!, { title: "Tests", kind: "error" }, refused[1]!, { ...ask, state: "resolved" }, { title: "A note", kind: "warning" }] }, run("x"));
    expect(mixed.map((p) => p.from)).toEqual(["reason", "issue", "steps"]);
    expect(mixed[2]).toMatchObject({ indexes: [0, 2], steps: [{ what: "gitPush", risk: "risky" }, { what: "list" }] });
    // A sandbox shows a permission nobody named; the reason asks for it only when no problem does.
    const loopback = "sandbox: listen EPERM 127.0.0.1";
    expect(problems({ reason: loopback }, [], "codex")).toMatchObject([{ from: "reason", permission: { inferred: true } }]);
    expect(problems({ reason: loopback })).toEqual([{ from: "reason", reason: loopback }]);
    expect(problems({ reason: loopback, issues: [{ title: "Registry", detail: "ENOTFOUND", kind: "error" }] }, [], "codex").map((p) => [p.from, "permission" in p])).toEqual([["reason", false], ["issue", true]]);
    // The tracker's own words for a chat that stopped are no question.
    for (const reason of trackersOwn) expect(problems({ reason }), reason).toEqual([]);
  });

  it("takes a chat's words for the tracker's own only when they are the same to the end", () => {
    for (const reason of onlyBeginLikeIt) {
      expect(problems({ reason }), reason).toEqual([{ from: "reason", reason }]);
      const v = board([{ id: "T1", status: "blocked", reason }]);
      expect(listed(v), reason).toEqual([["T1", "waits", null, 1]]);
      expect(shownAs(v.tasks[0]!, needsPerson(v)), reason).toBe("needs_you");
    }
    // What such a text asks for is looked at too: a permission the manager may not give is the person's.
    const asks = board([{ id: "T1", status: "blocked", reason: "Stopped from the tracker. sandbox: listen EPERM 127.0.0.1" }], { chats: { a: { provider: "codex" } }, manager: manager() });
    expect(listed(asks)).toEqual([["T1", "rights", null, 1]]);
  });

  it("reads a usage limit back only as the tracker writes it", () => {
    const until = Date.parse("2026-01-15T12:00:00Z");
    expect(parseLimitReason(limitReason("Claude Code", until))).toEqual({ cli: "Claude Code", until });
    for (const other of [null, undefined, "", "Usage limit: Claude Code", "Usage limit: Claude Code · until soon", "Usage limit: Claude Code · until 2026", "Usage limit: Claude Code · until 2026-01-15", ...onlyBeginLikeIt]) expect(parseLimitReason(other), String(other)).toBeNull();
  });

  it("knows every problem of a task, and which are not the person's", () => {
    const seen = (s: Partial<TaskSnapshot>, runs: PersonView["runs"] = []) => problems({ status: "failed", ...s }, runs).map((p) => [p.from, asksPersonFor(p)]);
    expect(seen({ reason: "Not logged in" }, run("Not logged in"))).toEqual([["signIn", true]]);
    expect(seen({ reason: "No conversation found" }, run("No conversation found"))).toEqual([["sessionGone", true]]);
    expect(seen({ reason: "auto mode is not available" }, run("auto mode is not available"))).toEqual([["autoMode", false]]);
    expect(problems({ status: "failed", reason: "auto mode is not available" }, run("auto mode is not available", "codex"))).toEqual([{ from: "failed", reason: "auto mode is not available", run: true }]);
    expect(problems({ status: "failed", reason: "Not logged in" })).toEqual([{ from: "failed", reason: "Not logged in", run: false }]);
    // A failure that a problem tells already is not said twice.
    expect(seen({ reason: "2 are red", issues: [{ title: "Tests", detail: "2 are red" }] })).toEqual([["issue", false]]);
    expect(seen({ status: "blocked", reason: "Which colour?", issues: [{ title: "Tests", kind: "error" }, { title: "Pick one", choices: [{ label: "A" }] }] })).toEqual([["reason", true], ["issue", false], ["issue", true]]);
    // What it asks the person is the same list without the rest.
    const failed = snap({ status: "failed", reason: "Tests are red", issues: [{ title: "Tests", kind: "error" }, ask] });
    expect(asksOfTask(board([failed]), failed)).toEqual([{ from: "issue", index: 1, issue: ask }]);
  });

  it("shows a status as the board does: needs you, waiting, watching, or as it is", () => {
    const mine = new Map([["T1", 1]]);
    const watch = { status: "in_progress", lastMessage: "Watching: the gate" } as const;
    for (const status of ["blocked", "failed", "review"] as const) expect([shownAs(snap({ status }), mine), shownAs(snap({ status }))]).toEqual(["needs_you", status]);
    expect(shownAs(snap({ reasons: [{ kind: "waiting_for", tasks: ["T2"] }] }), mine)).toBe("waiting");
    expect(shownAs(snap({ reason: limitReason("Codex CLI", Date.parse("2026-01-15T12:00:00Z")) }), mine)).toBe("waiting");
    expect([shownAs(snap(watch), mine), shownAs(snap({ ...watch, lastMessage: "It works" }), mine), shownAs(snap({ status: "done" }), mine)]).toEqual(["watching", "in_progress", "done"]);
    expect([asksWhileWatching(snap({ ...watch, issues: [ask] })), asksWhileWatching(snap(watch)), asksWhileWatching(snap({ issues: [ask] }))]).toEqual([true, false, false]);
  });

  it("knows who reviews finished work", () => {
    expect([{}, { approveDone: true }, { fullAuto: true }, { fullAuthority: true }, { fullAuthority: true, review: false }].map((s) => managerReviews({ enabled: true, ...s }))).toEqual([false, true, true, true, false]);
    expect(managerReviews(undefined)).toBe(false);
  });

  it("closes a question that was answered in words, and keeps a permission until it is given", () => {
    const view = (issues: TaskIssue[], status: TaskSnapshot["status"], reason: string | null = null, answered: number[] | undefined = issues.map((_, i) => i)): PersonView => ({ tasks: [snap({ status, issues, reason, answered })], planned: new Map([["T1", "a"]]), chats: { a: { provider: "claude" } } });
    expect(needsPerson(view([ask], "in_progress")).size).toBe(0);
    expect(needsPerson(view([ask], "in_progress", null, [])).size).toBe(1);
    // It stopped again without saying the old question again: what it says now is what waits.
    expect(needsPerson(view([ask], "blocked", "And the font?")).get("T1")!.asks).toEqual([{ from: "reason", reason: "And the font?" }]);
    for (const issue of [npmCi, refused[0]!, fullAccess]) expect(needsPerson(view([issue], "in_progress")).get("T1")?.asks, issue.title).toHaveLength(1);
    // Of several, only the ones it was answered for; a problem that asks nothing stays on the task.
    const broken: TaskIssue = { title: "2 tests are red", kind: "error" };
    const mixed = view([ask, npmCi, broken, { ...ask, title: "Round or square?" }], "in_progress", null, [0, 1, 2]);
    expect(needsPerson(mixed).get("T1")!.asks.map((a) => a.from === "issue" && a.index)).toEqual([1, 3]);
    expect(problemsOfTask(mixed, mixed.tasks[0]!).map((p) => p.from === "issue" && p.index)).toEqual([1, 2, 3]);
  });

  it("finds what a chat asked in its words", () => {
    const text = "I fixed the gate.\n\n**Should I also rebase #43 on main?**\nThe rest is done.\n```\nwhat?\n```";
    expect(lastQuestion(text)).toBe("Should I also rebase #43 on main?");
    expect(lastQuestion("Done.\n```aitrack-report\n{\"fix\":\"why?\"")).toBe("Done.");
    expect(lastQuestion("Which one?\n```aitrack-report\n{\"summary\":\"a ``` b\",\"fix\":\"why?\"}\n```")).toBe("Which one?");
    expect(lastQuestion(null)).toBe("");
  });
});
