"""Runs a program as the chats' own macOS user, or the manager's, as if it had been started here (docs/chats-user.md).

    as-chats [--in <folder>] -- <program> [arguments]
    as-chats --look [--program <name>]... [--folder <folder>]...
    as-chats --end-all

"as-manager" is the same with the socket of the manager's user (--socket).
It has the starter (starter.py) begin the program, hands over its input and output, passes signals on, and ends
with the same code. From a terminal the program gets one of its own: this user's is never given away.
"""
import errno, fcntl, json, os, select, signal, socket, struct, sys, termios, time, tty

SOCKET = "/Library/Application Support/AITracking/ask"
# Nothing else of this user's environment goes along: it may hold keys.
ALONG = {"AITRACK_SERVER", "AITRACK_CHAT_KEY_FILE", "AITRACK_CHAT_TOKEN", "AITRACK_PROJECT", "AITRACK_CHAT", "AITRACK_TASK", "AITRACK_RUN",
         "TERM", "COLORTERM", "TERM_PROGRAM", "NO_COLOR", "FORCE_COLOR", "LANG"}


def fail(why, code=125):
    sys.stderr.write("AI Tracking System: %s\n" % why)
    sys.exit(code)


class Starter:
    def __init__(self, at):
        self.conn, self.held = socket.socket(socket.AF_UNIX), b""
        try:
            self.conn.connect(at)
        except OSError as e:
            fail("this user is not set up on this Mac, or its service does not run (%s)." % e.strerror)

    def ask(self, what, fds=()):
        socket.send_fds(self.conn, [b"1"], list(fds)) if fds else self.conn.sendall(b"1")
        self.say(what)

    def say(self, what):
        data = json.dumps(what).encode()
        self.conn.sendall(struct.pack(">I", len(data)) + data)

    def answer(self):
        """The next answer with what came along, or None when the starter is gone."""
        fds = []
        while True:
            if len(self.held) >= 4:
                size = struct.unpack(">I", self.held[:4])[0]
                if len(self.held) >= 4 + size:
                    body, self.held = self.held[4:4 + size], self.held[4 + size:]
                    return json.loads(body), fds
            data, more, _, _ = socket.recv_fds(self.conn, 65536, 1)
            fds += more
            self.held += data
            if not data:
                return None, fds


def write_all(fd, data):
    while data:
        try:
            data = data[os.write(fd, data):]
        except BlockingIOError:
            select.select([], [fd], [], 1)


def run(starter, argv, cwd):
    env = {k: v for k, v in os.environ.items() if k in ALONG or k.startswith("LC_")}
    # A signal that comes while it begins is passed on once it runs.
    woken, wakes = os.pipe()
    for fd in (woken, wakes):
        os.set_blocking(fd, False)
    signal.set_wakeup_fd(wakes, warn_on_full_buffer=False)
    for s in (signal.SIGHUP, signal.SIGINT, signal.SIGQUIT, signal.SIGTERM, signal.SIGUSR1, signal.SIGUSR2, signal.SIGWINCH):
        signal.signal(s, lambda *_: None)

    terminals = [fd for fd in (0, 1, 2) if os.isatty(fd)]

    def size():
        try:
            return list(struct.unpack("4H", fcntl.ioctl(terminals[0], termios.TIOCGWINSZ, b"\0" * 8))[:2])
        except OSError:
            return [24, 80]

    ask = {"do": "run", "argv": argv, "cwd": cwd, "env": env}
    if terminals:
        starter.ask({**ask, "size": size()})
    else:
        starter.ask(ask, (0, 1, 2))
    said, fds = starter.answer()
    if said is None:
        fail("this user's starter ended.")
    if "error" in said:
        fail(said["error"], said.get("code", 125))
    if not terminals:
        # The program has them; what it leaves running may keep them, this one does not.
        null = os.open(os.devnull, os.O_RDWR)
        os.dup2(null, 0)
        os.dup2(null, 1)

    master = fds[0] if terminals else None
    saved = termios.tcgetattr(0) if 0 in terminals else None
    if saved:
        tty.setraw(0)
    code, pending, sources = None, b"", [0] if terminals else []
    if master is not None:
        os.set_blocking(master, False)
    try:
        while code is None:
            reads = [starter.conn, woken] + sources + ([master] if master is not None else [])
            ready, writable, _ = select.select(reads, [master] if master is not None and pending else [], [])
            if woken in ready:
                for s in os.read(woken, 64):
                    if s == signal.SIGWINCH:
                        if master is not None:
                            fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("4H", *size(), 0, 0))
                    else:
                        starter.say({"signal": s})
            if 0 in ready and sources:
                data = os.read(0, 4096)
                if not data:
                    sources = []
                pending += data or b"\x04"
            if master is not None and master in writable:
                try:
                    pending = pending[os.write(master, pending[:4096]):]
                except BlockingIOError:
                    pass
                except OSError:
                    pending = b""
            if master is not None and master in ready:
                try:
                    data = os.read(master, 65536)
                except BlockingIOError:
                    data = None
                except OSError:
                    data = b""
                if data:
                    write_all(1, data)
                elif data == b"":
                    os.close(master)
                    master = None
            if starter.conn in ready:
                said, _ = starter.answer()
                if said is None:
                    code = 125
                elif "exit" in said:
                    code = said["exit"]
        # The last of what it showed.
        until = time.monotonic() + 2
        while master is not None and time.monotonic() < until and select.select([master], [], [], 0.1)[0]:
            try:
                data = os.read(master, 65536)
            except OSError:
                break
            if not data:
                break
            write_all(1, data)
    except OSError as e:
        if e.errno not in (errno.EPIPE, errno.ECONNRESET, errno.EIO):
            raise
        code = 125 if code is None else code
    finally:
        if saved:
            try:
                termios.tcsetattr(0, termios.TCSANOW, saved)
            except termios.error:
                pass
    sys.exit(code)


def main():
    args, at, cwd, programs, folders, do = sys.argv[1:], SOCKET, os.getcwd(), [], [], None
    while args and args[0] != "--":
        name = args.pop(0)
        if name in ("--look", "--end-all"):
            do = name[2:]
        elif name in ("--in", "--program", "--folder", "--socket") and args:
            value = args.pop(0)
            if name == "--in":
                cwd = value
            elif name == "--program":
                programs.append(value)
            elif name == "--folder":
                folders.append(value)
            else:
                at = value
        else:
            fail("as-chats [--in <folder>] -- <program> [arguments], as-chats --look, or as-chats --end-all", 2)
    if do:
        starter = Starter(at)
        starter.ask({"do": do, "programs": programs, "folders": folders})
        said, _ = starter.answer()
        if said is None or "error" in said:
            fail(said["error"] if said else "this user's starter gave no answer.")
        print(json.dumps(said))
        return
    if len(args) < 2:
        fail("as-chats [--in <folder>] -- <program> [arguments]", 2)
    run(Starter(at), args[1:], cwd)


if __name__ == "__main__":
    main()
