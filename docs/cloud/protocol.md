# Cloud protocol (v1)

How the hub, the computers (nodes) and the apps talk. The hub is a thin relay written in Go with the
standard library only (`hub/`); the rest is TypeScript (`packages/core/src/cloud.ts`, `seal.ts`,
`packages/server/src/cloud/`) and Kotlin (`mobile/`). What the hub stores and carries is closed to it.

## Keys and device ids

Every device has an ECDSA P-256 key pair. The private key never leaves the device: WebCrypto
non-extractable keys in a browser, Secure Enclave on iOS, Android Keystore, a 0600 file
(`~/.aitrack/cloud/device.json`) on a computer.

A device's **id** (`kid`) is `d_` followed by the first 22 base64url characters of SHA-256 over the
uncompressed public point (`0x04 ‖ x ‖ y`). Public keys travel as JWK: `{"kty":"EC","crv":"P-256","x":…,"y":…}`.

Every device has a second P-256 key pair, for encryption (ECDH). Its public key is stated in a record
(below) signed with the first: `device.enc`, body `{enc: <JWK>}`. A device sends it when it registers;
whoever encrypts to a device takes the key only from a record that the device's own signing key signed.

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

A `device.trust` or `device.revoke` envelope kept by the hub is also taken after it expired (a computer
that was off): see Trust.

## Records

A record is a signed statement without an expiry; it never makes anybody do something. It has an
envelope's shape, its signature covers `aitrack-rec-v1.` + `payload`, and its payload is
`{typ, iat, body}`. A record never passes for an envelope, nor an envelope for a record.

| `typ` | body |
|-------|------|
| `device.enc` | `{enc}`: the signer's encryption key |
| `key.grant` | `{project, key, to, box}`: the signer's content key of a project, for device `to` |
| `result` | `{cmd, box}`: how the command with id `cmd` went |

## Boxes: for one device

`{epk, n, c}`: an ephemeral P-256 public key, a 12-byte nonce and AES-256-GCM ciphertext with its tag
(base64url). The key is HKDF-SHA256 (32 zero bytes as salt) of the ECDH secret of `epk` and the
receiver's encryption key, with this `info`, which is also the additional data:

```
<context>\n<purpose>\n<from kid>\n<to kid>\n<epk.x>\n<epk.y>
```

| what | context | purpose |
|------|---------|---------|
| a command's content | `aitrack-box-v1` | `command` |
| a result `{ok, detail}` | `aitrack-box-v1` | `result:<command jti>` |
| a content key (32 bytes) | `aitrack-grant-v1` | `<project>\n<key id>` |

A box taken out of one message opens in no other: who sent it, to whom and what for are part of its key.

## Content: for the devices a computer trusts

Events and documents are stored as `{v: 1, kid, key, n, c, sig}`. The writer encrypts
`{at, seq, body}` (JSON) with AES-256-GCM under its content key `key`; the additional data is

```
aitrack-seal-v1\n<project>\n<slot>\n<kid>\n<key>\n<n>
```

with slot `doc:<name>` or `event:<oid>`, and `sig` is its signature over that text, a newline and `c`.
So content opens only where it was written, and a reader (who has the key too) cannot write in the
writer's name. `seq` grows with each content a device writes to a place: an older one put back in its
place is refused by a reader that saw the newer one, and `at` is shown to the person.

Each device has its own content key per project. It gives it to every device it trusts (`key.grant`
records, kept by the hub) and makes a new one when one of them is no longer trusted.

Test vectors for records, boxes, content and files: `protocol/vectors/seal.json`.

## Files: an image that goes with a command

An image is too large for a command. The sender closes it with a new 32-byte key, used once, and puts
`{n, c}` on the hub under a random id (32 hex characters): AES-256-GCM, with the additional data

```
aitrack-file-v1\n<project>\n<file id>\n<n>
```

`{"file": <id>, "key": <key>}` travels in the command's box (or in a result's, for an image the phone asks
for). There is no signature on it: the key comes in a box from the device that closed it, and nothing else
opens with that key, for that project and id. Whoever takes the file deletes it; the hub drops it after a
day. What a file is, the computer reads from its bytes (PNG, JPEG, GIF, WebP: anything else is refused).

## Commands

The envelope's `body` is `{"box": …}`; in the box:
`{"project": "<hub project id>", "action": "<action>", "args": { … }}`.

| action | args | risk |
|--------|------|------|
| `ping` | | low |
| `task.run` | `task` | low |
| `task.reply` | `task`, `text` | low |
| `task.handBack` | `task` | low |
| `run.stop`, `stop.all` | | low |
| `manager.stop` | `then`: `leave`, `again`, `answer` | low |
| `manager.message` | `text`, `images?`: written to the project's manager as the person | low |
| `manager.edit` | `id`, `text`, `images?`: changes a message the manager has not answered (one it is reading: its look starts over) | low |
| `manager.unsend` | `id`: takes back a message it has not read | low |
| `manager.image` | `id`: puts an image of the conversation on the hub for the asker; the result's `detail` is `{"file", "key"}` | low |
| `access.set` | `access` | **high**: only from a *strong* key (one that asks for Face ID or a fingerprint each time it signs) |

`images` is a list of at most 6: `{"file", "key"}` for a new image (see *Files*), `{"id"}` for one the
message already had.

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
- The hub keeps approvals and revocations. A computer that was off takes them later, in the order they
  were signed (`iat`), each checked the same way. It remembers when a key was taken out, by a
  revocation or by the person: an approval signed before that never brings the key back.
- A phone trusts the computer whose code the person typed on it, and the devices that one approved.
- An id, a name or a state in the hub's device list is the hub's word: whoever reads the list works the
  id out from the key.

## Which computer manages a project

The manager and automatic dispatch of a project run on the device that holds its `lead` lease: taken for
30 seconds, renewed every 10. A device stops 5 seconds before its lease runs out, by the wall clock and
by a clock that never goes back. Without the hub, a computer goes on only when no other device asked for
the lease in the last day (the hub names them as `seekers`). Only the lead publishes the project's
documents; events come from the computer they happened on.

## Documents a computer publishes

Closed as above. A computer publishes, when they change:

- `board`: `{v, project: {id, name}, counts, tasks: [{id, title, status, agent?, reason?, last?}]}`,
  computed by the app's own rules (`packages/core`), so the phone shows the board without them.
- `manager`: `{v, enabled, provider, running, live?, log: [{id, state, trigger, startedAt, endedAt?, message?, reply?, summary?, error?}], left, queued?}`; a run has `messages: [{id, text, at, images?, edited?, brief?}]`, and `queued` lists the messages it has not read.
- `plan`: the plan itself (next step). Its full history is kept; other documents keep their last 10 revisions.

## HTTP API (prefix `/v1`)

Sign-in gives a session token (12 hours); send it as `Authorization: Bearer <token>`.

| method and path | who | what |
|-----------------|-----|------|
| `GET /health` | anyone | `{ok, hub, version}` |
| `POST /devices` | anyone (rate limited) | register `{name, kind: node\|app\|browser, jwk, enc, strong?, setupCode?}` (`enc`: its `device.enc` record). With the setup code (first device only): active owner. Otherwise pending until `pairUntil` (10 minutes) |
| `POST /auth/challenge` | active device | `{kid}` → `{challenge}` (1 minute) |
| `POST /auth/session` | active device | `{envelope}` of type `auth` for the hub's id with `{challenge}` → `{token, exp}` |
| `DELETE /auth/session` | session | sign out |
| `GET /devices` | session | the registry, with each approval and revocation envelope |
| `POST /devices/approve` | session | `{envelope}` of type `device.trust` signed by the session's device; must match the key, kind and strength that registered |
| `POST /devices/revoke` | session | `{envelope}` of type `device.revoke`; the last active device cannot be revoked |
| `GET /projects`, `PUT /projects/{id}` | session | list; create or rename `{name}` (`id`: `[a-z0-9][a-z0-9-]{0,63}`, the plan's `project.id`) |
| `POST /projects/{id}/events` | session | `{events: [{oid, event}]}` (≤ 500, each ≤ 128 KB, closed by the sender: anything else is refused); numbered in arrival order; the same `oid` from the same device is kept once |
| `GET /projects/{id}/events?after=&limit=` | session | `{events: [{seq, at, origin, oid, event}], last}` |
| `GET /projects/{id}/docs/{name}` (`?rev=`) | session | `{rev, at, by, body}` |
| `PUT /projects/{id}/docs/{name}` | session | `{base, body}`: a new revision on top of `base`, closed by the sender; `409 {rev}` if another came first |
| `GET /projects/{id}/docs/{name}/history` | session | revisions, newest first, without bodies |
| `PUT/GET/DELETE /projects/{id}/files/{file}` | session | a closed file `{n, c}` (≤ 8 MB, kept for a day, an id used once; `507` when 200 files or 256 MB wait) |
| `POST /projects/{id}/keys` | session | `{grants}`: `key.grant` records signed by the session's device, each for an active device |
| `GET /projects/{id}/keys` (`?given=1`) | session | the grants for this device; or which key it gave to whom |
| `GET/POST/DELETE /projects/{id}/leases/{name}` | session | the lead lease: `POST {ttlMs ≤ 60000}` takes or renews; `409` with the holder; `epoch` goes up when the holder changes; `seekers`: other devices that asked in the last minute (`GET ?seek=1` counts as asking) |
| `POST /commands` | session | `{envelope}` signed by the session's device for an active device; queued until it expires |
| `GET /commands/{jti}` | sender or target | `waiting`, `delivered`, `done` with its result |
| `POST /commands/{jti}/result` | target | `{record}`: a `result` record, once |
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
| `result` | `{jti, from, record, at}` (only to the sender) |
| `key` | `{project, from, key}`: a content key was given to this device |
| `device` | `{kid, state, envelope}` approvals and revocations, for computers to check against their own trust |
| `lease` | `{project, name, holder, until, epoch}` |

A client that falls behind is disconnected and comes back with its cursors.
