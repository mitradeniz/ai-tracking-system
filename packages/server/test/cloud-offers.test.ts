import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommandOutcome } from "../src/cloud/node.ts";
import { Offers, type Line, type Shop, type Wish } from "../src/cloud/offers.ts";
import { until } from "./hub.ts";

// Sending tasks to other computers, with a pretend project and pretend computers: what is asked of whom, and when.
describe("tasks for other computers", () => {
  const K = "page";
  const P = "page-hub";
  let dir: string;
  let file: string;
  /** What a computer answers: "lost" is no answer, which nobody waits for longer than a moment here. */
  let says: Record<string, (action: string, task?: string) => CommandOutcome | null | "never">;
  let asked: string[];
  let wishes: Wish[];
  let began: Set<string>;
  let events: Set<string>;
  let gone: Set<string>;
  let answers: Map<string, CommandOutcome>;
  let life: number;
  let logs: string[];
  /** How often a task was let go that had been sent. */
  let back: number;
  let state: { ready: boolean; connected: boolean };
  /** The clock by which a no holds, in milliseconds: it moves only when a test moves it, however slow the computer is. */
  let clock: number;
  const ok = (detail = "pong"): CommandOutcome => ({ ok: true, detail });
  const yes = (event = "e-1") => ok(JSON.stringify({ event }));
  const no = (why: string, until?: string): CommandOutcome => ({ ok: false, code: "busy", detail: JSON.stringify({ why, until }) });
  /** Is there, and answers so for a task. */
  const takes = (answer: CommandOutcome | null | "never") => (action: string) => (action === "ping" ? ok() : answer);

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-offers-"));
    file = path.join(dir, "sent.json");
    [says, asked, wishes, began, events, gone, answers, life, logs] = [{}, [], [{ task: "T-1", chat: "a" }], new Set(), new Set(), new Set(), new Map(), 60_000, []];
    state = { ready: true, connected: true };
    clock = 1_000;
    back = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  const make = async (times: Partial<Offers["times"]> = {}) => {
    const shop: Shop = {
      wanted: () => wishes.filter((w) => !began.has(w.task)),
      free: (_k, task) => !began.has(task),
      settled: (_k, task, event) => began.has(task) || (event !== undefined && events.has(event)),
      began: async () => undefined,
      // By then it is with nobody any more, so a chat here can have it.
      back: (_k) => void (back += 1),
      lastAt: () => "mini",
    };
    let n = 0;
    const line: Line = {
      ready: () => state.ready,
      connected: () => state.connected,
      computers: () => Object.keys(says).filter((kid) => !gone.has(kid)),
      gone: (kid) => gone.has(kid),
      off: () => false,
      ask: async (to, _p, action, args, _life, before) => {
        const jti = `j-${(n += 1)}`;
        await before?.(jti, Date.now() + life);
        asked.push(action === "ping" ? `${to} ping` : `${to} ${args!.task}`);
        const r = says[to]!(action, args?.task);
        return r === "never" ? new Promise<null>(() => undefined) : r;
      },
      answer: async (_to, jti) => answers.get(jti) ?? null,
    };
    const offers = await new Offers(file, shop, line, (m) => void logs.push(m)).load();
    // Whether it is there is asked each time, and one that is silent is not waited for long. The other times are the app's own.
    Object.assign(offers.times, { pong: 100, there: 0, ...times });
    return offers;
  };
  const tasks = () => asked.filter((a) => !a.endsWith("ping"));
  const saved = async () => JSON.parse(await readFile(file, "utf8")) as Record<string, Record<string, { to: string; jti: string; event?: string }>>;

  it("asks where the chat worked last first, and the next one after a no; one yes is enough", async () => {
    says = { studio: takes(yes()), mini: takes(no("busy")), other: takes(yes()) };
    const o = await make();
    await o.look(K, P);
    expect(asked).toEqual(["mini ping", "mini T-1", "studio ping", "studio T-1"]);
    expect(o.to(P, "T-1")).toBe("studio");
    // After the no a chat here could have had it; after the yes it is with the other computer.
    expect(back).toBe(1);
    expect(o.waits(K, P)).toEqual({ "T-1": [{ computer: "studio", why: "sent" }] });
    expect((await saved())[P]!["T-1"]).toMatchObject({ to: "studio", event: "e-1" });
    // Its news is here: nothing is kept of it.
    events.add("e-1");
    wishes = [];
    await o.look(K, P);
    expect(o.any).toBe(false);
    expect(await saved()).toEqual({});
  });

  it("a computer that does not answer is not given a task; one that is asked while the task began here neither", async () => {
    says = { mini: () => "never" };
    const o = await make();
    await o.look(K, P);
    expect(asked).toEqual(["mini ping"]);
    expect(o.waits(K, P)).toEqual({ "T-1": [{ computer: "mini", why: "off" }] });
    expect(o.any).toBe(false);
    // While it was asked whether it is there, a chat here began it.
    says = { mini: (action) => (action === "ping" ? (began.add("T-1"), ok()) : yes()) };
    clock += o.times.again;
    await o.look(K, P);
    expect(asked).toEqual(["mini ping", "mini ping"]);
    // Or this computer stopped managing the project.
    began.clear();
    says = { mini: (action) => (action === "ping" ? ((state.ready = false), ok()) : yes()) };
    clock += o.times.again;
    await o.look(K, P);
    expect(asked).toEqual(["mini ping", "mini ping", "mini ping"]);
  });

  it("an answer that does not come frees nothing: only the same computer is asked again, once it can no longer take the first command", async () => {
    says = { mini: takes(null), studio: takes(yes()) };
    const o = await make();
    await o.look(K, P);
    for (let i = 0; i < 3; i++) await o.look(K, P);
    expect(tasks()).toEqual(["mini T-1"]);
    expect(o.waits(K, P)).toEqual({ "T-1": [{ computer: "mini", why: "asked" }] });
    expect(await o.send(K, P, "T-1")).toMatchObject({ waits: [] });
    expect(tasks()).toEqual(["mini T-1"]);
    // The app starts again: it still knows.
    o.stop();
    life = 10;
    const again = await make();
    expect(again.to(P, "T-1")).toBe("mini");
    await again.look(K, P);
    expect(tasks()).toEqual(["mini T-1"]);
    // Time passes: the first command can no longer be taken.
    (again as unknown as { sent: Record<string, Record<string, { until: number }>> }).sent[P]!["T-1"]!.until = Date.now() - 1;
    says.mini = takes(yes("e-2"));
    await again.look(K, P);
    expect(tasks()).toEqual(["mini T-1", "mini T-1"]);
    expect((await saved())[P]!["T-1"]).toMatchObject({ to: "mini", event: "e-2" });
  });

  it("an answer that came while the app was closed counts when it starts", async () => {
    says = { mini: takes(null) };
    const o = await make();
    await o.look(K, P);
    o.stop();
    const { jti } = (await saved())[P]!["T-1"]!;
    answers.set(jti, no("access"));
    const again = await make();
    await again.look(K, P);
    expect(again.any).toBe(false);
    expect(again.waits(K, P)).toEqual({ "T-1": [{ computer: "mini", why: "access" }] });
    expect(tasks()).toEqual(["mini T-1"]);
  });

  it("a late answer still counts", async () => {
    let answer: ((o: CommandOutcome) => void) | undefined;
    says = { mini: takes(null), studio: takes(null) };
    const o = await make({ answer: 20 });
    const { line } = o as unknown as { line: Line };
    const ask = line.ask.bind(line);
    line.ask = async (...a) => (a[2] === "ping" ? ask(...a) : (await ask(...a), new Promise<CommandOutcome>((r) => (answer = r))));
    await o.look(K, P);
    expect(o.waits(K, P)).toEqual({ "T-1": [{ computer: "mini", why: "asked" }] });
    await until(() => answer !== undefined);
    answer!(no("full"));
    await until(() => !o.any);
    expect(o.waits(K, P)).toEqual({ "T-1": [{ computer: "mini", why: "full" }] });
  });

  it("nothing went out: the task is free at once, and why is said once", async () => {
    says = { mini: takes(yes()) };
    const o = await make();
    const { line } = o as unknown as { line: Line };
    const ask = line.ask.bind(line);
    line.ask = async (...a) => {
      if (a[2] !== "ping") throw new Error("the message could not be made");
      return ask(...a);
    };
    await o.look(K, P);
    await o.look(K, P);
    expect([o.any, back]).toEqual([false, 2]);
    expect(logs).toEqual(["cloud: a task could not be sent to another computer: the message could not be made"]);
  });

  it("asked once more and nothing went out: it may have begun by the first command, so nobody else gets it", async () => {
    says = { mini: takes(null), studio: takes(yes()) };
    const o = await make();
    await o.look(K, P);
    const { line, sent } = o as unknown as { line: Line; sent: Record<string, Record<string, { until: number }>> };
    sent[P]!["T-1"]!.until = 0;
    const ask = line.ask.bind(line);
    line.ask = async (...a) => {
      if (a[2] !== "ping") throw new Error("the disk is full");
      return ask(...a);
    };
    await o.look(K, P);
    await o.look(K, P);
    expect(o.to(P, "T-1")).toBe("mini");
    expect(tasks()).toEqual(["mini T-1"]);
    line.ask = ask;
    says.mini = takes(yes());
    await o.look(K, P);
    expect(tasks()).toEqual(["mini T-1", "mini T-1"]);
  });

  it("a computer that keeps saying no is asked less and less often; its news, or the person, ask at once", async () => {
    says = { mini: takes(no("limit", "2030-01-01T10:00:00.000Z")) };
    const o = await make();
    // Twenty minutes, looked at every ten seconds.
    const at: number[] = [];
    for (let s = 0; s <= 1_200; s += 10) {
      clock = 1_000 + s * 1_000;
      const n = tasks().length;
      await o.look(K, P);
      if (tasks().length > n) at.push(s);
    }
    // After one minute, two, four, and then every five.
    expect(at).toEqual([0, 60, 180, 420, 720, 1_020]);
    expect(o.waits(K, P)).toEqual({ "T-1": [{ computer: "mini", why: "limit", until: "2030-01-01T10:00:00.000Z" }] });
    const before = tasks().length;
    o.news("mini");
    await o.look(K, P);
    expect(tasks().length).toBe(before + 1);
    expect(await o.send(K, P, "T-1", "a")).toEqual({ waits: [{ computer: "mini", why: "limit", until: "2030-01-01T10:00:00.000Z" }] });
    expect(tasks().length).toBe(before + 2);
  });

  it("a chat gets one task at a time; one that goes on goes only to the computer that has it", async () => {
    says = { mini: takes(null), studio: takes(yes()) };
    wishes = [{ task: "T-9", chat: "b", at: "studio" }, { task: "T-1", chat: "a" }, { task: "T-2", chat: "a" }];
    const o = await make();
    await o.look(K, P);
    await o.look(K, P);
    expect(tasks()).toEqual(["studio T-9", "mini T-1"]);
    gone.add("studio");
    wishes = [{ task: "T-8", chat: "c", at: "studio" }];
    await o.look(K, P);
    expect(tasks()).toEqual(["studio T-9", "mini T-1"]);
  });

  it("a no about one task is not one about the chat's next, unless it is about the chat", async () => {
    wishes = [{ task: "T-1", chat: "a", main: true }, { task: "T-2", chat: "a" }];
    says = { mini: (action, task) => (action === "ping" ? ok() : task === "T-1" ? no("main") : yes()) };
    await (await make()).look(K, P);
    expect(tasks()).toEqual(["mini T-1", "mini T-2"]);
    asked = [];
    await rm(file);
    says = { mini: takes(no("busy")) };
    await (await make()).look(K, P);
    expect(tasks()).toEqual(["mini T-1"]);
  });

  it("a computer that is not trusted any more is forgotten when it can take nothing more; the person takes a task back at once", async () => {
    says = { mini: takes(null) };
    const o = await make();
    await o.look(K, P);
    gone.add("mini");
    await o.look(K, P);
    expect(o.to(P, "T-1")).toBe("mini");
    (o as unknown as { sent: Record<string, Record<string, { until: number }>> }).sent[P]!["T-1"]!.until = 0;
    await o.look(K, P);
    expect(o.any).toBe(false);
    gone.clear();
    o.news("mini");
    await o.look(K, P);
    expect(o.to(P, "T-1")).toBe("mini");
    await o.takeBack(K, P, "T-1");
    expect(o.any).toBe(false);
    expect(await saved()).toEqual({});
  });

  it("while the computers work together, a task goes to the one it is for, and a chat gets one on each", async () => {
    says = { studio: takes(yes()), mini: takes(yes("e-2")), other: takes(yes()) };
    wishes = [{ task: "T-1", chat: "a", to: "studio", why: "freest" }, { task: "T-2", chat: "a", to: "mini", why: "only" }, { task: "T-3", chat: "a", to: "mini", why: "only" }];
    const o = await make();
    await o.look(K, P);
    expect(tasks()).toEqual(["studio T-1", "mini T-2"]);
    expect(o.under(P)).toEqual([{ task: "T-1", computer: "studio" }, { task: "T-2", computer: "mini" }]);
    expect([o.may(P, { task: "T-9", chat: "a" }, "mini"), o.may(P, { task: "T-9", chat: "b" }, "mini"), o.may(P, { task: "T-9", chat: "a" }, "other")]).toEqual([false, true, true]);
    // Why it is there is still known after a restart.
    expect((await saved())[P]!["T-1"]).toMatchObject({ why: "freest" });
  });

  it("a computer at its limit is not asked for anything for a while; one task in the way says nothing of the chat's next", async () => {
    says = { mini: (action, task) => (action === "ping" ? ok() : no(task === "T-1" ? "paths" : "load")) };
    wishes = [{ task: "T-1", chat: "a", to: "mini" }];
    const o = await make();
    await o.look(K, P);
    expect([o.may(P, { task: "T-1", chat: "a" }, "mini"), o.may(P, { task: "T-2", chat: "a" }, "mini")]).toEqual([false, true]);
    wishes = [{ task: "T-2", chat: "a", to: "mini" }];
    await o.look(K, P);
    expect(o.waits(K, P)).toEqual({ "T-2": [{ computer: "mini", why: "load" }] });
    expect(o.may(P, { task: "T-3", chat: "b" }, "mini")).toBe(false);
    clock += 60_001;
    expect(o.may(P, { task: "T-3", chat: "b" }, "mini")).toBe(true);
  });

  it("answers it does not know, an older version, and a list that cannot be read", async () => {
    const cases: Array<[CommandOutcome, string]> = [
      [{ ok: false, code: "invalid", detail: "unknown action" }, "old"],
      [{ ok: false, code: "refused", detail: "not allowed" }, "refused"],
      [{ ok: false, code: "elsewhere", detail: "…" }, "apart"],
      [{ ok: false, code: "busy", detail: "{" }, "refused"],
      [no("because"), "refused"],
    ];
    for (const [answer, why] of cases) {
      says = { mini: takes(answer) };
      const o = await make();
      await o.look(K, P);
      expect(o.waits(K, P), answer.detail).toEqual({ "T-1": [{ computer: "mini", why }] });
      expect(o.any).toBe(false);
    }
    state.connected = false;
    expect((await make()).waits(K, P)).toEqual({ "T-1": [{ why: "hub" }] });
    says = {};
    expect((await make()).waits(K, P)).toEqual({});
    for (const [text, said] of [["{", 1], ["null", 1], ["{}", 0]] as const) {
      logs = [];
      await writeFile(file, text);
      expect((await make()).any).toBe(false);
      expect(logs).toHaveLength(said);
    }
  });
});
