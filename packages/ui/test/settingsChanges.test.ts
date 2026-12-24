import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ProjectFileSchema, serializeProject } from "@aitrack/core";
import { taskActions } from "../../server/src/cloud/tasks.ts";
import { startServer, type RunningServer } from "../../server/src/index.ts";
import type { SettingsChange } from "../src/api.ts";
import { SettingsChanges } from "../src/components/SettingsChanges.tsx";
import { I18nContext, translator, type Lang } from "../src/i18n.ts";
import { shownChange } from "../src/settingsChanges.ts";

const project = ProjectFileSchema.parse({
  format: "aitrack",
  version: 1,
  project: { id: "demo", name: "Demo" },
  agents: [{ id: "codex-a", name: "Codex A", tool: "codex" }],
  tasks: [{ id: "T1", title: "One", agent: "codex-a" }],
});

let dir: string;
let app: RunningServer;
let key: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aitrack-changes-"));
  await mkdir(path.join(dir, "ui"));
  await writeFile(path.join(dir, "ui", "index.html"), "");
  await writeFile(path.join(dir, "demo.aitrack"), serializeProject(project));
  app = await startServer({ port: 0, dataDir: path.join(dir, "data"), uiDir: path.join(dir, "ui"), cloud: false });
  key = (await app.manager.addProject(path.join(dir, "demo.aitrack"))).key;
});
afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const post = async (at: string, body: object) => {
  const res = await fetch(`${app.url}/api/projects/${key}${at}`, { method: "POST", headers: { "content-type": "application/json", "x-aitrack-token": app.controlToken }, body: JSON.stringify(body) });
  expect(res.status, await res.clone().text()).toBe(200);
};
const listed = (): SettingsChange[] => app.supervisor.state(key).changes;
const words = (c: SettingsChange, lang: Lang) => shownChange(c.text, translator(lang));
const page = (changes: SettingsChange[], lang: Lang = "tr") =>
  renderToStaticMarkup(createElement(I18nContext.Provider, { value: { lang, t: translator(lang), setLang: () => undefined } as never }, createElement(SettingsChanges, { changes, nameOf: (id) => (id === "codex-a" ? "Codex A" : id) })));

describe("the settings the person changed", () => {
  it("are listed newest first, each in the person's language, as the tracker itself writes them", async () => {
    expect(listed()).toEqual([]);
    const made: Array<[at: string, body: object, tr: string[]]> = [
      ["/runners", { autoDispatch: true }, ["Otomatik dağıtım: açık"]],
      ["/runners", { maxConcurrent: 5 }, ["Aynı anda: 2 → 5"]],
      ["/runners", { saving: true }, ["Tasarruf: açık"]],
      ["/runners", { closeDone: true }, ["Biten görevin penceresini kapatma: açık"]],
      ["/runners", { closeDone: false }, ["Biten görevin penceresini kapatma: kapalı"]],
      ["/manager", { review: false }, ["Biten işleri kim inceler: Ben"]],
      ["/manager", { review: true }, ["Biten işleri kim inceler: Yönetici"]],
      ["/manager", { approveDone: true }, ["Biten görevleri onaylama: açık"]],
      ["/manager", { mergeGreen: true }, ["Yeşil PR'ları birleştirme: açık"]],
      ["/manager", { fullAuto: true }, ["Tam otomatik: açık"]],
      ["/manager", { fullAuthority: true }, ["Tam yetki: açık"]],
      ["/manager", { resumeStopped: false }, ["Durdurduğun görevleri sürdürme: kapalı"]],
      ["/manager", { chats: "auto" }, ["Sohbet ekleme ve kaldırma: Gerektiğinde"]],
      ["/manager", { chats: "never" }, ["Sohbet ekleme ve kaldırma: Yalnız ben"]],
      ["/runners/codex-a", { runner: { provider: "codex" } }, ["Çalıştıran: Elle (kopyala-yapıştır) → Codex CLI"]],
      ["/runners/codex-a", { runner: { model: "gpt-5.2-codex", effort: "high" } }, ["Model: Varsayılan → gpt-5.2-codex", "Düşünme düzeyi: Varsayılan → Yüksek"]],
      ["/runners/codex-a", { runner: { access: "readonly" } }, ["Erişim: Dosya düzenleme → Salt okunur"]],
      ["/runners/codex-a", { runner: { session: "perTask" } }, ["Sohbet: Her görevde yeni oturum"]],
      ["/runners/codex-a", { runner: { session: "keep" } }, ["Sohbet: Aynı oturumda devam et"]],
      ["/runners/codex-a", { runner: { locks: ["access", "steps"] } }, ["Kilitli ayarlar: erişim, izin verilen adımlar ve klasörler"]],
      ["/runners/codex-a", { runner: { locks: [] } }, ["Kilitli ayarlar: yok"]],
    ];
    for (const [at, body, tr] of made) {
      await post(at, body);
      const newest = listed().slice(0, tr.length);
      expect(newest.map((c) => words(c, "tr")), JSON.stringify(body)).toEqual([...tr].reverse().map((what) => ({ ...(at.endsWith("codex-a") && { chat: "codex-a" }), what, phone: false })));
      // In English too it is the app's own words, not the line written for the manager.
      for (const c of newest) expect(c.text.endsWith(words(c, "en").what), c.text).toBe(false);
    }
    const times = listed().map((c) => Date.parse(c.at));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(listed()).toHaveLength(20);
  });

  it("say which one came from the phone, and reach the page at once", async () => {
    await post("/runners/codex-a", { runner: { provider: "codex", access: "readonly", locks: ["access"] } });
    const heard: string[] = [];
    app.supervisor.on("manager", (e: { key: string }) => heard.push(`${e.key} ${listed()[0]!.text}`));
    const actions = taskActions({ manager: app.manager, runs: app.runs, state: () => ({}) as never, changed: (k, lines) => app.supervisor.personChanged(k, lines) });
    await actions.access(key, { chat: "codex-a", access: "full" });
    expect(words(listed()[0]!, "tr")).toEqual({ chat: "codex-a", what: "Erişim: Salt okunur → Tam erişim", phone: true });
    expect(words(listed()[0]!, "en")).toEqual({ chat: "codex-a", what: "Access: Read only → Full access", phone: true });
    expect(heard.some((h) => h.startsWith(key) && h.includes("from the phone"))).toBe(true);
    const html = page(listed());
    expect(html.match(/telefondan/g)).toHaveLength(1);
    expect(html.indexOf("Tam erişim")).toBeLessThan(html.indexOf("Kilitli ayarlar"));
    expect(html).toContain("<b>Codex A</b>");
    expect(html).toContain(`dateTime="${listed()[0]!.at}"`);
  });

  it("read what they do not know as it was written, and take no text for the phone's mark", () => {
    const t = translator("tr");
    expect(shownChange("codex-a: mood calm → wild", t)).toEqual({ chat: "codex-a", what: "mood calm → wild", phone: false });
    expect(shownChange("the weather on", t)).toEqual({ what: "the weather on", phone: false });
    expect(shownChange("constructor on", t).what).toBe("constructor on");
    expect(shownChange("codex-a: model a → (from the phone, confirmed there) b", t).phone).toBe(false);
  });

  it("say so when there are none", () => {
    for (const lang of ["en", "tr"] as const) {
      const html = page([], lang);
      expect(html).toContain(translator(lang)("chg_none").replace(/'/g, "&#x27;"));
      expect(html).not.toContain("<ul");
    }
  });
});
