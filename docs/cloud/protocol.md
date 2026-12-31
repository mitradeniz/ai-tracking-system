# Cloud protocol (v1)

How the hub, the computers (nodes) and the apps talk. The hub is a thin relay written in Go with the
standard library only (`hub/`); the rest is TypeScript (`packages/core/src/cloud.ts`, `seal.ts`,
`packages/server/src/cloud/`) and Kotlin (`mobile/`). What the hub stores and carries is closed to it.

## Keys and device ids

Every device has an ECDSA P-256 key pair to sign with. The private key never leaves the device: WebCrypto
non-extractable keys in a browser, Secure Enclave on iOS, Android Keystore; on a computer the Mac's
Keychain (the desktop app) or a 0600 file, `~/.aitrack/cloud/device.json` (Linux, `aitrack` without the
app). See [where a computer keeps its keys](security.md#where-a-computer-keeps-its-keys).

A phone's *strong* key is a device of its own: another `kid`, registered with `strong: true` and approved with its own
code. Its `enc` record may name the same encryption key as the phone's everyday key. It signs in for itself (the
hub takes a command, an approval or a revocation only in a session of the key that signed it) and, without a stream, asks for its
results with `GET /commands/{jti}`. See [the phone's two keys](security.md#the-phones-two-keys).

A device's **id** (`kid`) is `d_` followed by the first 22 base64url characters of SHA-256 over the
uncompressed public point (`0x04 ‖ x ‖ y`). Public keys travel as JWK: `{"kty":"EC","crv":"P-256","x":…,"y":…}`.

Every device has a second P-256 key pair, for encryption (ECDH). Its public key is stated in a record
(below) signed with the first: `device.enc`, body `{enc: <JWK>}`. A device sends it when it registers;
whoever encrypts to a device takes the key only from a record that the device's own signing key signed.
A computer keeps the first one it notes for a device: a device whose encryption key changes is paired again.
The private key is kept where the first one is, with one exception: on Android 12, and on a phone
updated from it until it is paired again, it is in the app's own folder, closed
with AES-256-GCM by a key in the Android Keystore, and in the app's memory while it is used
([why](security.md#android-12-the-encryption-key-is-in-the-app)). The signing key is in the Keystore on every version.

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
| `typ` | `auth`, `command`, `device.trust`, `device.revoke`, `project.remove`; for [the vault](#the-vault) `vault.release`, `vault.fill`, `vault.unlock`, `vault.read`, `vault.remove` |
| `jti` | unique id, 16 to 64 of `A–Z a–z 0–9 _ -`: an envelope is accepted once |
| `iat`, `exp` | epoch milliseconds; at most 5 minutes apart; `iat` at most 1 minute ahead of the verifier's clock |
| `aud` | who it is for: a device id (`command`), the hub's id (`auth`, `project.remove`, `vault.read`, `vault.remove`), the vault's service (`vault.release`, `vault.fill`, `vault.unlock`), `*` (`device.trust`, `device.revoke`) |
| `body` | a JSON object |

A verifier checks, in order: shape, that the signer is a key it trusts, that the key matches its id,
the signature, the type, the audience, the times, and that the `jti` was not seen before. Test
vectors shared by every implementation: `protocol/vectors/envelope.json`.

**One reading.** The hub, a computer and a phone each read a payload with another language's JSON reader, and
those differ in what they let pass. So a payload (a record's too) is taken only when it can be read in one way;
anything else is malformed, for all three:

- base64url without line breaks or `=`, in the one spelling the bytes have (bits of the last character that
  are no part of them are 0);
- UTF-8 without a byte order mark, one JSON object and nothing after it, at most 32 objects and lists deep;
- names in small letters `a–z`, at most 32 of them, and none twice in an object;
- numbers that are whole, not negative, at most 2^53 − 1, written as their digits (`1800000000000`, not `1.8e12`);
- no half of a character that takes two (`\ud83d` alone).

Other names than the ones described may be there and are passed over. The body of a `device.revoke`, of a
`device.trust` and of a `project.remove` is checked with the envelope: `kid` is a device's id; `project` is a
[project's id](#http-api-prefix-v1); `device` has its `kid`, which is the one its
key gives, a `jwk` that is a point on the curve, a `name`, a `kind` that is `node`, `app`, `browser` or `vault`, and
`strong` as `true`, `false` or not at all (never `true` for a `vault`). What is missing or of another type is not guessed. The rules are in
`packages/core/src/payload.ts`, `hub/envelope/payload.go` and `Payload.kt`; a change to one is a change to all
three and to the vectors.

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
| `vault.roster`, `vault.change`, `vault.join` | [the vault](#the-vault) |
| `status` | `{to, box}`: [how the signing computer was doing](#how-a-computer-is-doing) at `iat`, for device `to` |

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
| a result `{ok, detail, code?}` | `aitrack-box-v1` | `result:<command jti>` |
| [how a computer is doing](#how-a-computer-is-doing) | `aitrack-box-v1` | `status` |
| a content key (32 bytes) | `aitrack-grant-v1` | `<project>\n<key id>` |
| what is closed in [the vault](#the-vault) | `aitrack-vault-wrap-v1`, `aitrack-vault-release-v1` | [vault.md](vault.md#what-is-stored) |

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
records, kept by the hub) and makes a new one when one of them is no longer trusted. Whom it gave the key
it writes down itself, before the grant goes out; the hub's list (`?given=1`) only says which grants to send
again ([why](security.md#who-has-a-content-key)). For the [plan](#the-plan) and [what its chats ask](#what-the-chats-on-a-computer-ask)
it has a second key, made and given in the same way, which only the computers among those devices get.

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
| `task.reply` | `task`, `text` | low; **high** while its chat asks for a right |
| `task.handBack` | `task` | low |
| `task.answer` | `task`, `id`, and either `choice` or `text`: answers what waits for the person | low; **high** when what waits is marked `strong` |
| `task.show` | `task`: brings the Terminal window of its chat to the front, on its computer | low |
| `task.later` | `task`, `at`, `note?`: holds the task back until a time; `at: null` lets it go | low |
| `task.stop` | `task`: stops the chat of this task, and no other | low |
| `run.stop`, `stop.all` | none: they stop every run of the project | low |
| `manager.stop` | `then`: `leave`, `again`, `answer` | low |
| `manager.message` | `text`, `images?`: written to the project's manager as the person | low; what it may ask for depends on the key ([below](#a-message-to-the-manager)) |
| `manager.edit` | `id`, `text`, `images?`: changes a message the manager has not answered (one it is reading: its look starts over); it then counts as this key's | low |
| `manager.unsend` | `id`: takes back a message it has not read | low |
| `manager.image` | `id`: puts an image of the conversation on the hub for the asker; the result's `detail` is `{"file", "key"}` | low |
| `access.set` | `chat`, `access`: sets how much this chat may do, `readonly`, `edit` or `full` ([below](#a-chats-access)) | **high**: only from a *strong* key (one that asks for Face ID or a fingerprint each time it signs), and only where `policy.json` names it |
| `request.decide` | `approve`, `shown`, and nothing else: approves or declines [what a chat prepared](#what-a-chat-prepared), as it was shown | **high**: only from a *strong* key, also to decline. In the default policy |
| `project.refresh` | none: any argument is refused. Collects [what the project is made of](#info) again | low |
| `task.take` | `task`, `chat`, and nothing else: a chat on this computer begins a ready task ([below](#a-task-for-another-computer)) | low; only from the **computer** that manages the project |
| `task.decide` | as `task.answer`: the manager of the project answers a plain question of a chat on this computer ([below](#the-managers-answer)) | low; only from the **computer** that manages the project |
| `project.handover` | none: any argument is refused. A backup lets the project go, for the sender to manage it ([below](#back-from-a-backup)) | low; only from a **computer**, and only a backup that manages the project does it |
| `cowork.check` | `repos?`: marks of repositories, and nothing else. Whether this computer is [ready to work together](#before-they-work-together) | low; only from a **computer** |
| `app.look` | `all?`, `check?`: how the app is set up, for a chat on the other computer; with `all` the whole app, without it the project ([below](#what-a-chat-asks-of-another-computer)) | low; only from a **computer** |
| `app.do` | `by`, `action`, `args`: one of the simple things a chat may do in the app, by the rules of the computer that is asked | low; only from a **computer** |

`images` is a list of at most 6: `{"file", "key"}` for a new image (see *Files*), `{"id"}` for one the
message already had.

`task.answer`, `task.show`, `task.later` and `task.stop` belong to *The task screen*, below
(`packages/server/src/cloud/tasks.ts`).

A computer runs a command only if it is signed by a key **it** trusts (`~/.aitrack/cloud/trust.json`),
is for it, is valid, was not seen before, and its own policy allows it (`~/.aitrack/cloud/policy.json`,
default, without that file: every low action, and `request.decide`). A file that leaves `allow` out, because it only names
`projects`, stands for the commands there were before the task screen: whoever wrote one narrowed what this
computer takes, so newer commands are taken only when the file names them. A file that has any field but `allow` and
`projects`, or cannot be read, allows nothing but `ping`. `projects` also says [what the devices are told
about](#which-projects-go-out). The outcome goes back to the sender and into the computer's own log
(`~/.aitrack/cloud/commands.jsonl`).

### A chat's access

`access.set` sets the *Access* of a chat's run settings, as the person does it in the desktop app: `readonly` (it only looks),
`edit` (it changes files in its folder) or `full` (everything this user can do on the computer). Examples, right and wrong ones: `access` in
`protocol/vectors/phone.json`.

- It goes to the computer the chat runs on: each computer has run settings of its own.
- **Not in the default policy.** A computer takes it only when its `policy.json` names it. The file then has to name all that this
  computer takes, as `allow` stands for the whole list:

  ```json
  {"allow": ["ping", "task.run", "task.reply", "task.handBack", "task.answer", "task.show", "task.later", "task.stop", "run.stop", "stop.all",
    "manager.message", "manager.edit", "manager.unsend", "manager.image", "manager.stop", "task.take", "task.decide", "project.refresh", "project.handover", "cowork.check", "app.look", "app.do", "access.set"]}
  ```

- Without a *strong* key the answer is `strong`, also for less access than the chat has. A level that is none of the three, or no
  `chat`, is `invalid`: it is never read as another level. A chat the project does not have is `gone`. One that the app does not run on this
  computer, or that runs with a command of its own, is `refused`: the setting would change nothing there. One that runs on another computer (`runs: "elsewhere"` on the board) is `elsewhere`.
- What the person locked in the chat's settings is locked against the manager, not against this command. Nothing but the access changes.
- **What goes on now keeps the access it began with**: a run in the background until it ends, a Terminal window until it closes. The
  answer's `detail` says so. Whoever takes a right away from a chat at work stops it too (`task.stop`), or closes its window.
- **The phone** shows each chat's access from the [board](#board) and offers a change only where the board says `can` and the phone has its
  *strong* key. Before the signature it says the project, the chat by name and id, the access now and the new one, and that what goes on now keeps
  the one before. The access it names as the one now is the board's; what is signed is only the new one.
- The change stands with those the person made in the app, marked as made from the phone, and the manager is told of it at its next looks.

- **Not above the computer's own limit** ([below](#the-limit-of-a-computer)): more than that is `refused`, whatever the key is.

### What a chat prepared

Some things a chat may [only prepare](../agent-reporting.md#doing-things-in-the-app): opening a project, its code folder, cowork, automatic dispatch,
taking a project off the list. They wait on the computer until the person clicks *Approve*, and a phone can say it too. The contract is
`packages/core/src/phone-requests.ts`, the example both sides test `requests` in `protocol/vectors/phone.json`.

**The document.** Each computer writes what waits on it into `req-` and the first 32 hex digits of the SHA-256 of its device id, one document in each
project that has a request, closed as [`board`](#board) is, for the devices this computer trusts. It does so whether it manages the project or not. A reader takes it only
from the computer the name belongs to. It is filled up to steps of a fixed size; the hub sees that it changes, and so about when something is asked or decided.

| Field of a request | |
| --- | --- |
| `id`, `at` | 16 hex digits; when the chat asked. Asked again, it is another request |
| `action` | `open`, `folder`, `cowork`, `dispatch`, `remove` |
| `by` | `chat`, `name`, `project`, and `computer?` when the chat is on another computer than the one where it waits |
| `project?` | the project, as this computer calls it |
| `hub?` | `open`: its id on the hub, in place of `project` |
| `folder?` | `open`, `folder`: the whole folder, `~` for the home folder |
| `auto?` | `dispatch`: `on` or `off` |
| `changes?` | `cowork`: what tasks of the plan get, each `id`, `allowedPaths?`, `dependsOn?`, `mainOnly?` |
| `why?` | the chat's own words. A reader marks them as such: they are not what is approved |
| `cut?` | `true`: something was left out, because it is too long, was taken out as a secret, or has characters nobody sees |
| `can?` | `["request.decide"]` when this computer takes the decision from a phone. Never with `cut` |

**The decision.** `request.decide` goes to the computer that wrote the document, in the project of the document, with `shown`: the request as it was shown, all of
it but `can`. A phone offers it only when it knows and shows every field; so one that a newer computer wrote with more in it is decided at the computer.
The computer looks at the signature, the strength of the key, whether the device is still trusted, the time and the id of the command, as with every command, and then at the request:

- `strong`: the key is not one that asks for its person. This goes for declining too: a chat may not ask for the same again for an hour then.
- `gone`: nothing waits with this id, it belongs to another project, or **what waits is not, field by field, what was shown**. So a changed request is never approved by a
  signature for the one before.
- `refused`: it is `cut`, or `policy.json` does not name the command.
- `invalid`: other arguments than these two.

It is done once: what is decided no longer waits, wherever that was, and the document says so before the answer goes. Then the same is done as after a click at the computer, by the
rules that hold at that moment; when it fails, the answer has the reason. A request from a computer that was taken out can no longer be approved.

**A project that is not open there.** A computer [writes nothing](#removing-a-project-that-nobody-shares) about one. A request to open one stands in the project of the chat that asks,
or, when that is not open there either, in the first one that is. A computer without any project on the hub does not tell the phones: there it waits for the click only.

**After *remove*.** The project is not open there any more, and its document would go on saying that something waits. An empty one in its place is the one thing a computer writes
about a project it has closed, also after a restart (`requests.json`). It cannot bring back a project that was removed from the hub: the hub takes documents and keys only for one it has.

**A folder is shown whole**, unlike [everywhere else](#board): who approves it has to see which it is. Only the devices this computer trusts can read it.

### A task for another computer

The computer that manages a project gives a ready task to a chat on another computer with `task.take`, when no chat of its own can have it
now: the chat is not set up there, its account waits for a usage limit, or as many chats work there as may at once. A task that was begun stays with its
computer: when what it waited for is done, only that computer is asked to go on with it.

- **The command says which task and which chat, and no more.** One with anything else in it (an access, a folder, a text) is `invalid`. What the chat is
  told is the plan that the computer it runs on has; which program, folder and access it runs with is set there.
- **The other computer decides.** It takes the command only from a device that the person let in as a computer, and only from the one that, by its own look at
  the lease, manages the project; else it is `refused` or `elsewhere`. It first takes the newest events and the newest plan. Then the task has to be ready and the chat
  free, set up and within the limit, and automatic dispatch has to be on there. *Stop everything* on that computer turns that off, so nothing begins there after it.
- **The answer** is signed like every result. `detail` is JSON: `{"event": "<id>"}`, the event with which it began there, or, with the code `busy`,
  `{"why": "…", "until"?: "<time>"}`:

  | why | |
  |-----|---|
  | `setup` | the chat is not set up to run there |
  | `auto` | automatic dispatch is off there |
  | `busy`, `full` | the chat is at work; as many chats work there as may at once |
  | `limit` | its account waits for its usage limit, until then |
  | `access` | the chat may do more than that computer lets other devices start |
  | `main` | the task needs the person's sign-ins, and that is not the main computer |
  | `apart` | it does not have the same plan or the same news, or the task is not ready there |
  | `failed` | the chat could not be started; why stands in the app there |
  | `load`, `paths` | only while the computers [work together](#working-together): it is at its limit; a task at work is in the way |

**One task, one computer.** Three things see to it:

1. The managing computer writes down that it sent a task, and to whom, before the command goes out (`sent.json`). From then on it gives the task to nobody else and to no chat
   of its own, also after a restart.
2. An answer that does not come frees nothing: the other computer may have begun and gone off. The task goes on when that computer says no, when its events show what became
   of it, or when the person takes it back. When the command can no longer be taken (a minute, and a minute for the clocks), the same computer is asked again; one that has begun says so and does
   not begin twice.
3. The other computer writes down that the task begins, puts that event on the hub, and reads what is new of the others, all before its chat starts. When the hub does not
   take it within 15 seconds, or another computer had begun first, the chat does not start and the task is let go again.
   When the app there closes before the chat starts, the task is let go at its next start; when the chat may have
   started, it waits for the person.

When another computer begins to manage the project meanwhile, there is no gap either: the one that begins a task asks the hub once more, after its event is there, whether
the sender still manages the project, and does not begin when it does not. And whoever takes over reads what the others did up to that moment before it gives anything out.

**The managing computer's own tasks** follow the same rule. Its lease lasts for some seconds after its connection is lost, and in that time another computer cannot know what
begins there. So where another computer could take the project over, a new task that begins by itself (automatic dispatch, the manager) begins in three steps: the event that
it begins goes to the hub; what is new of the others is read; and the hub is asked whether this computer still manages the project. Only then does the chat start. When one of
these fails, the task is let go again, and is ready as before.

- **While the hub cannot be reached, a new task waits** in the plan. The card and the task say why, and it goes on by itself when the connection is back and this computer still manages
  the project. This has no end by time: a computer that was off for days may take the project over in just that moment.
- **Another computer could take it over** when one is trusted here and one has wanted the project's lease before or has done something in it, or the plan says that they [work together](#working-together).
- **One is trusted here, and none is known to want the project**: it may have opened it a moment ago, which this computer hears only with its next look at the lease, some seconds later. So the hub is told first here
  too, and says with its answer whether another one wants the lease. But nothing waits for that: without a connection a task begins as ever, and when the hub does not take it or does not answer within
  15 seconds it begins all the same. Not known stays a computer that opens the project for the first time while this one has no connection.
- **No other computer is trusted here, or `policy.json` keeps the project off the hub**: nothing is told first, and tasks begin with the hub or without, as ever.
- **What goes on is not stopped**: chats at work work on, and a task that a chat here has already (it waited for another task, or for a usage limit) is continued without the hub.
- **What the person starts at this computer begins at once**, with the hub or without: they see that there is no connection, and may know that the other computer is off. The task
  says that another computer may begin it too, as it cannot be told. Its event goes to the hub with the next connection.
- When the hub took the event and its answer was lost, the task waits here, and the others take it for begun until this computer is connected again. It never runs twice for that.

**When no computer takes it**, it waits in the plan as before, and the card and the task say why, for each computer; the phone too, from [`away`](#board) in the board. One that is off, or does not answer a signed `ping` within 8 seconds, is
sent nothing. It is asked again when it is on; one that said no after a minute, then less and less often, up to every five minutes, and at once when something happens there.
A chat on the managing computer that was free for the task while the other one was asked gets it as soon as that one says no, or the command did not go out.

**Tasks that need the person's sign-ins** (a store, a console in the browser) have the tag `needs-sign-in`. Only the *main* computer takes them: the person chooses it in Settings → Cloud, or with
`aitrack cloud main yes`. A computer that is not the main one does not start them itself either, as long as it trusts another computer. Without another computer the tag changes nothing.

### The limit of a computer

`computer.json` in the cloud folder says the most that other devices may let a chat do there, `access`: `readonly`, `edit` or `full` (the default), and whether it is the `main` computer. It is set at the computer:
in Settings → Cloud, or with `aitrack cloud access edit`. **No command changes it**, and it is not told to others. A file that cannot be read, or says something else, is taken as `readonly`
and not the main computer.

| what comes from another device | with the limit |
|---|---|
| `task.take` from another computer | a chat whose access is above the limit does not begin (`access`); one that runs with a command of its own counts as `full`. It is never started with less than it has: the person set that for a reason |
| [`access.set`](#a-chats-access) from the phone | sets a chat to the limit at most. So the phone cannot lift a chat over the limit; nor can it lift one that is within it to make another computer's task do more than the limit |
| `access.set` from another computer | never taken: it asks for a *strong* key, and a computer has none |
| `task.run`, `task.reply` and the others from the phone | as before: the chat works with the access it has. The person who set the chat up decided about that |

Together: the phone can change a chat's access up to the limit, and from then on tasks that other computers send run with that. The limit is what holds for both, and only the person at that computer changes it.

### Working together

Without this mode another computer gets a task only when no chat of the managing one can have it. With it, the ready tasks of a project are shared
out over all its computers at the same time. The person turns it on for one project. **Off, everything is as described above**, to the letter.

**The switch** is `settings.cowork: true` in the [plan](#the-plan), and is left out when it is off. So all computers of the project have the same, it is changed like any other field of the plan, and an
older app keeps it without knowing it. It gives no computer and no chat a right: which chats run on a computer, with which access, whether they get tasks by themselves and how many at once is set
there, as before. No command changes it, so a phone cannot. While no other computer is trusted here, or the cloud is off, it changes nothing.

**Who gives out.** Only the computer that manages the project, as ever, for its own chats and for the others. *One task, one computer* holds as it stands: what is sent is
written down first (`sent.json`), what begins is on the hub before its chat starts, and nothing is sent twice. The mode only changes **which** task goes **where**. *Stop everything* does what it did: on the managing computer nothing is
given out any more, on another one nothing begins there.

**Which computer.** The ready tasks are gone through in the order of the board (those put first come first). For each one the computers are looked at that can take it now:

1. The chat has room there and is set up; the computer is on; it has not just said no to it.
2. The task may go there: one with `needs-sign-in` to the main computer only, one that was begun only to the computer that has it.
3. The computer is **not at its limit**: its processor is less than 90 % busy, and at least 10 % of its memory is free. That also holds for the managing computer itself.
4. No other task is **in its way** (next).

Of those the **freest** one gets it: with the fewest chats at work, in all projects; then the one with the less busy processor, in steps of 20 points; then where the chat worked last; then the managing computer. What was given out a moment ago
counts already. What the others say comes from their [`status`](#how-a-computer-is-doing) and counts only while it is how they are *now*. A computer of which that is not known (an older app, an older hub) comes last, and is asked only when no
other can take the task.

The computer that is asked looks at itself again and may say no, with two more words for [`why`](#a-task-for-another-computer): `load` (it is at its limit) and `paths` (a task there is in the way). So what the hub
holds back or brings late can make a task wait or go to the less free computer. It cannot make one begin where it must not.

**Tasks in each other's way.** Two tasks that change the same files do not run at the same time, on whichever computers they are. A task says what it changes in `allowedPaths`:

- **Both name their paths**: they are in each other's way when a path of one is the same as a path of the other, or a folder above it. Upper and lower case are the same. A path counts up to its
  first `*`, `?`, `[` or `{`, back to the folder that stands in (`src/*.ts` is `src`). One that leads out of the repository (`..`), leaves something out (`!`) or is `/` counts as everything.
- **One of them names none**: it may touch anything. It does not run while a task of the project is at work on **another** computer. On the same computer it runs beside others, as without the mode. So the mode never puts such
  a task beside work that it would not have been beside before, and a plan without any paths is worked on by one computer at a time. The switch says how many tasks that is.

A task is in the way from when it is given out until it is done: also while it waits for the person or for their approval, as its change is not in yet. One that names no paths only while its chat is at work on it, and not on a computer that is off: else one open question would stop every other computer. Two exceptions, so that nothing waits in a circle:

- A task that its chat stopped until others are done is not in the way of those, nor of what they wait for.
- When it goes on, it waits only for tasks at work, not for others that wait too.

**Nobody waits forever.** When a task could begin but for others that are at work, those behind it in the order that would be in its way wait too, until it has had its turn. Not when what it waits for waits for the person.

These rules are for what begins by itself: automatic dispatch, the manager, a task from another computer. **What the person starts begins**, as before, also beside a task in its way or on a computer at its limit.

**A chat on two computers.** The rule *one task at a time for a chat* (`maxParallel` in the plan) counts for each computer by itself: a chat that is set up on two may have a task on each. Without the mode it counts for all of them together, as before. They are two
conversations that know nothing of each other: the session, the working folder and the access of a chat are settings of its computer and never leave it, so each works in the clone or worktree that is set there. What one has to know of the
other's work is in the plan and in the repository, where every task has a branch of its own. A chat that the person stopped on the managing computer gets nothing anywhere until they write to it, as before; one they talk with there gets nothing *there*.

**What the person sees.** With the mode on a card says on which computer the task is and why it is there: *freest*, *the only one that can take it*, *your sign-in*, *it was begun there*, *you started it*. The managing computer knows the reason and keeps it for itself (events have no words
in them), so another one shows the computer and, for its own chats, that the managing one gave the task. A ready task says what it waits for: the task in its way and the path they share, or which computers are at their limit. On the phone the
tasks in the way are in `waitsFor` of the [board](#board).

**What a hub, or a device that is not trusted, can do with it**: nothing new. The switch comes with a plan that a trusted computer signed. How a computer is doing comes signed and closed, and decides only between computers that may both take the task. Only a trusted computer's events say that a task is
done, so nobody else gets one out of the way. When events are missing nothing is given out, as before.

**Older versions.** An older app that manages the project gives tasks out as without the mode. One that is asked takes a task by the older rules: it counts a chat for all computers together and says `busy` when the chat works elsewhere. To an older app that asks, `load` and `paths` are a no that it does not know, and it shows
that the computer takes nothing from it now.

#### What a chat asks of another computer

A chat can ask how the app on another computer of the person is set up, and for the simple things a chat may do in an app ([what they are](../agent-reporting.md#on-another-of-your-computers);
`packages/core/src/there.ts`, `packages/server/src/cloud/node.ts`: `askApp`, `forChat`; `packages/server/src`: `look.ts`, `chat-actions.ts`). Both are commands as all others: signed by the computer the chat runs on, in a box for the one that is asked.

`app.look`: `{all: true}`, `{check: true}` or nothing. `app.do`: `{by, action, args}`. `args` holds texts by their names and never a project: that is the command's own. For what is about no project (`all`, the action `list`) the command names one of the asking computer, as every command names one.

`by` says which chat asks: `{project, chat, access, unattended, network, workCommands, autoPermissions}`, the project by its id on the hub. **It is the word of the asking computer and only ever takes something away.** The computer that is asked:

1. answers only a trusted computer (`refused` for any other device), and only what its `policy.json` allows, for the projects that file covers; of others it does not speak, in `all` and `list` neither;
2. does something only in projects the person allowed **on it**;
3. takes the rights of the chat from its own settings: those of the chat with that id in that project, if the person set it up there, cut to what `by` says and to the access others may have a chat there use. Else the chat has none to hand on: what it adds can only read;
4. keeps what needs a click for the person at it. No command approves, gives a permission, trusts a device, sets access or the main computer. When the person approves, it looks again whether the computer that asked is still trusted.

The answer's `detail` is `{"said": {…}}`, or, when that is longer than 3500 characters, `{"file", "key"}` of a [file](#files-an-image-that-goes-with-a-command) with the JSON object, under the command's project. What is said is in no log of commands; what was done or refused is in the list of what chats did, on the computer where it was asked.

The asking computer first sends a `ping`: without an answer nothing is sent, and the chat is told that the computer is off. `invalid` means that the app there does not know the command and has to be updated. When a command was sent and no answer came, it says that it is not known what became of it, and does not send it again.

#### Before they work together

The work of one computer reaches the others only over the repository they share. So before the person turns the mode on, every computer looks at itself and says what it lacks
(`packages/core/src/ready.ts`, `packages/server/src/ready.ts`, `cowork.ts`). The one the person sits at asks the others that it trusts with `cowork.check`; `repos` has a mark for each repository its own
chats work in: SHA-256 of `aitrack repository`, a line break and `host/owner/name` in lower case, as base64url. The answer's `detail` is JSON:

`{v: 1, repo, push, chats: [{chat, signIn}], disk, memory}`

| field | |
|-------|--|
| `repo` | the code the chats there work in: `same` (a clone of one that was named), `some` (none was named), `unknown` (git is not there or does not answer), `other`, `noRemote`, `noRepository`, `noFolder`. Of several folders, the one that lacks the most. A remote that is a folder on that computer counts as none |
| `push` | `yes`, `no` or `unknown` (no connection): whether it may send code there |
| `chats` | the chats that are set up on that computer, by their id in the plan, and whether somebody is signed in to their program: `yes`, `no`, `unknown` (the program cannot say so without being given work), `missing` (not installed) |
| `disk`, `memory` | `yes`, `no` or `unknown`: at least 5 GB of the disk and 10 % of the memory are free |

- **Fixed words only.** An answer with any other field, word or text in it is not read. So no address, folder, account, key or output of a program has a place in it, not even closed. The hub sees neither the question nor the answer, as with
  every command.
- **How it is found out.** Nothing is changed and nothing of the project is run. The right to send code is asked with a push that is only tried (`git push --dry-run`), of an empty commit to a branch that does not exist, from an empty repository of the
  app's own: the hooks and settings in the project's repository have no part in it, the person's own settings for git do. The programs are asked with their own command for it (`claude auth status`, `codex login status`, `cursor-agent status`, `agy models`); of what they say only
  *signed in or not* is taken.
- **What stops the mode**: a computer without a repository that all share, that is any `repo` but `same`. The computer the person sits at always needs one; another one when chats are set up there, as it would get tasks. All else is
  said and stops nothing: a computer that is off, or lacks something else, may be put right later.
- **At most once every 10 seconds** a computer looks at itself for a project, whoever asks, and for 35 seconds at the most.
- **An older app** answers `invalid`, one whose `policy.json` leaves the command out `refused`, one without the project `elsewhere`. That is shown as such, and is no reason against the mode.

**Then the tasks** (`packages/core/src/split.ts`, *Set up cowork* in the project's settings). The manager's program reads the plan and the code, with no right to change anything, and says what the open tasks lack:

- the paths a task will change, only for one that names none; tasks it has to wait for, besides those it waits for already; and whether it needs the person's sign-ins, a phone or a tool that only the main computer has (`needs-sign-in`). It takes nothing away and
  replaces nothing, and says nothing about a task that was begun.
- What does not fit the plan is left out, and shown: a path that leads out of the repository or stands for everything, a task that is not there, tasks that would wait for each other.
- The screen shows in rounds what can be done at the same time, by the rules above. It is a forecast. **No task is tied to a computer**: the one with the least to do takes it when its turn comes.

**One approval for all.** Until the person approves, nothing is written. Then the changes they left ticked and `cowork: true` go into the plan in one step, or nothing does: when a computer lacks the repository, when the check they saw is not the last one or older
than half an hour, or when the plan changed so that a change does not fit any more. The app turns the mode on in no other way; off is one click in the project's settings. Whoever edits the plan's file by hand can set it there, as anything else in it.

**Branches.** While the mode is on, a task's text says so: a worktree, a branch and a pull request of its own, merged one after the other, each brought up to date before (`{{togetherLine}}`). A project with a template of its own for that text adds the line itself.
The app merges nothing.

**Files that every task adds a line to**, a changelog or a list of what was done, would put all tasks in each other's way if they were in `allowedPaths`. So the manager is told to leave them out: two tasks may both add a line, and the one that is merged second brings itself up to date.
A file for each task (`changes/<task>.md`, put together at a release) would avoid that too, but every project would have to change how it makes its releases for it. So the app does not ask for that; a project that wants it writes it into its prompts.

#### How many at once on a computer

Beside each project's own number there is one for the computer, over all its projects, with the mode or without (`packages/server/src/runners`: `store.ts`, `runs.ts`). It is a run setting of that computer (`atOnce` in
`runners.json`), is not set at first (then nothing changes), and only the person at that computer sets it, under *Computers*: no command does, and the manager does not.

- **What begins by itself waits** while so many chats are at work: automatic dispatch, a task the manager sends, one from another computer (it hears `full`), one whose usage limit is over. A place that gets free goes to the project
  with the fewest chats at work.
- **What the person starts begins at once, and counts.** So does what a chat that has its task already goes on with: an answer, a message of the manager, a Terminal window that stands open.

#### The steps

1. How many at once on a computer, over all its projects: done.
2. The rules (`packages/core/src/cowork.ts`): whose way a task is in, which computer is freest, room for each computer: done.
3. The managing computer shares out by them, and the one that is asked looks at them again (`runs.ts`, `cloud/offers.ts`, `cloud/node.ts`): done.
4. The switch (the project's settings), and what the cards say: done.
5. Setting it up: whether the computers are ready, what the tasks lack, and the person's approval: done.

### A message to the manager

Any key the computer trusts may write to the manager. The computer keeps with the message whether that key is *strong*, by its
own list and never by what the command says. For a message from a key that is not, it does not approve or merge work, give a
permission or allow steps, pick or close a question that would give a chat a right, change a setting or a chat's run settings, add or
remove a chat, or drop a standing note, whatever the manager answers. That stays with the person: the task is in the
document "manager" under `left`, and the look's `reply` ends with what was not done and what it needs. There is no field for it.

### The task screen

Types, limits and checks: `packages/core/src/phone.ts`. Examples, right and wrong ones:
`protocol/vectors/phone.json`.

**Which computer.** `task.answer`, `task.reply`, `task.show` and `task.stop` go to the computer the task's
chat is on: the task's `computer` in the board, and without one the computer that wrote the board. All other
commands go to the computer that wrote the board (the lead); only `run.stop` and `stop.all` are done by whoever
gets them. The phone sends only to a computer it trusts
itself: a board that names another one gets no command there. A computer that is not the right one (any more)
answers `elsewhere` and does nothing.

**`task.answer`** says which question it answers: `id` is the one in the board's `waiting`.

- `choice` is the place of the option in `choices`, counted from 0. `text` is an answer in words, 1 to 4000
  characters. Exactly one of the two; a longer text is refused, not cut.
- The computer looks up what waits for the person **now**. When nothing has that `id` any more (answered,
  changed, taken back), it does nothing and says `gone`. So an answer never reaches another question than
  the one the person read, however late the hub delivers it, and one question is answered once.
- It does what the same answer does in the desktop app: the chat goes on with it, the question is closed, and
  the task becomes the person's or stays the manager's by the same rules. An option is told to the chat with its
  question and with what the option says to it, in the project's language. Words go as they are; when the chat
  asks more than one thing, with the question they answer. The other questions stay open, with their ids. A
  failed task without a conversation to go on with starts again with the words. `act: "approve"` approves.
- Words that only ask how it goes ("ne durumda?") are sent, and the question stays open. Words that hand the
  task to the manager ("yöneticiyle devam et") do that.
- `busy` while the chat is at work or its window asks something: the question is still there afterwards.
  Finished work is approved, and an option of a window picked, also then.
- What waits with `strong` gives a chat a right it does not have. Picking an option there needs a *strong* key,
  like `access.set`; the computer decides that from the question, never from the command. It takes one only while it manages the
  project itself, so that what the person read came from it ([why](#what-the-chats-on-a-computer-ask)); else the answer is `strong`.
- While a chat asks for a right in the background, words to it need a *strong* key too (`strong`): in `task.reply`, and in
  `task.answer` to any of its questions. It would go on with a "yes" in any words. Refused steps do not count here: they stay
  refused whatever is written.
- Words and notes (`task.reply`, `task.answer` with `text`, `task.later`) from a key that is not *strong* are kept with that
  mark on the computer ([what it is for](security.md#the-phones-two-keys)). Nothing of it is on the wire.
- Only a question that the app itself read in a Terminal window picks an option in that window. Text never
  does, whoever wrote it: a text with the app's own mark for such a pick (`⧉ answer <n>`) is refused, also in
  `task.reply`. The desktop app and the manager pick on such a card only, too.
- A text is words for the chat, never a command of its CLI: the computer leaves out control characters but line breaks
  and tabs, puts "Message: " in front of a text that does not start as words, and quotes `@name`. One with nothing left
  is `invalid`.

**`task.show`** is for the window that is open on this task; `gone` when there is none (any more).
On a Mac it needs the person's permission for the app to control the terminal app, which macOS asks for once, on the computer's
screen. The computer does not wait for that: after a few seconds the result is `macAsks` (nobody has answered yet; the window still
comes to the front if they allow it soon), and `macRefused` when it was refused. Only the person can give it, at the computer: no
command does.

**`task.later`**: `at` is a time with its offset (ISO 8601), in the future and at most 366 days ahead. Not for a
task a chat is at work on (`busy`), nor for one that is finished (`gone`). A time that has passed is `invalid`.

**`task.stop`** is an action of its own, not an argument of `run.stop`: an app from before it would not know
the argument and stop every chat. It stops the run, or ends the session of the window, that is at work on this
task now; `gone` when none is, also when the chat went on to another task.

**What waits for what.** A computer checks commands in the order they come (signature, time, id used up), and does not wait for
one to be done before it checks the next. What they do then goes on side by side, but for this:

- `stop.all`, `run.stop` and `task.stop` wait for no other command. What came before one of them, was to set a chat to work and has
  not begun does not begin any more (`refused`); if a chat was just being set to work on the task, `task.stop` stops it as soon as
  it is. What comes later about the same project (`task.stop`: the same task) waits until things are stopped.
- What is about a task or a chat (`task.*`, `access.set`) waits for what came before it about the same task or chat, so the answers
  of a task keep their order. A task begins with the access that was set before it.
- What is for the manager (`manager.*`) goes one after the other, images that are asked for (`manager.image`) in a row of their own.
- `task.show` holds up nothing but another one for the same task.

A command that waited is checked once more when its turn comes: its time, whether its sender is still trusted, and the policy. One
that is too late by then is refused and not done.

**Results.** `code` says why a command was not done, for the phone to say in its own language (`detail` is
English): `gone`, `busy`, `elsewhere`, `refused` (this computer does not take it), `strong` (it needs a key
that asks for the person), `invalid` (a command or arguments it does not know), for `task.show` alone `macAsks` and `macRefused`
(above), and for [`project.refresh`](#info) alone
`noFolder`, `tooWide`, `slow`, `failed`. An unknown code, or none: the phone shows `detail`.

A result that does not reach the hub is sent again by itself, like all else ([below](#http-api-prefix-v1)), never the
command: until the hub has it, says that it does not know the command or has an answer (`404`, `409`) or refuses it in
another way that waiting does not change, and at most until a minute after the command's `exp`, as clocks differ. For
whom it is closed is looked up at each try: a device taken out since it asked gets nothing. After a new connection the
hub sends every command again that has no result; one that was taken before is not run and not answered a second time.

**Who gets a result.** A result is the computer's signed word that this is what became of the command, so it is
given only when nothing the hub does can change that: the sender did sign the command, for this computer, and its
id is used up and written down, so it never runs after that. This goes for a refusal too: a device this computer
does not trust is told so when it signed the command (its key is in the hub's list, and gives its id), and a command that
came at the wrong time by this computer's clock does not run when the clock is right. Whatever else arrives
(another signature, not for this computer, no command, an id that was used or could not be written down) is only
noted in the computer's log; the phone then has no result.

**No result.** A command lives for a minute, and the hub forgets it then. A phone without a result by that time
does not know whether it was done (the computer may be off, or its answer got lost): it says so, keeps what
the person wrote, and shows the next board. Sending `task.answer` again is safe.

## Trust

- The hub keeps a device registry (who may sign in). Computers keep their **own** list of keys they
  take commands from; the hub cannot change it.
- A computer trusts a key when the person adds it on that computer (`aitrack cloud approve <code>` /
  `aitrack cloud trust <code>`, with the code on the other device's screen), or when an
  approval (`device.trust`) is signed by a key it already trusts and that may change devices. A
  revocation (`device.revoke`) signed by such a key drops the key it names and every key that one brought in.
  The hub does the same with its registry, in one step, except that the device that signed it stays: a second computer
  can take out the lost first one that had let it in. Who goes with whom stands in `approvedBy` of `GET /devices`; an app says it
  before the person confirms. The cases every implementation holds to: `protocol/vectors/revoke.json`.
- Nobody goes with a device that is out already: the computer that took out the lost first one stays when a third one does
  that too. The hub keeps the revocation it has, unless whoever signed that was taken out since.
- **Who may change devices**: a computer, and a *strong* key (it asks for the person each time it signs).
  An approval or a revocation signed by any other key, an ordinary phone's, is refused. One exception: every
  device may revoke itself.
- **What counts as a computer** is the person's word, not the device's. A device says its `kind` when it
  registers and the hub passes it on; when that is `node`, the person confirms it with the code (the box in
  Settings → Cloud, never ticked by itself, or `--computer`), and without that nothing is approved. So `kind: "node"` and
  `strong: true` in a signed approval say what the person confirmed where it was signed: whoever signs one
  asks first. The computer notes it (`changesDevices` in `trust.json`); a key without the note, also one
  from an older list, may not change devices until the person confirms it the same way (Settings → Cloud
  says which ones).
- An approval from a computer passes on that the new device may change devices, but not `strong` itself: a
  key that is not strong cannot bring in a strong one. For `access.set` and strong answers on another
  computer the person confirms the phone's key there (`aitrack cloud trust <code> --strong`). Strong answers count there while it
  manages the project ([why](#what-the-chats-on-a-computer-ask)).
- The hub applies the same rule to its registry (by the `kind` and `strong` of the signed approval), so it
  does not carry out what the computers would refuse. The computers do not rely on that. A refused envelope
  is not kept and not passed on.
- The hub keeps approvals and revocations. A computer that was off takes them later, each checked the same way and by
  itself: one that is broken holds none of the others up.
- **Of what stands in one device list, first every approval counts, then every revocation**, whatever the order and the
  times in them. A revocation counts when its signer was trusted at any time in this, also when that one goes as well: it was
  right to sign it then, and only its own clock would say that it was too late. So of two that take each other out both go; an
  honest hub passes on only the first. What a device signed that was out before this list was read does not count. The
  examples the hub, the computers and the phone hold to, with clocks that are wrong: `protocol/vectors/trust-order.json`.
- **A computer is never in its own list**: an approval of itself is refused, from whichever row of the hub's list it comes.
- **One process at a time changes `trust.json`**: the app and `aitrack cloud …` take the lock `trust.json.lock` (it holds the
  process's number; one that a crash left behind is taken away) from reading the file to replacing it. After a device was taken
  out by hand the file is read again a moment later: if something wrote the device back it is taken out again, and if it stays,
  `aitrack cloud untrust` and `revoke` and the app say that it failed.
- **A revocation is stronger than an approval, whatever the times in them.** They are from the clocks of
  different devices, up to 6 minutes from the order they were signed in. So a key that was taken out, by a revocation or
  by the person, is never brought back by an approval, whenever that was signed; the hub does not let such a key
  in again either, as long as it [lists it](#what-the-hub-keeps). Only the person brings it back on this computer, with its code. A revocation then leaves it
  only when it is more than 6 minutes older than that. One that is signed "in the future" counts at once.
- **A trust list that cannot be read** (`trust.json`, or the phone's) is not an empty one: it would no longer
  know who was taken out. Nobody is trusted then and nothing changes the file by itself; `aitrack cloud status`,
  Settings → Cloud and the log say so. The first code the person types starts a new list; the damaged file stays
  beside it (`trust.json.….old`). The new list notes when it was started (`since`): approvals from before that, and
  up to 6 minutes after, do not count, so the other devices are added with their codes too.
- A computer, and a phone too, opens the stream first and reads the device list after it, and asks for the list again until it
  gets it, so that no change falls in between. A revocation it signed itself counts for it too.
- A phone keeps its own list too, by the same rules (`Trust.kt`). It trusts the computer whose code the
  person typed on it, and the devices approved by a key that may change devices. That typed code is the
  person's word that it is a computer; a key the hub does not list as one is not taken. For an approved device
  the signed approval says it (`kind: "node"`, `strong: true`), never the hub's list. An approved device in a
  list from before this was noted may not change devices.
- Only a computer counts as one on the phone: boards, the keys to them and answers to commands are taken from
  it, commands go to it, and the settings list it. That it is one comes from the typed code or from
  `kind: "node"` in the signed approval. Another phone the computer approved is kept only for its signature
  about devices, which counts when its key is strong. A list from before this was noted: the typed computer is
  one, an approved device is one again once the approval that brought it is read again and says so.
- An id, a name or a state in the hub's device list is the hub's word: whoever reads the list works the
  id out from the key.

## Which computer manages a project

The manager and automatic dispatch of a project run on the device that holds its `lead` lease: taken for
30 seconds, renewed every 10. A device stops 5 seconds before its lease runs out, by the wall clock and
by a clock that never goes back. Without the hub, a computer goes on only when no other device asked for
the lease in the last day (the hub names them as `seekers`). Going on is not beginning: where another computer had the project at any time,
[a new task waits for the hub](#a-task-for-another-computer) all the same. A computer whose key or settings for the hub (`config.json`)
cannot be read does the same: it was set up, so it does not take itself for the only one. Its role stands in `lead.json` too, and
counts then. While other computers are trusted and the hub is there, a computer also has to know
[what they did](#events-of-other-computers), and the newest [plan](#the-plan), before it goes on as the lead: else it would send
out again what is done there, or by an older plan. That also goes for a computer that the hub gave the lease while its own connection for
new events is not back yet: it connects at once, reads, and then goes on. A lease that ran out unseen (the computer slept) and is taken again counts as new, so
the same is read again. Only the lead publishes `board`, `manager` and `info`; each computer writes the plan, and events come from the computer they happened on. The hub writes down who holds a lease: after a restart
the holder has it for its 30 seconds once more, so that no other computer gets it while the first still counts on it.

**The lease is not a matter of trust.** The hub gives it to any active device, as it does not know whom a computer trusts. So a
computer that the person only *stopped trusting* on another one stays on the hub and goes on renewing the lease: the others take
nothing from it, and nothing starts on them by itself. Only a revocation ends that: the lease is not renewed any more, and
another computer has it within about half a minute. The app offers that when the person stops trusting a computer
(also one that goes along with a phone), and warns in the project's header and in Settings → Cloud while such a device manages a project, with the two ways out: revoke it,
or trust it again with its code. It shows the name of a trusted computer as the person approved it; of another one the name in the
hub's list, always marked as not trusted; and without a name "an untrusted computer", never the device's id.

### Back from a backup

A computer set to *Only as a backup* takes a project when nobody has had the lease for 20 seconds, and gives it back when one set to *This one
first* is there again. The hub has no part in it but the lease, and an older hub needs no update: it knows neither a computer's role nor
whom the others trust, so its `seekers` move nothing. The computers settle it with a signed command, `project.handover`:

1. The computer that manages first asks the **trusted** computer that has the lease. It asks only when it has been connected for 30 seconds
   without a break and has read the others' events and the newest plan, with nothing missing from the one that manages; then every 30
   seconds.
2. The backup says `busy`, and goes on, while something is under way that only the managing computer does: a look of the manager or a message to
   it, tasks being given out, a task sent to another computer that has not answered. It remembers the wish for 90 seconds and lets go as soon as
   that is over.
3. To let go it first starts nothing more in the project, then sends the hub all its events and the plan, then frees the lease. If the hub does not
   get them, it keeps the project and goes on.
4. The other one takes the lease, reads the events and the plan once more as after any change, and only then goes on. So a task that began at the
   backup is known there, and is not sent again.

Chats at work on the backup work on, and their reports count as always. When nobody takes the freed lease, the backup has it again after its 20
seconds. The project does not go to and fro: a backup never asks, one that manages first gives nothing away (`refused`), and a backup that gave a project keeps
it for 10 minutes if it gets it again. One that answers `refused` or `invalid` (an app from before this command, or a `policy.json` that does not
name it) is asked again after an hour and keeps the project until it stops, as before.

**When that one is there anew it is not left for the rest of the hour**: it may have been updated, or set up differently. The one that asks compares what the other
said of itself before it was asked ([`app` and `since`](#how-a-computer-is-doing)) with what it says now. When one of them is different, or nobody had the project in
between, it asks as soon as a minute has passed since the last time. When the answer is no again, two minutes have to pass until the next such time, then 4, 8 and so
on up to the hour, so a computer that comes and goes is not asked over and over. The wait starts from a minute again with another `app`, after an hour in which it stayed
connected, or with any other answer. A computer whose app does not say `since` yet is asked after an hour, as before. What both say is signed, and closed for the hub; a hub that
holds it back only makes the wait as long as it was.

**A computer that does nothing with a project gives it like a backup**, whatever its setting: where both the manager and automatic
dispatch are off, it gives the project back to a trusted computer that asks, and asks for none itself. A free project it takes as its setting says, and
one it gave only when nobody has taken it for 20 seconds. A project that was only opened on a second
computer would otherwise stay there once the first one slept: nothing is reviewed and nothing begins, on either. The computer decides that by its own
settings, for each project; nothing of it goes over the wire, and an older computer goes on answering `refused`. As soon as the manager or automatic
dispatch is turned on there, its own setting counts again. A computer set to *Only as a backup* never asks. When two computers both work on a project and are
both set to *This one first*, the one that has it keeps it: set one of them to *Only as a backup*.

## Documents a computer publishes

Closed as above. A computer publishes, when they change:

- `board`: what every task is doing and what waits for the person, computed by the app's own rules, so the
  phone shows it without them (below).
- `manager`: `{v, enabled, provider, running, live?: {startedAt, acting?}, log: [{id, state, trigger, startedAt, endedAt?, message?, reply?, summary?, error?}], left: [{task, message}], queued?}`; a run has `messages: [{id, text, at, images?, edited?, brief?}]`, and `queued` lists the messages it has not read.
- `info`: [what the project is made of](#info), once it was collected.
- `plan`: [the plan itself](#the-plan), when another computer has the project too. Its full history is kept, as far as there
  is [room](#what-the-hub-keeps); other documents keep their last 10 revisions.
- `chats-…`: [what its own chats ask](#what-the-chats-on-a-computer-ask), when it trusts another computer. `board`, `manager` and
  `info` come from the computer that manages the project; this one comes from each.

The hub takes 16 documents of a project. Four have names of their own, so there is room for the `chats-…` of 12 computers (13 before
`info`). A document that finds no room is not published, the app's log says so, and the others go on.

### Which projects go out

Every project the computer has, unless `policy.json` names some in `projects`: then only these, by the same list
that commands go by. Of the others no event, board, conversation or plan goes out, and no plan is taken from the hub. What a phone would go on showing of
one that was left out later is replaced, by the computer that manages it, with an empty `board`, `manager` and `info`,
within about 10 seconds; the revisions before that go when the hub [drops them](#what-the-hub-keeps), and its
earlier events stay. The hub still learns the project's id, for the lease that keeps two computers from managing it
at once. A `policy.json` that cannot be read may have named fewer: nothing goes out until it is repaired, what is on
the hub stays, and the app says so.

### Events

An event is `{id, type, task?, agent?, ts?, source?, waitsFor?, prev?}`: what happened to which task, when, by which
chat, whether a run, a hook or the app wrote it, and the tasks a blocked one waits for (their ids). **Nothing that anybody wrote is in it**: every device the
computer trusts can open events, and no device shows them today; the phone has its texts from `board`, cleaned. The
fields are named one by one in `eventDoc` (`packages/server/src/cloud/node.ts`), so one that comes later stays on the
computer until somebody lets it out. Versions until December 2026 sent events whole:
[what to do about those](deploy.md#events-of-earlier-versions).

`seq` in the closed part is the computer's own number of the event (it grows, with gaps), and `prev` the number of the
one it sent before: `0` for the first, left out when it does not know. `oid` is the event's `id`. When a computer is
trusted that cannot open what was closed with an earlier key, the project's events go again, with `oid`
`<how often>.<id>`; `id` stays, so whoever has the event knows it.

### Events of other computers

A computer takes the events of the other computers it trusts into its own board (`packages/server/src/cloud/others.ts`),
after each connection before it manages anything, and when the stream says `event` or `key`:

- **Whose**: of keys the person said are computers (`kind: "node"`, by a typed code or a signed approval). Not a phone's,
  nor those of a computer that was not confirmed as one or was taken out. What came before it was taken out stays.
- **What**: only the fields above; `ts` counts at the latest as when the event was signed. An `id` that is there already
  is passed over. They are kept beside this computer's own (`events/<project>.others.jsonl`) and never sent on.
- **Which count**: a task is with the computer that began it until it is done, failed or reopened. Meanwhile only that
  computer's events say how it goes, but for `reopened` and `approved` of the person in the app (`source: "ui"`), from
  any computer. After that any may begin it. The rule is `counts` in `packages/core/src/board.ts`; each computer comes
  to the same board by it. To go on with a task elsewhere: reopen it, then send it there.
- **Gaps**: when `prev` names a number that did not come, events are missing. They are asked for again from the last one
  before the gap: at once, with each connection and every hour. What stays missing, or closed, is said in the app.
  When the hub's `last` is lower than what was read, its numbers began anew and all is read again.
- **Who is on**: the hub does not list who is connected. A computer sends the ones whose events it has a `ping` a
  minute and shows by `delivered` whether they are.

Events have no words in them. What a chat asks comes in a document (next), with what it wrote last when the manager may answer it;
what else it writes stays on the computer it was written on.

### What the chats on a computer ask

Each computer writes one document per project for the person's other computers (`packages/core/src/asks.ts`,
`packages/server/src/cloud/asks.ts`):

`{v: 1, tasks: [{id, status, agent?, at?, answer?, manager?, last?, watching?}], waiting: […], marks?, kept?, fill}`

- **Name**: `chats-` and the first 32 hex digits of the SHA-256 of its device id. It counts only when that device signed it
  and is a computer trusted by the reader.
- **Key**: the writer's second key, the one of the [plan](#the-plan), which no phone gets. A computer that is taken out opens
  nothing that is written afterwards.
- `tasks`: the tasks its own chats have (`dispatched`, `in_progress`, `blocked`, `review`, `failed`). `answer`: this computer
  takes `task.answer` for it now, by its state and its `policy.json`. `manager`: it takes `task.decide` too
  ([which questions](#the-managers-answer)); only then `last` has what the chat wrote last, cleaned, as the question may be about that.
- `watching`: `{what, until?}`: the chat of a task in progress waits for something it started (CI, a deploy, a command) and goes on by itself.
  `until` is when its computer looks again at the latest, known only of a chat in a Terminal window. A reader shows it by the rule below and only until
  then: the task looks like one that watches here, and its manager is told that it is not stuck. Nobody but its own computer moves it on.
- `marks`: [what was said about the tasks](#what-was-said-about-the-tasks).
- `kept`: [what the manager keeps](#what-the-manager-keeps).
- `waiting`: entries as in [`board`](#board), by the same rule and cleaned in the same way. **What is `strong` comes without
  `choices`, always**: it is seen everywhere and answered on the computer the chat runs on.
- **When**: as the board, about 3 seconds after something changed; at once when something was said about a task. `at` is in it, so it changes with all that its chats do and not only
  when one asks; `fill` makes it as long as the next 4 KB. Nothing is written while no other computer is trusted. For a project that
  `policy.json` leaves out, an empty one takes the place of what was there.
- **Who reads it**: the other computers, with each connection, when the stream says that it changed, and when a `key` comes.

A reader shows an entry only while its own board says the same: the task is with that computer, with that chat and in that status.
It cleans the texts once more, and leaves out the `choices` of what is `strong` whatever the document says. Of a task that `failed`
there it takes only why.

The computer that manages the project puts the entries into its `board`, but those that its manager answers. Such a task has `computer`,
`shown: "needs_you"` and `can: ["task.answer"]`, and the phone sends the answer to that computer, not to the writer of the board.

**The answer** is [`task.answer`](#the-task-screen), from the phone or from another computer, signed for the computer the chat runs on.
It names the question by its `id`, so an answer to one that was closed or has changed does nothing (`gone`). Another computer
sends a `ping` first and nothing more when no answer comes within 8 seconds: nothing waits on the hub for a computer that is off.
When it does not hear what became of an answer it says so; sent again, the same answer is still taken once.
On a computer that does not manage the project no key counts as *strong* for a question or a message: what the person read there
came from another computer's board.

#### What was said about the tasks

What the person or the manager said about a task and is neither an event nor in the plan: it is kept in `runners.json` of each computer, and the
computers tell each other in `marks` of the document above (`packages/core/src/marks.ts`, `packages/server/src/cloud/marks.ts`):

`{later: […], withPerson: […], phoneWords: […], firstUp: […]}`, each entry `{task, n, v}`

| Kind | `v` | Is about |
| --- | --- | --- |
| `later` | `{at, by: person\|manager, note?, everyday?}` | held back until a time. `everyday`: said on a phone without the fingerprint |
| `withPerson` | `{agent, since, kept?}` | the person works on it with its chat themselves: the manager leaves it alone |
| `phoneWords` | a time | the newest words of the person about it came from a phone without the fingerprint: no reason for a right or an approval |
| `firstUp` | its place, from 0 | put first |

- **Every computer writes all it knows**, also what it heard from another one. So a third computer learns of it while the first is off.
- **Which one counts**: the one with the higher `n`. `n` is the time of the change in milliseconds, or one more than the `n` known of that mark, whichever is
  higher. So a change by somebody who had seen the other one always counts, also with a clock that is behind; of two that did not know of each
  other (at the same moment, or without a connection) the later one by the clocks. With the same `n` all pick the same: one that says something before
  one that was taken away, then the greater of the two when compared as text.
- **Taken away** is `v: null` with its own `n`, so an older record never brings a mark back. The newest 300 of each kind are kept. What was
  there before this version counts as `n: 1`.
- **A task that has begun is not held back**: when a mark `later` comes for one that a chat here has begun, this computer takes it away again, and says so.
- `withPerson` ends for all when the task is done or goes on with another chat after `since`. A computer that does not know the task, or has it with
  another chat, does not show the mark and does not take it away either: it may be behind.
- **In which order**: a computer writes this document before the events and the plan that go out after it, and the reader reads it before it takes in events
  (other than `progress` and `note`) or a new plan. Else a task that was let go for tomorrow would be free there before that is known. A computer
  that begins to manage a project reads it first, and one that gives a project away has written it.
- **How often it is read**: with each connection; when the hub names it as changed; that of the writer before events or a new plan; and all of them before
  this computer manages the project. Not again only because all is looked at: the hub limits how much a device may ask, and there is one for each project and computer.
- **Limits of a reader**: the first 1000 entries of each kind; one with an unknown shape, a task id that is none, a time more than 367 days ahead or an `n` above
  2^52 is left out. Notes are cleaned like all words, going out and coming in. An older version ignores `marks` and `watching`; what it says itself stays on it.

**What is told and what is not** (looked through on 2026-12-29):

| State | | Why |
| --- | --- | --- |
| Held back until a time, who, why | told | else the computer that takes over sends it early |
| With the person or the manager | told | else the manager there answers and moves on what the person kept |
| What a chat watches, until when | told | else it looks like one that stopped |
| Put first | told | the order is the project's |
| Last words from a phone without the fingerprint | told | else the manager there takes them for a reason to give a right |
| Waits for other tasks; status, problems | was told | in the events |
| What a chat asks, whether the manager may answer | was told | this document |
| Order, chats, who works on what, cowork | was told | [the plan](#the-plan) |
| The manager's standing notes, what it left for the person | told | [by a rule of their own](#what-the-manager-keeps) |
| The manager's last looks: what it did, its conversations with the person, what it approved | stay | [why](#what-the-manager-keeps) |
| What chats checked (`facts`) | stays | mostly about that computer: what is installed, what works there |
| Stopped chats, a chat just asked how it goes, usage limits | stay | about a run, a window or an account there; the limits are in [`status`](#how-a-computer-is-doing) for sharing out |
| Why a task is where it is (`placed`) | stays | said by the one that gave it out, for its screen |
| Access and run settings, automatic dispatch, how many at once, saving, folders, templates for new chats | stay | each computer's own, set by the person there |
| Conversations, session prompts and usage, texts a window has not taken yet, locks, keys | stay | mean nothing elsewhere, or must not leave |

#### What the manager keeps

The manager has no conversation of its own: it goes by its standing notes (*What it keeps in mind*), and leaves alone what it left for the person. Both
are kept in `manager/<project>.json` of each computer, and the computers tell each other in `kept` of the document above
(`packages/core/src/kept.ts`, `packages/server/src/cloud/kept.ts`, `packages/server/src/runners/kept.ts`):

`{notes: [{id, n, v: {text, at, by} | null, room?, over?}], left: [{task, n, v: {at, event, message?, everyday?}}], project?: {n, at, texts}}`

**Which note is whose.**

| A note | Counts |
| --- | --- |
| of the project: every new one, unless it is said to be of this computer | on every computer, for whichever manages the project |
| of one computer: the person ticked *Only this computer*, or the manager wrote it as one (`{"text": "…", "here": true}`) | there only. It is not in the document at all |
| with something in it that [`words`](../../packages/server/src/cloud/words.ts) would take out: a folder on this computer, a key, a password | there only, and shown as such. A rule is never told in other words than it was written in: "leave ~/old alone" is not "leave old alone" |
| from before this version, by the person | as one of the project, with `n: 1` |
| by the manager from before this version, or from when the person had no other computer | there only: nobody was asked whether it is about the project or that computer. The manager is told so, and makes it one of the project by keeping the same words again |

The person moves a note from one to the other in the app; one that they placed is not moved by the manager by itself. A note that becomes one of a computer is
taken away for the others.

**Two computers change the same.** `n` is counted [as for the tasks](#what-was-said-about-the-tasks): the higher one counts, and one above the known one is higher whatever the
clocks say. `id` is made from the note's words (the first 32 hex digits of the SHA-256 of them in small letters), so the same rule written on two computers is one note, and taking it away takes
it away on both. A reader leaves out an entry whose `id` is not that of its words.

**Who said it** is `by`, from the least to the most:

| `by` | |
| --- | --- |
| `manager` | the manager by itself |
| `phone` | the manager, in a look at a message from a phone without the person's fingerprint |
| `asked` | the manager, in a look at a message of the person that counts in full |
| `person` | the person, in the app |

When both computers have the note, the one with more of this stays with the higher `n`, whichever that came from. So a manager that writes the same words by itself, on a computer that had not
heard of it, takes neither the mark `phone` off a note nor the person's hand off theirs. The mark goes only when the person says the same in full.
When the person adds in the app what is there already, whoever wrote it, the note is theirs from then on: `by: person`, with a new `at` (room is made for others from the oldest) and, for one of the project, a new `n`, so it is theirs on every computer. One that is only this computer's stays there unless they say otherwise. The manager by itself, and a message from a phone without the fingerprint, change neither whose it is nor the mark. With the same `n` the greater `by` counts, then the earlier `at`, then the smaller `text` (it may differ in capitals).
A computer that wrote the lesser one later keeps it, with its higher `n`, until it hears back from the other one, which put the two together: a computer that changed something by what it heard writes its own document anew.
As before, a message without the fingerprint drops only notes marked `phone`, and the manager drops one of the person only when they ask for it.

**Taken away** is `v: null` with its own `n`: an older record does not bring a note back, nor does a computer that was off. The newest 300 are kept.

**At most 20** notes of the project, the same ones on every computer, and at most 20 that are only one computer's: neither pushes out the other, so what is
to be left alone on one computer is not lost to rules from elsewhere. With one computer it is 20 in all, as before. When there are more, also when two computers come together that each had their own, these go first: `phone`, `manager`, `asked`, `person`,
of each the oldest. One that is pushed out does not come back when there is room again. So a note of the person goes only when there are more than 20 of theirs.

**One that made room was taken away by nobody.** It is told as `v: null` with `room`, the `by` it had there. The person may have written the same words on a computer that this one had not heard of, or heard of
too late: whoever has the note from a greater `by` than `room` keeps it, with the `n` of the one that is gone, and tells it back; with the same `n` a note counts before one that is gone. One of the person goes without `room`, as nothing counts more.

- **Only who still has the note does that.** To a computer where it is gone a lower `n` says nothing, whoever wrote it: an old document that the hub shows again brings no note back, and takes no mark `phone` off one.
- **What somebody took away stays away.** `over` is the `n` under which the words were taken away before they were written again. It goes along with the note, and with `room` when that one is gone; a note with no higher `n` than `over` is not kept, also
  on a computer that was off all the time.
- With the same `n` one that was taken away counts before one that made room, of two that made room the one with the greater `room`, and the greater `over`.
- **An older version** does not know `room` and `over`, and leaves them out when it tells a note on. For it every note that is gone was taken away. So the person's rule can still be lost while one of the computers has such a version.

**No note gives a right.** What the manager may do is what is set on the computer it runs on. The app asks no note about that, and what an action needs is checked there as before. The manager is told which notes
came from another computer, and that one that speaks of a right is no reason for it.

**What it left for the person.** `left` has the task, what the manager wrote (`message`, cleaned, at most 500 characters), whether that was after a message without the fingerprint (`everyday`), and `event`: the last event of the task that is
not a note. It counts while that is still the last one on the reader's board, as events have the same `id` everywhere: once the chat reports again or the person answers, it is about nothing any more, and nobody has to take it away. A computer writes only the ones that count on its own board, at most 100.
What only the settings of a computer refused its manager is not told: those of the other one say what may be done there.
With the same `n` the greater one of `event`, `message`, `everyday` (marked before not marked) and `at` counts, in this order, on every computer; for `project` it is `texts`, then `at`.
The other computers show it to the person as left for them, also where the manager is off. A manager that takes the project over leaves such a task alone, until
something changes there, the person asks it about the task, or they change what it may do on that computer.
`project` is what its last look left that is about no task, at most 3 texts: the look that ended last, on whichever computer, takes the place of the one before.

**The last looks stay** on their computer: what a look did, its conversations with the person, its approvals, the steps it took. They are long and many (fifty looks, with the person's
messages and images), full of folders and commands of that computer, and of refusals by the settings there, which a manager with other settings would take for its own. What of them matters elsewhere is told already: what was
done is in the events and the plan, what holds longer is a standing note, and what waits for the person is `left`. The price: after a takeover the manager does not know what the person last talked about with it, unless it kept a note.

**An older version** ignores `kept`, and what is noted there stays there. Once it is updated its notes count as said above, and it gets those of the others.
A note that the person took away there before the update comes back if another computer still has it: nobody told that it was taken away.

#### The manager's answer

The manager works on the computer that manages the project. There it is also shown the plain questions of chats on the other computers. It
answers one with `task.decide`, which takes what `task.answer` takes and is sent in the same way, and does nothing else about such a task.

- **Only plain questions**: `decision`, answered in words or with an option. Not what is `strong` or has a `need`, a sign-in, finished
  work, a failure, or a question whose words are about a permission, full access, a folder to trust, an account, a sign-in or a secret
  (`onlyPersonGives` in `packages/core/src/person.ts`; rather once too often). A task is the manager's only when all it asks is plain, its chat asks for
  no right in any task, and nothing of it was cut or taken out.
- **Not what the person keeps**: a task they work on with its chat themselves, one they stopped or put off, one whose chat they just
  asked how it goes.
- **Both computers check.** The one the chat runs on marks such a task with `manager`. The other one looks at the question again before its
  manager sees it. When the answer comes, the first one goes by what waits there then: `refused` when it is not such a question.
- **Only the manager of the project.** The command counts from a device that the person let in as a computer, and only while that one holds
  the lease, by what this computer knows and by what the hub says at that moment; else it is `elsewhere`. From a phone it is `refused`.
- **Once.** It names the question by its `id`. Whoever answers first, the person or the manager, closes it; the other answer finds nothing (`gone`).
- The chat gets it as the manager's words: the task does not become the person's, and its history says what the manager answered.
- The question waits for the person when the manager leaves it to them (`note` says why), when three answers in a row did not arrive, when the manager
  is off, and with a computer whose version or `policy.json` does not know `task.decide`. Whether the manager is on is the setting of the computer that manages the project.

### The plan

The plan of a project is one document that all its computers write (`packages/server/src/cloud/plans.ts`,
`packages/core/src/plan-merge.ts`). Each has a copy, its `.aitrack` file. Without another computer that is trusted here nothing
goes out, and without a hub the file is all there is.

A revision holds `{v: 1, has, to, plan}`:

- `plan`: the project file without what belongs to one computer: `$schema`, `state`, `project.id`, `settings.repoPath` and
  `settings.inboxDir`. Those stay in each computer's file as they are.
- `has`: `{<device id>: seq}`, for each computer the newest of its revisions that is in this one, its writer's own too.
- `to`: the computers its writer gave the key to.

**Reading.** Only a revision signed by a computer counts (the rule for [events](#events-of-other-computers)), closed with a key
that only computers get. What is in the file here, compared with the newest revision both sides had, is what changed here:
also a change made in an editor, by a chat or without a connection. It is put on top of the new revision and sent with that as
its `base`; on `409` the same again. The rules of the plan are checked by the computer that changes it, never by the hub.

**What goes together**: changes of different things, of different fields of one thing, and what either added to or took out of a list
(what a task waits for, its prompts). **What is asked**: one field in two ways, something changed here and removed there, a new
thing under an id that is taken, and what would break a rule of the plan. The other version stays in the plan then, on both
computers, and the change made here waits, with both versions, on the computer it was made on until the person chooses there. It is kept in
`cloud/plans/<project>.json` and shown without a connection too. A task that a chat works on is not taken out by another computer's change; it goes
back to the others.

**Which one is newer** `has` says, not the hub's number:

- It has what this computer sent or took last: a change on top of that.
- This computer has it already: an older one that was put back. Nothing is taken from it, and the plan here is written again.
- Neither: its writer could not read what is here, or the hub kept it back. The newest earlier revision that both have is
  the common one then. If there is none, everything in either stays in, and only what differs is asked. So nothing that is
  missing in a revision is taken for removed.

A revision that cannot be opened, or whose plan has errors here, is not written over: the app says so and waits. One of a
device that was taken out is passed over, and the change goes on top. The newest revision is written once more by a computer that can
read it when its writer was taken out, or when a computer that is trusted here is not in `to`. Two plans of one id that
share no task are left alone until the person says that they are one project.

### Opening a project that is not here

A computer without a copy of the project file makes one from the hub (`packages/server/src/cloud/open-project.ts`; *Projects
on your other computers* in the app). There is no message for it: it reads `GET /v1/projects` and of each project that is
not open here the newest [plan](#the-plan). The hub gives an id and no more; the name shown is the one in the plan.

It can be opened only when the plan counts and opens here, by the rules above. Otherwise the app says which it is, and
what to do:

| | |
| --- | --- |
| `policy` | `policy.json` [names other projects](#which-projects-go-out). Its plan is not asked for. With one that cannot be read there is no list at all |
| `none` | no computer has put its plan there: one does once it trusts another computer |
| `untrusted` | the newest plan is not from a computer trusted here. An older one is not used in its place |
| `closed` | it is, but does not open: its key was not given to this computer (yet) |
| `errors` | it has errors here, or parts this version does not know |

The person shows the code folder, and the file `<id>.aitrack` is written into it, with this folder as `settings.repoPath` and
the id on the hub as `project.id`; nothing else in it is from a computer. All of the above is looked at again in that
moment. A file is only ever made: when that name is taken, or a file in the folder is this project already, nothing is
written and the app says which file it is. Before the project is in the list, the revision the file was made of is noted as
the common one, so what is changed here at once goes on top of it, and only what both changed is asked. From then on it is a copy like every other. The code does not come with it.

A hub that keeps the newest plan back can have an older one opened, as this computer has nothing to compare it with. It
is replaced once the hub shows the newer one, and nothing goes out in between unless something is changed here.

### Removing a project that nobody shares

When the computer that shared a project is taken out, the hub still has the project, and nobody can open it: it stays in the
lists, without a name. A computer (*Projects on your other computers* → *Remove from the hub*) or a phone's key that asks for the
person (the project's page) deletes it with `POST /projects/remove`: its events, documents, files and the keys to them. It is gone
from all lists, and does not come back with a connection. What the computers have in their own folders is not touched.

The hub deletes it only when no **other computer that is in** has anything there: made it, wrote an event or a revision, gave a
key, or holds the lead now. A computer that is off may still have the project open, so that counts too; the answer names the
computers. What a phone has there does not count, as a phone shares no project. What the signer has there does not either: its app asks
for it only when the project is not open on it. So when two computers had a project and neither has it open any more, one of them has to be
taken out before the other can delete it: the hub cannot see that a file was closed.

The hub makes a project for whoever names it (`PUT /projects/{id}`), so a request that comes after the removal would bring it back.
A computer therefore writes nothing about a project that is not open on it ([but for one empty document](#what-a-chat-prepared), which cannot bring it back), also in a round of sending that began before it was closed,
and asks for the removal only once what it had sent about the project is answered or given up. When it hears that a project was removed,
what it was just told about that project no longer counts: opened again, it is made anew.

It is signed each time, for this hub and once, like the taking out of a device: with a session token alone nobody deletes
anything. It is deleted and not hidden, because a list of what to hide would be needed on each device, and the data would stay.

### `board`

`{v, project: {id, name, can?}, counts, chats?: […], tasks: […], waiting?: […]}`. Example with every field:
`protocol/vectors/phone.json`. `can` of the project is `["project.refresh"]` where this computer takes [that command](#info). Written by `packages/server/src/cloud/board.ts`, by the rule in
`packages/core/src/needs.ts`. A task whose chat is on another computer has `computer`, and in `can` at most `task.answer`. What it
asks is in `waiting` when that computer [says it](#what-the-chats-on-a-computer-ask); an older version does not.

A chat:

| field | what |
|-------|------|
| `id`, `name` | as in the plan |
| `access?` | what it may do from its next run on, on the computer that wrote the board: `readonly`, `edit` or `full` |
| `runs?` | in place of `access`, why that computer's setting says nothing of the chat: `manual` (nothing on that computer runs it), `custom` (a command of its own does, which has no levels) or `elsewhere` (it runs on another computer: the tasks it has now are all there, or it has none, its last one was there and nothing on this one runs it) |
| `can?` | `["access.set"]` where this computer's policy names [that command](#a-chats-access) and the setting has an effect. Left out: the phone shows no button |

With neither `access` nor `runs` the computer's app is older: the phone shows nothing about access then. A level or a reason the reader does
not know is left out, the chat's name stays, and nothing is offered. So an app from before `elsewhere` shows nothing about the access of such a chat.

A task:

| field | what |
|-------|------|
| `id`, `title`, `status` | as on the board: `waiting`, `ready`, `dispatched`, `in_progress`, `blocked`, `review`, `done`, `failed` |
| `shown?` | what the desktop app's pill says: the status, or `watching` (it goes on by itself), `needs_you`; a task its chat stopped until others are done is `waiting`, not `blocked` |
| `agent?` | the chat that has it, else the one it is planned for; its name is in `chats` |
| `waitsFor?` | the tasks it waits for (at most 20) |
| `reason?` | why it is blocked or failed (300 characters) |
| `last?` | what its chat wrote last (1000 characters; 300 when it is done or was not started); not what was written to it |
| `at?` | when something last happened to it |
| `later?` | `{at, by: person\|manager, note?}`: held back until then |
| `withPerson?` | `{agent, since, kept?}`: the person works on it with its chat themselves, and the manager leaves it alone. `kept`: they said so, and did not only write to it |
| `watching?` | `{what, until?}`: its chat waits for something it started and goes on by itself; `until`: at the latest then its computer looks. Also of a chat on another computer |
| `computer?` | the device id of the computer its chat is on, when it is not the writer |
| `away?` | why it is `ready` and waits for a chat on another computer: `[{why?, name?, until?}]`, one for each computer (at most 10), the one its chat worked on last first. More below |
| `leftOpen?` | only when it is `done`: `{n, asks?: [{question?, detail?}]}`, what its chat left open. More below |
| `can?` | the commands that do something for this task now, of the ones this computer's policy lets through. The phone shows buttons for these and no others; the computer checks again when one comes |

In `away`, `why` is one of `AWAY_WHY` (`packages/core/src/computers.ts`): what the other computer [answered](#a-task-for-another-computer) (`setup`, `auto`,
`busy`, `full`, `limit`, `access`, `main`, `apart`, `failed`, `load`, `paths`), or what the one that manages the project knows itself:

| why | |
|-----|---|
| `asked` | it was sent there, and no answer has come yet |
| `sent` | it began there, and the news of it are on their way |
| `off` | that computer is off, or does not answer |
| `refused`, `old` | it takes no tasks from this one; its app does not know the command |
| `hub` | the computer that manages the project had no connection. It has no `name` |

`name` is what the person calls that computer on the one that wrote the board (no device id goes in), `until` the time of a `limit` when it is known. With `asked` or
`sent` the task has no `can`: the computer would refuse to begin it here or to hold it back until it is known what became of it. The field is only shown; no command goes
with it. A `why` that the reader does not know is left out and the entry stays: the phone says then that this computer cannot take the task now. An entry or a field that
cannot be read does not take the task with it. Without `away` nothing is said: the task waits for no other computer, or the computer's app is older. A phone from before it leaves it out.

**`leftOpen`** is what the desktop app shows as *open notes* on a finished task, by the same rule (`leftOnDone` in `packages/core/src/needs.ts`). `n` is how many problems and
notes are open (1 or more), and `asks` has an entry for each of those that asks the person something (at most 30): what a report calls `needs-you` or gives options for, and steps the chat was refused.
`question` and `detail` are the chat's words (500 and 1500 characters), cleaned like those of `waiting`; without `question` they are the refused steps, listed in `detail`. **Of the other
notes only the number goes out**, and of a question neither its options nor its `fix`. The task stays `done`: it is in neither `waiting` nor another number of `counts`, no command goes with it, and the phone tells
nobody about it. The person answers or closes it at the computer; then it is gone from the next board. A `leftOpen` that cannot be read, or on a task that is not `done`, is left out, and the task stays; an entry of `asks` that is no
object is left out alone. Without it nothing is said: nothing is open, or the computer's app is older. A phone from before it leaves it out.

`waiting` is what only the person can move on, oldest first, at most 50. It is the desktop app's *Needs you*:
one rule, worked out by the computer and never by the phone. A task may be in it more than once (a question
each), so "2 tasks wait for you" counts tasks, not entries.

| field | what |
|-------|------|
| `id` | names this question (22 to 64 characters of base64url). Made from what is asked, its options and when it was asked (at least 128 bits of a SHA-256, so a chat cannot make a second question with the same id). It stays the same while the question does, over restarts too: a phone notifies once per `id` |
| `task`, `agent?` | the task and its chat |
| `kind` | `decision`: the chat asks something. `approval`: it needs a right it does not have (a command, a folder, a step that was refused). `signIn`: somebody has to sign in at the computer. `review`: finished work the person looks at. `failed`: the chat gave up or its run failed |
| `since` | since when |
| `question?`, `detail?` | the chat's words (500 and 1500 characters). Without them the phone has a sentence of its own per `kind` |
| `note?` | what the manager wrote to the person about it (1000 characters) |
| `choices?` | `[{label, recommended?, act?}]`, at most 5, in the chat's order. `act: "approve"` is the app's own option (finished work is good), which the phone says in its own language |
| `text?` | `true`: an answer in words is taken |
| `strong?` | `true`: picking an option needs a strong key. A phone without one says how to get it, or that this is answered at the computer |
| `need?` | for `approval`: the sort of right, `command`, `network`, `folder` or `computer-use` |

It can be answered when the task's `can` has `task.answer`. Otherwise the phone shows the question and no
buttons for it.

An entry goes when the question is answered, when the task is handed back to the manager, or when the task's
status changes: the computer publishes the board again within about 3 seconds. An answer in words
(`task.reply`, or the same in the app) closes the chat's questions from before it; what still needs one is asked
again, with a new `id`. An answer that names its question (an option, or `task.answer`) closes that one only. A permission stays until it is given or the chat goes on without it. The desktop
app goes by the same (`packages/core/src/asked.ts`), also with the cloud off.

**No blind yes.** What is `strong` has `choices` only when `question` or `detail` says exactly what they allow.
When that is cut, or cannot be said without something that never goes in, there are none, and it is answered at
the computer. On another computer's board it never has them. Today only two sorts have them: the command that a chat's Terminal window asks for, when the app
reads that question in the window itself, and a permission that the chat named with its value. Refused steps, a
sandbox the app only guessed, full access and trust in a folder have none. Options that would read the same
once a path is cut are left out too, also when nothing is `strong`.

**What never goes in**, here (what a phone can open), in the texts of `manager` and `info` and in the `detail` of a command's result: prompts, the plan's texts (a task's description, instructions, acceptance), the `fix` of
a problem, what an option tells the chat (`reply`), environment variables and keys. A path on the computer in
somebody's words is cut to its last part (but for the folder of [what a chat prepared](#what-a-chat-prepared)), and `•••` stands where a value or a key was. They are found by how they
look (`packages/server/src/cloud/words.ts`), before the text is cut to its length: a second line behind the
encryption, not a promise that every secret is known as one. Only what the person wrote to the manager stays as it is
(`message`, `messages`, `queued`): the phone changes a message, or sends it again, from what stands there.

What waits is part of `board` and not a document of its own: a question and its task are always of the same
moment and under one signature, and the hub, which sees documents' names and when they change, does not learn
when something waits for the person. The same goes for the document each computer writes for the others.

### `info`

What a project is made of: technologies, folders, commands, CI and CD with the last results, and when that was collected. The computer
collects it from the project's files when the person asks for it ([what is read](../project-info.md)), never by itself. The form is
`packages/core/src/phone-info.ts`, what goes out is named field by field in `packages/server/src/cloud/info.ts`, and the examples are
under `info` in `protocol/vectors/phone.json`.

`{v: 1, at, about?, tech: […], parts: […], commands: […], ci: {workflows: […], others: […]}, runs: {problem?, at?, branches: […]}, problems: […], more?}`

| field | what |
|-------|------|
| `at` | when it was collected, by the clock of the computer that signed the document |
| `about?` | what the project's own files say it is |
| `tech` | `{kind, name, versions}`; `kind`: `language`, `library`, `tool`. A version is as the file has it (`^19.0.0`) |
| `parts` | `{path, name?, about?, uses}`: folders of the project, by their place in it |
| `commands` | `{kind, command, in?, usual?}`; `kind`: `test`, `build`, `check`. `in`: the folder to type it in. `usual`: it stands in no file, it is what everybody types with this tool. To read; no command of the protocol runs one |
| `ci` | `workflows`: `{name, on: [{event, branches?, tags?, cron?}], jobs: [{name, kinds}]}`; a job's `kinds`: `test`, `build`, `check`, `deploy`, or none when its steps do not tell. `others`: other services there is a file for |
| `runs` | `branches`: `{name, main?, current?, results: [{workflow, result, at}]}`; `result`: `success`, `failure`, `cancelled`, `skipped`, `running`, `other`. `at`: when GitHub was asked. With `problem` there are no results or only older ones: `noGit`, `noRemote`, `otherHost`, `noGh`, `signedOut`, `noAccess`, `offline`, `failed` |
| `problems` | `{file, why}`: files that were left out; `why`: `syntax`, `tooLarge`, `link`, `unreadable` |
| `more?` | the computer knows more than is here |

The lists are always there, also empty ones. At most 60 technologies, 40 folders, 40 commands, 20 workflows with 12 jobs and 6 events each, 2 branches with
20 results, 10 files; 120 characters in a name, 240 in a description (`PHONE_INFO_LIMITS`). All of it is shown as plain text.

**What stays on the computer**: where the code folder is, the repository's address, the scripts behind the commands, which file said what, and
what `git` or `gh` wrote when they failed (`problem` is one of the words above). The texts are cleaned like those of the board, and every
address on the net is taken out of them as well. A folder or a name that would have to be changed for that is left out whole.

**Who**: the computer that [manages the project](#which-computer-manages-a-project), for the projects that [go out](#which-projects-go-out). It publishes what it
collected itself, so when another one takes over, that one's information takes the place, with its own date. While that one has collected none, the document that is there stays.
`{"v": 1}` stands in the place of the information of a project that does not go out any more: a reader takes it as none.

**`project.refresh`** has it collected again. It is sent to the computer that manages the project; another one says `elsewhere`. It takes the project
and nothing else: with anything in `args` it is `invalid`. The computer knows the folder and what it does there.

- **The button is there only when `can` of the [board](#board)'s project names it.** The board always comes from the computer that manages the project
  now. An older app writes no `can` there, and neither does a computer whose `policy.json` does not let the command through. The document `info` alone
  says nothing about it: another computer may have written it.
- **The answer comes when it is over**, mostly after a few seconds and at most after about a minute; the new document is there then, or comes a moment later. Other commands are done meanwhile. A computer
  that is closed before that does not answer.
- **Once**: whoever asks while it goes on for that project waits for the same collection and gets the same answer. `busy` when it was collected less than a minute
  ago, by whoever, or did not work then, and while another project's information is being collected.
- **When it does not work** the document stays as it is, and the answer has a `code`: `noFolder` (there is no code folder), `tooWide` (it is the home folder or one above it),
  `slow` (it took over a minute), `failed`. When only GitHub could not be asked, it did work: `runs.problem` says why.
- An app that does not know the command says so (`invalid`, or no `code` in versions before there was one).

### Old and new versions

- A reader leaves out fields and `can` entries it does not know. An unknown `kind` is shown like `decision`, an
  unknown `need`, `act` or `code` as if it were not there, an unknown `status` or `shown` as plain text.
- An entry of `tasks`, `waiting` or `chats` that cannot be read is left out, and the rest counts. `choices` is
  different: they are picked by their place, so one that cannot be read means that none is offered.
- A writer leaves out a field that has nothing in it and never writes `null`; it never changes what a field
  means. `v` goes up only when an old reader would get something wrong; a reader that meets a higher `v` than
  it knows says that it needs an update.
- An old computer writes no `can` and no `waiting`: the phone shows none of the new buttons, and says that this
  computer cannot tell what waits, not that nothing does.
- An old computer writes no `info`, and an old phone does not ask for it: it reads the documents it knows by their names.
- A computer refuses an action it does not know. So something new a command should do is a new action, not a
  new argument of an old one.

## The vault

Passwords that only phones open. It has a place of its own on the hub and belongs to no project. Why it is as it is, and what each field means: [vault.md](vault.md#what-is-stored). In short:

- **Who is in it** says a chain of `vault.roster` records, each signed by a phone that the one before has (or once by the recovery kit). Neither the hub's list of devices nor a computer's trust list makes anybody a member.
- **What happened** says a chain of `vault.change` records for each phone, signed by its *strong* key; each names the items it changes by the SHA-256 of their closed text.
- **Every reader checks both chains itself**, in the same order and with the same words. A computer's key counts for nothing in them.
- The five envelopes of the vault have just the fields they need: `{vault}` for `vault.unlock`, `vault.read` and `vault.remove`, for `vault.release` [the answer to a request](vault.md#messages), and for `vault.fill` `{vault, req, box}`, [the answer for a form in the browser](vault.md#filling-in-the-macs-browser).
- **Other names than the described ones are not passed over here**: they make it malformed.
- **A device of the kind `vault`** is the vault's service on a Mac. It signs in, has a stream, sends and takes commands and reads of its vault what is open to chats. All else the hub refuses it with `403` ([the table](vault.md#the-device-kind-vault)). No computer or phone
  puts it into its trust list.

The examples that TypeScript, Go and Kotlin hold to, right and wrong ones: `protocol/vectors/vault.json` (made by `scripts/vault-vectors.ts`).

## HTTP API (prefix `/v1`)

Sign-in gives a session token (12 hours); send it as `Authorization: Bearer <token>`. Keep one session and
use it for everything: signing in takes two requests of the few an address may make without a session (10 at
once, 30 a minute, shared by all behind the same address), and a device's 21st session ends its oldest. Sign in
again only after a `401`; after a `429` wait. A computer that is refused a session asks for none for 5 seconds,
whoever in the app wants one.

The body of a request is one JSON value in UTF-8. The lists in it, `events`, `grants`, `rosters` and `bodies`, stand there once and hold
only objects. Anything else is refused with `400`, and nothing of it is saved.

What a computer could not send (a board, the manager's state, events, a key, or its look at the device list) goes
again by itself, after a `429`, an error of the hub or a broken connection: after 1 second, then twice as long each
time, up to 30 seconds, by one timer for all of it. Each project and document fails on its own and holds no other up.
What failed waits for that timer, also when it changes meanwhile; a change to the trusted devices goes at once. After a
new connection everything that is not there goes again. Whom a key goes to is worked out anew at each try, so a
device taken out meanwhile gets none.

| method and path | who | what |
|-----------------|-----|------|
| `GET /health` | anyone | `{ok, hub, version}` |
| `POST /devices` | anyone (rate limited) | register `{name, kind: node\|app\|browser\|vault, jwk, enc, strong?, setupCode?}` (`enc`: its `device.enc` record). A name has at most 80 characters, the record 4 KB. With the setup code (first device only, a computer or a strong key; 409 for others, and the code stays valid): active owner. Otherwise pending until `pairUntil` (10 minutes); 429 when 5 from this address wait, or 20 in all; where a device of this hub is signed in from, only the 5 count. A network of IPv6 (/48) is one address. The body of this and the two below: at most 16 KB |
| `POST /auth/challenge` | active device | `{kid}` → `{challenge}` (1 minute) |
| `POST /auth/session` | active device | `{envelope}` of type `auth` for the hub's id with `{challenge}` → `{token, exp}` |
| `DELETE /auth/session` | session | sign out: its streams end too |
| `GET /devices` | session | the registry, with the approval and revocation envelopes that [it keeps](#what-the-hub-keeps) and who approved each device (`approvedBy`, the hub's word). Of active devices also [whether they are connected](#who-is-connected): `online`, `seenAt` |
| `POST /devices/approve` | session | `{envelope}` of type `device.trust` signed by the session's device; must match the key, kind and strength that registered; at most 4 KB, with a name of at most 80 characters. 403 unless the signer is a computer or has a strong key; `507` when [too many devices](#what-the-hub-keeps) are in |
| `POST /devices/revoke` | session | `{envelope}` of type `device.revoke`, at most 4 KB. 403 unless the signer is a computer, has a strong key or names itself; 409 when no active device, or none that may approve others, would be left. → `{kid, state, revoked: [ids]}`: those it let in go with it, each with a `device` event of its own that carries this envelope. For a device that is out already nobody goes (`revoked: []`): the others are told, and the hub keeps this envelope only when it has none for that device, or one whose signer was taken out since. Commands of the devices that go, and those that wait for them, are deleted |
| `GET /projects`, `PUT /projects/{id}` | session | list; create or rename `{name}` (`id`: `[a-z0-9][a-z0-9-]{0,63}`, the plan's `project.id`); `507` past 200 projects ([some make room](#what-the-hub-keeps)), or 100 made by this device |
| `POST /projects/remove` | session | `{envelope}` of type `project.remove` for the hub's id with `{project}`: [deletes it](#removing-a-project-that-nobody-shares) with all the hub has of it → `{project, state: "removed"}`. 403 unless the signer is the session's device and a computer or a strong key; 404 when there is no such project; 409 `{error, computers: [ids]}` while another computer that is in has something in it. An older hub answers 405 |
| `POST /projects/{id}/events` | session | `{events: [{oid, event}]}` (≤ 500, each ≤ 128 KB, closed and signed by the sender for `event:<oid>` of this project: anything else is refused); numbered in arrival order and saved together, all or none; the same `oid` from the same device is kept once, as long as it is there. `429` past 6,000 events of a device at once, or 3,000 a minute: the rest later |
| `GET /projects/{id}/events?after=&limit=` | session | `{events: [{seq, at, origin, oid, event}], last}`: about 2 MB at a time, ask again until `last`. `seq` grows, with gaps where [older ones were dropped](#what-the-hub-keeps) |
| `GET /projects/{id}/docs/{name}` (`?rev=`) | session | `{rev, at, by, body}` |
| `PUT /projects/{id}/docs/{name}` | session of a computer | `{base, body}`: a new revision on top of `base`, closed and signed by the sender for `doc:<name>` of this project (`400` otherwise, and for the content of a revision the hub still has; `403` for a device that is no computer); `409 {rev}` if another came first; `507` when it does not fit |
| `GET /projects/{id}/docs/{name}/history` | session | revisions, newest first, without bodies |
| `PUT/GET/DELETE /projects/{id}/files/{file}` | session | a closed file `{n, c}` (≤ 8 MB, kept for a day, an id used once; `507` when 50 files or 64 MB of this device wait, or 200 files or 256 MB in all). It may take two minutes on its way, any other request one |
| `POST /projects/{id}/keys` | session | `{grants}` (≤ 200): `key.grant` records signed by the session's device, each for an active device and at most 4 KB |
| `GET /projects/{id}/keys` (`?given=1`) | session | the grants for this device; or which key it gave to whom |
| `GET/POST/DELETE /projects/{id}/leases/lead` | session; `POST`: of a computer | the lead lease, the only one: `POST {ttlMs ≤ 60000}` takes or renews, `403` for a device that is no computer; `409` with the holder; `epoch` goes up when the holder changes, also over a restart of the hub; `seekers`: other computers that asked in the last minute (`GET ?seek=1` counts as asking) |
| `POST /commands` | session | `{envelope}` signed by the session's device for an active device; queued until it expires; `429` when 200 to that device, or 16 MB in all, wait |
| `GET /commands/{jti}` | sender or target | `waiting`, `delivered`, `done` with its result |
| `POST /commands/{jti}/result` | target | `{record}`: a `result` record, once |
| `PUT /status` | session, of a computer | `{records}` (≤ 200): `status` records signed by the session's device, one for each device it trusts, each closed and at most 8 KB. They take the place of all it said before; one for a device that is not active is left out |
| `GET /status` | session | `{records}`: what each computer said last to this device |
| `/vaults`, `/vaults/{id}/…` | members, by the vault's roster | [the vault](vault.md#where-vaults-are). An older hub answers `404` |
| `GET /stream?projects=a,b&after=a:12,b:40` | session | server-sent events (below) |

### Who is connected

`GET /devices` says it of each active device, and only there: to a signed-in device that is approved, to nobody else.

| field | |
|-------|--|
| `online` | `true` while the device has a [stream](#stream) open |
| `seenAt` | when the hub saw it last, in milliseconds by the hub's clock: its last request, or the end of its stream. Only when `online` is `false`; missing when the hub has not seen it since it notes this |

- **An older hub sends neither.** A device then says nothing about it: a missing `online` is not `false`. For a device that
  waits for approval or was taken out, a hub never sends them.
- **It is the hub's word, for showing only.** Nothing is trusted, sent or decided by it. A reader takes a `seenAt` that lies ahead
  as now, and does not go on calling a device connected when it could not read the list again.
- **A connection that dies without a word** (a computer that falls asleep, a phone that loses its network) counts as open until the
  hub's system notices, which can take some minutes.
- The hub has the times in memory and writes them to `seen.json` in its data folder at most every 10 minutes, and when it
  stops. After a hub that broke off they may be up to 10 minutes too early. Of a device that was taken out none is kept.

### How a computer is doing

Each computer tells the devices it trusts how busy it is (`packages/core/src/vitals.ts`, `packages/server/src/cloud/computers.ts`,
`hub/server/status.go`). It is about the computer and not about a project, so it is no document of one. Whether a computer is connected
is not in it: that is [`online` and `seenAt`](#who-is-connected).

A `status` record per device, its box closed for that device alone, with

`{v: 1, app?, since?, cpu?, cores?, memory?: {free, total}, disk?: {free, total}, chats?, limits?: [{cli, until, known}], fill}`

| field | |
|-------|--|
| `app` | the app's version |
| `since` | when its connection to the hub began, in milliseconds by its own clock. Another one than before: it connected again, maybe after an update that did not change `app`. For [asking it for a project](#back-from-a-backup); no screen shows it |
| `cpu`, `cores` | how busy the processor was since the last look (a minute), all cores together, in whole percent; how many cores |
| `memory` | in bytes. `free` is what programs can still get, also what the system only uses to be faster |
| `disk` | in bytes, of the disk the app keeps its data on |
| `chats` | how many chats are at work, in all projects of that computer, also those this device does not know |
| `limits` | the accounts that wait for their usage limit, at most 6, the ones that go on first: the program's name, until when, and whether the program said so itself (`known`) or it is worked out. An empty list: none waits |
| `fill` | makes the content 2048 bytes long, whatever it says |

- **What is missing is not known**, and is shown as that. A reader checks each field for itself: one that is wrong is not known
  either, and the rest counts. A `v` it does not know says nothing.
- **Nothing personal is in it**: not whose account waits nor what the program wrote about it, no name of a project, task or folder. What a
  computer's chats work on is in the board (`computer`). None of it is written into a log.
- **When**: a computer looks at itself once a minute, and says something only when there is news: a chat more or less, another limit, the
  processor by 20 points, free memory by 10 points of the whole, free disk by a tenth and at least 1 GB. Without news every 5 minutes. Also
  when it connects, and when the devices it trusts change. So it is one request a minute at most, and none while no device is trusted.
- **Who hears of it**: the stream tells computers (`status`). It does not tell apps, so that a phone is not woken up for it: an app asks
  `GET /status` when its screen for it opens, and again while that is open.
- **How old it is** is the record's `iat`, by the clock of the computer that says it. A reader takes only a record of a computer it trusts, for
  itself, and none that is older than the one it has. It is how the computer is **now** only while the hub calls that computer
  connected and the record is less than 11 minutes old. Else it is how it was then, and is shown with its time. **The same holds for
  whoever decides something by it**: the hub can hold a record back or bring an old one, but not change its time. Nothing is started, allowed
  or trusted by it alone.
- **An older computer** says nothing: it is not known how it is doing, and that is no error. **An older hub** answers `404`; the computer
  does not ask again before its next connection.
- **The hub** has the last record of each computer for each device in memory only. After it was started anew it has none until the computers
  connect again; of one that is off then, only `seenAt` is left. Of a device that is taken out it forgets all at once.

The test vector is `status` in `protocol/vectors/seal.json`.

A device that nobody approved in time stays in the list as `pending` with a `pairUntil` that is past, until the hub clears it
away. The apps show it as run out, not as waiting: it has to register again.

## What the hub keeps

Copies, up to a limit: the computers have the events, and write the documents anew.

| what | at most |
|------|---------|
| devices | 500, besides those that wait for approval. When all places are taken, the devices that were taken out first make room, but for those that a device which is still in goes back to: who let it in, who let in or took out that one, and so on. When only such are left, no more are let in (`507`) until some are taken out |
| projects | 200, and 100 made by one device. When all places are taken, a project makes room in which only devices that were taken out have anything (made it, wrote an event or a revision, gave a key), the one with the least in it first |
| events of a project | 64 MB and 50,000; past that the oldest go, first of the device that wrote the most |
| documents of a project | 16, with 32 MB of revisions; past that the older revisions go, never the last one of a document. Of all but `plan`, 10 to 100 revisions in any case |
| all projects together | 1 GB and 400,000 events; the project that takes the most gives first |
| files that wait to be taken | a day; 50 and 64 MB of one device, 200 and 256 MB in all. Nothing makes room for a new one: the answer is `507` until some are taken |
| [vaults](vault.md#where-vaults-are) | 20, and 3 made by one phone; of each 1,000 items and 32 MB, 20,000 changes, 500 rosters. Nothing makes room: the answer is `507`. An item that is replaced or deleted is deleted at once. Of a vault that was removed, the signature that removed it (the last 100) |
| how computers are doing | the last `status` record of each computer for each device, 200 of one computer; in memory only |
| a device at a time | 8 streams (the oldest ends for a new one), 64 MB of memory for its streams and the requests being answered (`429`; one request alone always passes), 16 MB of commands, 4,000 keys given. What is sent or read counts four times, which is about what the hub needs to check and save it; a stream counts 512 KB, and what waits for it |

Of a device that was taken out the list keeps its id, key, name, times and its revocation; not its `enc`, and its approval only
as long as something that it signed still counts (it let in a device that is in, or took one out). So a computer that was off
meanwhile can still check each signature that counts, and trusts nobody that it would not trust by the whole list. A device that is
no longer in the list is not in: it can register like any stranger, and needs an approval with its code like one. A computer that did
not hear in time that it was taken out may go on listing it; it gets nothing from the hub all the same.

A project that made room, or [was removed](#removing-a-project-that-nobody-shares), and is made again is a new one, with another
`createdAt`: its events begin at 1. A computer that sent it something before sees that by the time, and sends all of it again. A stream that is open sends them from the first on.

A document whose last revision is from a device that was taken out also makes room: nobody takes it from there any
more. When nothing older is left, the answer is `507` and what is there stays.

## Stream

`GET /v1/stream` stays open (a comment every 25 seconds). Commands waiting for the device begin right after `hello`, in
the order they came; the events after each cursor come in turn with them, then what happens. The events of a project
come in their order, each once; there is no order between them and the other messages. A device that hears nothing for a minute
takes the connection for dead and makes a new one. The hub ends a stream with its session (after 12 hours, or when it
is signed out) and when the device is revoked. A stream's connection ends with it (`Connection: close`), so that a proxy
hands it on to nobody.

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
| `status` | `{record}`: [how another computer is doing](#how-a-computer-is-doing), closed for this one. Only to computers |
| `vault` | `{vault, roster, seq, kit?}`: something is new in [a vault](#the-vault); only to its members |
| `project` | `{project, state: "removed"}`: it is not on the hub any more. A phone reads the list again; a computer that still has it open makes it anew |

A slow client misses nothing. Events and commands do not wait in the hub's memory: a stream knows how far it is, and
the next ones are read when they are sent, however many there are. The other messages wait, up to 1 MB. A stream ends
when more of them wait, or when nothing of it is taken for a minute; the client comes back with its cursors and reads
documents, devices and results anew.
