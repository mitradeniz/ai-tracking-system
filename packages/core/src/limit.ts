/**
 * The reason a task is parked with while its chat's CLI waits for its usage limit to reset. The
 * tracker writes it; the board and the UI read the CLI and the time back from it.
 */
export const LIMIT_REASON = "Usage limit:";

/** The CLIs by the names the tracker writes (packages/server/src/runners/providers.ts); the phone knows the same (mobile/shared, Reason.kt). */
export const CLI_NAMES = {
  codex: "Codex CLI",
  claude: "Claude Code",
  copilot: "GitHub Copilot CLI",
  antigravity: "Antigravity CLI",
  gemini: "Gemini CLI",
  cursor: "Cursor CLI",
  deepseek: "DeepSeek CLI",
  custom: "Custom command",
} as const;
export type CliName = (typeof CLI_NAMES)[keyof typeof CLI_NAMES];

export function limitReason(cli: CliName, until: number): string {
  return `${LIMIT_REASON} ${cli} · until ${new Date(until).toISOString()}`;
}

/**
 * The CLI name and the time in a reason written by limitReason, to the letter. Anything else is a chat's
 * own words: a task with such a reason does not go on by itself, and what it asks must be seen.
 */
export function parseLimitReason(reason: string | undefined | null): { cli: CliName; until: number } | null {
  const m = /^Usage limit: (.+) · until (\S+)$/.exec(reason ?? "");
  const cli = Object.values(CLI_NAMES).find((name) => name === m?.[1]);
  const until = Date.parse(m?.[2] ?? "");
  return cli && Number.isFinite(until) && limitReason(cli, until) === reason ? { cli, until } : null;
}
