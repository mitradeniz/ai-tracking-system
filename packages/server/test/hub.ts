/** The real Go hub and a phone, for the tests that need them: built here when Go is installed. */

import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { readdir, readFile, stat } from "node:fs/promises";
import { createServer as createHttpServer, request } from "node:http";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deviceCode } from "@aitrack/core";
import { ContentKeys, deviceKey, HubClient, HubReader, NodeFiles, TrustStore } from "../src/cloud/node.ts";
import type { TaskActions } from "../src/cloud/tasks.ts";

export const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** Whether Go is installed; the tests against the hub are skipped otherwise. */
export const go = (() => {
  try {
    execFileSync("go", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

/**
 * How long to wait for what has to come, however slow the computer is now. No test says anything by it: it is only
 * there so that one that would never get there ends, before the time of the test itself, and says where it stood.
 */
export const STUCK = 100_000;

export const until = async (check: () => boolean | Promise<boolean>, ms = 8000, every = 50) => {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, every));
  }
};

/**
 * Ends a program, and is done when it is gone: until then it may still write into its folder. At once for one that
 * has ended already. One that does not end in time is ended by force: a hook has 10 seconds, and nobody waits for good.
 */
export async function end(child: ChildProcess, ms = 5000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  child.kill();
  const late = setTimeout(() => {
    console.warn(`${child.spawnfile} did not end in ${ms} ms: ended by force`);
    child.kill("SIGKILL");
  }, ms);
  await gone;
  clearTimeout(late);
}

/** What is written in a text, and in the base64url parts of it (an envelope's payload is one), two deep. */
export function readable(text: string, deep = 2): string {
  const parts = deep ? (text.match(/[A-Za-z0-9_-]{16,}/g) ?? []) : [];
  return [text, ...(parts.length ? [readable(parts.map((p) => Buffer.from(p, "base64url").toString("utf8")).join("\n"), deep - 1)] : [])].join("\n");
}
/**
 * The words that are in a text. A short one counts only when it stands on its own: four letters in a row
 * come up by chance in a signature or in closed content ("renk" in "…-frenkGS0…").
 */
/** The whole lines of a file that programs still write to: what follows the last line's end is one that is only half there. */
export const wholeLines = async (file: string) => (await readFile(file, "utf8").catch(() => "")).split("\n").slice(0, -1).filter(Boolean);
export const wordsIn = (text: string, words: string[]) =>
  words.filter((w) => (w.length >= 8 ? text.includes(w) : new RegExp(`(?<![\\w-])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(text)));

/** For a computer that is sent none of the task screen's commands. */
export const noTasks: TaskActions = { reply: async () => "ok", answer: async () => "ok", decide: async () => "ok", show: async () => "ok", later: async () => "ok", stop: async () => "ok", access: async () => "ok" };

/**
 * Between the app and the hub: counts what is asked, and can stand in for a hub that is not itself
 * ("busy": it refuses with 429; "down": the connection breaks; "silent": it never answers). "change" writes an
 * answer anew before it goes on (not the stream's); undefined: the hub has a fault there.
 */
export async function startCounter(hub: string) {
  const asked: string[] = [];
  /** What was sent to the hub, word for word. */
  const sent: Buffer[] = [];
  const state = { mode: "pass" as "pass" | "busy" | "down" | "silent", change: undefined as ((at: string, json: Record<string, unknown>) => Record<string, unknown> | undefined | Promise<Record<string, unknown>>) | undefined, /** What does not reach the hub at all ("change" only spoils its answer). */ lose: undefined as ((at: string) => boolean) | undefined, /** What reaches the hub only once this is over. */ hold: undefined as ((at: string) => Promise<void> | undefined) | undefined };
  const server = createHttpServer(async (req, res) => {
    const at = `${req.method} ${new URL(req.url ?? "/", hub).pathname}`;
    asked.push(at);
    req.on("data", (d: Buffer) => sent.push(d));
    if (state.mode === "silent") return;
    if (state.mode === "down" || state.lose?.(at)) return void req.socket.destroy();
    if (state.mode === "busy") return void res.writeHead(429, { "content-type": "application/json" }).end('{"error":"too many requests"}');
    const held = state.hold?.(at);
    if (held) {
      // Its content waits with it: what is read meanwhile would be missing when it goes on.
      req.pause();
      await held;
      // Whoever sent it has given up, and its content went with that: a request without it is not what was held back.
      if (res.destroyed) return;
    }
    const on = request(new URL(req.url ?? "/", hub), { method: req.method, headers: req.headers }, (r) => {
      const { change } = state;
      if (change && !at.endsWith("/stream")) {
        const parts: Buffer[] = [];
        r.on("data", (d: Buffer) => parts.push(d)).on("end", async () => {
          const json = await change(at, JSON.parse(Buffer.concat(parts).toString("utf8") || "{}") as Record<string, unknown>);
          res.writeHead(json ? (r.statusCode ?? 502) : 503, { "content-type": "application/json" }).end(JSON.stringify(json ?? { error: "a fault" }));
        });
        return;
      }
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    on.on("error", () => res.destroy());
    res.on("close", () => on.destroy());
    req.pipe(on);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    state,
    /** Ends the connections that are open now. */
    cut: () => server.closeAllConnections(),
    asked,
    sent: () => Buffer.concat(sent).toString("utf8"),
    /** How often something was asked since the last "clear". */
    count: (what: string) => asked.filter((a) => a === what).length,
    /** Requests anyone may make: the hub limits these per address. */
    open: () => asked.filter((a) => a.startsWith("POST /v1/auth/") || a === "POST /v1/devices").length,
    clear: () => void asked.splice(0),
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/**
 * All files of a folder that a program is still writing to, as one text. The hub writes a file beside the old one and
 * renames it into place, so one that was listed can be gone when its turn comes: then all of it is read again, as what
 * was in it stands under another name now.
 */
export async function allText(dir: string, read = (file: string) => readFile(file, "utf8")): Promise<string> {
  const of = async (at: string): Promise<string> => {
    let out = "";
    for (const e of await readdir(at, { withFileTypes: true })) out += e.isDirectory() ? await of(path.join(at, e.name)) : await read(path.join(at, e.name));
    return out;
  };
  for (;;) {
    try {
      return await of(dir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      await stat(dir); // The folder itself is missing: that is an error.
    }
  }
}

/**
 * Builds the hub into a folder and starts it there. "openLimit": how many requests it takes at once from one address,
 * and from one device; 0: the hub's own limits, as it runs for real. Otherwise far above what a test sends: one file
 * starts the same computer 14 times in half a minute, about 4300 requests, and a fast machine went over 1000 with them.
 */
export async function startHub(dir: string, openLimit = 10_000) {
  const bin = path.join(dir, "aitrack-hub");
  const data = path.join(dir, "hub");
  // "pipe": what the compiler says is in the error, also in a worker of the test run.
  execFileSync("go", ["build", "-o", bin, "."], { cwd: path.join(repo, "hub"), stdio: "pipe" });
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const hub = spawn(bin, ["-addr", `127.0.0.1:${port}`, "-data", data, "-id", "hub.test", "-open-limit", String(openLimit), "-device-limit", String(openLimit)], { stdio: "ignore" });
  await until(async () => (await fetch(`${url}/v1/health`).catch(() => null))?.ok === true, 15000);
  return {
    url,
    setupCode: (await readFile(path.join(data, "setup-code"), "utf8")).trim(),
    /** Wait for it before the folder is removed, or a hub is started in it again. */
    stop: () => end(hub),
    /** Everything the hub wrote to its disk, as one text. */
    disk: () => allText(data),
    /** A phone as the tests see it: its own files, its keys, and what it can read. */
    async phone(name: string) {
      const files = new NodeFiles(path.join(dir, name.toLowerCase()));
      const key = await deviceKey(files);
      const client = new HubClient({ hub: url, hubId: "hub.test", name }, key);
      const trust = await new TrustStore(files.trust).load();
      const reader = new HubReader(client, key, trust, new ContentKeys(files.keys));
      return { files, key, client, trust, reader, code: await deviceCode(key.jwk) };
    },
  };
}
export type TestHub = Awaited<ReturnType<typeof startHub>>;
