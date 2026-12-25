import { describe, expect, it } from "vitest";
import { extractProjectJson } from "../src/authoring.ts";
import { jsonObjectsIn, looseReport, parseReports, reportBlocks, withoutReports } from "../src/io.ts";
import { neededPermission } from "../src/permissions.ts";
import { waitsForPerson } from "../src/person.ts";
import { permissionVerdict } from "../src/steps.ts";
import { fencedBlocks, partsAtMarks, withoutTrailing } from "../src/text.ts";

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
      expect(withoutTrailing(t, /[/\s]/)).toBe(t.replace(/[/\s]+$/, ""));
    }
  });

  it("parted at its marks", () => {
    const said = (parts: string[]) => parts.map((p) => p.trim()).filter(Boolean);
    for (const t of texts([".", "..", ",", ":", ";", "!", "?", "\n", "\n\n", " ", "\t", "\u2028", "\u00a0", "a", "b c", "1.2"], 20_000)) expect(said(partsAtMarks(t)), JSON.stringify(t)).toEqual(said(t.split(/[.;!?\n,:]+(?=\s|$)|\n+/)));
    expect(said(partsAtMarks("Version 1.2 is at 3:45, see a.b/c?d. Done...\nWhat now?!"))).toEqual(["Version 1.2 is at 3:45", "see a.b/c?d", "Done", "What now"]);
    // Marks that a word follows at once part nothing, but for a new line among them.
    expect(said(partsAtMarks("a...b"))).toEqual(["a...b"]);
    expect(said(partsAtMarks("a..\n..b"))).toEqual(["a", "..b"]);
  });

  it("fenced blocks", () => {
    let found = 0;
    for (const t of texts(["```aitrack-report", "```", "\n", " ", "{", "a"], 20_000)) {
      const plain = [...t.matchAll(/```aitrack-report\s*\n([\s\S]*?)```/g)].map((m) => m[1]);
      expect(fencedBlocks(t, /```aitrack-report\s*\n/g, "```"), JSON.stringify(t)).toEqual(plain);
      // Without a string in it a report ends where it always did.
      expect(reportBlocks(t).flatMap((b) => (b.open ? [] : [b.body])), JSON.stringify(t)).toEqual(plain);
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

describe("a report with a fence in its words", () => {
  const F = "```";
  const fence = (body: string) => `${F}aitrack-report\n${body}\n${F}`;
  const report = (summary: string, task = "T1") => ({ task, status: "done" as const, summary });

  it("is read whole, on one line or many, and the words around it stay", () => {
    for (const summary of [`A line like ${F}npm test${F} hung it.`, `${F}`, `ends with ${F}`, `${F}aitrack-report\n{"task":"T9","status":"failed"}\n${F}`, `a \\" quote, a \\ and\n${F}ts\nx\n${F}\n`, `odd: ${F} once`]) {
      const r = { ...report(summary), issues: [{ title: `See ${F}`, fix: `Run ${F}npm ci${F}` }] };
      for (const json of [JSON.stringify(r), JSON.stringify(r, null, 2), JSON.stringify([r])]) {
        const text = `Done.\n${fence(json)}\nBye?`;
        expect(parseReports(text), json).toEqual({ reports: [r], errors: [] });
        expect(withoutReports(text), json).toBe("Done.\n\nBye?");
      }
      // The block ends on the report's own line, or is not ended at all.
      expect(parseReports(`Done.\n${F}aitrack-report\n${JSON.stringify(r)}${F}`).reports).toEqual([r]);
      expect(parseReports(`Done.\n${F}aitrack-report\n${JSON.stringify(r)}`).reports).toEqual([r]);
    }
  });

  it("does not take the next block with it, nor code between them", () => {
    const [a, b] = [report(`one ${F} two`), report("three", "T2")];
    const text = `First\n${fence(JSON.stringify(a))}\n${F}sh\nls\n${F}\n${fence(JSON.stringify(b))}\n${fence("task: T3\nstatus: done\nsummary: four")}`;
    expect(parseReports(text)).toEqual({ reports: [a, b, report("four", "T3")], errors: [] });
    expect(withoutReports(text)).toBe(`First\n\n${F}sh\nls\n${F}\n\n`);
  });

  it("ends key: value lines at the first fence, as before", () => {
    expect(parseReports(`${fence('status: done\ntask: T1\nsummary: "one"')}\nsummary: two`).reports).toEqual([report("one")]);
    expect(parseReports(`${F}aitrack-report\ntask: T1\nstatus: done${F} and more`).reports).toEqual([{ task: "T1", status: "done" }]);
  });

  it("is still an error when the JSON is cut or broken, and the next report still counts", () => {
    const good = fence(JSON.stringify(report("good", "T2")));
    const whole = JSON.stringify(report(`a ${F}b${F} c`));
    const broken = {
      "cut in a string": fence(whole.slice(0, whole.indexOf(" c"))),
      "cut in a string, on one line": `${F}aitrack-report\n{"task":"T1","status":"done","summary":"x${F}`,
      "cut after a string": fence('{"task":"T1","status":"done"'),
      "a comma is missing": fence(`{"task":"T1","status":"done","summary":"a ${F} b" "pr":"x"}`),
      "a quote is missing": fence('{"task":"T1","status":"done,"summary":"x"}'),
      "a new line in a string": fence(`{"task":"T1","status":"done","summary":"a ${F}\nb"}`),
    };
    for (const [what, block] of Object.entries(broken)) {
      const alone = parseReports(`Done.\n${block}`);
      expect(alone.reports, what).toEqual([]);
      expect(alone.errors[0], what).toMatch(/^Not valid JSON: /);
      const two = parseReports(`${block}\n${good}`);
      expect(two.reports, what).toEqual([report("good", "T2")]);
      expect(two.errors, what).toHaveLength(1);
    }
    // The whole message ends in the middle of it.
    for (let end = 1; end < whole.length; end += 1) expect(parseReports(`${F}aitrack-report\n${whole.slice(0, end)}`).reports, whole.slice(0, end)).toEqual([]);
  });
});

describe("the tasks that a report waits for", () => {
  it("are read with or without spaces, brackets and quotes", () => {
    const read = (value: string) => looseReport(`status: blocked\nwaitingFor: ${value}`)!.waitingFor;
    for (const value of ["T1, T2", "T1,T2", "[T1 ,\tT2]", "['T1', 'T2']", ", T1,, T2 ,", "\n- T1\n- T2"]) expect(read(value), value).toEqual(["T1", "T2"]);
    expect(read("[]")).toEqual([]);
  });
});

describe("a long text takes no longer than its length asks for", () => {
  const N = 200_000;
  const block = (body: string) => `\`\`\`aitrack-report\n${body}`;
  const verdict = (tool: string, input: Record<string, unknown>) => permissionVerdict(tool, input, ["/w"]);
  const cases: Record<string, () => unknown> = {
    "a block that is not closed": () => parseReports(block("\n ".repeat(N / 2))),
    "strings without an end": () => parseReports(block('{"'.repeat(N / 2))),
    "blocks with strings without an end": () => parseReports(`x\`\`\`aitrack-report\n{"\`\`\`y`.repeat(N / 25)),
    "blocks with a fence in a string": () => parseReports(`${block('{"a":"```"}')}\n\`\`\`\n`.repeat(N / 40)),
    "a value": () => parseReports(block(`status:${" ".repeat(N)}x\u2028x\n\`\`\``)),
    "an entry of a list": () => parseReports(block(`facts: a\n-${" ".repeat(N)}x\u2028x\n\`\`\``)),
    "the tasks it waits for": () => ["", "\u2028", ","].map((x) => looseReport(`status: blocked\nwaitingFor: T1${" ".repeat(N)}${x}T2`)),
    "a row of marks": () => [".", "?", ".\n", ". ", ",x"].map((m) => [partsAtMarks(`a${m.repeat(N / m.length)}x`), waitsForPerson(`Done ${m.repeat(N / m.length)}x`)]),
    "one long word": () => ["a", "şman", "x.", "denemeni"].map((w) => waitsForPerson(`senin ${w.repeat(N / w.length)} bekledim`)),
    "a line of spaces": () => ["\u2028", "\u2028x", "x"].map((x) => looseReport(`status:${" ".repeat(N)}${x}\n${" ".repeat(N)}${x}\nfacts:\n-${" ".repeat(N)}${x}\n${" ".repeat(N)}-${x}`)),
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
