import { describe, expect, it } from "vitest";
import { PROJECT_INFO_LIMITS as L, readProjectInfo } from "../src/index.ts";

const info = {
  v: 1, at: "2026-12-24T19:00:00.000Z",
  tech: [{ kind: "language", name: "Go", versions: ["1.24"], from: ["go.mod"] }],
  parts: [], commands: [], ci: { workflows: [], others: [] }, runs: { branches: [] }, problems: [],
};

describe("the information about a project", () => {
  it("is read as it was written", () => {
    expect(readProjectInfo(JSON.parse(JSON.stringify(info)))).toEqual(info);
  });

  it("leaves out an entry it does not know, and what a later version added", () => {
    const later = { ...info, news: 1, tech: [{ kind: "planet", name: "Mars", versions: [], from: [] }, { ...info.tech[0], color: "blue" }, null], runs: { problem: "moon", branches: [] } };
    expect(readProjectInfo(later)).toEqual({ ...info, runs: { problem: "failed", branches: [] } });
  });

  it("is none without its version or its date, and keeps lists and texts within their limits", () => {
    for (const bad of [null, 1, "x", [], { ...info, v: 2 }, { ...info, at: "yesterday" }, { ...info, at: undefined }, { ...info, tech: {} }]) expect(readProjectInfo(bad)).toBeNull();
    const long = { ...info, tech: [...Array(L.tech + 5)].map((_, i) => ({ kind: "tool", name: i ? `t${i}` : "x".repeat(L.name + 1), versions: Array(L.few + 3).fill("1"), from: [] })) };
    const read = readProjectInfo(long)!;
    expect(read.tech).toHaveLength(L.tech - 1);
    expect(read.tech[0]).toEqual({ kind: "tool", name: "t1", versions: Array(L.few).fill("1"), from: [] });
  });
});
