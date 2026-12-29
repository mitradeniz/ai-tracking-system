import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CloudView } from "../src/cloud/admin.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { lookAtApp } from "../src/look.ts";
import { DEFAULT_RUNNER } from "../src/runners/providers.ts";

// What a chat learns about the app with `tell look`, and what it does not. With a hub: cloud-open.test.ts.

const TOKEN = "0123456789abcdef0123456789abcdef";
const SECRET = "sk-nobody-else-may-read-this";
let dir: string;
let data: string;
let file: string;
let app: RunningServer;
let key: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aitrack-look-"));
  data = path.join(dir, "data");
  const code = path.join(dir, "code");
  await mkdir(path.join(code, ".git"), { recursive: true });
  await mkdir(path.join(dir, "bin"));
  await writeFile(path.join(dir, "bin", "git"), '#!/bin/sh\ncase "$*" in *"get-url"*) echo "https://github.com/acme/shop.git";; *remote) echo origin;; *) exit 1;; esac\n');
  await chmod(path.join(dir, "bin", "git"), 0o755);
  file = path.join(code, "page.aitrack");
  await writeFile(file, JSON.stringify({ format: "aitrack", version: 1, project: { id: "page", name: "Page" }, agents: [{ id: "a", name: "A" }, { id: "b", name: "B" }], tasks: [{ id: "X", title: "The form", agent: "a" }] }));
  app = await startServer({ port: 0, dataDir: data, projects: [file], watch: false, controlToken: TOKEN, cloud: false, ready: { path: async () => path.join(dir, "bin") } });
  key = app.manager.list()[0]!.key;
  await writeFile(path.join(data, "install.json"), JSON.stringify({ repo: SECRET, commit: "abc1234", installedAt: "2026-12-26T06:43:52Z" }));
});
afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const tell = (...args: string[]) =>
  new Promise<{ code: number; out: string; err: string }>((resolve) => execFile(path.join(data, "tell"), ["look", "--server", app.url, ...args], (e, out, err) => resolve({ code: e ? Number(e.code) : 0, out, err })));
/** Everything in the data folder and the plan, to see that nothing changed. */
const all = async () => {
  const names = (await readdir(data, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
  return Promise.all([...names, file].sort().map(async (f) => `${f} ${createHash("sha256").update(await readFile(f)).digest("hex")}`));
};
const post = (at: string, body: object, headers: Record<string, string>) => fetch(`${app.url}${at}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

describe("tell look", { timeout: 60_000 }, () => {
  it("says how the app is set up, without what is secret, and changes nothing", async () => {
    await app.runs.store.setChat(key, "a", { ...DEFAULT_RUNNER, provider: "claude", model: "opus", workdir: path.join(dir, "gone"), extraArgs: `--key ${SECRET}`, command: SECRET, allowedTools: SECRET, sessionId: SECRET });
    expect((await post("/api/report", { project: "page", task: "X", agent: "a", status: "blocked", reason: "Which colour?" }, { "x-aitrack-token": TOKEN })).status).toBe(201);
    const before = await all();

    const { code, out } = await tell();
    expect(code).toBe(0);
    expect(JSON.parse(out)).toMatchObject({ app: { version: expect.any(String) as string, commit: "abc1234" }, hub: { setUp: false }, projects: [{ id: "page", name: "Page", file, readable: true, tasks: { blocked: 1 } }] });

    const one = await tell("--project", "page");
    const { project } = JSON.parse(one.out) as { project: { chats: Array<{ setUp?: object }> } };
    expect(project).toMatchObject({
      codeFolder: { path: path.dirname(file), exists: true, git: true },
      cowork: false,
      manager: { on: false },
      chats: [{ id: "a", setUp: { program: "claude", model: "opus", folder: { path: path.join(dir, "gone"), exists: false }, ownCommandOrArguments: true } }, { id: "b" }],
      stuck: [{ id: "X", status: "blocked", reason: "Which colour?" }],
    });
    // Nobody set this chat up here: it takes no task.
    expect(project.chats[1]).not.toHaveProperty("setUp");
    for (const text of [out, one.out]) for (const secret of [SECRET, TOKEN, (await readFile(path.join(data, "chat-key"), "utf8")).trim()]) expect(text).not.toContain(secret);
    expect(await all()).toEqual(before);
  });

  it("looks whether the computers are ready, and does not count for the person's approval", async () => {
    const headers = { "x-aitrack-token": TOKEN };
    const seen = (await (await post(`/api/projects/${key}/cowork/check`, {}, headers)).json()) as { at: string };
    const { out } = await tell("--project", "page", "--check");
    const { ready } = JSON.parse(out) as { ready: { here: object } };
    expect(ready).toMatchObject({ here: { repo: "same" }, others: [], offline: true, coworkBlockedBy: [] });
    // What the person saw on their screen is still what they approve.
    expect((await post(`/api/projects/${key}/cowork/apply`, { at: seen.at, changes: [] }, headers)).status).toBe(200);
    // And a chat's look alone turns nothing on.
    await post(`/api/projects/${key}/info`, { cowork: false }, headers);
    await tell("--project", "page", "--check");
    expect((await post(`/api/projects/${key}/cowork/apply`, { at: seen.at, changes: [] }, headers)).status).toBe(409);
  });

  it("answers only who shows the chats' key, and that key opens nothing more than before", async () => {
    // Not the app's token and not a program of this user without the key.
    for (const headers of [{}, { "x-aitrack-token": TOKEN }, { "x-aitrack-proof": "0".repeat(64) }]) expect((await post("/api/look", {}, headers as Record<string, string>)).status).toBe(401);
    const chatKey = (await readFile(path.join(data, "chat-key"), "utf8")).trim();
    for (const at of ["/api/projects", `/api/projects/${key}/info`, "/api/cloud/settings", "/api/cloud/approve", "/api/cloud/projects/open"]) expect((await post(at, {}, { "x-aitrack-token": chatKey })).status, at).toBe(401);
  });

  it("says in words what is wrong with the question, or that the app is closed", async () => {
    expect(await tell("--project", "other")).toMatchObject({ code: 1, out: "", err: expect.stringContaining('No project here is "other". Here are: page.') as string });
    expect(await tell("--check")).toMatchObject({ code: 1, err: expect.stringContaining("--project") as string });
    await app.close();
    expect(await tell()).toMatchObject({ code: 1, out: "", err: "Not seen: the app is not running on this computer\n" });
  });

  it("leaves out every field of the hub that is not named, and does without a hub that does not answer", async () => {
    const view = { configured: true, enabled: true, hub: SECRET, name: "Mini", kid: SECRET, code: SECRET, main: false, access: "full", policy: { a: SECRET }, error: SECRET, newField: SECRET, status: { connected: true, hub: SECRET, kid: SECRET, error: SECRET }, devices: [{ kid: SECRET, name: "Phone", kind: "app", state: "active", online: false, seenAt: 0, trusted: { name: "Phone", by: SECRET } }, { kid: SECRET, name: "Mini", kind: "vault", state: "active" }, { kid: SECRET, name: "Old", kind: "node", state: "revoked" }] } as unknown as CloudView;
    const o = { manager: app.manager, version: "1" };
    const seen = await lookAtApp({ ...o, cloud: { view: async () => view, elsewhere: () => Promise.reject(new Error("no answer")) } }, {});
    expect(JSON.stringify(seen)).not.toContain(SECRET);
    expect(seen).toMatchObject({ computer: "Mini", hub: { on: true, connected: true, mainComputer: false, access: "full", devices: [{ name: "Phone", kind: "phone", trusted: true, online: false, seenAt: "1970-01-01T00:00:00.000Z" }, { name: "Mini", kind: "vault", trusted: false }] }, onHubButNotOpenHere: { unknown: "no answer" } });
    expect(await lookAtApp({ ...o, cloud: { view: () => Promise.reject(new Error("locked")), elsewhere: async () => [] } }, {})).toMatchObject({ hub: { unknown: "locked" }, projects: [{ id: "page" }] });
  });
});
