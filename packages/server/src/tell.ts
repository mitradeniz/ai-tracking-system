import { chmod, readFile } from "node:fs/promises";
import path from "node:path";
import { PRIVATE_DIR, PRIVATE_FILE } from "./private.ts";
import { shq } from "./runners/terminal.ts";
import { writePrivateAtomic } from "./store.ts";

/**
 * What hooks and chats tell the tracker with. The tracker's port can be somebody else's: any user of this
 * computer can take it while no tracker runs, and a Terminal window goes on after the tracker ended. So
 * this program first asks whoever listens for a proof made from the chats' key, and says nothing before
 * it has one. Everything goes over one connection, and the proofs are for that connection: who has shown
 * the key is who gets the text, also when the tracker ends or starts again in between. The key itself is
 * never sent, and an answer counts only with a proof for this very question. The other side is in
 * control.ts (chatTalk).
 *
 * It lies in the data folder, written at each start, and runs on the program the tracker runs on (the
 * desktop app is one that can run a script as Node does), so it needs nothing installed.
 * packages/reporter has the same part between the marks; a test compares them.
 */
export const TELL = String.raw`// Written by AI Tracking System each time it starts: changes are lost.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";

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

const [what, ...argv] = process.argv.slice(2);
const given = {};
let text;
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === "--check") given.check = true;
  else if (argv[i].startsWith("--")) given[argv[i].slice(2)] = argv[(i += 1)];
  else text = argv[i];
}
// Else this computer would be asked, and do it.
if ("computer" in given && (!given.computer || given.computer.startsWith("--"))) {
  process.stderr.write("Name the computer: --computer <name>\n");
  process.exit(2);
}
const env = process.env;
// Another computer of the person is asked over the hub: it may look at its programs first.
const THERE = 140_000;
const server = given.server || env.AITRACK_SERVER || "";
// The key of the tracker that is meant: of the one that opened this session, or of the one that wrote this file.
const keyFile = given["key-file"] || (env[KEY_VAR] && server === env.AITRACK_SERVER ? env[KEY_VAR] : path.join(import.meta.dirname, "chat-key"));

if (what === "report") {
  try {
    const answer = await tellTracker({ server, keyFile, at: "/api/report", text: text ?? (await readStdin()), wait: 10_000 });
    process.stdout.write(answer.text + "\n");
    if (answer.status >= 400) process.exitCode = 1;
  } catch (e) {
    process.stderr.write("Not reported: " + (e.message || e.code) + "\n");
    process.exitCode = 1;
  }
} else if (what === "look") {
  // What the app knows about itself. It changes nothing.
  try {
    const answer = await tellTracker({
      server: server || "http://127.0.0.1:4317",
      keyFile,
      at: "/api/look",
      text: JSON.stringify({ project: given.project, check: given.check, computer: given.computer }),
      wait: given.computer ? THERE : given.check ? 75_000 : 30_000,
    });
    const said = JSON.parse(answer.text);
    if (answer.status >= 400) throw new Error(said.error);
    process.stdout.write(JSON.stringify(said, null, 2) + "\n");
  } catch (e) {
    process.stderr.write("Not seen: " + (e.code === "ECONNREFUSED" ? "the app is not running on this computer" : e.message || e.code) + "\n");
    process.exitCode = 1;
  }
} else if (what === "do") {
  // What a chat may do in the app for the person. The app knows the chat by what it gave this session.
  try {
    const [project, token] = (env.AITRACK_CHAT_TOKEN || "").split(".");
    if (!token) throw new Error("only a chat that the app started can do this, and this session is none");
    const { server: _s, "key-file": _k, computer, ...args } = given;
    // A folder on another computer is not where this one would look for it.
    if (args.folder && !computer) args.folder = path.resolve(args.folder);
    const answer = await tellTracker({
      server: server || "http://127.0.0.1:4317",
      keyFile,
      at: "/api/do",
      text: JSON.stringify({ chat: { key: project, chat: env.AITRACK_CHAT }, action: text, args, computer }),
      wait: computer ? THERE : 75_000,
      sign: (sent) => createHmac("sha256", token).update("aitrack chat acts\n" + sent).digest("hex"),
    });
    const said = JSON.parse(answer.text);
    if (answer.status >= 400) throw new Error(said.error);
    process.stdout.write(JSON.stringify(said, null, 2) + "\n");
  } catch (e) {
    process.stderr.write("Not done: " + (e.code === "ECONNREFUSED" ? "the app is not running on this computer" : e.message || e.code) + "\n");
    process.exitCode = 1;
  }
} else if (what === "hook" || what === "permission") {
  // A hook never gets in the way of the chat: whatever happens, it ends well and says nothing.
  const permission = what === "permission";
  try {
    const answer = await tellTracker({
      server,
      keyFile,
      at: hookAddress(permission ? "/api/hook/permission" : "/api/hook", given.tool, env),
      text: text ?? (await readStdin()),
      wait: permission ? 8000 : 3000,
    });
    // Claude Code takes it as the decision. Nothing: it asks the person.
    if (permission && answer.status === 200) process.stdout.write(answer.text);
  } catch {
    // The tracker is closed, or somebody else is at its port.
  }
} else {
  process.stderr.write("Usage: tell report|hook|permission [--server <url>] [--tool <name>] [--key-file <file>] [json]\n       tell look [--computer <name>] [--project <id> [--check]] [--server <url>]\n       tell do list | open|folder|add-chat|set-chat|cowork|dispatch|remove [--computer <name>] --project <id> [...] [--why <words>]\n");
  process.exitCode = 2;
}
`;

/** How a chat starts it. */
export const tellFile = (dataDir: string): string => path.join(path.resolve(dataDir), "tell");

/** Puts it in the data folder, for the program this tracker runs on. One that is running is not disturbed. */
export async function writeTell(dataDir: string, program = process.execPath): Promise<string> {
  const file = tellFile(dataDir);
  const script = `${file}.mjs`;
  const start = [
    "#!/bin/sh",
    "# Written by AI Tracking System each time it starts: changes are lost.",
    `program=${shq(program)}`,
    '[ -x "$program" ] || program=node',
    // What a project sets for its own programs is not meant for this one.
    "unset NODE_OPTIONS",
    // The desktop app then runs the script, as Node does.
    "export ELECTRON_RUN_AS_NODE=1",
    `exec "$program" ${shq(script)} "$@"`,
    "",
  ].join("\n");
  for (const [at, text, mode] of [[script, TELL, PRIVATE_FILE], [file, start, PRIVATE_DIR]] as const) {
    if ((await readFile(at, "utf8").catch(() => null)) !== text) await writePrivateAtomic(at, text, mode);
    await chmod(at, mode).catch(() => undefined);
  }
  return file;
}
