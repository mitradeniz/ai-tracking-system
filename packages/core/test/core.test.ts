import { describe, expect, it } from "vitest";
import {
  buildGraph,
  computeBoard,
  modelLabel,
  modelVersion,
  neededPermission,
  needsPerson,
  permissionGrant,
  parsePlan,
  parseProjectFile,
  parseReports,
  ProjectFileSchema,
  renderBootstrapPrompt,
  renderTaskPrompt,
  sameModel,
  reportToEvent,
  serializeBoard,
  serializeProject,
  type ProjectFile,
  type TrackEvent,
  asksStatus,
  handsToManager,
  onlyPersonGives,
  waitsForPerson,
  watchKind,
} from "../src/index.ts";

function project(overrides: Partial<ProjectFile> = {}): ProjectFile {
  return ProjectFileSchema.parse({
    format: "aitrack",
    version: 1,
    project: { id: "demo", name: "Demo" },
    agents: [
      { id: "a", name: "Agent A", bootstrapPrompts: ["ctx"] },
      { id: "b", name: "Agent B" },
    ],
    prompts: { ctx: { body: "Shared context." }, p1: { body: "Do step one." } },
    tasks: [
      { id: "T1", title: "One", agent: "a", prompts: ["p1"], estimateDays: 2 },
      { id: "T2", title: "Two", agent: "b", dependsOn: ["T1"], instructions: "Do two." },
      { id: "T3", title: "Three", agent: "b", instructions: "Do three." },
      { id: "T4", title: "Four", agent: "a", dependsOn: ["T2", "T3"], instructions: "Do four." },
    ],
    ...overrides,
  });
}

let seq = 0;
function ev(task: string, type: TrackEvent["type"], extra: Partial<TrackEvent> = {}): TrackEvent {
  seq += 1;
  return {
    id: `e${seq}`,
    ts: new Date(Date.UTC(2026, 0, 1, 0, 0, seq)).toISOString(),
    task,
    type,
    source: "ui",
    ...extra,
  };
}

describe("graph", () => {
  it("orders, layers and finds the critical chain", () => {
    const g = buildGraph(project().tasks);
    expect(g.cycle).toBeNull();
    expect(g.order.indexOf("T1")).toBeLessThan(g.order.indexOf("T2"));
    expect(g.layer.get("T4")).toBe(2);
    expect(g.chain.get("T1")).toBe(4); // 2 + 1 + 1
    expect([...g.critical]).toEqual(["T1", "T2", "T4"]);
  });

  it("reports cycles and unknown references", () => {
    const p = project();
    p.tasks[0]!.dependsOn = ["T4"];
    p.tasks[1]!.dependsOn.push("NOPE");
    const { issues } = parseProjectFile(serializeProject(p));
    const messages = issues.map((i) => i.message).join("\n");
    expect(messages).toContain("cycle");
    expect(messages).toContain('unknown task "NOPE"');
  });
});

describe("board", () => {
  it("marks tasks without pending dependencies as dispatchable when the chat is free", () => {
    const b = computeBoard(project(), []);
    expect(b.byId.get("T1")!.dispatchable).toBe(true);
    expect(b.byId.get("T3")!.dispatchable).toBe(true);
    expect(b.byId.get("T2")!.status).toBe("waiting");
    expect(b.byId.get("T2")!.reasons).toEqual([{ kind: "dependency", task: "T1", status: "waiting" }]);
  });

  it("explains that a chat is busy", () => {
    const b = computeBoard(project(), [ev("T3", "dispatched", { agent: "b" })]);
    const t1 = b.byId.get("T1")!;
    expect(t1.dispatchable).toBe(true);
    const done = computeBoard(project(), [
      ev("T3", "dispatched", { agent: "b" }),
      ev("T1", "dispatched", { agent: "a" }),
      ev("T1", "done", { agent: "a" }),
    ]);
    const t2 = done.byId.get("T2")!;
    expect(t2.status).toBe("ready");
    expect(t2.dispatchable).toBe(false);
    expect(t2.reasons).toEqual([{ kind: "agent_busy", agent: "b", tasks: ["T3"] }]);
  });

  it("lets another allowed chat take a task", () => {
    const p = project();
    p.tasks[2]!.alsoAgents = ["a"];
    const b = computeBoard(p, [ev("T2", "dispatched", { agent: "b" })]);
    // T2 is held by b although it is waiting: holding is about the chat, not readiness.
    expect(b.byId.get("T3")!.candidates).toEqual(["a"]);
  });

  it("follows the event lifecycle", () => {
    const events = [ev("T1", "dispatched", { agent: "a" }), ev("T1", "started"), ev("T1", "blocked", { reason: "No key" })];
    let b = computeBoard(project(), events);
    expect(b.byId.get("T1")!.status).toBe("blocked");
    expect(b.byId.get("T1")!.reasons).toEqual([{ kind: "blocked", reason: "No key" }]);
    expect(b.agents.find((a) => a.agent.id === "a")!.hasRoom).toBe(false);

    events.push(ev("T1", "done", { message: "Shipped", pr: "#1" }));
    b = computeBoard(project(), events);
    expect(b.byId.get("T1")!.status).toBe("done");
    expect(b.byId.get("T1")!.runtime.summary).toBe("Shipped");
    expect(b.byId.get("T2")!.dispatchable).toBe(true);

    events.push(ev("T1", "reopened"));
    b = computeBoard(project(), events);
    expect(b.byId.get("T1")!.status).toBe("ready");
    expect(b.byId.get("T2")!.status).toBe("waiting");
  });

  it("holds done tasks for approval when required", () => {
    const p = project({ settings: { requireApproval: true, inboxDir: ".aitrack/inbox" } });
    let b = computeBoard(p, [ev("T1", "done")]);
    expect(b.byId.get("T1")!.status).toBe("review");
    expect(b.byId.get("T2")!.status).toBe("waiting");
    b = computeBoard(p, [ev("T1", "done"), ev("T1", "approved")]);
    expect(b.byId.get("T1")!.status).toBe("done");
  });

  it("does not offer failed tasks as dispatchable but explains why", () => {
    const b = computeBoard(project(), [ev("T1", "failed", { reason: "Tests fail" })]);
    expect(b.byId.get("T1")!.status).toBe("failed");
    expect(b.byId.get("T1")!.reasons[0]).toEqual({ kind: "failed", reason: "Tests fail" });
  });

  it("sorts a chat's dispatchable tasks by urgency", () => {
    const b = computeBoard(project(), []);
    expect(b.agents.find((a) => a.agent.id === "b")!.dispatchable).toEqual(["T3"]);
    expect(b.counts.ready).toBe(2);
    expect(b.counts.waiting).toBe(2);
  });

  it("parks a task the chat stopped until another task is done, and gives it back to the same chat first", () => {
    const p = project();
    // T3 (chat b) waits for T1, which chat a is doing.
    const parked = [ev("T1", "dispatched", { agent: "a" }), ev("T3", "dispatched", { agent: "b" }), ev("T3", "blocked", { reason: "Needs T1 merged", waitingFor: ["T1", "T3", "NOPE"] })];
    let b = computeBoard(p, parked);
    const t3 = b.byId.get("T3")!;
    expect(t3.status).toBe("blocked");
    expect(t3.reasons).toEqual([{ kind: "waiting_for", tasks: ["T1"] }]);
    // The chat is free for other work meanwhile.
    expect(b.agents.find((x) => x.agent.id === "b")!.holding).toEqual([]);
    expect(b.agents.find((x) => x.agent.id === "b")!.hasRoom).toBe(true);

    // T1 done: T3 is ready again, only for chat b, and comes before b's other work.
    const resumed = [...parked, ev("T1", "done", { message: "Merged" })];
    b = computeBoard(p, resumed);
    const back = b.byId.get("T3")!;
    expect(back).toMatchObject({ status: "ready", dispatchable: true, candidates: ["b"], resumes: ["T1"] });
    expect(b.agents.find((x) => x.agent.id === "b")!.dispatchable[0]).toBe("T3");
    expect(computeBoard(p, [...resumed, ev("T3", "dispatched", { agent: "b" })]).byId.get("T3")!.resumes).toBeUndefined();

    // Waiting for a task that was already done when the chat stopped: that needs the person.
    const stale = [ev("T1", "done"), ev("T3", "dispatched", { agent: "b" }), ev("T3", "blocked", { reason: "T1 is not merged", waitingFor: ["T1"] })];
    expect(computeBoard(p, stale).byId.get("T3")!.reasons).toEqual([{ kind: "blocked", reason: "T1 is not merged" }]);

    // A later report without a wait ends it.
    const answered = [...parked, ev("T3", "started")];
    expect(computeBoard(p, answered).byId.get("T3")!.status).toBe("in_progress");
    // So does progress: a chat that reports progress after it waited works on it again.
    const going = computeBoard(p, [...stale, ev("T3", "progress", { message: "Watching: the gate" })]).byId.get("T3")!;
    expect(going).toMatchObject({ status: "in_progress" });
    expect(going.reasons).toEqual([]);
  });

  it("marks waits that go round, through other waits and the plan", () => {
    const p = project();
    // T3 waits for T4, and T4 depends on T3 in the plan: neither goes on by itself.
    const events = [ev("T1", "done"), ev("T3", "dispatched", { agent: "b" }), ev("T3", "blocked", { reason: "Needs T4", waitingFor: ["T4"] })];
    const b = computeBoard(p, events);
    expect(b.byId.get("T3")!.reasons).toContainEqual({ kind: "wait_cycle", cycle: ["T3", "T4", "T3"] });
    // Two parked tasks waiting for each other.
    const both = computeBoard(p, [...events, ev("T2", "dispatched", { agent: "b" }), ev("T2", "blocked", { reason: "Needs T3", waitingFor: ["T3"] }), ev("T3", "blocked", { reason: "Needs T2", waitingFor: ["T2"] })]);
    expect(both.byId.get("T2")!.reasons).toContainEqual({ kind: "wait_cycle", cycle: ["T2", "T3", "T2"] });
    // A wait that does not go round is only a wait.
    const plain = computeBoard(p, [ev("T1", "dispatched", { agent: "a" }), ev("T3", "dispatched", { agent: "b" }), ev("T3", "blocked", { reason: "Needs T1", waitingFor: ["T1"] })]);
    expect(plain.byId.get("T3")!.reasons.map((r) => r.kind)).toEqual(["waiting_for"]);
  });

  it("lets a chat do the task its parked task waits for, then gives the parked one back", () => {
    const p = project();
    // T3 (chat b) waits for T2, which is chat b's own work: without freeing the chat neither would move.
    const events = [ev("T1", "done"), ev("T3", "dispatched", { agent: "b" }), ev("T3", "blocked", { reason: "Needs T2", waitingFor: ["T2"] })];
    let b = computeBoard(p, events);
    expect(b.byId.get("T2")).toMatchObject({ status: "ready", dispatchable: true, candidates: ["b"] });
    expect(b.agents.find((x) => x.agent.id === "b")!.dispatchable).toEqual(["T2"]);
    expect(b.counts.waiting).toBeGreaterThanOrEqual(1);

    // While b works on T2, T3 stays parked and b holds only T2.
    b = computeBoard(p, [...events, ev("T2", "dispatched", { agent: "b" })]);
    expect(b.agents.find((x) => x.agent.id === "b")!.holding).toEqual(["T2"]);

    // T2 done: T3 goes back to b, first.
    b = computeBoard(p, [...events, ev("T2", "dispatched", { agent: "b" }), ev("T2", "done")]);
    expect(b.byId.get("T3")).toMatchObject({ status: "ready", resumes: ["T2"], candidates: ["b"] });
    expect(b.agents.find((x) => x.agent.id === "b")!.dispatchable[0]).toBe("T3");
  });
});

describe("a task on another computer", () => {
  const X = "d_x";
  const Y = "d_y";
  const statuses = (events: TrackEvent[], approval = false) => {
    const board = computeBoard(project({ settings: { requireApproval: approval } } as never), events);
    return Object.fromEntries(["T1", "T3"].map((id) => [id, [board.byId.get(id)!.status, board.byId.get(id)!.runtime.computer]]));
  };

  it("goes by the events of the computer that began it, and by no other's", () => {
    const began = [ev("T1", "dispatched", { origin: X, source: "runner", agent: "a" }), ev("T1", "started", { origin: X, source: "runner" })];
    expect(statuses(began)).toEqual({ T1: ["in_progress", X], T3: ["ready", undefined] });
    for (const type of ["blocked", "failed", "done", "review", "dispatched", "started", "progress", "approved", "reopened"] as const) {
      for (const origin of [undefined, Y]) expect(statuses([...began, ev("T1", type, { origin, source: "runner" })]).T1, `${type} from ${origin}`).toEqual(["in_progress", X]);
    }
    const board = computeBoard(project(), [...began, ev("T1", "failed", { source: "runner", reason: "not mine" })]);
    expect(board.byId.get("T1")!.runtime.history).toHaveLength(2);
    expect(statuses([...began, ev("T1", "done", { origin: X, source: "runner" })]).T1).toEqual(["done", X]);
  });

  it("comes to the same board on each of them", () => {
    const events = [
      ev("T1", "dispatched", { origin: X, source: "runner" }), ev("T1", "dispatched", { origin: Y, source: "runner" }), ev("T1", "failed", { origin: Y, source: "runner" }),
      ev("T1", "done", { origin: X, source: "runner" }), ev("T3", "started", { origin: Y, source: "runner" }), ev("T3", "reopened", { origin: X }), ev("T3", "started", { origin: X, source: "runner" }),
    ];
    const seenBy = (me: string) => events.map(({ origin, ...e }) => ({ ...e, ...(origin !== me && { origin }) }));
    const named = (me: string) => Object.values(statuses(seenBy(me))).map(([status, c]) => [status, c ?? me]);
    expect(named(X)).toEqual([["done", X], ["in_progress", X]]);
    expect(named(Y)).toEqual(named(X));
  });

  it("is let go or approved from any of them, by the person", () => {
    const began = ev("T1", "started", { origin: X, source: "runner" });
    expect(statuses([began, ev("T1", "reopened")]).T1).toEqual(["ready", undefined]);
    expect(statuses([began, ev("T1", "reopened"), ev("T1", "started", { source: "runner" }), ev("T1", "done", { origin: X, source: "runner" })]).T1).toEqual(["in_progress", undefined]);
    const review = [began, ev("T1", "done", { origin: X, source: "runner" })];
    expect(statuses(review, true).T1).toEqual(["review", X]);
    expect(statuses([...review, ev("T1", "approved", { source: "manager" })], true).T1).toEqual(["review", X]);
    expect(statuses([...review, ev("T1", "approved")], true).T1).toEqual(["done", X]);
    // Given up there, it may be begun anywhere.
    expect(statuses([began, ev("T1", "failed", { origin: X, source: "runner" }), ev("T1", "started", { source: "runner" })]).T1).toEqual(["in_progress", undefined]);
  });

  it("is sent to nobody here, keeps its chat busy, and says where the chat is", () => {
    const board = computeBoard(project(), [ev("T3", "blocked", { origin: X, source: "runner", agent: "b", waitingFor: ["T1"] }), ev("T1", "done", { source: "runner", agent: "a" })]);
    const t3 = board.byId.get("T3")!;
    expect([t3.status, t3.dispatchable, t3.candidates, t3.resumes]).toEqual(["ready", false, [], ["T1"]]);
    expect(board.agents.map((a) => [a.agent.id, a.computer])).toEqual([["a", undefined], ["b", X]]);
    const busy = computeBoard(project(), [ev("T3", "started", { origin: X, source: "runner", agent: "b" }), ev("T1", "done", { source: "runner", agent: "a" })]);
    expect([busy.agents[1]!.holding, busy.agents[1]!.hasRoom, busy.byId.get("T2")!.dispatchable]).toEqual([["T3"], false, false]);
    const [snap] = serializeBoard(busy).tasks.filter((t) => t.id === "T3");
    expect(snap).toMatchObject({ computer: X, elsewhere: true });
    expect(serializeBoard(busy).tasks.find((t) => t.id === "T1")).not.toHaveProperty("computer");
  });

  it("asks nothing of the person here, but for one that was given up", () => {
    const needs = (type: TrackEvent["type"]) => {
      const { tasks } = serializeBoard(computeBoard(project({ settings: { requireApproval: true } } as never), [ev("T1", type, { origin: X, source: "runner", agent: "a" })]));
      return [...needsPerson({ tasks, planned: new Map([["T1", "a"]]), runs: [], chats: {} }).values()].map((n) => [n.task, n.why]);
    };
    expect([needs("blocked"), needs("done"), needs("failed")]).toEqual([[], [], [["T1", "waits"]]]);
  });
});

describe("prompts", () => {
  it("renders task prompts with reporting instructions", () => {
    const text = renderTaskPrompt(project(), "T1", { serverUrl: "http://127.0.0.1:4317/", reportCommand: "'/data/tell' report" });
    expect(text).toContain("TASK T1 — One");
    expect(text).toContain("Chat: Agent A (a)");
    expect(text).toContain("Do step one.");
    expect(text).toContain(`\n'/data/tell' report '{"project":`);
    expect(renderTaskPrompt(project(), "T1", { serverUrl: "http://x" })).toContain(`\naitrack-report report '{"project":`);
    expect(text).toContain('"task":"T1"');
    expect(text).toContain(".aitrack/inbox/T1-<status>-<unix-ms>.json");
    expect(text).not.toMatch(/\{\{/);
  });

  it("renders bootstrap prompts", () => {
    expect(renderBootstrapPrompt(project(), "a")).toBe("Shared context.\n");
  });

  it("supports custom templates", () => {
    const p = project({ templates: { dispatch: "{{task.id}} for {{agent.name}}\n{{prompts}}\n{{report}}", report: "R {{task.id}}" } });
    expect(renderTaskPrompt(p, "T1", { serverUrl: "http://x" })).toBe("T1 for Agent A\nDo step one.\nR T1\n");
  });
});

describe("reports", () => {
  it("parses fenced report blocks and plain JSON", () => {
    const text = 'Done.\n```aitrack-report\n{"task":"T1","status":"done","summary":"ok"}\n```\n';
    expect(parseReports(text).reports).toEqual([{ task: "T1", status: "done", summary: "ok" }]);
    expect(parseReports('[{"task":"T1","status":"started"},{"task":"T2","status":"x"}]').errors).toHaveLength(1);
  });

  it("keeps the problems of the latest report until the task is sent again, done or reopened", () => {
    const issue = { title: "Secret missing", kind: "needs-you" as const, fix: "Ask for the key." };
    const parsed = parseReports('```aitrack-report\n{"task":"T1","status":"blocked","reason":"no key","issues":[{"title":"Secret missing","kind":"needs-you","fix":"Ask for the key."}]}\n```');
    expect(parsed.reports[0]!.issues).toEqual([issue]);
    const p = project();
    const withIssue = [ev("T1", "dispatched", { agent: "a" }), ev("T1", "blocked", { reason: "no key", issues: [issue] }), ev("T1", "started")];
    expect(computeBoard(p, withIssue).byId.get("T1")!.runtime.issues).toEqual([issue]);
    expect(computeBoard(p, [...withIssue, ev("T1", "done")]).byId.get("T1")!.runtime.issues).toEqual([]);
    const doneWithGap = [...withIssue, ev("T1", "done", { issues: [{ title: "Tests skipped", kind: "missing" }] })];
    expect(computeBoard(p, doneWithGap).byId.get("T1")!.runtime.issues).toEqual([{ title: "Tests skipped", kind: "missing" }]);
  });

  it("reads reports the way chats write them: nulls, unknown kinds, no fence", () => {
    const loose = '```aitrack-report\n{"task":"T1","status":"Blocked","pr":null,"verify":null,"issues":[{"title":"No folder","kind":"blocker","fix":null}]}\n```';
    expect(parseReports(loose).reports).toEqual([{ task: "T1", status: "blocked", issues: [{ title: "No folder" }] }]);
    const bare = 'Done, see below.\n```json\n{"task":"T1","status":"done","summary":"a {brace} in a \\"string\\""}\n```\nThanks.';
    expect(parseReports(bare).reports).toEqual([{ task: "T1", status: "done", summary: 'a {brace} in a "string"' }]);
    const inline = 'Summary first. {"task":"T1","status":"review","summary":"ok"} and {"other":1}';
    expect(parseReports(inline).reports).toEqual([{ task: "T1", status: "review", summary: "ok" }]);
    expect(parseReports("Not a report at all.").reports).toEqual([]);
  });

  it("reads a report whose pr is a list, whose problems say their title another way, and whose waitingFor is a sentence", () => {
    const prs = '```aitrack-report\n{"task":"T1","status":"done","summary":"merged","pr":["https://x/pull/1066","https://x/pull/1068",""]}\n```';
    expect(parseReports(prs).reports).toEqual([{ task: "T1", status: "done", summary: "merged", pr: "https://x/pull/1066 https://x/pull/1068" }]);
    const issues =
      '```aitrack-report\n{"task":"T1","status":"progress","issues":[{"kind":"warning","message":"Translations need a native check."},{"type":"needs-you","text":"#79 needs a merge approval.\\nThe one given was for #71 only.","fix":"Ask the person."},"Just a line",{"kind":"bug","text":"5 iOS tests red"}]}\n```';
    expect(parseReports(issues).reports[0]!.issues).toEqual([
      { title: "Translations need a native check.", kind: "warning" },
      { title: "#79 needs a merge approval.", detail: "#79 needs a merge approval.\nThe one given was for #71 only.", kind: "needs-you", fix: "Ask the person." },
      { title: "Just a line" },
      { title: "5 iOS tests red" },
    ]);
    // A sentence in waitingFor is not a task: it is the reason, unless there is one; task ids stay.
    const waits = '```aitrack-report\n{"task":"T1","status":"blocked","waitingFor":"Kişinin Coolify\u0027daki AI değerlerini kontrol etmesi"}\n```';
    expect(parseReports(waits).reports).toEqual([{ task: "T1", status: "blocked", reason: "Kişinin Coolify'daki AI değerlerini kontrol etmesi" }]);
    const both = '```aitrack-report\n{"task":"T1","status":"blocked","reason":"T2 first","waitingFor":["T2","the person to look at it"]}\n```';
    expect(parseReports(both).reports).toEqual([{ task: "T1", status: "blocked", reason: "T2 first", waitingFor: ["T2"] }]);
  });

  it("reads reports written as key: value lines, other names for a status, and reports that name no task", () => {
    const yaml = [
      "Bitti.",
      "",
      "```aitrack-report",
      "project: demo",
      "task: T1",
      "agent: a",
      "status: done",
      'summary: "Uygulama PR #743 ile birleştirildi (1cace174).',
      'Gerçek iPhone testi kişide."',
      "pr: https://example.test/pr/743",
      "verify: npm test",
      "waitingFor: T2, T3",
      "issues:",
      "  - title: Not read in this form",
      "```",
    ].join("\n");
    expect(parseReports(yaml).reports).toEqual([
      {
        project: "demo",
        task: "T1",
        agent: "a",
        status: "done",
        summary: "Uygulama PR #743 ile birleştirildi (1cace174).\nGerçek iPhone testi kişide.",
        pr: "https://example.test/pr/743",
        verify: "npm test",
        waitingFor: ["T2", "T3"],
      },
    ]);
    const plain = "```aitrack-report\ntask: T1\nstatus: done\ntitle: Hazır\nsummary: Liste ve webhook yazıldı. Note: push yok\nreason: null\n```";
    expect(parseReports(plain).reports).toEqual([{ task: "T1", status: "done", summary: "Liste ve webhook yazıldı. Note: push yok" }]);
    // Other names chats use for a status.
    const review = '```aitrack-report\n{"task":"T1","status":"in review","summary":"PR is open, ci is green"}\n```';
    expect(parseReports(review).reports[0]!.status).toBe("review");
    expect(parseReports('{"task":"T1","status":"Completed"}').reports[0]!.status).toBe("done");
    expect(parseReports('{"task":"T1","status":"in_progress"}').reports[0]!.status).toBe("progress");
    // A report that names no task belongs to the run's task, when it is given.
    const unnamed = '```aitrack-report\n{\n  "status": "done",\n  "summary": "Trend API yazıldı"\n}\n```';
    expect(parseReports(unnamed).reports).toEqual([]);
    expect(parseReports(unnamed, { task: "T1" }).reports).toEqual([{ task: "T1", status: "done", summary: "Trend API yazıldı" }]);
    expect(parseReports('```aitrack-report\n{"task":"T9","status":"done"}\n```', { task: "T1" }).reports[0]!.task).toBe("T9");
    expect(parseReports("```aitrack-report\nJust text, no fields.\n```").reports).toEqual([]);
  });

  it("reads what a chat checked, one sentence each", () => {
    const r = parseReports('{"task":"T1","status":"done","facts":["  pgvector 0.8   is enabled ","",3,"pgvector 0.8 is enabled"]}').reports[0]!;
    expect(r.facts).toEqual(["pgvector 0.8 is enabled"]);
    expect(parseReports('{"task":"T1","status":"done","facts":"node 24 is installed"}').reports[0]!.facts).toEqual(["node 24 is installed"]);
    expect(parseReports('{"task":"T1","status":"done","facts":[]}').reports[0]!.facts).toBeUndefined();
  });

  it("reads the permission a sandbox kept out from a problem the chat did not mark", () => {
    const net = { title: "Registry erişimi başarısız", detail: "Npm metadata isteği ENOTFOUND verdi." };
    expect(neededPermission(net, "codex")).toEqual({ kind: "network", inferred: true });
    expect(neededPermission({ title: "Localhost bağlantısı engelli", detail: "127.0.0.1 üzerinde dinleme EPERM ile reddedildi." }, "codex")).toEqual({ kind: "network", inferred: true });
    expect(neededPermission({ title: "Chromium could not start", detail: "browserType.launch: Operation not permitted" }, "deepseek")).toEqual({ kind: "command", inferred: true });
    expect(neededPermission({ title: "Chromium açılamıyor", detail: "macOS Mach bootstrap kaydı Permission denied (1100) ile reddedildi ve süreç SIGTRAP ile kapandı." }, "codex")).toEqual({
      kind: "command",
      inferred: true,
    });
    expect(neededPermission({ title: "Cannot write", detail: "/Users/me/shared/out is outside the sandbox: Operation not permitted" }, "codex")).toEqual({
      kind: "folder",
      value: "/Users/me/shared/out",
      inferred: true,
    });
    // The work itself, or a CLI without a sandbox of its own: nothing to grant.
    expect(neededPermission({ title: "Tests fail", detail: "2 of 40 failed" }, "codex")).toBeUndefined();
    expect(neededPermission({ title: "DB", detail: "permission denied for table users" }, "codex")).toBeUndefined();
    expect(neededPermission(net, "claude")).toBeUndefined();
    expect(neededPermission(net, undefined)).toBeUndefined();
    // What the chat named comes first.
    expect(neededPermission({ ...net, permission: { kind: "command", value: "npm ci" } }, "claude")).toEqual({ kind: "command", value: "npm ci" });
    // Network is on and the sandbox still stops it: only full access is left.
    expect(permissionGrant({ provider: "codex", access: "edit", network: true }, { kind: "network" })).toMatchObject({ how: "full", patch: { access: "full" } });
    expect(permissionGrant({ provider: "codex", access: "edit", network: false }, { kind: "network" })).toMatchObject({ how: "network", patch: { network: true } });
    // Copilot and Gemini take other folders too.
    expect(permissionGrant({ provider: "gemini", access: "edit" }, { kind: "folder", value: "/Users/me/docs" })).toEqual({ how: "folder", patch: { extraDirs: "/Users/me/docs" }, shown: "/Users/me/docs" });
  });

  it("gives computer use by opening Claude Code in a Terminal window, never by full access", () => {
    const cu = { title: "Computer use is not available", detail: "The computer-use tools are not in this session (claude -p)." };
    // Read from the problem whatever the CLI, since more access would not bring it.
    expect(neededPermission(cu, "claude")).toEqual({ kind: "computer-use", inferred: true });
    expect(neededPermission({ title: "Ekranı göremiyorum", detail: "Bilgisayar kullanımı bu oturumda yok." }, "codex")).toEqual({ kind: "computer-use", inferred: true });
    const need = { kind: "computer-use" as const };
    expect(permissionGrant({ provider: "claude", access: "edit" }, need)).toEqual({ how: "terminal", patch: { terminal: true }, shown: "computer use (runs open in a Terminal window)" });
    expect(permissionGrant({ provider: "claude", access: "full" }, need).how).toBe("terminal");
    expect(permissionGrant({ provider: "claude", access: "edit", terminal: true }, need).how).toBe("none");
    expect(permissionGrant({ provider: "codex", access: "edit" }, need)).toMatchObject({ how: "elsewhere", patch: {} });
    // The Chrome extension is not computer use: nothing to turn on.
    expect(permissionGrant({ provider: "claude", access: "full" }, { kind: "computer-use", value: "Claude in Chrome" })).toMatchObject({ how: "browser", patch: {} });
    expect(neededPermission({ title: "Chrome uzantısı bağlı değil", detail: "computer use tarayıcıyı yalnız okur" }, "claude")).toBeUndefined();
    expect(parseReports('{"task":"T3","status":"blocked","issues":[{"title":"needs the screen","permission":{"kind":"computer-use"}}]}').reports[0]!.issues![0]!.permission).toEqual({ kind: "computer-use" });
  });

  it("reads the tasks a chat waits for, given as a list or one id", () => {
    const asks = parseReports(
      '{"task":"T3","status":"blocked","issues":[{"title":"npm ci needs the network","kind":"needs-you","permission":{"kind":"network","value":"  npm   ci "}},{"title":"x","permission":"folder"},{"title":"y","permission":{"kind":"root"}}]}',
    ).reports[0]!;
    expect(asks.issues!.map((i) => i.permission)).toEqual([{ kind: "network", value: "npm ci" }, { kind: "folder" }, undefined]);
    const one = parseReports('{"task":"T3","status":"blocked","reason":"needs T1","waitingFor":"T1"}').reports[0]!;
    expect(one.waitingFor).toEqual(["T1"]);
    expect(reportToEvent(one, "paste").waitingFor).toEqual(["T1"]);
    const list = parseReports('{"task":"T3","status":"blocked","waitingFor":["T1"," T2 ","T1",3,null]}').reports[0]!;
    expect(list.waitingFor).toEqual(["T1", "T2"]);
    const done = parseReports('{"task":"T3","status":"done","waitingFor":["T1"]}').reports[0]!;
    expect(reportToEvent(done, "paste").waitingFor).toBeUndefined();
  });

  it("keeps the options a chat offers for a decision, and drops broken ones", () => {
    const text =
      '```aitrack-report\n{"task":"T1","status":"blocked","reason":"Which repository?","issues":[{"title":"Where does the code go?","kind":"needs-you","choices":[{"label":"Separate repo","reply":"I move the commits there.","recommended":true},{"label":"Same repo","reply":null},null,{"label":""},"x"]}]}\n```';
    const issue = parseReports(text).reports[0]!.issues![0]!;
    expect(issue.choices).toEqual([{ label: "Separate repo", reply: "I move the commits there.", recommended: true }, { label: "Same repo" }]);
    const none = parseReports('{"task":"T1","status":"blocked","issues":[{"title":"Q","choices":[]}]}').reports[0]!.issues![0]!;
    expect(none.choices).toBeUndefined();
  });

  it("closes problems with a note that keeps the chat's last message", () => {
    const p = project();
    const issues = [{ title: "A" }, { title: "B", kind: "warning" as const }];
    const events = [
      ev("T1", "dispatched", { agent: "a" }),
      ev("T1", "blocked", { reason: "Waiting for your reply.", message: "What now?", issues }),
      ev("T1", "note", { message: "Problem resolved: A", issues: [{ title: "A", state: "resolved" }, issues[1]!] }),
    ];
    const r = computeBoard(p, events).byId.get("T1")!.runtime;
    expect(r.issues.map((i) => i.state)).toEqual(["resolved", undefined]);
    expect(r.lastMessage).toBe("What now?");
    expect(r.status).toBe("blocked");
  });

  it("asks for problems in the project's language", () => {
    const tr = renderTaskPrompt(project({ settings: { requireApproval: false, inboxDir: ".aitrack/inbox", language: "tr" } }), "T1", { serverUrl: "http://x" });
    expect(tr).toContain('"issues":[{"title"');
    expect(tr).toContain("in Turkish");
  });

  it("turns work left for later into proposed tasks, once each, and follows what the person did with them", () => {
    const report = parseReports(
      '{"task":"T1","status":"done","followUps":[{"title":"Replace placeholders","detail":"Images in web/img","after":"T3","agent":null},{"title":""},{"title":"Add CI checks"}]}',
    ).reports[0]!;
    expect(report.followUps).toEqual([{ title: "Replace placeholders", detail: "Images in web/img", after: ["T3"] }, { title: "Add CI checks" }]);
    const p = project();
    const first = { ...reportToEvent(report, "paste", new Date("2025-12-31T00:00:00Z")), id: "r1", agent: "a" };
    // The same work reported again later is not proposed twice.
    const again = { ...reportToEvent({ task: "T1", status: "done", followUps: [{ title: "add ci checks" }] }, "paste", new Date("2025-12-31T01:00:00Z")), id: "r2" };
    let board = computeBoard(p, [first, again]);
    expect(board.proposals.map((x) => [x.id, x.title, x.from, x.by, x.after, x.state])).toEqual([
      ["r1:0", "Replace placeholders", "T1", "a", ["T3"], "open"],
      ["r1:1", "Add CI checks", "T1", "a", [], "open"],
    ]);
    const update = ev("T1", "note", { proposals: [{ id: "r1:0", state: "added", task: "T1-F1" }, { id: "r1:1", state: "ignored" }] });
    board = computeBoard(p, [first, again, update]);
    expect(board.proposals.map((x) => [x.state, x.task])).toEqual([
      ["added", "T1-F1"],
      ["ignored", undefined],
    ]);
  });

  it("reads the plan a CLI writes to fold proposed tasks in", () => {
    const text = 'Here it is.\n```json\n{"tasks":[{"title":"CI","agent":"b","dependsOn":["T1"],"instructions":null,"covers":{"proposals":["r1:1"]}}],"links":[{"task":"T2","proposals":["r1:0"]}],"ignore":[],"summary":"ok"}\n```';
    const plan = parsePlan(text);
    expect(plan.tasks[0]).toEqual({ title: "CI", agent: "b", dependsOn: ["T1"], covers: { proposals: ["r1:1"] } });
    expect(plan.links).toEqual([{ task: "T2", proposals: ["r1:0"] }]);
    expect(plan.summary).toBe("ok");
    expect(parsePlan('{"links":[{"task":"T2","proposals":["x"]}]}').tasks).toEqual([]);
    expect(() => parsePlan("no plan here")).toThrow();
    expect(() => parsePlan('{"tasks":[{"agent":"b"}]}')).toThrow();
  });

  it("turns reports into events", () => {
    const e = reportToEvent({ task: "T1", status: "blocked", reason: "why" }, "http", new Date("2026-01-01T00:00:00Z"));
    expect(e).toMatchObject({ task: "T1", type: "blocked", reason: "why", source: "http", ts: "2026-01-01T00:00:00.000Z" });
  });
});

describe("file io", () => {
  it("round-trips with a state snapshot", () => {
    const events = [ev("T1", "done")];
    const text = serializeProject(project(), { events, now: new Date("2026-02-01T00:00:00Z") });
    const parsed = parseProjectFile(text);
    expect(parsed.issues.filter((i) => i.level === "error")).toEqual([]);
    expect(parsed.project!.state!.events).toHaveLength(1);
    expect(text.startsWith('{\n  "$schema"')).toBe(true);
  });

  it("rejects files that are not aitrack projects", () => {
    expect(parseProjectFile("{}").project).toBeNull();
    expect(parseProjectFile("nope").issues[0]!.message).toMatch(/Not valid JSON/);
  });
});

describe("what a chat says about the person", () => {
  it("tells waiting for the person from watching something else", () => {
    for (const text of [
      "Watching: kişinin KT3 sonucunu bekliyorum. Kişi ne gerektiğini sordu.",
      "Ortam açık. Burada senden hâlâ yalnızca Firefox'ta gerçek Meta girişiyle yapılacak test lazım; başka bir şey gerekmiyor.",
      "F4 hazır. Artık senin gerçek Meta girişiyle denemeni bekliyorum; Meta girişini ben denemedim.",
      "Şu an bir şey yapmanız gerekmiyor. Sizden yalnız bir karar bekliyorum, o da acil değil: hangi roller görsün?",
      "Site hazır. Canlıya çıkmadan önce sizin onaylarınız ve sürüm adımları kaldı.",
      "Main 7 commit önde. Birleştirme kuralı için karar bekleniyor.",
      "Waiting for your approval before merging.",
    ]) {
      expect(waitsForPerson(text), text).toBe(true);
    }
    for (const text of [
      "Watching: koşu 4894. Kişinin kararı: hook kurulumu kuyrukta beklesin, bitince haber verilsin.",
      "Şu an senden bir şey gerekmiyor. Sana bir kez ihtiyacım olacak, o da 4. adımdaki parola.",
      "Codex'in 7 görseli bitirmesini bekliyorum; klasörü izleyen bir arka plan işi çalışıyor.",
      "PR #80'in 'ci' koşusunu bekliyorum; yeşil olunca sahibin onayıyla birleşecek.",
      "Kişinin kararıyla LinkedIn şirket sayfası onayına kadar bekliyor.",
      "I keep watching CI in the background.",
      "",
    ]) {
      expect(waitsForPerson(text), text).toBe(false);
    }
  });

  it("hears the person hand the conversation back to the manager", () => {
    for (const text of ["Tamam, kendini done yap ve yöneticiye raporla.", "yöneticiyle devam et", "Bunu yöneticiye bırak", "Report to the manager.", "continue with the manager"]) {
      expect(handsToManager(text), text).toBe(true);
    }
    for (const text of ["yönetici ne dedi?", "yöneticinin notuna bak", "done yap"]) expect(handsToManager(text), text).toBe(false);
  });

  it("knows a question about what only the person gives: a permission, an account, a sign-in, a secret", () => {
    for (const text of [
      "May I have full access?",
      "Do you give me permission to delete the branch?",
      "Do you trust the files in this folder?",
      "Please log in to the store",
      "Is the login ready?",
      "Which Google account?",
      "What is the API key?",
      "Send me the verification code",
      "GİRİŞ YAPMAN GEREKİYOR",
      "Oturumu açar mısın?",
      "Hesabın var mı?",
      "Hangi hesapla yayımlayayım?",
      "Hangi hesaptan gönderelim?",
      "Hesapların hangisi kullanılacak?",
      "GitHub hesabını bağlar mısın?",
      "Girişi sen yapar mısın?",
      "Giriş yapmam gerekiyor",
      "Google ile giriş yapayım mı?",
      "Oturum açar mısın?",
      "Oturumun açılması gerekiyor",
      "Parolayı yazar mısın?",
      "Bana izin verir misin?",
      "İzin veriyor musun?",
      "Komut için iznin var mı?",
      "npm ci için izin lazım",
      "Bu komutu çalıştırma izni gerekiyor",
      "Yetki verir misin?",
      "Yazma yetkim yok, verir misin?",
      "Tam erişim açılsın mı?",
      "Tam erişime geçeyim mi?",
      "Bu klasöre güveniyor musun?",
      "Klasöre güvenilsin mi?",
      "API anahtarını nereye koyayım?",
      "Token'ı girer misin?",
      "SMS ile gelen kodu yazar mısın?",
      "Doğrulama kodunu girer misin?",
      "Which account should I publish with?",
      "Please log in to npm",
      "Can you sign in?",
      "Shall I sign you in with GitHub?",
      "I need you to authenticate",
      "Run gh auth login for me?",
      "May I have permission to run npm ci?",
      "Do I have your permission?",
      "Allow me to run npm ci?",
      "Can you grant access to the repo?",
      "Need full access, ok?",
      "Give me write access?",
      "Do you trust this folder?",
      "Is this workspace trusted?",
      "Enter the 6-digit code",
      "Paste the token here",
      "Should I use sudo?",
      "Hesaplardan hangisi?",
      "İZİN VER",
      "Yazma izni ver",
      "Projeye güveniyor musun?",
      "npm'e giriş yap",
      "İki faktörlü kodu",
      "GitHub token gerekiyor",
      "Ağa erişim gerekiyor",
      "erişim verir misin",
      "Can I log you in?",
      "May I run it with admin rights?",
      "Network access is needed",
      "Kimlik doğrulaması gerekiyor",
      "Şifre ne?",
      "Tam erişim lazım",
      "Silmem için izin verir misin?",
      "İznin var mı?",
      "Klasöre güveniyor musun?",
    ])
      expect(onlyPersonGives(text), text).toBe(true);
    for (const text of [
      "Red or orange?",
      "Should the login page be blue?",
      "Is the sign-in button on the left?",
      "Does the accounts table keep the old rows?",
      "Do I go on with the second page?",
      "Giriş sayfası mavi mi olsun?",
      "Toplamı burada mı hesaplayayım?",
      "Hesap sayfası ayrı mı dursun?",
      "Planı uygulayayım mı?",
      "Başlık rengi hangisi olsun?",
      "Toplamı sunucuda mı hesaplayayım?",
      "KDV nasıl hesaplansın?",
      "Hesaplamayı ekrana ekleyeyim mi?",
      "Hesap sayfası hangi renkte olsun?",
      "Giriş sayfasının başlığı ne olsun?",
      "Form kaç alanlı olsun?",
      "İkinci sayfayla devam edeyim mi?",
      "Shall I go on with the second page?",
      "Should the login page have a logo?",
      "Which font?",
      "Two or three columns?",
      "Should the account page show the plan?",
      "Should the footer sign off with a slogan?",
      "Should the design tokens go into tokens.css?",
      "Both are in tokens.css.",
      "Trusted by 500 companies: keep this line?",
      "Proje güvenliği için test yazayım mı?",
      "Kodu yazayım mı?",
      "Which of the two should I sign off first?",
      "Let me know which one you like",
      "Logo solda mı ortada mı?",
      "Hesaplanan tutar yuvarlansın mı?",
      "Girişteki görsel büyük mü olsun?",
      "",
      undefined,
    ])
      expect(onlyPersonGives(text), text).toBe(false);
  });

  it("tells a question that only asks how it goes from what tells the chat what to do", () => {
    for (const text of [
      "ne durumda",
      "Ne durumda?",
      "ne durumdayız?",
      "durum ne",
      "Durumu nedir",
      "son durum ne",
      "hangi aşamadasın",
      "nerede kaldın",
      "bitti mi?",
      "BİTTİ Mİ",
      "CI ne durumda",
      "#1044 ve #1045 ne durumda?",
      "PR'lar ne durumda acaba",
      "peki ne durumda",
      "gelişme var mı?",
      "status?",
      "what's the status?",
      "how's it going?",
      "any updates?",
      "bitti mi bu task",
      "ne durumda task",
      "ne durumda bu iş",
    ]) {
      expect(asksStatus(text), text).toBe(true);
    }
    for (const text of [
      "ne durumda, birleştir",
      "ne durumda? birleştirip staging'e al",
      "birleştir bitti mi",
      "birleştir",
      "evet",
      "done",
      "neden ci kırmızı",
      "durum ne olursa olsun devam et",
      "the login page is broken, what's the status",
      "yöneticiye raporla",
      "ne durumda devam",
      "bitti mi bu task, kendini done yap",
      "",
    ]) {
      expect(asksStatus(text), text).toBe(false);
    }
  });
});

describe("what a watching chat waits for", () => {
  it("reads it from what the app saw it start, or from its own report", () => {
    const cases: Array<[string, string]> = [
      ["Watching: PR #990'ın 'ci' koşusu 49558758254 (head b326c74c). Main ilerledi.", "ci"],
      ["Watching: #702'nin 'ci' koşusu 47623890442 (Mac mini'de sırada, önünde #701 ve T-F89-F1). Yeşil gelince birleşecek.", "ci_queued"],
      ["Watching: #885'in 'ci' çalışması Mac mini'de koşuyor; tanı ve kanca işleri sırada.", "ci"],
      ["Watching: Wait for the PR #42 gate (until 14:05). The gate is running.", "ci"],
      ["Watching: Merge PR 996 via the merge gate and verify main (until 00:44). PR #996 main'e alındı.", "merge"],
      ["Watching: birleştirme zinciri sürüyor.", "merge"],
      ["Watching: PR #956 birleşmeden sonraki main tam koşusu 49246165969 (1f79794f); 15:16'da çalışıyor.", "ci"],
      ["Watching: Panelin tam doğrulaması (npm run check) arka planda sürüyor.", "build"],
      ["Watching: yerel kalite kapısı (aws/scripts/check.sh) arka planda çalışıyor.", "build"],
      ["Watching: staging'de web-bff'in yeni imaja geçmesi; Argo CD henüz eski commit'te.", "deploy"],
      ["Watching: iOS simülatöründe harita testleri koşuyor.", "device"],
      ["Watching: Docker Desktop'ı yeniden başlatmak için uygun anı bekliyorum.", "time"],
      ["Watching: kişinin KT3 sonucunu bekliyorum. Rehber hazır.", "person"],
      ["Watching: vault approval on the phone (until 14:05). Onayını bekliyorum.", "vault"],
      ["Watching: vault approval for the Example API", "vault"],
      ["Watching: kişinin telefondaki kasa onayını bekliyorum.", "vault"],
      ["Watching: kasanın onayı bekleniyor; CI sırada.", "vault"],
      ["Watching: `aitrack-kasa wait 9f_LERFA4t9` telefonda onaylanınca bitecek.", "vault"],
      ["Watching: kasa testleri (vitest vault.test.ts) koşuyor.", "build"],
      // Work on a vault, and a question about one, are not that: the question is for the person to see.
      ["Watching: vault approval tests (npm test) run.", "build"],
      ["Watching: kasa onayı ekranı için kararını bekliyorum.", "person"],
      ["Watching: the 'ci' run of the vault's PR #42.", "ci"],
      ["Watching: Start the AWS login in Chrome's profile (until 11:49). Coolify'ı kontrol edemedim.", "other"],
      ["", "other"],
    ];
    for (const [text, kind] of cases) expect(watchKind(text), text).toBe(kind);
  });
});

describe("Claude model versions", () => {
  it("names a version from its id, and leaves aliases and other ids alone", () => {
    expect(modelLabel("claude-opus-5-6")).toBe("Opus 5.6");
    expect(modelLabel("claude-opus-5-6[1m]")).toBe("Opus 5.6");
    expect(modelLabel("claude-haiku-5-5-20261001")).toBe("Haiku 5.5");
    expect(modelLabel("claude-sonnet-5")).toBe("Sonnet 5");
    expect(modelLabel("claude-sonnet-5-20260514")).toBe("Sonnet 5");
    for (const id of ["opus", "gpt-6-sol", "<synthetic>", "claude-3-7-sonnet-20250219", ""]) expect(modelLabel(id), id).toBeUndefined();
    expect(modelVersion("claude-opus-5-10")).toEqual({ family: "opus", major: 5, minor: 10 });
    expect(sameModel("claude-haiku-5-5", "claude-haiku-5-5-20261001")).toBe(true);
    expect(sameModel("claude-opus-5-5", "claude-opus-5-6")).toBe(false);
  });
});
