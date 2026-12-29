import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, type RunningServer } from "../src/index.ts";
import { ChatsUser } from "../src/runners/chats-user.ts";
import { shq, terminalScript } from "../src/runners/terminal.ts";
import { TerminalWindows } from "../src/runners/windows.ts";
import { hasPython, startWay, type Way } from "./chats-way.ts";

/**
 * A project whose chats run as a macOS user of their own (docs/chats-user.md), with the example project. Both users
 * are this one here: what is shown is that the app takes the other way, stops on it and comes back from it, and never
 * starts a chat as the person when that way is not there.
 */
process.env.AITRACK_NO_LOGIN_SHELL = "1";
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const TOKEN = "0123456789abcdef0123456789abcdef";
const me = process.getuid?.() ?? -1;

let dir: string;
let place: string;
let code: string;
let running: RunningServer;
let way: Way;
let key: string;
let seen: string;

const call = async (method: string, at: string, body?: unknown) => {
  const res = await fetch(`http://127.0.0.1:${running.port}${at}`, { method, headers: { "x-aitrack-token": TOKEN, ...(body !== undefined && { "content-type": "application/json" }) }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  return { status: res.status, json: (await res.json()) as any };
};
const until = async (what: () => Promise<boolean> | boolean, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await what()) return;
  throw new Error(`Timed out: ${what}`);
};
const runners = async () => (await call("GET", `/api/projects/${key}/runners`)).json;
const own = (on: boolean) => call("POST", `/api/projects/${key}/chats-user`, { on });
const starts = () => (existsSync(seen) ? readFileSync(seen, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** A chat's program that writes down how it was started, and works on when "slow" lies in its folder. */
const AGENT = (out: string) => `#!${process.execPath}
const fs = require("node:fs");
let stdin = "";
process.stdin.on("data", (c) => (stdin += c)).on("end", () => {
  if (process.argv.includes("--help")) return;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(AITRACK_|GH_|ANTHROPIC_)/.test(k)));
  fs.appendFileSync(${JSON.stringify(out)}, JSON.stringify({ pid: process.pid, parent: process.ppid, cwd: process.cwd(), args: process.argv.slice(2), stdin, env }) + "\\n");
  console.log(JSON.stringify({ type: "thread.started", thread_id: "conv-" + process.pid }));
  if (fs.existsSync("slow")) return setInterval(() => undefined, 1000);
  const task = process.env.AITRACK_TASK;
  const said = "\`\`\`aitrack-report\\n" + JSON.stringify({ project: process.env.AITRACK_PROJECT, task, agent: process.env.AITRACK_CHAT, status: "review", summary: "made" }) + "\\n\`\`\`";
  console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: said } }));
  console.log(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }));
});
`;

describe.skipIf(!hasPython)("a project whose chats run as their own user", () => {
  let chat: string;
  let tasks: string[];

  beforeEach(async () => {
    dir = realpathSync(await mkdtemp(path.join(tmpdir(), "cua-")));
    place = path.join(dir, "place");
    code = path.join(dir, "code");
    seen = path.join(dir, "seen");
    await mkdir(code);
    await writeFile(path.join(dir, "agent"), AGENT(seen), { mode: 0o755 });
    way = await startWay(dir);
    const file = path.join(dir, "landing-page.aitrack");
    await copyFile(path.join(root, "examples/landing-page.aitrack"), file);
    running = await startServer({ port: 0, dataDir: path.join(dir, "data"), projects: [file], watch: false, controlToken: TOKEN, ownCaller: async () => true });
    // The person has another id here, as both ends are one user.
    way.use(running.runs, path.join(dir, "data"));
    key = running.manager.list()[0]!.key;
    const board = (await call("GET", `/api/projects/${key}`)).json;
    const ready = board.board.tasks.filter((t: any) => t.status === "ready");
    chat = ready[0].task?.agent ?? running.manager.context(key).project.tasks.find((t) => t.id === ready[0].id)!.agent;
    tasks = [ready[0].id];
    expect((await call("POST", `/api/projects/${key}/runners/${chat}`, { runner: { provider: "codex", binary: path.join(dir, "agent"), workdir: code } })).status).toBe(200);
  });
  afterEach(async () => {
    await running.close();
    way.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  const send = () => call("POST", `/api/projects/${key}/tasks/${tasks[0]}/run`, {});
  const quiet = () => until(() => running.runs.activeTotal() === 0);

  it("changes nothing while it is off", async () => {
    expect((await runners()).settings).toMatchObject({ chatsUser: false, chatsUserHere: true });
    expect((await send()).status).toBeLessThan(300);
    await quiet();
    const [run] = starts();
    // The app itself started it, and it reports with what lies in the data folder.
    expect(run.parent).toBe(process.pid);
    expect(run.env.AITRACK_CHAT_KEY_FILE).toBe(path.join(dir, "data", "chat-key"));
    expect(run.stdin).toContain(path.join(dir, "data", "tell"));
    expect(existsSync(path.join(place, "for-chats")) && (await stat(path.join(place, "for-chats"))).isDirectory()).toBe(true);
    expect(starts()).toHaveLength(1);
  });

  it("starts chats through as-chats, with nothing of the person's, and reads their report", async () => {
    process.env.GH_TOKEN = "made-up";
    try {
      expect(await own(true)).toMatchObject({ status: 200, json: { chatsUser: true } });
      expect((await send()).status).toBeLessThan(300);
      await quiet();
    } finally {
      delete process.env.GH_TOKEN;
    }
    const [run] = starts();
    expect(run.parent).not.toBe(process.pid);
    expect(run.cwd).toBe(code);
    expect(run.env).not.toHaveProperty("GH_TOKEN");
    expect(run.env).toMatchObject({ AITRACK_CHAT: chat, AITRACK_TASK: tasks[0] });
    const files = path.dirname(run.env.AITRACK_CHAT_KEY_FILE);
    expect(files.startsWith(path.join(place, "for-chats") + path.sep)).toBe(true);
    // The prompt names nothing in the person's data folder.
    expect(run.stdin).toContain(path.join(files, "tell"));
    expect(run.stdin).not.toContain(path.join(dir, "data"));
    // They may read these, and not write them; the app's own key is not among them.
    const mode = async (name: string) => ((await stat(path.join(files, name))).mode & 0o777).toString(8);
    expect([await mode("."), await mode("tell"), await mode("tell.mjs"), await mode("chat-key")]).toEqual(["750", "750", "640", "640"]);
    expect(existsSync(path.join(files, "app-key"))).toBe(false);
    const r = (await runners()).runs[0];
    expect(r).toMatchObject({ chatsUser: true, state: "finished" });
    expect((await call("GET", `/api/runs/${r.id}/log`)).json.lines.join("\n")).toContain("as the macOS user");
    expect((await call("GET", `/api/projects/${key}`)).json.board.tasks.find((t: any) => t.id === tasks[0]).status).toBe("review");
    // What it reports with works from there.
    const report = JSON.stringify({ project: run.env.AITRACK_PROJECT, task: tasks[0], agent: chat, status: "progress", summary: "told" });
    const told = spawn(path.join(files, "tell"), ["report", "--server", run.env.AITRACK_SERVER, report], { env: { PATH: process.env.PATH } });
    let answer = "";
    told.stdout.on("data", (c) => (answer += c));
    await new Promise((r) => told.on("close", r));
    expect(JSON.parse(answer)).toMatchObject({ ok: true });
  });

  it("starts a command of the person's own there too, and says when a program is missing", async () => {
    const set = (runner: object) => call("POST", `/api/projects/${key}/runners/${chat}`, { runner: { workdir: code, binary: "", ...runner } });
    await own(true);
    await set({ provider: "custom", command: "sh -c 'echo by $AITRACK_CHAT'" });
    expect((await send()).status).toBeLessThan(300);
    await quiet();
    const { id } = (await runners()).runs[0];
    expect((await call("GET", `/api/runs/${id}/log`)).json.lines.join("\n")).toContain(`by ${chat}`);
    await set({ provider: "custom", command: "no-such-program" });
    expect(await send()).toMatchObject({ status: 400, json: { error: expect.stringContaining("was not found for the chats' own macOS user (no-such-program)") } });
  });

  it("stops a chat there", async () => {
    await writeFile(path.join(code, "slow"), "");
    await own(true);
    const { json } = await send();
    await until(() => starts().length === 1);
    const [run] = starts();
    // The setting stays as it is while one works.
    expect(await own(false)).toMatchObject({ status: 409 });
    expect(alive(run.pid)).toBe(true);
    expect((await call("POST", `/api/runs/${json.id ?? json.run?.id}/stop`, {})).status).toBeLessThan(300);
    await quiet();
    await until(() => !alive(run.pid));
  });

  it.each([["on", true], ["off", false]] as const)("ends the record of a Terminal window that is stopped, with the setting %s", { timeout: 40_000 }, async (_name, on) => {
    // The launcher as Terminal would run it, in a terminal of its own: the real relay, and as-chats when it is on.
    const program = path.join(dir, "claude");
    await writeFile(program, `#!/bin/sh\ncase "$*" in *--help*|*--version*) exit 0;; esac\necho $$ > ${shq(path.join(dir, "session"))}\nwhile :; do sleep 0.2; done\n`, { mode: 0o755 });
    let terminal: ChildProcess | undefined;
    running.runs.terminalPlatform = "darwin";
    running.runs.pythonHere = () => true;
    running.runs.windowGapMs = 0;
    running.runs.openTerminal = async (_app, file) => {
      terminal = spawn("python3", ["-c", "import pty, sys; pty.spawn(['/bin/bash', sys.argv[1]])", file], { stdio: "ignore" });
    };
    await own(on);
    expect((await call("POST", `/api/projects/${key}/runners/${chat}`, { runner: { provider: "claude", binary: program, workdir: code, terminal: true } })).status).toBe(200);
    try {
      expect((await send()).status).toBeLessThan(300);
      await until(() => existsSync(path.join(dir, "session")), 20_000);
      // The launcher looks for the relay's Python where a Mac has it.
      if (process.platform === "darwin") await until(() => running.runs.terminals.of(key, chat)?.relay === true, 20_000);
      expect(way.went().some((l) => l.includes(program))).toBe(on);
      const { id, state } = (await runners()).runs[0];
      expect(state).toBe("terminal");
      const session = Number(await readFile(path.join(dir, "session"), "utf8"));
      expect(alive(session)).toBe(true);
      // The watch over the windows looks once a second: here it comes too late to see the window end.
      const watch = running.runs as unknown as { windowTicking: boolean };
      await until(() => !watch.windowTicking);
      watch.windowTicking = true;
      expect((await call("POST", `/api/runs/${id}/stop`, {})).status).toBeLessThan(300);
      await until(() => running.runs.terminals.list().length === 0, 15_000);
      await until(() => !alive(session));
      expect((await runners()).runs[0]).toMatchObject({ id, state: "stopped" });
      expect(running.runs.activeTotal()).toBe(0);
    } finally {
      terminal?.kill("SIGKILL");
    }
  });

  it("never starts a chat as the person when the way is not there", async () => {
    await own(true);
    await way.breaks();
    expect(await send()).toMatchObject({ status: 409, json: { error: expect.stringContaining("does not answer") } });
    await way.breaks(true);
    expect(await send()).toMatchObject({ status: 409, json: { error: expect.stringContaining("not set up") } });
    // Not with a user that is the person after all, either.
    running.runs.chatsUser = new ChatsUser(path.join(dir, "data"), place, me);
    expect((await send()).status).toBe(409);
    expect(starts()).toHaveLength(0);
    // It can be taken back all the same.
    expect(await own(false)).toMatchObject({ status: 200, json: { chatsUser: false } });
    expect((await send()).status).toBeLessThan(300);
    await quiet();
    expect(starts()).toHaveLength(1);
  });

  it("gives each user its own conversations, and the old ones back", async () => {
    const { store } = running.runs;
    await store.setSession(key, chat, "before");
    await store.setTaskSession(key, chat, tasks[0]!, "before");
    await own(true);
    expect(store.chat(key, chat).sessionId).toBeUndefined();
    expect(store.taskSession(key, chat, tasks[0]!)).toBeUndefined();
    await send();
    await quiet();
    const there = store.chat(key, chat).sessionId;
    expect(there).toMatch(/^conv-/);
    await own(false);
    expect(store.chat(key, chat).sessionId).toBe("before");
    expect(store.taskSession(key, chat, tasks[0]!)).toBe("before");
    // Kept over a restart of the app, and the other way round too.
    const saved = JSON.parse(await readFile(path.join(dir, "data", "runners.json"), "utf8"));
    expect(JSON.stringify(saved)).toContain(there);
    await own(true);
    expect(store.chat(key, chat).sessionId).toBe(there);
  });

  it("is not turned on where the chats' user is missing or cannot work, nor by the way the manager uses", async () => {
    await call("POST", `/api/projects/${key}/runners`, { chatsUser: true });
    expect((await runners()).settings.chatsUser).toBe(false);
    expect((await call("POST", `/api/projects/${key}/chats-user`, { on: "yes" })).status).toBe(400);
    await chmod(code, 0o555);
    expect(await own(true)).toMatchObject({ status: 409, json: { error: expect.stringContaining(`cannot write in ${code}`) } });
    await chmod(code, 0o755);
    running.runs.chatsUser = new ChatsUser(path.join(dir, "data"), path.join(dir, "nowhere"), me + 1);
    expect(await own(true)).toMatchObject({ status: 409, json: { error: expect.stringContaining("not set up") } });
    expect((await runners()).settings).toMatchObject({ chatsUser: false, chatsUserHere: false });
    // Nor where the manager's is, or cannot read what the chats do.
    way.use(running.runs, path.join(dir, "data"));
    const { managerUser } = running.runs;
    const look = managerUser.look.bind(managerUser);
    managerUser.look = async (programs, folders) => ({ ...(await look(programs, folders)), folders: {} });
    expect(await own(true)).toMatchObject({ status: 409, json: { error: expect.stringContaining(`The manager's own macOS user cannot open ${code}`) } });
    await way.manager.breaks(true);
    expect(await own(true)).toMatchObject({ status: 409, json: { error: expect.stringMatching(/^The manager's own macOS user is not set up/) } });
    expect((await runners()).settings.chatsUser).toBe(false);
  });

  it("refuses a repository that belongs to the person: git would follow for them what a chat writes in it", () => {
    spawnSync("git", ["init", "-q"], { cwd: code });
    expect(new ChatsUser(dir, place, me).refuses(code, "write")).toContain("belongs to you");
    expect(new ChatsUser(dir, place, me + 1).refuses(code, "write")).toBeUndefined();
    expect(new ChatsUser(dir, place, me + 1).refuses(code, null)).toContain("cannot open");
    expect(new ChatsUser(dir, place, me + 1).refuses(code, "read", false)).toBeUndefined();
  });

  it("starts the program of a Terminal window through as-chats, and knows its home folder", () => {
    const base = { cwd: code, binary: "/own/bin/claude", args: ["--x"], promptFile: "/p", path: "/bin", env: {}, title: "t", relay: { script: "/r.py", ctl: "/c" } };
    const own = terminalScript({ ...base, through: ["/A B/as-chats", "--"] });
    expect(own).toContain(`-- '/A B/as-chats' '--' '/own/bin/claude' "$PROMPT" '--x'; fi`);
    expect(own).toContain(`exec '/A B/as-chats' '--' '/own/bin/claude' "$PROMPT" '--x'`);
    expect(own).toContain("it cannot use your screen");
    expect(terminalScript(base)).toContain(`exec '/own/bin/claude' "$PROMPT" '--x'`);
    expect(spawnSync("bash", ["-n"], { input: own }).status).toBe(0);
    const windows = new TerminalWindows(path.join(dir, "windows"));
    const q = { kind: "trust", folder: "~/Projects/x" } as Parameters<TerminalWindows["answersItself"]>[1];
    const w = { workdir: "/own/place/Projects/x", dirs: [] as string[] } as unknown as Parameters<TerminalWindows["answersItself"]>[0];
    expect(windows.answersItself({ ...w, home: "/own/place" }, q)).toBe(true);
    expect(windows.answersItself(w, q)).toBe(false);
  });
});
