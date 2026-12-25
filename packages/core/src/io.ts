import { validateProject, type Issue } from "./graph.ts";
import {
  EventSchema,
  ProjectFileSchema,
  ReportSchema,
  type EventSource,
  type ProjectFile,
  type Report,
  type TrackEvent,
} from "./schema.ts";

export const FILE_EXTENSION = ".aitrack";
export const SCHEMA_URL =
  "https://raw.githubusercontent.com/mitradeniz/ai-tracking-system/main/schema/aitrack.schema.json";

export interface ParseResult {
  project: ProjectFile | null;
  issues: Issue[];
}

/** Parses and validates the text of a project file. Never throws. */
export function parseProjectFile(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { project: null, issues: [{ level: "error", path: "", message: `Not valid JSON: ${(e as Error).message}` }] };
  }
  return checkProject(raw);
}

/** The same for a project that is JSON already. */
export function checkProject(raw: unknown): ParseResult {
  const parsed = ProjectFileSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      project: null,
      issues: parsed.error.issues.map((i) => ({
        level: "error" as const,
        path: i.path.map(String).join("."),
        message: i.message,
      })),
    };
  }
  const issues = validateProject(parsed.data);
  return { project: parsed.data, issues };
}

export interface SerializeOptions {
  /** Events to embed as a state snapshot. Omit to write the definition only. */
  events?: TrackEvent[];
  now?: Date;
}

/** Serializes a project to the file format, with a stable key order and a trailing newline. */
export function serializeProject(project: ProjectFile, options: SerializeOptions = {}): string {
  const { state: _ignored, ...definition } = project;
  // Header fields first for readability; prompts last because they are long.
  const ordered: Record<string, unknown> = {
    $schema: SCHEMA_URL,
    format: "aitrack",
    version: 1,
    project: definition.project,
    settings: definition.settings,
    agents: definition.agents,
    milestones: definition.milestones,
    tasks: definition.tasks,
    prompts: definition.prompts,
    templates: definition.templates,
  };
  if (options.events) {
    ordered.state = {
      exportedAt: (options.now ?? new Date()).toISOString(),
      events: [...options.events].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0)),
    };
  }
  return JSON.stringify(ordered, null, 2) + "\n";
}

/** A new project with the given chats (possibly none), no tasks and no prompts. */
export function createEmptyProject(
  id: string,
  name: string,
  options: { language?: "en" | "tr"; description?: string; agents?: Array<{ id: string; name: string; tool?: string; role?: string }> } = {},
): ProjectFile {
  return ProjectFileSchema.parse({
    format: "aitrack",
    version: 1,
    project: { id, name, ...(options.description ? { description: options.description } : {}) },
    settings: options.language ? { language: options.language } : undefined,
    agents: (options.agents ?? []).map((a) => ({
      id: a.id,
      name: a.name,
      ...(a.tool ? { tool: a.tool } : {}),
      ...(a.role ? { role: a.role } : {}),
    })),
    tasks: [],
    prompts: {},
  });
}

let counter = 0;
export function newEventId(now: Date = new Date()): string {
  counter = (counter + 1) % 1_000_000;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${now.getTime().toString(36)}-${counter.toString(36)}-${rand}`;
}

const REPORT_TO_EVENT: Record<Report["status"], TrackEvent["type"]> = {
  started: "started",
  progress: "progress",
  blocked: "blocked",
  review: "review",
  done: "done",
  failed: "failed",
};

export function reportToEvent(report: Report, source: EventSource, now: Date = new Date()): TrackEvent {
  return EventSchema.parse({
    id: newEventId(now),
    ts: now.toISOString(),
    task: report.task,
    agent: report.agent,
    type: REPORT_TO_EVENT[report.status],
    message: report.summary ?? report.message,
    reason: report.reason,
    pr: report.pr,
    verify: report.verify,
    issues: report.issues,
    waitingFor: report.status === "blocked" ? report.waitingFor : undefined,
    followUps: report.followUps,
    source,
  });
}

export interface ParsedReports {
  reports: Report[];
  errors: string[];
}

/** How deep a JSON object is looked for inside something that is none. */
const MAX_DEPTH = 64;

/**
 * The JSON objects written inline in a text, outermost only, in order. Strings are respected, so
 * braces inside them do not count.
 */
export function jsonObjectsIn(text: string): Array<{ start: number; end: number; value: Record<string, unknown> }> {
  const out: Array<{ start: number; end: number; value: Record<string, unknown> }> = [];
  // Objects inside one that is no JSON are looked at again. That ends where no JSON would be so deep.
  let left = text.length * MAX_DEPTH;
  for (let i = 0; i < text.length && left > 0; i++) {
    if (text[i] !== "{") continue;
    let depth = 0;
    let inString = false;
    let end = -1;
    for (let j = i; j < text.length; j++) {
      const c = text[j];
      if (inString) {
        if (c === "\\") j++;
        else if (c === '"') inString = false;
      } else if (c === '"') inString = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        end = j + 1;
        break;
      }
    }
    if (end < 0) break;
    left -= end - i;
    try {
      const value = JSON.parse(text.slice(i, end)) as unknown;
      if (value && typeof value === "object" && !Array.isArray(value)) {
        out.push({ start: i, end, value: value as Record<string, unknown> });
        i = end - 1;
      }
    } catch {
      // Not JSON; look further.
    }
  }
  return out;
}

/** Where an aitrack-report block stands in a text, with its fences, and what is in it. */
export interface ReportBlock {
  start: number;
  end: number;
  body: string;
  /** Nothing ends it: it goes to the end of the text. */
  open?: true;
}

const FENCE = "```";
const OPENING = "```aitrack-report";

/**
 * The aitrack-report blocks of a text. The words of a JSON report may hold a fence themselves (a chat that tells of
 * code), so its block ends at the first fence that is in none of its strings. In any other block it is the first one.
 */
export function reportBlocks(text: string): ReportBlock[] {
  const out: ReportBlock[] = [];
  const opening = new RegExp(`${OPENING}\\s*\\n`, "g");
  for (let m = opening.exec(text); m; m = opening.exec(text)) {
    const from = opening.lastIndex;
    const json = /\s*[[{]/y;
    json.lastIndex = from;
    const close = json.test(text) ? fenceAfterJson(text, from) : text.indexOf(FENCE, from);
    if (close < 0) {
      out.push({ start: m.index, end: text.length, body: text.slice(from), open: true });
      break;
    }
    out.push({ start: m.index, end: close + FENCE.length, body: text.slice(from, close) });
    opening.lastIndex = close + FENCE.length;
  }
  return out;
}

/** The first fence after "from" that is not in a string of the JSON there; -1 when there is none. */
function fenceAfterJson(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    if (text.startsWith(FENCE, i)) return i;
    if (text[i] !== '"') continue;
    const string = i;
    for (i++; i < text.length && text[i] !== '"' && text[i] !== "\n"; i++) if (text[i] === "\\" && text[i + 1] !== "\n") i++;
    if (text[i] === '"') continue;
    // The line ends before the string does, so this is no JSON and nothing says what is a string: the first fence counts.
    const inside = text.slice(string, i).indexOf(FENCE);
    if (inside >= 0) return string + inside;
  }
  return -1;
}

/** What a chat wrote besides its reports. One that nothing ends is left out up to the end. */
export function withoutReports(text: string): string {
  let out = "";
  let at = 0;
  for (const b of reportBlocks(text)) {
    out += text.slice(at, b.start);
    at = b.end;
  }
  return out + text.slice(at);
}

const looksLikeReport = (o: Record<string, unknown>) => typeof o.task === "string" && typeof o.status === "string";

/** The plain fields a report can have in its `key: value` form. */
const LOOSE_FIELDS = new Set(["project", "task", "agent", "status", "summary", "message", "reason", "pr", "verify", "waitingFor", "facts", "title", "issues", "followUps"]);

const unquote = (value: string): string => {
  const s = value.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      return String(JSON.parse(s.replace(/\n/g, "\\n")));
    } catch {
      return s.slice(1, -1);
    }
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  return s;
};

/**
 * A report a chat wrote as `key: value` lines (like YAML) instead of JSON, read for its plain
 * fields: status, summary, reason, pr, verify, waitingFor, facts. Problems and follow-ups written
 * this way are left out. Null when it has no status.
 */
export function looseReport(block: string): Record<string, unknown> | null {
  const fields: Record<string, string | string[]> = {};
  let key: string | null = null;
  for (const line of block.replace(/\r/g, "").split("\n")) {
    const m = /^([A-Za-z][A-Za-z_]*)\s*:\s*(.*)$/s.exec(line);
    if (m && LOOSE_FIELDS.has(m[1]!)) {
      key = m[1]!;
      fields[key] = m[2]!;
      continue;
    }
    if (!key || !line.trim()) continue;
    const item = /^\s*-\s+(.*)$/s.exec(line);
    const prev = fields[key]!;
    if (Array.isArray(prev)) {
      if (item) prev.push(item[1]!);
    } else if (item) fields[key] = [...(prev.trim() ? [prev] : []), item[1]!];
    else fields[key] = prev ? `${prev}\n${line.trim()}` : line.trim();
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (k === "issues" || k === "followUps") continue;
    if (Array.isArray(v)) {
      out[k] = v.map(unquote).filter(Boolean);
      continue;
    }
    const s = unquote(v);
    if (!s || /^(?:null|none|~|-)$/i.test(s)) continue;
    // "waitingFor: T-1, T-2" or "[T-1, T-2]".
    if (k === "waitingFor" || k === "facts") {
      out[k] = s
        .replace(/^\[|\]$/g, "")
        // Only at the comma: a pattern with the spaces around it takes seconds for a line with many of them. unquote trims.
        .split(k === "waitingFor" ? "," : "\n")
        .map((x) => unquote(x))
        .filter(Boolean);
      continue;
    }
    out[k] = s;
  }
  return typeof out.status === "string" ? out : null;
}

/**
 * Extracts reports from free text: fenced ```aitrack-report blocks (JSON, or `key: value` lines),
 * else the whole text when it is JSON, else ```json blocks and JSON objects written inline that have
 * a task and a status (an AI that forgot the fence). A block may hold one report object or an array
 * of them. With a task given (the run's own), a report that names no task is that task's.
 */
export function parseReports(text: string, defaults: { task?: string } = {}): ParsedReports {
  const reports: Report[] = [];
  const errors: string[] = [];
  const blocks = reportBlocks(text).flatMap((b) => (b.open ? [] : [b.body]));
  if (blocks.length === 0 && text.trim().length > 0) {
    let whole = true;
    try {
      JSON.parse(text.trim());
    } catch {
      whole = false;
    }
    const inline = whole ? [] : jsonObjectsIn(text).filter((o) => looksLikeReport(o.value));
    if (inline.length > 0) for (const o of inline) blocks.push(JSON.stringify(o.value));
    else blocks.push(text.trim());
  }

  for (const block of blocks) {
    let raw: unknown;
    try {
      raw = JSON.parse(block);
    } catch (e) {
      raw = looseReport(block);
      if (!raw) {
        errors.push(`Not valid JSON: ${(e as Error).message}`);
        continue;
      }
    }
    for (const item of Array.isArray(raw) ? raw : [raw]) {
      const named = item && typeof item === "object" && !Array.isArray(item) && typeof (item as { task?: unknown }).task === "string" && (item as { task: string }).task.trim();
      const r = ReportSchema.safeParse(defaults.task && !named && item && typeof item === "object" ? { ...item, task: defaults.task } : item);
      if (r.success) reports.push(r.data);
      else errors.push(r.error.issues.map((i) => `${i.path.join(".") || "report"}: ${i.message}`).join("; "));
    }
  }
  return { reports, errors };
}
