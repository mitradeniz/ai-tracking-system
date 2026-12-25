import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { computeBoard, PLACE_WHY, ProjectFileSchema, serializeBoard, type TrackEvent } from "@aitrack/core";
import { NotNow } from "../../server/src/runners/together.ts";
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
    const dialog = (m: ReturnType<typeof model>, lang: Lang = "tr") => show(lang, createElement(ProjectSettingsDialog, { model: m, onClose: () => undefined, onDone: () => undefined }));
    expect(dialog(model({ computers: undefined }, false))).not.toContain("birlikte çalışsın");
    const off = dialog(model({ computers: undefined, others: true }, false));
    expect(off).toContain("Bilgisayarlarım birlikte çalışsın");
    expect(off).not.toContain("yol yazmıyor");
    // Done ones do not count.
    expect(withoutPaths(model({}))).toEqual({ open: 4, none: 1 });
    expect(dialog(model({}))).toContain("Açık 4 görevin 1 tanesinde yol yazmıyor.");
    // On and no other computer any more: it can still be turned off.
    expect(dialog(model({ computers: undefined }), "en")).toContain("Work together on my computers");
  });
});
