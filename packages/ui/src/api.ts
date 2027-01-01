import type { AccessLevel, Answered, Architecture, AskedThere, AwayWait, BoardSnapshot, CoworkBlock, HeldChange, IntegrationPlan, Issue, PlaceWhy, ProjectFile, ProjectInfoState, ReadyCheck, SplitChange, SplitDropped, Suggestion, TogetherWait, TrackEvent, Vitals, WatchedThere } from "@aitrack/core";

export type PlanChoice = "mine" | "theirs" | "both";
/** A change to the shared plan made here that did not go together with another computer's: "now" is this one's, "there" what is in the plan. */
export interface PlanQuestion extends HeldChange {
  id: string;
  since: string;
  /** The other computer, when it is trusted here. */
  name?: string;
  there?: unknown;
  choices: PlanChoice[];
}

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

export interface AgentPayload {
  id: string;
  name: string;
  tool?: string;
  role?: string;
  maxParallel?: number;
  bootstrapPrompts?: string[];
}

export type ProviderId = "codex" | "claude" | "copilot" | "antigravity" | "gemini" | "cursor" | "deepseek" | "custom";
export type RunnerProvider = ProviderId | "manual";

/** Settings the person can lock against the manager, each on its own. */
export const LOCK_FIELDS = ["model", "effort", "access", "steps", "terminal", "session"] as const;
export type LockField = (typeof LOCK_FIELDS)[number];

/** How a chat is run on this computer. Kept by the local tracker, never in the project file. */
export interface ChatRunner {
  provider: RunnerProvider;
  /** The settings the person locked: the manager and its optimize pass do not change them. */
  locks?: LockField[];
  /** Claude Code with "edit files": the usual work commands run without asking (default on). */
  workCommands?: boolean;
  /** Claude Code with "edit files": auto mode approves routine steps and blocks risky ones (default on). */
  autoPermissions?: boolean;
  /** Claude Code: other folders the chat may use, one absolute path per line. */
  extraDirs?: string;
  /** Claude Code on macOS: runs open in a Terminal window as interactive sessions (computer use works there). */
  terminal?: boolean;
  /** The app those runs open in (default "Terminal"). */
  terminalApp?: string;
  workdir?: string;
  model?: string;
  effort?: string;
  access: "readonly" | "edit" | "full";
  session: "keep" | "perTask";
  sessionId?: string;
  /** The CLI that conversation belongs to: another CLI cannot continue it. */
  sessionProvider?: RunnerProvider;
  unattended: boolean;
  network: boolean;
  allowedTools?: string;
  extraArgs?: string;
  binary?: string;
  command?: string;
}

export interface RunSummary {
  id: string;
  key: string;
  task: string;
  agent: string;
  provider: ProviderId;
  kind: "task" | "reply";
  auto: boolean;
  /** terminal: opened in a Terminal window, which the person answers; hooks tell the board. */
  state: "running" | "waiting" | "finished" | "failed" | "stopped" | "terminal";
  /** It was opened in a Terminal window. */
  inTerminal?: boolean;
  startedAt: string;
  endedAt?: string;
  workdir: string;
  sessionId?: string;
  lastActivity?: string;
  lastMessage?: string;
  error?: string;
  lines: number;
  tools: number;
  usage?: {
    input?: number;
    cached?: number;
    output?: number;
    context?: number;
    contextWindow?: number;
    costUsd?: number;
    turns?: number;
    model?: string;
  };
  denials?: string[];
}

export type ManagerProvider = "claude" | "codex" | "antigravity" | "gemini" | "copilot" | "cursor" | "deepseek";

/** A CLI that takes the decisions while the person is away. */
export interface ManagerSettings {
  enabled: boolean;
  provider: ManagerProvider;
  model?: string;
  effort?: string;
  binary?: string;
  /** Also continue tasks the person stopped. */
  resumeStopped: boolean;
  /** Also approve finished tasks that wait in review. */
  approveDone: boolean;
  /** Review finished work itself, send back what is not done, approve the rest (includes approving). */
  fullAuto?: boolean;
  /** Have a reviewed task's own chat merge its PRs into main when their checks are green. */
  mergeGreen?: boolean;
  /**
   * Full authority: grant permissions, move tasks between chats, take duplicates out of the plan,
   * have green PRs merged, handle what it would leave for the person (includes the options above).
   */
  fullAuthority?: boolean;
  /** Who reviews finished work: the manager (true or not set, as the options above allow) or the person (false). */
  review?: boolean;
  /** Adding and removing chats: only when the person asks (not set, or "asked"), also on its own ("auto"), or never. */
  chats?: "never" | "asked" | "auto";
}

/** A finished task the manager approved, for the person to look over. */
export interface ManagerApproval {
  task: string;
  title: string;
  agent?: string;
  at: string;
  note?: string;
  /** What the person may want to look at themselves, and how. */
  check?: string;
  pr?: string;
  run: string;
  seen?: boolean;
}

export interface ManagerAction {
  type: string;
  task?: string;
  ok: boolean;
  detail: string;
  /** Not carried out because the person wrote to the task's chat while the manager looked. */
  skipped?: "person";
}

export interface ManagerRun {
  id: string;
  trigger: "auto" | "manual";
  provider: ManagerProvider;
  /** The model that answered. */
  model?: string;
  /** "stopped": the person stopped it while it thought. */
  state: "running" | "done" | "failed" | "stopped";
  startedAt: string;
  endedAt?: string;
  summary?: string;
  actions: ManagerAction[];
  /** What it left for the person. */
  forYou: string[];
  /** What the person wrote to it for this look, and its answer. */
  message?: string;
  /** The same, message by message, with the images in them. */
  messages?: PersonMessage[];
  /** The person changed a message while it was read: another look reads the new text. */
  replaced?: boolean;
  reply?: string;
  error?: string;
  /** Commands and files it went through. */
  steps?: number;
  /** Its last steps, kept when it did not end well. */
  trail?: string[];
  /** It wrote nothing for too long and was stopped. */
  stalled?: boolean;
}

/** Something the person wrote to the manager. */
export interface PersonMessage {
  id: string;
  text: string;
  at: string;
  images?: string[];
  edited?: boolean;
  /** The app wrote it for the person (a button). */
  brief?: boolean;
}

/** What the manager's look does right now. */
export interface ManagerLive {
  run: string;
  startedAt: string;
  steps: number;
  last?: string;
  lastAt?: string;
  /** A command it gave more than the usual time: what, until when, why. */
  long?: { command: string; ms: number; until: string; why?: string };
  /** It carries out what it decided: it cannot be stopped now. */
  acting?: boolean;
  about: string[];
}

/** After stopping a look: leave things as they are, look again now, or answer what the person wrote. */
export type AfterStop = "leave" | "again" | "answer";

/** A setting of the project the person changed, as the tracker wrote it down for the manager (settingsChanges.ts reads it). */
export interface SettingsChange {
  at: string;
  text: string;
}

export interface ManagerState {
  settings: ManagerSettings;
  running: boolean;
  log: ManagerRun[];
  /** Newest first. */
  approvals?: ManagerApproval[];
  unseen?: number;
  /** What it keeps across its looks (the person's decisions and rules, facts), oldest first. */
  notes?: Array<{ text: string; at: string; from: "manager" | "person"; /** Only this computer's. */ here?: boolean; /** It came from another computer. */ there?: boolean }>;
  /** The person's other computers are told of the notes and of what it left. */
  shares?: boolean;
  /** What the person changed in the settings lately, newest first. */
  changes?: SettingsChange[];
  /** Tasks it left for the person that still wait as it left them, with what it wrote. */
  left?: Array<{ task: string; message: string; there?: boolean }>;
  /** What its last look left that is about no task, when that look was on another computer. */
  leftThere?: string[];
  /** The look going on now. */
  live?: ManagerLive;
  /** Messages it has not read yet, oldest first. */
  queued?: PersonMessage[];
  /** It waits before it looks again: until when, and why. */
  next?: { at: string; why: "failed" | "limit" | "hour"; error?: string };
}

/** Why a chat that has nothing to do does not begin its ready task by itself. */
export type StartWait =
  | { why: "off" | "lead" | "stopped" }
  | { why: "person"; task: string }
  | { why: "window"; detail: string }
  | { why: "limit"; until: string }
  | { why: "full"; n: number; all?: true }
  | { why: "failed"; detail: string };

/** What writing a plan changed. */
export interface ApplyResult {
  created: string[];
  linked: string[];
  ignored: string[];
  closedNotes: number;
  errors: string[];
}

export interface RunnerState {
  manager?: ManagerState;
  /** saving: each task gets its own conversation, and what chats checked is passed on (saving mode). */
  /** extraDirs: folders every chat of the project may use besides its working folder, one per line. */
  settings: {
    autoDispatch: boolean;
    maxConcurrent: number;
    chats: Record<string, ChatRunner>;
    saving?: boolean;
    extraDirs?: string;
    /** The Terminal window of a finished task closes at the end of its turn (the chat's next task opens a new one). */
    closeDone?: boolean;
    /** Its chats run as a macOS user of their own; whether that user is set up on this computer. */
    chatsUser?: boolean;
    chatsUserHere?: boolean;
    /** Tasks put first for automatic dispatch, in order (none started yet). */
    firstUp?: string[];
    /** How new chats start: the person's template for this project, and the one for all projects. */
    newChat?: ChatRunner;
    newChatAll?: ChatRunner;
    /** Tasks held back until a time: automatic dispatch and the manager leave them alone until then. */
    later?: Record<string, { at: string; by: "person" | "manager"; note?: string }>;
    /** Tasks the person works on with their chat themselves: the manager leaves them alone until handed back. */
    withPerson?: Record<string, { agent: string; since: string; kept?: true }>;
  };
  /** What chats checked about the environment and the project, newest last. */
  facts?: Array<{ text: string; task?: string; agent?: string; at: string }>;
  /** Chats the person stopped; automatic dispatch leaves them alone until they get a task again. */
  held?: string[];
  /** Chats whose CLI waits for its usage limit to reset; their tasks go on by themselves then. */
  limits?: Array<{
    agent: string;
    cli: string;
    until: string;
    known: boolean;
    /** Where the time comes from: the CLI's message or records, or the plan's window, day, week or month. */
    basis: "message" | "codex" | "window" | "day" | "month" | "week" | "cycle" | "rate";
    message: string;
  }>;
  defaultWorkdir: string;
  defaultWorkdirExists?: boolean;
  planFolder?: string;
  runs: RunSummary[];
  errors: Record<string, string>;
  hooks: { claude: string; codex: string; generic: string };
  /** Another computer manages the project now, or it is not known yet which one does (cloud version). "untrusted": one that is not trusted here; its name is the hub's word. "returns": this one manages it again by itself. */
  lead?: { here: boolean; name?: string; untrusted?: true; waiting?: boolean; returns?: true };
  /** Other computers whose chats did something in the project: whether they are on, and whether some of it is missing here. */
  computers?: Array<{ id: string; name?: string; on?: boolean; missing?: boolean }>;
  /** What chats on other computers ask, by task. */
  asks?: Record<string, AskedThere>;
  /** What chats on other computers watch (CI, a deploy), by task: they go on by themselves. */
  watches?: Record<string, WatchedThere>;
  /** Ready tasks of chats that have nothing to do, and why they do not begin by themselves. */
  waits?: Record<string, StartWait>;
  /** Ready tasks that no chat here can take, and why no other computer has them yet. */
  away?: Record<string, AwayWait[]>;
  /** The person can send a ready task to a chat on another computer from here. */
  others?: true;
  /** While the computers work together on the project: why each task is where it is, and what ready ones wait for. */
  together?: { places: Record<string, { why: PlaceWhy; computer?: string }>; waits: Record<string, TogetherWait> };
  /** The plan that several computers share: how many changes wait for the person, and why it is not brought together now. */
  plan?: { questions: number; trouble?: { why: "closed" | "errors" | "other" | "refused"; by?: string; name?: string; detail?: string } };
  /** Chats whose Terminal window is open: the task in it, whether it works, and the question it asks. */
  windows?: Array<{
    agent: string;
    task: string;
    busy: boolean;
    relay?: boolean;
    question?: string;
    watching?: string;
    since?: string;
    /** The model that answers in it, and the one the chat would open with now when that is another. */
    model?: string;
    next?: string;
    /** Terminal takes nothing of what the chat shows: the window looks frozen, and the chat works on. */
    stuck?: true;
    /** What the window shows cannot be written down (the disk is full): the chat works on, and its question or limit is not seen. */
    unkept?: true;
  }>;
  /** Windows whose session has ended and that are still on the screen. "used": closing one now could end a chat at work. */
  left?: Array<{ agent: string; task: string; used?: true }>;
  /** Chats whose window cannot be brought to the front: macOS still asks the person at this Mac, or they said no. */
  control?: Record<string, "asking" | "refused">;
}

export type LeadRole = "first" | "backup" | "never";

/** A device on the hub, as the person sees it. */
export interface CloudDevice {
  kid: string;
  name: string;
  /** "vault": the vault's service on a Mac. It is on the hub for its vault only, and trusted by no computer. */
  kind: "node" | "app" | "browser" | "vault";
  state: string;
  me?: boolean;
  /**
   * "unconfirmed": paired as a computer before the person was asked whether it is one. "with": the ids of
   * the devices that are no longer trusted here either when the person stops trusting it. "by": "you", or
   * the device that approved it; missing when that one is not trusted here.
   */
  trusted?: { name: string; strong?: boolean; computer?: boolean; unconfirmed?: boolean; by?: string; with?: string[] };
  strong?: boolean;
  /** The ids of the devices that go with it when it is revoked here, by the hub's list. */
  with?: string[];
  /** Connected to the hub when the list was read, or else when it was seen last (milliseconds). Missing with a hub that does not say it yet. */
  online?: boolean;
  seenAt?: number;
  /** While it waits for approval: until when that is possible (milliseconds). Missing when the hub does not say it. */
  pairUntil?: number;
  /** When it was approved and revoked on the hub (milliseconds). */
  approvedAt?: number;
  revokedAt?: number;
}

/** A computer of the person and how it is doing. */
export interface ComputerView {
  kid?: string;
  name: string;
  me?: true;
  /** As in CloudDevice. */
  online?: boolean;
  seenAt?: number;
  /** What it said of itself last, and when (milliseconds). Missing: it says nothing, or not yet. */
  vitals?: Vitals;
  at?: number;
  /** "vitals" are how it is now; else how it was then. */
  now: boolean;
  /** The tasks its chats have by the boards here. */
  tasks: Array<{ project: string; task: string; title: string }>;
  /** Of this computer: at most so many chats at once, over all projects; null: not set. */
  atOnce?: number | null;
}

export interface ComputersView {
  /** This one first. */
  computers: ComputerView[];
  cloud: boolean;
  /** Connected to the hub, and its list is from now. */
  connected: boolean;
  listedAt?: string;
  /** The hub is too old to pass it on. */
  hubOld?: true;
}

/** What the person says about a device they let in; the device's own word does not count. */
export interface DeviceSays {
  strong: boolean;
  computer: boolean;
}

/** Why the hub gave nothing: it cannot be reached, it asks to wait, it has not let this computer in, or the clocks do not agree. */
export type HubProblem = "unreachable" | "busy" | "waiting" | "clock";
/** Why this computer's own key cannot be read. */
export type KeyProblem = "key-locked" | "key-missing" | "key-damaged" | "key-failed";

/** This computer and the cloud hub. */
export interface CloudView {
  configured: boolean;
  enabled?: boolean;
  hub?: string;
  name?: string;
  kid?: string;
  code?: string;
  /** Where this computer's keys are. */
  keys?: "keychain" | "file";
  lead?: LeadRole;
  /** The most a chat here may be allowed for another computer to start it, and for a phone to set it to. */
  access?: AccessLevel;
  /** The main computer: tasks that need the person's sign-ins go to its chats. */
  main?: boolean;
  /** "sameId": projects here that would be one project on the hub, so none of them is on it. */
  status?: { connected: boolean; error?: string; problem?: HubProblem; sameId?: string[] };
  devices?: CloudDevice[];
  /** Devices that manage projects of this computer and are not trusted here: the name the hub has for each, if any, and the projects. */
  strangers?: Array<{ kid: string; name?: string; projects: string[] }>;
  /**
   * This computer's key could not be read ("problem" is one of the key's; there is no "code" then), or the
   * devices could not: they are the ones of "listedAt", or none were read yet.
   */
  error?: string;
  problem?: HubProblem | KeyProblem;
  listedAt?: string;
  /** Not approved yet: until when the hub keeps this computer's registration (milliseconds, by this computer's clock). Past: it has run out. */
  waitsUntil?: number;
  /** This computer's clock is wrong by the hub's: by so many milliseconds (more than 0: ahead). */
  clockOff?: number;
  /** The list of trusted devices cannot be read: nobody is trusted until a device's code is typed again. */
  trustBroken?: true;
  /** It was set up, but its settings cannot be read: it has to be set up again. */
  configBroken?: true;
}

export interface ModelChoice {
  id: string;
  label: string;
  efforts?: string[];
  defaultEffort?: string;
  /** An alias that follows the newest version, and the version it opened last on this computer. */
  latest?: boolean;
  now?: string;
  /** One version, to stay on whatever comes out later. */
  pinned?: boolean;
}

export interface DetectedProvider {
  id: ProviderId;
  name: string;
  path: string | null;
  version: string | null;
  models: ModelChoice[];
  efforts: string[];
  /** Claude Code: whether the installed version has auto mode. */
  autoMode?: boolean;
  /** The models came from the CLI: the ones the signed-in account may use. */
  listed?: boolean;
}

export interface RunLogEvent {
  key: string;
  runId: string;
  from: number;
  lines: string[];
  lastActivity?: string;
}

export interface UpdateCommit {
  sha: string;
  date: string;
  subject: string;
}

export interface UpdateInfo {
  state: "current" | "available" | "blocked" | "unsupported" | "error";
  reason?: string;
  detail?: string;
  repo?: string;
  branch?: string;
  upstream?: string;
  current?: UpdateCommit;
  behind: number;
  ahead: number;
  commits: UpdateCommit[];
  checkedAt: string;
}

export interface UpdateProgress {
  state: "idle" | "running" | "done" | "failed" | "current";
  message?: string;
  at?: string;
  from?: string;
  to?: string;
  log: string[];
}

export interface TaskPayload {
  id: string;
  title: string;
  agent: string;
  description?: string;
  alsoAgents?: string[];
  dependsOn?: string[];
  prompts?: string[];
  instructions?: string;
  scope?: string;
  allowedPaths?: string[];
  acceptance?: string;
  milestone?: string;
  estimateDays?: number | null;
  tags?: string[];
}

export interface AuthoringChat {
  id: string;
  name: string;
  tool?: string;
  role?: string;
}

export interface AuthoringInput {
  projectId: string;
  projectName: string;
  language?: "en" | "tr";
  chats: AuthoringChat[];
  plan: string;
  canReadRepository?: boolean;
  previous?: { text: string; errors: string[] };
  /** The AI sets up the team: how many chats, their tools (from these) and roles. */
  team?: { tools: string[]; max?: number };
}

/** Work the AI proposes beyond the plan; the person picks which to add. */
export type PlanSuggestion = Suggestion;

export interface AuthoringCheck {
  text: string | null;
  errors: string[];
  warnings: string[];
  summary: {
    chats: { id: string; name: string; tool: string | null; role?: string | null }[];
    tasks: { id: string; title: string; agent: string; dependsOn: string[]; estimateDays?: number; suggestion?: boolean }[];
    prompts: number;
    milestones: string[];
  } | null;
  /** What the AI proposed beyond the plan (not in the text until picked). */
  suggestions?: Suggestion[];
  /** The system the plan builds, as boxes and arrows (not saved). */
  architecture?: Architecture | null;
}

/** What the computers said of whether they are ready to work together, and what stands against it. */
export type CheckedComputers = ReadyCheck & { blocks: CoworkBlock[] };
/** What of the manager's suggestion fits the plan. */
export interface SplitSuggestion {
  changes: SplitChange[];
  dropped: SplitDropped[];
  summary?: string;
}

export interface GenerateJob {
  id: string;
  provider: "claude" | "codex" | "antigravity" | "gemini" | "copilot" | "cursor" | "deepseek";
  state: "running" | "done" | "failed" | "stopped";
  startedAt: string;
  endedAt?: string;
  activity: string[];
  tools: number;
  answer?: string;
  error?: string;
}

export interface FolderInfo {
  path: string;
  exists: boolean;
  isDir: boolean;
  isGit: boolean;
  projectFiles: string[];
  name: string;
}

export interface Activity {
  key: string;
  projectName?: string;
  event: TrackEvent;
}

/** What chats may do in the app for the person (packages/server/src/chat-actions.ts). */
export interface ActionBy {
  key: string;
  chat: string;
  name: string;
  project: string;
  /** The other computer the chat is on; not there: it is on this one. */
  computer?: { id: string; name: string };
}
export interface ActionTarget {
  name: string;
  key?: string;
  hub?: string;
  file?: string;
}
/** A chat prepared it; it happens when the person approves. */
export interface ActionRequest {
  id: string;
  at: string;
  by: ActionBy;
  action: string;
  target: ActionTarget;
  args: { folder?: string; auto?: "on" | "off"; changes?: SplitChange[] };
  why?: string;
}
export interface ActionLogEntry {
  at: string;
  outcome: "done" | "asked" | "approved" | "declined" | "refused" | "failed" | "allowed" | "withdrawn";
  action?: string;
  by?: ActionBy;
  target?: ActionTarget;
  detail?: string;
  why?: string;
  times?: number;
}
export interface ActionsView {
  /** The projects where the person allows it: by their key here, or by their id on the hub when they are not open here. */
  allowed: { projects: string[]; hub: string[] };
  requests: ActionRequest[];
  log: ActionLogEntry[];
}

/** A project on the hub that is not on this computer; "why": it cannot be opened here, and for what reason. */
export interface HubProject {
  id: string;
  name?: string;
  tasks?: number;
  /** The computer that wrote its newest plan; "mine": this one, before the project was taken off its list. */
  by?: string;
  mine?: true;
  why?: "policy" | "none" | "untrusted" | "closed" | "errors";
  detail?: string;
}

/** Native helpers exposed by the desktop app's preload script. Absent in a plain browser. */
export interface DesktopBridge {
  isDesktop: true;
  openProjectDialog(): Promise<string | null>;
  saveProjectDialog(defaultName: string): Promise<string | null>;
  newProjectDialog(): Promise<string | null>;
  /** Picks a folder (the new-project wizard). */
  chooseFolder?(defaultPath?: string): Promise<string | null>;
  /** Removes a project from the list and moves its .aitrack file to the Trash. */
  trashProject?(key: string): Promise<{ ok: boolean; error?: string }>;
  showInFolder(filePath: string): Promise<void>;
  platform?: string;
  /** The window is translucent (macOS vibrancy). */
  vibrancy?: boolean;
  /** The test version, opened beside the installed app (`npm run desktop:test`). It has no updates. */
  test?: boolean;
  /** Makes native materials follow the app theme. */
  setTheme?(theme: "dark" | "light" | "system"): Promise<void>;
  /** Opens (or focuses) the floating window. */
  openMini?(): Promise<void>;
  /** Hides the floating window (called from inside it). */
  closeMini?(): Promise<void>;
  /** Floating window options. */
  setMini?(options: { pinned?: boolean; opacity?: number }): Promise<void>;
  /** Brings the main window forward, optionally on a project and task. */
  focusMain?(projectKey?: string, taskId?: string): Promise<void>;
  /** True when the app shows the manager's eye in its own window above other apps. */
  eyeAvailable?(): Promise<boolean>;
  /** The eye window: show or hide it, open or close the projection (with the panel's height). Returns where the eye sits. */
  eyeSet?(options: { visible?: boolean; open?: boolean; height?: number }): Promise<{ offset: number; room?: number } | null>;
  /** Moves the eye window while it is dragged: start, then offsets from where the drag started, then end. */
  eyeMove?(phase: "start" | "move" | "end", dx?: number, dy?: number): Promise<{ offset: number; room?: number } | null | void>;
  /** In-app updates (desktop app built from a git clone). */
  updates?: {
    check(): Promise<UpdateInfo | null>;
    run(): Promise<{ ok: boolean; error?: string }>;
    progress(): Promise<UpdateProgress | null>;
    onOpen(callback: () => void): () => void;
  };
  /** The tracker's control token: it answers nothing without it. */
  controlToken?(): Promise<string | null>;
  /** Whether this window is in front (focused and visible); called when it changes. */
  onActive?(callback: (active: boolean) => void): () => void;
  /** Main window: called when the floating window asks to show a task. Returns an unsubscribe function. */
  onOpenTask?(callback: (projectKey: string | undefined, taskId: string | undefined) => void): () => void;
}

declare global {
  interface Window {
    aitrackDesktop?: DesktopBridge;
  }
}

export const desktop: DesktopBridge | undefined = typeof window !== "undefined" ? window.aitrackDesktop : undefined;

let tokenPromise: Promise<string | null> | null = null;

/**
 * The tracker answers only to its control token. The desktop app hands it over; in a browser it
 * comes from the link printed by `aitrack serve` (#token=...) and is remembered on this computer. It holds
 * until that tracker ends: whoever has the port afterwards gets nothing of use with it.
 */
export function controlToken(): Promise<string | null> {
  tokenPromise ??= (async () => {
    const fromHash = typeof location !== "undefined" ? /(?:^|[#&])token=([A-Za-z0-9]{16,128})/.exec(location.hash)?.[1] : undefined;
    if (fromHash) {
      try {
        localStorage.setItem("aitrack.token", fromHash);
      } catch {
        // Kept for this page only.
      }
      history.replaceState(null, "", location.pathname + location.search);
      return fromHash;
    }
    if (desktop?.controlToken) {
      try {
        const token = await desktop.controlToken();
        if (token) return token;
      } catch {
        // Fall through.
      }
    }
    try {
      return localStorage.getItem("aitrack.token");
    } catch {
      return null;
    }
  })();
  return tokenPromise;
}

/** The tracker refused the key: the next request asks for it anew (another tab may have opened the link since). */
export function forgetToken(): void {
  tokenPromise = null;
}

// The link opened in a tab that shows the tracker already changes only what follows the #, which loads nothing.
if (typeof window !== "undefined") {
  window.addEventListener("hashchange", () => {
    if (/(?:^|[#&])token=/.test(location.hash)) location.reload();
  });
}

/** An error answer from the tracker, with its HTTP status (0 when the tracker could not be reached). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const token = await controlToken();
  const headers: Record<string, string> = body === undefined ? {} : { "content-type": "application/json" };
  if (token) headers["x-aitrack-token"] = token;
  const res = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    if (res.status === 401) forgetToken();
    const message = data && typeof data === "object" && "error" in data ? String((data as { error: unknown }).error) : res.statusText;
    throw new ApiError(message, res.status);
  }
  return data as T;
}

const enc = encodeURIComponent;

export const api = {
  /** "cloud": this computer is on a hub, so there may be others. */
  projects: () => request<{ projects: ProjectSummary[]; cloud?: boolean }>("GET", "/api/projects"),
  computers: () => request<ComputersView>("GET", "/api/computers"),
  setAtOnce: (atOnce: number | null) => request<{ atOnce: number | null }>("POST", "/api/computers/at-once", { atOnce }),
  project: (key: string) => request<ProjectDetail>("GET", `/api/projects/${enc(key)}`),
  addProject: (filePath: string) => request<ProjectSummary>("POST", "/api/projects", { filePath }),
  createProject: (input: {
    filePath: string;
    id?: string;
    name?: string;
    language?: "en" | "tr";
    agents?: AuthoringChat[];
    /** A checked project file (from the AI step). */
    text?: string;
  }) => request<ProjectSummary>("POST", "/api/projects/create", input),
  removeProject: (key: string) => request<{ ok: true }>("DELETE", `/api/projects/${enc(key)}`),
  pinProject: (key: string, pinned: boolean) =>
    request<{ projects: ProjectSummary[] }>("POST", `/api/projects/${enc(key)}/pin`, { pinned }).then((r) => r.projects),
  orderProjects: (keys: string[]) => request<{ projects: ProjectSummary[] }>("POST", "/api/projects/order", { keys }).then((r) => r.projects),
  saveInfo: (
    key: string,
    info: { name?: string; description?: string; language?: "en" | "tr" | null; requireApproval?: boolean; repoPath?: string | null; cowork?: boolean },
  ) => request<ProjectSummary>("POST", `/api/projects/${enc(key)}/info`, info),
  createCodeFolder: (key: string) =>
    request<{ path: string; created: boolean; git: boolean }>("POST", `/api/projects/${enc(key)}/code-folder`, {}),
  replacePlan: (key: string, text: string) => request<ProjectSummary>("POST", `/api/projects/${enc(key)}/plan`, { text }),
  saveTask: (key: string, task: TaskPayload, mode: "create" | "update") =>
    request<ProjectSummary>("POST", `/api/projects/${enc(key)}/tasks`, { task, mode }),
  removeTask: (key: string, task: string) => request<ProjectSummary>("POST", `/api/projects/${enc(key)}/tasks/${enc(task)}/remove`, {}),
  savePrompt: (key: string, prompt: { id: string; title?: string; body: string }, mode: "create" | "update") =>
    request<ProjectSummary>("POST", `/api/projects/${enc(key)}/prompts`, { prompt, mode }),
  removePrompt: (key: string, prompt: string) =>
    request<ProjectSummary>("POST", `/api/projects/${enc(key)}/prompts/${enc(prompt)}/remove`, {}),
  folder: (dir: string) => request<FolderInfo>("POST", "/api/folder", { dir }),
  authoringPrompt: (input: AuthoringInput) => request<{ text: string }>("POST", "/api/authoring/prompt", { input }).then((r) => r.text),
  checkAnswer: (answer: string, input: AuthoringInput) => request<AuthoringCheck>("POST", "/api/authoring/check", { answer, input }),
  generate: (provider: GenerateJob["provider"], cwd: string, input: AuthoringInput, model?: string) =>
    request<GenerateJob>("POST", "/api/authoring/generate", { provider, cwd, input, model }),
  generateStatus: (id: string) => request<GenerateJob>("GET", `/api/authoring/generate/${enc(id)}`),
  stopGenerate: (id: string) => request<GenerateJob>("POST", `/api/authoring/generate/${enc(id)}/stop`, {}),
  reload: (key: string) => request<{ ok: true }>("POST", `/api/projects/${enc(key)}/reload`),
  addEvent: (key: string, event: { task: string; type: string; agent?: string; message?: string; reason?: string; pr?: string }) =>
    request<TrackEvent>("POST", `/api/projects/${enc(key)}/events`, event),
  setIssueState: (key: string, task: string, issue: { index: number; title: string; state: "resolved" | "ignored" | "open" }) =>
    request<TrackEvent>("POST", `/api/projects/${enc(key)}/tasks/${enc(task)}/issues`, issue),
  /** Several problems of a task at once (a group of refused steps, say), in one event. */
  setIssueStates: (key: string, task: string, issues: Array<{ index: number; title: string }>, state: "resolved" | "ignored" | "open") =>
    request<TrackEvent>("POST", `/api/projects/${enc(key)}/tasks/${enc(task)}/issues`, { issues, state }),
  paste: (key: string, text: string) =>
    request<{ recorded: number; errors: string[] }>("POST", `/api/projects/${enc(key)}/paste`, { text }),
  taskPrompt: (key: string, task: string, agent?: string) =>
    request<{ text: string }>("GET", `/api/projects/${enc(key)}/tasks/${enc(task)}/prompt${agent ? `?agent=${enc(agent)}` : ""}`).then(
      (r) => r.text,
    ),
  bootstrapPrompt: (key: string, agent: string) =>
    request<{ text: string }>("GET", `/api/projects/${enc(key)}/agents/${enc(agent)}/bootstrap`).then((r) => r.text),
  libraryPrompt: (key: string, prompt: string) =>
    request<{ text: string }>("GET", `/api/projects/${enc(key)}/prompts/${enc(prompt)}`).then((r) => r.text),
  exportTo: (key: string, filePath: string, includeState: boolean) =>
    request<{ filePath: string }>("POST", `/api/projects/${enc(key)}/export`, { filePath, includeState }),
  saveAgent: (key: string, agent: AgentPayload, helpsWith: string[]) =>
    request<ProjectSummary>("POST", `/api/projects/${enc(key)}/agents`, { agent, helpsWith }),
  removeAgent: (key: string, agent: string, reassignTo?: string) =>
    request<ProjectSummary>("POST", `/api/projects/${enc(key)}/agents/${enc(agent)}/remove`, { reassignTo }),
  /** The project's file, to save in the browser: fetched, as a link cannot carry the app's key. */
  exportFile: async (key: string, includeState: boolean): Promise<{ name: string; file: Blob }> => {
    const token = await controlToken();
    const res = await fetch(`/api/projects/${enc(key)}/export${includeState ? "?state=1" : ""}`, { headers: { ...(token && { "x-aitrack-token": token }) } });
    if (!res.ok) throw new ApiError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText, res.status);
    const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "project.aitrack";
    return { name, file: await res.blob() };
  },
  // Agent runners
  control: () => request<{ ok: true }>("GET", "/api/control").then(() => true, () => false),
  providers: (refresh = false) =>
    request<{ providers: DetectedProvider[] }>("GET", `/api/providers${refresh ? "?refresh=1" : ""}`).then((r) => r.providers),
  runners: (key: string) => request<RunnerState>("GET", `/api/projects/${enc(key)}/runners`),
  saveRunnerProject: (key: string, patch: { autoDispatch?: boolean; maxConcurrent?: number; saving?: boolean; extraDirs?: string; closeDone?: boolean }) =>
    request<RunnerState["settings"]>("POST", `/api/projects/${enc(key)}/runners`, patch),
  setChatsUser: (key: string, on: boolean) => request<RunnerState["settings"]>("POST", `/api/projects/${enc(key)}/chats-user`, { on }),
  removeFacts: (key: string, texts: string[] | "all") =>
    request<{ facts: NonNullable<RunnerState["facts"]> }>("POST", `/api/projects/${enc(key)}/facts/remove`, texts === "all" ? { all: true } : { texts }),
  saveRunner: (key: string, agent: string, runner: Partial<ChatRunner>) =>
    request<ChatRunner>("POST", `/api/projects/${enc(key)}/runners/${enc(agent)}`, { runner }),
  /** Holds a task back until a time (ISO), or (null) lets it go. */
  holdUntil: (key: string, task: string, at: string | null, note?: string) =>
    request<RunnerState["settings"]>("POST", `/api/projects/${enc(key)}/later`, { task, at, note }),
  /** The person works on a task with its chat themselves (true), or hands it back to the manager (false). */
  setWithPerson: (key: string, task: string, yours: boolean) =>
    request<RunnerState["settings"]>("POST", `/api/projects/${enc(key)}/tasks/${enc(task)}/person`, { yours }),
  /** How new chats start (null clears it): for this project, or for all projects. */
  saveNewChat: (key: string, scope: "project" | "all", runner: Partial<ChatRunner> | null) =>
    request<RunnerState["settings"]>("POST", `/api/projects/${enc(key)}/newchat`, { scope, runner }),
  /** A chat of a new project starts from the template for new chats, or with its CLI. */
  startRunner: (key: string, agent: string, tool?: string) =>
    request<ChatRunner>("POST", `/api/projects/${enc(key)}/runners/${enc(agent)}/start`, { tool }),
  /** Sends a task to a chat on another computer: which one took it, or why none did. */
  /** Answers what a chat on another computer asks: an option by its place, or words. */
  answerThere: (key: string, task: string, answer: { id: string } & ({ choice: number } | { text: string })) => request<{ answered: Answered }>("POST", `/api/projects/${enc(key)}/tasks/${enc(task)}/answer`, answer),
  sendAway: (key: string, task: string, agent?: string) => request<{ to?: string; waits: AwayWait[] }>("POST", `/api/projects/${enc(key)}/tasks/${enc(task)}/away`, { agent }),
  runTask: (key: string, task: string, agent?: string, extra?: string) =>
    request<RunSummary>("POST", `/api/projects/${enc(key)}/tasks/${enc(task)}/run`, { agent, extra }),
  reply: (key: string, agent: string, text: string, task?: string) =>
    request<RunSummary>("POST", `/api/projects/${enc(key)}/agents/${enc(agent)}/reply`, { text, task }),
  stopRun: (id: string) => request<RunSummary | { stopped: true }>("POST", `/api/runs/${enc(id)}/stop`, {}),
  /** Picks an option of the question a chat's Terminal window asks, on the app's card for it. */
  answerWindow: (key: string, agent: string, card: { task: string; issue: number; title: string; option: number }) =>
    request<unknown>("POST", `/api/projects/${enc(key)}/agents/${enc(agent)}/window/answer`, card),
  closeWindow: (key: string, agent: string) => request<{ closed: boolean }>("POST", `/api/projects/${enc(key)}/agents/${enc(agent)}/window/close`, {}),
  /** Puts the chats' Terminal windows on this Mac in order, of all projects. "kept": those it left where they were. */
  tidyWindows: () => request<{ arranged: number; kept: number; elsewhere?: number }>("POST", "/api/windows/tidy", {}),
  showWindow: (key: string, agent: string) => request<{ shown: "shown" | "activated" }>("POST", `/api/projects/${enc(key)}/agents/${enc(agent)}/window/show`, {}),
  stopAll: (key: string) => request<{ stopped: number }>("POST", `/api/projects/${enc(key)}/runs/stop`, {}),
  activeRuns: () => request<{ count: number }>("GET", "/api/runs/active").then((r) => r.count),
  /** A CLI waits for its usage limit: go on now. */
  retryLimit: (key: string, agent: string) => request<RunnerState>("POST", `/api/projects/${enc(key)}/limits/retry`, { agent }),
  // The cloud hub: this computer, and the devices it trusts.
  cloud: () => request<CloudView>("GET", "/api/cloud"),
  cloudConnect: (input: { hub: string; name: string; setupCode?: string }) => request<{ state: string; code: string }>("POST", "/api/cloud/connect", input),
  /** Refused (409) unless this computer's key is gone or damaged when the server looks. */
  cloudNewKey: () => request<{ code: string; aside: string }>("POST", "/api/cloud/new-key", {}),
  cloudApprove: (code: string, says: DeviceSays) => request<CloudDevice>("POST", "/api/cloud/approve", { code, ...says }),
  cloudTrust: (code: string, says: DeviceSays) => request<CloudDevice>("POST", "/api/cloud/trust", { code, ...says }),
  cloudUntrust: (kid: string) => request<{ had: boolean }>("POST", "/api/cloud/untrust", { kid }),
  cloudRevoke: (kid: string) => request<{ hub: boolean; error?: string }>("POST", "/api/cloud/revoke", { kid }),
  planChanges: (key: string) => request<{ changes: PlanQuestion[] }>("GET", `/api/projects/${enc(key)}/plan-changes`).then((r) => r.changes),
  decidePlanChange: (key: string, id: string, take: PlanChoice) => request<{ changes: PlanQuestion[] }>("POST", `/api/projects/${enc(key)}/plan-changes/${enc(id)}`, { take }).then((r) => r.changes),
  joinPlans: (key: string) => request<{ ok: true }>("POST", `/api/projects/${enc(key)}/plan-changes/join`, {}),
  /** What the project is made of, as it was collected last. The second begins to collect it and does not wait for the end. */
  projectInfo: (key: string) => request<ProjectInfoState>("GET", `/api/projects/${enc(key)}/project-info`),
  updateProjectInfo: (key: string) => request<ProjectInfoState>("POST", `/api/projects/${enc(key)}/project-info/update`, {}),
  /** The projects on the hub that are not on this computer. */
  chatActions: () => request<ActionsView>("GET", "/api/chat-actions"),
  allowChats: (where: { key: string } | { hub: string }, allow: boolean) => request<ActionsView>("POST", "/api/chat-actions/allow", { ...where, allow }),
  decideChatRequest: (id: string, approve: boolean) => request<ActionsView>("POST", `/api/chat-actions/requests/${enc(id)}`, { approve }),
  hubProjects: () => request<{ projects: HubProject[] }>("GET", "/api/cloud/projects").then((r) => r.projects),
  openHubProject: (id: string, folder: string) => request<ProjectSummary>("POST", "/api/cloud/projects/open", { id, folder }),
  /** Deletes one of them on the hub, for all devices. */
  removeHubProject: (id: string) => request<{ ok: true }>("POST", "/api/cloud/projects/remove", { id }),
  cloudSettings: (patch: { enabled?: boolean; lead?: LeadRole; access?: AccessLevel; main?: boolean }) => request<CloudView>("POST", "/api/cloud/settings", patch),
  // The manager: a CLI that answers waiting chats and keeps the plan up to date while the person is away.
  saveManager: (key: string, patch: Partial<ManagerSettings>) => request<ManagerState>("POST", `/api/projects/${enc(key)}/manager`, patch),
  runManager: (key: string) => request<ManagerState>("POST", `/api/projects/${enc(key)}/manager/run`, {}),
  optimizeManager: (key: string) => request<ManagerState & { savingTurnedOn: boolean }>("POST", `/api/projects/${enc(key)}/manager/optimize`, {}),
  setFirstUp: (key: string, tasks: string[]) => request<{ firstUp: string[] }>("POST", `/api/projects/${enc(key)}/first-up`, { tasks }),
  /** Writes to the manager: it looks at once with the message and answers. */
  messageManager: (key: string, text: string, images: string[] = []) => request<ManagerState>("POST", `/api/projects/${enc(key)}/manager/message`, { text, ...(images.length && { images }) }),
  /** Changes a message that waits, or that it is reading (the look starts over with the new text). */
  editManagerMessage: (key: string, id: string, text: string, images: string[] = []) => request<ManagerState>("POST", `/api/projects/${enc(key)}/manager/message/edit`, { id, text, images }),
  /** Takes back a message it has not read yet. */
  unsendManagerMessage: (key: string, id: string) => request<ManagerState>("POST", `/api/projects/${enc(key)}/manager/message/unsend`, { id }),
  uploadManagerImage: async (key: string, image: Blob): Promise<{ id: string }> => {
    const token = await controlToken();
    const res = await fetch(`/api/projects/${enc(key)}/manager/images`, { method: "POST", headers: { "content-type": image.type, ...(token && { "x-aitrack-token": token }) }, body: image });
    const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
    if (!res.ok || !data.id) throw new ApiError(data.error ?? res.statusText, res.status);
    return { id: data.id };
  },
  managerImage: async (key: string, id: string): Promise<Blob> => {
    const token = await controlToken();
    const res = await fetch(`/api/projects/${enc(key)}/manager/images/${enc(id)}`, { headers: { ...(token && { "x-aitrack-token": token }) } });
    if (!res.ok) throw new ApiError(res.statusText, res.status);
    return res.blob();
  },
  checkWithManager: (key: string, task: string) => request<ManagerState>("POST", `/api/projects/${enc(key)}/manager/check`, { task }),
  stopManagerLook: (key: string, then: AfterStop = "leave") => request<ManagerState>("POST", `/api/projects/${enc(key)}/manager/stop`, { then }),
  addManagerNote: (key: string, text: string, here?: boolean) => request<ManagerState>("POST", `/api/projects/${enc(key)}/manager/notes`, { text, here }),
  placeManagerNote: (key: string, text: string, here: boolean) => request<ManagerState>("POST", `/api/projects/${enc(key)}/manager/notes/place`, { text, here }),
  removeManagerNotes: (key: string, texts: string[] | "all") =>
    request<ManagerState>("POST", `/api/projects/${enc(key)}/manager/notes/remove`, texts === "all" ? { all: true } : { texts }),
  approvalsSeen: (key: string, tasks?: string[]) =>
    request<ManagerState>("POST", `/api/projects/${enc(key)}/manager/approvals/seen`, tasks ? { tasks } : {}),
  // Work chats left for later.
  addProposal: (key: string, id: string, agent?: string) =>
    request<ApplyResult>("POST", `/api/projects/${enc(key)}/proposals/add`, { id, agent }),
  setProposals: (key: string, ids: string[], state: "ignored" | "open") =>
    request<TrackEvent>("POST", `/api/projects/${enc(key)}/proposals/state`, { ids, state }),
  coworkCheck: (key: string) => request<CheckedComputers>("POST", `/api/projects/${enc(key)}/cowork/check`, {}),
  coworkSuggest: (key: string, provider: ManagerProvider, language: "en" | "tr", model?: string) => request<GenerateJob>("POST", `/api/projects/${enc(key)}/cowork/suggest`, { provider, language, model }),
  coworkPreview: (key: string, answer: string) => request<SplitSuggestion>("POST", `/api/projects/${enc(key)}/cowork/preview`, { answer }),
  coworkApply: (key: string, at: string, changes: SplitChange[]) => request<{ changed: string[] }>("POST", `/api/projects/${enc(key)}/cowork/apply`, { at, changes }),
  integrateProposals: (key: string, provider: ManagerProvider, model?: string) =>
    request<GenerateJob>("POST", `/api/projects/${enc(key)}/proposals/integrate`, { provider, model }),
  previewPlan: (key: string, answer: string) =>
    request<{ plan: IntegrationPlan; dropped: string[] }>("POST", `/api/projects/${enc(key)}/proposals/preview`, { answer }),
  applyPlan: (key: string, plan: IntegrationPlan) => request<ApplyResult>("POST", `/api/projects/${enc(key)}/proposals/apply`, { plan }),
  runLog: (id: string, after = 0) =>
    request<{ lines: string[]; next: number; run: RunSummary }>("GET", `/api/runs/${enc(id)}/log?after=${after}`),
};

/** Hands a file to the browser's downloads. */
export function saveFile(name: string, file: Blob): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  // The browser reads it after the click.
  window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Fall back to a hidden textarea below.
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

/** True when the chat is set up to run on its own (not copy and paste). */
export function canRun(runners: RunnerState | null | undefined, agentId: string): boolean {
  const provider = runners?.settings.chats[agentId]?.provider;
  return Boolean(provider && provider !== "manual");
}

/**
 * Gives a task to a chat. A chat with a runner gets it right away (its session starts or
 * continues); otherwise the prompt is copied for pasting and the task is marked as sent.
 */
export async function dispatchTask(
  projectKey: string,
  taskId: string,
  agentId: string,
  runners?: RunnerState | null,
  extra?: string,
): Promise<"run" | "copied"> {
  const note = extra?.trim();
  if (canRun(runners, agentId)) {
    await api.runTask(projectKey, taskId, agentId, note || undefined);
    return "run";
  }
  const prompt = await api.taskPrompt(projectKey, taskId, agentId);
  await copyText(note ? `${prompt.trimEnd()}\n\nADDITIONAL INSTRUCTIONS FROM THE PERSON (they take precedence):\n${note}\n` : prompt);
  await api.addEvent(projectKey, { task: taskId, type: "dispatched", agent: agentId });
  return "copied";
}
