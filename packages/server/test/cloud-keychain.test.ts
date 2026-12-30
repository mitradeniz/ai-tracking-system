/** This computer's keys in the Mac's Keychain: the move there, cut short anywhere, and an old installation. */

import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { exportPrivateJwk, generateDeviceKey, generateEncKey, hubProjectId } from "@aitrack/core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startServer, type RunningServer } from "../src/index.ts";
import { CloudAdmin } from "../src/cloud/admin.ts";
import { moveKeys } from "../src/cloud/device-key.ts";
import { KeychainError, openKeychain, SERVICE, type SecretStore } from "../src/cloud/keychain.ts";
import { CloudNode, ContentKeys, deviceKey, NodeFiles, type NodeActions } from "../src/cloud/node.ts";
import { allText, go, noTasks, repo, startHub, until, type TestHub } from "./hub.ts";

/** Every program the code starts, with its arguments: any program of this computer can read those. */
const started = vi.hoisted(() => [] as string[][]);
/** While it is closed no program starts: what must not reach `security` does not, also when the code is wrong. */
const gate = vi.hoisted(() => ({ closed: false, exit: undefined as number | undefined }));
vi.mock("node:child_process", async (load) => {
  const real = await load<typeof import("node:child_process")>();
  const spy = (...a: Parameters<typeof real.spawn>) => {
    started.push([String(a[0]), ...(Array.isArray(a[1]) ? a[1].map(String) : [])]);
    if (gate.closed) throw new Error("a program was started");
    // `security` as it ends when it refuses, with words of another language.
    if (gate.exit !== undefined && a[0] === "/usr/bin/security") return real.spawn("/bin/sh", ["-c", `echo "Benutzerinteraktion ist nicht erlaubt." >&2; exit ${gate.exit}`], a[2]!);
    return real.spawn(...a);
  };
  return { ...real, spawn: spy as unknown as typeof real.spawn };
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aitrack-keychain-"));
  started.length = 0;
});
afterEach(async () => {
  gate.closed = false;
  gate.exit = undefined;
  vi.useRealTimers();
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const PROJECT = "demo";
interface Old {
  d: string;
  enc: { d: string };
}
/** The folder of a computer that has its keys in files: its own in device.json, content keys in keys.json. */
async function oldInstallation(at: string) {
  await mkdir(at, { recursive: true, mode: 0o700 });
  const files = new NodeFiles(at);
  const { kid } = await deviceKey(files);
  const keys = new ContentKeys(files.keys);
  const { key } = await keys.mine(PROJECT, new Set(["d_phone"]));
  await keys.giving(PROJECT, key.id, ["d_phone"]);
  await keys.kept(PROJECT, key.id, ["d_phone"], true);
  await keys.add("d_other", PROJECT, { id: "k".repeat(22), key: "K".repeat(43) });
  const device = JSON.parse(await readFile(files.key, "utf8")) as Old;
  return { kid, mine: key, secrets: [device.d, device.enc.d, key.key, "K".repeat(43)] };
}
/** The app may be writing there. */
const everything = (at: string) => allText(at);
const found = async (at: string, secrets: string[]) => {
  const text = await everything(at);
  return secrets.filter((s) => text.includes(s)).length;
};

/** A Keychain in memory. "act" is asked before each use: it may throw, never answer, or change what is read. */
function memory(items = new Map<string, string>(), act: (n: number, what: "read" | "write") => unknown = () => undefined) {
  let n = 0;
  const store: SecretStore = {
    read: async (a) => {
      const said = await act((n += 1), "read");
      return typeof said === "string" ? said : (items.get(a) ?? null);
    },
    write: async (a, s, replace) => {
      const said = await act((n += 1), "write");
      if (replace || !items.has(a)) items.set(a, s);
      if (said === "die") await new Promise(() => undefined);
    },
  };
  return { items, open: () => store, uses: () => n };
}
const never = () => new Promise<never>(() => undefined);

describe("the move to the Keychain", () => {
  it("takes the keys out of the folder and leaves the same device", async () => {
    const old = await oldInstallation(dir);
    expect(await found(dir, old.secrets)).toBe(4);
    const kc = memory();
    const files = new NodeFiles(dir, true, kc.open);
    expect(await moveKeys(files, () => undefined)).toBe(true);
    const key = await deviceKey(files);
    const keys = await new ContentKeys(files.keys, key).load();
    expect(key.kid).toBe(old.kid);
    expect(await found(dir, [...old.secrets, key.local!.key])).toBe(0);
    expect((await stat(files.key)).mode & 0o777).toBe(0o600);
    // The devices that have this computer's content keys go on with them.
    expect(await keys.mine(PROJECT, new Set(["d_phone"]))).toEqual({ key: old.mine, missing: [] });

    // `aitrack cloud …` moves nothing, and reads what the app moved; also what it writes stays closed.
    const cli = new NodeFiles(dir, false, kc.open);
    const again = await deviceKey(cli);
    expect(again.kid).toBe(old.kid);
    const theirs = new ContentKeys(cli.keys, again);
    expect(await theirs.theirs(PROJECT, "d_other")).toHaveLength(1);
    await theirs.add("d_other", PROJECT, { id: "n".repeat(22), key: "N".repeat(43) });
    expect(await found(dir, [...old.secrets, "N".repeat(43)])).toBe(0);
    expect(await new ContentKeys(cli.keys, again).theirs(PROJECT, "d_other")).toHaveLength(2);
    // Nothing left to move.
    expect(await moveKeys(new NodeFiles(dir, true, kc.open), () => undefined)).toBe(false);
  });

  it("loses nothing when it is cut short at any step, and is finished by the next start", async () => {
    // What the move asks of the Keychain: what is there, the write, what is there now.
    for (const step of [1, 2, 2.5, 3]) {
      const at = path.join(dir, String(step));
      const old = await oldInstallation(at);
      const kc = memory(new Map(), (n) => (n === Math.floor(step) ? (step === 2.5 ? "die" : never()) : undefined));
      // It never comes back: what is on the disk then is what a computer that lost its power has.
      void moveKeys(new NodeFiles(at, true, kc.open), () => undefined);
      await until(() => kc.uses() >= Math.floor(step) && (step !== 2.5 || kc.items.size === 1));
      await new Promise((r) => setTimeout(r, 30));
      expect(await found(at, old.secrets), `step ${step}`).toBe(4);
      expect((await deviceKey(new NodeFiles(at))).kid).toBe(old.kid);

      const next = new NodeFiles(at, true, memory(kc.items).open);
      expect(await moveKeys(next, () => undefined)).toBe(true);
      expect((await deviceKey(next)).kid).toBe(old.kid);
      expect(kc.items.size).toBe(1);
    }
  });

  it("closes the content keys also when it stopped right before them", async () => {
    const old = await oldInstallation(dir);
    const kc = memory();
    await moveKeys(new NodeFiles(dir, true, kc.open), () => undefined);
    // device.json is moved, keys.json is not.
    expect(await found(dir, old.secrets)).toBe(2);
    const files = new NodeFiles(dir, true, kc.open);
    const keys = await new ContentKeys(files.keys, await deviceKey(files)).load();
    expect((await keys.mine(PROJECT, new Set(["d_phone"]))).key).toEqual(old.mine);
    expect(await found(dir, old.secrets)).toBe(0);
  });

  it("goes on with the key of a move that was cut short, so what that closed still opens", async () => {
    const old = await oldInstallation(dir);
    const plain = await readFile(path.join(dir, "device.json"), "utf8");
    const kc = memory();
    const first = new NodeFiles(dir, true, kc.open);
    await moveKeys(first, () => undefined);
    await new ContentKeys(first.keys, await deviceKey(first)).load();
    // The step of device.json is lost (a disk that was not written in time), the rest is not.
    await writeFile(path.join(dir, "device.json"), plain);
    const next = new NodeFiles(dir, true, kc.open);
    await moveKeys(next, () => undefined);
    expect((await (await new ContentKeys(next.keys, await deviceKey(next)).load()).mine(PROJECT, new Set(["d_phone"]))).key).toEqual(old.mine);
  });

  it("is not undone by the write of an app that was killed, when that arrives late", async () => {
    const old = await oldInstallation(dir);
    let arrives = () => undefined as void;
    const kc = memory();
    // The first app is gone; the `security` it started is still about to write.
    void moveKeys(new NodeFiles(dir, true, memory(kc.items, (n) => (n === 2 ? new Promise<void>((r) => (arrives = r)) : undefined)).open), () => undefined);
    await new Promise((r) => setTimeout(r, 30));
    const files = new NodeFiles(dir, true, kc.open);
    expect(await moveKeys(files, () => undefined)).toBe(true);
    await new ContentKeys(files.keys, await deviceKey(files)).load();
    const item = [...kc.items.values()][0];
    arrives();
    await new Promise((r) => setTimeout(r, 30));
    expect([...kc.items.values()]).toEqual([item]);
    const next = new NodeFiles(dir, true, kc.open);
    expect((await (await new ContentKeys(next.keys, await deviceKey(next)).load()).mine(PROJECT, new Set(["d_phone"]))).key).toEqual(old.mine);
  });

  it("puts right an item that is there and holds something else", async () => {
    const old = await oldInstallation(dir);
    const plain = await readFile(path.join(dir, "device.json"), "utf8");
    const { enc, ...sign } = JSON.parse(plain) as Old;
    const another = await exportPrivateJwk((await generateEncKey(true)).privateKey);
    // Damaged, or this device with an encryption key that is not the one others know.
    for (const there of ["damaged", JSON.stringify({ sign, enc: another, local: { id: "x".repeat(22), key: "X".repeat(43) } })]) {
      await writeFile(path.join(dir, "device.json"), plain);
      const kc = memory(new Map([[old.kid, there]]));
      expect(await moveKeys(new NodeFiles(dir, true, kc.open), () => undefined)).toBe(true);
      expect(JSON.parse(kc.items.get(old.kid)!)).toMatchObject({ sign: { d: sign.d }, enc: { d: enc.d } });
      expect((await deviceKey(new NodeFiles(dir, false, kc.open))).kid).toBe(old.kid);
    }
  });

  it("keeps the file when the Keychain refuses, or gives back something else", async () => {
    const old = await oldInstallation(dir);
    const refuses = () => {
      throw new Error("locked");
    };
    for (const act of [refuses, (n: number) => (n === 2 ? refuses() : undefined), (n: number) => (n === 3 ? "something else" : undefined), (n: number) => (n === 3 ? refuses() : undefined)]) {
      const said: string[] = [];
      const files = new NodeFiles(dir, true, memory(new Map(), act).open);
      expect(await moveKeys(files, (m) => said.push(m))).toBe(false);
      expect(said).toHaveLength(1);
      expect(await found(dir, old.secrets)).toBe(4);
      // It works from the file as before.
      const key = await deviceKey(files);
      expect(key).toMatchObject({ kid: old.kid });
      expect(key.local).toBeUndefined();
    }
  });

  it("never writes a new computer's keys to the folder, except where there is no Keychain to take them", async () => {
    const kc = memory();
    const files = new NodeFiles(dir, true, kc.open);
    const key = await deviceKey(files);
    const item = JSON.parse(kc.items.get(key.kid)!) as { sign: Old; enc: { d: string }; local: { key: string } };
    expect(await found(dir, [item.sign.d, item.enc.d, item.local.key])).toBe(0);
    expect((await deviceKey(new NodeFiles(dir, false, kc.open))).kid).toBe(key.kid);

    const other = path.join(dir, "other");
    const file = await deviceKey(new NodeFiles(other, true, memory(new Map(), () => Promise.reject(new Error("no Keychain"))).open));
    expect((await deviceKey(new NodeFiles(other))).kid).toBe(file.kid);
    expect(JSON.parse(await readFile(path.join(other, "device.json"), "utf8"))).toHaveProperty("d");
  });
});

describe("a Keychain that does not give the key", () => {
  const moved = async () => {
    const old = await oldInstallation(dir);
    const kc = memory();
    await moveKeys(new NodeFiles(dir, true, kc.open), () => undefined);
    return { old, kc, file: await readFile(path.join(dir, "device.json"), "utf8") };
  };

  it("makes no other device of this computer, and says what to do", async () => {
    const { kc, file } = await moved();
    // The folder on another Mac: the item is not there.
    await expect(deviceKey(new NodeFiles(dir, true, memory().open))).rejects.toThrow(/not in the Keychain.*another Mac/);
    // Another device's item under this name, or a damaged one.
    const [kid, text] = [...kc.items][0]!;
    const sign = await exportPrivateJwk((await generateDeviceKey(true)).privateKey);
    const enc = await exportPrivateJwk((await generateEncKey(true)).privateKey);
    for (const bad of ["{}", text.slice(0, 50), JSON.stringify({ sign, enc, local: { id: "x", key: "y" } })]) {
      await expect(deviceKey(new NodeFiles(dir, true, memory(new Map([[kid, bad]])).open)), bad.slice(0, 20)).rejects.toThrow(/damaged/);
    }
    expect(await readFile(path.join(dir, "device.json"), "utf8")).toBe(file);
  });

  it("is asked once, not each time the app's screen looks; the next start asks again", async () => {
    const { old, kc } = await moved();
    let locked = true;
    const kc2 = memory(kc.items, () => (locked ? Promise.reject(new Error("The Keychain did not answer")) : undefined));
    const data = path.join(dir, "data");
    await mkdir(data);
    execFileSync("cp", ["-R", ...["device.json", "keys.json"].map((f) => path.join(dir, f)), data]);
    await writeFile(path.join(data, "config.json"), JSON.stringify({ hub: "http://127.0.0.1:9", hubId: "hub.test", name: "Mac", enabled: true }));
    const files = new NodeFiles(data, true, kc2.open);
    const admin = new CloudAdmin(data, undefined, files);
    for (let i = 0; i < 3; i += 1) expect(await admin.view()).toMatchObject({ configured: true, name: "Mac", keys: "keychain", error: "The Keychain did not answer", devices: [] });
    await expect(admin.connect({ hub: "http://127.0.0.1:9", name: "Mac" })).rejects.toThrow("did not answer");
    expect(kc2.uses()).toBe(1);
    locked = false;
    await moveKeys(files, () => undefined);
    expect((await deviceKey(files)).kid).toBe(old.kid);
    await deviceKey(files);
    expect(kc2.uses()).toBe(2);
  });

  it("tells the screen by a fixed word why", async () => {
    const { kc, file } = await moved();
    const [kid, text] = [...kc.items][0]!;
    const item = JSON.parse(text) as { sign: { d: string } };
    // Whole to look at, and no key: the private half is another's.
    const other = await exportPrivateJwk((await generateDeviceKey(true)).privateKey);
    const unusable = JSON.stringify({ ...item, sign: { ...item.sign, d: other.d } });
    const refuses = (e: Error) => memory(kc.items, () => Promise.reject(e));
    const cases: [string, ReturnType<typeof memory>][] = [
      ["key-locked", refuses(new KeychainError("x", "key-locked"))],
      ["key-missing", memory()],
      ["key-damaged", memory(new Map([[kid, text.slice(0, 50)]]))],
      ["key-damaged", memory(new Map([[kid, unusable]]))],
      // Its text says one thing, its word another: the word counts.
      ["key-failed", refuses(new KeychainError("This computer's key is not in the Keychain. It is locked."))],
      ["key-failed", refuses(new Error("something else"))],
    ];
    const config = path.join(dir, "cloud", "config.json");
    await mkdir(path.dirname(config));
    await writeFile(path.join(dir, "cloud", "device.json"), file);
    for (const [problem, store] of cases) {
      const look = () => new CloudAdmin(dir, undefined, new NodeFiles(path.join(dir, "cloud"), true, store.open)).view();
      await rm(config, { force: true });
      // Before it is connected as well: connecting needs the key.
      const before = await look();
      expect(before).toMatchObject({ configured: false, problem, keys: "keychain" });
      for (const enabled of [true, false]) {
        await writeFile(config, JSON.stringify({ hub: "http://127.0.0.1:9", hubId: "hub.test", name: "Mac", enabled }));
        const v = await look();
        expect(v).toMatchObject({ configured: true, enabled, problem, keys: "keychain", error: expect.stringMatching(/./) });
        expect([v.kid, v.code]).toEqual([undefined, undefined]);
      }
    }
    expect(await readFile(path.join(dir, "cloud", "device.json"), "utf8")).toBe(file);
  });

  it("knows a locked Keychain by how `security` ends, not by what it writes", async () => {
    const file = path.join(dir, "x.keychain-db");
    await writeFile(file, "");
    const system = Object.getOwnPropertyDescriptor(process, "platform")!;
    const problemOf = (exit: number) => {
      gate.exit = exit;
      return openKeychain(file).read("d_x").then((v) => v, (e: KeychainError) => e.problem);
    };
    try {
      Object.defineProperty(process, "platform", { value: "darwin" });
      // Nobody may be asked (two of them), a wrong password, the question was canceled.
      for (const exit of [29, 36, 51, 128]) expect(await problemOf(exit), String(exit)).toBe("key-locked");
      for (const exit of [1, 2, 50, 152]) expect(await problemOf(exit), String(exit)).toBe("key-failed");
      expect(await problemOf(44)).toBeNull();
      await expect(openKeychain(path.join(dir, "none")).read("d_x")).rejects.toMatchObject({ problem: "key-missing" });
      // This folder was copied from a Mac.
      Object.defineProperty(process, "platform", { value: "linux" });
      await expect(openKeychain().read("d_x")).rejects.toMatchObject({ problem: "key-missing" });
    } finally {
      Object.defineProperty(process, "platform", system);
    }
  });

  it("calls a key file damaged only when it could be read", async () => {
    await oldInstallation(dir);
    const files = new NodeFiles(dir);
    const whole = await readFile(files.key, "utf8");
    const other = await exportPrivateJwk((await generateDeviceKey(true)).privateKey);
    for (const bad of ["", whole.slice(0, 60), "{}", JSON.stringify({ ...(JSON.parse(whole) as object), d: other.d })]) {
      await writeFile(files.key, bad);
      await expect(deviceKey(new NodeFiles(dir)), bad.slice(0, 20)).rejects.toMatchObject({ problem: "key-damaged" });
      expect(await readFile(files.key, "utf8")).toBe(bad);
    }
    await rm(files.key);
    await mkdir(files.key);
    await expect(deviceKey(new NodeFiles(dir))).rejects.toMatchObject({ problem: "key-failed", message: expect.stringContaining("cannot be read") });
  });

  it("makes no key for a screen that is only looked at", async () => {
    expect(await new CloudAdmin(dir).view()).toEqual({ configured: false });
    expect(existsSync(new NodeFiles(path.join(dir, "cloud")).key)).toBe(false);
  });

  it("leaves a project to the other computer that wants it, and goes on alone without one", async () => {
    vi.useFakeTimers({ toFake: ["Date", "performance", "setInterval", "clearInterval"] });
    await moved();
    const actions = { projects: () => [{ key: "shared", hubId: hubProjectId("shared"), name: "S" }, { key: "own", hubId: hubProjectId("own"), name: "O" }], tasks: noTasks } as unknown as NodeActions;
    await writeFile(path.join(dir, "config.json"), JSON.stringify({ hub: "http://127.0.0.1:9", hubId: "hub.test", name: "Mac", enabled: true }));
    await writeFile(path.join(dir, "lead.json"), JSON.stringify({ rivals: { [hubProjectId("shared")]: Date.now() } }));
    const node = new CloudNode(new NodeFiles(dir, true, memory(new Map(), () => Promise.reject(new Error("locked"))).open), path.join(dir, "events"), actions);
    const changed: string[] = [];
    node.onLead = (k) => changed.push(k);
    await expect(node.start()).rejects.toThrow("locked");
    expect(node.leadOf("own")).toMatchObject({ here: false, waiting: true });
    await vi.advanceTimersByTimeAsync(21_000);
    expect(node.leadOf("shared")).toMatchObject({ here: false, waiting: true });
    expect(node.leadOf("own")).toEqual({ here: true });
    expect(changed).toContain("own");
    node.stop();
  });
});

describe("a new key for a computer that lost its own", () => {
  const at = () => path.join(dir, "cloud");
  const files = (kc = memory(), keychain: boolean = true) => new NodeFiles(at(), keychain, kc.open);
  /** Every file of the folder as it is, by name. */
  const folder = async () => Object.fromEntries(await Promise.all((await readdir(at())).sort().map(async (f) => [f, await readFile(path.join(at(), f), "utf8").catch(() => "a folder")] as const)));
  const kidOf = async (f: NodeFiles) => (await deviceKey(f)).kid;
  /** The app around the admin: whether its node runs, and how often it was started anew. */
  const admin = (f: NodeFiles, running = false) => {
    const count = { starts: 0 };
    return Object.assign(new CloudAdmin(dir, { node: () => (running ? ({ status: () => ({ connected: true }), strangers: () => [] } as unknown as CloudNode) : null), restart: async () => void (count.starts += 1) }, f), { count });
  };
  /** Set up, with its keys in this Keychain. */
  const moved = async () => {
    const old = await oldInstallation(at());
    const kc = memory();
    await moveKeys(files(kc), () => undefined);
    await writeFile(path.join(at(), "config.json"), JSON.stringify({ hub: "http://127.0.0.1:9/", hubId: "hub.test", name: "Mac", enabled: false }));
    return { old, kc, file: await readFile(files().key, "utf8") };
  };

  it("puts the old file aside and leaves the Keychain's items alone, whatever is wrong with the key", async () => {
    const { old, kc, file } = await moved();
    const text = kc.items.get(old.kid)!;
    const cases: [string, NodeFiles, Map<string, string>, string][] = [];
    for (const [name, items] of [["missing", new Map([["d_another", "is not ours"]])], ["damaged", new Map([[old.kid, text.slice(0, 50)]])]] as const) cases.push([name, files(memory(items)), items, file]);
    cases.push(["a damaged file", files(undefined, false), new Map(), '{"kty":"EC"']);
    const kids = new Set([old.kid]);
    for (const [name, f, items, before] of cases) {
      for (const x of await readdir(at())) if (x.startsWith("device.json")) await rm(path.join(at(), x));
      await writeFile(f.key, before, { mode: 0o600 });
      const itemsBefore = [...items];
      const rest = await folder();
      const a = admin(f);
      expect((await a.view()).problem, name).toMatch(/^key-(missing|damaged)$/);
      const r = await a.newKey();
      const now = await folder();
      expect(r.aside, name).toMatch(/^device\.json\.\d{8}T\d{6}Z\.old$/);
      expect(now[r.aside], name).toBe(before);
      if (process.platform !== "win32") expect((await stat(path.join(at(), r.aside))).mode & 0o077, name).toBe(0);
      // Nothing else in the folder was touched, and no item of the Keychain: there is one more, for the new key.
      expect({ ...now, "device.json": "", [r.aside]: undefined }).toEqual({ ...rest, "device.json": "", [r.aside]: undefined });
      expect([...items].slice(0, itemsBefore.length), name).toEqual(itemsBefore);
      const kid = await kidOf(f);
      expect(kids.has(kid), name).toBe(false);
      kids.add(kid);
      const v = await a.view();
      expect(v).toMatchObject({ kid, code: r.code, keys: f.keychain ? "keychain" : "file" });
      expect(v.problem).toBeUndefined();
      expect(a.count.starts).toBe(1);
      // Asked twice (two clicks): the new key is sound, and stays.
      await expect(a.newKey(), name).rejects.toMatchObject({ status: 409 });
      expect(await kidOf(f)).toBe(kid);
      expect(await folder()).toEqual(now);
    }
  });

  it("refuses for a key that is sound, locked away or not to be read for an unknown reason, and changes nothing", async () => {
    const { old, kc, file } = await moved();
    const refuses = (e: Error) => files(memory(kc.items, () => Promise.reject(e)));
    const nothing = async (f: NodeFiles, says: RegExp, why: string) => {
      const [before, items] = [await folder(), [...kc.items]];
      const a = admin(f, true);
      await expect(a.newKey(), why).rejects.toMatchObject({ status: 409, message: expect.stringMatching(says) });
      expect(await folder(), why).toEqual(before);
      expect([...kc.items], why).toEqual(items);
      expect(a.count.starts, why).toBe(0);
    };
    await nothing(files(kc), /works: it stays/, "sound, in the Keychain");
    await nothing(refuses(new KeychainError("closed", "key-locked")), /may still be good/, "locked");
    await nothing(refuses(new KeychainError("This computer's key is not in the Keychain")), /may still be good/, "unknown, whatever its text says");
    await nothing(refuses(new Error("x")), /may still be good/, "unknown");
    expect(await readFile(files().key, "utf8")).toBe(file);
    // In a file.
    await rm(files().key);
    await nothing(files(undefined, false), /has no key yet/, "none was made");
    const plain = await kidOf(files(undefined, false));
    expect(plain).not.toBe(old.kid);
    await nothing(files(undefined, false), /works: it stays/, "sound, in a file");
    await rm(files().key);
    await mkdir(files().key);
    await nothing(files(undefined, false), /may still be good/, "a file that cannot be read");
  });

  it("looks at the key when it is asked, not at what the screen saw before", async () => {
    const { old, kc, file } = await moved();
    const text = kc.items.get(old.kid)!;
    let locked = false;
    const items = new Map<string, string>();
    const f = files(memory(items, () => (locked ? Promise.reject(new KeychainError("closed", "key-locked")) : undefined)));
    const a = admin(f);
    expect(await a.view()).toMatchObject({ problem: "key-missing" });
    // Locked by now: it stays, and the screen says so.
    locked = true;
    await expect(a.newKey()).rejects.toMatchObject({ status: 409 });
    expect(await a.view()).toMatchObject({ problem: "key-locked" });
    // The item is back (put back from a backup): the same device again, and the app starts with it.
    locked = false;
    items.set(old.kid, text);
    expect(a.count.starts).toBe(0);
    await expect(a.newKey()).rejects.toMatchObject({ status: 409 });
    expect(await a.view()).toMatchObject({ kid: old.kid });
    expect(a.count.starts).toBe(1);
    // A key this app works with is not lost to it because the Keychain was locked since.
    locked = true;
    await expect(a.newKey()).rejects.toMatchObject({ status: 409 });
    expect(await kidOf(f)).toBe(old.kid);
    expect(await readFile(f.key, "utf8")).toBe(file);
  });

  it("writes over nothing that was put aside before, also within the same second", async () => {
    await moved();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T01:47:10.500Z") });
    const f = files(undefined, false);
    await writeFile(path.join(at(), "device.json.20261223T014710Z.old"), "put aside before");
    const names: string[] = [];
    for (const text of ["first", "second"]) {
      await writeFile(f.key, text);
      const { aside } = await admin(new NodeFiles(at())).newKey();
      expect(await readFile(path.join(at(), aside), "utf8")).toBe(text);
      names.push(aside);
    }
    expect(names).toEqual(["device.json.20261223T014710Z-2.old", "device.json.20261223T014710Z-3.old"]);
    expect(await readFile(path.join(at(), "device.json.20261223T014710Z.old"), "utf8")).toBe("put aside before");
  });
});

describe("the app when its key cannot be read", () => {
  it("runs on, and does not manage a project that another computer wants", async () => {
    // A key file that is no key: the same as a locked Keychain, on every system.
    const data = path.join(dir, "data");
    const cloud = path.join(data, "cloud");
    await mkdir(cloud, { recursive: true });
    const example = path.join(dir, "landing-page.aitrack");
    await writeFile(example, await readFile(path.join(repo, "examples", "landing-page.aitrack")));
    await writeFile(path.join(cloud, "device.json"), JSON.stringify({ keychain: { account: "d_x", file: path.join(dir, "none.keychain-db") } }));
    await writeFile(path.join(cloud, "config.json"), JSON.stringify({ hub: "http://127.0.0.1:9", hubId: "hub.test", name: "Mac", enabled: true }));
    const app = await startServer({ port: 0, dataDir: data, watch: false, projects: [example] });
    try {
      const { key } = app.manager.list()[0]!;
      expect(app.cloud).toBeNull();
      // It just started: who manages the project is not known yet, so nothing starts by itself.
      expect(app.runs.lead(key)).toMatchObject({ here: false, waiting: true });
    } finally {
      await app.close();
    }
  });
});

describe("the content keys' file", () => {
  it("keeps the last state when many are saved at once, and starts over when its key is gone", async () => {
    const kc = memory();
    const key = await deviceKey(new NodeFiles(dir, true, kc.open));
    const file = path.join(dir, "keys.json");
    const keys = new ContentKeys(file, key);
    await Promise.all(Array.from({ length: 20 }, (_, i) => keys.add("d_other", PROJECT, { id: `k${i}`, key: "K" })));
    expect(await new ContentKeys(file, key).theirs(PROJECT, "d_other")).toHaveLength(20);
    const other = await deviceKey(new NodeFiles(path.join(dir, "other"), true, memory().open));
    expect(await new ContentKeys(file, other).theirs(PROJECT, "d_other")).toEqual([]);
    expect(await new ContentKeys(file).theirs(PROJECT, "d_other")).toEqual([]);
  });
});

it.skipIf(process.platform !== "darwin")("is an error, and not the end of the app, when no file is left to start `security` with", async () => {
  // In a program of its own, with few files. Nothing starts there, and the file it names is no Keychain.
  const script = path.join(dir, "full.mjs");
  const contents = `import { openSync, writeSync } from "node:fs";
    import { openKeychain } from ${JSON.stringify(path.join(repo, "packages/server/src/cloud/keychain.ts"))};
    const store = openKeychain(${JSON.stringify(script)});
    try { for (;;) openSync("/dev/null", "r"); } catch (e) { writeSync(1, e.code + " "); }
    for (const ask of [() => store.read("d_x"), () => store.write("d_x", "s")]) await ask().then(() => writeSync(1, "done "), (e) => writeSync(1, e.constructor.name + ": " + e.message + " "));
    writeSync(1, "goes on");`;
  await build({ stdin: { contents, resolveDir: repo, loader: "ts" }, outfile: script, bundle: true, platform: "node", format: "esm", logLevel: "silent" });
  const out = execFileSync("/bin/sh", ["-c", 'ulimit -n 60; exec "$0" "$1"', process.execPath, script], { stdio: ["ignore", "pipe", "pipe"] }).toString();
  expect(out).toMatch(/^EMFILE (KeychainError: The Keychain cannot be used: spawn \S+ EMFILE ){2}goes on$/);
});

describe.skipIf(process.platform !== "darwin")("with a real Keychain, made for the test", () => {
  let home: string;
  let keychain: string;
  /**
   * All of it runs in a home of its own, where the test's Keychain is the default one: whatever goes wrong,
   * nothing is written to the Keychain of the person who runs the tests, nor changes their list.
   */
  const personsHome = process.env.HOME;
  const security = (...args: string[]) => {
    if (process.env.HOME !== home) throw new Error("not in the test's home");
    return execFileSync("/usr/bin/security", args, { stdio: ["ignore", "pipe", "pipe"] }).toString();
  };
  beforeAll(async () => {
    home = await realpath(await mkdtemp(path.join(tmpdir(), "aitrack kş-")));
    await mkdir(path.join(home, "Library", "Preferences"), { recursive: true });
    process.env.HOME = home;
    keychain = path.join(home, "test.keychain-db");
    security("create-keychain", "-p", "test", keychain);
    security("list-keychains", "-d", "user", "-s", keychain);
    security("default-keychain", "-d", "user", "-s", keychain);
    if (!security("default-keychain", "-d", "user").includes(keychain)) throw new Error("the test's Keychain is not the default one");
    // It does not lock itself while the tests run.
    security("set-keychain-settings", keychain);
  });
  afterAll(async () => {
    security("delete-keychain", keychain);
    process.env.HOME = personsHome;
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it("moves the keys there, and shows them to no other program on the way", async () => {
    const old = await oldInstallation(dir);
    const files = new NodeFiles(dir, keychain);
    expect(await moveKeys(files, (m) => expect.fail(m))).toBe(true);
    const key = await deviceKey(files);
    await new ContentKeys(files.keys, key).load();
    expect(await found(dir, [...old.secrets, key.local!.key])).toBe(0);
    expect(JSON.parse(await readFile(files.key, "utf8"))).toMatchObject({ keychain: { account: old.kid, file: keychain } });
    // Read by its file's word alone, as `aitrack cloud …` does.
    const cli = await deviceKey(new NodeFiles(dir));
    expect(cli).toMatchObject({ kid: old.kid, local: key.local });

    expect(started.length).toBeGreaterThan(3);
    const shown = JSON.stringify(started);
    const hex = (s: string) => Buffer.from(s).toString("hex");
    for (const s of [...old.secrets, key.local!.key]) for (const t of [s, hex(s)]) expect(shown).not.toContain(t);
    expect(started.every(([program]) => program === "/usr/bin/security")).toBe(true);
  });

  it("uses the person's default Keychain when none is named", async () => {
    const old = await oldInstallation(dir);
    const files = new NodeFiles(dir, true);
    expect(await moveKeys(files, (m) => expect.fail(m))).toBe(true);
    expect(JSON.parse(await readFile(files.key, "utf8"))).toMatchObject({ kid: old.kid, keychain: { account: old.kid } });
    expect((await deviceKey(new NodeFiles(dir))).kid).toBe(old.kid);
    expect(security("find-generic-password", "-s", SERVICE, "-a", old.kid, keychain)).toContain(old.kid);
  });

  it("asks macOS for nothing that would open a window or land in another Keychain", async () => {
    const store = openKeychain(keychain);
    expect(await store.read("d_none")).toBeNull();
    started.length = 0;
    gate.closed = true;
    // A line that `security` would cut, a Keychain that is not there, names that are something else.
    await expect(store.write("d_long", "x".repeat(2000))).rejects.toThrow("too long");
    await expect(openKeychain(path.join(home, "none.keychain-db")).write("d_x", "s")).rejects.toThrow("no Keychain at");
    for (const name of ['x" -A', "a b", ""]) await expect(store.write(name, "s"), name).rejects.toThrow("no name");
    expect(started).toEqual([]);
    gate.closed = false;
    // What fits is whole.
    const long = "y".repeat(1700);
    await store.write("d_long", long);
    expect(await store.read("d_long")).toBe(long);
    // One that is there stays, unless it is to be replaced.
    await store.write("d_long", '{"a":"b c"}');
    expect(await store.read("d_long")).toBe(long);
    await store.write("d_long", '{"a":"b c"}', true);
    expect(await store.read("d_long")).toBe('{"a":"b c"}');
  });

  it("survives being killed at any moment of the move", async () => {
    const script = path.join(dir, "move.mjs");
    const entry = `import { moveKeys, deviceKey } from ${JSON.stringify(path.join(repo, "packages/server/src/cloud/device-key.ts"))};
      import { NodeFiles, ContentKeys } from ${JSON.stringify(path.join(repo, "packages/server/src/cloud/node.ts"))};
      const files = new NodeFiles(process.argv[2], process.argv[3]);
      process.stdout.write("go");
      await moveKeys(files, () => undefined);
      await new ContentKeys(files.keys, await deviceKey(files)).load();
      process.stdout.write("done");`;
    await build({ stdin: { contents: entry, resolveDir: repo, loader: "ts" }, outfile: script, bundle: true, platform: "node", format: "esm", logLevel: "silent", banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' } });
    let done = 0;
    let cut = 0;
    for (let i = 0; i < 16; i += 1) {
      const at = path.join(dir, `run-${i}`);
      const old = await oldInstallation(at);
      const p = spawn(process.execPath, [script, at, keychain], { stdio: ["ignore", "pipe", "inherit"] });
      let out = "";
      p.stdout!.on("data", (d: Buffer) => (out += d.toString()));
      const gone = new Promise((r) => p.on("close", r));
      await until(() => out.startsWith("go") || p.exitCode !== null, 10_000, 1);
      await new Promise((r) => setTimeout(r, i * 12));
      p.kill("SIGKILL");
      await gone;
      if (out.endsWith("done")) done += 1;
      else cut += 1;
      // The same device, before anything is finished and after.
      expect((await deviceKey(new NodeFiles(at))).kid, `killed after ${i * 12} ms`).toBe(old.kid);
      const files = new NodeFiles(at, keychain);
      await moveKeys(files, (m) => expect.fail(m));
      const keys = await new ContentKeys(files.keys, await deviceKey(files)).load();
      expect((await keys.mine(PROJECT, new Set(["d_phone"]))).key).toEqual(old.mine);
      expect(await found(at, old.secrets)).toBe(0);
    }
    // Some were killed on the way: else this showed nothing.
    expect(cut, `${done} finished`).toBeGreaterThan(3);
  }, 60_000);

  describe.skipIf(!go)("an old installation on the real hub", () => {
    let hub: TestHub;
    let app: RunningServer | null = null;
    let hubDir: string;
    beforeAll(async () => {
      hubDir = await mkdtemp(path.join(tmpdir(), "aitrack-keychain-hub-"));
      // Go keeps what it built before in the person's home.
      process.env.HOME = personsHome;
      hub = await startHub(hubDir).finally(() => (process.env.HOME = home));
    }, 120_000);
    afterEach(async () => {
      await app?.close();
      app = null;
    });
    afterAll(async () => {
      await hub?.stop();
      await rm(hubDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    });

    it("goes on as the same device: the hub, the phone's trust and what it can read", async () => {
      const data = path.join(dir, "data");
      const example = path.join(dir, "landing-page.aitrack");
      await writeFile(example, await readFile(path.join(repo, "examples", "landing-page.aitrack")));
      const open = (keychainFile?: string) => startServer({ port: 0, dataDir: data, watch: false, projects: [example], ...(keychainFile && { keychain: keychainFile }) });

      // As it was: keys in files, a phone that reads the board.
      const admin = new CloudAdmin(data);
      const me = await admin.connect({ hub: hub.url, name: "Mac", hubId: "hub.test", setupCode: hub.setupCode });
      const phone = await hub.phone("Phone");
      await phone.client.register(undefined, "app");
      await admin.approve(phone.code);
      await phone.trust.addLocal((await deviceKey(admin.files)).jwk, "Mac");
      app = await open();
      const project = hubProjectId(app.manager.list()[0]!.id!);
      const board = () => phone.reader.doc(project, "board").catch(() => null);
      await until(async () => Boolean(await board()), 15_000);
      const before = JSON.parse(await readFile(admin.files.key, "utf8")) as Old;
      const mine = (JSON.parse(await readFile(admin.files.keys, "utf8")) as { own: Record<string, { key: string }> }).own[project]!.key;
      const secrets = [before.d, before.enc.d, mine];
      expect(await found(admin.files.dir, secrets)).toBe(3);
      await app.close();

      // The new version, twice: it moves the keys, and finds them there.
      for (const start of ["first", "second"]) {
        app = await open(keychain);
        await until(() => app!.cloud?.status().connected === true, 15_000);
        expect(app.cloud!.status().kid, start).toBe(me.kid);
        expect(await found(admin.files.dir, secrets), start).toBe(0);
        const rev = (await board())!.seq;
        await app.manager.addEvent(app.manager.list()[0]!.key, { type: "note", message: start }, "ui").catch(() => undefined);
        expect((await board())!.seq).toBeGreaterThanOrEqual(rev);
        // The phone's content key is the one it had: nothing had to be given anew.
        expect((await phone.client.call<{ grants: unknown[] }>("GET", `v1/projects/${project}/keys`)).grants).toHaveLength(1);
        await app.close();
        app = null;
      }

      // The command line, in a program of its own.
      const cli = path.join(dir, "cli.mjs");
      await build({ entryPoints: [path.join(repo, "packages/server/src/cli.ts")], outfile: cli, bundle: true, platform: "node", format: "esm", logLevel: "silent", banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' } });
      const status = execFileSync(process.execPath, [cli, "cloud", "status", "--data-dir", data]).toString();
      expect(status).toContain(me.kid);
      expect(status).toContain(me.code);
      expect(status).toContain("in this Mac's Keychain");
      expect(status).toContain("Phone");
    }, 90_000);
  });

  it("leaves the person's own list of Keychains as it was", () => {
    const names = execFileSync("/usr/bin/security", ["list-keychains", "-d", "user"], { env: { ...process.env, HOME: personsHome } }).toString();
    expect(names).not.toContain(path.basename(keychain));
    expect(existsSync(keychain)).toBe(true);
  });
});
