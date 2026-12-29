#!/bin/bash
# Runs as root in a container of run.sh: makes the users and folders as setup.command does on a Mac, and then starts the
# trial (manager.ts) as the person, "me". Access lists of Linux stand for those of macOS.
set -euo pipefail
place="/Library/Application Support/AITracking"
chats=/Users/aitrack-chats
manager=/Users/aitrack-manager
mkdir -p /Users "$place"
useradd -m -U me
useradd -m -U -d "$chats" aitrack-chats
useradd -m -U -d "$manager" aitrack-manager
chmod 700 /home/me "$chats" "$manager"
install -d -o aitrack-chats -g aitrack-chats -m 700 "$chats/Projects"
setfacl -m u:me:rx,u:aitrack-manager:x "$chats"
for d in "" "-d"; do setfacl $d -m u:me:rwx,u:aitrack-chats:rwx,u:aitrack-manager:rx "$chats/Projects"; done
install -m 755 /programs/starter.py /programs/as-chats.py "$place/"
for who in chats manager; do
  install -d -o me -g "aitrack-$who" -m 750 "$place/for-$who"
  # On a Mac what is made in a folder has its group.
  setfacl -d -m "g:aitrack-$who:rx" "$place/for-$who"
  socket=ask; [ "$who" = manager ] && socket=ask-manager
  printf '#!/bin/sh\nexec python3 -I "%s/as-chats.py" --socket "%s/%s" "$@"\n' "$place" "$place" "$socket" > "$place/as-$who"
  chmod 755 "$place/as-$who"
  # launchd makes the socket on a Mac: the person's, closed to others.
  install -d -o "aitrack-$who" -m 755 "/run/$who"
  setpriv --reuid="aitrack-$who" --regid="aitrack-$who" --init-groups python3 -I "$place/starter.py" "$(id -u me)" --listen "/run/$who/ask" &
  echo $! > "/run/$who.pid"
  for _ in $(seq 100); do [ -S "/run/$who/ask" ] && break; sleep 0.1; done
  chown me "/run/$who/ask"; chmod 600 "/run/$who/ask"
  ln -s "/run/$who/ask" "$place/$socket"
done
# The manager's program: a stand-in for Claude Code that tries what it may and may not do (manager.ts).
install -d -o aitrack-manager -g aitrack-manager -m 700 "$manager/.local" "$manager/.local/bin" "$manager/.claude"
printf '#!/bin/sh\nexec /usr/local/bin/node /app/manager.mjs as-the-manager "$@"\n' > "$manager/.local/bin/claude"
echo '{}' > "$manager/.claude/settings.json"
chown aitrack-manager:aitrack-manager "$manager/.local/bin/claude" "$manager/.claude/settings.json"
chmod 700 "$manager/.local/bin/claude"
code=0
# The person ends the manager's service in the middle of the trial; only root can, so it asks for it with a file.
( while [ ! -e /home/me/end-it ]; do sleep 0.2; done; kill -9 "$(cat /run/manager.pid)"; touch /run/ended ) &
setpriv --reuid=me --regid=me --init-groups env HOME=/home/me USER=me AITRACK_NO_LOGIN_SHELL=1 timeout 150 node /app/manager.mjs || code=$?
exit $code
