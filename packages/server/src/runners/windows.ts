import { closeSync, constants, existsSync, openSync, readdirSync, readFileSync, renameSync, readSync, statSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import path from "node:path";
import { holdsMessage, inputLine, Screen, type InputLine } from "./inputline.ts";
import { limitNotice, MAY_TELL, type LimitNotice } from "./limitnotice.ts";
import { asMessage, isRelay, LINE_KEYS, MENU_END, menuKeys, pasteKeys, pidAlive, readQuestion, redrawTty, sameFolder, screenText, sessionOf, ttyOfProcess, ttySize, type WindowQuestion, type WindowSize } from "./terminal.ts";

/**
 * The Terminal windows chats run in, as the tracker keeps track of them. Each window has files under
 * ~/.aitrack/runs/terminal named after the run that opened it: `.json` (what it is), `.pid` (its
 * process while it runs), and with the relay `.screen` (what it shows), `.in` (keys typed into it),
 * `.relay` (the relay runs), `.window` (its own window in Terminal), `.stuck` (Terminal takes nothing of its output), `.full` (what it
 * shows cannot be kept: the disk is full; `.spare` before that), `.left` (it has ended and
 * still stands) and `.exit`. Kept on disk, so a window is known again after the app restarts.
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
  /** The home folder "~" stands for in it, when it runs as the chats' own user. */
  home?: string;
}

/** A window whose session has ended and that still stands on the screen, as its relay's helper tells. */
export interface LeftWindow {
  run: string;
  key: string;
  agent: string;
  task: string;
  /** Another window with its terminal's name is at work: this one is not closed meanwhile. */
  used: boolean;
}

export interface LiveWindow extends WindowMeta {
  /** Terminal takes nothing of what its chat shows: the window looks frozen, and the chat works on. */
  stuck?: boolean;
  /** What it shows cannot be written down (the disk is full): the chat works on, and the tracker does not see what it does. */
  unkept?: boolean;
  /** Claude Code said that its turn ended, and no other has begun since. Not known of a window found again after a restart. */
  turnOver?: boolean;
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
  /** The question answered last. */
  answeredLast?: string;
  /** How big its screen file was when keys were typed that Claude Code has drawn nothing for: it takes them once it goes on. */
  keysAt?: number;
  /** Arrow keys were typed for a menu whose cursor did not follow: Claude Code may take them later than the next ones. */
  keysOwed?: boolean;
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
  /** The resets of the limits it has gone on past, the last one at the end: an old notice drawn again is not a new limit. */
  limitsPast?: number[];
  /** It was opened to go on with a conversation, and no prompt is in yet: all it shows is from before. */
  onlyBefore?: boolean;
  /** The tracker is ending its session: no message goes into it any more. */
  closing?: boolean;
  /** The tracker asked its session to end, also when it did not at once: it is not opened again by itself. */
  endAsked?: boolean;
  /** When it was seen to have ended, while its relay still finds out whether its window stands. */
  endedAt?: number;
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
  typed?: { text: string; at: number; run?: string };
  /** A text somebody left in its input line, and since when it stands there unchanged. */
  draft?: { text: string; since: number };
  /** Why its input line could not take a message, since when, and how much the window had drawn: it is tried again once that changed. */
  lineTaken?: { why: string; at: number; size: number };
}

const TAIL = 30_000;
/** How long a session that was ended for certain may take to be gone, and its relay after it. */
const KILLED_MS = 6_000;
/** How long the screen must stay still before a menu on it counts as a question. */
export const QUIET_MS = 1_200;
/** How long a menu has to show its cursor, and then to move it to the option picked, before that is confirmed. */
const CURSOR_MS = 4_000;
/** How long the cursor stays on the option before Enter; and when keys typed before may still come and move it on. */
const STAYS_MS = 150;
const STAYS_OWED_MS = 1_500;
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
/** How long an ended session's relay may take to say whether its window still stands (a busy Terminal answers late). */
const STANDS_MS = 50_000;
/** A window just opened counts as open this long before its launcher has written its process id. */
const STARTING_MS = 60_000;

/** How often its input line is looked at while something is awaited there. */
const LOOK_MS = 50;
/** How long the line may take to be in sight, before the window is made to draw itself anew and after. */
const IN_SIGHT_MS = 1_500;
/** How long it is made one row higher for that: the second time longer, a busy computer misses a short change. */
const REDRAW_MS = [150, 600];
/** A text in the line that has not changed for this long is not being typed any more. */
const STILL_MS = 1_500;
/** How long a message waits for somebody who is typing in the window. */
const TYPING_MS = 8_000;
/** How long the line has to show what a key did, and what was pasted or sent (a busy computer takes a while). */
const KEY_MS = 3_000;
const PASTE_MS = 10_000;

/** A window's screen, followed from one look to the next. */
interface Look {
  size: WindowSize;
  /** The input line now: null when it is not in sight. */
  line: () => InputLine | null;
  /** Whether everything on the screen is known, so that line can be relied on. */
  whole: () => boolean;
  /** What Claude Code says there now about its plan's limit. */
  notice: () => LimitNotice;
}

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
  /** The screens followed, by the run that opened the window. */
  private looks = new Map<string, Look>();
  /** When a window whose session ran last ended (Terminal may still be closing it for a moment). */
  goneAt = 0;
  /** How long a menu that takes no keys is given (Claude Code is busy, say with loading a long conversation), before a person is asked. */
  busyMenuMs = 30_000;

  /** Told of every window that is forgotten, whoever ended it: the record of its run ends with it. */
  onGone: (w: LiveWindow) => void = () => undefined;

  /**
   * Whether the session in a window may be ended for certain when it does not end as asked: only when its work is
   * finished and its turn is over. Asked at that very moment.
   */
  mayEnd: (w: LiveWindow) => boolean = () => false;

  constructor(readonly dir: string) {}

  /** The size of a window, and how it is made to draw itself anew (macOS; tests replace them). */
  sizeOf: (w: LiveWindow) => Promise<WindowSize | null> = async (w) => {
    const tty = await this.ttyOf(w);
    return tty ? ttySize(tty) : null;
  };
  redraw: (w: LiveWindow, holdMs: number) => Promise<void> = async (w, holdMs) => {
    const tty = await this.ttyOf(w);
    const size = tty ? await ttySize(tty) : null;
    if (tty && size) await redrawTty(tty, size, holdMs);
  };

  private async ttyOf(w: LiveWindow): Promise<string | null> {
    try {
      return await ttyOfProcess(Number(readFileSync(this.file(w.run, "pid"), "utf8").trim()));
    } catch {
      return null;
    }
  }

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
    const meta: WindowMeta = { run: w.run, key: w.key, agent: w.agent, task: w.task, sessionId: w.sessionId, workdir: w.workdir, dirs: w.dirs, openedAt: w.openedAt, ...(w.asked && { asked: w.asked }), ...(w.home && { home: w.home }) };
    const watch = w.watchUntil !== undefined ? { what: w.watchWhat ?? "what it started", until: w.watchUntil } : undefined;
    try {
      writeFileSync(this.file(w.run, "json"), JSON.stringify({ ...meta, current: w.current, ...(watch && { watch }), ...(w.endAsked && { endAsked: true }) }), { mode: 0o600 });
    } catch {
      // Known in memory until the app quits.
    }
  }

  /** What a window is called from now on. Its relay reads it; a window without one keeps the title it has. */
  setTitle(run: string, title: string): void {
    const file = this.file(run, "title");
    try {
      // At once: the relay never reads half of it.
      writeFileSync(`${file}.new`, title, { mode: 0o600 });
      renameSync(`${file}.new`, file);
    } catch {
      // Only the title: the window works without it.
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
      const m = /^(r-[\w-]+)\.(pid|screen|exit|command|prompt|relay|in|window|stuck|full|spare|title)$/.exec(name);
      if (!m || known.has(m[1]!)) continue;
      const file = path.join(this.dir, name);
      try {
        const old = Date.now() - statSync(file).mtimeMs > 24 * 3600_000;
        // A launcher or prompt that never ran, and the relay files of a window long gone.
        if ((m[2] === "command" || m[2] === "prompt" || m[2] === "relay" || m[2] === "in" || m[2] === "window" || m[2] === "title") && !old) continue;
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
        const meta = JSON.parse(readFileSync(path.join(this.dir, name), "utf8")) as WindowMeta & { current?: string; endAsked?: unknown; watch?: { what?: unknown; until?: unknown } };
        if (typeof meta.key !== "string" || typeof meta.agent !== "string" || typeof meta.task !== "string") throw new Error("not a window");
        if (!this.alive({ run, openedAt: typeof meta.openedAt === "string" ? meta.openedAt : new Date(0).toISOString() })) {
          this.cleanup(run);
          continue;
        }
        const w = this.add({ ...meta, run, dirs: Array.isArray(meta.dirs) ? meta.dirs.filter((d) => typeof d === "string") : [] });
        w.current = typeof meta.current === "string" ? meta.current : run;
        if (meta.endAsked === true) w.endAsked = true;
        if (typeof meta.watch?.until === "number") this.setWatch(w, { what: typeof meta.watch.what === "string" ? meta.watch.what : "what it started", until: meta.watch.until });
        else if (w.current !== run || w.endAsked) this.save(w);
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

  /**
   * Whether the window of a session that ended still stands in Terminal, as its relay found: false once it was
   * closed (by the person, say). "waiting" while the relay asks Terminal; undefined when nobody can tell (another
   * terminal app, or the relay never learned which window is its own).
   */
  stands(w: LiveWindow): boolean | "waiting" | undefined {
    let said: string;
    try {
      said = readFileSync(this.file(w.run, "window"), "utf8").trim();
    } catch {
      return undefined;
    }
    if (said === "open") return true;
    if (said === "closed") return false;
    if (said === "unknown") return undefined;
    // Its session has ended: the next window does not open while Terminal closes this one.
    if (w.endedAt === undefined) w.endedAt = this.goneAt = Date.now();
    return Date.now() - w.endedAt < STANDS_MS ? "waiting" : undefined;
  }

  /** Whether Terminal takes nothing of what the chat shows (its relay tells after some seconds). */
  stuck(w: LiveWindow): boolean {
    return existsSync(this.file(w.run, "stuck"));
  }

  /** Whether what it shows cannot be written down now (its relay tells): its record says nothing of what it does. */
  unkept(w: LiveWindow): boolean {
    return existsSync(this.file(w.run, "full"));
  }

  /** Its record started over after that: nothing read before counts for what it shows now. */
  startOver(w: LiveWindow): void {
    w.tail = "";
    w.offset = 0;
    w.changedAt = Date.now();
    w.keysAt = undefined;
    this.looks.delete(w.run);
  }

  /** Windows whose session has ended and that still stand on the screen; what a helper that is gone told is taken away. */
  left(): LeftWindow[] {
    let names: string[];
    try {
      names = readdirSync(this.dir).filter((n) => /^r-[\w-]+\.left$/.test(n));
    } catch {
      return [];
    }
    const out: LeftWindow[] = [];
    for (const name of names) {
      const file = path.join(this.dir, name);
      try {
        const m = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
        if (typeof m.key !== "string" || typeof m.agent !== "string" || typeof m.task !== "string" || !pidAlive(file, () => String(m.helper))) throw new Error("over");
        out.push({ run: name.slice(0, -5), key: m.key, agent: m.agent, task: m.task, used: m.used === true });
      } catch {
        try {
          unlinkSync(file);
        } catch {
          // Gone already.
        }
      }
    }
    return out;
  }

  /** A chat's window whose session ended a moment ago, while its relay finds out whether it still stands. */
  justEnded(key: string, agent: string): LiveWindow | undefined {
    return this.list().find((w) => w.key === key && w.agent === agent && w.endedAt !== undefined);
  }

  /** A window that no longer runs: forgotten, its files removed. */
  drop(w: LiveWindow): void {
    this.live.delete(w.run);
    this.looks.delete(w.run);
    if (existsSync(this.file(w.run, "pid"))) this.goneAt = Math.max(this.goneAt, w.endedAt ?? Date.now());
    this.cleanup(w.run);
    this.onGone(w);
  }

  cleanup(run: string): void {
    for (const ext of ["json", "pid", "screen", "in", "relay", "exit", "window", "stuck", "full", "spare", "title", "command", "prompt"]) {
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
    if (unread.from === 0 && w.offset > 0) {
      // The file started over: so does what is known of the screen.
      w.tail = "";
      this.looks.delete(w.run);
    }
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
  async limitNews(w: LiveWindow, fresh: string): Promise<LimitNotice & { used?: string }> {
    const text = screenText(fresh);
    const used = [...text.matchAll(/^(?:⚠ ?)?you'?ve used (\d+)% of your ([^·\n]+?) limit\s*·\s*resets ([^·(…\n]+)/gim)].at(-1);
    // A conversation that goes on here is drawn before its first prompt is in: there is no limit of now in that.
    const told = !w.onlyBefore && MAY_TELL.test(text) ? (await this.lookAt(w)).notice() : {};
    return { ...told, ...(used && { used: `${used[1]}% of the ${used[2]!.trim()} limit, resets ${used[3]!.trim()}` }) };
  }

  private readonly lastRead = new WeakMap<LiveWindow, { tail: string; q: WindowQuestion | null }>();

  /** The question on the window's screen now, when it has been still for a moment. */
  question(w: LiveWindow): WindowQuestion | null {
    if (Date.now() - w.changedAt < QUIET_MS) return null;
    return this.asks(w, w.tail);
  }

  /**
   * Whether the question on its screen is still the one already answered there, drawn before the
   * answer: Claude Code has not drawn a menu since.
   */
  stillShowsAnswered(w: LiveWindow, q: WindowQuestion): boolean {
    return w.answeredLast === q.signature && w.sinceAnswer !== undefined && !MENU_END.test(screenText(w.sinceAnswer));
  }

  /** The question its screen shows right now, still or not, with what it drew since the last look. */
  shown(w: LiveWindow): WindowQuestion | null {
    if (this.unkept(w)) return null;
    const unread = this.unread(w);
    const tail = unread ? (unread.from === 0 && w.offset > 0 ? "" : w.tail) + unread.text : w.tail;
    return this.asks(w, tail.slice(-TAIL));
  }

  /** The question in a window's output, read anew only when there is more of it: windows are looked at all the time. */
  private asks(w: LiveWindow, tail: string): WindowQuestion | null {
    const last = this.lastRead.get(w);
    if (last?.tail === tail) return last.q;
    const q = readQuestion(tail);
    this.lastRead.set(w, { tail, q });
    return q;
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
    return w.busy && w.relay === true && !w.unkept && Date.now() - w.changedAt >= 60_000;
  }

  /** Whether Claude Code may be told yes to this question for the chat: it is about a folder the tracker gave it. */
  answersItself(w: LiveWindow, q: WindowQuestion): boolean {
    if (q.kind !== "trust" && q.kind !== "addDir") return false;
    if (!q.folder) return false;
    return [w.workdir, ...w.dirs].some((d) => sameFolder(q.folder!, d, w.home));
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

  /**
   * Writes a message into the window as a paste, then Enter. What the person left in its input line is put
   * aside first (Claude Code brings it back when the message is sent), and Enter is pressed only once the line
   * shows the message and nothing in front of it. Fails with why when that cannot be; the text left there stays.
   */
  async paste(w: LiveWindow, text: string): Promise<void> {
    const { look, line } = await this.freeLine(w);
    const back = await this.putAside(w, look, line);
    const keys = pasteKeys(text);
    const message = asMessage(text);
    try {
      await this.type(w, keys.paste);
      const pasted = await this.lineWhen(look, (l) => l !== null && l.text !== "", PASTE_MS);
      if (!pasted.line?.text) throw new Error("the message did not show up in its input line: look there before you send it again");
      if (!holdsMessage(pasted.line, message)) {
        // Somebody typed there in that moment: what was pasted is taken back.
        await this.type(w, LINE_KEYS.undo);
        throw new Error("something else was typed in its input line at the same moment, so the message was taken back");
      }
      const before = pasted.line.text;
      await this.type(w, keys.enter);
      const sent = await this.lineWhen(look, (l) => l?.text !== before, PASTE_MS);
      if (!sent.ok) throw new Error("the message still stands in its input line: press Enter there to send it");
    } finally {
      if (back) await this.putBack(w, look, back).catch(() => undefined);
    }
  }

  /**
   * Why a message cannot go into the window's input line now, or null when it can. Only looks: a text that
   * stands there and can be put aside is no reason.
   */
  async lineProblem(w: LiveWindow): Promise<string | null> {
    try {
      await this.freeLine(w);
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }

  /** The input line, once it is in sight and nobody types in it. Fails when a message cannot go there. */
  private async freeLine(w: LiveWindow): Promise<{ look: Look; line: InputLine }> {
    if (this.unkept(w)) throw new Error("the disk is full, so the tracker does not see its input line: free some space, or write to it in the window");
    const look = await this.lookAt(w);
    let seen = await this.lineWhen(look, (l) => l !== null, IN_SIGHT_MS);
    // The file with its output starts over when it grows too big: the line may not be in it, or half.
    for (const holdMs of REDRAW_MS) {
      if (seen.ok && look.whole()) break;
      await this.redraw(w, holdMs).catch(() => undefined);
      seen = await this.lineWhen(look, (l) => l !== null && look.whole(), IN_SIGHT_MS);
    }
    // Half known, a text may stand there that was never seen: not relied on.
    let line = look.whole() ? seen.line : null;
    const until = Date.now() + TYPING_MS;
    while (line && (line.text || line.shell)) {
      const text = `${line.shell ? "!" : ""}${line.text}`;
      if (w.draft?.text !== text) w.draft = { text, since: Date.now() };
      if (Date.now() - w.draft.since >= STILL_MS) break;
      if (Date.now() > until) throw new Error("somebody is typing in it right now");
      await sleep(4 * LOOK_MS);
      line = (await this.lineWhen(look, (l) => l !== null, IN_SIGHT_MS)).line;
    }
    if (!line) throw new Error("its input line is not in sight (a list, a search or another view may be open there)");
    if (line.text && line.aside) throw new Error("its input line holds a text that was not sent, and another one is put aside there already (Ctrl+S): send or delete one of them");
    if (!line.text && !line.shell) w.draft = undefined;
    return { look, line };
  }

  /** Empties the input line without losing what stands there. Gives what has to be brought back later. */
  private async putAside(w: LiveWindow, look: Look, line: InputLine): Promise<"aside" | "shell" | null> {
    if (!line.text && !line.shell) return null;
    // "!" alone is no text that can be put aside: it is taken away, and typed again afterwards.
    await this.type(w, line.text ? LINE_KEYS.aside : LINE_KEYS.erase.repeat(line.spaces + 1));
    const empty = await this.lineWhen(look, (l) => l !== null && !l.text && !l.shell, KEY_MS);
    if (!empty.ok) throw new Error("its input line holds a text that was not sent and could not be put aside: send or delete it there");
    return line.text ? "aside" : "shell";
  }

  /**
   * Brings back what was put aside, where Claude Code does not do it by itself (a shell command, a message
   * that was not sent). Only into an empty line: what the person has typed since stays as it is.
   */
  private async putBack(w: LiveWindow, look: Look, what: "aside" | "shell"): Promise<void> {
    const { line } = await this.lineWhen(look, (l) => l !== null && !l.shell && !l.text, 10 * LOOK_MS);
    if (!line || line.text || line.shell) return;
    if (what === "shell") await this.type(w, "!");
    else if (line.aside) await this.type(w, LINE_KEYS.aside);
  }

  /** Follows the window's screen: each look reads on from the one before, also for the next message. */
  private async lookAt(w: LiveWindow): Promise<Look> {
    const size = (await this.sizeOf(w).catch(() => null)) ?? { rows: 50, cols: this.ruleLength(w) };
    const known = this.looks.get(w.run);
    if (known && known.size.rows === size.rows && known.size.cols === size.cols) return known;
    let screen = new Screen(size.rows, size.cols);
    let utf8 = new TextDecoder();
    let at = 0;
    const read = () => {
      const file = this.file(w.run, "screen");
      let fd: number | undefined;
      try {
        const length = statSync(file).size;
        if (length < at) {
          screen = new Screen(size.rows, size.cols);
          utf8 = new TextDecoder();
          at = 0;
        }
        if (length === at) return;
        const buf = Buffer.alloc(length - at);
        fd = openSync(file, "r");
        const got = readSync(fd, buf, 0, buf.length, at);
        at += got;
        screen.feed(utf8.decode(buf.subarray(0, got), { stream: true }));
      } catch {
        // Nothing to read now.
      } finally {
        if (fd !== undefined) closeSync(fd);
      }
    };
    const look: Look = {
      size,
      line: () => {
        read();
        return inputLine(screen);
      },
      whole: () => screen.whole,
      notice: () => {
        read();
        return limitNotice(screen);
      },
    };
    this.looks.set(w.run, look);
    return look;
  }

  /** A window whose size is not known is as wide as the last rule Claude Code drew in it. */
  private ruleLength(w: LiveWindow): number {
    return /[^─](─{20,})[^─]*$/.exec(w.tail)?.[1]?.length ?? 80;
  }

  /** Looks at the line until it is as wanted, twice in a row (a frame may be half drawn), or time is up. */
  private async lineWhen(look: Look, wanted: (line: InputLine | null) => boolean, ms: number): Promise<{ line: InputLine | null; ok: boolean }> {
    const until = Date.now() + ms;
    let before: string | undefined;
    for (;;) {
      const line = look.line();
      const now = JSON.stringify(line);
      if (now === before && wanted(line)) return { line, ok: true };
      if (Date.now() >= until) return { line, ok: false };
      before = now;
      await sleep(LOOK_MS);
    }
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
  screenSize(w: LiveWindow): number {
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
    // Where the cursor is now, not when the question was read. Counted in lines it stops at: not each is an option.
    const cursor = () => {
      const now = this.shown(w);
      return now?.signature === q.signature && now.cursor ? (now.stops?.at ?? now.selected) : undefined;
    };
    const target = q.stops?.options[option] ?? option;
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
    // Enter only once the cursor is on the option: Enter on the first one ("No, exit") would end the
    // session. The keys are typed once: a busy Claude Code takes them later, and a second time would
    // move the cursor on, from the last option back to the first.
    const there = () => cursor() === target;
    const owed = w.keysOwed === true;
    for (let again = false; ; again = true) {
      const move = menuKeys(cursor() ?? q.stops?.at ?? q.selected, target);
      let moved = true;
      if (move) {
        const size = this.screenSize(w);
        w.keysOwed = true;
        await this.type(w, move);
        moved = await holds(there, CURSOR_MS);
        if (moved) await sleep(owed ? STAYS_OWED_MS : STAYS_MS);
        if (this.screenSize(w) === size) w.keysAt = size;
      } else if (owed) await sleep(STAYS_OWED_MS);
      if (there()) break;
      // Those of the try before came after all and moved it on: once more, from where it is now.
      if (!moved || !owed || again || cursor() === undefined) throw failed(`the cursor did not move to "${q.options[option]!}" in its window, so it was not confirmed`);
    }
    // Moving the cursor may draw the line of keys below the menu again: that is not what it shows after the answer.
    this.read(w);
    await this.type(w, "\r");
    w.answered.set(q.signature, (w.answered.get(q.signature) ?? 0) + 1);
    w.answeredLast = q.signature;
    w.sinceAnswer = "";
    w.keysOwed = undefined;
    w.question = undefined;
    w.carded = false;
    // What it shows next is read fresh.
    w.changedAt = Date.now();
  }

  /**
   * Ends the session in the window (the relay passes it on to Claude Code), and waits a little for it.
   * One that is still opening has no process yet: its launcher is taken away, so Terminal starts nothing
   * any more, and where it had begun already the session ends as soon as it is there. One that does not end is
   * ended for certain, when it has nothing to do any more ("mayEnd").
   */
  async close(w: LiveWindow, waitMs = 8000): Promise<boolean> {
    w.closing = true;
    w.endAsked = true;
    // Known after a restart of the app too.
    if (this.live.get(w.run) === w && existsSync(this.file(w.run, "json"))) this.save(w);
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
    if (told && open() && this.mayEnd(w)) await this.endForCertain(w);
    const gone = !open() || (unopened && !told);
    if (gone) this.drop(w);
    else w.closing = undefined;
    return gone;
  }

  /**
   * Ends the session of this one window with a signal no program can ignore. Its relay then ends by itself and closes
   * the window; one that does not is ended too. Nothing else is touched: both are known by this window's own process.
   */
  private async endForCertain(w: LiveWindow): Promise<void> {
    const open = () => this.live.get(w.run) === w && this.alive(w);
    let relay: number;
    try {
      relay = Number(readFileSync(this.file(w.run, "pid"), "utf8").trim());
    } catch {
      return;
    }
    const session = await sessionOf(relay, this.ctl(w.run));
    // It may have been given something to do while that was looked up.
    if (!open() || !this.mayEnd(w)) return;
    if (session !== null) {
      try {
        process.kill(session, "SIGKILL");
      } catch (e) {
        // Another user's: without its session ended, the relay stays too.
        if ((e as NodeJS.ErrnoException).code !== "ESRCH") return;
      }
      if (await holds(() => !open(), KILLED_MS)) return;
    }
    if (!(await isRelay(relay, this.ctl(w.run))) || (await sessionOf(relay, this.ctl(w.run))) !== null) return;
    try {
      process.kill(relay, "SIGKILL");
    } catch {
      // Gone already.
    }
    await holds(() => !open(), KILLED_MS);
  }
}
