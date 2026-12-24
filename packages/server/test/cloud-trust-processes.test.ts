import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir, uptime } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deviceId, exportPublicJwk, generateDeviceKey, newPayload, signEnvelope, type PublicJwk } from "@aitrack/core";
import { CloudAdmin } from "../src/cloud/admin.ts";
import { LOCK, locked } from "../src/cloud/lock.ts";
import { TrustStore, type HubDevice } from "../src/cloud/trust.ts";
import { STUCK, until } from "./hub.ts";

// The app and `aitrack cloud …` are two processes, and both change this computer's trust list.
let dir: string;
let children: ChildProcess[];
const patience = LOCK.patience;
const file = () => path.join(dir, "cloud", "trust.json");
const lock = () => `${file()}.lock`;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aitrack-processes-"));
  children = [];
});
afterEach(async () => {
  LOCK.patience = patience;
  vi.restoreAllMocks();
  for (const c of children) c.kill("SIGKILL");
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const SCRIPT = fileURLToPath(new URL("./trust-child.ts", import.meta.url));
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

/** Another process. "said" is what it printed so far; "done" its end. */
function other(...args: string[]) {
  const p = spawn(process.execPath, ["--import", "tsx", SCRIPT, ...args], { cwd: ROOT, stdio: [args[0] === "older" ? "pipe" : "ignore", "pipe", "pipe"] });
  children.push(p);
  const c = { p, said: "", done: new Promise<number | null>((r) => p.once("close", r)) };
  for (const s of [p.stdout!, p.stderr!]) s.setEncoding("utf8").on("data", (x: string) => (c.said += x));
  return c;
}

const key = async () => {
  const pair = await generateDeviceKey();
  const jwk = await exportPublicJwk(pair.publicKey);
  return { kid: await deviceId(jwk), jwk, sign: pair.privateKey };
};
const kids = async () => (await new TrustStore(file()).load()).list().map((k) => k.kid);

describe("two processes with one trust list", () => {
  it("loses neither what one takes out nor what the other lets in", async () => {
    const list = new TrustStore(file());
    const lost: { kid: string; jwk: PublicJwk }[] = await Promise.all(Array.from({ length: 12 }, key));
    for (const k of lost) await list.addLocal(k.jwk, "Lost");
    const adds = other("add", file(), "25");
    await until(() => adds.said.includes("ready"), 20_000);
    for (const k of lost) expect(await list.remove(k.kid)).toBe(true);
    expect(await adds.done, adds.said).toBe(0);
    const added = adds.said.split("\n").filter((l) => l.startsWith("d_"));
    expect(added).toHaveLength(25);
    expect((await kids()).sort()).toEqual([...added].sort());
    const saved = JSON.parse(await readFile(file(), "utf8")) as { gone: Record<string, number> };
    expect(Object.keys(saved.gone).sort()).toEqual(lost.map((k) => k.kid).sort());
    expect(await readdir(path.dirname(file()))).toEqual(["trust.json"]);
  }, 60_000);

  it("takes a device out from Terminal while the app takes in what it signed", async () => {
    const laptop = await key();
    const app = new TrustStore(file());
    await app.addLocal(laptop.jwk, "Laptop", { kind: "node" });
    let ends = false;
    let looks = 0;
    // The app looks at the hub's list all the time, and each time there is somebody new in it.
    const looking = (async () => {
      const rows: HubDevice[] = [];
      while (!ends) {
        const d = await key();
        const approval = await signEnvelope(laptop.sign, laptop.kid, newPayload("device.trust", "*", { device: { kid: d.kid, name: "x", kind: "app", jwk: d.jwk } }, 60_000));
        rows.push({ ...d, name: "x", kind: "app", state: "active", approval });
        await app.sync(rows.slice(-20));
        looks += 1;
      }
    })();
    try {
      const terminal = other("cloud", dir, "untrust", laptop.kid);
      expect(await terminal.done, terminal.said).toBe(0);
      expect(terminal.said).toContain("No longer trusted here.");
      const before = looks;
      await until(() => looks > before + 2, 20_000);
    } finally {
      ends = true;
      await looking;
    }
    expect(await kids()).toEqual([]);
  }, 60_000);

  it("takes it out again when a version of the app without a lock writes it back, and says so when that does not help", async () => {
    const [laptop, mac] = [await key(), await key()];
    const list = new TrustStore(file());
    await list.addLocal(mac.jwk, "Studio", { kind: "node" });
    await list.addLocal(laptop.jwk, "Laptop", { kind: "node" });
    const old = await readFile(file(), "utf8");
    const admin = new CloudAdmin(dir);
    /**
     * The app has taken the laptop out and is about to look whether it stayed out. What the other version does "meanwhile" is
     * done before that look, however long it takes: by the clock, a slow computer would let the app look first.
     */
    let meanwhile: () => Promise<unknown> = async () => undefined;
    let looks = 0;
    const load = TrustStore.prototype.load;
    /** Who is in the file now; undefined when it cannot be read. */
    const saved = async () => {
      try {
        return (JSON.parse(await readFile(file(), "utf8")) as { keys: { kid: string }[] }).keys.map((k) => k.kid);
      } catch {
        return undefined;
      }
    };
    vi.spyOn(TrustStore.prototype, "load").mockImplementation(async function (this: TrustStore) {
      if ((await saved())?.includes(laptop.kid) === false) {
        looks += 1;
        // The app gives the other one a moment before it looks.
        expect(Date.now() - (await stat(file())).mtimeMs).toBeGreaterThan(150);
        await meanwhile();
      }
      return load.call(this);
    });
    // Once, a moment after it was taken out.
    meanwhile = async () => looks === 1 && (await writeFile(file(), old));
    expect(await admin.untrust(laptop.kid)).toBe(true);
    expect([looks, await saved()]).toEqual([2, [mac.kid]]);
    // Not even when what is there afterwards cannot be read: that says nothing about who is out.
    await writeFile(file(), old);
    meanwhile = () => writeFile(file(), "{");
    await expect(admin.untrust(laptop.kid)).rejects.toMatchObject({ status: 503 });
    expect(looks).toBe(3);
    // Again and again: never "No longer trusted here.".
    await writeFile(file(), old);
    const older = other("older", file());
    await until(() => older.said.includes("ready"), STUCK);
    let times = 0;
    meanwhile = async () => {
      times += 1;
      older.p.stdin!.write("again\n");
      await until(() => older.said.split("written back").length > times, STUCK, 5);
    };
    await expect(admin.untrust(laptop.kid)).rejects.toMatchObject({ status: 503, message: expect.stringMatching(/could not be changed: the device is still in/) });
    expect(times).toBeGreaterThan(1);
  }, 180_000);
});

describe("the lock between processes", () => {
  const work = async () => "done";

  it("waits for a process that has it, and goes on when that one was killed", async () => {
    const holder = other("hold", file());
    await until(() => holder.said.includes("ready"), 20_000);
    LOCK.patience = 300;
    await expect(locked(file(), work)).rejects.toThrow(new RegExp(`in use by another program \\(process ${holder.p.pid}\\)`));
    // Not taken away from it, and nobody else can change the list: the person is told.
    const k = await key();
    await expect(new CloudAdmin(dir).untrust(k.kid)).rejects.toMatchObject({ status: 503 });
    expect(await readFile(lock(), "utf8")).toMatch(new RegExp(`^${holder.p.pid} `));
    expect(existsSync(file())).toBe(false);
    LOCK.patience = patience;
    const waits = locked(file(), work);
    holder.p.kill("SIGKILL");
    expect(await waits).toBe("done");
    expect(await readdir(path.dirname(file()))).toEqual([]);
  }, 40_000);

  it("takes away what a crash or a restart of the computer left behind", async () => {
    const ended = other("nothing", file());
    await ended.done;
    await mkdir(path.dirname(file()));
    // Its process ended; the number is this process's own now; it is from before the computer started.
    for (const text of [`${ended.p.pid} x\n`, `${process.pid} x\n`]) {
      await writeFile(lock(), text);
      expect(await locked(file(), work), text).toBe("done");
    }
    await writeFile(lock(), `${process.ppid} x\n`);
    const then = Date.now() / 1000 - uptime() - 60;
    await utimes(lock(), then, then);
    expect(await locked(file(), work)).toBe("done");
    // It crashed before it wrote whose it is.
    LOCK.patience = 200;
    await writeFile(lock(), "");
    expect(await locked(file(), work)).toBe("done");
    expect(await readdir(path.dirname(file()))).toEqual([]);
  }, 40_000);

  it("lets one in at a time, also when all of them find one that was left behind", async () => {
    const ended = other("nothing", file());
    await ended.done;
    await mkdir(path.dirname(file()));
    let inside = 0;
    for (let round = 0; round < 10; round += 1) {
      await writeFile(lock(), `${ended.p.pid} x\n`);
      await Promise.all(
        Array.from({ length: 8 }, () =>
          locked(file(), async () => {
            inside += 1;
            expect(inside).toBe(1);
            await new Promise((r) => setTimeout(r, 1));
            inside -= 1;
          }),
        ),
      );
    }
    expect(await readdir(path.dirname(file()))).toEqual([]);
  }, 40_000);

  it("is given back when the work fails", async () => {
    const said = vi.fn();
    await locked(file(), () => Promise.reject(new Error("full"))).catch((e: Error) => said(e.message));
    expect(said).toHaveBeenCalledWith("full");
    expect(await locked(file(), work)).toBe("done");
  });
});
