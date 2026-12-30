import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProjectFileSchema, serializeProject } from "@aitrack/core";
import { lsofClients, ownCallers, procClients, type Connection } from "../src/callers.ts";
import { ensureAppKey, provenToken, startServer, type RunningServer } from "../src/index.ts";
import { readPolicy } from "../src/cloud/node.ts";
import { normalizeHook } from "../src/runners/hooks.ts";
import { buildInvocation, DEFAULT_RUNNER, OutputParser } from "../src/runners/providers.ts";
import { normalizeRunner, RunnerStore } from "../src/runners/store.ts";

// Who may read or change something through the tracker's port, which every user of the computer can reach.

const REPORTER = path.join(import.meta.dirname, "../../reporter/bin/aitrack-report.mjs");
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
let app: RunningServer;
let key: string;
/** What the system says of a caller without a key; undefined: it is asked. */
const start = async (own?: boolean) => {
  app = await startServer({ port: 0, dataDir: data, projects: [path.join(dir, "demo.aitrack")], watch: false, cloud: false, ...(own !== undefined && { ownCaller: async () => own }) });
  key = app.manager.list()[0]!.key;
};

beforeEach(async () => {
  // A folder name that a shell would take apart.
  dir = await mkdtemp(path.join(tmpdir(), "aitrack keys' $x "));
  data = path.join(dir, "data");
  await writeFile(path.join(dir, "demo.aitrack"), serializeProject(project));
});
afterEach(() => app?.close());

const call = async (method: string, at: string, token?: string, body: unknown = {}) => {
  const res = await fetch(`${app.url}${at}`, { method, headers: { "content-type": "application/json", ...(token && { "x-aitrack-token": token }) }, ...(method !== "GET" && { body: JSON.stringify(body) }) });
  return { status: res.status, text: await res.text() };
};
const chatKey = async () => (await readFile(path.join(data, "chat-key"), "utf8")).trim();
const statusOf = (task = "T1") => app.manager.context(key).board.byId.get(task)?.status;
const sh = (command: string, env: Record<string, string> = {}, stdin = "") =>
  new Promise<string>((resolve) => {
    const child = execFile("sh", ["-c", command], { env: { PATH: process.env.PATH, ...env } }, (_e, out) => resolve(out));
    child.stdin!.end(stdin);
  });

/** Every endpoint, from the source: one that is added later is tried too. */
async function endpoints(): Promise<Array<{ method: string; at: string }>> {
  const source = await readFile(path.join(import.meta.dirname, "../src/http.ts"), "utf8");
  return [...source.matchAll(/\broute\(\s*"(\w+)",\s*"([^"]+)"/g)]
    .map((m) => ({ method: m[1]!, at: m[2]!.replace(":key", key).replace(":task", "T1").replace(":agent", "a").replace(/:\w+/g, "x") }));
}
/** Those that change something. */
const changing = async () => (await endpoints()).filter((r) => r.method !== "GET");
const FOR_CHATS = ["/api/report", "/api/hook", "/api/hook/permission"];

describe("changing something", () => {
  it("needs a key at every endpoint, and the chats' key opens only reports and hooks", async () => {
    await start(false);
    const before = await readFile(path.join(dir, "demo.aitrack"), "utf8");
    const all = await changing();
    expect(all.length).toBeGreaterThan(60);
    expect(all.map((r) => r.at)).toEqual(expect.arrayContaining([...FOR_CHATS, `/api/projects/${key}/tasks`, `/api/projects/${key}/plan`, `/api/projects/${key}/prompts`, `/api/projects/${key}/info`, `/api/projects/${key}/events`, `/api/projects/${key}/export`]));
    const chats = await chatKey();
    expect(chats).not.toBe(app.controlToken);
    const tell = async (at: string) => {
      const res = await fetch(`${app.url}/api/proof/chat?nonce=${"1".repeat(64)}`);
      return (await fetch(`${app.url}${at}`, { method: "POST", headers: { "content-type": "application/json", "x-aitrack-proof": ((await res.json()) as { proof: string }).proof }, body: "{}" })).status;
    };
    for (const { method, at } of all) {
      expect((await call(method, at)).status, `${method} ${at} without a key`).toBe(401);
      expect((await call(method, at, "0".repeat(48))).status, `${method} ${at} with a wrong key`).toBe(401);
      // The chats' key has no business in a request; what it opens is in tell.test.ts.
      expect((await call(method, at, chats)).status, `${method} ${at} with the chats' key`).toBe(401);
      if (method === "POST") expect(await tell(at), `${at} with the tracker's own proof given back`).toBe(401);
      if (FOR_CHATS.includes(at)) expect((await call(method, at, app.controlToken)).status, `${at} with the app's key`).not.toBe(401);
    }
    expect(await readFile(path.join(dir, "demo.aitrack"), "utf8")).toBe(before);
    expect(app.manager.detail(key).events).toEqual([]);
    // The app's own key opens them.
    expect((await call("POST", `/api/projects/${key}/info`, app.controlToken, { name: "Demo two" })).status).toBe(200);
  });

  it("finds no project under a name every object has, and changes nothing there", async () => {
    await start();
    const all = (await endpoints()).filter((r) => r.at.includes(key));
    expect(all.length).toBeGreaterThan(50);
    const body = { autoDispatch: true, maxConcurrent: 3, enabled: true, yours: false, scope: "project", ids: [], at: null, issues: [{ title: "x", index: 0 }], state: "resolved", closeDone: true, extraDirs: "/x" };
    const names = Object.getOwnPropertyNames(Object.prototype);
    const taken = new Set<string>();
    for (const name of ["__proto__", "constructor", "nobody"]) {
      await Promise.all(all.map(async ({ method, at }) => {
        const { status } = await call(method, at.replace(key, name), app.controlToken, body);
        if (status < 400) taken.add(at.slice(at.lastIndexOf("/") + 1));
      }));
    }
    // That one reads a text for reports, and there is none in it.
    expect([...taken]).toEqual(["paste"]);
    expect(Object.getOwnPropertyNames(Object.prototype)).toEqual(names);
    expect(({} as Record<string, unknown>).autoDispatch).toBeUndefined();
  });

  it("keeps both keys in files only this user can read, and keeps them over a restart", async () => {
    await start();
    const keys = async () => [await readFile(path.join(data, "app-key"), "utf8"), await chatKey()];
    const before = await keys();
    for (const f of ["app-key", "chat-key"]) expect((await stat(path.join(data, f))).mode & 0o777, f).toBe(0o600);
    await app.close();
    await start();
    expect(await keys()).toEqual(before);
  });
});

describe("who has the tracker's port", () => {
  /** A program that is not the tracker, and everything that was sent to it. */
  async function other(answer: (at: string) => Promise<[number, string]> | [number, string]) {
    const got: string[] = [];
    const server = createServer(async (req, res) => {
      got.push(`${req.method} ${req.url} ${JSON.stringify(req.rawHeaders)}`);
      const [status, body] = await answer(req.url!);
      res.writeHead(status, { "content-type": "application/json", ...(status === 302 && { location: body }) }).end(body);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, got, close: () => new Promise((r) => server.close(r)) };
  }

  it("has to show the key first, and is sent none", async () => {
    await start();
    const secret = await ensureAppKey(data);
    const health = JSON.stringify({ ok: true, name: "ai-tracking-system" });
    const nobody = { run: "0".repeat(32), proof: "0".repeat(64) };
    for (const [what, answer] of Object.entries<Parameters<typeof other>[0]>({
      "says it is the tracker": () => [200, health],
      "refuses": () => [401, "{}"],
      "makes a proof up": () => [200, JSON.stringify(nobody)],
      "gives back what it was asked": (at) => [200, JSON.stringify({ ...nobody, proof: at.split("nonce=")[1] })],
      "answers with something else": () => [200, "null"],
      // The app's own tracker may run at another port, and it answers everybody.
      "asks the real one": async (at) => [200, await (await fetch(app.url + at)).text()],
      "sends the question on to the real one": (at) => [302, app.url + at],
    })) {
      const it = await other(answer);
      expect(await provenToken(it.url, secret), what).toBeNull();
      expect(it.got, what).toHaveLength(1);
      expect(it.got[0], what).toMatch(/^GET \/api\/proof\?nonce=[a-f0-9]{64} /);
      for (const s of [secret, app.controlToken, await chatKey()]) expect(it.got[0], what).not.toContain(s);
      await it.close();
    }
  });

  it("is given the token when it is the tracker of this data folder", async () => {
    await start();
    const token = await provenToken(app.url, await ensureAppKey(data));
    expect(token).toBe(app.controlToken);
    expect((await call("GET", "/api/projects", token!)).status).toBe(200);
    expect(await provenToken(app.url, await ensureAppKey(path.join(dir, "another")))).toBeNull();
    await app.close();
    expect(await provenToken(app.url, await ensureAppKey(data))).toBeNull();
  });

  it("gets nothing that opens the next tracker: a token ends with its own", async () => {
    await start();
    const before = app.controlToken;
    await app.close();
    await start();
    expect(app.controlToken).not.toBe(before);
    expect((await call("GET", "/api/projects", before)).status).toBe(401);
    // Nor does the key itself, which has no business in a request.
    expect((await call("GET", "/api/projects", await ensureAppKey(data))).status).toBe(401);
  });

  it("makes a new key once for a data folder whose key was sent about", async () => {
    await mkdir(data, { recursive: true });
    const old = "a".repeat(48);
    await writeFile(path.join(data, "control-token"), `${old}\n`);
    await start();
    expect((await call("GET", "/api/projects", old)).status).toBe(401);
    await expect(stat(path.join(data, "control-token"))).rejects.toThrow("ENOENT");
    const made = await ensureAppKey(data);
    expect(made).not.toBe(old);
    expect(await ensureAppKey(data)).toBe(made);
  });

  it("proves nothing for a question of another form", async () => {
    await start();
    for (const q of ["", "?nonce=", `?nonce=${"0".repeat(63)}`, `?nonce=${"0".repeat(64)}%0A`, `?nonce=${"G".repeat(64)}`]) expect((await call("GET", `/api/proof${q}`)).status, q).toBe(400);
  });
});

describe("reading", () => {
  /** The status alone: the live events never end. */
  const get = async (at: string, headers: Record<string, string> = {}) => {
    const stop = new AbortController();
    const res = await fetch(`${app.url}${at}`, { headers, signal: stop.signal });
    const { status } = res;
    stop.abort();
    return status;
  };

  it("needs the app's key at every endpoint but the health check, also for this user's programs", async () => {
    await start(true);
    const all = (await endpoints()).filter((r) => r.method === "GET").map((r) => r.at);
    expect(all).toEqual(expect.arrayContaining(["/api/projects", "/api/stream", "/api/runs/x/log", `/api/projects/${key}`, `/api/projects/${key}/export`]));
    const chats = await chatKey();
    const open: string[] = [];
    for (const at of all) {
      const without = await get(at);
      // Refused for what is asked, not for who asks.
      if (without === 200 || without === 400) open.push(at);
      else {
        expect(without, `${at} without a key`).toBe(401);
        expect(await get(at, { "x-aitrack-token": "0".repeat(48) }), `${at} with a wrong key`).toBe(401);
        expect(await get(at, { "x-aitrack-token": chats }), `${at} with the chats' key`).toBe(401);
        // Not in the address either, where it would end up in histories and logs.
        expect(await get(`${at}?token=${app.controlToken}`), `${at} with the key in the address`).toBe(401);
      }
      if (at !== "/api/providers") expect(await get(at, { "x-aitrack-token": app.controlToken }), `${at} with the app's key`).not.toBe(401);
    }
    expect(open).toEqual(["/api/health", "/api/proof", "/api/proof/chat"]);
  });

  it("tells nothing about the projects without a key", async () => {
    await start(false);
    const health = await call("GET", "/api/health");
    expect(Object.keys(JSON.parse(health.text)).sort()).toEqual(["name", "ok", "serverUrl", "version"]);
    const refused = await call("GET", `/api/projects/${key}`);
    expect(JSON.parse(refused.text)).toEqual({ error: expect.stringContaining("control token") });
  });

  it("leaves the interface's own files open", async () => {
    const uiDir = path.join(dir, "ui");
    await mkdir(uiDir, { recursive: true });
    await writeFile(path.join(uiDir, "index.html"), "<title>tracker</title>");
    app = await startServer({ port: 0, dataDir: data, uiDir, watch: false, cloud: false });
    expect(await call("GET", "/")).toEqual({ status: 200, text: "<title>tracker</title>" });
    expect((await call("GET", "/api/projects")).status).toBe(401);
  });

  it("gives the live events to who has the key", async () => {
    await start(false);
    const res = await fetch(`${app.url}/api/stream`, { headers: { "x-aitrack-token": app.controlToken } });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    let text = "";
    const until = async (what: string) => {
      while (!text.includes(what)) text += new TextDecoder().decode((await reader.read()).value);
    };
    await until("event: hello");
    await call("POST", `/api/projects/${key}/events`, app.controlToken, { task: "T1", type: "started" });
    await until("event: activity");
    await reader.cancel();
  });
});

describe("reports and hooks", () => {
  it("come with the key: the command in the prompt, the hooks, aitrack-report", async () => {
    await start(false);
    const prompt = JSON.parse((await call("GET", `/api/projects/${key}/tasks/T1/prompt`, app.controlToken)).text).text as string;
    // Neither a prompt nor a hook tells the key itself.
    expect(prompt).not.toContain(await chatKey());
    const command = /^'.*' report .*$/m.exec(prompt)![0].replace('"done"', '"started"');
    expect(await sh(command)).toContain('"ok":true');
    expect(statusOf()).toBe("in_progress");

    const { trackerHookSettings, hookSnippets } = await import("../src/runners/hooks.ts");
    const stop = JSON.stringify({ hook_event_name: "Stop", session_id: "s-1", last_assistant_message: "Which colour?" });
    const inWindow = JSON.parse(trackerHookSettings(app.url, app.manager.chats!)).hooks.Stop[0].hooks[0].command as string;
    await sh(inWindow, { AITRACK_CHAT: "a", AITRACK_PROJECT: "demo" }, stop);
    expect(statusOf()).toBe("blocked");

    const pasted = JSON.parse(hookSnippets(app.url, app.manager.chats!).claude).hooks.UserPromptSubmit[0].hooks[0].command as string;
    const turn = JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "s-1", prompt: "Red" });
    await sh(pasted, { AITRACK_CHAT: "a" }, turn);
    expect(statusOf()).toBe("in_progress");
    const notify = JSON.parse(`[${/\[(.*)\]/.exec(hookSnippets(app.url, app.manager.chats!).codex)![1]}]`) as string[];
    await new Promise((r) => execFile(notify[0]!, [...notify.slice(1), JSON.stringify({ type: "agent-turn-complete", "thread-id": "c-1", "last-assistant-message": "Which size?" })], { env: { PATH: process.env.PATH, AITRACK_CHAT: "a" } }, r));
    expect(statusOf()).toBe("blocked");
    await sh(pasted, { AITRACK_CHAT: "a" }, turn);
    // Pasted from another tracker's settings: the session's own tracker and its key are used.
    const elsewhere = JSON.parse(hookSnippets("http://127.0.0.1:9", { ...app.manager.chats!, keyFile: "/nowhere/chat-key" }).claude).hooks.Stop[0].hooks[0].command as string;
    await sh(elsewhere, { AITRACK_CHAT: "a", AITRACK_SERVER: app.url, AITRACK_CHAT_KEY_FILE: app.manager.chats!.keyFile }, JSON.stringify({ hook_event_name: "Stop", session_id: "s-2", last_assistant_message: "And the size?" }));
    expect(statusOf()).toBe("blocked");

    const node = `'${process.execPath}' '${REPORTER}'`;
    const env = { AITRACK_SERVER: app.url, AITRACK_DATA_DIR: data };
    expect(await sh(`${node} --project demo --task T1 --agent a --status progress --summary Working`, env)).toContain("Reported T1");
    expect(statusOf()).toBe("in_progress");
    await sh(`${node} hook --tool claude`, { ...env, AITRACK_CHAT: "a" }, JSON.stringify({ hook_event_name: "Stop", session_id: "s-3", last_assistant_message: "Which font?" }));
    expect(statusOf()).toBe("blocked");
  });

  it("from before the key go on working for this user's programs", async () => {
    await start();
    // As the version before gave them out, word for word.
    expect(await sh(`curl -s -X POST ${app.url}/api/report -H "Content-Type: application/json" -d '{"project":"demo","task":"T1","agent":"a","status":"started"}'`)).toContain('"ok":true');
    expect(statusOf()).toBe("in_progress");
    const old = `curl -s -m 3 -X POST "\${AITRACK_SERVER:-http://127.0.0.1:9}/api/hook?tool=claude" -H 'Content-Type: application/json' -H "X-Aitrack-Chat: \${AITRACK_CHAT:-}" -H "X-Aitrack-Run: \${AITRACK_RUN:-}" --data-binary @- >/dev/null 2>&1 || true`;
    await sh(old, { AITRACK_SERVER: app.url, AITRACK_CHAT: "a" }, JSON.stringify({ hook_event_name: "Stop", session_id: "s-1", last_assistant_message: "Which colour?" }));
    expect(statusOf()).toBe("blocked");
    // That is all it opens.
    expect((await call("POST", `/api/projects/${key}/events`, undefined, { task: "T1", type: "done" })).status).toBe(401);
    expect((await call("GET", `/api/projects/${key}`)).status).toBe(401);
    expect(statusOf()).toBe("blocked");
  });

  it("without a key are refused when the connection is not this user's", async () => {
    await start(false);
    const body = { project: "demo", task: "T1", agent: "a", status: "started" };
    expect((await call("POST", "/api/report", undefined, body)).status).toBe(401);
    expect(app.manager.detail(key).events).toEqual([]);
    expect((await call("POST", "/api/report", app.controlToken, body)).status).toBe(201);
  });
});

describe("whose connection it is", () => {
  it("is asked with both ends of the connection", async () => {
    const asked: Connection[] = [];
    app = await startServer({ port: 0, dataDir: data, projects: [path.join(dir, "demo.aitrack")], watch: false, cloud: false, ownCaller: async (c) => (asked.push(c), false) });
    const socket = connect(app.port, "127.0.0.1");
    await once(socket, "connect");
    const { localPort } = socket;
    socket.write(`POST /api/report HTTP/1.1\r\nHost: 127.0.0.1:${app.port}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}`);
    expect(await text(socket)).toMatch(/^HTTP\/1\.1 401 /);
    expect(asked).toEqual([{ remoteAddress: "127.0.0.1", remotePort: localPort, localAddress: "127.0.0.1", localPort: app.port }]);
  });

  // Another address of this computer: Linux has all of 127.x, a Mac those of its network.
  const other = process.platform === "linux" ? "127.0.0.2" : Object.values(networkInterfaces()).flat().find((a) => a?.family === "IPv4" && !a.internal)?.address;
  it.skipIf(!other)("is not that of a program of this user which has the same port at another address", async () => {
    await start();
    const report = JSON.stringify({ project: "demo", task: "T1", agent: "a", status: "started" });
    const request = `POST /api/report HTTP/1.1\r\nHost: 127.0.0.1:${app.port}\r\nContent-Type: application/json\r\nContent-Length: ${report.length}\r\nConnection: close\r\n\r\n${report}`;
    const mine = connect(app.port, "127.0.0.1");
    await once(mine, "connect");
    const theirs = connect({ port: app.port, host: "127.0.0.1", localAddress: other, localPort: mine.localPort });
    await once(theirs, "connect");
    // Not ended: the tracker answers nobody who has hung up.
    theirs.write(request);
    expect(await text(theirs)).toMatch(/^HTTP\/1\.1 401 /);
    expect(statusOf()).toBe("ready");
    mine.write(request);
    expect(await text(mine)).toMatch(/^HTTP\/1\.1 201 /);
    expect(statusOf()).toBe("in_progress");
  });

  it("is read from what the system lists", () => {
    // The server's own end of a connection names the same ports the other way round.
    expect([...lsofClients("p10\nf14\nn127.0.0.1:4317->127.0.0.1:60001\np11\nf5\nn127.0.0.1:60002->127.0.0.1:4317\nn127.0.0.1:60003->127.0.0.1:43170\nf6\nn127.0.0.2:60004->127.0.0.1:4317\n", 4317)]).toEqual(["127.0.0.1:60002->127.0.0.1:4317"]);
    const row = (local: string, remote: string, uid: number) => `   0: ${local} ${remote} 01 00000000:00000000 00:00000000 00000000 ${String(uid).padStart(5)}        0 12345 1`;
    const table = ["  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode", row("0100007F:EA61", "0100007F:10DD", 501), row("0100007F:EA62", "0100007F:10DD", 502), row("0100007F:10DD", "0100007F:EA62", 501), row("0100007F:EA63", "0200007F:10DD", 501), row("0200007F:EA64", "0100007F:10DD", 501)].join("\n");
    expect([...procClients(table, 4317, 501)]).toEqual(["127.0.0.1:60001->127.0.0.1:4317"]);
  });

  it("is looked up once for all who ask at a time, never with a look that began before they asked", async () => {
    let looks = 0;
    const open: string[] = [];
    const from = (remotePort: number, remoteAddress = "127.0.0.1", localPort = 4317): Connection => ({ remoteAddress, remotePort, localAddress: "127.0.0.1", localPort });
    const pair = (port: number) => `127.0.0.1:${port}->127.0.0.1:4317`;
    const own = ownCallers(async () => {
      looks += 1;
      const seen = new Set(open);
      await new Promise((r) => setTimeout(r, 30));
      return seen;
    });
    open.push(pair(1));
    const first = own(from(1));
    await new Promise((r) => setTimeout(r, 10));
    open.push(pair(2), pair(3));
    expect(await Promise.all([first, own(from(2)), own(from(3)), own(from(4))])).toEqual([true, true, true, false]);
    expect(looks).toBe(2);
    // The same port at another address, or to another port, is another connection. One that is over has no ends.
    expect(await Promise.all([own(from(2, "127.0.0.2")), own(from(2, "::1")), own(from(2, "127.0.0.1", 4318)), own({ ...from(2), localAddress: "127.0.0.2" }), own({}), own(from(2))])).toEqual([false, false, false, false, false, true]);
    // When the system does not say, it is a no, and the next one is looked up again.
    let fails = true;
    const shaky = ownCallers(async () => {
      if (fails) throw new Error("no");
      return new Set([pair(1)]);
    });
    expect(await shaky(from(1))).toBe(false);
    fails = false;
    expect(await shaky(from(1))).toBe(true);
  });
});

describe("a request nobody can read", () => {
  /** What the tracker answers to this first line, as it is: a client would put it right. */
  const ask = async (target: string, method = "GET") => {
    const socket = connect(app.port, "127.0.0.1");
    socket.write(`${method} ${target} HTTP/1.1\r\nHost: 127.0.0.1:${app.port}\r\nConnection: close\r\n\r\n`);
    return Number(/^HTTP\/1\.1 (\d+) /.exec(await text(socket))?.[1]);
  };

  it("gets a 400, and the tracker goes on", async () => {
    const uiDir = path.join(dir, "ui");
    await mkdir(uiDir);
    await writeFile(path.join(uiDir, "index.html"), "<p>Hello</p>");
    app = await startServer({ port: 0, dataDir: data, projects: [path.join(dir, "demo.aitrack")], watch: false, cloud: false, uiDir });
    key = app.manager.list()[0]!.key;
    const warnings: unknown[] = [];
    app.manager.on("warning", (e) => warnings.push(e));
    for (const target of ["//", "//:", "http://", "http://[", "//a:99999/", "/%", "/%ff", "/%E0%A4%A"]) {
      for (const method of ["GET", "POST"]) expect(await ask(target, method), `${method} ${target}`).toBe(method === "POST" && target.startsWith("/%") ? 405 : 400);
      expect((await call("GET", "/api/health")).status, target).toBe(200);
    }
    // In the name of a task it is the same.
    const bad = await fetch(`${app.url}/api/projects/${key}/tasks/%ff/prompt`, { headers: { "x-aitrack-token": app.controlToken } });
    expect(bad.status).toBe(400);
    // It is the caller's fault, and nothing to warn the person of.
    expect(warnings).toEqual([]);
    expect(await ask("/api/health")).toBe(200);
  });
});

describe("the data folder", () => {
  it("is not a place to export to, by whatever name", async () => {
    await start();
    const cloud = path.join(data, "cloud");
    await mkdir(cloud, { recursive: true });
    const policy = path.join(cloud, "policy.json");
    await writeFile(policy, '{"allow": ["ping"]}');
    await symlink(cloud, path.join(dir, "link"));
    const to = (filePath: string) => call("POST", `/api/projects/${key}/export`, app.controlToken, { filePath });
    const names = [policy, path.join(data, "new.json"), path.join(data, "not", "there", "yet.json"), path.join(dir, "link", "policy.json"), path.join(dir, "x", "..", "data", "cloud", "policy.json")];
    // A Mac's disk takes other capitals for the same folder.
    if (await stat(path.join(dir, "DATA")).catch(() => null)) names.push(path.join(dir, "DATA", "Cloud", "policy.json"));
    for (const n of names) expect((await to(n)).status, n).toBe(400);
    expect(await readFile(policy, "utf8")).toBe('{"allow": ["ping"]}');
    for (const n of ["copy.json", "data-copy/copy.aitrack"]) expect((await to(path.join(dir, n))).status, n).toBe(200);
  });

  it("allows nothing but a ping with a policy that has a field it does not know", async () => {
    const file = path.join(dir, "policy.json");
    await writeFile(file, serializeProject(project));
    expect(await readPolicy(file)).toEqual({ allow: ["ping"] });
    for (const text of ['{"allow": ["task.run"], "project": ["demo"]}', '{"alow": ["ping"]}', '{"allow": ["task.run"], "version": 2}']) {
      await writeFile(file, text);
      expect(await readPolicy(file), text).toEqual({ allow: ["ping"] });
    }
    await writeFile(file, '{"allow": ["task.run"], "projects": ["demo"]}');
    expect(await readPolicy(file)).toEqual({ allow: ["task.run"], projects: ["demo"] });
  });
});

describe("a conversation's id", () => {
  const bad = ["-c", "--dangerously-skip-permissions", "-", "a b", "a\nb"];
  it("does not begin like an option, wherever it comes from", () => {
    for (const id of bad) {
      expect(normalizeHook({ hook_event_name: "Stop", session_id: id })?.sessionId, id).toBeUndefined();
      expect(normalizeHook({ type: "agent-turn-complete", "thread-id": id })?.sessionId, id).toBeUndefined();
      expect(normalizeHook({ event: "stop", sessionId: id })?.sessionId, id).toBeUndefined();
      expect(() => normalizeRunner({ provider: "claude", sessionId: id }), id).toThrow(/session id/);
      expect(() => buildInvocation({ runner: { ...DEFAULT_RUNNER, provider: "claude" }, prompt: "x", cwd: dir, resume: id, newSessionId: "n" }), id).toThrow(/conversation/);
      const parser = new OutputParser("codex");
      parser.feed(JSON.stringify({ type: "thread.started", thread_id: id }));
      expect(parser.sessionId, id).toBeNull();
    }
    const good = "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
    expect(normalizeHook({ hook_event_name: "Stop", session_id: good })?.sessionId).toBe(good);
    expect(normalizeRunner({ provider: "claude", sessionId: good }).sessionId).toBe(good);
  });

  it("that was kept by an older version is forgotten, and the chat's settings stay", async () => {
    await mkdir(data, { recursive: true });
    await writeFile(path.join(data, "runners.json"), JSON.stringify({ version: 1, projects: { k: { chats: { a: { provider: "claude", access: "readonly", model: "opus", sessionId: "--x" } }, taskSessions: { a: { T1: "-c", T2: "s-2" } } } } }));
    const store = new RunnerStore(data);
    await store.load();
    expect(store.chat("k", "a")).toMatchObject({ provider: "claude", access: "readonly", model: "opus" });
    expect(store.chat("k", "a").sessionId).toBeUndefined();
    expect([store.taskSession("k", "a", "T1"), store.taskSession("k", "a", "T2")]).toEqual([undefined, "s-2"]);
    await store.setSession("k", "a", "-c");
    expect(store.chat("k", "a").sessionId).toBeUndefined();
  });
});
