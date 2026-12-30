#!/bin/bash
# Tries with real users that macos/chats-user keeps them apart: in containers, so that no user is made on this computer.
# It needs Docker. "inside.sh" tries the way to the chats' user; "manager.sh" the app itself with the manager's user, the
# chats' and the person's. What only macOS has (launchd's socket, its access lists, the login session) is not tried here.
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
here="$root/scripts/trial/chats-user"
# git, Python and access lists as well: the image has none.
image="$(printf 'FROM node:22-slim\nRUN apt-get update -qq && apt-get install -qq -y --no-install-recommends git python3 acl >/dev/null\n' | docker build -q -t aitrack-trial-chats-user -)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
"$root/node_modules/.bin/esbuild" "$here/manager.ts" --bundle --platform=node --format=esm --target=node22 --log-level=error --outfile="$out/manager.mjs" \
  --banner:js="import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);"
chmod -R a+rX "$out"
try() { docker run --rm --init --network none -v "$root/macos/chats-user:/programs:ro" -v "$root/examples:/examples:ro" -v "$here:/trial:ro" -v "$out:/app:ro" "$image" bash "/trial/$1"; }
try inside.sh > "$out/inside.log" 2>&1 & first=$!
try manager.sh > "$out/manager.log" 2>&1 & second=$!
failed=0
wait "$first" || failed=1
wait "$second" || failed=1
echo "== the way to the chats' user"; cat "$out/inside.log"
echo "== the manager apart from the chats"; cat "$out/manager.log"
exit $failed
