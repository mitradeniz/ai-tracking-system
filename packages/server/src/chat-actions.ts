/**
 * What a chat may do in the app for the person (`tell do`, docs/agent-reporting.md).
 *
 * The person allows it for each project, and only they can: a permission is kept by the project's key here (its file's
 * place), or by its id on the hub while it is not open here, never by the id in its file, which a chat can change. In an
 * allowed project a chat opens the project, chooses its code folder, adds chats and sets them up. Three things it only
 * prepares, and the person decides with one click: cowork, automatic dispatch and taking the project off the list.
 *
 * What is not in ACTIONS does not exist for a chat: devices, the main computer, access, sign-ins, removing something
 * from the hub and these permissions are the person's. Nothing here gives a chat more than the one that asks has.
 *
 * A chat on another computer of the person can ask too (node.ts, "app.do"). Everything above holds for it as it is set
 * here: what the person allowed there counts for nothing. It is what the chat with its id is here, and one that nobody
 * set up here can hand on no rights at all.
 */

import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { ACCESS_LEVELS, agentIdFromName, hubProjectId, parseSplit, PROJECT_ID, worksTogether, type AccessLevel, type Asker, type SplitChange } from "@aitrack/core";
import type { CloudAdmin } from "./cloud/admin.ts";
import type { CoworkSetup } from "./cowork.ts";
import { HttpError, type ProjectManager } from "./manager.ts";
import { gitRoot } from "./repo.ts";
import { DEFAULT_RUNNER, PROVIDER_INFO, type ChatRunner, type ProviderId } from "./runners/providers.ts";
import type { RunManager } from "./runners/runs.ts";
import { fromTemplate, normalizeRunner, splitDirs } from "./runners/store.ts";
import { MAX_CHATS, type Supervisor } from "./runners/supervisor.ts";
import { writePrivateAtomic } from "./store.ts";

/** Everything a chat can ask for, and what it can say with it. Any other word is refused. */
const ACTIONS = {
  list: [],
  open: ["project", "folder", "why"],
  folder: ["project", "folder", "why"],
  "add-chat": ["project", "name", "tool", "role", "why"],
  "set-chat": ["project", "chat", "tool", "model", "effort", "session", "why"],
  cowork: ["project", "changes", "why"],
  dispatch: ["project", "auto", "why"],
  remove: ["project", "why"],
} as const;
export type ChatAction = Exclude<keyof typeof ACTIONS, "list">;

/** The chat that acts: it has shown the token this app gave it. */
export interface Caller {
  key: string;
  chat: string;
}

/** A chat on another computer: which one that is, is certain; the rest is that computer's word. */
export interface CallerThere {
  computer: { id: string; name: string };
  asker: Asker;
  /** The projects, by their id on the hub, that this computer tells the others about. */
  covers: (hub: string) => boolean;
}

export interface By extends Caller {
  /** As they are called when it happens. */
  name: string;
  project: string;
  /** The other computer the chat is on. */
  computer?: { id: string; name: string };
}

/** Who asks, with what they have here themselves: nothing is given beyond that. */
interface Who {
  by: By;
  own: ChatRunner;
  /** Where it was started. */
  folders: () => string[];
  covers?: (hub: string) => boolean;
}

export interface Target {
  name: string;
  /** Its key here, or its id on the hub when it is not open here. */
  key?: string;
  hub?: string;
  /** The project's file: a name can be changed by a chat. */
  file?: string;
}

export interface ActionArgs {
  folder?: string;
  auto?: "on" | "off";
  changes?: SplitChange[];
}

/** Something a chat prepared, which happens when the person clicks. */
export interface ActionRequest {
  id: string;
  at: string;
  by: By;
  action: ChatAction;
  target: Target;
  args: ActionArgs;
  /** The chat's own words. */
  why?: string;
}

export type Outcome = "done" | "asked" | "approved" | "declined" | "refused" | "failed" | "allowed" | "withdrawn";

export interface ActionLogEntry {
  at: string;
  outcome: Outcome;
  /** The word that was asked for; a refused one can be anything. Not there when the person gave or took back a permission. */
  action?: string;
  /** Nobody: it did not show which chat it is. */
  by?: By;
  target?: Target;
  detail?: string;
  /** The chat's own words. */
  why?: string;
  /** The same was refused that many times in a row. */
  times?: number;
}

export interface ActionsView {
  allowed: { projects: string[]; hub: string[] };
  requests: ActionRequest[];
  log: ActionLogEntry[];
}

interface Kept {
  projects: string[];
  hub: string[];
  requests: ActionRequest[];
  /** What the person said no to, and until when it is not asked again. */
  declined: Record<string, string>;
  log: ActionLogEntry[];
}

export interface ActionsOptions {
  manager: Pick<ProjectManager, "list" | "keys" | "context" | "saveAgent" | "saveInfo" | "addProject" | "removeProject" | "on">;
  runs: Pick<RunManager, "store" | "saveChat" | "saveProject" | "foldersOf">;
  dataDir: string;
  supervisor?: Pick<Supervisor, "setUpChat" | "personChanged">;
  cowork?: Pick<CoworkSetup, "look" | "check" | "preview" | "apply">;
  cloud?: Pick<CloudAdmin, "elsewhere" | "openHere">;
  /** The most the person lets other computers have a chat here do. */
  limit?: () => Promise<AccessLevel>;
  /** Whether this is one of the person's computers now. Left out: none is. */
  trusts?: (computer: string) => Promise<boolean>;
}

const MOST_WAITING = 20;
const MOST_LOGGED = 1000;
/** What came to nothing is kept apart, so that no number of tries pushes out what was done. */
const MOST_REFUSED = 100;
const nothing = (e: { outcome: Outcome }) => e.outcome === "refused" || e.outcome === "failed";
/** By all chats together in an hour. */
const AN_HOUR = 60;
const HOUR_MS = 3_600_000;
const NOT_ALLOWED = "The person has not allowed chats to set up this project: only they can, in Settings → What chats do in the app.";

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** One line, without characters that hide or turn around what the person reads. */
const line = (v: unknown, n: number) => (typeof v === "string" ? clip(v.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim(), n) : "");
const inside = (at: string, folder: string) => at === folder || at.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);
const real = (at: string): string | undefined => {
  try {
    // The native one also gives the name as it is on the disk, whatever the case it was asked with.
    return realpathSync.native(at);
  } catch {
    return undefined;
  }
};
const lower = (a: AccessLevel, b: AccessLevel): AccessLevel => ACCESS_LEVELS[Math.min(ACCESS_LEVELS.indexOf(a), ACCESS_LEVELS.indexOf(b))]!;
/** What a chat of another computer has here when nobody set it up here. */
const NO_RIGHTS: ChatRunner = { ...DEFAULT_RUNNER, access: "readonly", workCommands: false, autoPermissions: false };
const what = (target: Target, action: string) => `${action} ${target.key ?? `hub ${target.hub}`}`;

/** These settings, without every right that the chat which asks does not have itself. */
export function within(wanted: ChatRunner, own: ChatRunner): ChatRunner {
  const rank = ["readonly", "edit", "full"] as const;
  const alike = wanted.provider === own.provider;
  const same = <K extends "allowedTools" | "extraArgs" | "binary" | "command">(k: K) => (alike && wanted[k] === own[k] ? wanted[k] : undefined);
  const dirs = splitDirs(wanted.extraDirs).filter((d) => splitDirs(own.extraDirs).includes(d));
  const terminal = alike && wanted.terminal === true && own.terminal === true;
  const command = same("command");
  return {
    // Another command line is another program.
    provider: wanted.provider === "custom" && !command ? "manual" : wanted.provider,
    model: wanted.model,
    effort: wanted.effort,
    session: wanted.session,
    locks: wanted.locks,
    access: rank[Math.min(rank.indexOf(wanted.access), rank.indexOf(own.access))]!,
    unattended: wanted.unattended && own.unattended,
    network: wanted.network && own.network,
    workCommands: wanted.workCommands !== false && own.workCommands !== false,
    autoPermissions: wanted.autoPermissions !== false && own.autoPermissions !== false,
    terminal: terminal || undefined,
    terminalApp: terminal && wanted.terminalApp === own.terminalApp ? wanted.terminalApp : undefined,
    allowedTools: same("allowedTools"),
    extraDirs: dirs.join("\n") || undefined,
    extraArgs: same("extraArgs"),
    binary: same("binary"),
    command,
  };
}

export class ChatActions extends EventEmitter {
  private kept: Kept = { projects: [], hub: [], requests: [], declined: {}, log: [] };
  private readonly file: string;
  /** Requests being carried out: a second click finds them. */
  private readonly going = new Set<string>();
  /** One after the other: each sees what the one before it did. */
  private last: Promise<unknown> = Promise.resolve();

  constructor(private readonly o: ActionsOptions) {
    super();
    this.file = path.join(o.dataDir, "chat-actions.json");
  }

  /** A file that cannot be read allows nothing. */
  async load(): Promise<this> {
    try {
      const k = JSON.parse(await readFile(this.file, "utf8")) as Partial<Kept>;
      const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
      const list = <T>(v: unknown) => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []) as T[];
      this.kept = { projects: strings(k.projects), hub: strings(k.hub), requests: list(k.requests), declined: k.declined && typeof k.declined === "object" ? k.declined : {}, log: list(k.log) };
    } catch {
      // None yet.
    }
    this.prune();
    this.o.manager.on("changed", () => this.prune());
    return this;
  }

  // --- the person's side ----------------------------------------------------------------------------

  view(): ActionsView {
    const { projects, hub, requests, log } = this.kept;
    return { allowed: { projects: [...projects], hub: [...hub] }, requests: [...requests], log: log.slice(-300).reverse() };
  }

  /** What waits for the person, without what is being carried out just now. */
  open(): ActionRequest[] {
    return this.kept.requests.filter((r) => !this.going.has(r.id));
  }

  /** The person gives a permission or takes it back; what was asked for under it goes too. */
  async allow(where: { key?: string; hub?: string }, yes: boolean): Promise<void> {
    if (where.key === undefined && !PROJECT_ID.test(where.hub ?? "")) throw new HttpError(400, "Name the project.");
    const target: Target = where.key !== undefined ? this.target(where.key) : { name: where.hub!, hub: where.hub };
    const list = where.key !== undefined ? "projects" : "hub";
    const id = (where.key ?? where.hub)!;
    if (this.kept[list].includes(id) === yes) return;
    this.kept[list] = yes ? [...this.kept[list], id] : this.kept[list].filter((x) => x !== id);
    if (!yes) this.kept.requests = this.kept.requests.filter((r) => (r.target.key ?? r.target.hub) !== id);
    await this.log({ outcome: yes ? "allowed" : "withdrawn", target });
  }

  /** A project of the hub is open here now: what the person allowed for it there goes on here. */
  async opened(hub: string, key: string): Promise<void> {
    if (!this.kept.hub.includes(hub)) return;
    this.kept.hub = this.kept.hub.filter((x) => x !== hub);
    this.kept.requests = this.kept.requests.filter((r) => r.target.hub !== hub);
    if (!this.kept.projects.includes(key)) this.kept.projects.push(key);
    await this.save();
  }

  /** The person clicked. What they saw has this id: another request for the same has another one. */
  async decide(id: string, yes: boolean): Promise<void> {
    const r = this.kept.requests.find((x) => x.id === id);
    if (!r || this.going.has(id)) throw new HttpError(409, "This request is not open any more.");
    const { by, action, target } = r;
    const detail = this.words(r);
    if (!yes) {
      this.drop(id);
      this.kept.declined[what(target, action)] = new Date(Date.now() + HOUR_MS).toISOString();
      return this.log({ outcome: "declined", by, action, target, detail });
    }
    this.going.add(id);
    try {
      if (!this.allowed(target)) throw new HttpError(409, NOT_ALLOWED);
      if (by.computer && !(await this.o.trusts?.(by.computer.id))) {
        this.drop(id);
        throw new HttpError(409, "The computer that asked for this is not one of yours any more.");
      }
      await this.inTurn(() => this.carryOut(r));
    } catch (e) {
      await this.log({ outcome: "failed", by, action, target, detail: line((e as Error).message, 300) });
      throw e;
    } finally {
      this.going.delete(id);
    }
    this.drop(id);
    await this.log({ outcome: "approved", by, action, target, detail });
  }

  // --- a chat's side ----------------------------------------------------------------------------------

  /** Somebody asked without showing which chat it is. */
  async stranger(action: unknown): Promise<never> {
    await this.log({ outcome: "refused", action: line(action, 40) || "?", detail: "It did not show which chat it is." });
    throw new HttpError(401, "Only a chat that this app started can do this: this session has not shown that it is one.");
  }

  /** What another computer is told of a chat here that asks something of it. */
  asker(caller: Caller): Asker {
    this.caller(caller);
    const own = this.o.runs.store.chat(caller.key, caller.chat);
    const { project } = this.o.manager.context(caller.key).project;
    return { project: hubProjectId(project.id), chat: caller.chat, access: own.access, unattended: own.unattended, network: own.network, workCommands: own.workCommands !== false, autoPermissions: own.autoPermissions !== false };
  }

  async do(caller: Caller | CallerThere, action: string, given: Record<string, unknown>): Promise<Record<string, unknown>> {
    let by: By | undefined;
    let target: Target | undefined;
    try {
      const who = "asker" in caller ? await this.there(caller) : this.here(caller);
      by = who.by;
      const wanted = line(given.project, 200);
      if (wanted) target = { name: wanted };
      if (!Object.hasOwn(ACTIONS, action)) throw new HttpError(403, `"${line(action, 40)}" is not something a chat can do. It can: ${Object.keys(ACTIONS).join(", ")}. Devices, the main computer, access, sign-ins, removing something from the hub and what chats may do are the person's.`);
      const words: readonly string[] = ACTIONS[action as keyof typeof ACTIONS];
      const other = Object.keys(given).filter((k) => !words.includes(k));
      if (other.length) throw new HttpError(403, `A chat cannot set ${other.map((k) => `"${line(k, 40)}"`).join(", ")} with "${action}". It takes: ${words.join(", ") || "nothing"}.`);
      if (action === "list") return this.list(who.covers);
      if (!wanted) throw new HttpError(400, "Name the project: --project <id>.");
      target = action === "open" ? { name: wanted, hub: wanted } : this.target(this.keyOf(wanted));
      if (!this.allowed(target)) throw new HttpError(403, NOT_ALLOWED);
      const since = Date.now() - HOUR_MS;
      if (this.kept.log.filter((e) => (e.outcome === "done" || e.outcome === "asked") && Date.parse(e.at) > since).length >= AN_HOUR) throw new HttpError(429, "Chats have done much in the app in the last hour: go on later.");
      return await this.act(who, action as ChatAction, target, given);
    } catch (e) {
      const known = e instanceof HttpError;
      await this.log({ outcome: known && e.status < 500 ? "refused" : "failed", ...(by && { by }), action: line(action, 40), ...(target && { target }), detail: line((e as Error).message, 300) });
      throw e;
    }
  }

  private list(covers: (hub: string) => boolean = () => true): Record<string, unknown> {
    const { projects, hub, requests } = this.kept;
    const all = this.o.manager.list();
    const told = (t: Target) => covers(t.hub ?? hubProjectId(all.find((p) => p.key === t.key)?.id ?? ""));
    return {
      withoutAsking: ["open", "folder", "add-chat", "set-chat"],
      whenThePersonClicks: ["cowork", "dispatch", "remove"],
      allowedProjects: all.filter((p) => projects.includes(p.key) && told({ name: p.name, key: p.key })).map((p) => ({ id: p.id, name: p.name })),
      allowedOnTheHub: hub.filter((id) => covers(id)),
      waitingForThePerson: requests.filter((r) => told(r.target)).map((r) => ({ action: r.action, project: r.target.name, at: r.at })),
    };
  }

  private async act(who: Who, action: ChatAction, target: Target, given: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { by } = who;
    const why = line(given.why, 300);
    const ask = (args: ActionArgs) => this.ask({ by, action, target, args, ...(why && { why }) });
    const done = async (detail: string, more: Record<string, unknown> = {}, at = target) => {
      await this.log({ outcome: "done", by, action, target: at, detail, ...(why && { why }) });
      return { done: true, detail, ...more };
    };
    const { manager, runs } = this.o;
    const key = target.key!;
    switch (action) {
      case "open": {
        const folder = this.folder(given.folder);
        if (!this.reaches(who, folder)) {
          const there = (await this.hub().elsewhere()).find((p) => p.id === target.hub);
          if (!there) throw new HttpError(404, "No such project is on the hub that is not open here.");
          if (there.why) throw new HttpError(409, `This project cannot be opened here now: ${there.why}.`);
          return ask({ folder });
        }
        const opened = await this.inTurn(() => this.openHere(target.hub!, folder));
        return done(folder, { project: opened.id }, this.target(opened.key));
      }
      case "folder": {
        const folder = this.folder(given.folder);
        if (!this.reaches(who, folder)) return ask({ folder });
        await this.inTurn(() => manager.saveInfo(key, { repoPath: folder }));
        return done(folder);
      }
      case "add-chat":
        return this.inTurn(async () => {
          const { project } = manager.context(key);
          const name = line(given.name, 60);
          if (!name) throw new HttpError(400, "Name the chat: --name <name>.");
          if (project.agents.length >= MAX_CHATS) throw new HttpError(409, `A project has at most ${MAX_CHATS} chats.`);
          if (project.agents.some((a) => a.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, `A chat named "${name}" is in the project already.`);
          // A chat that was here before may have left its settings under its id, and with them its rights.
          const id = agentIdFromName(name, [...project.agents.map((a) => a.id), ...Object.keys(runs.store.project(key).chats)]);
          const runner = this.fresh(who, key, this.tool(given.tool));
          const tool = runner.provider === "manual" || runner.provider === "custom" ? undefined : runner.provider;
          const role = line(given.role, 400);
          await manager.saveAgent(key, { agent: { id, name, ...(tool && { tool }), ...(role && { role }) } });
          await runs.saveChat(key, id, runner);
          return done(`${name} (${id}): ${this.about(runner)}`, { chat: id });
        });
      case "set-chat":
        return this.inTurn(async () => {
          const id = line(given.chat, 80);
          if (!manager.context(key).project.agents.some((a) => a.id === id)) throw new HttpError(404, `Unknown chat "${id}".`);
          const now = runs.store.chat(key, id);
          const tool = this.tool(given.tool);
          const said: string[] = [];
          if (tool) {
            if (now.provider !== "manual") throw new HttpError(409, "This chat has a program already: another one is the person's to choose.");
            if (now.locks?.length) throw new HttpError(409, "The person locked settings of this chat.");
            const runner = this.fresh(who, key, tool);
            // And with no more than it has now.
            await runs.saveChat(key, id, within(runner, { ...now, provider: tool }));
            said.push(`${id}: ${this.about(runs.store.chat(key, id))}`);
          }
          const patch = { model: line(given.model, 200), effort: line(given.effort, 40), session: line(given.session, 20) };
          if (patch.session && patch.session !== "keep" && patch.session !== "perTask") throw new HttpError(400, '"session" is keep or perTask.');
          if (patch.model || patch.effort || patch.session) {
            if (!this.o.supervisor) throw new HttpError(404, "Not available.");
            try {
              said.push(await this.o.supervisor.setUpChat(key, id, patch));
            } catch (e) {
              throw e instanceof HttpError ? e : new HttpError(409, [...said, (e as Error).message].join("; "));
            }
          }
          if (!said.length) throw new HttpError(400, "Say what to set: --tool, --model, --effort or --session.");
          return done(said.join("; "));
        });
      case "cowork": {
        if (worksTogether(manager.context(key).project)) throw new HttpError(409, "The computers work together on this project already.");
        const changes = this.split(key, given.changes);
        const { blocks } = await this.setup().look(key);
        if (blocks.length) throw new HttpError(409, `The computers cannot work together yet: ${blocks.map((b) => b.why).join(", ")}. "tell look --project <id> --check" says more.`);
        return ask({ changes });
      }
      case "dispatch": {
        const { auto } = given;
        if (auto !== "on" && auto !== "off") throw new HttpError(400, "Say --auto on or --auto off.");
        if (runs.store.project(key).autoDispatch === (auto === "on")) throw new HttpError(409, `Automatic dispatch is ${auto} already.`);
        return ask({ auto });
      }
      case "remove":
        return ask({});
    }
  }

  /** Keeps it for the person. The last one for the same counts, under an id of its own. */
  private async ask(r: Omit<ActionRequest, "id" | "at">): Promise<Record<string, unknown>> {
    const same = what(r.target, r.action);
    const until = this.kept.declined[same];
    if (until && Date.parse(until) > Date.now()) throw new HttpError(409, "The person said no to this a short time ago: leave it, or talk with them about it.");
    // The hub was asked meanwhile: the permission may be gone.
    if (!this.allowed(r.target)) throw new HttpError(403, NOT_ALLOWED);
    const others = this.kept.requests.filter((x) => what(x.target, x.action) !== same || this.going.has(x.id));
    if (others.length >= MOST_WAITING) throw new HttpError(429, "Many requests wait for the person already.");
    const request: ActionRequest = { id: randomBytes(8).toString("hex"), at: new Date().toISOString(), ...r };
    this.kept.requests = [...others, request];
    await this.log({ outcome: "asked", by: r.by, action: r.action, target: r.target, detail: this.words(request), ...(r.why && { why: r.why }) });
    return { done: false, waitsForThePerson: true, detail: "The person sees it in the app and decides. Do not wait for it, and do not try another way." };
  }

  /** What the person approved. Everything is looked at again: it may be a while since it was asked. */
  private async carryOut({ action, target, args }: ActionRequest): Promise<void> {
    const { manager, runs, supervisor } = this.o;
    const key = target.key!;
    if (action === "open" || action === "folder") {
      const folder = this.folder(args.folder);
      if (folder !== args.folder) throw new HttpError(409, "The folder is another one now.");
      if (action === "open") await this.openHere(target.hub!, folder);
      else await manager.saveInfo(key, { repoPath: folder });
    } else if (action === "cowork") {
      const changes = this.split(key, JSON.stringify(args.changes ?? []));
      const { at } = await this.setup().check(key);
      await this.setup().apply(key, at, changes);
      supervisor?.personChanged(key, [`the computers work together on this project${changes.length ? `; paths or dependencies added to ${changes.map((c) => c.id).join(", ")}` : ""}`]);
    } else if (action === "dispatch") {
      await runs.saveProject(key, { autoDispatch: args.auto === "on" });
      supervisor?.personChanged(key, [`automatic dispatch ${args.auto}`]);
    } else if (action === "remove") await manager.removeProject(key);
    else throw new HttpError(409, "This is not something to approve.");
  }

  // --- rules -------------------------------------------------------------------------------------------

  private allowed(t: Target): boolean {
    return t.key !== undefined ? this.kept.projects.includes(t.key) && this.o.manager.keys().includes(t.key) : t.hub !== undefined && this.kept.hub.includes(t.hub);
  }

  private caller({ key, chat }: Caller): By {
    const p = this.o.manager.list().find((x) => x.key === key);
    const agent = p && this.o.manager.context(key).project.agents.find((a) => a.id === chat);
    if (!p || !agent) throw new HttpError(403, "The chat that asks is in no project that is open here.");
    return { key, chat, name: line(agent.name, 80), project: line(p.name, 80) };
  }

  private here(caller: Caller): Who {
    const { runs } = this.o;
    return { by: this.caller(caller), own: runs.store.chat(caller.key, caller.chat), folders: () => runs.foldersOf(caller.key, caller.chat) };
  }

  /**
   * A chat on another computer. When the person set the chat with its id up here too, it is that one, with no more than
   * it has there and than others may have a chat here do; else it can hand nothing on.
   */
  private async there({ computer, asker, covers }: CallerThere): Promise<Who> {
    const { manager, runs } = this.o;
    const [p, another] = manager.list().filter((x) => x.id && hubProjectId(x.id) === asker.project);
    const agent = p && !another ? manager.context(p.key).project.agents.find((a) => a.id === asker.chat) : undefined;
    const set = agent && runs.store.chat(p!.key, agent.id);
    const by: By = { key: p?.key ?? "", chat: asker.chat, name: agent ? line(agent.name, 80) : asker.chat, project: p ? line(p.name, 80) : asker.project, computer: { id: computer.id, name: line(computer.name, 80) } };
    if (!set || set.provider === "manual") return { by, own: NO_RIGHTS, folders: () => [], covers };
    const { unattended, network, workCommands, autoPermissions } = asker;
    const access = lower(asker.access, (await this.o.limit?.()) ?? "readonly");
    return { by, own: within(set, { ...set, access, unattended, network, workCommands, autoPermissions }), folders: () => runs.foldersOf(p!.key, agent.id), covers };
  }

  private target(key: string): Target {
    const p = this.o.manager.list().find((x) => x.key === key);
    if (!p) throw new HttpError(404, "This project is not open here.");
    return { name: line(p.name, 80), key, file: p.filePath };
  }

  /** By its id, its key or its name; when two are called so, by none of them. */
  private keyOf(wanted: string): string {
    const all = this.o.manager.list();
    const found = all.filter((p) => p.id === wanted || p.key === wanted);
    const by = found.length ? found : all.filter((p) => p.name === wanted);
    if (by.length !== 1) throw new HttpError(by.length ? 409 : 404, `${by.length ? "Several projects are" : "No project here is"} "${wanted}".`);
    return by[0]!.key;
  }

  /** A folder that can be a project's code folder. */
  private folder(given: unknown): string {
    if (typeof given !== "string" || !path.isAbsolute(given) || given.length > 4000) throw new HttpError(400, "Name the folder: --folder <path>.");
    const at = real(given);
    if (!at || !statSync(at).isDirectory()) throw new HttpError(400, "There is no such folder on this computer.");
    const home = real(homedir()) ?? homedir();
    const data = real(this.o.dataDir) ?? this.o.dataDir;
    if (inside(home, at) || inside(at, data) || inside(data, at) || at.split(path.sep).includes(".git")) throw new HttpError(403, "This folder cannot be a project's code folder.");
    if (!gitRoot(at)) throw new HttpError(409, "This folder is not in a git repository.");
    return at;
  }

  /** Whether the chat may write in this folder itself: where it was started, not where its plan says it works. */
  private reaches({ own, folders }: Who, folder: string): boolean {
    if (own.access === "full") return true;
    return own.access === "edit" && folders().some((f) => inside(folder, real(f) ?? "\0"));
  }

  private tool(given: unknown): ProviderId | undefined {
    const tool = line(given, 40);
    if (!tool) return undefined;
    if (tool === "custom" || !Object.hasOwn(PROVIDER_INFO, tool)) throw new HttpError(400, `"${tool}" is not one of the programs: ${Object.keys(PROVIDER_INFO).filter((p) => p !== "custom").join(", ")}.`);
    return tool as ProviderId;
  }

  /** How a chat starts that another one adds: as the person set new chats to start, and never with more than that one has. */
  private fresh(who: Who, key: string, tool: ProviderId | undefined): ChatRunner {
    const { store } = this.o.runs;
    const template = store.templateFor(key);
    const wanted = normalizeRunner(template ? fromTemplate(template, tool) : { provider: tool ?? "manual" }, DEFAULT_RUNNER);
    return within(wanted, who.own);
  }

  private readonly about = (r: ChatRunner) => (r.provider === "manual" ? "run by hand" : `${PROVIDER_INFO[r.provider].name}, access ${r.access}`);

  /** Changes to the plan for cowork, all of which have to fit it as it is now. */
  private split(key: string, given: unknown): SplitChange[] {
    if (given === undefined) return [];
    let preview: ReturnType<CoworkSetup["preview"]>;
    try {
      const tasks = JSON.parse(String(given)) as unknown;
      if (!Array.isArray(tasks)) throw new Error('"changes" is a list of tasks.');
      if (!tasks.length) return [];
      parseSplit(JSON.stringify({ tasks }));
      preview = this.setup().preview(key, JSON.stringify({ tasks }));
    } catch (e) {
      throw e instanceof HttpError ? e : new HttpError(422, `The changes cannot be read: ${(e as Error).message}`);
    }
    if (preview.dropped.length) throw new HttpError(409, `Some changes do not fit the plan now: ${clip(JSON.stringify(preview.dropped), 800)}`);
    return preview.changes.map((c) => ({ ...c, ...(c.why && { why: line(c.why, 300) }) }));
  }

  private setup() {
    if (!this.o.cowork) throw new HttpError(404, "Not available.");
    return this.o.cowork;
  }

  private hub() {
    if (!this.o.cloud) throw new HttpError(409, "This computer is not connected to a hub.");
    return this.o.cloud;
  }

  private async openHere(id: string, folder: string): Promise<{ key: string; id?: string | null }> {
    const p = await this.hub().openHere(id, folder, (file) => this.o.manager.addProject(file));
    await this.opened(id, p.key);
    return p;
  }

  private words({ action, args }: Pick<ActionRequest, "action" | "args">): string | undefined {
    if (action === "cowork") return args.changes?.map((c) => c.id).join(", ") || undefined;
    return args.folder ?? args.auto;
  }

  // --- keeping -----------------------------------------------------------------------------------------

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.last.then(work);
    this.last = next.catch(() => undefined);
    return next;
  }

  private drop(id: string): void {
    this.kept.requests = this.kept.requests.filter((r) => r.id !== id);
  }

  /** A project that left the list is not allowed any more, also when the same file comes back. */
  private prune(): void {
    const keys = this.o.manager.keys();
    if (this.kept.projects.every((k) => keys.includes(k))) return;
    this.kept.projects = this.kept.projects.filter((k) => keys.includes(k));
    this.kept.requests = this.kept.requests.filter((r) => r.target.key === undefined || keys.includes(r.target.key));
    void this.save().catch(() => undefined);
  }

  private async log(entry: Omit<ActionLogEntry, "at">): Promise<void> {
    const at = new Date().toISOString();
    const { log } = this.kept;
    const like = (e: ActionLogEntry) => e.outcome === entry.outcome && e.action === entry.action && e.detail === entry.detail && e.by?.key === entry.by?.key && e.by?.chat === entry.by?.chat && e.by?.computer?.id === entry.by?.computer?.id && e.target?.name === entry.target?.name;
    const before = nothing(entry) ? log.findLastIndex(like) : -1;
    const times = before < 0 ? undefined : (log[before]!.times ?? 1) + 1;
    if (before >= 0) log.splice(before, 1);
    log.push({ at, ...entry, ...(times && { times }) });
    const trim = (refused: boolean, most: number) => {
      let over = log.filter((e) => nothing(e) === refused).length - most;
      if (over > 0) this.kept.log = this.kept.log.filter((e) => nothing(e) !== refused || over-- <= 0);
    };
    trim(true, MOST_REFUSED);
    trim(false, MOST_LOGGED);
    await this.save();
  }

  private async save(): Promise<void> {
    const now = Date.now();
    this.kept.declined = Object.fromEntries(Object.entries(this.kept.declined).filter(([, until]) => Date.parse(until) > now));
    await writePrivateAtomic(this.file, `${JSON.stringify(this.kept, null, 1)}\n`);
    this.emit("changed");
  }
}
