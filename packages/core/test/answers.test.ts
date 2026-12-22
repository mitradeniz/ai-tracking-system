import { describe, expect, it } from "vitest";
import { answersOne, choiceMessage, wordsMessage } from "../src/index.ts";

const UI = "../../ui/src";

describe("what a chat is told about an answer", () => {
  it("is the desktop app's own sentence for an option", async () => {
    const { choiceReply } = (await import(`${UI}/problemActions.ts`)) as { choiceReply: (p: object, c: object, t: unknown) => string };
    const { translator } = (await import(`${UI}/i18n.ts`)) as { translator: (lang: string) => unknown };
    for (const language of ["en", "tr"] as const) {
      for (const choice of [{ label: "Red", reply: "Use the dark one" }, { label: "Red", reply: "Red" }, { label: "Red" }]) {
        expect(choiceMessage("Which one?", choice, language)).toBe(choiceReply({ title: "Which one?" }, choice, translator(language)));
      }
    }
  });

  it("can be told apart from words that answer everything, also when only its beginning is kept", () => {
    const title = `Which "one"?\n${"x".repeat(280)}`;
    for (const language of ["en", "tr", undefined] as const) {
      for (const said of [choiceMessage(title, { label: "Red" }, language), wordsMessage(title, "Red", language)]) expect(answersOne(said.slice(0, 300)), said).toBe(true);
    }
    for (const said of ["Red, please", 'About "one": I do not know', "", '"Red" it is']) expect(answersOne(said), said).toBe(false);
  });
});
