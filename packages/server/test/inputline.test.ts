import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { holdsMessage, inputLine, Screen } from "../src/runners/inputline.ts";
import { redrawTty, ttySize } from "../src/runners/terminal.ts";

interface Recording {
  rows: number;
  cols: number;
  steps: [step: string, drawn: string][];
}
const recorded = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "claude-input-line.json"), "utf8")) as Record<"normal" | "fullScreen", Recording>;

const words = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `word${from + i}`).join(" ");
/** What the line holds after each step: its text, "!" in front of a shell command, "+" behind it when another text is put aside. */
const holds: Record<string, string | null> = {
  start: "",
  "half a text": "half a text",
  "put aside": "+",
  two: "two+",
  deleted: "+",
  "brought back": "half a text",
  "deleted again": "",
  "!": "!",
  "! and spaces": "!  ",
  erased: "",
  "!echo x": "!echo x",
  "pasted behind it": "!echo xPasted words",
  "taken back": "!echo x",
  "shell command put aside": "+",
  "pasted lines": "[Pasted text #1 +3 lines]+",
  "taken back again": "+",
  "taken back once more": "+",
  "long paste": "[Pasted text #2 +19 lines]+",
  "long paste taken back": "+",
  transcript: null,
  "transcript closed": "+",
  search: null,
  "search closed": "+",
};
const read = (s: Screen) => {
  const line = inputLine(s);
  return line && `${line.shell ? "!" : ""}${line.text}${" ".repeat(line.spaces)}${line.aside ? "+" : ""}`;
};

describe("the input line of a Claude Code window", () => {
  for (const mode of ["normal", "fullScreen"] as const) {
    it(`is read from what Claude Code draws (${mode})`, () => {
      const { rows, cols, steps } = recorded[mode];
      const whole = new Screen(rows, cols);
      // The same, as it comes through a pipe: in pieces that end anywhere.
      const pieces = new Screen(rows, cols);
      expect(whole.whole).toBe(false);
      for (const [step, drawn] of steps) {
        whole.feed(drawn);
        for (let i = 0; i < drawn.length; i += 7) pieces.feed(drawn.slice(i, i + 7));
        expect(whole.whole).toBe(true);
        for (const s of [whole, pieces]) {
          if (step === "longer than the window") {
            // Only its end is in sight.
            const line = inputLine(s)!;
            expect(line.cut).toBe(true);
            expect(line.text).toMatch(/word108 word109$/);
            expect(holdsMessage(line, words(0, 110))).toBe(true);
            expect(holdsMessage(line, words(0, 90))).toBe(false);
          } else expect(read(s), step).toBe(holds[step]);
        }
      }
    });
  }

  it("does not count as known when the output starts inside a session, until all of it is drawn again", () => {
    const { rows, cols, steps } = recorded.normal;
    const s = new Screen(rows, cols);
    for (const [, drawn] of steps.slice(9, 12)) s.feed(drawn);
    expect(s.whole).toBe(false);
    // Claude Code turns pastes on again now and then: that is no new start.
    s.feed("\x1b[?2004h");
    expect(s.whole).toBe(false);
    const rule = "─".repeat(cols);
    s.feed(`\x1b[H${"\x1b[2K\x1b[1B".repeat(rows)}\x1b[H${rule}\r\r\n❯\xa0left here\r\r\n${rule}\r\r\n  ? for shortcuts\r\x1b[2A`);
    expect(s.whole).toBe(true);
    expect(read(s)).toBe("left here");
  });

  it("is told from a hint, from a question and from the conversation above it", () => {
    const rule = "─".repeat(40);
    const shows = (screen: string) => {
      const s = new Screen(12, 40);
      s.feed(`\x1b[?2004h${screen}`);
      return read(s);
    };
    // Older versions draw the cursor themselves: on nothing, on the hint, or on the last letter of a text.
    expect(shows(`${rule}\r\n❯\xa0\x1b[7m \x1b[27m\r\n${rule}\r\n  ? for shortcuts\x1b[2A\x1b[3G`)).toBe("");
    expect(shows(`${rule}\r\n❯\xa0\x1b[7mT\x1b[27m\x1b[2mry "fix it"\x1b[22m\r\n${rule}\r\n  ? for shortcuts\x1b[2A\x1b[3G`)).toBe("");
    expect(shows(`${rule}\r\n❯\xa0ye\x1b[7ms\x1b[27m\r\n${rule}\r\n  ? for shortcuts\x1b[2A\x1b[3G`)).toBe("yes");
    expect(shows(`${rule}\r\n❯\xa0\x1b[7my\x1b[27m\r\n${rule}\r\n  ? for shortcuts\x1b[2A\x1b[3G`)).toBe("y");
    // A text that looks like a rule or a sign is a text.
    expect(shows(`${rule}\r\n❯\xa0a\r\n  ────────────\r\n  ! b\r\n${rule}\r\n  x\x1b[2A`)).toBe("a\n────────────\n! b");
    // A message of the conversation has the same sign, but no rules around it.
    expect(shows(`❯ an earlier message\r\n\r\n⏺ OK\r\n${rule}\r\n Do you want to proceed?\r\n ❯ 1. Yes\r\n   2. No\x1b[1A`)).toBe(null);
    // The cursor is somewhere else: what is typed does not go into the line.
    expect(shows(`${rule}\r\n❯\xa0\r\n${rule}\r\n  search prompts: `)).toBe(null);
    expect(shows("")).toBe(null);
    // Words of the conversation about a text put aside are not Claude Code's note of one.
    expect(shows(`⏺ It says draft stashed\r\n\r\n${rule}\r\n❯\xa0a\r\n${rule}\r\n  ? for shortcuts\x1b[2A`)).toBe("a");
  });

  it("keeps to what a terminal does with scrolling, wide signs and rows that are full", () => {
    const s = new Screen(3, 8);
    s.feed("one\r\ntwo\r\nthree\r\nfour");
    expect([0, 1, 2].map((y) => s.row(y))).toEqual(["two", "three", "four"]);
    // A full row does not start the next one until something is written.
    s.feed("\x1b[2J\x1b[H12345678\r\nab");
    expect([0, 1, 2].map((y) => s.row(y))).toEqual(["12345678", "ab", ""]);
    s.feed("\x1b[2J\x1b[H12345678x");
    expect([s.row(0), s.row(1)]).toEqual(["12345678", "x"]);
    // Two cells each: the column after them is the fifth.
    s.feed("\x1b[2J\x1b[H漢👍x\x1b[5Gy\x1b(B\x1b]0;a title\x07");
    expect(s.row(0)).toBe("漢👍y");
    s.feed("\x1b[2J\x1b[Habcdef\x1b[3G\x1b[2P\x1b[1@\x1b[38;2;7;2;7mz");
    expect(s.row(0)).toBe("abzef");
    expect(s.written(0, 0)).toEqual({ text: "abzef", hint: false, cursor: false });
  });

  it("holds a message only when nothing stands in front of it", () => {
    const line = (text: string, more = {}) => ({ text, shell: false, spaces: 0, aside: false, cut: false, ...more });
    const message = "Yes: go on\n\twith the first one, please, and tell me when";
    expect(holdsMessage(line("Yes: go on\n    with the first one,\nplease, and tell me when"), message)).toBe(true);
    expect(holdsMessage(line("half a textYes: go on"), message)).toBe(false);
    expect(holdsMessage(line("Yes: go on", { shell: true }), message)).toBe(false);
    expect(holdsMessage(line("[Pasted text #3 +12 lines]"), message)).toBe(true);
    expect(holdsMessage(line("[Pasted text #3 +12 lines]", { shell: true }), message)).toBe(false);
    expect(holdsMessage(line("half [Pasted text #3 +12 lines]"), message)).toBe(false);
    expect(holdsMessage(line("👍"), "👍")).toBe(true);
    expect(holdsMessage(line("x👍"), "👍")).toBe(false);
    expect(holdsMessage(line(""), message)).toBe(false);
  });
});

describe("the size of a window", () => {
  it("is read from its tty, and made one row higher for a moment so that everything is drawn anew", async () => {
    const ran: string[] = [];
    const run = async (command: string, args: string[]) => {
      ran.push([command, ...args].join(" "));
      return "40 120\n";
    };
    expect(await ttySize("/dev/ttys003", run)).toEqual({ rows: 40, cols: 120 });
    await redrawTty("/dev/ttys003", { rows: 40, cols: 120 }, 1, run);
    expect(ran).toEqual(["stty -f /dev/ttys003 size", "stty -f /dev/ttys003 rows 41", "stty -f /dev/ttys003 rows 40"]);
    expect(await ttySize("/dev/ttys003", async () => "")).toBeNull();
    // It gets its own size back, whatever happens in between.
    ran.length = 0;
    await expect(redrawTty("/dev/ttys003", { rows: 40, cols: 120 }, 1, async (c, a) => (ran.push(a.at(-1)!), a.at(-1) === "41" ? Promise.reject(new Error("gone")) : ""))).rejects.toThrow("gone");
    expect(ran).toEqual(["41", "40"]);
  });
});
