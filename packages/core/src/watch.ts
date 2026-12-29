import { waitsForPerson } from "./person.ts";
import type { TaskIssue } from "./schema.ts";

/**
 * What a chat that watches something it started waits for, read from its words ("Watching: PR #42's
 * ci run (until 14:05). …"): CI (and whether it still waits for a runner), a merge, tests or a
 * build, a deploy, a test on a device or simulator, a time, an approval that the person gives on their
 * phone for a secret of their vault, or the person (older reports said "Watching" for that too). Only for
 * showing it: the task's status is the same whatever it watches.
 */
export type WatchKind = "ci_queued" | "ci" | "merge" | "build" | "deploy" | "device" | "time" | "vault" | "person" | "other";

/**
 * It waits for the person's approval on their phone for a secret of their vault. That is no question to answer here: nobody
 * on a computer can approve it, and the chat goes on by itself when it is given. Only the plain way to say so counts, as such a
 * chat is not shown as one that asks the person: work on a vault, or a question about one, is something else.
 */
const VAULT = [
  /\baitrack-kasa\s+(?:api|wait|again)\b/i,
  /^\s*(?:watching:\s*)?(?:the\s+)?vault approval(?=\s*(?:$|[.,;:(–-])|\s+(?:on|for|from)\s)/i,
  /(?<!\p{L})kasa(?:nın)?\s+onay(?:ı|ını)\s+bekl/iu,
];
export const waitsForVault = (text: string | null | undefined): boolean => VAULT.some((re) => re.test(text ?? ""));

/** What the app writes when a chat waits for that, whatever the chat calls it. */
export const VAULT_WATCH = "vault approval on the phone";

const KINDS: Array<[Exclude<WatchKind, "ci_queued" | "time" | "vault" | "person" | "other">, RegExp]> = [
  ["device", /emülatör|emulator|simülatör|simulator|\bios\b|android|iphone|ipad|cihaz|device|telefon/i],
  ["ci", /\bci\b|['`]ci['`]|\bgate\b|\bkapı|\bchecks?\b(?!\.sh)|kontrol|gh run|run watch|\bkoşu|workflow|actions\/runs|lighthouse|pipeline|\b\d{10,12}\b/i],
  ["merge", /birleştirme zinciri|merge[- ]chain|merge gate|birleştir(?:il)?(?:ecek|eceğim|mesi|mesini|me\b)|birleştiriyor|\bmerg(?:e|ing) (?:pr\b|#|\d|loop)/i],
  ["deploy", /deploy|dağıtım|rollout|argo|staging'(?:de|e|deki)\b|preprod'(?:da|a|daki)\b|production'|canlıya|yayına|publish|yayınlan/i],
  ["build", /\bbuild|derle|\btest|vitest|jest|check\.sh|npm run|pnpm|verify|typecheck|\blint|\bimaj|\bimage|\bapk\b|gradle|xcodebuild/i],
];
const TIME = /\d\d:\d\d.{0,4}\s+kadar|zamanlan|saatlik|uygun an|until after|\bat \d\d:\d\d|\bcron\b/i;

/** Still waiting for a runner to take it, not running yet. */
const QUEUED = /kuyruk|sırada|sıra bekl|sırasını bekl|\bqueued\b|in the queue|runner(?:ı)? bekl|boş çalıştırıcı|waiting for a runner|başlamadı|başlamamış|not started yet|önünde \d+ (?:koşu|iş)/i;
const RUNNING = /koşuyor|çalışıyor|sürüyor|\brunning\b|in progress/i;

function kindOf(text: string): WatchKind | null {
  let best: { kind: WatchKind; at: number } | null = null;
  for (const [kind, re] of KINDS) {
    const m = re.exec(text);
    if (m && (!best || m.index < best.at)) best = { kind, at: m.index };
  }
  return best?.kind ?? null;
}

/** Local checks a chat runs itself: tests and builds, even when it calls them a gate. */
const LOCAL = /check\.sh|npm run|pnpm|yarn |vitest|jest/i;

/**
 * What it watches, from the text after "Watching:": what the app saw it start ("… (until 14:05).")
 * or, in its own report, its first sentence (then the next ones, when that names nothing).
 */
export function watchKind(message: string | null | undefined): WatchKind {
  const text = (message ?? "").replace(/^\s*watching:\s*/i, "").replace(/[`*_]/g, "");
  if (!text.trim()) return "other";
  const until = /^([\s\S]*?) \(until \d\d:\d\d\)\./.exec(text);
  const head = (until ? until[1]! : text.split(/(?<=[.!?;])\s|\n/)[0]!).slice(0, 300);
  if (waitsForVault(head)) return "vault";
  if (waitsForPerson(head)) return "person";
  let kind: WatchKind = kindOf(head) ?? (TIME.test(head) ? "time" : null) ?? (until ? null : kindOf(text.slice(0, 300))) ?? "other";
  if (kind === "ci" && LOCAL.test(head)) kind = "build";
  if (kind !== "ci") return kind;
  const start = text.slice(0, 250);
  const queued = QUEUED.exec(start);
  if (!queued) return "ci";
  const running = RUNNING.exec(start);
  return running && running.index < queued.index ? "ci" : "ci_queued";
}

/**
 * A task that watches what it started on another computer, as it would look here: the words of its chat do not come with
 * its events. Not once the time is over: then nobody here knows whether it still does.
 */
export function withWatch<T extends { status: string; elsewhere?: true; lastMessage: string | null }>(s: T, watch: { what: string; until?: string } | undefined, now = Date.now()): T {
  if (!watch || !s.elsewhere || s.status !== "in_progress" || !stillWatches(watch, now)) return s;
  return { ...s, lastMessage: `Watching: ${watch.what}${watch.until ? ` (until ${new Date(watch.until).toTimeString().slice(0, 5)})` : ""}.` };
}
export const stillWatches = (watch: { until?: string }, now = Date.now()): boolean => watch.until === undefined || Date.parse(watch.until) > now;

/**
 * What a task asks while it goes on: an approval or a decision its chat needs now (a green pull
 * request to merge, a choice), reported as an open "needs-you" problem while it watches something
 * it started. Whoever answers writes into its session; the watch goes on.
 */
export function openAsks(issues: readonly TaskIssue[] | null | undefined): Array<{ issue: TaskIssue; index: number }> {
  return (issues ?? []).map((issue, index) => ({ issue, index })).filter(({ issue }) => issue.kind === "needs-you" && !issue.state);
}
