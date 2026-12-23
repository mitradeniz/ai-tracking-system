#!/bin/bash
# Turns a new Ubuntu 24.04 server into the hub. Do not paste this file as the server's launch script:
# Lightsail runs that with sh, and this needs bash. Paste the few lines in docs/cloud/deploy.md, which
# fetch this file and run it with bash; or run it on the server, with your own host name:
#
#   sudo HUB_HOST=hub.example.com bash server-setup.sh
#
# It can run again: it brings what is there up to date and leaves the hub's data alone. On a server that has
# the hub, sudo aitrack-hub-update does that, with the host name it was set up with.
#
# It installs Docker from Ubuntu's own packages (so security updates come by themselves), fetches this
# public repository, builds the hub and starts it behind Caddy, which gets the HTTPS certificate once
# the host name points at this server.

# This line has to work in every sh. It does not start itself again with bash: inside another script
# (a launch script) $0 is that script, and all of it would run twice.
[ -n "${BASH_VERSION:-}" ] || { echo "This needs bash, not sh: sudo HUB_HOST=hub.example.com bash server-setup.sh. As a launch script, paste the lines in docs/cloud/deploy.md instead." >&2; exit 1; }
set -euo pipefail

# The hub's host name: its DNS A record is this server. Only the person knows it, so nothing starts without it.
if [ -z "${HUB_HOST:-}" ]; then
  cat >&2 <<'TEXT'
The hub's host name is missing. Nothing was changed. Run it again with your own in place of hub.example.com:
  sudo HUB_HOST=hub.example.com bash server-setup.sh
In a launch script, put this line before the one that fetches this file:
  export HUB_HOST=hub.example.com
Is the hub on this server already? This brings it up to date and keeps its host name:
  sudo aitrack-hub-update
TEXT
  exit 1
fi
REPO="${REPO:-https://github.com/mitradeniz/ai-tracking-system.git}"
BRANCH="${BRANCH:-cloud}"
DIR="${DIR:-/opt/aitrack}"

[ "$(id -u)" = 0 ] || { echo "Run it as root (sudo)." >&2; exit 1; }
[[ "$HUB_HOST" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || { echo "Not a host name: $HUB_HOST" >&2; exit 1; }
exec > >(tee -a /var/log/aitrack-setup.log) 2>&1
echo "== $(date -u +%FT%TZ) hub $HUB_HOST"

export DEBIAN_FRONTEND=noninteractive
# On its first start the server may be updating itself: wait for that.
apt_get() { apt-get -o DPkg::Lock::Timeout=600 -y "$@"; }
apt_get update
apt_get install docker.io docker-compose-v2 docker-buildx git unattended-upgrades

# Security updates every day, and a restart at 02:30 UTC when one needs it (the hub starts again by itself).
cat >/etc/apt/apt.conf.d/52aitrack-upgrades <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "02:30";
CONF

# Building needs more memory than running: 2 GB of swap for small servers.
if ! swapon --show --noheadings | grep -q .; then
  if [ ! -f /swapfile ]; then
    fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null
  fi
  swapon /swapfile && { grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab; } || echo "No swap: going on without."
fi

if [ -d "$DIR/.git" ]; then
  git -C "$DIR" fetch --depth 1 origin "$BRANCH"
  git -C "$DIR" checkout -q --force FETCH_HEAD
else
  git clone --quiet --depth 1 --branch "$BRANCH" "$REPO" "$DIR"
fi
printf 'HUB_HOST=%s\nHUB_VERSION=%s\n' "$HUB_HOST" "$(git -C "$DIR" rev-parse --short HEAD)" >"$DIR/deploy/hub.env"

# Two commands for later: the code of the first device, and bringing the hub up to date.
cat >/usr/local/bin/aitrack-hub-code <<CONF
#!/bin/sh
exec docker compose -f $DIR/deploy/compose.yaml --env-file $DIR/deploy/hub.env exec -T hub /aitrack-hub -setup-code
CONF
cat >/usr/local/bin/aitrack-hub-update <<CONF
#!/bin/sh
HUB_HOST='$HUB_HOST' BRANCH='$BRANCH' REPO='$REPO' DIR='$DIR' exec bash $DIR/deploy/server-setup.sh
CONF
chmod 755 /usr/local/bin/aitrack-hub-code /usr/local/bin/aitrack-hub-update

compose() { docker compose -f "$DIR/deploy/compose.yaml" --env-file "$DIR/deploy/hub.env" "$@"; }
# The newest Go and the newest Caddy, not the ones this server fetched last time. When that or the build fails, the
# script ends here, and the hub that runs goes on.
compose build --pull hub
compose pull caddy
compose up -d --remove-orphans
docker image prune -f >/dev/null

for _ in $(seq 30); do
  if compose exec -T hub /aitrack-hub -healthcheck http://127.0.0.1:8080/v1/health; then
    echo "The hub runs. Its code for the first device: sudo aitrack-hub-code"
    exit 0
  fi
  sleep 2
done
echo "The hub did not start:"
compose logs --tail 50 hub
exit 1
