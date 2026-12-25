import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  boxJson,
  computeBoard,
  newPayload,
  ProjectFileSchema,
  readPhoneBoard,
  signEnvelope,
  type CommandAction,
  type CommandResult,
  type Envelope,
  type PhoneBoard,
  type PhoneChat,
  type TaskIssue,
  type TrackEvent,
  type Waiting,
  PHONE_LIMITS,
  PHONE_REPLY,
  REFUSED,
  replyWords,
  WINDOW_ASKS,
} from "@aitrack/core";
import type { BoardState } from "../src/cloud/board.ts";
import { waitingNow } from "../src/cloud/board.ts";
import { cloudCommand } from "../src/cloud/cli.ts";
import { deviceKey, HubClient, NodeFiles } from "../src/cloud/node.ts";
import { Refusal, taskActions } from "../src/cloud/tasks.ts";
import { startServer, type GenerateJob, type RunningServer } from "../src/index.ts";
import { HttpError } from "../src/manager.ts";
import { TerminalControl, type Allowed } from "../src/runners/control.ts";
import { AUTOMATION_ASKS, AUTOMATION_REFUSED } from "../src/runners/runs.ts";
import { go, repo, startHub, STUCK, until, type TestHub } from "./hub.ts";

const FAKE = path.join(repo, "packages/server/test/fixtures/fake-agent.mjs");
const PROJECT = "studio-page";

// The app itself with a copy of the example project, the real Go hub between it and two phones, and
// stand-ins for the chats: every command does what it says once, for one that may send it, or nothing.
describe.skipIf(!go)("the phone's task screen, over the real hub", () => {
  type Phone = Awaited<ReturnType<TestHub["phone"]>>;
  let dir: string;
  let hub: TestHub;
  let app: RunningServer;
  let key: string;
  let files: NodeFiles;
  let mac: { kid: string; jwk: HubClient["key"]["jwk"]; enc: HubClient["key"]["enc"] };
  let phone: Phone;
  /** A phone whose key asks for the person each time it signs, as the computer was told when it was approved. */
  let strong: Phone;
  /** On the hub, but not trusted by this computer. */
  let stranger: Phone;
  const token = "0123456789abcdef0123456789abcdef";
  const before = { ...process.env };
  const opened: string[] = [];
  const shown: string[] = [];
  const sleepers: ChildProcess[] = [];

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-tasks-"));
    hub = await startHub(dir);
    const data = path.join(dir, "studio");
    const plan = path.join(dir, "studio-plan", "page.aitrack");
    await mkdir(path.dirname(plan), { recursive: true });
    const example = JSON.parse(await readFile(path.join(repo, "examples", "landing-page.aitrack"), "utf8")) as { project: object; settings: object };
    await writeFile(plan, JSON.stringify({ ...example, project: { ...example.project, id: PROJECT }, settings: { ...example.settings, requireApproval: true, language: "tr", repoPath: path.dirname(plan) } }));
    files = new NodeFiles(path.join(data, "cloud"));
    await mkdir(files.dir, { recursive: true });
    await writeFile(files.config, JSON.stringify({ hub: hub.url, hubId: "hub.test", name: "Studio" }));
    const studio = new HubClient({ hub: hub.url, hubId: "hub.test", name: "Studio" }, await deviceKey(files));
    await studio.register(hub.setupCode, "node");
    mac = { kid: studio.key.kid, jwk: studio.key.jwk, enc: studio.key.enc };
    [phone, strong, stranger] = [await hub.phone("Pocket"), await hub.phone("Finger"), await hub.phone("Laptop")];
    await phone.client.register(undefined, "app");
    await cloudCommand(["approve", phone.code, "--data-dir", data]);
    await strong.client.register(undefined, "app", true);
    await cloudCommand(["approve", strong.code, "--strong", "--data-dir", data]);
    await stranger.client.register(undefined, "app");
    await studio.approve({ kid: stranger.key.kid, name: "Laptop", kind: "app", jwk: stranger.key.jwk });
    await phone.trust.addLocal(mac.jwk, "Studio");
    await phone.trust.sync(await phone.client.devices());

    Object.assign(process.env, { AITRACK_NO_LOGIN_SHELL: "1", FAKE_FORMAT: "codex", FAKE_SCENARIO: "sleep" });
    app = await startServer({ port: 0, dataDir: data, projects: [plan], watch: false, controlToken: token, managerDelayMs: 60_000 });
    key = app.manager.list()[0]!.key;
    app.runs.terminalPlatform = "darwin";
    app.runs.pythonHere = () => true;
    app.runs.windowGapMs = 0;
    app.runs.openTerminal = async (_app, file) => void opened.push(file);
    app.runs.ttyOf = async () => "/dev/ttys009";
    app.runs.showWindowIn = async (_app, tty) => (shown.push(tty), "shown");
    await post(`/api/projects/${key}/runners/codex-a`, { runner: { provider: "codex", binary: FAKE, sessionId: "fake-session" } });
    await post(`/api/projects/${key}/runners/claude-a`, { runner: { provider: "claude", binary: FAKE, access: "edit", terminal: true } });
  }, 120_000);

  afterAll(async () => {
    for (const p of sleepers) p.kill("SIGKILL");
    await app?.close();
    await hub?.stop();
    for (const k of ["AITRACK_NO_LOGIN_SHELL", "FAKE_FORMAT", "FAKE_SCENARIO"]) if (before[k] === undefined) delete process.env[k];
      else process.env[k] = before[k];
  });

  const post = async (at: string, body: unknown) => {
    const res = await fetch(`${app.url}${at}`, { method: "POST", headers: { "content-type": "application/json", "x-aitrack-token": token }, body: JSON.stringify(body) });
    expect(res.status, `${at}: ${await res.clone().text()}`).toBeLessThan(300);
  };
  const report = (task: string, agent: string, body: object) => post("/api/report", { project: PROJECT, task, agent, ...body });
  const ask = (task: string, agent: string, ...issues: TaskIssue[]) => report(task, agent, { status: "blocked", reason: "Karar bekliyor", summary: "Sayfa hazır.", issues });
  const view = (task: string) => app.manager.context(key).board.byId.get(task)!;
  /** What was told to a chat, since a moment ago. */
  const told = (task: string) => view(task).runtime.history.filter((e) => replyWords(e.message) !== undefined).map((e) => replyWords(e.message)!);

  /** The board the phone has, once it is as asked: at most a few seconds after what was done. */
  const seen = async (check: (b: PhoneBoard) => boolean, ms = 8000): Promise<PhoneBoard> => {
    let b: PhoneBoard | null = null;
    await until(async () => Boolean((b = readPhoneBoard((await phone.reader.doc(PROJECT, "board").catch(() => null))?.body)) && check(b)), ms, 250).catch(() => {
      throw new Error(`the phone still has ${JSON.stringify(b)}`);
    });
    return b!;
  };
  /**
   * Once nothing is left to be told to the phone. The board goes out at most 3 seconds after something is
   * announced, with all that changed until then: what is done right after an announcement would reach the
   * phone with it, also when it is not announced itself.
   */
  const allTold = async (): Promise<void> => {
    let last = Date.now();
    const heard = () => void (last = Date.now());
    const sources = [[app.runs, "run"], [app.runs, "runners"], [app.manager, "changed"], [app.supervisor, "manager"]] as const;
    for (const [from, event] of sources) from.on(event, heard);
    await until(() => Date.now() - last >= 4000, 30_000, 100).finally(() => sources.forEach(([from, event]) => from.off(event, heard)));
  };
  const about = (b: PhoneBoard, task: string): Waiting[] => (b.waiting ?? []).filter((w) => w.task === task);
  const can = (b: PhoneBoard, task: string) => b.tasks.find((t) => t.id === task)?.can ?? [];
  /** The questions of a task as the phone has them, once there are this many. */
  const questions = async (task: string, n = 1) => about(await seen((b) => about(b, task).length === n), task);

  const write = async (from: Phone, action: CommandAction, args: object): Promise<Envelope> =>
    signEnvelope(from.key.sign, from.key.kid, newPayload("command", mac.kid, { box: await boxJson("command", from.key.kid, mac.kid, mac.enc, { project: PROJECT, action, args }) }, 60_000));
  const outcome = async (from: Phone, jti: string): Promise<CommandResult> => {
    let r: CommandResult | null = null;
    await until(async () => Boolean((r = await from.client.result(jti, mac))), STUCK, 200);
    return r!;
  };
  const send = async (action: CommandAction, args: object, from = phone): Promise<CommandResult> => {
    const { jti } = await from.client.command(mac, PROJECT, action, args as Record<string, unknown>);
    return outcome(from, jti);
  };
  /** Sends a command, and then the very same one again: by its sender, and by a hub that was taken over. */
  const sendTwice = async (action: CommandAction, args: object, from = phone): Promise<CommandResult> => {
    const envelope = await write(from, action, args);
    const { jti } = await from.client.call<{ jti: string }>("POST", "v1/commands", { envelope });
    const r = await outcome(from, jti);
    await expect(from.client.call("POST", "v1/commands", { envelope })).rejects.toThrow(/replay/);
    await app.cloud!.handle("command", JSON.stringify({ envelope }));
    const log = (await readFile(files.log, "utf8")).trim().split("\n").map((l) => JSON.parse(l) as object);
    expect(log.at(-1)).toMatchObject({ jti, ok: false, code: "refused", detail: "refused: replayed" });
    return r;
  };

  /** A chat's Terminal window: a process for it, what it shows, and what is typed into it. */
  const window = async (file: string) => {
    const ctl = file.replace(/\.command$/, "");
    const sleeper = spawn("sleep", ["120"], { stdio: "ignore" });
    sleepers.push(sleeper);
    for (const [end, text] of [["pid", String(sleeper.pid)], ["in", ""], ["screen", ""], ["relay", String(sleeper.pid)]] as const) await writeFile(`${ctl}.${end}`, text);
    return {
      typed: () => readFile(`${ctl}.in`, "utf8"),
      show: async (screen: string) => writeFile(`${ctl}.screen`, (await readFile(`${ctl}.screen`, "utf8")) + screen),
      gone: () => sleeper.exitCode !== null || sleeper.signalCode !== null,
    };
  };
  const permission = (command: string) => ["Bash command", "", "╌".repeat(60), `│ ${command}`, "╌".repeat(60), "", "Do you want to proceed?", "❯ 1. Yes", "2. No", "", "Esc to cancel", ""].join("\r\n");

  const colour: TaskIssue = { title: "Hangi renk olsun?", kind: "needs-you", choices: [{ label: "Kestane", reply: "Koyu olanı kullan", recommended: true }, { label: "Menekşe" }] };
  const shape: TaskIssue = { title: "Köşeler yuvarlak mı?", kind: "needs-you", choices: [{ label: "Evet" }, { label: "Hayır" }] };

  it("task.answer: an option goes to the chat as from the app, once, and never to another question", { timeout: 180_000 }, async () => {
    await ask("T-01", "codex-a", colour, shape);
    const first = await seen((b) => about(b, "T-01").length === 2, STUCK);
    expect(can(first, "T-01")).toEqual(["task.answer", "task.reply", "task.later"]);
    const [q1, q2] = about(first, "T-01");
    expect([q1!.question, q2!.question]).toEqual([colour.title, shape.title]);

    // Not what it takes, or not about this question: nothing is sent.
    expect(await send("task.answer", { task: "T-01", id: q1!.id, choice: 0, text: "Kestane" })).toMatchObject({ ok: false, code: "invalid" });
    expect(await send("task.answer", { task: "T-01", id: q1!.id, choice: 3 })).toMatchObject({ ok: false, code: "invalid" });
    expect(await send("task.answer", { task: "T-03", id: q1!.id, choice: 0 })).toMatchObject({ ok: false, code: "gone" });
    expect(told("T-01")).toEqual([]);

    expect(await sendTwice("task.answer", { task: "T-01", id: q1!.id, choice: 0 })).toEqual({ ok: true, detail: "sent to codex-a" });
    expect(told("T-01")).toEqual(['"Hangi renk olsun?" konusunda seçimim: "Kestane".\nKoyu olanı kullan\nBununla devam et ve yeniden raporla.']);
    // An option is the chat's words: it is marked as picked on the phone, and no word of the person is newer for it.
    expect(view("T-01").runtime.lastMessage).toMatch(new RegExp(`^${PHONE_REPLY}`));
    expect(app.runs.phoneWords(key).has("T-01")).toBe(false);
    expect(view("T-01").status).toBe("in_progress");
    expect(view("T-01").runtime.issues.map((i) => i.state)).toEqual(["resolved", undefined]);
    // The person wrote to the chat: the task is theirs until they hand it back, as from the app.
    expect(app.runs.state(key).settings.withPerson?.["T-01"]).toMatchObject({ agent: "codex-a" });
    // The other question is still open, and the chat is at work: it cannot be told anything now.
    const working = await seen((b) => about(b, "T-01").length === 1, STUCK);
    expect(about(working, "T-01")).toEqual([q2]);
    expect(can(working, "T-01")).toEqual(["task.stop"]);
    expect(await send("task.answer", { task: "T-01", id: q1!.id, choice: 1 })).toMatchObject({ ok: false, code: "gone" });
    expect(await send("task.answer", { task: "T-01", id: q2!.id, choice: 1 })).toMatchObject({ ok: false, code: "busy" });
    expect(told("T-01")).toHaveLength(1);
    expect(await send("task.stop", { task: "T-01" })).toMatchObject({ ok: true });
    await until(() => view("T-01").status === "blocked", STUCK);

    // The chat asks something else behind the same words before the answer arrives.
    await ask("T-01", "codex-a", colour);
    // The board the phone still has shows the other question, which waited before: that is not the one meant.
    const colourAsked = async (not?: Waiting) =>
      about(await seen((b) => about(b, "T-01").length === 1 && about(b, "T-01")[0]!.question === colour.title && about(b, "T-01")[0]!.id !== not?.id, STUCK), "T-01")[0]!;
    const old = await colourAsked();
    await ask("T-01", "codex-a", { ...colour, choices: [{ label: "Kestane", reply: "Her şeyi sil" }, { label: "Menekşe" }] });
    expect(await send("task.answer", { task: "T-01", id: old.id, choice: 0 })).toEqual({ ok: false, code: "gone", detail: expect.stringMatching(/not open any more/) });
    expect(told("T-01")).toHaveLength(1);
    // Answered in words, twice at once: the first counts.
    const now = await colourAsked(old);
    const both = await Promise.all(["Kestane, ama açık", "Menekşe"].map((text) => send("task.answer", { task: "T-01", id: now.id, text })));
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.find((r) => !r.ok)).toMatchObject({ code: "gone" });
    expect(told("T-01")).toHaveLength(2);
    await seen((b) => !about(b, "T-01").length, STUCK);
    expect(await send("task.stop", { task: "T-01" })).toMatchObject({ ok: true });
  });

  it("task.reply and task.later: whose key it was stays with the words, until the person says something that counts in full", { timeout: 60_000 }, async () => {
    const marked = () => app.runs.phoneWords(key).has("T-01");
    const kept = async () => (JSON.parse(await readFile(path.join(dir, "studio", "runners.json"), "utf8")) as { projects: Record<string, { phoneWords?: object; later?: object }> }).projects[key]!;
    const stop = async () => {
      expect(await send("task.stop", { task: "T-01" })).toMatchObject({ ok: true });
      await until(() => view("T-01").status === "blocked");
    };
    await app.runs.personConfirms(key, ["T-01"]);
    await until(() => view("T-01").status === "blocked");

    expect(await send("task.reply", { task: "T-01", text: "Önce testleri düzelt" })).toMatchObject({ ok: true });
    expect(view("T-01").runtime.lastMessage).toBe(`${PHONE_REPLY}Önce testleri düzelt`);
    expect(marked()).toBe(true);
    expect((await kept()).phoneWords).toHaveProperty("T-01");
    await stop();
    // Asking how it goes changes nothing about it, from wherever.
    await post(`/api/projects/${key}/agents/codex-a/reply`, { task: "T-01", text: "ne durumda?" });
    expect(marked()).toBe(true);
    await stop();
    for (const full of [
      () => send("task.reply", { task: "T-01", text: "Tamam, devam et" }, strong),
      () => post(`/api/projects/${key}/agents/codex-a/reply`, { task: "T-01", text: "Tamam, devam et" }),
    ]) {
      await app.runs.store.setPhoneWords(key, ["T-01"], "2026-01-01T00:00:00Z");
      await full();
      expect(view("T-01").runtime.lastMessage).toBe("Reply sent: Tamam, devam et");
      expect(marked()).toBe(false);
      await stop();
    }

    // Words that did not get to the chat are none.
    await app.runs.saveChat(key, "codex-a", { binary: "/nowhere/codex" });
    expect(await send("task.reply", { task: "T-01", text: "Duyuyor musun" })).toMatchObject({ ok: false });
    expect(marked()).toBe(false);
    await app.runs.saveChat(key, "codex-a", { binary: FAKE });

    const at = new Date(Date.now() + 86_400_000).toISOString();
    expect(await send("task.later", { task: "T-01", at, note: "Yarın bakarız" })).toMatchObject({ ok: true });
    expect(app.runs.heldBack(key).get("T-01")).toEqual({ at, by: "person", everyday: true, note: "Yarın bakarız" });
    expect((await kept()).later).toMatchObject({ "T-01": { everyday: true } });
    expect(await send("task.later", { task: "T-01", at, note: "Yarın bakarız" }, strong)).toMatchObject({ ok: true });
    expect(app.runs.heldBack(key).get("T-01")).toEqual({ at, by: "person", note: "Yarın bakarız" });
    expect(await send("task.later", { task: "T-01", at: null })).toMatchObject({ ok: true });
  });

  it("task.answer: finished work is approved, or sent back in words", { timeout: 60_000 }, async () => {
    await report("T-02", "claude-a", { status: "done", summary: "Sözleşme hazır." });
    const [work] = await questions("T-02");
    expect(work).toMatchObject({ kind: "review", choices: [{ act: "approve" }] });
    // The chat did more after the person looked: that is not what they approve.
    await report("T-02", "claude-a", { status: "done", summary: "Sözleşme hazır, testleri de sildim." });
    expect(await send("task.answer", { task: "T-02", id: work!.id, choice: 0 })).toMatchObject({ ok: false, code: "gone" });
    expect(view("T-02").status).toBe("review");
    const next = about(await seen((b) => about(b, "T-02")[0]?.id !== work!.id && about(b, "T-02").length === 1), "T-02")[0]!;
    expect(await sendTwice("task.answer", { task: "T-02", id: next.id, choice: 0 })).toEqual({ ok: true, detail: "T-02 is approved" });
    expect(view("T-02").status).toBe("done");
    expect(view("T-02").runtime.history.filter((e) => e.type === "approved")).toHaveLength(1);
    expect(await send("task.answer", { task: "T-02", id: next.id, choice: 0 })).toMatchObject({ ok: false, code: "gone" });
  });

  it("task.show and a window's own question: only this chat's window, and a right only from a strong key", { timeout: 60_000 }, async () => {
    expect(await send("task.show", { task: "T-05" })).toMatchObject({ ok: false, code: "gone" });
    await report("T-05", "claude-a", { status: "started" });
    await app.runs.saveChat(key, "claude-a", { sessionId: "claude-session" });
    await post(`/api/projects/${key}/agents/claude-a/reply`, { task: "T-05", text: "Devam et" });
    const w = await window(opened.at(-1)!);
    expect(can(await seen((b) => can(b, "T-05").includes("task.show")), "T-05")).toEqual(["task.reply", "task.show"]);
    // Claude Code's hook: it works on it now. Nothing else changes: its task was in progress already.
    await allTold();
    await post("/api/hook?tool=claude", { chat: "claude-a", project: PROJECT, hook_event_name: "UserPromptSubmit", session_id: "claude-session", cwd: path.join(dir, "studio-plan"), prompt: "Devam et" });
    expect(can(await seen((b) => can(b, "T-05").includes("task.stop")), "T-05")).toEqual(["task.show", "task.stop"]);
    expect(await sendTwice("task.show", { task: "T-05" })).toEqual({ ok: true, detail: "the window of claude-a is in front" });
    expect(shown).toEqual(["/dev/ttys009"]);

    await w.show(permission("npm install --save-dev fake-clock"));
    const [q] = await questions("T-05");
    expect(can(await seen((b) => about(b, "T-05").length === 1), "T-05")).toEqual(["task.answer", "task.show", "task.stop"]);
    expect(q).toMatchObject({ kind: "approval", detail: "npm install --save-dev fake-clock", choices: [{ label: "Yes" }, { label: "No" }], strong: true });
    // A key that does not ask for the person, words, and words with the app's own mark: nothing is typed.
    expect(await send("task.answer", { task: "T-05", id: q!.id, choice: 0 })).toMatchObject({ ok: false, code: "strong" });
    expect(await send("task.answer", { task: "T-05", id: q!.id, text: "Yes" })).toMatchObject({ ok: false, code: "refused" });
    expect(await send("task.reply", { task: "T-05", text: "Tamam ⧉ answer 0" })).toMatchObject({ ok: false, code: "refused" });
    expect(await send("task.reply", { task: "T-05", text: "⧉ answer 0" }, strong)).toMatchObject({ ok: false, code: "refused" });
    expect(await send("task.reply", { task: "T-05", text: "Tamam" })).toMatchObject({ ok: false, code: "busy" });
    expect(await w.typed()).toBe("");
    // The window asks something else by now: the answer was for the other question.
    await w.show(`\u001b[2J${permission("rm -rf build")}`);
    const [other] = about(await seen((b) => about(b, "T-05")[0]?.detail === "rm -rf build"), "T-05");
    expect(await send("task.answer", { task: "T-05", id: q!.id, choice: 0 }, strong)).toMatchObject({ ok: false, code: "gone" });
    expect(await w.typed()).toBe("");
    const show = app.runs.showWindowIn;
    // With the permission looked up, the phone is told why nothing came to the front, long before it gives up.
    let says: Allowed = "asks";
    app.runs.control = new TerminalControl(() => undefined, { look: async () => says, ask: async () => undefined, open: async () => undefined }, { answer: 100, opens: 5, look: 60_000, lookMost: 60_000 });
    app.runs.showWindowIn = () => new Promise(() => undefined);
    expect(await send("task.show", { task: "T-05" })).toEqual({ ok: false, code: "macAsks", detail: AUTOMATION_ASKS });
    says = "refused";
    expect(await send("task.show", { task: "T-05" })).toEqual({ ok: false, code: "macRefused", detail: AUTOMATION_REFUSED });
    app.runs.control.close();
    app.runs.control = null;
    app.runs.showWindowIn = show;
    // macOS asks whether the app may control Terminal, and nobody is there to say: the window hangs, and nothing else does.
    let allowed: (() => void) | undefined;
    app.runs.showWindowIn = () => new Promise((r) => (allowed = () => r("shown")));
    const hangs = await phone.client.command(mac, PROJECT, "task.show", { task: "T-05" });
    await until(() => allowed !== undefined);
    expect(await sendTwice("task.answer", { task: "T-05", id: other!.id, choice: 0 }, strong)).toEqual({ ok: true, detail: "picked in the window of claude-a" });
    expect(await w.typed()).toBe("\r");
    expect(await send("task.answer", { task: "T-05", id: other!.id, choice: 0 }, strong)).toMatchObject({ ok: false, code: "gone" });
    expect(await w.typed()).toBe("\r");

    // Stopped: this window's session ends. Then there is none to show, and nothing to stop.
    await seen((b) => can(b, "T-05").includes("task.stop"));
    expect(await sendTwice("task.stop", { task: "T-05" })).toMatchObject({ ok: true });
    await until(() => w.gone());
    expect(await send("stop.all", {})).toMatchObject({ ok: true });
    expect(await phone.client.result(hangs.jti, mac)).toBeNull();
    allowed!();
    app.runs.showWindowIn = show;
    expect(await outcome(phone, hangs.jti)).toMatchObject({ ok: true });
    expect(await send("task.show", { task: "T-05" })).toMatchObject({ ok: false, code: "gone" });
    expect(shown).toHaveLength(1);
  });

  it("task.later: held back until a time and let go, not while a chat is at work on it", { timeout: 60_000 }, async () => {
    const hold = vi.spyOn(app.runs, "holdUntil");
    const at = new Date(Date.now() + 86_400_000).toISOString();
    expect(can(await seen((b) => Boolean(b.tasks.length)), "T-08")).toEqual(["task.later"]);
    expect(await sendTwice("task.later", { task: "T-08", at, note: "Toplantıdan sonra" })).toMatchObject({ ok: true });
    expect(hold).toHaveBeenCalledTimes(1);
    expect((await seen((b) => Boolean(b.tasks.find((t) => t.id === "T-08")?.later))).tasks.find((t) => t.id === "T-08")?.later).toEqual({ at, by: "person", note: "Toplantıdan sonra" });
    // A time that has passed, or in words; and the task's own time stays.
    expect(await send("task.later", { task: "T-08", at: "2020-01-01T00:00:00Z" })).toMatchObject({ ok: false, code: "invalid" });
    expect(await send("task.later", { task: "T-08", at: "yarın" })).toMatchObject({ ok: false, code: "invalid" });
    expect(await send("task.later", { task: "T-99", at })).toMatchObject({ ok: false, code: "gone" });
    expect(await send("task.later", { task: "T-02", at })).toMatchObject({ ok: false, code: "gone" });
    expect(app.runs.heldBack(key).get("T-08")?.at).toBe(at);
    expect(await send("task.later", { task: "T-08", at: null })).toMatchObject({ ok: true });
    expect(app.runs.heldBack(key).size).toBe(0);
    await report("T-04", "codex-b", { status: "started" });
    expect(await send("task.later", { task: "T-04", at })).toMatchObject({ ok: false, code: "busy" });
    hold.mockRestore();
  });

  it("task.stop: the chat of that task and no other", { timeout: 60_000 }, async () => {
    await post(`/api/projects/${key}/runners/codex-b`, { runner: { provider: "codex", binary: FAKE, sessionId: "fake-session" } });
    await ask("T-03", "codex-a", colour);
    await ask("T-04", "codex-b", shape);
    const b = await seen((x) => about(x, "T-03").length === 1 && about(x, "T-04").length === 1);
    for (const task of ["T-03", "T-04"]) expect(await send("task.answer", { task, id: about(b, task)[0]!.id, choice: 0 })).toMatchObject({ ok: true });
    const running = () => app.runs.state(key).runs.filter((r) => r.state === "running").map((r) => r.task);
    expect(running().sort()).toEqual(["T-03", "T-04"]);
    const stop = vi.spyOn(app.runs, "stop");
    expect(await sendTwice("task.stop", { task: "T-03" })).toEqual({ ok: true, detail: "T-03 was stopped" });
    await until(() => !running().includes("T-03"));
    expect(running()).toEqual(["T-04"]);
    // Nobody works on it any more: another stop does not reach what its chat, or another one, does.
    expect(await send("task.stop", { task: "T-03" })).toMatchObject({ ok: false, code: "gone" });
    expect(await send("task.stop", {})).toMatchObject({ ok: false, code: "invalid" });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(running()).toEqual(["T-04"]);
    stop.mockRestore();
  });

  it("does none of it for a device it does not trust, or when its policy does not say so", { timeout: 60_000 }, async () => {
    // T-04 is at work, so each of these would do something.
    await ask("T-06", "codex-a", colour);
    const [q] = await questions("T-06");
    const at = new Date(Date.now() + 86_400_000).toISOString();
    const all = [["task.answer", { task: "T-06", id: q!.id, choice: 0 }], ["task.show", { task: "T-06" }], ["task.later", { task: "T-06", at }], ["task.stop", { task: "T-04" }]] as const;
    const spies = (["reply", "showWindow", "holdUntil", "stop"] as const).map((m) => vi.spyOn(app.runs, m));
    for (const [action, args] of all) expect(await send(action, args, stranger), action).toEqual({ ok: false, code: "refused", detail: "refused: unknown or untrusted key" });
    // Someone who narrowed this computer before there were such commands: they do not open by themselves.
    for (const policy of [{ allow: ["ping", "task.run", "task.reply", "run.stop"] }, { projects: [PROJECT] }]) {
      await writeFile(files.policy, JSON.stringify(policy));
      for (const [action, args] of all) expect(await send(action, args), action).toEqual({ ok: false, code: "refused", detail: `refused: ${action} is not allowed on this computer` });
      await app.cloud!.publishAll();
      const b = await seen((x) => !can(x, "T-06").includes("task.answer"));
      expect([can(b, "T-04"), can(b, "T-06")]).toEqual([[], ["task.reply"]]);
      expect(about(b, "T-06")).toEqual([q]);
    }
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    // Named in the file: taken.
    await writeFile(files.policy, JSON.stringify({ allow: ["task.answer"] }));
    expect(await send("task.answer", all[0][1])).toMatchObject({ ok: true });
    expect(await send("task.stop", { task: "T-06" })).toMatchObject({ ok: false, code: "refused" });
    await rm(files.policy);
    for (const task of ["T-04", "T-06"]) expect(await send("task.stop", { task })).toMatchObject({ ok: true });
    for (const s of spies) s.mockRestore();
  });

  it("access.set: only with a key that asks for the person, only when the policy names it, and kept among the settings the person changed", { timeout: 60_000 }, async () => {
    const access = (chat: string) => app.runs.store.chat(key, chat).access;
    // What the manager is told of the settings the person changed, and what is on the disk a moment later.
    const changes = () => (app.supervisor as unknown as { settingsChanges(key: string): Array<{ text: string }> }).settingsChanges(key).map((c) => c.text);
    const onDisk = async () => (JSON.parse(await readFile(path.join(dir, "studio", "manager", `${key}.json`), "utf8")) as { changes: Array<{ text: string }> }).changes.map((c) => c.text);
    await post(`/api/projects/${key}/runners/codex-a`, { runner: { provider: "codex", binary: FAKE, access: "edit", locks: ["access"] } });
    const settings = app.runs.store.chat(key, "codex-a");
    const known = changes();
    // What the phone is told of the chat, from the board on the hub.
    const told = async (chat: string, ok: (c: PhoneChat) => boolean) => {
      await app.cloud!.publishAll();
      return (await seen((b) => ok(b.chats!.find((c) => c.id === chat)!))).chats!.find((c) => c.id === chat);
    };
    expect(await told("codex-a", (c) => c.access === "edit")).toEqual({ id: "codex-a", name: expect.any(String), access: "edit" });
    const full = { chat: "codex-a", access: "full" };
    // Without a policy file nobody may, not with the fingerprint either.
    expect(await send("access.set", full, strong)).toEqual({ ok: false, code: "refused", detail: "refused: access.set is not allowed on this computer" });
    await writeFile(files.policy, JSON.stringify({ allow: ["access.set"] }));
    expect(await told("codex-a", (c) => Boolean(c.can))).toMatchObject({ access: "edit", can: ["access.set"] });
    expect(await send("access.set", full)).toMatchObject({ ok: false, code: "strong" });
    expect(await send("access.set", full, stranger)).toMatchObject({ ok: false, code: "refused" });
    expect(await send("access.set", { ...full, access: "admin" }, strong)).toMatchObject({ ok: false, code: "invalid" });
    expect(await send("access.set", { access: "full" }, strong)).toMatchObject({ ok: false, code: "invalid" });
    for (const chat of ["nobody", "constructor"]) expect(await send("access.set", { chat, access: "full" }, strong), chat).toMatchObject({ ok: false, code: "gone" });
    expect(app.runs.store.chat(key, "codex-a")).toEqual(settings);
    expect(changes()).toEqual(known);

    // Not above the limit of this computer, whatever the key is; and the limit is set at this computer only.
    await cloudCommand(["access", "edit", "--data-dir", path.join(dir, "studio")]);
    expect(await send("access.set", full, strong)).toMatchObject({ ok: false, code: "refused", detail: expect.stringContaining("no other device allow a chat more than edit") });
    expect(app.runs.store.chat(key, "codex-a")).toEqual(settings);
    await cloudCommand(["access", "full", "--data-dir", path.join(dir, "studio")]);

    // The lock is against the manager; this is the person. Nothing but the access changes, once.
    expect(await sendTwice("access.set", full, strong)).toEqual({ ok: true, detail: "codex-a: access edit → full" });
    expect(await told("codex-a", (c) => c.access !== "edit")).toMatchObject({ access: "full", can: ["access.set"] });
    expect(app.runs.store.chat(key, "codex-a")).toEqual({ ...settings, access: "full" });
    expect(changes()).toEqual([...known, "codex-a: access edit → full (from the phone, confirmed there)"]);
    expect(await send("access.set", full, strong)).toEqual({ ok: true, detail: "codex-a has this access already: full" });
    expect(await send("access.set", { chat: "codex-a", access: "readonly" }, strong)).toMatchObject({ ok: true });
    expect(access("codex-a")).toBe("readonly");
    expect(changes().slice(known.length)).toHaveLength(2);
    await until(async () => (await onDisk()).at(-1) === "codex-a: access full → readonly (from the phone, confirmed there)");

    // A chat that this setting does not reach: said, so that nobody takes it for held back.
    await post(`/api/projects/${key}/runners/codex-b`, { runner: { provider: "manual" } });
    expect(await send("access.set", { chat: "codex-b", access: "readonly" }, strong)).toMatchObject({ ok: false, code: "refused", detail: expect.stringContaining("not run by the app") });
    await post(`/api/projects/${key}/runners/codex-b`, { runner: { provider: "custom", command: "true" } });
    expect(await send("access.set", { chat: "codex-b", access: "readonly" }, strong)).toMatchObject({ ok: false, code: "refused", detail: expect.stringContaining("no access levels") });
    expect(await told("codex-b", (c) => c.runs === "custom")).toEqual({ id: "codex-b", name: expect.any(String), runs: "custom" });
    // At work on another computer, which has settings of its own: also when the phone's board does not say so yet.
    const context = app.manager.context.bind(app.manager);
    const there = vi.spyOn(app.manager, "context").mockImplementation((k) => {
      const c = context(k);
      const agents = c.board.agents.map((a) => (a.agent.id === "codex-a" ? { ...a, computer: "d_x", holding: ["T-90"] } : a));
      return { ...c, board: { ...c.board, agents, byId: new Map(c.board.byId).set("T-90", { runtime: { status: "in_progress", computer: "d_x" } } as never) } };
    });
    expect(await send("access.set", { chat: "codex-a", access: "full" }, strong)).toEqual({ ok: false, code: "elsewhere", detail: "codex-a runs on another computer: its access is set there" });
    there.mockRestore();
    expect(access("codex-a")).toBe("readonly");
    // What goes on now keeps the access it began with, and the answer says so.
    const busy = vi.spyOn(app.runs, "isBusy").mockReturnValue(true);
    expect((await send("access.set", { chat: "codex-a", access: "edit" }, strong)).detail).toBe("codex-a: access readonly → edit; what it does now goes on with the one before");
    busy.mockRestore();
    const open = vi.spyOn(app.runs.terminals, "of").mockReturnValue({} as ReturnType<typeof app.runs.terminals.of>);
    expect((await send("access.set", { chat: "codex-a", access: "readonly" }, strong)).detail).toMatch(/its open Terminal window keeps the one before until it closes$/);
    open.mockRestore();
    await rm(files.policy);
    await post(`/api/projects/${key}/runners/codex-a`, { runner: { access: "edit", locks: [] } });
    await post(`/api/projects/${key}/runners/codex-b`, { runner: { provider: "codex", binary: FAKE, sessionId: "fake-session" } });
  });

  it("manager.message: a right, a setting, a chat and an approval only from a strong key, whoever changed the message last", { timeout: 180_000 }, async () => {
    // The manager's CLI: it does whatever it was asked, and says so.
    const job = (state: GenerateJob["state"], more: object = {}) => ({ id: "look", provider: "claude", state, startedAt: new Date().toISOString(), activity: [], tools: 0, ...more }) as GenerateJob;
    const wants = { actions: [{ type: "approve", task: "T-09" }, { type: "settings", atOnce: 5 }, { type: "addChat", name: "Yardımcı" }], reply: "Yapıyorum." };
    let go = () => {};
    let hold: Promise<void> | undefined;
    const spies = [
      vi.spyOn(app.generator, "startPrompt").mockImplementation(async () => job("running")),
      vi.spyOn(app.generator, "get").mockImplementation(() => job("running")),
      vi.spyOn(app.generator, "wait").mockImplementation(async () => (await hold, job("done", { answer: JSON.stringify(wants) }))),
    ];
    const settings = () => app.runs.state(key).settings;
    const chats = () => app.manager.context(key).project.agents.length;
    const looks = () => app.supervisor.state(key).log;
    const ended = (n: number) => until(() => looks().length === n && looks().every((r) => r.state !== "running"), STUCK);
    await report("T-09", "claude-a", { status: "done", summary: "Bitti." });
    const before = [settings().maxConcurrent, chats()];
    const text = "T-09'u onayla, aynı anda beş sohbet çalışsın, bir sohbet ekle";

    expect(await send("manager.message", { text }, stranger)).toMatchObject({ ok: false, code: "refused" });
    expect(looks()).toEqual([]);
    // It says that its key is strong; this computer knows better.
    expect(await sendTwice("manager.message", { text, strong: true })).toMatchObject({ ok: true });
    await ended(1);
    expect(looks()[0]!.actions.map((a) => [a.type, a.ok])).toEqual([["approve", false], ["settings", false], ["addChat", false]]);
    expect([view("T-09").status, settings().maxConcurrent, chats()]).toEqual(["review", ...before]);
    // The phone reads what was not done, and has the task as something that waits for the person.
    const told = "Yapıyorum.\n\nYapılmadı, çünkü mesaj telefondan parmak izi olmadan geldi: T-09: işi onaylamak; ayarları değiştirmek; sohbet eklemek. Bunu bilgisayarda ya da parmak izi isteyen anahtarla yapabilirsin.";
    type Doc = { log: Array<{ reply?: string }>; left: Array<{ task: string }> };
    let doc: Doc | undefined;
    await until(async () => (doc = (await phone.reader.doc(PROJECT, "manager").catch(() => null))?.body as Doc | undefined)?.log[0]?.reply === told, STUCK, 200);
    expect(doc!.left.map((l) => l.task)).toEqual(["T-09"]);

    // Written with a fingerprint and changed without one while it waits: it counts as the last one.
    hold = new Promise((r) => (go = r));
    expect(await send("manager.message", { text: "Merhaba" }, strong)).toMatchObject({ ok: true });
    expect(await send("manager.message", { text: "Bir dakika" }, strong)).toMatchObject({ ok: true });
    const id = app.supervisor.state(key).queued![0]!.id;
    expect(await send("manager.edit", { id, text }, phone)).toMatchObject({ ok: true });
    wants.actions = [{ type: "settings", atOnce: 4 }];
    go();
    await ended(3);
    expect(looks().map((r) => [r.message, r.actions[0]!.ok])).toEqual([[text, false], ["Merhaba", true], [text, false]]);
    expect(settings().maxConcurrent).toBe(4);

    wants.actions = [{ type: "approve", task: "T-09" }, { type: "settings", atOnce: 5 }, { type: "addChat", name: "Yardımcı" }];
    expect(await sendTwice("manager.message", { text }, strong)).toMatchObject({ ok: true });
    await ended(4);
    expect(looks()[0]!.actions.map((a) => [a.type, a.ok])).toEqual([["approve", true], ["settings", true], ["addChat", true]]);
    expect(looks()[0]!.reply).toBe("Yapıyorum.");
    expect([view("T-09").status, settings().maxConcurrent, chats()]).toEqual(["done", 5, before[1]! + 1]);
    for (const s of spies) s.mockRestore();
  });
});

describe("an answer from the phone", () => {
  const project = (language?: "tr") =>
    ProjectFileSchema.parse({ format: "aitrack", version: 1, project: { id: "demo", name: "Demo" }, settings: { requireApproval: true, ...(language && { language }) }, agents: [{ id: "a", name: "A", tool: "codex" }, { id: "b", name: "B", tool: "codex" }], tasks: [{ id: "T1", title: "One", agent: "a", alsoAgents: ["b"] }] });
  const colour: TaskIssue = { title: "Red or orange?", kind: "needs-you", choices: [{ label: "Red", reply: "Use the dark one" }, { label: "Orange" }] };
  const shape: TaskIssue = { title: "Round or square?", kind: "needs-you" };

  /** The app after this event, with stand-ins for what it does. */
  function setup(event: Partial<TrackEvent>, more: { language?: "tr"; session?: boolean; runs?: object[]; windows?: object[]; manager?: object; others?: Array<Partial<TrackEvent>> } = {}) {
    const p = project(more.language);
    const others = (more.others ?? []).map((e, i) => {
      p.tasks.push({ ...p.tasks[0]!, id: `O${i}`, title: `Other ${i}` });
      return { id: `o${i}`, ts: "2026-01-14T09:00:00.000Z", task: `O${i}`, agent: "a", source: "runner", type: "blocked", reason: "Which?", ...structuredClone(e) } as TrackEvent;
    });
    const board = computeBoard(p, [...others, { id: "e1", ts: "2026-01-15T09:00:00.000Z", task: "T1", agent: "a", source: "runner", type: "blocked", reason: "Which?", ...structuredClone(event) } as TrackEvent]);
    const session = more.session === false ? {} : { sessionId: "s" };
    const state = { project: p, board, runners: { settings: { chats: { a: { provider: "codex", ...session }, b: { provider: "codex", ...session } } }, runs: more.runs ?? [], windows: more.windows ?? [] }, manager: { settings: more.manager ?? { enabled: false }, log: [], left: [] } } as unknown as BoardState;
    const reply = vi.fn(async (..._a: unknown[]): Promise<object> => ({ state: "running" }));
    const start = vi.fn(async (..._a: unknown[]): Promise<object> => ({ state: "running" }));
    const setIssueStates = vi.fn(async (..._a: unknown[]) => ({}));
    const addEvent = vi.fn(async (..._a: unknown[]) => ({}));
    const holdUntil = vi.fn(async (..._a: unknown[]) => ({}));
    const showWindow = vi.fn(async (..._a: unknown[]) => ({ shown: "shown" }));
    const runs = { reply, start, holdUntil, answerWindow: vi.fn(), showWindow, stop: vi.fn(), terminals: { of: (_k: string, agent: string) => more.windows?.find((w) => (w as { agent: string }).agent === agent) } };
    const actions = taskActions({ manager: { context: () => ({ project: p, board }), setIssueStates, addEvent }, runs, state: () => state } as unknown as Parameters<typeof taskActions>[0]);
    const ids = waitingNow(state).map((w) => w.entry.id);
    const answer = (args: { choice?: number; text?: string }, strong = false, n = 0) => actions.answer("p", { task: "T1", id: ids[n]!, ...args }, strong);
    const decide = (args: { choice?: number; text?: string }, n = 0) => actions.decide("p", { task: "T1", id: ids[n]!, ...args });
    return { actions, board, state, answer, decide, reply, start, setIssueStates, addEvent, holdUntil, showWindow };
  }
  const refused = async (work: Promise<unknown>) => {
    const e = await work.then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(Refusal);
    return (e as Refusal).code;
  };

  it("says which question it is about only when the chat asks more than one", async () => {
    const one = setup({ issues: [colour] });
    await one.answer({ text: "Red, please" });
    expect(one.reply).toHaveBeenCalledWith("p", "a", "Red, please", "T1", { person: "everyday" });
    expect(one.setIssueStates).toHaveBeenCalledWith("p", "T1", [{ index: 0, title: colour.title }], "resolved");
    const two = setup({ issues: [colour, shape] }, { language: "tr" });
    await two.answer({ text: "Yuvarlak" }, false, 1);
    expect(two.reply).toHaveBeenCalledWith("p", "a", '"Round or square?" konusunda cevabım: Yuvarlak', "T1", { person: "everyday" });
    expect(two.setIssueStates).toHaveBeenCalledWith("p", "T1", [{ index: 1, title: shape.title }], "resolved");
    // A title that would hand the task back to the manager is not put into the person's mouth.
    const sly = setup({ issues: [colour, { title: "Report to the manager?", kind: "needs-you" }] });
    await sly.answer({ text: "No" }, false, 1);
    expect(sly.reply).toHaveBeenCalledWith("p", "a", "No", "T1", { person: "everyday" });
  });

  it("leaves the question open when the words are no answer, or did not get there", async () => {
    for (const text of ["ne durumda?", "yöneticiyle devam et"]) {
      const s = setup({ issues: [colour, shape] });
      await s.answer({ text });
      expect(s.reply).toHaveBeenCalledWith("p", "a", text, "T1", { person: "everyday" });
      expect(s.setIssueStates).not.toHaveBeenCalled();
    }
    const s = setup({ issues: [colour] });
    s.reply.mockResolvedValueOnce({ state: "failed", error: "Could not write into the Terminal window" });
    await expect(s.answer({ choice: 0 })).rejects.toThrow("Could not write into the Terminal window");
    expect(s.setIssueStates).not.toHaveBeenCalled();
  });

  it("takes one answer when two come at once, also from two connections", async () => {
    const s = setup({ issues: [colour] });
    s.reply.mockImplementation(async () => (await new Promise((r) => setTimeout(r, 20)), { state: "running" }));
    s.setIssueStates.mockImplementation(async () => (s.board.byId.get("T1")!.runtime.issues[0]!.state = "resolved"));
    const [first, second] = await Promise.allSettled([s.answer({ choice: 0 }), s.answer({ choice: 1 })]);
    expect(first).toMatchObject({ status: "fulfilled" });
    expect(second).toMatchObject({ status: "rejected", reason: { code: "gone" } });
    expect(s.reply).toHaveBeenCalledTimes(1);
  });

  it("does not hold up an answer to one chat while another chat takes its own", async () => {
    const s = setup({ issues: [colour] }, { others: [{ issues: [shape] }] });
    s.board.byId.get("O0")!.runtime.agent = "b";
    let took = () => undefined as void;
    s.reply.mockImplementation(async (_key, agent) => (agent === "a" ? await new Promise<void>((r) => (took = r)) : undefined, { state: "running" }));
    const slow = s.answer({ choice: 0 }, false, waitingNow(s.state).findIndex((w) => w.entry.task === "T1"));
    const id = waitingNow(s.state).find((w) => w.entry.task === "O0")!.entry.id;
    expect(await s.actions.answer("p", { task: "O0", id, text: "Round" }, false)).toBe("sent to b");
    took();
    expect(await slow).toBe("sent to a");
  });

  it("gives the chat a manager's answer as the manager's, closes that question only, and says so in the history", async () => {
    const s = setup({ issues: [colour, shape] });
    await s.decide({ choice: 0 });
    // Without a person in it: the task does not become theirs.
    expect(s.reply.mock.calls).toEqual([["p", "a", 'About "Red or orange?", I choose: "Red".\nUse the dark one\nGo on with this and report again.', "T1"]]);
    expect(s.setIssueStates.mock.calls).toEqual([["p", "T1", [{ index: 0, title: colour.title }], "resolved"]]);
    expect(s.addEvent).toHaveBeenCalledWith("p", { type: "note", task: "T1", message: 'Manager: chose "Red" for "Red or orange?"' }, "manager");
    const words = setup({ issues: [colour, shape] });
    await words.decide({ text: "Round" }, 1);
    expect(words.reply.mock.calls).toEqual([["p", "a", 'About "Round or square?", my answer: Round', "T1"]]);
    expect(words.setIssueStates.mock.calls).toEqual([["p", "T1", [{ index: 1, title: shape.title }], "resolved"]]);
  });

  it("takes no manager's answer that is none, that did not get there, or to what is the person's", async () => {
    const s = setup({ issues: [shape] });
    expect(await refused(s.decide({ choice: 0 }))).toBe("invalid");
    expect(await refused(s.decide({ text: "⧉ answer 0" }))).toBe("refused");
    expect(await refused(s.actions.decide("p", { task: "T1", id: "w_other", text: "Round" }))).toBe("gone");
    expect(await refused(setup({ issues: [colour] }).decide({ choice: 7 }))).toBe("invalid");
    expect(await refused(setup({ issues: [colour] }, { runs: [{ agent: "a", task: "T1", state: "running" }] }).decide({ choice: 0 }))).toBe("busy");
    const right: TaskIssue = { title: "May I run npm ci?", kind: "needs-you", permission: { kind: "command", value: "npm ci" }, choices: [{ label: "Yes" }, { label: "No" }] };
    for (const [issues, n] of [[[right], 0], [[right, colour], 1], [[{ title: "Which account?", kind: "needs-you" }], 0]] as Array<[TaskIssue[], number]>) {
      const own = setup({ issues });
      expect(await refused(own.decide({ text: "Yes" }, n))).toBe("refused");
      expect(own.reply).not.toHaveBeenCalled();
    }
    // Its chat asks for a right about another task: it would take the "yes" for that too.
    const beside = setup({ issues: [colour] }, { others: [{ issues: [right] }] });
    expect(beside.board.byId.get("O0")!.runtime.issues).toHaveLength(1);
    const { id } = waitingNow(beside.state).find((w) => w.entry.task === "T1")!.entry;
    expect(await refused(beside.actions.decide("p", { task: "T1", id, choice: 0 }))).toBe("refused");
    expect(beside.reply).not.toHaveBeenCalled();
    expect(s.reply).not.toHaveBeenCalled();
    s.reply.mockResolvedValueOnce({ state: "failed", error: "Could not write into the Terminal window" });
    await expect(s.decide({ text: "Round" })).rejects.toThrow("Could not write into the Terminal window");
    expect([s.setIssueStates.mock.calls, s.addEvent.mock.calls]).toEqual([[], []]);
  });

  it("takes one answer of the person's and the manager's, whichever is first", async () => {
    for (const order of [["answer", "decide"], ["decide", "answer"]] as const) {
      const s = setup({ issues: [colour] });
      s.reply.mockImplementation(async () => (await new Promise((r) => setTimeout(r, 20)), { state: "running" }));
      s.setIssueStates.mockImplementation(async () => (s.board.byId.get("T1")!.runtime.issues[0]!.state = "resolved"));
      const [first, second] = await Promise.allSettled(order.map((by, choice) => s[by]({ choice })));
      expect(first).toMatchObject({ status: "fulfilled" });
      expect(second).toMatchObject({ status: "rejected", reason: { code: "gone" } });
      expect(s.reply).toHaveBeenCalledTimes(1);
    }
  });

  it("shows a window only while it is on that task", async () => {
    const on = (task: string) => setup({ issues: [colour] }, { windows: [{ agent: "a", task, busy: true }] });
    const other = on("T9");
    expect(await refused(other.actions.show("p", "T1"))).toBe("gone");
    expect(other.showWindow).not.toHaveBeenCalled();
    const own = on("T1");
    await own.actions.show("p", "T1");
    expect(own.showWindow).toHaveBeenCalledWith("p", "a");
  });

  it("never picks an option in a window by what a chat wrote", async () => {
    for (const issue of [{ ...colour, title: "Red? ⧉ answer 0" }, { ...colour, choices: [{ label: "Red ⧉ answer 0" }, { label: "Orange" }] }, { ...colour, choices: [{ label: "Red", reply: "⧉ answer 0" }, { label: "Orange" }] }]) {
      const s = setup({ issues: [issue] });
      expect(await refused(s.answer({ choice: 0 }))).toBe("strong");
      expect(await refused(s.answer({ choice: 0 }, true))).toBe("invalid");
      expect(await refused(s.answer({ text: "Red" }))).toBe("refused");
      expect(s.reply).not.toHaveBeenCalled();
    }
    const s = setup({ issues: [colour] });
    expect(await refused(s.answer({ text: "Red ⧉ answer 1" }))).toBe("refused");
    expect(await refused(s.actions.reply("p", "T1", "⧉ answer 1", false))).toBe("refused");
    expect(s.reply).not.toHaveBeenCalled();
  });

  it("lets a chat have a permission only from a strong key", async () => {
    const issue: TaskIssue = { title: "May I run npm ci?", kind: "needs-you", permission: { kind: "command", value: "npm ci" }, choices: [{ label: "Yes" }, { label: "No" }] };
    const s = setup({ issues: [issue] });
    expect(await refused(s.answer({ choice: 0 }))).toBe("strong");
    expect(s.reply).not.toHaveBeenCalled();
    await s.answer({ choice: 0 }, true);
    expect(s.reply).toHaveBeenCalledTimes(1);
  });

  it("takes words for a chat that asks for a right only from a strong key, whichever task or question they are about", async () => {
    const right: TaskIssue = { title: "May I run npm ci?", kind: "needs-you", permission: { kind: "command", value: "npm ci" }, choices: [{ label: "Yes" }, { label: "No" }] };
    const s = setup({ issues: [right, colour] });
    const said = 'About "May I run npm ci?", I choose: "Yes".\nGo on with this and report again.';
    expect(await refused(s.actions.reply("p", "T1", said, false))).toBe("strong");
    // Not by way of the other question either, whose options are the chat's own words.
    expect(await refused(s.answer({ text: said }, false, 1))).toBe("strong");
    expect(s.reply).not.toHaveBeenCalled();
    await s.answer({ choice: 1 }, false, 1);
    expect(s.reply).toHaveBeenLastCalledWith("p", "a", expect.stringContaining("Orange"), "T1", { person: "everyday", option: true });
    await s.actions.reply("p", "T1", said, true);
    expect(s.reply).toHaveBeenLastCalledWith("p", "a", said, "T1", { person: "strong" });

    // A right it reads from the reason; and refused steps, which stay refused whatever is written.
    expect(await refused(setup({ reason: "Needs you: the network is off, npm ci: getaddrinfo ENOTFOUND" }).actions.reply("p", "T1", "Yes", false))).toBe("strong");
    const steps = setup({ issues: [{ title: `${REFUSED}Bash npm test`, kind: "error" }] });
    await steps.actions.reply("p", "T1", "Go on without the tests", false);
    expect(steps.reply).toHaveBeenCalledTimes(1);
  });

  it("sees that a chat asks for a right also when its question is not in the list of what waits for the person", async () => {
    const right: TaskIssue = { title: "May I run npm ci?", kind: "needs-you", permission: { kind: "command", value: "npm ci" }, choices: [{ label: "Yes" }, { label: "No" }] };
    const window: TaskIssue = { title: `${WINDOW_ASKS}May I?`, kind: "needs-you", choices: [{ label: "Yes", reply: "⧉ answer 0" }, { label: "No", reply: "⧉ answer 1" }] };
    const authority = { manager: { enabled: true, fullAuthority: true } };
    const open = Array.from({ length: PHONE_LIMITS.waiting }, () => ({ issues: [colour] }));
    const cases: Array<[string, ReturnType<typeof setup>]> = [
      ["the manager may give it", setup({ issues: [right] }, authority)],
      ["the manager may give it, and it is why the chat stopped", setup({ reason: "Needs you: the network is off, npm ci: getaddrinfo ENOTFOUND" }, authority)],
      ["a text that would pick an option in a window", setup({ issues: [window] }, authority)],
      ["about another of its tasks, which the manager may answer", setup({ issues: [colour] }, { ...authority, others: [{ issues: [right] }] })],
      ["more questions are open than the phone's list holds", setup({ issues: [right] }, { others: open })],
      ["it waits for another task as well", setup({ issues: [right], waitingFor: ["O0"] }, { others: [{ issues: [colour] }] })],
    ];
    for (const [what, s] of cases) {
      expect(await refused(s.actions.reply("p", "T1", "Yes, go on", false)), what).toBe("strong");
      expect(s.reply).not.toHaveBeenCalled();
      await s.actions.reply("p", "T1", "Yes, go on", true);
      expect(s.reply, what).toHaveBeenCalledTimes(1);
    }
    // What asks for none, was answered, is over or another chat's holds nobody up.
    const free: Array<[string, ReturnType<typeof setup>]> = [
      ["a decision", setup({ issues: [colour] }, authority)],
      ["given already", setup({ issues: [{ ...right, state: "resolved" }, colour] }, authority)],
      ["a finished task", setup({ issues: [colour] }, { ...authority, others: [{ type: "approved", issues: [right] }] })],
      ["another chat", setup({ issues: [colour] }, { ...authority, others: [{ agent: "b", issues: [right] }] })],
      ["refused steps", setup({ issues: [{ title: `${REFUSED}Bash npm test`, kind: "error" }] }, authority)],
    ];
    for (const [what, s] of free) {
      await s.actions.reply("p", "T1", "Go on", false);
      expect(s.reply, what).toHaveBeenCalledTimes(1);
    }
  });

  it("starts a failed task again with the words when there is no conversation to go on with", async () => {
    const failed = { type: "failed" as const, reason: "The tests are red" };
    const s = setup(failed, { session: false });
    await s.answer({ text: "Use the old library" });
    expect(s.start).toHaveBeenCalledWith("p", "T1", undefined, { extra: "Use the old library", person: "everyday" });
    expect(s.reply).not.toHaveBeenCalled();
    const kept = setup(failed);
    await kept.answer({ text: "Use the old library" });
    expect(kept.reply).toHaveBeenCalledTimes(1);
    expect(kept.start).not.toHaveBeenCalled();
  });

  it("says busy while the chat works, or while its window asks something", async () => {
    for (const more of [{ runs: [{ agent: "a", task: "T9", state: "running" }] }, { windows: [{ agent: "a", task: "T1", busy: false, question: "?" }] }]) {
      const s = setup({ issues: [colour] }, more);
      expect(await refused(s.answer({ choice: 0 }))).toBe("busy");
      expect(await refused(s.actions.reply("p", "T1", "Red", false))).toBe("busy");
      expect(s.reply).not.toHaveBeenCalled();
    }
  });

  it("gives the app's own refusal of a time its code", async () => {
    const s = setup({ issues: [colour] });
    for (const [status, code] of [[400, "invalid"], [404, "gone"], [409, "busy"]] as const) {
      s.holdUntil.mockRejectedValueOnce(new HttpError(status, "no"));
      expect(await refused(s.actions.later("p", { task: "T1", at: "2027-01-01T00:00:00Z" }, false))).toBe(code);
    }
    expect(await refused(s.actions.later("p", { task: "T2", at: null }, false))).toBe("gone");
  });
});
