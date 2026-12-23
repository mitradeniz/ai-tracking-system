import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
const status = (s: { got: string }) => Number(/^HTTP\/1\.1 (\d+)/.exec(s.got)?.[1] ?? 0);

describe.skipIf(process.platform === "win32")("a tracker with few files left", () => {
  it("goes on when a page cannot be opened, and answers again when there is room", async () => {
    const cli = path.join(import.meta.dirname, "../src/cli.ts");
    const child = spawn("sh", ["-c", 'ulimit -n 100; exec "$0" "$@"', process.execPath, "--import", import.meta.resolve("tsx"), cli, "serve", path.join(dir, "demo.aitrack"), "--port", "0", "--data-dir", path.join(dir, "data"), "--ui-dir", ui], { stdio: ["ignore", "pipe", "pipe"] });
    ends.push(() => child.kill("SIGKILL"));
    let out = "";
    for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (out += d));
    await expect.poll(() => out, { timeout: 15_000 }).toContain("#token=");
    const [, address, token] = /(http:\/\/127\.0\.0\.1:\d+)\/#token=(\w+)/.exec(out)!;
    const port = Number(new URL(address!).port);
    const head = `X-Aitrack-Token: ${token}\r\n`;

    const live = await connection(port);
    live.write(ask(port, "GET", "/api/stream", head));
    await expect.poll(() => live.got).toContain("event: hello");
    // More connections than it can have files.
    const others = await many(port, 150);
    for (const s of others) s.write(ask(port, "GET", "/"));
    // It says so where it can: it is not only that nobody got through.
    await expect.poll(() => others.filter((s) => status(s) === 503).length, { timeout: 5000 }).toBeGreaterThan(10);
    for (const s of others) if (!s.destroyed) s.write(ask(port, "GET", "/long.js"));
    await new Promise((r) => setTimeout(r, 300));
    expect(child.exitCode, out).toBeNull();
    for (const s of others) s.destroy();

    await expect.poll(async () => (await fetch(address!)).text().catch(() => ""), { timeout: 5000 }).toBe("<title>tracker</title>");
    expect((await fetch(`${address}/long.js`).then((r) => r.text())).length).toBe(LONG.length);
    const headers = { "x-aitrack-token": token!, "content-type": "application/json" };
    const { projects } = (await (await fetch(`${address}/api/projects`, { headers })).json()) as { projects: Array<{ key: string }> };
    // The live updates of the page that was open all the time go on.
    expect((await fetch(`${address}/api/projects/${projects[0]!.key}/events`, { method: "POST", headers, body: JSON.stringify({ task: "T1", type: "started" }) })).status).toBeLessThan(300);
    await expect.poll(() => live.got).toContain("event: activity");
  }, 40_000);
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
    const files = async () => (await import("node:fs/promises")).readdir("/dev/fd").then((l) => l.length);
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
