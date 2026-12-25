import { describe, expect, it } from "vitest";
import { atItsLimit, computeBoard, inTheWay, placedOn, ProjectFileSchema, readyInOrder, sharedPath, shareOut, type Place, type ShareInput, type TrackEvent } from "../src/index.ts";

type T = { id: string; agent?: string; alsoAgents?: string[]; allowedPaths?: string[]; dependsOn?: string[]; tags?: string[] };
const project = (tasks: T[], cowork: boolean | "unset" = true, chats = ["a", "b", "c", "d"]) =>
  ProjectFileSchema.parse({ format: "aitrack", version: 1, project: { id: "p", name: "P" }, settings: { ...(cowork !== "unset" && { cowork }) }, agents: chats.map((id) => ({ id, name: id })), tasks: tasks.map((t) => ({ title: t.id, agent: "a", ...t })) });
let n = 0;
/** Something that happened to a task; "origin": on another computer. */
const event = (task: string, type: TrackEvent["type"], agent: string, origin?: string, more: Partial<TrackEvent> = {}): TrackEvent => ({ id: `e${++n}`, ts: new Date(Date.UTC(2026, 11, 25) + n * 1000).toISOString(), task, type, agent, source: "runner", ...(origin && { origin }), ...more }) as TrackEvent;
const gb = 1024 ** 3;
const idle = { cpu: 5, memory: { free: 8 * gb, total: 16 * gb }, chats: 0 };
const here: Place = { vitals: idle, chats: 0 };
const mini: Place = { computer: "d_mini", vitals: idle, chats: 0 };

describe("paths that meet", () => {
  it("are the same one, or one is a folder above the other", () => {
    const meet = (a: string, b: string) => sharedPath([a], [b]) !== undefined && sharedPath([b], [a]) !== undefined;
    for (const [a, b] of [
      ["src/", "src"],
      ["./src", "/src/"],
      ["src/", "src/components/Card.tsx"],
      ["SRC/Card.tsx", "src/card.tsx"],
      ["src\\api", "src/api/v1"],
      ["src/*.ts", "src/main.ts"],
      ["src/com*", "src/components/"],
      ["src/{a,b}/x.ts", "src/b/"],
      ["packages/**", "packages/core/test/"],
      // What cannot be told counts as everything.
      ["/", "docs/"],
      ["**/*.md", "src/"],
      ["*.md", "src/"],
      ["../other", "src/"],
      ["src/../docs", "mobile/"],
      ["!src/secret", "docs/"],
      // Written in two ways, the same to the disk.
      ["docs/u\u0308.md", "docs/\u00fc.md"],
    ] as const)
      expect(meet(a, b), `${a} and ${b}`).toBe(true);
    for (const [a, b] of [
      ["src/", "src2/"],
      ["packages/core/src/", "packages/core/test/"],
      ["src/api/*.ts", "src/ui/*.ts"],
      ["docs/a.md", "docs/a.md.bak"],
    ] as const)
      expect(meet(a, b), `${a} and ${b}`).toBe(false);
  });

  it("are named by the narrower one, as the plan has it", () => {
    expect(sharedPath(["hub/", "packages/"], ["packages/UI/src/ "])).toBe("packages/UI/src/");
    expect(sharedPath(["hub/"], [])).toBeUndefined();
  });
});

describe("tasks in each other's way", () => {
  const way = (tasks: T[], events: TrackEvent[], id: string, computer?: string) => {
    const board = computeBoard(project(tasks), events);
    return inTheWay(board, id, computer, placedOn(board));
  };

  it("change the same paths, wherever they are, until the first one is done", () => {
    const tasks: T[] = [{ id: "X", agent: "b", allowedPaths: ["src/"] }, { id: "Y", allowedPaths: ["src/api/"] }, { id: "Z", allowedPaths: ["docs/"] }];
    const sent = event("X", "dispatched", "b", "d_mini");
    for (const at of [undefined, "d_mini"]) {
      expect(way(tasks, [sent], "Y", at)).toEqual([{ task: "X", computer: "d_mini", works: true, path: "src/api/" }]);
      expect(way(tasks, [sent], "Z", at)).toEqual([]);
    }
    // Its change is not in yet while it waits for the person.
    expect(way(tasks, [sent, event("X", "blocked", "b", "d_mini", { reason: "Which one?" })], "Y")).toEqual([{ task: "X", computer: "d_mini", works: false, path: "src/api/" }]);
    expect(way(tasks, [sent, event("X", "done", "b", "d_mini")], "Y")).toEqual([]);
  });

  it("one that names no paths is not beside work on another computer, and beside others on its own as ever", () => {
    const tasks: T[] = [{ id: "X", agent: "b", allowedPaths: ["src/"] }, { id: "Y" }];
    const sent = event("X", "dispatched", "b", "d_mini");
    expect(way(tasks, [sent], "Y")).toEqual([{ task: "X", computer: "d_mini", works: true }]);
    expect(way(tasks, [sent], "Y", "d_mini")).toEqual([]);
    // An open question stops nobody then.
    expect(way(tasks, [sent, event("X", "blocked", "b", "d_mini", { reason: "Which one?" })], "Y")).toEqual([]);
    // Nor does one on a computer that is off; what it changed is still not in.
    const board = computeBoard(project(tasks), [sent]);
    expect(inTheWay(board, "Y", undefined, placedOn(board, (c) => c === "d_mini"))).toEqual([]);
    const named = computeBoard(project([{ id: "X", agent: "b", allowedPaths: ["src/"] }, { id: "Y", allowedPaths: ["src/"] }]), [sent]);
    expect(inTheWay(named, "Y", undefined, placedOn(named, () => true))).toMatchObject([{ task: "X", works: false }]);
    // Nor the other way round.
    expect(way([{ id: "X", agent: "b" }, { id: "Y", allowedPaths: ["src/"] }], [event("X", "dispatched", "b")], "Y", "d_mini")).toEqual([{ task: "X", works: true }]);
  });

  it("nothing waits in a circle", () => {
    // X stopped until Y is done, and Y waits for Z by the plan: neither waits for X's paths.
    const tasks: T[] = [{ id: "X", agent: "b", allowedPaths: ["src/"] }, { id: "Y", allowedPaths: ["src/"], dependsOn: ["Z"] }, { id: "Z", allowedPaths: ["src/"] }, { id: "W", allowedPaths: ["src/"] }];
    const parked = [event("X", "dispatched", "b"), event("X", "blocked", "b", undefined, { reason: "Y first", waitingFor: ["Y"] })];
    expect(way(tasks, parked, "Z")).toEqual([]);
    expect(way(tasks, [...parked, event("Z", "dispatched", "a"), event("Z", "done", "a")], "Y")).toEqual([]);
    expect(way(tasks, parked, "W")).toMatchObject([{ task: "X" }]);
    // Two that both go on do not wait for each other; one at work is waited for.
    const both: T[] = [{ id: "X", agent: "b", allowedPaths: ["src/"] }, { id: "V", agent: "c", allowedPaths: ["src/"] }, { id: "D", agent: "d" }];
    const events = [event("X", "dispatched", "b"), event("V", "dispatched", "c"), event("X", "blocked", "b", undefined, { reason: "D", waitingFor: ["D"] }), event("V", "blocked", "c", undefined, { reason: "D", waitingFor: ["D"] }), event("D", "dispatched", "d"), event("D", "done", "d")];
    expect(way(both, events, "X")).toEqual([]);
    expect(way(both, events, "V")).toEqual([]);
    expect(way(both, [...events, event("X", "started", "b")], "V")).toMatchObject([{ task: "X", works: true }]);
  });
});

describe("a chat on two computers", () => {
  const tasks: T[] = [{ id: "X" }, { id: "Y" }];
  const there = [event("X", "dispatched", "a", "d_mini")];
  it("has room on each for itself, only while they work together", () => {
    const on = computeBoard(project(tasks), there);
    expect(on.agents[0]).toMatchObject({ holding: ["X"], hasRoom: true, dispatchable: ["Y"], there: { d_mini: ["X"] } });
    expect(on.byId.get("Y")!.candidates).toEqual(["a"]);
    for (const cowork of [false, "unset"] as const) {
      const off = computeBoard(project(tasks, cowork), there);
      expect(off.agents[0]).toMatchObject({ holding: ["X"], hasRoom: false, dispatchable: [] });
      expect(off.agents[0]).not.toHaveProperty("there");
      expect(off.byId.get("Y")!.reasons).toEqual([{ kind: "agent_busy", agent: "a", tasks: ["X"] }]);
    }
    // What it holds here still takes its place here.
    const busy = computeBoard(project([...tasks, { id: "Z" }]), [...there, event("Y", "dispatched", "a")]);
    expect(busy.agents[0]).toMatchObject({ hasRoom: false, there: { d_mini: ["X"] } });
    expect(busy.byId.get("Z")!.reasons).toEqual([{ kind: "agent_busy", agent: "a", tasks: ["Y"] }]);
  });
});

it("a computer is at its limit when its processor or its memory is, and not when it does not say", () => {
  expect([atItsLimit({ cpu: 89 }), atItsLimit({ cpu: 90 }), atItsLimit({ memory: { free: 1, total: 10 } }), atItsLimit({ cpu: 0, memory: { free: 9, total: 100 } }), atItsLimit({}), atItsLimit(undefined)]).toEqual([false, true, false, true, false, false]);
});

it("those put first come first, then the most urgent, and what goes on before new work", () => {
  const board = computeBoard(project([{ id: "A" }, { id: "B" }, { id: "C", dependsOn: ["B"] }, { id: "D", agent: "d" }, { id: "E", agent: "b" }]), [event("D", "dispatched", "d", "d_mini"), event("D", "blocked", "d", "d_mini", { reason: "E", waitingFor: ["E"] }), event("E", "dispatched", "b"), event("E", "done", "b")]);
  expect(readyInOrder(board).map((v) => v.task.id)).toEqual(["D", "B", "A"]);
  expect(readyInOrder(board, ["A", "C", "gone"]).map((v) => v.task.id)).toEqual(["A", "D", "B"]);
});

describe("the ready tasks are shared out", () => {
  const share = (tasks: T[], places: Place[], more: Partial<ShareInput> & { events?: TrackEvent[] } = {}) => {
    const board = computeBoard(project(tasks), more.events ?? []);
    return shareOut({ board, tasks: tasks.map((t) => ({ task: t.id, chats: [t.agent ?? "a", ...(t.alsoAgents ?? [])] })), places, can: () => true, lastAt: () => undefined, under: [], ...more });
  };
  const where = (s: ReturnType<typeof share>) => Object.fromEntries(s.gives.map((g) => [g.task, `${g.computer ?? "here"} ${g.chat} ${g.why}`]));

  it("over all computers at the same time, each to the one with the least to do", () => {
    const tasks: T[] = [{ id: "X", agent: "a", allowedPaths: ["x/"] }, { id: "Y", agent: "b", allowedPaths: ["y/"] }, { id: "Z", agent: "c", allowedPaths: ["z/"] }];
    expect(where(share(tasks, [here, mini]))).toEqual({ X: "here a freest", Y: "d_mini b freest", Z: "here c freest" });
    // More chats at work, in whatever project; as it says itself or as is known here.
    expect(where(share(tasks, [{ ...here, chats: 2 }, mini]))).toEqual({ X: "d_mini a freest", Y: "d_mini b freest", Z: "here c freest" });
    expect(where(share(tasks.slice(0, 1), [{ ...here, vitals: { ...idle, chats: 1 } }, mini]))).toEqual({ X: "d_mini a freest" });
    // As many: the processor, but not by a few points. Then where the chat was last.
    expect(where(share(tasks.slice(0, 1), [{ ...here, vitals: { ...idle, cpu: 60 } }, mini]))).toEqual({ X: "d_mini a freest" });
    expect(where(share(tasks.slice(0, 1), [{ ...here, vitals: { ...idle, cpu: 15 } }, mini]))).toEqual({ X: "here a freest" });
    expect(where(share(tasks.slice(0, 1), [here, mini], { lastAt: () => "d_mini" }))).toEqual({ X: "d_mini a freest" });
  });

  it("one chat takes one on each computer", () => {
    const tasks: T[] = ["x", "y", "z"].map((p) => ({ id: p, allowedPaths: [p] }));
    expect(where(share(tasks, [here, mini]))).toEqual({ x: "here a freest", y: "d_mini a only" });
  });

  it("none to a computer at its limit; one that does not say how it is comes last", () => {
    const task: T[] = [{ id: "X", allowedPaths: ["x/"] }];
    const full = (p: Place): Place => ({ ...p, vitals: { ...idle, memory: { free: gb, total: 16 * gb } } });
    expect(where(share(task, [full(here), mini]))).toEqual({ X: "d_mini a freest" });
    expect(share(task, [full(here), full(mini)])).toEqual({ gives: [], waits: { X: { why: "load" } } });
    const silent: Place = { computer: "d_mini", chats: 0 };
    expect(where(share(task, [{ ...here, chats: 4 }, silent]))).toEqual({ X: "here a freest" });
    expect(where(share(task, [full(here), silent]))).toEqual({ X: "d_mini a freest" });
  });

  it("two that change the same wait for each other, and the reason says which and what", () => {
    const tasks: T[] = [{ id: "X", agent: "a", allowedPaths: ["src/"] }, { id: "Y", agent: "b", allowedPaths: ["src/api/"] }, { id: "Z", agent: "c", allowedPaths: ["docs/"] }];
    const s = share(tasks, [here, mini]);
    expect(where(s)).toEqual({ X: "here a freest", Z: "d_mini c freest" });
    expect(s.waits).toEqual({ Y: { why: "paths", task: "X", path: "src/api/" } });
    // Sent a moment ago and not on the board yet: the same.
    expect(share(tasks.slice(1, 2), [here], { board: computeBoard(project(tasks), []), under: [{ task: "X", computer: "d_mini", works: true }] }).waits).toEqual({ Y: { why: "paths", task: "X", path: "src/api/" } });
  });

  it("without paths they stay together on one computer", () => {
    const s = share([{ id: "X", agent: "a" }, { id: "Y", agent: "b" }, { id: "Z", agent: "c" }], [here, mini]);
    expect(where(s)).toEqual({ X: "here a freest", Y: "here b paths", Z: "here c paths" });
  });

  it("one whose turn it is does not wait forever, and one that waits for the person holds nobody else back", () => {
    // X is at work there. B may touch anything and waits for it; C would keep it waiting.
    const tasks: T[] = [{ id: "B", agent: "b" }, { id: "C", agent: "c", allowedPaths: ["c/"] }, { id: "X", agent: "d", allowedPaths: ["x/"] }];
    const at = [event("X", "dispatched", "d", "d_mini")];
    const can: ShareInput["can"] = (p, t) => (t.task.id === "B" ? p.computer === undefined : p.computer === "d_mini") && t.status === "ready";
    expect(share(tasks, [here, mini], { events: at, can })).toEqual({ gives: [], waits: { B: { why: "paths", task: "X" }, C: { why: "paths", task: "B", next: true } } });
    // Y waits for X, which waits for the person: that may take long, so C goes on.
    const named: T[] = [{ id: "Y", agent: "b", allowedPaths: ["x/", "c/"] }, { id: "C", agent: "c", allowedPaths: ["c/"] }, { id: "X", agent: "d", allowedPaths: ["x/"] }];
    const asks = [...at, event("X", "blocked", "d", "d_mini", { reason: "Which one?" })];
    expect(where(share(named, [here, mini], { events: asks, can: (_p, t) => t.status === "ready" }))).toEqual({ C: "here c freest" });
  });

  it("says why it is there: a sign-in, begun there, no other", () => {
    const only: ShareInput["can"] = (p) => p.computer === undefined;
    expect(where(share([{ id: "X", tags: ["needs-sign-in"] }], [here, mini], { can: only }))).toEqual({ X: "here a signIn" });
    expect(where(share([{ id: "X" }], [here, mini], { can: only }))).toEqual({ X: "here a only" });
    const events = [event("X", "dispatched", "a"), event("X", "blocked", "a", undefined, { reason: "D", waitingFor: ["D"] }), event("D", "dispatched", "b"), event("D", "done", "b")];
    expect(where(share([{ id: "X" }, { id: "D", agent: "b" }], [here, mini], { events, can: (p, t) => p.computer === undefined && t.status === "ready" }))).toEqual({ X: "here a begun" });
  });
});

it("whatever the plan and the computers are: no task twice, no two in each other's way, nobody at the limit, and all is done at last", () => {
  // A small generator with a seed, so that a failure can be looked at again.
  let seed = 7;
  const random = (max: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % max;
  const folders = ["a/", "a/x/", "b/", "b/*.ts", "c/d.md", "/"];
  for (let round = 0; round < 150; round += 1) {
    const chats = ["a", "b", "c", "d"];
    const tasks: T[] = Array.from({ length: 9 }, (_, i) => ({ id: `T${i}`, agent: chats[random(4)]!, allowedPaths: random(3) ? [folders[random(folders.length)]!] : [], dependsOn: i > 2 && !random(4) ? [`T${random(i)}`] : [] }));
    const ids = [undefined, "d_1", "d_2"].slice(0, 1 + random(3));
    const setUp = new Set(ids.flatMap((c) => chats.filter(() => random(3)).map((chat) => `${c} ${chat}`)));
    for (const chat of chats) setUp.add(`${ids[random(ids.length)]} ${chat}`);
    const events: TrackEvent[] = [];
    const began = new Set<string>();
    let rounds = 0;
    for (; ; rounds += 1) {
      expect(rounds, `round ${round} goes on forever`).toBeLessThan(200);
      const board = computeBoard(project(tasks), events);
      if (board.counts.done === tasks.length) break;
      const works = placedOn(board);
      // The limit moves from one to the other, so none is at it forever.
      const places: Place[] = ids.map((computer, i) => ({ ...(computer && { computer }), vitals: { ...idle, cpu: ids.length > 1 && (rounds + i) % 3 === 0 ? 95 : random(90) }, chats: works.filter((w) => w.computer === computer).length }));
      const s = shareOut({
        board,
        tasks: board.tasks.filter((v) => v.status === "ready").map((v) => ({ task: v.task.id, chats: [v.task.agent] })),
        places,
        can: (p, t, chat) => t.status === "ready" && setUp.has(`${p.computer} ${chat}`) && !board.tasks.some((v) => v.status === "dispatched" && v.runtime.agent === chat && v.runtime.computer === p.computer),
        lastAt: () => undefined,
        under: [],
      });
      const all = [...works, ...s.gives.map((g) => ({ task: g.task, computer: g.computer, works: true }))];
      for (const g of s.gives) {
        expect(began.has(g.task)).toBe(false);
        began.add(g.task);
        expect(inTheWay(board, g.task, g.computer, all)).toEqual([]);
        expect(atItsLimit(places.find((p) => p.computer === g.computer)!.vitals)).toBe(false);
        events.push(event(g.task, "dispatched", g.chat, g.computer));
      }
      // One of those at work is done.
      const one = all[random(all.length || 1)];
      if (one) events.push(event(one.task, "done", board.byId.get(one.task)!.task.agent, one.computer));
    }
  }
});
