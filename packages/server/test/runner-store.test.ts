import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_RUNNER } from "../src/runners/providers.ts";
import { RunnerStore } from "../src/runners/store.ts";

// The run settings are kept by names that come from elsewhere: a project's key, a chat, a task, a conversation.

const NAMES = ["__proto__", "constructor", "prototype", "toString", "hasOwnProperty"];
const AT = "2026-01-15T08:20:00.000Z";
const SESSION = "0b2f1c9e-1d2a-4c3b-8e4f-5a6b7c8d9e0f";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aitrack-runner-store-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const opened = async (at = dir) => {
  const store = new RunnerStore(at);
  await store.load();
  return store;
};

/** Every write there is, in one project, for one chat and one task. */
const writeAll = async (s: RunnerStore, key: string, chat: string, task: string) => {
  await s.setChat(key, chat, { ...DEFAULT_RUNNER, provider: "claude" });
  await s.setManager(key, { enabled: true });
  await s.setProject(key, { autoDispatch: true, maxConcurrent: 3, saving: true, closeDone: true, extraDirs: "/tmp/x" });
  await s.setPlaced(key, task, { why: "person" }, () => true);
  await s.setNewChat(key, "project", { provider: "codex" });
  await s.setSessionPrompt(key, chat, SESSION, "h");
  await s.setTaskSession(key, chat, task, SESSION);
  await s.setLater(key, task, { at: AT, by: "person" });
  await s.setWithPerson(key, task, { agent: chat, since: AT });
  await s.setPhoneWords(key, [task], AT);
  await s.setUnheard(key, task, { agent: chat, run: "r", text: "t" });
  await s.setFirstUp(key, [task]);
  await s.setSessionUsage(key, SESSION, { input: 1 });
  await s.addFacts(key, ["Node is there"], { task, agent: chat });
  await s.setSession(key, chat, SESSION);
};
const readAll = (s: RunnerStore, key: string, chat: string, task: string) => ({
  chat: s.chat(key, chat).provider,
  manager: s.project(key).manager.enabled,
  auto: s.project(key).autoDispatch,
  placed: s.project(key).placed?.[task],
  newChat: s.newChat(key).project?.provider,
  prompt: s.sessionPrompt(key, chat),
  session: s.taskSession(key, chat, task),
  later: s.later(key)[task],
  withPerson: s.withPerson(key)[task],
  phoneWords: s.phoneWords(key)[task],
  unheard: s.unheard(key)[task],
  firstUp: s.firstUp(key),
  usage: s.sessionUsage(key, SESSION),
  facts: s.facts(key).map((f) => f.text),
});
const NOTHING = { chat: DEFAULT_RUNNER.provider, manager: false, auto: false, firstUp: [], facts: [] };

/** What every object has, and what the functions have that a name could lead to. */
const shared = () => JSON.stringify([Object.prototype, Object, Function.prototype, Object.prototype.toString, Object.prototype.hasOwnProperty].map((o) => Object.getOwnPropertyNames(o).sort()));

describe("run settings by names that mean something to JavaScript", () => {
  it("change nothing that all objects share, and are kept like any other", async () => {
    const before = shared();
    const plain = path.join(dir, "plain");
    await mkdir(plain);
    const other = await opened(plain);
    await writeAll(other, "k", "a", "T-1");
    for (const name of NAMES) {
      const at = path.join(dir, name);
      await mkdir(at);
      const store = await opened(at);
      try {
        // Nobody wrote anything yet: nothing is there, whatever the name.
        expect(readAll(store, name, name, name), name).toEqual(NOTHING);
        for (const [key, chat, task] of [[name, "a", "T-1"], ["k", name, name], [name, name, name]] as const) {
          await writeAll(store, key, chat, task);
          expect(shared(), `${key} ${chat} ${task}`).toBe(before);
          const said = readAll(store, key, chat, task);
          expect(said).toMatchObject({ chat: "claude", manager: true, auto: true, placed: { why: "person" }, newChat: "codex", prompt: { session: SESSION, hash: "h" }, session: SESSION, later: { at: AT }, withPerson: { agent: chat }, phoneWords: AT, unheard: { run: "r" }, firstUp: [task], usage: { input: 1 }, facts: ["Node is there"] });
          // The same after a restart.
          expect(readAll(await opened(at), key, chat, task)).toEqual(said);
        }
        expect(readAll(store, "another", "a", "T-1")).toEqual(NOTHING);
        expect(({} as Record<string, unknown>).manager).toBeUndefined();
      } finally {
        // Were it so after all, the other tests would not have to bear it.
        for (const k of ["autoDispatch", "maxConcurrent", "chats", "manager", "placed", "newChat", "sessionPrompts", "promptSeen", "saving", "closeDone", "extraDirs", "taskSessions", "sessionUsage", "facts", "firstUp", "later", "withPerson", "phoneWords", "unheard"]) for (const o of [Object.prototype, Object, Object.prototype.toString, Object.prototype.hasOwnProperty]) delete (o as Record<string, unknown>)[k];
      }
    }
  });

  it("are not there before somebody puts them there, and go again", async () => {
    const store = await opened();
    await writeAll(store, "k", "a", "T-1");
    for (const name of NAMES) {
      expect([store.later("k"), store.withPerson("k"), store.phoneWords("k"), store.unheard("k"), store.project("k").chats].some((r) => name in r), name).toBe(false);
      await writeAll(store, "k", name, name);
      await store.setLater("k", name, null);
      expect(await store.setWithPerson("k", name, null)).toBe(true);
      expect(await store.setWithPerson("k", name, null)).toBe(false);
      await store.setPhoneWords("k", [name], null);
      await store.setUnheard("k", name, null);
      await store.forgetTaskSession("k", name, name);
      expect(store.taskSession("k", name, name)).toBeUndefined();
      await store.forgetChatSessions("k", name);
      expect([name in store.later("k"), name in store.withPerson("k"), name in store.phoneWords("k"), name in store.unheard("k")]).toEqual([false, false, false, false]);
    }
    expect(store.later("k")["T-1"]).toEqual({ at: AT, by: "person" });
  });
});

describe("the file of the run settings", () => {
  it("is written as it was read, letter for letter", async () => {
    // As the app writes a chat, its fields in this order.
    const chat = (provider: string, more: object = {}) => ({ provider, access: "edit", session: "keep", ...more, unattended: false, network: false });
    const file = path.join(dir, "runners.json");
    const manager = { enabled: true, provider: "claude", resumeStopped: false, approveDone: true, fullAuto: false, mergeGreen: false, fullAuthority: false };
    const old = {
      version: 1,
      projects: {
        "p-2b": {
          autoDispatch: true,
          maxConcurrent: 4,
          chats: { b: chat("codex"), a: chat("claude", { sessionId: SESSION, sessionProvider: "claude" }) },
          manager,
          sessionPrompts: { a: { session: SESSION, hash: "h" } },
          promptSeen: { [SESSION]: "h" },
          saving: true,
          closeDone: true,
          taskSessions: { a: { "T-2": SESSION, "T-1": SESSION } },
          sessionUsage: { [SESSION]: { input: 5, output: 6 } },
          facts: [{ text: "Node is there", task: "T-1", agent: "a", at: AT }],
          extraDirs: "/tmp/x\n/tmp/y",
          firstUp: ["T-3"],
          later: { "T-4": { at: AT, by: "manager", note: "soon" } },
          withPerson: { "T-5": { agent: "a", since: AT, kept: true } },
          placed: { "T-6": { why: "person", computer: "d_x" } },
          phoneWords: { "T-7": AT },
          unheard: { "T-8": { agent: "a", run: "r", text: "t", began: true } },
        },
        "p-1a": { autoDispatch: false, maxConcurrent: 2, chats: {}, manager },
      },
      atOnce: 3,
    };
    const text = JSON.stringify(old, null, 2) + "\n";
    await writeFile(file, text);
    const store = await opened();
    await store.setAtOnce(3);
    expect(await readFile(file, "utf8")).toBe(text);
  });
});
