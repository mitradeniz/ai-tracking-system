import { closeSync, constants, existsSync, openSync, readdirSync, readFileSync, readSync, statSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import path from "node:path";
import { MENU_END, menuKeys, pasteKeys, pidAlive, readQuestion, sameFolder, screenText, type WindowQuestion } from "./terminal.ts";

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
  /** The terminal app it opened in. */
  app?: string;
  /** The model it was opened with, as set for the chat (an alias or a version). */
  asked?: string;
}

export interface LiveWindow extends WindowMeta {
  /** Terminal did not start its launcher, and it was opened once more. */
  reopened?: boolean;
  /** The run that shows what it does now (the last message written into it). */
  current: string;
  /** The relay runs, so the tracker can read the window and type in it; undefined until it is known. */
  relay?: boolean;
  /** Claude Code works on a turn (between the prompt and the stop hook). */
  busy: boolean;
  /** The model that answers in it, read from the conversation; when it was last looked up. */
  model?: string;
  modelAt?: number;
  /** How long that conversation's record was then. */
  modelSize?: number;
  /** When the tracker last opened it or wrote a message into it. */
  sentAt: number;
  /** The question it asks in the window now, if any. */
  question?: WindowQuestion;
  /** The question was put on the task as a problem for the person or the manager. */
  carded?: boolean;
  /** Questions answered in it, by their signature, and how many times. */
  answered: Map<string, number>;
  /**
   * What it drew since an option was last picked in it. Until Claude Code draws what comes next
   * (a slow start, a long conversation to load), the screen still shows the question it was asked:
   * only a menu drawn anew is asked again.
   */
  sinceAnswer?: string;
  /** How big its screen file was when keys were typed that Claude Code has drawn nothing for: it takes them once it goes on. */
  keysAt?: number;
  /** The end of what it showed, and how far the screen file was read. */
  tail: string;
  offset: number;
  changedAt: number;
  /** Since when Claude Code's spinner has kept turning, and when it last turned. */
  activeSince?: number;
  spunAt?: number;
  /** When it last showed "Compacting conversation…": that spinner is not a turn going on. */
  compactingAt?: number;
  /**
   * When its spinner put its waiting task back in progress, and what the task waited with: a turn
   * that really goes on sends a hook soon; if none comes and the spinner stops, it waits again.
   */
  wentOn?: { at: number; reason?: string; message?: string };
  /** It hit its plan's limit and Claude Code goes on by itself when it resets. */
  autoContinue?: boolean;
  /** The reset of the limit it hit last, so the same notice drawn again is taken once. */
  limitUntil?: number;
  /** The reset of a limit it has gone on past: the old notice drawn again is not a new limit. */
  limitPast?: number;
  /** The tracker is ending its session: no message goes into it any more. */
  closing?: boolean;
  /** It ended its turn watching something it started (a gate, a monitor): what, and until when. */
  watchWhat?: string;
  watchUntil?: number;
  /** Its task was looked at once for a block an idle note made (older versions took it for a question). */
  idleChecked?: boolean;
  /** It took nothing of the last message written to it: new ones wait until then, and why. */
  refuseUntil?: number;
  refuseWhy?: string;
  /** Until then, the confirmation that follows an option picked in it ("Copy this session to …?") is confirmed. */
  confirmUntil?: number;
  confirmSeenAt?: number;
  /** How much of a limit Claude Code says is used ("94% of the 5-hour limit, resets 3:30am"). */
  usage?: string;
  /** What the tracker last wrote into it (its first prompt, a message), and when: a prompt it did not write is the person's. */
  typed?: { text: string; at: number };
}

const TAIL = 30_000;
/** How long the screen must stay still before a menu on it counts as a question. */
export const QUIET_MS = 1_200;
/** How long a menu has to show its cursor, and then to move it to the option picked, before that is confirmed. */
const CURSOR_MS = 4_000;
/** How long writing into a window may wait for its relay to take what it was given. */
export const TYPE_WAIT_MS = 20_000;
/**
 * A window whose relay did not start this long after its launcher ran (it writes its process id just
 * before) runs without it. A window Terminal has not started yet is still opening, however long it takes.
 */
const RELAY_WAIT_MS = 15_000;
/** How long Claude Code's spinner must keep turning before the window counts as working. */
const WORKING_MS = 3_000;
/** Claude Code's spinner glyphs, and its "esc to interrupt" hint. */
const SPINNER = /[✢✳✶✻✽]|esc to interrupt/;
/**
 * The line Claude Code leaves under a finished turn: "✻ Cooked for 8s · done 2:46 AM". It has a
 * spinner glyph but does not turn: Claude Code draws it again whenever the bottom of its screen
 * changes (the person typing at its prompt, a background command's line), so it is not a turn going
 * on. ("thought for 3s" inside a turning spinner is.)
 */
const TURN_DONE = /[✢✳✶✻✽]\s*(?!thought\b)\p{L}+ for (?:\d+\s*[hms]\s*)+(?:·\s*done\b[^\n]*)?/gu;
/** Claude Code compacting the conversation (on its own while idle, too): its spinner turns, but no turn goes on. */
const COMPACTING = /compacting/i;
/** How long after "Compacting…" was last drawn its spinner is still taken for the compaction. */
const COMPACT_MS = 3_000;
/** A window just opened counts as open this long before its launcher has written its process id. */
const STARTING_MS = 60_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Whether something comes true within a time (looked at several times a second). */
async function holds(check: () => boolean, waitMs: number): Promise<boolean> {
  const until = Date.now() + waitMs;
  while (!check()) {
    if (Date.now() >= until) return false;
    await sleep(80);
  }
  return true;
}

/** Whether what a window drew has Claude Code's spinner turning in it, not only a finished turn's line. */
export function spinning(raw: string): boolean {
  if (!SPINNER.test(raw)) return false;
  return SPINNER.test(screenText(raw).replace(TURN_DONE, " "));
}

export class TerminalWindows {
  private live = new Map<string, LiveWindow>();
  /** When a window whose session ran last ended (Terminal may still be closing it for a moment). */
  goneAt = 0;
  /** How long a menu that takes no keys is given (Claude Code is busy, say with loading a long conversation), before a person is asked. */
  busyMenuMs = 30_000;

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
    const w: LiveWindow = { ...meta, current: meta.run, busy: false, sentAt: Date.now(), answered: new Map(), tail: "", offset: 0, changedAt: Date.now() };
    this.live.set(meta.run, w);
    this.save(w);
    return w;
  }

  save(w: LiveWindow): void {
    const meta: WindowMeta = { run: w.run, key: w.key, agent: w.agent, task: w.task, sessionId: w.sessionId, workdir: w.workdir, dirs: w.dirs, openedAt: w.openedAt, ...(w.asked && { asked: w.asked }) };
    const watch = w.watchUntil !== undefined ? { what: w.watchWhat ?? "what it started", until: w.watchUntil } : undefined;
    try {
      writeFileSync(this.file(w.run, "json"), JSON.stringify({ ...meta, current: w.current, ...(watch && { watch }) }), { mode: 0o600 });
    } catch {
      // Known in memory until the app quits.
    }
  }

  /** What it watches (a gate, a build it started), kept with the window so a restart knows it too. */
  setWatch(w: LiveWindow, watch?: { what: string; until: number }): void {
    w.watchWhat = watch?.what;
    w.watchUntil = watch?.until;
    this.save(w);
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
      const m = /^(r-[\w-]+)\.(pid|screen|exit|command|prompt|relay|in)$/.exec(name);
      if (!m || known.has(m[1]!)) continue;
      const file = path.join(this.dir, name);
      try {
        const old = Date.now() - statSync(file).mtimeMs > 24 * 3600_000;
        // A launcher or prompt that never ran, and the relay files of a window long gone.
        if ((m[2] === "command" || m[2] === "prompt" || m[2] === "relay" || m[2] === "in") && !old) continue;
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
        const meta = JSON.parse(readFileSync(path.join(this.dir, name), "utf8")) as WindowMeta & { current?: string; watch?: { what?: unknown; until?: unknown } };
        if (typeof meta.key !== "string" || typeof meta.agent !== "string" || typeof meta.task !== "string") throw new Error("not a window");
        if (!this.alive({ run, openedAt: typeof meta.openedAt === "string" ? meta.openedAt : new Date(0).toISOString() })) {
          this.cleanup(run);
          continue;
        }
        const w = this.add({ ...meta, run, dirs: Array.isArray(meta.dirs) ? meta.dirs.filter((d) => typeof d === "string") : [] });
        w.current = typeof meta.current === "string" ? meta.current : run;
        if (typeof meta.watch?.until === "number") this.setWatch(w, { what: typeof meta.watch.what === "string" ? meta.watch.what : "what it started", until: meta.watch.until });
        else if (w.current !== run) this.save(w);
        // Known again from its files: one without its relay yet is looked at like a window just opened.
        if (existsSync(this.file(run, "relay"))) w.relay = true;
        else this.checkRelay(w);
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

  /** Windows of a project that count as runs going on: working, asking, watching, or just sent something. */
  active(key: string): number {
    const now = Date.now();
    return this.list().filter((w) => w.key === key && (w.busy || w.question || w.relay === undefined || now - w.sentAt < 60_000 || (w.watchUntil ?? 0) > now)).length;
  }

  /** The open window of a chat, if any. */
  of(key: string, agent: string): LiveWindow | undefined {
    for (const w of this.live.values()) if (w.key === key && w.agent === agent && this.alive(w)) return w;
    return undefined;
  }

  /** Its launcher never ran: Terminal did not start it (the launcher deletes itself when it runs). */
  neverStarted(w: Pick<WindowMeta, "run">): boolean {
    return !existsSync(this.file(w.run, "pid")) && existsSync(this.file(w.run, "command"));
  }

  /** How a window that no longer runs ended: Claude Code's exit code, and the last lines it showed. */
  ending(w: LiveWindow): { code?: number; last: string[] } {
    let code: number | undefined;
    try {
      const n = Number(readFileSync(this.file(w.run, "exit"), "utf8").trim());
      if (Number.isInteger(n)) code = n;
    } catch {
      code = undefined;
    }
    let tail = w.tail;
    try {
      const file = this.file(w.run, "screen");
      const size = statSync(file).size;
      const from = Math.max(0, size - 6000);
      const buf = Buffer.alloc(size - from);
      const fd = openSync(file, "r");
      try {
        readSync(fd, buf, 0, buf.length, from);
      } finally {
        closeSync(fd);
      }
      tail = buf.toString("utf8");
    } catch {
      // Only what was read before.
    }
    const last = screenText(tail)
      .split("\n")
      .filter((l) => l.trim() && !/^[─━╌┄┈-]{8,}$/.test(l))
      .slice(-6);
    return { ...(code !== undefined && { code }), last };
  }

  /** A window that no longer runs: forgotten, its files removed. */
  drop(w: LiveWindow): void {
    this.live.delete(w.run);
    if (existsSync(this.file(w.run, "pid"))) this.goneAt = Date.now();
    this.cleanup(w.run);
  }

  cleanup(run: string): void {
    for (const ext of ["json", "pid", "screen", "in", "relay", "exit", "command", "prompt"]) {
      try {
        unlinkSync(this.file(run, ext));
      } catch {
        // Not there.
      }
    }
  }

  /**
   * Whether the relay started, or that it did not start a while after the launcher ran. Until the
   * launcher runs the window is still opening: Terminal may take its time, or not start it at all
   * (then it is opened once more), and neither says anything about Python. A relay that starts late
   * is taken then.
   */
  checkRelay(w: LiveWindow): void {
    if (w.relay === true) return;
    if (existsSync(this.file(w.run, "relay"))) {
      w.relay = true;
      return;
    }
    if (w.relay === false) return;
    let ran: number;
    try {
      ran = statSync(this.file(w.run, "pid")).mtimeMs;
    } catch {
      return;
    }
    if (Date.now() - ran > RELAY_WAIT_MS) w.relay = false;
  }

  /** Reads what the window showed since the last look. Returns the new text, or null when nothing changed. */
  read(w: LiveWindow): string | null {
    const unread = this.unread(w);
    if (!unread) return null;
    if (unread.from === 0 && w.offset > 0) w.tail = "";
    w.offset = unread.size;
    const text = unread.text;
    w.tail = (w.tail + text).slice(-TAIL);
    if (w.sinceAnswer !== undefined) w.sinceAnswer = (w.sinceAnswer + text).slice(-TAIL);
    w.changedAt = Date.now();
    return text;
  }

  /**
   * What Claude Code says about its plan's limits in new output: the limit it hit (and whether it will
   * go on by itself when it resets), or how much of a limit is used.
   */
  limitNews(text: string): { hit?: string; autoContinue?: boolean; used?: string } {
    const lines = screenText(text).split("\n").filter(Boolean);
    const out: { hit?: string; autoContinue?: boolean; used?: string } = {};
    for (const line of lines) {
      if (/you'?ve hit your [^·]*limit|usage limit reached/i.test(line) && (!out.hit || /resets/i.test(line))) out.hit = line.replace(/^[⎿⚠⏺\s]+/, "");
      if (/continu(?:e|ing) automatically/i.test(line)) out.autoContinue = true;
      const used = /you'?ve used (\d+)% of your ([^·]+?) limit\s*·\s*resets ([^·(…]+)/i.exec(line);
      if (used) out.used = `${used[1]}% of the ${used[2]!.trim()} limit, resets ${used[3]!.trim()}`;
    }
    return out;
  }

  /** The question on the window's screen now, when it has been still for a moment. */
  question(w: LiveWindow): WindowQuestion | null {
    if (Date.now() - w.changedAt < QUIET_MS) return null;
    return readQuestion(screenText(w.tail));
  }

  /**
   * Whether the question on its screen is still the one already answered there, drawn before the
   * answer: Claude Code has not drawn a menu since (moving the cursor redraws only the options).
   */
  stillShowsAnswered(w: LiveWindow, q: WindowQuestion): boolean {
    return w.answered.has(q.signature) && w.sinceAnswer !== undefined && !MENU_END.test(screenText(w.sinceAnswer));
  }

  /** The question its screen shows right now, still or not, with what it drew since the last look. */
  shown(w: LiveWindow): WindowQuestion | null {
    const unread = this.unread(w);
    const tail = unread ? (unread.from === 0 && w.offset > 0 ? "" : w.tail) + unread.text : w.tail;
    return readQuestion(screenText(tail.slice(-TAIL)));
  }

  /** What its screen file holds past what was read (the file starts over when it grows too big). */
  private unread(w: LiveWindow): { text: string; from: number; size: number } | null {
    const file = this.file(w.run, "screen");
    let size: number;
    try {
      size = statSync(file).size;
    } catch {
      return null;
    }
    const from = size < w.offset ? 0 : w.offset;
    if (size === from) return null;
    const start = Math.max(from, size - 256 * 1024);
    const buf = Buffer.alloc(size - start);
    let fd: number | undefined;
    try {
      fd = openSync(file, "r");
      readSync(fd, buf, 0, buf.length, start);
    } catch {
      return null;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
    return { text: buf.toString("utf8"), from, size };
  }

  /**
   * Whether Claude Code works in the window now: its spinner (✢ ✳ ✶ ✻ ✽ and a word, redrawn several
   * times a second) has kept turning for a few seconds. A question waiting for an answer, the prompt
   * waiting for a message, a limit notice or typing do not turn it, and neither does compacting the
   * conversation (Claude Code does that on its own while it waits).
   */
  working(w: LiveWindow, fresh: string | null): boolean {
    const now = Date.now();
    if (fresh !== null && COMPACTING.test(fresh)) w.compactingAt = now;
    if (now - (w.compactingAt ?? 0) < COMPACT_MS) {
      w.activeSince = undefined;
      return false;
    }
    if (fresh !== null && spinning(fresh)) {
      w.activeSince ??= now;
      w.spunAt = now;
    } else if (now - (w.spunAt ?? 0) > 1500) w.activeSince = undefined;
    return w.activeSince !== undefined && now - w.activeSince >= WORKING_MS;
  }

  /**
   * Whether a window marked busy is not working after all: its screen has been still for a minute, and
   * its spinner would have moved (a turn interrupted with Esc sends no stop hook).
   */
  settled(w: LiveWindow): boolean {
    return w.busy && w.relay === true && Date.now() - w.changedAt >= 60_000;
  }

  /** Whether Claude Code may be told yes to this question for the chat: it is about a folder the tracker gave it. */
  answersItself(w: LiveWindow, q: WindowQuestion): boolean {
    if (q.kind !== "trust" && q.kind !== "addDir") return false;
    if (!q.folder) return false;
    return [w.workdir, ...w.dirs].some((d) => sameFolder(q.folder!, d));
  }

  /**
   * Types keys into the window. A pipe holds only a few kilobytes: a long message (a task's prompt)
   * fills it faster than the relay passes it on, so the rest is written as it drains, a while at
   * most. Fails when its relay is gone or takes nothing for that long.
   */
  async type(w: LiveWindow, keys: string, waitMs = TYPE_WAIT_MS): Promise<void> {
    const fd = openSync(this.file(w.run, "in"), constants.O_WRONLY | constants.O_NONBLOCK | constants.O_APPEND);
    try {
      const buf = Buffer.from(keys, "utf8");
      let at = 0;
      let stuckSince = Date.now();
      while (at < buf.length) {
        try {
          at += writeSync(fd, buf, at, Math.min(4096, buf.length - at));
          stuckSince = Date.now();
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "EAGAIN") throw e;
          if (Date.now() - stuckSince > waitMs) {
            throw new Error(`its window took nothing for ${Math.round(waitMs / 1000)} s (${at} of ${buf.length} bytes written)`);
          }
          await sleep(25);
        }
      }
    } finally {
      closeSync(fd);
    }
  }

  /** Writes a message into the window as a paste, then Enter. */
  async paste(w: LiveWindow, text: string): Promise<void> {
    const keys = pasteKeys(text);
    await this.type(w, keys.paste);
    await sleep(Math.min(1500, 250 + Math.floor(text.length / 40)));
    await this.type(w, keys.enter);
  }

  /** Whether its menu takes no keys now: its cursor is not drawn yet, or keys typed before still wait for a busy Claude Code. */
  private deaf(w: LiveWindow, q: WindowQuestion): boolean {
    return !q.cursor || (w.keysAt !== undefined && w.keysAt === this.screenSize(w));
  }

  /** Whether to look again a little later before answering: its menu takes no keys now, for not too long yet. */
  notYet(w: LiveWindow, q: WindowQuestion): boolean {
    return this.deaf(w, q) && Date.now() - w.changedAt < this.busyMenuMs;
  }

  /** How much its screen file holds. */
  private screenSize(w: LiveWindow): number {
    try {
      return statSync(this.file(w.run, "screen")).size;
    } catch {
      return 0;
    }
  }

  /** Picks an option of the question the window asks. */
  async answer(w: LiveWindow, option: number): Promise<void> {
    const q = w.question;
    if (!q) throw new Error("It asks nothing in its window now.");
    if (option < 0 || option >= q.options.length) throw new Error("No such option.");
    // Where the cursor is now, not when the question was read.
    const cursor = () => {
      const now = this.shown(w);
      return now?.signature === q.signature && now.cursor ? now.selected : undefined;
    };
    const failed = (why: string) => {
      // Counted as a try: the same question is tried once more at most, then left to a person.
      w.answered.set(q.signature, (w.answered.get(q.signature) ?? 0) + 1);
      return new Error(why);
    };
    // Keys typed before the menu has drawn its cursor are lost.
    if (!(await holds(() => cursor() !== undefined, CURSOR_MS))) throw failed("its menu shows no cursor yet, so it takes no keys");
    // Those typed before still wait: more of them would move the cursor too far.
    if (w.keysAt !== undefined && w.keysAt === this.screenSize(w)) throw failed("Claude Code is busy and takes no keys now");
    w.keysAt = undefined;
    const move = menuKeys(cursor() ?? q.selected, option);
    if (move) {
      // Enter only once the cursor is on the option: Enter on the first one ("No, exit") would end the
      // session. The keys are typed once: a busy Claude Code takes them later, and a second time would
      // move the cursor on, from the last option back to the first.
      const size = this.screenSize(w);
      await this.type(w, move);
      const there = () => cursor() === option;
      const moved = await holds(there, CURSOR_MS);
      if (moved) await sleep(150);
      if (this.screenSize(w) === size) w.keysAt = size;
      if (!moved || !there()) throw failed(`the cursor did not move to "${q.options[option]!}" in its window, so it was not confirmed`);
    }
    await this.type(w, "\r");
    w.answered.set(q.signature, (w.answered.get(q.signature) ?? 0) + 1);
    w.sinceAnswer = "";
    w.question = undefined;
    w.carded = false;
    // What it shows next is read fresh.
    w.changedAt = Date.now();
  }

  /**
   * Ends the session in the window (the relay passes it on to Claude Code), and waits a little for it.
   * One that is still opening has no process yet: its launcher is taken away, so Terminal starts nothing
   * any more, and where it had begun already the session ends as soon as it is there.
   */
  async close(w: LiveWindow, waitMs = 8000): Promise<boolean> {
    w.closing = true;
    let told = false;
    const tell = () => {
      if (told) return;
      let pid = 0;
      try {
        pid = Number(readFileSync(this.file(w.run, "pid"), "utf8").trim());
      } catch {
        return;
      }
      // Written half: read again.
      if (!Number.isInteger(pid) || pid <= 1) return;
      told = true;
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // Gone already.
      }
    };
    const unopened = this.neverStarted(w);
    if (unopened) {
      try {
        unlinkSync(this.file(w.run, "command"));
      } catch {
        // It started just now.
      }
    }
    tell();
    // The watch over the windows may see it end first and forget it, with its files: without its process
    // id it would then look like a window that is still opening.
    const open = () => this.live.get(w.run) === w && this.alive(w);
    const until = Date.now() + waitMs;
    while (Date.now() < until && open()) {
      await sleep(200);
      tell();
    }
    const gone = !open() || (unopened && !told);
    if (gone) this.drop(w);
    else w.closing = undefined;
    return gone;
  }
}
