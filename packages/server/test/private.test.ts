import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectFileSchema, serializeProject } from "@aitrack/core";
import { startServer, type RunningServer } from "../src/index.ts";
import { closeDataFolder } from "../src/private.ts";
import { ModelsSeen } from "../src/runners/models.ts";
import { terminalScript } from "../src/runners/terminal.ts";
import { writeFileAtomic, writePrivateAtomic } from "../src/store.ts";

// Other users of the computer do not read the projects from the app's files either.

// No question to the person's own shell where programs are: it may take seconds.
process.env.AITRACK_NO_LOGIN_SHELL = "1";

const project = ProjectFileSchema.parse({
  format: "aitrack",
  version: 1,
  project: { id: "demo", name: "Demo" },
  agents: [{ id: "a", name: "Agent A", tool: "claude" }],
  prompts: { p: { body: "Do it." } },
  tasks: [{ id: "T1", title: "One", agent: "a", prompts: ["p"] }],
});

let dir: string;
let data: string;
let app: RunningServer | undefined;
let before: number;
beforeEach(async () => {
  // As on most computers: a new file is readable for everybody unless it says otherwise.
  before = process.umask(0o022);
  dir = await mkdtemp(path.join(tmpdir(), "aitrack-private-"));
  data = path.join(dir, "data");
});
afterEach(async () => {
  await app?.close();
  app = undefined;
  process.umask(before);
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const rights = async (at: string) => ((await lstat(at)).mode & 0o777).toString(8);
/** Everything in a folder with its rights, links left out. */
async function all(at: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const name of (await readdir(at, { recursive: true })).sort()) {
    const s = await lstat(path.join(at, name));
    if (!s.isSymbolicLink()) out[name] = (s.mode & 0o777).toString(8);
  }
  return out;
}
const put = async (name: string, mode: number, text = "{}") => {
  const file = path.join(data, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
  await chmod(file, mode);
  return file;
};
const start = async (projects: string[] = []) => {
  app = await startServer({ port: 0, dataDir: data, projects, watch: false, cloud: false });
  return app;
};
const post = async (at: string, body: unknown, method = "POST") => {
  const res = await fetch(`${app!.url}${at}`, { method, headers: { "content-type": "application/json", "x-aitrack-token": app!.controlToken }, body: JSON.stringify(body) });
  expect(res.status, `${at}: ${await res.clone().text()}`).toBeLessThan(300);
};

describe("a new data folder", () => {
  it("is for its user only, with all that the app writes into it", async () => {
    const file = path.join(dir, "demo.aitrack");
    await writeFile(file, serializeProject(project));
    await start([file]);
    const key = app!.manager.list()[0]!.key;
    await post(`/api/projects/${key}/events`, { task: "T1", type: "progress", message: "Working" });
    await post(`/api/projects/${key}/runners`, { maxConcurrent: 2 });
    await post(`/api/projects/${key}/runners/a`, { runner: { provider: "custom", command: "echo hello", workdir: dir } });
    await post(`/api/projects/${key}/manager/notes`, { text: "Red buttons" });
    await post(`/api/projects/${key}/tasks/T1/run`, {});
    new ModelsSeen(path.join(data, "models.json")).saw("claude-opus-5-5", Date.now());
    const want = ["registry.json", "runners.json", "app-key", "chat-key", "tell", "tell.mjs", "models.json", `events/${key}.jsonl`, "runs/active.json"];
    await vi.waitFor(() => {
      for (const f of want) expect(existsSync(path.join(data, f)), f).toBe(true);
      expect(app!.runs.activeTotal()).toBe(0);
    }, 10_000);
    expect(await rights(data)).toBe("700");
    const found = await all(data);
    expect(Object.keys(found).some((f) => f.endsWith(".log"))).toBe(true);
    // A folder, and the program chats start, can be opened and started; nothing else.
    for (const [name, mode] of Object.entries(found)) expect(mode, name).toBe(name === "tell" || (await stat(path.join(data, name))).isDirectory() ? "700" : "600");
    // The project's own file is as it was.
    expect(await rights(file)).toBe("644");
    // Longer than the wait above, which says what is missing.
  }, 20_000);

  it("gets the launcher's files closed too", async () => {
    await mkdir(data);
    const pid = path.join(data, "r.pid");
    const script = terminalScript({ cwd: data, binary: "/usr/bin/true", args: [], promptFile: path.join(data, "r.prompt"), path: process.env.PATH!, env: {}, title: "t", pidFile: pid });
    await writeFile(path.join(data, "r.prompt"), "x");
    await writeFile(path.join(data, "r.command"), script);
    // What the chat makes afterwards keeps the usual rights.
    await writeFile(path.join(data, "run.sh"), script.replace(/^exec .*$/m, `touch ${path.join(data, "made-by-chat")}`));
    execFileSync("/bin/bash", [path.join(data, "run.sh")], { stdio: "ignore" });
    expect(readFileSync(pid, "utf8")).toMatch(/^\d+\n$/);
    expect(await rights(pid)).toBe("600");
    expect(await rights(path.join(data, "made-by-chat"))).toBe("644");
  });
});

describe("a data folder from before", () => {
  it("is closed when the app starts, and what is in it goes on", async () => {
    const file = path.join(dir, "demo.aitrack");
    await writeFile(file, serializeProject(project));
    await start([file]);
    const key = app!.manager.list()[0]!.key;
    await post(`/api/projects/${key}/events`, { task: "T1", type: "progress", message: "Working" });
    await app!.close();
    // As the version before left it.
    for (const [name] of Object.entries(await all(data))) await chmod(path.join(data, name), (await stat(path.join(data, name))).isDirectory() ? 0o755 : 0o644);
    await chmod(data, 0o755);
    await put("manager/images/p-1/img.png", 0o644);
    await put("cloud/config.json", 0o644);
    await put("install.json", 0o664);
    await put("registry.json.12.1794782118647.3.tmp", 0o644);
    await put("runs/terminal/r.command", 0o755);

    await start();
    expect(await rights(data)).toBe("700");
    for (const [name, mode] of Object.entries(await all(data))) {
      const own = name === "tell" || name.endsWith(".command") || (await stat(path.join(data, name))).isDirectory();
      expect(mode, name).toBe(own ? "700" : "600");
    }
    expect(app!.manager.detail(key).events.map((e) => e.message)).toEqual(["Working"]);
  });

  it("keeps the rights of projects' files and of what is not the app's", async () => {
    const mine = await put("example/landing.aitrack", 0o644);
    const code = await put("example/code/index.html", 0o644);
    const top = await put("plan.aitrack", 0o664);
    const among = await put("events/plan.aitrack", 0o640);
    const other = await put("notes.txt", 0o644);
    const theirs = await put("electron/Preferences", 0o644);
    expect(await closeDataFolder(data)).toEqual([]);
    expect(await Promise.all([mine, code, top, among, other, theirs].map(rights))).toEqual(["644", "644", "664", "640", "644", "644"]);
    // The folder around them is closed, so nobody else gets there.
    expect(await Promise.all([data, path.join(data, "example"), path.join(data, "electron"), path.join(data, "events")].map(rights))).toEqual(["700", "700", "700", "700"]);
  });

  it("follows no link out of it", async () => {
    const outside = path.join(dir, "outside");
    await mkdir(path.join(outside, "deep"), { recursive: true });
    await writeFile(path.join(outside, "deep", "file.txt"), "x");
    await chmod(outside, 0o755);
    await mkdir(path.join(data, "runs"), { recursive: true });
    await symlink(outside, path.join(data, "events"));
    await symlink(outside, path.join(data, "runs", "link"));
    await symlink(path.join(outside, "deep", "file.txt"), path.join(data, "registry.json"));
    await symlink(path.join(outside, "gone"), path.join(data, "runners.json"));
    expect(await closeDataFolder(data)).toEqual([]);
    expect(await rights(outside)).toBe("755");
    expect(await all(outside)).toEqual({ deep: "755", "deep/file.txt": "644" });
    // A data folder that is reached through a link is the one the link names.
    await symlink(data, path.join(dir, "link"));
    await chmod(data, 0o755);
    await closeDataFolder(path.join(dir, "link"));
    expect(await rights(data)).toBe("700");
  });
});

describe("rights that cannot be changed", () => {
  it("do not keep the app from starting", async () => {
    await put("registry.json", 0o644, '{"projects":[]}');
    const fs = await import("node:fs/promises");
    const said = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // Nothing on this computer refuses its owner, so the system's answer is played.
    vi.resetModules();
    vi.doMock("node:fs/promises", () => ({
      ...fs,
      chmod: async (at: string) => {
        throw Object.assign(new Error(`EPERM: operation not permitted, chmod '${at}'`), { code: "EPERM" });
      },
    }));
    try {
      const { startServer: startHere } = await import("../src/index.ts");
      app = await startHere({ port: 0, dataDir: data, watch: false, cloud: false });
      expect((await fetch(`${app.url}/api/health`)).status).toBe(200);
      expect(said.mock.calls.flat().join("\n")).toContain("rights could not be changed");
    } finally {
      vi.doUnmock("node:fs/promises");
      vi.resetModules();
      said.mockRestore();
    }
    expect(await rights(path.join(data, "registry.json"))).toBe("644");
  });
});

describe("a project's file", () => {
  it("keeps its rights when the app changes it, inside the data folder too", async () => {
    for (const [at, mode] of [[path.join(dir, "shared.aitrack"), 0o664], [path.join(dir, "own.aitrack"), 0o600], [path.join(data, "example", "inside.aitrack"), 0o644]] as const) {
      await mkdir(path.dirname(at), { recursive: true });
      await writeFile(at, serializeProject(project));
      await chmod(at, mode);
      await start([at]);
      const key = app!.manager.list().find((p) => p.filePath === at)!.key;
      await post(`/api/projects/${key}/info`, { name: "Renamed" });
      expect(await readFile(at, "utf8")).toContain("Renamed");
      expect(await rights(at), at).toBe(mode.toString(8));
      await app!.close();
      app = undefined;
    }
  });

  it("is new with the usual rights, and the app's own with none for others", async () => {
    await writeFileAtomic(path.join(dir, "new", "a.aitrack"), "{}");
    expect([await rights(path.join(dir, "new")), await rights(path.join(dir, "new", "a.aitrack"))]).toEqual(["755", "644"]);
    const own = path.join(dir, "own", "state.json");
    await writePrivateAtomic(own, "{}");
    expect([await rights(path.dirname(own)), await rights(own)]).toEqual(["700", "600"]);
    await chmod(own, 0o644);
    await writePrivateAtomic(own, "{}");
    expect(await rights(own)).toBe("600");
  });
});
