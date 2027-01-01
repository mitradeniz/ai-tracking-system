import { readFile } from "node:fs/promises";
import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { addDevice, Connected, goAlong, LeadNote, newDevice, NoKey, SettingsBroken, staysOnHub, StrangerNote, revokeDevice, SureNewDevice, SureOut } from "../src/components/Cloud.tsx";
import { useNow } from "../src/components/Info.tsx";
import { RunEntry } from "../src/components/Manager.tsx";
import { ManagerChat } from "../src/components/ManagerChat.tsx";
import { NotDone } from "../src/components/ManagerNotDone.tsx";
import { Markdown, plainLine, splitReport } from "../src/components/Markdown.tsx";
import { tasksWithPerson } from "../src/components/PersonControl.tsx";
import { asksWhileWatching, computeBoard, lastQuestion, PHONE_REPLY, ProjectFileSchema, serializeBoard, WINDOW_ASKS, type TaskIssue, type TaskSnapshot, type TrackEvent } from "@aitrack/core";
import { waitingNow, type BoardState } from "../../server/src/cloud/board.ts";
import { AUTOMATION_ASKS, AUTOMATION_REFUSED } from "../../server/src/runners/runs.ts";
import { ApiError, type CloudDevice, type CloudView, type RunSummary } from "../src/api.ts";
import { I18nContext, translator, type Lang } from "../src/i18n.ts";
import { askedIn, askedOfManager, atWork, buildModel, cardNote, clockNote, closedIssuesOf, cloudNotes, localError, localReason, explainStep, foreignSession, formatTime, localMessage, managerTalks, modelName, nextLook, modelOption, notesOf, permissionRules, problemsOf, refusedReason, shownStatus, statusClass, statusLabel, tidied, type Model, waitNote, windowNotes, vaultState } from "../src/model.ts";
import { choiceReply, continueAfterAllow, continueAfterPermission, permissionGrant, settledBy, windowPick } from "../src/problemActions.ts";
import { managerAnswersThere, needsYou, needsYouNote, waitingForYou } from "../src/waiting.ts";
import type { ChatRunner, ManagerRun } from "../src/api.ts";

describe("steps of the manager that were refused", () => {
  const steps = [
    ...["ui-today", "ios-auth", "ui-today"].map((task) => ({ type: "close", task, ok: false, detail: "Not a task waiting for a decision." })),
    { type: "reply", task: "T1", ok: false, detail: "Not a task waiting for a decision." },
    { type: "close", task: "T2", ok: false, detail: "Something new." },
  ];
  it("are one line for each reason, with how many and which tasks, in the UI language", () => {
    const run = { id: "m-1", trigger: "manual", provider: "claude", state: "done", startedAt: "2026-12-30T00:00:00Z", forYou: [], actions: steps } as unknown as ManagerRun;
    const html = (lang: Lang) => renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, createElement(NotDone, { run })));
    const lines = html("tr").split("<li>").slice(1).map((l) => l.split(/<[^>]*>/).join(""));
    expect(lines).toEqual([
      "Kapattı · 3 adım: ui-today, ios-auth — görev bir karar beklemiyordu",
      "Cevap yazdı T1 — görev bir karar beklemiyordu",
      "Kapattı T2 — Something new.",
    ].map((l) => l.replace("Cevap yazdı", translator("tr")("mgr_action_reply"))));
    expect(html("en")).toContain("3 steps:");
    expect(html("en")).toContain("the task was not waiting for a decision");
  });

  it("say why in both languages, as far as the reason is known", () => {
    for (const lang of ["en", "tr"] as const) {
      const t = translator(lang);
      expect(refusedReason("Finished: only its open problems can be closed.", t)).toBe(t("mgr_no_finished"));
      expect(refusedReason("The person talks with b about T3 themselves; it is left alone until they hand it back.", t)).toBe(t("mgr_no_yours", { chat: "b", task: "T3" }));
      expect(refusedReason("T3 waits until 2026-12-31 10:00 (the person said so); it is left alone until then.", t)).toBe(t("mgr_no_held", { task: "T3", when: "2026-12-31 10:00" }));
      expect(refusedReason("Sending a task needs full authority; left for the person.", t)).toBe(t("mgr_no_authority"));
    }
  });
});

describe("putting the Terminal windows in order", () => {
  it("says how many, that there is none, and which stayed, in both languages", () => {
    for (const lang of ["en", "tr"] as const) {
      const t = translator(lang);
      expect(tidied({ arranged: 0, kept: 0 }, t)).toBe(t("tidy_none"));
      expect(tidied({ arranged: 0, kept: 2 }, t)).toBe(t("tidy_noneKept"));
      expect(tidied({ arranged: 3, kept: 0 }, t)).toMatch(/3$/);
      expect(tidied({ arranged: 3, kept: 1 }, t)).toMatch(/3\..*1$/);
      expect(tidied({ arranged: 3, kept: 0, elsewhere: 2 }, t)).toBe(`${t("tidy_done", { n: 3 })}. ${t("tidy_elsewhere", { n: 2 })}`);
      expect(localError("Terminal did not answer in time, so its windows may not all be in order. Try again in a moment.", t)).toBe(t("err_tidyLate"));
    }
  });
});

describe("a chat's Terminal window on the board", () => {
  it("says that it looks frozen, or is over and still open, and nothing of one that is quiet or asks", () => {
    const model = (runners: object) => ({ runners }) as unknown as Parameters<typeof windowNotes>[0];
    const window = { agent: "b", task: "T3", busy: true };
    for (const lang of ["en", "tr"] as Lang[]) {
      const t = translator(lang);
      const notes = (runners: object, agent = "b") => windowNotes(model(runners), agent, t);
      expect(notes({ windows: [{ ...window, stuck: true }] })).toEqual([t("win_stuck")]);
      expect(notes({ windows: [{ ...window, stuck: true }] }, "a")).toEqual([]);
      expect(notes({ windows: [{ ...window, unkept: true }] })).toEqual([t("win_unkept")]);
      expect(notes({ windows: [{ ...window, unkept: true }] }, "a")).toEqual([]);
      for (const quiet of [window, { ...window, busy: false }, { ...window, question: "Which one?" }, { ...window, watching: "CI" }]) expect(notes({ windows: [quiet] })).toEqual([]);
      expect(notes({ windows: [], left: [{ agent: "b", task: "T3" }, { agent: "b", task: "T4", used: true }, { agent: "a", task: "T1" }] })).toEqual([t("win_left", { task: "T3" }), t("win_leftUsed", { task: "T4" })]);
      expect(windowNotes({} as Parameters<typeof windowNotes>[0], "b", t)).toEqual([]);
      // macOS has not let the app control the terminal app: why, and what to do, as the button says it.
      expect(notes({ control: { b: "asking" } })).toEqual([localError(AUTOMATION_ASKS, t)]);
      expect(notes({ control: { b: "refused" } })).toEqual([localError(AUTOMATION_REFUSED, t)]);
      expect(notes({ control: { a: "asking" } })).toEqual([]);
      expect(localError(AUTOMATION_ASKS, t)).toBe(t("err_automationAsks"));
      expect(localError(AUTOMATION_REFUSED, t)).toBe(t("err_automation"));
    }
    expect(translator("tr")("win_unkept")).toMatch(/^Disk dolu ya da yazılamıyor, bu yüzden bu sohbetin penceresinin kaydı tutulamıyor\./);
    expect(translator("en")("win_unkept")).toMatch(/^The disk is full or cannot be written/);
    expect(translator("tr")("win_leftUsed", { task: "T4" })).toMatch(/^T4 görevinin Terminal penceresi bitti ama hâlâ açık\. Şimdi kapatma/);
  });
});

describe("permission rules", () => {
  it("allows each command of a refused command line", () => {
    expect(permissionRules('Bash cd "/a b/c" && find . -type f | sort | sed \'s#x##\' && wc -l contracts/…')).toEqual([
      "Bash(cd:*)",
      "Bash(find:*)",
      "Bash(sort:*)",
      "Bash(sed:*)",
      "Bash(wc:*)",
    ]);
    expect(permissionRules("Bash git push origin main")).toEqual(["Bash(git push:*)"]);
    expect(permissionRules("Bash NODE_ENV=test /usr/local/bin/node x.mjs")).toEqual(["Bash(node:*)"]);
    expect(permissionRules("WebFetch https://example.com")).toEqual(["WebFetch"]);
  });
});

describe("chat messages", () => {
  it("takes the report off the end of a message", () => {
    const fenced = splitReport('Done.\n\n```aitrack-report\n{"task":"T1","status":"done"}\n```');
    expect(fenced).toEqual({ text: "Done.", report: '{"task":"T1","status":"done"}' });
    const code = splitReport('Done.\n\n```aitrack-report\n{"task":"T1","summary":"a line like ```npm test``` hung"}\n```\nBye.');
    expect(code).toEqual({ text: "Done.\n\n\nBye.", report: '{"task":"T1","summary":"a line like ```npm test``` hung"}' });
    const bare = splitReport('All set.\n```json\n{"task":"T1","status":"blocked","pr":null}\n```\n');
    expect(bare.text).toBe("All set.");
    expect(JSON.parse(bare.report!)).toMatchObject({ task: "T1", status: "blocked" });
    expect(splitReport("Just text with {braces}.")).toEqual({ text: "Just text with {braces}.", report: null });
  });
});

describe("the cloud screen when the hub gives nothing", () => {
  const tr = translator("tr");
  const connected = { configured: true, enabled: true, status: { connected: true } };
  const listedAt = "2026-12-23T00:12:00.000Z";

  it("says nothing while all is well, or the hub is off here", () => {
    expect(cloudNotes({ ...connected, listedAt }, tr, "tr")).toEqual({});
    expect(cloudNotes({ configured: true, enabled: false, error: "x", problem: "busy" }, tr, "tr")).toEqual({});
  });

  it("says why it is not connected and that the list is an older one, the reason once", () => {
    const off = { configured: true, enabled: true, status: { connected: false, error: "fetch failed", problem: "unreachable" as const }, error: "The hub cannot be reached: fetch failed", problem: "unreachable" as const };
    const old = cloudNotes({ ...off, listedAt }, tr, "tr");
    expect(old.state).toBe("Hub'a ulaşılamıyor: kapalı olabilir ya da bu bilgisayarın bağlantısı yoktur.");
    expect(old.list).toMatch(/^Bu liste .+ tarihli; kendiliğinden yeniden denenecek\.$/);
    expect(cloudNotes(off, tr, "tr").list).toBe("Hub'daki liste henüz okunamadı: yalnız burada güvenilen cihazlar görünüyor.");
    expect(cloudNotes({ ...connected, status: { connected: false } }, tr, "tr")).toEqual({});
  });

  it("names the projects that cannot go to the hub because they have one id", () => {
    const view = { ...connected, status: { connected: true, sameId: ["Demo", "Demo copy"] }, listedAt };
    expect(cloudNotes(view, tr, "tr").state).toMatch(/kimliği aynı.*Demo, Demo copy/);
    expect(cloudNotes(view, translator("en"), "en").state).toMatch(/same id.*Demo, Demo copy/);
  });

  it("says in a task's history when a reply came from the phone without the fingerprint", () => {
    expect(localMessage(`${PHONE_REPLY}Red`, tr)).toBe("Yanıtın, telefondan parmak izi olmadan: Red");
    expect(localMessage("Reply sent: Red", tr)).toBe("Yanıtın: Red");
  });

  it("says with the list what only the list met", () => {
    const busy = cloudNotes({ ...connected, error: "The hub: too many requests", problem: "busy", listedAt }, tr, "tr");
    expect(busy.state).toBeUndefined();
    expect(busy.list).toMatch(/^Hub beklemeni istiyor: bu ağdan kısa sürede çok fazla istek geldi\. Bu liste /);
  });

  it("keeps a message it has no sentence for", () => {
    expect(cloudNotes({ configured: true, enabled: true, error: "The hub: something new" }, translator("en"), "en")).toEqual({
      state: "The hub: something new",
      list: "The hub's list has not been read yet: only devices trusted here are shown.",
    });
  });
});

describe("a wrong clock on the cloud screen", () => {
  const MIN = 60_000;
  const on: CloudView = { configured: true, enabled: true, hub: "https://hub.example.com", name: "Mac", kid: "d_mac", code: "AAAA-BBBB-CCCC-DDDD", status: { connected: true }, devices: [] };
  const shown = (view: CloudView, lang: Lang) =>
    renderToStaticMarkup(createElement(I18nContext.Provider, { value: { lang, t: translator(lang) } }, createElement(Connected, { view, busy: false, act: async () => true }))).replace(/&#x27;/g, "'");

  it("is said in both languages, with how much it is off and what to do", () => {
    const tr = shown({ ...on, clockOff: 10 * MIN - 1000 }, "tr");
    expect(tr).toContain("Bu bilgisayarın saati hub'ın saatinden yaklaşık 10 dakika ileri.");
    expect(tr).toMatch(/role="alert".*Sistem Ayarları → Genel → Tarih ve Saat/);
    const en = shown({ ...on, clockOff: -10 * MIN }, "en");
    expect(en).toContain("This computer's clock is about 10 minutes behind the hub's.");
    expect(en).toMatch(/role="alert".*System Settings → General → Date &amp; Time/);
  });

  it("is gone when the clock is right, and when the cloud is off here", () => {
    expect(shown(on, "tr")).not.toContain("cloud-clock");
    expect(shown({ ...on, enabled: false, clockOff: 10 * MIN }, "tr")).not.toContain("cloud-clock");
  });

  it("stands beside a damaged list of trusted devices, which is said with what to do", () => {
    for (const [lang, what, how] of [["tr", "Güvenilen cihazların listesi bozulmuş", "ekranındaki kodu aşağıya yaz"], ["en", "The list of trusted devices is damaged", "Type the code on the screen of each device"]] as const) {
      const html = shown({ ...on, trustBroken: true }, lang);
      expect(html).toMatch(new RegExp(`role="alert".*${what}.*${how}`));
      expect(shown(on, lang)).not.toContain(what);
    }
  });

  it("is told in minutes, hours or days", () => {
    const why = (off: number, lang: Lang = "en") => clockNote({ ...on, clockOff: off }, translator(lang), lang)!.why;
    expect(why(61_000)).toContain("about 1 minute ahead");
    expect(why(-3 * 60 * MIN)).toContain("about 3 hours behind");
    expect(why(-3 * 60 * MIN, "tr")).toContain("yaklaşık 3 saat geri");
    expect(why(400 * 1440 * MIN)).toContain("about 400 days ahead");
  });

  it("is said once when the hub refuses the computer for it, and never in the hub's own words", () => {
    const refused: CloudView = { ...on, status: { connected: false, error: "issued in the future", problem: "clock" }, error: "The hub: issued in the future", problem: "clock" };
    for (const lang of ["en", "tr"] as const) {
      const t = translator(lang);
      const both = shown({ ...refused, clockOff: 10 * MIN }, lang);
      expect(both).not.toContain(t("cloud_problem_clock"));
      expect(both).not.toContain("issued in the future");
      // Off by less than a minute, and refused all the same (a sign-in is valid for 30 seconds).
      expect(cloudNotes(refused, t, lang).state).toBe(t("cloud_problem_clock"));
      for (const said of ["The hub: expired", "The hub: issued in the future"]) expect(localError(said, t)).toBe(t("cloud_problem_clock"));
    }
  });
});

describe("this computer's key on the cloud screen", () => {
  const phone: CloudDevice = { kid: "d_p", name: "Phone", kind: "app", state: "active", trusted: { name: "Phone", by: "you" } };
  const base: CloudView = { configured: true, enabled: true, name: "Mac mini", hub: "https://hub.example.com", devices: [phone] };
  const show = (view: CloudView, lang: Lang, of: typeof Connected | typeof NoKey = Connected) =>
    renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, createElement(of as typeof Connected, { view, busy: false, act: async () => true }))).replaceAll("&#x27;", "'");
  const without = (problem: CloudView["problem"], more: Partial<CloudView> = {}): CloudView => ({ ...base, keys: "keychain", problem, error: "ENGLISH TEXT", ...more });

  it("says that the settings are damaged, and what to do, above the form to connect", () => {
    for (const [lang, what, how] of [["tr", "bağlantı ayarları bozulmuş", "adını aşağıya yeniden yaz"], ["en", "connection settings are damaged", "name again below"]] as const) {
      const html = show(base, lang, SettingsBroken as unknown as typeof NoKey);
      expect(html).toMatch(new RegExp(`role="alert".*${what}.*${how}`));
      const t = translator(lang);
      expect(localError("This computer's settings for the hub are damaged and cannot be read: x", t)).toBe(t("cloud_configBroken"));
      expect(localError("The list of trusted devices could not be changed: x", t)).toBe(t("err_cloudTrustList"));
    }
  });

  it("says where the key is, under the code", () => {
    const at = (keys: CloudView["keys"], lang: Lang) => show({ ...base, code: "7Z9C-R8J2-4KQM-X0TB", keys }, lang);
    expect(at("keychain", "en")).toMatch(/7Z9C-R8J2-4KQM-X0TB.*in this Mac's Keychain/);
    expect(at("file", "en")).toMatch(/7Z9C-R8J2-4KQM-X0TB.*in a file on this computer/);
    expect(at("keychain", "tr")).toMatch(/7Z9C-R8J2-4KQM-X0TB.*Mac'in Keychain'inde/);
    expect(at("file", "tr")).toMatch(/7Z9C-R8J2-4KQM-X0TB.*bir dosyada duruyor/);
    // Off, or without the hub: still.
    expect(show({ ...base, enabled: false, code: "7Z9C-R8J2-4KQM-X0TB", keys: "keychain" }, "en")).toContain("in this Mac's Keychain");
    expect(show({ ...base, code: "7Z9C-R8J2-4KQM-X0TB", keys: "keychain", problem: "unreachable", error: "x" }, "en")).toMatch(/hub cannot be reached.*7Z9C-R8J2-4KQM-X0TB.*in this Mac's Keychain/);
  });

  it("says in place of the code why the key cannot be read and what to do, each case its own", () => {
    const cases: [CloudView, Record<Lang, [RegExp, RegExp]>][] = [
      [without("key-locked"), { en: [/Keychain is locked/, /Unlock the Keychain, then quit the app and open it again/], tr: [/Keychain \(Anahtar Zinciri\) kilitli/, /kilidini aç, sonra uygulamadan çıkıp yeniden aç/] }],
      [without("key-missing"), { en: [/key is not in the Keychain/, /only connect as a new device.*<button[^>]*>Connect as a new device/], tr: [/anahtarı Keychain'de \(Anahtar Zinciri\) yok/, /yalnız yeni bir cihaz olarak.*<button[^>]*>Yeni cihaz olarak bağla/] }],
      [without("key-damaged"), { en: [/key in the Keychain is damaged/, /<button[^>]*>Connect as a new device/], tr: [/Keychain'deki \(Anahtar Zinciri\) anahtarı bozuk/, /<button[^>]*>Yeni cihaz olarak bağla/] }],
      [without("key-damaged", { keys: "file" }), { en: [/The file with this computer's key is damaged/, /<button[^>]*>Connect as a new device/], tr: [/anahtarının durduğu dosya bozuk/, /<button[^>]*>Yeni cihaz olarak bağla/] }],
      [without("key-failed"), { en: [/key could not be read\./, /Quit the app and open it again.*Do not delete anything/], tr: [/anahtarı okunamadı\./, /çıkıp yeniden aç.*Hiçbir şeyi silme/] }],
    ];
    for (const lang of ["en", "tr"] as const) {
      const reasons = cases.map(([view, said]) => {
        const html = show(view, lang);
        for (const s of said[lang]) expect(html, `${lang} ${view.problem}`).toMatch(s);
        // No empty place for a code, and nothing that needs the key: approving, revoking.
        const t = translator(lang);
        for (const k of ["cloud_addDevice", "cloud_revoke", "cloud_problem_unreachable", "cloud_keys_keychain", "cloud_keys_file"] as const) expect(html).not.toContain(t(k));
        expect(html).toContain(t("cloud_untrust"));
        // The button only for a key that is lost, and nothing is asked before it is pressed.
        expect(html.includes(`>${t("cloud_newKey")}</button>`), view.problem).toBe(view.problem === "key-missing" || view.problem === "key-damaged");
        expect(html).not.toContain(t("cloud_newKey_sure"));
        // The server's own words only where there are no others.
        expect(html.includes("ENGLISH TEXT")).toBe(view.problem === "key-failed");
        // The same before this computer is connected.
        for (const s of said[lang]) expect(show({ ...view, configured: false }, lang, NoKey)).toMatch(s);
        return /<strong[^>]*>(.*?)<\/strong>/.exec(html)![1]!;
      });
      expect(new Set(reasons).size).toBe(cases.length);
    }
  });

  it("offers no new key while there is one, or when only the hub is away", () => {
    for (const problem of [undefined, "unreachable", "busy", "waiting"] as const) expect(show({ ...base, code: "7Z9C-R8J2-4KQM-X0TB", keys: "keychain", ...(problem && { problem, error: "x" }) }, "en")).not.toContain("Connect as a new device");
  });

  it("asks once more, and says what it means for this computer", () => {
    const ask = (lang: Lang) => renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, createElement(SureNewDevice, { busy: false, onYes: () => undefined, onNo: () => undefined })));
    expect(ask("en")).toMatch(/becomes a new device with a new code.*approved on another computer that is connected.*not deleted.*>Yes<.*>Cancel</);
    expect(ask("tr")).toMatch(/yeni bir cihaz olur.*bağlı olan başka bir bilgisayarda onaylanması gerekir.*silinmez.*>Evet<.*>Vazgeç</);
  });

  it("registers with the new key where it was connected, and changes nothing else for the person", async () => {
    const t = translator("tr");
    const asked: unknown[][] = [];
    const calls = (refuse?: ApiError) => ({
      cloudNewKey: async () => {
        asked.push(["new-key"]);
        if (refuse) throw refuse;
        return { code: "C", aside: "device.json.x.old" };
      },
      cloudConnect: async (x: unknown) => (asked.push(["connect", x]), { state: "pending", code: "C" }),
    });
    const lost = without("key-missing");
    expect(await newDevice(calls(), lost, t)).toBe(t("cloud_waitsToast"));
    expect(asked).toEqual([["new-key"], ["connect", { hub: base.hub, name: base.name }]]);
    // Turned off by the person, or never connected: no more than the key.
    for (const view of [{ ...lost, enabled: false }, { ...lost, configured: false }]) {
      asked.length = 0;
      expect(await newDevice(calls(), view, t)).toBe("Bu bilgisayarın yeni bir kodu var.");
      expect(asked).toEqual([["new-key"]]);
    }
    // Refused, because the key may be good: said so by the answer's status, and not registered.
    asked.length = 0;
    await expect(newDevice(calls(new ApiError("whatever", 409)), lost, t)).rejects.toThrow(/Hiçbir şey değişmedi/);
    await expect(newDevice(calls(new ApiError("Internal error", 500)), lost, t)).rejects.toThrow("Internal error");
    expect(asked).toEqual([["new-key"], ["new-key"]]);
  });

  it("goes by the server's word, not by the text: a hub's message never offers a new key", () => {
    const html = show({ ...base, code: "7Z9C-R8J2-4KQM-X0TB", keys: "keychain", error: "This computer's key is not in the Keychain: make a new one" }, "en");
    expect(html).toContain("7Z9C-R8J2-4KQM-X0TB");
    expect(html).not.toContain("as a new device");
  });
});

describe("what the manager says", () => {
  const SAID = "Two are **done**.\n\n1. first\n\n2. second `npm test`\n   - under it\n\n> as you said\n\n```sh title=x\nnpm run build -- <all>\n```\n\n<img src=x onerror=alert(1)> [site](https://example.com) [bad](javascript:alert(1))";
  const run = (more: Partial<ManagerRun> = {}): ManagerRun => ({ id: "r1", trigger: "manual", provider: "claude", state: "done", startedAt: "2026-12-25T10:00:00.000Z", actions: [], forYou: [], message: "is **it** done?\n- or not", reply: SAID, ...more }) as ManagerRun;
  const shown = (of: Parameters<typeof createElement>[0], props: object) => renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator("en"), lang: "en" } }, createElement(of, props as never)));
  const inEye = (r: ManagerRun) => shown(ManagerChat as never, { projectKey: "k", state: { settings: {}, running: false, log: [r] }, now: Date.now(), line: () => ({}) });
  const inManager = (r: ManagerRun) => shown(RunEntry as never, { run: r, projectKey: "k", lang: "en" });

  it("has its bold words, lists, quotes and code, in the eye and on the manager's screen", () => {
    for (const html of [inEye(run()), inManager(run()), inEye(run({ reply: undefined, summary: SAID })), inManager(run({ reply: undefined, summary: SAID }))]) {
      expect(html).toContain("Two are <strong>done</strong>.");
      // Each number as it was written, though an empty line stands between them.
      expect(html).toContain('<ol start="1"><li>first</li></ol><ol start="2"><li>second <code>npm test</code><ul><li>under it</li></ul></li></ol>');
      expect(html).toContain("<blockquote><p>as you said</p></blockquote>");
      expect(html).toContain("<pre><code>npm run build -- &lt;all&gt;</code></pre>");
      expect(html).not.toContain("**done**");
    }
  });

  it("brings no markup of its own: HTML stays text, and only web addresses become links", () => {
    for (const html of [inEye(run()), inManager(run())]) {
      expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
      expect(html).not.toContain("<img");
      expect(html.match(/href="[^"]*"/g)).toEqual(['href="https://example.com"']);
    }
  });

  it("leaves the person's own message as they wrote it, and an error or a missing answer as it was", () => {
    for (const html of [inEye(run()), inManager(run())]) expect(html).toContain("is **it** done?\n- or not");
    expect(inEye(run({ reply: undefined }))).toMatch(/<p><b>[^<]*:<\/b> —<\/p>/);
    expect(inEye(run({ state: "failed", error: "it **broke**" }))).not.toContain("manager-says");
  });

  it("never stops at a line that looks like the beginning of a block", () => {
    const html = (text: string) => shown(Markdown as never, { text });
    // Each of these hung the page, until its memory was full.
    expect(html("```npm test``` passed")).toBe('<div class="md "><p><code>npm test</code> passed</p></div>');
    expect(html("so\n```ts title=x\na < b\n```\nend")).toBe('<div class="md "><p>so</p><pre><code>a &lt; b</code></pre><p>end</p></div>');
    expect(html("~~~ some text")).toBe('<div class="md "><pre><code></code></pre></div>');
    for (const text of ["```", "``` a ` b", "~~~", ">", "> ```x``` y", "- ```a``` b", "|", "|\n|-|", "#", "1.", "***", "```a```\n```b```"]) expect(html(text), text).toContain("md");
  });

  it("shows code under an item of a list in a box, and the list goes on with its numbers", () => {
    const html = (text: string) => shown(Markdown as never, { text }).replace(/^<div class="md ">(.*)<\/div>$/s, "$1");
    expect(html("1. Run:\n   ```sh\n   npm ci\n     x\n   ```\n2. Look")).toBe('<ol start="1"><li>Run:<pre><code>npm ci\n  x</code></pre></li><li>Look</li></ol>');
    // Words after it, a second one, and a list inside the list.
    expect(html("3. a\n   ```\n   1. no item\n   ```\n   then **b**\n   more\n   ~~~\n   d\n   ~~~\n   - c\n     ```\n     e\n     ```\n4. f")).toBe(
      '<ol start="3"><li>a<pre><code>1. no item</code></pre>then <strong>b</strong><br/>more<pre><code>d</code></pre><ul><li>c<pre><code>e</code></pre></li></ul></li><li>f</li></ol>',
    );
    // With empty lines around it, and one that is cut off before it closes.
    expect(html("1. Run:\n\n   ```\n   npm ci\n\n   x\n   ```\n\n2. Look")).toBe('<ol start="1"><li>Run:</li></ol><pre><code>npm ci\n\nx</code></pre><ol start="2"><li>Look</li></ol>');
    expect(html("- a\n  ```\n  npm ci")).toBe("<ul><li>a<pre><code>npm ci</code></pre></li></ul>");
    // Beside the list and not under its item: it ends the list, as before.
    expect(html("- a\n```\nb\n```\n- c")).toBe("<ul><li>a</li></ul><pre><code>b</code></pre><ul><li>c</li></ul>");
  });

  it("stands in one line without its marks", () => {
    expect(plainLine("## Now\n- **ATS-1** needs `npm ci`\n> yes")).toBe("Now\nATS-1 needs npm ci\nyes");
    expect(plainLine("2 * 3 * 4, __init__ and a_b")).toBe("2 * 3 * 4, __init__ and a_b");
  });
});

describe("a task that waits for the hub", () => {
  it("says so on its card, in both languages, and no more once it is not ready", () => {
    const model = { runners: { away: { T1: [{ why: "hub" }] } } } as unknown as Model;
    const card = (status: string, lang: Lang) => cardNote(model, { id: "T1", status, reasons: [] } as unknown as TaskSnapshot, translator(lang));
    expect(card("ready", "en")).toMatch(/hub cannot be reached.*does not begin on two computers.*goes on by itself/);
    expect(card("ready", "tr")).toMatch(/Hub'a ulaşılamıyor.*iki bilgisayarda birden başlamasın.*kendiliğinden sürer/);
    expect(card("started", "en")).not.toMatch(/hub/);
  });
});

describe("a computer that waits for approval", () => {
  const MIN = 60_000;
  const view = (left?: number, more: Partial<CloudView> = {}): CloudView => ({ configured: true, enabled: true, name: "Mac mini", hub: "https://hub.example.com", code: "7Z9C-R8J2-4KQM-X0TB", keys: "file", status: { connected: false, error: "not an active device", problem: "waiting" }, problem: "waiting", error: "The hub: not an active device", ...(left !== undefined && { waitsUntil: Date.now() + left }), ...more });
  const show = (v: CloudView, lang: Lang) =>
    renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, createElement(Connected, { view: v, busy: false, act: async () => true }))).replaceAll("&#x27;", "'");

  it("sees how long its registration still counts", () => {
    expect(show(view(7 * MIN + 42_400), "en")).toMatch(/Waits for approval\. Time left: 7:4\d<.*type the code below there.*7Z9C-R8J2/);
    expect(show(view(7 * MIN + 42_400), "tr")).toMatch(/Onay bekliyor\. Kalan süre: 7:4\d<.*aşağıdaki kodu oraya yaz.*7Z9C-R8J2/);
    for (const lang of ["en", "tr"] as const) {
      const t = translator(lang);
      expect(show(view(MIN), lang)).not.toContain(t("cloud_wait_over"));
      // Said once.
      expect(show(view(MIN), lang)).not.toContain(t("cloud_problem_waiting"));
    }
  });

  it("is told to register again once it ran out, beside the button that does it", () => {
    expect(show(view(-1), "en")).toMatch(/role="alert".*registration has run out.*Press Register again, then compare the code there anew.*<button class="btn primary"[^>]*>Register again<.*7Z9C-R8J2/);
    expect(show(view(-1), "tr")).toMatch(/role="alert".*kaydının süresi doldu.*Yeniden kaydol'a bas, sonra orada kodu yeniden karşılaştırıp onayla.*<button class="btn primary"[^>]*>Yeniden kaydol<.*7Z9C-R8J2/);
    for (const lang of ["en", "tr"] as const) expect(show(view(-1), lang).split(`>${translator(lang)("cloud_again")}</button>`)).toHaveLength(2);
    const t = translator("en");
    const now = Date.now();
    expect([1, 0].map((left) => waitNote(view(0, { waitsUntil: now + left }), t, now)?.over)).toEqual([false, true]);
  });

  it("hears of the limit when its end is not known, and nothing of it when it is connected or off", () => {
    expect(show(view(), "en")).toMatch(/keeps one for 10 minutes.*press Register again.*<button[^>]*>Register again</);
    expect(show(view(), "tr")).toMatch(/10 dakika tutar.*Yeniden kaydol'a bas.*<button[^>]*>Yeniden kaydol</);
    const t = translator("en");
    for (const more of [{ enabled: false }, { status: { connected: true } }]) expect(waitNote(view(-1, more), t, Date.now())).toBeNull();
  });

  it("is not found by its code: that says why and what to do first, and keeps the warning of another device", () => {
    for (const said of ["No device that waits for approval has a key with that code. Its registration…", "No active device has a key with that code. Check…"]) {
      expect(localError(said, translator("en"))).toMatch(/^No device matches this code\. Its registration may have run out.*10 minutes.*press Register again.*compare the code anew.*registered again, the codes are the same.*do not approve anything: the hub shows another device/);
      expect(localError(said, translator("tr"))).toMatch(/^Bu kodla eşleşen cihaz yok\. Kaydının süresi dolmuş olabilir.*10 dakika.*Yeniden kaydol'a bas.*kodu yeniden karşılaştır.*Kayıt yenilendiği ve kodlar aynı olduğu hâlde.*hiçbir şeyi onaylama: hub onun yerine başka bir cihaz/);
    }
    // The hub has it in its list yet, and refuses it.
    expect(localError("The hub: its pairing expired: register it again", translator("tr"))).toMatch(/kaydının süresi dolmuş.*Yeniden kaydol'a bas/);
    expect(localError("The hub: its pairing expired: register it again", translator("en"))).toMatch(/registration of that device has run out.*press Register again/);
  });
});

describe("who is connected, in the list of devices", () => {
  const now = Date.now();
  const listedAt = new Date(now - 5 * 60_000).toISOString();
  const active = (kid: string, name: string, kind: CloudDevice["kind"], more: Partial<CloudDevice> = {}): CloudDevice => ({ kid, name, kind, state: "active", trusted: { name, by: "you" }, ...more });
  const page = (devices: CloudDevice[], lang: Lang = "tr", more: Partial<CloudView> = {}) =>
    renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, createElement(Connected, { view: { configured: true, enabled: true, status: { connected: true }, listedAt, devices, ...more }, busy: false, act: async () => true })));
  const list = (html: string) => html.slice(html.indexOf("cloud-group"));

  it("says it for each, computers and phones apart", () => {
    const devices = [
      active("d_p", "Pixel", "app", { online: true }),
      active("d_m", "Studio", "node", { online: false, seenAt: now - 12 * 60_000 }),
      active("d_t", "Tablet", "app", { online: false }),
      active("d_l", "Laptop", "node", { online: false, seenAt: now - 5_000 }),
    ];
    const tr = list(page(devices));
    const order = ["Bilgisayarlar", "Studio", "Son görülme: 12 dakika önce", "Laptop", "Son görülme: az önce", "Telefonlar", "Pixel", "Bağlı", "Tablet", "Son görülme: henüz bilinmiyor"].map((x) => tr.indexOf(x));
    expect(order.every((at, i) => at > (order[i - 1] ?? -1)), order.join()).toBe(true);
    expect(tr).not.toContain("Tarayıcılar");
    const en = list(page(devices, "en"));
    for (const said of ["Computers", "Phones", "Connected", "Last seen: 12 minutes ago", "Last seen: just now", "Last seen: not known yet"]) expect(en).toContain(said);
    // Longer ago: the day and the time.
    const long = now - 3 * 86_400_000;
    expect(page([active("d_m", "Studio", "node", { online: false, seenAt: long })])).toContain(`Son görülme: ${formatTime(new Date(long).toISOString(), "tr")}`);
  });

  it("shows a vault's service by itself: not as a phone, and not as something to trust", async () => {
    const devices = [active("d_p", "Pixel", "app"), active("d_v", "Mini", "vault", { trusted: undefined })];
    const tr = list(page(devices));
    expect(tr.indexOf("Telefonlar")).toBeLessThan(tr.indexOf("Pixel"));
    expect(tr.indexOf("Pixel")).toBeLessThan(tr.indexOf("<h4>Kasa</h4>"));
    expect(tr.indexOf("<h4>Kasa</h4>")).toBeLessThan(tr.indexOf("Mini"));
    expect(tr).toContain("Yalnız kasası için");
    expect(tr).not.toContain("bu bilgisayar güvenmiyor");
    expect(list(page(devices, "en"))).toContain("Only for its vault");
    const calls = { cloudApprove: async () => devices[1]!, cloudTrust: async () => devices[1]! };
    expect(await addDevice(calls, "x", {} as never, translator("en"))).toContain("for its vault only");
    expect(localError("That is a vault's service: it is on the hub already", translator("tr"))).toContain("kasanın servisi");
  });

  it("says how the vault is, and that only the phone approves; it has no button for that", () => {
    const vault = (more: Partial<CloudDevice> = {}) => active("d_v", "aitrack-kasa", "vault", { trusted: undefined, ...more });
    const of = (devices: CloudDevice[], old = false) => vaultState(devices, now, old);
    expect(of([])).toBe("none");
    expect(of([active("d_p", "Pixel", "app", { online: true })])).toBe("none");
    expect(of([vault({ state: "revoked" })])).toBe("none");
    expect(of([vault({ state: "pending", pairUntil: now + 60_000 })])).toBe("pending");
    expect(of([vault({ state: "pending", pairUntil: now - 1 })])).toBe("none");
    expect(of([vault({ online: true })])).toBe("on");
    expect(of([vault({ online: false, seenAt: now - 60_000 })])).toBe("off");
    // The hub does not say it, or its list is from before.
    expect(of([vault()])).toBe("unknown");
    expect(of([vault({ online: true })], true)).toBe("unknown");
    // One that was taken out and set up anew.
    expect(of([vault({ state: "revoked" }), vault({ kid: "d_v2", online: true })])).toBe("on");
    const html = page([vault({ online: true })]);
    expect(html).toContain("Servisi hub&#x27;a bağlı.");
    expect(html).toContain("yalnız telefonda onaylanır");
    expect(html.slice(html.indexOf("<h4>Kasa</h4>"), html.indexOf("Sistem hareketleri") + 1 || undefined)).not.toMatch(/<button[^>]*>[^<]*[Oo]nayla/);
    expect(page([], "en")).toContain("No service is set up.");
  });

  it("says nothing with a hub that does not tell it, and nothing of devices that are not in", () => {
    const html = page([active("d_m", "Studio", "node"), active("d_p", "Pixel", "app"), ...["pending", "revoked", "unlisted"].map((state) => active(`d_${state}`, state, "app", { state, online: true }))]);
    for (const name of ["Studio", "Pixel", "pending", "revoked", "unlisted"]) expect(html).toContain(name);
    expect(html).not.toContain("Son görülme");
    expect(list(html)).not.toContain("Bağlı");
  });

  it("tells a device whose registration has run out from one that waits, and does not count it", () => {
    const wait = (name: string, more: Partial<CloudDevice> = {}): CloudDevice => ({ kid: `d_${name}`, name, kind: "app", state: "pending", ...more });
    const [late, early, unsaid] = [wait("Late", { pairUntil: now - 1000 }), wait("Early", { pairUntil: now + 5 * 60_000 }), wait("Unsaid")];
    const tr = page([late, early, unsaid]);
    expect(tr).toContain("2 bekliyor");
    // Out for good: it has no card, only its line with what to do.
    expect(tr).toMatch(/device-card.*Early.*Onay bekliyor.*Unsaid.*Onay bekliyor.*Sistem hareketleri.*Late: süresi doldu.*O cihazda yeniden bağlan/);
    expect(tr.split("Late")).toHaveLength(2);
    expect(page([late], "en")).toMatch(/System activity.*Late: ran out.*Connect again on that device/);
    expect(page([late])).not.toContain("bekliyor");
    // Once it is in, that time says nothing any more.
    expect(page([active("d_p", "Pixel", "app", { pairUntil: now - 1000 })])).not.toContain("süresi doldu");
  });

  it("gives a card to the devices that are in, the connected ones first, and a line in the activity to what happened", () => {
    const H = 3_600_000;
    const out = (n: number): CloudDevice => ({ kid: `d_o${n}`, name: `Old ${n}`, kind: "node", state: "revoked", approvedAt: now - 50 * H - n, revokedAt: now - 40 * H - n });
    const strong = active("d_f", "Finger", "app", { online: false, seenAt: now - 2 * 60_000, approvedAt: now - 30 * H, trusted: { name: "Finger", by: "you", strong: true } });
    const html = page([out(1), strong, active("d_p", "Pixel", "app", { online: true, approvedAt: now - 31 * H }), out(2)]);
    const cards = html.split('<li class="device-card').slice(1);
    expect(cards.map((c) => /device-name">([^<]*)/.exec(c)![1])).toEqual(["Pixel", "Finger"]);
    expect(cards.map((c) => c.startsWith(" on "))).toEqual([true, false]);
    // Not "Face ID" alone: an Android phone has none.
    expect(cards[1]).toContain("parmak izi ya da Face ID ister");
    // The newest first, five of them until all are asked for.
    const lines = [...html.matchAll(/<li class="(approved|revoked|ranOut|seen)">.*?class="grow">([^<]*)/g)].map((m) => m[2]);
    expect(lines).toEqual(["Finger: son bağlantı", "Finger onaylandı", "Pixel onaylandı", "Old 1 iptal edildi", "Old 2 iptal edildi"]);
    expect(html).toContain("Hepsini göster (7)");
    // This computer has none, and a hub that says no times leaves the line without one.
    expect(page([active("d_me", "Mac", "node", { me: true, approvedAt: now })])).not.toContain("Sistem hareketleri");
    expect(page([{ kid: "d_x", name: "Gone", kind: "app", state: "revoked" }], "en")).toMatch(/Gone was revoked<\/span><\/li>/);
    // Still trusted here: it keeps its card, to end that.
    expect(page([{ kid: "d_x", name: "Gone", kind: "app", state: "revoked", trusted: { name: "Gone", by: "you" } }])).toMatch(/device-card.*Gone.*Güveni kaldır/);
  });

  it("does not call a device connected by a list that is old", () => {
    const html = page([active("d_p", "Pixel", "app", { online: true })], "tr", { error: "The hub cannot be reached: x", problem: "unreachable" });
    expect(list(html)).not.toContain("Bağlı");
    expect(html).toContain("Son görülme: 5 dakika önce");
  });
});

describe("letting a device in from the cloud screen", () => {
  const mac: CloudDevice = { kid: "d_mac", name: "Studio", kind: "node", state: "pending" };
  const page = (devices: CloudDevice[], lang: Lang = "en") =>
    renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, createElement(Connected, { view: { configured: true, enabled: true, status: { connected: true }, devices }, busy: false, act: async () => true })));
  const boxes = (html: string) => html.match(/<input type="checkbox"[^>]*>/g) ?? [];

  it("always shows the box for a computer, not ticked, also when a waiting device calls itself one", () => {
    for (const devices of [[], [mac], [{ ...mac, state: "active", trusted: { name: "Studio", by: "you", unconfirmed: true } }]]) {
      const html = page(devices);
      expect(boxes(html)).toHaveLength(1);
      expect(boxes(html)[0]).not.toContain("checked");
      expect(html).toContain("That device is a computer");
      expect(html).toContain("A computer may approve and remove other devices.");
    }
    const tr = page([mac], "tr");
    expect(tr).toContain("O cihaz bir bilgisayar");
    expect(tr).toContain("başka cihazları onaylayıp kaldırabilir");
  });

  it("shows what went wrong at the box, not below the devices", () => {
    const html = renderToStaticMarkup(createElement(Connected, { view: { configured: true, enabled: true, devices: [mac] }, busy: false, act: async () => true, error: createElement("p", { role: "alert" }, "tick it") }));
    const [box, error, list] = ['type="checkbox"', "tick it", "Studio"].map((x) => html.indexOf(x));
    expect([box! > 0, error! > box!, list! > error!]).toEqual([true, true, true]);
  });

  it("says how to confirm a computer that was paired before, and only for that one", () => {
    const how = /Not confirmed as a computer yet.*type its code above and tick the box/;
    expect(page([{ ...mac, state: "active", trusted: { name: "Studio", by: "you", unconfirmed: true } }])).toMatch(how);
    expect(page([mac, { ...mac, kid: "d_2", state: "active", trusted: { name: "Studio", by: "you", computer: true } }, { ...mac, kid: "d_3", kind: "app", state: "active", trusted: { name: "Phone", by: "you" } }])).not.toMatch(how);
  });

  it("says that a device is approved, only where the hub let it in and this computer trusts it", () => {
    const phone: CloudDevice = { kid: "d_p", name: "Phone", kind: "app", state: "active", trusted: { name: "Phone", by: "you" } };
    for (const [lang, word] of [["en", "Approved"], ["tr", "Onaylandı"]] as const) {
      const said = (d: CloudDevice) => page([d], lang).includes(`✓ ${word}</span>`);
      expect(said(phone)).toBe(true);
      expect(said({ ...phone, trusted: { name: "Phone", by: "Studio" } })).toBe(true);
      expect(said({ ...phone, trusted: undefined })).toBe(false);
      for (const state of ["pending", "revoked", "unlisted"]) expect(said({ ...phone, state })).toBe(false);
    }
  });

  it("sends what the person ticked, the same when the device is approved already and only trusted here", async () => {
    const t = translator("tr");
    const asked: unknown[][] = [];
    const calls = (waits: boolean) => ({
      cloudApprove: async (...a: unknown[]) => {
        asked.push(["approve", ...a]);
        if (!waits) throw new ApiError("No device that waits for approval has a key with that code.", 404);
        return mac;
      },
      cloudTrust: async (...a: unknown[]) => (asked.push(["trust", ...a]), mac),
    });
    for (const computer of [true, false]) {
      const says = { strong: false, computer };
      asked.length = 0;
      expect(await addDevice(calls(true), "CODE", says, t)).toBe("Studio onaylandı, bu bilgisayar ona güveniyor.");
      expect(await addDevice(calls(false), "CODE", says, t)).toBe("Bu bilgisayar artık Studio cihazına güveniyor.");
      expect(asked).toEqual([["approve", "CODE", says], ["approve", "CODE", says], ["trust", "CODE", says]]);
    }
    // Refused for another reason: not tried again another way.
    asked.length = 0;
    const refuses = { ...calls(true), cloudApprove: async () => Promise.reject(new ApiError("That device says it is a computer. If it is one, say so.", 409)) };
    await expect(addDevice(refuses, "CODE", { strong: false, computer: false }, t)).rejects.toThrow(/says it is a computer/);
    expect(asked).toEqual([]);
  });

  it("explains a tick that is missing or one too many in the person's language", () => {
    const t = translator("tr");
    expect(localError("That device says it is a computer. A computer may …", t)).toMatch(/bilgisayar olduğunu söylüyor.*kutuyu işaretle/);
    expect(localError("That device did not register as a computer: leave that out.", t)).toMatch(/bilgisayar olarak kaydolmadı/);
  });
});

describe("refused steps and decisions", () => {
  const t = translator("en");
  const model = (runs: Partial<RunSummary>[] = []) =>
    ({ task: new Map([["T1", { id: "T1", title: "One" }]]), runners: { runs } }) as unknown as Model;
  const snap = (extra: Partial<TaskSnapshot>) => ({ id: "T1", status: "blocked", reasons: [], ...extra }) as TaskSnapshot;

  it("says what each refused step does and how risky it is", () => {
    expect(explainStep("Bash sysctl -n hw.model")).toMatchObject({ what: "system", risk: "read", rules: ["Bash(sysctl:*)"] });
    expect(explainStep("Bash system_profiler SPHardwareDataType")).toMatchObject({ what: "system", risk: "read" });
    expect(explainStep("Bash git push origin main")).toMatchObject({ what: "gitPush", risk: "risky" });
    expect(explainStep("Bash git reset --hard HEAD~1")).toMatchObject({ what: "gitRewrite", risk: "risky" });
    expect(explainStep("Bash git status --short")).toMatchObject({ what: "gitRead", risk: "read" });
    expect(explainStep("Bash cd web && rm -rf dist")).toMatchObject({ what: "delete", risk: "risky" });
    expect(explainStep("Bash cd web && npm install")).toMatchObject({ what: "install", risk: "change" });
    expect(explainStep("Bash docker ps -a")).toMatchObject({ what: "dockerRead", risk: "read" });
    expect(explainStep("Bash docker compose up -d")).toMatchObject({ what: "docker", risk: "change" });
    expect(explainStep("Bash brew list")).toMatchObject({ what: "system", risk: "read" });
    expect(explainStep("WebFetch https://example.com")).toMatchObject({ what: "web", risk: "read" });
    expect(explainStep("Edit /w/src/a.ts")).toMatchObject({ what: "edit", risk: "change" });
    // A folder outside the chat's own is offered to add; a top-level folder never is.
    expect(explainStep("Bash ls -la /Users/me/.claude/projects/-w/memory/", "/w").folder).toBe("/Users/me/.claude/projects/-w/memory");
    expect(explainStep("Bash cat /Users/me/other/README.md", "/w").folder).toBe("/Users/me/other");
    expect(explainStep("Bash ls /w/src", "/w").folder).toBeUndefined();
    expect(explainStep("Bash cat /etc/hosts", "/w").folder).toBeUndefined();
  });

  it("puts every refused step on one card and keeps decisions as options", () => {
    const issues = [
      { title: "Which repository should the code live in?", kind: "needs-you" as const, choices: [{ label: "Separate repo", recommended: true }, { label: "Same repo" }] },
      { title: "Permission denied: Bash sysctl -n hw.model", kind: "needs-you" as const },
      { title: "Permission denied: Bash git push origin main", kind: "needs-you" as const },
      { title: "Permission denied: Bash ls /x", kind: "needs-you" as const, state: "resolved" as const },
    ];
    const list = problemsOf(model([{ task: "T1", workdir: "/w", provider: "claude" }]), snap({ reason: "Which repository?", issues }), t);
    expect(list).toHaveLength(2);
    expect(list[0]!.choices).toHaveLength(2);
    expect(list[0]!.issues).toEqual([{ index: 0, title: issues[0]!.title }]);
    const card = list[1]!;
    expect(card.title).toBe(t("issue_refusedMany", { n: 2 }));
    expect(card.detail).toBe(t("issue_refusedDetailRisky"));
    expect(card.steps!.map((s) => s.risk)).toEqual(["read", "risky"]);
    expect(card.issues!.map((i) => i.index)).toEqual([1, 2]);
  });

  it("does not repeat the chat's question when it already wrote down what it needs", () => {
    const asked = problemsOf(model(), snap({ reason: "Docker is not running.", issues: [{ title: "Start Docker?", kind: "needs-you" }] }), t);
    expect(asked.map((p) => p.title)).toEqual(["Start Docker?"]);
    const onlyQuestion = problemsOf(model(), snap({ reason: "Docker is not running." }), t);
    expect(onlyQuestion.map((p) => p.title)).toEqual([t("issue_blocked")]);
    const onlyRefused = problemsOf(model(), snap({ reason: "Docker is not running.", issues: [{ title: "Permission denied: Bash docker info" }] }), t);
    expect(onlyRefused.map((p) => p.title)).toEqual([t("issue_blocked"), t("issue_refusedOne")]);
  });

  it("shows a task that waits for another one as waiting, without a problem", () => {
    const parked = snap({ reason: "Needs CLD-01 merged", reasons: [{ kind: "waiting_for", tasks: ["CLD-01"] }] });
    expect(shownStatus(parked)).toBe("waiting");
    expect(problemsOf(model(), parked, t)).toEqual([]);
    expect(cardNote(model(), parked, t)).toBe(t("card_waitingFor", { tasks: "CLD-01" }));
    const back = snap({ status: "ready", reasons: [], resumes: ["CLD-01"] });
    expect(cardNote(model(), back, t)).toBe(t("card_resumes", { tasks: "CLD-01" }));
    expect(shownStatus(snap({ reason: "Which repo?", reasons: [{ kind: "blocked", reason: "Which repo?" }] }))).toBe("blocked");
  });

  it("shows a task parked by a usage limit as waiting, with the time it goes on", () => {
    const until = new Date(Date.now() + 3_600_000).toISOString();
    const parked = snap({ reason: `Usage limit: Claude Code · until ${until}` });
    expect(shownStatus(parked)).toBe("waiting");
    expect(problemsOf(model(), parked, t)).toEqual([]);
    expect(cardNote(model(), parked, t)).toMatch(/^Claude Code reached its usage limit; it goes on by itself at /);
  });

  it("says the tracker's own reasons in the person's language, and leaves a chat's own words as they are", () => {
    const stopped = ["Stopped from the tracker.", "Stopped from the tracker. Reply to continue or send it again."];
    const closed = ["The run stopped when the app closed. Reply to continue or send it again.", "The run stopped when the app closed. Send it again or reply to continue."];
    const limit = `Usage limit: Codex CLI · until ${new Date(Date.now() + 3_600_000).toISOString()}`;
    const own = [
      "Stopped from the tracker. May I delete the backups?",
      "Stopped from the tracker.\nMay I delete the backups?",
      `${stopped[1]} May I delete the backups?`,
      "The run stopped when the app closed. May I start it again?",
      "Waiting for your reply. May I delete the backups?",
      "Usage limit: may I buy more credits? · until 2026-01-15T12:00:00.000Z",
      `${limit}\nMay I go on with another CLI?`,
    ];
    for (const [lang, sayStopped, sayClosed, sayLimit] of [
      ["en", "Stopped from the tracker. Reply to continue or send it again.", "The run stopped when the app closed. Reply to continue or send it again.", /^Codex CLI reached its usage limit; it goes on by itself at /],
      ["tr", "Takipçiden durduruldu. Devam etmesi için yanıtla ya da yeniden gönder.", "Uygulama kapanınca çalıştırma yarıda kaldı. Devam etmesi için yanıtla ya da yeniden gönder.", /^Codex CLI kullanım limitine takıldı; /],
    ] as const) {
      const say = translator(lang);
      for (const reason of stopped) expect(localReason(reason, say)).toBe(sayStopped);
      for (const reason of closed) expect(localReason(reason, say)).toBe(sayClosed);
      expect(localReason("Waiting for your reply.", say)).toBe(say("run_state_waiting"));
      expect(localReason(limit, say)).toMatch(sayLimit);
      // The question is shown as the chat wrote it, on the card and as what needs the person.
      for (const reason of own) {
        expect(localReason(reason, say)).toBe(reason);
        expect(cardNote(model(), snap({ reason }), say)).toBe(reason);
        expect(problemsOf(model(), snap({ reason }), say)).toMatchObject([{ kind: "needs-you", detail: reason }]);
        expect(shownStatus(snap({ reason }))).toBe("blocked");
      }
    }
  });

  it("keeps what comes after the fixed words of a reason", () => {
    const tr = translator("tr");
    const rest = "Tests are red.\nMay I delete the backups?";
    expect(localReason(`Needs you: ${rest}`, tr)).toBe(`Yanıt bekliyor: ${rest}`);
    expect(localReason(`Its report could not be read, so the tracker did not take it: ${rest}`, tr)).toContain(rest);
    expect(localReason(`It watched ${rest} until 14:05 and has not gone on since.`, tr)).toBe(`${rest} izlendi (14:05'e kadar), o zamandan beri ilerlemedi.`);
    const more = `It watched the deploy until 14:05 and has not gone on since. ${rest}`;
    expect(localReason(more, tr)).toBe(more);
    // Why the manager stopped it is the manager's to say.
    expect(localReason("Stopped by the manager: it waits for CI.", tr)).toBe("Stopped by the manager: it waits for CI.");
  });

  it("shows a task whose chat watches a gate it started as watching, not blocked", () => {
    const tr = translator("tr");
    const watched = snap({ status: "in_progress", reason: undefined, reasons: [], lastMessage: "Watching: the PR #4 gate (until 14:05). It reports back when CI ends." });
    expect(shownStatus(watched)).toBe("watching");
    expect(problemsOf(model(), watched, t)).toEqual([]);
    expect(cardNote(model(), watched, tr)).toBe("14:05'e kadar izliyor: the PR #4 gate — It reports back when CI ends.");
    expect(localMessage("Watching: the deploy", tr)).toBe("İzliyor: the deploy");
    expect(shownStatus(snap({ status: "in_progress", reason: undefined, reasons: [], lastMessage: "It goes on after watching the deploy." }))).toBe("in_progress");
    const stalled = snap({ reason: "It watched the deploy until 14:05 and has not gone on since." });
    expect(cardNote(model(), stalled, tr)).toBe("the deploy izlendi (14:05'e kadar), o zamandan beri ilerlemedi.");
  });

  it("lists the project's chats at work for the eye: in the background, in a Terminal window, by hand", () => {
    const tr = translator("tr");
    const snaps = [
      snap({ id: "T1", status: "in_progress", reason: undefined, reasons: [], lastMessage: "Watching: the PR #4 gate (until 14:05)." }),
      snap({ id: "T2", status: "blocked", reason: "Waiting for your reply.", reasons: [] }),
      snap({ id: "T3", status: "in_progress", reason: undefined, reasons: [], lastMessage: "Claude Code is working." }),
      snap({ id: "T4", status: "in_progress", reason: undefined, reasons: [], lastMessage: "Manager: replied — Go on." }),
      snap({ id: "T5", status: "ready", reasons: [] }),
    ];
    const m = {
      task: new Map(snaps.map((s) => [s.id, { id: s.id, title: s.id }])),
      snap: new Map(snaps.map((s) => [s.id, s])),
      detail: { board: { agents: ["a", "b", "c", "d", "e"].map((id, i) => ({ id, holding: i < 4 ? [`T${i + 1}`] : [] })) } },
      runners: {
        runs: [
          { id: "r-4", agent: "d", task: "T4", state: "running", provider: "codex", startedAt: new Date().toISOString(), lastActivity: "npm test" },
          { id: "r-1", agent: "a", task: "T1", state: "terminal", inTerminal: true, provider: "claude", startedAt: new Date().toISOString() },
        ],
        windows: [
          { agent: "a", task: "T1", busy: false, watching: "the PR #4 gate (until 14:05)" },
          { agent: "b", task: "T2", busy: false },
          { agent: "e", task: "T5", busy: true, model: "claude-opus-5-5" },
        ],
      },
    } as unknown as Model;
    const work = atWork(m, tr);
    expect(work.map((w) => [w.agent, w.task, w.state])).toEqual([
      ["d", "T4", "running"],
      ["e", "T5", "working"],
      ["a", "T1", "watching"],
      ["b", "T2", "waits"],
      ["c", "T3", "progress"],
    ]);
    expect(work.find((w) => w.agent === "a")).toMatchObject({ activity: "the PR #4 gate (until 14:05)", inWindow: true, provider: "claude" });
    expect(work.find((w) => w.agent === "b")?.activity).toBe(tr("run_state_waiting"));
    expect(work.find((w) => w.agent === "e")?.model).toBe("claude-opus-5-5");
    expect(work.find((w) => w.agent === "c")?.inWindow).toBeUndefined();
  });

  it("marks what only the person can move on, and says what a blocked task waits for", () => {
    const tr = translator("tr");
    const snaps = [
      snap({ id: "T1", status: "blocked", reason: "Waiting for your reply.", reasons: [], lastMessage: "I fixed the gate.\n\nShould I also rebase #43 on main?\n\n```aitrack-report\n{}\n```" }),
      snap({ id: "T2", status: "review", reason: undefined, reasons: [] }),
      snap({ id: "T3", status: "blocked", reason: "Needs a permission", reasons: [] }),
    ];
    const model = (manager?: Record<string, unknown>) =>
      ({
        task: new Map(snaps.map((x) => [x.id, { id: x.id, title: x.id }])),
        snap: new Map(snaps.map((x) => [x.id, x])),
        detail: { key: "k", board: { agents: [] } },
        runners: { runs: [], ...(manager && { manager }) },
      }) as unknown as Model;
    // No manager: every task that waits for an answer, or is finished, is the person's.
    const alone = needsYou(model(), tr);
    expect([...alone.keys()]).toEqual(["T1", "T2", "T3"]);
    expect(shownStatus(snaps[0]!, alone)).toBe("needs_you");
    expect(tr("status_needs_you")).toBe("Seni bekliyor");
    // What it waits for: the chat's question.
    expect(askedIn(snaps[0]!.lastMessage)).toBe("Should I also rebase #43 on main?");
    expect(cardNote(model(), snaps[0]!, tr)).toBe("Soruyor: Should I also rebase #43 on main?");
    // A manager that reviews finished work and answers the chats: only what it left for the person.
    const settings = { enabled: true, provider: "claude", resumeStopped: true, approveDone: false, fullAuto: true, fullAuthority: true };
    const log = [{ id: "m1", trigger: "auto", provider: "claude", state: "done", startedAt: new Date().toISOString(), actions: [], forYou: ["T3: Sign in to the store yourself."] }];
    const managed = needsYou(model({ settings, log, approvals: [], notes: [], running: false, unseen: 0 }), tr);
    expect([...managed.entries()]).toEqual([["T3", "Sign in to the store yourself."]]);
    expect(shownStatus(snaps[0]!, managed)).toBe("blocked");
    // The person keeps reviewing for themselves: finished work is theirs again.
    const own = needsYou(model({ settings: { ...settings, review: false }, log, approvals: [], notes: [], running: false, unseen: 0 }), tr);
    expect([...own.keys()].sort()).toEqual(["T2", "T3"]);
    expect(own.get("T2")).toBe(tr("needs_review"));
    // What it left for the person many looks ago still counts while the task waits as it was.
    const older = needsYou(model({ settings, log: [], left: [{ task: "T3", message: "Sign in to the store yourself." }], approvals: [], notes: [], running: false, unseen: 0 }), tr);
    expect([...older.entries()]).toEqual([["T3", "Sign in to the store yourself."]]);
    // A task the person talks with its chat about is theirs, with the manager on: its question and its report.
    const withYou = (m: Model) =>
      ({ ...m, snap: new Map(snaps.map((x) => [x.id, { ...x, agent: "a" }])), runners: { ...m.runners, settings: { withPerson: { T1: { agent: "a", since: "x" }, T2: { agent: "a", since: "x" } } } } }) as unknown as Model;
    const yours = needsYou(withYou(model({ settings, log, approvals: [], notes: [], running: false, unseen: 0 })), tr);
    expect(yours.get("T1")).toBe(tr("withYou_wait"));
    // Its report is the manager's to review once they write no more; not where they review for themselves.
    expect(yours.has("T2")).toBe(false);
    expect(needsYou(withYou(model({ settings: { ...settings, review: false }, log, approvals: [], notes: [], running: false, unseen: 0 })), tr).get("T2")).toBe(tr("withYou_review"));
    expect(shownStatus(snaps[0]!, yours)).toBe("needs_you");
  });

  it("marks what a watching task asks now: the manager's to answer, or the person's once left to them", () => {
    const tr = translator("tr");
    const asking = snap({
      id: "T4",
      status: "in_progress",
      reasons: [],
      lastMessage: "Watching: PR #93'ün ci koşusu.",
      issues: [{ title: "#90 birleştirilsin mi?", kind: "needs-you", choices: [{ label: "Birleştir" }, { label: "Bekle" }] }],
    });
    const model = (manager?: Record<string, unknown>) =>
      ({
        task: new Map([["T4", { id: "T4", title: "T4" }]]),
        snap: new Map([["T4", asking]]),
        detail: { key: "k", board: { agents: [] } },
        runners: { runs: [], ...(manager && { manager }) },
      }) as unknown as Model;
    expect(asksWhileWatching(asking)).toBe(true);
    expect(asksWhileWatching({ ...asking, issues: [{ ...asking.issues[0]!, state: "resolved" }] })).toBe(false);
    // No manager: the person answers it; the pill still says what it watches.
    const alone = needsYou(model(), tr);
    expect(alone.get("T4")).toBe("#90 birleştirilsin mi?");
    expect(statusLabel(asking, shownStatus(asking, alone), tr)).toBe("CI bekleniyor");
    // A manager: its to answer, unless it left it to the person.
    const settings = { enabled: true, provider: "claude", resumeStopped: true, approveDone: true, fullAuto: true, fullAuthority: true };
    const base = { settings, log: [], approvals: [], notes: [], running: false, unseen: 0 };
    expect(needsYou(model(base), tr).has("T4")).toBe(false);
    expect(needsYou(model({ ...base, left: [{ task: "T4", message: "#90 senin onayınla." }] }), tr).get("T4")).toBe("#90 senin onayınla.");
  });

  it("says on a watching task's pill what it waits for, and nothing else changes", () => {
    const tr = translator("tr");
    const ci = snap({ status: "in_progress", lastMessage: "Watching: PR #42'nin 'ci' koşusu Mac mini'de sırada. Yeşil olunca birleştireceğim." });
    expect(shownStatus(ci)).toBe("watching");
    expect(statusLabel(ci, shownStatus(ci), tr)).toBe("CI sırada");
    expect(statusClass(ci, shownStatus(ci))).toBe("watching w-ci_queued");
    const vault = snap({ status: "in_progress", lastMessage: "Watching: vault approval on the phone (until 14:05)." });
    expect(shownStatus(vault)).toBe("watching");
    expect(statusLabel(vault, shownStatus(vault), tr)).toBe("Kasa onayı bekliyor");
    expect(statusLabel(vault, shownStatus(vault), translator("en"))).toBe("Waits for vault approval");
    expect(statusClass(vault, shownStatus(vault))).toBe("watching w-vault");
    const working = snap({ status: "in_progress", lastMessage: "Claude Code is working." });
    expect(statusLabel(working, shownStatus(working), tr)).toBe(tr("status_in_progress"));
    expect(statusClass(working, shownStatus(working))).toBe("in_progress");
  });

  it("keeps notes apart from problems: they need no answer", () => {
    const done = snap({
      status: "done",
      issues: [
        { title: "Placeholders in web/img", kind: "warning" },
        { title: "Buy the domain", kind: "needs-you" },
        { title: "Old note", kind: "warning", state: "resolved" },
      ],
    });
    expect(problemsOf(model(), done, t).map((p) => p.title)).toEqual(["Buy the domain"]);
    expect(notesOf(done).map((n) => [n.index, n.title])).toEqual([[0, "Placeholders in web/img"]]);
  });

  it("shows what the manager did in the person's language", () => {
    const tr = translator("tr");
    expect(localMessage("Manager: replied — Evet, devam et.", tr)).toBe("Yönetici yanıtladı: Evet, devam et.");
    expect(localMessage('Manager: chose "Separate repo" for "Where does the code go?"', tr)).toBe("Yönetici “Where does the code go?” için “Separate repo” seçti");
    expect(localMessage("Manager: left for you — Buy the domain.", tr)).toBe("Yönetici sana bıraktı: Buy the domain.");
    expect(localMessage("Manager: approved — Tests pass.", tr)).toBe("Yönetici onayladı. Tests pass.");
    expect(localMessage("Proposed tasks: Add CI → ignored", tr)).toBe("Önerilen görevler: Add CI → yoksayıldı");
    // The person only asked its chat how it goes (the server's note, word for word).
    expect(localMessage("You asked its chat how it goes: the manager leaves this task alone until the chat answered, and for a moment after.", tr)).toBe(tr("msg_askedStatus"));
    expect(localMessage("It did not go on in its Terminal window after all: no turn started there, so it waits again.", tr)).toBe(tr("msg_didNotGoOn"));
    // A Terminal window that ended while its chat was at work (the server's words).
    const gone = "Reply to go on (a new window continues the same conversation), send it again, or settle it if its work is done.";
    expect(localMessage("Its session ended by itself while it was at work, and its window was still there: the tracker opened a new window on the same conversation. The session in its Terminal window ended while it was at work on it (Claude Code ended with code 129), before it reported.", tr)).toBe(tr("msg_openedAgain"));
    expect(localReason(`The session in its Terminal window ended while it was at work on it (Claude Code ended with code 143), before it reported. It was opened again by itself less than an hour ago, so not once more. ${gone}`, tr)).toBe(tr("run_reason_windowTwice"));
    expect(localReason(`Its Terminal window closed while it was at work on it, before it reported. ${gone}`, tr)).toBe(tr("run_reason_windowClosed"));
    // The text had not reached the chat, or it spoke of another task.
    const lost = "What it was sent had not reached the chat: its next window gets all of it again.";
    expect(localMessage(`Its session ended by itself while it was at work, and its window was still there: the tracker opened a new window on the same conversation. ${lost} Its Terminal window ended 9 s after it opened (Claude Code ended with code 1), before it reported.`, tr)).toBe(tr("msg_openedAgainAll"));
    expect(localReason(`${lost} Its Terminal window ended 9 s after it opened (Claude Code ended with code 1), before it reported. ${gone}`, tr)).toBe(tr("run_reason_notReached"));
    const other = "Its last message reports on T1, T-02, not on this task";
    expect(localMessage(`${other}: the tracker tells it once more what it is at work on.`, tr)).toBe(tr("msg_otherReport", { tasks: "T1, T-02" }));
    expect(localReason(`${other}. Reply to it, or send the task again.`, tr)).toBe(tr("run_reason_otherReport", { tasks: "T1, T-02" }));
    expect(localReason(`${other}, also after it was told which one it is at work on. Reply to it, or send the task again.`, tr)).toBe(tr("run_reason_otherReportTwice", { tasks: "T1, T-02" }));
    expect(localReason(`${other}, and it could not be told so: This chat is still working. Reply to it, or send the task again.`, tr)).toBe(`${tr("run_reason_otherReport", { tasks: "T1, T-02" })} (This chat is still working.)`);
    // What it showed last is worth reading, and a chat's own words stay as they are.
    for (const own of [`Its Terminal window ended 5 s after it opened (Claude Code ended with code 1), before it reported. It showed last: No conversation found ${gone}`, "Its Terminal window closed while it was at work on it, before it reported. What now?"]) expect(localReason(own, tr)).toBe(own);
    expect(localReason("Its report could not be read, so the tracker did not take it: pr: Invalid input", tr)).toBe(tr("run_reason_unreadReport", { why: "pr: Invalid input" }));
    expect(askedOfManager("🧭 Check T-F147-F1", tr)).toBe("🧭 T-F147-F1 görevini kontrol et");
    expect(askedOfManager("⚡ Optimize for tokens and speed", tr)).toBe(tr("mgr_optimizeAsked"));
  });

  it("tells the chat what was allowed and what the person picked", () => {
    const steps = [explainStep("Bash sysctl -n hw.model")];
    expect(continueAfterAllow(steps, t)).toContain("- sysctl -n hw.model");
    const problem = { kind: "needs-you" as const, title: "Where does the code go?", fix: "" };
    const reply = choiceReply(problem, { label: "Separate repo", reply: "I move the commits there." }, t);
    expect(reply).toContain('I choose: "Separate repo"');
    expect(reply).toContain("I move the commits there.");
    const tr = choiceReply(problem, { label: "Ayrı repo" }, translator("tr"));
    expect(tr.split("\n")).toEqual(['"Where does the code go?" konusunda seçimim: "Ayrı repo".', "Bununla devam et ve yeniden raporla."]);
  });

  it("gives a permission a chat asked for in the way its CLI takes it, for good", () => {
    const base: ChatRunner = { provider: "claude", access: "edit", session: "keep", unattended: false, network: false, allowedTools: "Bash(npm test:*)" };
    // Claude Code and Copilot: an entry in the allowed tools.
    expect(permissionGrant(base, { kind: "command", value: "$ open" })).toEqual({ how: "rule", patch: { allowedTools: "Bash(npm test:*)\nBash(open:*)" }, shown: "Bash(open:*)" });
    expect(permissionGrant(base, { kind: "command", value: "npm test" }).how).toBe("none");
    expect(permissionGrant({ ...base, provider: "copilot", allowedTools: "" }, { kind: "command", value: "npm ci" }).patch).toEqual({ allowedTools: "shell(npm ci:*)" });
    // Codex: network in its sandbox, other folders; a single command only with full access.
    const codex: ChatRunner = { ...base, provider: "codex", allowedTools: undefined };
    expect(permissionGrant(codex, { kind: "network" })).toEqual({ how: "network", patch: { network: true }, shown: "network" });
    expect(permissionGrant(codex, { kind: "folder", value: "/Users/me/other" })).toEqual({ how: "folder", patch: { extraDirs: "/Users/me/other" }, shown: "/Users/me/other" });
    expect(permissionGrant(codex, { kind: "command", value: "open" })).toMatchObject({ how: "full", patch: { access: "full" } });
    expect(permissionGrant(codex, { kind: "folder", value: "relative/path" }).how).toBe("full");
    // Claude Code does not block the network; full access needs nothing more.
    expect(permissionGrant(base, { kind: "network" }).how).toBe("none");
    expect(permissionGrant({ ...codex, access: "full" }, { kind: "command", value: "open" }).how).toBe("none");
    const grant = permissionGrant(codex, { kind: "network" });
    expect(continueAfterPermission(grant, translator("tr")).split("\n")[0]).toBe("Bundan sonra sana kalıcı olarak izin verildi: network.");
  });

  it("offers the permission a Codex chat's sandbox kept out, and settles every card it covers at once", () => {
    const snap = {
      id: "T1",
      agent: "codex-c",
      status: "blocked",
      reasons: [],
      issues: [
        { title: "Registry erişimi başarısız", detail: "Npm metadata isteği ENOTFOUND verdi.", kind: "error" },
        { title: "Localhost bağlantısı engelli", detail: "127.0.0.1 üzerinde dinleme EPERM ile reddedildi.", kind: "error" },
        { title: "Testler kırmızı", detail: "2 test başarısız", kind: "error" },
      ],
    } as unknown as TaskSnapshot;
    const codex: ChatRunner = { provider: "codex", access: "edit", session: "keep", unattended: true, network: false };
    const model = { task: new Map([["T1", { id: "T1", title: "One", agent: "codex-c" }]]), runners: { runs: [], settings: { chats: { "codex-c": codex } } } } as unknown as Model;
    const problems = problemsOf(model, snap, t);
    expect(problems.map((p) => p.permission)).toEqual([{ kind: "network", inferred: true }, { kind: "network", inferred: true }, undefined]);
    const grant = permissionGrant(codex, problems[0]!.permission!);
    expect(grant).toMatchObject({ how: "network", patch: { network: true } });
    expect(settledBy(problems, problems[0]!, codex, grant).issues!.map((i) => i.index)).toEqual([0, 1]);
    // The same problems with a Claude Code chat: nothing to grant.
    const claude = { ...model, runners: { runs: [], settings: { chats: { "codex-c": { ...codex, provider: "claude" } } } } } as unknown as Model;
    expect(problemsOf(claude, snap, t).some((p) => p.permission)).toBe(false);
  });

  it("lists what waits for the person while a manager runs the project, one item per task", () => {
    const codex: ChatRunner = { provider: "codex", access: "edit", session: "keep", unattended: true, network: true };
    const snaps = [
      { id: "T1", agent: "c", status: "blocked", reasons: [], issues: [{ title: "Chromium açılamıyor", detail: "Mach bootstrap Permission denied (1100)", kind: "error" }] },
      { id: "T2", agent: "c", status: "blocked", reasons: [], issues: [{ title: "Bölge?", kind: "needs-you" }] },
      { id: "T3", agent: "c", status: "done", reasons: [], issues: [] },
    ] as unknown as TaskSnapshot[];
    const model = {
      task: new Map(["T1", "T2", "T3"].map((id) => [id, { id, title: id, agent: "c" }])),
      snap: new Map(snaps.map((s) => [s.id, s])),
      runners: { runs: [], settings: { chats: { c: codex } } },
    } as unknown as Model;
    const log = [
      { forYou: ["T2: Bölge kararı senin.", "Alan adını satın al."] },
      { forYou: ["T2: older message", "T3: done already", "General from an older look"] },
    ] as never;
    const items = waitingForYou(model, log, { fullAuthority: false }, t);
    expect(items.map((i) => [i.task ?? null, i.message ?? null, i.problems.length])).toEqual([
      ["T2", "Bölge kararı senin.", 1],
      ["T1", null, 1],
      [null, "Alan adını satın al.", 0],
    ]);
    // With full authority the manager gives permissions itself: they do not wait for the person.
    expect(waitingForYou(model, log, { fullAuthority: true }, t).map((i) => i.task ?? null)).toEqual(["T2", null]);
    // An item keeps its id while it says the same thing.
    expect(waitingForYou(model, log, { fullAuthority: false }, t)[0]!.id).toBe(items[0]!.id);
  });

  it("says in the person's language why a task is theirs, in the same order as the core rule", () => {
    const tr = translator("tr");
    const window = `${WINDOW_ASKS}Claude Code runs with full access (Bypass Permissions mode): go on?`;
    const snaps = [
      { id: "W", status: "blocked", reasons: [], issues: [{ title: `${WINDOW_ASKS}Another question?`, kind: "needs-you", state: "resolved" }, { title: window, kind: "needs-you" }] },
      { id: "P", status: "blocked", reasons: [], reason: "Stopped from the tracker.", issues: [{ title: "Permission denied: Bash ls /x", kind: "needs-you" }] },
      { id: "F", status: "failed", reasons: [], reason: "Waiting for your reply." },
      { id: "N", status: "failed", reasons: [] },
      { id: "L", status: "blocked", reasons: [], reason: "Which one?" },
      { id: "R", status: "review", reasons: [] },
    ] as unknown as TaskSnapshot[];
    const model = (manager?: unknown) =>
      ({ task: new Map(snaps.map((s) => [s.id, { id: s.id, title: s.id, agent: "a" }])), snap: new Map(snaps.map((s) => [s.id, s])), runners: { runs: [], settings: { chats: { a: { provider: "claude" } } }, manager } }) as unknown as Model;
    const warning = window.slice(WINDOW_ASKS.length);
    expect([...needsYou(model(), tr)]).toEqual([
      ["W", warning],
      ["P", tr("run_reason_stopped")],
      ["F", tr("run_state_waiting")],
      ["N", tr("status_failed")],
      ["L", "Which one?"],
      ["R", tr("needs_review")],
    ]);
    const manager = { settings: { enabled: true }, log: [{ forYou: ["L: Karar senin.", "Alan adını satın al."] }], left: [{ task: "L", message: "Karar senin." }] };
    const managed = model(manager);
    expect([...needsYou(managed, tr)]).toEqual([["L", "Karar senin."], ["P", tr("issue_refusedOne")], ["R", tr("needs_review")], ["W", warning]]);
    // The eye lists the same without the warning, and the note about no task. What the person marked as
    // seen is kept by these ids on their computer: they stay the same from version to version.
    const eye = waitingForYou(managed, manager.log as never, manager.settings as never, tr);
    expect(eye.map((w) => [w.id, w.task ?? null, w.problems.length])).toEqual([
      ["g8xmp5", "L", 1],
      ["10a4svx", "P", 1],
      ["iu8zh", "R", 0],
      ["1fo2gbu", null, 0],
    ]);
  });

  it("has what a chat on another computer asks, and only the person answers the chats here while another computer manages", () => {
    const tr = translator("tr");
    const project = ProjectFileSchema.parse({ format: "aitrack", version: 1, project: { id: "p", name: "Example" }, agents: [{ id: "a", name: "A" }, { id: "b", name: "B" }], tasks: [{ id: "T1", title: "One", agent: "a" }, { id: "T2", title: "Two", agent: "b" }, { id: "T3", title: "Three", agent: "b" }] });
    const at = (minute: number) => new Date(Date.UTC(2026, 0, 15, 9, minute)).toISOString();
    const events = [
      { task: "T1", agent: "a", type: "started", origin: "d_x" },
      { task: "T1", agent: "a", type: "blocked", origin: "d_x" },
      { task: "T2", agent: "b", type: "started" },
      { task: "T2", agent: "b", type: "blocked", reason: "Which font?" },
      { task: "T3", agent: "b", type: "started", origin: "d_x" },
      { task: "T3", agent: "b", type: "failed", origin: "d_x" },
    ].map((e, i) => ({ id: `e${i}`, ts: at(i), source: "runner", ...e })) as TrackEvent[];
    const entry = (id: string, more: object) => ({ id: `w_${id.repeat(22)}`, since: at(1), agent: "a", ...more });
    const asks = {
      T1: { computer: "d_x", answer: true, waiting: [entry("1", { task: "T1", kind: "decision", question: "Red or orange?" }), entry("2", { task: "T1", kind: "approval", strong: true })] },
      T3: { computer: "d_x", waiting: [entry("3", { task: "T3", kind: "failed", question: "Tests are red" })] },
    };
    const manager = { settings: { enabled: true }, log: [], left: [], approvals: [], notes: [], running: false, unseen: 0 };
    const model = (more: object) => buildModel({ key: "k", project, board: serializeBoard(computeBoard(project, events)), events: [], issues: [] } as never, { settings: { chats: { a: { provider: "claude" }, b: { provider: "claude" } } }, runs: [], windows: [], manager, ...more } as never)!;
    const away = { lead: { here: false, name: "Studio" } };
    // It manages: the chat here is the manager's to answer, those of the other computer are the person's.
    expect([...needsYou(model({ asks }), tr)].sort()).toEqual([["T1", "Red or orange?"], ["T3", "Tests are red"]]);
    expect(shownStatus(model({ asks }).snap.get("T1")!, needsYou(model({ asks }), tr))).toBe("needs_you");
    expect(needsYouNote(model({ asks }), "T1", "blocked", tr)).toBe("Red or orange?");
    // Another computer manages: with the manager on here, nobody else answers the chat here.
    expect([...needsYou(model({ asks, ...away }), tr)].sort()).toEqual([["T1", "Red or orange?"], ["T2", "Which font?"], ["T3", "Tests are red"]]);
    expect([...needsYou(model(away), tr)].sort()).toEqual([["T2", "Which font?"], ["T3", tr("status_failed")]]);
    // The eye has them with their words, once each, and a new question has a new id.
    const eye = (a: object) => waitingForYou(model({ asks: a, ...away }), [], manager.settings as never, tr);
    const items = eye(asks);
    // The one here has its card as before.
    expect(items.map((w) => [w.task, w.what ?? w.problems.map((p) => p.detail)]).sort()).toEqual([["T1", "Red or orange?"], ["T2", ["Which font?"]], ["T3", "Tests are red"]]);
    const next = eye({ ...asks, T1: { ...asks.T1, waiting: [entry("4", { task: "T1", kind: "decision" })] } });
    expect(next.find((w) => w.task === "T1")!.what).toBe(tr("asks_decision"));
    expect(next.find((w) => w.task === "T1")!.id).not.toBe(items.find((w) => w.task === "T1")!.id);
    // A task that came back here since is not theirs any more.
    expect(needsYou(model({ asks: { T2: asks.T1 } }), tr).has("T2")).toBe(false);

    // A plain question that the manager here answers is nobody's to look at, until it leaves it to the person.
    const plain = { T1: { computer: "d_x", answer: true, manager: true, waiting: [asks.T1.waiting[0]] } };
    const left = { ...manager, left: [{ task: "T1", message: "Which red is yours to say." }] };
    expect(needsYou(model({ asks: plain }), tr).has("T1")).toBe(false);
    expect(managerAnswersThere(model({ asks: plain }), "T1")).toBe(true);
    // Its card says what is asked all the same.
    expect(cardNote(model({ asks: plain }), model({ asks: plain }).snap.get("T1")!, tr)).toBe("Soruyor: Red or orange?");
    expect(waitingForYou(model({ asks: plain }), [], manager.settings as never, tr).map((w) => w.task)).not.toContain("T1");
    expect(needsYou(model({ asks: plain, manager: left }), tr).get("T1")).toBe("Which red is yours to say.");
    expect(waitingForYou(model({ asks: plain }), [], manager.settings as never, tr, left.left).find((w) => w.task === "T1")).toMatchObject({ message: "Which red is yours to say.", what: "Red or orange?" });
    expect(managerAnswersThere(model({ asks: plain, manager: left }), "T1")).toBe(false);
    // Nor with the manager off, or while another computer manages the project.
    for (const more of [{ manager: { ...left, settings: { enabled: false } } }, away]) {
      expect(needsYou(model({ asks: plain, ...more }), tr).get("T1")).toBe("Red or orange?");
      expect(managerAnswersThere(model({ asks: plain, ...more }), "T1")).toBe(false);
    }
  });

  it("says who reviews finished work and why a ready task does not begin, and does not call the manager's work the person's", () => {
    const tr = translator("tr");
    const snaps = [
      { id: "R", agent: "a", status: "review", reasons: [], issues: [], summary: "Form eklendi" },
      { id: "G", status: "ready", reasons: [], issues: [], dispatchable: true },
    ] as unknown as TaskSnapshot[];
    const settings = { enabled: true, fullAuthority: true };
    const manager = { settings, log: [], left: [], running: false };
    const model = (more: object = {}) =>
      ({ task: new Map(snaps.map((s) => [s.id, { id: s.id, title: s.id, agent: "a" }])), snap: new Map(snaps.map((s) => [s.id, s])), runners: { runs: [], settings: { chats: { a: { provider: "claude" } } }, manager, ...more } }) as unknown as Model;
    const review = (more?: object) => cardNote(model(more), snaps[0]!, tr);
    const mine = (more?: object) => needsYou(model(more), tr).has("R");
    expect([review(), mine()]).toEqual([`🧭 ${tr("review_soon")} · Form eklendi`, false]);
    expect([review({ manager: { ...manager, live: { about: ["R"] } } }), mine()]).toEqual([`🧭 ${tr("review_now")} · Form eklendi`, false]);
    // Its last look failed: why, and when it looks again.
    const at = new Date(Date.now() + 5 * 60_000);
    const time = at.toLocaleString(undefined, { hour: "2-digit", minute: "2-digit" });
    const waits = (why: string) => ({ manager: { ...manager, next: { at: at.toISOString(), why } } });
    if (at.toDateString() === new Date().toDateString()) expect(review(waits("failed"))).toBe(`🧭 Yöneticinin son bakışı başarısız oldu. Yeniden bakacağı zaman: ${time} · Form eklendi`);
    for (const why of ["failed", "limit", "hour"]) expect([nextLook(model(waits(why)), tr), mine(waits(why))]).toEqual([expect.stringContaining(tr(`next_${why}` as Key).split("{")[0]!), false]);
    expect(nextLook(model(), tr)).toBeNull();
    // Another computer manages the project for the moment: the manager here reviews it when it is back. When it does not come back, the person has to.
    const back = { lead: { here: false, name: "Mac mini", returns: true } };
    const stays = { lead: { here: false, name: "Mac mini" } };
    expect([review(back), mine(back)]).toEqual([`🧭 ${tr("review_lead", { name: "Mac mini" })} · Form eklendi`, false]);
    expect(waitingForYou(model(back), [], settings, tr)).toEqual([]);
    expect(mine(stays)).toBe(true);
    expect(needsYouNote(model(stays), "R", "review", tr)).toBe(tr("needs_reviewLead", { name: "Mac mini" }));
    expect(review({ lead: { here: false, waiting: true, returns: true } })).toContain(tr("review_hub"));
    // Done with the person in the chat's window: the manager's once they write no more, unless they kept it.
    const talked = (kept?: true) => ({ settings: { chats: {}, withPerson: { R: { agent: "a", since: "x", ...(kept && { kept }) } } } });
    expect([review(talked()), mine(talked())]).toEqual([`🧭 ${tr("review_talk")} · Form eklendi`, false]);
    expect(mine(talked(true))).toBe(true);

    // A free chat's ready task: each reason in the person's language, none in English.
    const ready = (wait: object, more: object = {}) => cardNote(model({ waits: { G: wait }, ...more }), snaps[1]!, tr);
    expect(cardNote(model(), snaps[1]!, tr)).toBe("");
    expect(ready({ why: "lead" }, back)).toBe(`⏳ ${tr("start_leadBack", { name: "Mac mini" })}`);
    expect(ready({ why: "lead" }, stays)).toBe(`⏳ ${tr("start_lead", { name: "Mac mini" })}`);
    expect(ready({ why: "lead" }, { lead: { here: false, waiting: true } })).toBe(`⏳ ${tr("start_leadUnknown")}`);
    expect(ready({ why: "off" })).toBe(`⏳ ${tr("start_off")}`);
    expect(ready({ why: "stopped" })).toBe(`⏳ ${tr("start_stopped")}`);
    expect(ready({ why: "person", task: "R" })).toBe(`⏳ ${tr("start_person", { task: "R" })}`);
    expect(ready({ why: "full", n: 3 })).toBe(`⏳ ${tr("start_full", { n: 3 })}`);
    expect(ready({ why: "full", n: 3, all: true })).toBe(`⏳ ${tr("start_fullAll", { n: 3 })}`);
    expect(ready({ why: "limit", until: at.toISOString() })).toContain("kullanım sınırını bekliyor");
    expect(ready({ why: "failed", detail: "The hub cannot be reached, so G waits: x" })).toBe(`⏳ ${tr("start_failed", { why: tr("away_hub") })}`);
    for (const [detail, key] of [
      ["the tracker cannot type in its Terminal window (its relay did not start)", "start_windowDeaf"],
      ['its Terminal window waits for an answer: "x"', "start_windowAsks"],
      ["Python 3 was not found on this Mac, so the tracker cannot answer its Terminal window", "start_windowPython"],
      ["Claude Code goes on by itself in its Terminal window when the usage limit resets", "start_windowLimit"],
      ["its Terminal window is closing", "start_window"],
    ] as const) expect(ready({ why: "window", detail })).toBe(`⏳ ${tr(key)}`);
  });

  it("lists a task the person talks about with its chat without its problems: the talk is there", () => {
    const snaps = [{ id: "T1", agent: "a", status: "blocked", reasons: [], issues: [{ title: "Red or orange?", kind: "needs-you", choices: [{ label: "Red" }] }] }] as unknown as TaskSnapshot[];
    const model = { task: new Map([["T1", { id: "T1", title: "One", agent: "a" }]]), snap: new Map([["T1", snaps[0]]]), runners: { runs: [], settings: { chats: {}, withPerson: { T1: { agent: "a", since: "x" } } } } } as unknown as Model;
    expect(waitingForYou(model, [], { enabled: true }, t).map((w) => [w.task, w.message, w.problems])).toEqual([["T1", t("withYou_wait"), []]]);
  });

  it("closes a question answered in words, opens it when it is asked again, and keeps a permission: the same as the phone", () => {
    const tr = translator("tr");
    const project = ProjectFileSchema.parse({ format: "aitrack", version: 1, project: { id: "p", name: "Example" }, agents: [{ id: "a", name: "A" }], tasks: [{ id: "T1", title: "One", agent: "a" }] });
    const colour: TaskIssue = { title: "Red or orange?", kind: "needs-you", choices: [{ label: "Red" }, { label: "Orange" }] };
    const shape: TaskIssue = { title: "Round or square?", kind: "needs-you" };
    const install: TaskIssue = { title: "npm ci is not allowed", kind: "needs-you", permission: { kind: "command", value: "npm ci" } };
    const broken: TaskIssue = { title: "2 tests are red", kind: "error" };
    type Ev = Partial<TrackEvent> & { type: TrackEvent["type"] };
    const asks = (issues: TaskIssue[]): Ev => ({ type: "blocked", reason: "Needs you", issues });
    const watches = (issues: TaskIssue[]): Ev => ({ type: "started", source: "agent" as never, message: "Watching: the build.", issues });
    const says = (text: string): Ev => ({ type: "started", message: `Reply sent: ${text}` });
    const open = (events: Ev[], manager: object = { settings: { enabled: false }, log: [], left: [] }) => {
      const all = events.map((e, i) => ({ id: `e${i}`, ts: new Date(Date.UTC(2026, 0, 15, 9, i)).toISOString(), task: "T1", agent: "a", source: "runner", ...e })) as TrackEvent[];
      const board = computeBoard(project, all);
      const runners = { settings: { chats: { a: { provider: "claude", sessionId: "s1" } } }, runs: [], windows: [], manager };
      const phone = waitingNow({ project, board, runners, manager } as unknown as BoardState);
      // The log the app gets is cut in a long project: what is closed does not depend on it.
      const model = buildModel({ key: "k", project, board: serializeBoard(board), events: [], issues: [] } as never, runners as never)!;
      const marked = needsYou(model, tr);
      expect([...marked.keys()], "the phone and the desktop app agree").toEqual([...new Set(phone.map((w) => w.entry.task))]);
      const snap = model.snap.get("T1")!;
      const eye = waitingForYou(model, (manager as { log: never[] }).log, (manager as { settings: object }).settings, tr, (manager as { left: never[] }).left);
      return { model, snap, why: marked.get("T1"), eye: eye.length, asked: phone.map((w) => w.entry.question), problems: problemsOf(model, snap, tr).map((p) => p.title), closed: closedIssuesOf(model, snap).map((c) => [c.title, c.state]) };
    };

    for (const ask of [asks, watches]) {
      expect(open([ask([colour])])).toMatchObject({ asked: ["Red or orange?"], problems: ["Red or orange?"], closed: [], eye: 0 });
      // Answered in words: off the list and the count, and among the closed ones of the task.
      expect(open([ask([colour, broken]), says("Red, please")])).toMatchObject({ why: undefined, asked: [], problems: ["2 tests are red"], closed: [["Red or orange?", "answered"]] });
      // "How is it going?" answers nothing, and an answer that names another question leaves this one.
      expect(open([ask([colour]), says("ne durumda?")]).asked).toEqual(["Red or orange?"]);
      expect(open([ask([colour, shape]), says(`"Round or square?" konusunda cevabım: yuvarlak`), { type: "note", issues: [colour, { ...shape, state: "resolved" }] }])).toMatchObject({ asked: ["Red or orange?"], closed: [["Round or square?", "resolved"]] });
      // Asked again: open again.
      expect(open([ask([colour]), says("Which red?"), ask([colour])])).toMatchObject({ asked: ["Red or orange?"], problems: ["Red or orange?"], closed: [] });
      // A permission is closed by giving it, not by talking about it.
      const spoken = [ask([colour, install]), says("Go on")];
      expect(open(spoken)).toMatchObject({ why: "npm ci is not allowed", asked: ["npm ci is not allowed"], problems: ["npm ci is not allowed"] });
      expect(open([...spoken, { type: "note", issues: [colour, { ...install, state: "resolved" }] }])).toMatchObject({ why: undefined, asked: [] });
    }
    // With a manager that left it to the person: the eye's count too.
    const left = { settings: { enabled: true, fullAuthority: true }, log: [], left: [{ task: "T1", message: "Karar senin." }] };
    expect(open([watches([colour])], left)).toMatchObject({ why: "Karar senin.", eye: 1 });
    expect(open([watches([colour]), says("Red")], left)).toMatchObject({ why: undefined, eye: 0 });
  });

  it("reads what a chat asked as the core does", () => {
    const text = "I fixed the gate.\n\n**Should I also rebase #43 on main?**\nThe rest is done.\n```\nwhat?\n```";
    expect(askedIn(text)).toBe(lastQuestion(text));
  });

  it("lists the tasks that are with the person, to hand them all back at once", () => {
    const snaps = [
      { id: "T1", agent: "c", status: "blocked", reasons: [], issues: [] },
      { id: "T2", agent: "d", status: "in_progress", reasons: [], issues: [] },
      { id: "T3", agent: "c", status: "done", reasons: [], issues: [] },
      { id: "T4", agent: "c", status: "in_progress", reasons: [], issues: [] },
    ] as unknown as TaskSnapshot[];
    const model = {
      task: new Map(["T1", "T2", "T3", "T4"].map((id) => [id, { id, title: id, agent: "c" }])),
      snap: new Map(snaps.map((s) => [s.id, s])),
      runners: {
        runs: [],
        settings: { chats: {}, withPerson: { T1: { agent: "c", since: "x" }, T2: { agent: "c", since: "x" }, T3: { agent: "c", since: "x" }, T4: { agent: "c", since: "x" } } },
      },
    } as unknown as Model;
    // Done, or gone to another chat since: no longer theirs.
    expect(tasksWithPerson(model)).toEqual([
      { task: "T1", agent: "c" },
      { task: "T4", agent: "c" },
    ]);
  });

  it("tells when a chat's saved conversation is another CLI's", () => {
    const base: ChatRunner = { provider: "claude", access: "edit", session: "keep", unattended: false, network: false };
    // A Codex thread (UUID v7) on a chat that now runs Claude Code.
    expect(foreignSession({ ...base, sessionId: "01a1e0c2-a844-7e61-91d4-7e6b5aca3d73" })).toBe("codex");
    expect(foreignSession({ ...base, sessionId: "4a6f1ed1-028f-4211-ba7e-7c2fb199efda" })).toBeNull();
    expect(foreignSession({ ...base, provider: "codex", sessionId: "4a6f1ed1-028f-4211-ba7e-7c2fb199efda" })).toBe("claude");
    // What the tracker recorded comes first.
    expect(foreignSession({ ...base, sessionId: "anything", sessionProvider: "antigravity" })).toBe("antigravity");
    expect(foreignSession({ ...base, sessionId: "01a1e0c2-a844-7e61-91d4-7e6b5aca3d73", sessionProvider: "claude" })).toBeNull();
    expect(foreignSession({ ...base, provider: "manual", sessionId: "01a1e0c2-a844-7e61-91d4-7e6b5aca3d73" })).toBeNull();
    expect(localMessage("Runner: Claude Code did not find the conversation to continue (abc); the task started again in a new conversation.", translator("tr"))).toBe(
      "Claude Code devam edilecek konuşmayı bulamadı (abc); görev yeni bir konuşmada yeniden başladı.",
    );
  });

  it("shows the permission a chat asked for on its problem", () => {
    const snap = { id: "T1", status: "blocked", issues: [{ title: "Finder açılamadı", kind: "needs-you", permission: { kind: "command", value: "open" } }] } as unknown as TaskSnapshot;
    const model = { task: new Map([["T1", { id: "T1", title: "One" }]]), runners: null } as unknown as Model;
    expect(problemsOf(model, snap, t)[0]!.permission).toEqual({ kind: "command", value: "open" });
  });
});

describe("models to pick from", () => {
  it("picks in the chat's window only on a question asked there; any other option is a message", () => {
    const card = (title: string): Parameters<typeof windowPick>[1] => ({ kind: "needs-you", title, issues: [{ index: 2, title }], choices: [{ label: "No", reply: "⧉ answer 0" }, { label: "Yes", reply: "⧉ answer 1" }] });
    const asked = card(`${WINDOW_ASKS}Trust this folder?`);
    expect(windowPick("T1", asked, asked.choices![1]!)).toEqual({ task: "T1", issue: 2, title: asked.title, option: 1 });
    const own = card("Red or orange? ⧉ answer 1");
    expect(windowPick("T1", own, own.choices![1]!)).toBeUndefined();
  });

  it("says which one follows the newest version, which that is now, and which stays", () => {
    const tr = translator("tr");
    expect(modelOption({ id: "opus", label: "Opus", latest: true, now: "Opus 5.6" }, tr)).toBe("Opus: en güncel (şu an 5.6)");
    expect(modelOption({ id: "opus", label: "Opus", latest: true }, tr)).toBe("Opus: en güncel");
    expect(modelOption({ id: "claude-opus-5-5", label: "Opus 5.5", pinned: true }, tr)).toBe("Opus 5.5: hep bu sürüm");
    // Another CLI's list stays as the CLI names it.
    expect(modelOption({ id: "gpt-6-sol", label: "GPT-6 Sol" }, tr)).toBe("GPT-6 Sol");
    expect(modelName("claude-sonnet-5-6")).toBe("Sonnet 5.6");
    expect(modelName("gpt-6-sol")).toBe("gpt-6-sol");
  });
});

describe("the chat with the manager", () => {
  const run = (id: string, state: string, messages: [string, string][], more: object = {}) => ({
    id, state, trigger: "manual", provider: "claude", startedAt: "2026-12-22T10:00:00Z", actions: [], forYou: [],
    message: messages.map(([, text]) => text).join("\n\n"),
    messages: messages.map(([mid, text]) => ({ id: mid, text, at: "2026-12-22T10:00:00Z" })),
    ...more,
  });
  const talks = (log: object[], queued?: object[]) => managerTalks({ log, queued } as never);

  it("shows each message once, with the look that read it last, and what waits at the end", () => {
    // Newest first, as the log is: m1 was read, failed, and read again.
    const log = [
      run("r3", "done", [["m1", "A?"], ["m2", "B?"]], { reply: "Yes." }),
      run("r2", "failed", [["m1", "A?"]]),
      { ...run("r1", "done", []), message: "from before", messages: undefined, reply: "Ok." },
      { ...run("r0", "done", []), message: undefined, messages: undefined },
    ];
    const got = talks(log, [{ id: "m3", text: "C?", at: "2026-12-22T10:05:00Z" }]);
    expect(got.map((x) => [x.messages.map((m) => m.text).join("+"), x.run?.id, Boolean(x.queued)])).toEqual([["from before", "r1", false], ["A?+B?", "r3", false], ["C?", undefined, true]]);
  });

  it("leaves out a look whose message was changed, and says when a waiting one failed before", () => {
    const got = talks([run("r2", "stopped", [["m1", "old words"]], { replaced: true }), run("r1", "failed", [["m2", "again"]], { error: "limit" })], [{ id: "m2", text: "again", at: "2026-12-22T10:00:00Z" }]);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ key: "m2", queued: true, last: { id: "r1" } });
  });
});

describe("live timers", () => {
  it("show the time of now as soon as they start, not the time they were made", () => {
    vi.useFakeTimers({ now: Date.parse("2026-01-01T10:00:02Z") });
    try {
      const seen: string[] = [];
      // Made while it does not count (the eye is closed); starts to count nineteen seconds later.
      const Timer = () => {
        const [open, setOpen] = useState(false);
        const now = useNow(open);
        seen.push(`${open ? "open" : "closed"} ${new Date(now).toISOString().slice(14, 19)}`);
        if (!open) {
          vi.setSystemTime(Date.parse("2026-01-01T10:00:21Z"));
          setOpen(true);
        }
        return null;
      };
      renderToStaticMarkup(createElement(Timer));
      expect(seen).toEqual(["closed 00:02", "open 00:21"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("taking a device out on the cloud screen", () => {
  const pad: CloudDevice = { kid: "d_pad", name: "hub's name", kind: "app", state: "active", trusted: { name: "Pad", by: "you" } };
  const asks = (what: "untrust" | "revoke", along: string[], lang: Lang) =>
    renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, createElement(SureOut, { what, along, busy: false, onYes: () => undefined, onNo: () => undefined })));

  it("names those that go with it, and stays short when it goes alone", () => {
    expect(asks("revoke", ["Laptop", "Watch"], "en")).toContain("Devices approved through it are revoked with it: Laptop, Watch.");
    expect(asks("revoke", ["Laptop", "Watch"], "tr")).toContain("Onun üzerinden onaylanan cihazlar da birlikte iptal edilir: Laptop, Watch.");
    expect(asks("revoke", [], "tr")).toContain('<span class="small grow">Bütün bilgisayarlarda iptal edilsin mi?</span>');
  });

  it("names those that are no longer trusted here either, and stays short when it is only one", () => {
    expect(asks("untrust", ["Laptop", "Watch"], "en")).toMatch(/Stop trusting it here\?<strong[^>]*>Devices approved through it are no longer trusted here either: Laptop, Watch\.<\/strong>/);
    expect(asks("untrust", ["Laptop", "Watch"], "tr")).toMatch(/Burada güven kaldırılsın mı\?<strong[^>]*>Onun üzerinden onaylanan cihazların güveni de burada birlikte kaldırılır: Laptop, Watch\.<\/strong>/);
    expect(asks("untrust", [], "en")).toContain('<span class="small grow">Stop trusting it here?</span>');
    expect(asks("untrust", [], "tr")).toContain('<span class="small grow">Burada güven kaldırılsın mı?</span>');
  });

  it("says that a computer stays on the hub and can go on managing, and offers to revoke it too", () => {
    const stays = (lang: Lang, names: string[], can: boolean) =>
      renderToStaticMarkup(
        createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, createElement(SureOut, { what: "untrust", along: [], stays: names, busy: false, onYes: () => undefined, onNo: () => undefined, ...(can && { onRevoke: () => undefined }) })),
      );
    const en = stays("en", ["Laptop", "Studio"], true);
    expect(en).toContain("Stays on the hub: Laptop, Studio. A computer on the hub can go on managing your shared projects even when it is not trusted here.");
    expect(en).toContain("revoke it on the hub too.");
    // Revoking is first, and what was only a yes says now what it does.
    expect([...en.matchAll(/<button[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual(["Revoke on the hub too…", "Only stop trusting", "Cancel"]);
    const tr = stays("tr", ["Laptop"], true);
    expect(tr).toContain("Hub&#x27;da kalacak: Laptop. Hub&#x27;daki bir bilgisayar, burada güvenilmese de ortak projelerini yönetmeyi sürdürebilir.");
    expect([...tr.matchAll(/<button[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual(["Hub&#x27;dan da çıkar…", "Yalnız güveni kaldır", "Vazgeç"]);
    // Without its key this computer cannot do it: it says where to.
    const there = stays("tr", ["Laptop"], false);
    expect(there).toContain("başka bir bilgisayarından hub&#x27;dan da çıkar");
    expect([...there.matchAll(/<button[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual(["Yalnız güveni kaldır", "Vazgeç"]);
  });

  it("knows which computers stay: those that go with it too, not a phone, and not one that is out already", () => {
    const watch: CloudDevice = { kid: "d_watch", name: "Watch", kind: "app", state: "active", trusted: { name: "Watch", by: "Laptop" } };
    const studio: CloudDevice = { kid: "d_studio", name: "Studio", kind: "node", state: "active", trusted: { name: "Studio", by: "Pad" } };
    const laptop: CloudDevice = { kid: "d_laptop", name: "hub's name", kind: "node", state: "active", trusted: { name: "Laptop", by: "you", with: ["d_watch"] } };
    const others = [watch, studio, laptop, { ...pad, trusted: { ...pad.trusted!, with: ["d_studio"] } }];
    expect(staysOnHub(laptop, others)).toEqual(["Laptop"]);
    expect(staysOnHub(watch, others)).toEqual([]);
    // A phone that let a computer in: that one stays.
    expect(staysOnHub(others[3]!, others)).toEqual(["Studio"]);
    for (const state of ["revoked", "pending", "unlisted"]) expect(staysOnHub({ ...laptop, state }, others)).toEqual([]);
    // Paired as one before the person was asked, whatever the hub calls it now.
    expect(staysOnHub({ ...laptop, kind: "app", trusted: { name: "Laptop", by: "you", unconfirmed: true } }, others)).toEqual(["Laptop"]);
    // The hub's list was not read yet: it may well be there.
    expect(staysOnHub({ ...laptop, state: "unlisted" }, others, false)).toEqual(["Laptop"]);
  });

  it("takes the names from this computer's list for trust, and from the hub's for revoking", () => {
    const laptop: CloudDevice = { kid: "d_laptop", name: "Laptop", kind: "node", state: "active", with: ["d_watch"], trusted: { name: "Laptop", by: "you", with: ["d_pad", "d_old"] } };
    const others: CloudDevice[] = [laptop, pad, { kid: "d_watch", name: "Watch", kind: "app", state: "active" }, { kid: "d_old", name: "Old phone", kind: "app", state: "unlisted", trusted: { name: "Old phone", by: "Laptop" } }];
    expect(goAlong("untrust", laptop, others)).toEqual(["Pad", "Old phone"]);
    expect(goAlong("revoke", laptop, others)).toEqual(["Watch"]);
    for (const what of ["untrust", "revoke"] as const) expect(goAlong(what, pad, others)).toEqual([]);
  });

  it("says what came of it: done, not reached, or refused and what to do", async () => {
    const t = translator("tr");
    const with_ = (r: { hub: boolean; error?: string }) => revokeDevice({ cloudRevoke: async () => r }, pad, t);
    expect(await with_({ hub: true })).toBe("Pad iptal edildi.");
    expect(await with_({ hub: false, error: "The hub cannot be reached: fetch failed" })).toContain("hub'a ulaşılamadı");
    for (const said of ["no device that can approve others would be left: approve another computer first, or revoke this one from there", "the last active device cannot be revoked"]) {
      await expect(with_({ hub: false, error: `The hub: ${said}` })).rejects.toThrow(/Pad cihazına güvenmiyor ama cihaz hub'da duruyor.*Önce başka bir bilgisayar onayla, sonra yeniden dene\.$/);
    }
  });
});

describe("a project that an untrusted computer manages", () => {
  const show = (lang: Lang, el: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, el));
  const ID = "d_0123456789abcdef";
  const header = (lang: Lang, lead: object) => show(lang, createElement(LeadNote, { model: { runners: { lead: { here: false, holder: ID, ...lead } } } as unknown as Model, onOpen: () => undefined }));
  const view = (more: Partial<CloudView>): CloudView => ({ configured: true, enabled: true, hub: "https://hub.example.com", name: "Mini", kid: "d_me", code: "7Z9C-R8J2-4KQM-X0TB", listedAt: "2026-01-01T00:00:00.000Z", devices: [], ...more });

  it("is a warning in the header that opens the devices, with the name or without, and never an id", () => {
    expect(header("en", { name: "Old Mac", untrusted: true })).toMatch(/^<button class="count needs-you[^>]*>⚠ <span class="ellipsis">Managed by “Old Mac”, not trusted here<\/span><\/button>$/);
    expect(header("tr", { name: "Old Mac", untrusted: true })).toContain("“Old Mac” yönetiyor, burada güvenilmiyor");
    expect(header("en", { untrusted: true })).toContain("Managed by an untrusted computer");
    expect(header("tr", { untrusted: true })).toContain("Güvenilmeyen bir bilgisayar yönetiyor");
    // Another one of the person's: as before.
    expect(header("en", { name: "Studio" })).toMatch(/^<span class="count lead-note"[^>]*>☁ Managed by Studio<\/span>$/);
    for (const lang of ["en", "tr"] as Lang[]) for (const lead of [{ untrusted: true }, { name: "Old Mac", untrusted: true }, { name: "Studio" }]) expect(header(lang, lead)).not.toContain(ID);
  });

  it("is explained above the devices with what to do, and marked at the one that does it", () => {
    const old: CloudDevice = { kid: ID, name: "Old Mac", kind: "node", state: "active" };
    const twin: CloudDevice = { kid: "d_twin", name: "Old Mac", kind: "node", state: "active", trusted: { name: "Old Mac", by: "you", computer: true } };
    const strangers = [{ kid: ID, name: "Old Mac", projects: ["Landing page", "Shop"] }];
    const screen = (lang: Lang, more: Partial<CloudView>) => show(lang, createElement(Connected, { view: view({ devices: [twin, old], strangers, ...more }), busy: false, act: async () => true, error: null }));
    const tr = screen("tr", {});
    expect(tr).toContain("Bu bilgisayar “Old Mac” cihazına güvenmiyor ama şunları o yönetiyor: Landing page, Shop");
    expect(tr).toContain("yanındaki İptal et&#x27;e bas");
    expect(tr).toContain("ekranındaki kodu buraya yaz");
    // Two of one name: only the one that manages says so.
    const rows = tr.split('<li class="device-card').slice(1);
    expect(rows.map((r) => r.includes("Şu an yönettiği: Landing page, Shop"))).toEqual([false, true]);
    expect(screen("en", {})).toContain("“Old Mac” is not trusted by this computer, but manages: Landing page, Shop");
    expect(show("en", createElement(StrangerNote, { view: view({ strangers: [{ kid: ID, projects: ["Shop"] }] }) }))).toContain("An untrusted computer manages: Shop");
    expect(show("tr", createElement(StrangerNote, { view: view({ strangers: [{ kid: ID, projects: ["Shop"] }] }) }))).toContain("Güvenilmeyen bir bilgisayarın yönettikleri: Shop");
    // Revoked, and not taken over yet: there is nothing left to press.
    const out = screen("tr", { devices: [twin, { ...old, state: "revoked" }] });
    expect(out).toContain("İptal edildi. Yaklaşık yarım dakika içinde senin bilgisayarlarından biri devralır.");
    expect(out).not.toContain("yanındaki İptal et");
    // A damaged list trusts nobody: that is the thing to repair, and revoking a computer of the person's would be wrong.
    const damaged = screen("tr", { trustBroken: true });
    expect(damaged).not.toContain("yönetiyor: Landing page");
    expect(damaged).not.toContain("Şu an yönettiği");
    for (const html of [tr, screen("en", {}), damaged]) expect(html).not.toContain(ID);
  });

  it("does not show who approved a device by an id, and says what to do when a task cannot be sent", () => {
    const pad: CloudDevice = { kid: "d_pad", name: "Pad", kind: "app", state: "active", trusted: { name: "Pad" } };
    const by = (trusted: CloudDevice["trusted"]) => show("en", createElement(Connected, { view: view({ devices: [{ ...pad, trusted }] }), busy: false, act: async () => true, error: null }));
    expect(by({ name: "Pad" })).not.toContain("approved by");
    expect(by({ name: "Pad", by: "Studio" })).toContain("approved by Studio");
    const t = translator("tr");
    expect(localError("A computer that is not trusted here manages this project now: revoke it, or trust it again with its code if it is yours.", t)).toBe(t("err_awayStranger"));
    expect(localError("This computer is not connected to your others.", t)).toBe(t("away_hubSend"));
    expect(localError("The hub cannot be reached, so T-1 waits: it could begin on another computer too.", t)).toBe(t("away_hub"));
    expect(localError("A-1 was sent to another computer (Studio), and it is not known yet whether it began there. Wait.", t)).toContain("A-1, Studio bilgisayarına gönderildi");
    expect(localError("A-1 was sent to another computer, and it is not known yet whether it began there. Wait.", t)).toContain("A-1 başka bir bilgisayara gönderildi");
  });
});

describe("sample texts", () => {
  it("name only the example project's tasks and chats where the person writes to the manager", async () => {
    const example = ProjectFileSchema.parse(JSON.parse(await readFile(new URL("../../../examples/landing-page.aitrack", import.meta.url), "utf8")));
    const tasks = example.tasks.map((x) => x.id);
    const chats = example.agents.map((a) => a.name);
    for (const lang of ["en", "tr"] as Lang[]) {
      const t = translator(lang);
      const text = `${t("mgr_notePlaceholder")} ${t("eye_talkPlaceholder")}`;
      const named = [text.match(/\b[A-Z]+-\d+/g) ?? [], text.match(/\b(?:Claude|Codex) \p{Lu}\p{L}*/gu) ?? []] as string[][];
      expect(named[0]!.length > 0 && named[1]!.length > 0).toBe(true);
      expect(named[0]!.filter((id) => !tasks.includes(id))).toEqual([]);
      expect(named[1]!.filter((name) => !chats.includes(name))).toEqual([]);
    }
  });
});
