#!/bin/bash
# Takes the chats' own macOS user off this Mac again (docs/chats-user.md). Start it yourself; it asks for your password.
# Its home folder, with the code in it, stays and becomes yours. With --dry-run it changes nothing.
set -euo pipefail
DRY=0; [ "${1:-}" = --dry-run ] && DRY=1
cd "$(dirname "$0")"
. ./names.sh
begin

say "Turn the setting off in the app for every project first; a project that has it on starts no chat afterwards."
say "This ends every program of the user $CHATS and removes the user, its group, its service and its programs."
say "The folder $CHATS_HOME stays and becomes yours: the code and the sign-ins in it are yours to delete."
agree "Go on?"

if launchctl print "system/$LABEL" >/dev/null 2>&1; then root launchctl bootout "system/$LABEL"; fi
root rm -f "$PLIST"
if [ -n "$CHATS_ID" ]; then
  # Only this user's, by its id, which "begin" has checked. More than once: a program may start another meanwhile.
  for _ in 1 2 3; do
    root pkill -KILL -U "$CHATS_ID" || true
    if [ "$DRY" = 1 ] || ! pgrep -U "$CHATS_ID" >/dev/null; then break; fi
    sleep 1
  done
fi
for f in ask starter.py as-chats.py as-chats; do root rm -f "$DIR/$f"; done
# What the app wrote for chats: its own copies.
root rm -rf "$DIR/for-chats"
root rmdir "$DIR" || say "$DIR holds something else and stays."
if [ -d "$CHATS_HOME" ] && [ ! -L "$CHATS_HOME" ]; then
  root chown -R -P "$PERSON_ID:$(id -g)" "$CHATS_HOME"
  root chmod 700 "$CHATS_HOME"
fi
if [ -n "$CHATS_ID" ]; then
  root dscl . -delete "/Users/$CHATS"
  root dscl . -delete "/Groups/$CHATS"
fi
if [ "$DRY" = 1 ]; then say "Nothing was changed."; else say "Done. What is left: $CHATS_HOME (yours now). Revoke the sign-ins you made for it, at GitHub for example."; fi
