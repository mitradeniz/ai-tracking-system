import { closeSync, openSync, readdirSync, readSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { compareVersions, modelLabel, modelVersion, sameModel } from "@aitrack/core";
import { writePrivateAtomic } from "../store.ts";
import type { ModelChoice } from "./providers.ts";

/**
 * Which model a Claude Code chat really runs. The setting "opus" is an alias: Claude Code opens the
 * newest Opus with it, and an open session stays on the model it started with. What runs is read from
 * the conversation's own record (Claude Code writes the model of each answer there), only the model's
 * name and the time of the answer. The versions seen on this computer make the list of versions a
 * chat can stay on, so no list of versions has to be kept up to date by hand.
 */

export interface ModelSeen {
  model: string;
  /** When it answered (ISO). */
  at: string;
}

const DAY = 24 * 3_600_000;
/** Versions not seen for this long are no longer offered. */
const KEEP_MS = 60 * DAY;
/** Versions offered of each family, newest first. */
const PER_FAMILY = 3;

/** Without the context size written after it ("opus[1m]"). */
const plain = (id: string) => id.toLowerCase().replace(/\[[\w-]+\]$/, "");

function claudeProjectsDir(): string {
  return path.join(process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), ".claude"), "projects");
}

const folderName = (workdir: string) => path.resolve(workdir).replace(/[^A-Za-z0-9]/g, "-");

/** The record of a conversation: in its working folder's place, else wherever it was started. */
export function conversationFile(sessionId: string, workdir: string): string | null {
  if (!/^[\w-]{8,80}$/.test(sessionId)) return null;
  const root = claudeProjectsDir();
  const here = path.join(root, folderName(workdir), `${sessionId}.jsonl`);
  if (size(here) !== null) return here;
  try {
    for (const dir of readdirSync(root)) {
      const file = path.join(root, dir, `${sessionId}.jsonl`);
      if (size(file) !== null) return file;
    }
  } catch {
    // No conversations on this computer.
  }
  return null;
}

/** The size of a file; null when it is not there. */
export function size(file: string): number | null {
  try {
    const s = statSync(file);
    return s.isFile() ? s.size : null;
  } catch {
    return null;
  }
}

/**
 * Whether the last turn in a conversation's record is over: the last thing in it is an answer that ended the turn, not
 * a tool used, what a tool gave, or a message nobody answered yet. False when that cannot be told.
 */
export function turnEnded(file: string): boolean {
  const total = size(file);
  if (!total) return false;
  const length = Math.min(total, 2 * 1024 * 1024);
  const buffer = Buffer.alloc(length);
  try {
    const fd = openSync(file, "r");
    try {
      readSync(fd, buffer, 0, length, total - length);
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
  const lines = buffer.toString("utf8").split("\n");
  // A line that is being written: something goes on.
  if (lines.pop() !== "") return false;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      const o = JSON.parse(lines[i]!) as { type?: string; isSidechain?: boolean; message?: { stop_reason?: unknown } };
      if (o.isSidechain || (o.type !== "assistant" && o.type !== "user")) continue;
      return o.type === "assistant" && o.message?.stop_reason === "end_turn";
    } catch {
      return false;
    }
  }
  return false;
}

/** The model of the last answer in a conversation's record; a helper agent's answers do not count. */
export function lastModel(file: string): ModelSeen | null {
  const total = size(file);
  if (!total) return null;
  // The last answer is near the end, unless something long (a file read) came after it.
  for (const window of [256 * 1024, 2 * 1024 * 1024, 12 * 1024 * 1024]) {
    const length = Math.min(total, window);
    const buffer = Buffer.alloc(length);
    try {
      const fd = openSync(file, "r");
      try {
        readSync(fd, buffer, 0, length, total - length);
      } finally {
        closeSync(fd);
      }
    } catch {
      return null;
    }
    const lines = buffer.toString("utf8").split("\n");
    if (length < total) lines.shift();
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i]!;
      if (!line.includes('"assistant"') || !line.includes('"model"')) continue;
      try {
        const o = JSON.parse(line) as { type?: string; isSidechain?: boolean; timestamp?: string; message?: { model?: unknown } };
        const model = o.message?.model;
        if (o.type !== "assistant" || o.isSidechain || typeof model !== "string" || !modelVersion(model)) continue;
        return { model, at: typeof o.timestamp === "string" ? o.timestamp : new Date(0).toISOString() };
      } catch {
        // A line cut short.
      }
    }
    if (length === total) return null;
  }
  return null;
}

/** What this computer's chats ran lately: the versions seen, and what each alias opened last. */
export class ModelsSeen {
  private seen = new Map<string, number>();
  private opened = new Map<string, { model: string; at: number }>();

  constructor(private readonly file: string) {}

  load(): void {
    try {
      const o = JSON.parse(readFileSync(this.file, "utf8")) as { seen?: Record<string, unknown>; opened?: Record<string, { model?: unknown; at?: unknown }> };
      for (const [id, at] of Object.entries(o.seen ?? {})) if (typeof at === "number" && modelVersion(id)) this.seen.set(id, at);
      for (const [alias, v] of Object.entries(o.opened ?? {})) if (typeof v?.model === "string" && typeof v.at === "number") this.opened.set(alias, { model: v.model, at: v.at });
    } catch {
      // Nothing seen yet.
    }
  }

  private save(): void {
    void writePrivateAtomic(this.file, JSON.stringify({ seen: Object.fromEntries(this.seen), opened: Object.fromEntries(this.opened) }, null, 1) + "\n").catch(() => undefined);
  }

  /** A model answered at this time. */
  saw(model: string, at: number): void {
    const id = plain(model);
    if (!modelVersion(id) || !(at > 0)) return;
    const before = this.seen.get(id);
    if (before !== undefined && at - before < DAY / 4) return;
    this.seen.set(id, at);
    this.save();
  }

  /** A session started at this time with an alias ran this model: what the alias opens now. */
  aliasOpened(alias: string | undefined, model: string, at: number): boolean {
    const v = modelVersion(model);
    // Another family: the person switched the model in the session.
    if (!alias || !v || plain(alias) !== v.family || !(at > 0)) return false;
    const before = this.opened.get(v.family);
    if (before && before.at >= at) return false;
    this.opened.set(v.family, { model, at });
    this.save();
    return !before || !sameModel(before.model, model);
  }

  /** What an alias opened last on this computer, and when. */
  opens(alias: string | undefined): { model: string; at: number } | undefined {
    return alias ? this.opened.get(plain(alias)) : undefined;
  }

  /** The aliases with what they open now, then the versions seen here lately, to stay on one. */
  choices(aliases: ModelChoice[]): ModelChoice[] {
    const out: ModelChoice[] = aliases.map((m) => {
      const now = this.opens(m.id)?.model;
      const label = now && modelLabel(now);
      return { ...m, latest: true, ...(label && { now: label }) };
    });
    const versions = [...this.seen]
      .filter(([, at]) => Date.now() - at < KEEP_MS)
      .map(([id]) => ({ id, v: modelVersion(id)! }))
      // Newest first; of the same version, the id without a date.
      .sort((a, b) => compareVersions(b.v, a.v) || a.id.length - b.id.length);
    for (const alias of aliases) {
      const mine: string[] = [];
      for (const x of versions) {
        if (x.v.family !== alias.id || mine.length >= PER_FAMILY || mine.some((id) => sameModel(id, x.id))) continue;
        mine.push(x.id);
        out.push({ ...alias, id: x.id, label: modelLabel(x.id)!, pinned: true });
      }
    }
    return out;
  }

  /**
   * What a chat with this setting opens next, when that is another model than the one that runs: an
   * alias only when it opens a newer version (what it opened last is known from this computer).
   */
  next(setting: string | undefined, running: string): string | undefined {
    if (!setting) return undefined;
    const now = modelVersion(running);
    if (!now) return undefined;
    if (modelVersion(setting)) return sameModel(setting, running) ? undefined : setting;
    const opens = this.opens(setting)?.model;
    if (!opens) return undefined;
    const then = modelVersion(opens)!;
    return then.family !== now.family || compareVersions(then, now) > 0 ? opens : undefined;
  }

  /** The versions in the newest conversations of these working folders (once, when the app starts). */
  scan(workdirs: string[]): void {
    const root = claudeProjectsDir();
    const files: { file: string; at: number }[] = [];
    for (const dir of new Set(workdirs.map(folderName))) {
      try {
        for (const name of readdirSync(path.join(root, dir))) {
          if (!name.endsWith(".jsonl")) continue;
          const file = path.join(root, dir, name);
          files.push({ file, at: statSync(file).mtimeMs });
        }
      } catch {
        // No conversation in that folder.
      }
    }
    files.sort((a, b) => b.at - a.at);
    for (const { file, at } of files.slice(0, 40)) {
      if (Date.now() - at > KEEP_MS) break;
      const last = lastModel(file);
      if (last) this.saw(last.model, Date.parse(last.at) || at);
    }
  }
}
