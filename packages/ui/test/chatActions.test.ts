import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ActionLogEntry, ActionsView, HubProject } from "../src/api.ts";
import { logDetail } from "../src/chatActions.ts";
import { ChatActionsView, ChatRequestsStrip } from "../src/components/ChatActions.tsx";
import { HubList } from "../src/components/HubProjects.tsx";
import { I18nContext, translator, type Lang } from "../src/i18n.ts";
import { localError } from "../src/model.ts";

const by = { key: "k", chat: "a", name: "Mimar", project: "Sayfa" };
const target = { name: "Shop", key: "s", file: "/code/shop/shop.aitrack" };
const at = "2026-12-28T10:00:00.000Z";
const view: ActionsView = {
  allowed: { projects: ["s"], hub: ["far"] },
  requests: [
    { id: "1", at, by, action: "dispatch", target, args: { auto: "on" }, why: "<b>now</b>" },
    { id: "2", at, by, action: "cowork", target, args: { changes: [{ id: "T1", allowedPaths: ["src/"], dependsOn: ["T0"], mainOnly: true }] } },
  ],
  log: [
    { at, outcome: "refused", action: "approve", by, detail: '"approve" is not something a chat can do. It can: list.', times: 3 },
    { at, outcome: "refused", action: "add-chat", detail: "It did not show which chat it is." },
    { at, outcome: "done", action: "add-chat", by, target, detail: "Çizer (cizer): Claude Code, access edit" },
    { at, outcome: "allowed", target },
  ],
};
const show = (lang: Lang, element: Parameters<typeof createElement>[0], props: object) =>
  renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, createElement(element as never, props))).replaceAll("&#x27;", "'").replaceAll("&quot;", '"');
const page = (lang: Lang, v = view) => show(lang, ChatActionsView, { view: v, projects: [{ key: "s", name: "Shop" }, { key: "b", name: "Bank" }], busy: false, onDecide: () => undefined, onAllow: () => undefined });

describe("what chats do in the app, for the person", () => {
  it("shows all that happens on a click, by which chat, and where the project is", () => {
    const html = page("tr");
    for (const text of ["otomatik dağıtım açılsın", "/code/shop/shop.aitrack", "Mimar sohbetinden (Sayfa)", "Onayla", "Hayır", "T1", "src/", "T0", "far", "hub'da, burada açık değil"]) expect(html).toContain(text);
    // The chat's words are text.
    expect(html).toContain("&lt;b&gt;now&lt;/b&gt;");
    expect(html.match(/checked=""/g)).toHaveLength(2);
    expect(page("en")).toContain("turn automatic dispatch on");
  });

  it("writes down who did what, and what was refused, in the person's language", () => {
    const html = page("tr");
    for (const text of ["Mimar (Sayfa)", "“approve”", "bunu yalnız sen yapabilirsin", "×3", "Bilinmiyor", "hangi sohbet olduğunu göstermedi", "Çizer (cizer): Claude Code", "izin verdin"]) expect(html).toContain(text);
    const t = translator("tr");
    const said = (e: Pick<ActionLogEntry, "outcome" | "action" | "detail">) => logDetail(e, t);
    expect(said({ outcome: "done", action: "set-chat", detail: "a: model default → opus, effort low → high" })).toBe(`a: ${t("run_model")}: ${t("run_modelDefault")} → opus, ${t("run_effort")}: ${t("effort_low")} → ${t("effort_high")}`);
    expect(said({ outcome: "approved", action: "dispatch", detail: "off" })).toBe(t("chg_off"));
    expect(said({ outcome: "failed", action: "folder", detail: "Something new." })).toBe("Something new.");
    expect(localError("This request is not open any more.", t)).toBe(t("ca_err_gone"));
  });

  it("names the other computer a chat asked from", () => {
    const away = { ...by, computer: { id: "d_1", name: "Mini" } };
    const from = { ...view, requests: [{ ...view.requests[0]!, by: away }], log: [{ at, outcome: "done", action: "folder", by: away, target, detail: "/code" }] } as ActionsView;
    const html = page("tr", from);
    expect(html).toContain("Mimar sohbetinden (Sayfa, Mini bilgisayarında)");
    expect(html).toContain("Mimar (Sayfa, Mini bilgisayarında)");
    expect(page("en", from)).toContain("From Mimar (Sayfa, on Mini)");
    const t = translator("tr");
    expect(localError("The computer that asked for this is not one of yours any more.", t)).toBe(t("ca_err_computer"));
  });

  it("says above the board only that something waits", () => {
    const strip = (v: ActionsView | null) => show("en", ChatRequestsStrip, { view: v, onOpen: () => undefined });
    expect(strip(view)).toContain("Chats prepared 2 things");
    expect(strip({ ...view, requests: [] })).toBe("");
    expect(strip(null)).toBe("");
  });

  it("lets the person allow a project of the hub that can be opened", () => {
    const list: HubProject[] = [{ id: "far", name: "Far", tasks: 1, by: "Mini" }, { id: "shut", why: "none" }];
    const html = show("en", HubList, { list, busy: false, onOpen: () => undefined, allowed: ["far"], onAllow: () => undefined });
    expect(html.match(/Chats may open and set up/g)).toHaveLength(1);
    expect(html).toContain('checked=""');
  });
});
