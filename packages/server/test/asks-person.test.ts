import { describe, expect, it } from "vitest";
import { asksPerson } from "../src/runners/runs.ts";

describe("whether a chat's last message asks something", () => {
  it("does when it ends with a question mark, whatever marks close it", () => {
    for (const t of ["May I go on?", "**May I go on?**", "(or this one?)", '"Red?"', "Kırmızı mı?»", "Go on? ", "Go on?\n\n", "Go on? *)", "Go on?_ \n", "?", "Which one?\n```sh\nls\n```"]) expect(asksPerson(t), t).toBe(true);
    for (const t of ["", undefined, "Done.", "Shall I? I did.", "Go on? x", "Go on?.", "Go on? * * ", "Go on?`", "a?b", "*)"]) expect(asksPerson(t), String(t)).toBe(false);
  });

  it("reads a text as the plain expression does", () => {
    const pieces = ["?", "??", " ", "\n", "\t", "\u2028", "\u00a0", "*", "**", "_", ")", '"', "'", "»", "a", ".", "`"];
    let seed = 7;
    const next = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;
    for (let i = 0; i < 20_000; i += 1) {
      const t = Array.from({ length: next(10) }, () => pieces[next(pieces.length)]).join("");
      expect(asksPerson(t), JSON.stringify(t)).toBe(/\?\s*[*_)"'»]*\s*$/.test(t.replace(/```[\s\S]*?```/g, "").trim()));
    }
  });

  // Each of the first two took more than a minute; now it is milliseconds.
  const N = 200_000;
  it.each([
    ["spaces after a question mark, and a letter", `Done?${" ".repeat(N)}x`],
    ["new lines after a question mark, and a letter", `Done?${"\n".repeat(N)}x`],
    ["question marks", `${"?".repeat(N)}x`],
    ["question marks with spaces", `${"? ".repeat(N / 2)}x`],
    ["closing marks", `Done?${"*)".repeat(N / 2)}x`],
    ["closing marks with spaces", `Done?${"* ".repeat(N / 2)}`],
  ])("takes no longer than its length asks for: %s", (_, text) => {
    const from = performance.now();
    expect(asksPerson(text)).toBe(false);
    expect(performance.now() - from).toBeLessThan(2000);
  });
});
