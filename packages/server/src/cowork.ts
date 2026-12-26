/**
 * Setting up that the person's computers work together on a project (docs/cloud/protocol.md, "Before they work
 * together"): first every computer says whether it is ready, then the manager suggests what the tasks lack for it, and
 * only when the person approves is the plan changed and the mode turned on.
 */

import { applySplitInFile, checkSplit, coworkBlocks, parseSplit, type Board, type CoworkBlock, type ProjectFile, type ReadyCheck, type ReadyThere, type SplitChange, type SplitDropped } from "@aitrack/core";
import { HttpError, type ProjectManager } from "./manager.ts";
import { chatsTable } from "./proposals.ts";
import { marksOf, readyFor, type Readiness } from "./ready.ts";

/** The person's other computers, as the node reaches them. */
export interface Others {
  readyThere(key: string, repos: string[]): Promise<{ others: ReadyThere[]; offline?: true }>;
}

export type CheckedComputers = ReadyCheck & { blocks: CoworkBlock[] };

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const one = (s: string, n: number) => clip(s.replace(/\s+/g, " ").trim(), n);
const open = (status: string | undefined) => status === "ready" || status === "waiting";

/** The prompt that asks the manager's CLI what the tasks lack to be done at the same time. It reads the code and changes nothing. */
export function splitPrompt(project: ProjectFile, board: Board, language: "en" | "tr" = project.settings.language ?? "en"): string {
  const tasks = project.tasks.map((t) => {
    const status = board.byId.get(t.id)?.status;
    const lacks = open(status) && !t.allowedPaths.some((p) => p.trim());
    const head = `${t.id} | ${one(t.title, 120)} | ${t.agent} | ${status ?? "?"} | after: ${t.dependsOn.join(", ") || "-"} | paths: ${t.allowedPaths.join(", ") || (lacks ? "MISSING" : "-")}`;
    const about = open(status) ? [t.scope, t.description, t.instructions, t.acceptance].filter(Boolean).join(" ") : "";
    return about ? `${head}\n  ${one(about, 700)}` : head;
  });
  return `You are the manager of the project "${project.project.name}" in AI Tracking System. Several computers are going to work on its tasks at the same time. Two tasks that change the same paths never run together, and a task that names no paths runs alone. Say what the open tasks lack for that. You may read the files in this folder to understand the work; do not change anything. The person sees your suggestion and decides.

Rules:
- Only tasks with the status ready or waiting. Leave out every task that lacks nothing.
- "allowedPaths": only for a task whose paths are MISSING. The folders or files it will change, relative to the repository, as narrow as the work allows and wide enough to finish it, tests included. Look at the code; do not guess. If you cannot tell, leave the task out: it then runs alone, which is safe.
- Files that nearly every task adds a line to (a changelog, a progress list, a lock file) do not belong in allowedPaths: name them and nothing runs side by side.
- "dependsOn": only what is missing: a task whose work cannot begin before another one's is merged. Not for order or taste: each one takes away work that could be done at the same time.
- "mainOnly": true only when a task needs the person's sign-ins, a phone on a cable or a tool that one computer alone has.
- "why": one short sentence for the person, without jargon.
- Do not change titles, chats or instructions, and do not add or remove tasks.
- Write "why" and "summary" in ${language === "tr" ? "Turkish" : "English"}.

Answer with one JSON object in a \`\`\`json fence, and nothing after it:
{"tasks":[{"id":"<task id>","allowedPaths":["src/api/"],"dependsOn":["<task id>"],"mainOnly":false,"why":"…"}],"summary":"<one or two sentences>"}

CHATS (id | name | role)
${chatsTable(project)}

TASKS OF THE PLAN (id | title | chat | status | depends on | paths)
${tasks.join("\n")}
`;
}

/** So long what the computers said counts for turning the mode on. */
const CHECK_COUNTS_MS = 30 * 60_000;

export class CoworkSetup {
  /** What the computers of a project said last. */
  private readonly checks = new Map<string, { until: number; check: CheckedComputers }>();

  constructor(
    private readonly manager: Pick<ProjectManager, "context" | "saveSplit">,
    private readonly readiness: Pick<Readiness, "look">,
    private readonly others: () => Others | null,
  ) {}

  /** What the person sees before they approve: this one counts for turning the mode on. */
  async check(key: string): Promise<CheckedComputers> {
    const checked = await this.look(key);
    this.checks.set(key, { until: performance.now() + CHECK_COUNTS_MS, check: checked });
    return checked;
  }

  /** Looks at this computer, and then asks all others at the same time: they are told which repository it is about. */
  async look(key: string): Promise<CheckedComputers> {
    const look = await this.readiness.look(key);
    const repos = marksOf(look);
    const there = (await this.others()?.readyThere(key, repos)) ?? { others: [], offline: true as const };
    const check: ReadyCheck = { at: new Date().toISOString(), here: readyFor(look, repos), ...there };
    return { ...check, blocks: coworkBlocks(check) };
  }

  /** What of the manager's answer fits the plan. Changes nothing. */
  preview(key: string, answer: string): { changes: SplitChange[]; dropped: SplitDropped[]; summary?: string } {
    const { project, board } = this.manager.context(key);
    const split = parseSplit(answer);
    return { ...checkSplit(project, (id) => board.byId.get(id)?.status, split), ...(split.summary && { summary: split.summary }) };
  }

  /**
   * The person saw the summary and approved it: these changes and the mode, all in one, or nothing. "at" names the
   * check they saw; what the computers said then is what counts, not what the caller says of it.
   */
  async apply(key: string, at: string, changes: SplitChange[]): Promise<void> {
    const kept = this.checks.get(key);
    if (!kept || kept.check.at !== at || performance.now() > kept.until) throw new HttpError(409, "The computers have to be looked at again first.");
    if (kept.check.blocks.length) throw new HttpError(409, "The computers cannot work together yet: they do not share a repository.");
    await this.manager.saveSplit(key, (text, statusOf) => applySplitInFile(text, changes, statusOf));
    this.checks.delete(key);
  }
}
