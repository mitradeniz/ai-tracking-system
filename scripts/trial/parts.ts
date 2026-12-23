/** What the trial is made of: the real hub, the computer, the phone, and what they stand on. */

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import type { CloudView } from "../../packages/server/src/cloud/admin.ts";

export const here = path.dirname(fileURLToPath(import.meta.url));
export const repo = path.resolve(here, "../..");
/** What is built for the trial; git leaves "out" folders alone. */
export const out = path.join(here, "out");

/** The phone's code when the app was first put on a real phone (ATS-02): the oldest one that can still be in use. */
export const FIRST_PHONE = "bac3c3d";

export const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export async function until(check: () => unknown, ms: number, every = 100): Promise<boolean> {
  const end = performance.now() + ms;
  while (!(await check())) {
    if (performance.now() > end) return false;
    await wait(every);
  }
  return true;
}

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
  const { port } = s.address() as AddressInfo;
  await new Promise((done) => s.close(done));
  return port;
}

const running = new Set<ChildProcess>();
/** Whatever happens to the trial, nothing of it stays behind. */
export function killAll(): void {
  for (const p of running) p.kill("SIGKILL");
}

function start(command: string, args: string[], log: string, options: { env?: NodeJS.ProcessEnv; ipc?: boolean; pipe?: boolean } = {}): ChildProcess {
  const child = spawn(command, args, { env: options.env ?? process.env, cwd: repo, stdio: [options.pipe ? "pipe" : "ignore", "pipe", "pipe", ...(options.ipc ? (["ipc"] as const) : [])] });
  const file = createWriteStream(log, { flags: "a" });
  if (!options.pipe) child.stdout!.pipe(file, { end: false });
  child.stderr!.pipe(file, { end: false });
  running.add(child);
  child.on("exit", () => {
    running.delete(child);
    file.end();
  });
  return child;
}

const gone = (child: ChildProcess) => (child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise<void>((done) => child.once("exit", () => done())));

// --- the hub -------------------------------------------------------------------------------------

export const hubProgram = path.join(out, "aitrack-hub");

/** The real hub with its real limits; stopped and started again on the same data and address. */
export class Hub {
  private child: ChildProcess | null = null;
  private constructor(
    readonly data: string,
    readonly port: number,
    readonly log: string,
  ) {}

  static async start(data: string, log: string): Promise<Hub> {
    const hub = new Hub(data, await freePort(), log);
    if (!(await hub.start())) throw new Error(`the hub did not start: ${await readFile(log, "utf8")}`);
    return hub;
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  /** False when it does not start. */
  async start(): Promise<boolean> {
    const child = (this.child = start(hubProgram, ["-addr", `127.0.0.1:${this.port}`, "-data", this.data, "-id", "hub.test"], this.log));
    await until(async () => child.exitCode !== null || (await fetch(`${this.url}/v1/health`).catch(() => null))?.ok, 15_000);
    return child.exitCode === null;
  }

  /** Stopped as by a power cut. */
  async crash(): Promise<void> {
    this.child?.kill("SIGKILL");
    if (this.child) await gone(this.child);
  }

  async setupCode(): Promise<string> {
    return (await readFile(path.join(this.data, "setup-code"), "utf8")).trim();
  }
}

// --- the computer --------------------------------------------------------------------------------

/** The server of the test version in its own process, with a clock that can be wrong. */
export class Computer {
  private child!: ChildProcess;
  private at!: { url: string; token: string };
  private constructor(
    readonly data: string,
    readonly project: string,
    readonly home: string,
    readonly log: string,
  ) {}

  static async start(data: string, project: string, home: string, log: string, off = 0): Promise<Computer> {
    const c = new Computer(data, project, home, log);
    await c.start(off);
    return c;
  }

  async start(off = 0): Promise<void> {
    // Nothing of the installed app or of the chat that runs this: not its data, its address, nor its session.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(AITRACK_|CLAUDE|FAKE_)/.test(name)));
    const child = (this.child = start(process.execPath, ["--import", "tsx", path.join(here, "computer.ts"), this.data, this.project, String(off)], this.log, {
      ipc: true,
      env: { ...env, HOME: this.home, AITRACK_NO_LOGIN_SHELL: "1", FAKE_FORMAT: "codex" },
    }));
    this.at = await new Promise((done, failed) => {
      child.once("message", (m) => done(m as { url: string; token: string }));
      child.once("exit", () => failed(new Error(`the computer did not start: see ${this.log}`)));
    });
  }

  async stop(): Promise<void> {
    this.child.kill("SIGCONT");
    this.child.kill("SIGTERM");
    const late = setTimeout(() => this.child.kill("SIGKILL"), 5000);
    await gone(this.child);
    clearTimeout(late);
  }

  sleep(): void {
    this.child.kill("SIGSTOP");
  }

  /** "told": the app hears of it, as it does from macOS. Otherwise it has to find out by itself. */
  wake(told = false): void {
    this.child.kill("SIGCONT");
    if (told) this.child.send({ woke: true });
  }

  setClock(off: number): void {
    this.child.send({ off });
  }

  async ask(method: "GET" | "POST", at: string, body?: unknown): Promise<{ status: number; body: any }> {
    const res = await fetch(`${this.at.url}${at}`, { method, headers: { "content-type": "application/json", "x-aitrack-token": this.at.token }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return { status: res.status, body: await res.json().catch(() => null) };
  }

  /** What an agent sends when it has something to say; "ok": the app took it. */
  async report(task: string, agent: string, status: string, summary: string): Promise<{ ok: boolean; said: unknown }> {
    const r = await this.ask("POST", "/api/report", { project: "landing-page", task, agent, status, summary });
    return { ok: r.status < 300, said: r.body };
  }

  /** What Settings → Cloud shows on it. */
  async cloud(): Promise<CloudView> {
    return (await this.ask("GET", "/api/cloud")).body as CloudView;
  }

  /** Every command it was sent, and what became of it. */
  async commands(): Promise<Array<{ ok: boolean; detail: string; action?: string }>> {
    const lines = await readFile(path.join(this.data, "cloud", "commands.jsonl"), "utf8").catch(() => "");
    return lines.split("\n").filter(Boolean).map((l) => JSON.parse(l) as { ok: boolean; detail: string });
  }

  async events(): Promise<number> {
    const { body } = await this.ask("GET", "/api/projects");
    const key = (body.projects ?? body)[0].key as string;
    return (await readFile(path.join(this.data, "events", `${key}.jsonl`), "utf8")).split("\n").filter(Boolean).length;
  }
}

// --- the phone -----------------------------------------------------------------------------------

export interface Shown {
  stage?: "Setup" | "Waiting" | "Ready";
  code?: string;
  link?: "Connecting" | "Live" | "Lost" | "Refused";
  away?: "Hub" | "Computer" | "Refused" | "Clock" | null;
  notice?: string | null;
  detail?: string | null;
  /** This phone's clock against the hub's: Right, Ahead or Behind (the old phone does not say). */
  clock?: string;
  projects?: Record<string, { name: string; on?: boolean | null; at?: number; tasks: Record<string, { status: string; later?: string | null }>; messages: Array<{ text: string; images: string[] }> }>;
}

/** The phone's own shared code (mobile/shared) without its screens; it keeps its keys when it is started again. */
export class Phone {
  private child!: ChildProcess;
  private readonly asked = new Map<number, { done(value: any): void; failed(e: Error): void }>();
  private n = 0;
  /** What its screens show now. */
  shown: Shown = {};
  private constructor(
    readonly dir: string,
    readonly age: "now" | "first",
    readonly log: string,
  ) {}

  static async start(dir: string, age: "now" | "first", log: string, off = 0): Promise<Phone> {
    const phone = new Phone(dir, age, log);
    await phone.start(off);
    return phone;
  }

  async start(off = 0): Promise<void> {
    this.shown = {};
    const child = (this.child = start(java(), ["-Xmx384m", "-XX:+UseSerialGC", "-XX:TieredStopAtLevel=1", "-cp", path.join(out, this.age, "lib", "*"), "com.aitrackingsystem.shared.MainKt", this.dir, String(off)], this.log, { pipe: true }));
    child.on("exit", () => {
      for (const a of this.asked.values()) a.failed(new Error(`the phone ended: see ${this.log}`));
      this.asked.clear();
    });
    createInterface({ input: child.stdout! }).on("line", (line) => {
      const o = JSON.parse(line) as { shown?: Shown; id?: number; value?: unknown; error?: string };
      if (o.shown) this.shown = o.shown;
      if (o.id === undefined) return;
      const a = this.asked.get(o.id);
      this.asked.delete(o.id);
      if (o.error) a?.failed(new Error(o.error));
      else a?.done(o.value);
    });
    if (!(await until(() => this.shown.code, 30_000))) throw new Error(`the phone did not start: see ${this.log}`);
  }

  private do<T>(what: string, args: Record<string, unknown> = {}): Promise<T> {
    const id = (this.n += 1);
    return new Promise<T>((done, failed) => {
      this.asked.set(id, { done, failed });
      this.child.stdin!.write(`${JSON.stringify({ id, do: what, ...args })}\n`);
    });
  }

  register(url: string, name: string, code: string) {
    return this.do("register", { url, name, code, hubId: "hub.test" });
  }
  /** Holds a task back until a time; true when the computer did it. */
  later(task: string, at: Date): Promise<boolean | null> {
    return this.do("later", { project: "landing-page", task, at: at.getTime() });
  }
  /** Writes to the manager; true when the computer took it. */
  write(text: string, images: string[] = []): Promise<boolean> {
    return this.do("write", { project: "landing-page", text, images });
  }
  /** An image of the conversation, saved to a file; how large it is, or null. */
  image(id: string, to: string): Promise<number | null> {
    return this.do("image", { project: "landing-page", image: id, to });
  }
  setClock(ms: number) {
    return this.do("clock", { ms });
  }

  get project() {
    return this.shown.projects?.["landing-page"];
  }
  messages(text: string) {
    return (this.project?.messages ?? []).filter((m) => m.text === text);
  }

  async stop(): Promise<void> {
    this.child.kill("SIGKILL");
    await gone(this.child);
  }
}

function java(): string {
  const home = process.env.JAVA_HOME;
  return home && existsSync(path.join(home, "bin", "java")) ? path.join(home, "bin", "java") : "java";
}

// --- what they stand on --------------------------------------------------------------------------

/** A small disk of its own (macOS), to be filled without touching the computer's: null on other systems. */
export class SmallDisk {
  private constructor(
    readonly dir: string,
    private readonly image: string,
  ) {}
  private static readonly mounted = new Set<string>();

  static async make(dir: string, name: string, megabytes: number): Promise<SmallDisk | null> {
    if (process.platform !== "darwin") return null;
    const image = path.join(dir, `${name}.dmg`);
    const mount = path.join(dir, name);
    await mkdir(mount);
    execFileSync("hdiutil", ["create", "-quiet", "-size", `${megabytes}m`, "-fs", "HFS+", "-volname", `trial-${name}`, image]);
    execFileSync("hdiutil", ["attach", "-quiet", "-nobrowse", "-noautoopen", "-mountpoint", mount, image]);
    SmallDisk.mounted.add(mount);
    return new SmallDisk(mount, image);
  }

  private get filler(): string {
    return path.join(this.dir, "filler");
  }

  /** Fills it to the last byte. */
  async fill(leave = 0): Promise<void> {
    const { open } = await import("node:fs/promises");
    const f = await open(this.filler, "a");
    try {
      for (let size = 1 << 20; size >= 512; ) {
        try {
          const { bytesWritten } = await f.write(Buffer.alloc(size, 1));
          if (bytesWritten < size) size = size >> 1;
        } catch {
          size = size >> 1;
        }
      }
      if (leave) await f.truncate(Math.max(0, (await f.stat()).size - leave));
      await f.sync();
    } finally {
      await f.close();
    }
  }

  async free(): Promise<void> {
    await rm(this.filler, { force: true });
  }

  async remove(): Promise<void> {
    SmallDisk.detach(this.dir);
    await rm(this.image, { force: true });
  }

  private static detach(mount: string): void {
    try {
      execFileSync("hdiutil", ["detach", "-quiet", "-force", mount]);
      SmallDisk.mounted.delete(mount);
    } catch {
      // Told at the end, by what is still there.
    }
  }

  static removeAll(): void {
    for (const m of [...SmallDisk.mounted]) SmallDisk.detach(m);
  }
}

/** A PNG of noise, which nothing makes smaller: about as large as asked. */
export async function picture(file: string, bytes: number): Promise<Buffer> {
  const width = 1000;
  const height = Math.floor((bytes - 200) / (width * 3 + 1 + 1));
  const raw = Buffer.alloc((width * 3 + 1) * height);
  let x = 123_456_789;
  for (let i = 0; i < raw.length; i += 1) {
    x = (Math.imul(x, 1_103_515_245) + 12_345) & 0x7fffffff;
    raw[i] = i % (width * 3 + 1) === 0 ? 0 : x >> 16;
  }
  const chunk = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name, "latin1"), data]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 0 })), chunk("IEND", Buffer.alloc(0))]);
  await writeFile(file, png);
  return png;
}

function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (const b of data) {
    c ^= b;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}
