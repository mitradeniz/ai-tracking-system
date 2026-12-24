/** What a command is for: by what it starts, and by the name a project gave it. */

import type { CommandKind, JobKind } from "@aitrack/core";

/** Commands that everybody knows. For one line of at most some hundred characters. */
export const DOES: Record<JobKind, RegExp> = {
  test: /\b(?:vitest|jest|pytest|ctest|phpunit|rspec|playwright test|cypress run)\b|\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b|\b(?:go|cargo|dotnet|swift|mvn|make|deno|flutter)\s+test\b|\bgradlew?\s.*[a-z:]test/i,
  build: /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:build|dist|package)\b|\b(?:go|cargo|dotnet|swift|make|docker|docker buildx|flutter|vite|next)\s+build\b|\bxcodebuild\b|\belectron-builder\b|\bgradlew?\s.*(?:assemble|bundle|build)/i,
  check: /\b(?:eslint|prettier|ruff|flake8|mypy|golangci-lint|gofmt|shellcheck|actionlint|gitleaks|govulncheck|ktlint|detekt|clippy|typecheck)\b|\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?[\w:-]{0,40}(?:lint|check|audit|validate)\b|\bgo vet\b|\btsc\b/i,
  deploy: /\b(?:npm|pnpm|yarn)\s+(?:publish|(?:run\s+)?(?:deploy|release))\b|\bdocker push\b|\bgh release (?:create|upload)\b|\bwrangler\s.*deploy\b|\b(?:vercel|netlify|firebase|flyctl|fly)\s.*(?:deploy|--prod)|\bkubectl apply\b|\bhelm upgrade\b|\bterraform apply\b|\baws s3 (?:sync|cp)\b|\btwine upload\b|\bcargo publish\b|\bfastlane\b|\brsync\s|\bscp\s/i,
};

const NAMES: Record<CommandKind, string> = {
  test: "tests?|e2e",
  check: "lint|typecheck|type-check|check|format|fmt|audit|validate|vet|verify",
  build: "build|compile|bundle|dist",
};
const KINDS = Object.keys(NAMES) as CommandKind[];
const named = (kind: CommandKind, before: string) => new RegExp(`${before}(?:${NAMES[kind]})(?:$|[:_.-])`, "i");
const FIRST = Object.fromEntries(KINDS.map((k) => [k, named(k, "^")])) as Record<CommandKind, RegExp>;
const LATER = Object.fromEntries(KINDS.map((k) => [k, named(k, "[:_.-]")])) as Record<CommandKind, RegExp>;

/**
 * "test:unit" and "lint" say it themselves. "server:test" may as well start a server to try things with: it counts when
 * what stands behind it does that.
 */
export function kindOf(name: string, body?: string): CommandKind | undefined {
  const text = body?.slice(0, 400);
  return KINDS.find((k) => FIRST[k].test(name)) ?? KINDS.find((k) => LATER[k].test(name) && text !== undefined && DOES[k].test(text));
}
