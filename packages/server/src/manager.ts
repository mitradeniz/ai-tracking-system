import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  computeBoard,
  createEmptyProject,
  EditError,
  removeAgentFromFile,
  removePromptFromFile,
  removeTaskFromFile,
  updateProjectInfoInFile,
  upsertAgentInFile,
  upsertPromptInFile,
  upsertTaskInFile,
  EventSchema,
  FILE_EXTENSION,
  heldElsewhere,
  inOrder,
  newEventId,
  nextTasksFor,
  parseProjectFile,
  parseReports,
  renderBootstrapPrompt,
  renderPrompt,
  renderTaskPrompt,
  reportToEvent,
  serializeBoard,
  serializeProject,
  type AgentChange,
  type Board,
  type BoardSnapshot,
  type EventSource,
  type Issue,
  type ProjectFile,
  type ProjectInfoInput,
  type PromptInput,
  type TaskInput,
  type Report,
  type TrackEvent,
} from "@aitrack/core";
import { archiveInboxFile, discoverInboxes, readInbox, type Inbox } from "./inbox.ts";
import { shq } from "./runners/terminal.ts";
import { insideFolder, projectKey, Store, writeFileAtomic, type RegistryEntry } from "./store.ts";


export interface ProjectHandle extends RegistryEntry {
  project: ProjectFile | null;
  issues: Issue[];
  mtimeMs: number;
  /** What happened on this computer. */
  events: TrackEvent[];
  /** What happened on other computers that have the project, as they signed it (cloud version). */
  others: TrackEvent[];
  inboxes: Inbox[];
}

/** All that happened to a project's tasks, wherever it did. */
const allEvents = (h: ProjectHandle): TrackEvent[] => (h.others.length ? [...h.events, ...h.others] : h.events);

export interface ProjectSummary {
  key: string;
  filePath: string;
  addedAt: string;
  pinned: boolean;
  id: string | null;
  name: string;
  ok: boolean;
  errors: number;
  counts: BoardSnapshot["counts"] | null;
}

export interface ProjectDetail extends ProjectSummary {
  project: Omit<ProjectFile, "state"> | null;
  issues: Issue[];
  board: BoardSnapshot | null;
  events: TrackEvent[];
  inboxDirs: string[];
  serverUrl: string;
}

export interface ReportResult {
  key: string;
  task: string;
  status: string;
  next: { id: string; title: string }[];
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const UI_EVENT_TYPES = new Set(["dispatched", "started", "progress", "blocked", "review", "done", "approved", "failed", "reopened", "note"]);

export interface ChatFiles {
  tell: string;
  keyFile: string;
  /** What a chat the tracker starts shows that it is this one (control.ts). */
  token?: (project: string, chat: string) => string;
}

/** The variable with it, for the program of that chat only: the project's key here and the token. */
export const chatTokenEnv = (chats: ChatFiles | undefined, project: string, chat: string): { AITRACK_CHAT_TOKEN?: string } =>
  chats?.token ? { AITRACK_CHAT_TOKEN: `${project}.${chats.token(project, chat)}` } : {};

/** A task with this status is with a chat. */
const isBusy = (status: string | undefined) => status === "dispatched" || status === "in_progress" || status === "blocked" || status === "review";

export class ProjectManager extends EventEmitter {
  private handles = new Map<string, ProjectHandle>();
  private timer: NodeJS.Timeout | null = null;
  private lastInboxDiscovery = 0;
  serverUrl = "http://127.0.0.1:4317";
  /** What chats and hooks tell the tracker with: the program (tell.ts), and the file with its key. Never the key itself. */
  chats?: ChatFiles;

  /** What a chat reports with: the report follows it. */
  get reportCommand(): string | undefined {
    return this.chats && this.reportWith(this.chats);
  }

  reportWith(chats: ChatFiles): string {
    return `${shq(chats.tell)} report --server ${this.serverUrl}`;
  }

  constructor(readonly store: Store) {
    super();
  }

  async init(): Promise<void> {
    for (const entry of await this.store.readRegistry()) {
      const handle = await this.load(entry);
      this.handles.set(entry.key, handle);
    }
    await this.refreshInboxDirs();
  }

  /** Starts polling project files and report inboxes. */
  startWatching(intervalMs = 1500): void {
    if (this.timer) return;
    const tick = async () => {
      try {
        await this.checkFiles();
        // Worktrees are looked up with git; once a minute is enough.
        if (Date.now() - this.lastInboxDiscovery > 60_000) await this.refreshInboxDirs();
        await this.pollInboxes();
      } catch (e) {
        this.emit("warning", e);
      }
    };
    this.timer = setInterval(() => void tick(), intervalMs);
    this.timer.unref?.();
  }

  stopWatching(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async load(entry: RegistryEntry, known?: Pick<ProjectHandle, "events" | "others">): Promise<ProjectHandle> {
    let text = "";
    let mtimeMs = 0;
    try {
      text = await readFile(entry.filePath, "utf8");
      mtimeMs = (await stat(entry.filePath)).mtimeMs;
    } catch (e) {
      return {
        ...entry,
        project: null,
        issues: [{ level: "error", path: "", message: `Cannot read ${entry.filePath}: ${(e as Error).message}` }],
        mtimeMs: 0,
        ...(await this.happened(entry.key, known)),
        inboxes: [],
      };
    }
    const { project, issues } = parseProjectFile(text);
    return { ...entry, project, issues, mtimeMs, ...(await this.happened(entry.key, known)), inboxes: [] };
  }

  /** The events of a project: the ones in memory, or what the files say. */
  private async happened(key: string, known?: Pick<ProjectHandle, "events" | "others">): Promise<Pick<ProjectHandle, "events" | "others">> {
    return known ? { events: known.events, others: known.others } : { events: await this.store.readEvents(key), others: await this.store.readOthers(key) };
  }

  private async checkFiles(): Promise<void> {
    for (const handle of this.handles.values()) {
      let mtimeMs = 0;
      try {
        mtimeMs = (await stat(handle.filePath)).mtimeMs;
      } catch {
        mtimeMs = 0;
      }
      if (mtimeMs !== handle.mtimeMs) await this.reload(handle.key);
    }
  }

  private async refreshInboxDirs(): Promise<void> {
    this.lastInboxDiscovery = Date.now();
    for (const handle of this.handles.values()) {
      if (!handle.project) continue;
      handle.inboxes = discoverInboxes(
        handle.filePath,
        handle.project.settings.inboxDir,
        handle.project.settings.repoPath,
      );
    }
  }

  /** Report files that could not be put away, and when each was written. */
  private readonly stuck = new Map<string, number>();

  async pollInboxes(): Promise<number> {
    let processed = 0;
    const seen = new Set<string>();
    for (const handle of this.handles.values()) {
      for (const inbox of handle.inboxes) {
        if (seen.has(inbox.dir)) continue;
        seen.add(inbox.dir);
        for (const { file, text, at } of await readInbox(inbox)) {
          if (this.stuck.get(file) === at) continue;
          const { reports, errors } = parseReports(text);
          const failures: string[] = [...errors];
          for (const report of reports) {
            try {
              await this.recordReport(report, "file", handle.key);
            } catch (e) {
              failures.push((e as Error).message);
            }
          }
          const ok = reports.length > 0 && failures.length === 0;
          try {
            await archiveInboxFile(inbox, file, ok, failures.join("\n") || (reports.length === 0 ? "No report found." : undefined));
          } catch (e) {
            // It was read, and lies there still: not again and again.
            this.stuck.set(file, at);
            this.emit("warning", e);
          }
          processed += 1;
        }
      }
    }
    return processed;
  }

  list(): ProjectSummary[] {
    return this.ordered().map((h) => this.summary(h));
  }

  /** Pinned projects first; then the order the user chose; then the order they were added in. */
  private ordered(): ProjectHandle[] {
    const rank = (h: ProjectHandle) => (h.order === undefined ? Number.MAX_SAFE_INTEGER : h.order);
    return [...this.handles.values()].sort(
      (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || rank(a) - rank(b) || a.addedAt.localeCompare(b.addedAt),
    );
  }

  async setPinned(key: string, pinned: boolean): Promise<ProjectSummary[]> {
    const h = this.get(key);
    h.pinned = pinned || undefined;
    await this.persistRegistry();
    this.changed(key);
    return this.list();
  }

  /** Puts the projects in the given order; keys not listed keep their place after them. */
  async reorder(keys: string[]): Promise<ProjectSummary[]> {
    const listed = keys.filter((k) => this.handles.has(k));
    const rest = this.ordered()
      .map((h) => h.key)
      .filter((k) => !listed.includes(k));
    [...listed, ...rest].forEach((k, i) => (this.handles.get(k)!.order = i));
    await this.persistRegistry();
    for (const k of listed) this.changed(k);
    return this.list();
  }

  private summary(h: ProjectHandle): ProjectSummary {
    const board = h.project ? this.boardOf(h, h.project) : null;
    return {
      ...this.named(h),
      filePath: h.filePath,
      addedAt: h.addedAt,
      pinned: Boolean(h.pinned),
      ok: Boolean(h.project) && !h.issues.some((i) => i.level === "error"),
      errors: h.issues.filter((i) => i.level === "error").length,
      counts: board ? board.counts : null,
    };
  }

  /** What happened to each project, oldest first, and the board made of it. */
  private readonly made = new Map<string, { of: Pick<ProjectHandle, "events" | "others">; events: number; others: number; all: TrackEvent[]; project?: ProjectFile; board?: Board }>();

  /**
   * All that happened to a project's tasks, wherever it did, oldest first. Events are only ever added to the two lists,
   * mostly one that is newer than all before it: that goes to the end, and a long log is not put in order again.
   */
  private happenedOf(h: ProjectHandle) {
    const [events, others] = [h.events.length, h.others.length];
    let m = this.made.get(h.key);
    if (m && m.of.events === h.events && m.of.others === h.others) {
      if (m.events === events && m.others === others) return m;
      const fresh = [...h.events.slice(m.events), ...h.others.slice(m.others)];
      let last = m.all.at(-1)?.ts ?? "";
      if (fresh.every((e) => e.ts > last && ((last = e.ts), true))) {
        m.all.push(...fresh);
        m.events = events;
        m.others = others;
        m.board = undefined;
        return m;
      }
    }
    m = { of: { events: h.events, others: h.others }, events, others, all: [...inOrder(allEvents(h))] };
    this.made.set(h.key, m);
    return m;
  }

  /**
   * The board of a project as it is now. It is asked for many times a second (a hook of a chat, a screen, what goes to
   * the phone), and with a long log it takes tens of milliseconds, in which the window does not move: so it is made
   * only when something changed. Nobody has to say that it did: a plan that was read again is another object, and an
   * event that came is one more. All who ask get the same board: it is not to be changed.
   */
  private boardOf(h: ProjectHandle, project: ProjectFile): Board {
    const m = this.happenedOf(h);
    if (!m.board || m.project !== project) {
      m.board = this.compute(project, m.all);
      m.project = project;
    }
    return m.board;
  }

  /** Apart, so that a test can count how often it is done. */
  protected compute(project: ProjectFile, events: TrackEvent[]): Board {
    return computeBoard(project, events);
  }

  private get(key: string): ProjectHandle {
    const h = this.handles.get(key);
    if (!h) throw new HttpError(404, `Unknown project "${key}"`);
    return h;
  }

  private requireProject(h: ProjectHandle): ProjectFile {
    if (!h.project) throw new HttpError(409, `Project file has errors: ${h.issues[0]?.message ?? "unknown"}`);
    return h.project;
  }

  /** The open projects as the list shows them, without how far they are: that takes their boards. */
  names(): Array<{ key: string; id: string | null; name: string }> {
    return this.ordered().map((h) => this.named(h));
  }

  private named(h: ProjectHandle): { key: string; id: string | null; name: string } {
    return { key: h.key, id: h.project?.project.id ?? null, name: h.project?.project.name ?? path.basename(h.filePath) };
  }

  /** Where a project's plan is, and the plan; null while it cannot be read. */
  plan(key: string): { filePath: string; project: ProjectFile | null } {
    const { filePath, project } = this.get(key);
    return { filePath, project };
  }

  /** Keys of the open projects. */
  keys(): string[] {
    return [...this.handles.keys()];
  }

  /** The parsed project and its live board, for the agent runners. */
  context(key: string): { key: string; filePath: string; project: ProjectFile; board: Board } {
    const h = this.get(key);
    const project = this.requireProject(h);
    return { key, filePath: h.filePath, project, board: this.boardOf(h, project) };
  }

  detail(key: string): ProjectDetail {
    const h = this.get(key);
    const board = h.project ? this.boardOf(h, h.project) : null;
    let project: Omit<ProjectFile, "state"> | null = null;
    if (h.project) {
      const { state: _state, ...rest } = h.project;
      project = rest;
    }
    return {
      ...this.summary(h),
      project,
      issues: h.issues,
      board: board ? serializeBoard(board) : null,
      events: this.happenedOf(h).all.slice(-2000),
      inboxDirs: h.inboxes.map((i) => i.dir),
      serverUrl: this.serverUrl,
    };
  }

  async addProject(filePath: string): Promise<ProjectSummary> {
    const abs = path.resolve(filePath);
    if (!existsSync(abs)) throw new HttpError(400, `File not found: ${abs}`);
    const key = projectKey(abs);
    if (!this.handles.has(key)) {
      const entry: RegistryEntry = { key, filePath: abs, addedAt: new Date().toISOString() };
      const handle = await this.load(entry);
      // Import events embedded in the file (an exported snapshot) that the log does not have yet.
      if (handle.project?.state?.events.length) {
        const known = new Set(allEvents(handle).map((e) => e.id));
        const fresh = handle.project.state.events.filter((e) => !known.has(e.id)).map((e) => ({ ...e }));
        await this.store.appendEvents(key, fresh);
        handle.events.push(...fresh);
      }
      this.handles.set(key, handle);
      await this.persistRegistry();
      await this.refreshInboxDirs();
      this.changed(key);
    }
    return this.summary(this.get(key));
  }

  /**
   * Writes a new project file and opens it: either the given file text (from the wizard's AI step,
   * checked first) or an empty project with the given chats.
   */
  async createProject(
    filePath: string,
    input: { id: string; name: string; language?: "en" | "tr"; agents?: Array<{ id: string; name: string; tool?: string; role?: string }>; text?: string },
  ): Promise<ProjectSummary> {
    let abs = path.resolve(filePath);
    if (!abs.endsWith(FILE_EXTENSION)) abs += FILE_EXTENSION;
    if (existsSync(abs)) throw new HttpError(409, `File already exists: ${abs}`);
    let text: string;
    if (input.text !== undefined) {
      const { project, issues } = parseProjectFile(input.text);
      const errors = issues.filter((i) => i.level === "error");
      if (!project || errors.length > 0) throw new HttpError(400, `The project file has errors: ${errors.map((e) => e.message).join("; ")}`);
      text = input.text.endsWith("\n") ? input.text : `${input.text}\n`;
    } else {
      let project: ProjectFile;
      try {
        project = createEmptyProject(input.id, input.name, { language: input.language, agents: input.agents });
      } catch (e) {
        throw new HttpError(400, `Invalid project: ${(e as Error).message}`);
      }
      const { issues } = parseProjectFile(serializeProject(project));
      const errors = issues.filter((i) => i.level === "error");
      if (errors.length > 0) throw new HttpError(400, errors.map((e) => e.message).join("; "));
      text = serializeProject(project);
    }
    await writeFileAtomic(abs, text);
    return this.addProject(abs);
  }

  async removeProject(key: string): Promise<void> {
    this.get(key);
    this.handles.delete(key);
    this.made.delete(key);
    await this.persistRegistry();
    this.changed(key);
  }

  async reload(key: string): Promise<void> {
    const h = this.get(key);
    let next = await this.load(h, h);
    // An editor or another program may still be writing the file: read it again a moment later
    // before replacing a good plan with errors, so the board does not vanish for a second.
    if (h.project && !next.project) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      next = await this.load(h, h);
    }
    next.inboxes = h.inboxes;
    this.handles.set(key, next);
    if (next.project) {
      next.inboxes = discoverInboxes(next.filePath, next.project.settings.inboxDir, next.project.settings.repoPath);
    }
    this.changed(key);
  }

  /** Adds or updates a chat in the project file on disk. */
  async saveAgent(key: string, change: AgentChange): Promise<ProjectSummary> {
    await this.editFile(key, (text) => upsertAgentInFile(text, change));
    return this.summary(this.get(key));
  }

  /** Removes a chat from the project file on disk; its tasks move to `reassignTo`. */
  async removeAgent(key: string, agentId: string, reassignTo?: string): Promise<ProjectSummary> {
    const h = this.get(key);
    const project = this.requireProject(h);
    const board = this.boardOf(h, project);
    const holding = board.agents.find((a) => a.agent.id === agentId)?.holding ?? [];
    if (holding.length > 0) {
      throw new HttpError(409, `This chat is still working on ${holding.join(", ")}. Mark those tasks done, failed or reopened first.`);
    }
    await this.editFile(key, (text) => removeAgentFromFile(text, agentId, reassignTo));
    return this.summary(this.get(key));
  }

  /** Adds or changes a task in the project file on disk. */
  async saveTask(key: string, input: TaskInput, mode: "create" | "update"): Promise<ProjectSummary> {
    await this.editFile(key, (text) => upsertTaskInFile(text, input, mode));
    return this.summary(this.get(key));
  }

  /** Removes a task; tasks that depended on it take over its dependencies. */
  async removeTask(key: string, taskId: string): Promise<ProjectSummary> {
    const h = this.get(key);
    const project = this.requireProject(h);
    const status = this.boardOf(h, project).byId.get(taskId)?.status;
    if (isBusy(status)) {
      throw new HttpError(409, `${taskId} is with a chat right now. Mark it done, failed or reopen it before removing it.`);
    }
    await this.editFile(key, (text) => removeTaskFromFile(text, taskId));
    return this.summary(this.get(key));
  }

  async savePrompt(key: string, input: PromptInput, mode: "create" | "update"): Promise<ProjectSummary> {
    await this.editFile(key, (text) => upsertPromptInFile(text, input, mode));
    return this.summary(this.get(key));
  }

  async removePrompt(key: string, promptId: string): Promise<ProjectSummary> {
    await this.editFile(key, (text) => removePromptFromFile(text, promptId));
    return this.summary(this.get(key));
  }

  /**
   * Replaces the plan of a project that has no tasks yet with a new file (the "Plan with AI" step
   * for an empty project). The project keeps its id and name.
   */
  replacePlan(key: string, text: string): Promise<ProjectSummary> {
    return this.oneByOne(key, () => this.replaced(key, text));
  }

  private async replaced(key: string, text: string): Promise<ProjectSummary> {
    const h = this.get(key);
    const current = this.requireProject(h);
    if (current.tasks.length > 0) throw new HttpError(409, "This project already has tasks; add new ones one by one instead.");
    const { project, issues } = parseProjectFile(text);
    const errors = issues.filter((i) => i.level === "error");
    if (!project || errors.length > 0) throw new HttpError(400, `The project file has errors: ${errors.map((e) => e.message).join("; ")}`);
    if (project.project.id !== current.project.id) throw new HttpError(400, `The project id must stay "${current.project.id}".`);
    await writeFileAtomic(h.filePath, text.endsWith("\n") ? text : `${text}\n`);
    await this.reload(key);
    return this.summary(this.get(key));
  }

  async saveInfo(key: string, input: ProjectInfoInput): Promise<ProjectSummary> {
    // A folder picked in the app is absolute; the file keeps it relative to itself, so the plan
    // still works from another clone or another computer.
    const repoPath = input.repoPath?.trim();
    if (repoPath && path.isAbsolute(repoPath)) {
      const rel = path.relative(path.dirname(this.get(key).filePath), repoPath);
      input = { ...input, repoPath: path.isAbsolute(rel) ? repoPath : (rel || ".").split(path.sep).join("/") };
    }
    await this.editFile(key, (text) => updateProjectInfoInFile(text, input));
    return this.summary(this.get(key));
  }

  /** Writes what the person approved so that several computers can work on the plan (cowork.ts). "statusOf": as on the board now. */
  async saveSplit(key: string, edit: (text: string, statusOf: (task: string) => string | undefined) => string): Promise<void> {
    await this.editFile(key, (text) => {
      const { board } = this.context(key);
      return edit(text, (id) => board.byId.get(id)?.status);
    });
  }

  private editFile(key: string, edit: (text: string) => string): Promise<void> {
    return this.oneByOne(key, () => this.edited(key, edit));
  }

  private readonly edits = new Map<string, Promise<unknown>>();
  /** One change of a project's file after the other: each is made to what the one before it wrote. */
  private oneByOne<T>(key: string, work: () => Promise<T>): Promise<T> {
    const next = (this.edits.get(key) ?? Promise.resolve()).then(work);
    this.edits.set(key, next.catch(() => undefined));
    return next;
  }

  /** The project's file as it is on the disk. */
  planText(key: string): Promise<string> {
    return readFile(this.get(key).filePath, "utf8");
  }

  /**
   * Writes a plan that another computer changed too (cloud/plans.ts). "work" makes it of the text that is there, or
   * undefined: nothing to write. It is asked again when the file changed meanwhile, in an editor or by a chat.
   */
  editPlan(key: string, work: (text: string) => Promise<string | undefined>): Promise<void> {
    return this.oneByOne(key, async () => {
      const { filePath } = this.get(key);
      for (let text = await readFile(filePath, "utf8"); ; ) {
        const next = await work(text);
        const now = await readFile(filePath, "utf8");
        if (now !== text) {
          text = now;
          continue;
        }
        if (next === undefined || next === text) return;
        await writeFileAtomic(filePath, next);
        return this.reload(key);
      }
    });
  }

  /** Whether an event is here, of this computer or another. */
  hasEvent(key: string, id: string): boolean {
    return allEvents(this.get(key)).some((e) => e.id === id);
  }

  /** The tasks that are with a chat: they are not taken out of the plan. */
  busyTasks(key: string): Set<string> {
    const h = this.get(key);
    return new Set(h.project ? this.boardOf(h, h.project).tasks.filter((v) => isBusy(v.status)).map((v) => v.task.id) : []);
  }

  private async edited(key: string, edit: (text: string) => string): Promise<void> {
    const h = this.get(key);
    const text = await readFile(h.filePath, "utf8");
    let next: string;
    try {
      next = edit(text);
    } catch (e) {
      if (e instanceof EditError) {
        const status = e.code === "not_found" ? 404 : e.code.startsWith("invalid_") && e.code !== "invalid_file" && e.code !== "invalid_result" ? 400 : 409;
        throw new HttpError(status, e.message);
      }
      throw e;
    }
    if (next !== text) await writeFileAtomic(h.filePath, next);
    await this.reload(key);
  }

  private async persistRegistry(): Promise<void> {
    await this.store.writeRegistry(
      this.ordered().map(({ key, filePath, addedAt, pinned, order }) => ({
        key,
        filePath,
        addedAt,
        ...(pinned ? { pinned: true } : {}),
        ...(order !== undefined ? { order } : {}),
      })),
    );
  }

  private changed(key: string): void {
    this.emit("changed", { key });
  }

  /**
   * Marks one of a task's reported problems resolved or ignored, or opens it again. Recorded as a
   * note with the task's updated problem list, so the log keeps who closed what and when.
   */
  async setIssueState(
    key: string,
    taskId: string,
    target: { index?: number; title: string; state: "resolved" | "ignored" | "open" },
  ): Promise<TrackEvent> {
    return this.setIssueStates(key, taskId, [target], target.state);
  }

  /** Marks proposed tasks added to the plan (as which task), ignored, or open again, in one event. */
  async setProposalStates(
    key: string,
    updates: Array<{ id: string; state: "open" | "added" | "ignored"; task?: string }>,
    source: EventSource = "ui",
  ): Promise<TrackEvent> {
    const { board } = this.context(key);
    const known = new Map(board.proposals.map((p) => [p.id, p]));
    const valid = updates.filter((u) => known.has(u.id));
    if (!valid.length) throw new HttpError(409, "Those proposed tasks are no longer there.");
    const what = valid.map((u) => `${known.get(u.id)!.title} → ${u.state === "added" ? (u.task ?? "added") : u.state}`).join("; ");
    const first = known.get(valid[0]!.id)!;
    return this.addEvent(key, { type: "note", task: first.from, message: `Proposed tasks: ${what}`.slice(0, 2000), proposals: valid }, source);
  }

  /** Resolves, ignores or reopens several problems of a task at once, in one event. */
  async setIssueStates(
    key: string,
    taskId: string,
    targets: Array<{ index?: number; title: string }>,
    state: "resolved" | "ignored" | "open",
  ): Promise<TrackEvent> {
    const { board } = this.context(key);
    const view = board.tasks.find((t) => t.task.id === taskId);
    if (!view) throw new HttpError(404, `Unknown task "${taskId}"`);
    if (targets.length === 0) throw new HttpError(400, "No problem given.");
    const issues = view.runtime.issues.map((i) => ({ ...i }));
    const titles: string[] = [];
    const taken = new Set<number>();
    for (const target of targets) {
      // The index the app saw, unless the list changed since; then the first problem with that title.
      const at =
        target.index !== undefined && issues[target.index]?.title === target.title && !taken.has(target.index)
          ? target.index
          : issues.findIndex((i, n) => i.title === target.title && !taken.has(n));
      if (at < 0) throw new HttpError(409, "That problem is no longer reported for this task.");
      taken.add(at);
      const issue = issues[at]!;
      if (state === "open") delete issue.state;
      else issue.state = state;
      titles.push(issue.title);
    }
    const verb = state === "open" ? "reopened" : state;
    const message = titles.length === 1 ? `Problem ${verb}: ${titles[0]}` : `${titles.length} problems ${verb}: ${titles.join("; ")}`;
    return this.addEvent(key, { type: "note", task: taskId, message: message.slice(0, 2000), issues }, "ui");
  }

  /** The name of the computer a task was sent to that has not said yet whether its chat began it (cloud version); "" when none is known. */
  sentTo: (key: string, task: string) => string | undefined = () => undefined;
  /** The person lets such a task go: they reopened it here. */
  takenBack: (key: string, task: string) => Promise<void> = async () => undefined;

  /** Refused while a chat on another computer has the task, or may have it: only that computer moves it on. Reopening it lets it go. */
  refuseElsewhere(key: string, task: string): void {
    const view = this.context(key).board.byId.get(task);
    const asked = this.sentTo(key, task);
    if (asked !== undefined) throw new HttpError(409, `${task} was sent to another computer${asked && ` (${asked})`}, and it is not known yet whether it began there. Wait for its answer, or take the task back first.`);
    if (view && heldElsewhere(view.runtime)) throw new HttpError(409, `${task} is with a chat on another computer. Go on with it there, or reopen it here first: then this computer can take it.`);
  }

  /** "now": when it was, for one that is written down later than it happened. */
  async addEvent(key: string, input: Record<string, unknown>, source: EventSource, now = new Date()): Promise<TrackEvent> {
    const h = this.get(key);
    const project = this.requireProject(h);
    const type = String(input.type ?? "");
    if (!UI_EVENT_TYPES.has(type)) throw new HttpError(400, `Unknown event type "${type}"`);
    const task = String(input.task ?? "");
    if (!project.tasks.some((t) => t.id === task)) throw new HttpError(400, `Unknown task "${task}"`);
    // The person sets a status by hand. Another computer's chat has the task: what is written here would not count.
    if (source === "ui" && !["note", "reopened", "approved"].includes(type)) this.refuseElsewhere(key, task);
    // Waiting for tasks that wait for it (through their waits or the plan) would leave all of them stuck.
    if (type === "blocked" && Array.isArray(input.waitingFor) && input.waitingFor.length) {
      const round = this.waitCycle(key, task, input.waitingFor.map(String));
      if (round) throw new HttpError(409, `${task} would wait in a circle: ${round.join(" → ")}. None of these would go on by itself; let the task that comes first in the plan go on instead.`);
    }
    const parsed = EventSchema.safeParse({
      id: newEventId(now),
      ts: now.toISOString(),
      task,
      type,
      agent: input.agent ? String(input.agent) : undefined,
      message: input.message ? String(input.message) : undefined,
      reason: input.reason ? String(input.reason) : undefined,
      pr: input.pr ? String(input.pr) : undefined,
      verify: input.verify ? String(input.verify) : undefined,
      issues: Array.isArray(input.issues) ? input.issues : undefined,
      waitingFor: Array.isArray(input.waitingFor) ? input.waitingFor : undefined,
      proposals: Array.isArray(input.proposals) ? input.proposals : undefined,
      source,
    });
    if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => i.message).join("; "));
    if (source === "ui" && type === "reopened") await this.takenBack(key, task);
    await this.store.appendEvents(key, [parsed.data]);
    h.events.push(parsed.data);
    this.changed(key);
    this.emit("activity", { key, event: parsed.data, projectName: project.project.name });
    return parsed.data;
  }

  /**
   * Takes what other computers did, as they signed it (cloud/others.ts). An event that is here already, from this
   * computer or another, is not taken again. Returns how many were new.
   */
  async addOthers(key: string, events: TrackEvent[]): Promise<number> {
    const h = this.get(key);
    const known = new Set(allEvents(h).map((e) => e.id));
    const fresh = events.filter((e) => e.origin !== undefined && !known.has(e.id) && known.add(e.id));
    if (!fresh.length) return 0;
    await this.store.appendOthers(key, fresh);
    // Looked up again: the plan may have been read anew meanwhile.
    this.handles.get(key)?.others.push(...fresh);
    this.changed(key);
    return fresh.length;
  }

  /** Records a report from an agent. Finds the project by id, by key, or by the task id. */
  async recordReport(report: Report, source: EventSource, preferKey?: string): Promise<ReportResult> {
    const candidates = [...this.handles.values()].filter((h) => h.project);
    let target: ProjectHandle | undefined;
    const hasTask = (h: ProjectHandle) => Boolean(h.project?.tasks.some((t) => t.id === report.task));
    if (preferKey) {
      const h = this.handles.get(preferKey);
      if (h && hasTask(h) && (!report.project || h.project?.project.id === report.project)) target = h;
    }
    if (!target && report.project) {
      target = candidates.find((h) => (h.project?.project.id === report.project || h.key === report.project) && hasTask(h));
    }
    if (!target && !report.project) {
      const matches = candidates.filter(hasTask);
      if (matches.length > 1) {
        throw new HttpError(409, `Task "${report.task}" exists in several projects; add "project" to the report.`);
      }
      target = matches[0];
    }
    if (!target) {
      throw new HttpError(404, `No open project has task "${report.task}"${report.project ? ` (project "${report.project}")` : ""}.`);
    }
    const event = reportToEvent(report, source);
    // A chat that would wait for tasks that wait for it: those waits are left out (it waits for the person).
    let circle: string[] | null = null;
    if (event.type === "blocked" && event.waitingFor?.length) {
      const keep = event.waitingFor.filter((id) => {
        const round = this.waitCycle(target!.key, report.task, [id]);
        if (round) circle = round;
        return !round;
      });
      event.waitingFor = keep.length ? keep : undefined;
    }
    await this.store.appendEvents(target.key, [event]);
    target.events.push(event);
    this.changed(target.key);
    this.emit("activity", { key: target.key, event, projectName: target.project?.project.name });
    // What the chat checked is kept for the other chats (the runners listen).
    if (report.facts?.length) this.emit("facts", { key: target.key, task: report.task, agent: report.agent, facts: report.facts });
    if (event.type === "blocked" && event.waitingFor?.length) {
      await this.addWaitDependencies(target.key, report.task, event.waitingFor).catch((e) => this.emit("warning", e));
    }
    if (circle) {
      await this.addEvent(target.key, { type: "note", task: report.task, message: `Not waiting in a circle: ${(circle as string[]).join(" → ")}. That wait was left out.` }, "runner").catch(() => undefined);
    }

    const project = target.project as ProjectFile;
    const board = this.boardOf(target, project);
    const agent = report.agent ?? board.byId.get(report.task)?.runtime.agent ?? project.tasks.find((t) => t.id === report.task)?.agent;
    const next = agent ? nextTasksFor(board, agent).map((v) => ({ id: v.task.id, title: v.task.title })) : [];
    return { key: target.key, task: report.task, status: board.byId.get(report.task)?.status ?? "unknown", next };
  }

  /**
   * A chat stopped a task until other tasks are done: those become dependencies of the task in the
   * plan, so it is not sent too early next time. One that would make a cycle is left out.
   */
  /**
   * How a task would wait for itself if it waited for these tasks: their own waits and their plan
   * dependencies lead back to it (none of them would go on by itself). Null when they do not.
   */
  waitCycle(key: string, taskId: string, ids: string[]): string[] | null {
    const { board } = this.context(key);
    const waitsOn = (id: string): string[] => {
      const v = board.byId.get(id);
      if (!v || v.status === "done") return [];
      const parked = v.reasons.find((r) => r.kind === "waiting_for");
      const w = parked?.kind === "waiting_for" ? parked.tasks : [];
      const deps = v.task.dependsOn.filter((d) => board.byId.has(d) && board.byId.get(d)!.status !== "done");
      return [...new Set([...w, ...deps])];
    };
    for (const start of ids) {
      const prev = new Map<string, string>([[start, taskId]]);
      const queue = [start];
      while (queue.length) {
        const n = queue.shift()!;
        if (n === taskId) {
          const back: string[] = [];
          for (let cur = prev.get(taskId)!; cur !== taskId && back.length < 50; cur = prev.get(cur)!) back.push(cur);
          return [taskId, ...back.reverse(), taskId];
        }
        for (const m of waitsOn(n)) {
          if (prev.has(m) && m !== taskId) continue;
          if (m === taskId && prev.has(taskId)) continue;
          prev.set(m, n);
          queue.push(m);
        }
      }
    }
    return null;
  }

  async addWaitDependencies(key: string, taskId: string, ids: string[]): Promise<string[]> {
    const added: string[] = [];
    for (const id of ids) {
      const project = this.get(key).project;
      const task = project?.tasks.find((t) => t.id === taskId);
      if (!project || !task || id === taskId || task.dependsOn.includes(id) || !project.tasks.some((t) => t.id === id)) continue;
      try {
        await this.saveTask(key, { id: task.id, title: task.title, agent: task.agent, dependsOn: [...task.dependsOn, id] }, "update");
        added.push(id);
      } catch {
        // A cycle, or a file that cannot be written: the wait still works without it.
      }
    }
    if (added.length) {
      await this.addEvent(key, { type: "note", task: taskId, message: `Added to the plan: ${taskId} now waits for ${added.join(", ")}.` }, "runner");
    }
    return added;
  }

  async paste(key: string, text: string): Promise<{ recorded: number; errors: string[] }> {
    const { reports, errors } = parseReports(text);
    let recorded = 0;
    for (const r of reports) {
      try {
        await this.recordReport(r, "paste", key);
        recorded += 1;
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    if (reports.length === 0 && errors.length === 0) errors.push("No aitrack-report block found.");
    return { recorded, errors };
  }

  taskPrompt(key: string, taskId: string, agentId?: string): string {
    const project = this.requireProject(this.get(key));
    if (!project.tasks.some((t) => t.id === taskId)) throw new HttpError(404, `Unknown task "${taskId}"`);
    return renderTaskPrompt(project, taskId, { serverUrl: this.serverUrl, reportCommand: this.reportCommand, agentId });
  }

  bootstrapPrompt(key: string, agentId: string): string {
    const project = this.requireProject(this.get(key));
    if (!project.agents.some((a) => a.id === agentId)) throw new HttpError(404, `Unknown agent "${agentId}"`);
    return renderBootstrapPrompt(project, agentId);
  }

  libraryPrompt(key: string, promptId: string): string {
    const project = this.requireProject(this.get(key));
    if (!project.prompts[promptId]) throw new HttpError(404, `Unknown prompt "${promptId}"`);
    return renderPrompt(project, promptId);
  }

  next(key: string, agentId: string): { tasks: { id: string; title: string }[]; prompt: string | null } {
    const project = this.requireProject(this.get(key));
    const board = this.boardOf(this.get(key), project);
    const tasks = nextTasksFor(board, agentId).map((v) => ({ id: v.task.id, title: v.task.title }));
    const first = tasks[0];
    return { tasks, prompt: first ? this.taskPrompt(key, first.id, agentId) : null };
  }

  exportText(key: string, includeState: boolean): { fileName: string; text: string } {
    const h = this.get(key);
    const project = this.requireProject(h);
    // Whoever opens it has none of these computers: there it is all what happened.
    const text = serializeProject(project, includeState ? { events: allEvents(h).map(({ origin: _origin, ...e }) => e) } : {});
    return { fileName: `${project.project.id}${FILE_EXTENSION}`, text };
  }

  async exportTo(key: string, target: string, includeState: boolean): Promise<string> {
    const abs = path.resolve(target);
    if (!abs.endsWith(FILE_EXTENSION) && !abs.endsWith(".json")) {
      throw new HttpError(400, `Export target must end with ${FILE_EXTENSION} or .json`);
    }
    // Its files say what this computer allows, and one written over would say something else.
    if (await insideFolder(this.store.dataDir, abs)) throw new HttpError(400, "That is the tracker's own data folder. Choose another place for the export.");
    const { text } = this.exportText(key, includeState);
    await writeFileAtomic(abs, text);
    return abs;
  }
}
