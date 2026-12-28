import { readFile } from "node:fs/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { parseProjectFile, removeAgentFromFile, removePromptFromFile, removeTaskFromFile, updateProjectInfoInFile, upsertAgentInFile, upsertPromptInFile, upsertTaskInFile } from "@aitrack/core";
import type { HubProject, PlanQuestion } from "../src/api.ts";
import { FileIssues, unreadable } from "../src/components/FileIssues.tsx";
import { whyNot } from "../src/components/HubProjects.tsx";
import { I18nContext, translator, type Lang } from "../src/i18n.ts";
import { localError, localProblems, planChangeText } from "../src/model.ts";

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

  it("has nothing to say about a file without problems", async () => {
    expect(shown(parseProjectFile(JSON.stringify(await example())), "tr")).toBe("");
  });
});

describe("the problems of a project that can be read", () => {
  /** The example with every problem that validateProject knows. */
  const wrong = async () => {
    const plan = await example();
    const [one, two, three, four, ...rest] = plan.tasks;
    const parsed = parseProjectFile(
      JSON.stringify({
        ...plan,
        agents: [{ ...plan.agents[0], quickPrompts: ["no-prompt"] }, ...plan.agents.slice(1), { id: plan.agents[0].id, name: "Again" }],
        tasks: [
          { ...one, dependsOn: ["T-99"], milestone: "M-99", prompts: ["lost"] },
          { ...two, agent: "nobody", alsoAgents: ["no-one"], dependsOn: [two.id] },
          { ...three, id: "A.1", dependsOn: ["B.2"] },
          { ...four, id: "B.2", dependsOn: ["A.1"] },
          { id: "E-1", title: "Empty", agent: one.agent },
          { id: "E-1", title: "Twice", agent: one.agent, instructions: "Go" },
          ...rest,
        ],
      }),
    );
    expect(parsed.project).not.toBeNull();
    return { ...parsed, one: one.id as string, two: two.id as string, agent: plan.agents[0].id as string };
  };

  it("are said in the interface's language, each with the task or chat it is about", async () => {
    const { one, two, agent, ...detail } = await wrong();
    const said = (lang: Lang) => detail.issues.map((i) => localProblems(i.message, translator(lang)));
    const tr = said("tr").join("\n");
    const en = said("en").join("\n");
    // An unknown chat, an unknown task, tasks that wait for each other.
    expect(tr).toContain(`${two} görevi projede olmayan bir sohbete verilmiş: “nobody”.`);
    expect(en).toContain(`Task ${two} belongs to a chat that is not in the project: “nobody”.`);
    expect(tr).toContain(`${one} görevi projede olmayan bir görevi bekliyor: “T-99”.`);
    expect(en).toContain(`Task ${one} waits for a task that is not in the project: “T-99”.`);
    expect(tr).toContain(`${two} görevi kendisini bekliyor`);
    expect(tr).toContain(`İki sohbetin kimliği aynı: ${agent}.`);
    // None is left as the check wrote it, in either language.
    detail.issues.forEach((i, n) => {
      for (const lang of ["tr", "en"] as Lang[]) expect(said(lang)[n], i.message).not.toBe(i.message);
      expect(said("tr")[n]).not.toMatch(/\b(Task|Agent|Duplicate|unknown|Dependency)\b/);
    });
    // And each kind of problem that the check knows is among them: a new one needs its sentence too.
    const check = await readFile(new URL("../../core/src/graph.ts", import.meta.url), "utf8");
    const kinds = new Set(detail.issues.map((i) => i.message.replace(/"[^"]*"/g, "…").replace(/cycle: .*/, "cycle")));
    expect(kinds.size).toBe([...check.matchAll(/\b(?:err|warn)\((?!path)/g)].length);
  });

  it("name the whole circle of tasks that wait for each other", () => {
    const text = "Dependency cycle: A.1 -> B.2 -> A.1.";
    expect(localProblems(text, translator("tr"))).toBe("Bu görevler birbirini bekliyor, bu yüzden hiçbiri başlayamaz: A.1 -> B.2 -> A.1.");
    expect(localProblems(text, translator("en"))).toBe("These tasks wait for each other, so none of them can start: A.1 -> B.2 -> A.1.");
  });

  it("read the same on the project's page, in the plan changes and in the projects of other computers", () => {
    const known = 'Task "T-1" is assigned to unknown agent "x". Task "T-2" depends on unknown task "T-9". Dependency cycle: T-3 -> T-4 -> T-3.';
    // One that nobody translated, and one cut off at the end: both stay to be read.
    const other = 'Something new about "T-5". Task "T-6" is assig';
    const want = {
      tr: ["T-1 görevi projede olmayan bir sohbete verilmiş: “x”.", "T-2 görevi projede olmayan bir görevi bekliyor: “T-9”.", "Bu görevler birbirini bekliyor, bu yüzden hiçbiri başlayamaz: T-3 -> T-4 -> T-3."],
      en: ["Task T-1 belongs to a chat that is not in the project: “x”.", "Task T-2 waits for a task that is not in the project: “T-9”.", "These tasks wait for each other, so none of them can start: T-3 -> T-4 -> T-3."],
    };
    for (const lang of ["tr", "en"] as const) {
      const t = translator(lang);
      const all = `${want[lang].join(" ")} ${other}`;
      const detail = `${known} ${other}`;
      const change = { id: "1", since: "", why: "rules", at: { part: "tasks", id: "T-1", field: "agent" }, now: "x", there: "a", detail, choices: [] } as unknown as PlanQuestion;
      expect(planChangeText(change, null, t).why).toContain(all);
      expect(localError(`The plan does not allow it now: ${detail}`, t)).toContain(all);
      expect(whyNot({ id: "p", why: "errors", by: "Studio", detail } as HubProject, t)).toContain(all);
      const html = shown({ project: {} as Detail["project"], issues: [...known.split(/(?<=\.) (?=Task|Dep)/), other].map((message) => ({ level: "error" as const, path: "tasks[0]", message })) }, lang).replace(/&gt;/g, ">");
      for (const line of [...want[lang], other, "(tasks[0])"]) expect(html).toContain(line);
      expect(html).not.toContain("unknown agent");
    }
  });

  it("leave a name as it is, also one that looks like a problem or a place to fill in", () => {
    const text = 'Agent "a" refers to unknown prompt "{agent} $& Dependency cycle: X -> Y.". Duplicate task id "T-1".';
    expect(localProblems(text, translator("en"))).toBe("Chat a uses a prompt that is not in the project: “{agent} $& Dependency cycle: X -> Y.”. Two tasks have the same id: T-1.");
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

describe("an edit that is refused", () => {
  /** What the tracker answers, in its own words. */
  const refusal = (edit: () => unknown): string => {
    try {
      edit();
    } catch (e) {
      return (e as Error).message;
    }
    throw new Error("it was not refused");
  };

  it("says why in the interface's language, when the project would break or is broken", async () => {
    const plan = await example();
    const [one, two] = plan.tasks;
    const pair = JSON.stringify({ ...plan, tasks: [{ ...one, dependsOn: [] }, { ...two, dependsOn: [one.id] }] });
    const breaks = refusal(() => upsertTaskInFile(pair, { id: one.id, title: one.title, agent: one.agent, dependsOn: [two.id] }, "update"));
    expect(breaks).toContain("would make the file invalid");
    const circle = `${one.id} -> ${two.id} -> ${one.id}`;
    expect(localError(breaks, translator("tr"))).toBe(`Kaydedilmedi, çünkü proje bozulurdu: Bu görevler birbirini bekliyor, bu yüzden hiçbiri başlayamaz: ${circle}.`);
    expect(localError(breaks, translator("en"))).toBe(`Not saved, because the project would no longer be right: These tasks wait for each other, so none of them can start: ${circle}.`);

    // Broken before, in two ways: each is a sentence of its own.
    const broken = JSON.stringify({ ...plan, tasks: [{ ...one, agent: "nobody" }, { ...two, dependsOn: ["T-99"] }] });
    const before = refusal(() => removeTaskFromFile(broken, one.id));
    expect(localError(before, translator("tr"))).toBe(`Kaydedilmedi. Önce projedeki şu sorunun düzeltilmesi gerekiyor: ${one.id} görevi projede olmayan bir sohbete verilmiş: “nobody”. ${two.id} görevi projede olmayan bir görevi bekliyor: “T-99”.`);
    expect(localError(before, translator("en"))).toBe(`Not saved. The project has a problem that has to be put right first: Task ${one.id} belongs to a chat that is not in the project: “nobody”. Task ${two.id} waits for a task that is not in the project: “T-99”.`);
    // What nobody translated stays to be read, and so does what stands between.
    expect(localError("The change would make the file invalid: Something new; and more", translator("tr"))).toBe("Kaydedilmedi, çünkü proje bozulurdu: Something new; and more");
  });

  /** Every sentence a file refuses with, from its source: the texts between what is filled in. One that is put together from the schema's words has none. */
  const sentences = async (file: string): Promise<string[][]> => {
    const source = ts.createSourceFile(file, await readFile(new URL(`../../../packages/${file}`, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
    const found: string[][] = [];
    const texts = (e: ts.Expression): void => {
      if (ts.isParenthesizedExpression(e)) texts(e.expression);
      else if (ts.isConditionalExpression(e)) (texts(e.whenTrue), texts(e.whenFalse));
      else if (ts.isStringLiteralLike(e)) found.push([e.text]);
      else if (ts.isTemplateExpression(e)) found.push([e.head.text, ...e.templateSpans.map((s) => s.literal.text)]);
      else if (/^checked\.error\.issues\.map\(/.test(e.getText())) found.push([]);
      else throw new Error(`${file}: cannot tell what this says: ${e.getText()}`);
    };
    const walk = (n: ts.Node): void => {
      if (ts.isNewExpression(n) && n.expression.getText() === "EditError") texts(n.arguments![0]!);
      ts.forEachChild(n, walk);
    };
    walk(source);
    return found;
  };

  it("says every refusal of the core in both languages", async () => {
    const plan = await example();
    const text = JSON.stringify(plan);
    const [{ id: chat }] = plan.agents;
    const [{ id: task, title }] = plan.tasks;
    const [prompt] = Object.keys(plan.prompts);
    const owned = plan.tasks.filter((x: { agent: string }) => x.agent === chat).length;
    const agent = (o: object, helpsWith?: string[]) => () => upsertAgentInFile(text, { agent: { id: "new", name: "New", ...o }, ...(helpsWith && { helpsWith }) });
    const edit = (o: object, mode: "create" | "update" = "create") => () => upsertTaskInFile(text, { id: "NEW-1", title, agent: chat, ...o }, mode);
    const words = (o: object, mode: "create" | "update" = "create") => () => upsertPromptInFile(text, { id: "new", body: "x", ...o }, mode);
    const id = "Kimlikte yalnızca harf (ç, ğ, ı, ö, ş, ü olmadan), rakam, nokta, _ ve - olabilir. Harfle ya da rakamla başlamalı.";
    const no = (what: string, name = "nobody") => `Projede böyle bir ${what} yok: “${name}”.`;
    const cases: Array<[() => unknown, string]> = [
      [() => removeTaskFromFile(JSON.stringify({ ...plan, tasks: [{ ...plan.tasks[0], agent: "nobody" }] }), task), `Kaydedilmedi. Önce projedeki şu sorunun düzeltilmesi gerekiyor: ${task} görevi projede olmayan bir sohbete verilmiş: “nobody”.`],
      [
        () => upsertTaskInFile(JSON.stringify({ ...plan, tasks: [{ ...plan.tasks[0], dependsOn: [] }, { ...plan.tasks[1], dependsOn: [task] }] }), { id: task, title, agent: chat, dependsOn: [plan.tasks[1].id] }, "update"),
        `Kaydedilmedi, çünkü proje bozulurdu: Bu görevler birbirini bekliyor, bu yüzden hiçbiri başlayamaz: ${task} -> ${plan.tasks[1].id} -> ${task}.`,
      ],
      [agent({ id: "bad id" }), id],
      [edit({ id: "ödeme" }), id],
      [words({ id: "-x" }), id],
      [agent({ name: " " }), "Ad: Boş bırakılamaz."],
      [agent({ id: "x".repeat(81) }), "Kimlik: En çok 80 karakter olabilir."],
      [agent({ maxParallel: 0 }), "Aynı anda görev: En az 1 olmalı."],
      [agent({ maxParallel: 11 }), "Aynı anda görev: En çok 10 olabilir."],
      [agent({ maxParallel: 1.5 }), "Aynı anda görev: Tam sayı olmalı."],
      [agent({ capabilities: [1] }), "İyi olduğu işler: Buraya yazılan uygun değil."],
      [agent({ name: "", maxParallel: 0 }), "Ad: Boş bırakılamaz. Aynı anda görev: En az 1 olmalı."],
      [edit({ id: "x".repeat(81) }), "Kimlik: En çok 80 karakter olabilir."],
      [agent({ quickPrompts: ["nobody"] }), no("prompt")],
      [edit({ prompts: ["nobody"] }), no("prompt")],
      [words({ id: "nobody" }, "update"), no("prompt")],
      [() => removePromptFromFile(text, "nobody"), no("prompt")],
      [agent({}, ["nobody"]), no("sohbet")],
      [() => removeAgentFromFile(text, "nobody"), no("sohbet")],
      [() => removeAgentFromFile(text, chat, "nobody"), no("sohbet")],
      [edit({ agent: "{id} $&" }), no("sohbet", "{id} $&")],
      [edit({ alsoAgents: ["nobody"] }), no("sohbet")],
      [() => removeAgentFromFile(text, chat), `Bu sohbetin hâlâ görevleri var (${owned}). Onları devralacak sohbeti seç.`],
      [edit({ title: " " }), "Göreve bir başlık ver."],
      [edit({ id: task }), `${task} kimliğiyle bir görev zaten var.`],
      [edit({ id: "T-99" }, "update"), no("görev", "T-99")],
      [edit({ dependsOn: ["T-99"] }), no("görev", "T-99")],
      [() => removeTaskFromFile(text, "T-99"), no("görev", "T-99")],
      [edit({ agent: "" }), "Bu görevi alacak sohbeti seç."],
      [edit({ dependsOn: ["NEW-1"] }), "Bir görev kendisini bekleyemez."],
      [edit({ estimateDays: 400 }), "Tahmin 0'dan büyük, en çok 365 gün olmalı."],
      [words({ body: " " }), "Promptun metni boş."],
      [words({ id: prompt }), `${prompt} kimliğiyle bir prompt zaten var.`],
      [() => updateProjectInfoInFile(text, { name: " " }), "Projeye bir ad ver."],
      [() => updateProjectInfoInFile(text, { repoPath: "a\nb" }), "Bu bir klasör yolu değil."],
    ];
    const said = cases.map(([run, tr]) => {
      const message = refusal(run);
      expect(localError(message, translator("tr")), message).toBe(tr);
      expect(localError(message, translator("en")), message).not.toMatch(/[çğıöşüİ]|undefined|\{n\}/);
      return message;
    });
    // Each sentence in the source was really said above: one that is new there has to be brought about here too.
    const source = (await sentences("core/src/edit.ts")).filter((s) => s.length);
    expect(source.length).toBeGreaterThan(20);
    const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    for (const s of source) expect(said.some((m) => new RegExp(`^${s.map(escaped).join("[\\s\\S]*")}$`).test(m)), `not tried: ${s.join("…")}`).toBe(true);
  });

  it("has words for every sentence, also of those who decide about a plan change", async () => {
    for (const file of ["core/src/edit.ts", "core/src/plan-merge.ts", "core/src/split.ts", "server/src/cloud/plans.ts"]) {
      const all = (await sentences(file)).filter((s) => s.length);
      expect(all.length, file).toBeGreaterThan(0);
      for (const s of all) {
        const message = s.join("7");
        const [tr, en] = [localError(message, translator("tr")), localError(message, translator("en"))];
        expect(tr, `${file}: no words in Turkish for: ${message}`).not.toBe(message);
        expect(tr, `${file}: ${message}`).not.toBe(en);
      }
    }
    expect(localError("The project file has errors; repair them first.", translator("tr"))).toBe("Proje dosyasında hatalar var. Önce onların düzeltilmesi gerekiyor.");
    expect(localError("The project file has errors; repair them first.", translator("en"))).toBe("The project file has errors. They have to be put right first.");
    // One field nobody knows leaves the whole message to be read.
    for (const message of ["name: Too small: expected string to have >=1 characters; and more", "Something new.", "Invalidated by the hub"]) expect(localError(message, translator("tr"))).toBe(message);
  });

  it("is said that way in every window that edits the plan", async () => {
    for (const [file, calls] of [["Dialogs", ["saveAgent", "removeAgent"]], ["TaskEditor", ["saveTask", "savePrompt", "removeTask"]], ["Projects", ["saveInfo(model"]], ["NewProject", ["replacePlan"]]] as const) {
      const text = await readFile(new URL(`../src/components/${file}.tsx`, import.meta.url), "utf8");
      for (const call of calls) {
        const at = text.indexOf(`api.${call}`);
        expect(at, call).toBeGreaterThan(0);
        // What the window does with an error, or the helper that runs the edit.
        const shows = file === "Dialogs" ? text.slice(text.lastIndexOf("const run = async", at), at) : text.slice(at, text.indexOf("finally", at));
        expect(shows, `${file}: ${call}`).toContain("setError(localError((e as Error).message, t))");
      }
    }
  });
});
