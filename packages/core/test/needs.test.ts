import { describe, expect, it } from "vitest";
import { asksOfTask, lastQuestion, limitReason, managerReviews, needsPerson, shownAs, WINDOW_ASKS, type PersonView, type TaskIssue, type TaskSnapshot } from "../src/index.ts";

// The desktop app's own rule, loaded by path: this package does not depend on it. Goes when the app uses needs.ts.
const uiFile = (f: string) => new URL(`../../ui/src/${f}`, import.meta.url).href;
const ui = (await import(/* @vite-ignore */ uiFile("waiting.ts"))) as { needsYou(model: unknown, t: unknown): Map<string, string> };
const uiModel = (await import(/* @vite-ignore */ uiFile("model.ts"))) as {
  problemsOf(model: unknown, s: TaskSnapshot, t: unknown): Array<{ kind: string; permission?: { kind: string }; steps?: unknown[]; choices?: unknown[]; issues?: Array<{ index: number }> }>;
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
