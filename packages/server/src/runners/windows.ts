import { closeSync, constants, existsSync, openSync, readdirSync, readFileSync, readSync, statSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import path from "node:path";
import { menuKeys, pasteKeys, pidAlive, readQuestion, sameFolder, screenText, type WindowQuestion } from "./terminal.ts";

/**
 * The Terminal windows chats run in, as the tracker keeps track of them. Each window has files under
 * ~/.aitrack/runs/terminal named after the run that opened it: `.json` (what it is), `.pid` (its
 * process while it runs), and with the relay `.screen` (what it shows), `.in` (keys typed into it),
 * `.relay` (the relay runs) and `.exit`. Kept on disk, so a window is known again after the app restarts.
 */

export interface WindowMeta {
  /** The run that opened it: its files start with this id. */
  run: string;
  key: string;
  agent: string;
  /** The task it works on now (the last one written into it). */
  task: string;
  /** Claude Code's conversation in it. */
  sessionId?: string;
  workdir: string;
  /** Folders the tracker gave it (its working folder and --add-dir): Claude Code's questions about them are answered. */
  dirs: string[];
  openedAt: string;
}

export interface LiveWindow extends WindowMeta {
  /** The run that shows what it does now (the last message written into it). */
  current: string;
  /** The relay runs, so the tracker can read the window and type in it; undefined until it is known. */
  relay?: boolean;
  /** Claude Code works on a turn (between the prompt and the stop hook). */
  busy: boolean;
  /** When the tracker last opened it or wrote a message into it. */
  sentAt: number;
  /** The question it asks in the window now, if any. */
  question?: WindowQuestion;
  /** The question was put on the task as a problem for the person or the manager. */
  carded?: boolean;
  /** Questions answered for it, by their signature: one that comes back is left to the person. */
  answered: Set<string>;
  /** The end of what it showed, and how far the screen file was read. */
  tail: string;
  offset: number;
  changedAt: number;
  /** Since when its screen has kept changing (Claude Code's spinner while it works). */
  activeSince?: number;
}

const TAIL = 30_000;
/** How long the screen must stay still before a menu on it counts as a question. */
export const QUIET_MS = 1_200;
/** A window whose relay did not start in this time runs without it (no Python 3 on this Mac). */
const RELAY_WAIT_MS = 15_000;
/** How long a window's screen must keep changing before it counts as working. */
const WORKING_MS = 3_000;
/** A window just opened counts as open this long before its launcher has written its process id. */
const STARTING_MS = 60_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class TerminalWindows {
  private live = new Map<string, LiveWindow>();

  constructor(readonly dir: string) {}

  file(run: string, ext: string): string {
    return path.join(this.dir, `${run}.${ext}`);
  }

  /** The prefix of a window's files, given to the relay. */
  ctl(run: string): string {
    return path.join(this.dir, run);
  }

  /** A window just opened. */
  add(meta: WindowMeta): LiveWindow {
    const w: LiveWindow = { ...meta, current: meta.run, busy: false, sentAt: Date.now(), answered: new Set(), tail: "", offset: 0, changedAt: Date.now() };
    this.live.set(meta.run, w);
    this.save(w);
    return w;
  }

  save(w: LiveWindow): void {
    const meta: WindowMeta = { run: w.run, key: w.key, agent: w.agent, task: w.task, sessionId: w.sessionId, workdir: w.workdir, dirs: w.dirs, openedAt: w.openedAt };
    try {
      writeFileSync(this.file(w.run, "json"), JSON.stringify({ ...meta, current: w.current }), { mode: 0o600 });
    } catch {
      // Known in memory until the app quits.
    }
  }

  /** Windows that were open when the app last quit and still run; the files of the others go. */
  restore(): LiveWindow[] {
    let all: string[] = [];
    try {
      all = readdirSync(this.dir);
    } catch {
      return [];
    }
    const names = all.filter((n) => n.endsWith(".json"));
    // Files of windows the tracker no longer knows: their screen, once the session ended, and a
    // launcher or prompt that never ran.
    const known = new Set(names.map((n) => n.slice(0, -5)));
    for (const name of all) {
      const m = /^(r-[\w-]+)\.(pid|screen|exit|command|prompt)$/.exec(name);
      if (!m || known.has(m[1]!)) continue;
      const file = path.join(this.dir, name);
      try {
        const old = Date.now() - statSync(file).mtimeMs > 24 * 3600_000;
        if ((m[2] === "command" || m[2] === "prompt") && !old) continue;
        if (m[2] !== "command" && m[2] !== "prompt" && this.running(m[1]!)) continue;
        unlinkSync(file);
      } catch {
        // Gone already.
      }
    }
    const out: LiveWindow[] = [];
    for (const name of names) {
      const run = name.slice(0, -5);
      try {
        const meta = JSON.parse(readFileSync(path.join(this.dir, name), "utf8")) as WindowMeta & { current?: string };
        if (typeof meta.key !== "string" || typeof meta.agent !== "string" || typeof meta.task !== "string") throw new Error("not a window");
        if (!this.alive({ run, openedAt: typeof meta.openedAt === "string" ? meta.openedAt : new Date(0).toISOString() })) {
          this.cleanup(run);
          continue;
        }
        const w = this.add({ ...meta, run, dirs: Array.isArray(meta.dirs) ? meta.dirs.filter((d) => typeof d === "string") : [] });
        w.current = typeof meta.current === "string" ? meta.current : run;
        w.relay = existsSync(this.file(run, "relay"));
        // The end of what it shows: a question it still asks is seen again.
        try {
          w.offset = Math.max(0, statSync(this.file(run, "screen")).size - TAIL);
        } catch {
          w.offset = 0;
        }
        out.push(w);
      } catch {
        this.cleanup(run);
      }
    }
    return out;
  }

  running(run: string): boolean {
    return pidAlive(this.file(run, "pid"), (f) => readFileSync(f, "utf8"));
  }

  /**
   * Whether a window still runs its session. One just opened counts as open until its launcher has
   * written its process id (Terminal takes a moment), so a second message does not open another.
   */
  alive(w: Pick<WindowMeta, "run" | "openedAt">): boolean {
    if (existsSync(this.file(w.run, "pid"))) return this.running(w.run);
    if (existsSync(this.file(w.run, "exit"))) return false;
    return Date.now() - Date.parse(w.openedAt) < STARTING_MS;
  }

  list(): LiveWindow[] {
    return [...this.live.values()];
  }

  /** Windows of a project that count as runs going on: working, asking, or just sent something. */
  active(key: string): number {
    return this.list().filter((w) => w.key === key && (w.busy || w.question || w.relay === undefined || Date.now() - w.sentAt < 60_000)).length;
  }

  /** The open window of a chat, if any. */
  of(key: string, agent: string): LiveWindow | undefined {
    for (const w of this.live.values()) if (w.key === key && w.agent === agent && this.alive(w)) return w;
    return undefined;
  }

  /** A window that no longer runs: forgotten, its files removed. */
  drop(w: LiveWindow): void {
    this.live.delete(w.run);
    this.cleanup(w.run);
  }

  cleanup(run: string): void {
    for (const ext of ["json", "pid", "screen", "in", "relay", "exit"]) {
      try {
        unlinkSync(this.file(run, ext));
      } catch {
        // Not there.
      }
    }
  }

  /** Whether the relay started (or, after a while, that it did not). */
  checkRelay(w: LiveWindow): void {
    if (w.relay !== undefined) return;
    if (existsSync(this.file(w.run, "relay"))) w.relay = true;
    else if (Date.now() - Date.parse(w.openedAt) > RELAY_WAIT_MS) w.relay = false;
  }

  /** Reads what the window showed since the last look. Returns whether it changed. */
  read(w: LiveWindow): boolean {
    const file = this.file(w.run, "screen");
    let size: number;
    try {
      size = statSync(file).size;
    } catch {
      return false;
    }
    if (size < w.offset) {
      w.offset = 0;
      w.tail = "";
    }
    if (size === w.offset) return false;
    const start = Math.max(w.offset, size - 256 * 1024);
    const buf = Buffer.alloc(size - start);
    let fd: number | undefined;
    try {
      fd = openSync(file, "r");
      readSync(fd, buf, 0, buf.length, start);
    } catch {
      return false;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
    w.offset = size;
    w.tail = (w.tail + buf.toString("utf8")).slice(-TAIL);
    w.changedAt = Date.now();
    return true;
  }

  /** The question on the window's screen now, when it has been still for a moment. */
  question(w: LiveWindow): WindowQuestion | null {
    if (Date.now() - w.changedAt < QUIET_MS) return null;
    return readQuestion(screenText(w.tail));
  }

  /**
   * Whether Claude Code works in the window now: its screen has kept changing for a few seconds and
   * shows its "esc to interrupt" line (its spinner). A question waiting for an answer, or the prompt
   * waiting for a message, is still; typing does not show that line.
   */
  working(w: LiveWindow, changed: boolean): boolean {
    const now = Date.now();
    if (changed) w.activeSince ??= now;
    else if (now - w.changedAt > 1500) w.activeSince = undefined;
    if (!w.activeSince || now - w.activeSince < WORKING_MS) return false;
    return /esc to interrupt/i.test(screenText(w.tail.slice(-3000)));
  }

  /**
   * A window marked busy whose screen has been still for a minute without Claude Code's "esc to
   * interrupt" line is not working (a turn interrupted with Esc sends no stop hook).
   */
  settle(w: LiveWindow): void {
    if (!w.busy || w.relay !== true || Date.now() - w.changedAt < 60_000) return;
    if (!/esc to interrupt/i.test(screenText(w.tail.slice(-4000)))) w.busy = false;
  }

  /** Whether Claude Code may be told yes to this question for the chat: it is about a folder the tracker gave it. */
  answersItself(w: LiveWindow, q: WindowQuestion): boolean {
    if (q.kind !== "trust" && q.kind !== "addDir") return false;
    if (!q.folder) return false;
    return [w.workdir, ...w.dirs].some((d) => sameFolder(q.folder!, d));
  }

  /** Types keys into the window. Fails when its relay is gone. */
  type(w: LiveWindow, keys: string): void {
    const fd = openSync(this.file(w.run, "in"), constants.O_WRONLY | constants.O_NONBLOCK | constants.O_APPEND);
    try {
      const buf = Buffer.from(keys, "utf8");
      let at = 0;
      while (at < buf.length) at += writeSync(fd, buf, at, Math.min(4096, buf.length - at));
    } finally {
      closeSync(fd);
    }
  }

  /** Writes a message into the window as a paste, then Enter. */
  async paste(w: LiveWindow, text: string): Promise<void> {
    const keys = pasteKeys(text);
    this.type(w, keys.paste);
    await sleep(Math.min(1500, 250 + Math.floor(text.length / 40)));
    this.type(w, keys.enter);
  }

  /** Picks an option of the question the window asks. */
  async answer(w: LiveWindow, option: number): Promise<void> {
    const q = w.question;
    if (!q) throw new Error("It asks nothing in its window now.");
    if (option < 0 || option >= q.options.length) throw new Error("No such option.");
    const move = menuKeys(q.selected, option);
    if (move) {
      this.type(w, move);
      await sleep(350);
    }
    this.type(w, "\r");
    w.answered.add(q.signature);
    w.question = undefined;
    w.carded = false;
    // What it shows next is read fresh.
    w.changedAt = Date.now();
  }

  /** Ends the session in the window (the relay passes it on to Claude Code), and waits a little for it. */
  async close(w: LiveWindow, waitMs = 8000): Promise<boolean> {
    let pid = 0;
    try {
      pid = Number(readFileSync(this.file(w.run, "pid"), "utf8").trim());
    } catch {
      pid = 0;
    }
    if (Number.isInteger(pid) && pid > 1) {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // Gone already.
      }
    }
    const until = Date.now() + waitMs;
    while (Date.now() < until && this.alive(w)) await sleep(200);
    const gone = !this.alive(w);
    if (gone) this.drop(w);
    return gone;
  }
}
