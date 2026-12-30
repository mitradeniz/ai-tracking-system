import { execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, readlink, rm, writeFile } from "node:fs/promises";
import { ServerResponse } from "node:http";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectFileSchema, serializeProject } from "@aitrack/core";
import { startServer, type RunningServer } from "../src/index.ts";

// Every user of the computer can connect to the tracker's port, as often as they like.

const project = ProjectFileSchema.parse({ format: "aitrack", version: 1, project: { id: "demo", name: "Demo" }, agents: [{ id: "a", name: "A", tool: "claude" }], tasks: [{ id: "T1", title: "One", agent: "a" }] });
/** Longer than what fits into a connection that nobody reads. */
const LONG = "x".repeat(8 * 1024 * 1024);

let dir: string;
let ui: string;
const ends: Array<() => unknown> = [];
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aitrack-connections-"));
  ui = path.join(dir, "ui");
  await mkdir(ui);
  await writeFile(path.join(ui, "index.html"), "<title>tracker</title>");
  await writeFile(path.join(ui, "long.js"), LONG);
  await writeFile(path.join(dir, "demo.aitrack"), serializeProject(project));
});
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end();
});

const ask = (port: number, method: string, at: string, headers = "") => `${method} ${at} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n${headers}\r\n`;
/** A connection, and what came over it. */
async function connection(port: number): Promise<Socket & { got: string }> {
  const socket = Object.assign(connect(port, "127.0.0.1"), { got: "" });
  ends.push(() => socket.destroy());
  socket.on("error", () => undefined).on("data", (d: Buffer) => (socket.got += d.toString("latin1")));
  await new Promise<void>((r) => socket.once("connect", r).once("close", () => r()));
  return socket;
}
const many = (port: number, count: number) => Promise.all(Array.from({ length: count }, () => connection(port)));
/** For something that has to come, however busy the computer is. What is not there by then never comes. */
const COMES = { timeout: 30_000 };
const status = (s: { got: string }) => Number(/^HTTP\/1\.1 (\d+)/.exec(s.got)?.[1] ?? 0);

describe.skipIf(process.platform === "win32")("a tracker with few files left", () => {
  let bundle: string;
  let cli: string;
  // One file, as people run it: from its sources Node opens many at once, and on Linux that alone was too much now and then.
  beforeAll(async () => {
    const root = path.join(import.meta.dirname, "..");
    bundle = await mkdtemp(path.join(tmpdir(), "aitrack-connections-cli-"));
    cli = path.join(bundle, "cli.mjs");
    const { scripts } = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")) as { scripts: { build: string } };
    const build = scripts.build.replace("--outfile=dist/cli.js", `--outfile="${cli}"`);
    expect(build).toContain(cli);
    execFileSync(build, { cwd: root, shell: true, stdio: "pipe", env: { ...process.env, PATH: `${path.join(root, "../../node_modules/.bin")}${path.delimiter}${process.env.PATH}` } });
  }, 60_000);
  afterAll(() => rm(bundle, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  /** The real program, with this many files at most. */
  async function serve(files: number) {
    const child = spawn("sh", ["-c", `ulimit -n ${files}; exec "$0" "$@"`, process.execPath, cli, "serve", path.join(dir, "demo.aitrack"), "--port", "0", "--data-dir", path.join(dir, "data"), "--ui-dir", ui], { stdio: ["ignore", "pipe", "pipe"] });
    ends.push(() => child.kill("SIGKILL"));
    let out = "";
    for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (out += d));
    await expect.poll(() => out, { timeout: 15_000 }).toContain("#token=");
    const [, address, token] = /(http:\/\/127\.0\.0\.1:\d+)\/#token=(\w+)/.exec(out)!;
    const port = Number(new URL(address!).port);
    const headers = { "x-aitrack-token": token!, "content-type": "application/json" };
    return { address: address!, port, headers, head: `X-Aitrack-Token: ${token}\r\n`, ended: () => (child.exitCode === null ? null : out) };
  }

  /**
   * Connections until it has no file left for one more; those that are in. Nobody asks for a page before that: a busy
   * tracker would answer them one after the other, each with the same free file, and never run out. The last one of each
   * lot asks for the live updates, which need no file. It gets them once all before it are in, or is turned away.
   */
  async function full(port: number, head: string, files: number) {
    const all: Array<Awaited<ReturnType<typeof connection>>> = [];
    for (;;) {
      // Fewer at once than the system lets wait: it is the tracker that turns them away.
      const lot = await many(port, 20);
      all.push(...lot);
      const last = lot.at(-1)!;
      last.write(ask(port, "GET", "/api/stream", head));
      await expect.poll(() => last.destroyed || last.got.includes("event: hello"), COMES).toBe(true);
      if (last.destroyed) return all.filter((s) => !s.destroyed && !s.got);
      expect(all.length).toBeLessThan(files);
    }
  }

  it("goes on when a page cannot be opened, and answers again when there is room", async () => {
    const { address, port, headers, head, ended } = await serve(120);
    const live = await connection(port);
    live.write(ask(port, "GET", "/api/stream", head));
    await expect.poll(() => live.got, COMES).toContain("event: hello");
    const others = await full(port, head, 120);
    // The few files that are free again are taken by whoever does not read on.
    const [greedy, pages] = [others.slice(0, 20), others.slice(20)];
    for (const s of greedy) s.once("data", () => s.pause()).write(ask(port, "GET", "/long.js"));
    await expect.poll(() => greedy.filter((s) => !status(s) && !s.destroyed).length, COMES).toBe(0);
    for (const s of pages) s.write(ask(port, "GET", "/"));
    // It says so where it can: it is not only that nobody got through.
    await expect.poll(() => pages.filter((s) => !status(s) && !s.destroyed).length, COMES).toBe(0);
    expect(greedy.filter((s) => status(s) === 503).length).toBeGreaterThan(0);
    expect(pages.filter((s) => status(s) === 503).length).toBeGreaterThan(0);
    // Once there is some room, long answers begin, and who asked for them hangs up in the middle.
    for (const s of pages.slice(0, 40)) s.destroy();
    await expect.poll(async () => (await fetch(address)).status, COMES).toBe(200);
    const leaving = await many(port, 10);
    for (const s of leaving) s.once("data", () => s.pause()).write(ask(port, "GET", "/long.js"));
    await expect.poll(() => leaving.filter((s) => !status(s) && !s.destroyed).length, COMES).toBe(0);
    expect(leaving.filter((s) => status(s) === 200).length).toBeGreaterThan(0);
    expect(ended()).toBeNull();
    for (const s of [...others, ...leaving]) s.destroy();

    await expect.poll(async () => (await fetch(address)).text().catch(() => ""), COMES).toBe("<title>tracker</title>");
    expect((await fetch(`${address}/long.js`).then((r) => r.text())).length).toBe(LONG.length);
    const { projects } = (await (await fetch(`${address}/api/projects`, { headers })).json()) as { projects: Array<{ key: string }> };
    // The live updates of the page that was open all the time go on.
    expect((await fetch(`${address}/api/projects/${projects[0]!.key}/events`, { method: "POST", headers, body: JSON.stringify({ task: "T1", type: "started" }) })).status).toBeLessThan(300);
    await expect.poll(() => live.got, COMES).toContain("event: activity");
    expect(ended()).toBeNull();
  }, 120_000);

  it("has room for pages, the interface and hooks while one connection asks for more than it reads", async () => {
    const { address, port, headers, head, ended } = await serve(120);
    const live = await connection(port);
    live.write(ask(port, "GET", "/api/stream", head));
    await expect.poll(() => live.got, COMES).toContain("event: hello");
    const greedy = await connection(port);
    greedy.pause();
    greedy.write(ask(port, "GET", "/long.js").repeat(500));
    // One that waits for its answer first, and does not read that either.
    const idle = await connection(port);
    idle.pause();
    idle.write(ask(port, "GET", "/long.js"));
    await new Promise((r) => setTimeout(r, 500));

    const { projects } = (await (await fetch(`${address}/api/projects`, { headers })).json()) as { projects: Array<{ key: string }> };
    for (let i = 0; i < 5; i += 1) {
      expect(await (await fetch(address)).text()).toBe("<title>tracker</title>");
      expect((await (await fetch(`${address}/long.js`)).text()).length).toBe(LONG.length);
    }
    await fetch(`${address}/api/projects/${projects[0]!.key}/events`, { method: "POST", headers, body: JSON.stringify({ task: "T1", type: "started" }) });
    await expect.poll(() => live.got, COMES).toContain("event: activity");
    live.got = "";
    execFileSync(path.join(dir, "data/tell"), ["hook", "--server", address, "--tool", "claude"], {
      input: JSON.stringify({ hook_event_name: "Stop", session_id: "s-1", last_assistant_message: "Which colour?" }),
      env: { PATH: process.env.PATH, AITRACK_CHAT: "a", AITRACK_PROJECT: "demo" },
    });
    // The page that is open hears of it.
    await expect.poll(() => live.got, COMES).toMatch(/event: activity\ndata: .*"blocked"/);
    expect(ended()).toBeNull();
  }, 120_000);
});

describe("the connections of a tracker", () => {
  let app: RunningServer;
  let port: number;
  beforeEach(async () => {
    app = await startServer({ port: 0, dataDir: path.join(dir, "data"), projects: [path.join(dir, "demo.aitrack")], uiDir: ui, watch: false, cloud: false, ownCaller: async () => false });
    ({ port } = app);
    ends.push(() => app.close());
  });
  const open = () => new Promise<number>((resolve) => app.server.getConnections((_e, n) => resolve(n)));
  /** One after another, each taken by the tracker: the system lets only 128 wait on a Mac, and hangs up on the rest. */
  const taken = async (count: number) => {
    const all: Array<Awaited<ReturnType<typeof connection>>> = [];
    while (all.length < count) {
      const [socket] = await Promise.all([connection(port), once(app.server, "connection")]);
      all.push(socket);
    }
    return all;
  };
  const files = async () => (await readdir("/dev/fd")).length;
  /** How often the long file is open right now. */
  const held = async () => {
    if (process.platform === "linux") return (await Promise.all((await readdir("/proc/self/fd")).map((n) => readlink(`/proc/self/fd/${n}`).catch(() => "")))).filter((f) => f.endsWith("long.js")).length;
    return (await promisify(execFile)("lsof", ["-nP", "-p", String(process.pid)]).catch((e: { stdout: string }) => e)).stdout.split("\n").filter((l) => l.endsWith("long.js")).length;
  };
  const key = () => `X-Aitrack-Token: ${app.controlToken}\r\n`;

  it("are at most 200: the oldest that showed no key makes room, so pages, live updates and hooks go on", async () => {
    const live = await connection(port);
    live.write(ask(port, "GET", "/api/stream", key()));
    const page = await connection(port);
    page.write(ask(port, "GET", "/api/projects", key()));
    // One that showed a wrong key has shown none, as has one that asked what anybody may.
    const wrong = await connection(port);
    wrong.write(ask(port, "GET", "/api/projects", "X-Aitrack-Token: 0\r\n"));
    await expect.poll(() => [status(live), status(page), status(wrong)]).toEqual([200, 200, 401]);

    const others = await taken(197);
    for (const s of others) s.write(ask(port, "GET", "/api/health"));
    await expect.poll(() => others.every((s) => status(s) === 200)).toBe(true);
    expect(others.some((s) => s.destroyed)).toBe(false);
    expect(wrong.destroyed).toBe(false);
    const more = await taken(100);
    await expect.poll(open).toBe(200);
    await expect.poll(() => [wrong, ...others].filter((s) => s.destroyed).length).toBe(100);
    expect(wrong.destroyed).toBe(true);
    expect(more.some((s) => s.destroyed)).toBe(false);
    // A new page opens at once, and those that were there are still there.
    expect(await (await fetch(app.url)).text()).toBe("<title>tracker</title>");
    page.got = "";
    page.write(ask(port, "GET", "/api/projects", key()));
    await expect.poll(() => status(page)).toBe(200);
    await fetch(`${app.url}/api/projects/${app.manager.list()[0]!.key}/events`, { method: "POST", headers: { "content-type": "application/json", "x-aitrack-token": app.controlToken }, body: JSON.stringify({ task: "T1", type: "started" }) });
    await expect.poll(() => live.got).toContain("event: activity");
  });

  it("leave no file open when somebody hangs up in the middle of one", async () => {
    const before = await files();
    const sockets = await taken(30);
    for (const s of sockets) {
      s.pause();
      s.write(ask(port, "GET", "/long.js"));
    }
    await new Promise((r) => setTimeout(r, 300));
    for (const s of sockets) s.destroy();
    await expect.poll(open).toBe(0);
    await expect.poll(files).toBeLessThanOrEqual(before + 2);
  });

  it("have one answer under way: who asks for more meanwhile is hung up on", async () => {
    const [greedy, polite] = await taken(2);
    greedy!.pause();
    greedy!.write(ask(port, "GET", "/long.js").repeat(300));
    await expect.poll(open).toBe(1);
    // Also the file that was being opened when the connection ended.
    await expect.poll(held).toBe(0);
    // One question after another, as browsers and hooks do it.
    for (let i = 0; i < 20; i += 1) {
      polite!.got = "";
      polite!.write(ask(port, "GET", i % 2 ? "/" : "/api/health"));
      await expect.poll(() => polite!.got, { interval: 1 }).toMatch(i % 2 ? /^HTTP.*200[^]*tracker[^]*\r\n0\r\n\r\n$/ : /^HTTP.*200[^]*"ok":true[^]*\r\n0\r\n\r\n$/);
    }
    expect(polite!.destroyed).toBe(false);
  });

  it("are closed when nobody reads the answer, but not for reading slowly, and never while they are live", async () => {
    // Half a second for half a minute.
    const { setTimeout: real } = ServerResponse.prototype;
    const sooner = vi.spyOn(ServerResponse.prototype, "setTimeout").mockImplementation(function (this: ServerResponse, ms, then) {
      return real.call(this, ms / 60, then);
    });
    ends.push(() => sooner.mockRestore());
    const [unread, slow, live] = await taken(3);
    // A page's connection becomes the one for its live updates.
    live!.write(ask(port, "GET", "/api/projects", key()));
    await expect.poll(() => status(live!)).toBe(200);
    live!.write(ask(port, "GET", "/api/stream", key()));
    await expect.poll(() => live!.got).toContain("event: hello");
    unread!.pause();
    unread!.write(ask(port, "GET", "/long.js"));
    slow!.write(ask(port, "GET", "/long.js"));
    // Longer than the limit in all, with a pause after each part. Not a long one: Linux tells the other side of
    // new room only when there is a good deal of it, and that has to be within the half second.
    const began = Date.now();
    slow!.on("data", () => {
      if (Date.now() - began > 1500) return;
      slow!.pause();
      setTimeout(() => slow!.resume(), 20);
    });
    await expect.poll(held).toBe(2);
    await expect.poll(open, { timeout: 5000 }).toBe(2);
    await expect.poll(() => slow!.got.endsWith("0\r\n\r\n"), { timeout: 10_000 }).toBe(true);
    expect(Date.now() - began).toBeGreaterThan(1200);
    expect(slow!.got.length).toBeGreaterThan(LONG.length);
    await expect.poll(held).toBe(0);
    await fetch(`${app.url}/api/projects/${app.manager.list()[0]!.key}/events`, { method: "POST", headers: { "content-type": "application/json", "x-aitrack-token": app.controlToken }, body: JSON.stringify({ task: "T1", type: "started" }) });
    await expect.poll(() => live!.got).toContain("event: activity");
  }, 20_000);

  it("get the whole file, its head alone, and an error for one that is gone", async () => {
    const res = await fetch(`${app.url}/long.js`);
    expect(res.headers.get("content-type")).toContain("text/javascript");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await res.text()) === LONG).toBe(true);
    const head = await fetch(app.url, { method: "HEAD" });
    expect([head.status, await head.text()]).toEqual([200, ""]);
    app.supervisor.image = () => ({ path: path.join(dir, "gone.png"), type: "image/png" }) as never;
    expect((await fetch(`${app.url}/api/projects/${app.manager.list()[0]!.key}/manager/images/x`, { headers: { "x-aitrack-token": app.controlToken } })).status).toBe(404);
  });
});
