#!/bin/bash
# Tries with two real users that macos/chats-user keeps them apart: in a container, so that no user is made on this
# computer. It needs Docker. What only macOS has (launchd's socket, access lists, the login session) is not tried here.
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
docker run --rm --network none -v "$root/macos/chats-user:/programs:ro" -v "$root/examples:/examples:ro" -v "$root/scripts/trial/chats-user/inside.sh:/inside.sh:ro" \
  python:3.12-slim bash /inside.sh
