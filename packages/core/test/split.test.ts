import { describe, expect, it } from "vitest";
import { applySplitInFile, checkSplit, parseProjectFile, parseSplit, ProjectFileSchema, renderTaskPrompt, sideBySide, withChanges, type SplitChange } from "../src/index.ts";

type T = { id: string; agent?: string; allowedPaths?: string[]; dependsOn?: string[]; tags?: string[] };
const project = (tasks: T[], settings: object = {}) =>
  ProjectFileSchema.parse({ format: "aitrack", version: 1, project: { id: "p", name: "P" }, settings, agents: ["a", "b", "c"].map((id) => ({ id, name: id })), tasks: tasks.map((t) => ({ title: t.id, agent: "a", ...t })) });
const text = (tasks: T[], more: object = {}) =>
  JSON.stringify({ format: "aitrack", version: 1, project: { id: "p", name: "P" }, agents: ["a", "b", "c"].map((id) => ({ id, name: id })), tasks: tasks.map((t) => ({ title: `Title ${t.id}`, agent: "a", ...t })), ...more }, null, 2);
const nobody = () => undefined;

describe("what the manager suggests for several computers", () => {
  it("is read from the end of its answer, and a wrong one is not taken for one", () => {
    expect(parseSplit('I looked. {"tasks":[]} Then:\n```json\n{"tasks":[{"id":"X","allowedPaths":["src/"],"dependsOn":null,"mainOnly":false,"why":"w"}],"summary":"s"}\n```')).toEqual({ tasks: [{ id: "X", allowedPaths: ["src/"], why: "w" }], summary: "s" });
    for (const wrong of ["nothing", '{"links":[]}', '{"tasks":[{"allowedPaths":["src/"]}]}', '{"tasks":[{"id":"X","allowedPaths":"src/"}]}']) expect(() => parseSplit(wrong), wrong).toThrow();
  });

  it("only adds what a task lacks, and only to one that nobody has begun", () => {
    const p = project([{ id: "X" }, { id: "Y", allowedPaths: ["api/"] }, { id: "W" }, { id: "D" }, { id: "Z", dependsOn: ["X"] }]);
    const status = (id: string) => ({ W: "in_progress", D: "done" })[id] ?? "ready";
    const { changes, dropped } = checkSplit(p, status, {
      tasks: [
        { id: "X", allowedPaths: ["src/", " src/ ", "/etc/", "../up", "**", "~/x", "!a", "C:\\x"], dependsOn: ["Y", "D", "X", "nope"], mainOnly: true, why: "because" },
        { id: "Y", allowedPaths: ["src/"], dependsOn: ["X"] },
        { id: "W", allowedPaths: ["w/"] },
        { id: "D", allowedPaths: ["d/"] },
        { id: "gone", allowedPaths: ["g/"] },
        { id: "Z", dependsOn: ["X"] },
      ],
    });
    expect(changes).toEqual([{ id: "X", allowedPaths: ["src/"], dependsOn: ["Y"], mainOnly: true, why: "because" }]);
    expect(dropped.map((d) => [d.task, d.why, d.what])).toEqual([
      ["X", "path", "/etc/"],
      ["X", "path", "../up"],
      ["X", "path", "**"],
      ["X", "path", "~/x"],
      ["X", "path", "!a"],
      ["X", "path", "C:\\x"],
      ["X", "dependency", "X"],
      ["X", "dependency", "nope"],
      ["Y", "hasPaths", undefined],
      // X waits for Y already by this answer: the two would wait for each other.
      ["Y", "circle", "X"],
      ["W", "begun", undefined],
      ["D", "begun", undefined],
      ["gone", "unknown", undefined],
    ]);
  });

  it("shows what can be done at the same time, by the rules the tasks are given out by", () => {
    const p = project([
      { id: "A", agent: "a", allowedPaths: ["src/api/"] },
      { id: "B", agent: "b", allowedPaths: ["src/ui/"] },
      { id: "C", agent: "c", allowedPaths: ["src/api/users/"] },
      { id: "N", agent: "c" },
      { id: "E", agent: "a", allowedPaths: ["docs/"], dependsOn: ["B"] },
      { id: "D", agent: "a", allowedPaths: ["done/"] },
    ]);
    const status = (id: string) => (id === "D" ? "done" : "ready");
    expect(sideBySide(p.tasks, status)).toEqual([["A", "B"], ["C", "E"], ["N"]]);
    // With its paths known it no longer runs alone.
    expect(sideBySide(withChanges(p.tasks, [{ id: "N", allowedPaths: ["tools/"] }]), status)).toEqual([["A", "B", "N"], ["C", "E"]]);
    // One chat has one task at a time on each computer.
    const same = project(["1", "2", "3"].map((id) => ({ id, allowedPaths: [`p${id}/`] })));
    expect([sideBySide(same.tasks, nobody, 2), sideBySide(same.tasks, nobody, 3)]).toEqual([[["1", "2"], ["3"]], [["1", "2", "3"]]]);
    // Tasks that wait for each other come in no round, and it ends.
    expect(sideBySide([{ ...p.tasks[0]!, dependsOn: ["B"] }, { ...p.tasks[1]!, dependsOn: ["A"] }], nobody)).toEqual([]);
  });

  it("is written with the mode in one go, and nothing else in the file changes", () => {
    const before = text([{ id: "X", dependsOn: ["D"], tags: ["t"] }, { id: "Y", allowedPaths: ["api/"] }, { id: "D" }], { settings: { language: "tr" } });
    const after = applySplitInFile(before, [{ id: "X", allowedPaths: ["src/"], dependsOn: ["Y"], mainOnly: true, why: "w" }], nobody);
    const [was, is] = [JSON.parse(before), JSON.parse(after)] as Array<{ tasks: object[]; settings: object }>;
    expect(is!.tasks).toEqual([{ ...was!.tasks[0], allowedPaths: ["src/"], dependsOn: ["D", "Y"], tags: ["t", "needs-sign-in"] }, was!.tasks[1], was!.tasks[2]]);
    expect(is!.settings).toEqual({ language: "tr", cowork: true });
    // Without a suggestion only the mode is turned on.
    expect(parseProjectFile(applySplitInFile(before, [], nobody)).project!.settings.cowork).toBe(true);
  });

  it("nothing is written when the plan is not the one the person saw", () => {
    const change: SplitChange = { id: "X", allowedPaths: ["src/"], dependsOn: ["Y"] };
    const plan = (x: Partial<T>) => text([{ id: "X", ...x }, { id: "Y" }]);
    expect(() => applySplitInFile(plan({}), [change], nobody)).not.toThrow();
    for (const [now, status] of [
      [plan({ allowedPaths: ["own/"] }), nobody],
      [plan({ dependsOn: ["Y"] }), nobody],
      [text([{ id: "X" }]), nobody],
      [text([{ id: "Y" }]), nobody],
      [plan({}), (id: string) => (id === "X" ? "dispatched" : undefined)],
      [plan({}), (id: string) => (id === "Y" ? "done" : undefined)],
    ] as const)
      expect(() => applySplitInFile(now, [change], status)).toThrow(/plan changed/);
  });

  it("a chat hears of a branch of its own only while the computers work together", () => {
    const say = (settings: object) => renderTaskPrompt(project([{ id: "X", allowedPaths: ["src/"] }], settings), "X", { serverUrl: "http://127.0.0.1:1" });
    expect(say({ cowork: true })).toMatch(/instead of guessing\.\nSeveral computers work on this project .*\nDone when/);
    expect(say({})).toMatch(/instead of guessing\.\nDone when/);
    expect(say({ cowork: true }).replace(/\nSeveral computers.*/, "")).toBe(say({}));
  });
});
