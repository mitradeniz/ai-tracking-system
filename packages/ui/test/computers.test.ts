import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ComputersView, ComputerView } from "../src/api.ts";
import { ComputerList } from "../src/components/Computers.tsx";
import { I18nContext, translator, type Lang } from "../src/i18n.ts";

const now = Date.parse("2026-12-25T12:00:00Z");
const me: ComputerView = { kid: "d_me", name: "Studio", me: true, now: true, at: now, tasks: [], vitals: { v: 1, app: "0.3.1", cpu: 12, cores: 10, memory: { free: 4 * 1024 ** 3, total: 16 * 1024 ** 3 }, disk: { free: 300e9, total: 500e9 }, chats: 0, limits: [] } };
const mini: ComputerView = {
  kid: "d_mini",
  name: "Mini",
  online: true,
  now: true,
  at: now - 60_000,
  tasks: Array.from({ length: 7 }, (_, i) => ({ project: "Page", task: `P-${i}`, title: `Work ${i}` })),
  vitals: { v: 1, app: "0.3.0", cpu: 95, memory: { free: 2.5 * 1024 ** 3, total: 16 * 1024 ** 3 }, disk: { free: 14e9, total: 494e9 }, chats: 2, limits: [{ cli: "Claude Code", until: "2026-12-25T14:00:00Z", known: true }] },
};
const show = (others: ComputerView[], lang: Lang, more: Partial<ComputersView> = {}) =>
  renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, createElement(ComputerList, { view: { computers: [me, ...others], cloud: true, connected: true, ...more }, now }))).replaceAll("&#x27;", "'");
/** Only the part of the second computer. */
const second = (html: string) => html.slice(html.indexOf("<b>Mini</b>") - 60);

describe("the person's computers", () => {
  it("are shown with their load, room, chats, tasks and who waits for a limit", () => {
    const tr = show([mini], "tr");
    for (const s of ["Studio", "Bu bilgisayar", "Sürüm 0.3.1", "%12 meşgul", "4 GB boş, toplam 16", "300 GB boş, toplam 500", "Çalışan sohbet yok"]) expect(tr).toContain(s);
    for (const s of ["Bağlı", "Sürüm 0.3.0", "%95 meşgul", "2,5 GB boş, toplam 16", "14 GB boş, toplam 494", "2 sohbet çalışıyor", "Claude Code kullanım sınırında", "P-4", "ve 2 tane daha"]) expect(second(tr)).toContain(s);
    expect(second(tr)).not.toContain("P-5");
    expect(tr).not.toMatch(/bilinmiyor|son bildirdiği/i);
    // Little is left of the processor and of the disk, not of the memory.
    expect(second(tr).match(/computer-track full/g)).toHaveLength(2);
    const en = show([mini], "en");
    for (const s of ["This computer", "95% busy", "2.5 GB free of 16", "2 chats at work", "Claude Code waits for its usage limit until", "and 2 more"]) expect(en).toContain(s);
  });

  it("have a number of chats at once, to be set on this one only", () => {
    const own = (atOnce: number | null) => renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator("tr"), lang: "tr" } }, createElement(ComputerList, { view: { computers: [{ ...me, atOnce }, { ...mini, atOnce: 7 }], cloud: true, connected: true }, now })));
    expect(own(null)).toContain('<option value="" selected="">sınır yok</option>');
    expect(own(3)).toContain('<option value="3" selected="">3</option>');
    // A number that is not in the list is shown all the same.
    expect(own(7)).toContain('<option value="7" selected="">7</option>');
    expect(own(3).match(/Bütün projelerde aynı anda en fazla/g)).toHaveLength(1);
    // A server from before says nothing of it.
    expect(show([mini], "tr")).not.toContain("Bütün projelerde");
  });

  it("do not show what was as if it were now", () => {
    const off = second(show([{ ...mini, online: false, seenAt: now - 20 * 60_000, now: false, at: now - 23 * 60_000 }], "tr"));
    expect(off).toContain("Son görülme: 20 dakika önce");
    expect(off).toContain("Şu anki durumu değil, son bildirdiği: 23 dakika önce");
    expect(off).not.toContain("cloud-online");
    expect(show([{ ...mini, online: false, now: false }], "en")).toContain('<li class="old">');
    // Connected by the hub's word, and silent for long.
    expect(second(show([{ ...mini, now: false, at: now - 30 * 60_000 }], "en"))).toContain("Not from now: this is how it was 30 minutes ago");
    // This computer has no connection itself: nobody is called connected.
    const alone = show([{ ...mini, now: false }], "en", { connected: false, listedAt: new Date(now - 5 * 60_000).toISOString() });
    expect(alone).toContain("not connected to the hub now");
    expect(alone).not.toContain("cloud-online");
    expect(alone).toContain("Last seen: 5 minutes ago");
    // The time a limit waited for has passed meanwhile.
    expect(second(show([{ ...mini, now: false, vitals: { ...mini.vitals!, limits: [{ cli: "Codex", until: "2026-12-25T11:00:00Z", known: false }] } }], "en"))).toContain("Codex waited for its usage limit until");
  });

  it("are not known when they say nothing, each with its reason, and without an error", () => {
    const silent: ComputerView = { kid: "d_mini", name: "Mini", online: true, now: false, tasks: [] };
    const cases: Array<[ComputerView, Partial<ComputersView>, RegExp, RegExp]> = [
      [silent, {}, /its app is too old: update it there/, /oradaki uygulama eski demektir/],
      [{ ...silent, online: false, seenAt: now }, {}, /not known: it is not connected/, /bilinmiyor: bağlı değil/],
      [silent, { hubOld: true }, /Update the hub/, /Hub'ı güncelle/],
      [silent, { connected: false }, /this computer is not connected/, /bu bilgisayar hub'a bağlı değil/],
    ];
    for (const [c, view, en, tr] of cases) {
      expect(second(show([c], "en", view))).toMatch(en);
      expect(second(show([c], "tr", view))).toMatch(tr);
      expect(second(show([c], "en", view))).not.toContain("computer-bars");
    }
    // A version that says less, or more than this one can read.
    const some = second(show([{ ...mini, vitals: { v: 1, cpu: 5 } }], "tr"));
    for (const s of ["%5 meşgul", "Bilinmiyor", "Sürümü bilinmiyor", "Kaç sohbetin çalıştığı bilinmiyor"]) expect(some).toContain(s);
    expect(show([], "tr")).toContain("güvenilen başka bir bilgisayar yok");
    expect(show([], "tr", { cloud: false, connected: false })).toContain("Ayarlar → Bulut'tan bağla");
  });
});
