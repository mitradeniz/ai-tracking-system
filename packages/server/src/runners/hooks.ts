/**
 * Hooks let sessions that a person opened by hand (Claude Code, Codex) tell the tracker when a turn
 * starts and ends. The tracker accepts the CLIs' own hook payloads as they are, so the hook can be
 * a one-line curl that forwards its input.
 */

import { shq } from "./terminal.ts";

/** prompt: a turn starts; stop: it ends; attention: it waits for the person; tool: it used a tool (it works). */
export type HookEvent = "prompt" | "stop" | "attention" | "tool" | "start" | "end";

export interface HookSignal {
  tool: string;
  event: HookEvent;
  sessionId?: string;
  cwd?: string;
  /** The last assistant message (turn end), the notification text, or the prompt (turn start). */
  message?: string;
  /** Chat id, when the session was started with AITRACK_CHAT set. */
  chat?: string;
  project?: string;
  /** Set when the session is a run started by the tracker itself. */
  runId?: string;
  /** The tool it used (tool events). */
  toolName?: string;
  /** Something it started that runs by itself and that it waits for: a monitor, a background command. */
  watch?: { what: string; minutes: number };
  /** The kind of a notification (Claude Code's notification_type: permission_prompt, idle_prompt, …). */
  notice?: string;
}

/**
 * Notifications that ask the person for nothing: Claude Code's "Claude is waiting for your input"
 * (sent a minute after a turn ended, whatever that turn's end meant), a sign-in that worked, a
 * background agent that finished, a note it chose to send. The turn's end already told what waits.
 */
export function idleNotice(signal: Pick<HookSignal, "notice" | "message">): boolean {
  if (signal.notice) return ["idle_prompt", "auth_success", "agent_completed", "push_notification"].includes(signal.notice);
  return /^claude is waiting for your input\.?$/i.test((signal.message ?? "").trim());
}

/**
 * What a tool call starts that the session then waits for: Claude Code's Monitor ("Wait for the PR
 * gate", with a timeout), or a command run in the background. Their length, from the timeout when
 * the tool gives one.
 */
export function watchOf(name: string | undefined, input: unknown): HookSignal["watch"] {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const pick = (...keys: string[]) => keys.map((k) => o[k]).find((v): v is string => typeof v === "string" && v.trim() !== "");
  let minutes: number | undefined;
  for (const [k, v] of Object.entries(o)) {
    if (!/timeout/i.test(k)) continue;
    if (typeof v === "number" && v > 0) minutes = /ms$/i.test(k) || v >= 10_000 ? v / 60_000 : v / 60;
    else if (typeof v === "string") {
      const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)?$/i.exec(v.trim());
      if (m) minutes = Number(m[1]) * ({ ms: 1 / 60_000, s: 1 / 60, m: 1, h: 60 } as Record<string, number>)[(m[2] ?? "m").toLowerCase()]!;
    }
  }
  const clamp = (n: number | undefined, d: number) => Math.min(180, Math.max(1, Math.round(n ?? d)));
  if (name === "Monitor") return { what: (pick("description", "prompt", "command", "pattern") ?? "a monitor").slice(0, 200), minutes: clamp(minutes, 30) };
  if (name === "Bash" && o.run_in_background === true) {
    // Its description, or the command's first line (a wait loop can be long).
    const described = pick("description");
    const command = pick("command")?.trim().split("\n")[0];
    const what = described ?? (command && command.length > 100 ? `${command.slice(0, 99)}…` : command) ?? "a background command";
    return { what: what.slice(0, 200), minutes: clamp(minutes, 60) };
  }
  return undefined;
}

/**
 * Whether a text can be a conversation's id. It is given to the CLIs as an argument, so it never begins
 * like an option.
 */
export const isSessionId = (v: string): boolean => /^[\w.:][\w.:-]{0,199}$/.test(v);

const session = (v: unknown): string | undefined => (typeof v === "string" && isSessionId(v) ? v : undefined);

const text = (v: unknown, max = 20000): string | undefined =>
  typeof v === "string" && v.trim() ? v.slice(0, max) : undefined;

const CLAUDE_EVENTS: Record<string, HookEvent> = {
  UserPromptSubmit: "prompt",
  Stop: "stop",
  Notification: "attention",
  PostToolUse: "tool",
  SessionStart: "start",
  SessionEnd: "end",
};

/** Turns a hook payload into a signal. Returns null for payloads the tracker does not use. */
export function normalizeHook(
  body: Record<string, unknown>,
  hints: { tool?: string; chat?: string; project?: string; runId?: string } = {},
): HookSignal | null {
  const base = {
    chat: text(hints.chat, 80) ?? text(body.chat, 80),
    project: text(hints.project, 80) ?? text(body.project, 80),
    runId: text(hints.runId, 80) ?? text(body.runId, 80),
  };
  // Claude Code hooks: stdin JSON with hook_event_name.
  if (typeof body.hook_event_name === "string") {
    const event = CLAUDE_EVENTS[body.hook_event_name];
    if (!event) return null;
    return {
      ...base,
      tool: hints.tool ?? "claude",
      event,
      sessionId: session(body.session_id),
      cwd: text(body.cwd, 2000),
      message: event === "attention" ? text(body.message) : event === "stop" ? text(body.last_assistant_message) : event === "prompt" ? text(body.prompt) : undefined,
      ...(event === "attention" && text(body.notification_type, 60) && { notice: text(body.notification_type, 60) }),
      ...(event === "tool" && { toolName: text(body.tool_name, 80) }),
      ...(event === "tool" && watchOf(text(body.tool_name, 80), body.tool_input) && { watch: watchOf(text(body.tool_name, 80), body.tool_input) }),
    };
  }
  // Codex `notify`: JSON argument with type "agent-turn-complete".
  if (typeof body.type === "string" && ("thread-id" in body || "turn-id" in body)) {
    const event: HookEvent | null =
      body.type === "agent-turn-complete" ? "stop" : body.type === "approval-requested" ? "attention" : null;
    if (!event) return null;
    return {
      ...base,
      tool: hints.tool ?? "codex",
      event,
      sessionId: session(body["thread-id"]),
      cwd: text(body.cwd, 2000),
      message: text(body["last-assistant-message"]) ?? text(body.message),
    };
  }
  // The tracker's own shape, for any other tool: {event, sessionId, cwd, message}.
  if (typeof body.event === "string" && ["prompt", "stop", "attention", "tool", "start", "end"].includes(body.event)) {
    return {
      ...base,
      tool: hints.tool ?? text(body.tool, 40) ?? "other",
      event: body.event as HookEvent,
      sessionId: session(body.sessionId),
      cwd: text(body.cwd, 2000),
      message: text(body.message),
    };
  }
  return null;
}

/**
 * Snippets the settings dialog shows, ready to paste. They stay in the person's own settings and run
 * in every session, also in one that another tracker on this computer opened (the test version): a
 * session a tracker opened names its address in AITRACK_SERVER, and that one is told, with the key in
 * AITRACK_KEY_FILE. The key itself is never in a snippet: curl reads it from its file.
 */
export function hookSnippets(serverUrl: string, keyFile?: string): { claude: string; codex: string; generic: string } {
  const to = `"\${AITRACK_SERVER:-${serverUrl}}/api/hook`;
  // The path in a variable of its own: quotes inside "${…:-…}" mean something else in each shell.
  const file = keyFile ? `K=${shq(keyFile)}; ` : "";
  const key = keyFile ? ` -H "@\${AITRACK_KEY_FILE:-$K}"` : "";
  const headers = `-H 'Content-Type: application/json'${key} -H "X-Aitrack-Chat: \${AITRACK_CHAT:-}" -H "X-Aitrack-Run: \${AITRACK_RUN:-}"`;
  const claudeCmd = `${file}curl -s -m 3 -X POST ${to}?tool=claude" ${headers} --data-binary @- >/dev/null 2>&1 || true`;
  const entry = [{ hooks: [{ type: "command", command: claudeCmd }] }];
  const claude = JSON.stringify({ hooks: { UserPromptSubmit: entry, Stop: entry, Notification: entry, PostToolUse: entry } }, null, 2);
  const codexScript = `${file}curl -s -m 3 -X POST ${to}?tool=codex" ${headers} -d "$1" >/dev/null 2>&1 || true`;
  const codex = `notify = ["sh", "-c", ${JSON.stringify(codexScript)}, "aitrack"]`;
  const generic = `${file}curl -s -X POST ${to}?tool=mytool" -H 'Content-Type: application/json'${key} -d '{"event":"stop","sessionId":"...","cwd":"'"$PWD"'","message":"..."}'`;
  return { claude, codex, generic };
}

/**
 * Hooks for a session the tracker opens in a Terminal window, passed with `--settings` so they work
 * without anything in the person's own settings. They name the project too, so a chat id used in
 * several projects is not mixed up. Hooks the person added themselves may fire as well; the tracker
 * takes the same signal only once.
 */
export function trackerHookSettings(serverUrl: string, keyFile?: string): string {
  const key = keyFile ? ` -H ${shq(`@${keyFile}`)}` : "";
  const headers = `-H 'Content-Type: application/json'${key} -H "X-Aitrack-Chat: \${AITRACK_CHAT:-}" -H "X-Aitrack-Project: \${AITRACK_PROJECT:-}"`;
  const command = `curl -s -m 3 -X POST '${serverUrl}/api/hook?tool=claude' ${headers} --data-binary @- >/dev/null 2>&1 || true`;
  const entry = [{ hooks: [{ type: "command", command }] }];
  // PermissionRequest: before Claude Code shows a permission prompt, the tracker may answer it under
  // the manager's full authority; its answer is the hook's output. No answer: the prompt shows.
  const ask = `curl -s -m 8 -X POST '${serverUrl}/api/hook/permission?tool=claude' ${headers} --data-binary @- 2>/dev/null || true`;
  const permission = [{ hooks: [{ type: "command", command: ask, timeout: 15 }] }];
  // PostToolUse: after the person answered a question in the window, the session goes on with no new
  // prompt; its next tool call tells the board it works again.
  return JSON.stringify({ hooks: { UserPromptSubmit: entry, Stop: entry, Notification: entry, PostToolUse: entry, PermissionRequest: permission } });
}

/** A permission prompt Claude Code is about to show (its PermissionRequest hook input). */
export interface PermissionAsk {
  sessionId?: string;
  cwd?: string;
  toolName: string;
  input: Record<string, unknown>;
  chat?: string;
  project?: string;
}

/** Reads a PermissionRequest hook payload. Null for anything else. */
export function readPermissionAsk(body: Record<string, unknown>, hints: { chat?: string; project?: string } = {}): PermissionAsk | null {
  if (body.hook_event_name !== "PermissionRequest") return null;
  const toolName = text(body.tool_name, 120);
  if (!toolName) return null;
  const input = body.tool_input && typeof body.tool_input === "object" && !Array.isArray(body.tool_input) ? (body.tool_input as Record<string, unknown>) : {};
  return { toolName, input, sessionId: session(body.session_id), cwd: text(body.cwd, 2000), chat: text(hints.chat, 80), project: text(hints.project, 80) };
}
