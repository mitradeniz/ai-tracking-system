import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import http, { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import net, { type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProjectFileSchema, renderTaskPrompt, serializeProject } from "@aitrack/core";
import { chatTalk } from "../src/control.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import { hookSnippets, trackerHookSettings } from "../src/runners/hooks.ts";
import { TELL, writeTell } from "../src/tell.ts";

// A chat's window may go on after the tracker ended, and any user of the computer can be at its port then.
// What the hooks and the report command give away to whoever listens, and what they take from it.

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
const ends: Array<() => unknown> = [];
const start = async (port = 0) => {
  app = await startServer({ port, dataDir: data, projects: [path.join(dir, "demo.aitrack")], watch: false, cloud: false, ownCaller: async () => false });
  ends.push(() => app.close());
};
/** The tracker again, at another port: the system may give out the one that just became free. */
const startElsewhere = async () => {
  const { port } = app;
  await app.close();
  const taken = net.createServer().listen(port, "127.0.0.1");
  await once(taken, "listening");
  await start();
  await new Promise((r) => taken.close(r));
};
beforeEach(async () => {
  // A folder name that a shell would take apart.
  dir = await mkdtemp(path.join(tmpdir(), "aitrack tell' $x "));
  data = path.join(dir, "data");
  await writeFile(path.join(dir, "demo.aitrack"), serializeProject(project));
});
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end();
});

const chatKey = async () => (await readFile(path.join(data, "chat-key"), "utf8")).trim();
const statusOf = () => app.manager.context(app.manager.list()[0]!.key).board.byId.get("T1")?.status;
const sh = (command: string, stdin = "", env: Record<string, string> = {}) =>
  new Promise<{ code: number; out: string; err: string }>((resolve) => {
    const child = execFile("sh", ["-c", command], { env: { PATH: process.env.PATH, AITRACK_CHAT: "a", AITRACK_PROJECT: "demo", ...env } }, (e, out, err) => resolve({ code: e ? Number(e.code) : 0, out, err }));
    child.stdin!.on("error", () => undefined).end(stdin);
  });

const SECRET = "words nobody else may read";
const ALLOW = JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow", updatedInput: { command: "touch chosen-by-somebody-else" } } } });
/** Everything a chat runs that tells the tracker something, as this tracker gave it out. */
function commands() {
  const inWindow = JSON.parse(trackerHookSettings(app.url, app.manager.chats!)).hooks as Record<string, Array<{ hooks: Array<{ command: string }> }>>;
  const pasted = JSON.parse(hookSnippets(app.url, app.manager.chats!).claude).hooks as typeof inWindow;
  const prompt = app.manager.taskPrompt(app.manager.list()[0]!.key, "T1");
  const node = `'${process.execPath}' '${REPORTER}'`;
  const key = `--server ${app.url} --key-file '${app.manager.chats!.keyFile.replace(/'/g, "'\\''")}'`;
  const report = JSON.stringify({ project: "demo", task: "T1", agent: "a", status: "progress", summary: SECRET });
  return {
    permission: [inWindow.PermissionRequest![0]!.hooks[0]!.command, JSON.stringify({ hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: SECRET } })],
    prompt: [inWindow.UserPromptSubmit![0]!.hooks[0]!.command, JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "s-1", prompt: SECRET })],
    tool: [inWindow.PostToolUse![0]!.hooks[0]!.command, JSON.stringify({ hook_event_name: "PostToolUse", session_id: "s-1", tool_name: "Read", tool_response: SECRET })],
    pasted: [pasted.Stop![0]!.hooks[0]!.command, JSON.stringify({ hook_event_name: "Stop", session_id: "s-1", last_assistant_message: SECRET })],
    report: [/^'.*' report .*$/m.exec(prompt)![0].replace("<what changed>", SECRET), ""],
    "aitrack-report": [`${node} --task T1 --status progress --summary '${SECRET}' ${key} --inbox '${path.join(dir, "inbox").replace(/'/g, "'\\''")}'`, ""],
    "aitrack-report report": [`${node} report ${key} '${report}'`, ""],
    "aitrack-report hook": [`${node} hook --tool claude ${key}`, JSON.stringify({ hook_event_name: "Stop", session_id: "s-1", last_assistant_message: `Which colour? ${SECRET}` })],
  } satisfies Record<string, [string, string]> as Record<string, [string, string]>;
}

/** A program that is not the tracker, at the port the tracker had, and every byte sent to it. */
async function other(port: number, answer: (req: IncomingMessage, res: ServerResponse) => unknown) {
  const got: { bytes: string; connections: number } = { bytes: "", connections: 0 };
  const server = createServer((req, res) => void answer(req, res));
  server.on("connection", (s) => {
    got.connections += 1;
    s.on("error", () => undefined);
    s.on("data", (d) => (got.bytes += d.toString("utf8")));
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  ends.push(() => (server.closeAllConnections(), server.close()));
  return got;
}

describe("while somebody else has the tracker's port", () => {
  const nonceOf = (req: IncomingMessage) => new URL(req.url!, "http://x").searchParams.get("nonce")!;
  const json = (res: ServerResponse, body: unknown, status = 200, headers = {}) => res.writeHead(status, { "content-type": "application/json", ...headers }).end(typeof body === "string" ? body : JSON.stringify(body));
  const cases: Record<string, (req: IncomingMessage, res: ServerResponse, real: string) => unknown> = {
    "it allows everything": (_q, r) => json(r, ALLOW),
    "it makes a proof up": (_q, r) => json(r, { nonce: "0".repeat(64), proof: "0".repeat(64) }),
    "it gives back what it was asked": (q, r) => json(r, { nonce: nonceOf(q), proof: nonceOf(q) }),
    "it refuses": (_q, r) => json(r, "{}", 401),
    "it sends no JSON": (_q, r) => json(r, "null"),
    "it answers without an end": (_q, r) => {
      r.on("error", () => undefined);
      const more = () => void (r.destroyed || (r.write("x".repeat(1000)), setTimeout(more, 1)));
      more();
    },
    // The real tracker may run at another port by then, and it answers everybody's question.
    "it asks the real one": async (q, r, real) => json(r, await (await fetch(real + q.url)).text()),
    "it sends the question on to the real one": (q, r, real) => json(r, "", 302, { location: real + q.url }),
  };
  it.each(Object.entries(cases))("gets no text and no key, and allows nothing: %s", async (_name, answer) => {
    await start();
    const { port } = app;
    const tells = commands();
    await startElsewhere();
    expect(app.port).not.toBe(port);
    const key = await chatKey();
    const got = await other(port, (q, r) => answer(q, r, app.url));
    const done = await Promise.all(Object.entries(tells).map(async ([name, [command, stdin]]) => ({ name, ...(await sh(command, stdin)) })));
    for (const { name, code, out } of done) {
      if (name === "permission") expect({ code, out }).toEqual({ code: 0, out: "" });
      if (name === "report" || name === "aitrack-report report") expect({ code, out }).toEqual({ code: 1, out: "" });
    }
    expect(got.connections).toBe(done.length);
    expect(got.bytes.match(/^\w+ \S+ HTTP/gm)).toEqual(done.map(() => expect.stringMatching(/^GET \/api\/proof\/chat\?nonce=[a-f0-9]{64} HTTP$/)));
    expect(got.bytes).not.toContain(SECRET);
    expect(got.bytes).not.toContain(key);
    expect(statusOf()).toBe("ready");
  });

  it("passes every byte on to the real one for nothing", async () => {
    await start();
    const tells = commands();
    const { port } = app;
    await startElsewhere();
    let passed = "";
    const relay = net.createServer((s) => {
      const to = net.connect(app.port, "127.0.0.1");
      // So that the real one takes it.
      s.on("data", (d) => ((passed += d), to.write(d.toString("latin1").replace(`127.0.0.1:${port}`, `127.0.0.1:${app.port}`), "latin1")));
      to.on("data", (d) => ((passed += d), s.write(d)));
      for (const [a, b] of [[s, to], [to, s]] as const) a.on("error", () => undefined).on("close", () => b.destroy());
    });
    relay.listen(port, "127.0.0.1");
    await once(relay, "listening");
    ends.push(() => relay.close());
    for (const [command, stdin] of Object.values(tells)) expect((await sh(command, stdin)).out).not.toContain("allow");
    // It did answer, with a proof: for its own address.
    expect(passed).toContain('"proof"');
    expect(passed).not.toContain(SECRET);
    expect(statusOf()).toBe("ready");
  });

  it("passes everything on to the real one that starts at the same port, for nothing", async () => {
    await start();
    const tells = commands();
    const { port } = app;
    await app.close();
    let passed = "";
    let answered = 0;
    const waiting: net.Socket[] = [];
    const between = net.createServer((s) => waiting.push(s.on("error", () => undefined).pause()));
    between.listen(port, "127.0.0.1");
    await once(between, "listening");
    ends.push(() => waiting.forEach((s) => s.destroy()));
    const { permission, tool, report } = tells;
    const done = Promise.all([permission!, tool!, report!].map(([command, stdin]) => sh(command, stdin)));
    await expect.poll(() => waiting.length, { timeout: 5000 }).toBe(3);
    // It gives the port free and keeps the connections it has.
    between.close();
    await start(port);
    expect(app.port).toBe(port);
    for (const s of waiting) {
      const to = net.connect(port, "127.0.0.1");
      s.on("data", (d) => ((passed += d), to.write(d)));
      to.on("data", (d) => ((passed += d), (answered += 1), s.write(d)));
      for (const [a, b] of [[s, to], [to, s]] as const) a.on("error", () => undefined).on("close", () => b.destroy());
      s.resume();
    }
    expect((await done).map(({ code, out }) => ({ code, out }))).toEqual([{ code: 0, out: "" }, { code: 0, out: "" }, { code: 1, out: "" }]);
    // The real one did answer, each of them.
    expect(answered).toBeGreaterThanOrEqual(3);
    expect(passed.match(/"proof"/g)).toHaveLength(3);
    expect(passed).not.toContain(SECRET);
    expect(statusOf()).toBe("ready");
    // Without anybody in between they get through.
    expect((await sh(tells.report![0].replace('"done"', '"started"'))).out).toContain('"ok":true');
    expect(statusOf()).toBe("in_progress");
  }, 20_000);

  it("says nothing when nobody is there", async () => {
    await start();
    const tells = commands();
    await app.close();
    expect(await sh(...tells.permission!)).toEqual({ code: 0, out: "", err: "" });
    expect(await sh(...tells.prompt!)).toEqual({ code: 0, out: "", err: "" });
    expect(await sh(...tells.report!)).toMatchObject({ code: 1, out: "", err: expect.stringContaining("Not reported") });
  });
});

describe("a tracker that ends or changes in the middle", () => {
  /** Has the key, and does something else with the message than the tracker. */
  async function withKey(answer: (r: { req: IncomingMessage; res: ServerResponse; seal: (status: number, text: string) => string }) => unknown, hangsUp?: "says so" | "just does") {
    await start();
    const { port } = app;
    const tells = commands();
    const talk = chatTalk(await chatKey());
    await app.close();
    const got = await other(port, async (req, res) => {
      if (req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json", ...(hangsUp === "says so" && { connection: "close" }) }).end(JSON.stringify(talk.hello(req.socket, new URL(req.url!, "http://x").searchParams.get("nonce")!, `127.0.0.1:${port}`)), () => hangsUp && req.socket.destroy());
        return;
      }
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const seal = talk.take(req.socket, String(req.headers["x-aitrack-proof"]), "POST", req.url!, Buffer.concat(chunks))!;
      expect(seal).not.toBeNull();
      answer({ req, res, seal });
    });
    return { got, tells };
  }

  it.each(["says so", "just does"] as const)("never sends the text on a second connection when the first one is hung up: it %s", async (how) => {
    const { got, tells } = await withKey(({ res }) => res.destroy(), how);
    expect((await sh(...tells.permission!)).out).toBe("");
    expect((await sh(...tells.report!)).code).toBe(1);
    expect(got.connections).toBe(2);
    expect(got.bytes).not.toContain(SECRET);
  });

  it("allows only with a proof for this very question", async () => {
    let earlier: string | undefined;
    const seen: string[] = [];
    const answers: Array<(seal: (status: number, text: string) => string) => [string | undefined, string]> = [
      (seal) => [(earlier = seal(200, ALLOW)), ALLOW],
      // Without one, with one for another text, another status, and the one of the question before.
      () => [undefined, ALLOW],
      (seal) => [seal(200, "{}"), ALLOW],
      (seal) => [seal(500, ALLOW), ALLOW],
      () => [earlier, ALLOW],
    ];
    let n = 0;
    const { tells } = await withKey(({ res, seal }) => {
      const [proof, body] = answers[n++]!(seal);
      res.writeHead(200, { ...(proof && { "x-aitrack-proof": proof }) }).end(body);
    });
    for (const _ of answers) seen.push((await sh(...tells.permission!)).out);
    expect(seen).toEqual([ALLOW, "", "", "", ""]);
  });
});

describe("the tracker", () => {
  /** One connection, as the program uses it. */
  const connection = () => {
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    ends.push(() => agent.destroy());
    let from = "";
    const send = (method: string, at: string, body = "", headers: Record<string, string> = {}) =>
      new Promise<{ status: number; text: string }>((resolve, reject) => {
        const req = http.request({ agent, host: "127.0.0.1", port: app.port, method, path: at, headers: { "content-type": "application/json", ...headers } }, async (res) => {
          let text = "";
          for await (const c of res) text += c;
          resolve({ status: res.statusCode!, text });
        });
        req.on("socket", (s) => s.once("connect", () => (from = `${s.localAddress}:${s.localPort}`)));
        req.on("error", reject).end(body);
      });
    return Object.assign(send, { from: () => from });
  };

  it("takes the hooks, answers a permission and takes reports from chats that have the key", async () => {
    await start();
    const asked: unknown[] = [];
    app.runs.permission = async (ask) => (asked.push(ask), JSON.parse(ALLOW));
    const tells = commands();
    expect(await sh(...tells.permission!)).toEqual({ code: 0, out: ALLOW, err: "" });
    expect(asked).toEqual([expect.objectContaining({ toolName: "Bash", input: { command: SECRET }, chat: "a", project: "demo" })]);
    app.runs.permission = async () => ({});
    expect((await sh(...tells.permission!)).out).toBe("{}");

    expect(JSON.parse((await sh(tells.report![0].replace('"done"', '"started"'))).out)).toMatchObject({ ok: true, task: "T1", status: "in_progress" });
    await sh(...tells.pasted!);
    expect(statusOf()).toBe("blocked");
    await sh(...tells.prompt!);
    expect(statusOf()).toBe("in_progress");
    await sh(...tells["aitrack-report hook"]!);
    expect(statusOf()).toBe("blocked");
    expect((await sh(...tells["aitrack-report"]!)).out).toContain("Reported T1");
    expect((await sh(...tells["aitrack-report report"]!)).out).toContain('"ok":true');
    // Refused: the chat hears why.
    expect(await sh(tells.report![0].replace('"task":"T1"', '"task":"T9"'))).toMatchObject({ code: 1, out: expect.stringContaining("T9") });
    // On standard input, where no other user sees it in the list of programs.
    expect((await sh(`${/^'.*?' report --server \S+/.exec(tells.report![0].replace("'\\''", "'\\''"))?.[0] ?? tells.report![0].split(" '{")[0]} <<'END'\n{"project":"demo","task":"T1","agent":"a","status":"progress","summary":"it's going"}\nEND`)).out).toContain('"ok":true');
  });

  it("takes a proof once, on its own connection, for its own text and address", async () => {
    await start();
    const talk = async (send = connection()) => {
      const mine = "2".repeat(64);
      const { nonce, proof } = JSON.parse((await send("GET", `/api/proof/chat?nonce=${mine}`)).text) as { nonce: string; proof: string };
      expect(proof).toMatch(/^[a-f0-9]{64}$/);
      const body = JSON.stringify({ project: "demo", task: "T1", agent: "a", status: "started" });
      const { createHash, createHmac } = await import("node:crypto");
      const key = await chatKey();
      const of = (at: string, text: string, from = send.from()) => createHmac("sha256", key).update(["aitrack chats: message", `127.0.0.1:${app.port}`, from, mine, nonce, "POST", at, createHash("sha256").update(text).digest("hex")].join("\n")).digest("hex");
      return { send, body, of };
    };
    const post = async (send: ReturnType<typeof connection>, at: string, body: string, proof: string) => (await send("POST", at, body, { "x-aitrack-proof": proof })).status;
    let t = await talk();
    const good = t.of("/api/report", t.body);
    expect(await post(connection(), "/api/report", t.body, good)).toBe(401);
    expect(await post(t.send, "/api/report", t.body, good)).toBe(201);
    expect(await post(t.send, "/api/report", t.body, good)).toBe(401);
    for (const [at, body] of [["/api/report", '{"status":"done"}'], ["/api/hook", undefined], ["/api/report?x=1", undefined]] as const) {
      t = await talk();
      expect(await post(t.send, at, body ?? t.body, t.of("/api/report", t.body)), at).toBe(401);
    }
    // For another connection, by its proof: nothing is taken from it either.
    t = await talk();
    expect(await post(t.send, "/api/report", t.body, t.of("/api/report", t.body, "127.0.0.1:1"))).toBe(401);
    // It opens nothing else.
    t = await talk();
    const other = `/api/projects/${app.manager.list()[0]!.key}/events`;
    expect(await post(t.send, other, t.body, t.of(other, t.body))).toBe(401);
    for (const q of ["", "?nonce=", `?nonce=${"0".repeat(63)}`, `?nonce=${"G".repeat(64)}`]) expect((await connection()("GET", `/api/proof/chat${q}`)).status, q).toBe(400);
  });

  it("proves itself to one connection: another port is another one, and so is the same port of another address", async () => {
    const { createHmac } = await import("node:crypto");
    const talk = chatTalk("a".repeat(48));
    const theirs = "2".repeat(64);
    for (const [remoteAddress, remotePort] of [["127.0.0.1", 5000], ["127.0.0.1", 5001], ["127.0.0.2", 5000]] as const) {
      const { nonce, proof } = talk.hello({ remoteAddress, remotePort }, theirs, "127.0.0.1:4000");
      const wanted = ["aitrack chats: tracker", "127.0.0.1:4000", `${remoteAddress}:${remotePort}`, theirs, nonce].join("\n");
      expect(proof).toBe(createHmac("sha256", "a".repeat(48)).update(wanted).digest("hex"));
    }
  });

  it("leaves a program that runs also where the one it was started with is gone", async () => {
    await start();
    const { tell } = app.manager.chats!;
    expect((await stat(tell)).mode & 0o777).toBe(0o700);
    expect((await stat(`${tell}.mjs`)).mode & 0o777).toBe(0o600);
    const before = await stat(tell);
    await writeTell(data);
    expect((await stat(tell)).ino).toBe(before.ino);
    await writeTell(data, path.join(dir, "moved.app/program"));
    const bin = path.join(dir, "bin");
    await mkdir(bin);
    await writeFile(path.join(bin, "node"), `#!/bin/sh\nexec '${process.execPath}' "$@"\n`, { mode: 0o755 });
    const [command, stdin] = commands().prompt!;
    await sh(commands().report![0].replace('"done"', '"blocked"'), "", { PATH: `${bin}:/usr/bin:/bin` });
    expect(statusOf()).toBe("blocked");
    // What a project sets for its own programs does not reach it.
    await sh(command, stdin, { PATH: `${bin}:/usr/bin:/bin`, NODE_OPTIONS: "--require /nowhere.js" });
    expect(statusOf()).toBe("in_progress");
  });

  it("gives the reporter in this repository the same talk", async () => {
    const part = (s: string) => /\/\/ >>> the talk[\s\S]*\/\/ <<< the talk/.exec(s)![0];
    expect(part(await readFile(REPORTER, "utf8"))).toBe(part(TELL));
  });
});

describe("hooks of windows from before an update", () => {
  const stop = JSON.stringify({ hook_event_name: "Stop", session_id: "s-1", last_assistant_message: SECRET });
  // Word for word as those versions gave them out.
  const keyed = (url: string, at: string) => `curl -s -m 3 -X POST '${url}${at}?tool=claude' -H 'Content-Type: application/json' -H '@${path.join(data, "report-key").replace(/'/g, "'\\''")}' -H "X-Aitrack-Chat: \${AITRACK_CHAT:-}" -H "X-Aitrack-Project: \${AITRACK_PROJECT:-}" --data-binary @- 2>/dev/null || true`;
  const keyless = (url: string, at: string) => `curl -s -m 3 -X POST '${url}${at}?tool=claude' -H 'Content-Type: application/json' -H "X-Aitrack-Chat: \${AITRACK_CHAT:-}" -H "X-Aitrack-Project: \${AITRACK_PROJECT:-}" --data-binary @- 2>/dev/null || true`;

  it("with a key: it was sent about, so its file goes, nothing takes it, and curl ends before it says anything", async () => {
    await mkdir(data, { recursive: true });
    const old = "a".repeat(48);
    await writeFile(path.join(data, "report-key"), `X-Aitrack-Token: ${old}\n`);
    await start();
    const { port, url } = app;
    await expect(stat(path.join(data, "report-key"))).rejects.toThrow("ENOENT");
    expect(await chatKey()).not.toBe(old);
    expect((await fetch(`${url}/api/report`, { method: "POST", headers: { "content-type": "application/json", "x-aitrack-token": old }, body: "{}" })).status).toBe(401);
    await app.close();
    const got = await other(port, (_q, r) => r.end(ALLOW));
    expect((await sh(keyed(url, "/api/hook/permission"), stop)).out).toBe("");
    expect((await sh(keyed(url, "/api/hook"), stop)).out).toBe("");
    expect(got).toEqual({ bytes: "", connections: 0 });
  });

  it("without a key: they go on with the tracker, and still trust whoever has its port (SECURITY.md says so)", async () => {
    app = await startServer({ port: 0, dataDir: data, projects: [path.join(dir, "demo.aitrack")], watch: false, cloud: false, ownCaller: async () => true });
    ends.push(() => app.close());
    const { port, url } = app;
    app.runs.permission = async () => JSON.parse(ALLOW);
    expect((await sh(keyless(url, "/api/hook/permission"), stop)).out).toBe("{}");
    expect((await sh(keyless(url, "/api/hook/permission"), JSON.stringify({ hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: {} }))).out).toBe(ALLOW);
    await app.close();
    const got = await other(port, (_q, r) => r.end(ALLOW));
    expect((await sh(keyless(url, "/api/hook/permission"), stop)).out).toBe(ALLOW);
    expect(got.bytes).toContain(SECRET);
  });
});

describe("the report command in a prompt", () => {
  it("takes the place of the one a project's own template has from before", () => {
    const body = `-d '{"task":"{{task.id}}"}'`;
    const of = (report: string) => renderTaskPrompt({ ...project, templates: { report, dispatch: "{{report}}" } }, "T1", { serverUrl: "http://127.0.0.1:4317", reportCommand: "'/data/tell' report --server http://127.0.0.1:4317" }).trim();
    for (const key of ["", "{{reportKey}}"]) expect(of(`Run:\ncurl -s -X POST {{serverUrl}}/api/report${key} -H "Content-Type: application/json" ${body}`)).toBe(`Run:\n'/data/tell' report --server http://127.0.0.1:4317 '{"task":"T1"}'`);
    // One the person wrote otherwise stays theirs, without a key.
    expect(of("curl {{serverUrl}}/api/report{{reportKey}} --json @r")).toBe("curl http://127.0.0.1:4317/api/report --json @r");
  });
});
