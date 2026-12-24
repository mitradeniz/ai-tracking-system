/**
 * For texts that chats write, which may be long: the time these take grows with the length of the text and
 * no faster, whatever stands in it.
 */

/** The text without this character at its end, however often it stands there. */
export function withoutTrailing(text: string, char: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === char) end -= 1;
  return text.slice(0, end);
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
