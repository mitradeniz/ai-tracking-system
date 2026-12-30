/**
 * This computer as a node of the cloud hub (docs/cloud/protocol.md). Opt-in: nothing here runs
 * unless ~/.aitrack/cloud/config.json exists (made by `aitrack cloud init`).
 *
 * What a node does:
 * - signs in to the hub with its own key (P-256; in the Mac's Keychain or a file: device-key.ts);
 * - sends its projects' events to the hub (each once: the hub drops one it already has; without any
 *   text), and the board, the manager's state and what the project is made of (info.ts) for the phone: all
 *   of it closed for the devices it trusts, so the hub stores what it cannot read (content.ts);
 * - listens for commands and runs the ones that are signed by a key this computer trusts, are for
 *   it, are still valid, were not seen before and that its policy allows. The hub cannot change any
 *   of that: trust is kept here (trust.ts);
 * - manages a project only while it holds the project's lead lease (lead.ts).
 */

import { appendFile, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  appAnswer,
  boxJson,
  CLOCK_SKEW_MS,
  closeFile,
  COMMAND_ACTIONS,
  CommandResultSchema,
  deviceId,
  EMPTY_INFO,
  encKeyOf,
  encKeyRecord,
  EVENT_SOURCES,
  EVENT_TYPES,
  exportPublicJwk,
  grantKey,
  hubProjectId,
  ID_PATTERN,
  isRefreshCommand,
  MAX_ENVELOPE_MS,
  MAX_PAYLOAD_CHARS,
  newPayload,
  NonceCache,
  openFile,
  parseAccessCommand,
  parseAppDo,
  parseAppLook,
  parseCommand,
  parseDecideCommand,
  parseEnvelope,
  parseFileRef,
  parseReadyCommand,
  parseTakeCommand,
  parseTaskCommand,
  peekPayload,
  PHONE_LIMITS,
  PROJECT_ID,
  readAppAnswer,
  readAppFile,
  readReady,
  sealContent,
  signEnvelope,
  signRecord,
  unboxJson,
  validJwk,
  verifyEnvelope,
  verifyRecord,
  WRONG_TIME,
  type AppDo,
  type AppLook,
  type CommandAction,
  type CommandBody,
  type ContentKey,
  type CryptoKeyLike,
  type DeviceKind,
  type Envelope,
  type FileRef,
  type PhoneBoard,
  type PhoneInfo,
  type PhoneRequests,
  type PublicJwk,
  type Ready,
  type ReadyThere,
  type ResultCode,
  type Sealed,
  type Answered,
  type AwayWait,
  type ChatsDoc,
  type Kept,
  type Marks,
  type TakeArgs,
  type TaskCommand,
  type TaskCommandArgs,
  type TrackEvent,
  type Vitals,
  VITALS_OLD_MS,
} from "@aitrack/core";
import { createHash } from "node:crypto";
import { Asks, CHATS, chatsName, filled } from "./asks.ts";
import { Computers, type Told } from "./computers.ts";
import { ContentKeys, HubReader, planKey } from "./content.ts";
import { HttpError } from "../manager.ts";
import { DEFAULT_HERE, readHere, type Here } from "./here.ts";
import { cleanKept } from "./kept.ts";
import { cleanMarks } from "./marks.ts";
import { Offers, takenUntil, wait as soon, type Shop } from "./offers.ts";
import type { Elsewhere } from "./open-project.ts";
import { Others } from "./others.ts";
import { Outgoing, writesTo } from "./outgoing.ts";
import { requestsName, type RequestsHere } from "./requests.ts";
import { Plans, type PlanChoice, type PlanFiles, type PlanQuestion, type PlanTrouble } from "./plans.ts";
import { deviceKey, moveKeys, type DeviceKey } from "./device-key.ts";
import { openKeychain, type SecretStore } from "./keychain.ts";
import { Handover } from "./handover.ts";
import { Lanes } from "./lanes.ts";
import { lastRole, Lead, LEAD_ROLES, RENEW_MS, type LeadRole, type LeadState } from "./lead.ts";
import { NotTakenError, Refusal, type TaskActions } from "./tasks.ts";
import type { CallerThere } from "../chat-actions.ts";
import type { ComputersOf } from "../runners/together.ts";
import { projectKey } from "../store.ts";
import { isComputer, plainName, readJson, TrustStore, writeSecretJson, type HubDevice } from "./trust.ts";
import { words } from "./words.ts";

export { ContentKeys, HubReader } from "./content.ts";
export { deviceKey, type DeviceKey } from "./device-key.ts";
export { TrustStore, type HubDevice, type TrustedKey } from "./trust.ts";
export { boardDoc, chatsDoc, waitingNow, type BoardState, type WaitingItem } from "./board.ts";

export interface CloudConfig {
  /** The hub's address, e.g. https://hub.example.com */
  hub: string;
  /** The hub's id, which sign-in envelopes are for (its host name). */
  hubId: string;
  /** This computer's name on the hub. */
  name: string;
  enabled?: boolean;
  /** Whether this computer manages projects others have too: before them, after them, or never. Default: first. */
  lead?: LeadRole;
}

/**
 * This computer's settings for the hub; null when it was never set up, an error when there are some that cannot be
 * read. The two are not the same: one that was set up may share its projects with another computer.
 */
export async function readConfig(file: string): Promise<CloudConfig | null | Error> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? null : (e as Error);
  }
  try {
    const c = JSON.parse(text) as Partial<CloudConfig> | null;
    const filled = (v: unknown) => typeof v === "string" && v !== "";
    const whole = filled(c?.hub) && filled(c?.hubId) && filled(c?.name) && ["undefined", "boolean"].includes(typeof c?.enabled) && (c?.lead === undefined || LEAD_ROLES.includes(c.lead));
    return whole ? (c as CloudConfig) : new Error("it does not say which hub");
  } catch (e) {
    return e as Error;
  }
}

export interface Policy {
  /** The commands this computer runs. */
  allow: CommandAction[];
  /** Hub project ids it runs commands for and tells the devices about; empty: every project it has. */
  projects?: string[];
}

/**
 * What a policy file that names no commands ("allow" left out) stands for: the commands there were when
 * such files could first be written. Someone who wrote one narrowed what this computer takes, so a command
 * that came later is taken only when their file names it. This list does not grow.
 */
const FIRST_ACTIONS: CommandAction[] = ["ping", "task.run", "task.reply", "task.handBack", "run.stop", "manager.stop", "manager.message", "manager.edit", "manager.unsend", "manager.image", "stop.all"];

/**
 * Without a policy file: every low action, and "request.decide", which asks for a strong key and can only say yes or no to
 * what a chat prepared in a project where the person lets chats prepare something. "access.set" only for who names it in the file.
 */
export const DEFAULT_POLICY: Policy = {
  allow: [...FIRST_ACTIONS, "task.answer", "task.show", "task.later", "task.stop", "task.take", "task.decide", "project.refresh", "project.handover", "cowork.check", "app.look", "app.do", "request.decide"],
};

/**
 * This computer's policy as its file says now. No file: the default. A file that cannot be read as
 * a policy (a comma too many, a field this version does not know) allows nothing but a ping: a mistake
 * in it, or a file that is something else, never allows more.
 */
export async function readPolicy(file: string): Promise<Policy> {
  return (await policyIn(file)) ?? { allow: ["ping"] };
}

/** The policy in this file; null when it cannot be read as one. */
async function policyIn(file: string): Promise<Policy | null> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? DEFAULT_POLICY : null;
  }
  try {
    const p = JSON.parse(text) as Partial<Policy> | null;
    const list = (v: unknown) => v === undefined || (Array.isArray(v) && v.every((x) => typeof x === "string"));
    const known = (o: object) => Object.keys(o).every((k) => k === "allow" || k === "projects");
    if (p && typeof p === "object" && !Array.isArray(p) && known(p) && list(p.allow) && list(p.projects)) return { allow: FIRST_ACTIONS, ...p };
  } catch {
    // Not JSON.
  }
  return null;
}

const covers = (policy: Policy, project: string) => !policy.projects?.length || policy.projects.includes(project);

/** What a command can do here: the app's own functions, given by the server. */
export interface NodeActions {
  /** How this computer is doing, for the devices it trusts; without it nobody is told. */
  vitals?: () => Promise<Vitals>;
  /** The same, looked at before a task is given out: its processor since the last such look. */
  load?: () => Promise<Vitals>;
  /** Whether the computers of a project work together now (cowork.ts). */
  together?: (key: string) => boolean;
  /** Whether the plan says that they do, also before anything is known of the others. */
  cowork?: (key: string) => boolean;
  /** Local projects: their key and their hub id. */
  projects(): Array<{ key: string; hubId: string; name: string }>;
  run(key: string, task: string): Promise<string>;
  /** Writing to a task's chat, and what the phone's task screen does (tasks.ts). */
  tasks: TaskActions;
  handBack(key: string, task: string): Promise<string>;
  stopRuns(key: string): Promise<string>;
  stopLook(key: string, then: "leave" | "again" | "answer"): Promise<string>;
  /**
   * Writes to the project's manager (as the person). "strong": the key asked for the person when it signed;
   * without it the manager gives no right, changes no setting, adds or removes no chat and approves nothing.
   */
  message(key: string, text: string, images: string[], strong: boolean): Promise<string>;
  /** Changes a message the manager has not answered (it counts as the key that changed it), or takes back one it has not read. */
  editMessage(key: string, id: string, text: string, images: string[], strong: boolean): Promise<string>;
  unsend(key: string, id: string): Promise<string>;
  /** Images of the messages: one that came is kept here (its id), one that is here is read. */
  addImage(key: string, bytes: Uint8Array): Promise<string>;
  readImage(key: string, id: string): Promise<Uint8Array>;
  /**
   * What the phone shows: the board, and the manager's state (published as the hub documents "board" and
   * "manager"). "allow": the commands this computer takes for the project now, for the buttons it offers.
   */
  board(key: string, allow: readonly CommandAction[]): unknown;
  manager(key: string): unknown;
  /** What the project is made of, as the hub document "info" (info.ts); null: it was never collected here. Left out: not published. */
  info?(key: string): Promise<PhoneInfo | null>;
  /** Collects that again: done when it is over, or a Refusal. Left out: this computer does not. */
  refresh?(key: string): Promise<string>;
  /** What the chats here ask, for the person's other computers (asks.ts). Left out: they are not told. */
  chats?(key: string, allow: readonly CommandAction[]): ChatsDoc | null;
  /** Takes what another computer says was said about the tasks (marks.ts). Left out: only this computer's own counts here. */
  marks?(key: string, marks: Marks): Promise<unknown>;
  /** Takes what another computer says the project's manager keeps (kept.ts), in the same way. */
  kept?(key: string, kept: Kept): Promise<unknown>;
  /** Puts what other computers did into the project's log, beside what happened here. Left out: it is not asked for. */
  others?(key: string, events: TrackEvent[]): Promise<unknown>;
  /** The projects' plan files, which the computers share. Left out: they are not shared. */
  plans?: PlanFiles;
  /**
   * A chat here begins a task because another computer asked (its answer: computers.ts). "here": what the person lets
   * others do on this computer; "told" is called once the task is written down as begun and before the chat begins, and
   * fails when it must not. Left out: this computer takes none.
   */
  take?(key: string, args: TakeArgs, here: Here, told: () => Promise<void>): Promise<string>;
  /** Whether nothing is under way in a project that only the computer that manages it does: a look of the manager, giving out tasks. Left out: never anything. */
  quiet?(key: string): boolean;
  /** Whether nothing would begin here by itself in a project: its manager and automatic dispatch are off on this computer. Left out: never. */
  idle?(key: string): boolean;
  /** The tasks for chats on other computers. Left out: none are sent. */
  shop?: Shop;
  /** Whether this computer is ready to work together with others on a project; "repos": marks of the repositories they work in (ready.ts). Left out: it does not say. */
  ready?(key: string, repos: string[]): Promise<Ready>;
  /** How this app is set up, for a chat on another computer of the person (look.ts); without a key: all of it, but for projects that are not covered. Left out: it does not say. */
  look?(asked: { key?: string; check?: boolean }, covers: (hub: string) => boolean): Promise<Record<string, unknown>>;
  /** What the chats prepared here for the person, for their phones (requests.ts). Left out: they are not told. */
  requests?: RequestsHere;
  /** What a chat on another computer asks for, by the rules of this one (chat-actions.ts). Left out: nothing is done. */
  doFor?(from: CallerThere, action: string, args: Record<string, unknown>): Promise<Record<string, unknown>>;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

interface MessageLike {
  id: string;
  text: string;
  at: string;
  images?: string[];
  edited?: boolean;
  brief?: boolean;
}

/** As the person wrote it: the phone changes a message, or sends it again, from what stands here. */
const messageDoc = (m: MessageLike) => ({
  id: m.id,
  text: clip(m.text, 4000),
  at: m.at,
  ...(m.images?.length && { images: m.images }),
  ...(m.edited && { edited: true }),
  ...(m.brief && { brief: true }),
});

interface ManagerStateLike {
  settings: { enabled: boolean; provider: string };
  running: boolean;
  live?: { startedAt: string; acting?: boolean };
  log: Array<{ id: string; state: string; trigger: string; startedAt: string; endedAt?: string; message?: string; messages?: MessageLike[]; replaced?: boolean; reply?: string; summary?: string; error?: string }>;
  queued?: MessageLike[];
  left?: Array<{ task: string; message: string }>;
}

/**
 * The manager's state as the hub document "manager": the conversation, the look going on, what it left for the
 * person. The person's own messages stay as they are; every other text goes through words(), as on the board.
 */
export function managerDoc(state: ManagerStateLike): Record<string, unknown> {
  const { live } = state;
  return {
    v: 1,
    enabled: state.settings.enabled,
    provider: state.settings.provider,
    running: state.running,
    // Not what it does right now: its last step is a command with its folders.
    ...(live && { live: { startedAt: live.startedAt, ...(live.acting && { acting: true }) } }),
    // Messages it has not read yet: they can be changed or taken back.
    ...(state.queued?.length && { queued: state.queued.map(messageDoc) }),
    // A look whose message the person changed is not part of the conversation.
    log: state.log.filter((r) => !r.replaced).slice(0, 15).map((r) => ({
      id: r.id,
      state: r.state,
      trigger: r.trigger,
      startedAt: r.startedAt,
      ...(r.endedAt && { endedAt: r.endedAt }),
      ...(r.message && { message: clip(r.message, 2000) }),
      ...(r.messages?.length && { messages: r.messages.map(messageDoc) }),
      ...(r.reply && { reply: words(r.reply, 4000).text }),
      ...(r.summary && { summary: words(r.summary, 2000).text }),
      ...(r.error && { error: words(r.error, 1000).text }),
    })),
    left: (state.left ?? []).map((l) => ({ task: l.task, message: words(l.message, PHONE_LIMITS.note).text })),
  };
}

type Fetch = typeof fetch;

/** Files of the node under dataDir/cloud. */
export class NodeFiles {
  constructor(
    readonly dir: string,
    /**
     * This computer's keys go to the Mac's Keychain (true: the person's default one; else the one in this
     * file), or stay in a file here. Keys that are in a Keychain are read from it either way.
     */
    readonly keychain: boolean | string = false,
    readonly open: (file?: string) => SecretStore = openKeychain,
  ) {}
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
  get keys() {
    return path.join(this.dir, "keys.json");
  }
  /** Commands accepted in the last minutes: none of them runs again after a restart. */
  get seen() {
    return path.join(this.dir, "seen.jsonl");
  }
  get lead() {
    return path.join(this.dir, "lead.json");
  }
  /** What the person set for this computer among the others (here.ts). */
  get here() {
    return path.join(this.dir, "computer.json");
  }
  /** Until when this computer's registration may be approved; gone once it is (admin.ts). */
  get wait() {
    return path.join(this.dir, "wait.json");
  }
  /** Tasks sent to other computers of which it is not known yet what became of them (offers.ts). */
  get sent() {
    return path.join(this.dir, "sent.json");
  }
  /** The projects where the hub has something of this computer that waits for the person (publishRequests). */
  get requests() {
    return path.join(this.dir, "requests.json");
  }
  /** How far this computer is with the events of the others (others.ts). */
  get others() {
    return path.join(this.dir, "others.json");
  }
  /** Per project: the plan as this computer and the hub had it last, and what waits for the person (plans.ts). */
  get plans() {
    return path.join(this.dir, "plans");
  }
}

/** Reads the hub's server-sent events from a fetch response. */
export async function* readEvents(body: Pick<ReadableStreamDefaultReader<Uint8Array>, "read">): AsyncGenerator<{ name: string; data: string }> {
  const decoder = new TextDecoder();
  let buffer = "";
  let name = "message";
  let data: string[] = [];
  for (let chunk = await body.read(); !chunk.done; chunk = await body.read()) {
    buffer += decoder.decode(chunk.value, { stream: true });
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
    /** The ids of the computers it names in its answer. */
    readonly computers: unknown[] = [],
  ) {
    super(message);
  }
}

/**
 * Why the hub gave nothing, in a word the app's screen has a sentence for: it cannot be reached, it asks
 * to wait (too many requests from this address), it has not let this computer in (it waits for
 * approval, or was revoked), or it refused what this computer signed for the time in it. Anything else
 * is told in its own words.
 */
export type HubProblem = "unreachable" | "busy" | "waiting" | "clock";

export function hubProblem(e: unknown): HubProblem | undefined {
  if (e instanceof HubError) {
    if (e.status === 429) return "busy";
    if (e.status === 403 && /not an active device/.test(e.message)) return "waiting";
    if (/^(?:expired|issued in the future)$/.test(e.message)) return "clock";
    // Whatever stands before the hub answers for it when it is off.
    return e.status >= 500 ? "unreachable" : undefined;
  }
  // What fetch throws: no connection, a wrong certificate, no answer in time.
  const name = (e as Error | undefined)?.name;
  return e instanceof TypeError || name === "TimeoutError" || name === "AbortError" ? "unreachable" : undefined;
}

/**
 * How far this computer's clock is from the hub's, in milliseconds (more than 0: ahead), as one answer of
 * the hub shows it. The hub wrote its time ("date", in whole seconds) between "before" and "after" by this
 * clock: the time an answer takes is never told as a wrong clock. Undefined when the answer says nothing.
 *
 * Only for telling the person. What is valid goes by this computer's own clock: a hub that lies about the
 * time gets a wrong sentence on the screen and nothing else.
 */
export function clockOff(date: string | null, before: number, after: number): number | undefined {
  const at = date ? Date.parse(date) : NaN;
  // It took too long to say much, or somebody set the clock meanwhile.
  if (Number.isNaN(at) || Math.abs(after - before) > 10_000) return undefined;
  return before > at + 1000 ? before - at - 1000 : after < at ? after - at : 0;
}

/**
 * The hub allows an address only so many sign-ins, for all the devices behind it: a phone that is being
 * paired at home counts there too. Refused, this computer leaves them to the others for this long.
 */
const SIGN_IN_PAUSE_MS = 5_000;

/** Whether the hub may take the same thing later: it asked to wait, was not there, or this computer's session was over. */
const mayPass = (e: unknown): boolean => !(e instanceof HubError) || e.status >= 500 || [401, 408, 425, 429].includes(e.status);

/**
 * Ends a wait when its signal says so. fetch does that by itself, but not always: Node 22 forgets the signal
 * of a request that must not be redirected once it collects garbage (nodejs/undici#4627).
 */
function heeding<T>(signal: AbortSignal | null | undefined, work: Promise<T>): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((done, failed) => {
    const stop = () => failed(signal.reason as Error);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
    work.then(done, failed).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** Talks to the hub as this computer: one session, renewed when the hub has ended it. */
export class HubClient {
  private token: string | null = null;
  private signingIn: Promise<void> | null = null;
  /** The hub took no sign-in: when that was, and what it said. */
  private full: { at: number; error: HubError } | null = null;
  /** What clockOff said of the last answer it could say something of. */
  private off = 0;
  /** The clock was wrong and is right again. */
  onClockRight: () => void = () => undefined;
  /** Through which goes what is written about a project, where one can be closed meanwhile (the running node). */
  outgoing?: Outgoing;
  constructor(
    readonly config: CloudConfig,
    readonly key: DeviceKey,
    private readonly fetchImpl: Fetch = fetch,
    /** How long it asks for no session after the hub had no room for one, in milliseconds. */
    private readonly pause = SIGN_IN_PAUSE_MS,
  ) {}

  private url(p: string): string {
    return new URL(p, this.config.hub.endsWith("/") ? this.config.hub : `${this.config.hub}/`).toString();
  }

  /**
   * How far this computer's clock is off by the hub's, when that is more than the checks of signatures
   * allow. From every answer, also from a refused sign-in: with a wrong clock there is nothing else.
   */
  get wrongClock(): number | undefined {
    return Math.abs(this.off) > CLOCK_SKEW_MS ? this.off : undefined;
  }

  /** A time of the hub's clock as this computer's clock will show it. */
  hereAt(hubTime: number): number {
    return hubTime + this.off;
  }

  private async ask(p: string, init: RequestInit): Promise<Response> {
    const before = Date.now();
    const { signal } = init;
    const answer = this.fetchImpl(this.url(p), init);
    // One that comes after all is closed: nobody reads it.
    if (signal) answer.then((late) => (signal.aborted && !late.bodyUsed ? late.body?.cancel() : undefined)).catch(() => undefined);
    const res = await heeding(signal, answer);
    const off = clockOff(res.headers.get("date"), before, Date.now());
    if (off !== undefined) {
      const wrong = this.wrongClock !== undefined;
      this.off = off;
      if (wrong && this.wrongClock === undefined) this.onClockRight();
    }
    return res;
  }

  call<T = Record<string, unknown>>(method: string, p: string, body?: unknown, auth = true): Promise<T> {
    const project = this.outgoing && writesTo(method, p);
    return project === undefined ? this.request(method, p, body, auth) : this.outgoing!.send(project, () => this.request(method, p, body, auth));
  }

  /**
   * The same about a project that is not open here any more. Only for what cannot bring one back that was removed from the hub:
   * documents and keys, which it takes only for a project that it has.
   */
  takeBack<T = Record<string, unknown>>(method: "PUT" | "POST", p: string, body: unknown): Promise<T> {
    return this.request(method, p, body, true);
  }

  private async request<T>(method: string, p: string, body: unknown, auth: boolean): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (auth && !this.token) await this.signIn();
      const token = this.token;
      const signal = AbortSignal.timeout(p.includes("/files/") ? 120_000 : 20_000);
      const res = await this.ask(p, {
        method,
        headers: { "content-type": "application/json", ...(auth && token && { authorization: `Bearer ${token}` }) },
        ...(body !== undefined && { body: JSON.stringify(body) }),
        // A redirect would take the session's token somewhere else.
        redirect: "error",
        signal,
      });
      const json = (await heeding(signal, res.json()).catch(() => ({}))) as T & { error?: string; computers?: unknown };
      if (res.status === 401 && auth && attempt === 0) {
        // Another request may have renewed it meanwhile: that session stays.
        if (this.token === token) this.token = null;
        continue;
      }
      if (!res.ok) throw new HubError(res.status, json.error ?? `HTTP ${res.status}`, Array.isArray(json.computers) ? json.computers : []);
      return json;
    }
    throw new HubError(401, "could not sign in");
  }

  /**
   * Registers this device: with the setup code it is the hub's first device, else it waits for
   * approval. "strong": its key asks for the person each time it signs (a phone's biometric key).
   */
  async register(setupCode?: string, kind: DeviceKind = "node", strong = false) {
    const enc = await encKeyRecord(this.key.sign, this.key.kid, this.key.enc);
    return this.call<{ kid: string; state: string; pairUntil?: number }>(
      "POST",
      "v1/devices",
      { name: this.config.name, kind, jwk: this.key.jwk, enc, ...(strong && { strong }), ...(setupCode && { setupCode }) },
      false,
    );
  }

  /** Signs in. Requests that need it at the same time share one: each takes two of the few the hub allows an address. */
  signIn(): Promise<void> {
    if (this.full && performance.now() - this.full.at < this.pause) return Promise.reject(this.full.error);
    return (this.signingIn ??= this.newSession()
      .catch((e) => {
        if (e instanceof HubError && e.status === 429) this.full = { at: performance.now(), error: e };
        throw e;
      })
      .finally(() => (this.signingIn = null)));
  }

  private async newSession(): Promise<void> {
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
    // "revoked": all that went, those it had let in too.
    return this.call<{ revoked?: string[] }>("POST", "v1/devices/revoke", { envelope });
  }

  /** Deletes a project that no other computer shares, with all the hub has of it. Signed for this hub alone; the hub decides whether one still shares it. */
  async removeProject(project: string) {
    const envelope = await signEnvelope(this.key.sign, this.key.kid, newPayload("project.remove", this.config.hubId, { project }, 60_000));
    return this.call("POST", "v1/projects/remove", { envelope });
  }

  /** The devices on the hub, each under the id its own key gives. */
  async devices(): Promise<HubDevice[]> {
    const { devices } = await this.call<{ devices?: HubDevice[] }>("GET", "v1/devices");
    const out: HubDevice[] = [];
    for (const d of devices ?? []) {
      if (!validJwk(d?.jwk)) continue;
      const { online, seenAt, pairUntil, approvedAt, revokedAt, ...rest } = d;
      // Never later than now: the hub's clock is told in whole seconds.
      const past = (t: number | undefined) => (Number.isSafeInteger(t) && t! > 0 ? Math.min(this.hereAt(t!), Date.now()) : undefined);
      const at = past(seenAt);
      const [approved, revoked] = [past(approvedAt), past(revokedAt)];
      out.push({ ...rest, kid: await deviceId(d.jwk), ...(Number.isSafeInteger(pairUntil) && pairUntil! > 0 && { pairUntil: this.hereAt(pairUntil!) }), ...(typeof online === "boolean" && { online, ...(!online && at !== undefined && { seenAt: at }) }), ...(approved !== undefined && { approvedAt: approved }), ...(revoked !== undefined && { revokedAt: revoked }) });
    }
    return out;
  }

  /**
   * Sends a command signed by this device and closed for the computer it is for, valid for so many milliseconds.
   * "signed" is called before it goes out, with its id and until when it is valid; when that fails, nothing goes out.
   */
  async command(to: { kid: string; enc: PublicJwk }, project: string, action: CommandAction, args?: Record<string, unknown>, life = 60_000, signed?: (jti: string, exp: number) => Promise<void> | void) {
    const box = await boxJson("command", this.key.kid, to.kid, to.enc, { project, action, ...(args && { args }) });
    const payload = newPayload("command", to.kid, { box }, life);
    const envelope = await signEnvelope(this.key.sign, this.key.kid, payload);
    if (envelope.payload.length > MAX_PAYLOAD_CHARS) throw new Error("The message is too long to send.");
    await signed?.(payload.jti, payload.exp);
    return this.call<{ jti: string; delivered: boolean }>("POST", "v1/commands", { envelope });
  }

  /** Puts a file on the hub for a day, closed; what is returned goes in a command or a result. */
  async putFile(project: string, bytes: Uint8Array): Promise<FileRef> {
    const { ref, closed } = await closeFile(project, bytes);
    await this.call("PUT", `v1/projects/${project}/files/${ref.file}`, closed);
    return ref;
  }

  /** Takes a file: opened, and gone from the hub. */
  async takeFile(project: string, ref: FileRef): Promise<Uint8Array> {
    const bytes = await openFile(project, ref, await this.call("GET", `v1/projects/${project}/files/${ref.file}`));
    if (!bytes) throw new Error("An image that came with it could not be opened.");
    await this.call("DELETE", `v1/projects/${project}/files/${ref.file}`).catch(() => undefined);
    return bytes;
  }

  /** How a command went, as the computer it was for signed it; null while it has not answered. */
  async result(jti: string, from: { kid: string; jwk: PublicJwk }): Promise<CommandOutcome | null> {
    const c = await this.call<{ state: string; result?: { record?: Envelope } }>("GET", `v1/commands/${jti}`);
    return c.state === "done" ? this.openResult(jti, from, c.result?.record) : null;
  }

  async openResult(jti: string, from: { kid: string; jwk: PublicJwk }, record: unknown): Promise<CommandOutcome | null> {
    const p = await verifyRecord<{ cmd?: unknown; box?: unknown }>(record, from.jwk, "result");
    if (!p || p.body.cmd !== jti) return null;
    const o = CommandResultSchema.safeParse(await unboxJson(`result:${jti}`, from.kid, this.key.kid, this.key.encPrivate, p.body.box));
    if (!o.success) return null;
    const { ok, detail, code } = o.data;
    return { ok, detail, ...(code && { code }) };
  }

  /**
   * The hub's events, to be read with readEvents, also some time later. A reader and not the body: Node
   * ends a response that nobody reads yet when it collects garbage, and the connection would be over.
   */
  async stream(query: string, signal?: AbortSignal): Promise<Pick<ReadableStreamDefaultReader<Uint8Array>, "read">> {
    if (!this.token) await this.signIn();
    const token = this.token;
    const open = () => this.ask(`v1/stream${query}`, { headers: { authorization: `Bearer ${this.token}`, accept: "text/event-stream" }, redirect: "error", signal });
    let res = await open();
    if (res.status === 401) {
      if (!this.token || this.token === token) await this.signIn();
      res = await open();
    }
    if (!res.ok || !res.body) throw new HubError(res.status, `stream: HTTP ${res.status}`);
    const body = res.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
    // Called off, it is closed as well: the hub does not go on sending to nobody.
    signal?.addEventListener("abort", () => void body.cancel().catch(() => undefined), { once: true });
    return { read: () => heeding(signal, body.read()) };
  }
}

export interface CommandOutcome {
  ok: boolean;
  detail: string;
  /** Why it was not done, for the phone to say in its own language. */
  code?: ResultCode;
}

/** What the runner says of a command besides its outcome. */
export interface CommandRun extends CommandOutcome {
  jti?: string;
  from?: string;
  action?: string;
  project?: string;
  /** Its detail has a key in it: for no log. */
  secret?: boolean;
  /** It came from a key trusted here and was not seen before: until when it is valid. */
  exp?: number;
  /**
   * This is what became of it, whatever the hub does: "from" did sign it, and its id is used up and written
   * down, so it does not run after this. Only then does the answer get this computer's signature. Without
   * it, the command may be somebody else's word, or have an answer of its own.
   */
  final?: boolean;
  /** It was begun, and may take a minute: this is what became of it. */
  later?: Promise<CommandRun>;
}

/** A command that passed the checks of its envelope. */
interface Checked {
  cmd: CommandBody;
  /** The key that signed it. */
  kid: string;
  base: Required<Pick<CommandRun, "jti" | "from" | "exp" | "final" | "action" | "project">>;
}

/** Commands about which tasks go out, and about what is published: for the computer that manages the project. */
const FOR_LEAD: ReadonlySet<CommandAction> = new Set(["task.run", "task.handBack", "task.later", "project.refresh"]);

/** Commands that set a chat to work: one that has not begun when everything is stopped does not begin after that. */
const STARTS: ReadonlySet<CommandAction> = new Set(["task.run", "task.reply", "task.answer", "task.decide", "task.take"]);

/** A command's place among the others. */
interface Turn {
  /** It waited for others since it was checked. */
  waited: boolean;
  /** Fails when it was stopped since it came. */
  still: () => void;
  /** It stops things: what came before it and has not begun does not begin any more. */
  stops: () => void;
}

/**
 * Runs a command that came over the hub, after every check. Never throws: whatever happens is the
 * outcome, which goes back to the sender and into this computer's own log.
 */
export class CommandRunner {
  private seen = new NonceCache();
  /** Writes an accepted command's id down before it runs. */
  private accepted: (jti: string, exp: number) => Promise<void> = async () => undefined;
  private readonly lanes = new Lanes();
  /** Commands so far, and the last one that stopped a project, or a task that something was under way for. */
  private count = 0;
  private readonly stopped = new Map<string, number>();
  constructor(
    private readonly me: { kid: string; encPrivate: CryptoKeyLike },
    private readonly trust: TrustStore,
    private readonly policy: () => Policy | Promise<Policy>,
    private readonly actions: NodeActions,
    private readonly leads: (hubId: string) => boolean = () => true,
    private readonly files?: Pick<HubClient, "putFile" | "takeFile">,
    /** The key of a device that is not trusted here, from the hub's list: to tell whether it signed what is refused. */
    private readonly registered: (kid: string) => Promise<PublicJwk | undefined> = async () => undefined,
    /** Another computer gives a chat here a task. Left out: this one takes none. */
    private readonly takeTask?: (project: { key: string; hubId: string }, args: TakeArgs, from: string, still: () => void) => Promise<string>,
    /** Whether that computer manages the project now. Left out: no other one does, and no manager elsewhere answers a chat here. */
    private readonly managedBy: (hubId: string, kid: string) => Promise<boolean> = async () => false,
    /** Another computer wants to manage the project in place of this one (handover.ts). Left out: it does not get it. */
    private readonly handOver?: (hubId: string) => Promise<string>,
  ) {}

  /** The images of a message: the ones it already had, by their id, and new ones, taken from the hub. */
  private async images(local: string, project: string, value: unknown): Promise<string[]> {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > 6) throw new Error("At most 6 images in a message.");
    const out: string[] = [];
    for (const v of value as unknown[]) {
      const ref = parseFileRef(v);
      const id = (v as { id?: unknown } | null)?.id;
      if (ref && this.files) out.push(await this.actions.addImage(local, await this.files.takeFile(project, ref)));
      else if (!ref && typeof id === "string") out.push(id);
      else throw new Error("An image that came with it could not be opened.");
    }
    return out;
  }

  /** Keeps the accepted ids in a file too: a hub that sends an envelope again after a restart gets nowhere. */
  async remember(file: string): Promise<this> {
    const now = Date.now();
    const live: string[] = [];
    for (const line of (await readFile(file, "utf8").catch(() => "")).split("\n")) {
      try {
        const o = JSON.parse(line) as { jti?: unknown; exp?: unknown };
        if (typeof o.jti !== "string" || typeof o.exp !== "number" || o.exp < now) continue;
        this.seen.add(o.jti, o.exp, now);
        live.push(line);
      } catch {
        // The last line, cut short.
      }
    }
    await writeFile(file, live.map((l) => `${l}\n`).join(""), { mode: 0o600 });
    this.accepted = (jti, exp) => appendFile(file, `${JSON.stringify({ jti, exp })}\n`, { mode: 0o600 });
    return this;
  }

  /** Checks a command and does it: what became of it. */
  async run(value: unknown): Promise<CommandRun> {
    return (await this.take(value)).done;
  }

  /**
   * Checks a command: its signature, its time, and that it did not come before. That is done once this returns, and
   * whoever reads the commands waits for it, so they are checked in the order they came. What it does goes on by itself
   * ("done"): a command that takes long holds up only those that have to come after it (inLane).
   */
  async take(value: unknown): Promise<{ done: Promise<CommandRun> }> {
    const checked = await this.check(value);
    return { done: "cmd" in checked ? this.inLane(value, checked) : Promise.resolve(checked) };
  }

  /**
   * Which commands wait for which:
   * - what stops (stop.all, run.stop, task.stop) waits for none, and what came before it and has not begun does not begin
   *   any more; what comes after it waits until things are stopped;
   * - what is about a task or a chat waits for what came before it about that task or chat;
   * - messages to the manager wait for each other, and so do the images it is asked for;
   * - bringing a window to the front holds up nothing but another one for the same task: macOS may ask the person first.
   */
  private inLane(value: unknown, { cmd, kid, base }: Checked): Promise<CommandRun> {
    const { project, action } = cmd;
    const n = (this.count += 1);
    const named = (what: string) => (typeof cmd.args?.[what] === "string" ? (cmd.args[what] as string) : undefined);
    const task = action.startsWith("task.") ? named("task") : undefined;
    const [all, access] = [`stop ${project}`, `access ${project}`];
    const ofTask = `task ${project} ${task}`;
    const places = task === undefined ? [project] : [project, ofTask];
    const ahead = this.lanes.tail([ofTask]);
    const turn = (waited: boolean): Turn => ({
      waited,
      still: () => {
        if (places.some((p) => (this.stopped.get(p) ?? 0) > n)) throw new Refusal("refused", "it was stopped before it began");
      },
      stops: () => {
        if (action !== "task.stop") this.stopped.set(project, n);
        else if (ahead) this.stopped.set(ofTask, n);
      },
    });
    const work = (waited: boolean) => this.perform(value, cmd, kid, base, turn(waited));

    if (action === "stop.all" || action === "run.stop") {
      const done = work(false);
      this.lanes.hold([all], done);
      return done;
    }
    if (action === "task.stop") {
      // Something before it may be about to set the chat to work: there is nothing to stop yet, and a moment later there is.
      const done = work(false).then(async (r) => {
        if (!ahead || r.ok || (r.code !== "gone" && r.code !== "elsewhere")) return r;
        await ahead;
        return work(false);
      });
      this.lanes.hold([ofTask], done);
      return done;
    }
    if (action === "ping") return work(false);
    const lanes: string[] = [];
    const after = [all];
    if (action === "task.show") {
      lanes.push(`show ${project} ${task}`);
      after.push(ofTask);
    } else if (action === "access.set") lanes.push(`chat ${project} ${named("chat")}`, access);
    else if (task !== undefined) {
      const local = this.actions.projects().find((p) => p.hubId === project);
      const chat = action === "task.take" ? named("chat") : local && this.actions.tasks.chat?.(local.key, task);
      lanes.push(ofTask);
      if (chat !== undefined) lanes.push(`chat ${project} ${chat}`);
      // With the access that was set before it.
      after.push(access);
    } else if (action === "manager.image") lanes.push(`image ${project}`);
    else if (action.startsWith("manager.")) lanes.push(`manager ${project}`);
    return this.lanes.enter(lanes, work, after);
  }

  /** Every check of the envelope. What comes back is refused, or a command that this computer takes once and never again. */
  private async check(value: unknown): Promise<CommandRun | Checked> {
    const env = parseEnvelope(value) as Envelope | null;
    const said = env && peekPayload(env);
    const jti = said?.jti;
    const refused = (why: string, final = false): CommandRun => ({ ok: false, code: "refused", detail: `refused: ${why}`, jti, from: env?.kid, ...(final && { final }) });
    await this.trust.load();
    const known = env ? this.trust.get(env.kid)?.jwk : undefined;
    const jwk = known ?? (env ? await this.registered(env.kid).catch(() => undefined) : undefined);
    const v = await verifyEnvelope(value, () => jwk, { aud: this.me.kid, types: ["command"] });
    // Not signed by whoever it says it is from, or not for this computer: nobody is told anything.
    if (!env || !said || !(v.ok || (known && WRONG_TIME.includes(v.error)))) return refused(v.ok ? "malformed envelope" : v.error);
    // Another device cannot use up the id of a trusted one's command.
    const theirs = `${env.kid}/${said.jti}`;
    if (this.seen.has(said.jti) || this.seen.has(theirs)) return refused("replayed");
    // One that comes at the wrong time has its id used up too: the clock may be set, and it would run then.
    const until = v.ok ? said.exp : Math.max(said.exp, Date.now()) + MAX_ENVELOPE_MS;
    this.seen.add(known ? said.jti : theirs, until);
    try {
      await this.accepted(known ? said.jti : theirs, until);
    } catch (e) {
      return refused(`its id could not be written down (${(e as Error).message})`);
    }
    if (!known) return refused("unknown or untrusted key", true);
    if (!v.ok) return refused(v.error, true);
    const { exp } = v.payload;
    const cmd = parseCommand(await unboxJson("command", v.kid, this.me.kid, this.me.encPrivate, (v.payload.body as { box?: unknown }).box));
    if (!cmd) return { ok: false, code: "invalid", detail: "refused: not a command this app knows", jti, from: v.kid, exp, final: true };
    return { cmd, kid: v.kid, base: { jti: said.jti, from: v.kid, exp, final: true, action: cmd.action, project: cmd.project } };
  }

  /** Whether the sender may do this here, and then does it. */
  private async perform(value: unknown, cmd: CommandBody, kid: string, base: Checked["base"], turn: Turn): Promise<CommandRun> {
    if (turn.waited) {
      // Its time may be over by now, or whoever sent it taken out: as if it came now.
      await this.trust.load();
      const v = await verifyEnvelope(value, () => this.trust.get(kid)?.jwk, { aud: this.me.kid, types: ["command"] });
      if (!v.ok) return { ...base, ok: false, code: "refused", detail: `refused: ${v.error}` };
    }
    if (COMMAND_ACTIONS[cmd.action] === "high" && !this.trust.get(kid)?.strong) return { ...base, ok: false, code: "strong", detail: "refused: this needs a key that asks for the person (Face ID, fingerprint)" };
    const policy = await this.policy();
    if (!policy.allow.includes(cmd.action)) return { ...base, ok: false, code: "refused", detail: `refused: ${cmd.action} is not allowed on this computer` };
    if (policy.projects?.length && !policy.projects.includes(cmd.project)) return { ...base, ok: false, code: "refused", detail: "refused: this computer does not take commands for that project" };
    if (cmd.action === "ping") return { ...base, ok: true, detail: "pong" };
    if (cmd.action === "app.look" || cmd.action === "app.do") return this.forChat(cmd, kid, base, policy);
    if (cmd.action === "request.decide") return this.decided(cmd, base, policy);
    const [local, ...others] = this.actions.projects().filter((p) => p.hubId === cmd.project);
    if (others.length) return { ...base, ok: false, code: "refused", detail: "refused: this computer has more than one project with that id" };
    if (!local) return { ...base, ok: false, code: "elsewhere", detail: "this computer does not have that project" };
    // The manager of a project is on one computer at a time, and it hands the tasks out: this one may not be
    // it any more. (Stopping is done by whoever is asked.)
    const leads = this.leads(cmd.project);
    if (!leads && (cmd.action.startsWith("manager.") || FOR_LEAD.has(cmd.action))) return { ...base, ok: false, code: "elsewhere", detail: "another computer manages this project now: send it again" };
    /** What one of the task screen's commands was given, checked. */
    const given = <A extends TaskCommand>(action: A): TaskCommandArgs<A> => {
      const args = parseTaskCommand(action, cmd.args);
      if (!args) throw new Refusal("invalid", `${action} was not given what it takes`);
      return args;
    };
    const arg = (name: string) => (typeof cmd.args?.[name] === "string" ? (cmd.args[name] as string) : "");
    // Whether the key is strong is what this computer noted when it was approved, not what the command says.
    // Looked up when it is needed: the images of a message may take a while to come.
    // And only while this computer manages the project: else the person read another one's board, which could say something
    // else than the chat here asks. What gives a right is answered at this computer then.
    const strong = () => leads && Boolean(this.trust.get(kid)?.strong);
    const failed = (e: unknown): CommandRun => {
      // A computer that does not manage the project may just not have that chat: another one does.
      const code = e instanceof Refusal ? (e.code === "gone" && !leads && !e.here ? "elsewhere" : e.code) : undefined;
      return { ...base, ok: false, ...(code && { code }), detail: (e as Error).message.slice(0, 1000) };
    };
    try {
      if (STARTS.has(cmd.action)) turn.still();
      switch (cmd.action) {
        case "task.run":
          return { ...base, ok: true, detail: await this.actions.run(local.key, arg("task")) };
        case "task.reply":
          return { ...base, ok: true, detail: await this.actions.tasks.reply(local.key, arg("task"), arg("text").slice(0, 20_000), strong()) };
        case "task.answer":
          return { ...base, ok: true, detail: await this.actions.tasks.answer(local.key, given("task.answer"), strong()) };
        case "task.decide": {
          // The manager's answer, from the computer it works on. The person answers with task.answer, from a phone too.
          if (!isComputer(this.trust.get(kid))) throw new Refusal("refused", "only another computer of the person answers for the manager");
          const args = parseTaskCommand("task.answer", cmd.args);
          if (!args) throw new Refusal("invalid", "task.decide was not given what it takes");
          if (!(await this.managedBy(cmd.project, kid))) throw new Refusal("elsewhere", "you do not manage this project now");
          turn.still();
          return { ...base, ok: true, detail: await this.actions.tasks.decide(local.key, args) };
        }
        case "task.show":
          return { ...base, ok: true, detail: await this.actions.tasks.show(local.key, given("task.show").task) };
        case "task.later":
          return { ...base, ok: true, detail: await this.actions.tasks.later(local.key, given("task.later"), strong()) };
        case "task.stop": {
          const { task } = given("task.stop");
          turn.stops();
          return { ...base, ok: true, detail: await this.actions.tasks.stop(local.key, task) };
        }
        case "task.handBack":
          return { ...base, ok: true, detail: await this.actions.handBack(local.key, arg("task")) };
        case "run.stop":
        case "stop.all":
          turn.stops();
          return { ...base, ok: true, detail: await this.actions.stopRuns(local.key) };
        case "manager.message": {
          const text = arg("text").trim().slice(0, 4000);
          const images = await this.images(local.key, cmd.project, cmd.args?.images);
          if (!text && !images.length) return { ...base, ok: false, detail: "nothing to send" };
          return { ...base, ok: true, detail: await this.actions.message(local.key, text, images, strong()) };
        }
        case "manager.edit": {
          const images = await this.images(local.key, cmd.project, cmd.args?.images);
          return { ...base, ok: true, detail: await this.actions.editMessage(local.key, arg("id"), arg("text").trim().slice(0, 4000), images, strong()) };
        }
        case "manager.unsend":
          return { ...base, ok: true, detail: await this.actions.unsend(local.key, arg("id")) };
        case "manager.image": {
          // Put on the hub closed with a key of its own; the key goes in the answer, which only the asker opens.
          if (!this.files) return { ...base, ok: false, detail: "no hub to put it on" };
          const ref = await this.files.putFile(cmd.project, await this.actions.readImage(local.key, arg("id")));
          return { ...base, ok: true, detail: JSON.stringify(ref), secret: true };
        }
        case "manager.stop": {
          const then = arg("then");
          return { ...base, ok: true, detail: await this.actions.stopLook(local.key, then === "again" || then === "answer" ? then : "leave") };
        }
        case "access.set": {
          const args = parseAccessCommand(cmd.args);
          if (!args) throw new Refusal("invalid", "access.set takes a chat and its access: readonly, edit or full");
          return { ...base, ok: true, detail: await this.actions.tasks.access(local.key, args) };
        }
        case "task.take": {
          // Only from one of the person's computers: a phone gives a task to a chat with task.run, which the lead decides about.
          if (!isComputer(this.trust.get(kid))) throw new Refusal("refused", "only another computer of the person sends a task here");
          const args = parseTakeCommand(cmd.args);
          if (!args) throw new Refusal("invalid", "task.take takes a task and a chat, and nothing else");
          if (!this.takeTask) throw new Refusal("refused", "this computer takes no tasks from others");
          return { ...base, ok: true, detail: await this.takeTask(local, args, kid, turn.still) };
        }
        case "project.handover": {
          // Only one of the person's computers can manage a project.
          if (!isComputer(this.trust.get(kid))) throw new Refusal("refused", "only another computer of the person manages a project");
          if (Object.keys(cmd.args ?? {}).length) throw new Refusal("invalid", "project.handover takes the project, and nothing else");
          if (!this.handOver) throw new Refusal("refused", "this computer gives no project away");
          // Not waited for here either: the hub is told what happened before that.
          return { ...base, ok: true, detail: "it is being given", later: this.handOver(cmd.project).then((detail) => ({ ...base, ok: true, detail }), failed) };
        }
        case "cowork.check": {
          if (!isComputer(this.trust.get(kid))) throw new Refusal("refused", "only another computer of the person works together with this one");
          const args = parseReadyCommand(cmd.args);
          if (!args) throw new Refusal("invalid", "cowork.check takes the marks of repositories, and nothing else");
          if (!this.actions.ready) throw new Refusal("refused", "this computer does not say whether it is ready");
          // Programs are asked, which takes a while. What one of them says when it fails stays here.
          const look = this.actions.ready(local.key, args.repos).then(
            (ready): CommandRun => ({ ...base, ok: true, detail: JSON.stringify(ready) }),
            (): CommandRun => ({ ...base, ok: false, detail: "it could not look" }),
          );
          return { ...base, ok: true, detail: "it is being looked at", later: look };
        }
        case "project.refresh": {
          if (!isRefreshCommand(cmd.args)) throw new Refusal("invalid", "project.refresh takes the project, and nothing else");
          if (!this.actions.refresh) throw new Refusal("refused", "this computer does not collect it");
          // Not waited for here: the next command may be the one that stops something.
          return { ...base, ok: true, detail: "it is being collected", later: this.actions.refresh(local.key).then((detail) => ({ ...base, ok: true, detail }), failed) };
        }
        default:
          return { ...base, ok: false, code: "invalid", detail: `${cmd.action} is not done by this version yet` };
      }
    } catch (e) {
      return failed(e);
    }
  }

  /**
   * The person says yes or no on their phone to what a chat prepared here. Not waited for: other computers may be asked, and
   * the hub.
   */
  private decided(cmd: CommandBody, base: Checked["base"], policy: Policy): CommandRun {
    const no = (code: ResultCode, detail: string): CommandRun => ({ ...base, ok: false, code, detail });
    const args = parseDecideCommand(cmd.args);
    if (!args) return no("invalid", "request.decide takes a request as it was shown, and whether it is approved");
    if (!this.actions.requests) return no("refused", "refused: nothing is decided here from a phone");
    if (this.actions.projects().filter((p) => p.hubId === cmd.project).length > 1) return no("refused", "refused: this computer has more than one project with that id");
    const later = this.actions.requests.decide(cmd.project, args, (project) => covers(policy, project)).then(
      (detail): CommandRun => ({ ...base, ok: true, detail }),
      (e: Error): CommandRun => ({ ...base, ok: false, ...(e instanceof Refusal && { code: e.code }), detail: e.message.slice(0, 1000) }),
    );
    return { ...base, ok: true, detail: "it is being done", later };
  }

  /**
   * A chat on another computer asks about this app, or for something in it. Not waited for: programs may be asked, and
   * the person's other computers. What comes of it is for the one that asked alone: it is not in this computer's log.
   */
  private forChat(cmd: CommandBody, kid: string, base: Checked["base"], policy: Policy): CommandRun {
    const from = this.trust.get(kid);
    const no = (code: ResultCode, detail: string): CommandRun => ({ ...base, ok: false, code, detail });
    if (!from || !isComputer(from)) return no("refused", "refused: only a chat on another computer of the person can ask this");
    const covered = (hub: string) => covers(policy, hub);
    const found = this.actions.projects().filter((p) => p.hubId === cmd.project);
    /** The project the command is about, as it is called here. */
    const local = (): string => {
      if (found.length > 1) throw new Refusal("refused", "this computer has more than one project with that id");
      if (!found.length) throw new Refusal("elsewhere", "that project is not open on this computer");
      return found[0]!.key;
    };
    let work: Promise<Record<string, unknown>>;
    try {
      if (cmd.action === "app.look") {
        const args = parseAppLook(cmd.args);
        if (!args) return no("invalid", "app.look was not given what it takes");
        if (!this.actions.look) return no("refused", "refused: this computer does not say how its app is set up");
        work = this.actions.look(args.all ? {} : { key: local(), check: args.check === true }, covered);
      } else {
        const args = parseAppDo(cmd.args);
        if (!args) return no("invalid", "app.do was not given what it takes");
        if (!this.actions.doFor) return no("refused", "refused: chats on other computers do nothing here");
        // These two are not about a project that is open here.
        const about = args.action === "list" ? {} : { project: args.action === "open" ? cmd.project : local() };
        work = this.actions.doFor({ computer: { id: kid, name: from.name }, asker: args.by, covers: covered }, args.action, { ...args.args, ...about });
      }
    } catch (e) {
      return no(e instanceof Refusal ? e.code : "refused", (e as Error).message);
    }
    const later = work
      .then(async (said): Promise<CommandRun> => {
        const answer = appAnswer(said);
        if ("text" in answer) return { ...base, ok: true, detail: answer.text, secret: true };
        if (!this.files) throw new Error("the answer is too long to send");
        return { ...base, ok: true, detail: JSON.stringify(await this.files.putFile(cmd.project, answer.bytes)), secret: true };
      })
      .catch((e: Error): CommandRun => ({ ...base, ok: false, detail: e.message.slice(0, 1000) }));
    return { ...base, ok: true, detail: "it is being done", later };
  }
}

/**
 * What goes to the hub of an event: what happened to which task, when, and who did it. Never a text that somebody
 * wrote: every device this computer trusts can open events, and what a phone shows of the texts is in the board,
 * cleaned. A field that comes later stays here until it is named below. Null: not an event this version knows.
 */
export function eventDoc(oid: string, event: Record<string, unknown>): Record<string, unknown> | null {
  const type = EVENT_TYPES.find((t) => t === event.type);
  if (!type) return null;
  // A chat may write anything in the place of a name too.
  const name = (v: unknown) => (typeof v === "string" && ID_PATTERN.test(v) && words(v, 80).whole ? v : undefined);
  const [task, agent] = [name(event.task), name(event.agent)];
  // Date.parse alone finds a year in many a text.
  const at = /^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:?\d\d)$/.test(String(event.ts)) ? Date.parse(String(event.ts)) : NaN;
  const source = EVENT_SOURCES.find((x) => x === event.source);
  // Without it a task that only waits for others would look like one that asks something.
  const waitsFor = type === "blocked" && Array.isArray(event.waitingFor) ? event.waitingFor.flatMap((v) => name(v) ?? []).slice(0, PHONE_LIMITS.waitsFor) : [];
  return { id: oid, type, ...(task && { task }), ...(agent && { agent }), ...(!Number.isNaN(at) && { ts: new Date(at).toISOString() }), ...(source && { source }), ...(waitsFor.length && { waitsFor }) };
}

const idFor = (id: string, round = 0): string => {
  const oid = round ? `${round}.${id}` : id;
  return /^[\w.:-]{1,128}$/.test(oid) ? oid : `h.${createHash("sha256").update(oid).digest("base64url")}`;
};

/** What was sent of one events file, besides how far it got in it. */
interface Sent {
  /** The number of the event sent last: the next one names it, so that a reader finds out when one is left out. */
  prev?: number;
  /** The content key the first of them was closed with, and the computers trusted here when something was sent last. */
  key?: string;
  of?: string[];
  /** How often all of them went again. */
  round?: number;
  /** When the project they went to was made on the hub: one that is made again there has none of them. */
  made?: number;
}

interface PushState {
  offsets?: Record<string, number>;
  lines?: Record<string, number>;
  sent?: Record<string, Sent>;
}

/** Sends each project's new events to the hub; remembers how far it got in each events file. */
export class EventPusher {
  constructor(
    private readonly client: HubClient,
    private readonly files: NodeFiles,
    private readonly eventsDir: string,
    /** Closes one event for the devices this computer trusts. */
    private readonly seal: (hubId: string, slot: string, seq: number, body: unknown) => Promise<Pick<Sealed, "key">>,
  ) {}

  /**
   * Sends what is new in one project's events file; returns how many the hub took. "readers": the other computers
   * trusted here, and the id of the content key they were given. "made": when the project was made on the hub.
   * "first": what has to be there before these events, which were read by then.
   */
  async push(key: string, hubId: string, readers?: { of: string[]; key: string }, made?: number, first?: () => Promise<void>): Promise<number> {
    const file = path.join(this.eventsDir, `${key}.jsonl`);
    if (!existsSync(file)) return 0;
    const state = await readJson<PushState>(this.files.state, {});
    const offsets = (state.offsets ??= {});
    const lineOf = (state.lines ??= {});
    const sent = ((state.sent ??= {})[key] ??= {});
    let offset = offsets[key] ?? 0;
    const size = (await stat(file)).size;
    // A file that got shorter was rewritten: from the start again (the hub drops what it has).
    if (size < offset || lineOf[key] === undefined) offset = 0;
    // A computer that is trusted since cannot open what was closed with an earlier key. It needs all of it, or it takes
    // what is done here for work to do: all goes again, under other ids, as the hub keeps what it has.
    const of = readers?.of ?? [];
    // It was removed from the hub and is there again: nothing of what was sent before is.
    if (made !== undefined && sent.made !== undefined && sent.made !== made) offset = 0;
    if (of.some((kid) => !sent.of?.includes(kid)) && offset > 0 && sent.key !== readers!.key) {
      offset = 0;
      sent.round = (sent.round ?? 0) + 1;
    }
    if (offset === 0) {
      offsets[key] = lineOf[key] = sent.prev = 0;
      delete sent.key;
    }
    if (of.join() !== (sent.of ?? []).join() || (made !== undefined && sent.made !== made)) {
      sent.of = of;
      if (made !== undefined) sent.made = made;
      await writeSecretJson(this.files.state, state);
    }
    if (size === offset) return 0;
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
      let line = lineOf[key]!;
      let { prev } = sent;
      const flush = async () => {
        if (!batch.length) return;
        await first?.();
        const r = await this.client.call<{ accepted: number }>("POST", `v1/projects/${hubId}/events`, { events: batch });
        taken += r.accepted ?? 0;
        batch.length = 0;
        offsets[key] = offset + consumed;
        lineOf[key] = line;
        sent.prev = prev;
        await writeSecretJson(this.files.state, state);
      };
      for (const text of lines) {
        consumed += Buffer.byteLength(text, "utf8") + 1;
        line += 1;
        if (!text.trim()) continue;
        let event: Record<string, unknown> | null = null;
        try {
          event = JSON.parse(text) as Record<string, unknown> | null;
        } catch {
          continue;
        }
        if (!event || typeof event !== "object" || typeof event.id !== "string" || !event.id) continue;
        // Its own id stays the same however often it goes: who has it already knows it by that.
        const doc = eventDoc(idFor(event.id), event);
        if (!doc) continue;
        const oid = idFor(event.id, sent.round);
        const closed = await this.seal(hubId, `event:${oid}`, line, { ...doc, ...(prev !== undefined && { prev }) });
        // Of one that was sent by an older version it is not known: then it is not written down later either.
        if (prev === 0) sent.key = closed.key;
        batch.push({ oid, event: closed });
        prev = line;
        // Far below what the hub takes at a time (4 MB): each is a few hundred bytes.
        if (batch.length >= 200) await flush();
      }
      await flush();
      offsets[key] = offset + consumed;
      lineOf[key] = line;
      await writeSecretJson(this.files.state, state);
    } finally {
      await fh.close();
    }
    return taken;
  }
}

/** A device that is not trusted here and manages projects of this computer: the name the hub lists it under, if any, and the projects' names. */
export interface Stranger {
  kid: string;
  name?: string;
  projects: string[];
}

/** How the cloud side is doing, for the app's own screen. */
export interface CloudStatus {
  hub: string;
  name: string;
  kid: string;
  connected: boolean;
  /** Why it is not connected, when it is not. */
  error?: string;
  problem?: HubProblem;
  /** Names of projects here that have one id on the hub: nothing goes there for them. */
  sameId?: string[];
}

/**
 * The hub writes to a stream at least every 25 seconds. A connection that nothing came over for this long is
 * dead, though nobody said so: after a sleep, or on another network. Left to Node it took five minutes.
 */
const SILENT_MS = 60_000;
/** How long opening it may take: after a sleep it can go out on a connection that is dead too. */
const OPEN_MS = 20_000;

/** What did not reach the hub goes again after this long, and twice as long each time it fails again. */
const RETRY_MS = 1_000;
const RETRY_MOST_MS = 30_000;
/** How long the hub may take to hear that a task begins here before the chat begins; then it does not begin. */
const TOLD_MS = 15_000;
/** How often it is looked whether the other computers of the projects are on. */
const LOOK_ON_MS = 60_000;
/** The device list and the answers, among the things that go again; the others are named by their project. */
const DEVICES = "the device list";
const ANSWERS = "the answer to a command";
const OTHERS = "events of other computers";
const NEW_PLAN = "the plan of other computers";
const ASKS = "what the chats on other computers ask";
const WAITING = "what chats prepared";
const EVENTS_OUT = "events";
const CHATS_OUT = "chats";
/** An answer to a chat on another computer: how long that one has to say that it is there, how long it may take the answer, and how long the person waits. */
const PONG_MS = 8_000;
const ANSWER_MS = 60_000;
/** For another computer to look whether it is ready: longer than it looks at the most (ready.ts). */
const READY_MS = 45_000;
const ANSWERED_MS = 45_000;
/** How long another computer may take the wish to have a project from it. */
const HANDOVER_MS = 20_000;
/** How long a look at how busy this computer is counts, when tasks are given out. */
const BUSY_MS = 15_000;

/** What became of a command, until the hub has it. */
interface Answer {
  to: string;
  outcome: CommandOutcome;
  /** How long it is worth sending: as long as the hub may have the command. None for one that was not taken: told once. */
  until?: number;
  /** On its way now. */
  going?: boolean;
}

/** The node's clock for what goes again and for how long it waits; the tests have their own. */
export interface Pace {
  /** Does it once after so many milliseconds; what comes back calls that off. */
  later(work: () => Promise<void>, ms: number): () => void;
  /** The same for the connection itself: how long the hub may be silent, and when it is tried again. */
  alarm(ring: () => void, ms: number): () => void;
  /** HubClient's pause. */
  signIn: number;
}

const PACE: Pace = {
  later: (work, ms) => {
    const timer = setTimeout(() => void work(), ms);
    timer.unref?.();
    return () => clearTimeout(timer);
  },
  alarm: (ring, ms) => {
    const timer = setTimeout(ring, ms);
    return () => clearTimeout(timer);
  },
  signIn: SIGN_IN_PAUSE_MS,
};

/** What takes the place of the documents of a project that the policy leaves out: a phone would go on showing the last ones. */
const emptyBoard = (id: string): PhoneBoard => ({ v: 1, project: { id, name: id }, counts: {}, tasks: [], waiting: [] });
const EMPTY_CHATS: ChatsDoc = { v: 1, tasks: [], waiting: [] };
const EMPTY_REQUESTS: PhoneRequests = { v: 1, requests: [] };
const EMPTY_MANAGER = { v: 1, enabled: false, running: false, log: [], left: [] };

/** The node: signs in, sends events, runs commands; reconnects until stopped. */
export class CloudNode {
  private stopped = false;
  private abort: AbortController | null = null;
  /** The others' documents about their chats (project and computer) that were read since the connection began and that the hub did not name as changed since. They are not read again only because all are looked at: a hub counts what is asked of it. */
  private readonly heard = new Set<string>();
  /** The revision of each plan before which its writer's document was read. */
  private readonly heardPlan = new Map<string, number>();
  /** The writing of this computer's document about its chats, by project: one at a time. */
  private readonly saying = new Map<string, Promise<void>>();
  /** Ends the wait before the next connection. */
  private goOn: () => void = () => undefined;
  /** The computer woke up, and it was not tried again since. */
  private woke = false;
  private readonly pace: Pace;
  private pushing: Promise<void> | null = null;
  private pushAgain = false;
  readonly trust: TrustStore;
  private runner!: CommandRunner;
  private pusher!: EventPusher;
  private client!: HubClient;
  private config!: CloudConfig;
  private keys!: ContentKeys;
  private lead!: Lead;
  private leading = false;
  private others?: Others;
  private reader?: HubReader;
  /** What the chats on the others ask; of which computer it is to be read ("<project> <computer>"). */
  private asks?: Asks;
  private readonly unread = new Set<string>();
  /** How the computers are doing: tells the others of this one, and has what they said. */
  private fleet?: Computers;
  private reading: Promise<void> | null = null;
  private readonly plans?: Plans;
  private readonly offers?: Offers;
  private here: Here = DEFAULT_HERE;
  /** Commands of this computer that another one has not answered yet, by their id. */
  private readonly asking = new Map<string, { to: string; answer: (outcome: CommandOutcome | null) => void }>();
  /** Projects whose other computers' events were read since this one is connected; and those with something new since. */
  private readonly caught = new Set<string>();
  private readonly stale = new Set<string>();
  private taking: Promise<void> | null = null;
  private takeAgain = false;
  /** The other computers trusted here, as of the last look; which of them were on, and when that was asked. */
  private computers = "";
  private readonly on = new Map<string, boolean>();
  private readonly askedOn = new Map<string, number>();
  /** The content key used last per project, for a moment: many events are closed in a row. */
  private warm = new Map<string, { key: ContentKey; until: number }>();
  private leadTimer: NodeJS.Timeout | null = null;
  /** Projects where the hub could not be told of a task that was to begin, until it can be again; those whose tasks waited for the hub at the last look. */
  private readonly untold = new Set<string>();
  private waited = "";
  /** What the policy said of a project last (goesOut). */
  private readonly out = new Map<string, boolean | undefined>();
  /** The projects that go from a backup to a computer that manages first; those that this one is letting go. */
  readonly handover: Handover;
  private readonly leaving = new Set<string>();
  /** What did not reach the hub, until it is tried again; and what was told about each. */
  private readonly held = new Set<string>();
  private readonly said = new Map<string, string>();
  /** The answers the hub does not have yet, by their command. The commands themselves are done. */
  private readonly answers = new Map<string, Answer>();
  /** The one timer for all of it: calls it off. */
  private retrying: (() => void) | null = null;
  private retryIn = RETRY_MS;
  /** The keys trusted here when the hub's list was last looked at. */
  private trusted = "";
  /** The hub's devices as of the last look: who is active, and their encryption keys. "looks" counts them. */
  private devices: HubDevice[] = [];
  /** Whom the screens were told of as managing projects (nameLeads). */
  private leadsNamed = "[]";
  private looks = 0;
  private looked = 0;
  private connected = false;
  private lastError: string | undefined;
  private lastProblem: HubProblem | undefined;
  /** Why the trust list cannot be read, as it was said last. */
  private listBroken?: string;
  /** The projects with one id, as they were last said. */
  private sameSaid = "";
  /** The policy as it was when it was last looked at, and whether it could not be read. */
  private policy?: string;
  private policyBroken = false;
  /** Projects the hub knows (it is told once per start). */
  private told = new Set<string>();
  /** How often the hub said that a project was removed. */
  private removals = 0;
  private readonly outgoing = new Outgoing((hubId) => !this.stopped && this.openHere(hubId));
  /** When each was made on the hub, as it said then. */
  private readonly made = new Map<string, number>();
  /** What was published last per project and document: its revision and a hash of its body. */
  private published = new Map<string, { rev: number; hash: string }>();
  private lastSeq = 0;
  private publishing = false;
  private publishAgain = false;
  /** What is being done about a project's content key: one thing after the other. */
  private keyWork = new Map<string, Promise<unknown>>();
  /** Called with a local project's key when this computer starts or stops managing it. */
  onLead: (key: string) => void = () => undefined;
  /** Called with a local project's key when its tasks waited for the hub and may begin now (tellsFirst). */
  onMayBegin: (key: string) => void = () => undefined;
  /** Called when another computer was switched on or off, events of one are missing or came after all, or the plan has other questions. */
  onComputers: () => void = () => undefined;

  constructor(
    private readonly files: NodeFiles,
    private readonly eventsDir: string,
    private readonly actions: NodeActions,
    private readonly log: (message: string) => void = () => undefined,
    private readonly fetchImpl: Fetch = fetch,
    pace: Partial<Pace> = {},
  ) {
    this.pace = { ...PACE, ...pace };
    this.trust = new TrustStore(files.trust);
    this.handover = new Handover({
      role: (p) => this.roleIn(p),
      holder: (p) => {
        const { here, holder } = this.leadState(p);
        return !here && holder && isComputer(this.trust.get(holder)) ? holder : undefined;
      },
      ready: (p) => this.knowsAll(p),
      seen: (kid) => {
        const { app, since } = this.vitalsOf(kid)?.vitals ?? {};
        return { app, since };
      },
      ask: (to, p) => this.ask(to, p, "project.handover", undefined, HANDOVER_MS),
      look: () => this.leadTick(),
      holds: (p) => this.connected && this.leadState(p).here && this.lead.holds(p),
      quiet: (p) => this.quiet(p),
      give: (p) => this.give(p),
    });
    if (actions.plans) {
      this.plans = new Plans(files.plans, actions.plans, log);
      this.plans.onChange = () => this.onComputers();
    }
    if (actions.shop) {
      this.offers = new Offers(
        files.sent,
        actions.shop,
        {
          ready: (p) => this.connected && !this.stopped && this.caught.has(p) && !this.stale.has(p) && this.leadState(p).here,
          connected: () => this.connected,
          // None while the cloud is off: then a task waits for nobody.
          computers: () => this.others?.computers() ?? [],
          gone: (kid) => this.others !== undefined && this.trust.broken === undefined && !isComputer(this.trust.get(kid)),
          off: (kid) => this.on.get(kid) === false,
          ask: (...a) => this.ask(...a),
          answer: async (to, jti) => {
            const from = this.trust.get(to);
            return from ? this.client.result(jti, from) : null;
          },
        },
        log,
        () => this.onComputers(),
      );
    }
  }

  /** Before it takes the place of an earlier one: the tasks that were sent to other computers are not forgotten in between. */
  async prepare(): Promise<this> {
    await this.offers?.load();
    return this;
  }

  /** Starts when this computer was set up for the hub; false when it was not (nothing runs). */
  async start(): Promise<boolean> {
    // What waits for the person about a plan is there without a hub too.
    await this.plans?.load();
    this.here = await readHere(this.files.here);
    const config = await readConfig(this.files.config);
    if (await moveKeys(this.files, this.log)) await new ContentKeys(this.files.keys, await deviceKey(this.files)).load();
    if (config instanceof Error) {
      await this.leadAlone(config, (await lastRole(this.files.lead)) ?? "first");
      throw new Error(`this computer's settings for the hub (${this.files.config}) cannot be read: ${config.message}. It is not connected until it is set up again, in Settings → Cloud or with aitrack cloud init`);
    }
    if (!config || config.enabled === false) return false;
    await this.trust.load();
    this.config = config;
    const key = await deviceKey(this.files).catch(async (e: Error) => {
      await this.leadAlone(e, config.lead ?? "first");
      throw e;
    });
    this.client = new HubClient(config, key, this.fetchImpl, this.pace.signIn);
    // Refused for its clock it waits longer each time; there is no need to any more.
    this.client.onClockRight = () => this.goOn();
    this.client.outgoing = this.outgoing;
    this.keys = await new ContentKeys(this.files.keys, key).load();
    this.lead = await new Lead(this.client, key.kid, this.files.lead, () => config.lead ?? "first", (p) => this.leadChanged(p), undefined, (p) => this.roleIn(p) === "backup").load();
    this.watchLead();
    const take = this.actions.others && (async (at: string, events: TrackEvent[]): Promise<unknown> => {
      // What only tells how a chat gets on lets nothing begin.
      if (events.some((e) => e.type !== "progress" && e.type !== "note")) for (const p of this.projects().own) if (p.key === at) await this.heardFirst(p.hubId, new Set(events.map((e) => e.origin)));
      return this.actions.others!(at, events);
    });
    const reader = (this.reader = new HubReader(this.client, key, this.trust, this.keys));
    if (take) this.asks = new Asks(reader, () => this.others?.computers() ?? []);
    if (take) this.others = await new Others(this.files.others, `${config.hub} ${config.hubId}`, reader, this.trust, take, this.log).load();
    this.plans?.connect({
      me: key.kid,
      read: async (p, rev) => {
        const r = await reader.plan(p, rev);
        // A task may be new in it that is put off until a time.
        if (r && rev === undefined && r.by !== key.kid && this.heardPlan.get(p) !== r.rev) {
          await this.heardFirst(p, new Set([r.by]));
          this.heardPlan.set(p, r.rev);
        }
        return r;
      },
      seal: async (p, seq, body) => sealContent(key.sign, key.kid, await this.contentKey(p, true), p, "doc:plan", { at: Date.now(), seq, body }),
      put: async (p, base, body) => {
        await this.saidFirst(p);
        try {
          return (await this.client.call<{ rev: number }>("PUT", `v1/projects/${p}/docs/plan`, { base, body })).rev;
        } catch (e) {
          if (e instanceof HubError && e.status === 409) return null;
          throw e;
        }
      },
      computers: () => this.trust.list().filter(isComputer).map((k) => k.kid),
      takenOut: (kid) => this.trust.takenOut(kid),
    });
    this.runner = await new CommandRunner(key, this.trust, () => readPolicy(this.files.policy), this.actions, (p) => this.leadState(p).here, this.client, async (kid) => (await this.registered(kid))?.jwk, this.actions.take && ((p, args, from, still) => this.takeTask(p, args, from, still)), (hubId, kid) => this.managedBy(hubId, kid), (hubId) => this.handover.wanted(hubId)).remember(this.files.seen);
    this.pusher = new EventPusher(this.client, this.files, this.eventsDir, (p, slot, seq, body) => this.seal(p, slot, seq, body));
    // Known before anything starts by itself (tellsFirst).
    for (const p of this.projects().own) await this.goesOut(p.hubId);
    if (this.actions.vitals) {
      this.fleet = new Computers(this.client, key, this.trust, this.actions.vitals, this.log);
      this.fleet.start();
    }
    void this.loop();
    return true;
  }

  /** It cannot ask the hub who manages a project (no key, no settings): the same as with a hub that is down. */
  private async leadAlone(why: Error, role: LeadRole): Promise<void> {
    this.lead = await new Lead({ call: () => Promise.reject(why) }, "", this.files.lead, () => role, (p) => this.leadChanged(p)).load();
    this.watchLead();
  }

  private watchLead(): void {
    this.leadTimer = setInterval(() => void this.leadTick(), RENEW_MS);
    this.leadTimer.unref?.();
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.leadTimer) clearInterval(this.leadTimer);
    this.retrying?.();
    if (this.connected) void this.lead?.leave();
    this.others?.stop();
    this.fleet?.stop();
    this.plans?.stop();
    this.offers?.stop();
    for (const a of [...this.asking.values()]) a.answer(null);
    this.abort?.abort();
    this.goOn();
  }

  /** The computer woke up: its connection may be dead without a word. It connects again at once. */
  wake(): void {
    if (this.stopped) return;
    this.woke = true;
    this.abort?.abort(new DOMException("the computer woke up", "AbortError"));
    this.goOn();
  }

  status(): CloudStatus {
    const { same } = this.projects();
    return {
      hub: this.config.hub,
      name: this.config.name,
      kid: this.client.key.kid,
      connected: this.connected,
      ...(!this.connected && this.lastError && { error: this.lastError, ...(this.lastProblem && { problem: this.lastProblem }) }),
      ...(same.length && { sameId: same.map((p) => p.name) }),
    };
  }

  /**
   * The projects that go to the hub. Not those that share an id there (a copied plan, or ids the hub writes
   * alike): they would write over each other, and a command could not say which one it means.
   */
  private projects(): { own: ReturnType<NodeActions["projects"]>; same: ReturnType<NodeActions["projects"]> } {
    const all = this.actions.projects();
    const count = new Map<string, number>();
    for (const p of all) count.set(p.hubId, (count.get(p.hubId) ?? 0) + 1);
    const same = all.filter((p) => count.get(p.hubId)! > 1);
    const names = same.map((p) => p.name).join(", ");
    if (names !== this.sameSaid && names) this.log(`cloud: these projects have the same id, so none of them goes to the hub: ${names}`);
    this.sameSaid = names;
    return { own: all.filter((p) => count.get(p.hubId) === 1), same };
  }

  /** Whether a project is in the list of this app now. */
  private openHere(hubId: string): boolean {
    return this.actions.projects().some((p) => p.hubId === hubId);
  }

  /** How another computer that is trusted here was doing when it said so last. */
  vitalsOf(kid: string): Told | undefined {
    return this.fleet?.of(kid);
  }

  private busy?: { at: number; vitals: Vitals };

  /** Looks how busy this computer is, when that was not done just now. */
  private async lookHere(): Promise<void> {
    if (this.busy && performance.now() - this.busy.at < BUSY_MS) return;
    const vitals = await this.actions.load?.();
    if (vitals) this.busy = { at: performance.now(), vitals };
  }

  /**
   * The computers that may share a project's tasks: this one first, then those that are not known to be off, each with
   * how it is now. Nothing while there is no other one.
   */
  together(key: string): ComputersOf | undefined {
    const p = this.projects().own.find((x) => x.key === key);
    const kids = this.others?.computers() ?? [];
    if (!p || !this.offers || !kids.length) return undefined;
    const offers = this.offers;
    const now = Date.now();
    const off = (kid: string) => this.on.get(kid) === false;
    return {
      places: [
        { ...(this.busy && { vitals: { cpu: this.busy.vitals.cpu, memory: this.busy.vitals.memory } }), chats: 0 },
        ...(this.connected ? kids.filter((kid) => !off(kid)) : []).map((computer) => {
          const told = this.vitalsOf(computer);
          // Only what it said not long ago is how it is now: the hub can hold it back, or bring an old one.
          const fresh = told && now - told.at < VITALS_OLD_MS;
          return { computer, ...(fresh && { vitals: told.vitals }), chats: 0 };
        }),
      ],
      under: offers.under(p.hubId),
      off,
      may: (w, kid) => offers.may(p.hubId, w, kid),
      look: () => this.lookHere(),
    };
  }

  /** The hub does not pass on how computers are doing: it is older than that. */
  get hubWithoutVitals(): boolean {
    return this.fleet?.hubOld === true;
  }

  /** Its session with the hub, for what else this app asks there (admin.ts). */
  get session(): HubClient {
    return this.client;
  }

  /**
   * The device that manages a project by its local key; a project the hub does not know is this computer's. "untrusted":
   * it is not trusted here, and "name" is only what the hub lists it under. Without a name nobody knows one: its id says
   * nothing to a person. "returns": this computer manages it again by itself, once the other one lets it go or the hub is
   * there. Not when it does not ask for it, or the other one said that it goes on.
   */
  leadOf(key: string): LeadState & { name?: string; untrusted?: true; returns?: true } {
    const p = this.actions.projects().find((x) => x.key === key);
    if (!p) return { here: true };
    const s = this.leadState(p.hubId);
    const returns = !s.here && Boolean(this.config) && this.roleIn(p.hubId) === "first" && !this.handover.keeps(p.hubId);
    if (!s.holder) return { ...s, ...(returns && { returns }) };
    const known = this.trust.get(s.holder);
    if (known) return { ...s, name: known.name, ...(returns && { returns }) };
    const listed = this.devices.find((d) => d.kid === s.holder)?.name;
    return { ...s, untrusted: true, ...(listed && { name: plainName(listed) }) };
  }

  /** The devices that manage projects of this computer and are not trusted here, for the person: only they can end that. */
  strangers(): Stranger[] {
    const out = new Map<string, Stranger>();
    for (const p of this.actions.projects()) {
      const { holder, name, untrusted } = this.leadOf(p.key);
      if (!untrusted || !holder) continue;
      if (!out.has(holder)) out.set(holder, { kid: holder, ...(name && { name }), projects: [] });
      out.get(holder)!.projects.push(p.name);
    }
    return [...out.values()];
  }

  /** The screens name whoever manages a project. That it is another one now, that it is not trusted any more, or that it goes on managing the project, changes nothing in who manages here (onLead), so they are told of it by this. */
  private nameLeads(): void {
    const named = this.actions.projects().map((p) => [p.key, this.leadOf(p.key)] as const).filter(([, l]) => l.holder);
    const now = JSON.stringify(named.map(([key, { name, untrusted, returns }]) => [key, name, untrusted, returns]));
    if (now === this.leadsNamed) return;
    this.leadsNamed = now;
    this.onComputers();
  }

  /**
   * Who manages a project. Not this computer before it knows what the others did: it would send out again what is
   * done there. (With a hub that is down it goes by what it knows, but not when the hub gave it the project and what
   * the others did could not be read any more.)
   */
  private leadState(hubId: string): LeadState {
    const s = this.lead.state(hubId);
    const behind = s.here && (this.connected || this.lead.holds(hubId)) && !this.caught.has(hubId) && Boolean(this.others?.computers().length) && this.projects().own.some((p) => p.hubId === hubId);
    return behind || (s.here && this.leaving.has(hubId)) ? { here: false, waiting: true } : s;
  }

  /**
   * What a task that begins here by itself has to do first. Another computer that takes the project over has to know of
   * it, or it begins the task too: so the hub is told, and asked whether this computer still manages the project ("tell").
   * Where one is known to want the project, the task waits while that cannot be done ("wait"). Where none is known to, one
   * may have opened it a moment ago, which is heard only with the next look at the lease: the hub is told as well when it
   * is there, but no task waits for it. Undefined where nobody else can take it: no other computer is trusted, or nothing
   * of the project goes to the hub; and where another one manages it: nothing begins here by itself then, only what the
   * person asks the manager here for.
   */
  tellsFirst(key: string): "wait" | { tell: () => Promise<void> } | undefined {
    const p = this.projects().own.find((x) => x.key === key);
    // A list that cannot be read may name one.
    if (!p || !(this.trust.broken !== undefined || this.trust.list().some(isComputer)) || this.out.get(p.hubId) === false) return undefined;
    const { hubId } = p;
    const { here, holder } = this.leadState(hubId);
    if (holder) return undefined;
    const wanted = () => this.lead.shared(hubId) || Boolean(this.others?.seen(hubId).length) || this.actions.cowork?.(key) === true;
    if (!wanted()) {
      if (!this.connected || this.stopped || this.held.has(`${hubId}/events`)) return undefined;
      return {
        tell: async () => {
          let timer: NodeJS.Timeout | undefined;
          const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("the hub does not answer")), TOLD_MS)));
          try {
            await Promise.race([this.knownToHub(hubId), late]);
          } catch (e) {
            // As without a connection. Not when it was heard meanwhile that another one wants it, nor when the app closes.
            if (!wanted() && !this.stopped) return;
            if (!this.stopped) this.notTold(hubId);
            throw e;
          } finally {
            clearTimeout(timer);
          }
        },
      };
    }
    if (!this.connected || this.stopped || !here || !this.lead.holds(hubId) || this.held.has(`${hubId}/events`) || this.untold.has(hubId)) return "wait";
    return {
      tell: async () => {
        try {
          await this.knownToHub(hubId);
        } catch (e) {
          this.notTold(hubId);
          throw e;
        }
      },
    };
  }

  private notTold(hubId: string): void {
    this.untold.add(hubId);
    this.lookWhatWaits();
  }

  /** The hub has all that happened here, what the others did is here, and by the hub's word this computer manages the project. */
  private async knownToHub(hubId: string): Promise<void> {
    if (!(await this.hubHas(hubId))) throw new Error("the hub could not be told that the task began here");
    // Another computer may have begun it first.
    if (!(await this.upToDate(hubId))) throw new Error("the hub did not say what the other computers did");
    // One that manages it from now on reads all of that before it gives anything out (leadChanged).
    if (!(await this.lead.isWith(hubId, this.client.key.kid))) throw new Error("another computer manages the project now");
  }

  /** Whether the tasks of a project wait because the hub cannot be reached, for the person. Not for the moment in which this computer connects. */
  waitsForHub(key: string): boolean {
    if (this.tellsFirst(key) !== "wait") return false;
    const { hubId } = this.projects().own.find((x) => x.key === key)!;
    return this.connected ? this.untold.has(hubId) || this.held.has(`${hubId}/events`) : this.lastError !== undefined || !this.client;
  }

  /** Tasks that waited for the hub may begin now, or wait from now on: whoever gives them out, or shows them, is told. */
  private lookWhatWaits(): void {
    const own = this.projects().own;
    const waiting = own.filter((p) => this.tellsFirst(p.key) === "wait");
    const now = JSON.stringify([waiting.map((p) => p.key), waiting.filter((p) => this.waitsForHub(p.key)).map((p) => p.key)]);
    if (now === this.waited) return;
    const before = this.waited ? (JSON.parse(this.waited) as string[][])[0]! : [];
    this.waited = now;
    for (const p of own) if (before.includes(p.key) && !waiting.includes(p)) this.onMayBegin(p.key);
    this.onComputers();
  }

  /** Whether all that the others did and the newest plan are here: this computer could go on with the project where the one that has it stops. */
  private knowsAll(hubId: string): boolean {
    const p = this.projects().own.find((x) => x.hubId === hubId);
    const { holder } = this.leadState(hubId);
    return Boolean(p && holder && this.connected && !this.taking && this.caught.has(hubId) && !this.stale.has(hubId)) && !this.others?.missing(hubId).includes(holder!) && !this.plan(p!.key)?.trouble;
  }

  /**
   * How this computer takes part in managing a project. Set to manage first, it does so where it has something to do: with
   * the manager and automatic dispatch off here (as in a project that was only opened) it gives the project to one that
   * asks, like a backup, and does not ask itself. Else it would keep a project that it got while the other computer slept,
   * and nothing would be reviewed or sent anywhere. A free project it takes as before (lead.ts).
   */
  private roleIn(hubId: string): LeadRole {
    const role = this.config.lead ?? "first";
    if (role !== "first" || !this.actions.idle) return role;
    const here = this.projects().own.filter((p) => p.hubId === hubId);
    return here.length > 0 && here.every((p) => this.actions.idle!(p.key)) ? "backup" : role;
  }

  /** Nothing is under way in a project that only the computer that manages it does. */
  private quiet(hubId: string): boolean {
    return this.projects().own.some((p) => p.hubId === hubId && (this.actions.quiet?.(p.key) ?? true)) && !this.offers?.open(hubId);
  }

  /** From here on nothing starts by itself in a project. It goes only when the hub has all that happened here: whoever has it next goes by that. */
  private async give(hubId: string): Promise<boolean> {
    this.leaving.add(hubId);
    try {
      // The person may have begun something meanwhile.
      if ((await this.hubHas(hubId)) && !this.held.has(`${hubId}/plan`) && this.quiet(hubId) && !this.stopped && (await this.lead.give(hubId))) return true;
    } finally {
      this.leaving.delete(hubId);
    }
    // It stays: what was not begun meanwhile is.
    for (const p of this.projects().own) if (p.hubId === hubId) this.onLead(p.key);
    return false;
  }

  /** Something here may be over: a project that another computer waits for can go. */
  settled(): void {
    if (this.connected && !this.stopped) for (const p of this.projects().own) void this.handover.settle(p.hubId).catch(() => undefined);
  }

  private leadChanged(hubId: string): void {
    // It manages from now on: first it reads what the others did up to this moment. A task that another computer began at
    // the word of the one before is among that (takeTask).
    if ((this.connected ? this.lead.leads(hubId) : this.lead.holds(hubId)) && this.others?.computers().length) {
      this.readAnew(hubId);
      if (this.connected) void this.takeAll();
      // The hub is there again, before the time for the next connection: it is read with that.
      else this.goOn();
    }
    // Whoever manages it publishes it: everything again, over what the other computer wrote last.
    for (const k of [...this.published.keys()]) if (k.startsWith(`${hubId}/`)) this.published.delete(k);
    for (const k of [...this.held]) if (k.startsWith(`${hubId}/`) && !k.endsWith(`/${ASKS}`)) this.held.delete(k);
    for (const p of this.actions.projects()) if (p.hubId === hubId) this.onLead(p.key);
    void this.publishAll();
  }

  /** Where the hub could not be told of a task: whether it can be now. */
  private async tellAgain(): Promise<void> {
    if (!this.connected || this.stopped) return;
    await Promise.all([...this.untold].map((p) => this.knownToHub(p).then(() => this.untold.delete(p), () => undefined)));
    this.lookWhatWaits();
  }

  private async leadTick(): Promise<void> {
    if (this.stopped || this.leading) return;
    this.leading = true;
    try {
      const projects = this.actions.projects().map((p) => p.hubId);
      if (this.connected) for (const p of projects) await this.tell(p).catch(() => undefined);
      await this.lead.tick(projects);
      // `aitrack cloud trust` and `untrust` are another process, and no word of them comes from the hub.
      await this.trust.load();
      const trusted = this.keysTrusted();
      this.nameLeads();
      // None of this is waited for: the lead has to be renewed in time.
      if (this.connected && trusted !== this.trusted) {
        this.trusted = trusted;
        void this.trustChanged();
      }
      for (const p of projects) if (this.others?.due(p)) this.stale.add(p);
      this.here = await readHere(this.files.here);
      void this.takeAll()
        .then(() => this.lookWhoIsOn())
        .then(() => this.offerAll())
        .then(() => (this.connected && !this.stopped ? this.handover.want(this.projects().own.map((p) => p.hubId)) : undefined));
      this.settled();
      void this.tellAgain();
      this.lookWhatWaits();
      // Changed by hand, in its file: what goes out follows it.
      const policy = JSON.stringify(await policyIn(this.files.policy));
      if (this.connected && this.policy !== undefined && policy !== this.policy) void this.pushAll().then(() => this.publishAll());
      this.policy = policy;
    } finally {
      this.leading = false;
    }
  }

  /**
   * The hub learns a project's id, before anything else of it goes there; its name stays with the devices
   * (it is in the board). And this computer learns which keys the hub has of it.
   */
  private async tell(hubId: string): Promise<void> {
    if (this.told.has(hubId)) return;
    const { removals } = this;
    const { project } = await this.client.call<{ project?: { createdAt?: unknown } }>("PUT", `v1/projects/${hubId}`, { name: hubId });
    const made = Number.isSafeInteger(project?.createdAt) ? (project!.createdAt as number) : undefined;
    // Another one than before: what was published in that one is not in this one.
    if (this.made.get(hubId) !== made) for (const place of [...this.published.keys()]) if (place.startsWith(`${hubId}/`)) this.published.delete(place);
    if (made !== undefined) this.made.set(hubId, made);
    await this.checkGiven(hubId);
    // Removed meanwhile, this one or another: it is asked about again the next time.
    if (removals === this.removals) this.told.add(hubId);
  }

  // --- what did not reach the hub ----------------------------------------------------------------

  /** Does one thing at the hub. When it fails it goes again later, and holds nothing else up. */
  private async attempt(what: string, work: () => Promise<unknown>): Promise<void> {
    if (this.stopped || this.held.has(what)) return;
    // Closed since the round began: nothing more goes out for it, and nothing goes again later.
    const closed = () => what.includes("/") && !what.endsWith(`/${WAITING}`) && !this.openHere(what.slice(0, what.indexOf("/")));
    if (closed()) return;
    try {
      await work();
      if (!this.held.has(what)) this.said.delete(what);
    } catch (e) {
      if (closed()) return void this.said.delete(what);
      this.again(what, e as Error);
    }
  }

  /**
   * This did not reach the hub. It goes again by itself, with all else that did not, after a wait that
   * grows; until then changes leave it alone too, so that a hub with too many requests does not get more.
   */
  private again(what: string, e: Error): void {
    if (this.stopped) return;
    this.held.add(what);
    if (this.said.get(what) !== e.message) this.log(`cloud: could not ${[OTHERS, NEW_PLAN, ASKS].some((x) => what.endsWith(`/${x}`)) ? "take" : "send"} ${what}: ${e.message}; it goes again by itself`);
    this.said.set(what, e.message);
    // Not connected: once it is, everything goes again (loop).
    if (this.retrying || !this.connected) return;
    this.retrying = this.pace.later(() => this.retry(), this.retryIn);
    this.retryIn = Math.min(this.retryIn * 2, RETRY_MOST_MS);
  }

  /** What failed goes again; of the rest nothing is sent, as it is there already. */
  private async retry(): Promise<void> {
    this.retrying = null;
    if (!this.connected) return;
    const list = this.held.has(DEVICES);
    const keys = this.projects().own.filter((p) => this.held.has(`${p.hubId}/keys`));
    const asks = this.projects().own.filter((p) => this.held.has(`${p.hubId}/${ASKS}`));
    this.held.clear();
    if (list) await this.attempt(DEVICES, () => this.lookAtDevices());
    // Before all else: somebody waits for them, and not for long.
    await this.answersAgain();
    // The board gives the key too, but another computer may be the one that publishes it.
    for (const p of keys) await this.attempt(`${p.hubId}/keys`, () => this.contentKey(p.hubId)); // The plan's goes with the plan.
    this.heard.clear();
    await this.takeAll();
    await this.takeAsks(asks.map((p) => p.hubId));
    await this.pushAll();
    await this.publishAll();
    if (!this.held.size) this.retryIn = RETRY_MS;
    this.lookWhatWaits();
  }

  // --- closing content ---------------------------------------------------------------------------

  /** The hub's device list, checked against this computer's own trust. */
  private async lookAtDevices(): Promise<void> {
    const look = (this.looks += 1);
    const devices = await this.client.devices();
    // An answer that took longer than the next one's: a device approved in between is not in it.
    if (look < this.looked) return;
    this.looked = look;
    // Not itself: what others say about this computer is for them.
    this.devices = devices.filter((d) => d.kid !== this.client.key.kid);
    this.warm.clear();
    if (await this.trust.sync(this.devices, this.client.key)) this.log("cloud: the devices this computer trusts changed");
    this.trusted = this.keysTrusted();
    this.nameLeads();
  }

  private keysTrusted(): string {
    const { broken } = this.trust;
    if (broken !== this.listBroken && broken !== undefined) this.log(`cloud: the list of trusted devices (${this.files.trust}) cannot be read: ${broken}. Nobody is trusted until a device's code is typed again: aitrack cloud trust <code>`);
    this.listBroken = broken;
    return this.trust.list().map((t) => t.kid).sort().join();
  }

  private inTurn<T>(hubId: string, work: () => Promise<T>): Promise<T> {
    const before = this.keyWork.get(hubId) ?? Promise.resolve();
    const next = before.catch(() => undefined).then(work);
    this.keyWork.set(hubId, next);
    return next;
  }

  /** This computer's key for a project, given to every device it trusts; "plan": the one for the plan, which only the computers among them get. "back": see publish. */
  private contentKey(hubId: string, plan = false, back = false): Promise<ContentKey> {
    const place = plan ? planKey(hubId) : hubId;
    return this.inTurn(hubId, async () => {
      // Once more after each sending: the hub can take its time, and a device may be taken out meanwhile.
      for (;;) {
        await this.trust.load();
        const trusted = this.trust.list().filter((t) => !plan || isComputer(t));
        const { key, missing } = await this.keys.mine(place, new Set(trusted.map((t) => t.kid)));
        const active = new Set(this.devices.filter((d) => d.state === "active").map((d) => d.kid));
        const ready = trusted.filter((t) => t.enc && active.has(t.kid) && missing.includes(t.kid));
        if (!ready.length || this.stopped || this.held.has(`${place}/keys`)) return key;
        const me = this.client.key;
        const to = ready.map((t) => t.kid);
        const grants = await Promise.all(ready.map((t) => grantKey(me.sign, me.kid, hubId, key, { kid: t.kid, enc: t.enc! })));
        // Before they go: a hub that takes them can say it did not, or nothing at all.
        await this.keys.giving(place, key.id, to);
        try {
          await this.client[back ? "takeBack" : "call"]("POST", `v1/projects/${hubId}/keys`, { grants });
          await this.keys.kept(place, key.id, to, false);
        } catch (e) {
          // One of them was revoked meanwhile, or the hub is busy: the content is closed for them all the
          // same, and the key goes again.
          if (!(e instanceof HubError)) throw e;
          this.again(`${place}/keys`, e);
        }
      }
    });
  }

  private async seal(hubId: string, slot: string, seq: number, body: unknown): Promise<Sealed> {
    const me = this.client.key;
    let w = this.warm.get(hubId);
    if (!w || w.until < Date.now()) {
      w = { key: await this.contentKey(hubId), until: Date.now() + 1000 };
      this.warm.set(hubId, w);
    }
    return sealContent(me.sign, me.kid, w.key, hubId, slot, { at: Date.now(), seq, body });
  }

  /** The hub may have lost grants (restored from a backup): what it does not have is given again. Who had the key stays as it is written here. */
  private checkGiven(hubId: string): Promise<void> {
    return this.inTurn(hubId, async () => {
      await this.trust.load();
      const { given } = await this.client.call<{ given?: Array<{ to?: unknown; key?: unknown } | null> }>("GET", `v1/projects/${hubId}/keys?given=1`);
      const { key } = await this.keys.mine(hubId, new Set(this.trust.list().map((t) => t.kid)));
      for (const [place, id] of [[hubId, key.id] as const, ...(await this.keys.own(planKey(hubId))).map((k) => [planKey(hubId), k.id] as const)]) {
        const by = (given ?? []).flatMap((g) => (g?.key === id && typeof g.to === "string" ? [g.to] : []));
        await this.keys.kept(place, id, by, true);
      }
    });
  }

  // --- the other computers -----------------------------------------------------------------------

  /**
   * Takes what the other computers did, in the projects where something may be new; done when all of it is here that
   * the hub has now. Without another computer that is trusted here the hub is not asked.
   */
  private takeAll(): Promise<void> {
    this.takeAgain = true;
    return (this.taking ??= this.takeEach());
  }

  private async takeEach(): Promise<void> {
    await undefined; // Noted as going on first.
    try {
      while (this.takeAgain && this.others) {
        this.takeAgain = false;
        const { others } = this;
        const before = this.lacking();
        const alone = !this.computersNow();
        for (const { key, hubId } of this.projects().own) {
          const first = !this.caught.has(hubId);
          if (!this.connected || this.stopped) return;
          if (!first && !this.stale.has(hubId)) continue;
          this.stale.delete(hubId);
          let read = alone || (await this.goesOut(hubId)) !== true;
          if (!read) {
            await this.attempt(`${hubId}/${OTHERS}`, async () => {
              await this.tell(hubId);
              await others.take(key, hubId);
              if (first) await this.heardFirst(hubId);
              read = true;
            });
          }
          // The plan as it is now, before this computer manages anything by an older one.
          if (read && !alone && this.plans && (await this.goesOut(hubId)) === true) {
            read = false;
            await this.attempt(`${hubId}/${NEW_PLAN}`, async () => {
              await this.plans!.take(key, hubId);
              read = true;
            });
          }
          if (!read) this.stale.add(hubId);
          else if (first) {
            this.caught.add(hubId);
            if (!alone && this.lead.leads(hubId)) this.onLead(key);
          }
        }
        if (this.lacking() !== before) this.onComputers();
        this.lookWhatWaits();
      }
    } finally {
      // In the same moment as the last look at "takeAgain": what comes in after it starts a new one.
      this.taking = null;
    }
  }

  private lacking(): string {
    return JSON.stringify(this.projects().own.map((p) => this.others?.missing(p.hubId)));
  }

  /** All that the others did and said in a project is read again: the hub may not have told of the newest yet. */
  private readAnew(hubId: string): void {
    this.caught.delete(hubId);
    for (const which of this.heard) if (which.startsWith(`${hubId} `)) this.heard.delete(which);
  }

  /** The other computers trusted here. When they are not the same as before, all projects are looked at again. */
  private computersNow(): string {
    const now = (this.others?.computers() ?? []).join();
    if (now !== this.computers) {
      this.caught.clear();
      this.plans?.stale();
      this.takeAgain = true;
    }
    this.computers = now;
    return now;
  }

  /**
   * Whether the other computers that did something in a project here are on: whether the hub has them connected now. It
   * has no list of that, but says it of each command. By the hub's word: for the screen, and for when it is worth asking.
   */
  private async lookWhoIsOn(): Promise<void> {
    if (!this.connected || !this.others) return;
    const before = JSON.stringify([...this.on]);
    // Whoever manages a project looks for all of them: they may take its tasks.
    const at = new Map(this.projects().own.flatMap((p) => (this.leadState(p.hubId).here ? this.others!.computers() : this.others!.seen(p.hubId)).map((kid) => [kid, p.hubId] as const)));
    for (const kid of this.on.keys()) if (!at.has(kid)) this.on.delete(kid);
    for (const [kid, project] of at) {
      const enc = this.trust.get(kid)?.enc;
      // Each at its own times: one that is heard of for the first time does not wait for the others' next look.
      if (!enc || performance.now() - (this.askedOn.get(kid) ?? -Infinity) < LOOK_ON_MS) continue;
      this.askedOn.set(kid, performance.now());
      const on = await this.client.command({ kid, enc }, project, "ping").then((r) => r.delivered === true, (e) => (e instanceof HubError && !mayPass(e) ? false : undefined));
      if (on !== undefined) this.on.set(kid, on);
    }
    if (JSON.stringify([...this.on]) !== before) this.onComputers();
  }

  // --- what the chats on the others ask (asks.ts) -------------------------------------------------

  /** Reads what the chats on the other computers ask in these projects, or on one of them. Done when all of it was read. */
  private takeAsks(projects: string[], computer?: string): Promise<void> {
    for (const p of projects) {
      for (const kid of this.others?.computers() ?? []) {
        const which = `${p} ${kid}`;
        if (computer === kid) this.heard.delete(which);
        if (computer === undefined || computer === kid) this.unread.add(which);
      }
    }
    return (this.reading ??= this.takeEachAsk());
  }

  private async takeEachAsk(): Promise<void> {
    await undefined; // Noted as going on first.
    try {
      let some = false;
      for (const which of this.unread) {
        this.unread.delete(which);
        if (this.heard.has(which)) continue;
        const [hubId, kid] = which.split(" ") as [string, string];
        // With each connection all is read.
        if (!this.connected || this.stopped || !this.projects().own.some((p) => p.hubId === hubId) || (await this.goesOut(hubId)) !== true) continue;
        await this.attempt(`${hubId}/${ASKS}`, async () => {
          await this.tell(hubId);
          some = (await this.takeChats(hubId, kid)) || some;
          // Not when it was named again meanwhile.
          if (!this.unread.has(which)) this.heard.add(which);
        });
      }
      // On the screen here; with that the board goes out too, for the phone, when this computer manages the project.
      if (some && !this.stopped) this.onComputers();
    } finally {
      // In the same moment as the last look at "unread".
      this.reading = null;
    }
  }

  /** Reads one computer's document: what its chats ask and watch, and what was said about the tasks and what the manager keeps, which count here from now on. */
  private async takeChats(hubId: string, kid: string): Promise<boolean> {
    const some = await this.asks!.take(hubId, kid);
    const { marks, kept } = this.asks!.of(hubId).get(kid) ?? {};
    for (const p of this.projects().own) {
      if (p.hubId !== hubId) continue;
      if (marks) await this.actions.marks?.(p.key, cleanMarks(marks));
      if (kept) await this.actions.kept?.(p.key, cleanKept(kept));
    }
    return some;
  }

  /**
   * What was said about the tasks, before something is taken in that may let one begin here. Whoever wrote that ("by")
   * told the hub of this first, with all it had heard itself, so what is read now has it. Without "by": of all of them.
   */
  private async heardFirst(hubId: string, by?: ReadonlySet<string | undefined>): Promise<void> {
    let some = false;
    for (const kid of (this.asks && this.others?.computers()) ?? []) {
      const which = `${hubId} ${kid}`;
      // What somebody wrote may be here before the hub's word that their document changed.
      if (by ? !by.has(kid) : this.heard.has(which)) continue;
      // Named while it is read: it stays to be read again.
      this.unread.delete(which);
      this.heard.delete(which);
      try {
        some = (await this.takeChats(hubId, kid)) || some;
      } catch (e) {
        this.unread.add(which);
        throw e;
      }
      if (!this.unread.has(which)) this.heard.add(which);
    }
    if (some && !this.stopped) this.onComputers();
  }

  /** What the chats on the other computers ask in a project. */
  theirChats(key: string): ReadonlyMap<string, ChatsDoc> {
    const p = this.actions.projects().find((x) => x.key === key);
    return (p && this.asks?.of(p.hubId)) ?? new Map<string, ChatsDoc>();
  }

  /**
   * The person, or the manager while this computer manages the project, answers a chat on another computer from here. It is
   * asked first whether it is there, so that nothing is sent that nobody hears. It looks itself whether the question is
   * open and what the answer may do.
   */
  async answerThere(key: string, to: string, args: TaskCommandArgs<"task.answer">, by: "person" | "manager" = "person"): Promise<Answered> {
    const p = this.projects().own.find((x) => x.key === key);
    if (!p || !this.others?.computers().includes(to) || (by === "manager" && !this.leadState(p.hubId).here)) return "refused";
    if (!this.connected) return "hub";
    const pong = await soon(this.ask(to, p.hubId, "ping", undefined, PONG_MS).catch(() => null), PONG_MS);
    if (!pong) return "off";
    if (!pong.ok) return "refused";
    const got = await soon(this.ask(to, p.hubId, by === "manager" ? "task.decide" : "task.answer", { ...args }, ANSWER_MS).catch(() => "unsent" as const), ANSWERED_MS);
    if (got === "unsent") return "hub";
    if (!got) return "unknown";
    if (got.ok) return "sent";
    const { code } = got;
    // To the manager "elsewhere" says that it does not manage the project any more.
    return code === "gone" || (code === "elsewhere" && by === "person") ? "gone" : code === "busy" || code === "strong" ? code : code === "refused" || code === "invalid" || code === "elsewhere" ? "refused" : "failed";
  }

  // --- tasks for another computer (offers.ts) ----------------------------------------------------

  /** Sends a command to another computer; done when that one has answered (its signature is checked), or no longer can. */
  private async ask(to: string, project: string, action: CommandAction, args: Record<string, unknown> | undefined, life: number, before?: (jti: string, until: number) => Promise<void>): Promise<CommandOutcome | null> {
    const enc = this.trust.get(to)?.enc;
    if (!enc) throw new Error("that computer is not trusted here any more");
    let out = false;
    let id = "";
    const answer = new Promise<CommandOutcome | null>((done) => {
      this.client
        .command({ kid: to, enc }, project, action, args, life, async (jti, exp) => {
          await before?.(jti, takenUntil(exp));
          if (this.stopped) throw new Error("the app is closing");
          id = jti;
          // Before it goes: the answer may be here sooner than the hub's word that it took the command.
          const late = setTimeout(() => done(null), takenUntil(exp) - Date.now());
          late.unref?.();
          this.asking.set(jti, { to, answer: (o) => (clearTimeout(late), done(o)) });
          out = true;
        })
        // Whatever the hub says once it was sent: only the other computer knows whether it got it.
        .catch((e: Error) => (out ? undefined : done(Promise.reject(e))));
    });
    return answer.finally(() => this.asking.delete(id));
  }

  /** An answer to one of this computer's commands: from the hub's stream, or asked for after a new connection. */
  private async answered(jti: string, record?: unknown): Promise<void> {
    const a = this.asking.get(jti);
    const from = a && this.trust.get(a.to);
    if (!from) return;
    const outcome = await (record === undefined ? this.client.result(jti, from) : this.client.openResult(jti, from, record)).catch(() => null);
    if (outcome) a.answer(outcome);
  }

  /** Looks what of the projects managed here another computer can begin. */
  private async offerAll(): Promise<void> {
    if (this.offers && !this.stopped) await Promise.all(this.projects().own.map((p) => this.lookToOffer(p)));
  }

  /** How busy a computer is may have changed: tasks that waited for that may go now. */
  private shareAgain(): void {
    for (const p of this.projects().own) if (this.actions.together?.(p.key) && this.leadState(p.hubId).here) this.onMayBegin(p.key);
  }

  /** Tasks may have become ready, or chats free, in a project. */
  offer(key: string): void {
    const p = this.projects().own.find((x) => x.key === key);
    if (p && this.offers && this.connected && this.others?.computers().length) void this.lookToOffer(p);
  }

  /** While the computers work together, whom a task is for depends on how busy this one is now too. */
  private async lookToOffer({ key, hubId }: { key: string; hubId: string }): Promise<void> {
    if (this.actions.together?.(key)) await this.lookHere();
    await this.offers!.look(key, hubId);
  }

  /** The person sends a task to a chat on another computer. Who took it, and why the others did not. */
  async sendAway(key: string, task: string, chat?: string): Promise<{ to?: string; waits: AwayWait[] }> {
    const p = this.projects().own.find((x) => x.key === key);
    if (!p || !this.offers || !this.others?.computers().length) throw new HttpError(409, "This project is not shared with another computer.");
    if (!this.connected || !this.caught.has(p.hubId)) throw new HttpError(409, "This computer is not connected to your others.");
    return this.offers.send(key, p.hubId, task, chat);
  }

  /**
   * Asks the person's other computers whether they are ready to work together on a project. Each answers for itself and
   * signs it; what is not in the form it has to have counts as no answer that this computer understands.
   */
  async readyThere(key: string, repos: string[]): Promise<{ others: ReadyThere[]; offline?: true }> {
    const p = this.projects().own.find((x) => x.key === key);
    const kids = this.others?.computers() ?? [];
    const offline = !p || !this.connected;
    const others = await Promise.all(
      kids.map(async (id): Promise<ReadyThere> => {
        const there = { id, name: this.trust.get(id)?.name ?? "" };
        if (offline || this.on.get(id) === false) return { ...there, state: "off" };
        // One that has just gone off is not known to be: it does not hold up the others' answers for long.
        if (!(await soon(this.ask(id, p.hubId, "ping", undefined, PONG_MS).catch(() => null), PONG_MS))) return { ...there, state: "off" };
        const got = await soon(this.ask(id, p.hubId, "cowork.check", { ...(repos.length && { repos }) }, READY_MS).catch(() => null), READY_MS + 5_000);
        if (!got) return { ...there, state: "silent" };
        if (!got.ok) return { ...there, state: got.code === "invalid" ? "old" : got.code === "refused" ? "refused" : got.code === "elsewhere" ? "notOpen" : "failed" };
        const ready = readReady(got.detail);
        return ready ? { ...there, state: "ready", ready } : { ...there, state: "old" };
      }),
    );
    return { others, ...(offline && { offline: true as const }) };
  }

  /** A project's id on the hub: of one that is open here by its key, id or name, of any other one only by that id itself. */
  private hubIdOf(project: string | undefined): string {
    const { own } = this.projects();
    if (project === undefined) {
      if (own[0]) return own[0].hubId;
      throw new HttpError(409, "No project of this computer is on the hub.");
    }
    const byId = own.find((p) => p.key === project || p.hubId === project);
    const byName = own.filter((p) => p.name === project);
    const one = byId ?? (byName.length === 1 ? byName[0] : undefined);
    if (one) return one.hubId;
    if (PROJECT_ID.test(project)) return project;
    // The id in a plan may have other letters than the hub takes.
    const same = own.find((p) => p.hubId === hubProjectId(project));
    if (same && !byName.length) return same.hubId;
    throw new HttpError(404, `"${clip(project, 80)}" is not a project's id on the hub.`);
  }

  /**
   * A chat here asks another computer how its app is set up, or for something a chat may do there. That computer decides
   * by its own rules and signs what it says. "project": as the chat calls it; without one the command names a project of
   * this computer, as every command has to name one. What did not come about is said in words, for the chat.
   */
  async askApp(computer: string, project: string | undefined, action: "app.look" | "app.do", args: AppLook | AppDo): Promise<Record<string, unknown>> {
    const kids = this.others?.computers() ?? [];
    const named = kids.map((id) => ({ id, name: this.trust.get(id)?.name ?? "" }));
    const alike = named.filter((c) => c.name.toLowerCase() === computer.toLowerCase());
    if (alike.length !== 1) throw new HttpError(alike.length ? 409 : 404, `${alike.length ? "Several of your computers are" : "None of your other computers is"} called "${clip(computer, 80)}". There are: ${named.map((c) => c.name).join(", ") || "none that this one works with"}.`);
    const { id, name } = alike[0]!;
    const about = this.hubIdOf(project);
    if (!this.connected) throw new HttpError(409, "This computer is not connected to the hub now.");
    const off = new HttpError(409, `"${name}" is off or not connected to the hub: it was not asked.`);
    if (this.on.get(id) === false) throw off;
    // Whatever it says to this, it is there.
    if (!(await soon(this.ask(id, about, "ping", undefined, PONG_MS).catch(() => null), PONG_MS))) throw off;
    let got: CommandOutcome | null;
    try {
      got = await this.ask(id, about, action, { ...args }, ANSWER_MS);
    } catch (e) {
      throw new HttpError(409, `It was not sent to "${name}": ${(e as Error).message}`);
    }
    if (!got) throw new HttpError(504, `"${name}" did not answer in time.${action === "app.do" ? " It is not known whether it was done: look at that computer before you ask again." : ""}`);
    if (!got.ok) {
      const app = this.vitalsOf(id)?.vitals.app;
      if (got.code === "invalid") throw new HttpError(409, `The app on "${name}"${app ? ` (version ${clip(app, 40)})` : ""} does not know this yet: it has to be updated there.`);
      throw new HttpError(409, `"${name}" did not do it: ${clip(got.detail, 1000)}`);
    }
    const answer = readAppAnswer(got.detail);
    const said = answer && "ref" in answer ? await this.client.takeFile(about, answer.ref).then(readAppFile, () => null) : answer?.said;
    if (!said) throw new HttpError(502, `The answer of "${name}" could not be read.${action === "app.do" ? " It was done there." : ""}`);
    // The name it has here, whatever it calls itself.
    return { ...said, onComputer: name };
  }

  /** The computer a task was sent to that has not answered yet, by its name; "" when it is not trusted here any more. */
  sentTo(key: string, task: string): string | undefined {
    if (!this.offers?.any) return undefined;
    const p = this.actions.projects().find((x) => x.key === key);
    const kid = p && this.offers?.to(p.hubId, task);
    return kid && (this.trust.get(kid)?.name ?? "");
  }

  /** Why ready tasks of a project wait for another computer. */
  away(key: string): Record<string, AwayWait[]> {
    const p = this.actions.projects().find((x) => x.key === key);
    return (p && this.offers?.waits(key, p.hubId)) ?? {};
  }

  /** The person lets a task go that was sent to another computer. */
  async takeBack(key: string, task: string): Promise<void> {
    const p = this.actions.projects().find((x) => x.key === key);
    if (p) await this.offers?.takeBack(key, p.hubId, task);
  }

  /** Whether the person can send a task of this project to another computer from here. */
  canSend(key: string): boolean {
    const p = this.projects().own.find((x) => x.key === key);
    return Boolean(p && this.connected && this.others?.computers().length && this.leadState(p.hubId).here);
  }

  /** Whether tasks that need the person's sign-ins are for the chats here: it is the main computer, or the only one. */
  mainHere(): boolean {
    return this.here.main || !this.trust.list().some(isComputer);
  }

  /** The person changed what this computer is among the others: tasks that waited for that may go now. */
  async hereChanged(): Promise<void> {
    this.here = await readHere(this.files.here);
    for (const p of this.projects().own) this.onLead(p.key);
  }

  /**
   * Another computer gives a chat here a task. Only the one that manages the project may, and only when this computer
   * has the newest events and the newest plan: by those it decides.
   */
  private async takeTask({ key, hubId }: { key: string; hubId: string }, args: TakeArgs, from: string, still: () => void): Promise<string> {
    const lead = this.leadState(hubId);
    if (lead.here || lead.holder !== from) throw new Refusal("elsewhere", "you do not manage this project now");
    this.plans?.stale(hubId);
    if (!(await this.upToDate(hubId)) || this.plan(key)?.trouble) throw new NotTakenError("apart");
    this.here = await readHere(this.files.here);
    if (this.actions.together?.(key)) await this.lookHere();
    still();
    return this.actions.take!(key, args, this.here, async () => {
      if (!(await this.hubHas(hubId))) throw new Error("the hub could not be told that the task began here");
      // It has a place among all events now. If another computer began it first, that is known too.
      if (!(await this.upToDate(hubId))) throw new Error("the hub did not say what the other computers did");
      // One that manages it from now on reads that event before it gives anything out (leadChanged). One that did so already may not have.
      if (!(await this.lead.isWith(hubId, from))) throw new Error("another computer manages the project now");
    });
  }

  /** Whether another computer manages a project, by what is known here and by what the hub says at this moment. */
  private async managedBy(hubId: string, kid: string): Promise<boolean> {
    const lead = this.leadState(hubId);
    return !lead.here && lead.holder === kid && (await this.lead.isWith(hubId, kid));
  }

  /** Takes what is new of the other computers now. Whether all of it is here. */
  private async upToDate(hubId: string): Promise<boolean> {
    this.stale.add(hubId);
    await this.takeAll();
    return this.connected && this.caught.has(hubId) && ![OTHERS, NEW_PLAN].some((what) => this.held.has(`${hubId}/${what}`));
  }

  /** Whether the hub has everything that is written down of a project now, after sending what it lacks. */
  private async hubHas(hubId: string): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<false>((done) => (timer = setTimeout(() => done(false), TOLD_MS)));
    const sent = this.pushAll().then(async () => {
      if (!this.connected || this.held.has(`${hubId}/${EVENTS_OUT}`) || (await this.goesOut(hubId)) !== true) return false;
      return this.saidFirst(hubId).then(() => true, () => false);
    });
    return Promise.race([sent, late]).finally(() => clearTimeout(timer));
  }

  /** What is known of another computer: its name when it is trusted here, whether it is on, whether events of it are missing in a project. */
  computer(key: string, kid: string): { name?: string; on?: boolean; missing?: true } {
    const p = this.actions.projects().find((x) => x.key === key);
    const name = this.trust.get(kid)?.name;
    const on = this.connected ? this.on.get(kid) : undefined;
    return { ...(name !== undefined && { name }), ...(on !== undefined && { on }), ...(p && this.others?.missing(p.hubId).includes(kid) && { missing: true as const }) };
  }

  /** The other computers of which events are missing here. */
  missing(key: string): string[] {
    const p = this.actions.projects().find((x) => x.key === key);
    return (p && this.others?.missing(p.hubId)) ?? [];
  }

  // --- the plan, for the person ------------------------------------------------------------------

  /** How many changes to a project's plan wait for the person, and why the plans of the computers are apart. */
  plan(key: string): { questions: number; trouble?: PlanTrouble & { name?: string } } | undefined {
    const p = this.actions.projects().find((x) => x.key === key);
    const s = p && this.plans?.state(key, p.hubId);
    const name = s?.trouble?.by && this.trust.get(s.trouble.by)?.name;
    return s && { ...s, ...(s.trouble && { trouble: { ...s.trouble, ...(name && { name }) } }) };
  }

  private planOf(key: string): { plans: Plans; hubId: string } {
    const p = this.actions.projects().find((x) => x.key === key);
    if (!p || !this.plans) throw new Error("This project's plan is not shared.");
    return { plans: this.plans, hubId: p.hubId };
  }

  async planQuestions(key: string): Promise<Array<PlanQuestion & { name?: string }>> {
    const { plans, hubId } = this.planOf(key);
    return (await plans.questions(key, hubId)).map((q) => ({ ...q, name: this.trust.get(q.by)?.name }));
  }

  /** The person's decision; what comes of it goes out as every change does. */
  async planDecide(key: string, id: string, take: PlanChoice): Promise<void> {
    const { plans, hubId } = this.planOf(key);
    await plans.decide(key, hubId, id, take);
  }

  /** The two plans are of one project, the person says. */
  async planJoin(key: string): Promise<void> {
    const { plans, hubId } = this.planOf(key);
    await plans.join(key, hubId);
    await this.pushAll();
  }

  /** For opening a project that is on the hub and not here (open-project.ts); undefined while there is no connection. */
  elsewhere(): Elsewhere | undefined {
    const { reader } = this;
    if (!reader || !this.connected) return undefined;
    return {
      me: this.client.key.kid,
      list: async () => ((await this.client.call<{ projects?: Array<{ id?: unknown }> }>("GET", "v1/projects")).projects ?? []).map((p) => p?.id),
      here: async () => [...this.actions.projects().map((p) => p.hubId), ...((await this.plans?.here()) ?? [])],
      goesOut: (p) => this.goesOut(p),
      read: (p) => reader.plan(p),
      trusted: (kid) => this.trust.get(kid),
      anew: async (p, file, from) => {
        // It does not manage it by what it knew then.
        this.readAnew(p);
        await this.plans?.anew(p, projectKey(file), from);
      },
      over: (p) => this.outgoing.over(p),
      opened: async () => {
        await this.leadTick();
        await this.takeAll();
        await this.pushAll();
      },
    };
  }

  // --- sending -----------------------------------------------------------------------------------

  /** A project's events changed: send what is new (one push at a time; a change meanwhile pushes again). Done when all of it was tried. */
  pushAll(): Promise<void> {
    if (!this.client) return Promise.resolve();
    this.pushAgain = true;
    return (this.pushing ??= this.pushEach());
  }

  private async pushEach(): Promise<void> {
    await undefined; // Noted as going on first.
    try {
      while (this.pushAgain && !this.stopped) {
        this.pushAgain = false;
        for (const p of this.projects().own) {
          if ((await this.goesOut(p.hubId)) !== true) continue;
          const of = this.others?.computers() ?? [];
          // What was said about the tasks first: another computer would begin one that was put off, or let go for that.
          if (of.length) await this.attempt(`${p.hubId}/${CHATS_OUT}`, () => this.sayChats(p.key, p.hubId));
          await this.attempt(`${p.hubId}/${EVENTS_OUT}`, async () => {
            await this.tell(p.hubId);
            // Another computer gets the key with the first look, not with the next event: it knows by then what it lacks.
            await this.pusher.push(p.key, p.hubId, of.length ? { of, key: (await this.contentKey(p.hubId)).id } : undefined, this.made.get(p.hubId), () => this.saidFirst(p.hubId));
          });
          // The plan only when there is another computer that has it too.
          if (!of.length || !this.plans) continue;
          await this.attempt(`${p.hubId}/plan`, async () => {
            await this.tell(p.hubId);
            await this.contentKey(p.hubId, true);
            await this.plans!.sync(p.key, p.hubId);
          });
        }
      }
    } finally {
      // In the same moment as the last look at "pushAgain".
      this.pushing = null;
    }
  }

  /** Publishes the board and the manager's state of the projects this computer manages, when they changed. */
  async publishAll(): Promise<void> {
    if (!this.client || this.stopped) return;
    if (this.publishing) {
      this.publishAgain = true;
      return;
    }
    this.publishing = true;
    try {
      do {
        this.publishAgain = false;
        for (const p of this.projects().own) {
          const out = await this.goesOut(p.hubId);
          if (out === undefined) continue;
          // Each computer says what its own chats ask, when there is another one to read it.
          if (this.others?.computers().length) await this.attempt(`${p.hubId}/${CHATS_OUT}`, () => this.sayChats(p.key, p.hubId));
          if (!this.leadState(p.hubId).here) continue;
          await this.attempt(`${p.hubId}/board`, async () => {
            await this.tell(p.hubId);
            await this.publish(p.hubId, "board", out ? this.actions.board(p.key, await this.allowed(p.hubId)) : emptyBoard(p.hubId), !out);
          });
          await this.attempt(`${p.hubId}/manager`, async () => {
            await this.tell(p.hubId);
            await this.publish(p.hubId, "manager", out ? this.actions.manager(p.key) : EMPTY_MANAGER, !out);
          });
          if (!this.actions.info) continue;
          // While nothing was collected here, what another computer published before stays.
          await this.attempt(`${p.hubId}/info`, async () => {
            await this.tell(p.hubId);
            await this.publish(p.hubId, "info", out ? await this.actions.info!(p.key) : EMPTY_INFO, !out);
          });
        }
        await this.publishRequests();
      } while (this.publishAgain && !this.stopped);
    } finally {
      this.publishing = false;
    }
  }

  /**
   * What the chats here ask and watch, and what was said about the tasks, for the person's other computers. One after the
   * other, each made when its turn comes: an older one never takes the place of a newer one.
   */
  private sayChats(key: string, hubId: string): Promise<void> {
    const next = (this.saying.get(hubId) ?? Promise.resolve()).then(async () => {
      const out = await this.goesOut(hubId);
      if (!this.actions.chats || out === undefined || this.stopped) return;
      await this.tell(hubId);
      const doc = out ? this.actions.chats(key, await this.allowed(hubId)) : EMPTY_CHATS;
      if (doc) await this.publish(hubId, chatsName(this.client.key.kid), filled(doc), !out, true);
    });
    this.saying.set(hubId, next.catch(() => undefined));
    return next;
  }

  /** The same before something goes out that may let a task begin on another computer. What the hub will never take does not hold that up. */
  private async saidFirst(hubId: string): Promise<void> {
    if (!this.others?.computers().length) return;
    for (const p of this.projects().own) {
      if (p.hubId !== hubId) continue;
      await this.sayChats(p.key, hubId).catch((e: unknown) => {
        if (mayPass(e)) throw e;
      });
    }
  }

  /** Something was said about a task here: the others hear of it at once, not with the next change of the chats. */
  saidHere(key: string): void {
    const p = this.connected && !this.stopped && this.others?.computers().length ? this.projects().own.find((x) => x.key === key) : undefined;
    if (p) void this.attempt(`${p.hubId}/${CHATS_OUT}`, () => this.sayChats(key, p.hubId));
  }

  /** The projects where the hub has requests of this computer: written down, as one may leave this app before they are taken back. */
  private asked: Set<string> | undefined;

  /**
   * What the chats prepared here, for the phones: also when another computer manages the project. An empty one takes the
   * place of what was decided, and that is the one thing this computer writes about a project that is not open here any more.
   */
  private async publishRequests(): Promise<void> {
    const { requests } = this.actions;
    const policy = requests && (await policyIn(this.files.policy));
    if (!requests || !policy) return;
    const list = await readJson<unknown>(this.files.requests, []);
    const asked = (this.asked ??= new Set(Array.isArray(list) ? list.filter((p): p is string => typeof p === "string" && PROJECT_ID.test(p)) : []));
    const keep = () => writeSecretJson(this.files.requests, [...asked]);
    const told = (project: string) => covers(policy, project);
    const own = this.projects().own.map((p) => p.hubId);
    const docs = requests.docs(own.filter(told), policy.allow, told);
    const name = requestsName(this.client.key.kid);
    for (const project of new Set([...docs.keys(), ...asked])) {
      const here = this.openHere(project);
      // Two here have this id: neither goes to the hub.
      if (here && !own.includes(project)) continue;
      await this.attempt(`${project}/${WAITING}`, async () => {
        const doc = docs.get(project);
        if (here) await this.tell(project);
        // Before it goes: it has to be taken back, whatever happens to this app then.
        if (doc && !asked.has(project)) {
          asked.add(project);
          await keep();
        }
        try {
          await this.publish(project, name, filled(doc ?? EMPTY_REQUESTS), !doc, false, !here);
        } catch (e) {
          // Gone from the hub, and this went with it.
          if (here || !(e instanceof HubError) || e.status !== 404) throw e;
        }
        if (!doc) {
          asked.delete(project);
          await keep();
        }
      });
    }
  }

  /**
   * Whether the devices are told about a project: not when the policy names others. Undefined when the policy cannot
   * be read: it may have named others, so nothing goes out, and what is on the hub stays as it is.
   */
  private async goesOut(project: string): Promise<boolean | undefined> {
    const policy = await policyIn(this.files.policy);
    if (!policy && !this.policyBroken) this.log(`cloud: ${this.files.policy} cannot be read as a policy: no command is taken and nothing is published until it is repaired`);
    this.policyBroken = !policy;
    const out = policy ? covers(policy, project) : undefined;
    this.out.set(project, out);
    return out;
  }

  /** The commands this computer's policy lets through for a project. */
  private async allowed(project: string): Promise<readonly CommandAction[]> {
    const policy = await readPolicy(this.files.policy);
    return covers(policy, project) ? policy.allow : [];
  }

  /**
   * "over": only in the place of one that is there. "computers": closed with the key that only computers get, the one of the plan.
   * "back": something of this computer is taken back in a project that is not open here any more.
   */
  private async publish(project: string, name: string, body: unknown, over = false, computers = false, back = false): Promise<void> {
    if (body === undefined || body === null) return;
    // A new key counts as a change: what is there was closed for a device that is not trusted any more.
    const key = await this.contentKey(project, computers, back);
    const { id } = key;
    if (!computers && this.warm.get(project)?.key.id !== id) this.warm.delete(project);
    const hash = createHash("sha256").update(id).update(JSON.stringify(body)).digest("hex");
    const place = `${project}/${name}`;
    let last = this.published.get(place);
    if (last?.hash === hash) return;
    if (!last) {
      const cur = await this.client.call<{ rev?: number }>("GET", `v1/projects/${project}/docs/${name}`);
      last = { rev: cur.rev ?? 0, hash: "" };
    }
    if (over && !last.rev) return void this.published.set(place, { rev: 0, hash });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      // Grows over restarts too, so a reader can tell an older one put back in its place.
      this.lastSeq = Math.max(this.lastSeq + 1, Date.now());
      const { key: me } = this.client;
      const sealed = computers || back ? await sealContent(me.sign, me.kid, key, project, `doc:${name}`, { at: Date.now(), seq: this.lastSeq, body }) : await this.seal(project, `doc:${name}`, this.lastSeq, body);
      try {
        const r = await this.client[back ? "takeBack" : "call"]<{ rev: number }>("PUT", `v1/projects/${project}/docs/${name}`, { base: last.rev, body: sealed });
        this.published.set(place, { rev: r.rev, hash });
        return;
      } catch (e) {
        if (!(e instanceof HubError) || e.status !== 409 || attempt > 0) throw e;
        // Another revision came first (another computer, or a restart): write on top of it.
        const cur = await this.client.call<{ rev?: number }>("GET", `v1/projects/${project}/docs/${name}`);
        last = { rev: cur.rev ?? 0, hash: "" };
      }
    }
  }

  // --- the connection ----------------------------------------------------------------------------

  private async loop(): Promise<void> {
    let wait = 1000;
    while (!this.stopped) {
      const abort = (this.abort = new AbortController());
      // Counted only while the hub is waited for: what an event takes long for here is not the hub's silence.
      const within = async <T>(ms: number, why: string, work: Promise<T>): Promise<T> => {
        const off = this.pace.alarm(() => abort.abort(new DOMException(why, "TimeoutError")), ms);
        return work.finally(off);
      };
      try {
        // The stream first, the list after it: a device taken out while this computer connects is in one
        // of them. The other way round it was in neither, and trusted here until the next connection.
        const body = await within(OPEN_MS, "the hub did not answer", this.client.stream("", abort.signal));
        await this.lookAtDevices();
        // What the others did meanwhile comes before this computer manages anything.
        this.caught.clear();
        for (const p of this.projects().own) this.stale.add(p.hubId);
        this.others?.connected();
        this.plans?.stale();
        this.askedOn.clear();
        this.connected = true;
        // Approved: were it taken out later, its registration would not be what ran out.
        void rm(this.files.wait, { force: true }).catch(() => undefined);
        this.handover.connected();
        this.lastError = this.lastProblem = undefined;
        this.held.clear();
        this.retryIn = RETRY_MS;
        await this.answersAgain();
        for (const jti of this.asking.keys()) void this.answered(jti);
        this.heard.clear();
        await this.takeAll();
        await this.leadTick();
        void this.fleet?.connected();
        // Not waited for: the commands that came meanwhile are read after this.
        void this.takeAsks(this.projects().own.map((p) => p.hubId));
        await this.pushAll();
        // The hub has all that happened meanwhile: what waited for it may begin.
        this.untold.clear();
        this.lookWhatWaits();
        await this.publishAll();
        wait = 1000;
        const read = () => within(SILENT_MS, `nothing came from the hub for ${SILENT_MS / 1000} s`, body.read());
        for await (const e of readEvents({ read })) {
          if (this.stopped) break;
          // A command only until it was checked: what it does may take a minute, and the next one may be the one that stops it.
          const work = await this.hear(e.name, e.data);
          work?.done.catch((why: Error) => this.log(`cloud: a command failed: ${why.message}`));
        }
        this.lastError = "the connection ended";
        this.lastProblem = "unreachable";
      } catch (e) {
        this.lastError = (e as Error).message;
        this.lastProblem = hubProblem(e);
        if (!this.stopped && !this.woke) this.log(`cloud: ${(e as Error).message}; trying again in ${Math.round(wait / 1000)} s`);
      }
      this.connected = false;
      this.fleet?.disconnected();
      this.lookWhatWaits();
      // Also when something after it failed: the hub does not go on sending to nobody.
      abort.abort();
      // The hub may have been set up anew: it is told the projects again.
      this.told.clear();
      if (this.stopped) break;
      if (!this.woke) {
        await new Promise<void>((done) => {
          const off = this.pace.alarm(done, wait);
          this.goOn = () => (off(), done());
        });
      }
      // Just woken up it goes on soon if this fails: its network may not be there yet.
      wait = this.woke ? 1000 : Math.min(wait * 2, 60_000);
      this.woke = false;
    }
  }

  /** One event of the stream, and all that comes of it. */
  async handle(name: string, data: string): Promise<void> {
    await (await this.hear(name, data))?.done;
  }

  /** One event of the stream. What a command does goes on by itself ("done"); everything else is over once this returns. */
  private async hear(name: string, data: string): Promise<{ done: Promise<void> } | undefined> {
    let value: Record<string, unknown>;
    try {
      value = JSON.parse(data) as Record<string, unknown>;
    } catch {
      return;
    }
    if (name === "device") {
      // Approved or revoked: checked with the whole list, which has the new device's encryption key too.
      // The hub says it only once: without the list it is asked for again until it is there.
      await this.trustChanged();
      return;
    }
    if (name === "event" || name === "key") {
      // Something new of another computer, or the key for what it closed. Not waited for: commands go on.
      const from = String(name === "event" ? value.origin : value.from);
      if (!this.others?.computers().includes(from)) return;
      if (name === "event" && this.on.get(from) === false) {
        this.on.set(from, true);
        this.onComputers();
      }
      this.stale.add(String(value.project));
      this.offers?.news(from);
      if (name === "key") this.plans?.stale(String(value.project));
      void this.takeAll()
        .then(() => (name === "key" ? this.pushAll() : undefined))
        .then(() => (name === "key" ? this.takeAsks([String(value.project)], from) : undefined))
        .then(() => this.lookWhoIsOn())
        .then(() => this.offerAll());
      return;
    }
    if (name === "status") {
      void this.fleet?.take(value.record).then((news) => {
        // Whatever else the hub sent in its place says nothing.
        if (!news) return;
        const from = (value.record as { kid: string }).kid;
        const at = this.vitalsOf(from)?.at ?? 0;
        // It said so just now, so it is there: not only from the next look on, up to a minute later.
        if (Date.now() - at < LOOK_ON_MS && this.on.get(from) !== true) {
          this.on.set(from, true);
          this.onComputers();
        }
        // One that had too much to do may take tasks again.
        this.shareAgain();
      });
      return;
    }
    if (name === "doc" && String(value.name).startsWith(CHATS)) {
      void this.takeAsks([String(value.project)], String(value.by));
      return;
    }
    if (name === "doc") {
      if (value.name !== "plan" || value.by === this.client.key.kid || !this.others?.computers().length) return;
      this.plans?.stale(String(value.project));
      this.stale.add(String(value.project));
      // What changed here goes on top of it.
      void this.takeAll().then(() => this.pushAll());
      return;
    }
    if (name === "lease" && value.name === "lead") {
      const holder = typeof value.holder === "string" && value.holder ? value.holder : undefined;
      this.lead.noted(String(value.project), holder);
      if (!holder) void this.leadTick();
      return;
    }
    if (name === "project") {
      // Removed from the hub: told anew when it is opened here again. One that is open here goes there again at once.
      const id = String(value.project);
      this.removals += 1;
      this.told.delete(id);
      if (this.projects().own.some((p) => p.hubId === id)) void this.pushAll().then(() => this.publishAll());
      return;
    }
    if (name === "result") await this.answered(String(value.jti), value.record);
    if (name !== "command") return;
    const { done } = await this.runner.take(value.envelope);
    return { done: done.then((outcome) => this.done(outcome)) };
  }

  private async done(outcome: CommandRun): Promise<void> {
    if (!outcome.later) return this.finished(outcome);
    void outcome.later.then(async (then) => {
      // Before the answer, so that whoever asked mostly finds it there.
      if (then.ok && then.action !== "cowork.check" && then.action !== "app.look") await this.publishAll();
      await this.finished(then);
    });
  }

  /** A command is over: into this computer's log, and its outcome to who sent it. */
  private async finished(outcome: CommandRun): Promise<void> {
    const { secret, exp, final, ...said } = outcome;
    // A key does not belong in a log.
    if (secret) said.detail = "sent";
    // Another computer asks every minute whether this one is on, or for a free chat: nobody needs to read that.
    const asks = outcome.action === "ping" || ((outcome.action === "task.take" || outcome.action === "project.handover") && outcome.code === "busy");
    if (!asks || !this.others?.computers().includes(outcome.from ?? "")) await appendFile(this.files.log, JSON.stringify({ at: new Date().toISOString(), ...said }) + "\n", { mode: 0o600 }).catch(() => undefined);
    // The one who asked sees what became of it at once, not with the next change.
    if (outcome.ok && /^(?:manager|task|access|request)\./.test(outcome.action ?? "") && !secret) void this.publishAll();
    // The hub sends commands again that it has no answer to, after each new connection. What such a one did is on
    // its way or waits to go; a refusal now would be taken for it, as it would for one the hub made up.
    if (!final || !outcome.jti || !outcome.from || this.answers.has(outcome.jti)) return;
    const { ok, code } = outcome;
    // "Folder not found: …" is about a folder of this computer. A key for an image is not a text.
    // What another computer reads of a task it sent is no text either, nor whether this one is ready.
    const detail = secret || outcome.action === "task.take" || (outcome.action === "cowork.check" && ok) ? outcome.detail : words(outcome.detail, 4000).text;
    const answer: Answer = { to: outcome.from, outcome: { ok, detail, ...(code && { code }) }, ...(exp !== undefined && { until: exp + CLOCK_SKEW_MS }) };
    this.answers.set(outcome.jti, answer);
    await this.answer(outcome.jti, answer);
  }

  /** A device by its id, as the hub lists it: trusted here or not. */
  private async registered(kid: string): Promise<HubDevice | undefined> {
    return this.devices.find((x) => x.kid === kid) ?? (await this.client.devices()).find((x) => x.kid === kid);
  }

  /** The person changed the trust list, or an approval or revocation came: the keys follow at once, also what waits to go again. */
  async trustChanged(): Promise<void> {
    if (!this.client) return;
    this.held.clear();
    // Not after the list is there: the hub can take its time with it, and events are closed meanwhile.
    this.warm.clear();
    await this.attempt(DEVICES, () => this.lookAtDevices());
    this.plans?.stale();
    // A computer that is new here: what it did is taken, and it gets what happened here.
    await this.takeAll();
    if (this.computers) await this.pushAll();
    // What one asks that was taken out is not shown any more.
    if (this.asks?.forget()) {
      this.heard.clear();
      this.onComputers();
    }
    // Who is new hears how this computer is doing, and who is out does not any more.
    void this.fleet?.tick();
    await this.takeAsks(this.projects().own.map((p) => p.hubId));
    await this.publishAll();
  }

  /** Sends an answer. One that did not reach the hub goes again by itself, while the hub may still have its command. */
  private async answer(jti: string, a: Answer): Promise<void> {
    if (this.stopped || a.going) return;
    a.going = true;
    try {
      await this.sendAnswer(jti, a);
      this.answers.delete(jti);
      this.said.delete(ANSWERS);
    } catch (e) {
      if (mayPass(e) && a.until !== undefined) this.again(ANSWERS, e as Error);
      else {
        // The hub does not know the command any more, has an answer, or does not take this one.
        this.answers.delete(jti);
        this.log(`cloud: could not answer a command: ${(e as Error).message}`);
      }
    } finally {
      a.going = false;
    }
  }

  private async answersAgain(): Promise<void> {
    for (const [jti, a] of [...this.answers]) {
      if (Date.now() <= (a.until ?? 0)) await this.answer(jti, a);
      else if (!a.going && this.answers.delete(jti)) this.log("cloud: an answer to a command did not reach the hub in time");
    }
  }

  /** The outcome goes back signed by this computer and closed for the device that asked, as the trust list says now. */
  private async sendAnswer(jti: string, { to, outcome, until }: Answer): Promise<void> {
    const me = this.client.key;
    await this.trust.load();
    const trusted = this.trust.get(to);
    // Taken out since it asked: what its command did is not for it any more.
    if (!trusted && until !== undefined) return;
    let enc = trusted?.enc;
    if (!enc) {
      // Not trusted here (its command was refused): told so all the same, with the key it registered.
      const d = await this.registered(to);
      enc = (d && (await encKeyOf(d.enc, d.jwk))) ?? undefined;
    }
    if (!enc) return;
    const box = await boxJson(`result:${jti}`, me.kid, to, enc, { ok: outcome.ok, detail: clip(outcome.detail, 4000), ...(outcome.code && { code: outcome.code }) });
    await this.client.call("POST", `v1/commands/${jti}/result`, { record: await signRecord(me.sign, me.kid, "result", { cmd: jti, box }) });
  }
}

/** The local projects as the hub knows them (their plan's project.id). */
export function hubProjects(list: Array<{ key: string; id?: string; name?: string; ok?: boolean }>): Array<{ key: string; hubId: string; name: string }> {
  return list.filter((p) => p.id).map((p) => ({ key: p.key, hubId: hubProjectId(p.id!), name: p.name ?? p.id! }));
}
