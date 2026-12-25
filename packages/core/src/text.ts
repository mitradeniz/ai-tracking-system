/**
 * For texts that chats write, which may be long: the time these take grows with the length of the text and
 * no faster, whatever stands in it.
 */

/** The text without this character at its end, or without those that match, however often they stand there. */
export function withoutTrailing(text: string, char: string | RegExp): string {
  const goes = typeof char === "string" ? (c: string) => c === char : (c: string) => char.test(c);
  let end = text.length;
  while (end > 0 && goes(text[end - 1]!)) end -= 1;
  return text.slice(0, end);
}

/**
 * A text parted at its new lines, and at marks (.;!?,:) where a space, a new line or the end follows: not in "v1.2" or "3:4".
 * Marks in a row are taken whole, so that a long row is read once: what follows it, or its last new line, says where it parts.
 */
export function partsAtMarks(text: string): string[] {
  return text
    .replace(/[.;!?\n,:]+/g, (marks: string, at: number) => {
      const next = text[at + marks.length];
      if (next === undefined || /\s/.test(next)) return "\n";
      const line = marks.lastIndexOf("\n");
      return line < 0 ? marks : `\n${marks.slice(line + 1)}`;
    })
    .split("\n");
}

/** What stands in the fenced blocks of a text. "opening" is a global expression that takes the opening line whole. */
export function fencedBlocks(text: string, opening: RegExp, closing: string): string[] {
  const out: string[] = [];
  opening.lastIndex = 0;
  while (opening.test(text)) {
    const start = opening.lastIndex;
    const end = text.indexOf(closing, start);
    if (end < 0) break;
    out.push(text.slice(start, end));
    opening.lastIndex = end + closing.length;
  }
  return out;
}
