"""Starts programs as the chats' own macOS user, or as the manager's: a service for each (docs/chats-user.md).

launchd runs this as that user, never as root, and makes its socket: only the person's user can open it. Whoever
is at the other end is asked for again here. For each caller a process of its own starts one program, passes
signals on to it, and tells how it ended. It gives nobody more than that user has already.
Python 3.9 and its standard library only. The other side is as-chats.py.
"""
import ctypes, errno, fcntl, json, os, pwd, select, signal, socket, struct, sys, termios, time

MOST = 16 * 1024 * 1024
# So long a chat may take to end after it was asked to, once nobody is there to ask again.
GRACE_S = 2
PASSED = (signal.SIGHUP, signal.SIGINT, signal.SIGQUIT, signal.SIGTERM, signal.SIGKILL, signal.SIGUSR1, signal.SIGUSR2)
ENDS = (signal.SIGHUP, signal.SIGINT, signal.SIGQUIT, signal.SIGTERM, signal.SIGKILL)


def caller(conn):
    """The user at the other end, as the system says."""
    if sys.platform == "darwin":
        # struct xucred: version, uid, ...
        version, uid = struct.unpack_from("Ii", conn.getsockopt(0, 1, 76))
        return uid if version == 0 else None
    return struct.unpack("3i", conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))[1]


def tell(conn, what, fds=()):
    data = json.dumps(what).encode()
    data = struct.pack(">I", len(data)) + data
    if fds:
        sent = socket.send_fds(conn, [data], list(fds))
        data = data[sent:]
    conn.sendall(data)


class Frames:
    """What the caller says, piece by piece."""

    def __init__(self, conn):
        self.conn, self.held = conn, b""

    def read(self):
        """One more piece; False when the caller is gone."""
        data = self.conn.recv(65536)
        self.held += data
        return bool(data)

    def next(self):
        if len(self.held) < 4:
            return None
        size = struct.unpack(">I", self.held[:4])[0]
        if size > MOST:
            raise ValueError("too long")
        if len(self.held) < 4 + size:
            return None
        body, self.held = self.held[4:4 + size], self.held[4 + size:]
        return json.loads(body)


def environment(given):
    me = pwd.getpwuid(os.getuid())
    home = me.pw_dir
    temp = None
    if sys.platform == "darwin":
        try:
            temp = os.confstr(65537)  # _CS_DARWIN_USER_TEMP_DIR
        except (OSError, ValueError):
            pass
    env = {
        "HOME": home,
        "USER": me.pw_name,
        "LOGNAME": me.pw_name,
        "SHELL": me.pw_shell or "/bin/sh",
        "TMPDIR": temp or "/tmp",
        "PATH": ":".join([os.path.join(home, d) for d in (".local/bin", ".npm-global/bin", ".bun/bin", ".volta/bin")]
                         + ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]),
    }
    if temp:
        # Claude Code would take /tmp, where another user could have made its folder first.
        env["CLAUDE_CODE_TMPDIR"] = temp
    # What decides who this is stays as it is, whatever is asked for.
    env.update({k: v for k, v in given.items() if k not in env})
    return env


def which(name, path):
    for at in ([name] if "/" in name else [os.path.join(d, name) for d in path.split(":")]):
        if os.path.isabs(at) and os.path.isfile(at) and os.access(at, os.X_OK):
            return at
    return None


def begin(argv, cwd, env, fds, size):
    """Starts the program in a session of its own. Gives its process id, and its terminal when it has one."""
    master = slave = None
    if size:
        master, slave = os.openpty()
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("4H", *size, 0, 0))
        fds = [slave] * 3
    said, says = os.pipe()
    pid = os.fork()
    if pid == 0:
        try:
            os.setsid()
            # Moved out of the way of 0, 1 and 2 first: they may have come as one of these.
            high = [fcntl.fcntl(fd, fcntl.F_DUPFD, 10) for fd in fds]
            says = fcntl.fcntl(says, fcntl.F_DUPFD_CLOEXEC, 20)
            for to, fd in enumerate(high):
                os.dup2(fd, to)
            os.closerange(3, says)
            os.closerange(says + 1, 256)
            if size:
                fcntl.ioctl(0, termios.TIOCSCTTY, 0)
            for s in range(1, signal.NSIG):
                if s not in (signal.SIGKILL, signal.SIGSTOP):
                    try:
                        signal.signal(s, signal.SIG_DFL)
                    except (OSError, ValueError):
                        pass
            os.umask(0o077)
            os.chdir(cwd)
            os.execve(argv[0], argv, env)
        except OSError as e:
            os.write(says, os.strerror(e.errno).encode())
        finally:
            os._exit(127)
    os.close(says)
    if slave is not None:
        os.close(slave)
    why = b""
    while True:
        more = os.read(said, 1024)
        if not more:
            break
        why += more
    os.close(said)
    if why:
        os.waitpid(pid, 0)
        raise OSError(why.decode())
    return pid, master


def group(pid, sig):
    """Signals the program's whole group; False when nothing of it is left."""
    try:
        os.killpg(pid, sig)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        # macOS says so of a group in which only ended programs are left.
        return False


def run(conn, frames, ask, fds):
    argv, cwd, size = ask["argv"], ask["cwd"], ask.get("size")
    env = environment({str(k): str(v) for k, v in ask.get("env", {}).items()})
    program = which(argv[0], env["PATH"])
    if not program:
        return tell(conn, {"error": "%s was not found for the user %s" % (argv[0], env["USER"]), "code": 127})
    try:
        pid, master = begin([program] + argv[1:], cwd, env, fds, size)
    except OSError as e:
        return tell(conn, {"error": "%s could not be started in %s: %s" % (program, cwd, e), "code": 126})
    for fd in fds:
        os.close(fd)
    there = True
    try:
        tell(conn, {"started": pid}, [master] if size else [])
    except OSError:
        there = False
    if size:
        # The caller's alone from now on: when it is gone, so is the terminal.
        os.close(master)
    asked = None if there else time.monotonic()
    if not there:
        group(pid, signal.SIGTERM)
    status = None
    while status is None:
        ready = select.select([conn] if there else [], [], [], 0.05)[0]
        if ready:
            try:
                there = frames.read()
                while True:
                    said = frames.next()
                    if said is None:
                        break
                    if said.get("signal") in PASSED:
                        group(pid, said["signal"])
                        if said["signal"] in ENDS:
                            asked = asked or time.monotonic()
            except (OSError, ValueError):
                there = False
            if not there:
                # Nobody is there to stop it any more.
                group(pid, signal.SIGTERM)
                asked = time.monotonic()
        if not there and time.monotonic() - asked > GRACE_S:
            group(pid, signal.SIGKILL)
        done, how = os.waitpid(pid, os.WNOHANG)
        if done:
            status = how
    if asked is not None:
        # It was to end: so does what it left behind in its group.
        until = time.monotonic() + GRACE_S
        while group(pid, 0) and time.monotonic() < until:
            time.sleep(0.05)
        group(pid, signal.SIGKILL)
    if there:
        tell(conn, {"exit": os.WEXITSTATUS(status) if os.WIFEXITED(status) else 128 + os.WTERMSIG(status)})


def opens(folders):
    out = {}
    for at in folders:
        look = os.path.isdir(at) and os.access(at, os.R_OK | os.X_OK)
        out[at] = "write" if look and os.access(at, os.W_OK) else "read" if look else None
    return out


def end_all(conn):
    """Ends every program of this user, but the one that does it."""
    for sig, wait in ((signal.SIGTERM, GRACE_S), (signal.SIGKILL, 0)):
        try:
            os.kill(-1, sig)
        except ProcessLookupError:
            break
        time.sleep(wait)
    tell(conn, {"ended": True})


def serve(conn, myself):
    signal.signal(signal.SIGCHLD, signal.SIG_DFL)
    # Out of the service's group: launchd ends that one with the service, and a chat at work goes on.
    os.setsid()
    frames = Frames(conn)
    conn.settimeout(10)
    # A first byte carries the caller's input and output.
    mark, fds, _, _ = socket.recv_fds(conn, 1, 3)
    if mark != b"1":
        return
    ask = frames.next()
    while ask is None:
        if not frames.read():
            return
        ask = frames.next()
    conn.settimeout(None)
    do = ask.get("do")
    if do == "run":
        if not ask.get("size") and len(fds) != 3:
            return tell(conn, {"error": "no input and output came along", "code": 125})
        run(conn, frames, ask, fds)
    elif do == "look":
        path = environment({})["PATH"]
        me = pwd.getpwuid(os.getuid())
        tell(conn, {"uid": me.pw_uid, "user": me.pw_name, "home": me.pw_dir,
                    "programs": {n: which(n, path) for n in ask.get("programs", [])},
                    "folders": opens(ask.get("folders", []))})
    elif do == "end-all" and not myself:
        end_all(conn)
    else:
        tell(conn, {"error": "not known here: %s" % do, "code": 125})


def from_launchd():
    fds, count = ctypes.POINTER(ctypes.c_int)(), ctypes.c_size_t()
    failed = ctypes.CDLL(None).launch_activate_socket(b"ask", ctypes.byref(fds), ctypes.byref(count))
    if failed or count.value != 1:
        raise OSError(failed, "launchd gave no socket: %s" % os.strerror(failed))
    return socket.socket(fileno=fds[0])


def main():
    # starter.py <the person's user id> [--listen <socket>] [--myself]
    person = int(sys.argv[1])
    more = sys.argv[2:]
    # Only for the tests of the way itself: it then runs as the person, and keeps nothing apart.
    myself = "--myself" in more
    if os.getuid() == 0 or (os.getuid() == person) != myself:
        sys.exit("This runs as the chats' user or the manager's: not as root, and not as the person.")
    if "--listen" in more:
        listener = socket.socket(socket.AF_UNIX)
        at = more[more.index("--listen") + 1]
        listener.bind(at)
        listener.listen(64)
    else:
        listener = from_launchd()
    listener.setblocking(True)
    signal.signal(signal.SIGCHLD, signal.SIG_IGN)
    while True:
        try:
            conn, _ = listener.accept()
        except OSError as e:
            if e.errno in (errno.EMFILE, errno.ENFILE, errno.ECONNABORTED, errno.EINTR):
                time.sleep(0.1)
                continue
            raise
        try:
            allowed = caller(conn) == person
        except OSError:
            allowed = False
        if allowed:
            try:
                pid = os.fork()
            except OSError:
                pid = -1
            if pid == 0:
                listener.close()
                try:
                    serve(conn, myself)
                except (OSError, ValueError, KeyError, TypeError, AttributeError, IndexError):
                    pass
                finally:
                    os._exit(0)
        conn.close()


if __name__ == "__main__":
    main()
