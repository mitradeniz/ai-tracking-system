/**
 * This computer as a node of the cloud hub (docs/cloud/protocol.md). Opt-in: nothing here runs
 * unless ~/.aitrack/cloud/config.json exists (made by `aitrack cloud init`).
 *
 * What a node does:
 * - signs in to the hub with its own key (a P-256 key in ~/.aitrack/cloud/device.json, 0600);
 * - sends its projects' events to the hub (each once: the hub drops one it already has);
 * - listens for commands and runs the ones that are signed by a key this computer trusts, are for
 *   it, are still valid, were not seen before and that its policy allows. The hub cannot change any
 *   of that: trust is kept here, in ~/.aitrack/cloud/trust.json, and grows only by the person's
 *   choice on this computer or by an approval signed by a key already trusted here.
 */

import { appendFile, mkdir, open, readFile, rename, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  COMMAND_ACTIONS,
  deviceId,
  exportPrivateJwk,
  exportPublicJwk,
  generateDeviceKey,
  hubProjectId,
  importPrivateJwk,
  newPayload,
  NonceCache,
  parseCommand,
  parseEnvelope,
  peekPayload,
  signEnvelope,
  validJwk,
  verifyEnvelope,
  type CommandAction,
  type CryptoKeyLike,
  type DeviceKind,
  type DeviceTrustBody,
  type Envelope,
  type PublicJwk,
  type Board,
  type ProjectFile,
} from "@aitrack/core";
import { createHash } from "node:crypto";

export interface CloudConfig {
  /** The hub's address, e.g. https://hub.aitrackingsystem.com */
  hub: string;
  /** The hub's id, which sign-in envelopes are for (its host name). */
  hubId: string;
  /** This computer's name on the hub. */
  name: string;
  enabled?: boolean;
}

export interface TrustedKey {
  kid: string;
  jwk: PublicJwk;
  name: string;
  /** Its key asks for the person each time it signs: it may send the commands marked "high". */
  strong?: boolean;
  /** "local": the person added it on this computer; else the id of the trusted key that approved it. */
  via: string;
  addedAt: string;
}

export interface Policy {
  /** The commands this computer runs. */
  allow: CommandAction[];
  /** Hub project ids it runs commands for; empty: every project it has. */
  projects?: string[];
}

export const DEFAULT_POLICY: Policy = {
  allow: ["ping", "task.run", "task.reply", "task.handBack", "run.stop", "manager.stop", "manager.message", "stop.all"],
};

/**
 * This computer's policy as its file says now. No file: the default. A file that cannot be read as
 * a policy (a comma too many) allows nothing but a ping: a mistake in it never allows more.
 */
export async function readPolicy(file: string): Promise<Policy> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? DEFAULT_POLICY : { allow: ["ping"] };
  }
  try {
    const p = JSON.parse(text) as Partial<Policy> | null;
    const list = (v: unknown) => v === undefined || (Array.isArray(v) && v.every((x) => typeof x === "string"));
    if (p && typeof p === "object" && !Array.isArray(p) && list(p.allow) && list(p.projects)) return { ...DEFAULT_POLICY, ...p };
  } catch {
    // Not JSON.
  }
  return { allow: ["ping"] };
}

/** What a command can do here: the app's own functions, given by the server. */
export interface NodeActions {
  /** Local projects: their key and their hub id. */
  projects(): Array<{ key: string; hubId: string; name: string }>;
  run(key: string, task: string): Promise<string>;
  reply(key: string, task: string, text: string): Promise<string>;
  handBack(key: string, task: string): Promise<string>;
  stopRuns(key: string): Promise<string>;
  stopLook(key: string, then: "leave" | "again" | "answer"): Promise<string>;
  /** Writes to the project's manager (as the person). */
  message(key: string, text: string): Promise<string>;
  /** What the phone shows: the board, and the manager's state (published as the hub documents "board" and "manager"). */
  board(key: string): unknown;
  manager(key: string): unknown;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The board as the hub document "board": what each task is doing, for the phone (no plan text, no prompts). */
export function boardDoc(project: ProjectFile, board: Board): Record<string, unknown> {
  return {
    v: 1,
    project: { id: hubProjectId(project.project.id), name: project.project.name },
    counts: board.counts,
    tasks: board.tasks.map((v) => ({
      id: v.task.id,
      title: clip(v.task.title, 200),
      status: v.status,
      ...(v.task.agent && { agent: v.task.agent }),
      ...(v.runtime.reason && { reason: clip(v.runtime.reason, 300) }),
      ...(v.runtime.lastMessage && { last: clip(v.runtime.lastMessage, 300) }),
    })),
  };
}

interface ManagerStateLike {
  settings: { enabled: boolean; provider: string };
  running: boolean;
  live?: unknown;
  log: Array<{ id: string; state: string; trigger: string; startedAt: string; endedAt?: string; message?: string; reply?: string; summary?: string; error?: string }>;
  left?: Array<{ task: string; message: string }>;
}

/** The manager's state as the hub document "manager": the conversation, the look going on, what it left for the person. */
export function managerDoc(state: ManagerStateLike): Record<string, unknown> {
  return {
    v: 1,
    enabled: state.settings.enabled,
    provider: state.settings.provider,
    running: state.running,
    ...(state.live !== undefined && { live: state.live }),
    log: state.log.slice(0, 15).map((r) => ({
      id: r.id,
      state: r.state,
      trigger: r.trigger,
      startedAt: r.startedAt,
      ...(r.endedAt && { endedAt: r.endedAt }),
      ...(r.message && { message: clip(r.message, 2000) }),
      ...(r.reply && { reply: clip(r.reply, 4000) }),
      ...(r.summary && { summary: clip(r.summary, 2000) }),
      ...(r.error && { error: clip(r.error, 1000) }),
    })),
    left: state.left ?? [],
  };
}

type Fetch = typeof fetch;

/** Files of the node under dataDir/cloud. */
export class NodeFiles {
  constructor(readonly dir: string) {}
  get config() {
    return path.join(this.dir, "config.json");
  }
  get key() {
    return path.join(this.dir, "device.json");
  }
  get trust() {
    return path.join(this.dir, "trust.json");
  }
  get policy() {
    return path.join(this.dir, "policy.json");
  }
  get state() {
    return path.join(this.dir, "state.json");
  }
  get log() {
    return path.join(this.dir, "commands.jsonl");
  }
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

/** Writes a file only its owner can read, whole, renamed into place. */
async function writeSecretJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  await rename(tmp, file);
}

export interface DeviceKey {
  kid: string;
  jwk: PublicJwk;
  sign: CryptoKeyLike;
}

/** This computer's key: read, or made once (the private part never leaves this file). */
export async function deviceKey(files: NodeFiles): Promise<DeviceKey> {
  const saved = await readJson<(PublicJwk & { d: string }) | null>(files.key, null);
  if (saved && validJwk(saved) && typeof saved.d === "string") {
    return { kid: await deviceId(saved), jwk: { kty: "EC", crv: "P-256", x: saved.x, y: saved.y }, sign: await importPrivateJwk(saved) };
  }
  const pair = await generateDeviceKey(true);
  const priv = await exportPrivateJwk(pair.privateKey);
  const jwk = await exportPublicJwk(pair.publicKey);
  await writeSecretJson(files.key, priv);
  return { kid: await deviceId(jwk), jwk, sign: await importPrivateJwk(priv) };
}

/**
 * The keys this computer takes commands from. The file is the truth: `aitrack cloud …` changes it
 * while the app runs, so it is read again before each decision (a key taken out stops counting at
 * once, and the app never writes back one that was taken out).
 */
export class TrustStore {
  private keys = new Map<string, TrustedKey>();
  constructor(private readonly file: string) {}

  async load(): Promise<this> {
    const saved = await readJson<{ keys?: TrustedKey[] }>(this.file, {});
    this.keys = new Map((saved.keys ?? []).filter((k) => validJwk(k.jwk)).map((k) => [k.kid, k]));
    return this;
  }

  private async save(): Promise<void> {
    await writeSecretJson(this.file, { keys: [...this.keys.values()] });
  }

  list(): TrustedKey[] {
    return [...this.keys.values()];
  }

  get(kid: string): TrustedKey | undefined {
    return this.keys.get(kid);
  }

  /** The person trusts a key on this computer (after typing the code the other device shows). */
  async addLocal(jwk: PublicJwk, name: string, strong = false): Promise<TrustedKey> {
    await this.load();
    const kid = await deviceId(jwk);
    const key: TrustedKey = { kid, jwk: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, name, ...(strong && { strong }), via: "local", addedAt: new Date().toISOString() };
    this.keys.set(kid, key);
    await this.save();
    return key;
  }

  async remove(kid: string): Promise<boolean> {
    await this.load();
    const had = this.keys.delete(kid);
    if (had) await this.save();
    return had;
  }

  /**
   * An approval or a revocation the hub passed on: taken only when signed by a key trusted here.
   * A revoked key is dropped, and with it every key it brought in.
   */
  async apply(value: unknown, seen: NonceCache): Promise<string> {
    const env = parseEnvelope(value);
    const peek = env && peekPayload(env);
    if (!env || !peek) return "malformed";
    await this.load();
    const ok = await verifyEnvelope(env, (kid) => this.keys.get(kid)?.jwk, { aud: "*", types: ["device.trust", "device.revoke"], allowBroadcast: true, seen });
    if (!ok.ok) return ok.error;
    if (ok.payload.typ === "device.trust") {
      const d = (ok.payload.body as DeviceTrustBody).device;
      if (!d || !validJwk(d.jwk) || (await deviceId(d.jwk)) !== d.kid) return "malformed device";
      // A key that is not "strong" cannot bring in one that is.
      const strong = Boolean(d.strong) && Boolean(this.keys.get(ok.kid)?.strong);
      this.keys.set(d.kid, { kid: d.kid, jwk: { kty: "EC", crv: "P-256", x: d.jwk.x, y: d.jwk.y }, name: String(d.name ?? "device").slice(0, 80), ...(strong && { strong }), via: ok.kid, addedAt: new Date().toISOString() });
      await this.save();
      return "trusted";
    }
    const gone = String((ok.payload.body as { kid?: unknown }).kid ?? "");
    const drop = new Set([gone]);
    // Keys it approved go too (and theirs).
    for (let grew = true; grew; ) {
      grew = false;
      for (const k of this.keys.values()) {
        if (!drop.has(k.kid) && drop.has(k.via)) {
          drop.add(k.kid);
          grew = true;
        }
      }
    }
    for (const kid of drop) this.keys.delete(kid);
    await this.save();
    return `revoked ${drop.size}`;
  }
}

/** Reads the hub's server-sent events from a fetch response. */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<{ name: string; data: string }> {
  const decoder = new TextDecoder();
  let buffer = "";
  let name = "message";
  let data: string[] = [];
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    for (let i = buffer.indexOf("\n"); i >= 0; i = buffer.indexOf("\n")) {
      const line = buffer.slice(0, i).replace(/\r$/, "");
      buffer = buffer.slice(i + 1);
      if (line === "") {
        if (data.length) yield { name, data: data.join("\n") };
        name = "message";
        data = [];
      } else if (line.startsWith("event:")) name = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
  }
}

export class HubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Talks to the hub as this computer. */
export class HubClient {
  private token: string | null = null;
  constructor(
    readonly config: CloudConfig,
    readonly key: DeviceKey,
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  private url(p: string): string {
    return new URL(p, this.config.hub.endsWith("/") ? this.config.hub : `${this.config.hub}/`).toString();
  }

  async call<T = Record<string, unknown>>(method: string, p: string, body?: unknown, auth = true): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (auth && !this.token) await this.signIn();
      const res = await this.fetchImpl(this.url(p), {
        method,
        headers: { "content-type": "application/json", ...(auth && this.token && { authorization: `Bearer ${this.token}` }) },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      const json = (await res.json().catch(() => ({}))) as T & { error?: string };
      if (res.status === 401 && auth && attempt === 0) {
        this.token = null;
        continue;
      }
      if (!res.ok) throw new HubError(res.status, json.error ?? `HTTP ${res.status}`);
      return json;
    }
    throw new HubError(401, "could not sign in");
  }

  /**
   * Registers this device: with the setup code it is the hub's first device, else it waits for
   * approval. "strong": its key asks for the person each time it signs (a phone's biometric key).
   */
  register(setupCode?: string, kind: DeviceKind = "node", strong = false) {
    return this.call<{ kid: string; state: string; pairUntil?: number }>(
      "POST",
      "v1/devices",
      { name: this.config.name, kind, jwk: this.key.jwk, ...(strong && { strong }), ...(setupCode && { setupCode }) },
      false,
    );
  }

  async signIn(): Promise<void> {
    const ch = await this.call<{ challenge: string }>("POST", "v1/auth/challenge", { kid: this.key.kid }, false);
    const envelope = await signEnvelope(this.key.sign, this.key.kid, newPayload("auth", this.config.hubId, { challenge: ch.challenge }, 30_000));
    const s = await this.call<{ token: string }>("POST", "v1/auth/session", { envelope }, false);
    this.token = s.token;
  }

  /** Approves a device that waits. The key must be the one the person checked (its deviceCode), never just what the hub lists. */
  async approve(device: { kid: string; name: string; kind: DeviceKind; jwk: PublicJwk; strong?: boolean }) {
    const envelope = await signEnvelope(this.key.sign, this.key.kid, newPayload("device.trust", "*", { device }, 60_000));
    return this.call("POST", "v1/devices/approve", { envelope });
  }

  async revoke(kid: string) {
    const envelope = await signEnvelope(this.key.sign, this.key.kid, newPayload("device.revoke", "*", { kid }, 60_000));
    return this.call("POST", "v1/devices/revoke", { envelope });
  }

  /** Sends a command signed by this computer (to another computer). */
  async command(to: string, project: string, action: CommandAction, args?: Record<string, unknown>) {
    const envelope = await signEnvelope(this.key.sign, this.key.kid, newPayload("command", to, { project, action, ...(args && { args }) }, 60_000));
    return this.call<{ jti: string; delivered: boolean }>("POST", "v1/commands", { envelope });
  }

  /** The stream of events, commands and results; ends when the connection does. */
  async stream(query: string, signal?: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    if (!this.token) await this.signIn();
    let res = await this.fetchImpl(this.url(`v1/stream${query}`), { headers: { authorization: `Bearer ${this.token}`, accept: "text/event-stream" }, signal });
    if (res.status === 401) {
      await this.signIn();
      res = await this.fetchImpl(this.url(`v1/stream${query}`), { headers: { authorization: `Bearer ${this.token}`, accept: "text/event-stream" }, signal });
    }
    if (!res.ok || !res.body) throw new HubError(res.status, `stream: HTTP ${res.status}`);
    return res.body;
  }
}

export interface CommandOutcome {
  ok: boolean;
  detail: string;
}

/**
 * Runs a command that came over the hub, after every check. Never throws: whatever happens is the
 * outcome, which goes back to the sender and into this computer's own log.
 */
export class CommandRunner {
  private seen = new NonceCache();
  constructor(
    private readonly me: string,
    private readonly trust: TrustStore,
    private readonly policy: () => Policy | Promise<Policy>,
    private readonly actions: NodeActions,
  ) {}

  async run(value: unknown): Promise<CommandOutcome & { jti?: string; from?: string; action?: string; project?: string }> {
    const env = parseEnvelope(value) as Envelope | null;
    const jti = env ? peekPayload(env)?.jti : undefined;
    await this.trust.load();
    const v = await verifyEnvelope(value, (kid) => this.trust.get(kid)?.jwk, { aud: this.me, types: ["command"], seen: this.seen });
    if (!v.ok) return { ok: false, detail: `refused: ${v.error}`, jti, from: env?.kid };
    const cmd = parseCommand(v.payload.body);
    if (!cmd) return { ok: false, detail: "refused: not a command this app knows", jti, from: v.kid };
    const base = { jti, from: v.kid, action: cmd.action, project: cmd.project };
    if (COMMAND_ACTIONS[cmd.action] === "high" && !this.trust.get(v.kid)?.strong) return { ...base, ok: false, detail: "refused: this needs a key that asks for the person (Face ID, fingerprint)" };
    const policy = await this.policy();
    if (!policy.allow.includes(cmd.action)) return { ...base, ok: false, detail: `refused: ${cmd.action} is not allowed on this computer` };
    if (policy.projects?.length && !policy.projects.includes(cmd.project)) return { ...base, ok: false, detail: "refused: this computer does not take commands for that project" };
    if (cmd.action === "ping") return { ...base, ok: true, detail: "pong" };
    const local = this.actions.projects().find((p) => p.hubId === cmd.project);
    if (!local) return { ...base, ok: false, detail: "this computer does not have that project" };
    const arg = (name: string) => (typeof cmd.args?.[name] === "string" ? (cmd.args[name] as string) : "");
    try {
      switch (cmd.action) {
        case "task.run":
          return { ...base, ok: true, detail: await this.actions.run(local.key, arg("task")) };
        case "task.reply":
          return { ...base, ok: true, detail: await this.actions.reply(local.key, arg("task"), arg("text").slice(0, 20_000)) };
        case "task.handBack":
          return { ...base, ok: true, detail: await this.actions.handBack(local.key, arg("task")) };
        case "run.stop":
        case "stop.all":
          return { ...base, ok: true, detail: await this.actions.stopRuns(local.key) };
        case "manager.message": {
          const text = arg("text").trim();
          if (!text) return { ...base, ok: false, detail: "nothing to send" };
          return { ...base, ok: true, detail: await this.actions.message(local.key, text.slice(0, 4000)) };
        }
        case "manager.stop": {
          const then = arg("then");
          return { ...base, ok: true, detail: await this.actions.stopLook(local.key, then === "again" || then === "answer" ? then : "leave") };
        }
        default:
          return { ...base, ok: false, detail: `${cmd.action} is not done by this version yet` };
      }
    } catch (e) {
      return { ...base, ok: false, detail: (e as Error).message.slice(0, 1000) };
    }
  }
}

/** Sends each project's new events to the hub; remembers how far it got in each events file. */
export class EventPusher {
  constructor(
    private readonly client: HubClient,
    private readonly files: NodeFiles,
    private readonly eventsDir: string,
  ) {}

  /** Sends what is new in one project's events file; returns how many the hub took. */
  async push(key: string, hubId: string, name: string): Promise<number> {
    const file = path.join(this.eventsDir, `${key}.jsonl`);
    if (!existsSync(file)) return 0;
    const state = await readJson<{ offsets?: Record<string, number>; projects?: Record<string, boolean> }>(this.files.state, {});
    const offsets = state.offsets ?? {};
    if (!state.projects?.[hubId]) {
      await this.client.call("PUT", `v1/projects/${hubId}`, { name });
      state.projects = { ...state.projects, [hubId]: true };
    }
    let offset = offsets[key] ?? 0;
    const size = (await stat(file)).size;
    // A file that got shorter was rewritten: from the start again (the hub drops what it has).
    if (size < offset) offset = 0;
    if (size === offset) {
      await writeSecretJson(this.files.state, { ...state, offsets });
      return 0;
    }
    const fh = await open(file, "r");
    let taken = 0;
    try {
      const chunk = Buffer.alloc(Math.min(size - offset, 8 << 20));
      await fh.read(chunk, 0, chunk.length, offset);
      const text = chunk.toString("utf8");
      const end = text.lastIndexOf("\n");
      if (end < 0) return 0;
      const lines = text.slice(0, end).split("\n");
      const batch: Array<{ oid: string; event: unknown }> = [];
      let consumed = 0;
      const flush = async () => {
        if (!batch.length) return;
        const r = await this.client.call<{ accepted: number }>("POST", `v1/projects/${hubId}/events`, { events: batch });
        taken += r.accepted ?? 0;
        batch.length = 0;
        offsets[key] = offset + consumed;
        await writeSecretJson(this.files.state, { ...state, offsets });
      };
      for (const line of lines) {
        consumed += Buffer.byteLength(line, "utf8") + 1;
        if (!line.trim()) continue;
        let event: { id?: unknown } | null = null;
        try {
          event = JSON.parse(line) as { id?: unknown };
        } catch {
          continue;
        }
        if (!event || typeof event !== "object" || typeof event.id !== "string" || Buffer.byteLength(line) > 60_000) continue;
        batch.push({ oid: event.id, event });
        if (batch.length >= 200) await flush();
      }
      await flush();
      offsets[key] = offset + consumed;
      await writeSecretJson(this.files.state, { ...state, offsets });
    } finally {
      await fh.close();
    }
    return taken;
  }
}

/** The node: signs in, sends events, runs commands; reconnects until stopped. */
export class CloudNode {
  private stopped = false;
  private abort: AbortController | null = null;
  private pushing = false;
  private pushAgain = false;
  readonly trust: TrustStore;
  private runner!: CommandRunner;
  private pusher!: EventPusher;
  private client!: HubClient;
  private applySeen = new NonceCache();
  /** What was published last per project and document: its revision and a hash of its body. */
  private published = new Map<string, { rev: number; hash: string }>();
  private publishing = false;
  private publishAgain = false;

  constructor(
    private readonly files: NodeFiles,
    private readonly eventsDir: string,
    private readonly actions: NodeActions,
    private readonly log: (message: string) => void = () => undefined,
    private readonly fetchImpl: Fetch = fetch,
  ) {
    this.trust = new TrustStore(files.trust);
  }

  /** Starts when this computer was set up for the hub; false when it was not (nothing runs). */
  async start(): Promise<boolean> {
    const config = await readJson<CloudConfig | null>(this.files.config, null);
    if (!config || config.enabled === false || !config.hub || !config.hubId) return false;
    const key = await deviceKey(this.files);
    await this.trust.load();
    this.client = new HubClient(config, key, this.fetchImpl);
    this.runner = new CommandRunner(key.kid, this.trust, () => readPolicy(this.files.policy), this.actions);
    this.pusher = new EventPusher(this.client, this.files, this.eventsDir);
    void this.loop();
    return true;
  }

  stop(): void {
    this.stopped = true;
    this.abort?.abort();
  }

  /** A project's events changed: send what is new (one push at a time; a change meanwhile pushes again). */
  async pushAll(): Promise<void> {
    if (!this.client) return;
    if (this.pushing) {
      this.pushAgain = true;
      return;
    }
    this.pushing = true;
    try {
      do {
        this.pushAgain = false;
        for (const p of this.actions.projects()) await this.pusher.push(p.key, p.hubId, p.name);
      } while (this.pushAgain && !this.stopped);
    } catch (e) {
      this.log(`cloud: could not send events: ${(e as Error).message}`);
    } finally {
      this.pushing = false;
    }
  }

  /** Publishes each project's board and manager state when they changed (one at a time). */
  async publishAll(): Promise<void> {
    if (!this.client) return;
    if (this.publishing) {
      this.publishAgain = true;
      return;
    }
    this.publishing = true;
    try {
      do {
        this.publishAgain = false;
        for (const p of this.actions.projects()) {
          await this.publish(p.hubId, "board", this.actions.board(p.key));
          await this.publish(p.hubId, "manager", this.actions.manager(p.key));
        }
      } while (this.publishAgain && !this.stopped);
    } catch (e) {
      this.log(`cloud: could not publish: ${(e as Error).message}`);
    } finally {
      this.publishing = false;
    }
  }

  private async publish(project: string, name: string, body: unknown): Promise<void> {
    if (body === undefined || body === null) return;
    const hash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
    const key = `${project}/${name}`;
    let last = this.published.get(key);
    if (last?.hash === hash) return;
    if (!last) {
      const cur = await this.client.call<{ rev?: number }>("GET", `v1/projects/${project}/docs/${name}`).catch(() => ({ rev: 0 }));
      last = { rev: cur.rev ?? 0, hash: "" };
    }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const r = await this.client.call<{ rev: number }>("PUT", `v1/projects/${project}/docs/${name}`, { base: last.rev, body });
        this.published.set(key, { rev: r.rev, hash });
        return;
      } catch (e) {
        if (!(e instanceof HubError) || e.status !== 409 || attempt > 0) throw e;
        // Another revision came first (another computer, or a restart): write on top of it.
        const cur = await this.client.call<{ rev?: number }>("GET", `v1/projects/${project}/docs/${name}`);
        last = { rev: cur.rev ?? 0, hash: "" };
      }
    }
  }

  private async loop(): Promise<void> {
    let wait = 1000;
    while (!this.stopped) {
      try {
        await this.pushAll();
        await this.publishAll();
        this.abort = new AbortController();
        const body = await this.client.stream("", this.abort.signal);
        wait = 1000;
        for await (const e of readEvents(body)) {
          if (this.stopped) break;
          await this.handle(e.name, e.data);
        }
      } catch (e) {
        if (!this.stopped) this.log(`cloud: ${(e as Error).message}; trying again in ${Math.round(wait / 1000)} s`);
      }
      if (this.stopped) break;
      await new Promise((r) => setTimeout(r, wait));
      wait = Math.min(wait * 2, 60_000);
    }
  }

  /** One event of the stream. */
  async handle(name: string, data: string): Promise<void> {
    let value: Record<string, unknown>;
    try {
      value = JSON.parse(data) as Record<string, unknown>;
    } catch {
      return;
    }
    if (name === "device" && value.envelope) {
      const what = await this.trust.apply(value.envelope, this.applySeen);
      if (what !== "unknown or untrusted key") this.log(`cloud: device ${String(value.kid)}: ${what}`);
      return;
    }
    if (name !== "command") return;
    const outcome = await this.runner.run(value.envelope);
    await appendFile(this.files.log, JSON.stringify({ at: new Date().toISOString(), ...outcome }) + "\n", { mode: 0o600 }).catch(() => undefined);
    if (outcome.jti) await this.client.call("POST", `v1/commands/${outcome.jti}/result`, { ok: outcome.ok, detail: outcome.detail }).catch(() => undefined);
  }
}

/** The local projects as the hub knows them (their plan's project.id). */
export function hubProjects(list: Array<{ key: string; id?: string; name?: string; ok?: boolean }>): Array<{ key: string; hubId: string; name: string }> {
  return list.filter((p) => p.id).map((p) => ({ key: p.key, hubId: hubProjectId(p.id!), name: p.name ?? p.id! }));
}
