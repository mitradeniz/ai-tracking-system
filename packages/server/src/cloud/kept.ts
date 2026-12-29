/**
 * What the manager keeps, on its way to the person's other computers and back (docs/cloud/protocol.md, "What the manager
 * keeps"). Which of two answers counts is in core/kept.ts; here is what may go out and come in.
 */

import { createHash } from "node:crypto";
import { MOST_LEFT_TEXT, MOST_NOTE_TEXT, type Kept, type LeftMark } from "@aitrack/core";
import { words } from "./words.ts";

/** A note's id: the same words are the same note on every computer. */
export const noteId = (text: string): string => createHash("sha256").update(text.toLowerCase()).digest("hex").slice(0, 32);

/** Whether a note may be told as it was written. A rule in other words could be another rule, so such a one is not told at all. */
export const tellable = (text: string): boolean => words(text, MOST_NOTE_TEXT).whole;

/** What was left for the person, as it may be told. The same once more changes nothing. */
export const leftText = (text: string | undefined): string => words(text, MOST_LEFT_TEXT).text;

const cleaned = ({ task, n, v }: LeftMark): LeftMark => {
  const message = leftText(v.message);
  return { task, n, v: { at: v.at, event: v.event, ...(message && { message }), ...(v.everyday && { everyday: true }) } };
};

/** Only what may go from one computer to another, going out and coming in. */
export function cleanKept({ notes, left, project }: Kept): Kept {
  return {
    notes: notes.filter((m) => !m.v || (tellable(m.v.text) && noteId(m.v.text) === m.id)),
    left: left.map(cleaned),
    ...(project && { project: { n: project.n, at: project.at, texts: project.texts.map(leftText).filter(Boolean) } }),
  };
}

/** As it goes into the document; undefined: nothing was ever kept. The same gives the same document, whatever order it came in. */
export function keptDoc(kept: Kept): Kept | undefined {
  const { notes, left, project } = cleanKept(kept);
  if (!notes.length && !left.length && !project) return undefined;
  return { notes: notes.sort((a, b) => (a.id < b.id ? -1 : 1)), left: left.sort((a, b) => (a.task < b.task ? -1 : 1)), ...(project && { project }) };
}
