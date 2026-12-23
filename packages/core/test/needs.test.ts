import { describe, expect, it } from "vitest";
import { asksOfTask, lastQuestion, limitReason, managerReviews, needsPerson, shownAs, WINDOW_ASKS, type ManagerRights, type PersonView, type TaskIssue, type TaskSnapshot } from "../src/index.ts";

// The desktop app's own rule, loaded by path: this package does not depend on it. Goes when the app uses needs.ts.
const uiFile = (f: string) => new URL(`../../ui/src/${f}`, import.meta.url).href;
const ui = (await import(/* @vite-ignore */ uiFile("waiting.ts"))) as {
  needsYou(model: unknown, t: unknown): Map<string, string>;
  waitingForYou(model: unknown, log: unknown, settings: unknown, t: unknown, left: unknown): Array<{ task?: string; message?: string; problems: unknown[] }>;
};
const uiModel = (await import(/* @vite-ignore */ uiFile("model.ts"))) as {
  problemsOf(model: unknown, s: TaskSnapshot, t: unknown): Array<{ kind: string; title: string; permission?: { kind: string }; steps?: unknown[]; choices?: unknown[]; issues?: Array<{ index: number }> }>;
  shownStatus(s: TaskSnapshot, forYou: Map<string, string>): string;
  askedIn(text: string): string;
};
const uiApi = (await import(/* @vite-ignore */ uiFile("api.ts"))) as { managerReviews(s: unknown): boolean };
const t = (key: string) => key;

const snap = (extra: Partial<TaskSnapshot>) => ({ id: "T1", status: "blocked", agent: "a", reason: null, reasons: [], issues: [], lastMessage: null, ...extra }) as TaskSnapshot;

const STATUSES: Array<Partial<TaskSnapshot>> = [
  { status: "ready" },
  { status: "in_progress" },
  { status: "in_progress", lastMessage: "Watching: the PR #4 gate (until 14:05)." },
  { status: "review" },
  { status: "done" },
  ...["Which colour?", "Waiting for your reply.", "Stopped from the tracker.", "The run stopped when the app closed.", "Needs you: a sign-in", "sandbox: listen EPERM 127.0.0.1", limitReason("Codex", Date.parse("2026-01-15T12:00:00Z")), null].map((reason) => ({ status: "blocked" as const, reason })),
  { status: "blocked", reason: "Needs T2", reasons: [{ kind: "waiting_for", tasks: ["T2"] }] },
  ...["Not logged in. Please run codex login.", "No conversation found", "Tests are red", null].map((reason) => ({ status: "failed" as const, reason })),
];
const ask: TaskIssue = { title: "Red or orange?", kind: "needs-you", choices: [{ label: "Red", recommended: true }, { label: "Orange" }] };
const ISSUES: TaskIssue[][] = [
  [],
  [ask],
  [{ ...ask, state: "resolved" }],
  [{ title: "2 tests are red", kind: "error" }],
  [{ title: "Pick one", choices: [{ label: "A" }] }],
  [{ title: "A note", kind: "warning" }],
  [{ title: "npm ci is not allowed", kind: "needs-you", permission: { kind: "command", value: "npm ci" } }],
  [{ title: "The registry was out of reach", detail: "ENOTFOUND", kind: "error" }, ask],
  [{ title: "Permission denied: Bash git push origin main", kind: "needs-you" }, { title: "Permission denied: Bash ls /x", kind: "needs-you" }],
  [{ title: `${WINDOW_ASKS}Claude Code runs with full access (Bypass Permissions mode): go on?`, kind: "needs-you", choices: [{ label: "No, exit", reply: "⧉ answer 0" }] }],
];
const rights = { enabled: true, approveDone: false, fullAuto: false, fullAuthority: false };
const MANAGERS: Array<PersonView["manager"]> = [
  undefined,
  { settings: { ...rights, enabled: false }, log: [{ forYou: ["T1: yours"] }], left: [] },
  { settings: rights, log: [], left: [] },
  { settings: { ...rights, fullAuto: true }, log: [{ forYou: ["about nothing in particular", "T9: another"] }, { forYou: ["T1: Your choice."] }], left: [] },
  { settings: { ...rights, fullAuto: true, review: false }, log: [], left: [] },
  { settings: { ...rights, fullAuto: true, fullAuthority: true }, log: [], left: [] },
  { settings: { ...rights, fullAuto: true, fullAuthority: true }, log: [], left: [{ task: "T1", message: "Your choice." }] },
];
const PERSON = [undefined, { T1: { agent: "a", since: "x" } }, { T1: { agent: "b", since: "x" } }];

describe("what only the person can move on", () => {
  it("is the same as in the desktop app, whatever the task, the manager and the chat", () => {
    let seen = 0;
    let yours = 0;
    for (const status of STATUSES) {
      for (const issues of ISSUES) {
        const s = snap({ ...status, issues });
        const failed = s.status === "failed" && s.reason ? [{ task: "T1", agent: "a", state: "failed", provider: "claude", error: s.reason, workdir: "/w" }] : [];
        for (const runs of failed.length ? [[], failed] : [[]]) {
          for (const provider of ["claude", "codex"]) {
            const chats = { a: { provider } };
            const planned = new Map([["T1", "a"]]);
            for (const manager of MANAGERS) {
              for (const withPerson of PERSON) {
                const model = {
                  task: new Map([["T1", { id: "T1", title: "One", agent: "a" }]]),
                  snap: new Map([["T1", s]]),
                  runners: { runs, settings: { chats, ...(withPerson && { withPerson }) }, ...(manager && { manager }) },
                };
                const theirs = ui.needsYou(model, t);
                const view: PersonView = { tasks: [s], planned, runs, chats, withPerson, manager };
                const mine = needsPerson(view);
                const about = JSON.stringify({ s, provider, manager, withPerson, runs });
                expect([...mine.keys()], about).toEqual([...theirs.keys()]);
                expect(shownAs(s, mine), about).toBe(uiModel.shownStatus(s, theirs));
                if (mine.get("T1")?.why === "left") expect(mine.get("T1")!.message, about).toBe(theirs.get("T1"));
                seen += 1;
                yours += mine.size;
              }
            }
            // What it asks: the same problems, in the same order.
            const problems = uiModel
              .problemsOf({ task: new Map([["T1", { id: "T1", title: "One", agent: "a" }]]), runners: { runs, settings: { chats } } }, s, t)
              .filter((p) => p.permission || p.steps?.length || p.choices?.length || p.kind === "needs-you");
            expect(asksOfTask({ planned, runs, chats }, s).map((a) => [a.from === "issue" ? [a.index] : a.from === "steps" ? a.indexes : null, "permission" in a ? a.permission?.kind : undefined])).toEqual(
              problems.map((p) => [p.issues?.map((i) => i.index) ?? null, p.permission?.kind]),
            );
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(5000);
    expect(yours).toBeGreaterThan(1000);
    for (const m of MANAGERS) expect(managerReviews(m?.settings)).toBe(uiApi.managerReviews(m?.settings));
  });

  /** One project as the app shows it: several tasks, the manager, and what each task asks. */
  const board = (tasks: Array<Partial<TaskSnapshot> & { id: string }>, extra: Partial<PersonView> = {}): PersonView => ({
    tasks: tasks.map((x) => snap(x)),
    planned: new Map(tasks.map((x) => [x.id, "a"])),
    runs: [],
    chats: { a: { provider: "claude" } },
    ...extra,
  });
  const asModel = (v: PersonView) => ({
    task: new Map(v.tasks.map((s) => [s.id, { id: s.id, title: s.id, agent: v.planned.get(s.id) }])),
    snap: new Map(v.tasks.map((s) => [s.id, s])),
    runners: { runs: v.runs, settings: { chats: v.chats, ...(v.withPerson && { withPerson: v.withPerson }) }, ...(v.manager && { manager: v.manager }) },
  });
  /** Today's desktop code: the ids it marks, in its order. */
  const marked = (v: PersonView) => [...ui.needsYou(asModel(v), t).keys()];
  /** Today's desktop code: what the eye lists, with how many of a task's problems it shows there. */
  const listed = (v: PersonView) => ui.waitingForYou(asModel(v), v.manager!.log, v.manager!.settings, t, v.manager!.left).map((w) => [w.task ?? null, w.message ?? null, w.problems.length]);
  const manager = (settings: Partial<ManagerRights> = {}, log: string[][] = [], left: Array<{ task: string; message: string }> = []): PersonView["manager"] => ({
    settings: { ...rights, ...settings },
    log: log.map((forYou) => ({ forYou })),
    left,
  });

  const decision = { id: "D", status: "blocked", reason: "Red or orange?", issues: [ask] } as const;
  const permission = { id: "P", status: "blocked", reason: "npm ci is not allowed", issues: [ISSUES[6]![0]!] } as const;
  const signIn = { id: "S", status: "failed", reason: "Not logged in. Please run codex login.", issues: [] } as const;
  const review = { id: "R", status: "review", issues: [] } as const;
  const failed = { id: "F", status: "failed", reason: "Tests are red", issues: [{ title: "2 tests are red", kind: "error" }] } as const;
  const all = [decision, permission, signIn, review, failed] as unknown as Array<Partial<TaskSnapshot> & { id: string }>;
  const signInRun = [{ task: "S", state: "failed", provider: "codex", error: signIn.reason }];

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
    const v = board(all, { runs: signInRun, manager: manager({ fullAuto: true }, [["S: Sign in yourself.", "Buy the domain.", "X9: no such task", "Buy the domain."], ["D: Your colours.", "S: older words", "An older note"]], [{ task: "F", message: "Look at the tests." }, { task: "D", message: "even older" }]) });
    expect(marked(v)).toEqual(["S", "D", "F", "P"]);
    expect(listed(v)).toEqual([
      ["S", "Sign in yourself.", 1],
      ["D", "Your colours.", 1],
      ["F", "Look at the tests.", 0],
      ["P", null, 1],
      [null, "Buy the domain.", 0],
      [null, "X9: no such task", 0],
    ]);
  });

  it("leaves out what goes on by itself or is over, and a message about it", () => {
    const tasks = [
      { id: "W", status: "blocked", reason: "Needs T2", reasons: [{ kind: "waiting_for", tasks: ["T2"] }] },
      { id: "L", status: "blocked", reason: limitReason("Codex", Date.parse("2026-01-15T12:00:00Z")) },
      { id: "O", status: "done", issues: [ask] },
      { id: "G", status: "in_progress", lastMessage: "Watching: the gate" },
      { id: "Q", status: "in_progress", lastMessage: "Watching: the gate", issues: [ask] },
    ] as Array<Partial<TaskSnapshot> & { id: string }>;
    expect(marked(board(tasks))).toEqual(["Q"]);
    expect(marked(board(tasks, { manager: manager() }))).toEqual([]);
    expect(marked(board(tasks, { manager: manager({}, [["O: done already", "G: works", "Q: Your choice."]]) }))).toEqual(["Q"]);
  });

  it("marks Claude Code's full access warning, after the rest, but the eye does not list it", () => {
    const v = board([{ id: "B", issues: ISSUES[9]! }, permission as never], { manager: manager({ fullAuto: true }) });
    expect(marked(v)).toEqual(["P", "B"]);
    expect(listed(v)).toEqual([["P", null, 1]]);
    expect(marked({ ...v, manager: undefined })).toEqual(["B", "P"]);
  });

  it("gives a task the person talks about with its chat to them, whatever the manager may do", () => {
    const v = board([{ ...review }, { ...decision, agent: "b" }] as never, { withPerson: { R: { agent: "a" }, D: { agent: "a" } }, manager: manager({ fullAuthority: true }) });
    expect(marked(v)).toEqual(["R"]);
    expect(listed(v)).toEqual([["R", "withYou_review", 0]]);
  });

  /** Today's desktop code: a task's problems, each with its kind, the first problem it stands for, and its permission. */
  const problems = (s: Partial<TaskSnapshot>, runs: PersonView["runs"] = []) =>
    uiModel.problemsOf(asModel(board([{ id: "T1", ...s }], { runs })), snap(s), t).map((p) => [p.kind, p.title, p.permission?.kind ?? null]);

  it("knows every problem of a task, also those that are not the person's", () => {
    const run = (error: string, provider = "claude") => [{ task: "T1", state: "failed", provider, error }];
    expect(problems({ status: "failed", reason: "Not logged in", issues: [] }, run("Not logged in"))).toEqual([["needs-you", "issue_signIn", null]]);
    expect(problems({ status: "failed", reason: "No conversation found", issues: [] }, run("No conversation found"))).toEqual([["needs-you", "issue_sessionGone", null]]);
    expect(problems({ status: "failed", reason: "auto mode is not available", issues: [] }, run("auto mode is not available"))).toEqual([["warning", "issue_autoMode", null]]);
    expect(problems({ status: "failed", reason: "auto mode is not available", issues: [] }, run("auto mode is not available", "codex"))).toEqual([["error", "issue_runFailed", null]]);
    expect(problems({ status: "failed", reason: "Not logged in", issues: [] })).toEqual([["error", "issue_failed", null]]);
    // A failure that a problem tells already is not said twice.
    expect(problems({ status: "failed", reason: "2 are red", issues: [{ title: "Tests", detail: "2 are red" }] })).toEqual([["error", "Tests", null]]);
    expect(problems({ status: "blocked", reason: "Which colour?", issues: [{ title: "Tests", kind: "error" }, { title: "A note", kind: "warning" }] })).toEqual([
      ["needs-you", "issue_blocked", null],
      ["error", "Tests", null],
    ]);
  });

  it("closes a question that was answered in words, and keeps a permission until it is given", () => {
    const view = (issues: TaskIssue[], status: TaskSnapshot["status"], reason: string | null = null): PersonView => ({ tasks: [snap({ status, issues, reason })], planned: new Map([["T1", "a"]]), chats: { a: { provider: "claude" } }, answered: () => true });
    expect(needsPerson(view([ask], "in_progress")).size).toBe(0);
    expect(needsPerson({ ...view([ask], "in_progress"), answered: () => false }).size).toBe(1);
    // It stopped again without saying the old question again: what it says now is what waits.
    expect(needsPerson(view([ask], "blocked", "And the font?")).get("T1")!.asks).toEqual([{ from: "reason", reason: "And the font?" }]);
    for (const issue of [ISSUES[6]![0]!, ISSUES[8]![0]!, ISSUES[9]![0]!]) expect(needsPerson(view([issue], "in_progress")).get("T1")?.asks, issue.title).toHaveLength(1);
  });

  it("finds what a chat asked in its words", () => {
    const text = "I fixed the gate.\n\n**Should I also rebase #43 on main?**\nThe rest is done.\n```\nwhat?\n```";
    expect(lastQuestion(text)).toBe("Should I also rebase #43 on main?");
    expect(lastQuestion(text)).toBe(uiModel.askedIn(text));
    expect(lastQuestion("Done.\n```aitrack-report\n{\"fix\":\"why?\"")).toBe("Done.");
    expect(lastQuestion(null)).toBe("");
  });
});
