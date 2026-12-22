# Cloud security

The cloud version lets a phone and other computers make a computer run AI chats with full access.
The design keeps the hub, the one part on the internet, from being able to do that by itself.

## What protects what

| threat | what stops it |
|--------|---------------|
| The hub is taken over | It cannot make a computer run anything: commands are signed by the sending device and checked by the computer against keys **it** trusts. It cannot add a key to that list either: a new key is trusted only when the person types, on that computer, the code the new device shows (made from the device's own key, 80 bits, so the hub cannot offer another key for it), or by an approval signed by a key the computer already trusts. What it can do: delay or drop messages (a revocation too), read what it stores, and **show the phone a false board or conversation**, because documents and events are not signed or encrypted yet. |
| A session token is stolen | It allows reading the projects' events and documents (until it expires, 12 hours, or the device is revoked). It does not allow sending a command: the hub checks that a command is signed by the session's own device, and the computer checks it again. |
| A phone or laptop is lost | Revoke it from another device: the hub ends its sessions and streams and takes nothing from it any more, and the computers that are connected drop its key and every key it approved. A computer that was off then keeps the key in its own list (the hub refuses it all the same): run `aitrack cloud untrust <id>` there. Keys on phones live in the Secure Enclave / Android Keystore and are not exportable. |
| A captured envelope is sent again | Each has a unique id and expires within 5 minutes; verifiers remember ids until they expire. |
| A high-risk command (raising a chat's access) | Only from a *strong* key: one that asks for Face ID or a fingerprint every time it signs. A key that is not strong cannot approve one that is. |
| Someone registers devices | Registration is rate limited per address; a new device waits (10 minutes) until an active device approves it with the code on the new device's screen. The first device needs the one-time setup code the hub writes to its data folder. |
| Its settings on a computer are changed | `trust.json` and `policy.json` are read again before each command, so taking a key out or allowing less counts at once, without a restart. A policy file that cannot be read allows nothing but a ping. |
| A chat is tricked (prompt injection) or makes a mistake | Not the hub's job: see the plan (a separate macOS user for chats, a narrow GitHub token, protected `main`, no production secrets on the computer). |

## The hub

- Go standard library only: no third-party code on the internet-facing part. Tests and `govulncheck` run locally: `npm run test:hub`, `npm run audit:hub` (no CI runners).
- Runs as a static binary on a distroless, non-root image with a read-only root file system and no
  capabilities, behind Caddy (HTTPS). Only Caddy's ports are open; SSH is reached through a private
  network (Tailscale), not the internet.
- Data in plain files under one folder (0700/0600): events and document revisions are only appended;
  devices and projects are written whole and renamed into place. An audit log records sign-ins,
  approvals, revocations and commands (who, what, from where), never a token or the setup code.
- Limits: request size (1 MB, events 4 MB, documents 8 MB), 500 events per request, 64 KB per event,
  rate limits per address (open endpoints) and per device, 200 waiting commands per device,
  security headers (CSP `default-src 'none'`, `nosniff`, `DENY` framing, `no-store`, HSTS behind TLS).

## Not done yet

- **End-to-end encryption and signatures** of events and documents: today the hub (and so its
  operator) can read them and change what the phone shows. Planned: content encrypted and signed on
  the devices, the hub sees only numbers and times.
- **Catching up on approvals and revocations** made while a computer was off.
- **Passkeys** for signing in from a browser on the final domain (`aitrackingsystem.com`).
- **Strong keys on the phone** (the Kotlin app makes a Secure Enclave / Keystore key that asks for
  biometrics): designed, see `mobile/`.
- **A separate macOS user** for chats, and a computer-side limit on folders and access.
- **Pinning base images by digest** in `hub/Dockerfile` and `deploy/compose.yaml`.

Report a vulnerability: see `SECURITY.md`.
