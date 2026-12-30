import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PlanJson } from "@aitrack/core";
import { Plans, type PlanHub, type Revision } from "../src/cloud/plans.ts";

type Task = { id: string; title: string; agent: string; dependsOn?: string[]; acceptance?: string };
const plan = (): PlanJson & { tasks: Task[]; settings: Record<string, unknown> } => ({
  format: "aitrack",
  version: 1,
  project: { id: "demo", name: "Demo" },
  settings: { language: "en" },
  agents: [{ id: "a", name: "A" }],
  prompts: {},
  tasks: [{ id: "T-01", title: "One", agent: "a" }, { id: "T-02", title: "Two", agent: "a", dependsOn: ["T-01"] }, { id: "T-03", title: "Three", agent: "a" }],
});

let dir: string;
let revs: Array<{ rev: number; by: string; n: string; seq: number; body: unknown }>;
let n = 0;
/** All computers there are: each trusts the others that it did not take out. */
let all: string[];
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aitrack-plans-"));
  revs = [];
  all = [];
});
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

/** A computer with its own file and state; all are at the same hub, which keeps every revision. */
async function computer(name: string, start = plan()) {
  all.push(name);
  const file = path.join(dir, `${name}.aitrack`);
  await writeFile(file, JSON.stringify(start, null, 2) + "\n");
  const c = {
    name,
    file,
    gone: new Set<string>(),
    closed: new Set<string>(),
    busy: new Set<string>(),
    told: [] as string[],
    /** Called before the hub does something: the place for what goes wrong. */
    before: (_what: "read" | "put"): void | Promise<void> => undefined,
    /** Called after the hub took it, before the answer. */
    after: (): void => undefined,
    /** Called when the hub's answer to a look is made, before it is here. */
    late: async (): Promise<void> => undefined,
    /** Called between the reading of the file and its writing. */
    between: async (): Promise<void> => undefined,
    /** The app ends before it writes the file, or right after that. */
    ends: undefined as "before" | "after" | undefined,
    puts: 0,
    plans: undefined as unknown as Plans,
    read: async () => JSON.parse(await readFile(file, "utf8")) as ReturnType<typeof plan>,
    /** What the person, a chat or an editor does. */
    edit: async (change: (p: ReturnType<typeof plan>) => void) => {
      const p = await c.read();
      change(p);
      await writeFile(file, JSON.stringify(p, null, 2) + "\n");
    },
    task: async (id: string) => (await c.read()).tasks.find((t) => t.id === id),
    start: async () => {
      c.plans?.stop();
      const hub: PlanHub = {
        me: name,
        read: async (_p, rev) => {
          await c.before("read");
          const r = rev === undefined ? revs.at(-1) : revs.find((x) => x.rev === rev);
          if (!r) return rev === undefined ? ({ rev: 0, got: null } as Revision) : null;
          const to = (r.body as { to?: string[] } | null)?.to ?? all;
          const opens = r.by === name || (to.includes(name) && !c.gone.has(r.by) && !c.closed.has(r.by));
          const answer = { rev: r.rev, by: r.by, n: r.n, got: opens ? { at: 0, seq: r.seq, body: structuredClone(r.body) } : null };
          await c.late();
          return answer;
        },
        seal: async (_p, seq, body) => ({ v: 1, kid: name, key: "k", n: `n${(n += 1)}`, c: JSON.stringify({ seq, body }), sig: "" }),
        put: async (_p, base, s) => {
          await c.before("put");
          if ((revs.at(-1)?.rev ?? 0) !== base) return null;
          c.puts += 1;
          revs.push({ rev: base + 1, by: s.kid, n: s.n, ...(JSON.parse(s.c) as { seq: number; body: unknown }) });
          c.after();
          return base + 1;
        },
        computers: () => all.filter((kid) => kid !== name && !c.gone.has(kid)),
        takenOut: (kid) => c.gone.has(kid),
      };
      c.plans = await new Plans(path.join(dir, name), {
        read: () => readFile(file, "utf8"),
        edit: async (_k, work) => {
          const next = await work(await readFile(file, "utf8"));
          await c.between();
          if (next !== undefined && c.ends !== "before") await writeFile(file, next);
          if (c.ends) throw new Error("the app ended");
        },
        busy: () => c.busy,
      }, (m) => void c.told.push(m)).load();
      c.plans.connect(hub);
    },
    /** It hears that there is something new, and brings both together. */
    sync: async () => {
      c.plans.stale("demo");
      await c.plans.sync("key", "demo");
    },
    asks: async () => (await c.plans.questions("key", "demo")).map((q) => [q.why, [q.at.id, q.at.field].filter(Boolean).join("/"), q.by]),
    why: () => c.plans.state("key", "demo")?.trouble?.why,
  };
  await c.start();
  return c;
}
/** Some that have the same plan, and it is on the hub. */
async function three() {
  const [a, b, c] = [await computer("d_a"), await computer("d_b"), await computer("d_c")];
  for (const x of [a, b, c]) await x.sync();
  return { a, b, c };
}
async function two() {
  const [a, b] = [await computer("d_a"), await computer("d_b")];
  for (const x of [a, b]) await x.sync();
  return { a, b };
}

describe("one plan on two computers", () => {
  it("writes it once, and nothing more while nothing changes", async () => {
    const { a, b } = await two();
    expect([revs.length, a.puts, b.puts]).toEqual([1, 1, 0]);
    for (const c of [a, b, a]) await c.sync();
    // Also not after a restart, or for what belongs to one computer only.
    await b.start();
    await b.edit((p) => void Object.assign(p.settings, { repoPath: "/here/only" }));
    await b.sync();
    expect([revs.length, JSON.stringify(revs).includes("here")]).toEqual([1, false]);
  });

  it("puts a change on top of one that came first, and keeps both", async () => {
    const { a, b } = await two();
    await b.edit((p) => void Object.assign(p.settings, { repoPath: "/theirs" }));
    await a.edit((p) => void (p.tasks[0]!.title = "First"));
    await b.edit((p) => void p.tasks.push({ id: "T-04", title: "Four", agent: "a" }));
    await a.sync();
    // It has not heard of that one: the hub says that another came first.
    await b.plans.sync("key", "demo");
    expect(revs.map((r) => [r.rev, r.by])).toEqual([[1, "d_a"], [2, "d_a"], [3, "d_b"]]);
    await a.sync();
    const [pa, pb] = [await a.read(), await b.read()];
    expect(pa.tasks.map((t) => t.title)).toEqual(["First", "Two", "Three", "Four"]);
    expect(pb).toEqual({ ...pa, settings: { language: "en", repoPath: "/theirs" } });
    expect([await a.asks(), await b.asks(), revs.length]).toEqual([[], [], 3]);
  });

  it("shows the person both versions of what both changed, and does what they say", async () => {
    const { a, b } = await two();
    await a.edit((p) => void (p.tasks[0]!.title = "By A"));
    await b.edit((p) => void ((p.tasks[0]!.title = "By B"), (p.tasks[1]!.title = "Second")));
    await a.sync();
    await b.sync();
    const [q] = await b.plans.questions("key", "demo");
    expect(q).toMatchObject({ why: "both", at: { part: "tasks", id: "T-01", field: "title" }, was: "One", now: "By B", there: "By A", by: "d_a", choices: ["mine", "theirs"] });
    expect([(await b.task("T-01"))!.title, (await b.task("T-02"))!.title, b.plans.state("key", "demo")]).toEqual(["By A", "Second", { questions: 1 }]);
    // It is there after a restart, and nothing of it was sent.
    await b.start();
    expect([await b.asks(), JSON.stringify(revs).includes("By B")]).toEqual([[["both", "T-01/title", "d_a"]], false]);
    await b.plans.decide("key", "demo", q!.id, "mine");
    await b.sync();
    await a.sync();
    expect([(await a.task("T-01"))!.title, await b.asks(), await a.asks(), b.plans.state("key", "demo")]).toEqual(["By B", [], [], undefined]);
    await expect(b.plans.decide("key", "demo", q!.id, "mine")).rejects.toThrow("decided already");
    // The other's stays: nothing is written.
    await a.edit((p) => void (p.tasks[2]!.title = "3a"));
    await b.edit((p) => void (p.tasks[2]!.title = "3b"));
    await a.sync();
    await b.sync();
    const before = revs.length;
    await expect(b.plans.decide("key", "demo", (await b.plans.questions("key", "demo"))[0]!.id, "both")).rejects.toThrow("cannot be chosen");
    await b.plans.decide("key", "demo", (await b.plans.questions("key", "demo"))[0]!.id, "theirs");
    await b.sync();
    expect([await b.asks(), (await b.task("T-03"))!.title, revs.length]).toEqual([[], "3a", before]);
  });

  it("asks about two new tasks with one id, and what waits for one of them comes along", async () => {
    const { a, b } = await two();
    await a.edit((p) => void p.tasks.push({ id: "T-04", title: "By A", agent: "a" }));
    await b.edit((p) => void p.tasks.push({ id: "T-04", title: "By B", agent: "a" }, { id: "T-05", title: "After", agent: "a", dependsOn: ["T-04"] }));
    await a.sync();
    await b.sync();
    const [same, waits] = await b.plans.questions("key", "demo");
    expect([same!.choices, waits!.choices, waits!.why]).toEqual([["both", "mine", "theirs"], [], "with"]);
    await expect(b.plans.decide("key", "demo", waits!.id, "mine")).rejects.toThrow("cannot be chosen");
    await b.plans.decide("key", "demo", same!.id, "both");
    await b.sync();
    await a.sync();
    expect((await a.read()).tasks.slice(3).map((t) => [t.id, t.title, t.dependsOn])).toEqual([["T-06", "By B", undefined], ["T-05", "After", ["T-06"]], ["T-04", "By A", undefined]]);
    // Left out: only the person can say what becomes of the one that waited for it.
    await a.edit((p) => void p.tasks.push({ id: "T-07", title: "By A", agent: "a" }));
    await b.edit((p) => void p.tasks.push({ id: "T-07", title: "By B", agent: "a" }, { id: "T-08", title: "After 7", agent: "a", dependsOn: ["T-07"] }));
    await a.sync();
    await b.sync();
    await b.plans.decide("key", "demo", (await b.plans.questions("key", "demo"))[0]!.id, "theirs");
    await a.edit((p) => void (p.tasks[0]!.title = "One more"));
    await a.sync();
    await b.sync();
    expect([await b.asks(), await b.task("T-08")]).toEqual([[["left", "T-08", "d_a"]], undefined]);
  });

  it("asks again about what the person changed once more, and drops a question that the other side settled", async () => {
    const { a, b } = await two();
    await a.edit((p) => void (p.tasks[0]!.title = "By A"));
    await b.edit((p) => void (p.tasks[0]!.title = "By B"));
    await a.sync();
    await b.sync();
    await b.edit((p) => void (p.tasks[0]!.title = "By B, later"));
    await a.edit((p) => void (p.tasks[2]!.title = "Else"));
    await a.sync();
    await b.sync();
    expect([(await b.task("T-01"))!.title, await b.asks()]).toEqual(["By B, later", [["both", "T-01/title", "d_a"]]]);
    await a.sync();
    await a.edit((p) => void (p.tasks[0]!.title = "By B"));
    await a.sync();
    await b.sync();
    expect([(await b.task("T-01"))!.title, await b.asks()]).toEqual(["By B", []]);
  });

  it("keeps showing what was written here when the task it is about is removed there", async () => {
    const { a, b } = await two();
    await a.edit((p) => void (p.tasks[2]!.title = "By A"));
    await b.edit((p) => void (p.tasks[2]!.title = "By B"));
    for (const c of [a, b]) await c.sync();
    await a.edit((p) => void p.tasks.pop());
    for (const c of [a, b]) await c.sync();
    const [q] = await b.plans.questions("key", "demo");
    expect(q).toMatchObject({ why: "gone", at: { id: "T-03", field: "title" }, now: "By B", choices: ["theirs"] });
    await expect(b.plans.decide("key", "demo", q!.id, "mine")).rejects.toThrow("cannot be chosen");
    await b.plans.decide("key", "demo", q!.id, "theirs");
    expect([await b.asks(), (await b.read()).tasks.length]).toEqual([[], 2]);
  });

  it("keeps a task that is with a chat here, and gives it back to the other computer", async () => {
    const { a, b } = await two();
    b.busy.add("T-03");
    await a.edit((p) => void p.tasks.pop());
    await a.sync();
    await b.sync();
    await a.sync();
    expect([(await b.task("T-03"))?.title, (await a.task("T-03"))?.title, await b.asks()]).toEqual(["Three", "Three", []]);
  });
});

describe("when something goes wrong on the way", () => {
  it("goes on where it was when the app ends at any moment", async () => {
    const { a, b } = await two();
    await a.edit((p) => void ((p.tasks[0]!.title = "By A"), (p.tasks[2]!.title = "Else")));
    await b.edit((p) => void ((p.tasks[0]!.title = "By B"), (p.tasks[1]!.title = "Second")));
    await a.sync();
    const settled = async () => [(await b.task("T-01"))!.title, (await b.task("T-02"))!.title, (await b.task("T-03"))!.title, await b.asks()];
    for (const [ends, title] of [["before", "By B"], ["after", "By A"]] as const) {
      b.ends = ends;
      await expect(b.sync()).rejects.toThrow("the app ended");
      b.ends = undefined;
      await b.start();
      expect((await b.task("T-01"))!.title).toBe(title);
      if (ends === "after") expect(b.plans.state("key", "demo")).toEqual({ questions: 1 });
    }
    await b.sync();
    expect(await settled()).toEqual(["By A", "Second", "Else", [["both", "T-01/title", "d_a"]]]);
    // The same, and the file was changed before the app started again.
    await a.sync();
    await a.edit((p) => void (p.tasks[1]!.title = "By A too"));
    await b.edit((p) => void (p.tasks[1]!.title = "By B too"));
    await a.sync();
    b.ends = "after";
    await expect(b.sync()).rejects.toThrow("the app ended");
    b.ends = undefined;
    await b.edit((p) => void (p.tasks[2]!.title = "Later"));
    await b.start();
    await b.sync();
    expect((await settled()).slice(0, 3)).toEqual(["By A", "By A too", "Later"]);
    expect((await b.asks()).map(([, at]) => at)).toEqual(["T-01/title", "T-02/title"]);
    await b.edit((p) => void ((p.tasks[1]!.title = "Second"), (p.tasks[2]!.title = "Else")));
    await b.sync();
    await a.sync();
    expect([(await a.task("T-01"))!.title, (await a.task("T-02"))!.title]).toEqual(["By A", "Second"]);
  });

  it("knows its own again when the hub's answer did not come", async () => {
    const { a, b } = await two();
    await a.edit((p) => void (p.tasks[0]!.title = "By A"));
    a.after = () => {
      throw new Error("the connection ended");
    };
    await expect(a.sync()).rejects.toThrow("ended");
    a.after = () => undefined;
    await a.start();
    await a.sync();
    expect(revs.length).toBe(2);
    await a.edit((p) => void (p.tasks[1]!.title = "Second"));
    await a.sync();
    expect([revs.length, await a.asks()]).toEqual([3, []]);
    // Another one wrote on top of it before this one heard that it is there.
    await a.edit((p) => void (p.tasks[0]!.title = "Again by A"));
    a.after = () => {
      throw new Error("the connection ended");
    };
    await expect(a.sync()).rejects.toThrow("ended");
    a.after = () => undefined;
    await b.sync();
    await b.edit((p) => void (p.tasks[0]!.title = "By B"));
    await b.sync();
    await a.sync();
    expect([(await a.task("T-01"))!.title, await a.asks()]).toEqual(["By B", []]);
  });

  it("sends a change that was made while the hub was away", async () => {
    const { a, b } = await two();
    b.before = () => {
      throw new Error("no hub");
    };
    await b.edit((p) => void p.tasks.push({ id: "T-09", title: "Nine", agent: "a" }));
    await expect(b.sync()).rejects.toThrow("no hub");
    await a.edit((p) => void (p.tasks[0]!.title = "First"));
    await a.sync();
    b.before = () => undefined;
    await b.start();
    await b.sync();
    await a.sync();
    expect([await a.read(), (await a.read()).tasks.map((t) => t.title)]).toEqual([await b.read(), ["First", "Two", "Three", "Nine"]]);
  });

  it("neither sends nor takes a plan with errors, and says why", async () => {
    const { a, b } = await two();
    await b.edit((p) => void (p.tasks[1]!.dependsOn = ["T-99"]));
    await a.edit((p) => void (p.tasks[0]!.title = "First"));
    await a.sync();
    await b.sync();
    expect([revs.length, (await b.task("T-01"))!.title, b.why()]).toEqual([2, "One", undefined]);
    // Repaired: without anything new from the hub.
    await b.edit((p) => void (p.tasks[1]!.dependsOn = ["T-03"]));
    await b.plans.sync("key", "demo");
    expect([revs.length, (await b.task("T-01"))!.title, (await b.task("T-02"))!.dependsOn]).toEqual([3, "First", ["T-03"]]);
    // One from there with errors, or with a part this version does not take.
    revs.push({ rev: 4, by: "d_a", n: "bad", seq: Date.now() * 2, body: { v: 1, has: { d_a: 1, d_b: revs[2]!.seq }, to: ["d_b"], plan: { ...plan(), tasks: [{ id: "T-01" }] } } });
    await b.edit((p) => void (p.tasks[0]!.title = "Mine"));
    await b.sync();
    expect([revs.length, (await b.task("T-01"))!.title, b.why(), b.told.length]).toEqual([4, "Mine", "errors", 1]);
    for (const body of [null, {}, { v: 2, has: {}, to: ["d_b"], plan: plan() }, { v: 1, has: { d_a: "x" }, to: ["d_b"], plan: plan() }]) {
      revs[3]!.body = body;
      await b.sync();
      expect([revs.length, b.why()], JSON.stringify(body)).toEqual([4, "closed"]);
    }
  });

  it("looks again when something new comes while it looks, or while it sends", async () => {
    const { a, b } = await two();
    const titles = async () => (await b.read()).tasks.map((t) => t.title);
    // The first one writes when the answer to the second one's look is on its way, and the word of it comes before that.
    await a.edit((p) => void (p.tasks[0]!.title = "First"));
    b.late = async () => {
      b.late = async () => undefined;
      await a.sync();
      b.plans.stale("demo");
    };
    await b.sync();
    await b.plans.sync("key", "demo");
    expect(await titles()).toEqual(["First", "Two", "Three"]);
    // The same with the answer to what it sent.
    await b.edit((p) => void (p.tasks[1]!.title = "Second"));
    b.after = () => {
      const { rev, seq, body } = structuredClone(revs.at(-1)!) as { rev: number; seq: number; body: { has: Record<string, number>; to: string[]; plan: ReturnType<typeof plan> } };
      body.has.d_a = seq + 1;
      body.to = ["d_b"];
      body.plan.tasks[2]!.title = "Third";
      revs.push({ rev: rev + 1, by: "d_a", n: "right after", seq: seq + 1, body });
      b.plans.stale("demo");
    };
    await b.plans.sync("key", "demo");
    b.after = () => undefined;
    await b.plans.sync("key", "demo");
    expect(await titles()).toEqual(["First", "Second", "Third"]);
  });

  it("does not send again and again what the hub refuses, until something changes", async () => {
    const { a } = await two();
    const before = a.puts;
    let asked = 0;
    a.before = (what) => {
      if (what === "put") {
        asked += 1;
        throw Object.assign(new Error("too large"), { status: 413 });
      }
    };
    await a.edit((p) => void (p.tasks[0]!.title = "First"));
    await a.plans.sync("key", "demo");
    await a.plans.sync("key", "demo");
    expect([asked, a.why(), a.plans.state("key", "demo")?.trouble?.detail]).toEqual([1, "refused", "too large"]);
    a.before = () => undefined;
    await a.edit((p) => void (p.tasks[0]!.title = "1st"));
    await a.plans.sync("key", "demo");
    expect([a.puts - before, a.why()]).toEqual([1, undefined]);
  });
});

describe("a hub that is not itself, and a device that is trusted no more", () => {
  it("does not take an older plan that is put back for a change", async () => {
    const { a, b } = await two();
    await a.edit((p) => void (p.tasks[0]!.title = "First"));
    await a.sync();
    await b.sync();
    await b.edit((p) => void (p.tasks[1]!.title = "Second"));
    await b.sync();
    await a.sync();
    // An older copy of the hub, or one that shows an old revision as the newest one: also under a new number.
    for (const back of [revs.slice(0, 1), [...revs, { ...revs[0]!, rev: 4 }], []]) {
      revs = back;
      await a.start();
      await a.sync();
      await b.sync();
      for (const c of [a, b]) expect([(await c.read()).tasks.map((t) => t.title), await c.asks()]).toEqual([["First", "Second", "Three"], []]);
      expect((revs.at(-1)!.body as { plan: PlanJson }).plan.tasks).toEqual((await a.read()).tasks);
    }
  });

  it("loses nothing when the hub kept a revision to itself", async () => {
    const { a, b } = await two();
    await a.edit((p) => void (p.tasks[0]!.title = "First"));
    await a.sync();
    // The hub says yes to it, and gives the other computer the one before it.
    const [kept] = revs.splice(1, 1);
    await b.edit((p) => void (p.tasks[1]!.title = "Second"));
    await b.sync();
    expect((await b.read()).tasks.map((t) => t.title)).toEqual(["One", "Second", "Three"]);
    await a.sync();
    await b.sync();
    for (const c of [a, b]) expect([(await c.read()).tasks.map((t) => t.title), await c.asks()]).toEqual([["First", "Second", "Three"], []]);
    expect(kept!.rev).toBe(2);
  });

  it("waits with one that it cannot open, and writes nothing over it", async () => {
    const { a, b } = await two();
    b.closed.add("d_a");
    await a.edit((p) => void (p.tasks[0]!.title = "First"));
    await a.sync();
    await b.edit((p) => void (p.tasks[1]!.title = "Second"));
    await b.sync();
    expect([revs.length, b.plans.state("key", "demo")]).toEqual([2, { questions: 0, trouble: { why: "closed", by: "d_a" } }]);
    b.closed.clear();
    await b.sync();
    expect([(await b.read()).tasks.map((t) => t.title), b.why(), revs.length]).toEqual([["First", "Second", "Three"], undefined, 3]);
  });

  it("goes past what a device wrote that was taken out, and keeps what another one had taken of it", async () => {
    const { a, b, c } = await three();
    await c.edit((p) => void (p.tasks[0]!.title = "By C"));
    await c.sync();
    await b.sync();
    // The first one was off, and hears of it after the person took C out.
    a.gone.add("d_c");
    b.gone.add("d_c");
    await a.sync();
    expect([revs.length, (await a.task("T-01"))!.title, a.why()]).toEqual([2, "One", undefined]);
    // What it changes goes on top all the same.
    await a.edit((p) => void (p.tasks[1]!.title = "Second"));
    await a.sync();
    expect(revs.map((r) => r.by)).toEqual(["d_a", "d_c", "d_a"]);
    // The other one has C's change from when it was trusted: it does not take the new one for its undoing.
    await b.sync();
    await a.sync();
    for (const x of [a, b]) expect([(await x.read()).tasks.map((t) => t.title), await x.asks()]).toEqual([["By C", "Second", "Three"], []]);
  });

  it("writes what a device that was taken out wrote last once more, so that the others can read it", async () => {
    const { a, b, c } = await three();
    await c.edit((p) => void (p.tasks[0]!.title = "By C"));
    await c.sync();
    await b.sync();
    a.gone.add("d_c");
    b.gone.add("d_c");
    await b.sync();
    await a.sync();
    expect([revs.map((r) => r.by), (await a.task("T-01"))!.title, await a.asks()]).toEqual([["d_a", "d_c", "d_b"], "By C", []]);
  });
});

describe("two plans that meet for the first time", () => {
  it("reaches a computer that its writer does not know, and is written once for it", async () => {
    const { a, b } = await two();
    await b.edit((p) => void (p.tasks[0]!.title = "By B"));
    await b.sync();
    await a.sync();
    // The one that wrote it last is off. The other one has it, and the new one hears of it.
    const c = await computer("d_c");
    await c.sync();
    expect(c.why()).toBe("closed");
    await a.sync();
    await c.sync();
    // Its own copy says something else, and nobody knows which is newer.
    expect([revs.map((r) => r.by), (await c.task("T-01"))!.title, await c.asks(), c.why()]).toEqual([["d_a", "d_b", "d_a"], "By B", [["sameId", "T-01", "d_a"]], undefined]);
    // Two that do not agree about whom to trust do not write it back and forth.
    a.gone.add("d_x");
    b.gone.add("d_c");
    all.push("d_x");
    for (let i = 0; i < 6; i += 1) for (const x of [a, b]) await x.sync();
    expect(revs.length).toBeLessThan(7);
    const quiet = revs.length;
    for (const x of [a, b]) await x.sync();
    expect(revs.length).toBe(quiet);
  });

  it("keeps all of both, and asks only what differs", async () => {
    const [mine, theirs] = [plan(), plan()];
    mine.tasks.push({ id: "T-04", title: "Four", agent: "a" });
    mine.tasks[0]!.title = "Mine";
    theirs.tasks.push({ id: "T-05", title: "Five", agent: "a" });
    const [a, b] = [await computer("d_a", theirs), await computer("d_b", mine)];
    await a.sync();
    await b.sync();
    await a.sync();
    expect([await b.asks(), await a.asks()]).toEqual([[["sameId", "T-01", "d_a"]], []]);
    expect((await a.read()).tasks.map((t) => t.id).sort()).toEqual(["T-01", "T-02", "T-03", "T-04", "T-05"]);
  });

  it("touches neither when they have nothing in common, until the person says that they belong together", async () => {
    const other = plan();
    other.tasks = [{ id: "T-01", title: "Something else", agent: "a" }];
    const [a, b] = [await computer("d_a"), await computer("d_b", other)];
    await a.sync();
    await b.sync();
    expect([revs.length, b.why(), await b.read()]).toEqual([1, "other", other]);
    await b.plans.join("key", "demo");
    await b.sync();
    expect([b.why(), (await b.read()).tasks.map((t) => t.id), await b.asks()]).toEqual([undefined, ["T-01", "T-02", "T-03"], [["sameId", "T-01", "d_a"]]]);
    // One without tasks takes the plan as it is.
    const empty = plan();
    empty.tasks = [];
    const c = await computer("d_c", empty);
    await a.sync();
    await b.sync();
    await c.sync();
    expect([c.why(), (await c.read()).tasks.length, await c.asks()]).toEqual([undefined, 3, []]);
  });

  it("starts anew for another copy of the project", async () => {
    const { a, b } = await two();
    await a.edit((p) => void (p.tasks.push({ id: "T-04", title: "Four", agent: "a" }), (p.tasks[0]!.title = "First")));
    await a.sync();
    await b.sync();
    // An older copy from another folder: what is not in it was not removed, and what it says was so once.
    await writeFile(b.file, JSON.stringify(plan(), null, 2));
    b.plans.stale();
    await b.plans.sync("another", "demo");
    expect([(await b.read()).tasks.map((t) => t.title), revs.length, await b.plans.questions("another", "demo")]).toEqual([["First", "Two", "Three", "Four"], 2, []]);
    // What waits for the person is not forgotten with the old one: the file may only have moved.
    await a.edit((p) => void (p.tasks[1]!.title = "By A"));
    await b.edit((p) => void (p.tasks[1]!.title = "By B"));
    await a.sync();
    b.plans.stale();
    await b.plans.sync("another", "demo");
    await b.plans.sync("third", "demo");
    b.plans.stale();
    await b.plans.sync("third", "demo");
    expect((await b.plans.questions("third", "demo")).map((q) => [q.at.id, q.now])).toEqual([["T-02", "By B"]]);
  });
});

it("reads only its own files", async () => {
  await mkdir(path.join(dir, "d_x"));
  for (const [name, text] of [["demo.json", "{"], ["../x.json", "{}"], ["a b.json", "{}"], ["other.json", JSON.stringify({ key: "k", has: {}, held: [] })]] as const) await writeFile(path.join(dir, "d_x", name), text);
  const plans = await new Plans(path.join(dir, "d_x"), { read: async () => "", edit: async () => undefined, busy: () => new Set() }).load();
  expect([(plans as unknown as { saved: Map<string, unknown> }).saved.size, plans.state("k", "other"), plans.state("k", "demo")]).toEqual([1, undefined, undefined]);
});
