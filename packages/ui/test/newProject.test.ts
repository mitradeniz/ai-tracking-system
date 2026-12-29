import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type RunningServer } from "../../server/src/index.ts";
import { translator } from "../src/i18n.ts";
import { localError, planProblem } from "../src/model.ts";

const [tr, en] = [translator("tr"), translator("en")];
const chat = { id: "a", name: "A" };
const plan = (o: object = {}) => ({ format: "aitrack", version: 1, project: { id: "new", name: "New" }, agents: [chat], tasks: [{ id: "T1", title: "One", agent: "a" }], ...o });

let dir: string;
let app: RunningServer;
/** A project without tasks. */
let empty: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aitrack-new-"));
  app = await startServer({ port: 0, dataDir: path.join(dir, "data"), cloud: false });
  empty = (await app.manager.createProject(path.join(dir, "empty"), { id: "empty", name: "Empty", agents: [chat] })).key;
  // Programs that stand in for an AI's CLI.
  await writeFile(path.join(dir, "ends"), "#!/bin/sh\ncat > /dev/null\nexit 3\n");
  await chmod(path.join(dir, "ends"), 0o755);
});
afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const ask = async (method: string, at: string, body?: object) => {
  const res = await fetch(`${app.url}/api/${at}`, { method, headers: { "content-type": "application/json", "x-aitrack-token": app.controlToken }, ...(body && { body: JSON.stringify(body) }) });
  return { ok: res.ok, data: (await res.json()) as Record<string, unknown> };
};
/** What the tracker answers when it refuses, in its own words. */
const refused = async (method: string, at: string, body?: object): Promise<string> => {
  const { ok, data } = await ask(method, at, body);
  expect(ok, JSON.stringify(data)).toBe(false);
  return String(data.error);
};
const input = { projectId: "new", projectName: "New", plan: "A shop", chats: [chat] };
const check = async (answer: unknown) => (await ask("POST", "authoring/check", { answer: typeof answer === "string" ? answer : JSON.stringify(answer), input })).data as { errors: string[]; warnings: string[] };

describe("the window for a new project", () => {
  it("says in both languages why the tracker refused", async () => {
    const file = path.join(dir, "new.aitrack");
    const create = (o: object) => refused("POST", "projects/create", { filePath: file, id: "new", name: "New", ...o });
    const text = (o: object) => create({ text: JSON.stringify(plan(o)) });
    const generate = (o: object = {}, i: object = {}) => refused("POST", "authoring/generate", { provider: "claude", cwd: dir, binary: path.join(dir, "ends"), input: { ...input, ...i }, ...o });
    const replace = (o: object) => refused("POST", `projects/${empty}/plan`, { text: JSON.stringify(plan(o)) });
    const cases: Array<[() => Promise<string>, tr: string, en: string]> = [
      [
        () => text({ tasks: [{ id: "T1", title: "One", agent: "zz" }, { id: "T2", title: "Two", agent: "a", dependsOn: ["T9"] }] }),
        "Kaydedilmedi, çünkü planda hatalar var: T1 görevi projede olmayan bir sohbete verilmiş: “zz”. T2 görevi projede olmayan bir görevi bekliyor: “T9”.",
        "Not saved, because the plan has errors: Task T1 belongs to a chat that is not in the project: “zz”. Task T2 waits for a task that is not in the project: “T9”.",
      ],
      [() => text({ tasks: [{ id: "T1", title: "", agent: "a" }] }), "Kaydedilmedi, çünkü planda hatalar var: Boş bırakılamaz.", "Not saved, because the plan has errors: This cannot be empty."],
      [() => create({ text: "{" }), "Kaydedilmedi, çünkü planda hatalar var: Proje dosyası bozuk, bu yüzden okunamıyor.", "Not saved, because the plan has errors: The project file is damaged, so it cannot be read."],
      [() => create({ agents: [{ id: "a b", name: "A" }, { id: "c", name: "" }] }), "Proje oluşturulamadı: Kimlik: Kimlikte yalnızca harf (ç, ğ, ı, ö, ş, ü olmadan), rakam, nokta, _ ve - olabilir. Harfle ya da rakamla başlamalı. (agents.0.id) Ad: Boş bırakılamaz. (agents.1.name)", "The project could not be made: Id: The id can have letters without accents, digits, dots, _ and -. It starts with a letter or a digit. (agents.0.id) Name: This cannot be empty. (agents.1.name)"],
      [() => create({ agents: [chat, chat] }), "İki sohbetin kimliği aynı: a.", "Two chats have the same id: a."],
      [() => create({ filePath: path.join(dir, "empty.aitrack") }), `Bu adda bir dosya zaten var: ${path.join(dir, "empty.aitrack")}. Başka bir ad seç.`, `There is already a file with this name: ${path.join(dir, "empty.aitrack")}. Choose another name.`],
      [() => refused("POST", "projects", { filePath: file }), `Böyle bir dosya yok: ${file}`, `There is no such file: ${file}`],
      [() => replace({ project: { id: "empty", name: "Empty" }, tasks: [{ id: "T1", title: "One", agent: "zz" }] }), "Kaydedilmedi, çünkü planda hatalar var: T1 görevi projede olmayan bir sohbete verilmiş: “zz”.", "Not saved, because the plan has errors: Task T1 belongs to a chat that is not in the project: “zz”."],
      [() => replace({}), "Projenin kimliği empty olarak kalmalı.", "The project's id has to stay empty."],
      [() => generate({ cwd: file }, { canReadRepository: true }), `Böyle bir klasör yok: ${file}`, `There is no such folder: ${file}`],
      [() => generate({ cwd: path.join(dir, "ends") }), `Bu bir dosya, klasör değil: ${path.join(dir, "ends")}`, `This is a file, not a folder: ${path.join(dir, "ends")}`],
      [() => generate({}, { plan: " " }), "Önce ne yapılacağını yaz.", "Write first what is to be done."],
      [() => generate({}, { plan: "x".repeat(200_000), previous: { text: "x".repeat(300_000), errors: [] } }), "Plan çok uzun. Kısalt ya da kilometre taşlarına böl.", "The plan is too long. Shorten it, or split it into milestones."],
      [() => generate({ binary: path.join(dir, "none") }), "Claude Code bu bilgisayarda kurulu değil. Kur ve bir kez Terminal'de giriş yap, ya da “Başka bir yapay zekâ kullan”ı seç.", "Claude Code is not installed on this computer. Install it and sign in once in Terminal, or choose “Use another AI”."],
      [() => refused("GET", "authoring/generate/g-1"), "Bu çalışma artık bilinmiyor; uygulama bu arada yeniden başlamış olabilir. Yeniden başlat.", "This run is not known any more; the app may have been started again meanwhile. Start it again."],
    ];
    for (const [run, inTurkish, inEnglish] of cases) {
      const said = await run();
      expect(localError(said, tr), said).toBe(inTurkish);
      expect(localError(said, en), said).toBe(inEnglish);
    }
  });

  it("says why the AI did not finish", async () => {
    const { data } = await ask("POST", "authoring/generate", { provider: "claude", cwd: dir, binary: path.join(dir, "ends"), input });
    let job = data;
    for (const end = Date.now() + 20_000; job.state === "running" && Date.now() < end; await new Promise((r) => setTimeout(r, 50))) job = (await ask("GET", `authoring/generate/${String(data.id)}`)).data;
    expect(job).toMatchObject({ state: "failed", error: "Claude Code exited with code 3" });
    expect(localError(String(job.error), tr)).toBe("Claude Code bir hatayla kapandı (kod 3).");
    expect(localError("Stopped after 30 minutes.", tr)).toBe("Yapay zekâ 30 dakikada bitiremediği için durduruldu.");
    // The AI's own words stay as they are.
    expect(localError("Credit balance is too low", tr)).toBe("Credit balance is too low");
  }, 30_000);

  it("says in both languages what the check found in an answer, and where", async () => {
    const say = async (answer: unknown) => {
      const { errors, warnings } = await check(answer);
      return [...errors, ...warnings].map((x) => [planProblem(x, tr), planProblem(x, en)]);
    };
    const none = ["Bu cevapta plan yok. Yapay zekânın cevabını, { ile } arasındaki bölümle birlikte, bütünüyle yapıştır.", "There is no plan in this answer. Paste the AI's whole answer, with the part between { and }."];
    expect(await say("Sorry, no.")).toEqual([none]);
    expect(await say(plan({ tasks: [{ id: "T1", title: "One", agent: "zz" }, { id: "T1", title: "Two", agent: "a", instructions: "x" }] }))).toEqual([
      ["T1 görevi projede olmayan bir sohbete verilmiş: “zz”. (tasks[0].agent)", "Task T1 belongs to a chat that is not in the project: “zz”. (tasks[0].agent)"],
      ["İki görevin kimliği aynı: T1. (tasks[1].id)", "Two tasks have the same id: T1. (tasks[1].id)"],
      [expect.stringContaining("T1 görev"), "Task T1 has no prompts and no instructions, so its chat would be told almost nothing."],
    ]);
    const wrong = plan({
      version: 2,
      settings: { requireApproval: "yes" },
      agents: [{ id: "a b", name: "", maxParallel: 99 }],
      prompts: { "my prompt": {} },
      milestones: [{ id: "m", name: "M", date: "soon" }],
      tasks: [{ id: "T1", title: "x".repeat(3), estimateDays: 0, agent: "a", tags: null }, { title: 3, id: "T2", agent: "a" }],
    });
    const lines = await say(wrong);
    expect(lines.map(([x]) => x)).toEqual([
      "Buraya yazılan uygun değil. (version)",
      "Biten iş önce onaylanır: Buraya yazılan uygun değil. (settings.requireApproval)",
      "Kimlik: Kimlikte yalnızca harf (ç, ğ, ı, ö, ş, ü olmadan), rakam, nokta, _ ve - olabilir. Harfle ya da rakamla başlamalı. (agents.0.id)",
      "Ad: Boş bırakılamaz. (agents.0.name)",
      "Aynı anda görev: En çok 10 olabilir. (agents.0.maxParallel)",
      "Metin: Eksik. (prompts.my prompt.body)",
      "Tarih: Tarihi yıl-ay-gün olarak yaz, örneğin 2027-01-31. (milestones.0.date)",
      "Gün: 0 değerinden büyük olmalı. (tasks.0.estimateDays)",
      "Etiketler: Buraya yazılan uygun değil. (tasks.0.tags)",
      "Başlık: Buraya yazılan uygun değil. (tasks.1.title)",
    ]);
    expect(lines.map(([, x]) => x)).toContain("Text: This is missing. (prompts.my prompt.body)");
    // What nobody translated stays as it was written, its place too.
    for (const line of ["tasks.0.title: Something new.", "Something new.", "Dependency cycle: none"]) expect(planProblem(line, tr)).toBe(line);
  });

  it("has words for every sentence that the tracker refuses with there", async () => {
    const source = (file: string) => readFile(new URL(`../../${file}`, import.meta.url), "utf8");
    const between = (text: string, from: string, to: string) => {
      const at = text.indexOf(from);
      expect(at, from).toBeGreaterThan(0);
      return text.slice(at, text.indexOf(to, at));
    };
    const manager = await source("server/src/manager.ts");
    const generate = await source("server/src/runners/generate.ts");
    const core = between(await source("core/src/authoring.ts"), "export function readGeneratedProject(", "\n}\n");
    const literal = '(`[^`]*`|"(?:[^"\\\\]|\\\\.)*")';
    const parts: Array<[text: string, begins: string, others: number]> = [
      // One of createProject has no words of its own: only the problems, tried above.
      [between(manager, "async addProject(", "async removeProject(") + between(manager, "private async replaced(", "\n  }\n"), "new HttpError\\(\\d+, ", 1],
      // One comes from chats-user.ts (tried below).
      [generate, "new HttpError\\(\\d+, ", 1],
      [core, 'level: "error", path: "", message: ', 0],
    ];
    for (const [text, begins, others] of parts) {
      const found = [...text.matchAll(new RegExp(begins + literal, "g"))].map((m) => m[1]!.slice(1, -1).replace(/\$\{[^}]*\}/g, "7").replace(/\\(.)/g, "$1"));
      expect(found.length).toBeGreaterThan(0);
      expect(found.length, "one that this test cannot read").toBe([...text.matchAll(new RegExp(begins, "g"))].length - others);
      // The window offers only the programs that the tracker knows.
      for (const message of found.filter((m) => !m.startsWith("Unknown CLI "))) {
        expect(localError(message, tr), `no words in Turkish for: ${message}`).not.toBe(message);
        expect(localError(message, tr), message).not.toBe(localError(message, en));
      }
    }
    const closed = (await source("server/src/runners/chats-user.ts")).match(/`(The chats' own macOS user cannot open [^`]*)`/)![1]!;
    expect(localError(closed.replace("${dir}", "/work/shop"), tr)).toMatch(/kullanamıyor: \/work\/shop\. Onun/);
    for (const kept of ["`Stopped after ${MAX_MINUTES} minutes.`", "exited with code ${code}`"]) expect(generate).toContain(kept);
  });

  it("shows no error of the tracker as it came", async () => {
    const window = await readFile(new URL("../src/components/NewProject.tsx", import.meta.url), "utf8");
    expect(window).not.toMatch(/setError\(\(e as Error\)\.message\)|setError\(current\.error \?\?|<li key=\{i\}>\{[ew]\}/);
    expect(window.match(/setError\(localError\(\(e as Error\)\.message, t\)\)/g)?.length).toBeGreaterThanOrEqual(7);
    // The AI that puts a plan right gets the errors in the words of the check.
    expect(window).toContain('generate({ text: jobRef.current?.answer ?? "", errors })');
  });
});
