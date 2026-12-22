# Cloud security

The cloud version lets a phone and other computers make a computer run AI chats with full access.
The design keeps the hub, the one part on the internet, from being able to do that by itself.

## What protects what

| threat | what stops it |
|--------|---------------|
| The hub is taken over | It cannot make a computer run anything: commands are signed by the sending device and checked by the computer against keys **it** trusts. It cannot add a key to that list either: a new key is trusted only when the person types, on that computer, the code the new device shows (made from the device's own key, 80 bits, so the hub cannot offer another key for it), or by an approval signed by a key the computer already trusts. It cannot read tasks, conversations or commands, nor show the phone a false board: content is encrypted for the devices the person approved and signed by the computer that wrote it. What it can do: delay or drop messages (a revocation too), hold back news (the phone shows when the board was written), see who, when and how much, and tell two computers that each of them manages a project. |
| A session token is stolen | It gives the hub's own view: closed content, sizes and times (until it expires, 12 hours, or the device is revoked). It does not allow reading content or sending a command: the hub checks that a command is signed by the session's own device, and the computer checks it again. |
| A phone or laptop is lost | Revoke it from another device: the hub ends its sessions and streams and takes nothing from it any more, and computers drop its key and every key it approved, at once or when they are next on. What is published from then on is encrypted with a new key that it does not get; what it could read before, it may have kept. Keys on phones live in the Secure Enclave / Android Keystore and are not exportable. |
| A captured envelope is sent again | Each has a unique id and expires within 5 minutes; verifiers remember ids until they expire. A computer writes a command's id down before it runs it, so a restart does not make it run again. An old approval sent again does not bring back a device that was taken out since. |
| A high-risk command (raising a chat's access) | Only from a *strong* key: one that asks for Face ID or a fingerprint every time it signs. A key that is not strong cannot approve one that is. |
| An answer from the phone reaches another question than the person read (the hub holds it back, or a chat changes its question meanwhile) | An answer names its question by an id made from what was asked, with which options and when. The computer compares it with what waits now and does nothing when it is gone; of two answers that come at once, the second finds the question closed. |
| An answer gives a chat more than it has ("yes" to a command it may not run, the full access warning) | Marked `strong` by the computer: only from a *strong* key, like raising a chat's access, and offered only with exactly what it allows. Whether a key is strong is what this computer noted when it was approved, not what the command says. Words from the phone or from a chat never pick an option in a Terminal window: a text with the app's own mark for that is refused, in `task.answer` and in `task.reply`. |
| A chat writes a harmless question whose option does something else (presses *Yes* in its own Terminal window, asks for more than it says, hides a part with invisible characters) | A window's options are offered only when the app reads that very question, option by option, in the window. The right that is asked for stands on a line of its own; when a part of it is cut, hidden or taken out, no option is offered. Changing what an option tells the chat gives the question another id. |
| A chat writes a password, a key or a folder into its words | They go to the phone closed, so the hub cannot read them; before that, what looks like one is taken out of the board (`words.ts`). It is found by how it looks, so not every one is. The conversation with the manager is not cleaned: it is the person's own. |
| Someone registers devices | Registration is rate limited per address; a new device waits (10 minutes) until an active device approves it with the code on the new device's screen. The first device needs the one-time setup code the hub writes to its data folder. |
| Its settings on a computer are changed | `trust.json` and `policy.json` are read again before each command, so taking a key out or allowing less counts at once, without a restart. A policy file that cannot be read allows nothing but a ping, and a command that came with a later version is taken only when the file names it. |
| A chat is tricked (prompt injection) or makes a mistake | Not the hub's job: see the plan (a separate macOS user for chats, a narrow GitHub token, protected `main`, no production secrets on the computer). Until then a chat with full access can read this computer's keys (`~/.aitrack/cloud`) like any program of the same user, and act as this computer towards devices that trust it. |

## The hub

- Go standard library only: no third-party code on the internet-facing part. Tests and `govulncheck` run locally: `npm run test:hub`, `npm run audit:hub` (no CI runners).
- Runs as a static binary on a distroless, non-root image with a read-only root file system and no
  capabilities, behind Caddy (HTTPS). Only Caddy's ports are open; SSH is reached through a private
  network (Tailscale), not the internet.
- Data in plain files under one folder (0700/0600): events and document revisions are only appended;
  devices and projects are written whole and renamed into place. An audit log records sign-ins,
  approvals, revocations and commands (who, what, from where), never a token or the setup code.
- Limits: request size (1 MB, events 4 MB, documents 8 MB), 500 events per request, 64 KB per event,
  images 8 MB, a day at most and 200 at a time,
  rate limits per address (open endpoints) and per device, 200 waiting commands per device,
  security headers (CSP `default-src 'none'`, `nosniff`, `DENY` framing, `no-store`, HSTS behind TLS).

## Not done yet

- **What the hub still sees**: device names, project ids (from the plan's `project.id`), document names,
  sizes and times, and that an image went with a command (its size, not what it shows).
- **Gaps in the events** a device sends are not noticed yet (`seq` is there for it).
- **The computer's keys in the Keychain** instead of a file only its user can read.
- **An outside review** of the protocol before anybody else's data goes through a hub.
- **Passkeys** for signing in from a browser on the final domain (`aitrackingsystem.com`).
- **Strong keys on the phone** (the Kotlin app makes a Secure Enclave / Keystore key that asks for
  biometrics): designed, see `mobile/`.
- **A separate macOS user** for chats, and a computer-side limit on folders and access.
- **Pinning base images by digest** in `hub/Dockerfile` and `deploy/compose.yaml`.

Report a vulnerability: see `SECURITY.md`.
