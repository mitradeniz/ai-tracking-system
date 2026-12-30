import { computeBoard, ProjectFileSchema, serializeBoard, type TrackEvent } from "@aitrack/core";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ManagerEye } from "../src/components/ManagerEye.tsx";
import { InboxPanel } from "../src/components/Panels.tsx";
import { TaskCard } from "../src/components/TaskCard.tsx";
import { FlowView, LanesView, ListView } from "../src/components/Views.tsx";
import { I18nContext, translator, type Lang } from "../src/i18n.ts";
import { chatRows } from "../src/Mini.tsx";
import { buildModel, doneAsking, leftOpen, problemsNow, problemsOf } from "../src/model.ts";

const issue = (title: string, kind: string, more: object = {}) => ({ title, kind, ...more });
const OPEN = [issue("No dark colours", "missing"), issue("Not tried on a phone", "warning")];

/** Chat "a" has one task in each of these ways, chat "b" only finished ones. */
const project = ProjectFileSchema.parse({
  format: "aitrack",
  version: 1,
  project: { id: "demo", name: "Demo" },
  agents: [{ id: "a", name: "Agent A" }, { id: "b", name: "Agent B" }],
  prompts: { p: { body: "Do it." } },
  tasks: [...["blocked", "failed", "working"].map((id) => ({ id, title: id, agent: "a", prompts: ["p"] })), ...["plain", "noted", "asking"].map((id) => ({ id, title: id, agent: "b", prompts: ["p"] }))],
});
const report = (task: string, type: string, issues?: object[], more: object = {}) => ({ id: `e-${task}-${type}`, ts: "2026-12-30T10:00:00Z", task, type, agent: ["plain", "noted", "asking"].includes(task) ? "b" : "a", ...(issues && { issues }), ...more });
const manager = { settings: { enabled: true, provider: "claude", pace: {} }, log: [], runs: [] };
const model = (events: object[]) => buildModel({ key: "k", project, board: serializeBoard(computeBoard(project, events as TrackEvent[])), events: [], issues: [] } as never, { settings: { chats: {} }, runs: [], windows: [], manager } as never)!;
const board = model([
  report("blocked", "blocked", [issue("Which folder?", "needs-you")], { reason: "Which folder?" }),
  report("failed", "failed", undefined, { reason: "The build broke." }),
  report("working", "progress", [issue("A broken link", "error")]),
  report("plain", "done"),
  report("noted", "done", OPEN),
  report("asking", "done", [issue("Not in English", "warning"), issue("Which headline?", "needs-you", { choices: [{ label: "Short" }, { label: "Long" }] })]),
]);
const t = translator("en");
const show = (what: ReactElement, lang: Lang = "en") => renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, what));
const nothing = () => undefined;
const card = (id: string, lang?: Lang) => show(createElement(TaskCard, { model: board, snap: board.snap.get(id)!, onOpen: nothing }), lang);
const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

describe("a finished task that its chat left something open on", () => {
  it("has a card that looks finished, with a calm word for what is open", () => {
    for (const id of ["noted", "asking"]) {
      const html = card(id);
      expect(html).toContain('class="card done"');
      expect(html).not.toMatch(/has-problems|class="bang"/);
      expect(html).toContain("2 open notes");
    }
    expect(card("asking")).toContain("1 question for you");
    expect(card("noted")).not.toContain("question for you");
    expect(card("asking", "tr")).toContain("2 açık not");
    expect(card("asking", "tr")).toContain("1 soru sana");
    expect(card("plain")).not.toContain("open-notes");
  });

  it("is with the finished ones in its lane, in no red number, and seen there while they are folded away", () => {
    const lanes = show(createElement(LanesView, { model: board, onOpen: nothing, onError: nothing, onEditAgent: nothing }));
    const [a, b] = lanes.split('<section class="lane"').slice(1);
    expect(words(b!)).toMatch(/Done · 3 4 open notes · 1 question for you Show/);
    expect(b).not.toMatch(/class="bang"|class="card/);
    expect(words(b!)).not.toContain("Problems");
    // The other chat's are as they were: three problems, red.
    expect(a).toContain('title="3 problems"');
    expect(a!.match(/has-problems/g)).toHaveLength(3);
    expect(show(createElement(FlowView, { model: board, onOpen: nothing })).match(/has-problems/g)).toHaveLength(3);
    expect(words(show(createElement(ListView, { model: board, onOpen: nothing })))).toContain("noted 2 open notes");
  });

  it("is found by the person when it asks them something, apart from what is stuck", () => {
    const inbox = show(createElement(InboxPanel, { model: board, onOpen: nothing, onError: nothing }));
    const groups = Object.fromEntries(inbox.split('<section class="group">').slice(1).map((g) => [/<h3>(.*?)<\/h3>/.exec(g)![1], g]));
    expect(Object.keys(groups)).toEqual(["Blocked · 1", "Failed · 1", "Problems · 1", "Done, with a question for you · 1"]);
    expect(groups["Done, with a question for you · 1"]).toContain("asking");
    expect(groups["Done, with a question for you · 1"]).not.toContain('class="bang"');
    expect(groups["Problems · 1"]).toContain("working");
    expect(doneAsking(board, [...board.snap.values()], t).map((s) => s.id)).toEqual(["asking"]);
  });

  it("counts as no problem in the small window either", () => {
    const rows = chatRows(board, t, null);
    expect(rows.map((r) => [r.id, r.problems])).toEqual([["a", 3], ["b", 0]]);
    expect(rows[1]).toMatchObject({ text: "", focus: undefined });
  });

  it("does not make the manager's eye red", () => {
    const eye = (m: typeof board) => show(createElement(ManagerEye, { model: m, onOpenTask: nothing, onOpenManager: nothing }));
    const left = model([report("noted", "done", OPEN), report("asking", "done", [issue("Which headline?", "needs-you")])]);
    expect(eye(left)).toMatch(/class="[^"]*\bwatching\b/);
    expect(eye(left)).not.toMatch(/class="[^"]*\balert\b/);
    expect(eye(board)).toMatch(/class="[^"]*\balert\b/);
  });

  it("keeps its problems for its details, and what was closed there no longer counts", () => {
    const noted = board.snap.get("noted")!;
    expect(problemsOf(board, noted, t).map((p) => p.title)).toEqual(["No dark colours"]);
    expect(problemsNow(board, noted, t)).toEqual([]);
    // As the person or the manager closes one: the event has the problems with their state.
    const after = model([report("noted", "done", OPEN), { ...report("noted", "note"), issues: [{ ...OPEN[0], state: "ignored" }, OPEN[1]] }]);
    expect(after.snap.get("noted")!.status).toBe("done");
    expect(leftOpen(after, [after.snap.get("noted")!], t)).toEqual({ n: 1, asks: 0, titles: ["Not tried on a phone"] });
    // One that was opened again is a task like any other.
    const again = model([report("noted", "done", OPEN), report("noted", "blocked", OPEN, { ts: "2026-12-30T11:00:00Z", reason: "Which one?" })]);
    expect(problemsNow(again, again.snap.get("noted")!, t).length).toBeGreaterThan(0);
    expect(leftOpen(again, [again.snap.get("noted")!], t).n).toBe(0);
  });
});
