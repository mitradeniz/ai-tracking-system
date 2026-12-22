# Cloud protocol (v1)

How the hub, the computers (nodes) and the apps talk. The hub is a thin relay written in Go with the
standard library only (`hub/`); the rest is TypeScript (`packages/core/src/cloud.ts`,
`packages/server/src/cloud/`) and Kotlin (`mobile/`).

## Keys and device ids

Every device has an ECDSA P-256 key pair. The private key never leaves the device: WebCrypto
non-extractable keys in a browser, Secure Enclave on iOS, Android Keystore, a 0600 file
(`~/.aitrack/cloud/device.json`) on a computer.

A device's **id** (`kid`) is `d_` followed by the first 22 base64url characters of SHA-256 over the
uncompressed public point (`0x04 ‖ x ‖ y`). Public keys travel as JWK: `{"kty":"EC","crv":"P-256","x":…,"y":…}`.

A device's **code** is what a person types to approve it: the first 80 bits of the same hash in
Crockford's base32, in fours (`ZB67-5247-BFSA-60HD`). Each device works it out from its own key and
shows it; the approving side works it out from the key it is about to approve and compares it with
what the person typed. The hub never makes or sends a code: one that comes from the hub proves nothing.

## Envelope

Everything that makes a device do something is an envelope signed by the sender:

```json
{ "v": 1, "alg": "ES256", "kid": "d_…", "payload": "<base64url of the UTF-8 JSON payload>", "sig": "<base64url of r‖s>" }
```

- The signature is ECDSA P-256 with SHA-256 over the ASCII bytes of `aitrack-v1.` followed by the
  `payload` string exactly as sent. Nothing is re-serialized, so every language checks the same bytes.
- `sig` is the raw 64-byte `r‖s` (WebCrypto's form). Platform APIs that give DER (iOS, Android, Java)
  convert it.
- Payload:

```json
{ "typ": "command", "jti": "<random, 16+ chars>", "iat": 1800000000000, "exp": 1800000060000, "aud": "d_…", "body": { } }
```

| field | meaning |
|-------|---------|
| `typ` | `auth`, `command`, `device.trust`, `device.revoke` |
| `jti` | unique id: an envelope is accepted once |
| `iat`, `exp` | epoch milliseconds; at most 5 minutes apart; `iat` at most 1 minute ahead of the verifier's clock |
| `aud` | who it is for: a device id (`command`), the hub's id (`auth`), `*` (`device.trust`, `device.revoke`) |
| `body` | a JSON object |

A verifier checks, in order: shape, that the signer is a key it trusts, that the key matches its id,
the signature, the type, the audience, the times, and that the `jti` was not seen before. Test
vectors shared by every implementation: `protocol/vectors/envelope.json`.

## Commands

`body`: `{"project": "<hub project id>", "action": "<action>", "args": { … }}`.

| action | args | risk |
|--------|------|------|
| `ping` | | low |
| `task.run` | `task` | low |
| `task.reply` | `task`, `text` | low |
| `task.handBack` | `task` | low |
| `run.stop`, `stop.all` | | low |
| `manager.stop` | `then`: `leave`, `again`, `answer` | low |
| `manager.message` | `text`: written to the project's manager as the person | low |
| `access.set` | `access` | **high**: only from a *strong* key (one that asks for Face ID or a fingerprint each time it signs) |

A computer runs a command only if it is signed by a key **it** trusts (`~/.aitrack/cloud/trust.json`),
is for it, is valid, was not seen before, and its own policy allows it (`~/.aitrack/cloud/policy.json`,
default: every low action). The outcome goes back to the sender and into the computer's own log
(`~/.aitrack/cloud/commands.jsonl`).

## Trust

- The hub keeps a device registry (who may sign in). Computers keep their **own** list of keys they
  take commands from; the hub cannot change it.
- A computer trusts a key when the person adds it on that computer (`aitrack cloud approve <code>` /
  `aitrack cloud trust <code>`, with the code on the other device's screen), or when an
  approval (`device.trust`) is signed by a key it already trusts. A key that is not strong cannot
  bring in a strong one. A revocation signed by a trusted key drops the key and every key it brought in.
- An id, a name or a state in the hub's device list is the hub's word: whoever reads the list works the
  id out from the key.

## Documents a computer publishes

The hub stores documents per project without reading them. A computer publishes, when they change:

- `board`: `{v, project: {id, name}, counts, tasks: [{id, title, status, agent?, reason?, last?}]}`,
  computed by the app's own rules (`packages/core`), so the phone shows the board without them.
- `manager`: `{v, enabled, provider, running, live?, log: [{id, state, trigger, startedAt, endedAt?, message?, reply?, summary?, error?}], left}`.
- `plan`: the plan itself (next step). Its full history is kept; other documents keep their last 10 revisions.

## HTTP API (prefix `/v1`)

Sign-in gives a session token (12 hours); send it as `Authorization: Bearer <token>`.

| method and path | who | what |
|-----------------|-----|------|
| `GET /health` | anyone | `{ok, hub, version}` |
| `POST /devices` | anyone (rate limited) | register `{name, kind: node\|app\|browser, jwk, strong?, setupCode?}`. With the setup code (first device only): active owner. Otherwise pending until `pairUntil` (10 minutes) |
| `POST /auth/challenge` | active device | `{kid}` → `{challenge}` (1 minute) |
| `POST /auth/session` | active device | `{envelope}` of type `auth` for the hub's id with `{challenge}` → `{token, exp}` |
| `DELETE /auth/session` | session | sign out |
| `GET /devices` | session | the registry, with each approval and revocation envelope |
| `POST /devices/approve` | session | `{envelope}` of type `device.trust` signed by the session's device; must match the key, kind and strength that registered |
| `POST /devices/revoke` | session | `{envelope}` of type `device.revoke`; the last active device cannot be revoked |
| `GET /projects`, `PUT /projects/{id}` | session | list; create or rename `{name}` (`id`: `[a-z0-9][a-z0-9-]{0,63}`, the plan's `project.id`) |
| `POST /projects/{id}/events` | session | `{events: [{oid, event}]}` (≤ 500, each ≤ 64 KB); numbered in arrival order; the same `oid` from the same device is kept once |
| `GET /projects/{id}/events?after=&limit=` | session | `{events: [{seq, at, origin, oid, event}], last}` |
| `GET /projects/{id}/docs/{name}` (`?rev=`) | session | `{rev, at, by, body}` |
| `PUT /projects/{id}/docs/{name}` | session | `{base, body}`: a new revision on top of `base`; `409 {rev}` if another came first |
| `GET /projects/{id}/docs/{name}/history` | session | revisions, newest first, without bodies |
| `GET/POST/DELETE /projects/{id}/leases/{name}` | session | the lead lease: `POST {ttlMs ≤ 60000}` takes or renews; `409` with the holder; `epoch` goes up when the holder changes |
| `POST /commands` | session | `{envelope}` signed by the session's device for an active device; queued until it expires |
| `GET /commands/{jti}` | sender or target | `waiting`, `delivered`, `done` with its result |
| `POST /commands/{jti}/result` | target | `{ok, detail}`, once |
| `GET /stream?projects=a,b&after=a:12,b:40` | session | server-sent events (below) |

## Stream

`GET /v1/stream` stays open (a comment every 25 seconds). Events after each cursor come first, then
what happens; commands waiting for the device come right after `hello`.

| event | data |
|-------|------|
| `hello` | `{kid, hub, at}` |
| `event` | `{project, seq, at, origin, oid, event}` |
| `doc` | `{project, name, rev, at, by}` |
| `command` | `{envelope}` (only to its target) |
| `result` | `{jti, from, ok, detail, at}` (only to the sender) |
| `device` | `{kid, state, envelope}` approvals and revocations, for computers to check against their own trust |
| `lease` | `{project, name, holder, until, epoch}` |

A client that falls behind is disconnected and comes back with its cursors.
