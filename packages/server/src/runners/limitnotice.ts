/**
 * What Claude Code itself says now, in its window, about its plan's limit.
 *
 * The same words stand in a window for other reasons: a conversation about limits, a diff, a command's output, and
 * Claude Code's own notice of an earlier limit, which it draws again with the rest of the conversation when that goes
 * on in a new window or its size changes. So the words are not enough: a notice begins its row with the sign Claude Code
 * puts there, and stands where one of now stands. That is below the input line, or at the end of the conversation, with
 * nothing said since. Where a row stands is known only on the screen, as Claude Code draws only what changes.
 */

import { RULE, SIGN, type Screen } from "./inputline.ts";

/** Whether new output may have a notice in it: then the screen is looked at. */
export const MAY_TELL = /you['’]?ve hit your|usage limit reached|continuing automatically/i;

/** The sign, and then nothing but the notice: the phrase ends there, or a "·" follows. */
const HIT = /^([⎿⚠]?) ?(?:you['’]?ve hit your [^·"`]{0,40}?limit|usage limit reached(?: again)?)(?= ?·|\.?$)/i;
/** What it adds to the conversation when it goes on by itself. */
const GOES_ON = /^[∷⏺] ?usage limit reached(?: again)? · (?:set to continue|continuing) automatically\b/i;
/** The row below its input line that says so. */
const WILL_GO_ON = /^⚠? ?continuing automatically\b/i;
/** A row that begins something in the conversation: a message, a tool's result, a notice. */
const BEGINS = /^(?:[⏺❯∷⎿]|! )/;
/** A tool call: "⏺ Bash(ls)", "⏺ server - tool (MCP)(x)", or a command of the person: "! ls". Its result stands right below it. */
const TOOL = /^(?:⏺ [\w.:-]+(?: - [\w.-]+ \(MCP\))?\(|! )/;
const HAS_TIME = /\b(?:resets?|automatically)\b.*\d/i;

export interface LimitNotice {
  /** The notice, when there is one of now. */
  hit?: string;
  /** Claude Code goes on by itself when the limit resets. */
  autoContinue?: boolean;
}

export function limitNotice(screen: Screen): LimitNotice {
  const raw = Array.from({ length: screen.rows }, (_, y) => screen.row(y));
  const rows = raw.map((r) => r.replace(/\s+/g, " ").trim().replace(/(?<=[^─ ]) ?─+$/, ""));
  const rule = (y: number) => RULE.test(raw[y] ?? "");
  /** The input line has a sign in front too, but a rule above it. */
  const input = (y: number) => SIGN.test(raw[y] ?? "") && rule(y - 1);

  // The input line: between two rules. None while a menu stands in its place.
  let below = rows.length - 1;
  while (below >= 0 && !rule(below)) below -= 1;
  let above = below - 1;
  while (above >= 0 && !rule(above)) above -= 1;
  const box = above >= 0 && input(above + 1) ? { above, below } : undefined;

  /** What a row belongs to: the nearest row above it that begins something, or none when the input line or a rule is in between. */
  const partOf = (y: number, pastBlanks: boolean): number | undefined => {
    for (let i = y - 1; i >= 0; i -= 1) {
      if (rule(i) || input(i) || (!rows[i] && !pastBlanks)) return undefined;
      if (BEGINS.test(rows[i]!)) return i;
    }
    return undefined;
  };
  const notice = (text: string) => HIT.test(text) || GOES_ON.test(text);
  const ofNow = (y: number): boolean => {
    const text = rows[y]!;
    if (box && y > box.below) return true;
    if (box && y > box.above) return false;
    if (!/^[⎿⚠∷⏺]/.test(text)) return false;
    // Claude Code has "⚠" only around its input line, or with another notice of now: in a message or an output it is a quote.
    const of = partOf(y, text.startsWith("⚠"));
    if (of !== undefined && text.startsWith("⚠") && !(notice(rows[of]!) && ofNow(of))) return false;
    if (of !== undefined && text.startsWith("⎿") && TOOL.test(rows[of]!)) return false;
    // Something was said since: it is the notice of an earlier limit.
    return !rows.slice(y + 1, box?.above).some((r, i) => BEGINS.test(r) && !notice(r) && !input(y + 1 + i));
  };
  /** The notice, with its next row when the time it names went there. */
  const whole = (y: number): string => {
    const text = rows[y]!.replace(/^[⎿⚠∷⏺ ]+/, "");
    const next = rows[y + 1];
    return HAS_TIME.test(text) || !next || rule(y + 1) || BEGINS.test(next) ? text : `${text} ${next}`;
  };

  const out: LimitNotice = {};
  let told = -2;
  for (let y = 0; y < rows.length; y += 1) {
    const text = rows[y]!;
    if (WILL_GO_ON.test(text)) {
      if ((box && y > box.below) || told === y - 1) out.autoContinue = true;
      continue;
    }
    const goesOn = GOES_ON.test(text);
    if ((!goesOn && !HIT.test(text)) || !ofNow(y)) continue;
    told = y;
    if (goesOn) out.autoContinue = true;
    const said = whole(y);
    // It always stands beside one that names the limit: alone it counts only for its time.
    if (goesOn && !HAS_TIME.test(said)) continue;
    if (!out.hit || HAS_TIME.test(said)) out.hit = said;
  }
  return out;
}
