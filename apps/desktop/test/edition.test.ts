import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, type RunningServer } from "@aitrack/server";
import { EditionError, editionOf, firstProject, isAt, separateEnv, TEST_FLAG } from "../src/edition.ts";

const EXAMPLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../examples/landing-page.aitrack");
const TEST = ["electron", ".", TEST_FLAG];

let home: string;
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "aitrack-edition-"));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe("what is the tracker's own page", () => {
  it("goes by the whole address, not by how it begins", () => {
    const at = "http://127.0.0.1:4317";
    for (const url of [at, `${at}/`, `${at}/?mini=1`, `${at}/#token=x`]) expect(isAt(url, at), url).toBe(true);
    for (const url of [`${at}0/`, `${at}@evil.example/`, `${at}.evil.example/`, "https://127.0.0.1:4317/", "http://localhost:4317/", "file:///x", "about:blank", ""]) expect(isAt(url, at), url).toBe(false);
    // Before there is one, nothing is.
    for (const url of ["", "about:blank", `${at}/`]) expect(isAt(url, ""), url).toBe(false);
  });
});

describe("which app this is", () => {
  it("leaves the normal app as it was", () => {
    expect(editionOf(["electron", "."], {}, home, "darwin")).toEqual({ test: false, name: "AI Tracking System", dataDir: path.join(home, ".aitrack"), port: 4317, keychain: true });
    expect(editionOf(["electron", "."], { AITRACK_DATA_DIR: "/data", AITRACK_PORT: "5000" }, home)).toMatchObject({ test: false, dataDir: "/data", port: 5000 });
  });

  it("gives the test version its own data, port, name and Electron data", () => {
    const dataDir = path.join(home, ".aitrack-test");
    expect(editionOf(TEST, {}, home)).toEqual({ test: true, name: "AI Tracking System TEST", dataDir, port: 4417, userData: path.join(dataDir, "electron"), keychain: false });
    // A second one beside it: Electron's lock lies in its data folder, so they do not meet.
    const other = path.join(home, "other");
    expect(editionOf(TEST, { AITRACK_DATA_DIR: other, AITRACK_PORT: "4500" }, home)).toMatchObject({ dataDir: other, port: 4500, userData: path.join(other, "electron") });
  });

  it("keeps the cloud keys in the Mac's Keychain, and a try-out's out of the person's own", () => {
    const at = (argv: string[], platform: string, AITRACK_KEYCHAIN?: string) => editionOf(argv, { AITRACK_KEYCHAIN }, home, platform).keychain;
    expect(at(["electron", "."], "darwin")).toBe(true);
    expect(at(["electron", "."], "linux")).toBe(false);
    expect(at(TEST, "darwin")).toBe(false);
    expect(at(TEST, "darwin", "/tmp/try.keychain-db")).toBe("/tmp/try.keychain-db");
    expect(at(TEST, "linux", "/tmp/try.keychain-db")).toBe(false);
  });

  it("never opens the installed app's data, however the folder is named", () => {
    const installed = path.join(home, ".aitrack");
    mkdirSync(installed);
    symlinkSync(installed, path.join(home, "link"));
    for (const dir of [installed, `${installed}/`, path.join(installed, "test"), path.join(home, "x", "..", ".aitrack"), path.join(home, "link"), path.join(home, "link", "new", "folder")]) {
      expect(() => editionOf(TEST, { AITRACK_DATA_DIR: dir }, home), dir).toThrow(EditionError);
    }
    // Also before the installed app ran for the first time.
    rmSync(installed, { recursive: true });
    expect(() => editionOf(TEST, { AITRACK_DATA_DIR: installed }, home)).toThrow(EditionError);
    expect(editionOf(TEST, { AITRACK_DATA_DIR: path.join(home, ".aitrack-2") }, home).test).toBe(true);
  });

  it("never takes a port from which it could reach the installed app's", () => {
    // The server tries ten ports, from the given one up.
    for (const port of ["4317", "4308", "4312", "80", "65530", "abc", "44.5"]) expect(() => editionOf(TEST, { AITRACK_PORT: port }, home), port).toThrow(EditionError);
    for (const port of ["4307", "4318", "4417"]) expect(editionOf(TEST, { AITRACK_PORT: port }, home).port).toBe(Number(port));
  });

  it("forgets who started it, and keeps what the person set", () => {
    const env: Record<string, string | undefined> = {
      AITRACK_SERVER: "http://127.0.0.1:4317",
      AITRACK_PROJECT: "real",
      AITRACK_CHAT: "real-chat",
      AITRACK_TASK: "R-1",
      AITRACK_RUN: "r-1",
      AITRACK_PORT: "4500",
      CLAUDECODE: "1",
      CLAUDE_CODE_SESSION_ID: "s",
      CLAUDE_CODE_MESSAGING_SOCKET: "/tmp/s",
      CLAUDE_CODE_USE_BEDROCK: "1",
      CLAUDE_CONFIG_DIR: "/c",
      ANTHROPIC_API_KEY: "k",
      PATH: "/bin",
    };
    separateEnv(env, editionOf(TEST, {}, home));
    expect(env).toEqual({ AITRACK_DATA_DIR: path.join(home, ".aitrack-test"), CLAUDE_CODE_USE_BEDROCK: "1", CLAUDE_CONFIG_DIR: "/c", ANTHROPIC_API_KEY: "k", PATH: "/bin" });
  });
});

describe("the project it opens the first time", () => {
  it("is a copy of the example, made once", () => {
    const dataDir = path.join(home, "data");
    const before = readFileSync(EXAMPLE, "utf8");
    const copy = firstProject(dataDir, EXAMPLE)!;
    expect(copy.startsWith(dataDir)).toBe(true);
    expect(readFileSync(copy, "utf8")).toBe(before);
    // Closed before it was in the list: what is there is opened, not written over.
    writeFileSync(copy, "changed");
    expect(firstProject(dataDir, EXAMPLE)).toBe(copy);
    expect(readFileSync(copy, "utf8")).toBe("changed");
    expect(readFileSync(EXAMPLE, "utf8")).toBe(before);
    // Once it has a list, the projects are the person's: a removed example does not come back.
    writeFileSync(path.join(dataDir, "registry.json"), '{"projects":[]}');
    rmSync(copy);
    expect(firstProject(dataDir, EXAMPLE)).toBeNull();
    expect(existsSync(copy)).toBe(false);
  });
});

/** Every file below a folder with its content, size and time of change. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
    const file = path.join(dir, name);
    const s = statSync(file);
    out[name] = s.isDirectory() ? "folder" : `${s.mtimeMs} ${readFileSync(file, "utf8")}`;
  }
  return out;
}

// Chats start through a shell here, as they do on macOS and Linux.
describe.skipIf(process.platform === "win32")("beside the installed app", () => {
  const saved = { ...process.env };
  let running: RunningServer | undefined;
  /** Stands in for the installed app's server: nothing may arrive here. */
  let installed: Server;
  let installedUrl: string;
  const arrived: string[] = [];

  const listen = (server: Server, port = 0) =>
    new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
    });

  beforeEach(async () => {
    arrived.length = 0;
    installed = createServer((req, res) => {
      arrived.push(req.url ?? "");
      res.end("{}");
    });
    installedUrl = `http://127.0.0.1:${await listen(installed)}`;
    // The installed app's data, with the same example open and a chat set to run by itself.
    const data = path.join(home, ".aitrack");
    mkdirSync(path.join(data, "events"), { recursive: true });
    writeFileSync(path.join(data, "registry.json"), JSON.stringify({ projects: [{ key: "p-real", filePath: "/real.aitrack", addedAt: "2026-01-01T00:00:00Z" }] }));
    writeFileSync(path.join(data, "control-token"), "a".repeat(48));
    writeFileSync(path.join(data, "runners.json"), "{}");
    // Started by one of its chats.
    Object.assign(process.env, { HOME: home, AITRACK_SERVER: installedUrl, AITRACK_PROJECT: "landing-page", AITRACK_CHAT: "claude-a", AITRACK_TASK: "T-02", AITRACK_RUN: "r-real", AITRACK_NO_LOGIN_SHELL: "1" });
  });
  afterEach(async () => {
    await running?.close();
    running = undefined;
    await new Promise((r) => installed.close(r));
    for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
    Object.assign(process.env, saved);
  });

  /** Starts the test version's server the way the app does. */
  async function open(): Promise<string> {
    const edition = editionOf(TEST, process.env);
    separateEnv(process.env, edition);
    const example = firstProject(edition.dataDir, EXAMPLE);
    running = await startServer({ port: edition.port, dataDir: edition.dataDir, projects: example ? [example] : [], watch: false });
    process.env.AITRACK_SERVER = running.url;
    return running.manager.list()[0]!.key;
  }

  /** A task that can start now, and its chat. */
  function ready(key: string): { task: string; chat: string } {
    const first = running!.manager.detail(key).board!.tasks.find((t) => t.dispatchable)!;
    return { task: first.id, chat: running!.manager.context(key).board.byId.get(first.id)!.task.agent };
  }

  async function post(urlPath: string, body: unknown) {
    const res = await fetch(`${running!.url}${urlPath}`, { method: "POST", headers: { "content-type": "application/json", "x-aitrack-token": running!.controlToken }, body: JSON.stringify(body) });
    const json = await res.json();
    expect(res.status, JSON.stringify(json)).toBeLessThan(300);
    return json;
  }

  it("runs a chat that reports to its own port, also through the person's own hook, and leaves ~/.aitrack alone", async () => {
    const before = snapshot(path.join(home, ".aitrack"));
    const example = readFileSync(EXAMPLE, "utf8");
    const key = await open();
    const { url, port } = running!;
    expect(port).not.toBe(4317);

    // The chat: keeps its prompt and variables, fires a hook pasted from the installed app's
    // settings, then sends its report to the address the prompt gives.
    const { hooks } = running!.runs.state(key);
    const personal = JSON.parse(hooks!.claude.replaceAll(url, installedUrl)).hooks.Stop[0].hooks[0].command as string;
    const seen = path.join(home, "seen.json");
    const cli = path.join(home, "chat.mjs");
    writeFileSync(
      cli,
      `#!${process.execPath}
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
let prompt = "";
for await (const c of process.stdin) prompt += c;
const hook = execFileSync("sh", ["-c", ${JSON.stringify(personal.replace(">/dev/null 2>&1 || true", ""))}], { input: JSON.stringify({ hook_event_name: "Stop", session_id: "s", cwd: process.cwd() }), encoding: "utf8" });
const command = /^'.*' report --server \\S+/m.exec(prompt)[0];
const to = /https?:\\/\\/\\S+/.exec(command)[0];
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("AITRACK_")));
writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ prompt, env, hook, to, cwd: process.cwd() }));
const report = { project: env.AITRACK_PROJECT, task: env.AITRACK_TASK, agent: env.AITRACK_CHAT, status: "done", summary: "ok", verify: "ok" };
execFileSync("sh", ["-c", command], { input: JSON.stringify(report) });
`,
    );
    chmodSync(cli, 0o755);
    const hooked: unknown[] = [];
    const hook = running!.runs.hook.bind(running!.runs);
    running!.runs.hook = (signal) => (hooked.push(signal), hook(signal));
    const { task, chat } = ready(key);
    await post(`/api/projects/${key}/runners/${chat}`, { runner: { provider: "codex", binary: cli } });
    await post(`/api/projects/${key}/tasks/${task}/run`, {});
    await expect.poll(() => running!.manager.context(key).board.byId.get(task)!.status, { timeout: 15_000 }).toBe("done");

    const told = JSON.parse(readFileSync(seen, "utf8"));
    expect(told.to).toBe(url);
    expect(told.prompt).not.toContain(":4317");
    expect(told.env).toMatchObject({ AITRACK_SERVER: url, AITRACK_CHAT: chat, AITRACK_TASK: task, AITRACK_DATA_DIR: path.join(home, ".aitrack-test") });
    expect(told.env.AITRACK_RUN).not.toBe("r-real");
    // Its own tracker got the hook, with its own key, and it says nothing to the chat.
    expect(told.hook).toBe("");
    expect(hooked).toEqual([expect.objectContaining({ event: "stop", runId: told.env.AITRACK_RUN })]);
    expect(told.cwd).toContain(".aitrack-test");

    await running!.close();
    running = undefined;
    expect(arrived).toEqual([]);
    expect(snapshot(path.join(home, ".aitrack"))).toEqual(before);
    expect(readFileSync(EXAMPLE, "utf8")).toBe(example);
  });

  it("opens Terminal windows whose hooks go to its own port", async () => {
    const key = await open();
    const scripts: string[] = [];
    running!.runs.terminalPlatform = "darwin";
    running!.runs.pythonHere = () => true;
    running!.runs.openTerminal = async (_app, file) => void scripts.push(readFileSync(file, "utf8"));
    const { task, chat } = ready(key);
    await post(`/api/projects/${key}/runners/${chat}`, { runner: { provider: "claude", binary: process.execPath, terminal: true } });
    await post(`/api/projects/${key}/tasks/${task}/run`, {});
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toContain(`hook --tool claude --server`);
    expect(scripts[0]).toContain(`permission --tool claude --server`);
    expect(scripts[0]).toContain(`export AITRACK_SERVER='${running!.url}'`);
    expect(scripts[0]).not.toContain(":4317");
    expect(scripts[0]).not.toContain(installedUrl);
  });

  it("takes the next port when its own is taken, and tells the chats that one", async () => {
    const taken = createServer();
    let port = 4700;
    while (!(await listen(taken, port).catch(() => 0))) port += 1;
    try {
      process.env.AITRACK_PORT = String(port);
      const key = await open();
      expect(running!.port).toBeGreaterThan(port);
      expect(running!.manager.taskPrompt(key, ready(key).task)).toContain(`tell' report --server http://127.0.0.1:${running!.port} `);
      expect(running!.manager.detail(key).serverUrl).toBe(running!.url);
    } finally {
      await new Promise((r) => taken.close(r));
    }
  });
});
