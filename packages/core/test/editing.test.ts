import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  AUTHORING_INSTRUCTIONS,
  authoringPrompt,
  computeBoard,
  createEmptyProject,
  EditError,
  extractProjectJson,
  needsSignIn,
  nextTaskId,
  parseProjectFile,
  promptUsage,
  readArchitecture,
  readGeneratedProject,
  removePromptFromFile,
  removeTaskFromFile,
  serializeProject,
  SIGN_IN_TAG,
  slugId,
  updateProjectInfoInFile,
  withSuggestions,
  upsertPromptInFile,
  upsertTaskInFile,
} from "../src/index.ts";

const parse = (text: string) => {
  const { project, issues } = parseProjectFile(text);
  if (!project) throw new Error(issues.map((i) => i.message).join("; "));
  return project;
};

const base = () =>
  serializeProject(
    createEmptyProject("shop", "Shop", {
      language: "tr",
      agents: [
        { id: "claude-a", name: "Claude A", tool: "claude" },
        { id: "codex-a", name: "Codex A", tool: "codex" },
      ],
    }),
  );

describe("empty projects", () => {
  it("start with the chosen chats and nothing else", () => {
    const p = parse(base());
    expect(p.agents.map((a) => a.id)).toEqual(["claude-a", "codex-a"]);
    expect(p.tasks).toEqual([]);
    expect(p.prompts).toEqual({});
    expect(p.settings.language).toBe("tr");
    expect(JSON.stringify(p)).not.toContain("Agent A");
  });

  it("may have no chats at all, and the board is empty", () => {
    const p = parse(serializeProject(createEmptyProject("x", "X")));
    expect(p.agents).toEqual([]);
    const board = computeBoard(p, []);
    expect(board.tasks).toEqual([]);
    expect(board.agents).toEqual([]);
  });
});

describe("editing tasks", () => {
  it("adds tasks with the usual key order and only the fields given", () => {
    let text = base();
    text = upsertTaskInFile(text, { id: "T-01", title: "API contract", agent: "claude-a", instructions: "Write openapi.yaml", allowedPaths: ["contracts/"] }, "create");
    text = upsertTaskInFile(text, { id: "T-02", title: "Page", agent: "codex-a", dependsOn: ["T-01"], acceptance: "npm test passes", estimateDays: 1.5 }, "create");
    const p = parse(text);
    expect(p.tasks.map((t) => t.id)).toEqual(["T-01", "T-02"]);
    expect(p.tasks[1]).toMatchObject({ dependsOn: ["T-01"], estimateDays: 1.5, acceptance: "npm test passes" });
    const raw = JSON.parse(text).tasks[0];
    expect(Object.keys(raw)).toEqual(["id", "title", "agent", "instructions", "allowedPaths"]);
    expect(computeBoard(p, []).byId.get("T-01")?.dispatchable).toBe(true);
  });

  it("updates only the given fields and removes emptied ones", () => {
    let text = upsertTaskInFile(base(), { id: "T-01", title: "One", agent: "claude-a", instructions: "Do it", tags: ["api"] }, "create");
    text = upsertTaskInFile(text, { id: "T-01", title: "One, renamed", agent: "codex-a", instructions: "", alsoAgents: ["claude-a", "codex-a"] }, "update");
    const t = parse(text).tasks[0]!;
    expect(t).toMatchObject({ title: "One, renamed", agent: "codex-a", alsoAgents: ["claude-a"], tags: ["api"] });
    expect(t.instructions).toBeUndefined();
  });

  it("refuses duplicates, unknown references and cycles", () => {
    let text = upsertTaskInFile(base(), { id: "T-01", title: "One", agent: "claude-a", instructions: "x" }, "create");
    text = upsertTaskInFile(text, { id: "T-02", title: "Two", agent: "claude-a", dependsOn: ["T-01"], instructions: "x" }, "create");
    expect(() => upsertTaskInFile(text, { id: "T-01", title: "Again", agent: "claude-a" }, "create")).toThrow(/already exists/);
    expect(() => upsertTaskInFile(text, { id: "T-09", title: "Nope", agent: "claude-a" }, "update")).toThrow(EditError);
    expect(() => upsertTaskInFile(text, { id: "T-03", title: "X", agent: "nobody" }, "create")).toThrow(/Unknown chat/);
    expect(() => upsertTaskInFile(text, { id: "T-03", title: "X", agent: "claude-a", dependsOn: ["T-77"] }, "create")).toThrow(/Unknown task/);
    expect(() => upsertTaskInFile(text, { id: "T-03", title: "X", agent: "claude-a", prompts: ["nope"] }, "create")).toThrow(/Unknown prompt/);
    expect(() => upsertTaskInFile(text, { id: "T-01", title: "One", agent: "claude-a", dependsOn: ["T-02"] }, "update")).toThrow(/cycle/);
    expect(() => upsertTaskInFile(text, { id: "T-01", title: " ", agent: "claude-a" }, "update")).toThrow(/title/);
  });

  it("removes a task and keeps the order of the rest", () => {
    let text = base();
    text = upsertTaskInFile(text, { id: "A", title: "A", agent: "claude-a", instructions: "x" }, "create");
    text = upsertTaskInFile(text, { id: "B", title: "B", agent: "claude-a", dependsOn: ["A"], instructions: "x" }, "create");
    text = upsertTaskInFile(text, { id: "C", title: "C", agent: "codex-a", dependsOn: ["B"], instructions: "x" }, "create");
    text = upsertTaskInFile(text, { id: "D", title: "D", agent: "codex-a", dependsOn: ["B", "A"], instructions: "x" }, "create");
    const out = parse(removeTaskFromFile(text, "B"));
    expect(out.tasks.map((t) => t.id)).toEqual(["A", "C", "D"]);
    expect(out.tasks.find((t) => t.id === "C")?.dependsOn).toEqual(["A"]);
    expect(out.tasks.find((t) => t.id === "D")?.dependsOn).toEqual(["A"]);
    const lone = parse(removeTaskFromFile(removeTaskFromFile(text, "A"), "B"));
    expect(lone.tasks.find((t) => t.id === "C")?.dependsOn).toEqual([]);
    expect(() => removeTaskFromFile(text, "Z")).toThrow(/Unknown task/);
  });

  it("suggests the next task id in the project's style", () => {
    expect(nextTaskId([])).toBe("T-01");
    expect(nextTaskId(["T-01", "T-09"])).toBe("T-10");
    expect(nextTaskId(["API-099", "UI-3"])).toBe("API-100");
    expect(nextTaskId(["setup", "deploy"])).toBe("T-01");
  });
});

describe("editing prompts", () => {
  it("adds, changes and removes prompts with their references", () => {
    let text = upsertPromptInFile(base(), { id: "context", title: "Shared context", body: "We build a shop." }, "create");
    text = upsertTaskInFile(text, { id: "T-01", title: "One", agent: "claude-a", prompts: ["context"] }, "create");
    text = upsertPromptInFile(text, { id: "context", body: "We build a better shop." }, "update");
    let p = parse(text);
    expect(p.prompts.context).toEqual({ body: "We build a better shop." });
    expect(promptUsage(p, "context")).toEqual({ tasks: ["T-01"], agents: [] });
    expect(() => upsertPromptInFile(text, { id: "context", body: "x" }, "create")).toThrow(/already exists/);
    expect(() => upsertPromptInFile(text, { id: "new", body: "  " }, "create")).toThrow(/empty/);
    text = removePromptFromFile(text, "context");
    p = parse(text);
    expect(p.prompts).toEqual({});
    expect(p.tasks[0]!.prompts).toEqual([]);
    expect(slugId("Paylaşılan bağlam", ["context"], "prompt")).toBe("paylasilan-baglam");
  });

  it("changes the project's name and language", () => {
    const p = parse(updateProjectInfoInFile(base(), { name: "Shop 2", language: "en", requireApproval: true }));
    expect(p.project.name).toBe("Shop 2");
    expect(p.settings).toMatchObject({ language: "en", requireApproval: true });
  });

  it("sets and removes the code folder", () => {
    // Whether its computers work together: in the file only when they do.
    const together = updateProjectInfoInFile(base(), { cowork: true });
    expect(parse(together).settings.cowork).toBe(true);
    expect(updateProjectInfoInFile(together, { name: "Shop 3" })).toContain('"cowork": true');
    expect(updateProjectInfoInFile(together, { cowork: false })).not.toContain("cowork");
    const set = updateProjectInfoInFile(base(), { repoPath: " ../platform " });
    expect(parse(set).settings.repoPath).toBe("../platform");
    expect(parse(set).project.name).toBe(parse(base()).project.name);
    expect(parse(updateProjectInfoInFile(set, { repoPath: null })).settings.repoPath).toBeUndefined();
    expect(parse(updateProjectInfoInFile(set, { repoPath: "" })).settings.repoPath).toBeUndefined();
    expect(() => updateProjectInfoInFile(base(), { repoPath: "a\nb" })).toThrow();
  });
});

describe("authoring with AI", () => {
  it("keeps the instructions in the docs and in the app the same", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const doc = readFileSync(path.join(here, "..", "..", "..", "docs", "authoring-with-ai.md"), "utf8");
    const block = /````text\n([\s\S]*?)\n````/.exec(doc)?.[1] ?? "";
    expect(block.startsWith(AUTHORING_INSTRUCTIONS + "\n\nINPUTS\n")).toBe(true);
  });

  it("builds a prompt with the chats, language and plan", () => {
    const prompt = authoringPrompt({
      projectId: "shop",
      projectName: "Shop",
      language: "tr",
      chats: [{ id: "claude-a", name: "Claude A", tool: "claude", role: "backend" }],
      plan: "Build a shop.",
      canReadRepository: true,
    });
    expect(prompt).toContain("- id: claude-a, name: Claude A, tool: claude, strengths: backend");
    expect(prompt).toContain("Turkish");
    expect(prompt).toContain("Do not change, create or delete any file");
    expect(prompt.endsWith("Build a shop.")).toBe(true);
  });

  it("finds the JSON in an answer and applies the wizard's id, name and language", () => {
    const doc = { format: "aitrack", version: 1, project: { id: "other", name: "Other" }, agents: [{ id: "claude-a", name: "Claude A" }], tasks: [{ id: "T-01", title: "One", agent: "claude-a", instructions: "x" }] };
    const answer = "Here it is:\n```json\n" + JSON.stringify(doc, null, 2) + "\n```\nThe critical path is T-01.";
    expect(extractProjectJson(answer)).toBe(JSON.stringify(doc, null, 2));
    expect(extractProjectJson("no json here")).toBeNull();
    expect(extractProjectJson('text {"a": 1} text')).toBe('{"a": 1}');
    const res = readGeneratedProject(answer, { projectId: "shop", projectName: "Shop", language: "en" });
    expect(res.project?.project).toMatchObject({ id: "shop", name: "Shop" });
    expect(res.project?.settings.language).toBe("en");
    expect(res.issues.filter((i) => i.level === "error")).toEqual([]);
    const bad = readGeneratedProject(JSON.stringify({ ...doc, tasks: [{ id: "T-01", title: "One", agent: "nobody" }] }), { projectId: "shop", projectName: "Shop" });
    expect(bad.issues.some((i) => i.level === "error" && /unknown agent/.test(i.message))).toBe(true);
    expect(readGeneratedProject("sorry", { projectId: "s", projectName: "S" }).issues[0]?.message).toMatch(/JSON/);
  });

  it("tells the AI when a task needs the person's sign-ins, and keeps the mark of a plan that has it", () => {
    const [, rule = ""] = /\n(TASKS THAT NEED THE PERSON'S SIGN-INS\n[^]*?)\n\n/.exec(AUTHORING_INSTRUCTIONS) ?? [];
    expect(rule).toContain(`Add the tag "${SIGN_IN_TAG}" to tags`);
    expect(rule).toContain("Do not add it for");
    const doc = {
      format: "aitrack",
      version: 1,
      project: { id: "x", name: "X" },
      agents: [{ id: "claude-a", name: "Claude A" }],
      tasks: [
        { id: "T-01", title: "Build the release", agent: "claude-a", instructions: "x", acceptance: "The build passes.", tags: ["release"] },
        { id: "T-02", title: "Fill in the store page", agent: "claude-a", dependsOn: ["T-01"], instructions: "x", acceptance: "The draft is saved.", tags: ["release", "needs-sign-in"] },
      ],
      suggestions: [{ id: "alerts", kind: "operations", title: "Alerts", why: "x", tasks: [{ id: "S-01", title: "Alerts in the cloud console", agent: "claude-a", instructions: "x", tags: ["needs-sign-in"] }] }],
    };
    const res = readGeneratedProject(JSON.stringify(doc), { projectId: "shop", projectName: "Shop" });
    expect(res.issues).toEqual([]);
    const saved = parseProjectFile(withSuggestions(res.text!, res.suggestions, ["alerts"]));
    expect(saved.issues).toEqual([]);
    expect(saved.project!.tasks.map((t) => [t.id, needsSignIn(t)])).toEqual([["T-01", false], ["T-02", true], ["S-01", true]]);
  });

  it("asks the AI to set up the team when the person leaves it to it", () => {
    const prompt = authoringPrompt({ projectId: "shop", projectName: "Shop", chats: [], plan: "Build a shop.", team: { tools: ["claude", "codex"], max: 4 } });
    expect(prompt).toContain("Chats: set up the team yourself");
    expect(prompt).toContain("between 1 and 4");
    expect(prompt).toContain("tool: one of claude, codex");
    expect(prompt).not.toContain("use exactly these ids");
  });

  it("keeps the AI's suggestions apart, and adds the ones the person picks", () => {
    const doc = {
      format: "aitrack",
      version: 1,
      project: { id: "x", name: "X" },
      agents: [{ id: "claude-a", name: "Claude A" }],
      tasks: [{ id: "T-01", title: "API", agent: "claude-a", instructions: "x" }],
      suggestions: [
        {
          id: "sec",
          kind: "security",
          title: "Rate limits",
          why: "The login can be brute-forced.",
          tasks: [{ id: "S-01", title: "Rate-limit login", agent: "claude-a", dependsOn: ["T-01"], instructions: "x" }],
        },
        {
          id: "e2e",
          kind: "testing",
          title: "End-to-end tests",
          why: "",
          tasks: [{ id: "S-02", title: "E2E", agent: "claude-a", dependsOn: ["S-01", "T-01"], instructions: "x" }],
        },
        { id: "dup", kind: "nonsense", title: "Repeats the plan", tasks: [{ id: "T-01", title: "Again", agent: "claude-a" }] },
      ],
    };
    const res = readGeneratedProject(JSON.stringify(doc), { projectId: "shop", projectName: "Shop" });
    expect(res.issues.filter((i) => i.level === "error")).toEqual([]);
    expect(res.text).not.toContain("suggestions");
    expect(res.suggestions.map((x) => `${x.id}:${x.kind}`)).toEqual(["sec:security", "e2e:testing"]);
    // Only the testing suggestion: its dependency on the security task that was not picked goes.
    const only = parseProjectFile(withSuggestions(res.text!, res.suggestions, ["e2e"]));
    expect(only.project!.tasks.map((x) => x.id)).toEqual(["T-01", "S-02"]);
    expect(only.project!.tasks[1]!.dependsOn).toEqual(["T-01"]);
    expect(only.project!.tasks[1]!.tags).toEqual(["suggestion:testing"]);
    const both = parseProjectFile(withSuggestions(res.text!, res.suggestions, ["sec", "e2e"]));
    expect(both.issues.filter((i) => i.level === "error")).toEqual([]);
    expect(both.project!.tasks.find((x) => x.id === "S-02")!.dependsOn).toEqual(["S-01", "T-01"]);
  });

  it("reads the system the AI drew, checked, and keeps it out of the file", () => {
    const doc = {
      agents: [{ id: "claude-a", name: "Claude A" }],
      tasks: [{ id: "T-01", title: "API", agent: "claude-a", instructions: "x" }],
      architecture: {
        components: [
          { id: "web", name: "Web app", kind: "client", tech: "Next.js" },
          { id: "api", name: "API", kind: "service", note: "Orders and accounts", scale: "2 pod", group: "Shop" },
          { id: "db", name: "Database", kind: "database", tech: "PostgreSQL" },
          { id: "bus", name: "Events", kind: "queue" },
          { id: "mail", name: "Mail", kind: "external" },
          { id: "odd", kind: "mainframe" },
          { id: "api", name: "Twice", kind: "worker" },
          { name: "No id", kind: "service" },
        ],
        links: [
          { from: "web", to: "api", label: "HTTPS" },
          { from: "api", to: "db", label: "SQL" },
          { from: "api", to: "db", label: "again" },
          { from: "api", to: "mail" },
          { from: "api", to: "bus", label: "events" },
          { from: "web", to: "mail", type: "media" },
          { from: "api", to: "api" },
          { from: "api", to: "nowhere" },
        ],
        flows: [
          {
            id: "buy",
            name: "Buying",
            steps: [
              { from: "web", to: "api", label: "Order" },
              { from: "api", to: "ghost" },
              { from: "api", to: "db", label: "Saved" },
            ],
          },
          { name: "Nothing real", steps: [{ from: "ghost", to: "api" }] },
          { name: "Unnamed id", steps: [{ from: "api", to: "mail" }] },
        ],
      },
      suggestions: [
        {
          id: "sec",
          kind: "security",
          title: "Rate limits",
          components: ["api", "ghost"],
          tasks: [{ id: "S-01", title: "Rate-limit login", agent: "claude-a", instructions: "x" }],
        },
        { id: "ops", kind: "operations", title: "Backups", components: ["ghost"], tasks: [{ id: "S-02", title: "Backups", agent: "claude-a" }] },
      ],
    };
    const res = readGeneratedProject(JSON.stringify(doc), { projectId: "shop", projectName: "Shop" });
    expect(res.issues.filter((i) => i.level === "error")).toEqual([]);
    expect(res.text).not.toContain("architecture");
    expect(res.architecture!.components).toEqual([
      { id: "web", name: "Web app", kind: "client", tech: "Next.js" },
      { id: "api", name: "API", kind: "service", note: "Orders and accounts", scale: "2 pod", group: "Shop" },
      { id: "db", name: "Database", kind: "database", tech: "PostgreSQL" },
      { id: "bus", name: "Events", kind: "queue" },
      { id: "mail", name: "Mail", kind: "external" },
      // An unknown kind is drawn as a service; a missing name falls back to the id.
      { id: "odd", name: "odd", kind: "service" },
    ]);
    // A link's type is guessed from what it reaches when the AI left it out.
    expect(res.architecture!.links).toEqual([
      { from: "web", to: "api", label: "HTTPS", type: "sync" },
      { from: "api", to: "db", label: "SQL", type: "data" },
      { from: "api", to: "mail", type: "sync" },
      { from: "api", to: "bus", label: "events", type: "async" },
      { from: "web", to: "mail", type: "media" },
    ]);
    expect(res.architecture!.flows).toEqual([
      {
        id: "buy",
        name: "Buying",
        steps: [
          { from: "web", to: "api", label: "Order" },
          { from: "api", to: "db", label: "Saved" },
        ],
      },
      { id: "flow-3", name: "Unnamed id", steps: [{ from: "api", to: "mail" }] },
    ]);
    // Suggestions point only at components the picture has.
    expect(res.suggestions.map((x) => x.components)).toEqual([["api"], undefined]);
    expect(readArchitecture({ components: [] })).toBeNull();
    expect(readArchitecture("boxes")).toBeNull();
    expect(readGeneratedProject(JSON.stringify({ ...doc, architecture: undefined }), { projectId: "s", projectName: "S" }).architecture).toBeNull();
  });
});
