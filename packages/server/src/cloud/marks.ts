/**
 * What was said about a project's tasks, on its way to the person's other computers and back (docs/cloud/protocol.md,
 * "What was said about the tasks"). The rule of which one counts is in core/marks.ts; here the words are cleaned, going
 * out and coming in.
 */

import { ID_PATTERN, type HeldMark, type Mark, type Marks } from "@aitrack/core";
import { words } from "./words.ts";

const MOST_NOTE = 300;

const cleaned = (m: Mark<HeldMark>): Mark<HeldMark> => {
  if (!m.v) return m;
  const { note, everyday, ...v } = m.v;
  const text = words(note, MOST_NOTE).text;
  return { ...m, v: { at: v.at, by: v.by, ...(text && { note: text }), ...(everyday && { everyday }) } };
};

/** The marks with their words cleaned. */
export const cleanMarks = (marks: Marks): Marks => ({ ...marks, later: marks.later.map(cleaned) });

/** As they go into the document; undefined: nothing was ever said. The same marks give the same document, whatever order they came in. */
export function marksDoc(marks: Marks): Marks | undefined {
  const sorted = <T>(all: Array<Mark<T>>) => all.filter((m) => m.task.length <= 80 && ID_PATTERN.test(m.task)).sort((a, b) => (a.task < b.task ? -1 : 1));
  const { later, withPerson, phoneWords, firstUp } = cleanMarks(marks);
  const doc: Marks = { later: sorted(later), withPerson: sorted(withPerson), phoneWords: sorted(phoneWords), firstUp: sorted(firstUp) };
  return Object.values(doc).some((all) => all.length) ? doc : undefined;
}
