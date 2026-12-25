import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { detectProviders } from "../src/runners/env.ts";
import { lastModel, ModelsSeen } from "../src/runners/models.ts";
import { PROVIDER_INFO, OutputParser } from "../src/runners/providers.ts";

const DAY = 24 * 3_600_000;
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aitrack-models-"));
});
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
const seen = () => new ModelsSeen(path.join(dir, "models.json"));
const line = (o: object) => JSON.stringify(o) + "\n";

it("the tests ask no AI program of this computer for its models", async () => {
  for (const p of await detectProviders(true)) expect(p, p.id).toMatchObject({ path: null, version: null, models: PROVIDER_INFO[p.id].models });
});

describe("the model a conversation runs", () => {
  it("reads the last answer's model, also behind a long tool result", async () => {
    const file = path.join(dir, "c.jsonl");
    const at = new Date().toISOString();
    await writeFile(
      file,
      line({ type: "assistant", timestamp: at, message: { model: "claude-opus-5-5" } }) +
        line({ type: "assistant", timestamp: at, message: { model: "claude-opus-5-6" } }) +
        line({ type: "assistant", timestamp: at, message: { model: "<synthetic>" } }) +
        line({ type: "user", message: { content: 'x"assistant" "model"'.repeat(30_000) } }),
    );
    expect(lastModel(file)).toEqual({ model: "claude-opus-5-6", at });
  });

  it("says nothing when the record has no answer, is written another way, or is not there", async () => {
    const file = path.join(dir, "c.jsonl");
    await writeFile(file, line({ type: "user" }) + '{"type":"assistant","message":{"model":\n');
    expect(lastModel(file)).toBeNull();
    expect(lastModel(path.join(dir, "none.jsonl"))).toBeNull();
  });

  it("takes a helper agent's answers for its own, not the chat's", () => {
    const parser = new OutputParser("claude");
    const usage = { input_tokens: 10, output_tokens: 5 };
    parser.feed(JSON.stringify({ type: "assistant", message: { model: "claude-opus-5-6", content: [], usage } }));
    parser.feed(JSON.stringify({ type: "assistant", parent_tool_use_id: "t1", message: { model: "claude-haiku-5-5", content: [], usage } }));
    expect(parser.usage.model).toBe("claude-opus-5-6");
  });
});

describe("the models seen on this computer", () => {
  const aliases = PROVIDER_INFO.claude.models;

  it("offers the aliases first, then three versions of each, without the ones not used for long", () => {
    const m = seen();
    const now = Date.now();
    m.saw("claude-opus-5-6", now);
    m.saw("claude-opus-5-5", now - DAY);
    m.saw("claude-opus-5-4-20260601", now - 2 * DAY);
    m.saw("claude-opus-5-3", now - 3 * DAY);
    m.saw("claude-sonnet-5-5", now - 90 * DAY);
    m.saw("claude-haiku-5-5-20261001", now);
    m.saw("claude-haiku-5-5", now);
    m.saw("someone-elses-model", now);
    const got = m.choices(aliases);
    expect(got.slice(0, 4).map((x) => [x.id, x.latest])).toEqual([["fable", true], ["opus", true], ["sonnet", true], ["haiku", true]]);
    expect(got.slice(4).map((x) => [x.id, x.label, x.pinned])).toEqual([
      ["claude-opus-5-6", "Opus 5.6", true],
      ["claude-opus-5-5", "Opus 5.5", true],
      ["claude-opus-5-4-20260601", "Opus 5.4", true],
      ["claude-haiku-5-5", "Haiku 5.5", true],
    ]);
  });

  it("knows what an alias opens from the session started last, not from the one looked at last", () => {
    const m = seen();
    m.aliasOpened("opus", "claude-opus-5-6", 2000);
    // A window opened earlier is read later.
    m.aliasOpened("opus", "claude-opus-5-5", 1000);
    expect(m.opens("opus")?.model).toBe("claude-opus-5-6");
    expect(m.opens("opus[1m]")?.model).toBe("claude-opus-5-6");
    // Switched to another family in the session: says nothing about the alias.
    m.aliasOpened("opus", "claude-sonnet-5-6", 3000);
    m.aliasOpened(undefined, "claude-sonnet-5-6", 3000);
    m.aliasOpened("claude-sonnet-5-5", "claude-sonnet-5-5", 3000);
    expect(m.opens("opus")?.model).toBe("claude-opus-5-6");
    expect(m.opens("sonnet")).toBeUndefined();
  });

  it("says what a chat opens next only when that is another model", () => {
    const m = seen();
    expect(m.next("opus", "claude-opus-5-5")).toBeUndefined();
    m.aliasOpened("opus", "claude-opus-5-6", 1000);
    expect(m.next("opus", "claude-opus-5-5")).toBe("claude-opus-5-6");
    expect(m.next("opus", "claude-opus-5-6")).toBeUndefined();
    // The window already runs a newer one than was opened last: the alias opens that or a newer one.
    expect(m.next("opus", "claude-opus-5-7")).toBeUndefined();
    expect(m.next("opus", "claude-sonnet-5-6")).toBe("claude-opus-5-6");
    expect(m.next("claude-opus-5-5", "claude-opus-5-6")).toBe("claude-opus-5-5");
    expect(m.next("claude-opus-5-6[1m]", "claude-opus-5-6")).toBeUndefined();
    expect(m.next(undefined, "claude-opus-5-5")).toBeUndefined();
    expect(m.next("sonnet", "claude-opus-5-5")).toBeUndefined();
  });

  it("remembers after a restart", async () => {
    const m = seen();
    m.saw("claude-opus-5-6", Date.now());
    m.aliasOpened("opus", "claude-opus-5-6", 1000);
    for (let i = 0; i < 50 && !(await import("node:fs")).existsSync(path.join(dir, "models.json")); i += 1) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 100));
    const again = seen();
    again.load();
    expect(again.opens("opus")?.model).toBe("claude-opus-5-6");
    expect(again.choices(aliases).some((x) => x.id === "claude-opus-5-6")).toBe(true);
  });
});
