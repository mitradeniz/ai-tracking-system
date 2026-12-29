/**
 * What a chat may know about the app itself (`tell look`, docs/agent-reporting.md): enough to see why something does
 * not work, on this computer or on another one of the person (node.ts, "app.look"). It changes nothing.
 *
 * Every field is written down here one by one. What is kept beside them can hold secrets or is nobody's business in a
 * chat (keys, accounts, conversations, a device's code, a program's own arguments): new fields stay out until somebody
 * adds them here.
 */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { hubProjectId, worksTogether, type CoworkBlock, type ReadyCheck } from "@aitrack/core";
import type { CloudAdmin, CloudView } from "./cloud/admin.ts";
import { HttpError, type ProjectManager } from "./manager.ts";
import { defaultWorkdir } from "./runners/runs.ts";
import type { ChatRunner } from "./runners/providers.ts";
import type { ProjectRunners } from "./runners/store.ts";

export interface LookOptions {
  manager: Pick<ProjectManager, "list" | "context" | "detail">;
  version: string;
  dataDir?: string;
  runners?: (key: string) => ProjectRunners;
  cloud?: Pick<CloudAdmin, "view" | "elsewhere">;
  /** Whether the computers are ready to work together on a project. */
  ready?: (key: string) => Promise<ReadyCheck & { blocks: CoworkBlock[] }>;
  /** Another computer asks: the projects, by their id on the hub, that this one tells it about. */
  covers?: (hub: string) => boolean;
}

/** The hub may be slow or gone: the rest is said without it. */
const HUB_MS = 8_000;
const MOST_TASKS = 30;
const clip = (s: string | undefined, n: number) => (s === undefined || s.length <= n ? s : `${s.slice(0, n - 1)}…`);

async function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("no answer in time")), HUB_MS)))]);
  } finally {
    clearTimeout(timer);
  }
}

/** A folder as a chat needs to know it: where, and whether it is there. */
const folder = (at: string) => ({ path: at, exists: existsSync(at), git: existsSync(path.join(at, ".git")) });

async function installed(dataDir: string | undefined): Promise<{ commit?: string; installedAt?: string }> {
  try {
    const o = JSON.parse(await readFile(path.join(dataDir ?? "", "install.json"), "utf8")) as Record<string, unknown>;
    return { ...(typeof o.commit === "string" && { commit: clip(o.commit, 40) }), ...(typeof o.installedAt === "string" && { installedAt: clip(o.installedAt, 40) }) };
  } catch {
    return {};
  }
}

function hubOf(v: CloudView) {
  return {
    setUp: v.configured,
    ...(v.configBroken && { settingsBroken: true }),
    ...(v.configured && { on: v.enabled === true, connected: v.status?.connected === true }),
    ...((v.problem ?? v.status?.problem) && { problem: v.problem ?? v.status?.problem }),
    ...(v.clockOff !== undefined && { clockOffMs: v.clockOff }),
    ...(v.trustBroken && { trustBroken: true }),
    ...(v.status?.sameId?.length && { sameId: v.status.sameId }),
    ...(v.lead && { manages: v.lead }),
    ...(v.main !== undefined && { mainComputer: v.main }),
    ...(v.access && { access: v.access }),
    devices: (v.devices ?? [])
      .filter((d) => d.state !== "revoked")
      .map((d) => ({
        name: d.trusted?.name ?? d.name,
        kind: d.kind === "node" ? "computer" : d.kind === "vault" ? "vault" : "phone",
        ...(d.me && { me: true }),
        state: d.state,
        trusted: Boolean(d.me || d.trusted),
        ...(d.online !== undefined && { online: d.online }),
        ...(d.seenAt !== undefined && { seenAt: new Date(d.seenAt).toISOString() }),
      })),
  };
}

const chatOf = (r: ChatRunner, code: string) => ({
  program: r.provider,
  ...(r.model && { model: r.model }),
  ...(r.effort && { effort: r.effort }),
  access: r.access,
  unattended: r.unattended,
  window: r.terminal === true,
  folder: folder(r.workdir || code),
  // Only that there are some: what is in them can hold a key.
  ...((r.command || r.extraArgs || r.binary) && { ownCommandOrArguments: true }),
});

function projectOf(o: LookOptions, key: string) {
  const { filePath, project, issues } = o.manager.detail(key);
  const errors = issues.filter((i) => i.level === "error").slice(0, 10).map((i) => clip(i.message, 300));
  if (!project) return { file: filePath, errors };
  const { board } = o.manager.context(key);
  const code = defaultWorkdir(filePath, project.settings.repoPath);
  const r = o.runners?.(key);
  const stuck = board.tasks.filter((v) => v.status === "blocked" || v.status === "failed" || v.status === "review");
  return {
    id: project.project.id,
    name: project.project.name,
    file: filePath,
    ...(errors.length && { errors }),
    codeFolder: folder(code),
    tasks: board.counts,
    cowork: worksTogether(project),
    asksBeforeDone: project.settings.requireApproval === true,
    ...(r && {
      sendsTasksItself: r.autoDispatch,
      atMostAtOnce: r.maxConcurrent,
      manager: { on: r.manager.enabled, program: r.manager.provider, fullAutomation: r.manager.fullAuto, fullAuthority: r.manager.fullAuthority, mergesGreen: r.manager.mergeGreen },
    }),
    // A chat without "setUp" takes no task on this computer.
    chats: project.agents.map((a) => {
      const runner = r?.chats[a.id];
      return { id: a.id, name: a.name, ...(runner && runner.provider !== "manual" ? { setUp: chatOf(runner, code) } : {}) };
    }),
    stuck: stuck.slice(0, MOST_TASKS).map((v) => ({ id: v.task.id, title: clip(v.task.title, 160), chat: v.runtime.agent ?? v.task.agent, status: v.status, ...(v.runtime.reason && { reason: clip(v.runtime.reason, 400) }) })),
    ...(stuck.length > MOST_TASKS && { stuckMore: stuck.length - MOST_TASKS }),
  };
}

/** The project a chat means: by its id, its key here or its name. */
function keyOf(o: LookOptions, wanted: string): string {
  const all = o.manager.list();
  const found = all.filter((p) => p.id === wanted || p.key === wanted);
  const by = found.length ? found : all.filter((p) => p.name === wanted);
  if (by.length === 1) return by[0]!.key;
  throw new HttpError(by.length ? 409 : 404, `${by.length ? "Several projects are" : "No project here is"} "${clip(wanted, 80)}". Here are: ${all.map((p) => p.id ?? p.name).join(", ") || "none"}.`);
}

export async function lookAtApp(o: LookOptions, asked: { project?: string; check?: boolean }): Promise<Record<string, unknown>> {
  if (asked.check && !asked.project) throw new HttpError(400, "Name the project to check: --project <id>.");
  const key = asked.project === undefined ? undefined : keyOf(o, asked.project);
  const said = (e: unknown) => ({ unknown: clip((e as Error).message, 200) });
  const cloud = o.cloud;
  const view = await (cloud ? inTime(cloud.view()).catch((e: Error) => e) : null);
  const hub = view === null ? { setUp: false } : view instanceof Error ? said(view) : hubOf(view);
  const app = { version: o.version, ...(await installed(o.dataDir)), platform: process.platform };
  const computer = view && !(view instanceof Error) && view.name ? { computer: view.name } : {};
  if (key !== undefined) {
    const project = projectOf(o, key);
    if (!asked.check) return { app, ...computer, hub, project };
    if (!o.ready) throw new HttpError(404, "Not available.");
    const { here, others, offline, blocks } = await o.ready(key);
    const name = (id: string) => others.find((c) => c.id === id)?.name;
    // The marks and ids of the devices are for the computers among themselves.
    const ready = {
      here,
      others: others.map(({ name, state, ready }) => ({ name, state, ...(ready && { ready }) })),
      ...(offline && { offline }),
      coworkBlockedBy: blocks.map((b) => ({ ...(b.computer !== undefined && { computer: name(b.computer) }), why: b.why })),
    };
    return { app, ...computer, hub, project, ready };
  }
  const told = o.covers ?? (() => true);
  const projects = o.manager.list().filter((p) => told(hubProjectId(p.id ?? ""))).map((p) => ({ id: p.id, name: p.name, file: p.filePath, readable: p.ok, ...(p.counts && { tasks: p.counts }) }));
  // On the hub and not open here: the person opens each one once on every computer.
  const connected = cloud && view && !(view instanceof Error) && view.status?.connected === true;
  const notHere = connected ? await inTime(cloud.elsewhere()).then((l) => l.filter((p) => told(p.id)).map((p) => ({ id: p.id, ...(p.name && { name: p.name }), ...(p.by && { planFrom: p.by }), ...(p.why && { cannotOpen: p.why }) })), said) : undefined;
  return { app, ...computer, hub, projects, ...(notHere && { onHubButNotOpenHere: notHere }) };
}
