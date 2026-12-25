import { z } from "zod";

/**
 * The `.aitrack` project file format, version 1.
 *
 * A project file describes the chats (agents) that work on a project, the tasks they take,
 * the dependencies between tasks and the prompts to paste into each chat. It can also carry a
 * snapshot of the status events, so a project can be exported, shared and re-opened.
 */

export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const id = (what: string) =>
  z
    .string()
    .min(1)
    .max(80)
    .regex(ID_PATTERN, `${what} id may contain letters, digits, ".", "_" and "-" and must start with a letter or digit`);

export const AgentSchema = z.object({
  id: id("Agent").describe("Stable identifier used in tasks and reports, e.g. \"codex-b\"."),
  name: z.string().min(1).describe("Display name of the chat, e.g. \"Codex B\"."),
  tool: z.string().optional().describe("The AI tool behind the chat, e.g. \"claude\", \"codex\"."),
  role: z.string().optional().describe("One line describing what this chat is responsible for."),
  capabilities: z.array(z.string()).default([]).describe("Free-form capability tags, e.g. \"computer-use\"."),
  color: z.string().optional().describe("Optional CSS color used for this chat in the UI."),
  maxParallel: z.number().int().min(1).max(10).default(1).describe("How many tasks this chat may hold at once."),
  bootstrapPrompts: z
    .array(z.string())
    .default([])
    .describe("Prompt ids pasted, in order, when a new session of this chat starts."),
  quickPrompts: z
    .array(z.string())
    .default([])
    .describe("Prompt ids for recurring duties (reviews, QA rounds) shown as quick-copy buttons."),
});

export const PromptSchema = z.object({
  title: z.string().optional(),
  body: z.string().min(1),
});

export const TaskSchema = z.object({
  id: id("Task"),
  title: z.string().min(1),
  description: z.string().optional(),
  agent: z.string().min(1).describe("Id of the chat that owns this task."),
  alsoAgents: z
    .array(z.string())
    .default([])
    .describe("Other chats allowed to take this task when the owner is busy."),
  dependsOn: z.array(z.string()).default([]).describe("Task ids that must be done before this task can start."),
  prompts: z.array(z.string()).default([]).describe("Prompt ids whose bodies are pasted for this task, in order."),
  instructions: z.string().optional().describe("Extra instructions appended after the prompts."),
  scope: z.string().optional().describe("Which part of the prompts this task covers, for split tasks."),
  allowedPaths: z.array(z.string()).default([]).describe("Paths the chat may change for this task."),
  acceptance: z.string().optional().describe("How to tell the task is done."),
  milestone: z.string().optional(),
  estimateDays: z.number().positive().max(365).optional(),
  tags: z.array(z.string()).default([]),
});

export const MilestoneSchema = z.object({
  id: id("Milestone"),
  name: z.string().min(1),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .optional(),
  description: z.string().optional(),
});

export const SettingsSchema = z.object({
  requireApproval: z
    .boolean()
    .default(false)
    .describe("When true, a task reported done goes to review until a human approves it."),
  inboxDir: z
    .string()
    .default(".aitrack/inbox")
    .describe("Directory, relative to a repository root, where agents drop report files."),
  repoPath: z
    .string()
    .optional()
    .describe("Path of the main git repository, relative to this file. Its worktrees are scanned for report files."),
  language: z.enum(["en", "tr"]).optional(),
  cowork: z
    .boolean()
    .optional()
    .describe("When true, the ready tasks are shared out over all computers that have the project (cloud version)."),
});

export const TemplatesSchema = z.object({
  dispatch: z.string().optional().describe("Template of the prompt copied for a task. See docs/file-format.md."),
  report: z.string().optional().describe("Template of the reporting instructions appended to every task prompt."),
});

export const EVENT_TYPES = [
  "dispatched",
  "started",
  "progress",
  "blocked",
  "review",
  "done",
  "approved",
  "failed",
  "reopened",
  "note",
] as const;

/**
 * Something that failed, was skipped, is missing or needs a person, written so the project owner
 * understands it, with a prompt that would fix it.
 */
export const ISSUE_KINDS = ["error", "missing", "needs-you", "warning"] as const;

/**
 * What a chat may ask permission for: a command, network access, a folder outside its working folder,
 * or computer use (the screen and apps of this computer, which Claude Code has only in a Terminal window).
 */
export const PERMISSION_KINDS = ["command", "network", "folder", "computer-use"] as const;

export const TaskIssueSchema = z.object({
  title: z.string().min(1).max(300).describe("One line in plain language."),
  detail: z.string().max(4000).optional().describe("What happened and what is needed."),
  kind: z.enum(ISSUE_KINDS).optional().describe("error (default), missing, needs-you or warning."),
  fix: z.string().max(8000).optional().describe("A prompt that would fix it, ready to send to a chat."),
  choices: z
    .array(
      z.object({
        label: z.string().min(1).max(200).describe("The option in plain words, shown as a button."),
        reply: z.string().max(4000).optional().describe("What the chat is told when the person picks it; the label when left out."),
        recommended: z.boolean().optional().describe("The option the chat recommends."),
      }),
    )
    .max(5)
    .optional()
    .describe("For a decision only the person can make: the options to pick from, the recommended one first."),
  permission: z
    .object({
      kind: z
        .enum(PERMISSION_KINDS)
        .describe("command: a command the chat may not run; network: network access; folder: a folder outside its working folder; computer-use: the screen and apps of this computer."),
      value: z.string().max(500).optional().describe("The command's first words (e.g. \"npm ci\", \"open\") or the folder's absolute path."),
    })
    .optional()
    .describe("The permission the chat needs to go on. The person can allow it for this chat from now on."),
  state: z
    .enum(["resolved", "ignored"])
    .optional()
    .describe("Set by the person in the app when the problem is resolved or ignored; chats leave it out."),
});

/** Work a chat left for later instead of stopping: becomes a proposed task until someone adds it to the plan or ignores it. */
export const FollowUpSchema = z.object({
  title: z.string().min(1).max(300).describe("The work, as a short task title."),
  detail: z.string().max(4000).optional().describe("What was done instead for now (a placeholder, a mock) and what done looks like."),
  agent: z.string().max(80).optional().describe("The chat that should do it, if known."),
  after: z.array(z.string().min(1).max(80)).max(10).optional().describe("Tasks it has to wait for."),
});

/** What happened to a proposed task (set by the app). */
export const ProposalUpdateSchema = z.object({
  id: z.string().min(1).max(160),
  state: z.enum(["open", "added", "ignored"]),
  task: z.string().max(80).optional().describe("The task it became."),
});

export const EVENT_SOURCES = ["ui", "http", "file", "paste", "import", "runner", "hook", "manager"] as const;

export const EventSchema = z.object({
  id: z.string().min(1),
  ts: z.string().min(1).describe("ISO 8601 timestamp."),
  task: z.string().min(1),
  agent: z.string().optional(),
  type: z.enum(EVENT_TYPES),
  message: z.string().max(20000).optional(),
  reason: z.string().max(20000).optional(),
  pr: z.string().max(2000).optional(),
  verify: z.string().max(20000).optional(),
  issues: z.array(TaskIssueSchema).max(30).optional().describe("Problems the chat reported; an empty list clears them."),
  waitingFor: z
    .array(z.string().min(1).max(80))
    .max(20)
    .optional()
    .describe("With status blocked: tasks of the plan the chat waits for. The task goes back to the same chat when they are done."),
  followUps: z.array(FollowUpSchema).max(10).optional().describe("Work the chat left for later; proposed as new tasks."),
  proposals: z.array(ProposalUpdateSchema).max(50).optional().describe("Set by the app: proposed tasks added to the plan or ignored."),
  source: z.enum(EVENT_SOURCES).default("ui"),
});

export const ProjectFileSchema = z.object({
  $schema: z.string().optional(),
  format: z.literal("aitrack"),
  version: z.literal(1),
  project: z.object({
    id: id("Project"),
    name: z.string().min(1),
    description: z.string().optional(),
    links: z.array(z.object({ label: z.string(), url: z.string() })).default([]),
  }),
  settings: SettingsSchema.default({ requireApproval: false, inboxDir: ".aitrack/inbox" }),
  agents: z.array(AgentSchema).default([]),
  prompts: z.record(z.string(), PromptSchema).default({}),
  templates: TemplatesSchema.default({}),
  milestones: z.array(MilestoneSchema).default([]),
  tasks: z.array(TaskSchema).default([]),
  state: z
    .object({
      exportedAt: z.string(),
      events: z.array(EventSchema).default([]),
    })
    .optional(),
});

/** What an agent sends when it reports progress. */
export const REPORT_STATUSES = ["started", "progress", "blocked", "review", "done", "failed"] as const;

/** How chats also write a status: "in review", "completed", "in progress"… */
const STATUS_ALIASES: Record<string, (typeof REPORT_STATUSES)[number]> = {
  "in review": "review",
  "ready for review": "review",
  "needs review": "review",
  "under review": "review",
  "awaiting review": "review",
  "pending review": "review",
  "review requested": "review",
  complete: "done",
  completed: "done",
  finished: "done",
  merged: "done",
  succeeded: "done",
  success: "done",
  "in progress": "progress",
  working: "progress",
  watching: "progress",
  ongoing: "progress",
  start: "started",
  waiting: "blocked",
  "needs you": "blocked",
  "needs input": "blocked",
  "waiting for reply": "blocked",
  "waiting for input": "blocked",
  "on hold": "blocked",
  error: "failed",
  errored: "failed",
  failure: "failed",
};

/** Drops null fields (an AI writes `"pr": null` for "none") and issue kinds the tracker does not know. */
/** What a task id looks like ("T-F147-F1", "dagitim-preprod-F3"): one word, not a sentence. */
const TASK_ID = /^[A-Za-z0-9][\w.-]{0,79}$/;

function cleanReport(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const drop = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));
  const out = drop(value as Record<string, unknown>);
  if (typeof out.status === "string") {
    const status = out.status.trim().toLowerCase().replace(/[\s_-]+/g, " ");
    out.status = STATUS_ALIASES[status] ?? status;
  }
  // "waitingFor": "T-01" or ["T-01", …]; anything else is dropped. A sentence there ("the person's
  // check of the keys") is not a task: it becomes the reason when there is none.
  if (typeof out.waitingFor === "string") out.waitingFor = [out.waitingFor];
  if (Array.isArray(out.waitingFor)) {
    const all = [...new Set(out.waitingFor.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean))];
    const ids = all.filter((x) => TASK_ID.test(x));
    const said = all.filter((x) => !TASK_ID.test(x));
    if (said.length && (typeof out.reason !== "string" || !out.reason.trim())) out.reason = said.join("; ").slice(0, 20000);
    if (ids.length) out.waitingFor = ids.slice(0, 20);
    else delete out.waitingFor;
  } else if (out.waitingFor !== undefined) delete out.waitingFor;
  // "pr": one link; several ("pr": ["…/1066", "…/1068"]) are kept, one after the other.
  if (Array.isArray(out.pr)) {
    const links = [...new Set(out.pr.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean))];
    if (links.length) out.pr = links.join(" ").slice(0, 2000);
    else delete out.pr;
  } else if (out.pr !== undefined && typeof out.pr !== "string") delete out.pr;
  // Work left for later: objects with a title; "after" may be one id.
  if (Array.isArray(out.followUps)) {
    const list = out.followUps
      .filter((f): f is Record<string, unknown> => Boolean(f) && typeof f === "object" && !Array.isArray(f))
      .map((f) => {
        const item = drop(f);
        if (typeof item.after === "string") item.after = [item.after];
        if (Array.isArray(item.after)) item.after = item.after.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim());
        else delete item.after;
        if (typeof item.agent !== "string" || !item.agent.trim()) delete item.agent;
        return item;
      })
      .filter((f) => typeof f.title === "string" && f.title.trim() !== "")
      .slice(0, 10);
    if (list.length) out.followUps = list;
    else delete out.followUps;
  } else if (out.followUps !== undefined) delete out.followUps;
  // "facts": one sentence each; a single string is one fact.
  if (typeof out.facts === "string") out.facts = [out.facts];
  if (Array.isArray(out.facts)) {
    const facts = [...new Set(out.facts.filter((x): x is string => typeof x === "string").map((x) => x.replace(/\s+/g, " ").trim().slice(0, 300)).filter(Boolean))];
    if (facts.length) out.facts = facts.slice(0, 10);
    else delete out.facts;
  } else if (out.facts !== undefined) delete out.facts;
  if (Array.isArray(out.issues)) {
    out.issues = out.issues
      // A problem said in one string is its title.
      .map((i) => (typeof i === "string" && i.trim() ? { title: i } : i))
      .filter((i): i is Record<string, unknown> => Boolean(i) && typeof i === "object" && !Array.isArray(i))
      .map((i) => {
        const issue = drop(i);
        // Its title written as "text", "message", "summary" or "description": the first line is the title.
        if (typeof issue.title !== "string" || !issue.title.trim()) {
          const said = [issue.text, issue.message, issue.summary, issue.description].find((x): x is string => typeof x === "string" && x.trim() !== "");
          if (said) {
            const line = said.trim().split(/\n/)[0]!.trim();
            issue.title = line.length > 300 ? `${line.slice(0, 299)}…` : line;
            if (said.trim() !== issue.title && (typeof issue.detail !== "string" || !issue.detail.trim())) issue.detail = said.trim().slice(0, 4000);
          }
        } else if (issue.title.length > 300) issue.title = `${issue.title.slice(0, 299)}…`;
        if (issue.kind === undefined && typeof issue.type === "string") issue.kind = issue.type;
        if (issue.kind !== undefined && !(ISSUE_KINDS as readonly unknown[]).includes(issue.kind)) delete issue.kind;
        if (Array.isArray(issue.choices)) {
          const choices = issue.choices
            .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === "object" && !Array.isArray(c))
            .map((c) => drop(c))
            .filter((c) => typeof c.label === "string" && c.label.trim() !== "")
            .slice(0, 5);
          if (choices.length) issue.choices = choices;
          else delete issue.choices;
        } else if (issue.choices !== undefined) delete issue.choices;
        // "permission": {"kind": …, "value": …}, or just the kind; anything else is dropped.
        const perm = typeof issue.permission === "string" ? { kind: issue.permission } : issue.permission;
        if (perm && typeof perm === "object" && !Array.isArray(perm) && (PERMISSION_KINDS as readonly unknown[]).includes((perm as Record<string, unknown>).kind)) {
          const p = perm as Record<string, unknown>;
          const value = typeof p.value === "string" ? p.value.replace(/\s+/g, " ").trim().slice(0, 500) : "";
          issue.permission = { kind: p.kind, ...(value && { value }) };
        } else delete issue.permission;
        return issue;
      });
  }
  return out;
}

export const ReportSchema = z.preprocess(cleanReport, z.object({
  project: z.string().optional(),
  task: z.string().min(1),
  agent: z.string().optional(),
  status: z.enum(REPORT_STATUSES),
  summary: z.string().max(20000).optional(),
  message: z.string().max(20000).optional(),
  reason: z.string().max(20000).optional(),
  pr: z.string().max(2000).optional(),
  verify: z.string().max(20000).optional(),
  issues: z.array(TaskIssueSchema).max(30).optional(),
  waitingFor: z
    .array(z.string().min(1).max(80))
    .max(20)
    .optional()
    .describe("With status blocked: tasks of the plan the chat waits for. The task goes back to the same chat when they are done."),
  followUps: z.array(FollowUpSchema).max(10).optional(),
  facts: z
    .array(z.string().min(1).max(300))
    .max(10)
    .optional()
    .describe("What the chat checked about the environment or the project, so other chats need not check it again (a tool is installed, a service answers)."),
}));

export type FollowUp = z.infer<typeof FollowUpSchema>;
export type ProposalUpdate = z.infer<typeof ProposalUpdateSchema>;
export type Agent = z.infer<typeof AgentSchema>;
export type Prompt = z.infer<typeof PromptSchema>;
export type Task = z.infer<typeof TaskSchema>;
export type Milestone = z.infer<typeof MilestoneSchema>;
export type Settings = z.infer<typeof SettingsSchema>;
export type Templates = z.infer<typeof TemplatesSchema>;
/**
 * "origin": the device id of the computer it came from, when that is another one (cloud version). Left out: this
 * computer. Only the app sets it, from who signed the event; it is not in the schema, so no file and no report can.
 */
export type TrackEvent = z.infer<typeof EventSchema> & { origin?: string };
export type TaskIssue = z.infer<typeof TaskIssueSchema>;
export type IssueKind = (typeof ISSUE_KINDS)[number];
export type EventType = (typeof EVENT_TYPES)[number];
export type EventSource = (typeof EVENT_SOURCES)[number];
export type ProjectFile = z.infer<typeof ProjectFileSchema>;
export type Report = z.infer<typeof ReportSchema>;
export type ReportStatus = (typeof REPORT_STATUSES)[number];
