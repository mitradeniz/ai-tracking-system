import { readFile } from "node:fs/promises";
import type { Server } from "node:http";
import { ownCallers, type CallerCheck } from "./callers.ts";
import { chatKeyFile, chatToken, ensureAppKey, ensureChatKey, newRun } from "./control.ts";
import { createHttpServer, VERSION } from "./http.ts";
import { ProjectManager } from "./manager.ts";
import { closeDataFolder } from "./private.ts";
import type { DetectedProvider } from "./runners/env.ts";
import { ProjectGenerator } from "./runners/generate.ts";
import { INFO_DIR, ProjectInfos, type ProjectInfosOptions } from "./project-info/index.ts";
import { TerminalControl } from "./runners/control.ts";
import { RunManager } from "./runners/runs.ts";
import { RunnerStore } from "./runners/store.ts";
import { Supervisor } from "./runners/supervisor.ts";
import path from "node:path";
import { defaultDataDir, Store, sweepTempFiles } from "./store.ts";
import { writeTell } from "./tell.ts";
import { CloudAdmin } from "./cloud/admin.ts";
import { readHere } from "./cloud/here.ts";
import { infoActions } from "./cloud/info.ts";
import { askedThere, watchedThere } from "./cloud/asks.ts";
import { keptDoc } from "./cloud/kept.ts";
import { marksDoc } from "./cloud/marks.ts";
import { boardDoc, chatsDoc, CloudNode, hubProjects, managerDoc, NodeFiles, type BoardState, type NodeActions } from "./cloud/node.ts";
import { requestsHere } from "./cloud/requests.ts";
import { taskActions } from "./cloud/tasks.ts";
import { isComputer, TrustStore } from "./cloud/trust.ts";
import type { Vitals } from "@aitrack/core";
import { ChatActions } from "./chat-actions.ts";
import { CoworkSetup } from "./cowork.ts";
import { lookAtApp } from "./look.ts";
import { Readiness, readyFor, type ReadinessOptions } from "./ready.ts";
import { Meter } from "./vitals.ts";

export { createHttpServer, VERSION } from "./http.ts";
export { HttpError, ProjectManager } from "./manager.ts";
export type { ProjectDetail, ProjectSummary, ReportResult } from "./manager.ts";
export type { AgentSnapshot, BoardSnapshot, TaskSnapshot } from "@aitrack/core";
export { defaultDataDir, Store } from "./store.ts";
export { ensureAppKey, provenToken } from "./control.ts";
export { RunManager } from "./runners/runs.ts";
export { ProjectGenerator, type GenerateJob } from "./runners/generate.ts";
export type { RunSummary, RunnerState } from "./runners/runs.ts";
export { Supervisor, type ManagerRun, type ManagerState } from "./runners/supervisor.ts";
export { PROVIDER_INFO, type ChatRunner, type ProviderId } from "./runners/providers.ts";

export interface StartOptions {
  /** Preferred port; the next free port is used when it is taken (up to 10 tries). */
  port?: number;
  dataDir?: string;
  uiDir?: string;
  /** Project files to open on start. */
  projects?: string[];
  watch?: boolean;
  /** Token for every endpoint but reports, hooks and the open ones; by default a new one, made from the key in the data folder. */
  controlToken?: string;
  /** Whether a report or hook without a key comes from a program of this user (default: what the system says). */
  ownCaller?: CallerCheck;
  /** How long the manager waits after a change before it looks (tests use a short wait). */
  managerDelayMs?: number;
  /** Waits before the manager tries again after a failed run. */
  managerRetryMs?: number[];
  /** The CLIs and models the manager may choose from (tests give their own instead of looking them up). */
  managerProviders?: () => Promise<DetectedProvider[]>;
  /** Connect to the cloud hub when this computer was set up for it (`aitrack cloud init`). Default: true. */
  cloud?: boolean;
  /**
   * Keep this computer's cloud keys in the Mac's Keychain (true: the person's default one; else the one in
   * this file) and move them there from the data folder. The desktop app does. Default: a file.
   */
  keychain?: boolean | string;
  /**
   * A person uses this app on this Mac: macOS may ask them whether it may control the terminal app. The desktop app and
   * `aitrack serve` say so. Default: false, so that nothing else (a test) has a box come up on the screen.
   */
  asksMac?: boolean;
  /** A manager look that writes nothing for this long is stopped (tests: short). */
  managerQuietMs?: number;
  managerGraceMs?: number;
  /** Where the information about a project looks for git and gh, and how long it may take (tests). */
  projectInfo?: ProjectInfosOptions;
  /** Where git and the chats' programs are looked for when a computer looks whether it is ready (tests). */
  ready?: ReadinessOptions;
}

export interface RunningServer {
  url: string;
  /** The cloud node, when this computer was set up for a hub and it started. */
  cloud: CloudNode | null;
  port: number;
  manager: ProjectManager;
  runs: RunManager;
  generator: ProjectGenerator;
  supervisor: Supervisor;
  server: Server;
  /** What requests carry, until this server ends. */
  controlToken: string;
  /** The UI address with the control token, for opening in a browser. */
  controlUrl: string;
  close(): Promise<void>;
}

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (e: NodeJS.ErrnoException) => {
      server.off("listening", onListening);
      reject(e);
    };
    const onListening = () => {
      server.off("error", onError);
      const address = server.address();
      resolve(typeof address === "object" && address ? address.port : port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, "127.0.0.1");
  });
}

export async function startServer(options: StartOptions = {}): Promise<RunningServer> {
  const dataDir = options.dataDir ?? defaultDataDir();
  // First of all: what an older version wrote may be readable for others. The app starts either way.
  const stillOpen = await closeDataFolder(dataDir);
  if (stillOpen.length) console.warn(`Other users of this computer may still read ${stillOpen.length > 1 ? `${stillOpen.length} files or folders of the tracker, among them ` : ""}${stillOpen[0]}: its rights could not be changed.`);
  await sweepTempFiles([dataDir, path.join(dataDir, "manager"), path.join(dataDir, "runs"), path.join(dataDir, "events"), path.join(dataDir, "cloud"), path.join(dataDir, "cloud", "plans"), path.join(dataDir, INFO_DIR)]);
  const manager = new ProjectManager(new Store(dataDir));
  await manager.init();
  for (const p of options.projects ?? []) await manager.addProject(p);
  const appKey = await ensureAppKey(dataDir);
  const run = options.controlToken ? undefined : newRun(appKey);
  const controlToken = options.controlToken ?? run!.token;
  const chatKey = await ensureChatKey(dataDir);
  manager.chats = { tell: await writeTell(dataDir), keyFile: chatKeyFile(dataDir), token: (project, chat) => chatToken(appKey, project, chat) };
  const runs = new RunManager(manager, new RunnerStore(dataDir), dataDir);

  if (options.asksMac && process.platform === "darwin") {
    runs.control = new TerminalControl(() => {
      for (const key of manager.keys()) runs.emit("runners", { key });
    });
  }

  const generator = new ProjectGenerator();
  const supervisor = new Supervisor(manager, runs, generator, dataDir, {
    delayMs: options.managerDelayMs,
    retryMs: options.managerRetryMs,
    providers: options.managerProviders,
    quietMs: options.managerQuietMs,
    graceMs: options.managerGraceMs,
  });
  supervisor.on("warning", (e: unknown) => manager.emit("warning", e));
  // Filled in below, once the node can be started.
  const admin = { node: (): CloudNode | null => null, plans: (): CloudNode | null => null, restart: async (): Promise<void> => undefined };
  const cloudFiles = new NodeFiles(path.join(dataDir, "cloud"), options.keychain);
  const cloudAdmin = options.cloud === false ? undefined : new CloudAdmin(dataDir, { node: () => admin.node(), restart: () => admin.restart() }, cloudFiles);
  const infos = new ProjectInfos(manager, dataDir, { ...options.projectInfo, own: (key) => runs.ownPlaces(key) });
  const readiness = new Readiness(manager, (key) => runs.store.project(key).chats, dataDir, { ...options.ready, chatsUser: (key) => runs.ownUser(key) });
  const vitalsHere = async (meter: Meter): Promise<Vitals> => ({ v: 1, app: VERSION, ...(await meter.look()), chats: runs.activeTotal(), limits: runs.waitingAccounts() });
  // The screen looks every few seconds, the other computers are told of a minute: each has a meter of its own.
  const shown = new Meter(dataDir);
  const cowork = new CoworkSetup(manager, readiness, () => admin.node());
  const chatActions = await new ChatActions({ manager, runs, dataDir, supervisor, cowork, cloud: cloudAdmin, limit: async () => (await readHere(cloudFiles.here)).access, trusts: async (kid) => isComputer((await new TrustStore(cloudFiles.trust).load()).get(kid)) }).load();
  const look = (asked: { project?: string; check?: boolean }, covers?: (hub: string) => boolean) => lookAtApp({ manager, version: VERSION, dataDir, runners: (key) => runs.store.project(key), cloud: cloudAdmin, ready: (key) => cowork.look(key), covers }, asked);
  const server = createHttpServer(manager, { chatActions, look, vitals: () => vitalsHere(shown), uiDir: options.uiDir, runs, infos, generator, controlToken, prove: run?.prove, chatKey, ownCaller: options.ownCaller ?? ownCallers(), supervisor, cowork, cloud: cloudAdmin, plans: () => admin.plans(), away: () => admin.node() });
  const preferred = options.port ?? 4317;
  let port = -1;
  let lastError: unknown;
  for (let attempt = 0; attempt < 10 && port < 0; attempt += 1) {
    const candidate = preferred === 0 ? 0 : preferred + attempt;
    try {
      port = await listen(server, candidate);
    } catch (e) {
      lastError = e;
      if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE" || preferred === 0) throw e;
    }
  }
  if (port < 0) throw lastError;

  const url = `http://127.0.0.1:${port}`;
  manager.serverUrl = url;

  /** What the phone's board is made from, and what an answer from the phone is compared with. */
  const boardState = (key: string): BoardState => {
    const { project, board } = manager.context(key);
    return { project, board, runners: runs.state(key), manager: supervisor.state(key), windowAsks: (agent) => runs.terminals.of(key, agent)?.question, glancing: (task) => runs.glancing(key).has(task) };
  };
  const meter = new Meter(dataDir);
  const busy = new Meter(dataDir);
  const actions: NodeActions = {
    vitals: () => vitalsHere(meter),
    load: () => vitalsHere(busy),
    together: (key) => runs.together(key) !== undefined,
    cowork: (key) => runs.cowork(key),
    projects: () => hubProjects(manager.names().map((p) => ({ key: p.key, id: p.id ?? undefined, name: p.name }))),
    run: async (key, task) => {
      const r = await runs.start(key, task);
      return `started ${task} (${r.id})`;
    },
    tasks: taskActions({ manager, runs, state: boardState, changed: (key, lines) => supervisor.personChanged(key, lines), limit: async () => (await readHere(cloudFiles.here)).access }),
    handBack: async (key, task) => ((await runs.handBack(key, task, "app")) ? `${task} is the manager's again` : `${task} was not with you`),
    stopRuns: async (key) => `stopped ${(await runs.stopAll(key)).stopped}`,
    stopLook: async (key, then) => {
      supervisor.stopLook(key, then);
      return "the manager's look was stopped";
    },
    message: async (key, text, images, strong) => {
      const state = await supervisor.message(key, text, { strong, images });
      return state.queued?.length ? "it waits for the look going on" : "the manager reads it now";
    },
    editMessage: async (key, id, text, images, strong) => {
      await supervisor.editMessage(key, id, text, { strong, images });
      return "the message was changed";
    },
    unsend: async (key, id) => {
      supervisor.unsend(key, id);
      return "the message was taken back";
    },
    addImage: async (key, bytes) => (await supervisor.addImage(key, Buffer.from(bytes))).id,
    readImage: async (key, id) => readFile(supervisor.image(key, id).path),
    board: (key, allow) => {
      try {
        return boardDoc({ ...boardState(key), allow });
      } catch {
        return null;
      }
    },
    chats: (key, allow) => {
      try {
        const marks = marksDoc(runs.store.marks(key));
        const kept = keptDoc(supervisor.tells(key));
        return chatsDoc({ ...boardState(key), allow, ...(marks && { marks }), ...(kept && { kept }) });
      } catch {
        return null;
      }
    },
    marks: async (key, marks) => {
      // One that was put off or the person's is not for the manager here any more, or is again.
      if (await runs.takeMarks(key, marks)) supervisor.schedule(key);
    },
    kept: (key, kept) => supervisor.takeKept(key, kept),
    manager: (key) => {
      try {
        return managerDoc(supervisor.state(key));
      } catch {
        return null;
      }
    },
    ...infoActions(infos),
    ready: async (key, repos) => readyFor(await readiness.look(key), repos),
    look: ({ key, check }, covers) => look({ project: key, check }, covers),
    doFor: (from, action, args) => chatActions.do(from, action, args),
    requests: requestsHere(chatActions, (key) => hubProjects(manager.names().map((p) => ({ key: p.key, id: p.id ?? undefined, name: p.name }))).find((p) => p.key === key)?.hubId),
    others: (key, events) => manager.addOthers(key, events),
    plans: { read: (key) => manager.planText(key), edit: (key, work) => manager.editPlan(key, work), busy: (key) => manager.busyTasks(key) },
    take: (key, args, here, told) => runs.take(key, args, here, told),
    quiet: (key) => runs.quiet(key) && supervisor.quiet(key),
    idle: (key) => {
      const p = runs.store.project(key);
      return !p.autoDispatch && !p.manager.enabled;
    },
    shop: {
      wanted: (key, asked) => runs.wanted(key, asked),
      waiting: (key) => runs.waiting(key),
      free: (key, task, to) => runs.free(key, task, to),
      settled: (key, task, event) => {
        const status = manager.context(key).board.byId.get(task)?.status;
        return (event !== undefined && manager.hasEvent(key, event)) || (status !== "ready" && status !== "waiting");
      },
      began: (key, task, to, why) => runs.beganThere(key, task, to, why),
      back: (key) => runs.back(key),
      lastAt: (key, chat) => manager.context(key).board.agents.find((a) => a.agent.id === chat)?.computer,
    },
  };
  // The cloud hub: only on a computer set up for it. Its events go up as they are written.
  let cloud: CloudNode | null = null;
  /** Set up, but it could not start (its key cannot be read): it still knows whether another computer wants a project. */
  let failed: CloudNode | null = null;
  /** The one that was started last, also when the cloud is off: what the person has to decide about a plan stays there. */
  let latest: CloudNode | null = null;
  /** The devices trusted here, by name: what other computers did stays on the board when the cloud is off. */
  let trusted: TrustStore | undefined;
  let closing = false;
  const restartCloud = async (): Promise<void> => {
    cloud?.stop();
    failed?.stop();
    cloud = failed = null;
    if (options.cloud === false || closing) return;
    const node = (latest = await new CloudNode(cloudFiles, path.join(dataDir, "events"), actions, (m) => manager.emit("warning", new Error(m))).prepare());
    if (closing) return;
    node.onLead = (key) => {
      runs.leadChanged(key);
      if (runs.lead(key).here) supervisor.schedule(key);
    };
    node.onMayBegin = (key) => runs.leadChanged(key);
    node.onComputers = () => {
      for (const p of manager.list()) {
        runs.emit("runners", { key: p.key });
        // A chat there may ask something that the manager here answers.
        supervisor.schedule(p.key);
      }
    };
    trusted = await node.trust.load().catch(() => node.trust);
    const started = await node.start().catch((e: Error) => {
      manager.emit("warning", new Error(`cloud: ${e.message}`));
      failed = node;
      return false;
    });
    if (started) cloud = node;
    for (const p of manager.list()) runs.leadChanged(p.key);
  };
  runs.lead = (key) => (cloud ?? failed)?.leadOf(key) ?? { here: true };
  runs.computer = (key, id) => cloud?.computer(key, id) ?? { name: trusted?.get(id)?.name };
  runs.missing = (key) => cloud?.missing(key) ?? [];
  runs.plan = (key) => latest?.plan(key);
  runs.tellsFirst = (key) => (cloud ?? failed)?.tellsFirst(key);
  runs.waitsForHub = (key) => (cloud ?? failed)?.waitsForHub(key) === true;
  runs.mainHere = () => (cloud ?? failed)?.mainHere() ?? true;
  runs.away = (key) => latest?.away(key) ?? {};
  runs.asks = (key, board) => (cloud ? askedThere(board, cloud.theirChats(key)) : {});
  runs.watchedThere = (key, board) => (cloud ? watchedThere(board, cloud.theirChats(key)) : {});
  // Also while the cloud is off: they are told once it is on again.
  runs.tellsOthers = () => (latest?.trust ?? trusted)?.list().some(isComputer) === true;
  runs.store.onSaid = (key) => cloud?.saidHere(key);
  supervisor.onKept = (key) => cloud?.saidHere(key);
  runs.answerThere = async (key, computer, args) => (cloud ? cloud.answerThere(key, computer, args, "manager") : "hub");
  runs.others = (key) => cloud?.canSend(key) === true;
  runs.onSpare = (key) => cloud?.offer(key);
  runs.computersOf = (key) => cloud?.together(key);
  // Also when the cloud is off: it may have begun there.
  manager.sentTo = (key, task) => latest?.sentTo(key, task);
  manager.takenBack = async (key, task) => latest?.takeBack(key, task);
  admin.plans = () => latest;
  admin.node = () => cloud;
  admin.restart = restartCloud;
  let timer: NodeJS.Timeout | null = null;
  manager.on("changed", () => {
    if (timer || !cloud) return;
    timer = setTimeout(() => {
      timer = null;
      void cloud?.pushAll().then(() => cloud?.publishAll());
    }, 500);
    timer.unref?.();
  });
  // The manager's state changes on its own (a look starts, a step), and so does how the chats run (one
  // is busy, a task is the person's or was handed back, held back until a time): published at most every
  // 3 seconds, and only what changed.
  let stateTimer: NodeJS.Timeout | null = null;
  let readTimer: NodeJS.Timeout | undefined;
  const stateChanged = () => {
    // A look or a start may be over: another computer may wait for that.
    cloud?.settled();
    if (stateTimer || !cloud) return;
    stateTimer = setTimeout(() => {
      stateTimer = null;
      void cloud?.publishAll();
      // Nothing says when the person has read how a chat gets on: from then on a manager elsewhere may answer it again.
      const read = manager.keys().flatMap((key) => [...runs.glancing(key).values()].map((g) => g.until));
      clearTimeout(readTimer);
      if (read.length) readTimer = setTimeout(stateChanged, Math.max(0, Math.min(...read) - Date.now()) + 500).unref();
    }, 3000);
    stateTimer.unref?.();
  };
  supervisor.on("manager", stateChanged);
  runs.on("runners", stateChanged);
  runs.on("run", stateChanged);
  infos.on("collected", stateChanged);
  // What a chat prepared goes to the phone, and leaves it when it was decided here.
  chatActions.on("changed", stateChanged);
  // Before anything starts by itself: whether another computer manages a project has to be known first.
  await restartCloud();
  await runs.init();
  supervisor.start();
  if (options.watch !== false) manager.startWatching();

  return {
    url,
    get cloud() {
      return cloud;
    },
    port,
    manager,
    runs,
    generator,
    supervisor,
    server,
    controlToken,
    controlUrl: `${url}/#token=${controlToken}`,
    close: () =>
      new Promise<void>((resolve) => {
        closing = true;
        cloud?.stop();
        failed?.stop();
        const written = supervisor.close();
        void runs.close();
        generator.close();
        infos.close();
        readiness.close();
        manager.stopWatching();
        server.closeAllConnections?.();
        server.close(() => void written.then(resolve));
      }),
  };
}
