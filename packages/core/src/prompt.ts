import { worksTogether } from "./cowork.ts";
import type { ProjectFile, Task } from "./schema.ts";

export interface RenderContext {
  /** Base URL of the local server, e.g. http://127.0.0.1:4317 */
  serverUrl: string;
  /** What a chat reports with; the report follows it as one JSON argument. Default: the program in packages/reporter. */
  reportCommand?: string;
  /** Agent the prompt is for; defaults to the task owner. */
  agentId?: string;
}

const SEPARATOR = "\n\n---\n\n";

/** Replaces {{name}} placeholders. Unknown names are left untouched so mistakes stay visible. */
export function fillTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? (vars[name] ?? "") : match,
  );
}

export const DEFAULT_REPORT_TEMPLATE = `REPORTING (required)
This task is tracked in AI Tracking System. Report your status at these moments:
- right after you start: status "started"
- when you cannot continue: status "blocked" with a "reason"
- when the work is finished and verified: status "done" with "summary", "pr" (if any) and "verify"
- when you give up: status "failed" with a "reason"

1) Preferred, a command that tells the local tracker (an answer with "ok":true: it has the report):
{{reportCommand}} '{"project":"{{project.id}}","task":"{{task.id}}","agent":"{{agent.id}}","status":"done","summary":"<what changed>","pr":"<url or branch>","verify":"<how to verify>"}'

2) If that request fails (no network, a sandbox, or the tracker is closed), write the same JSON object to a new file
{{inboxDir}}/{{task.id}}-<status>-<unix-ms>.json at the repository root. Do not commit it.

3) Always end your final message with the same JSON in a fenced block, so it can be pasted into the tracker:
\`\`\`aitrack-report
{"project":"{{project.id}}","task":"{{task.id}}","agent":"{{agent.id}}","status":"done","summary":"...","pr":"...","verify":"..."}
\`\`\`

PROBLEMS: add "issues" only for what failed or what a person must do or decide (a payment, a credential, a choice between real alternatives), one entry each:
"issues":[{"title":"<one plain line>","detail":"<what happened and what is needed>","kind":"error|missing|needs-you|warning","fix":"<a prompt that would fix it>"}]
PERMISSIONS: when your permissions or the sandbox stop a step you need (a command, network access, a folder outside your working folder, computer use for the screen and apps), name it in an issue of kind "needs-you" with "permission":{"kind":"command|network|folder|computer-use","value":"<the command's first words, e.g. npm ci, or the folder's absolute path>"}. The person can allow it for this chat from now on and you go on in the same conversation. Finish what you can without it; report "blocked" only if you cannot go on. Do not ask the person to run it for you or write scripts for them to run instead.
For a decision only the person can make, give the options as buttons in that issue, your recommendation first:
"choices":[{"label":"<option in a few plain words>","reply":"<what you will do if it is picked>","recommended":true},{"label":"...","reply":"..."}]
WORK FOR LATER: when something another task or chat will provide is missing, or a check cannot run here, do not stop. Use a placeholder or a mock, finish what you can, and list the rest under "followUps"; they become proposed tasks:
"followUps":[{"title":"<the work, as a task title>","detail":"<what you did instead and what done looks like>","agent":"<chat id, if you know>","after":["<task id it needs>"]}]
Notes that need no action (the size of a PR, the branch it is based on) go in "summary".
If you cannot go on at all until another task of the plan is done, report status "blocked" with "waitingFor":["<task id>"] and a short "reason": the task comes back to you when that task is done.
ALREADY CHECKED: when you checked something about the environment or the project that other chats would otherwise check again (a tool, extension or service is there and works, a command passes, a version), add it to "facts", one short sentence each with how you checked, at most 5: "facts":["pgvector 0.8 is enabled on the dev database (psql -c '\\dx')"]. Only what you ran yourself.
Write "title", "detail", "reason" and the labels in {{language}}, for the project owner, without jargon. Never hide a problem inside "summary".`;

export const DEFAULT_DISPATCH_TEMPLATE = `TASK {{task.id}} — {{task.title}}
Chat: {{agent.name}} ({{agent.id}}){{milestoneLine}}
{{scopeLine}}{{dependenciesLine}}{{allowedPathsLine}}
Before coding: restate the task, list its dependencies and whether they are merged, propose the design and the PR breakdown, and wait for approval.
While working: stay inside the allowed paths; use mocks for anything not merged yet; keep PRs small; ask instead of guessing.{{togetherLine}}
Done when: the acceptance criteria are met, checks are green, and you have reported "done".{{acceptanceLine}}

{{prompts}}{{instructions}}

{{report}}`;

/** While the computers work together: chats on other ones change the same repository at the same time. */
const TOGETHER =
  "Several computers work on this project at the same time: work in a worktree and on a branch of this task's own, made from the newest state of the branch the project merges into, and open one pull request for it. Pull requests are merged one after the other: before yours is, bring it up to date with what was merged meanwhile and run the checks again.";

function line(label: string, value: string | undefined, leadingNewline = true): string {
  if (!value || value.trim() === "") return "";
  return `${leadingNewline ? "\n" : ""}${label}: ${value}`;
}

export function taskVariables(project: ProjectFile, task: Task, ctx: RenderContext): Record<string, string> {
  const agentId = ctx.agentId ?? task.agent;
  const agent = project.agents.find((a) => a.id === agentId);
  const milestone = project.milestones.find((m) => m.id === task.milestone);
  const promptBodies = task.prompts
    .map((p) => project.prompts[p])
    .filter((p): p is NonNullable<typeof p> => Boolean(p))
    .map((p) => p.body.trim());

  return {
    "project.id": project.project.id,
    "project.name": project.project.name,
    "task.id": task.id,
    "task.title": task.title,
    "task.scope": task.scope ?? "",
    "task.acceptance": task.acceptance ?? "",
    "task.dependsOn": task.dependsOn.join(", "),
    "task.allowedPaths": task.allowedPaths.join(", "),
    "agent.id": agent?.id ?? agentId,
    "agent.name": agent?.name ?? agentId,
    language: project.settings.language === "tr" ? "Turkish" : "English",
    milestone: milestone ? `${milestone.name}${milestone.date ? ` (${milestone.date})` : ""}` : "",
    milestoneLine: milestone ? ` · Milestone: ${milestone.name}${milestone.date ? ` (${milestone.date})` : ""}` : "",
    scopeLine: line("Scope for this chat", task.scope, false),
    dependenciesLine: line("Depends on (done)", task.dependsOn.join(", ")),
    allowedPathsLine: line("Allowed paths for this task", task.allowedPaths.join(", ")),
    togetherLine: worksTogether(project) ? `\n${TOGETHER}` : "",
    acceptanceLine: line("Acceptance", task.acceptance),
    prompts: promptBodies.join(SEPARATOR),
    instructions: task.instructions ? `${promptBodies.length ? SEPARATOR : ""}${task.instructions.trim()}` : "",
    serverUrl: ctx.serverUrl.replace(/\/+$/, ""),
    reportCommand: ctx.reportCommand ?? "aitrack-report report",
    // Only for a project's own template from before reportCommand: the key is sent to nobody any more.
    reportKey: "",
    inboxDir: project.settings.inboxDir,
  };
}

/**
 * The command of the default template until 0.3.0, which a project's own one may have taken over: it gave the
 * report, and later a key, to whatever program had the tracker's port.
 */
const OLD_COMMAND = /curl -s -X POST \{\{\s*serverUrl\s*\}\}\/api\/report(?:\{\{\s*reportKey\s*\}\})? -H "Content-Type: application\/json" -d /g;

/** The full text to paste into a chat for a task: task header, prompts and reporting instructions. */
export function renderTaskPrompt(project: ProjectFile, taskId: string, ctx: RenderContext): string {
  const task = project.tasks.find((t) => t.id === taskId);
  if (!task) throw new Error(`Unknown task "${taskId}"`);
  const vars = taskVariables(project, task, ctx);
  const report = fillTemplate((project.templates.report ?? DEFAULT_REPORT_TEMPLATE).replace(OLD_COMMAND, "{{reportCommand}} "), vars);
  const text = fillTemplate(project.templates.dispatch ?? DEFAULT_DISPATCH_TEMPLATE, { ...vars, report });
  return text.replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

/** The text to paste when a new session of a chat starts. */
export function renderBootstrapPrompt(project: ProjectFile, agentId: string): string {
  const agent = project.agents.find((a) => a.id === agentId);
  if (!agent) throw new Error(`Unknown agent "${agentId}"`);
  return (
    agent.bootstrapPrompts
      .map((p) => project.prompts[p]?.body.trim())
      .filter(Boolean)
      .join(SEPARATOR) + "\n"
  );
}

export function renderPrompt(project: ProjectFile, promptId: string): string {
  const p = project.prompts[promptId];
  if (!p) throw new Error(`Unknown prompt "${promptId}"`);
  return p.body.trim() + "\n";
}
