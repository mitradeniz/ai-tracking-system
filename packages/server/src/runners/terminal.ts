import { execFile, spawn, spawnSync } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { Screen } from "./inputline.ts";

/**
 * Runs that open in a Terminal window (Claude Code, for computer use).
 *
 * The tracker writes a small launcher (a `.command` file, which macOS opens in a terminal app) and
 * opens it with `open -a <app>`. The person sees the session there and can type in it, and macOS
 * asks for the screen and accessibility permissions on the terminal app's behalf. The tracker follows
 * the session through hooks.
 *
 * Between the window and the CLI runs a small relay (Python's pty module, see RELAY): the CLI runs
 * in a pseudo-terminal the relay owns, everything it shows is passed to the window and kept in
 * `<run>.screen`, and what the tracker writes to `<run>.in` is typed into the session. So the tracker
 * reads the questions Claude Code asks in the window (trust this folder, add a directory) and answers
 * them, and writes later messages into the same window instead of opening another. Without Python
 * the launcher starts the CLI directly, and the window is the person's alone, as before.
 */

/** A value quoted for bash: nothing in it is expanded. */
export function shq(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Names of terminal apps: letters, digits, spaces and a few signs, no paths. */
export function terminalAppName(value: string | undefined): string {
  const name = (value ?? "").trim();
  return name && /^[\w .+-]{1,80}$/.test(name) ? name : "Terminal";
}

/**
 * How a message may start and be only words for Claude Code: with a letter, a digit, an emoji, a quote, a
 * bracket or a list's sign. At any other sign it may do something of its own ("!" runs a shell command, "/"
 * one of its commands, ":q" quits), and which signs do changes with its versions.
 */
const STARTS_AS_WORDS = /^[\p{L}\p{N}\p{Extended_Pictographic}"'`“”„‘’«([*•–—-]/u;
/** A letter nobody sees (U+3164, say) is no word to begin with. */
const UNSEEN = /^\p{Default_Ignorable_Code_Point}/u;
/** Words that end the session when they are the whole message. */
const ENDS_SESSION = /^(?:exit|quit)$/i;
/** Put in front of a message that Claude Code would not take for words. */
const LEAD = "Message: ";

/** No control characters but line breaks and tabs: in a terminal they are keys. */
const withoutKeys = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(/(?![\n\t])\p{Cc}/gu, "")
    .trim();
const led = (words: string) => (!words || (STARTS_AS_WORDS.test(words) && !UNSEEN.test(words) && !ENDS_SESSION.test(words)) ? words : LEAD + words);

/** A text as a message that Claude Code reads, and does not take for a command. */
export function asMessage(text: string): string {
  return led(withoutKeys(text));
}

/**
 * The same for a text that was not written at this computer (the phone's, the manager's). Claude Code attaches a
 * file named with "@" anywhere in a message, without asking also one outside the chat's folders: here the name
 * is only quoted, and the chat opens the file with the rights it has.
 */
export function asRemoteMessage(text: string): string {
  return led(withoutKeys(text).replace(/(^|\s)(@\S+)/g, "$1`$2`"));
}

/**
 * A prompt is the first argument of the command line, and a message like any other; one that starts with "-"
 * would be read as an option, so it gets a space in front.
 */
export function promptArgument(prompt: string): string {
  return asArgument(asMessage(prompt));
}

/** A text as one argument of a command line that is not read as an option. */
export const asArgument = (text: string): string => (text.startsWith("-") ? ` ${text}` : text);

/** The longest that each part of a window's title gets: the task's id stays in sight. */
const TITLE_PROJECT = 32;
const TITLE_TASK = 24;
const TITLE_WORDS = 48;

/**
 * What a chat's window is called: "<project> · <task's id> <its title>". One plain line: nothing in it is a
 * key, a sequence for the terminal, or turns the direction of the text.
 */
export function windowTitle(project: string, task: string, title: string): string {
  const part = (text: string, most: number) => {
    const letters = [...text.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim()];
    return letters.length > most ? `${letters.slice(0, most - 1).join("").trimEnd()}…` : letters.join("");
  };
  return `${part(project, TITLE_PROJECT)} · ${part(task, TITLE_TASK)} ${part(title, TITLE_WORDS)}`.trim();
}

export interface TerminalScript {
  /** Folder the session works in. */
  cwd: string;
  /** The CLI's program. */
  binary: string;
  /** Its options (the prompt is not among them). */
  args: string[];
  /** File the prompt is read from; the launcher deletes it once read. */
  promptFile: string;
  /** PATH for the session. */
  path: string;
  /** Variables the session gets (AITRACK_*). */
  env: Record<string, string>;
  /** Window title and first line, e.g. "claude-gui · task T3". */
  title: string;
  /** File the session's process id is written to, so the tracker knows while the window is open. */
  pidFile?: string;
  /**
   * The relay script and the path its files start with (`<ctl>.in`, `<ctl>.screen`): with them the
   * tracker can read the window and type into it. Used when Python 3 is on this Mac.
   */
  relay?: { script: string; ctl: string };
  /** What starts the CLI, for the chats' own user (chats-user.ts). The window and the relay stay the person's. */
  through?: string[];
}

/** The launcher: goes to the folder, reads and deletes the prompt, then starts the CLI in its place. */
export function terminalScript(s: TerminalScript): string {
  const exports = Object.entries(s.env)
    .filter(([name]) => /^[A-Z_][A-Z0-9_]*$/.test(name))
    .map(([name, value]) => `export ${name}=${shq(value)}`);
  const program = [...(s.through ?? []), s.binary].map(shq).join(" ");
  return [
    "#!/bin/bash",
    `# Opened by AI Tracking System (${s.title.replace(/[\r\n]/g, " ")}). It deletes itself; safe to delete.`,
    `cd -- ${shq(s.cwd)} || { echo "The working folder was not found: "${shq(s.cwd)}; exit 1; }`,
    `export PATH=${shq(s.path)}`,
    ...exports,
    // A run started by the tracker in the background carries AITRACK_RUN; this one is followed by hooks.
    "unset AITRACK_RUN",
    `PROMPT="$(cat -- ${shq(s.promptFile)})"`,
    `rm -f -- ${shq(s.promptFile)} "$0"`,
    `printf '\\033]0;%s\\007' ${shq(`AI Tracking System · ${s.title}`)}`,
    `echo ${shq(`AI Tracking System · ${s.title}`)}`,
    `echo ${shq("An interactive Claude Code session: answer it here; the board follows it.")}`,
    `echo ${shq(s.through ? "This chat runs as a macOS user of its own: it cannot use your screen." : "Computer use: the first time in this folder, type /mcp, pick computer-use and choose Enable.")}`,
    ...(s.relay
      ? [`echo ${shq("The tracker answers Claude Code's questions about this chat's own folders and writes its next messages here; you can type here too.")}`]
      : [`echo ${shq("If an earlier window of this chat is still open, close it: one session can use the computer at a time.")}`]),
    `[ -n "$ANTHROPIC_API_KEY" ] && echo ${shq("Note: ANTHROPIC_API_KEY is set. Computer use needs a Pro or Max login through claude.ai, not an API key.")}`,
    "echo",
    // exec keeps this process id: it is the session's while the window is open.
    ...(s.pidFile ? [`(umask 077; echo $$ > ${shq(s.pidFile)})`] : []),
    ...(s.relay ? relayLines(s.relay, program, s.args) : []),
    `exec ${program} "$PROMPT" ${s.args.map(shq).join(" ")}`,
    "",
  ].join("\n");
}

/** Where the launcher looks for Python 3 (see relayLines), in that order. */
const PYTHONS = ["/opt/homebrew/bin/python3", "/usr/local/bin/python3"];
const APPLE_PYTHON = "/usr/bin/python3";

/**
 * The Python 3 a launcher would start the relay with, as it looks for one, or null when there is
 * none: the tracker asks this itself instead of taking a window without its relay for "no Python".
 */
export function relayPython(
  canRun: (file: string) => boolean = (file) => {
    try {
      accessSync(file, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  },
  commandLineTools: () => boolean = () => spawnSync("xcode-select", ["-p"], { stdio: "ignore", timeout: 3000 }).status === 0,
): string | null {
  for (const c of PYTHONS) if (canRun(c)) return c;
  if (canRun(APPLE_PYTHON) && commandLineTools()) return APPLE_PYTHON;
  return null;
}

/**
 * Starts the CLI through the relay when Python 3 is here: Homebrew's, or Apple's when the command
 * line tools are installed (without them /usr/bin/python3 only offers to install them).
 */
function relayLines(relay: { script: string; ctl: string }, program: string, args: string[]): string[] {
  return [
    'PY=""',
    `for c in ${PYTHONS.join(" ")}; do [ -x "$c" ] && PY="$c" && break; done`,
    `if [ -z "$PY" ] && [ -x ${APPLE_PYTHON} ] && xcode-select -p >/dev/null 2>&1; then PY=${APPLE_PYTHON}; fi`,
    `if [ -n "$PY" ] && [ -f ${shq(relay.script)} ] && "$PY" -c 'import pty, select, termios, tty, fcntl' >/dev/null 2>&1; then exec "$PY" ${shq(relay.script)} ${shq(relay.ctl)} -- ${program} "$PROMPT" ${args.map(shq).join(" ")}; fi`,
  ];
}

/**
 * The relay (Python 3, standard library only). It runs the CLI in a pseudo-terminal of its own,
 * passes the window's keys to it and its output to the window, keeps the output in <ctl>.screen,
 * types what the tracker writes to <ctl>.in, and writes <ctl>.relay while it runs and <ctl>.exit
 * when the CLI ends. Closing the window ends the CLI. In Terminal it learns which window is its own while
 * the CLI runs and keeps that in <ctl>.window ("id 123"). Once the CLI has ended it writes there whether that
 * window still stands ("open", "closed", "unknown"), and closes it (only a window of one tab, with nothing
 * running in it any more). In Terminal the window's title is what the tracker writes to <ctl>.title, with the sign
 * of the CLI's own title behind it (see Titles). <ctl>.full is there while <ctl>.screen cannot be written (the
 * disk is full): the window goes on without that record. <ctl>.stuck is there while Terminal takes nothing of what
 * the CLI shows, and <ctl>.left while a window whose session ended could not be closed. When the relay itself fails
 * it ends the session, for certain after some seconds, instead of leaving a window nobody can use.
 */
export const RELAY = String.raw`import json, os, pty, re, select, signal, struct, subprocess, sys, termios, threading, time, tty, fcntl

# How long Terminal may take to answer once.
ANSWER_S = 10
# What the window has not drawn yet waits here, up to this much.
SHOWN_MAX = 262144
# Terminal took nothing for this long: the chat no longer waits for it; and for this long: the tracker is told.
STALL_S = 2
STUCK_S = 10
# So long a chat may take to draw its screen anew.
DRAWN_S = 10
# How often an ended window that could not be closed is looked at again.
LEFT_S = 30
# The record could not be written (a full disk): tried again this often, with this much at once, and told as kept
# once it went well for so long.
AGAIN_S = 2
ROOM = 65536
SURE_S = 10
# So long a session that lost its terminal may take to end by itself, and then to follow each signal.
ALONE_S = 30
ENDS_S = 5

# Every window with its tabs: their terminal, and whether a program runs in them. A window being closed is left out.
WINDOWS = '''on run
  if application "Terminal" is not running then return "none"
  set found to "windows" & linefeed
  tell application "Terminal"
    repeat with w in windows
      try
        set l to ((id of w) as text)
        repeat with b in tabs of w
          set l to l & " " & (tty of b) & "=" & (busy of b)
        end repeat
        set found to found & l & linefeed
      end try
    end repeat
  end tell
  return found
end run'''

CLOSE_WINDOW = '''on run argv
  set i to (item 1 of argv) as integer
  set t to item 2 of argv
  if application "Terminal" is not running then return "none"
  tell application "Terminal"
    repeat with w in windows
      try
        if id of w is i and (count of tabs of w) is 1 and tty of tab 1 of w is t then
          if busy of tab 1 of w then return "busy"
          close w
          return "closed"
        end if
      end try
    end repeat
  end tell
  return "none"
end run'''

def ask(script, *args):
    # What Terminal answers, or None when it did not (busy, or not allowed): asked again then.
    try:
        r = subprocess.run(["osascript", "-e", script] + list(args), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=ANSWER_S)
        return r.stdout.decode("utf-8", "replace").strip() if r.returncode == 0 else None
    except Exception:
        return None

def windows(listing):
    # The answer to WINDOWS as (id, {tty: busy}) of each window.
    for line in listing.splitlines()[1:]:
        wid, *tabs = line.split(" ")
        if wid.isdigit():
            yield wid, dict(t.rsplit("=", 1) for t in tabs if "=" in t)

def own_window(listing, name):
    # macOS gives a terminal's name (ttys006) out again, so an ended window left on the screen may carry
    # this one's. Nothing runs in that one, and this session runs now: the one window with this name
    # that is busy is its own. Not exactly one: not known, and no window is closed.
    own = [wid for wid, tabs in windows(listing) if tabs.get(name) == "true"]
    return own[0] if len(own) == 1 else None

def put(name, text):
    # A small file about the session. On a full disk there is none: the window works without it.
    try:
        with open(name, "w", opener=private) as f:
            f.write(text)
        return True
    except OSError:
        drop(name)
        return False

def drop(name):
    try:
        os.unlink(name)
    except OSError:
        pass

def note(ctl, text):
    put(ctl + ".window", text)

def learn_window(ctl, name, own, over):
    # Learned while the session runs, never looked up by the name once it ended.
    for wait in (0, 1, 2, 5, 10, 30, 60, 120, 300):
        if over.wait(wait):
            return
        wid = own_window(ask(WINDOWS) or "", name)
        if wid:
            own.append(wid)
            note(ctl, "id " + wid)
            return

def standing(wid, name):
    # Whether the session's own window is still on the screen; "unknown" when Terminal does not say.
    for _ in range(4):
        listing = ask(WINDOWS)
        if listing is not None:
            return "open" if any(w == wid and name in tabs for w, tabs in windows(listing)) else "closed"
        time.sleep(1)
    return "unknown"

def leave_window(ctl, wid, name):
    # Terminal keeps a window whose session ended ("[Process completed]"). A process of its own waits until
    # the shell has ended, tells the tracker whether the window still stands (somebody who closes the window
    # ends the session with it), and then closes that window: only this one, of one tab, with nothing in it.
    # One it cannot close is told in <ctl>.left while it stands: what was in it, and whether another window
    # with its terminal's name is at work ("used": this one is left alone meanwhile).
    try:
        with open(ctl + ".json") as f:
            about = json.load(f)
    except (OSError, ValueError):
        about = None
    if os.fork():
        return
    try:
        os.setsid()
        null = os.open(os.devnull, os.O_RDWR)
        for fd in (0, 1, 2):
            os.dup2(null, fd)
        os.closerange(3, 256)
        time.sleep(1)
        state = standing(wid, name)
        if state == "open":
            # A window closing slowly is not taken for one that stays.
            time.sleep(1)
            state = standing(wid, name)
        # Not once the tracker has forgotten the window, with its files.
        if os.path.exists(ctl + ".json"):
            note(ctl, state)
        waits, silent, told = [0, 1, 2, 4, 8, 15], 0, None
        while state != "closed" and silent < 20:
            time.sleep(waits.pop(0) if waits else LEFT_S)
            listing = ask(WINDOWS)
            if listing is None:
                silent += 1
                continue
            silent = 0
            tabs = dict(windows(listing))
            if name not in tabs.pop(wid, {}):
                break
            used = any(t.get(name) == "true" for t in tabs.values())
            if not used and ask(CLOSE_WINDOW, wid, name) == "closed":
                break
            if about and told != used and (used or not waits):
                if put(ctl + ".left.new", json.dumps(dict(about, helper=os.getpid(), used=used))):
                    os.rename(ctl + ".left.new", ctl + ".left")
                    told = used
    finally:
        drop(ctl + ".left")
        os._exit(0)

class Titles:
    # Which project and task a window is on stands first in its title: the tracker writes it to <ctl>.title, anew for
    # each task. The chat's program sets titles too, all the time. Of those only the sign in front is kept, behind
    # ours (Claude Code: at work, or waiting); its words may be about a task long over. Only what goes to the window
    # is changed, never the record. Without the file, and in another app than Terminal, nothing is.
    SET = re.compile(rb"\x1b\][012];([^\x07\x18\x1a\x1b]*)(?:\x07|\x1b\\)")
    # One that has begun and whose end has not been read yet. It waits for the rest, up to a length no title has.
    BEGUN = re.compile(rb"\x1b(?:\](?:[012](?:;[^\x07\x18\x1a\x1b]{0,4096}\x1b?)?)?)?\Z")
    # A sequence or a letter that has begun: nothing may be put in there.
    INSIDE = re.compile(rb"(?:\x1b(?:[ -/]*|\[[0-?]*[ -/]*|[\]PX^_][^\x07\x18\x1a\x1b]*\x1b?)|[\xc0-\xf7]|[\xe0-\xf7][\x80-\xbf]|[\xf0-\xf7][\x80-\xbf]{2})\Z")

    def __init__(self, ctl):
        self.file = ctl + ".title"
        self.on = os.environ.get("TERM_PROGRAM") == "Apple_Terminal" and os.isatty(1)
        self.text, self.sign, self.was, self.next, self.due = "", "", None, 0, False
        self.held = self.tail = b""

    def look(self):
        if not self.on or time.monotonic() < self.next:
            return
        self.next = time.monotonic() + 0.5
        try:
            now = os.stat(self.file)
            now = (now.st_ino, now.st_mtime_ns)
            if now == self.was:
                return
            with open(self.file, "rb") as f:
                text = f.read(2000).decode("utf-8", "replace")
        except OSError:
            return
        self.was = now
        # Whatever is in the file: letters, never a key or a sequence.
        self.text, self.due = "".join(c for c in text if c.isprintable())[:200], True

    def line(self):
        if not self.text:
            return b""
        self.due = False
        return ("\x1b]0;%s\x07" % (self.text + (" · " + self.sign if self.sign else ""))).encode("utf-8", "replace")

    def theirs(self, m):
        first = m.group(1).decode("utf-8", "replace").split(" ")[0]
        self.sign = first if 0 < len(first) <= 2 and first.isprintable() and not any(c.isalnum() for c in first) else ""
        return self.line()

    def through(self, data):
        # What goes to the window of what the chat shows.
        if not self.on:
            return data
        if self.text:
            data = self.held + data
            begun = self.BEGUN.search(data)
            cut = begun.start() if begun else len(data)
            data, self.held = self.SET.sub(self.theirs, data[:cut]), data[cut:]
        self.tail = (self.tail + data)[-8192:]
        return data

    def new(self):
        # A new title of ours, as soon as nothing is in the middle of a sequence.
        return self.line() if self.due and not self.held and not self.INSIDE.search(self.tail) else b""

    def rest(self):
        data, self.held = self.held, b""
        return data

class Record:
    # What the chat shows, kept in <ctl>.screen for the tracker. When it cannot be written (the disk is full) only the
    # record stops: the window goes on. The tracker is told with <ctl>.full, which is the empty <ctl>.spare by another
    # name, as a full disk may have no room for a new file. Once there is room the record starts over, with the
    # screen drawn anew: what was shown meanwhile is not in it.
    def __init__(self, ctl, redraw):
        self.name, self.mark, self.spare, self.redraw = ctl + ".screen", ctl + ".full", ctl + ".spare", redraw
        self.file, self.again, self.since, self.told = None, None, 0, False
        drop(self.mark)
        put(self.spare, "")
        try:
            self.open()
        except OSError:
            self.fail()

    def open(self):
        if self.file is None:
            self.file = open(self.name, "ab", buffering=0, opener=private)

    def put(self, data):
        # A disk that is nearly full may take a part only.
        while data:
            n = self.file.write(data)
            if not n:
                raise OSError("nothing was written")
            data = data[n:]

    def empty(self):
        self.file.truncate(0)
        self.file.seek(0)

    def write(self, data):
        if self.again is not None:
            return
        try:
            if self.file.tell() > 4000000:
                self.empty()
            self.put(data)
        except OSError:
            self.fail()

    def fail(self):
        self.again = time.monotonic() + AGAIN_S

    def look(self):
        now = time.monotonic()
        if self.again is not None and now >= self.again:
            try:
                self.open()
                self.put(b" " * ROOM)
                self.empty()
                self.again, self.since = None, now
                self.redraw()
            except OSError:
                self.fail()
        lost = self.again is not None or (self.told and now - self.since < SURE_S)
        if lost != self.told:
            self.tell(lost)

    def tell(self, lost):
        old, new = (self.spare, self.mark) if lost else (self.mark, self.spare)
        try:
            os.rename(old, new)
            self.told = lost
        except OSError:
            if lost:
                self.told = put(new, "")
            else:
                drop(old)
                self.told = os.path.exists(old)

    def close(self):
        drop(self.mark)
        drop(self.spare)

def ending(pid, hurry):
    # Waits for the session's end, and gives its code. Not for ever: nobody reads its terminal any more. "hurry": it
    # lost the relay, and is told at once; otherwise it gave its terminal back and may take a while.
    steps = [(0 if hurry else ALONE_S, signal.SIGHUP), (ENDS_S, signal.SIGTERM), (ENDS_S, signal.SIGKILL)]
    until = time.monotonic() + steps[0][0]
    while True:
        try:
            done, status = os.waitpid(pid, os.WNOHANG)
        except OSError:
            return 0
        if done:
            return os.WEXITSTATUS(status) if os.WIFEXITED(status) else 128 + os.WTERMSIG(status)
        if steps and time.monotonic() >= until:
            try:
                os.kill(pid, steps.pop(0)[1])
            except OSError:
                pass
            until = time.monotonic() + (steps[0][0] if steps else 0)
        time.sleep(0.05)

class Shown:
    # What the chat shows, on its way to the window. Terminal may stop taking it: the relay does not wait
    # for it then, so messages, keys and the end of the session still go through. All of it is in
    # <ctl>.screen already; what the window missed is made good by having the chat draw itself anew.
    def __init__(self, ctl, redraw, titles):
        self.mark, self.redraw, self.titles = ctl + ".stuck", redraw, titles
        self.wait, self.missed, self.told, self.took = b"", False, False, time.monotonic()
        # Opened anew: "does not wait" would otherwise hold for the shell's terminal too.
        try:
            self.fd = os.open(os.ttyname(1), os.O_WRONLY | os.O_NOCTTY | os.O_NONBLOCK) if os.isatty(1) else None
        except OSError:
            self.fd = None

    def stalled(self, seconds=STALL_S):
        return bool(self.wait) and time.monotonic() - self.took >= seconds

    def room(self):
        # A window that draws slowly holds the chat back, as any terminal does; one that takes nothing does not.
        return len(self.wait) < SHOWN_MAX or self.stalled()

    def add(self, data):
        if self.fd is None:
            try:
                os.write(1, data)
            except OSError:
                pass
            return
        if not self.wait:
            self.took = time.monotonic()
        elif len(self.wait) + len(data) > SHOWN_MAX and self.stalled():
            # Goes on with the newest, from a line or a sequence that is whole, and out of one that was cut.
            starts = [i for i in (data.find(b"\n"), data.find(b"\x1b")) if i >= 0]
            self.wait, self.missed, data = b"\x18\x1b\\\x1b[0m" + self.titles.line(), True, data[min(starts):] if starts else b""
        self.wait += data
        self.draw()

    def draw(self):
        try:
            n = os.write(self.fd, self.wait[:65536])
        except BlockingIOError:
            return
        except OSError:
            # The window is gone.
            self.wait = b""
            return
        self.wait = self.wait[n:]
        self.took = time.monotonic()
        if self.missed and not self.wait:
            self.missed = False
            self.redraw()

    def tell(self):
        stuck = self.stalled(STUCK_S)
        if stuck == self.told:
            return
        self.told = stuck
        if stuck:
            put(self.mark, "")
        else:
            drop(self.mark)

    def finish(self):
        # A moment for the last of it; a terminal that takes nothing is not waited for.
        until = time.monotonic() + 1
        while time.monotonic() < until:
            if self.wait and self.fd is not None:
                self.draw()
            elif not queued():
                break
            time.sleep(0.02)
        self.wait = b""
        self.tell()

def queued():
    # What the terminal itself still holds.
    try:
        return int.from_bytes(fcntl.ioctl(1, termios.TIOCOUTQ, b"\0" * 4), sys.byteorder)
    except OSError:
        return 0

def private(name, flags):
    return os.open(name, flags, 0o600)

def main():
    ctl = sys.argv[1]
    argv = sys.argv[sys.argv.index("--") + 1:]
    fifo = ctl + ".in"
    drop(fifo)
    try:
        os.mkfifo(fifo, 0o600)
    except OSError:
        pass
    pid, master = pty.fork()
    if pid == 0:
        try:
            os.execvp(argv[0], argv)
        except Exception as e:
            sys.stderr.write("Could not start %s: %s\n" % (argv[0], e))
        os._exit(127)
    # Writing to Claude Code never blocks the relay: what it does not take yet waits in "pending", and
    # the relay keeps reading the tracker's pipe and drawing the screen meanwhile.
    fcntl.fcntl(master, fcntl.F_SETFL, fcntl.fcntl(master, fcntl.F_GETFL) | os.O_NONBLOCK)
    tty_in = os.isatty(0)

    def resize(*_, more=0):
        if not tty_in:
            return
        try:
            rows, *rest = struct.unpack("4H", fcntl.ioctl(0, termios.TIOCGWINSZ, b"\0" * 8))
            fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("4H", rows + more, *rest))
        except OSError:
            pass

    back = []

    def redraw():
        # One row higher until the chat shows something: Claude Code then draws its whole screen anew. On a busy
        # computer that takes a while, and a size that is back before it looked is no change to it.
        resize(more=1)
        back[:] = [time.monotonic(), False]

    def hangup(*_):
        try:
            os.kill(pid, signal.SIGHUP)
        except OSError:
            pass

    signal.signal(signal.SIGWINCH, resize)
    signal.signal(signal.SIGTERM, hangup)
    signal.signal(signal.SIGHUP, hangup)
    resize()
    saved = termios.tcgetattr(0) if tty_in else None
    if tty_in:
        tty.setraw(0)
    # The session's own window in Terminal, learned beside the session.
    own, over, learning = [], threading.Event(), None
    own_tty = os.ttyname(0) if tty_in else ""
    if tty_in and os.environ.get("TERM_PROGRAM") == "Apple_Terminal":
        learning = threading.Thread(target=learn_window, args=(ctl, own_tty, own, over), daemon=True)
        learning.start()
    # The tracker's way into the window, and that the relay runs. Without room for them now: tried again until they are there.
    typed, keep, here, later = None, None, False, 0

    def appear():
        nonlocal typed, keep, here, later
        later = time.monotonic() + AGAIN_S
        try:
            if typed is None:
                if not os.path.exists(fifo):
                    os.mkfifo(fifo, 0o600)
                typed = os.open(fifo, os.O_RDONLY | os.O_NONBLOCK)
                keep = os.open(fifo, os.O_WRONLY | os.O_NONBLOCK)
                sources.append(typed)
        except OSError:
            return
        here = put(ctl + ".relay", str(os.getpid()))

    sources = [0] if tty_in else []
    appear()
    screen = Record(ctl, redraw)
    titles = Titles(ctl)
    shown = Shown(ctl, redraw, titles)
    titles.look()
    if titles.text:
        # Terminal puts the folder the window was opened in before each title, which is not the chat's: in this window none.
        shown.add(b"\x1b]7;\x07" + titles.new())
    pending, broken = b"", None
    try:
        while True:
            try:
                takes = ([master] if pending else []) + ([shown.fd] if shown.wait else [])
                ready, writable, _ = select.select(sources + ([master] if shown.room() else []), takes, [], 0.1 if back else 1.0)
            except InterruptedError:
                continue
            if shown.fd in writable and shown.wait:
                shown.draw()
            shown.tell()
            screen.look()
            if not here and time.monotonic() >= later:
                appear()
            titles.look()
            title = titles.new()
            if title:
                shown.add(title)
            if back and time.monotonic() - back[0] >= (0.4 if back[1] else DRAWN_S):
                back.clear()
                resize()
            if master in ready:
                try:
                    data = os.read(master, 65536)
                except BlockingIOError:
                    data = None
                except OSError:
                    data = b""
                if data == b"":
                    break
            else:
                data = None
            if data:
                screen.write(data)
                if back:
                    back[1] = True
                data = titles.through(data)
                if data:
                    shown.add(data)
            if 0 in ready:
                try:
                    data = os.read(0, 4096)
                except BlockingIOError:
                    data = None
                except OSError:
                    data = b""
                if data:
                    pending += data
                elif data is not None:
                    sources.remove(0)
            if typed in ready:
                try:
                    pending += os.read(typed, 65536)
                except BlockingIOError:
                    pass
            if master in writable and pending:
                try:
                    pending = pending[os.write(master, pending[:4096]):]
                except BlockingIOError:
                    pass
                except OSError:
                    pending = b""
    except Exception as e:
        # Nobody passes its keys and its output on any more: the session ends, and the tracker learns why.
        broken = "The window's relay failed (%s: %s), so its session was ended." % (type(e).__name__, e)
    finally:
        try:
            if titles.held:
                shown.add(titles.rest())
            if broken:
                said = ("\r\n\x1b[0m" + broken + "\r\n").encode("utf-8", "replace")
                screen.write(said)
                shown.add(said)
            shown.finish()
        except Exception:
            pass
        if saved is not None:
            try:
                termios.tcsetattr(0, termios.TCSANOW, saved)
            except termios.error:
                pass
        if broken:
            os.close(master)
        code = ending(pid, bool(broken))
        # Its process id is nobody's any more.
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        signal.signal(signal.SIGHUP, signal.SIG_IGN)
        put(ctl + ".exit", str(code))
        for name in (fifo, ctl + ".relay"):
            drop(name)
        screen.close()
        for fd in (typed, keep):
            if fd is not None:
                os.close(fd)
        over.set()
        if learning:
            learning.join(4)
            if own:
                leave_window(ctl, own[0], own_tty)

main()
`;

/**
 * The session a window's relay runs: the process with a terminal and a session of its own among those the relay
 * started. Null when the process is not that relay, or has no such one. ("ctl" is in the relay's command line, so a
 * process id macOS gave out again is not taken for it.)
 */
export async function sessionOf(relay: number, ctl: string, run: typeof runProgram = runProgram): Promise<number | null> {
  if (!(await isRelay(relay, ctl, run))) return null;
  const list = await run("ps", ["-A", "-o", "pid=,ppid=,pgid=,tty="], 5000).catch(() => "");
  for (const line of list.split("\n")) {
    const [pid, parent, group, tty] = line.trim().split(/\s+/);
    if (Number(parent) === relay && pid === group && tty && !/^\?+$|^-$/.test(tty)) return Number(pid);
  }
  return null;
}

/** Whether a process is the relay of the window with these files. */
export async function isRelay(pid: number, ctl: string, run: typeof runProgram = runProgram): Promise<boolean> {
  const command = await run("ps", ["-ww", "-o", "command=", "-p", String(pid)], 5000).catch(() => "");
  return command.includes(` ${ctl} -- `);
}

/** Whether the process written to a pid file is still running. */
export function pidAlive(pidFile: string, read: (f: string) => string): boolean {
  let pid: number;
  try {
    pid = Number(read(pidFile).trim());
  } catch {
    return false;
  }
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Opens a launcher in a terminal app (macOS). Fails with the reason `open` gives. */
export function openInTerminal(app: string, file: string, opener = "open"): Promise<void> {
  return new Promise((resolve, reject) => {
    let err = "";
    let child;
    try {
      child = spawn(opener, ["-a", app, file], { stdio: ["ignore", "ignore", "pipe"] });
    } catch (e) {
      reject(e as Error);
      return;
    }
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (c: string) => (err += c));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(err.trim() || `Could not open ${app} (exit code ${code}).`));
    });
  });
}

// ---- reading the window ------------------------------------------------------------------------

/**
 * What a terminal shows, as plain lines: escape sequences out, cursor moves within a line as a
 * space (Claude Code places words with them), cursor moves between lines as a line break.
 */
export function screenText(raw: string): string {
  return raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[\d*[CG]/g, " ")
    .replace(/\x1b\[\d*[ABEFH]|\x1b\[\d*;\d*[Hf]/g, "\n")
    .replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[()][0-9A-Za-z]|\x1b[=>78DEHMc]/g, "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
    .replace(/\r+\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .join("\n");
}

/** A question Claude Code asks in its window, with the options of its menu. */
export interface WindowQuestion {
  /**
   * trust: "do you trust this folder"; addDir: a folder given with --add-dir; bypass: the full access
   * warning; account: "This session belongs to another account" (a conversation started while signed
   * in to another account: copy it to this one and go on, change login, or exit).
   */
  kind: "trust" | "addDir" | "bypass" | "account" | "permission" | "other";
  /** The question in one line. */
  text: string;
  /** The folder it asks about (trust, addDir), as shown. */
  folder?: string;
  /** permission: the command it asks to run, as shown in its box. */
  command?: string;
  /** What can be picked, without what Claude Code explains under an option, and without its field for an answer of one's own. */
  options: string[];
  /** What Claude Code explains under each option ("" for none), when it does. */
  explained?: string[];
  /** The option the cursor is on (the first while none is drawn). */
  selected: number;
  /** Counted in lines the cursor stops at (that field is one too): where it is, and where each option is. */
  stops?: { at: number; options: number[] };
  /** Its cursor is drawn: until then (half a second, longer while Claude Code is busy) the menu takes no keys. */
  cursor: boolean;
  /** Same question, same text (the cursor aside). */
  signature: string;
}

/** Lines of Claude Code's own screen when it waits at its prompt or works: a menu above them is gone. */
const MAIN_SCREEN = /\/effort\b|shift\+tab to cycle|\? for shortcuts|esc to interrupt|bypass permissions on|auto mode on|accept edits on/i;
export const MENU_END = /enter to (?:confirm|select)|esc to (?:cancel|exit|go back)/i;
const POINTER = /^❯\s*/;

const RULE = /^[─━╌┄┈-]{8,}$/;
/** "2. " in front of an option, and the box of one that can be ticked. */
const NUMBER = /^(\d+)\.\s+(?:\[.\]\s+)?/;
/** Not an option: Enter does nothing there until something was typed. */
const FIELD = /^type something(?: else)?\.?$/i;

/**
 * The screen a window's output is played on. Claude Code draws only what changes and moves the cursor there, so a
 * menu is whole only there. Its size does not matter as long as it is not smaller than the window: Claude Code
 * breaks its lines itself. The output may begin in the middle of what the window shows, with rows below it that
 * the cursor goes down to: it starts with room on both sides.
 */
export function playWindow(raw: string): Screen {
  const width = Math.max(0, ...(raw.match(/─{20,}/g) ?? []).map((l) => l.length));
  const screen = new Screen(300, Math.max(200, width + 1));
  screen.y = 150;
  screen.feed(raw);
  return screen;
}

interface MenuLine {
  /** With its box, without its number and the cursor. */
  label: string;
  /** What stands under it, up to the next one. */
  under: string[];
  /** Where its label begins and its first row ends. */
  from: number;
  end: number;
  pointed: boolean;
  /** Its box can be ticked. */
  box: boolean;
}

/**
 * The lines of a menu, and what stands above them without an empty line between. Numbered options are told from
 * what is written under them by their number and where it stands: a text may begin with a number too. Null when
 * the numbers do not follow each other: nothing is picked in a menu that was not understood.
 */
function menuLines(block: string[]): { lead: string[]; menu: MenuLine[]; numbered: boolean } | null {
  const rows = block.map((row) => {
    const at = row.search(/\S/);
    const pointed = POINTER.test(row.slice(at));
    const from = at + (pointed ? /^❯\s*/.exec(row.slice(at))![0].length : 0);
    return { row, at, from, pointed, text: row.slice(from), number: Number(NUMBER.exec(row.slice(from))?.[1] ?? 0) };
  });
  const line = (r: (typeof rows)[number], mark = 0): MenuLine => ({
    label: r.text.replace(/^\d+\.\s+/, ""),
    under: [],
    from: r.from + mark,
    end: r.row.length,
    pointed: r.pointed,
    box: /^\d+\.\s+\[.\]\s/.test(r.text),
  });
  if (rows.filter((r) => r.number).length < 2) return { lead: [], menu: rows.map((r) => line(r)), numbered: false };
  const column = Math.min(...rows.filter((r) => r.number && !r.pointed).map((r) => r.from));
  const option = (r: (typeof rows)[number]) => r.number > 0 && (r.from === column || (r.pointed && r.at === column));
  const first = rows.findIndex(option);
  const menu: MenuLine[] = [];
  let last = rows[first]!.number - 1;
  for (const r of rows.slice(first)) {
    const above = menu.at(-1);
    if (option(r)) {
      if (r.number !== last + 1) return null;
      last = r.number;
      menu.push(line(r, NUMBER.exec(r.text)![0].length));
    } else if (r.from >= above!.from) above!.under.push(r.row.trim());
    // "Submit", under options that can be ticked. Anything else that stands there is not known, and no option.
    else if (menu.some((m) => m.box)) menu.push(line(r));
  }
  return { lead: rows.slice(0, first).map((r) => r.row.trim()), menu, numbered: true };
}

/**
 * An option's whole text, and what explains it. A long one goes on in the next row, where what explains it stands too: it goes on as
 * long as the next word had no room any more. Where that is not clear the text gets longer, never shorter.
 */
function optionText(m: MenuLine, width: number, all: boolean): { text: string; explained: string } {
  const plain = (rows: string[]) => rows.join(" ").replace(/[\s\ufffd]+/g, " ").trim();
  let end = m.end;
  let n = 0;
  for (; n < m.under.length; n += 1) {
    const row = m.under[n]!;
    if (!all && end + 1 + row.split(" ")[0]!.length <= width - 4) break;
    end = m.from + row.length;
  }
  return { text: plain([m.label, ...m.under.slice(0, n)]), explained: plain(m.under.slice(n)) };
}

/**
 * The question Claude Code is asking in its window right now, if any, from the window's output: the last menu on
 * its screen ("❯ No, exit / Yes, I trust this folder / Enter to confirm"), with nothing of its main screen below.
 */
export function readQuestion(raw: string): WindowQuestion | null {
  // Most windows ask nothing: their output is not played for that.
  if (!MENU_END.test(screenText(raw))) return null;
  const screen = playWindow(raw);
  const rows = Array.from({ length: screen.rows }, (_, y) => screen.row(y));
  const lines = rows.map((l) => l.replace(/\s+/g, " ").trim());
  let end = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (MAIN_SCREEN.test(lines[i]!)) return null;
    if (MENU_END.test(lines[i]!)) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  // The options: the lines right above "Enter to confirm", one of them with the pointer.
  let i = end - 1;
  while (i >= 0 && !lines[i]) i -= 1;
  const block: string[] = [];
  while (i >= 0 && lines[i] && !RULE.test(lines[i]!)) {
    block.unshift(rows[i]!);
    i -= 1;
  }
  // A hint under a long menu ("↑ 2 more lines") is not an option.
  while (block.length && /^[↑↓…]\s*\d+\s+more\b/i.test(block[block.length - 1]!.trim())) block.pop();
  // The question may sit right above numbered options, with no empty line between them
  // ("Do you want to proceed?" / "❯ 1. Yes" / "2. No").
  const read = block.length ? menuLines(block) : null;
  if (!read) return null;
  const { menu } = read;
  // A question of several lines has a bar in front of each.
  const lead = read.lead.map((l) => l.replace(/^│\s*/, "").replace(/\s+/g, " "));
  // The question: the text above the options, back to the line under the menu's top rule.
  const above: string[] = [];
  // Where its first line is, and how wide the window is (the rule goes from side to side).
  let top = i;
  let width = 0;
  for (let j = i; j >= 0 && above.length < 24; j -= 1) {
    if (RULE.test(lines[j]!)) {
      width = lines[j]!.length;
      break;
    }
    if (!lines[j]) continue;
    above.unshift(lines[j]!);
    top = j;
  }
  above.push(...lead);
  const all = above.join("\n");
  const title = above[0] ?? "";
  const permission = /do you want to (?:proceed|make this edit|create|allow)/i.test(all);
  const texts = menu.map((m) => optionText(m, width, permission || !width));
  // Its field for an answer of one's own; while the cursor is on it, also by the keys named below.
  const field = (k: number) => !permission && (FIELD.test(texts[k]!.text.replace(/^\[.\] /, "")) || (menu[k]!.pointed && /ctrl\+g to edit/i.test(lines[end]!)));
  const places = texts.map((_, k) => k).filter((k) => !field(k));
  const options = places.map((k) => texts[k]!.text);
  const explained = places.map((k) => texts[k]!.explained);
  if (options.length < 2 || options.length > 9 || (!read.numbered && options.some((o) => o.length > 120))) return null;
  const at = menu.findIndex((m) => m.pointed);
  if (at < 0 && !options.some((o) => /^(yes|no)\b/i.test(o))) return null;
  let kind: WindowQuestion["kind"] = "other";
  let folder: string | undefined;
  let command: string | undefined;
  if (/belongs to another (?:account|organization)/i.test(all)) kind = "account";
  else if (/bypass permissions mode/i.test(all)) kind = "bypass";
  else if (/adding a new directory/i.test(all)) {
    kind = "addDir";
    if (/^adding a new directory/i.test(title)) folder = folderUnder(lines, top, width);
  } else if (/accessing workspace/i.test(all) && /trust/i.test(all)) {
    kind = "trust";
    if (/^accessing workspace/i.test(title)) folder = folderUnder(lines, top, width);
  } else if (/^trust this (?:folder|repository)\?$/i.test(title) && options.some((o) => /^yes, i trust this/i.test(o))) {
    // Claude Code 2.1.357. In a git repository it asks about the whole repository, also from a folder or a worktree of it.
    kind = "trust";
    folder = folderUnder(lines, top, width);
  } else if (permission) {
    // A permission prompt: the command it asks to run is in the box under "Run shell command".
    kind = "permission";
    command = commandAbove(lines, i);
  }
  // The chat's own questions stand under "Ask": one may do without a "?", and at the end of several it shows the answers.
  const own = kind === "other" && /^Ask\b/.test(title);
  // A menu that asks nothing (a list the person opened with a slash command, say) is not a question.
  if (kind === "other" && !own && !above.some((l) => /\?/.test(l))) return null;
  const whole = lead.join(" ");
  const asked = own ? whole || above.slice(1).join(" · ") || title : /\?/.test(whole) ? whole : [...above].reverse().find((l) => /\?\s*$|\?\s*\(/.test(l)) ?? above.find((l) => /\?/.test(l)) ?? above[0] ?? "Claude Code asks";
  // The account question asks nothing with a "?": its title and who started it and who is signed in now.
  const accountLine = () => {
    const title = above.find((l) => /belongs to another/i.test(l)) ?? "This session belongs to another account";
    const who = above.filter((l) => /^(started as|logged in as|using)\b/i.test(l.trim())).map((l) => l.trim().replace(/\s{2,}/g, " "));
    return [title.trim(), ...who].join(" · ");
  };
  const textLine =
    kind === "bypass"
      ? "Claude Code runs with full access (Bypass Permissions mode): go on?"
      : kind === "account"
        ? accountLine().replace(/\s+/g, " ").slice(0, 240)
        : kind === "permission" && command
          ? `${asked.trim()} — ${command.replace(/\s+/g, " ").slice(0, 200)}`.slice(0, 240)
          : asked.replace(/\s+/g, " ").slice(0, 240);
  return {
    kind,
    text: textLine,
    ...(folder && { folder }),
    ...(command && { command }),
    options,
    ...(explained.some(Boolean) && { explained }),
    selected: Math.max(0, places.indexOf(at)),
    stops: { at: Math.max(0, at), options: places },
    cursor: at >= 0,
    signature: `${kind}|${folder ?? ""}|${textLine}|${options.join("|")}`,
  };
}

/**
 * The folder a question asks about: the lines under its title, up to the next empty one. A long path
 * goes on in the next line, broken at a space or, where a name fills the line, in its middle; some
 * screens mark such lines with "│". Undefined when it is no whole path: the question is the person's then.
 */
function folderUnder(lines: string[], title: number, width: number): string | undefined {
  let at = title + 1;
  while (at < lines.length && !lines[at]) at += 1;
  let folder = "";
  let full = false;
  for (; at < lines.length && lines[at]; at += 1) {
    const barred = lines[at]!.startsWith("│");
    const part = lines[at]!.replace(/^│\s*/, "");
    folder += folder && !full ? ` ${part}` : part;
    full = part.length >= width - (barred ? 4 : 2);
  }
  return /^(?:\/|~\/|~$)/.test(folder) && !folder.includes("…") ? folder : undefined;
}

/**
 * The command in the box of a permission prompt above a line: the lines marked "│" between the
 * dashed rules under "Run shell command" (or "Bash command").
 */
function commandAbove(lines: string[], from: number): string | undefined {
  for (let j = from; j >= 0 && j > from - 120; j -= 1) {
    if (!/^(?:run shell command|bash command)\b/i.test(lines[j]!.trim())) continue;
    const out: string[] = [];
    let rules = 0;
    for (const l of lines.slice(j + 1, from + 1)) {
      if (/^[─━╌┄┈-]{8,}$/.test(l.trim())) {
        rules += 1;
        if (rules === 2) break;
        continue;
      }
      if (rules === 1 && l.trim()) out.push(l.replace(/^\s*│\s?/, ""));
    }
    return out.length ? out.join("\n").slice(0, 4000) : undefined;
  }
  return undefined;
}

/** The keys that move a menu's pointer from one option to another and pick it. */
export function menuKeys(from: number, to: number): string {
  const move = to > from ? "\x1b[B".repeat(to - from) : "\x1b[A".repeat(from - to);
  return move;
}

/**
 * A message typed as a paste (so line breaks do not send it early), then Enter. All text goes into a window
 * through here. The space at its end is not part of what Claude Code reads: without it, Enter after a message
 * that ends in "@/a/path" picks from the list of files Claude Code opens there, and after a "\" it starts a new
 * line; the message would stay in the window and go out with the next one.
 */
export function pasteKeys(text: string): { paste: string; enter: string } {
  return { paste: `\x1b[200~${asMessage(text)} \x1b[201~`, enter: "\r" };
}

/** Keys of Claude Code's input line: puts its text aside (and back, when it is empty), takes back the last change. */
export const LINE_KEYS = { aside: "\x13", undo: "\x1f", erase: "\x7f" };

/** The same folder, as Claude Code shows it and as the tracker knows it. */
export function sameFolder(shown: string, known: string, home = homedir()): boolean {
  const norm = (p: string) => p.replace(/^~(?=\/|$)/, home).replace(/\s+/g, " ").trim().replace(/\/+$/, "");
  const a = norm(shown);
  const b = norm(known);
  return a === b || (a.startsWith("/private/") && a.slice(8) === b) || (b.startsWith("/private/") && b.slice(8) === a);
}

/** Brings the Terminal tab on a tty to the front: its window first, out of the Dock, that tab chosen. */
const SHOW_TERMINAL = `on run argv
  set t to item 1 of argv
  tell application "Terminal"
    repeat with w in windows
      repeat with b in tabs of w
        if tty of b is t and busy of b then
          if miniaturized of w then set miniaturized of w to false
          set selected tab of w to b
          set index of w to 1
          activate
          return "shown"
        end if
      end repeat
    end repeat
  end tell
  return "none"
end run`;

/** The same for iTerm2: its window, tab and session. */
const SHOW_ITERM = `on run argv
  set t to item 1 of argv
  tell application id "com.googlecode.iterm2"
    repeat with w in windows
      repeat with b in tabs of w
        repeat with s in sessions of b
          if tty of s is t then
            select w
            tell b to select
            tell s to select
            activate
            return "shown"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return "none"
end run`;

/** What bringing a window to the front did: its tab is in front, it was not found, or only its app came to the front. */
export type ShownWindow = "shown" | "none" | "activated";

/** Runs a program and gives what it printed; it fails with what it said on stderr. */
export function runProgram(command: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: timeoutMs, encoding: "utf8" }, (error, stdout, stderr) => {
      if (error) reject(new Error((stderr || error.message).trim()));
      else resolve(stdout);
    });
  });
}

/**
 * Brings the window a chat runs in to the front (macOS): the tab on its tty in Terminal or iTerm2,
 * through AppleScript (macOS asks the person once to let the app control that terminal). In another
 * terminal app only the app comes to the front.
 */
export async function showTerminalWindow(app: string, tty: string, run: typeof runProgram = runProgram): Promise<ShownWindow> {
  const name = terminalAppName(app);
  const script = /^terminal$/i.test(name) ? SHOW_TERMINAL : /^iterm/i.test(name) ? SHOW_ITERM : null;
  if (!script || !tty) {
    await run("open", ["-a", name], 10_000);
    return "activated";
  }
  // Long enough for the person to answer macOS's question the first time.
  const out = await run("osascript", ["-e", script, tty], 90_000);
  return out.trim() === "shown" ? "shown" : "none";
}

/** The terminal (tty) a process runs on ("/dev/ttys003"), or null. */
export async function ttyOfProcess(pid: number, run: typeof runProgram = runProgram): Promise<string | null> {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    const name = (await run("ps", ["-o", "tty=", "-p", String(pid)], 5000)).trim();
    return /^ttys?\d+$|^tty[\w.]+$/.test(name) && name !== "??" ? `/dev/${name}` : null;
  } catch {
    return null;
  }
}

export interface WindowSize {
  rows: number;
  cols: number;
}

/** The size of the window on a tty (macOS), or null. */
export async function ttySize(tty: string, run: typeof runProgram = runProgram): Promise<WindowSize | null> {
  try {
    const [rows, cols] = (await run("stty", ["-f", tty, "size"], 5000)).trim().split(" ").map(Number);
    return rows && cols && rows > 1 && cols > 1 ? { rows, cols } : null;
  } catch {
    return null;
  }
}

/**
 * Makes the session on a tty draw its whole screen again, without a key: its window has one row more for a
 * moment, as if somebody had resized it. (Not one less: Claude Code would leave the last row as it was.)
 */
export async function redrawTty(tty: string, size: WindowSize, holdMs: number, run: typeof runProgram = runProgram): Promise<void> {
  const rows = (n: number) => run("stty", ["-f", tty, "rows", String(n)], 5000);
  try {
    await rows(size.rows + 1);
    await new Promise((r) => setTimeout(r, holdMs));
  } finally {
    await rows(size.rows);
  }
}
