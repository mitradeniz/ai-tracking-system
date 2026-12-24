import { describe, expect, it } from "vitest";
import { checkProject, decideChange, forceChange, localPlan, mergePlans, planChanges, planValue, sameValue, sharedPlan, type PlanJson } from "../src/index.ts";

type Task = { id: string; title: string; agent: string; dependsOn?: string[]; prompts?: string[]; instructions?: string; acceptance?: string; alsoAgents?: string[] };
interface Plan extends PlanJson {
  project: { id: string; name: string; description?: string };
  settings?: { requireApproval?: boolean; repoPath?: string; inboxDir?: string; language?: string };
  agents: Array<{ id: string; name: string; role?: string; bootstrapPrompts?: string[] }>;
  prompts: Record<string, { title?: string; body: string }>;
  milestones?: Array<{ id: string; name: string }>;
  tasks: Task[];
}

const file: Plan = {
  format: "aitrack",
  version: 1,
  project: { id: "demo", name: "Demo" },
  settings: { repoPath: "../code", language: "en" },
  agents: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
  prompts: { ctx: { body: "Context." }, p1: { body: "Step one." }, p2: { body: "Step two." } },
  tasks: [
    { id: "T-01", title: "One", agent: "a", prompts: ["p1"] },
    { id: "T-02", title: "Two", agent: "b", dependsOn: ["T-01"], prompts: ["p1", "p2"] },
    { id: "T-03", title: "Three", agent: "a", dependsOn: ["T-01"] },
  ],
};
const base = sharedPlan(file) as Plan;
/** The plan after some change. */
const with_ = (change: (p: Plan) => void, from: Plan = base): Plan => {
  const p = structuredClone(from);
  change(p);
  return p;
};
const task = (p: PlanJson, id: string) => (p as Plan).tasks.find((t) => t.id === id)!;
const merge = (mine: Plan, theirs: Plan, more: Partial<Parameters<typeof mergePlans>[3]> = {}, from: Plan | null = base) => {
  const r = mergePlans(from, mine, theirs, { file, ...more });
  expect(checkProject(localPlan(r.plan, file)).issues.filter((i) => i.level === "error")).toEqual([]);
  return { ...r, plan: r.plan as Plan, asked: r.held.map((h) => [h.why, [h.at.part, h.at.id, h.at.field].filter(Boolean).join("/")]) };
};

describe("a plan on two computers", () => {
  it("keeps what both changed, also in one task and in one list", () => {
    const mine = with_((p) => {
      p.project.name = "Demo 2";
      task(p, "T-02").title = "Second";
      task(p, "T-02").dependsOn = ["T-01", "T-03"];
      p.tasks.splice(1, 0, { id: "T-10", title: "Between", agent: "a", dependsOn: ["T-01"] });
    });
    const theirs = with_((p) => {
      p.settings!.requireApproval = true;
      task(p, "T-02").agent = "a";
      task(p, "T-02").prompts = ["p1", "ctx", "p2"];
      p.agents.push({ id: "c", name: "C" });
      p.tasks.push({ id: "T-04", title: "Four", agent: "c" });
      task(p, "T-03").dependsOn = [];
    });
    const { plan, held } = merge(mine, theirs);
    expect(held).toEqual([]);
    expect(plan.project.name).toBe("Demo 2");
    expect(plan.settings).toEqual({ language: "en", requireApproval: true });
    expect(task(plan, "T-02")).toEqual({ id: "T-02", title: "Second", agent: "a", dependsOn: ["T-01", "T-03"], prompts: ["p1", "ctx", "p2"] });
    expect(plan.tasks.map((t) => t.id)).toEqual(["T-01", "T-10", "T-02", "T-03", "T-04"]);
    // The other computer comes to the same plan by taking this one, and asks nothing.
    expect(sameValue(merge(theirs, plan, {}, theirs).plan, plan)).toBe(true);
  });

  it("asks when the same was changed in two ways, and leaves the other's in the plan", () => {
    const mine = with_((p) => void ((task(p, "T-01").title = "Mine"), (task(p, "T-01").acceptance = "Works"), (p.prompts.p1!.body = "My step."), (task(p, "T-02").prompts = ["p2", "p1"])));
    const theirs = with_((p) => void ((task(p, "T-01").title = "Theirs"), (p.prompts.p1!.body = "Their step."), (task(p, "T-02").prompts = ["ctx", "p1", "p2"])));
    const { plan, held, asked } = merge(mine, theirs);
    expect(asked).toEqual([["both", "prompts/p1/body"], ["both", "tasks/T-01/title"]]);
    expect(held[1]).toEqual({ at: { part: "tasks", id: "T-01", field: "title" }, was: "One", now: "Mine", why: "both" });
    expect(task(plan, "T-01")).toMatchObject({ title: "Theirs", acceptance: "Works" });
    // One changed the order, the other put something in: both stay.
    expect(task(plan, "T-02").prompts).toEqual(["ctx", "p2", "p1"]);
    // The same change on both is no question.
    expect(merge(theirs, theirs)).toMatchObject({ held: [], plan: theirs });
    // It is asked no more when the other takes theirs back; but what was changed here since then stays.
    const back = with_((p) => void (task(p, "T-01").title = "One"), plan);
    expect([merge(plan, back, { again: held }, plan).asked, task(merge(plan, back, { again: held }, plan).plan, "T-01").title]).toEqual([[["both", "prompts/p1/body"]], "Mine"]);
    const later = with_((p) => void (task(p, "T-01").title = "Later"), plan);
    expect(task(merge(later, back, { again: held }, plan).plan, "T-01").title).toBe("One");
    expect(merge(later, back, { again: held }, plan).held.map((h) => h.now).sort()).toEqual(["Later", "Mine", "My step."]);
    const same = with_((p) => void (task(p, "T-01").title = "Theirs too"), with_((p) => void (task(p, "T-01").title = "One"), plan));
    expect(task(merge(same, back, { again: held }, back).plan, "T-01").title).toBe("Theirs too");
    // The person takes the own one after all.
    expect(task(forceChange(plan, held[1]!, file), "T-01").title).toBe("Mine");
  });

  it("asks about what one changed and the other removed, once for all of it", () => {
    const removed = with_((p) => {
      p.tasks = p.tasks.filter((t) => t.id !== "T-03");
    });
    const changed = with_((p) => void ((task(p, "T-03").title = "Mine"), (task(p, "T-03").acceptance = "Works")));
    const here = merge(changed, removed);
    expect(here.asked).toEqual([["gone", "tasks/T-03"]]);
    expect(here.plan.tasks.map((t) => t.id)).toEqual(["T-01", "T-02"]);
    expect(task(forceChange(here.plan, here.held[0]!, file), "T-03")).toEqual(task(changed, "T-03"));
    // The other way round.
    const there = merge(removed, changed);
    expect(there.asked).toEqual([["both", "tasks/T-03"]]);
    expect(task(there.plan, "T-03").title).toBe("Mine");
    expect((forceChange(there.plan, there.held[0]!, file) as Plan).tasks.map((t) => t.id)).toEqual(["T-01", "T-02"]);
    // One field of it was asked about, and then all of it was removed there: what was written here is still shown.
    const theirs = with_((p) => void (task(p, "T-03").title = "Theirs"));
    const asked = merge(with_((p) => void (task(p, "T-03").title = "Mine")), theirs);
    expect(merge(asked.plan, removed, { again: asked.held }, theirs).held).toEqual([expect.objectContaining({ why: "gone", at: { part: "tasks", id: "T-03", field: "title" }, now: "Mine" })]);
    // Nobody else touched it: it goes.
    expect(merge(removed, base)).toMatchObject({ held: [], plan: { tasks: [{ id: "T-01" }, { id: "T-02" }] } });
  });

  it("makes two of two new tasks with one id, and what waits for one of them does not wait for the other", () => {
    const mine = with_((p) => void p.tasks.push({ id: "T-04", title: "Mine", agent: "a" }, { id: "T-05", title: "After mine", agent: "a", dependsOn: ["T-04"] }));
    task(mine, "T-03").dependsOn = ["T-01", "T-04"];
    const theirs = with_((p) => void p.tasks.push({ id: "T-04", title: "Theirs", agent: "b" }));
    const { plan, held, asked } = merge(mine, theirs);
    expect(asked).toEqual([["sameId", "tasks/T-04"], ["with", "tasks/T-03/dependsOn"], ["with", "tasks/T-05"]]);
    expect(held[2]!.needs).toEqual([{ part: "tasks", id: "T-04" }]);
    expect([plan.tasks.map((t) => t.title), task(plan, "T-03").dependsOn]).toEqual([["One", "Two", "Three", "Theirs"], ["T-01"]]);
    const after = decideChange(plan, held, held[0]!, "both", file);
    expect(after.held).toEqual([]);
    expect((after.plan as Plan).tasks.map((t) => [t.id, t.title, t.dependsOn])).toEqual([
      ["T-01", "One", undefined],
      ["T-02", "Two", ["T-01"]],
      ["T-03", "Three", ["T-01", "T-06"]],
      ["T-06", "Mine", undefined],
      ["T-05", "After mine", ["T-06"]],
      ["T-04", "Theirs", undefined],
    ]);
    // Mine in its place: then what waits for it means that one. Theirs: nobody but the person knows what becomes of those.
    const own = decideChange(plan, held, held[0]!, "mine", file);
    expect([own.held, own.plan.tasks]).toEqual([[], mine.tasks]);
    const other = decideChange(plan, held, held[0]!, "theirs", file);
    expect([other.plan, other.held.map((h) => h.why)]).toEqual([plan, ["left", "left"]]);
    expect(merge(plan, plan, { again: other.held }, plan).held).toEqual(other.held);
    expect(() => decideChange(plan, held, held[1]!, "both", file)).toThrow("Only two new tasks");
  });

  it("holds back only the change that would break a rule of the plan, says which, and tries it again", () => {
    const mine = with_((p) => void ((task(p, "T-01").dependsOn = ["T-03"]), (task(p, "T-03").dependsOn = []), (task(p, "T-01").title = "First"), p.tasks.push({ id: "T-09", title: "Nine", agent: "b" })));
    const theirs = with_((p) => void (task(p, "T-03").dependsOn = ["T-01", "T-02"]));
    const { plan, held, asked } = merge(mine, theirs);
    expect(asked).toEqual([["rules", "tasks/T-01/dependsOn"]]);
    expect(held[0]!.detail).toMatch(/Dependency cycle/);
    expect(plan.tasks.map((t) => [t.id, t.title, t.dependsOn])).toEqual([["T-01", "First", undefined], ["T-02", "Two", ["T-01"]], ["T-03", "Three", ["T-02"]], ["T-09", "Nine", undefined]]);
    expect(() => forceChange(plan, held[0]!, file)).toThrow(/does not allow it now: Dependency cycle/);
    // Once the other computer let that go, it can be made.
    const later = with_((p) => void (delete task(p, "T-02").dependsOn, delete task(p, "T-03").dependsOn), plan);
    const again = merge(plan, later, { again: held }, plan);
    expect([again.held, task(again.plan, "T-01").dependsOn]).toEqual([[], ["T-03"]]);
    // Removed here, waited for there: the order of the changes does not matter, the rule does.
    const gone = merge(with_((p) => void (p.tasks = p.tasks.filter((t) => t.id !== "T-03"))), with_((p) => void p.tasks.push({ id: "T-04", title: "Four", agent: "a", dependsOn: ["T-03"] })));
    expect(gone.held).toEqual([expect.objectContaining({ why: "rules", detail: expect.stringContaining('unknown task "T-03"') })]);
    expect(task(forceChange(gone.plan, gone.held[0]!, file), "T-04").dependsOn).toEqual(["T-01"]);
  });

  it("does not know which is newer without a common version: it loses nothing and asks what differs", () => {
    const mine = with_((p) => void ((task(p, "T-01").title = "Mine"), (task(p, "T-02").acceptance = "Works"), (task(p, "T-03").dependsOn = ["T-02"]), p.tasks.push({ id: "T-04", title: "Four", agent: "a" })));
    const theirs = with_((p) => void (p.tasks = [task(p, "T-02"), task(p, "T-01"), { id: "T-07", title: "Seven", agent: "b" }]));
    const { plan, asked } = merge(mine, theirs, {}, null);
    expect(asked).toEqual([["sameId", "tasks/T-01"]]);
    expect(plan.tasks.map((t) => t.id)).toEqual(["T-02", "T-03", "T-04", "T-01", "T-07"]);
    expect([task(plan, "T-02").acceptance, task(plan, "T-03").dependsOn]).toEqual(["Works", ["T-02"]]);
    expect(merge(base, base, {}, null)).toMatchObject({ held: [], plan: base });
    // They may be two tasks: nothing of one gets into the other, and all of it is asked at once.
    const one = with_((p) => void p.tasks.push({ id: "T-04", title: "Paint it", agent: "a", instructions: "Blue." }));
    const other = with_((p) => void p.tasks.push({ id: "T-04", title: "Remove it", agent: "a" }));
    for (const from of [base, null]) {
      const r = merge(one, other, {}, from);
      expect([r.asked, task(r.plan, "T-04"), r.held[0]!.now]).toEqual([[["sameId", "tasks/T-04"]], task(other, "T-04"), task(one, "T-04")]);
      const alike = merge(one, with_((p) => void Object.assign(task(p, "T-04"), { title: "Paint it", acceptance: "Dry" }), other), {}, from);
      expect([alike.held, task(alike.plan, "T-04")]).toEqual([[], { id: "T-04", title: "Paint it", agent: "a", acceptance: "Dry", instructions: "Blue." }]);
      const twice = merge(one, with_((p) => void Object.assign(task(p, "T-04"), { title: "Paint it", instructions: "Red." }), other), {}, from);
      expect([twice.asked, task(twice.plan, "T-04").instructions]).toEqual([[["both", "tasks/T-04"]], "Red."]);
    }
  });

  it("keeps a task that a chat works on here when another computer removes it", () => {
    const theirs = with_((p) => void (p.tasks = [{ id: "T-05", title: "Five", agent: "b" }]));
    delete (theirs as PlanJson).milestones;
    const { plan, held } = merge(base, theirs, { busy: new Set(["T-02"]) });
    expect(held).toEqual([]);
    expect(plan.tasks.map((t) => [t.id, t.dependsOn])).toEqual([["T-05", undefined], ["T-02", []]]);
    // Also when it was changed here meanwhile.
    const mine = with_((p) => void (task(p, "T-02").title = "Mine"));
    expect(merge(mine, theirs, { busy: new Set(["T-02"]) })).toMatchObject({ held: [], plan: { tasks: [{ id: "T-05" }, { id: "T-02", title: "Mine" }] } });
  });

  it("takes the order of one, and asks when both changed it", () => {
    const order = (...ids: string[]) => with_((p) => void (p.tasks = ids.map((id) => task(p, id))));
    const more = with_((p) => void p.tasks.splice(1, 0, { id: "T-08", title: "Eight", agent: "a" }));
    expect(merge(order("T-03", "T-01", "T-02"), more).plan.tasks.map((t) => t.id)).toEqual(["T-03", "T-08", "T-01", "T-02"]);
    const { plan, held, asked } = merge(order("T-03", "T-01", "T-02"), order("T-02", "T-01", "T-03"));
    expect([asked, plan.tasks.map((t) => t.id)]).toEqual([[["both", "tasks/order"]], ["T-02", "T-01", "T-03"]]);
    expect((forceChange(plan, held[0]!, file) as Plan).tasks.map((t) => t.id)).toEqual(["T-03", "T-01", "T-02"]);
  });

  it("leaves what belongs to a computer there, and fields it does not know in the plan", () => {
    const theirs = sharedPlan({ ...file, $schema: "x", state: { exportedAt: "", events: [] }, project: { id: "DEMO", name: "Demo", colour: "red" }, settings: { repoPath: "/theirs", inboxDir: "/theirs", language: "tr" }, more: { a: 1 } });
    expect(theirs).toMatchObject({ project: { name: "Demo", colour: "red" }, settings: { language: "tr" }, more: { a: 1 } });
    expect(JSON.stringify(theirs)).not.toMatch(/DEMO|theirs|exportedAt|schema/);
    const here = localPlan(merge(base, theirs as Plan).plan, file) as Plan;
    expect(here).toMatchObject({ project: { id: "demo", colour: "red" }, settings: { repoPath: "../code", language: "tr" }, more: { a: 1 } });
    expect(here.settings).not.toHaveProperty("inboxDir");
    // Its file changes only where the plan did.
    expect(Object.keys(here)).toEqual([...Object.keys(file), "more"]);
    expect(JSON.stringify(localPlan(base, file))).toBe(JSON.stringify(file));
  });

  it("takes a name that every object has for a name", () => {
    const mine = JSON.parse(JSON.stringify(base).replace('"ctx":', '"__proto__":{"body":"P"},"constructor":{"body":"C"},"ctx":')) as Plan;
    const theirs = JSON.parse(JSON.stringify(base).replace('"One"', '"One","__proto__":{"polluted":true}')) as Plan;
    const { plan, held } = merge(mine, theirs);
    expect(held).toEqual([]);
    expect(Object.keys(plan.prompts).sort()).toEqual(["__proto__", "constructor", "ctx", "p1", "p2"]);
    expect(({} as { polluted?: boolean }).polluted ?? (task(plan, "T-01") as { polluted?: boolean }).polluted).toBeUndefined();
    expect(Object.keys(task(plan, "T-01"))).toContain("__proto__");
  });

  it("loses no change, whatever both did", { timeout: 60_000 }, () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const pick = <T>(list: T[]): T => list[random(list.length)]!;
    /** Some changes that leave a plan the app takes. */
    const change = (from: Plan, who: string): Plan => {
      let p = from;
      for (let n = 1 + random(5); n > 0; n -= 1) {
        const next = with_((q) => {
          const t = pick(q.tasks);
          const what = random(9);
          if (what === 0) t.title = `${who}${random(3)}`;
          else if (what === 1) t.acceptance = random(3) ? `${who}${random(3)}` : undefined;
          else if (what === 2) t.dependsOn = [...new Set([...(t.dependsOn ?? []), pick(q.tasks).id])];
          else if (what === 3) t.dependsOn = (t.dependsOn ?? []).slice(1);
          else if (what === 4) q.tasks.splice(random(q.tasks.length + 1), 0, { id: `T-${10 + random(4)}`, title: `${who} new`, agent: pick(q.agents).id, dependsOn: [t.id] });
          else if (what === 5) q.tasks = q.tasks.filter((x) => x !== t);
          else if (what === 6) q.prompts[`p${random(5)}`] = { body: `${who}${random(3)}` };
          else if (what === 7) t.agent = pick(q.agents).id;
          else q.tasks.reverse();
        }, p);
        if (next.tasks.length && !checkProject(localPlan(next, file)).issues.some((i) => i.level === "error")) p = next;
      }
      return JSON.parse(JSON.stringify(p)) as Plan;
    };
    let asked = 0;
    for (let round = 0; round < 1500; round += 1) {
      const [mine, theirs] = [change(base, "m"), change(base, "t")];
      const { plan, held } = merge(mine, theirs);
      asked += held.length;
      const at = (c: { at: object }) => JSON.stringify(c.at);
      const has = (list: unknown, x: string) => Array.isArray(list) && list.includes(x);
      /** It is in the plan: as it was made, or its part of a list that both changed. */
      const made = (c: ReturnType<typeof planChanges>[number]) => {
        const now = planValue(plan, c.at);
        if (c.at.field === "order") {
          const order = (c.now as string[]).filter((id) => (now as string[]).includes(id));
          return JSON.stringify((now as string[]).filter((id) => order.includes(id))) === JSON.stringify(order);
        }
        if (sameValue(now, c.now)) return true;
        if (c.at.field !== "dependsOn") return false;
        const [was, is] = [(c.was ?? []) as string[], (c.now ?? []) as string[]];
        return is.every((x) => was.includes(x) || has(now, x)) && was.every((x) => is.includes(x) || !has(now, x));
      };
      const why = () => JSON.stringify({ round, mine: planChanges(base, mine), theirs: planChanges(base, theirs), held, plan: plan.tasks }, null, 1);
      for (const c of planChanges(base, mine)) {
        const gone = held.some((h) => h.why === "gone" && h.at.part === c.at.part && h.at.id === c.at.id);
        if (!made(c) && !gone && !held.some((h) => at(h) === at(c))) throw new Error(`lost of mine: ${at(c)} ${why()}`);
      }
      for (const c of planChanges(base, theirs)) {
        // Mine may have changed or removed what this one is about as well, in the same way.
        const mineToo = planChanges(base, mine).some((m) => m.at.id === c.at.id && m.at.part === c.at.part && m.at.field === undefined);
        const placed = c.at.field === "order" && planChanges(base, mine).some((m) => m.at.field === "order" && m.at.part === c.at.part);
        if (!made(c) && !mineToo && !placed) throw new Error(`lost of theirs: ${at(c)} ${why()}`);
      }
      // Whoever wrote theirs takes the result as it is.
      const back = mergePlans(theirs, theirs, plan, { file });
      expect(back.held).toEqual([]);
      expect(sameValue(back.plan, plan)).toBe(true);
    }
    expect(asked).toBeGreaterThan(300);
  });
});
