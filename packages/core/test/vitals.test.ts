import { describe, expect, it } from "vitest";
import { limitsSaid, readVitals, vitalsChanged, type Vitals } from "../src/index.ts";

const GB = 1e9;
const now: Vitals = { v: 1, app: "0.3.0", since: 1_768_464_000_000, cpu: 40, cores: 10, memory: { free: 4 * GB, total: 16 * GB }, disk: { free: 20 * GB, total: 500 * GB }, chats: 2, limits: [] };

describe("how a computer is doing", () => {
  it("is read field by field: what is missing or wrong is not known, and the rest counts", () => {
    expect(readVitals(JSON.parse(JSON.stringify({ ...now, fill: "---", later: 1 })))).toEqual(now);
    expect(readVitals({ v: 1 })).toEqual({ v: 1 });
    const wrong = { v: 1, app: "0.3.0\nx", since: -1, cpu: 101, cores: 0, memory: { free: 2, total: 1 }, disk: { free: -1, total: 5 }, chats: 1.5, limits: [{ cli: "Codex", until: "soon", known: true }] };
    expect(readVitals(wrong)).toEqual({ v: 1 });
    expect(readVitals({ ...wrong, chats: 3 })).toEqual({ v: 1, chats: 3 });
    for (const x of [null, 7, "x", [], {}, { v: 2, cpu: 5 }]) expect(readVitals(x)).toBeNull();
  });

  it("is news with each chat and each limit, and not with each percent", () => {
    const with_ = (more: Partial<Vitals>) => vitalsChanged(now, { ...now, ...more });
    for (const same of [{}, { cpu: 59 }, { memory: { free: 5 * GB, total: 16 * GB } }, { disk: { free: 18.5 * GB, total: 500 * GB } }]) expect(with_(same), JSON.stringify(same)).toBe(false);
    const limits = [{ cli: "Codex", until: "2026-12-25T18:00:00.000Z", known: true }];
    for (const news of [{ cpu: 60 }, { cpu: undefined }, { memory: { free: 2 * GB, total: 16 * GB } }, { disk: { free: 17 * GB, total: 500 * GB } }, { chats: 3 }, { limits }, { limits: undefined }, { app: "0.4.0" }]) expect(with_(news), JSON.stringify(news)).toBe(true);
    // Much room is told roughly, little finely, but never less than 1 GB.
    const disk = (from: number, to: number) => vitalsChanged({ ...now, disk: { free: from * GB, total: 500 * GB } }, { ...now, disk: { free: to * GB, total: 500 * GB } });
    expect([disk(300, 275), disk(300, 270), disk(3, 2.5), disk(3, 2)]).toEqual([false, true, false, true]);
  });

  it("names a few accounts that wait, the ones that go on first", () => {
    const all = Array.from({ length: 9 }, (_, i) => ({ cli: `C${i}`, until: `2026-12-25T1${9 - i}:00:00.000Z`, known: true }));
    expect(limitsSaid(all).map((l) => l.cli)).toEqual(["C8", "C7", "C6", "C5", "C4", "C3"]);
    expect(readVitals({ v: 1, limits: limitsSaid(all) })!.limits).toHaveLength(6);
  });
});
