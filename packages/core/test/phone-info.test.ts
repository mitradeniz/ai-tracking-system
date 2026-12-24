import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  COMMAND_ACTIONS,
  COMMAND_KINDS,
  CommandResultSchema,
  EMPTY_INFO,
  isRefreshCommand,
  JOB_KINDS,
  parseCommand,
  PHONE_INFO_LIMITS as L,
  readPhoneBoard,
  readPhoneInfo,
  RESULT_CODES,
  TECH_KINDS,
  UPDATE_PROBLEMS,
  type PhoneInfo,
} from "../src/index.ts";

const vectors = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../protocol/vectors/phone.json"), "utf8"));
const { info } = vectors;
const doc = info.doc as PhoneInfo;

describe('the hub document "info" (protocol/vectors/phone.json, Kotlin reads the same file)', () => {
  it("knows every field of the example, and the example shows each kind", () => {
    expect(readPhoneInfo(doc)).toEqual(doc);
    expect(doc.tech.map((t) => t.kind)).toEqual([...TECH_KINDS]);
    expect(doc.commands.map((c) => c.kind)).toEqual([...COMMAND_KINDS]);
    expect(new Set(doc.ci.workflows.flatMap((w) => w.jobs.flatMap((j) => j.kinds)))).toEqual(new Set(JOB_KINDS));
  });

  it("the example has nothing the phone must not get, and no null", () => {
    const text = JSON.stringify(doc);
    // The folder on the computer, the repository, the scripts, and which file said what.
    for (const field of ["folder", "repo", "runs\":\"", "from", "aboutFrom", "id"]) expect(text).not.toContain(`"${field}`);
    expect(text).not.toMatch(/null|:\/\/|github\.com|\/(?:Users|home)\//);
  });

  it("is none when nothing is in it, and leaves out what a later app adds", () => {
    expect(info.empty).toEqual(EMPTY_INFO);
    for (const none of [info.empty, {}, null, undefined, "info", { ...doc, at: "yesterday" }]) expect(readPhoneInfo(none)).toBeNull();
    expect(readPhoneInfo(info.newer)).toEqual(info.newerRead);
  });

  it("takes no more than the limits, whatever a computer sends", () => {
    const many = <T>(x: T) => Array.from({ length: 500 }, () => x);
    const long = "x".repeat(L.name);
    const full = readPhoneInfo({
      v: 1,
      at: doc.at,
      about: "x".repeat(L.about),
      tech: many({ kind: "library", name: long, versions: many(long) }),
      parts: many({ path: long, name: long, about: "x".repeat(L.about), uses: many(long) }),
      commands: many({ kind: "test", command: long, in: long, usual: true }),
      ci: { workflows: many({ name: long, on: many({ event: long, branches: many(long), tags: many(long), cron: many(long) }), jobs: many({ name: long, kinds: many("test") }) }), others: many(long) },
      runs: { at: doc.at, branches: many({ name: long, results: many({ workflow: long, result: "success", at: doc.at }) }) },
      problems: many({ file: long, why: "link" }),
      more: true,
    })!;
    expect([full.tech.length, full.parts.length, full.commands.length, full.ci.workflows.length, full.problems.length]).toEqual([L.tech, L.parts, L.commands, L.workflows, L.problems]);
    expect([full.runs.branches.length, full.runs.branches[0]!.results.length, full.tech[0]!.versions.length]).toEqual([2, L.results, L.few]);
    // The hub keeps ten revisions of a document at least, and 32 MB of a project.
    expect(JSON.stringify(full).length).toBeLessThan(400_000);
    // A longer text is not cut by the reader: the entry is left out.
    expect(readPhoneInfo({ ...doc, tech: [{ kind: "tool", name: `${long}x`, versions: [] }] })!.tech).toEqual([]);
  });
});

describe("project.refresh", () => {
  it("is a low command that takes the project and nothing else", () => {
    expect(COMMAND_ACTIONS["project.refresh"]).toBe("low");
    for (const c of info.commands) {
      const cmd = parseCommand(c.body)!;
      expect(cmd, c.name).toEqual(c.body);
      expect(isRefreshCommand(cmd.args), c.name).toBe(true);
    }
    for (const c of info.invalid) expect(isRefreshCommand(parseCommand(c.body)!.args), c.name).toBe(false);
    for (const args of [null, [], "x", 1]) expect(isRefreshCommand(args)).toBe(false);
    // What stands beside "args" does not get past the reading of a command.
    expect(parseCommand({ ...info.commands[0].body, path: "../other" })).toEqual(info.commands[0].body);
  });

  it("says why nothing was collected, in the words the app has for it", () => {
    for (const r of info.results) expect(CommandResultSchema.parse(r.body), r.name).toEqual(r.body);
    expect(RESULT_CODES).toEqual(expect.arrayContaining([...UPDATE_PROBLEMS]));
  });

  it("is offered by the board of a computer that takes it, and by no other", () => {
    expect(readPhoneBoard(vectors.board)!.project.can).toEqual(["project.refresh"]);
    expect(readPhoneBoard(vectors.older)!.project).toEqual(vectors.older.project);
    expect(readPhoneBoard(vectors.newer)!.project.can).toEqual(["project.refresh"]);
    // One value that cannot be read does not take the board with it.
    for (const can of [7, "project.refresh", [3]]) expect(readPhoneBoard({ ...vectors.older, project: { ...vectors.older.project, can } })!.project).toEqual(vectors.older.project);
  });
});
