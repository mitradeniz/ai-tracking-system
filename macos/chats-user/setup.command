#!/bin/bash
# Gives the chats a macOS user of their own on this Mac (docs/chats-user.md). Start it yourself; it asks for your
# password (sudo). Running it again repairs. With --dry-run it changes nothing and shows what it would do.
set -euo pipefail
DRY=0; [ "${1:-}" = --dry-run ] && DRY=1
cd "$(dirname "$0")"
. ./names.sh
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

say "This Mac gets a user for chats:"
say "  user and group   $CHATS (hidden, no password: nobody can log in as it)"
say "  its home folder  $CHATS_HOME, with Projects in it, which you and the chats share"
say "  two programs     $DIR (belong to root)"
say "  a service        $PLIST (runs as $CHATS, answers only $PERSON)"
say "Your own files, settings and projects stay as they are. To take it back: remove.command."
agree "Go on?"

# ---- the user and its group ----
if [ -z "$CHATS_ID" ]; then
  taken="$( { dscl . -list /Users UniqueID; dscl . -list /Groups PrimaryGroupID; } | awk '{print $NF}')"
  for n in $(seq 499 -1 401); do printf '%s\n' "$taken" | grep -qx "$n" || { CHATS_ID=$n; break; }; done
  [ -n "$CHATS_ID" ] || stop "no user id is free."
  dscl . -read "/Groups/$CHATS" >/dev/null 2>&1 && stop "there is a group $CHATS already."
  # A group of its own. "staff", which macOS would give, may enter your home folder.
  root dscl . -create "/Groups/$CHATS"
  root dscl . -create "/Groups/$CHATS" RealName "$MARK"
  root dscl . -create "/Groups/$CHATS" PrimaryGroupID "$CHATS_ID"
  root dscl . -create "/Users/$CHATS"
  root dscl . -create "/Users/$CHATS" RealName "$MARK"
  root dscl . -create "/Users/$CHATS" UniqueID "$CHATS_ID"
  root dscl . -create "/Users/$CHATS" PrimaryGroupID "$CHATS_ID"
  root dscl . -create "/Users/$CHATS" NFSHomeDirectory "$CHATS_HOME"
  root dscl . -create "/Users/$CHATS" UserShell /bin/zsh
  root dscl . -create "/Users/$CHATS" Password '*'
  root dscl . -create "/Users/$CHATS" IsHidden 1
fi

# ---- its folders ----
[ -L "$CHATS_HOME" ] && stop "$CHATS_HOME is a link."
new=1; [ -d "$CHATS_HOME" ] && new=0
root mkdir -p "$CHATS_HOME/Projects"
if [ "$new" = 0 ] && [ "$DRY" = 0 ] && [ "$(stat -f %u "$CHATS_HOME")" != "$CHATS_ID" ]; then
  # Kept by remove.command, then set up again.
  root chown -R -P "$CHATS_ID:$CHATS_ID" "$CHATS_HOME"
fi
root chown "$CHATS_ID:$CHATS_ID" "$CHATS_HOME" "$CHATS_HOME/Projects"
root chmod 700 "$CHATS_HOME" "$CHATS_HOME/Projects"
root chmod -N "$CHATS_HOME" "$CHATS_HOME/Projects"
root chmod +a "user:$PERSON allow list,search,readattr,readextattr,readsecurity" "$CHATS_HOME"
# Whatever is made in Projects, by you or by a chat, is open to both.
for who in "$PERSON" "$CHATS"; do
  root chmod +a "user:$who allow list,add_file,search,delete,add_subdirectory,delete_child,readattr,writeattr,readextattr,writeextattr,readsecurity,writesecurity,file_inherit,directory_inherit" "$CHATS_HOME/Projects"
done

# ---- the programs ----
root mkdir -p "$DIR/for-chats"
root chown root:wheel "$DIR"
root chmod 755 "$DIR"
root install -o root -g wheel -m 755 starter.py "$DIR/starter.py"
root install -o root -g wheel -m 755 as-chats.py "$DIR/as-chats.py"
# What the app gives its chats to report with: yours to write, theirs to read.
root chown "$PERSON_ID:$CHATS_ID" "$DIR/for-chats"
root chmod 750 "$DIR/for-chats"

made="$(mktemp -d)"
trap 'rm -rf "$made"' EXIT
cat > "$made/as-chats" <<S
#!/bin/sh
# Runs a program as the chats' user: as-chats -- <program> [arguments] (docs/chats-user.md)
exec $PY -I "$DIR/as-chats.py" "\$@"
S
cat > "$made/service.plist" <<S
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>UserName</key><string>$CHATS</string>
  <key>GroupName</key><string>$CHATS</string>
  <key>InitGroups</key><true/>
  <key>ProgramArguments</key><array>
    <string>$PY</string><string>-I</string><string>$DIR/starter.py</string><string>$PERSON_ID</string>
  </array>
  <key>WorkingDirectory</key><string>/</string>
  <key>ProcessType</key><string>Interactive</string>
  <key>ThrottleInterval</key><integer>1</integer>
  <key>Sockets</key><dict><key>ask</key><dict>
    <key>SockPathName</key><string>$DIR/ask</string>
    <key>SockPathOwner</key><integer>$PERSON_ID</integer>
    <key>SockPathMode</key><integer>384</integer>
  </dict></dict>
</dict></plist>
S
plutil -lint -s "$made/service.plist"
root install -o root -g wheel -m 755 "$made/as-chats" "$DIR/as-chats"
root install -o root -g wheel -m 644 "$made/service.plist" "$PLIST"

# ---- the service ----
if launchctl print "system/$LABEL" >/dev/null 2>&1; then root launchctl bootout "system/$LABEL"; fi
root launchctl bootstrap system "$PLIST"
if [ "$DRY" = 1 ]; then say "Nothing was changed."; exit 0; fi

# ---- does it hold? ----
as="$DIR/as-chats"
for _ in 1 2 3 4 5 6 7 8 9 10; do [ -S "$DIR/ask" ] && break; sleep 0.5; done
[ "$("$as" --in / -- /usr/bin/id -un)" = "$CHATS" ] || stop "the service does not start programs as $CHATS."
for shut in "$HOME" "$HOME/Documents" "$HOME/.ssh" "$HOME/.aitrack" "$HOME/Library/Keychains"; do
  [ -e "$shut" ] || continue
  if "$as" --in / -- /bin/ls "$shut" >/dev/null 2>&1; then stop "the chats' user can open $shut. Do not use it, and take it back with remove.command."; fi
done
"$as" --in "$CHATS_HOME/Projects" -- /bin/sh -c 'echo ok > .setup-try' && cat "$CHATS_HOME/Projects/.setup-try" >/dev/null && rm "$CHATS_HOME/Projects/.setup-try" \
  || stop "you and the chats' user cannot share $CHATS_HOME/Projects."
say
say "Done. The chats' user cannot open your home folder; both of you can use $CHATS_HOME/Projects."
say "Next, sign the AI programs, git and gh in as that user (docs/chats-user.md):"
say "  \"$as\" --in \"$CHATS_HOME\" -- /bin/zsh -l"
