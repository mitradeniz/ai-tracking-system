/**
 * The line a Claude Code window takes messages on, as the window shows it now.
 *
 * What is typed into a window is added to what stands there already: a text the person left there would go
 * out in front of the tracker's message, and a single "!" would make a shell command of it. So the tracker
 * looks at that line before it types and before it presses Enter. Claude Code draws only what changes, with
 * cursor moves, so the line cannot be found in the last output alone: the output is played on a small
 * terminal, and the line is read from that.
 */

const DIM = 1;
const INVERSE = 2;

const CSI = /\x1b\[([0-?]*)[ -/]*([@-~])/y;
/** Titles, links and other strings for the terminal: nothing of them is on the screen. */
const STRING = /\x1b[\]PX^_][^\x07\x1b]*(?:\x07|\x1b\\)/y;
/** Other short sequences: a character set, saving the cursor, a line back. */
const SHORT = /\x1b(?:[ -/]+[0-~]|[0-OQ-WYZ\\`-~])/y;
/** Longest start of a sequence that is kept for the next output. */
const UNFINISHED = 4096;

const TWO_CELLS = /^[\p{Emoji_Presentation}\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u;
const NO_CELL = /^[\p{M}\u200b-\u200f\u2060\ufe00-\ufe0f]/u;

/** What a terminal of a size shows after some output, as far as Claude Code's screen needs it. */
export class Screen {
  x = 0;
  /** It starts at the bottom, where a window that has run for a while draws: its output may not start with its first line. */
  y: number;
  private chars: string[][];
  private marks: number[][];
  private mark = 0;
  private kept: [number, number];
  private top = 0;
  private bottom: number;
  private rest = "";
  /** Rows whose whole content is known: drawn or emptied since the output began. */
  private known: boolean[];
  private wrote = false;

  constructor(
    readonly rows: number,
    readonly cols: number,
  ) {
    this.y = this.bottom = rows - 1;
    this.kept = [0, this.y];
    this.chars = Array.from({ length: rows }, () => this.blank(" "));
    this.marks = Array.from({ length: rows }, () => this.blank(0));
    this.known = new Array<boolean>(rows).fill(false);
  }

  /** Whether all of the screen is known. Not so when the output does not begin where the session did, until it was drawn anew. */
  get whole(): boolean {
    return this.known.every(Boolean);
  }

  private blank<T>(value: T): T[] {
    return new Array<T>(this.cols).fill(value);
  }

  /** A row's text, spaces at its end left out. */
  row(y: number): string {
    return (this.chars[y] ?? []).join("").trimEnd();
  }

  /** What of a row is not dim (Claude Code's own hints are). `cursor`: only one cell, the cursor drawn on a hint. */
  written(y: number, from: number): { text: string; hint: boolean; cursor: boolean } {
    let text = "";
    let hint = false;
    let plain = false;
    for (let x = from; x < this.cols; x += 1) {
      const c = this.chars[y]![x]!;
      const mark = this.marks[y]![x]!;
      if (mark & DIM) {
        hint ||= c.trim() !== "";
        continue;
      }
      text += c;
      if (c.trim() && !(mark & INVERSE)) plain = true;
    }
    return { text: text.trimEnd(), hint, cursor: !plain && [...text.trim()].length === 1 };
  }

  feed(output: string): void {
    const t = this.rest + output;
    this.rest = "";
    let i = 0;
    while (i < t.length) {
      const code = t.charCodeAt(i);
      if (code === 0x1b) {
        const next = this.sequence(t, i);
        if (next === i) {
          // Its end is still to come, or it is none.
          if (t.length - i < UNFINISHED) {
            this.rest = t.slice(i);
            return;
          }
          i += 1;
        } else i = next;
      } else if (code < 0x20 || code === 0x7f) {
        if (code === 0x0d) this.x = 0;
        else if (code === 0x0a) this.down();
        else if (code === 0x08) this.x = Math.max(0, Math.min(this.x, this.cols - 1) - 1);
        else if (code === 0x09) this.x = Math.min(this.cols - 1, (Math.floor(this.x / 8) + 1) * 8);
        i += 1;
      } else {
        const c = code < 0x80 ? t[i]! : String.fromCodePoint(t.codePointAt(i)!);
        this.put(c);
        i += c.length;
      }
    }
  }

  private put(c: string): void {
    const plain = c.charCodeAt(0) < 0x300;
    if (!plain && NO_CELL.test(c)) return;
    const width = !plain && TWO_CELLS.test(c) ? 2 : 1;
    if (this.x + width > this.cols) {
      this.x = 0;
      this.down();
    }
    this.wrote = true;
    this.chars[this.y]![this.x] = c;
    this.marks[this.y]![this.x] = this.mark;
    if (width === 2 && this.x + 1 < this.cols) {
      this.chars[this.y]![this.x + 1] = "";
      this.marks[this.y]![this.x + 1] = this.mark;
    }
    this.x += width;
  }

  /** The next row; at the last one everything moves up. */
  private down(): void {
    if (this.y === this.bottom) this.scroll(this.top, 1);
    else if (this.y < this.rows - 1) this.y += 1;
  }

  /** Moves the rows from one on up (down when negative), within the part that scrolls. */
  private scroll(from: number, by: number): void {
    const count = Math.min(Math.abs(by), this.bottom - from + 1);
    for (let n = 0; n < count; n += 1) {
      const [out, into] = by > 0 ? [from, this.bottom] : [this.bottom, from];
      this.chars.splice(out, 1);
      this.marks.splice(out, 1);
      this.chars.splice(into, 0, this.blank(" "));
      this.marks.splice(into, 0, this.blank(0));
      this.known.splice(out, 1);
      this.known.splice(into, 0, true);
    }
  }

  private wipe(y: number, from = 0, to = this.cols): void {
    this.chars[y]!.fill(" ", from, to);
    this.marks[y]!.fill(0, from, to);
    if (from === 0 && to >= this.cols) this.known[y] = true;
  }

  private wipeAll(): void {
    for (let y = 0; y < this.rows; y += 1) this.wipe(y);
  }

  /** Carries out the sequence at a place; gives where it ends, or the same place when it is not whole. */
  private sequence(t: string, at: number): number {
    for (const kind of [CSI, STRING, SHORT]) {
      kind.lastIndex = at;
      const m = kind.exec(t);
      if (!m) continue;
      if (kind === CSI) this.control(m[1]!, m[2]!);
      else if (m[0] === "\x1b7") this.kept = [this.x, this.y];
      else if (m[0] === "\x1b8") [this.x, this.y] = this.kept;
      else if (m[0] === "\x1bM") {
        if (this.y === this.top) this.scroll(this.top, -1);
        else this.y = Math.max(0, this.y - 1);
      }
      return kind.lastIndex;
    }
    return at;
  }

  private control(params: string, final: string): void {
    if (/^[<=>?]/.test(params)) {
      // Another screen (full screen mode) starts empty.
      if (/^\?(?:1049|1047|47)$/.test(params) && (final === "h" || final === "l")) this.wipeAll();
      // Claude Code turns pastes on as it starts, before it draws anything: what comes is all it draws.
      else if (params === "?2004" && final === "h" && !this.wrote) this.known.fill(true);
      return;
    }
    const n = params.split(";").map((p) => Number.parseInt(p, 10) || 0);
    const by = Math.max(1, n[0]!);
    const col = Math.min(this.x, this.cols - 1);
    const y = this.y;
    switch (final) {
      case "A": this.y = Math.max(0, y - by); this.x = col; break;
      case "B": case "e": this.y = Math.min(this.rows - 1, y + by); this.x = col; break;
      case "C": case "a": this.x = Math.min(this.cols - 1, col + by); break;
      case "D": this.x = Math.max(0, col - by); break;
      case "E": this.y = Math.min(this.rows - 1, y + by); this.x = 0; break;
      case "F": this.y = Math.max(0, y - by); this.x = 0; break;
      case "G": case "`": this.x = Math.min(this.cols, by) - 1; break;
      case "d": this.y = Math.min(this.rows, by) - 1; break;
      case "H": case "f":
        this.y = Math.min(this.rows, by) - 1;
        this.x = Math.min(this.cols, Math.max(1, n[1] ?? 1)) - 1;
        break;
      case "J":
        if (n[0]! >= 2) this.wipeAll();
        else if (n[0] === 1) {
          for (let r = 0; r < y; r += 1) this.wipe(r);
          this.wipe(y, 0, col + 1);
        } else {
          this.wipe(y, this.x);
          for (let r = y + 1; r < this.rows; r += 1) this.wipe(r);
        }
        break;
      case "K": this.wipe(y, n[0] ? 0 : this.x, n[0] === 1 ? col + 1 : this.cols); break;
      case "X": this.wipe(y, col, Math.min(this.cols, col + by)); break;
      case "@": case "P":
        for (const [cells, empty] of [[this.chars[y]!, " "], [this.marks[y]!, 0]] as [unknown[], unknown][]) {
          for (let k = 0; k < Math.min(by, this.cols - col); k += 1) {
            if (final === "P") { cells.splice(col, 1); cells.push(empty); } else { cells.splice(col, 0, empty); cells.pop(); }
          }
        }
        break;
      case "S": this.scroll(this.top, by); break;
      case "T": this.scroll(this.top, -by); break;
      case "L": if (y >= this.top && y <= this.bottom) this.scroll(y, -by); break;
      case "M": if (y >= this.top && y <= this.bottom) this.scroll(y, by); break;
      case "r":
        this.top = Math.min(this.rows, by) - 1;
        this.bottom = n[1] ? Math.min(this.rows, n[1]) - 1 : this.rows - 1;
        if (this.top >= this.bottom) [this.top, this.bottom] = [0, this.rows - 1];
        this.x = 0;
        this.y = 0;
        break;
      case "s": this.kept = [this.x, y]; break;
      case "u": [this.x, this.y] = this.kept; break;
      case "m": this.style(n); break;
      default:
    }
  }

  private style(n: number[]): void {
    for (let i = 0; i < n.length; i += 1) {
      const p = n[i]!;
      if (p === 0) this.mark = 0;
      else if (p === 2) this.mark |= DIM;
      else if (p === 22) this.mark &= ~DIM;
      else if (p === 7) this.mark |= INVERSE;
      else if (p === 27) this.mark &= ~INVERSE;
      // A colour's own numbers are no styles.
      else if (p === 38 || p === 48 || p === 58) i += n[i + 1] === 2 ? 4 : 2;
    }
  }
}

export interface InputLine {
  /** What stands there and was not sent; "" when there is nothing but Claude Code's own hint. */
  text: string;
  /** A "!" was typed first: what is sent from there runs as a shell command. */
  shell: boolean;
  /** Spaces in front of the cursor on a line with nothing else. */
  spaces: number;
  /** A text is put aside already (Ctrl+S, "draft stashed"): another one put aside would take its place. */
  aside: boolean;
  /** The text is longer than the window: its start is not in sight, and with it whether a "!" was typed. */
  cut: boolean;
}

/** A rule may tell how much of a long text is out of sight: "─── ↑ 11 more ───". */
export const RULE = /^─{8}|^─{3} .+ ─{3,}$/;
/** The sign in front of the line, and what follows it. */
export const SIGN = /^([❯!])(?:\s|$)/;
const ASIDE = /(?:^|\s\s|· )draft stashed$/i;

/**
 * The input line on a screen: between two rules, its first row starts with a sign. Null when it is not there
 * or does not have the cursor (a list, a question, a search or the transcript is open).
 */
export function inputLine(s: Screen): InputLine | null {
  let end = s.rows - 1;
  while (end > 0 && !RULE.test(s.row(end))) end -= 1;
  if (s.y >= end) return null;
  let first = end - 1;
  // The rows of a longer text are indented: nothing in it looks like a rule or a sign.
  while (first >= 0 && /^(?: {2}|$)/.test(s.row(first))) first -= 1;
  const sign = first >= 0 ? SIGN.exec(s.row(first)) : null;
  const cut = !sign && (first < 0 || RULE.test(s.row(first)));
  if (!sign && !cut) return null;
  if (sign && !(first > 0 && RULE.test(s.row(first - 1)))) return null;
  if (!sign) first += 1;
  if (first >= end || s.y < first) return null;
  const rows = Array.from({ length: end - first }, (_, i) => s.written(first + i, 2));
  const text = rows.map((r) => r.text).join("\n").trim();
  if (cut && !text) return null;
  // Older versions draw the cursor themselves, on the first letter of the hint.
  const hint = rows.length === 1 && rows[0]!.cursor && rows[0]!.hint;
  const around = [first - 2, ...Array.from({ length: s.rows - end - 1 }, (_, i) => end + 1 + i)];
  return {
    text: hint ? "" : text,
    shell: sign?.[1] === "!",
    spaces: text ? 0 : Math.max(0, s.x - 2),
    aside: around.some((y) => ASIDE.test(s.row(y))),
    cut,
  };
}

const letters = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "");
const signs = (text: string) => text.replace(/\s+/g, "");

/** Whether a line that was empty holds a message just pasted: nothing in front of it, and not as a shell command. */
export function holdsMessage(line: InputLine, message: string): boolean {
  if (line.shell) return false;
  // A long paste is shown as "[Pasted text #1 +30 lines]", a picture's path as "[Image #1]".
  if (/^\[(?:Pasted text|Image) #\d+/.test(line.text)) return true;
  const only = letters(message) ? letters : signs;
  const shown = only(line.text);
  if (line.cut) return shown !== "" && only(message).includes(shown);
  return shown !== "" && shown.startsWith(only(message).slice(0, 24));
}
