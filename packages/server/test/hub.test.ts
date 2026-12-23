import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { end, go, startHub } from "./hub.ts";

let dir: string;
const started: ChildProcess[] = [];
beforeEach(async () => void (dir = await mkdtemp(path.join(tmpdir(), "aitrack-end-"))));
afterEach(async () => {
  vi.restoreAllMocks();
  // Also when a test failed: one that is left would keep the test run from ending.
  for (const child of started.splice(0)) child.kill("SIGKILL");
  await rm(dir, { recursive: true, force: true });
});

const soon = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("ending a program", () => {
  /** A program in the folder that does this when it is asked to end. */
  const program = async (onEnd: string) => {
    const child = spawn(process.execPath, ["-e", `process.on("SIGTERM", () => { ${onEnd} }); setInterval(() => {}, 1000); console.log("ready")`], { cwd: dir, stdio: ["ignore", "pipe", "ignore"] });
    started.push(child);
    await new Promise((ready) => child.stdout.once("data", ready));
    return child;
  };

  it("is done when it is gone, with all that it still wrote", async () => {
    const child = await program(`setTimeout(() => { require("fs").writeFileSync("last.json", "{}"); process.exit(0); }, 300)`);
    // Twice at the same time: both wait.
    await Promise.all([end(child), end(child)]);
    expect(child.exitCode).toBe(0);
    expect(await readdir(dir)).toEqual(["last.json"]);
  });

  it("is done at once for one that has ended already, by itself or by force", async () => {
    for (const signal of ["SIGTERM", "SIGKILL"] as const) {
      const child = await program("process.exit(3)");
      const gone = new Promise((r) => child.once("exit", r));
      child.kill(signal);
      await gone;
      const kill = vi.spyOn(child, "kill");
      expect(await Promise.race([end(child).then(() => "done"), soon(1000)])).toBe("done");
      expect(kill).not.toHaveBeenCalled();
    }
  });

  it("does not wait for good: one that does not end is ended by force, and that is said", async () => {
    const said = vi.spyOn(console, "warn").mockImplementation(() => {});
    const child = await program("");
    await end(child, 200);
    expect(child.signalCode).toBe("SIGKILL");
    expect(said).toHaveBeenCalledOnce();
  });
});

describe.skipIf(!go)("stopping the hub", () => {
  it("is done only when the hub is gone, and then its folder can be removed", { timeout: 120_000 }, async () => {
    const hub = await startHub(dir);
    // A request that the hub is in the middle of: it says "100 Continue" when it starts to read, and waits for the rest.
    const request = connect(Number(new URL(hub.url).port), "127.0.0.1");
    const reading = new Promise<string>((r) => request.once("data", (d) => r(String(d))));
    request.write("POST /v1/auth/challenge HTTP/1.1\r\nHost: hub.test\r\nContent-Type: application/json\r\nContent-Length: 10\r\nExpect: 100-continue\r\n\r\n");
    expect(await reading).toContain("100 Continue");

    let stopped = false;
    const stopping = hub.stop().then(() => (stopped = true));
    await soon(300);
    expect(stopped).toBe(false);
    request.destroy();
    await stopping;
    await expect(fetch(`${hub.url}/v1/health`)).rejects.toThrow();
    await rm(dir, { recursive: true });
    await hub.stop();
  });
});
