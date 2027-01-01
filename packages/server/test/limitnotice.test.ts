import { describe, expect, it } from "vitest";
import { Screen } from "../src/runners/inputline.ts";
import { limitNotice } from "../src/runners/limitnotice.ts";

const RULE = "─".repeat(100);
const INPUT = [RULE, "❯ ", RULE];
const shown = (...rows: string[]) => {
  const screen = new Screen(40, 100);
  screen.feed(rows.join("\r\n"));
  return limitNotice(screen);
};

describe("Claude Code's notice of its plan's limit, on its screen", () => {
  it("knows the notice of now, in the forms Claude Code has for it", () => {
    expect(shown("  ⎿  You've hit your 5-hour limit · resets 3:30am (Europe/Istanbul)")).toEqual({ hit: "You've hit your 5-hour limit · resets 3:30am (Europe/Istanbul)" });
    expect(shown("❯ go", "  ⎿  You've hit your weekly limit · resets Dec 22 at 10am (Europe/Istanbul)", "", ...INPUT, "  ? for shortcuts").hit).toBe(
      "You've hit your weekly limit · resets Dec 22 at 10am (Europe/Istanbul)",
    );
    expect(shown("⏺ I look at it.", "", ...INPUT, "  ⚠ Usage limit reached · limit resets 3:30am", "  Continuing automatically at 3:30am · Esc to cancel · /usage-credits to continue now")).toEqual({
      hit: "Usage limit reached · limit resets 3:30am",
      autoContinue: true,
    });
    expect(shown("  ⎿  You've hit your 5-hour limit · resets 9pm", "", "∷ Usage limit reached · set to continue automatically at 9pm", "", ...INPUT, "  ? for shortcuts")).toMatchObject({ autoContinue: true, hit: expect.stringContaining("9pm") });
    // It works until the limit is used up, and says so below its input line.
    expect(shown("⏺ Bash(ls)", "  ⎿  a", "", ...INPUT, "  ⚠ Usage limit reached · wrapping up · limit resets 5:40pm · /upgrade to keep using Claude Code").hit).toContain("resets 5:40pm");
  });

  it("takes nothing of the conversation for one", () => {
    const nothing: Record<string, string[]> = {
      "a diff": ["⏺ Update(a.ts)", "  ⎿  Updated a.ts", '      106 +    const notice = "Usage limit reached · limit resets 5:40pm";'],
      "a diff's wrapped row": ["⏺ Update(a.ts)", "  ⎿  Updated a.ts", "          +You've hit your 5-hour limit · resets 5:40pm"],
      "a command's output": ["⏺ Bash(cat notes)", "  ⎿  You've hit your 5-hour limit · resets 5:40pm", "     ⚠ Usage limit reached · limit resets 5:40pm"],
      "a connector's output": ["⏺ notes - read (MCP)(id: 1)", "  ⎿  Usage limit reached · limit resets 5:40pm"],
      "the output of the person's own command": ["! cat notes", "  ⎿  You've hit your 5-hour limit · resets 5:40pm"],
      "a quote": ["⏺ The window says:", "", '  "You\'ve hit your 5-hour limit · resets 5:40pm"', "  ⚠ Usage limit reached · limit resets 5:40pm"],
      "a sentence": ["⏺ Usage limit reached is what it looks for, and it resets at 5:40pm."],
      "a message": ["❯ Usage limit reached · limit resets 5:40pm"],
      "its draft": ["⏺ Done.", "", RULE, "❯ Usage limit reached · limit resets 5:40pm", RULE],
      "an earlier limit": ["  ⎿  You've hit your 5-hour limit · resets 9pm", "", "∷ Usage limit reached · set to continue automatically at 9pm", "", "∷ Usage limit reset · Continuing automatically", "", "⏺ I go on.", "", ...INPUT],
      "an earlier limit, and a message since": ["  ⎿  You've hit your 5-hour limit · resets 9pm", "", "❯ go on", "", ...INPUT],
    };
    for (const [what, rows] of Object.entries(nothing)) expect([what, shown(...rows)]).toEqual([what, {}]);
  });
});
