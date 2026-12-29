#!/bin/bash
# Runs as root in the container of run.sh. "me" is the person, "chats" the chats' user, "other" somebody else.
set -uo pipefail
failed=0
check() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "WRONG $1: \"$2\", not \"$3\""; failed=1; fi; }
# The processes of a user whose command line has these words in it: the image has no pgrep.
pids() { python3 - "$@" <<'P'
import os, pwd, sys
uid = pwd.getpwnam(sys.argv[1]).pw_uid
for p in filter(str.isdigit, os.listdir("/proc")):
    try:
        if os.stat("/proc/" + p).st_uid == uid and sys.argv[2] in open("/proc/%s/cmdline" % p).read().replace("\0", " "): print(p)
    except OSError: pass
P
}
count() { pids "$@" | grep -c . || true; }
one() { local p; p="$(pids "$@" | head -1)"; [ -n "$p" ] || { echo "WRONG no process of $1 with \"$2\"" >&2; echo 999999; return; }; echo "$p"; }
for u in me chats other; do useradd -m -U "$u"; chmod 700 "/home/$u"; done
me() { setpriv --reuid=me --regid=me --init-groups env HOME=/home/me USER=me "$@"; }
mkdir /shared && chown me:chats /shared && chmod 2770 /shared
cp /examples/landing-page.aitrack /shared/
me sh -c 'umask 077; mkdir ~/.ssh ~/.aitrack; echo made-up > ~/.ssh/id; echo made-up > ~/.aitrack/app-key; echo notes > ~/notes'
mkdir /run/ask && chmod 755 /run/ask && chown chats /run/ask
setpriv --reuid=chats --regid=chats --init-groups python3 -I /programs/starter.py "$(id -u me)" --listen /run/ask/ask & 
for _ in $(seq 50); do [ -S /run/ask/ask ] && break; sleep 0.1; done
# As launchd makes it: the person's, closed to others. A second try below has it open, so that the starter itself has to refuse.
chown me /run/ask/ask; chmod 600 /run/ask/ask
as() { me python3 -I /programs/as-chats.py --socket /run/ask/ask --in /shared "$@"; }

check "a chat runs as the chats' user" "$(as -- id -un)" chats
check "it reads the project" "$(as -- sh -c 'head -c 1 landing-page.aitrack')" "{"
check "it writes there" "$(as -- sh -c 'echo made > by-chat && cat by-chat')" made
for f in notes .ssh/id .aitrack/app-key; do
  check "it cannot read ~/$f" "$(as -- sh -c "cat /home/me/$f 2>/dev/null || echo refused")" refused
done
check "it cannot list the home folder" "$(as -- sh -c 'ls /home/me 2>/dev/null || echo refused')" refused
check "nor through a link in the project" "$(as -- sh -c 'ln -s /home/me/notes link; cat link 2>/dev/null || echo refused')" refused
me sleep 300 & sleep 0.3; mine="$(one me 'sleep 300')"
check "it cannot end the person's programs" "$(as -- sh -c "kill -9 $mine 2>/dev/null || echo refused")" refused
check "nor look into them" "$(as -- sh -c "cat /proc/$mine/environ 2>/dev/null || echo refused")" refused
check "HOME and USER are its own" "$(as -- sh -c 'echo $HOME $USER')" "$(getent passwd chats | cut -d: -f6) chats"

# git, as the app asks it: variables by the input, the program as the chats' user (chats-user.ts, "asking"). The
# repository is open to the person too, as the access list of Projects has it on a Mac.
asked() { printf 'GIT_OPTIONAL_LOCKS=0\nMADE_UP=a b\n\n' | me python3 -I /programs/as-chats.py --socket /run/ask/ask --in "$1" -- /bin/sh -c 'while IFS= read -r v && [ -n "$v" ]; do export "$v"; done; exec "$@"' sh "${@:2}"; }
as -- sh -c 'git init -q -b work repo && cd repo && git remote add origin https://github.com/acme/shop.git && printf "#!/bin/sh\nid -un >> /shared/repo/ran\n" > /shared/repo/watch && chmod 755 /shared/repo/watch && git config core.fsmonitor /shared/repo/watch && chmod -R a+rwX .'
check "git refuses the person in a repository of the chats" "$(me git -C /shared/repo status 2>&1 | grep -c 'dubious ownership')" 1
check "asked as the chats' user, it answers" "$(asked / git -C /shared/repo symbolic-ref --short HEAD) $(asked / git -C /shared/repo config --get remote.origin.url)" "work https://github.com/acme/shop.git"
check "with the variables that came by the input" "$(asked / /usr/bin/env | grep -c '^MADE_UP=a b$')" 1
asked / git -C /shared/repo status >/dev/null 2>&1
check "a program a chat wrote in its git settings runs as the chats' user, never as the person" "$(sort -u /shared/repo/ran)" chats

# What the manager is given for a look (chats-user.ts, "give"): the person's folder, open to the chats' group for reading.
mkdir -p /place/for-chats && chown me:chats /place/for-chats && chmod 2750 /place/for-chats
me sh -c 'mkdir -m 750 /place/for-chats/look && printf plan > /place/for-chats/look/plan.aitrack && chmod 640 /place/for-chats/look/plan.aitrack'
check "the manager reads what it is given" "$(as -- cat /place/for-chats/look/plan.aitrack)" plan
check "and changes nothing of it" "$(as -- sh -c '(echo x >> /place/for-chats/look/plan.aitrack || touch /place/for-chats/look/more || rm -f /place/for-chats/look/plan.aitrack) 2>/dev/null || echo refused')" refused
check "somebody else cannot read it" "$(setpriv --reuid=other --regid=other --init-groups cat /place/for-chats/look/plan.aitrack 2>/dev/null || echo refused)" refused

chmod 666 /run/ask/ask
check "somebody else gets nothing, also with the socket open" "$(setpriv --reuid=other --regid=other --init-groups python3 -I /programs/as-chats.py --socket /run/ask/ask -- id -un 2>/dev/null || echo refused)" refused
check "nor does a chat" "$(as -- python3 -I /programs/as-chats.py --socket /run/ask/ask -- id -un 2>/dev/null || echo refused)" refused
chmod 600 /run/ask/ask
check "it does not start as root" "$(python3 -I /programs/starter.py "$(id -u me)" --listen /tmp/x 2>/dev/null || echo refused)" refused

# Stopping, as the app does it.
me python3 -I /programs/as-chats.py --socket /run/ask/ask --in /shared -- sh -c 'sleep 901 & (trap "" TERM; sh -c "sleep 902; :") & wait' & sleep 1
check "a chat with programs of its own is at work" "$([ "$(count chats 'sleep 90')" -ge 3 ] && echo yes)" yes
asker="$(one me 'as-chats.py')"
check "the person cannot signal the chat directly" "$(me sh -c "kill $(one chats 'sleep 901') 2>/dev/null || echo refused")" refused
me sh -c "kill -TERM $asker"; sleep 4
check "stopped, nothing of it is left" "$(count chats 'sleep 90')" 0
me python3 -I /programs/as-chats.py --socket /run/ask/ask --in /shared -- setsid sleep 903 & sleep 1
me python3 -I /programs/as-chats.py --socket /run/ask/ask --in /shared -- sh -c 'setsid sleep 904 & sleep 0.2' ; sleep 0.5
check "one that left its group runs on" "$(count chats 'sleep 904')" 1
check "end-all answers" "$(as --end-all 2>/dev/null)" '{"ended": true}'
check "and nothing of the chats' user is left" "$(count chats 'sleep 90')" 0
check "the person's own programs go on" "$(count me 'sleep 300')" 1

# Taking it back: the person has the folder as before.
check "the person reads what the chat made" "$(cat /shared/by-chat; chown -R me:me /shared; chmod 700 /shared; me cat /shared/by-chat)" "made
made"
[ "$failed" = 0 ] && echo "All as it should be." || echo "Something is wrong."
exit $failed
