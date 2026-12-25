#!/bin/bash
# AI Tracking System — macOS updater.
#
# Double-click this file in Finder. It pulls the latest version from GitHub and runs the installer
# again, which rebuilds the app and replaces the one in Applications. Your projects and task status
# are kept (they live in ~/.aitrack and in your own repositories).
#
# The app's "Update" button runs it unattended (AITRACK_UNATTENDED=1): no prompts, progress in
# ~/.aitrack/update-status.json, output in ~/.aitrack/update.log. The installer quits the app,
# replaces it and opens the new version.

set -euo pipefail
cd "$(dirname "$0")"

DATA_DIR="$HOME/.aitrack"
STATUS_FILE="$DATA_DIR/update-status.json"
ended="" # set once the result is written

status() {
  (umask 077 && mkdir -p "$DATA_DIR")
  local msg="${2//\\/\\\\}"
  msg="${msg//\"/\\\"}"
  # In one step, so that the app never reads half a file. By the process id it sees an updater that was killed.
  (umask 077 && printf '{"state":"%s","message":"%s","at":"%s","from":"%s","to":"%s","pid":%s}\n' \
    "$1" "$msg" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${AITRACK_FROM:-}" "${AITRACK_TO:-}" "$$" >"$STATUS_FILE.new" &&
    mv -f "$STATUS_FILE.new" "$STATUS_FILE")
  [ "$1" = running ] || ended=1
}
bold() {
  printf '\n\033[1m%s\033[0m\n' "$1"
  status running "$1"
}
finish() {
  printf '\n%s\n' "$1"
  [ "${AITRACK_UNATTENDED:-}" = "1" ] || read -r -p "Press Return to close this window. " _ || true
}
fail() {
  printf '\n\033[31m%s\033[0m\n' "$1" >&2
  status failed "$1"
  finish ""
  exit 1
}

# However it stops, the app is told: a step that failed, a variable that is not set, a closed window.
stopped() {
  local code=$?
  [ -z "$ended" ] || return 0
  printf '\n\033[31m%s\033[0m\n' "The update stopped before it was done." >&2 || true
  status failed "The update stopped before it was done." || true
  finish "" || true
  [ "$code" -ne 0 ] || code=1 # the bash of macOS ends with 0 after a variable that is not set
  exit "$code"
}
trap stopped EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

command -v git >/dev/null 2>&1 || fail "git was not found. Install the Xcode Command Line Tools (xcode-select --install) and try again."
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || fail "This folder is not a git clone. Download the latest version from GitHub instead."

# npm may rewrite package-lock.json on some machines; the installer uses the committed lockfile.
changed="$(git status --porcelain --untracked-files=no)"
if [ "$changed" = " M package-lock.json" ]; then
  git checkout -- package-lock.json
  changed=""
fi
[ -z "$changed" ] || fail "There are local changes in this folder (see: git status). Commit or stash them, then run the updater again."

git rev-parse --abbrev-ref --symbolic-full-name '@{u}' >/dev/null 2>&1 ||
  fail "This branch does not follow a branch on GitHub. Switch to main (git switch main) and run the updater again."

bold "Checking for updates"
before="$(git rev-parse HEAD)"
git pull --ff-only || fail "Could not update automatically (the branch has diverged). Run 'git pull' in Terminal to resolve it."
after="$(git rev-parse HEAD)"

# What is installed counts, not what the folder holds: an earlier update may have fetched the code and stopped
# before it was installed. Without a record of it, the code from before the pull stands for it.
installed="$(sed -n 's/.*"commit":"\([0-9a-f]\{7,40\}\)".*/\1/p' "$DATA_DIR/install.json" 2>/dev/null || true)"
from="${installed:-$before}"
case "$after" in
  "$from"*)
    status current "Already up to date"
    finish "AI Tracking System is already up to date."
    exit 0
    ;;
esac

export AITRACK_FROM AITRACK_TO
AITRACK_FROM="$(git rev-parse --short "$from" 2>/dev/null || printf '%.7s' "$from")"
AITRACK_TO="$(git rev-parse --short "$after")"
bold "Updating $AITRACK_FROM → $AITRACK_TO"
# Not through `head`: it closes the pipe after its lines, and pipefail then ends this script. The list is only
# shown; an installed commit that this clone does not have is no reason to stop.
git --no-pager log --oneline -n 20 "$from..$after" 2>/dev/null || true
exec "./install-macos.command"
