import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { computeBoard, PLACE_WHY, ProjectFileSchema, REPO_STATES, serializeBoard, SIGN_INS, THERE_STATES, type Ready, type TrackEvent } from "@aitrack/core";
import { NotNow } from "../../server/src/runners/together.ts";
import { ComputersReady, SplitView } from "../src/components/Cowork.tsx";
import { ProjectSettingsDialog } from "../src/components/Projects.tsx";
import { TaskCard } from "../src/components/TaskCard.tsx";
import { I18nContext, translator, type Lang } from "../src/i18n.ts";
import { buildModel, cardNote, localError, placeLine, withoutPaths } from "../src/model.ts";

// What the person sees while their computers work together on a project (docs/cloud/protocol.md, "Working together").
describe("computers that work together", () => {
  const plan = (cowork: boolean) =>
    ProjectFileSchema.parse({
      format: "aitrack",
      version: 1,
      project: { id: "page", name: "Page" },
      settings: { ...(cowork && { cowork }) },
      agents: ["a", "b", "c", "d"].map((id) => ({ id, name: id })),
      tasks: [
        { id: "X", title: "X", agent: "a", allowedPaths: ["src/"] },
        { id: "Y", title: "Y", agent: "b", allowedPaths: ["api/"] },
        { id: "W", title: "W", agent: "c", allowedPaths: ["src/a/"] },
        { id: "N", title: "N", agent: "d" },
        { id: "D", title: "D", agent: "d" },
      ],
    });
  const ts = "2026-12-25T12:00:00Z";
  const events = [
    { id: "1", ts, task: "X", agent: "a", type: "started", source: "runner" },
    { id: "2", ts, task: "Y", agent: "b", type: "started", source: "runner", origin: "d_mini" },
    { id: "3", ts, task: "D", agent: "d", type: "done", source: "ui" },
  ] as TrackEvent[];
  const computers = (on: boolean) => [{ id: "d_mini", name: "Mini", on }];
  const model = (runners: object, cowork = true) => {
    const project = plan(cowork);
    return buildModel({ key: "k", project, board: serializeBoard(computeBoard(project, events)), events: [], issues: [], filePath: "/x.aitrack" } as never, { settings: { chats: {} }, runs: [], windows: [], computers: computers(true), ...runners } as never)!;
  };
  const together = { places: { X: { why: "signIn" }, Y: { why: "freest", computer: "d_mini" } }, waits: {} };
  const show = (lang: Lang, el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, el)).replaceAll("&#x27;", "'");
  const card = (m: ReturnType<typeof model>, id: string, lang: Lang = "tr") => show(lang, createElement(TaskCard, { model: m, snap: m.snap.get(id)!, onOpen: () => undefined }));

  it("a chat that waits for CI on another computer looks like one that waits here, until its time is over; put off and with the person too", () => {
    const watches = (ms: number) => ({ Y: { computer: "d_mini", what: "CI of PR #42", until: new Date(Date.now() + ms).toISOString() } });
    const now = card(model({ watches: watches(60_000) }), "Y");
    expect(now).toContain(translator("tr")("watch_ci"));
    expect(now).toContain("CI of PR #42");
    expect(card(model({ watches: watches(-1000) }), "Y")).not.toContain("CI of PR #42");
    // What this computer knows of its own chats comes from them.
    expect(card(model({ watches: { X: watches(60_000).Y } }), "X")).not.toContain("CI of PR #42");
    const at = new Date(Date.now() + 3_600_000).toISOString();
    const said = model({ settings: { chats: {}, later: { N: { at, by: "manager" } }, withPerson: { Y: { agent: "b", since: ts, kept: true } } } });
    expect(card(said, "N")).toContain("⏰");
    expect(card(said, "Y")).toContain(translator("tr")("withYou_mark"));
  });

  it("each card at work says on which computer it is and why; without the mode it is as before", () => {
    const m = model({ together });
    expect(card(m, "X")).toContain("🖥 bu bilgisayar · senin girişini gerektiriyor");
    expect(card(m, "Y")).toContain("🖥 Mini · işi en az olan oydu");
    expect(card(m, "Y", "en")).toContain("🖥 Mini · it had the least to do");
    // Said once, and not of one that is nowhere.
    expect(card(m, "Y").match(/🖥/g)).toHaveLength(1);
    for (const id of ["W", "N", "D"]) expect(card(m, id)).not.toContain("🖥");
    const off = model({ together, computers: computers(false) });
    expect(card(off, "Y")).toContain("🖥 Mini · kapalı · işi en az olan oydu");
    // The reason of an earlier place says nothing of this one.
    expect(placeLine(model({ together: { places: { Y: { why: "freest" } }, waits: {} } }), m.snap.get("Y")!, translator("en"))).toEqual({ name: "Mini", off: false, text: "Mini" });
    const before = model({}, false);
    expect(card(before, "X")).not.toContain("🖥");
    expect(card(before, "Y")).toContain("computer-mark");
    for (const lang of ["en", "tr"] as Lang[]) for (const why of PLACE_WHY) expect(translator(lang)(`place_${why}`)).not.toContain("place_");
  });

  it("a ready task says what it waits for", () => {
    const t = translator("tr");
    const note = (wait: object) => {
      const m = model({ together: { places: {}, waits: { W: wait } }, away: { W: [{ computer: "d_mini", why: "off" }] } });
      return cardNote(m, m.snap.get("W")!, t);
    };
    expect(note({ why: "paths", task: "X", path: "src/a/" })).toBe("⏳ X bitsin diye bekliyor: ikisi de src/a/ yolunu değiştiriyor.");
    expect(note({ why: "paths", task: "N" })).toContain("yol yazmıyor");
    expect(note({ why: "paths", task: "N", next: true })).toContain("Sıra önce N görevinde");
    expect(note({ why: "load" })).toContain("sınırında");
    // The same words where the manager or the person's screen meets them as an error.
    expect(localError(new NotNow("W", { task: "X", path: "src/a.b/", works: true }).message, t)).toBe(t("together_paths", { task: "X", path: "src/a.b/" }));
    expect(localError(new NotNow("W", { task: "X", works: true }).message, t)).toBe(t("together_noPaths", { task: "X" }));
    expect(localError(new NotNow("W").message, t)).toBe(t("err_computerBusy"));
  });

  it("the switch is there when there is another computer, and says what becomes of tasks without paths", () => {
    const dialog = (m: ReturnType<typeof model>, lang: Lang = "tr") => show(lang, createElement(ProjectSettingsDialog, { model: m, onClose: () => undefined, onDone: () => undefined, onCowork: () => undefined }));
    expect(dialog(model({ computers: undefined }, false))).not.toContain("birlikte çalışsın");
    const off = dialog(model({ computers: undefined, others: true }, false));
    expect(off).toContain("Bilgisayarlarım birlikte çalışsın");
    expect(off).not.toContain("yol yazmıyor");
    // It is not turned on with one click: that is the last step of setting it up.
    expect(off).toContain("Cowork ayarla…");
    expect(off.match(/type="checkbox"/g)).toHaveLength(1);
    expect(dialog(model({})).match(/type="checkbox"/g)).toHaveLength(2);
    // Done ones do not count.
    expect(withoutPaths(model({}))).toEqual({ open: 4, none: 1 });
    expect(dialog(model({}))).toContain("Açık 4 görevin 1 tanesinde yol yazmıyor.");
    // On and no other computer any more: it can still be turned off.
    expect(dialog(model({ computers: undefined }), "en")).toContain("Work together on my computers");
  });

  it("setting it up says in plain words what each computer lacks, and why it cannot be turned on", () => {
    const m = model({}, false);
    const ready: Ready = { v: 1, repo: "same", push: "yes", chats: [{ chat: "a", signIn: "yes" }, { chat: "b", signIn: "no" }], disk: "yes", memory: "yes" };
    const screen = (over: object, lang: Lang = "tr") => show(lang, createElement(ComputersReady, { model: m, check: { at: ts, here: ready, others: [], blocks: [], ...over } }));
    const mini = { id: "d_mini", name: "Mini", state: "ready" as const, ready: { ...ready, repo: "noRemote" as const, chats: [{ chat: "a", signIn: "missing" as const }], disk: "no" as const } };
    const html = screen({ others: [mini], blocks: [{ computer: "d_mini", why: "noRemote" }] });
    for (const said of ["Bu bilgisayar", "Aynı depo klonlu", "Depoya kod gönderebiliyor", "Giriş var: a", "Programına giriş yapılmamış: b", "Cowork henüz açılamaz", "Mini: kodun GitHub gibi bir yerde uzak deposu yok", "Programı kurulu değil: a", "Diskte 5 GB&#x27;tan az boş yer var".replace("&#x27;", "'")]) expect(html).toContain(said);
    // Nothing is said about sending code where there is nowhere to send it.
    expect(html.match(/kod gönder/g)).toHaveLength(1);
    expect(screen({})).not.toContain("Cowork henüz açılamaz");
    expect(screen({ others: [{ id: "d_mini", name: "Mini", state: "off" }] }, "en")).toContain("It is off or not connected now.");
    // Every word a computer can answer has its sentence, in both languages.
    for (const lang of ["en", "tr"] as Lang[]) {
      for (const repo of REPO_STATES) for (const word of ["yes", "no", "unknown"] as const) expect(screen({ here: { ...ready, repo, push: word, disk: word, memory: word, chats: SIGN_INS.map((signIn) => ({ chat: signIn, signIn })) }, blocks: repo === "same" || repo === "some" ? [] : [{ why: repo }] }, lang)).not.toMatch(/cw_|\{\w+\}/);
      for (const state of THERE_STATES) if (state !== "ready") expect(screen({ others: [{ id: "x", name: "X", state }] }, lang)).not.toMatch(/cw_/);
    }
  });

  it("the suggestion can be taken or left task by task, and what runs at the same time follows from that", () => {
    const m = model({}, false);
    const changes = [{ id: "N", allowedPaths: ["docs/"], dependsOn: ["X"], mainOnly: true as const, why: "yalnız belge" }];
    const screen = (picked: string[]) => show("tr", createElement(SplitView, { model: m, changes, dropped: [{ task: "X", why: "circle", what: "Y" }], picked: new Set(picked), onPick: () => undefined, computers: 2 })).replace(/<[^>]+>/g, "");
    for (const said of ["Değiştireceği yerler: docs/", "X bekle", "Yalnız ana bilgisayarında", "yalnız belge", "Cevabın 1 parçası alınmadı", "bu görev ile Y birbirini beklerdi"]) expect(screen(["N"])).toContain(said);
    expect(screen([])).toContain("X · Y 2 görev aynı andaW tek başınaN tek başına, çünkü yolu yazmıyor");
    expect(screen(["N"])).toContain("X · Y 2 görev aynı andaW · N 2 görev aynı anda");
  });
});
