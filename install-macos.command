#!/bin/bash
# AI Tracking System — macOS installer.
#
# Double-click this file in Finder. It builds the app for this Mac, puts it in Applications and
# opens it. Run it again after `git pull` to update. Needs Node.js 22.12 or newer and an internet
# connection the first time (npm packages and Electron are downloaded).
#
# The app's "Update" button runs it unattended (AITRACK_UNATTENDED=1): no prompts, progress in
# ~/.aitrack/update-status.json. Either way it records where it was installed from in
# ~/.aitrack/install.json, so the app knows which folder to update.
#
# With AITRACK_TARGET=dmg (make-dmg-macos.command) it makes a disk image under release/ instead of
# installing, and opens it: drag the app onto Applications.

set -euo pipefail
cd "$(dirname "$0")"

APP_NAME="AI Tracking System"
DATA_DIR="$HOME/.aitrack"
STATUS_FILE="$DATA_DIR/update-status.json"
ended="" # set once the result is written
target="" # the installed app, once step 4 begins; `new` and `old` are beside it

# Progress for the app: {"state","message","at","from","to","pid"}.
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

# Leaves one app, whole, wherever step 4 stopped: the old one goes back unless the new one is in its place, and the
# copies beside it go away.
tidy() {
  [ -n "$target" ] || return 0
  if [ ! -e "$target" ] && [ -d "$old" ]; then
    mv "$old" "$target" || return 1
  fi
  rm -rf "$new" "$old"
}

# Whether the installed app runs: its program by its whole path, among this user's processes. A name or a pattern would
# also find the test version, another copy, and any command line that mentions the app.
app_runs() {
  ps -xwwo comm= 2>/dev/null | grep -Fx "$target/Contents/MacOS/$APP_NAME" >/dev/null
}
# Looks twice a second until the app is "up" or "down", for so many seconds at most.
app_gets() {
  local looks=$(($2 * 2)) now
  while :; do
    now=down
    if app_runs; then now=up; fi
    [ "$now" != "$1" ] || return 0
    [ "$looks" -gt 0 ] || return 1
    looks=$((looks - 1))
    sleep 0.5
  done
}

# However it stops, the app is told: a step that failed, a variable that is not set, a closed window.
stopped() {
  local code=$?
  tidy || printf '\nWarning: a copy of the app was left in %s (%s or %s).\n' "$dest_dir" "${new##*/}" "${old##*/}" >&2 || true
  [ -z "$ended" ] || return 0
  printf '\n\033[31m%s\033[0m\n' "The installation stopped before it was done." >&2 || true
  status failed "The installation stopped before it was done." || true
  finish "" || true
  [ "$code" -ne 0 ] || code=1 # the bash of macOS ends with 0 after a variable that is not set
  exit "$code"
}
trap stopped EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'fail "Installation stopped because a step failed (see the messages above)."' ERR

[ "$(uname -s)" = "Darwin" ] || fail "This installer is for macOS. Elsewhere run: npm install && npm run dist"

# Finder may start this script with a short PATH: add the usual Node.js locations.
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$PATH"
if ! command -v node >/dev/null 2>&1 && [ -d "$HOME/.nvm/versions/node" ]; then
  # shellcheck disable=SC2012
  latest_nvm_node="$(ls -d "$HOME"/.nvm/versions/node/v*/bin 2>/dev/null | sort -V | tail -1 || true)"
  [ -n "$latest_nvm_node" ] && export PATH="$latest_nvm_node:$PATH"
fi

if ! command -v node >/dev/null 2>&1; then
  open "https://nodejs.org/en/download" >/dev/null 2>&1 || true
  fail "Node.js was not found. Install Node.js 22 (LTS) from the page that just opened, then double-click this file again."
fi
node_version="$(node -p 'process.versions.node')"
node_major="${node_version%%.*}"
node_rest="${node_version#*.}"
node_minor="${node_rest%%.*}"
if [ "$node_major" -lt 22 ] || { [ "$node_major" -eq 22 ] && [ "$node_minor" -lt 12 ]; }; then
  open "https://nodejs.org/en/download" >/dev/null 2>&1 || true
  fail "Node.js $node_version is too old; version 22.12 or newer is needed. Install it from the page that just opened, then double-click this file again."
fi

bold "1/4  Installing dependencies (the first run downloads Electron, about 150 MB)"
npm ci --no-audit --no-fund

bold "2/4  Building"
npm run build

bold "3/4  Packaging the app for this Mac"
rm -rf apps/desktop/release
# No Developer ID certificate: build unsigned and sign ad hoc below, which is enough to run it locally.
(cd apps/desktop && CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --config electron-builder.yml --mac --dir)
built_app="$(find apps/desktop/release -maxdepth 2 -type d -name "$APP_NAME.app" | head -1)"
[ -n "$built_app" ] || fail "The packaged app was not found under apps/desktop/release."

if [ "${AITRACK_TARGET:-app}" = "dmg" ]; then
  bold "4/4  Making the disk image"
  if ! codesign --force --deep --sign - "$built_app" >/dev/null 2>&1; then
    printf '\nWarning: ad hoc signing failed; after copying, run: codesign --force --deep --sign - "/Applications/%s.app"\n' "$APP_NAME"
  fi
  version="$(node -p 'require("./apps/desktop/package.json").version')"
  commit="$(git rev-parse --short HEAD 2>/dev/null || echo "local")"
  mkdir -p release
  dmg="$PWD/release/AI-Tracking-System-$version-$commit-$(uname -m).dmg"
  stage="$(mktemp -d)"
  ditto "$built_app" "$stage/$APP_NAME.app"
  ln -s /Applications "$stage/Applications"
  rm -f "$dmg"
  # hdiutil sometimes finds the folder busy right after copying; try once more.
  hdiutil create -volname "$APP_NAME" -srcfolder "$stage" -ov -format UDZO "$dmg" >/dev/null ||
    { sleep 2; hdiutil create -volname "$APP_NAME" -srcfolder "$stage" -ov -format UDZO "$dmg" >/dev/null; }
  rm -rf "$stage" apps/desktop/release
  # The app will be in /Applications once it is dragged there; updates are built from this clone.
  (umask 077 && mkdir -p "$DATA_DIR")
  (umask 077 && printf '{"repo":"%s","app":"%s","commit":"%s","installedAt":"%s"}\n' \
    "$PWD" "/Applications/$APP_NAME.app" "$commit" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$DATA_DIR/install.json")
  AITRACK_TO="${AITRACK_TO:-$commit}"
  status "done" "Disk image $commit"
  trap - ERR
  open "$dmg"
  finish "Done: $dmg
In the window that opened, drag \"$APP_NAME\" onto Applications (quit the app first if it is running), then open it from Applications or Launchpad."
  exit 0
fi

bold "4/4  Installing"
dest_dir="/Applications"
if [ ! -w "$dest_dir" ]; then
  dest_dir="$HOME/Applications"
  mkdir -p "$dest_dir"
fi
# The new app is made ready beside the old one, under a hidden name in the same folder: from there it takes its place by
# renaming, which needs no space and no time. Until then nothing happens to the app that is installed, nor to one that runs.
new="$dest_dir/.$APP_NAME.new.app"
old="$dest_dir/.$APP_NAME.old.app"
target="$dest_dir/$APP_NAME.app"
tidy # after an installation that was killed, or a power cut
ditto "$built_app" "$new" || fail "The new app could not be copied to $dest_dir, so it was not installed. Is the disk full?"
# Before signing: what Finder or iCloud notes on files makes codesign refuse them, and quarantine asks at the first start.
xattr -cr "$new" >/dev/null 2>&1 || true
if ! signing="$(codesign --force --deep --sign - "$new" 2>&1)"; then
  printf '\n%s\n' "$signing" >&2
  fail "The new app could not be signed, so it was not installed."
fi
# Until the old app has really ended: only one can run, so a new one that starts before that ends again at once, and then
# none is left. An app that does not end is not killed, as that could cut its work short; it stays, and nothing is replaced.
quit_seconds=60
if app_runs; then
  # In the background: it waits for the app's answer, which may not come.
  osascript -e "tell application \"$APP_NAME\" to quit" >/dev/null 2>&1 &
  app_gets down "$quit_seconds" ||
    fail "$APP_NAME did not quit within $quit_seconds seconds, so the new version was not installed. Quit it yourself (if it does not answer: Option-Command-Escape), then update again."
fi
if [ -e "$target" ]; then
  mv "$target" "$old"
fi
mv "$new" "$target"
rm -rf "$old" || printf '\nWarning: the app from before could not be removed: %s\n' "$old" >&2
# Register the app so .aitrack files open with it on double-click.
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$target" >/dev/null 2>&1 || true
rm -rf apps/desktop/release

commit="$(git rev-parse --short HEAD 2>/dev/null || echo "")"
(umask 077 && mkdir -p "$DATA_DIR")
(umask 077 && printf '{"repo":"%s","app":"%s","commit":"%s","installedAt":"%s"}\n' \
  "$PWD" "$target" "$commit" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$DATA_DIR/install.json")
AITRACK_TO="${AITRACK_TO:-$commit}"
status "done" "Installed $commit"

trap - ERR
# `open` also says that all is well when the app ends again right away: what counts is that it is still there a little later.
opened=""
for _ in 1 2 3; do
  open "$target" || true
  if app_gets up 10; then
    sleep 5
    if app_runs; then
      opened=1
      break
    fi
  fi
done
if [ -z "$opened" ]; then
  status "done" "Installed $commit. The app did not open by itself: open it from $dest_dir."
  finish "\"$APP_NAME\" is installed in $dest_dir, but it did not open by itself. Open it from there or from Launchpad."
  exit 0
fi
finish "Done. \"$APP_NAME\" is in $dest_dir (also in Launchpad). Double-click any .aitrack file to open it in the app."
