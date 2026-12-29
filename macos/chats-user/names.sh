# What setup.command and remove.command share. The app knows the same places (packages/server/src/runners/chats-user.ts).
CHATS=aitrack-chats
MANAGER=aitrack-manager
CHATS_MARK="AI Tracking System chats"
MANAGER_MARK="AI Tracking System manager"
CHATS_HOME="/Users/$CHATS"
MANAGER_HOME="/Users/$MANAGER"
DIR="/Library/Application Support/AITracking"
CHATS_LABEL=com.aitracking.chats-user
MANAGER_LABEL=com.aitracking.manager-user
plist_of() { printf '%s' "/Library/LaunchDaemons/$1.plist"; }

say() { printf '%s\n' "$*"; }
stop() { printf 'Stopped: %s\n' "$*" >&2; exit 1; }

# Everything that changes something goes through here, so that --dry-run shows exactly that.
root() {
  if [ "$DRY" = 1 ]; then printf '  sudo'; printf ' %q' "$@"; printf '\n'; else sudo "$@"; fi
}

# One value of a user or group, or nothing.
of() { dscl . -read "$1" "$2" 2>/dev/null | sed -e "s/^$2://" | tr '\n' ' ' | sed -e 's/^ *//' -e 's/ *$//'; }

# The id of a user this setup made, or nothing when there is none. A user of that name that it did not make is not touched.
id_of() {
  local name="$1" mark="$2" id
  dscl . -read "/Users/$name" >/dev/null 2>&1 || return 0
  [ "$(of "/Users/$name" RealName)" = "$mark" ] || stop "there is a user $name that this setup did not make."
  id="$(of "/Users/$name" UniqueID)"
  case "$id" in ''|*[!0-9]*) stop "the user id of $name cannot be read.";; esac
  { [ "$id" -gt 400 ] && [ "$id" -lt 500 ] && [ "$id" != "$PERSON_ID" ]; } || stop "$name has the user id $id, which this setup does not give."
  printf '%s' "$id"
}

begin() {
  [ "$(uname -s)" = Darwin ] || stop "this is for macOS."
  [ "$(id -u)" != 0 ] || stop "start it as yourself, without sudo: it has to know who the person is."
  PERSON="$(id -un)"; PERSON_ID="$(id -u)"
  case "$PERSON" in "$CHATS"|"$MANAGER") stop "this is $PERSON, a user this setup made.";; esac
  CHATS_ID="$(id_of "$CHATS" "$CHATS_MARK")"
  MANAGER_ID="$(id_of "$MANAGER" "$MANAGER_MARK")"
  [ -z "$CHATS_ID" ] || [ "$CHATS_ID" != "$MANAGER_ID" ] || stop "$CHATS and $MANAGER have the same user id."
}

agree() {
  [ "$DRY" = 1 ] && return
  printf '%s Type yes: ' "$1"
  read -r answer
  [ "$answer" = yes ] || stop "nothing was changed."
}
