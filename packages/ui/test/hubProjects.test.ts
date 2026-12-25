import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { HubProject } from "../src/api.ts";
import { HubList } from "../src/components/HubProjects.tsx";
import { I18nContext, translator, type Lang } from "../src/i18n.ts";
import { localError } from "../src/model.ts";

const show = (list: HubProject[], lang: Lang, first?: string) =>
  renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, createElement(HubList, { list, busy: false, onOpen: () => undefined, first }))).replaceAll("&#x27;", "'").replaceAll("&quot;", '"');

describe("the projects of the other computers", () => {
  it("are shown with their name, tasks and computer, and one asks only for the code folder", () => {
    const list: HubProject[] = [{ id: "page", name: "My page", tasks: 12, by: "Studio" }, { id: "own", name: "own", tasks: 1, mine: true }];
    const tr = show(list, "tr");
    for (const s of ["My page", "12 görev · planın geldiği yer: Studio", "1 görev · planın geldiği yer: bu bilgisayar", "Kod klasörünü göster…"]) expect(tr).toContain(s);
    const en = show(list, "en");
    for (const s of ["12 tasks · plan from Studio", "1 task · plan from this computer", "Show the code folder…"]) expect(en).toContain(s);
    expect(en).not.toContain("<input");
    expect(show(list, "en", "page").match(/<input/g)).toHaveLength(1);
    expect(show(list, "tr", "page")).toContain("Bu bilgisayardaki kod klasörü");
    expect(show([], "tr")).toContain("bu bilgisayarda olmayan bir proje yok");
  });

  it("say why one cannot be opened and what to do, each reason its own, and offer no button", () => {
    const reasons: Array<[HubProject, Record<Lang, RegExp>]> = [
      [{ id: "p", why: "policy" }, { en: /policy\.json.*add its id/, tr: /policy\.json.*listesine ekle/ }],
      [{ id: "p", why: "none" }, { en: /not on the hub yet.*approve this computer there/, tr: /henüz hub'da yok.*bilgisayar olarak onayla/ }],
      [{ id: "p", why: "untrusted" }, { en: /not from a computer that you trust.*type its code/, tr: /güvendiğin bir bilgisayardan gelmiyor.*kodunu/ }],
      [{ id: "p", why: "closed", by: "Studio" }, { en: /from Studio, but.*no key.*On Studio/, tr: /Studio.*anahtarı henüz gelmedi/ }],
      [{ id: "p", why: "closed", mine: true }, { en: /wrote the newest plan itself.*another computer/, tr: /bu bilgisayar yazmış.*başka bir bilgisayarda/ }],
      [{ id: "p", why: "errors", by: "Studio", detail: "DETAIL" }, { en: /from Studio has errors.*Update the app.*DETAIL/, tr: /Studio.*hata var.*güncelle.*DETAIL/ }],
    ];
    for (const lang of ["en", "tr"] as const) {
      const said = reasons.map(([p, words]) => {
        const html = show([p], lang, "p");
        expect(html).toMatch(words[lang]);
        expect(html).not.toMatch(/<button|<input|\{\w+\}|undefined/);
        return html;
      });
      expect(new Set(said).size).toBe(reasons.length);
    }
  });

  it("can be removed from the hub, but for those another computer shares, and only after a question that says what goes", () => {
    const asked = (p: HubProject, lang: Lang, sure?: string) =>
      renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, createElement(HubList, { list: [p], busy: false, onOpen: () => undefined, onRemove: () => undefined, sure }))).replaceAll("&#x27;", "'");
    const left: HubProject = { id: "left-page", why: "untrusted" };
    for (const p of [left, { id: "a", why: "none" }, { id: "b", why: "policy" }, { id: "c", name: "Own", mine: true }, { id: "d", why: "untrusted", by: "Studio" }] as HubProject[]) expect(asked(p, "tr"), p.id).toContain("Hub'dan kaldır…");
    for (const p of [{ id: "a", name: "Page", by: "Studio" }, { id: "b", why: "closed", by: "Studio" }, { id: "c", why: "errors", by: "Studio" }] as HubProject[]) expect(asked(p, "tr", p.id), p.id).not.toMatch(/Hub'dan kaldır|Kalıcı olarak sil/);
    // First only the question's button; then what is deleted, that it is for good, and a way back.
    expect(asked(left, "tr")).not.toContain("Kalıcı olarak sil");
    const tr = asked(left, "tr", "left-page");
    for (const s of ["left-page için duran her şey silinir", "telefonunun ve bilgisayarlarının listesinden", "geri alınamaz", "proje dosyaları ve kod olduğu gibi kalır", "Kalıcı olarak sil", "Vazgeç"]) expect(tr).toContain(s);
    expect(asked(left, "en", "left-page")).toMatch(/All that the hub has of left-page is deleted.*cannot be undone.*Delete for good.*Cancel/);
    expect(asked({ id: "c", name: "Own", mine: true }, "en", "c")).toContain("Own (c)");
  });

  it("have the server's refusals in the person's language", () => {
    for (const lang of ["en", "tr"] as const) {
      const t = translator(lang);
      const known: Array<[string, string]> = [
        ["This computer is not connected to the hub now.", t("hub_offline")],
        ["This computer's policy.json cannot be read, so no project is taken from the hub.", t("hub_noPolicy")],
        ["This project cannot be opened here now: closed.", t("hub_changed")],
        ["This project is on this computer already.", t("hub_changed")],
        ["A computer still shares this project: Mac mini, Studio", t("hub_shared", { names: "Mac mini, Studio" })],
        ["A computer still shares this project: one that is not trusted here", t("hub_sharedUnknown")],
        ["The hub cannot remove projects yet: it has to be updated.", t("hub_tooOld")],
        ["Choose the project's code folder: a folder that is on this computer.", t("hub_noFolder")],
        ["The project's file is in this folder already: /a b/plan.aitrack", t("hub_fileThere", { path: "/a b/plan.aitrack" })],
        ["Another file has this name already: /a b/page.aitrack", t("hub_nameTaken", { path: "/a b/page.aitrack" })],
      ];
      for (const [message, shown] of known) expect(localError(message, t)).toBe(shown);
    }
  });
});
