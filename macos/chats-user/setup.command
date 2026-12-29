#!/bin/bash
# Gives the chats a macOS user of their own on this Mac, and the manager another (docs/chats-user.md). Start it yourself;
# it asks for your password (sudo). Running it again repairs. With --dry-run it changes nothing and shows what it would do.
set -euo pipefail
DRY=0; [ "${1:-}" = --dry-run ] && DRY=1
cd "$(dirname "$0")"
. ./names.sh
. ./wait.sh
begin

# ---- what has to be so first ----
# Apple's Python belongs to root; Homebrew's belongs to you, which is enough: you may ask the starter anyway.
PY=""
if xcode-select -p >/dev/null 2>&1; then PY=/usr/bin/python3; fi
for c in /opt/homebrew/bin/python3 /usr/local/bin/python3; do [ -z "$PY" ] && [ -x "$c" ] && PY="$c"; done
[ -n "$PY" ] || stop "Python 3 is missing. Install Apple's command line tools (xcode-select --install), then start this again."
"$PY" -c 'import sys; sys.exit(sys.version_info < (3, 9))' || stop "Python 3.9 or newer is needed ($PY)."
case "$(stat -f %Sp "$HOME")" in *---) ;; *) stop "your home folder is open to every user of this Mac. Close it first: chmod o-rwx ~";; esac
if ls -led "$HOME" | grep -E 'allow' | grep -vqE "user:$PERSON "; then stop "your home folder has an access list that lets others in: ls -led ~"; fi

say "This Mac gets a user for chats and one for the manager, which decides about their work:"
say "  users and groups $CHATS and $MANAGER (hidden, no password: nobody can log in as them)"
say "  home folders     $CHATS_HOME, with Projects in it, which you and the chats share and the manager may read"
say "                   $MANAGER_HOME, which only the manager can open"
say "  the programs     $DIR (belong to root)"
say "  two services     $(plist_of "$CHATS_LABEL")"
say "                   $(plist_of "$MANAGER_LABEL")"
say "                   (each runs as its user and answers only $PERSON)"
say "Your own files, settings and projects stay as they are. To take it back: remove.command."
agree "Go on?"

# ---- the users and their groups ----
taken="$( { dscl . -list /Users UniqueID; dscl . -list /Groups PrimaryGroupID; } | awk '{print $NF}')"
# make_user <name> <mark> <home>: sets NEW_ID
make_user() {
  local name="$1" mark="$2" home="$3" n
  NEW_ID=""
  for n in $(seq 499 -1 401); do printf '%s\n' "$taken" | grep -qx "$n" || { NEW_ID=$n; break; }; done
  [ -n "$NEW_ID" ] || stop "no user id is free."
  taken="$taken
$NEW_ID"
  dscl . -read "/Groups/$name" >/dev/null 2>&1 && stop "there is a group $name already."
  # A group of its own. "staff", which macOS would give, may enter your home folder.
  root dscl . -create "/Groups/$name"
  root dscl . -create "/Groups/$name" RealName "$mark"
  root dscl . -create "/Groups/$name" PrimaryGroupID "$NEW_ID"
  root dscl . -create "/Users/$name"
  root dscl . -create "/Users/$name" RealName "$mark"
  root dscl . -create "/Users/$name" UniqueID "$NEW_ID"
  root dscl . -create "/Users/$name" PrimaryGroupID "$NEW_ID"
  root dscl . -create "/Users/$name" NFSHomeDirectory "$home"
  root dscl . -create "/Users/$name" UserShell /bin/zsh
  root dscl . -create "/Users/$name" Password '*'
  root dscl . -create "/Users/$name" IsHidden 1
}
if [ -z "$CHATS_ID" ]; then make_user "$CHATS" "$CHATS_MARK" "$CHATS_HOME"; CHATS_ID="$NEW_ID"; fi
if [ -z "$MANAGER_ID" ]; then make_user "$MANAGER" "$MANAGER_MARK" "$MANAGER_HOME"; MANAGER_ID="$NEW_ID"; fi

# ---- their folders ----
# make_home <home> <id>: closed to everybody else
make_home() {
  local home="$1" id="$2" new=1
  [ -L "$home" ] && stop "$home is a link."
  [ -d "$home" ] && new=0
  root mkdir -p "$home"
  if [ "$new" = 0 ] && [ "$DRY" = 0 ] && [ "$(stat -f %u "$home")" != "$id" ]; then
    # Kept by remove.command, then set up again.
    root chown -R -P "$id:$id" "$home"
  fi
  root chown "$id:$id" "$home"
  root chmod 700 "$home"
  root chmod -N "$home"
}
make_home "$MANAGER_HOME" "$MANAGER_ID"
make_home "$CHATS_HOME" "$CHATS_ID"
[ -L "$CHATS_HOME/Projects" ] && stop "$CHATS_HOME/Projects is a link."
root mkdir -p "$CHATS_HOME/Projects"
root chown "$CHATS_ID:$CHATS_ID" "$CHATS_HOME/Projects"
root chmod 700 "$CHATS_HOME/Projects"
root chmod -N "$CHATS_HOME/Projects"
root chmod +a "user:$PERSON allow list,search,readattr,readextattr,readsecurity" "$CHATS_HOME"
root chmod +a "user:$MANAGER allow search,readattr" "$CHATS_HOME"
# Whatever is made in Projects, by you or by a chat, is open to both. The manager may read it, and no more.
for who in "$PERSON" "$CHATS"; do
  root chmod +a "user:$who allow list,add_file,search,delete,add_subdirectory,delete_child,readattr,writeattr,readextattr,writeextattr,readsecurity,writesecurity,file_inherit,directory_inherit" "$CHATS_HOME/Projects"
done
READS="user:$MANAGER allow list,search,readattr,readextattr,readsecurity,file_inherit,directory_inherit"
root chmod +a "$READS" "$CHATS_HOME/Projects"

# ---- the programs ----
root mkdir -p "$DIR/for-chats" "$DIR/for-manager"
root chown root:wheel "$DIR"
root chmod 755 "$DIR"
root install -o root -g wheel -m 755 starter.py "$DIR/starter.py"
root install -o root -g wheel -m 755 as-chats.py "$DIR/as-chats.py"
# What the app gives its chats to report with, and the manager to look at: yours to write, theirs to read. Each sees its own.
root chown "$PERSON_ID:$CHATS_ID" "$DIR/for-chats"
root chown "$PERSON_ID:$MANAGER_ID" "$DIR/for-manager"
root chmod 750 "$DIR/for-chats" "$DIR/for-manager"

AGAIN="What is set up so far stays. You can start this script again, it repairs; or take it back with remove.command."
made="$(mktemp -d)"
trap 'rm -rf "$made"' EXIT
# make_way <user> <label> <program> <socket>: the program you ask it with, and the service that starts things as it
make_way() {
  local name="$1" label="$2" program="$3" socket="$4"
  cat > "$made/$program" <<S
#!/bin/sh
# Runs a program as the user $name: $program -- <program> [arguments] (docs/chats-user.md)
exec $PY -I "$DIR/as-chats.py" --socket "$DIR/$socket" "\$@"
S
  cat > "$made/$label.plist" <<S
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>UserName</key><string>$name</string>
  <key>GroupName</key><string>$name</string>
  <key>InitGroups</key><true/>
  <key>ProgramArguments</key><array>
    <string>$PY</string><string>-I</string><string>$DIR/starter.py</string><string>$PERSON_ID</string>
  </array>
  <key>WorkingDirectory</key><string>/</string>
  <key>ProcessType</key><string>Interactive</string>
  <key>ThrottleInterval</key><integer>1</integer>
  <key>Sockets</key><dict><key>ask</key><dict>
    <key>SockPathName</key><string>$DIR/$socket</string>
    <key>SockPathOwner</key><integer>$PERSON_ID</integer>
    <key>SockPathMode</key><integer>384</integer>
  </dict></dict>
</dict></plist>
S
  plutil -lint -s "$made/$label.plist"
  root install -o root -g wheel -m 755 "$made/$program" "$DIR/$program"
  root install -o root -g wheel -m 644 "$made/$label.plist" "$(plist_of "$label")"
  end_service "system/$label" || stop "the old service $label did not end within $WAIT seconds. $AGAIN"
  root launchctl bootstrap system "$(plist_of "$label")"
}
make_way "$CHATS" "$CHATS_LABEL" as-chats ask
make_way "$MANAGER" "$MANAGER_LABEL" as-manager ask-manager
if [ "$DRY" = 1 ]; then say "Nothing was changed."; exit 0; fi

# ---- does it hold? ----
as="$DIR/as-chats"
mgr="$DIR/as-manager"
wait_for "the service of the chats" answers "$as" "$CHATS" || stop "the service $CHATS_LABEL did not start a program as $CHATS within $WAIT seconds. $AGAIN"
wait_for "the service of the manager" answers "$mgr" "$MANAGER" || stop "the service $MANAGER_LABEL did not start a program as $MANAGER within $WAIT seconds. $AGAIN"
UNSURE="could not be tried: the service did not answer. $AGAIN"
# shut <way> <who> <folder>...
shut() {
  local way="$1" who="$2" at said; shift 2
  for at in "$@"; do
    [ -e "$at" ] || continue
    said="$(yes_or_no "$way" '/bin/ls "$1" >/dev/null 2>&1' "$at")" || stop "whether $who can open $at $UNSURE"
    [ "$said" = no ] || stop "$who can open $at. Do not use it, and take it back with remove.command."
  done
}
shut "$as" "the chats' user" "$HOME" "$HOME/Documents" "$HOME/.ssh" "$HOME/.aitrack" "$HOME/Library/Keychains" "$MANAGER_HOME" "$DIR/for-manager"
shut "$mgr" "the manager's user" "$HOME" "$HOME/Documents" "$HOME/.ssh" "$HOME/.aitrack" "$HOME/Library/Keychains" "$CHATS_HOME" "$DIR/for-chats"
try="$CHATS_HOME/Projects/.setup-try"
"$as" --in "$CHATS_HOME/Projects" -- /bin/sh -c 'echo ok > .setup-try' && cat "$try" >/dev/null || stop "you and the chats' user cannot share $CHATS_HOME/Projects."
[ "$("$mgr" --in / -- /bin/cat "$try")" = ok ] || stop "the manager's user cannot read what lies in $CHATS_HOME/Projects."
said="$(yes_or_no "$mgr" '{ echo no >> "$1" || rm -f "$1" || touch "$1-2"; } 2>/dev/null' "$try")" || stop "whether the manager's user can change what lies in $CHATS_HOME/Projects $UNSURE"
[ "$said" = no ] || stop "the manager's user can change what lies in $CHATS_HOME/Projects. Take it back with remove.command."
rm "$try"
# What lay there before the manager had a user of its own. The chats' user does it, not root: a chat may have put anything there.
"$as" --in / -- /bin/chmod -R +a "$READS" "$CHATS_HOME/Projects" || say "Some of what lies in $CHATS_HOME/Projects stays closed to the manager; the app names such folders to it."
say
say "Done. Neither user can open your home folder. You and the chats can use $CHATS_HOME/Projects; the manager can read it."
say "Next, sign the AI programs, git and gh in as the chats' user, and the manager's program as the manager's (docs/chats-user.md):"
say "  \"$as\" --in \"$CHATS_HOME\" -- /bin/zsh -l"
say "  \"$mgr\" --in \"$MANAGER_HOME\" -- /bin/zsh -l"
