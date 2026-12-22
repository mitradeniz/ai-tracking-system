/**
 * What a chat is told when the person answers one of its questions, in the project's language. The
 * desktop app has the same sentences for its options (packages/ui/src/i18n.ts, choice_reply).
 */

import type { TaskIssue } from "./schema.ts";

type Language = "en" | "tr" | undefined;
type Choice = Pick<NonNullable<TaskIssue["choices"]>[number], "label" | "reply">;

/** Cut, so that what the app keeps of a message (its beginning) still says that it names a question. */
const named = (title: string) => {
  const t = title.replace(/\s+/g, " ").trim();
  return t.length > 200 ? `${t.slice(0, 199)}…` : t;
};

/** The person picked one of the options. */
export function choiceMessage(title: string, choice: Choice, language: Language): string {
  const tells = choice.reply?.trim();
  const tr = language === "tr";
  return [
    tr ? `"${named(title)}" konusunda seçimim: "${choice.label}".` : `About "${named(title)}", I choose: "${choice.label}".`,
    tells && tells !== choice.label ? tells : "",
    tr ? "Bununla devam et ve yeniden raporla." : "Go on with this and report again.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** The person answered in words, and the chat asks other things too: which one it is about. */
export const wordsMessage = (title: string, text: string, language: Language): string =>
  language === "tr" ? `"${named(title)}" konusunda cevabım: ${text}` : `About "${named(title)}", my answer: ${text}`;

/** Whether a message to a chat answers one question by its name, and leaves the others open. */
export const answersOne = (message: string): boolean => /^(?:About "[\s\S]{1,300}", (?:I choose|my answer): |"[\s\S]{1,300}" konusunda (?:seçimim|cevabım): )/.test(message);
