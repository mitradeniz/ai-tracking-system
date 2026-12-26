import { readFile } from "node:fs/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parseProjectFile } from "@aitrack/core";
import type { PlanQuestion } from "../src/api.ts";
import { FileIssues, unreadable } from "../src/components/FileIssues.tsx";
import { I18nContext, translator, type Lang } from "../src/i18n.ts";
import { planChangeText } from "../src/model.ts";

type Detail = Parameters<typeof FileIssues>[0]["detail"];
const example = async () => JSON.parse(await readFile(new URL("../../../examples/landing-page.aitrack", import.meta.url), "utf8"));
const shown = (detail: Detail, lang: Lang) =>
  renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, createElement(FileIssues, { detail }))).replace(/&#x27;/g, "'").replace(/&quot;/g, '"');

describe("a project file that cannot be read", () => {
  it("says first in the interface's language what it means, and keeps the program's words in the details", async () => {
    const plan = await example();
    const closed: Detail = { project: null, issues: [{ level: "error", path: "", message: "Cannot read /x/app.aitrack: ENOENT: no such file or directory" }] };
    const cases: Array<[Detail, "json" | "format" | "closed", string, string]> = [
      [parseProjectFile("{ not json"), "json", "Proje dosyası bozuk, bu yüzden okunamıyor.", "The project file is damaged, so it cannot be read."],
      [parseProjectFile(""), "json", "Proje dosyası bozuk, bu yüzden okunamıyor.", "The project file is damaged, so it cannot be read."],
      [parseProjectFile(JSON.stringify({ ...plan, tasks: [{ ...plan.tasks[0], title: 7 }] })), "format", "Proje dosyası açılıyor, ama içinde eksik", "The project file opens, but something in it"],
      // JSON, but nothing of a project: the format's error stands without a place.
      [parseProjectFile("[]"), "format", "Proje dosyası açılıyor, ama içinde eksik", "The project file opens, but something in it"],
      [closed, "closed", "Proje dosyası açılamıyor.", "The project file cannot be opened."],
    ];
    for (const [detail, why, tr, en] of cases) {
      expect(unreadable(detail)).toBe(why);
      for (const [lang, sentence, other] of [["tr", tr, en], ["en", en, tr]] as Array<[Lang, string, string]>) {
        const html = shown(detail, lang);
        const [first, details] = html.split("<details");
        expect(first).toContain(sentence);
        expect(html).not.toContain(other);
        expect(first).toContain(translator(lang)(`file_${why}Do`));
        // The technical text: only in the details, and closed at first.
        expect(first).not.toContain(detail.issues[0]!.message);
        expect(details).toContain(detail.issues[0]!.message);
        expect(details).toContain(translator(lang)("file_detail"));
        expect(details!.startsWith(" open")).toBe(false);
      }
    }
  });

  it("lists the problems of a file that can be read as before, and nothing without any", async () => {
    const plan = await example();
    const wrong = parseProjectFile(JSON.stringify({ ...plan, tasks: plan.tasks.map((x: object, i: number) => (i ? x : { ...x, dependsOn: ["T-99"] })) }));
    expect(wrong.project).not.toBeNull();
    expect(unreadable(wrong)).toBeNull();
    const html = shown(wrong, "tr");
    expect(html).toContain(translator("tr")("issues"));
    expect(html).toContain('depends on unknown task "T-99"');
    expect(html).not.toContain("<details");
    expect(shown(parseProjectFile(JSON.stringify(plan)), "tr")).toBe("");
  });
});

describe("a plan change that waits for the person", () => {
  it("has a name in both languages for every field that the computers share", async () => {
    type Node = { $ref?: string; properties?: Record<string, Node>; items?: Node; additionalProperties?: Node };
    const schema = JSON.parse(await readFile(new URL("../../../schema/aitrack.schema.json", import.meta.url), "utf8")) as Node & { $defs?: Record<string, Node> };
    const node = (n: Node): Node => (n.$ref ? node(schema.$defs![n.$ref.split("/").at(-1)!]!) : n);
    // What belongs to one computer never comes as a change (LOCAL in plan-merge.ts).
    const local = ["id", "repoPath", "inboxDir"];
    let seen = 0;
    for (const part of ["project", "settings", "templates", "agents", "tasks", "milestones", "prompts"]) {
      const top = node(schema.properties![part]!);
      const list = top.items ?? (top.properties ? undefined : top.additionalProperties);
      for (const field of Object.keys(node(list ?? top).properties ?? {}).filter((f) => !local.includes(f))) {
        seen++;
        const change = { id: "1", since: "", why: "both", at: { part, ...(list && { id: "x" }), field }, now: "a", there: "b", choices: [] } as unknown as PlanQuestion;
        for (const lang of ["en", "tr"] as Lang[]) expect(planChangeText(change, null, translator(lang)).what.split(" · ").at(-1), `${part}.${field}, ${lang}`).not.toBe(field);
      }
    }
    expect(seen).toBeGreaterThan(25);
  });
});
