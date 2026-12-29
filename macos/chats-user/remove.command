#!/bin/bash
# Takes the chats' and the manager's own macOS users off this Mac again (docs/chats-user.md). Start it yourself; it asks
# for your password. Their home folders, with the code in one of them, stay and become yours. With --dry-run it changes nothing.
set -euo pipefail
DRY=0; [ "${1:-}" = --dry-run ] && DRY=1
cd "$(dirname "$0")"
. ./names.sh
. ./wait.sh
begin

say "Turn the setting off in the app for every project first; a project that has it on starts no chat and no manager afterwards."
say "This ends every program of the users $CHATS and $MANAGER and removes both, their groups, services and programs."
say "The folders $CHATS_HOME and $MANAGER_HOME stay and become yours: the code and the sign-ins in them are yours to delete."
agree "Go on?"

# The services first, so that nothing starts anew. Then the users' programs.
for label in "$CHATS_LABEL" "$MANAGER_LABEL"; do
  end_service "system/$label" || say "$label did not end within $WAIT seconds; it is ended with its user's programs."
  root rm -f "$(plist_of "$label")"
done
for id in $CHATS_ID $MANAGER_ID; do
  # Only this user's, by its id, which "begin" has checked. More than once: a program may start another meanwhile.
  for _ in 1 2 3; do
    root pkill -KILL -U "$id" || true
    if [ "$DRY" = 1 ] || ! pgrep -U "$id" >/dev/null; then break; fi
    sleep 1
  done
done
for f in ask ask-manager starter.py as-chats.py as-chats as-manager; do root rm -f "$DIR/$f"; done
# What the app wrote for them: its own copies.
root rm -rf "$DIR/for-chats" "$DIR/for-manager"
root rmdir "$DIR" || say "$DIR holds something else and stays."
for home in "$CHATS_HOME" "$MANAGER_HOME"; do
  if [ -d "$home" ] && [ ! -L "$home" ]; then
    # One file that stays theirs must not leave the users behind.
    root chown -R -P "$PERSON_ID:$(id -g)" "$home" || say "Some of what lies in $home could not be given to you."
    root chmod 700 "$home"
  fi
done
if [ -n "$CHATS_ID" ]; then
  root dscl . -delete "/Users/$CHATS"
  root dscl . -delete "/Groups/$CHATS"
fi
if [ -n "$MANAGER_ID" ]; then
  root dscl . -delete "/Users/$MANAGER"
  root dscl . -delete "/Groups/$MANAGER"
fi
if [ "$DRY" = 1 ]; then say "Nothing was changed."; else say "Done. What is left: $CHATS_HOME and $MANAGER_HOME (yours now). Revoke the sign-ins you made for them, at GitHub for example."; fi
