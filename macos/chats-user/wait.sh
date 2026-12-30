# How setup.command waits and asks. It waits: for the state it needs, up to a limit, never for a fixed time. launchd puts a service's socket
# in its place only when the service has come up (12 seconds after "bootstrap" on a busy Mac), and may end a service after "bootout" has returned.
# Needs PY, "say" and "root". Tried in packages/server/test/chats-user-setup.test.ts.
WAIT=60 # seconds
ONE_TRY=15

# wait_for <what> <command...>: goes on as soon as the command succeeds; fails when it has not within WAIT seconds.
wait_for() {
  local what="$1" end=$((SECONDS + WAIT)); shift
  LEFT=$WAIT
  "$@" && return 0
  say "Waiting for $what (up to $WAIT seconds) ..."
  while LEFT=$((end - SECONDS)); [ "$LEFT" -gt 0 ]; do
    sleep 0.5
    "$@" && return 0
  done
  return 1
}

# answers <way> <user>: a program started this way runs as that user. That a socket is there says nothing: it may be an old
# one, or nobody may listen. One try has a limit as well, as a service may take the question and never answer.
answers() {
  local limit=$ONE_TRY
  [ "$LEFT" -ge "$limit" ] || limit=$LEFT
  [ "$limit" -gt 0 ] || limit=1
  "$PY" -I -c '
import subprocess, sys
try:
    said = subprocess.run([sys.argv[2], "--in", "/", "--", "/usr/bin/id", "-un"], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=int(sys.argv[1]))
except (OSError, subprocess.TimeoutExpired):
    sys.exit(1)
sys.exit(said.returncode != 0 or said.stdout.decode(errors="replace").strip() != sys.argv[3])' "$limit" "$1" "$2"
}

gone() { ! launchctl print "$1" >/dev/null 2>&1; }

# end_service <domain/label>: launchd answers before the service has ended, and refuses to start it again until then.
end_service() {
  gone "$1" && return 0
  root launchctl bootout "$1" || true # what counts is that it is gone
  [ "$DRY" = 1 ] || wait_for "the old service ${1##*/} to end" gone "$1"
}

# says <way> <program> [arguments]: what a program prints there. The way gives a program a terminal of its own when its own
# input, output or errors are one, as in a window, and a terminal ends lines with a carriage return: "no" is then not "no".
says() {
  local way="$1"; shift
  "$way" --in / -- "$@" </dev/null 2>/dev/null
}

# yes_or_no <way> <script> [argument]: what that user says itself. A way that fails has said nothing, and is not taken for a no.
yes_or_no() {
  local way="$1" script="$2" said; shift 2
  said="$(says "$way" /bin/sh -c "if $script; then echo yes; else echo no; fi" sh "$@")" || said=""
  case "$said" in yes|no) printf '%s' "$said";; *) return 1;; esac
}
