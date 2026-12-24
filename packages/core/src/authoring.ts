/**
 * Turning a plan into a project file with an AI. The same instructions are in
 * docs/authoring-with-ai.md for people who use another AI by hand; a test keeps both in sync.
 */
import { SIGN_IN_TAG } from "./computers.ts";
import { parseProjectFile, type ParseResult } from "./io.ts";
import { fencedBlocks } from "./text.ts";

export const AUTHORING_INSTRUCTIONS = `You are converting a software plan into an AI Tracking System project file (.aitrack, format version 1).
The file is used to run several AI chats in parallel: a task can be sent as soon as all tasks it
depends on are done and its chat is free. Your goal is the shortest total time with safe parallel work.

OUTPUT
- Output exactly one JSON document and nothing else. No comments, no trailing commas.
- Start with: "$schema": "https://raw.githubusercontent.com/mitradeniz/ai-tracking-system/main/schema/aitrack.schema.json",
  "format": "aitrack", "version": 1.
- Top-level keys in this order: $schema, format, version, project, settings, agents, milestones, tasks, prompts,
  architecture (see ARCHITECTURE), and suggestions when you have any (see SUGGESTIONS).
- Ids: letters, digits, ".", "_", "-"; start with a letter or digit; max 80 chars. Never reuse an id.

SCHEMA (fields you may use)
- project: { id, name, description?, links?: [{label, url}] }
- settings: { requireApproval?: boolean, inboxDir?: ".aitrack/inbox", repoPath?: "<path of the code repo relative to this file>" }
- agents[]: { id, name, tool?, role?, capabilities?: string[], maxParallel?: 1, bootstrapPrompts?: promptId[], quickPrompts?: promptId[] }
- milestones[]: { id, name, date?: "YYYY-MM-DD", description? }
- tasks[]: { id, title, description?, agent, alsoAgents?: agentId[], dependsOn?: taskId[], prompts?: promptId[],
             instructions?, scope?, allowedPaths?: string[], acceptance?, milestone?, estimateDays?, tags?: string[] }
- prompts: { "<promptId>": { title?, body } }
- architecture: { components: [{ id, name, kind, tech?, note?, scale?, group? }], links: [{ from, to, label?, type? }],
  flows?: [{ id, name, steps: [{ from, to, label? }] }] } (shown to the person before the file is saved, not saved in it)
- suggestions[]: { id, kind: "security" | "structure" | "testing" | "operations" | "other", title, why, components?:
  componentId[], tasks: [tasks in the shape of tasks[]] } (not saved in the file: the person picks which to add)

HOW TO SPLIT THE WORK
1. One task = one reviewable unit of work for one chat, ideally 0.5–3 days and one pull request.
   Split anything bigger. Do not create tasks smaller than about two hours.
2. dependsOn lists only REAL prerequisites: the task cannot be done correctly without the other task's
   merged output (a contract, a schema, a shared library, infrastructure it runs on). Do not add a
   dependency just because tasks are in the same phase or "it feels later". Prefer contract-first:
   when B only needs A's interface, make a small contract task that both A and B depend on, so A and B
   run in parallel against a mock.
3. Parallel tasks must not edit the same files. Give every task allowedPaths, and make tasks that can
   run at the same time touch disjoint paths. If two tasks must touch the same file, make one depend on
   the other or extract the shared change into its own task.
4. Add integration tasks where parallel streams meet (wire the real service in place of the mock,
   end-to-end test) and review/QA tasks where risk is high.
5. Every task has acceptance criteria that can be checked: commands that pass, behaviour to observe,
   files that exist.
6. Give estimateDays to every task; it is used for the critical path.
7. No cycles. Every dependsOn id must exist.

HOW TO ASSIGN CHATS
- Use exactly the chats listed in the inputs, unless the inputs ask you to set up the team; copy their
  names and strengths into agents[].role and capabilities. Assign each task to the chat whose strengths fit best. Respect hard constraints from
  the inputs (for example: only some chats can use a browser or generate images).
- Balance the load: look at the tasks that can run at the same time and spread them across chats.
- When another chat could also do a task well, list it in alsoAgents so work moves when the owner is busy.
- maxParallel is 1 unless the inputs say a chat can handle more.

TASKS THAT NEED THE PERSON'S SIGN-INS
- Add the tag "${SIGN_IN_TAG}" to tags of a task whose chat has to work in an account the person is
  signed in to on their computer: an app store or a developer console, a bank or a payment provider's
  dashboard, a cloud, domain or admin console in the browser. When the person uses several computers,
  such a task goes only to their main one, where they are signed in.
- Do not add it for ordinary work: writing code, tests and builds, git and pull requests, reading public
  pages, the sign-in screen of the product itself or its test accounts, an API whose key the project
  already has, or the AI chat's own sign-in. A task marked without need waits for that one computer.
- When only one step of a task needs it, make that step a small task of its own and mark only that one.
- The tag is only a mark: never write a password, a code or an account name into the task.

PROMPTS
- Make one shared context prompt (product, stack, repository layout, conventions, rules for parallel
  work: stay inside allowed paths, small PRs, never commit secrets, ask instead of guessing).
- Make one session prompt per chat (its role, what it owns, what it must not touch).
  bootstrapPrompts of each chat = [shared context id, its session prompt id].
- Reuse the prompts from the inputs verbatim when they exist; reference them by id from tasks.
  When one prompt covers several tasks, reference it from each and set task.scope to the part each
  task covers.
- Put task-specific details in task.instructions. Do not repeat the shared context in every task.
- Recurring duties (code review, QA round, integration check) are prompts referenced from
  agents[].quickPrompts.
- Do not write reporting instructions; the app appends them to every task prompt.
- Never put secrets, credentials, personal data or customer data in the file.

ARCHITECTURE
- Draw the system the plan builds (or the one already in the repository plus what the plan adds) the way
  an architecture tool shows it, so the person can see it before approving: the parts that run or hold
  data, not code modules. kind puts a part in its layer:
  client (web app, mobile app, admin panel, player), edge (DNS, CDN, WAF, load balancer),
  gateway (API gateway, BFF, realtime or WebSocket gateway, webhook ingress), service (API, domain
  service), worker (jobs, consumers, sandboxes, transcoding), queue (event bus, job queue), database,
  cache, storage (files, objects), search, platform (Kubernetes, observability, secrets, CI/CD, feature
  flags), external (third-party APIs: payment, e-mail, sign-in, maps, AI providers).
- tech: the main technologies in a few words ("Go · chi", "PostgreSQL 16 · PgBouncer"). note: one short
  line when it matters (what it owns, what is new). scale: how many copies at launch ("2 pod", "3 node",
  "1 primary + 1 replica").
- group: for services and workers, the domain they belong to ("Identity", "Learning", "Commerce"); a few
  groups of 1-5 parts each. Leave it out when the system is small.
- links: who calls or feeds whom, from the caller to the callee. label: what goes over it ("REST",
  "gRPC", "events", "SQL", "webhook"). type: sync (request and response), async (events, jobs), media
  (audio or video streams), data (reads and writes to a store).
- flows: 1-4 key journeys through the system (signing up, paying, opening a lab), each an ordered list
  of steps from one part to the next with what happens in label, in a few words.
- Names, notes, groups and flow labels in the plan's language. Usually 6-30 components.

SUGGESTIONS
- Work the plan does not ask for but a careful team would do (security: secrets, authentication,
  dependency audit, rate limits; structure: a shared contract or package, the folder layout; testing:
  end-to-end tests, CI gates; operations: monitoring, backups) is not added to tasks[]. Put each idea in
  suggestions[] with why it matters and the 1-3 tasks it takes; the person picks which to add.
- components: the ids of the architecture components a suggestion is about, so the person sees where it
  applies.
- At most 8 suggestions. Their task ids are new and unique. A suggestion's tasks may depend on tasks of
  the plan and on its own tasks; tasks of the plan never depend on a suggestion's tasks.
- No suggestion that only repeats a task of the plan. Leave suggestions out when there is nothing worth it.

MILESTONES
- Map the plan's phases or sprints to milestones with dates when the plan has them, and set
  task.milestone.

A PROJECT ALREADY UNDER WAY
- Plan only the work that is left. Do not create tasks for work that is done; say in the shared
  context prompt what already exists and where.
- Work that is half done becomes a task for the missing part only: say what exists and what is left.
- Do not add dependencies on finished work.
- When you cannot tell whether something is done, add a short first task that checks it and reports,
  instead of guessing.

Before answering, check: every id referenced exists; no cycles; tasks that can run in parallel have
disjoint allowedPaths; every task has prompts or instructions, acceptance and estimateDays.`;

export interface AuthoringChat {
  id: string;
  name: string;
  tool?: string;
  role?: string;
}

export interface AuthoringInput {
  projectId: string;
  projectName: string;
  /** Language of titles, prompts and instructions. */
  language?: "en" | "tr";
  chats: AuthoringChat[];
  plan: string;
  /** The AI can read the repository in its working folder. */
  canReadRepository?: boolean;
  /** Errors of an earlier answer, to be fixed. */
  previous?: { text: string; errors: string[] };
  /** The AI sets up the team: how many chats, their tools (from these) and roles, and who does what. */
  team?: { tools: string[]; max?: number };
}

/** Work the plan did not ask for that the AI proposes; the person picks which to add. */
export interface Suggestion {
  id: string;
  kind: "security" | "structure" | "testing" | "operations" | "other";
  title: string;
  why: string;
  /** The architecture components it is about. */
  components?: string[];
  /** Tasks in the project file's shape. */
  tasks: Array<Record<string, unknown>>;
}

/** The full prompt: the instructions followed by this project's inputs. */
export function authoringPrompt(input: AuthoringInput): string {
  const lines: string[] = [AUTHORING_INSTRUCTIONS, "", "INPUTS"];
  lines.push(`Project id: ${input.projectId}`);
  lines.push(`Project name: ${input.projectName}`);
  if (input.language) {
    lines.push(
      `Language: write titles, descriptions, prompts, instructions and acceptance criteria in ${input.language === "tr" ? "Turkish" : "English"}; keep ids, paths and code in English. Set settings.language to "${input.language}".`,
    );
  }
  if (input.team) {
    const max = Math.min(Math.max(input.team.max ?? 6, 1), 10);
    lines.push(
      `Chats: set up the team yourself. Choose how many chats this plan needs to finish soonest without two chats working on the same files: between 1 and ${max}, more only when there are that many streams of work that can run at the same time. Each chat is one AI session: an id, a name such as "Claude A" or "Codex B", tool: one of ${input.team.tools.length ? input.team.tools.join(", ") : "claude, codex"} (the AI CLIs on this computer), a role with its strengths in one line, and capabilities. Give each tool what it does well (design, hard problems, security and review to claude; focused implementation to codex), assign every task, and balance the load.`,
    );
  } else if (input.chats.length > 0) {
    lines.push("Chats (use exactly these ids and names; do not add or remove chats):");
    for (const c of input.chats) {
      const extra = [c.tool ? `tool: ${c.tool}` : "", c.role ? `strengths: ${c.role}` : ""].filter(Boolean).join(", ");
      lines.push(`- id: ${c.id}, name: ${c.name}${extra ? `, ${extra}` : ""}`);
    }
  } else {
    lines.push("Chats: none given. Propose 2 to 4 chats that fit the plan (for example Claude A for complex work, Codex A for focused coding).");
  }
  if (input.canReadRepository) {
    lines.push(
      "Repository: your working folder is the project's repository. Read it (structure, README, package files) to choose allowedPaths and realistic tasks. Do not change, create or delete any file; only answer with the JSON.",
    );
  }
  lines.push("", "Plan:", input.plan.trim() || "(no plan given: create a sensible first milestone from the repository)");
  if (input.previous) {
    lines.push(
      "",
      "Your previous answer had these errors. Answer again with the complete corrected JSON document:",
      ...input.previous.errors.map((e) => `- ${e}`),
      "",
      "Previous answer:",
      input.previous.text,
    );
  }
  return lines.join("\n");
}

/** The JSON document in an AI's answer: inside a ```json block if there is one, else from the first "{" to the last "}". */
export function extractProjectJson(answer: string): string | null {
  const fenced = fencedBlocks(answer, /```(?:json|aitrack)?\s*\n/g, "\n```").map((b) => b.trim());
  const candidates = [...fenced.filter((f) => f.startsWith("{")), answer];
  for (const c of candidates) {
    const start = c.indexOf("{");
    const end = c.lastIndexOf("}");
    if (start < 0 || end <= start) continue;
    const text = c.slice(start, end + 1);
    try {
      JSON.parse(text);
      return text;
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

/** The system the plan builds, in layers with boxes and arrows: shown before the file is saved, not saved in it. */
export interface Architecture {
  components: ArchitectureComponent[];
  links: ArchitectureLink[];
  /** Key journeys through the system, step by step. */
  flows: ArchitectureFlow[];
}

export interface ArchitectureComponent {
  id: string;
  name: string;
  kind: ArchitectureKind;
  tech?: string;
  note?: string;
  /** How many copies at launch ("2 pod"). */
  scale?: string;
  /** The domain a service or worker belongs to. */
  group?: string;
}

export interface ArchitectureLink {
  from: string;
  to: string;
  label?: string;
  type: ArchitectureLinkType;
}

export interface ArchitectureFlow {
  id: string;
  name: string;
  steps: Array<{ from: string; to: string; label?: string }>;
}

export const ARCHITECTURE_KINDS = [
  "client",
  "edge",
  "gateway",
  "service",
  "worker",
  "queue",
  "database",
  "cache",
  "storage",
  "search",
  "platform",
  "external",
] as const;
export type ArchitectureKind = (typeof ARCHITECTURE_KINDS)[number];

export const ARCHITECTURE_LINK_TYPES = ["sync", "async", "media", "data"] as const;
export type ArchitectureLinkType = (typeof ARCHITECTURE_LINK_TYPES)[number];

const STORES = new Set<ArchitectureKind>(["database", "cache", "storage", "search"]);

/**
 * The architecture of an answer, checked: known kinds (an unknown one is a service), links and flow
 * steps between components that exist, a link's type guessed from what it reaches when not given.
 */
export function readArchitecture(value: unknown): Architecture | null {
  if (!value || typeof value !== "object") return null;
  const o = value as Record<string, unknown>;
  const text = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : undefined);
  const list = (v: unknown, n: number) => (Array.isArray(v) ? v : []).slice(0, n).filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object");
  const components: ArchitectureComponent[] = [];
  for (const c of list(o.components, 60)) {
    const id = text(c.id, 80);
    if (!id || components.some((x) => x.id === id)) continue;
    const kind = ARCHITECTURE_KINDS.includes(c.kind as ArchitectureKind) ? (c.kind as ArchitectureKind) : "service";
    const tech = text(c.tech, 80);
    const note = text(c.note, 200);
    const scale = text(c.scale, 40);
    const group = text(c.group, 40);
    components.push({ id, name: text(c.name, 60) ?? id, kind, ...(tech && { tech }), ...(note && { note }), ...(scale && { scale }), ...(group && { group }) });
  }
  if (!components.length) return null;
  const kindOf = new Map(components.map((c) => [c.id, c.kind]));
  const known = (id: string | undefined): id is string => Boolean(id && kindOf.has(id));
  const links: ArchitectureLink[] = [];
  for (const l of list(o.links, 150)) {
    const from = text(l.from, 80);
    const to = text(l.to, 80);
    if (!known(from) || !known(to) || from === to) continue;
    if (links.some((x) => x.from === from && x.to === to)) continue;
    const label = text(l.label, 40);
    const given = ARCHITECTURE_LINK_TYPES.includes(l.type as ArchitectureLinkType) ? (l.type as ArchitectureLinkType) : null;
    const type = given ?? (kindOf.get(to) === "queue" || kindOf.get(from) === "queue" ? "async" : STORES.has(kindOf.get(to)!) ? "data" : "sync");
    links.push({ from, to, ...(label && { label }), type });
  }
  const flows: ArchitectureFlow[] = [];
  for (const [i, f] of list(o.flows, 8).entries()) {
    const steps: ArchitectureFlow["steps"] = [];
    for (const st of list(f.steps, 24)) {
      const from = text(st.from, 80);
      const to = text(st.to, 80);
      if (!known(from) || !known(to) || from === to) continue;
      const label = text(st.label, 80);
      steps.push({ from, to, ...(label && { label }) });
    }
    if (!steps.length) continue;
    let id = text(f.id, 80) ?? `flow-${i + 1}`;
    if (flows.some((x) => x.id === id)) id = `${id}-${i + 1}`;
    flows.push({ id, name: text(f.name, 60) ?? id, steps });
  }
  return { components, links, flows };
}

export interface GeneratedProject extends ParseResult {
  /** The file text to save, with the project id, name and language from the wizard. */
  text: string | null;
  /** What the AI proposed beyond the plan, not in the text; added with withSuggestions. */
  suggestions: Suggestion[];
  /** The system the plan builds, as the AI drew it (not in the text). */
  architecture: Architecture | null;
}

const SUGGESTION_KINDS = new Set(["security", "structure", "testing", "operations", "other"]);

/** The suggestions of an answer, checked: each with an id, a title and tasks; ids unique. */
function readSuggestions(value: unknown, taken: Set<string>): Suggestion[] {
  if (!Array.isArray(value)) return [];
  const out: Suggestion[] = [];
  const ids = new Set<string>();
  for (const raw of value.slice(0, 8)) {
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id.trim().slice(0, 80) : "";
    const title = typeof o.title === "string" ? o.title.trim().slice(0, 200) : "";
    const tasks = (Array.isArray(o.tasks) ? o.tasks : [])
      .filter((t): t is Record<string, unknown> => Boolean(t) && typeof t === "object" && typeof (t as Record<string, unknown>).id === "string")
      .filter((t) => !taken.has(String(t.id)))
      .slice(0, 5);
    if (!id || !title || !tasks.length || ids.has(id)) continue;
    ids.add(id);
    for (const t of tasks) taken.add(String(t.id));
    const components = (Array.isArray(o.components) ? o.components : []).filter((c): c is string => typeof c === "string").slice(0, 10);
    out.push({
      id,
      kind: SUGGESTION_KINDS.has(String(o.kind)) ? (o.kind as Suggestion["kind"]) : "other",
      title,
      why: typeof o.why === "string" ? o.why.trim().slice(0, 600) : "",
      ...(components.length && { components }),
      tasks,
    });
  }
  return out;
}

/**
 * The project file with the suggestions the person picked: their tasks are added to the plan.
 * A dependency on a task of a suggestion that was not picked is dropped.
 */
export function withSuggestions(text: string, suggestions: Suggestion[], chosen: string[]): string {
  const raw = JSON.parse(text) as Record<string, unknown>;
  const tasks = Array.isArray(raw.tasks) ? [...(raw.tasks as Array<Record<string, unknown>>)] : [];
  const picked = suggestions.filter((s) => chosen.includes(s.id));
  const left = new Set(suggestions.filter((s) => !chosen.includes(s.id)).flatMap((s) => s.tasks.map((t) => String(t.id))));
  const have = new Set(tasks.map((t) => String(t.id)));
  for (const s of picked) {
    for (const t of s.tasks) {
      if (have.has(String(t.id))) continue;
      have.add(String(t.id));
      const deps = Array.isArray(t.dependsOn) ? t.dependsOn.map(String).filter((d) => !left.has(d)) : undefined;
      tasks.push({ ...t, ...(deps && { dependsOn: deps }), tags: [...new Set([...(Array.isArray(t.tags) ? t.tags.map(String) : []), `suggestion:${s.kind}`])] });
    }
  }
  raw.tasks = tasks;
  return JSON.stringify(raw, null, 2) + "\n";
}

/** Reads an AI's answer as a project file and applies the id, name and language chosen in the app. */
export function readGeneratedProject(
  answer: string,
  fixed: { projectId: string; projectName: string; language?: "en" | "tr" },
): GeneratedProject {
  const json = extractProjectJson(answer);
  if (!json) {
    return { project: null, text: null, suggestions: [], architecture: null, issues: [{ level: "error", path: "", message: "The answer does not contain a JSON document." }] };
  }
  const raw = JSON.parse(json) as Record<string, unknown>;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { project: null, text: null, suggestions: [], architecture: null, issues: [{ level: "error", path: "", message: "The answer is not a JSON object." }] };
  }
  // What the AI proposed beyond the plan: kept apart, the person picks.
  const planIds = new Set((Array.isArray(raw.tasks) ? raw.tasks : []).map((t) => String((t as Record<string, unknown>)?.id ?? "")));
  const suggestions = readSuggestions(raw.suggestions, planIds);
  delete raw.suggestions;
  // The system as boxes and arrows: for the person to see before saving.
  const architecture = readArchitecture(raw.architecture);
  delete raw.architecture;
  // A suggestion points only at components the picture has.
  const known = new Set(architecture?.components.map((c) => c.id) ?? []);
  for (const sg of suggestions) {
    const on = (sg.components ?? []).filter((c) => known.has(c));
    if (on.length) sg.components = on;
    else delete sg.components;
  }
  raw.format ??= "aitrack";
  raw.version ??= 1;
  const project = (raw.project && typeof raw.project === "object" ? raw.project : {}) as Record<string, unknown>;
  project.id = fixed.projectId;
  project.name = fixed.projectName;
  raw.project = project;
  if (fixed.language) {
    const settings = (raw.settings && typeof raw.settings === "object" ? raw.settings : {}) as Record<string, unknown>;
    settings.language = fixed.language;
    raw.settings = settings;
  }
  delete raw.state;
  const text = JSON.stringify(raw, null, 2) + "\n";
  const parsed = parseProjectFile(text);
  return { ...parsed, text, suggestions, architecture };
}
