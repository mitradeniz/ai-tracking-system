import type { Agent, AwayWait, NeededPermission, PersonView, Reason, Task, TaskIssue, TaskProblem, TaskSnapshot, TrackEvent } from "@aitrack/core";
import { leftOnDone, managerReviews, modelLabel, parseLimitReason, PHONE_REPLY, problemsOfTask, replyWords, shownAs, stoppedBy, talksWithChat, WAITING_FOR_REPLY, waitsForTasks, watching, watchKind, withoutAnswered, withWatch, type LeftItem, type RefusedStep, type WatchKind } from "@aitrack/core";
import type { ChatRunner, CloudDevice, CloudView, ComputersView, ComputerView, HubProblem, KeyProblem, ManagerRun, ManagerState, PersonMessage, PlanQuestion, ProjectDetail, RunnerState, RunSummary } from "./api.ts";
import type { Key, T } from "./i18n.ts";

export interface Model {
  detail: ProjectDetail;
  tasks: Task[];
  task: Map<string, Task>;
  snap: Map<string, TaskSnapshot>;
  agent: Map<string, Agent>;
  eventsByTask: Map<string, TrackEvent[]>;
  /** How chats run on this computer and their recent runs; null when unknown. */
  runners: RunnerState | null;
}

export function buildModel(detail: ProjectDetail, runners: RunnerState | null = null): Model | null {
  if (!detail.project || !detail.board) return null;
  // Tasks held back until a time are not to be sent now; nor is one that another computer was sent and may have begun.
  const now = Date.now();
  const held = new Set([
    ...Object.entries(runners?.settings.later ?? {}).filter(([, l]) => Date.parse(l.at) > now).map(([id]) => id),
    ...Object.entries(runners?.away ?? {}).filter(([, w]) => isAsked(w)).map(([id]) => id),
  ]);
  const project = detail.project;
  // What a chat on another computer watches is not in its events: it is shown like one that watches here.
  const watches = runners?.watches ?? {};
  if (Object.keys(watches).length) detail = { ...detail, board: { ...detail.board, tasks: detail.board.tasks.map((t) => withWatch(t, watches[t.id], now)) } };
  if (held.size) {
    const board = detail.board!;
    detail = {
      ...detail,
      project,
      board: {
        ...board,
        tasks: board.tasks.map((t) => (held.has(t.id) && t.dispatchable ? { ...t, dispatchable: false } : t)),
        agents: board.agents.map((a) => ({ ...a, dispatchable: a.dispatchable.filter((id) => !held.has(id)) })),
      },
    };
  }
  const eventsByTask = new Map<string, TrackEvent[]>();
  for (const e of detail.events) {
    const list = eventsByTask.get(e.task) ?? [];
    list.push(e);
    eventsByTask.set(e.task, list);
  }
  const board = detail.board!;
  return {
    detail,
    tasks: project.tasks,
    task: new Map(project.tasks.map((t) => [t.id, t])),
    snap: new Map(board.tasks.map((t) => [t.id, t])),
    agent: new Map(project.agents.map((a) => [a.id, a])),
    eventsByTask,
    runners: runners && detail.key ? runners : null,
  };
}

/** The chat's runner, or null when it is run by hand. */
export function runnerOf(model: Model, agentId: string | null | undefined): ChatRunner | null {
  if (!agentId) return null;
  const r = model.runners?.settings.chats[agentId];
  return r && r.provider !== "manual" ? r : null;
}

/** The chat's run in progress, if any. */
export function activeRun(model: Model, agentId: string | null | undefined): RunSummary | undefined {
  return model.runners?.runs.find((r) => r.agent === agentId && r.state === "running");
}

/** The latest run of a task. */
export function lastRunOf(model: Model, taskId: string): RunSummary | undefined {
  return model.runners?.runs.find((r) => r.task === taskId);
}

/** A model as people call it ("Opus 5.6"), or its id when it is written another way. */
export const modelName = (id: string): string => modelLabel(id) ?? id;

/** A model in a list to pick from: an alias says it follows the newest version (and which that is now), a version that it stays. */
export function modelOption(m: { id: string; label: string; latest?: boolean; now?: string; pinned?: boolean }, t: T): string {
  if (m.latest) return m.now ? t("run_modelLatestNow", { name: m.label, now: m.now.startsWith(`${m.label} `) ? m.now.slice(m.label.length + 1) : m.now }) : t("run_modelLatest", { name: m.label });
  if (m.pinned) return t("run_modelPinned", { name: m.label });
  return m.label;
}

export const PROVIDER_LABEL: Record<string, string> = {
  codex: "Codex",
  claude: "Claude Code",
  copilot: "Copilot",
  antigravity: "Antigravity",
  gemini: "Gemini",
  cursor: "Cursor",
  deepseek: "DeepSeek",
  custom: "CLI",
  manual: "",
};

export function agentName(model: Model, id: string | null | undefined): string {
  if (!id) return "—";
  return model.agent.get(id)?.name ?? id;
}

/** Another computer that has a task or a chat (its device id on the board), as it is shown; null for this one. "off": it is known not to be there. */
export function computerOf(model: Model, id: string | undefined, t: T): { name: string; off: boolean } | null {
  if (id === undefined) return null;
  const c = model.runners?.computers?.find((x) => x.id === id);
  return { name: c?.name ?? t("computer_other"), off: c?.on === false };
}

/** Why a ready task waits for another computer, one line for each; "asked": one has it, or may have it. */
export function awayLines(model: Model, waits: AwayWait[] | undefined, t: T): Array<{ why: AwayWait["why"]; name: string; text: string }> {
  return (waits ?? []).map((w) => {
    const { name } = computerOf(model, w.computer ?? "", t)!;
    return { why: w.why, name, text: w.why === "limit" ? t(w.until ? "away_limit" : "away_limitOpen", { name, time: w.until ? untilText(Date.parse(w.until)) : "" }) : t(`away_${w.why}`, { name }) };
  });
}

/** Why a ready task does not begin by itself although its chat has nothing to do; null when it does, or says so elsewhere. */
export function startLine(model: Model, s: TaskSnapshot, t: T): string | null {
  const wait = s.status === "ready" ? model.runners?.waits?.[s.id] : undefined;
  if (!wait) return null;
  const lead = model.runners?.lead;
  switch (wait.why) {
    case "lead":
      return lead?.name ? t(lead.returns ? "start_leadBack" : "start_lead", { name: lead.name }) : t(lead?.untrusted ? "cloud_leadStrangerUnknown" : "start_leadUnknown");
    case "person":
      return t("start_person", { task: wait.task });
    case "limit":
      return t("start_limit", { time: untilText(Date.parse(wait.until)) });
    case "full":
      return t(wait.all ? "start_fullAll" : "start_full", { n: wait.n });
    case "failed":
      return t("start_failed", { why: localError(wait.detail, t) });
    case "window":
      if (/waits for an answer/.test(wait.detail)) return t("start_windowAsks");
      if (/Python 3 was not found/.test(wait.detail)) return t("start_windowPython");
      if (/its relay did not start|could not take the last message/.test(wait.detail)) return t("start_windowDeaf");
      if (/goes on by itself/.test(wait.detail)) return t("start_windowLimit");
      return t("start_window");
    default:
      return t(`start_${wait.why}`);
  }
}

/** When the manager looks again, and why it waits; null when it does not wait. */
export function nextLook(model: Model, t: T): string | null {
  const next = model.runners?.manager?.settings.enabled ? model.runners.manager.next : undefined;
  return next ? t(`next_${next.why}`, { time: untilText(Date.parse(next.at)) }) : null;
}

/** What the manager does about finished work that it reviews: it looks now, soon, or why it does not yet. */
export function reviewLine(model: Model, s: TaskSnapshot, t: T): string | null {
  const { manager, lead } = model.runners ?? {};
  if (s.status !== "review" || s.elsewhere || !manager?.settings.enabled || !managerReviews(manager.settings)) return null;
  if (manager.live?.about.includes(s.id)) return t("review_now");
  const yours = withPerson(model, s.id);
  if (yours) return yours.kept ? null : t("review_talk");
  if (lead?.here === false) return !lead.returns ? null : lead.name ? t("review_lead", { name: lead.name }) : t("review_hub");
  return nextLook(model, t) ?? t("review_soon");
}

/** On which computer a task is and why, while the computers work together; null otherwise, and for one that is nowhere. "off": that one is not there. */
export function placeLine(model: Model, s: TaskSnapshot, t: T): { name: string; why?: string; off: boolean; text: string } | null {
  const together = model.runners?.together;
  if (!together || s.status === "ready" || s.status === "waiting" || s.status === "done") return null;
  const there = s.elsewhere ? computerOf(model, s.computer, t) : null;
  const name = there?.name ?? t("place_here");
  const at = together.places[s.id];
  const why = at && at.computer === (s.elsewhere ? s.computer : undefined) ? t(`place_${at.why}`) : undefined;
  const off = there?.off === true;
  return { name, off, ...(why && { why }), text: `${name}${off ? ` · ${t("computer_off")}` : ""}${why ? ` · ${why}` : ""}` };
}

/** What a ready task waits for although a chat is free, while the computers work together. */
export function togetherLine(model: Model, s: TaskSnapshot, t: T): string | null {
  const wait = s.status === "ready" ? model.runners?.together?.waits[s.id] : undefined;
  if (!wait) return null;
  if (wait.why === "load") return t("together_load");
  if (wait.next) return t("together_next", { task: wait.task });
  return wait.path === undefined ? t("together_noPaths", { task: wait.task }) : t("together_paths", { task: wait.task, path: wait.path });
}

/** The open tasks, and how many of them do not say which paths they change: those stay on one computer at a time. */
export function withoutPaths(model: Model): { open: number; none: number } {
  const open = (model.detail.project?.tasks ?? []).filter((x) => model.snap.get(x.id)?.status !== "done");
  return { open: open.length, none: open.filter((x) => !x.allowedPaths.length).length };
}
export const isAsked = (waits: AwayWait[] | undefined): boolean => waits?.some((w) => w.why === "asked" || w.why === "sent") === true;

/** One field of what a side of a plan change has. Without a label: it is the only one. */
export interface PlanLine {
  label: string;
  text: string;
  differs: boolean;
}

const PLAN_FIELDS: Record<string, Key> = {
  title: "plan_field_title",
  name: "plan_field_name",
  agent: "plan_field_agent",
  role: "plan_field_role",
  body: "plan_field_body",
  milestone: "plan_field_milestone",
  language: "plan_field_language",
  requireApproval: "plan_field_requireApproval",
  description: "te_description",
  instructions: "te_instructions",
  acceptance: "te_acceptance",
  allowedPaths: "te_paths",
  dependsOn: "te_deps",
  prompts: "te_prompts",
  bootstrapPrompts: "te_prompts",
  alsoAgents: "te_also",
  estimateDays: "te_estimate",
  tags: "te_tags",
  scope: "te_scope",
  tool: "agentTool",
  maxParallel: "agentParallel",
  cowork: "ps_cowork",
  capabilities: "plan_field_capabilities",
  quickPrompts: "plan_field_quickPrompts",
  color: "plan_field_color",
  date: "plan_field_date",
  links: "plan_field_links",
  dispatch: "plan_field_dispatch",
  report: "plan_field_report",
};

/** A change to the shared plan that waits for the person, in words: what it is about, why it waits, and what each side has. */
export function planChangeText(change: PlanQuestion, project: ProjectDetail["project"], t: T): { what: string; why: string; mine: PlanLine[]; theirs: PlanLine[] } {
  const { at, was, now, there, why, needs, detail } = change;
  const field = (name: string) => (Object.hasOwn(PLAN_FIELDS, name) ? t(PLAN_FIELDS[name]!) : name);
  const chat = (id: unknown) => project?.agents.find((a) => a.id === id)?.name ?? String(id);
  const say = (name: string | undefined, v: unknown): string => {
    if (Array.isArray(v)) return v.map((x) => (name === "alsoAgents" ? chat(x) : typeof x === "object" ? JSON.stringify(x) : String(x))).join(", ");
    if (typeof v === "boolean") return v ? "✓" : "✕";
    return v !== null && typeof v === "object" ? JSON.stringify(v, null, 1) : name === "agent" ? chat(v) : String(v);
  };
  const empty = (v: unknown) => v === undefined || v === "" || (Array.isArray(v) && !v.length);
  const whole = at.id !== undefined && at.field === undefined;
  /** "alone": the other side does not have it. Then what changed comes first, also what was emptied, against how it was. */
  const lines = (side: unknown, other: unknown, alone = false): PlanLine[] => {
    if (!whole) return empty(side) ? [] : [{ label: "", text: say(at.field, side), differs: false }];
    if (side === undefined) return [];
    const [a, b] = [side as Record<string, unknown>, (other ?? {}) as Record<string, unknown>];
    const all = Object.keys(alone ? { ...a, ...b } : a)
      .filter((k) => k !== "id" && !(empty(a[k]) && (!alone || empty(b[k]))))
      .map((k) => ({ label: field(k), text: empty(a[k]) ? "—" : say(k, a[k]), differs: other !== undefined && (empty(a[k]) || say(k, a[k]) !== say(k, b[k])) }));
    return alone ? [...all.filter((l) => l.differs), ...all.filter((l) => !l.differs)] : all;
  };
  const named = (v: unknown) => (v && typeof v === "object" ? ((v as { title?: string; name?: string }).title ?? (v as { name?: string }).name) : undefined);
  const part = at.part === "plan" ? "project" : at.part;
  let what: string;
  if (at.id !== undefined) {
    const list = { tasks: project?.tasks, agents: project?.agents, milestones: project?.milestones, prompts: undefined }[at.part as "tasks"] as Array<{ id: string; title?: string; name?: string }> | undefined;
    const name = whole ? (named(now) ?? named(there) ?? named(was)) : named(list?.find((x) => x.id === at.id));
    what = `${t(`plan_what_${part.slice(0, -1)}` as Key, { id: at.id })}${name ? ` · ${name}` : ""}${at.field ? ` · ${field(at.field)}` : ""}`;
  } else if (at.field === "order") what = t(`plan_what_order_${part}` as Key);
  else what = `${t(`plan_what_${part}` as Key)}${at.field ? ` · ${field(at.field)}` : ""}`;
  const reason = why === "both" && whole && now === undefined ? "removed" : why;
  return { what, why: t(`plan_why_${reason}` as Key, { id: (why === "sameId" ? at.id : needs?.[0]?.id) ?? "", detail: localProblems(detail ?? "", t) }), mine: lines(now, there ?? was, there === undefined), theirs: lines(there, now ?? was, now === undefined) };
}

/** When a CLI's usage limit resets, as a short local time: "15:00", or "Mon 09:00" on another day. */
export function untilText(until: number): string {
  const d = new Date(until);
  const today = d.toDateString() === new Date().toDateString();
  return d.toLocaleString(undefined, today ? { hour: "2-digit", minute: "2-digit" } : { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

/** The end of the tracker's reason for a task whose Terminal window is gone. */
const WINDOW_GONE = " Reply to go on (a new window continues the same conversation), send it again, or settle it if its work is done.";

/** What it says first when the chat never got the text its window was opened with. */
const NOT_REACHED = "What it was sent had not reached the chat: its next window gets all of it again.";

/** Reasons the tracker writes itself, shown in the UI language. Any other is a chat's own words, also one that only begins like these: it stays as it is. */
export function localReason(reason: string, t: T): string {
  const limit = parseLimitReason(reason);
  if (limit) return t("run_reason_limit", { cli: limit.cli, time: untilText(limit.until) });
  if (reason === WAITING_FOR_REPLY) return t("run_state_waiting");
  const stopped = stoppedBy(reason);
  if (stopped) return t(stopped === "person" ? "run_reason_stopped" : "run_reason_closed");
  if (reason.startsWith("Needs you: ")) return t("run_reason_needs", { message: reason.slice(11) });
  const unread = "Its report could not be read, so the tracker did not take it: ";
  if (reason.startsWith(unread)) return t("run_reason_unreadReport", { why: reason.slice(unread.length) });
  const watched = /^It watched ([\s\S]*) until (\d\d:\d\d) and has not gone on since\.$/.exec(reason);
  if (watched) return t("run_reason_watchedOut", { what: watched[1]!, time: watched[2]! });
  const other = /^Its last message reports on ([^\n]+?), not on this task(?:(, also after it was told which one it is at work on)|, and it could not be told so: ([\s\S]*))?\.? Reply to it, or send the task again\.$/.exec(reason);
  if (other) return `${t(other[2] ? "run_reason_otherReportTwice" : "run_reason_otherReport", { tasks: other[1]! })}${other[3] ? ` (${other[3]})` : ""}`;
  // Only with the tracker's own end to it: a chat may write a sentence that begins like this.
  if (reason.endsWith(WINDOW_GONE)) {
    if (reason.startsWith(NOT_REACHED)) return t("run_reason_notReached");
    const twice = / It was opened again by itself less than an hour ago, so not once more\. Reply to go on/.test(reason);
    if (twice) return t("run_reason_windowTwice");
    if (reason.startsWith("Its Terminal window closed while it was at work on it, before it reported. Reply")) return t("run_reason_windowClosed");
  }
  if (DEEPSEEK_NO_KEY.test(reason)) return t("err_deepseekKey");
  return reason;
}

/** How to install each CLI (macOS and Linux), and the command that signs in the first time. */
export const INSTALL: Record<string, { install: string; login: string }> = {
  claude: { install: "curl -fsSL https://claude.ai/install.sh | bash", login: "claude" },
  codex: { install: "npm install -g @openai/codex", login: "codex login" },
  copilot: { install: "npm install -g @github/copilot", login: "copilot" },
  antigravity: { install: "curl -fsSL https://antigravity.google/cli/install.sh | bash", login: "agy" },
  gemini: { install: "npm install -g @google/gemini-cli", login: "gemini" },
  cursor: { install: "curl https://cursor.com/install -fsS | bash", login: "cursor-agent login" },
  // DeepSeek Harness needs Node.js 24.9 or newer. It reads the API key from ~/.dsh/.env; the key never goes through the tracker.
  deepseek: { install: "npm install -g @deepseek-ai/dsh", login: "mkdir -p ~/.dsh && echo 'DEEPSEEK_API_KEY=<your key>' >> ~/.dsh/.env" },
};

/** What validateProject (packages/core/src/graph.ts) finds in a project that can be read. The groups are what the text names. */
const PROJECT_PROBLEMS: Array<[Key, RegExp]> = [
  ["problem_agentTwice", /Duplicate agent id "(?<agent>[^"]*)"\./g],
  ["problem_agentPrompt", /Agent "(?<agent>[^"]*)" refers to unknown prompt "(?<prompt>[^"]*)"\./g],
  ["problem_taskTwice", /Duplicate task id "(?<task>[^"]*)"\./g],
  ["problem_agent", /Task "(?<task>[^"]*)" is assigned to unknown agent "(?<agent>[^"]*)"\./g],
  ["problem_alsoAgent", /Task "(?<task>[^"]*)" lists unknown agent "(?<agent>[^"]*)"\./g],
  ["problem_taskPrompt", /Task "(?<task>[^"]*)" refers to unknown prompt "(?<prompt>[^"]*)"\./g],
  ["problem_empty", /Task "(?<task>[^"]*)" has no prompts and no instructions; the copied prompt will be almost empty\./g],
  ["problem_milestone", /Task "(?<task>[^"]*)" refers to unknown milestone "(?<milestone>[^"]*)"\./g],
  ["problem_itself", /Task "(?<task>[^"]*)" depends on itself\./g],
  ["problem_dependsOn", /Task "(?<task>[^"]*)" depends on unknown task "(?<other>[^"]*)"\./g],
  ["problem_cycle", /Dependency cycle: (?<cycle>[^\s"]+(?: -> [^\s"]+)+)\.(?=\s|$)/g],
];

/** The problems of a project in the UI language, one or several in a row. What is not known here stays as it was written. */
export function localProblems(text: string, t: T): string {
  const said: string[] = [];
  // Each sentence is kept aside, so that no other one is looked for in the names it holds.
  for (const [key, form] of PROJECT_PROBLEMS)
    text = text.replace(form, (...m) => `\u0000${said.push(t(key, m.at(-1) as Record<string, string>)) - 1}\u0000`);
  // They come with a space between them, or with "; " (packages/core/src/edit.ts): each is a sentence with an end of its own.
  return text.replace(/\u0000(\d+)\u0000(; (?=\S))?/g, (as, n: string, next?: string) => (said[Number(n)] === undefined ? as : said[Number(n)]! + (next ? " " : "")));
}

/**
 * Why an edit was refused: the sentences of packages/core/src/edit.ts, and of the ones that decide about a plan change
 * (plans.ts in the server, plan-merge.ts and split.ts in the core). The whole message is one of them, the groups are
 * what it names. fileIssues.test.ts reads those files: a new sentence there needs a line here.
 */
const EDIT_REFUSALS: Array<[Key, RegExp]> = [
  ["err_editId", /^The (?:task |prompt )?id may contain letters, digits, "\.", "_" and "-" and must start with a letter or digit\.$/],
  ["err_editNoPrompt", /^Unknown prompt "(?<id>[^"]*)"\.?$/],
  ["err_editNoChat", /^Unknown chat "(?<id>[^"]*)"\.?$/],
  ["err_editNoTask", /^Unknown task "(?<id>[^"]*)"\.?$/],
  ["err_editChatHasTasks", /^(?<n>\d+) task\(s\) belong to this chat; choose a chat to move them to\.$/],
  ["err_editTaskTitle", /^Give the task a title\.$/],
  ["err_editTaskThere", /^A task with the id "(?<id>[^"]*)" already exists\.$/],
  ["err_editTaskChat", /^Choose the chat that takes this task\.$/],
  ["err_editTaskItself", /^A task cannot depend on itself\.$/],
  ["err_editEstimate", /^The estimate must be between 0 and 365 days\.$/],
  ["err_editPromptEmpty", /^The prompt text is empty\.$/],
  ["err_editPromptThere", /^A prompt with the id "(?<id>[^"]*)" already exists\.$/],
  ["err_editProjectName", /^Give the project a name\.$/],
  ["err_editFolder", /^That is not a folder path\.$/],
  ["err_editRepair", /^The project file (?:has errors; repair them first|cannot be read)\.$/],
  ["err_planChoice", /^This cannot be chosen here\.$/],
  ["err_planGone", /^(?<id>\S+) is not in the plan any more\.$/],
  ["err_planBoth", /^Only two new tasks can both stay\.$/],
];

/**
 * Why a project was not made, opened or planned: manager.ts and runners/generate.ts in the server, and what
 * readGeneratedProject in the core says of an AI's answer. newProject.test.ts reads those files.
 */
const NEW_REFUSALS: Array<[Key, RegExp]> = [
  ["err_newNoFile", /^File not found: (?<path>[\s\S]+)$/],
  ["err_newFileThere", /^File already exists: (?<path>[\s\S]+)$/],
  ["err_newNoFolder", /^Folder not found: (?<path>[\s\S]+)$/],
  ["err_newNotFolder", /^Not a folder: (?<path>[\s\S]+)$/],
  ["err_newHasTasks", /^This project already has tasks; add new ones one by one instead\.$/],
  ["err_newProjectId", /^The project id must stay "(?<id>[^"]*)"\.$/],
  ["err_newNoPlan", /^Describe the plan first\.$/],
  ["err_newPlanLong", /^The plan is too long; shorten it or split it into milestones\.$/],
  ["err_newNoCli", /^(?<name>.+) was not found\. Install it and sign in once in a terminal, or choose "Use another AI"\.$/],
  ["err_newClosing", /^The app is closing\.$/],
  ["err_newStopped", /^Stopped after (?<n>\d+) minutes\.$/],
  ["err_newExited", /^(?<name>.+) exited with code (?<code>\d+|null)$/],
  ["err_newNoJob", /^Unknown job "[^"]*"$/],
  ["err_newNoJson", /^The answer (?:does not contain a JSON document|is not a JSON object)\.$/],
  ["err_newTooLarge", /^Request body is too large\.$/],
  ["file_json", /^Not valid JSON: [\s\S]*$/],
  ["err_internal", /^Internal error$/],
];

/** What the schema (zod) says about one field: "name: Too small: expected string to have >=1 characters". The first that fits counts. */
const FIELD_REFUSALS: Array<[Key, RegExp]> = [
  ["err_fieldEmpty", /^Too small: expected string to have >=1 characters$/],
  ["err_fieldLong", /^Too big: expected string to have <=(?<n>\d+) characters$/],
  ["err_fieldLeast", /^Too small: expected number to be >=(?<n>[\d.]+)$/],
  ["err_fieldMost", /^Too big: expected number to be <=(?<n>[\d.]+)$/],
  ["err_fieldAbove", /^Too small: expected number to be >(?<n>[\d.]+)$/],
  ["err_fieldMissing", /^Invalid input: expected .+, received undefined$/],
  ["err_editId", /^\w+ id may contain letters, digits, "\.", "_" and "-" and must start with a letter or digit$/],
  ["err_fieldDate", /^Use YYYY-MM-DD$/],
  ["err_fieldWhole", /^Invalid input: expected int, received number$/],
  ["err_fieldWrong", /^(?:Too small|Too big|Invalid (?:input|string|option|key|element))(?:: .*)?$/],
];

/** The first of these sentences that the text is, in the UI language. */
function said(text: string, forms: Array<[Key, RegExp]>, t: T): string | undefined {
  for (const [key, form] of forms) {
    const m = form.exec(text);
    if (m) return t(key, m.groups);
  }
  return undefined;
}

/** What a field is called on the screen; undefined for one that has no name there. */
const fieldName = (name: string, t: T): string | undefined => (name === "id" ? t("te_id") : Object.hasOwn(PLAN_FIELDS, name) ? t(PLAN_FIELDS[name]!) : undefined);

function editRefusal(message: string, t: T): string | undefined {
  const whole = said(message, EDIT_REFUSALS, t) ?? said(message, NEW_REFUSALS, t);
  if (whole !== undefined) return whole;
  // Several fields come with "; " between them. One that is not known here leaves the whole message as it was written.
  const fields = message.split("; ").map((one) => {
    const [, name, why = one] = /^(\w+)(?:\.\w+)*: ((?:Too|Invalid) .*)$/.exec(one) ?? [];
    const text = said(why, FIELD_REFUSALS, t);
    return text === undefined || name === undefined ? text : `${fieldName(name, t) ?? name}: ${text}`;
  });
  return fields.every((f) => f !== undefined) ? fields.join(" ") : undefined;
}

/**
 * One line of what the check of a plan found, in the UI language: "tasks.0.title: Too small: …" or
 * "tasks[1].id: Duplicate task id …". The place comes last. What is not known here stays as it was written.
 */
export function planProblem(line: string, t: T): string {
  const [, at, what = line] = /^([\w$-]+(?:[.[][^:]*)?): ([\s\S]+)$/.exec(line) ?? [];
  const field = said(what, FIELD_REFUSALS, t);
  const text = field ?? said(what, NEW_REFUSALS, t) ?? localProblems(what, t);
  if (text === what) return line;
  // The sentences about the plan name their task; those of the schema are about the last field of the place.
  const name = field !== undefined && at !== undefined ? fieldName(at.split(".").filter((x) => !/^\d+$/.test(x)).at(-1) ?? "", t) : undefined;
  return `${name === undefined ? "" : `${name}: `}${text}${at === undefined ? "" : ` (${at})`}`;
}

/** What a new project was refused for: the schema's own list, as zod writes it into the message of its error. */
function schemaList(text: string, t: T): string {
  try {
    const list = JSON.parse(text) as Array<{ path: Array<string | number>; message: string }>;
    return list.map((i) => planProblem(i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message, t)).join(" ");
  } catch {
    return text;
  }
}

/** Why a step of the manager was refused, as the server says it, in the UI language. What is not known here stays as it is. */
const REFUSALS: Record<string, Key> = {
  "Not a task waiting for a decision.": "mgr_no_notWaiting",
  "Finished: only its open problems can be closed.": "mgr_no_finished",
  "No such open problem.": "mgr_no_problem",
  "Only one action per task.": "mgr_no_one",
  "It has open problems; left for the person.": "mgr_no_problems",
  "A finished task in review is only approved, or left for the person.": "mgr_no_review",
  "Unknown action.": "mgr_no_unknown",
  "No task given.": "mgr_no_task",
  "Unknown task.": "mgr_no_task",
};
export function refusedReason(detail: string, t: T): string {
  const known = REFUSALS[detail];
  if (known) return t(known);
  const talks = /^The person talks with (.+) about (\S+) themselves;/.exec(detail);
  if (talks) return t("mgr_no_yours", { chat: talks[1]!, task: talks[2]! });
  const held = /^(\S+) waits until (.+?) \(/.exec(detail);
  if (held) return t("mgr_no_held", { task: held[1]!, when: held[2]! });
  if (/ needs full authority; left for the person\.$/.test(detail)) return t("mgr_no_authority");
  return detail;
}

/** Steps of the same kind refused for the same reason, together: how many, and on which tasks. */
export function sameRefusals(steps: Array<{ type: string; task?: string; detail: string }>): Array<{ type: string; detail: string; n: number; tasks: string[] }> {
  const groups = new Map<string, { type: string; detail: string; n: number; tasks: string[] }>();
  for (const { type, task, detail } of steps) {
    const id = `${type}\u0000${detail}`;
    const g = groups.get(id) ?? { type, detail, n: 0, tasks: [] };
    groups.set(id, g);
    g.n += 1;
    if (task && !g.tasks.includes(task)) g.tasks.push(task);
  }
  return [...groups.values()];
}

/** What putting the Terminal windows in order did, in a sentence. */
export function tidied({ arranged, kept, elsewhere = 0 }: { arranged: number; kept: number; elsewhere?: number }, t: T): string {
  if (!arranged) return t(kept ? "tidy_noneKept" : "tidy_none");
  const done = kept ? t("tidy_doneKept", { n: arranged, kept }) : t("tidy_done", { n: arranged });
  return elsewhere ? `${done}. ${t("tidy_elsewhere", { n: elsewhere })}` : done;
}

/** Errors the tracker explains in English, shown in the UI language. */
/** DeepSeek's one-shot mode reads its key from the environment or ~/.dsh/.env only, not from its web app. */
const DEEPSEEK_NO_KEY = /MISSING_CREDENTIAL[\s\S]*deepseek|no API key for provider route "deepseek/i;

export function localError(message: string, t: T): string {
  if (message.startsWith("The tracker answers only to the app's control token")) return t("err_noToken");
  if (DEEPSEEK_NO_KEY.test(message)) return t("err_deepseekKey");
  if (message.startsWith("macOS does not let the app control the terminal app.")) return t("err_automation");
  if (message.startsWith("macOS asks on this computer's screen whether the app may control")) return t("err_automationAsks");
  if (message.startsWith("Its window was not found in the terminal app")) return t("err_windowGone");
  if (message.startsWith("Terminal did not answer in time")) return t("err_tidyLate");
  if (message === "This chat has no open Terminal window.") return t("err_noWindow");
  if (message.startsWith("This is not the question the chat's Terminal window asks now")) return t("err_notWindowCard");
  if (message.startsWith("Its Terminal window no longer asks this") || message === "This chat's Terminal window asks nothing now.") return t("err_windowAnswered");
  if (message === "The manager is off.") return t("err_managerOff");
  if (message === "The manager is not looking at this project now.") return t("err_notLooking");
  if (message === "The manager is carrying out what it decided; it ends in a moment.") return t("err_lookActing");
  const elsewhere = /^(\S+) is with a chat on another computer\./.exec(message);
  if (elsewhere) return t("err_elsewhere", { task: elsewhere[1]! });
  const sentAway = /^(\S+) was sent to another computer(?: \((.*)\))?, and it is not known yet/.exec(message);
  if (sentAway) return sentAway[2] ? t("err_sentAway", { task: sentAway[1]!, name: sentAway[2] }) : t("err_sentAwayOther", { task: sentAway[1]! });
  const signIn = /^(\S+) needs your own sign-ins/.exec(message);
  if (signIn) return t("err_signIn", { task: signIn[1]! });
  if (message.startsWith("This computer is not connected to your others")) return t("away_hubSend");
  if (/^The hub cannot be reached, so \S+ waits/.test(message)) return t("away_hub");
  if (message.startsWith("Another computer manages this project now")) return t("err_awayLead");
  if (message.startsWith("A computer that is not trusted here manages this project now")) return t("err_awayStranger");
  if (message === "This project is not shared with another computer.") return t("err_awayAlone");
  const full = /^As many chats work on this computer as may at once \((\d+),/.exec(message);
  if (full) return t("err_computerFull", { n: Number(full[1]) });
  const way = /^(\S+) waits for (\S+): (?:both change (.+)|one of them names no paths, .*)\.$/.exec(message);
  if (way) return way[3] ? t("together_paths", { task: way[2]!, path: way[3] }) : t("together_noPaths", { task: way[2]! });
  if (/^\S+ waits: this computer is at its limit now/.test(message)) return t("err_computerBusy");
  if (message.startsWith("The computers have to be looked at again first")) return t("err_coworkLook");
  if (message.startsWith("The plan changed meanwhile, so nothing was written")) return t("err_coworkStale");
  if (message === "This was decided already.") return t("err_planDecided");
  const breaks = /^The plan does not allow it now: ([\s\S]+)$/.exec(message);
  if (breaks) return t("err_planRules", { why: localProblems(breaks[1]!, t) });
  const refused = /^The (change would make the file invalid|project file has errors; fix them before editing): ([\s\S]*)$/.exec(message);
  if (refused) return t(refused[1]!.startsWith("change") ? "err_editBreaks" : "err_editBroken", { why: localProblems(refused[2]!, t) }).trim();
  const plan = /^The project file has errors: ([\s\S]+)$/.exec(message);
  if (plan) return t("err_planBroken", { why: editRefusal(plan[1]!, t) ?? localProblems(plan[1]!, t) });
  const made = /^Invalid project: ([\s\S]+)$/.exec(message);
  if (made) return t("err_newInvalid", { why: schemaList(made[1]!, t) });
  const edit = editRefusal(message, t);
  if (edit !== undefined) return edit;
  if (message === "This request is not open any more.") return t("ca_err_gone");
  if (message.startsWith("The computer that asked for this")) return t("ca_err_computer");
  if (message === "The folder is another one now.") return t("ca_err_folder");
  if (message.startsWith("Some changes do not fit the plan now")) return t("ca_err_plan");
  if (message.startsWith("The computers cannot work together yet")) return t("ca_err_cowork");
  if (/ has a key with that code\./.test(message)) return t("err_cloudCode");
  // The hub still lists it, and lets nobody approve it any more.
  if (/^(The hub: )?its pairing expired/.test(message)) return t("err_cloudExpired");
  if (message.startsWith("The hub cannot be reached")) return t("err_cloudUnreachable");
  if (message.startsWith("This computer is not connected to the hub now")) return t("hub_offline");
  if (message.startsWith("This computer's policy.json cannot be read")) return t("hub_noPolicy");
  if (message.startsWith("This project cannot be opened here now") || message === "This project is on this computer already.") return t("hub_changed");
  if (message.startsWith("The hub cannot remove projects yet")) return t("hub_tooOld");
  const sharer = /^A computer still shares this project: ([\s\S]+)$/.exec(message);
  if (sharer) return sharer[1] === "one that is not trusted here" ? t("hub_sharedUnknown") : t("hub_shared", { names: sharer[1]! });
  if (message.startsWith("Choose the project's code folder")) return t("hub_noFolder");
  const taken = /^(The project's file is in this folder already|Another file has this name already): ([\s\S]+)$/.exec(message);
  if (taken) return t(taken[1]!.startsWith("Another") ? "hub_nameTaken" : "hub_fileThere", { path: taken[2]! });
  if (message.startsWith("The hub must be https") || message.startsWith("Give the hub's address")) return t("err_cloudHttps");
  if (message.includes("wrong or used setup code")) return t("err_cloudSetupCode");
  if (message.startsWith("This computer's settings for the hub are damaged")) return t("cloud_configBroken");
  if (message.startsWith("The list of trusted devices could not be changed")) return t("err_cloudTrustList");
  if (message.startsWith("That is a vault's service")) return t("err_cloudVaultActive");
  if (message.startsWith("That is this computer's own code")) return t("err_cloudOwnCode");
  if (message.startsWith("That device says its key asks for you")) return t("err_cloudStrong");
  if (message.startsWith("That device says it is a computer")) return t("err_cloudComputer");
  if (message.startsWith("That device did not register as a computer")) return t("err_cloudNotComputer");
  if (/^(The hub: )?not an active device/.test(message)) return t("err_cloudPending");
  if (/^(The hub: )?(no device that can approve others would be left|the last active device cannot be revoked)/.test(message)) return t("err_cloudLast");
  if (/^(The hub: )?too many requests/.test(message)) return t("cloud_problem_busy");
  if (/^(The hub: )?(expired|issued in the future)$/.test(message)) return t("cloud_problem_clock");
  if (message.startsWith("The manager answered that message already")) return t("err_chatAnswered");
  if (message.startsWith("The manager is reading that message")) return t("err_chatReading");
  if (message.startsWith("Too many messages wait")) return t("err_chatFull");
  if (message.startsWith("Attach a PNG, JPEG")) return t("err_chatImageType");
  if (message.startsWith("The image is larger than")) return t("err_chatImageBig");
  if (message.startsWith("An image of the message is not there")) return t("err_chatImageGone");
  const nothing = /^(\S+) is (\w+): there is nothing to check\.$/.exec(message);
  if (nothing) return t("err_nothingToCheck", { task: nothing[1]!, status: t(`status_${nothing[2]}` as Key) });
  let m = /^The project's code folder does not exist yet: (.+) \(settings\.repoPath in the project file\)\./.exec(message);
  if (m) return t("err_codeFolderMissing", { path: m[1]! });
  m = /^This chat's working folder was not found: (.+)\. Choose another one/.exec(message);
  if (m) return t("err_workdirMissing", { path: m[1]! });
  // The chats' own macOS user, and the manager's (docs/chats-user.md).
  m = /^The (chats'|manager's) own macOS user (is not set up|does not answer|is not one of its own)/.exec(message);
  if (m) {
    const missing = m[2] === "is not set up";
    return t(m[1] === "chats'" ? (missing ? "err_ownNotSetUp" : "err_ownNoAnswer") : missing ? "err_mgrNotSetUp" : "err_mgrNoAnswer");
  }
  m = /^The chats' own macOS user cannot (?:open|write in) (.+)\. Choose a folder/.exec(message);
  if (m) return t("err_ownFolder", { path: m[1]! });
  m = /^The manager's own macOS user cannot open (.+)\. Choose a folder/.exec(message);
  if (m) return t("err_mgrFolder", { path: m[1]! });
  m = /^The repository in (.+) belongs to you, not to the chats' own macOS user/.exec(message);
  if (m) return t("err_ownRepository", { path: m[1]! });
  m = /^(.+) was not found for the (chats'|manager's) own macOS user/.exec(message);
  if (m) return t(m[2] === "chats'" ? "err_ownProgram" : "err_mgrProgram", { name: m[1]! });
  m = /^DeepSeek Harness cannot run as the (chats'|manager's) own/.exec(message);
  if (m) return t(m[1] === "chats'" ? "err_ownDeepseek" : "err_mgrDeepseek");
  if (message.startsWith("A chat of this project works, or its Terminal window is open")) return t("err_ownBusy");
  m = /^(.+) was not found \(([^)]+)\)\. Install it/.exec(message);
  if (m) {
    const how = INSTALL[m[2]!];
    return how ? t("err_cliMissingHow", { name: m[1]!, install: how.install, login: how.login }) : t("err_cliMissing", { name: m[1]! });
  }
  // A new project may be refused with nothing but what is wrong in it.
  return localProblems(message, t);
}

/**
 * What the cloud screen says when something is not as it should be: why this computer is not connected
 * ("state"), and why the list of devices is not from now ("list"). The reason is said once.
 */
export function cloudNotes(view: CloudView, t: T, lang: string): { state?: string; list?: string } {
  if (!view.enabled) return {};
  // Said where the code would be (keyNote).
  if (isKeyProblem(view.problem)) return { list: t("cloud_listNone") };
  const say = (problem: CloudView["problem"], error: string | undefined) =>
    // Said in a note of its own, with how much and what to do (clockNote, waitNote).
    (problem === "clock" && view.clockOff !== undefined) || (problem === "waiting" && waitNote(view, t, 0)) ? undefined : problem ? t(`cloud_problem_${problem}` as Key) : error && localError(error, t);
  const online = view.status?.connected === true;
  const same = view.status?.sameId;
  const state = online ? same && t("cloud_sameId", { names: same.join(", ") }) : view.status?.error ? say(view.status.problem, view.status.error) : say(view.problem, view.error);
  if (!view.error) return { ...(state && { state }) };
  const why = say(view.problem, view.error);
  const old = view.listedAt ? t("cloud_listOld", { time: formatTime(view.listedAt, lang) }) : t("cloud_listNone");
  return { ...(state && { state }), list: why && why !== state ? `${why} ${old}` : old };
}

/** Whether a device that was not approved in time has to register again: the hub keeps it in its list for a while. */
export const ranOut = (d: CloudDevice, now: number): boolean => d.state === "pending" && d.pairUntil !== undefined && d.pairUntil <= now;

/**
 * Whether a device is connected, or when it was seen last. "old": the time of the list when the hub did not give a newer
 * one: who was connected then was seen then. Null when the hub does not say it (an older one), or for a device that is not in.
 */
export function seenNote(d: Pick<CloudDevice, "state" | "online" | "seenAt">, t: T, lang: string, now: number, old?: string): { on: boolean; text: string } | null {
  if (d.state !== "active" || d.online === undefined) return null;
  if (d.online && !old) return { on: true, text: t("cloud_seen_on") };
  const at = d.online ? Date.parse(old!) : d.seenAt;
  return { on: false, text: t("cloud_seen_at", { time: at === undefined ? t("cloud_seen_unknown") : agoText(at, t, lang, now) }) };
}

/** How the vault's service on a Mac is doing, as far as the hub tells this computer. "old": the hub's list is from before. */
export function vaultState(devices: CloudDevice[], now: number, old = false): "none" | "pending" | "on" | "off" | "unknown" {
  const all = devices.filter((d) => d.kind === "vault" && !isOut(d, now) && !ranOut(d, now) && d.state !== "revoked");
  const active = all.filter((d) => d.state === "active");
  if (active.length === 0) return all.length > 0 ? "pending" : "none";
  if (old || active.every((d) => d.online === undefined)) return "unknown";
  return active.some((d) => d.online) ? "on" : "off";
}

/** A device that is out for good here: it has no card of its own any more, only its lines in the activity. */
export const isOut = (d: CloudDevice, now: number): boolean => !d.trusted && (d.state === "revoked" || ranOut(d, now));

/** One thing that happened to a device on the hub; without a time when the hub does not say it. */
export interface DeviceEvent {
  kid: string;
  name: string;
  what: "approved" | "revoked" | "ranOut" | "seen";
  at?: number;
}

/** What happened to the person's other devices, the newest first: let in, taken out, not approved in time, and connected last. */
export function deviceEvents(devices: CloudDevice[], now: number): DeviceEvent[] {
  return devices
    .filter((d) => !d.me)
    .flatMap((d): DeviceEvent[] => {
      const one = (what: DeviceEvent["what"], at?: number): DeviceEvent => ({ kid: d.kid, name: d.trusted?.name ?? d.name, what, ...(at !== undefined && { at }) });
      return [
        ...(d.state === "revoked" ? [one("revoked", d.revokedAt)] : []),
        ...(ranOut(d, now) ? [one("ranOut", d.pairUntil)] : []),
        ...(d.state === "active" && !d.online && d.seenAt !== undefined ? [one("seen", d.seenAt)] : []),
        ...(d.approvedAt !== undefined ? [one("approved", d.approvedAt)] : []),
      ];
    })
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}

/** "just now", "12 minutes ago", and from an hour on the day and the time. */
export function agoText(at: number, t: T, lang: string, now: number): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return t("cloud_seen_now");
  return minutes < 60 ? new Intl.RelativeTimeFormat(lang === "tr" ? "tr-TR" : "en-US").format(-minutes, "minute") : formatTime(new Date(at).toISOString(), lang);
}

/** Whether a computer is connected, why nothing is known of how it is doing, or from when that is. */
export function computerNote(c: ComputerView, view: Pick<ComputersView, "connected" | "listedAt" | "hubOld">, t: T, lang: string, now: number): { seen: ReturnType<typeof seenNote>; unknown?: string; old?: string } {
  if (c.me) return { seen: null };
  const seen = seenNote({ state: "active", ...c }, t, lang, now, view.connected ? undefined : view.listedAt);
  if (c.vitals) return { seen, ...(!c.now && { old: t("comp_old", { time: agoText(c.at ?? 0, t, lang, now) }) }) };
  return { seen, unknown: t(view.hubOld ? "comp_unknown_hub" : !view.connected ? "comp_unknown_here" : c.online === false ? "comp_unknown_off" : "comp_unknown_old") };
}

/** Bytes in GB. Memory is counted as its makers do (16 GB are 16 × 1024³), a disk as the Mac shows it. */
export function formatGB(bytes: number, lang: string, kind: "memory" | "disk"): string {
  const gb = bytes / (kind === "memory" ? 1024 ** 3 : 1e9);
  return gb.toLocaleString(lang === "tr" ? "tr-TR" : "en-US", { maximumFractionDigits: gb < 10 ? 1 : 0 });
}

/** What the cloud screen says while this computer waits for approval: how long the hub still keeps its registration, or that it has run out and what to do. */
export function waitNote(view: CloudView, t: T, now: number): { over: boolean; why: string; how: string } | null {
  if (!view.enabled || view.status?.connected || view.waitsUntil === undefined) return null;
  const left = view.waitsUntil - now;
  if (left <= 0) return { over: true, why: t("cloud_wait_over"), how: t("cloud_wait_over_how") };
  return { over: false, why: t("cloud_wait_left", { time: formatDuration(left) }), how: t("cloud_wait_how") };
}

/**
 * What the cloud screen says when this computer's clock is wrong: by how much, and what to do. By the hub's
 * clock, which may be the wrong one: that is said too.
 */
export function clockNote(view: CloudView, t: T, lang: string): { why: string; how: string } | null {
  if (!view.enabled || view.clockOff === undefined) return null;
  const minutes = Math.abs(view.clockOff) / 60_000;
  const [n, unit] = minutes < 90 ? [minutes, "minute"] : minutes < 36 * 60 ? [minutes / 60, "hour"] : [minutes / 1440, "day"];
  const time = new Intl.NumberFormat(lang === "tr" ? "tr-TR" : "en-US", { style: "unit", unit, unitDisplay: "long", maximumFractionDigits: 0 }).format(n);
  return { why: t(view.clockOff > 0 ? "cloud_clock_ahead" : "cloud_clock_behind", { time }), how: t("cloud_clock_how") };
}

const isKeyProblem = (p: CloudView["problem"]): p is KeyProblem => p?.startsWith("key-") === true;

/**
 * What the cloud screen says in place of this computer's code when its key cannot be read: why, and what
 * to do. It goes by the server's word for it, never by the text of the error: a new key makes this
 * computer another device, so a locked Keychain must not be taken for a missing key.
 */
export function keyNote(view: CloudView, t: T): { why: string; how: string; renew?: boolean; detail?: string } | null {
  if (!isKeyProblem(view.problem)) return null;
  switch (view.problem) {
    case "key-locked":
      return { why: t("cloud_key_locked"), how: t("cloud_key_unlock") };
    case "key-missing":
    case "key-damaged":
      return {
        why: t(view.problem === "key-missing" ? "cloud_key_missing" : view.keys === "keychain" ? "cloud_key_damaged" : "cloud_key_damagedFile"),
        how: t("cloud_key_new"),
        renew: true,
      };
    default:
      return { why: t("cloud_key_failed"), how: t("cloud_key_restart"), ...(view.error && { detail: view.error }) };
  }
}

/** Messages the tracker writes itself when it runs a chat, shown in the UI language. */
export function localMessage(message: string, t: T): string {
  let m = /^(Auto-sent|Sent) to (.+) \((r-[\w-]+)\)\.$/.exec(message);
  if (m) return t(m[1] === "Auto-sent" ? "run_msg_autoSent" : "run_msg_sent", { provider: m[2]! });
  m = /^(.+) is working( on it)?\.$/.exec(message);
  if (m) return t("run_msg_working", { provider: m[1]! });
  m = /^Watching: ([\s\S]*?) \(until (\d\d:\d\d)\)\.(?:\s+([\s\S]*))?$/.exec(message);
  if (m) return t("msg_watching_until", { what: m[1]!, time: m[2]!, text: m[3] ? ` — ${m[3]}` : "" });
  m = /^Watching:\s*([\s\S]*)$/.exec(message);
  if (m) return t("msg_watching", { what: m[1]!, text: "" });
  m = /^It goes on after watching ([\s\S]*)\.$/.exec(message);
  if (m) return t("msg_watchOver", { what: m[1]! });
  const reply = replyWords(message);
  if (reply !== undefined) return t(message.startsWith(PHONE_REPLY) ? "run_msg_replyPhone" : "run_msg_reply", { text: reply });
  m = /^Runner: (.+?) did not find the conversation to continue \(([^)]*)\); the task started again in a new conversation\.$/.exec(message);
  if (m) return t("msg_runner_sessionGone", { cli: m[1]!, id: m[2]! });
  m = /^With you: you wrote to its chat yourself, so the manager leaves this task to you until you hand it back \((in its Terminal window|from the app)\)\.$/.exec(message);
  if (m) return t(m[1] === "from the app" ? "msg_withYou_app" : "msg_withYou_window");
  if (message.startsWith("You asked its chat how it goes: the manager leaves this task alone")) return t("msg_askedStatus");
  if (message.startsWith("It did not go on in its Terminal window after all")) return t("msg_didNotGoOn");
  if (message.startsWith("Its session ended by itself while it was at work, and its window was still there: the tracker opened")) return t(message.includes(`. ${NOT_REACHED} `) ? "msg_openedAgainAll" : "msg_openedAgain");
  m = /^Its last message reports on ([^\n]+?), not on this task: the tracker tells it once more what it is at work on\.$/.exec(message);
  if (m) return t("msg_otherReport", { tasks: m[1]! });
  m = /^Handed back to the manager(?: \((you said so to its chat|you asked the manager|it is finished, and nobody wrote to its chat any more)\))?\.$/.exec(message);
  if (m) return t(m[1] === "you said so to its chat" ? "msg_handedBack_chat" : m[1]?.startsWith("it is finished") ? "msg_handedBack_finished" : m[1] ? "msg_handedBack_manager" : "msg_handedBack");
  m = /^Manager: moved to (\S+)(?: — ([\s\S]*))?$/.exec(message);
  if (m) return t("msg_manager_moved", { to: m[1]!, text: m[2] ?? "" });
  m = /^Manager: (replied|left for you|allowed|sent it again|approved|sent back|asked to merge|granted)(?: — )?([\s\S]*)$/.exec(message);
  if (m) {
    const text = m[2]!.replace(/ · To look at: /, ` · ${t("appr_check")}: `);
    return t(`msg_manager_${m[1]!.replace(/ /g, "_")}` as Parameters<T>[0], { text });
  }
  m = /^Manager: chose "(.*)" for "([\s\S]*)"$/.exec(message);
  if (m) return t("msg_manager_chose", { choice: m[1]!, title: m[2]! });
  m = /^Proposed tasks: ([\s\S]*)$/.exec(message);
  if (m) return t("msg_proposals", { text: m[1]!.replace(/ → ignored/g, ` → ${t("prop_ignoredShort")}`).replace(/ → open/g, ` → ${t("prop_openShort")}`) });
  m = /^Problem (resolved|ignored|reopened): ([\s\S]*)$/.exec(message);
  if (m) return t(m[1] === "resolved" ? "msg_problemResolved" : m[1] === "ignored" ? "msg_problemIgnored" : "msg_problemReopened", { title: m[2]! });
  return message;
}

export function reasonText(model: Model, reason: Reason, t: T): string {
  switch (reason.kind) {
    case "dependency":
      return t("why_dependency", { task: reason.task, status: t(`status_${reason.status}`) });
    case "waiting_for":
      return t("why_waiting_for", { tasks: reason.tasks.join(", ") });
    case "agent_busy":
      return reason.tasks.length > 0
        ? t("why_agent_busy", { agent: agentName(model, reason.agent), tasks: reason.tasks.join(", ") })
        : t("why_agent_busy_free", { agent: agentName(model, reason.agent) });
    case "blocked":
      return t("why_blocked", { reason: localReason(reason.reason, t) || "—" });
    case "failed":
      return t("why_failed", { reason: reason.reason || "—" });
    case "awaiting_approval":
      return t("why_awaiting_approval");
    case "cycle":
      return t("why_cycle", { cycle: reason.cycle.join(" → ") });
    case "wait_cycle":
      return t("why_wait_cycle", { cycle: reason.cycle.join(" → ") });
  }
}

// What a task waits for, whether it watches what it started, and the status a pill shows ("Needs you" for
// what only the person can move on, see needsYou): the rule is in packages/core.
export { shownAs as shownStatus, waitsForTasks as waitingFor, watching } from "@aitrack/core";

/** A chat of the project at work, as the eye lists it: in the background, in its Terminal window, or by hand. */
export interface AtWork {
  agent: string;
  task: string;
  /** running: a run in the background; working: its window works; watching: it waits for what it started;
   * asks: its window asks something; waits: it waits for the person; open: its window is open and still;
   * progress / sent: its task is in progress or sent, with no run the tracker follows (a chat run by hand). */
  state: "running" | "working" | "watching" | "asks" | "waits" | "open" | "progress" | "sent";
  provider?: RunSummary["provider"];
  model?: string;
  /** Since when: the run, or the window. */
  since?: string;
  /** It works in a Terminal window. */
  inWindow?: boolean;
  /** What it does or says now. */
  activity?: string;
  run?: RunSummary;
  /** What a watching chat waits for: CI, its queue, a merge, tests, a deploy… */
  watch?: WatchKind;
}

const AT_WORK_ORDER: AtWork["state"][] = ["running", "working", "asks", "watching", "waits", "progress", "sent", "open"];

/** Every chat of the project that is at work or has its Terminal window open, busiest first. */
export function atWork(model: Model, t: T): AtWork[] {
  const out: AtWork[] = [];
  const runs = model.runners?.runs ?? [];
  const windows = model.runners?.windows ?? [];
  const agents = model.detail.board?.agents ?? [];
  const ids = [...new Set([...agents.map((a) => a.id), ...runs.map((r) => r.agent), ...windows.map((w) => w.agent)])];
  for (const agent of ids) {
    const run = runs.find((r) => r.agent === agent && r.state === "running");
    if (run) {
      out.push({ agent, task: run.task, state: "running", provider: run.provider, model: run.usage?.model, since: run.startedAt, activity: run.lastActivity, run });
      continue;
    }
    const w = windows.find((x) => x.agent === agent);
    if (w) {
      // Its newest run in a window: the CLI, the model and when it started.
      const r = runs.find((x) => x.agent === agent && x.inTerminal);
      const snap = model.snap.get(w.task);
      const state: AtWork["state"] = w.question
        ? "asks"
        : w.busy
          ? "working"
          : w.watching || (snap && watching(snap))
            ? "watching"
            : snap?.status === "blocked" || snap?.status === "failed"
              ? "waits"
              : "open";
      const said = snap?.lastMessage ? localMessage(snap.lastMessage, t) : undefined;
      const activity = state === "asks" ? w.question : state === "watching" && w.watching ? w.watching : state === "waits" && snap?.reason ? localReason(snap.reason, t) : said;
      const watch = state === "watching" ? watchKind(snap && watching(snap) ? snap.lastMessage : `Watching: ${w.watching ?? ""}`) : undefined;
      out.push({ agent, task: w.task, state, provider: r?.provider ?? "claude", model: w.model ?? r?.usage?.model, since: r?.startedAt ?? w.since, activity, run: r, inWindow: true, ...(watch && { watch }) });
      continue;
    }
    // Followed by hooks only (a chat the person runs by hand): its task in progress or sent.
    const holding = (agents.find((a) => a.id === agent)?.holding ?? []).map((id) => model.snap.get(id)).filter((s): s is TaskSnapshot => Boolean(s));
    const busy = holding.find((s) => s.status === "in_progress") ?? holding.find((s) => s.status === "dispatched");
    if (busy) {
      out.push({
        agent,
        task: busy.id,
        state: busy.status === "dispatched" ? "sent" : watching(busy) ? "watching" : "progress",
        since: busy.startedAt ?? undefined,
        activity: busy.lastMessage ? localMessage(busy.lastMessage, t) : undefined,
        ...(watching(busy) && { watch: watchKind(busy.lastMessage) }),
      });
    }
  }
  return out.sort((a, b) => AT_WORK_ORDER.indexOf(a.state) - AT_WORK_ORDER.indexOf(b.state));
}

/**
 * What a status pill says: for a task that watches something it started, what it waits for (CI, CI
 * still queued, a merge, tests or a build, a deploy, a device test, a time); otherwise its status.
 * Only the words differ: the status is the same.
 */
export function statusLabel(s: TaskSnapshot, shown: ReturnType<typeof shownAs>, t: T): string {
  if (shown === "watching") return t(`watch_${watchKind(s.lastMessage)}`);
  return t(`status_${shown}`);
}

/** The pill's extra class for a watching task: its queue shows apart. */
export function statusClass(s: TaskSnapshot, shown: ReturnType<typeof shownAs>): string {
  return shown === "watching" ? `${shown} w-${watchKind(s.lastMessage)}` : shown;
}

/**
 * What a chat that waits for a reply asked: the last line of its message with a question mark (or
 * its last line), without code and its report.
 */
export function askedIn(message: string | null | undefined): string {
  const text = (message ?? "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/\*\*/g, "")
    .trim();
  const lines = text
    .split("\n")
    .map((l) => l.replace(/^[-*>#\d.)\s]+/, "").trim())
    .filter(Boolean);
  const asked = [...lines].reverse().find((l) => l.includes("?")) ?? lines[lines.length - 1] ?? "";
  const one = asked.replace(/\s+/g, " ");
  return one.length > 160 ? `${one.slice(0, 159)}…` : one;
}

/** What a blocked task waits for, in a line: the chat's question, the window's question, the reason. */
export function blockedNote(s: TaskSnapshot, t: T): string {
  if (!s.reason) return "";
  if (s.reason === WAITING_FOR_REPLY) {
    const q = askedIn(s.lastMessage);
    return q ? t("card_asks", { text: q }) : localReason(s.reason, t);
  }
  return localReason(s.reason, t);
}

/** One short line under a card title. */
export function cardNote(model: Model, s: TaskSnapshot, t: T): string {
  const wait = waitsForTasks(s);
  if (wait) return t("card_waitingFor", { tasks: wait.join(", ") });
  const together = togetherLine(model, s, t);
  if (together) return `⏳ ${together}`;
  const away = s.status === "ready" ? awayLines(model, model.runners?.away?.[s.id], t)[0] : undefined;
  if (away) return `🖥 ${away.text}`;
  const start = startLine(model, s, t);
  if (start) return `⏳ ${start}`;
  if (s.resumes?.length) return t("card_resumes", { tasks: s.resumes.join(", ") });
  // A chat on another computer: its reason stays there, and what it asks comes here.
  const theirs = s.elsewhere ? model.runners?.asks?.[s.id]?.waiting[0]?.question : undefined;
  if (theirs) return t("card_asks", { text: theirs });
  if (s.status === "blocked" || s.status === "failed") return blockedNote(s, t);
  if (s.status === "waiting") {
    const open = s.reasons.filter((r) => r.kind === "dependency").map((r) => (r.kind === "dependency" ? r.task : ""));
    return open.length ? `⏳ ${open.slice(0, 3).join(", ")}${open.length > 3 ? "…" : ""}` : "";
  }
  if (s.status === "ready" && !s.dispatchable) {
    const busy = s.reasons.find((r) => r.kind === "agent_busy");
    return busy ? reasonText(model, busy, t) : "";
  }
  if (s.status === "in_progress" || s.status === "dispatched") {
    const run = model.runners?.runs.find((r) => r.task === s.id && r.state === "running");
    if (run?.lastActivity) return run.lastActivity;
    return s.lastMessage ? localMessage(s.lastMessage, t) : "";
  }
  const review = reviewLine(model, s, t);
  if (review) return `🧭 ${review}${s.summary ? ` · ${s.summary}` : ""}`;
  if (s.status === "done" || s.status === "review") return s.summary ?? "";
  return "";
}

export function formatTime(iso: string | null | undefined, lang: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString(lang === "tr" ? "tr-TR" : "en-US", { dateStyle: "short", timeStyle: "short" });
}

/** Chats whose tasks the given chat may also take (it is in their tasks' `alsoAgents`). */
export function helpedChats(tasks: Task[], agentId: string): string[] {
  const out = new Set<string>();
  for (const t of tasks) if (t.agent !== agentId && t.alsoAgents.includes(agentId)) out.add(t.agent);
  return [...out];
}

/** A free chat id derived from a display name, e.g. "Codex D" -> "codex-d". */
export function agentIdFromName(name: string, taken: Iterable<string>): string {
  return slugId(name, taken, "chat");
}

/** A free id derived from a title: lower case, ASCII, words joined with "-". */
export function slugId(name: string, taken: Iterable<string>, fallback: string): string {
  const map: Record<string, string> = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u" };
  const base =
    name
      .toLowerCase()
      .replace(/[çğıöşü]/g, (c) => map[c] ?? c)
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || fallback;
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n += 1) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** The next task id in the style the project already uses: T-07 after T-06; T-01 at first. */
export function nextTaskId(ids: string[]): string {
  const used = new Set(ids);
  let best: { prefix: string; n: number; width: number } | null = null;
  for (const id of ids) {
    const m = /^(.*?)(\d+)$/.exec(id);
    if (!m) continue;
    const n = Number(m[2]);
    if (!best || n > best.n) best = { prefix: m[1]!, n, width: m[2]!.length };
  }
  const style = best ?? { prefix: "T-", n: 0, width: 2 };
  for (let n = style.n + 1; ; n += 1) {
    const id = `${style.prefix}${String(n).padStart(style.width, "0")}`;
    if (!used.has(id)) return id;
  }
}

/** Every task that waits, directly or through others, for the given task. */
export function dependentsOf(tasks: Task[], taskId: string): Set<string> {
  const out = new Set<string>();
  const stack = [taskId];
  while (stack.length) {
    const current = stack.pop()!;
    for (const t of tasks) {
      if (t.dependsOn.includes(current) && !out.has(t.id)) {
        out.add(t.id);
        stack.push(t.id);
      }
    }
  }
  return out;
}

/** Session prompts every chat shares (for example the shared context), in the first chat's order. */
export function sharedBootstrapPrompts(agents: Agent[]): string[] {
  const [first, ...rest] = agents;
  if (!first) return [];
  return first.bootstrapPrompts.filter((p) => rest.every((a) => a.bootstrapPrompts.includes(p)));
}

/** Something the person should look at, with a prompt that would fix it. */
export interface Problem {
  kind: "error" | "missing" | "needs-you" | "warning";
  title: string;
  detail?: string;
  /** Prompt to give the chat, ready to send; empty when the chat cannot fix it (a sign-in, say). */
  fix: string;
  /** A command for the person to run in Terminal. */
  command?: string;
  /** The problem is in how the chat runs (permissions, CLI), not in the work. */
  settings?: boolean;
  /** The problems the chat reported that this card stands for; they are closed together. */
  issues?: Array<{ index: number; title: string }>;
  /** Steps the CLI refused, each explained in plain words. */
  steps?: RefusedStep[];
  /** A decision: the options the chat offered, as buttons. */
  choices?: IssueChoice[];
  /** The chat's saved conversation is gone or another CLI's: reset it and send the task again. */
  resetSession?: boolean;
  /** A permission the chat asked for (or that its problem shows), which the person can allow for it from now on. */
  permission?: NeededPermission;
}

export type IssueChoice = NonNullable<TaskIssue["choices"]>[number];
export type IssuePermission = NonNullable<TaskIssue["permission"]>;
export type { NeededPermission } from "@aitrack/core";

// What a refused step does and how risky it is: shared with the tracker, which lets a manager allow safe steps.
export { explainStep, permissionRules, REFUSED, type RefusedStep, type StepRisk, type StepWhat } from "@aitrack/core";

function issueFix(taskId: string, title: string, issue: TaskIssue): string {
  if (issue.fix?.trim()) return issue.fix.trim();
  return [
    `Task ${taskId} (${title}) has an open problem: ${issue.title}.`,
    issue.detail ? `Details: ${issue.detail}` : "",
    "Resolve it within the task's allowed paths, verify the result, and report again with the aitrack-report block. If you cannot resolve it, explain in plain words what is needed from me.",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * The CLI a chat's saved conversation belongs to, when that is not the CLI it runs with now: that
 * CLI cannot continue it, and the conversation id should be reset. From what the tracker recorded,
 * else from the id's shape (Codex threads are UUID v7; the ids the tracker picks for Claude Code,
 * Copilot and Gemini are v4).
 */
export function foreignSession(runner: ChatRunner | null | undefined): string | null {
  if (!runner?.sessionId || runner.provider === "manual" || runner.provider === "custom") return null;
  if (runner.sessionProvider) return runner.sessionProvider !== runner.provider ? runner.sessionProvider : null;
  const version = /^[0-9a-f]{8}-[0-9a-f]{4}-([0-9a-f])[0-9a-f]{3}-/i.exec(runner.sessionId)?.[1];
  if (version === "7" && ["claude", "copilot", "gemini"].includes(runner.provider)) return "codex";
  if (version === "4" && runner.provider === "codex") return "claude";
  return null;
}

/** How the project's tasks run, as the rule in packages/core looks at it. */
const views = new WeakMap<Model, Pick<PersonView, "planned" | "runs" | "chats"> & { withPerson?: RunnerState["settings"]["withPerson"] }>();
export function viewOf(model: Model) {
  let v = views.get(model);
  if (!v) {
    const settings = model.runners?.settings;
    v = { planned: new Map([...model.task].map(([id, task]) => [id, task.agent])), runs: model.runners?.runs, chats: settings?.chats, withPerson: settings?.withPerson };
    views.set(model, v);
  }
  return v;
}

/** Problems of a task: what the chat reported, plus failures and blocks the tracker knows about. */
export const problemsOf = (model: Model, s: TaskSnapshot, t: T): Problem[] => problemsOfTask(viewOf(model), s).map((p) => problemCard(model, s, p, t));

/**
 * Problems that stand in a task's way, for whatever marks it red or counts it as a problem. A finished task has none:
 * what its chat left open is a note then (`leftOpen`), and is read and closed in its details as before.
 */
export const problemsNow = (model: Model, s: TaskSnapshot, t: T): Problem[] => (s.status === "done" ? [] : problemsOf(model, s, t));

/** What is still open on finished tasks. `asks`: how many of them ask the person something. */
export interface LeftOpen {
  n: number;
  asks: number;
  titles: string[];
}

/** What the chats of these tasks left open when they finished, as the details list it: problems and notes. Others count nothing here. */
export function leftOpen(model: Model, tasks: readonly TaskSnapshot[], t: T): LeftOpen {
  const out: LeftOpen = { n: 0, asks: 0, titles: [] };
  for (const s of tasks) {
    const open = leftOnDone(viewOf(model), s);
    out.n += open.length;
    out.asks += open.filter((x) => x.asks).length;
    const title = (x: LeftItem) => ("note" in x ? x.note : problemCard(model, s, x.problem, t)).title;
    out.titles.push(...open.map((x) => (tasks.length > 1 ? `${s.id}: ${title(x)}` : title(x))));
  }
  return out;
}

/** Finished tasks that still ask the person something. */
export const doneAsking = (model: Model, tasks: readonly TaskSnapshot[], t: T): TaskSnapshot[] => tasks.filter((s) => leftOpen(model, [s], t).asks > 0);

/** One problem in the person's language, with what fixes it. */
export function problemCard(model: Model, s: TaskSnapshot, p: TaskProblem, t: T): Problem {
  const title = model.task.get(s.id)?.title ?? s.id;
  const provider = lastRunOf(model, s.id)?.provider ?? "";
  switch (p.from) {
    case "issue":
      return {
        kind: p.issue.kind ?? "error",
        title: p.issue.title,
        detail: p.issue.detail,
        fix: issueFix(s.id, title, p.issue),
        issues: [{ index: p.index, title: p.issue.title }],
        ...(p.issue.choices?.length && { choices: p.issue.choices }),
        ...(p.permission && { permission: p.permission }),
      };
    // Every step the CLI refused, on one card.
    case "steps":
      return {
        kind: "needs-you",
        title: p.steps.length === 1 ? t("issue_refusedOne") : t("issue_refusedMany", { n: p.steps.length }),
        detail: t(p.steps.some((x) => x.risk === "risky") ? "issue_refusedDetailRisky" : "issue_refusedDetail"),
        fix: `Task ${s.id} (${title}): your permissions refused these steps: ${p.steps.map((x) => x.tool).join("; ")}. Finish the task without them if you can; otherwise tell me in plain words which one you need and why.`,
        settings: true,
        issues: p.indexes.map((index) => ({ index, title: s.issues![index]!.title })),
        steps: p.steps,
      };
    case "signIn": {
      const how = INSTALL[provider];
      return { kind: "needs-you", title: t("issue_signIn", { cli: PROVIDER_LABEL[provider] || provider }), detail: t("issue_signInDetail", { login: how?.login ?? provider }), fix: "", command: how?.login };
    }
    case "sessionGone":
      return { kind: "needs-you", title: t("issue_sessionGone"), detail: t("issue_sessionGoneDetail"), fix: "", resetSession: true };
    case "autoMode":
      return { kind: "warning", title: t("issue_autoMode"), detail: t("issue_autoModeDetail"), fix: "", settings: true, command: "claude update" };
    case "failed":
      return {
        kind: "error",
        title: p.run ? t("issue_runFailed") : t("issue_failed"),
        detail: p.reason,
        fix: `Task ${s.id} (${title}) failed: ${p.reason}\nFind the cause, fix it, verify the result, and report again with the aitrack-report block. If you need something from me, say exactly what.`,
        settings: p.run,
      };
    case "reason":
      return {
        kind: "needs-you",
        title: t("issue_blocked"),
        detail: localReason(p.reason, t),
        fix: `About task ${s.id} (${title}), which is blocked: ${p.reason}\n<your answer or decision>\nContinue with this, verify, and report again.`,
        ...(p.permission && { permission: p.permission }),
      };
  }
}

/** What a chat noted without needing an answer (kind "warning"), still open. */
export function notesOf(s: TaskSnapshot): Array<TaskIssue & { index: number }> {
  return (s.issues ?? []).map((i, index) => ({ ...i, index })).filter((i) => i.kind === "warning" && !i.state);
}

/** Work chats left for later that nobody added to the plan or ignored yet. */
export function openProposals(model: Model) {
  return (model.detail.board?.proposals ?? []).filter((p) => p.state === "open");
}

/** The problems a chat reported that the person resolved or ignored, and its questions they answered in words. */
export function closedIssuesOf(model: Model, s: TaskSnapshot): Array<Omit<TaskIssue, "state"> & { index: number; state: "resolved" | "ignored" | "answered" }> {
  return withoutAnswered(viewOf(model), s).issues.flatMap((i, index) => (i.state ? [{ ...i, index, state: s.issues[index]!.state ?? ("answered" as const) }] : []));
}

export function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function formatTokens(n: number | undefined): string {
  if (n === undefined) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

/** How full the session's context is, 0–100, when the CLI tells. */
export function contextPercent(run: RunSummary | undefined): number | null {
  const u = run?.usage;
  if (!u?.context || !u.contextWindow) return null;
  return Math.min(100, Math.round((u.context / u.contextWindow) * 100));
}

/** The chat's latest run that reported context usage. */
export function lastContextRun(model: Model, agentId: string): RunSummary | undefined {
  return model.runners?.runs.find((r) => r.agent === agentId && r.usage?.context);
}

/** When a task is held back until (a time to come), and who said so; undefined otherwise. */
export function heldUntil(model: Model, taskId: string): { at: string; by: "person" | "manager"; note?: string } | undefined {
  const l = model.runners?.settings.later?.[taskId];
  return l && Date.parse(l.at) > Date.now() ? l : undefined;
}

/** What the person asked the manager, as its log shows it: a button's brief in the person's language. */
export function askedOfManager(message: string, t: T): string {
  if (message === "⚡ Optimize for tokens and speed") return t("mgr_optimizeAsked");
  const m = /^🧭 Check (\S+)$/.exec(message);
  if (m) return t("mgr_checkAsked", { task: m[1]! });
  return message;
}

/** What the person wrote to the manager and what became of it, as the chat in the eye shows it. */
export interface Talk {
  key: string;
  messages: PersonMessage[];
  /** The look that read it, unless it waits. */
  run?: ManagerRun;
  /** It has not been read yet. */
  queued?: boolean;
  /** It waits because the look that read it did not end well. */
  last?: ManagerRun;
}

/**
 * The conversation with the manager, oldest first: each message once, with the look that read it last
 * (one read again after a failure is not shown twice), then the messages that wait.
 */
export function managerTalks(state: Pick<ManagerState, "log" | "queued">): Talk[] {
  const queued = state.queued ?? [];
  const later = new Set(queued.map((m) => m.id));
  const talks: Talk[] = [];
  // Newest first, as the log is.
  for (const run of state.log) {
    if (!run.message || run.replaced) continue;
    // From before messages had an id: one text, as it was written.
    const messages = run.messages ?? [{ id: run.id, text: run.message, at: run.startedAt }];
    const rest = messages.filter((m) => !later.has(m.id));
    for (const m of messages) later.add(m.id);
    if (rest.length) talks.push({ key: run.id, messages: rest, run });
  }
  talks.reverse();
  for (const m of queued) {
    const last = state.log.find((r) => !r.replaced && r.state !== "running" && r.messages?.some((x) => x.id === m.id));
    talks.push({ key: m.id, messages: [m], queued: true, ...(last && { last }) });
  }
  return talks;
}

/** What to know of a chat's Terminal windows before closing one: its disk is full, it looks frozen, or its session has ended and it still stands. And why it cannot be brought to the front. */
export function windowNotes(model: Model, agentId: string, t: T): string[] {
  const stuck = model.runners?.windows?.some((w) => w.agent === agentId && w.stuck);
  const unkept = model.runners?.windows?.some((w) => w.agent === agentId && w.unkept);
  const left = (model.runners?.left ?? []).filter((l) => l.agent === agentId);
  const control = model.runners?.control?.[agentId];
  return [...(control ? [t(control === "asking" ? "err_automationAsks" : "err_automation")] : []), ...(unkept ? [t("win_unkept")] : []), ...(stuck ? [t("win_stuck")] : []), ...left.map((l) => t(l.used ? "win_leftUsed" : "win_left", { task: l.task }))];
}

/** The open Terminal window a task runs in, if any. */
export function windowOf(model: Model, taskId: string): { agent: string; task: string } | undefined {
  return model.runners?.windows?.find((w) => w.task === taskId);
}

/** The chat the person talks with about a task themselves, while the task is not done (the manager leaves it to them). */
export function withPerson(model: Model, taskId: string): { agent: string; since: string; kept?: true } | undefined {
  const s = model.snap.get(taskId);
  return s && talksWithChat(viewOf(model), s);
}

/** A time to come, short: "today 10:00", "tomorrow 10:00", "Dec 11, 10:00". */
export function whenText(iso: string, t: T, lang: string): string {
  const d = new Date(iso);
  const hm = d.toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(new Date())) / 86_400_000);
  if (diff === 0) return t("later_today", { time: hm });
  if (diff === 1) return t("later_tomorrow", { time: hm });
  return `${d.toLocaleDateString(lang, { day: "numeric", month: "short", weekday: "short" })} ${hm}`;
}
