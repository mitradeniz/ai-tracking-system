/** The versions of Claude models, as Claude Code writes them ("claude-opus-5-6"). */

const CLAUDE_ID = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-(\d{8}))?(?:\[[\w-]+\])?$/;

export interface ModelVersion {
  family: string;
  major: number;
  minor: number;
}

/** The family and version in a Claude model's id; null for an alias ("opus") or an id written another way. */
export function modelVersion(id: string): ModelVersion | null {
  const m = CLAUDE_ID.exec(id);
  return m ? { family: m[1]!, major: Number(m[2]), minor: Number(m[3] ?? 0) } : null;
}

/** "claude-opus-5-6" → "Opus 5.6"; undefined for an id written another way. */
export function modelLabel(id: string): string | undefined {
  const m = CLAUDE_ID.exec(id);
  if (!m) return undefined;
  return `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
}

/** Negative when a is older than b. */
export function compareVersions(a: ModelVersion, b: ModelVersion): number {
  return a.major - b.major || a.minor - b.minor;
}

/** The same model, whatever the date or the context size written after it. */
export function sameModel(a: string, b: string): boolean {
  const x = modelVersion(a);
  const y = modelVersion(b);
  return x && y ? x.family === y.family && compareVersions(x, y) === 0 : a === b;
}
