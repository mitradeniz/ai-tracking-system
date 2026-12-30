import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FILE_PROBLEMS, JOB_KINDS, readProjectInfo, RUN_RESULTS, RUNS_PROBLEMS, UPDATE_PROBLEMS, type ProjectInfo, type ProjectInfoState } from "@aitrack/core";
import { eventText, ProjectInfoView } from "../src/components/ProjectInfo.tsx";
import { I18nContext, translator, type Lang } from "../src/i18n.ts";

const LANGS = ["en", "tr"] as const;
const html = (state: ProjectInfoState, lang: Lang) =>
  renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, createElement(ProjectInfoView, { state, onUpdate: () => undefined }))).replaceAll("&#x27;", "'").replaceAll("&quot;", '"');
const empty = { v: 1, at: "2026-12-24T19:00:00.000Z", tech: [], parts: [], commands: [], ci: { workflows: [], others: [] }, runs: { problem: "noGit", branches: [] }, problems: [] } as const;
const info = (more: object = {}): ProjectInfo => readProjectInfo({ ...empty, ...more })!;
const show = (more: object, lang: Lang) => html({ info: info(more), updating: false }, lang);

describe("the screen of a project's information", () => {
  it("says that nothing was collected, and shows nothing else", () => {
    expect(html({ info: null, updating: false }, "tr")).toContain("Bu projenin bilgileri henüz toplanmadı.");
    expect(html({ info: null, updating: false }, "en")).toContain("Nothing has been collected for this project yet.");
    for (const lang of LANGS) expect(html({ info: null, updating: false }, lang)).not.toMatch(/<h3|<ul/);
  });

  it("has the date and a button, which says when it is at work and then does nothing", () => {
    const idle = show({}, "tr");
    expect(idle).toContain('Son güncelleme: <time dateTime="2026-12-24T19:00:00.000Z">');
    expect(idle).toMatch(/<button class="btn primary" aria-busy="false">Güncelle<\/button>/);
    expect(html({ info: info(), updating: true }, "tr")).toMatch(/<button class="btn primary" disabled="" aria-busy="true">Güncelleniyor…<\/button>/);
  });

  it("keeps the older information in sight when an update did not work, and says why", () => {
    for (const lang of LANGS) {
      const said = UPDATE_PROBLEMS.map((why) => html({ info: info({ about: "OLDER" }), updating: false, failed: { at: "2026-12-25T08:00:00.000Z", why, folder: "/work/shop" } }, lang));
      for (const page of said) expect(page).toMatch(/role="alert".*OLDER/);
      expect(new Set(said).size).toBe(UPDATE_PROBLEMS.length);
    }
    const page = html({ info: null, updating: false, failed: { at: "2026-12-25T08:00:00.000Z", why: "noFolder", folder: "/work/shop" } }, "tr");
    expect(page).toContain("Kod klasörü bulunamadı: /work/shop.");
    expect(page).not.toContain("Aşağıdaki bilgiler");
  });

  it("says when the chats' own user was asked, and what is missing when that could not be", () => {
    const signedOut = show({ runs: { problem: "signedOut", chatsUser: true, branches: [] }, ci: { workflows: [{ file: "a.yml", name: "CI", on: [], jobs: [] }], others: [] } }, "tr");
    expect(signedOut).toContain("orada giriş yapılır (docs/chats-user.md)");
    const missing = show({ runs: { problem: "failed", chatsUser: true, why: "The chats' own macOS user is not set up on this computer. Run …", branches: [] } }, "tr");
    expect(missing).toContain("Sohbetlerin macOS kullanıcısı bu bilgisayarda kurulu değil.");
    expect(missing).not.toContain("GitHub'ın cevabı okunamadı");
  });

  it("says plainly what a project does not have", () => {
    const tr = show({}, "tr");
    for (const s of ["CI bulunamadı", "Test, derleme ya da denetim komutu bulunamadı", "Teknolojileri yazan, okunabilen bir dosya bulunamadı", "Projenin kendi klasörü yok"]) expect(tr).toContain(s);
    const en = show({}, "en");
    for (const s of ["No CI found", "No test, build or check command was found"]) expect(en).toContain(s);
    // One that cannot be read, or another service's, is not "none".
    expect(show({ problems: [{ file: ".github/workflows/ci.yml", why: "syntax" }] }, "tr")).toMatch(/ci\.yml<\/span>: içinde yazım hatası var.*okunamadı \(yukarıya bak\)/);
    expect(show({ ci: { workflows: [], others: ["GitLab CI"] } }, "tr")).not.toContain("CI bulunamadı: projede");
  });

  it("shows technologies, parts, commands, workflows and results", () => {
    const full = {
      tech: [{ kind: "language", name: "TypeScript", versions: ["5.9.3"], from: ["package.json"] }, { kind: "library", name: "react", versions: ["18.0.0", "19.3.1"], from: ["a", "b"] }],
      parts: [{ path: "packages/web", name: "@shop/web", about: "What the customer sees.", aboutFrom: "packages/web/package.json", uses: ["TypeScript"] }],
      commands: [{ kind: "test", command: "npm test", runs: "vitest run", from: "package.json" }, { kind: "check", command: "go vet ./...", in: "hub", from: "hub/go.mod", usual: true }],
      ci: { workflows: [{ file: ".github/workflows/ci.yml", name: "CI", on: [{ event: "push", branches: ["main"] }, { event: "repository_dispatch" }], jobs: [{ id: "a", name: "Unit", kinds: ["test"] }, { id: "b", name: "Odd", kinds: [] }] }], others: [] },
      runs: { repo: "github.com/acme/shop", at: "2026-12-24T18:00:00.000Z", branches: [{ name: "main", main: true, current: true, results: [{ workflow: "CI", result: "failure", at: "2026-12-24T17:00:00.000Z" }] }, { name: "work", results: [] }] },
    };
    const tr = show(full, "tr");
    for (const s of ["TypeScript", "18.0.0 · 19.3.1", "What the customer sees.", "hub içinde", "bu aracın olağan komutu", "Ne zaman çalışır: kod gönderilince (dal: main), repository_dispatch", "ne yaptığı adımlarından anlaşılmıyor", "CD bulunamadı", "ana dal, çalışılan dal", "başarısız", "Bu dalda henüz bir şey çalışmadı."]) expect(tr).toContain(s);
    const deploys = { ...full, ci: { workflows: [{ ...full.ci.workflows[0]!, jobs: [{ id: "a", name: "Ship", kinds: ["deploy"] }] }], others: [] } };
    expect(show(deploys, "tr")).toMatch(/Ship<\/span><span class="pill ready">yayın/);
    expect(show(deploys, "tr")).not.toContain("CD bulunamadı");
  });

  it("has words for everything the form knows, in both languages", () => {
    const workflow = { file: "f", name: "W", on: [], jobs: [{ id: "a", name: "A", kinds: [...JOB_KINDS] }] };
    for (const lang of LANGS) {
      const pages = [
        ...RUNS_PROBLEMS.map((problem) => show({ ci: { workflows: [workflow], others: [] }, runs: { problem, repo: "github.com/a/b", branches: [] } }, lang)),
        show({ problems: FILE_PROBLEMS.map((why) => ({ file: why, why })), more: true }, lang),
        show({ runs: { problem: "offline", at: empty.at, branches: [{ name: "main", results: RUN_RESULTS.map((result) => ({ workflow: result, result, at: empty.at })) }] } }, lang),
      ];
      expect(new Set(pages.slice(0, RUNS_PROBLEMS.length)).size).toBe(RUNS_PROBLEMS.length);
      for (const page of pages) expect(page).not.toMatch(/undefined|\bpi_|\{\w+\}/);
      const t = translator(lang);
      const events = ["push", "pull_request", "schedule", "workflow_dispatch", "release", "workflow_call", "workflow_run"].map((event) => eventText({ event, cron: ["0 5 * * 1"] }, t));
      expect(new Set(events).size).toBe(7);
      for (const e of [...events, eventText({ event: "constructor" }, t)]) expect(e).not.toMatch(/undefined|native|\{/);
    }
  });

  it("shows what a file says as text, never as a part of the page", () => {
    const bad = '<img src=x onerror="alert(1)"><a href="javascript:alert(1)">x</a>';
    const page = show({ about: bad, tech: [{ kind: "tool", name: bad, versions: [bad], from: [bad] }], parts: [{ path: bad, name: bad, about: bad, aboutFrom: bad, uses: [bad] }], commands: [{ kind: "test", command: bad, runs: bad, in: bad, from: bad }], problems: [{ file: bad, why: "syntax" }], ci: { workflows: [{ file: bad, name: bad, on: [{ event: bad, branches: [bad] }], jobs: [{ id: bad, name: bad, kinds: [] }] }], others: [bad] }, runs: { repo: bad, at: empty.at, branches: [{ name: bad, results: [{ workflow: bad, result: "success", at: empty.at }] }] } }, "tr");
    expect(page).not.toMatch(/<img|<a[ >]/);
    expect(page.split("&lt;img").length).toBeGreaterThan(15);
  });
});
