#!/usr/bin/env node
// A stand-in for the agent CLIs in tests. FAKE_FORMAT picks the output format (codex, claude,
// gemini, cursor, dsh, agy, text) and FAKE_SCENARIO what the agent does (done, ask, fail, sleep, hang: leaves a command in the background and waits, wait: blocked until FAKE_WAIT is done,
// followups: done with work left for later, askonce: asks first and finishes after a reply, limit / limitonce: the
// plan's usage limit is used up, always or until told to go on). A manager or plan-integration prompt is answered with FAKE_MANAGER_ANSWER
// or FAKE_PLAN_ANSWER; with FAKE_MANAGER_TO only the look that reads this message of the person answers so, any other one does nothing. FAKE_UNTIL names a file: the agent is at work until it is there (a minute at most).
import { appendFileSync, existsSync } from "node:fs";

const args = process.argv.slice(2);
// `codex sandbox --help`: a Codex that takes permission profiles when FAKE_PROFILES is set.
if (args[0] === "sandbox" && args.includes("--help")) {
  process.stdout.write(`Usage: codex sandbox [OPTIONS]\n${process.env.FAKE_PROFILES ? "  -P, --permission-profile <NAME>\n" : ""}`);
  process.exit(0);
}
// `codex login status`: somebody is signed in.
if (args[0] === "login") {
  process.stderr.write("Logged in using ChatGPT\n");
  process.exit(0);
}
// `claude --help`: lists auto mode among the permission modes when FAKE_AUTO is set.
if (args.includes("--help")) {
  const modes = ['"acceptEdits"', ...(process.env.FAKE_AUTO ? ['"auto"'] : []), '"bypassPermissions"', '"plan"'];
  process.stdout.write(`Usage: claude [options]\n  --permission-mode <mode>  Permission mode to use for the session\n                            (choices: ${modes.join(", ")})\n${process.env.FAKE_PARTIAL ? "  --include-partial-messages  Include partial message chunks as they arrive\n" : ""}`);
  process.exit(0);
}
const format = (args.includes("--fake-format") && args[args.indexOf("--fake-format") + 1]) || process.env.FAKE_FORMAT || "codex";
let scenario = process.env.FAKE_SCENARIO || "done";
let stdin = "";
if (!process.stdin.isTTY) for await (const c of process.stdin) stdin += c;
// Cursor CLI takes the prompt as its last argument; Antigravity CLI after -p.
if (format === "cursor" && !stdin) stdin = args[args.length - 1] ?? "";
if (format === "agy" && !stdin && args.includes("-p")) stdin = args[args.indexOf("-p") + 1] ?? "";
// askonce: asks when it gets the task, finishes when it gets a reply.
if (scenario === "askonce") scenario = stdin.includes("REPORTING") ? "ask" : "done";
// limitonce: the plan's usage limit is used up, until it is told the limit has reset (or to go on).
if (scenario === "limitonce") scenario = /usage limit has reset|ALREADY WORKED ON TASK|WAS STARTED BEFORE/.test(stdin) ? "done" : "limit";
if (process.env.FAKE_LOG) {
  appendFileSync(
    process.env.FAKE_LOG,
    JSON.stringify({ args, stdin, cwd: process.cwd(), run: process.env.AITRACK_RUN, chat: process.env.AITRACK_CHAT, bashMax: process.env.BASH_MAX_TIMEOUT_MS }) + "\n",
  );
}
const task = process.env.AITRACK_TASK;
const english = process.env.FAKE_LANG === "en";
const issues = english
  ? [
      { title: "Stripe test key missing, payment step not tried", kind: "needs-you", detail: "STRIPE_SECRET_KEY is not set. The flow is written but not tested end to end.", fix: "STRIPE_SECRET_KEY is now set in .env.local. Run the payment flow end to end, fix what fails and report again." },
      { title: "Mobile screenshot tests skipped", kind: "missing", detail: "The emulator could not start here." },
    ]
  : [
  { title: "Stripe test anahtarı yok, ödeme adımı denenmedi", kind: "needs-you", detail: "STRIPE_SECRET_KEY tanımlı değil. Ödeme akışı yazıldı ama uçtan uca test edilemedi.", fix: "STRIPE_SECRET_KEY is now set in .env.local. Run the payment flow end to end, fix what fails and report again." },
  { title: "Mobil ekran görüntüsü testleri atlandı", kind: "missing", detail: "Emülatör bu ortamda açılamadı." },
];
// A project plan, as the new-project wizard asks for (scenario "project").
const plan = {
  format: "aitrack",
  version: 1,
  project: { id: "draft", name: "Draft" },
  agents: [
    { id: "claude-a", name: "Claude A", tool: "claude", role: "API design, backend, reviews", bootstrapPrompts: ["context"] },
    { id: "codex-a", name: "Codex A", tool: "codex", role: "Web pages and components", bootstrapPrompts: ["context"] },
  ],
  milestones: [{ id: "m1", name: "Launch" }],
  tasks: [
    { id: "T-01", title: "Signup API contract", agent: "claude-a", prompts: ["context"], instructions: "Write contracts/signup.yaml.", allowedPaths: ["contracts/"], acceptance: "The contract validates.", estimateDays: 0.5, milestone: "m1" },
    { id: "T-02", title: "Landing page against the mock", agent: "codex-a", dependsOn: ["T-01"], instructions: "Build the page with the mock server.", allowedPaths: ["web/"], acceptance: "npm test passes.", estimateDays: 1, milestone: "m1" },
    { id: "T-03", title: "Signup backend", agent: "claude-a", dependsOn: ["T-01"], instructions: "Implement the endpoint.", allowedPaths: ["api/"], acceptance: "API tests pass.", estimateDays: 1.5, milestone: "m1" },
    { id: "T-04", title: "Connect the form to the real API", agent: "codex-a", dependsOn: ["T-02", "T-03"], instructions: "Replace the mock.", allowedPaths: ["web/"], acceptance: "End-to-end test passes.", estimateDays: 0.5, milestone: "m1" },
  ],
  prompts: { context: { title: "Shared context", body: "We build a landing page with a signup form." } },
};
// The manager and the plan integration get their answer from the environment.
const role = stdin.includes("You are the manager of the project") ? "manager" : stdin.includes("You keep the plan of the project") ? "integrate" : null;
// What the person wrote for this look, not what they wrote before: that is further down in the prompt.
const written = /^MESSAGE FROM THE PERSON .*\n((?:>.*\n|\n)*)/m.exec(stdin)?.[1] ?? "";
const to = process.env.FAKE_MANAGER_TO;
const answers = to === undefined || written.split("\n").includes(`> ${to}`);
const final =
  role === "manager"
    ? "```json\n" + ((answers && process.env.FAKE_MANAGER_ANSWER) || '{"actions":[]}') + "\n```"
    : role === "integrate"
    ? "```json\n" + (process.env.FAKE_PLAN_ANSWER ?? '{"tasks":[]}') + "\n```"
    : scenario === "followups"
    ? "Done with placeholders.\n```aitrack-report\n" + JSON.stringify({ task, status: "done", summary: "Screens built with placeholder images", followUps: [{ title: "Replace placeholder images", detail: "Placeholders in web/img until the reference pack exists.", agent: "a", after: ["T1"] }, { title: "Add web checks to CI" }] }) + "\n```"
    : scenario === "project"
    ? "Here is the project file.\n```json\n" + JSON.stringify(plan, null, 2) + "\n```\nT-01 can start right away."
    : scenario === "issues"
    ? "Done, with two open points.\n```aitrack-report\n" + JSON.stringify({ task, status: "done", summary: english ? "Payment form and API added" : "Ödeme formu ve API eklendi", issues }) + "\n```"
    : scenario === "sandbox"
    ? "npm could not reach the registry.\n```aitrack-report\n" + JSON.stringify({ task, status: "blocked", reason: "npm ci failed", issues: [{ title: "Registry erişimi başarısız", detail: "Npm metadata isteği ENOTFOUND verdi.", kind: "error" }, { title: "Localhost bağlantısı engelli", detail: "127.0.0.1 üzerinde dinleme EPERM ile reddedildi.", kind: "error" }] }) + "\n```"
    : scenario === "facts"
    ? "All done.\n```aitrack-report\n" + JSON.stringify({ task, status: "done", summary: "fake work", facts: ["pgvector 0.8 is enabled on the dev database (psql -c '\\dx')", "  "] }) + "\n```"
    : scenario === "wait"
    ? "I need T1 merged first.\n```aitrack-report\n" + JSON.stringify({ task, status: "blocked", reason: "Needs T1 merged", waitingFor: [process.env.FAKE_WAIT ?? "T1"] }) + "\n```"
    : scenario === "done" || scenario === "steps"
    ? "All done.\n```aitrack-report\n" + JSON.stringify({ task, status: "done", summary: "fake work", verify: "npm test" }) + "\n```"
    : "Here is my plan. Shall I go ahead?";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

if (process.env.FAKE_UNTIL) for (let i = 0; i < 600 && !existsSync(process.env.FAKE_UNTIL); i += 1) await new Promise((r) => setTimeout(r, 100));
if (scenario === "sleep") await new Promise((r) => setTimeout(r, 30_000));
// hang: a chat that leaves a command in the background and waits, saying nothing (the manager still answers).
if (scenario === "hang" && !role) {
  if (format === "claude") {
    process.stdout.write(JSON.stringify({ type: "system", subtype: "init", session_id: "s-hang", permissionMode: "default" }) + "\n");
    process.stdout.write(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "bash scripts/ci-local.sh full", run_in_background: true } }] } }) + "\n");
  }
  await new Promise((r) => setTimeout(r, 30_000));
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
// The manager's look (Claude Code), FAKE_MANAGER_SCENARIO: stall (a command that waits, nothing written), stallonce
// (stalls unless told its last look did not end), slow (works a while).
const managerScenario = role === "manager" && format === "claude" ? process.env.FAKE_MANAGER_SCENARIO : undefined;
if (managerScenario) {
  const told = stdin.includes("YOUR LAST LOOK DID NOT END");
  const init = { type: "system", subtype: "init", session_id: flag("--session-id"), permissionMode: "default" };
  if (managerScenario === "stall" || (managerScenario === "stallonce" && !told) || managerScenario === "slow") {
    out(init);
    out({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "gh pr checks 12 --watch" } }] } });
    if (managerScenario === "slow") {
      for (let i = 0; i < 100; i += 1) {
        await pause(200);
        out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "…" } } });
      }
    }
    await pause(60_000);
    process.exit(0);
  }
}
if ((scenario === "slow" || scenario === "steps") && format === "codex") {
  // A longer run, for screenshots: commands and messages arrive over time.
  out({ type: "thread.started", thread_id: "thread-slow" });
  const steps = ["git status --short", "npm ci", "npm run lint", "npx vitest run src/hero", "npm run build"];
  for (const [i, command] of steps.entries()) {
    await pause(Number(process.env.FAKE_PAUSE ?? 1600));
    out({ type: "item.started", item: { id: `c${i}`, type: "command_execution", command } });
    if (i === 1) out({ type: "item.completed", item: { id: `m${i}`, type: "agent_message", text: "Dependencies installed. Writing the hero section and its tests." } });
    if (i === 2) out({ type: "item.completed", item: { id: `f${i}`, type: "file_change", changes: [{ kind: "add", path: "src/sections/Hero.tsx" }, { kind: "update", path: "src/App.tsx" }] } });
  }
  if (scenario === "slow") await pause(60_000);
}
if (scenario === "noauth" && format === "claude") {
  // Claude Code without a sign-in: an error result, no conversation.
  out({ type: "assistant", message: { content: [{ type: "text", text: "Not logged in · Please run /login" }] } });
  out({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login", usage: { input_tokens: 0, output_tokens: 0 } });
  process.exit(1);
}
if (scenario === "fail") {
  process.stderr.write("boom: not signed in\n");
  process.exit(1);
}
if (scenario === "limit") {
  const at = Math.floor(Date.now() / 1000) + 3600;
  if (format === "claude") {
    out({ type: "system", subtype: "init", session_id: flag("--resume") ?? flag("--session-id") });
    out({ type: "result", subtype: "success", is_error: true, result: process.env.FAKE_LIMIT_TEXT ?? `Claude AI usage limit reached|${at}`, session_id: flag("--session-id") });
  } else {
    out({ type: "error", message: "You've hit your usage limit. Upgrade to Pro or try again in 1 hour 2 minutes." });
  }
  process.exit(1);
}
if (format === "dsh") {
  // DeepSeek Harness's headless --json events; the task comes on stdin after "-".
  const sid = flag("--session-id") ?? "session-dsh-1";
  out({ type: "session", sessionId: sid, cwd: process.cwd() });
  out({ type: "status", phase: "turn_start", turn: 1 });
  out({ type: "status", phase: "step_start", turn: 1, step: 1 });
  out({ type: "thinking", text: "Let me run the tests." });
  out({ type: "tool_call", callId: "c1", tool: "bash", input: { command: "npm test" } });
  out(
    process.env.FAKE_DENY
      ? { type: "tool_result", callId: "c1", status: "error", result: "Approval needed and none can be given", error: { name: "ApprovalError", code: "APPROVAL_REJECTED" } }
      : { type: "tool_result", callId: "c1", status: "completed", result: "ok" },
  );
  out({ type: "tool_call", callId: "c2", tool: "edit", input: { path: "src/a.ts", old: "x", new: "y" } });
  out({ type: "tool_result", callId: "c2", status: "completed", result: "edited" });
  out({ type: "text", text: final });
  out({ type: "status", phase: "step_end", turn: 1, step: 1, usage: { inputTokens: 100, cacheReadTokens: 2000, outputTokens: 50 } });
  out({ type: "status", phase: "turn_end", turn: 1, reason: { kind: "completed" } });
  out({ type: "final", sessionId: sid, reason: { kind: "completed" }, text: final });
} else if (format === "cursor") {
  const sid = args.find((a) => a.startsWith("--resume="))?.slice(9) ?? "cursor-chat-1";
  out({ type: "system", subtype: "init", apiKeySource: "login", cwd: process.cwd(), session_id: sid, model: "Auto", permissionMode: "default" });
  out({ type: "tool_call", subtype: "started", call_id: "1", tool_call: { shellToolCall: { args: { command: "npm test" } } }, session_id: sid });
  out({ type: "tool_call", subtype: "completed", call_id: "1", tool_call: { shellToolCall: { args: { command: "npm test" }, result: { success: {} } } }, session_id: sid });
  out({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: final }] }, session_id: sid });
  out({ type: "result", subtype: "success", duration_ms: 10, duration_api_ms: 10, is_error: false, result: final, session_id: sid });
} else if (format === "codex") {
  out({ type: "thread.started", thread_id: flag("resume") ?? "thread-123" });
  out({ type: "turn.started" });
  out({ type: "item.started", item: { id: "1", type: "command_execution", command: "npm test" } });
  out({ type: "item.completed", item: { id: "1", type: "command_execution", command: "npm test", exit_code: 0 } });
  out({ type: "item.completed", item: { id: "2", type: "agent_message", text: final } });
  // FAKE_CODEX_USAGE "input,cached,output": what Codex counts for the whole conversation so far.
  const total = (process.env.FAKE_CODEX_USAGE ?? "").split(",").map(Number);
  out({ type: "turn.completed", usage: total.length === 3 && total.every(Number.isFinite) ? { input_tokens: total[0], cached_input_tokens: total[1], output_tokens: total[2] } : {} });
} else if (format === "claude") {
  const sid = flag("--resume") ?? flag("--session-id");
  // FAKE_GONE: a conversation Claude Code does not have (another CLI's, or deleted).
  if (process.env.FAKE_GONE && flag("--resume") === process.env.FAKE_GONE) {
    process.stderr.write(`No conversation found with session ID: ${process.env.FAKE_GONE}\n`);
    out({ type: "result", subtype: "error_during_execution", is_error: true, session_id: sid });
    process.exit(1);
  }
  // FAKE_MODE: the mode the CLI really runs in (auto mode may be unavailable for the account).
  out({ type: "system", subtype: "init", session_id: sid, permissionMode: process.env.FAKE_MODE ?? flag("--permission-mode") ?? "default" });
  if (scenario === "project") {
    for (const file of ["README.md", "package.json", "src/"]) {
      await pause(Number(process.env.FAKE_PAUSE ?? 0));
      out({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: file } }] } });
    }
  } else out({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "npm test" } }] } });
  out({ type: "assistant", message: { model: process.env.FAKE_MODEL ?? "claude-fake", content: [{ type: "text", text: final }], usage: { input_tokens: 10, cache_creation_input_tokens: 2000, cache_read_input_tokens: 30000, output_tokens: 90 } } });
  out({
    type: "result",
    subtype: "success",
    is_error: false,
    result: final,
    session_id: sid,
    num_turns: 2,
    total_cost_usd: 0.05,
    usage: { input_tokens: 20, cache_creation_input_tokens: 2000, cache_read_input_tokens: 60000, output_tokens: 150 },
    modelUsage: { "claude-fake": { contextWindow: 1000000 } },
    permission_denials: process.env.FAKE_DENY ? [{ tool_name: "Bash", tool_input: { command: "npm test" } }] : [],
  });
} else if (format === "agy") {
  // `agy models`: the account's models, one per line.
  if (args[0] === "models") {
    process.stdout.write("Available models:\n  gemini-3.8-flash-medium   Gemini 3.8 Flash (Medium)\n  claude-opus-5.5-thinking  Claude Opus 5.5 (Thinking)\n  \"Orchestrator (Carbon)\"\n");
    process.exit(0);
  }
  const conv = flag("--conversation") ?? "conv-1";
  out({ event: "init", conversation_id: conv, init: { cwd: process.cwd(), tools: ["run_command"], permission_mode: args.includes("--dangerously-skip-permissions") ? "always-proceed" : "request-review", model: flag("--model") ?? "gemini-3.8-flash-medium" } });
  out({ event: "step_update", step_update: { conversation_id: conv, step_index: 1, state: "ACTIVE", step_type: "tool", tool_name: "run_command", tool_info: { name: "run_command", parameters: { CommandLine: "npm test" } } } });
  out({
    event: "step_update",
    step_update: {
      conversation_id: conv,
      step_index: 1,
      state: "DONE",
      step_type: "tool",
      tool_name: "run_command",
      tool_info: process.env.FAKE_DENY
        ? { name: "run_command", parameters: { CommandLine: "npm test" }, error: { type: "PERMISSION_DENIED", message: "soft-denied: approval needed" } }
        : { name: "run_command", parameters: { CommandLine: "npm test" }, output: "ok" },
    },
  });
  for (const part of final.match(/[\s\S]{1,20}/g)) out({ event: "step_update", step_update: { conversation_id: conv, step_index: 2, state: "ACTIVE", step_type: "agent_response", text_delta: part } });
  out({ event: "step_update", step_update: { conversation_id: conv, step_index: 2, state: "DONE", step_type: "agent_response" } });
  out({ event: "result", result: { conversation_id: conv, status: "SUCCESS", response: final, duration_seconds: 1, num_turns: 2, usage: { input_tokens: 1200, output_tokens: 80, thinking_tokens: 40, cache_read_tokens: 900, total_tokens: 1320 } } });
} else if (format === "gemini") {
  out({ type: "init", session_id: flag("--resume") ?? flag("--session-id"), model: "fake" });
  out({ type: "tool_use", tool_name: "run_shell_command", parameters: { command: "npm test" } });
  for (const part of final.match(/[\s\S]{1,20}/g)) out({ type: "message", role: "assistant", content: part, delta: true });
  out({ type: "result", status: "success", stats: {} });
} else {
  process.stdout.write(final + "\n");
}
