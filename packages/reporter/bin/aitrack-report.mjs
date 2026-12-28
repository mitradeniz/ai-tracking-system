#!/usr/bin/env node
// aitrack-report: report the status of a task to AI Tracking System.
// Zero dependencies. Tries the local HTTP API first, then falls back to a report file in the
// repository inbox, and always prints a fenced block that can be pasted into the app.

import { execFileSync } from "node:child_process";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { homedir } from "node:os";
import path from "node:path";

const HELP = `Usage:
  aitrack-report --task <id> --status <started|progress|blocked|review|done|failed> [options]
  aitrack-report report [--server <url>] [--key-file <file>] [json]
  aitrack-report hook [--tool claude|codex|<name>] [--server <url>] [--key-file <file>] [json]

The "report" form sends one report given as JSON (or on stdin) and prints the tracker's answer.

The "hook" form forwards a Claude Code hook (JSON on stdin) or a Codex notify payload (JSON as the
last argument) to the tracker, so sessions opened by hand update their task's status. It never fails
the calling tool: it always exits 0.

Options:
  --project <id>       project id (needed when several open projects share task ids)
  --agent <id>         chat id, e.g. codex-b
  --summary <text>     what changed (done) or what is happening (progress)
  --reason <text>      why it is blocked or failed
  --pr <url|branch>    pull request or branch
  --verify <text>      how to verify the result
  --issues <json>      problems for a person: '[{"title":"…","detail":"…","kind":"needs-you","fix":"<prompt>"}]'
  --follow-ups <json>  work left for later, proposed as tasks: '[{"title":"…","detail":"…","after":["T-02"]}]'
  --waiting-for <ids>  with --status blocked: tasks it waits for, comma-separated (T-01,T-02);
                       the task comes back to this chat when they are done
  --server <url>       default: $AITRACK_SERVER or http://127.0.0.1:4317
  --inbox <dir>        fallback directory, default: <repo root>/.aitrack/inbox
  --key-file <file>    the chats' key, default: $AITRACK_CHAT_KEY_FILE or chat-key in the tracker's data
                       folder ($AITRACK_DATA_DIR or ~/.aitrack). It is never sent: the program that
                       listens has to show that it has the same one, or it is told nothing
  --no-http            skip the HTTP call and write the inbox file directly
`;

const STATUSES = ["started", "progress", "blocked", "review", "done", "failed"];

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--no-http") out.noHttp = true;
    else if (a.startsWith("--")) {
      const key = a.slice(2);
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`Missing value for ${a}`);
      out[key] = value;
      i += 1;
    } else throw new Error(`Unexpected argument "${a}"`);
  }
  return out;
}

function repoRoot() {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return process.cwd();
  }
}

// >>> the talk with the tracker
const KEY_VAR = "AITRACK_CHAT_KEY_FILE";
const mac = (key, what, parts) => createHmac("sha256", key).update(["aitrack chats: " + what, ...parts].join("\n")).digest("hex");
const same = (a, b) => typeof b === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Sends text to the tracker at this address, if it is the one with this key. "sign": shows also which chat it is. Gives its answer, or throws. */
async function tellTracker({ server, keyFile, at, text, wait, sign }) {
  const url = new URL(server);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("not an address of a tracker on this computer: " + url.origin);
  const port = Number(url.port || 80);
  const address = "127.0.0.1:" + port;
  const key = readFileSync(keyFile, "utf8").trim();
  if (!/^[a-f0-9]{32,128}$/.test(key)) throw new Error("no key in " + keyFile);
  // One connection and never a second one: whoever shows the key on it is who gets the text.
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  let socket;
  // Where it comes from, as the tracker sees it. Somebody in between has another connection to the tracker.
  let from;
  agent.createConnection = () => {
    if (socket) return new net.Socket().destroy(new Error("the tracker hung up"));
    socket = net.connect({ host: "127.0.0.1", port });
    socket.once("connect", () => (from = socket.localAddress + ":" + socket.localPort));
    return socket;
  };
  const ask = (method, target, headers, body, max) =>
    new Promise((resolve, reject) => {
      const req = http.request({ agent, host: "127.0.0.1", port, method, path: target, headers }, (res) => {
        const chunks = [];
        let size = 0;
        res.on("error", reject);
        res.on("data", (c) => {
          size += c.length;
          if (size > max) req.destroy(new Error("the answer is too long"));
          else chunks.push(c);
        });
        res.on("end", () => resolve({ status: res.statusCode, proof: res.headers["x-aitrack-proof"], text: Buffer.concat(chunks).toString("utf8") }));
      });
      req.on("error", reject);
      req.end(body);
    });
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("no answer in time")), wait);
  });
  const talk = async () => {
    const mine = randomBytes(32).toString("hex");
    const hello = await ask("GET", "/api/proof/chat?nonce=" + mine, {}, undefined, 4096);
    let theirs;
    let proof;
    try {
      ({ nonce: theirs, proof } = JSON.parse(hello.text));
    } catch {
      // Not a tracker, or one from before this.
    }
    if (typeof theirs !== "string" || !/^[a-f0-9]{64}$/.test(theirs) || !same(mac(key, "tracker", [address, from, mine, theirs]), proof)) {
      throw new Error("what listens at " + address + " did not show that it is your tracker");
    }
    const body = Buffer.from(text, "utf8");
    const sent = mac(key, "message", [address, from, mine, theirs, "POST", at, createHash("sha256").update(body).digest("hex")]);
    const answer = await ask("POST", at, { "content-type": "application/json", "content-length": body.length, "x-aitrack-proof": sent, ...(sign && { "x-aitrack-chat": sign(sent) }) }, body, 1024 * 1024);
    if (!same(mac(key, "answer", [sent, answer.status, createHash("sha256").update(answer.text).digest("hex")]), answer.proof)) {
      throw new Error("the answer is not your tracker's");
    }
    return { status: answer.status, text: answer.text };
  };
  try {
    return await Promise.race([talk(), late]);
  } finally {
    clearTimeout(timer);
    agent.destroy();
    socket?.destroy();
  }
}

/** Where a hook goes: who sends it is in the address, so that the proof covers it too. */
function hookAddress(at, tool, env) {
  const q = new URLSearchParams();
  if (tool) q.set("tool", tool);
  if (env.AITRACK_CHAT) q.set("chat", env.AITRACK_CHAT);
  if (env.AITRACK_PROJECT) q.set("project", env.AITRACK_PROJECT);
  if (env.AITRACK_RUN) q.set("run", env.AITRACK_RUN);
  return at + (q.size ? "?" + q : "");
}

async function readStdin() {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}
// <<< the talk with the tracker

/** The key of the tracker that is meant: of the one that opened this session, or of the one in the data folder. */
function keyOf(server, file) {
  if (file) return file;
  if (process.env[KEY_VAR] && server === process.env.AITRACK_SERVER) return process.env[KEY_VAR];
  return path.join(process.env.AITRACK_DATA_DIR ?? path.join(homedir(), ".aitrack"), "chat-key");
}

/** One report as JSON, the way the prompts give it. */
async function sendReport(argv) {
  let server = process.env.AITRACK_SERVER ?? "http://127.0.0.1:4317";
  let keyFile;
  let text;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--server") server = argv[++i] ?? server;
    else if (argv[i] === "--key-file") keyFile = argv[++i];
    else text = argv[i];
  }
  try {
    const answer = await tellTracker({ server, keyFile: keyOf(server, keyFile), at: "/api/report", text: text ?? (await readStdin()), wait: 10_000 });
    process.stdout.write(`${answer.text}\n`);
    if (answer.status >= 400) process.exitCode = 1;
  } catch (e) {
    process.stderr.write(`Not reported: ${e.message}\n`);
    process.exitCode = 1;
  }
}

async function hook(argv) {
  let tool;
  let server = process.env.AITRACK_SERVER ?? "http://127.0.0.1:4317";
  let keyFile;
  let payload;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--tool") tool = argv[++i];
    else if (argv[i] === "--server") server = argv[++i] ?? server;
    else if (argv[i] === "--key-file") keyFile = argv[++i];
    else if (argv[i].trim().startsWith("{")) payload = argv[i];
  }
  try {
    payload ??= await readStdin();
    if (!payload.trim()) return;
    await tellTracker({ server, keyFile: keyOf(server, keyFile), at: hookAddress("/api/hook", tool, process.env), text: payload, wait: 3000 });
  } catch {
    // The tracker may be closed; a hook must never get in the way of the agent.
  }
}

async function main() {
  if (process.argv[2] === "hook") return hook(process.argv.slice(3));
  if (process.argv[2] === "report") return sendReport(process.argv.slice(3));
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${e.message}\n\n${HELP}`);
    process.exit(2);
  }
  if (args.help) {
    process.stdout.write(HELP);
    return;
  }
  if (!args.task || !STATUSES.includes(args.status)) {
    process.stderr.write(`--task and a valid --status are required.\n\n${HELP}`);
    process.exit(2);
  }

  const report = {};
  for (const key of ["project", "task", "agent", "status", "summary", "reason", "pr", "verify"]) {
    if (args[key]) report[key] = args[key];
  }
  if (args["waiting-for"]) {
    report.waitingFor = args["waiting-for"].split(",").map((id) => id.trim()).filter(Boolean);
  }
  for (const [flag, field] of [
    ["issues", "issues"],
    ["follow-ups", "followUps"],
  ]) {
    if (!args[flag]) continue;
    try {
      const list = JSON.parse(args[flag]);
      if (!Array.isArray(list)) throw new Error("not a list");
      report[field] = list;
    } catch (e) {
      process.stderr.write(`--${flag} must be a JSON list: ${e.message}\n`);
      process.exit(2);
    }
  }
  const server = (args.server ?? process.env.AITRACK_SERVER ?? "http://127.0.0.1:4317").replace(/\/+$/, "");

  let delivered = false;
  if (!args.noHttp) {
    try {
      const res = await tellTracker({ server, keyFile: keyOf(server, args["key-file"]), at: "/api/report", text: JSON.stringify(report), wait: 4000 });
      const body = JSON.parse(res.text);
      if (res.status < 300) {
        delivered = true;
        process.stdout.write(`Reported ${report.task}: ${report.status} -> ${body.status ?? "ok"}\n`);
        if (Array.isArray(body.next) && body.next.length > 0) {
          process.stdout.write(`Ready for this chat next: ${body.next.map((t) => `${t.id} (${t.title})`).join(", ")}\n`);
        }
      } else {
        process.stderr.write(`Tracker refused the report (${res.status}): ${body.error ?? "unknown error"}\n`);
        if (res.status >= 400 && res.status < 500) process.exitCode = 1;
      }
    } catch (e) {
      process.stderr.write(`Not told to the tracker at ${server} (${e.message}); writing an inbox file instead.\n`);
    }
  }

  if (!delivered && process.exitCode !== 1) {
    const dir = path.resolve(args.inbox ?? path.join(repoRoot(), ".aitrack", "inbox"));
    mkdirSync(dir, { recursive: true });
    const safe = (s) => String(s).replace(/[^\w.-]/g, "_");
    const file = path.join(dir, `${safe(report.task)}-${safe(report.status)}-${Date.now()}.json`);
    writeFileSync(file, JSON.stringify(report, null, 2) + "\n", "utf8");
    process.stdout.write(`Wrote ${file}\n`);
  }

  process.stdout.write("\n```aitrack-report\n" + JSON.stringify(report) + "\n```\n");
}

main().catch((e) => {
  process.stderr.write(`${e?.stack ?? e}\n`);
  process.exit(1);
});
