# What setup.command and remove.command share. The app knows the same places (packages/server/src/runners/chats-user.ts).
CHATS=aitrack-chats
MARK="AI Tracking System chats"
CHATS_HOME="/Users/$CHATS"
DIR="/Library/Application Support/AITracking"
LABEL=com.aitracking.chats-user
PLIST="/Library/LaunchDaemons/$LABEL.plist"

say() { printf '%s\n' "$*"; }
stop() { printf 'Stopped: %s\n' "$*" >&2; exit 1; }

# Everything that changes something goes through here, so that --dry-run shows exactly that.
root() {
  if [ "$DRY" = 1 ]; then printf '  sudo'; printf ' %q' "$@"; printf '\n'; else sudo "$@"; fi
}

# One value of a user or group, or nothing.
of() { dscl . -read "$1" "$2" 2>/dev/null | sed -e "s/^$2://" | tr '\n' ' ' | sed -e 's/^ *//' -e 's/ *$//'; }

begin() {
  [ "$(uname -s)" = Darwin ] || stop "this is for macOS."
  [ "$(id -u)" != 0 ] || stop "start it as yourself, without sudo: it has to know who the person is."
  PERSON="$(id -un)"; PERSON_ID="$(id -u)"
  [ "$PERSON" != "$CHATS" ] || stop "this is the chats' own user."
  # A user of that name that this setup did not make is not touched.
  if dscl . -read "/Users/$CHATS" >/dev/null 2>&1; then
    [ "$(of "/Users/$CHATS" RealName)" = "$MARK" ] || stop "there is a user $CHATS that this setup did not make."
    CHATS_ID="$(of "/Users/$CHATS" UniqueID)"
    case "$CHATS_ID" in ''|*[!0-9]*) stop "the user id of $CHATS cannot be read.";; esac
    { [ "$CHATS_ID" -gt 400 ] && [ "$CHATS_ID" -lt 500 ] && [ "$CHATS_ID" != "$PERSON_ID" ]; } || stop "$CHATS has the user id $CHATS_ID, which this setup does not give."
  else
    CHATS_ID=""
  fi
}

agree() {
  [ "$DRY" = 1 ] && return
  printf '%s Type yes: ' "$1"
  read -r answer
  [ "$answer" = yes ] || stop "nothing was changed."
}
