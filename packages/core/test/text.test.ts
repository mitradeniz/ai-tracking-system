import { describe, expect, it } from "vitest";
import { extractProjectJson } from "../src/authoring.ts";
import { jsonObjectsIn, looseReport, parseReports } from "../src/io.ts";
import { neededPermission } from "../src/permissions.ts";
import { permissionVerdict } from "../src/steps.ts";
import { fencedBlocks, withoutTrailing } from "../src/text.ts";

// Texts that chats write: read as before, and in a time that grows with their length and no faster.

/** Texts put together from these pieces, the same ones each time. */
function* texts(pieces: string[], count: number): Generator<string> {
  let seed = 7;
  const next = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;
  for (let i = 0; i < count; i += 1) yield Array.from({ length: next(14) }, () => pieces[next(pieces.length)]).join("");
}

describe("reads a text as the plain expression does", () => {
  it("without what it ends with", () => {
    for (const t of texts(["/", "//", "a", ".", " ", "\n"], 5000)) {
      expect(withoutTrailing(t, "/")).toBe(t.replace(/\/+$/, ""));
      expect(withoutTrailing(t, ".")).toBe(t.replace(/[.]+$/, ""));
    }
  });

  it("fenced blocks", () => {
    let found = 0;
    for (const t of texts(["```aitrack-report", "```", "\n", " ", "{", "a"], 20_000)) {
      const plain = [...t.matchAll(/```aitrack-report\s*\n([\s\S]*?)```/g)].map((m) => m[1]);
      expect(fencedBlocks(t, /```aitrack-report\s*\n/g, "```"), JSON.stringify(t)).toEqual(plain);
      found += plain.length;
    }
    expect(found).toBeGreaterThan(1000);
  });

  it("the document in an AI's answer", () => {
    const plain = (answer: string) => {
      const fenced = [...answer.matchAll(/```(?:json|aitrack)?\s*\n([\s\S]*?)\n```/g)].map((m) => m[1]!.trim());
      for (const c of [...fenced.filter((f) => f.startsWith("{")), answer]) {
        const text = c.slice(c.indexOf("{"), c.lastIndexOf("}") + 1);
        if (!c.includes("{") || !text) continue;
        try {
          JSON.parse(text);
          return text;
        } catch {
          // The next one.
        }
      }
      return undefined;
    };
    let found = 0;
    for (const t of texts(["```json", "```", "\n", "\n", " ", '{"a":1}', "{", "x"], 20_000)) {
      const want = plain(t);
      if (want === undefined) continue;
      expect(extractProjectJson(t), JSON.stringify(t)).toBe(want);
      found += 1;
    }
    expect(found).toBeGreaterThan(1000);
  });

  it("what a command must not do on its own", () => {
    const risky = /\bPath\([^)]*\)\.unlink\b|(?:curl|wget)[^\n|]*\|\s*(?:sh|bash|zsh|python3?)\b/;
    let found = 0;
    for (const t of texts(["Path(", ")", ".unlink", "curl", "wget", " ", "|", "sh", "\n", "a"], 60_000)) {
      if (!risky.test(t)) continue;
      expect(permissionVerdict("Bash", { command: `echo ${t}` }, ["/w"]).allow, JSON.stringify(t)).toBe(false);
      found += 1;
    }
    expect(found).toBeGreaterThan(1000);
  });
});

it("reads a value with a line separator in it whole", () => {
  expect(looseReport("status: done\nsummary: one\u2028two\nfacts:\n- a\u2028b\n- c")).toEqual({ status: "done", summary: "one\u2028two", facts: ["a\u2028b", "c"] });
});

it("finds an object inside something that is none", () => {
  expect(jsonObjectsIn('{ not { json {"task":"T1"} } }').map((o) => o.value)).toEqual([{ task: "T1" }]);
});

describe("a long text takes no longer than its length asks for", () => {
  const N = 200_000;
  const block = (body: string) => `\`\`\`aitrack-report\n${body}`;
  const verdict = (tool: string, input: Record<string, unknown>) => permissionVerdict(tool, input, ["/w"]);
  const cases: Record<string, () => unknown> = {
    "a block that is not closed": () => parseReports(block("\n ".repeat(N / 2))),
    "a value": () => parseReports(block(`status:${" ".repeat(N)}x\u2028x\n\`\`\``)),
    "an entry of a list": () => parseReports(block(`facts: a\n-${" ".repeat(N)}x\u2028x\n\`\`\``)),
    "a list": () => parseReports(block(`status: done\nfacts:\n${"- a\n".repeat(N / 4)}\n\`\`\``)),
    "braces": () => parseReports("{".repeat(N / 2) + "}".repeat(N / 2)),
    "an AI's answer": () => extractProjectJson(`\`\`\`\n${"\n ".repeat(N / 2)}`),
    "a folder": () => neededPermission({ title: "a", detail: `sandbox denied outside /tmp/${".".repeat(N)}x` }, "codex"),
    "a file's path": () => verdict("Write", { file_path: `/${"/".repeat(N)}x` }),
    "a command's path": () => verdict("Bash", { command: `cat /a${"/".repeat(N)}x` }),
    "a command's words": () => [verdict("Bash", { command: `ls ${"curl".repeat(N / 4)}` }), verdict("Bash", { command: `ls ${"Path(".repeat(N / 5)}` })],
  };
  // Each took more than ten seconds; now it is milliseconds.
  it.each(Object.keys(cases))("%s", (name) => {
    const from = performance.now();
    cases[name]!();
    expect(performance.now() - from).toBeLessThan(2000);
  });
});
