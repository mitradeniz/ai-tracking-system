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

  it("have the server's refusals in the person's language", () => {
    for (const lang of ["en", "tr"] as const) {
      const t = translator(lang);
      const known: Array<[string, string]> = [
        ["This computer is not connected to the hub now.", t("hub_offline")],
        ["This computer's policy.json cannot be read, so no project is taken from the hub.", t("hub_noPolicy")],
        ["This project cannot be opened here now: closed.", t("hub_changed")],
        ["This project is on this computer already.", t("hub_changed")],
        ["Choose the project's code folder: a folder that is on this computer.", t("hub_noFolder")],
        ["The project's file is in this folder already: /a b/plan.aitrack", t("hub_fileThere", { path: "/a b/plan.aitrack" })],
        ["Another file has this name already: /a b/page.aitrack", t("hub_nameTaken", { path: "/a b/page.aitrack" })],
      ];
      for (const [message, shown] of known) expect(localError(message, t)).toBe(shown);
    }
  });
});
