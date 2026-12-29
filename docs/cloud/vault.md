# Vault: design

**State: a design of 2026-12-29. Nothing of it is built.** It says what the vault protects from, what is stored and sent, and who may do what.
What was decided by the owner is marked *decided*. What depends on the trial of the phones' key hardware is marked **[A1]** to **[A7]** and
listed under [Assumptions](#assumptions-that-wait-for-the-key-trial); the format is fixed only when they are settled. Until an independent person who knows
Rust and cryptography has reviewed the finished parts, the vault takes made-up secrets only, and the app says so on the screen.

- [What it is](#what-it-is) · [Threat model](#threat-model) · [Members and keys](#members-and-keys) · [What is stored](#what-is-stored)
- [Two phones write](#two-phones-write) · [Phones come and go](#phones-come-and-go) · [Recovery](#recovery)
- [The hub](#the-hub) · [A chat uses a secret](#a-chat-uses-a-secret) · [States](#states)
- [Rules and where they hold](#rules-and-where-they-hold) · [Attacks to try](#attacks-to-try) · [Assumptions](#assumptions-that-wait-for-the-key-trial) · [Open decisions](#open-decisions) · [Order of work](#order-of-work)

## What it is

One vault with two sorts of items:

- **Personal** (every new item): a password manager on the phone. The person adds, finds, shows and fills in passwords there. No computer is needed for it.
- **Open to chats**, when the person says so for that item: a chat on the Mac can have the secret *used*, for a request to an API at first, and never sees it.
  The person approves on the phone, with a fingerprint or face.

Decided by the owner, and different from the first draft of the idea:

| decided | what follows here |
|---------|-------------------|
| It is a personal password manager too | items are the phone's, not the Mac's; a Mac without the vault service, or none at all, takes nothing away |
| The phone adds and opens items while the Mac is off | **every phone writes**; the Mac's service writes no item at all. So there are several writers, and [a rule for that](#two-phones-write) |
| iPhone is in | one format that the Secure Enclave can open: P-256 |
| First the phone, then chats, then the Mac's browser | the stored format does not need the service; the service is added to it later |
| Chats get a macOS user of their own before the service comes | the service [refuses](#the-service-on-the-mac) to work for chats that run as the person |
| The service is in a repository of its own | this document and `protocol/vectors/vault.json` are the contract between the two |

Also decided, and unchanged: the hub stores the secrets closed and cannot open them; only a phone can open them, a Mac alone opens none; approvals are signed on the
phone; one-time-code secrets (TOTP) stay on phones, and a Mac gets at most the code of the moment; code from SMS or mail is typed by the person; no security by
hidden code; no paid developer account is assumed. Service in Rust, phone in Kotlin, hub in Go with the standard library only, desktop in TypeScript.

**Not in it**: signing in to a website for a chat, and passkeys. They come later. Banking and payments: the app advises against such items.

## Threat model

### What is protected

The secrets (passwords, API keys, TOTP secrets, notes); which sites and accounts the person has; that nothing is used without the person; and that nothing is lost.

### Who may try, and what stops them

| who | may do | what stops them | what stays |
|-----|--------|-----------------|------------|
| **The hub**, taken over | read, change, hold back, bring back and make up whatever goes through it; lie about devices | everything is closed for the members and signed by one; members come from the [roster](#the-roster), never from the hub's device list; gaps and old copies are [found out](#what-a-lying-hub-can-do) | it can hold back the newest changes, delete its copy, and see [what a hub sees](#what-the-hub-sees) |
| **A chat with full access, as the person's own user** | read the person's files, the Mac's device key from the Keychain, sign as that Mac, approve devices at the hub | a computer's signature counts for nothing in the vault: no roster, no item, no approval. The service refuses callers that run as the person | it can take the phone off the hub's device list (a nuisance: nothing is lost, the person lets it in again) |
| **A chat in its own macOS user** | talk to the service's socket, ask for anything, say it is another chat, write misleading reasons, ask again and again | the answer has fixed words; what the phone shows comes from the item, not from the chat; each use needs the phone; limits on open requests | what a site does with an approved request; who asks is only a claim, and shown as one |
| **The AI that manages a project** | answer questions for the person | requests of the vault are not questions of the board, and no answer but the phone's counts | |
| **A phone that was taken out** | keep all it had, ask the hub for more, sign as before | the hub gives it nothing; what is written afterwards is not closed for it; what it signs after its last counted change is refused | **what it could open before, it may still know**: those secrets have to be changed at the site ([list](#a-phone-is-lost-or-taken-out)) |
| **Somebody with the locked phone** | read its storage | items open only with a key that stays in the phone's hardware and asks for its person at every use, or for some seconds **[A1]** | |
| **Somebody with the phone and its PIN** | add a fingerprint of their own | that ends both keys of the vault on this phone, for good: it opens and signs nothing any more | they see what the unlocked app shows without a finger: that there is a vault, not what is in it |
| **Somebody who finds the recovery kit** | try to open it | it is closed with words the app made (about 77 bits), through Argon2id; without a device that is in at the hub it has nothing to open | kit *and* words together are the vault. The other phones say so when a kit is used |
| **A website or app that looks like another** | get a password filled in | the address must match exactly; nothing is filled into a frame of another site | the person can still copy a password and paste it anywhere |
| **Whoever controls what is installed on the Mac** | put another program in the service's place, or show a password window that is not the system's | [the installer's rules](#the-service-on-the-mac) | |

### Not protected from

- A phone or a Mac that somebody controls with the system's or an administrator's rights. While an item is open there, they have it.
- What a chat does with the *result* of an approved request, and a site that sends the key back in a way nobody looks for.
- The person approving what they should not. The page says what it is; it cannot say whether it is wise.
- A password *and* its one-time codes in one vault are one factor for whoever opens the vault. The app says so when a TOTP secret is added to an item with a password.

### What a lying hub can do

| it | what happens |
|----|--------------|
| changes or makes up an item, a change or a roster | the signature does not fit: refused |
| brings back an older item or list | the change that replaced it is known on this phone, or is named by a later one: refused |
| leaves out a change in the middle | the numbers of its writer have a gap: the vault says *something is missing*, and which phone has it |
| holds back the **newest** changes | not noticed until the next change that builds on them. Every phone shows when and by which phone the last change was made |
| shows two phones different histories | noticed at the first change of one that reaches the other |
| gives an old history to a **new** phone, or after recovery | nothing on that phone tells it. It shows date and phone of the last change and asks the person; the kit holds the numbers of the day it was made, and older than that is refused |
| forgets everything | each phone has a closed copy of all of it and sends it again |

## Members and keys

A **vault** has members. Who is one is written in its [roster](#the-roster), and nowhere else: not in the hub's device list, not in a computer's `trust.json`.

| role | may | may not |
|------|-----|---------|
| `phone` | change items, change the roster, open secrets, approve requests | |
| `kit` (recovery) | open secrets; sign **one** thing: a roster that lets a new phone in | change items, approve requests |
| `service` (the Mac) | read the items that are open to chats, ask phones | open a secret by itself, change items or the roster, let anybody in, learn anything of a personal item but that there is one |

### A phone's keys

| key | where | asks for the person | in the vault it |
|-----|-------|---------------------|-----------------|
| everyday key (P-256, exists) | Keystore / Secure Enclave | never | brings closed content to and from the hub; reads a request; declines and locks |
| *strong* key (P-256, signs, exists) | Keystore / Secure Enclave | at every signature | signs changes, rosters and approvals. Its device id is the member's id |
| **vault key** (new) | Keystore / Secure Enclave, hardware only | **[A1]** | opens what is closed for this member, and nothing else |

- **Why a new key.** The phone's present key for opening asks for nobody, and on Android 12 it is in the app's memory ([why](security.md#android-12-the-encryption-key-is-in-the-app)).
- **A key in software is refused**, unlike the phone's other keys: the vault is not set up on such a phone, and the app says why.
- Both keys that ask for the person end when a fingerprint or face is added to the phone, or all are removed. The app says so beforehand, and what to do [then](#a-new-fingerprint-or-face).
- PIN and pattern do not do instead of the finger.

### The other keys

| key | made | held |
|-----|------|------|
| part key (32 random bytes) | for each secret of an item, anew whenever that secret changes | only closed, for each phone and the kit |
| list key (32 random bytes) | with the vault, and anew when a phone goes | closed, for each phone and the kit |
| kit's two keys (P-256: one signs, one opens) | on the phone, when the kit is made | in the kit only |
| service's two keys (P-256) | by the service | its own folder, 0600, of its own system user |
| request key (P-256, one pair for each request) | by the service | its memory only |

No new method: P-256, HKDF-SHA256, AES-256-GCM, ECDSA and the shapes of [records, boxes and envelopes](protocol.md#records) as they are, with contexts of their own.
Argon2id for the kit is the one addition.

## What is stored

Four things: the **roster** (who), **changes** (what happened, in order), **bodies** (the items), and on each phone a closed copy of all.
Rosters and changes are [records](protocol.md#records) signed by a strong key, with these new types. All rules of [one reading](protocol.md#envelope)
hold for them and for bodies: names in small letters, whole numbers, no name twice.

| record type | signed by | body |
|-------------|-----------|------|
| `vault.roster` | a phone's strong key, or the kit's key | the members from now on |
| `vault.change` | a phone's strong key | which items have which new body |
| `vault.join` | the one who wants in | its keys, before it is a member ([how](#a-second-phone)) |

Four new envelope types go with them, as they make somebody do something and must end: `vault.release` and `vault.unlock` (for the service), `vault.read` and `vault.remove` (for the hub).
Records and envelopes of these types are refused by what is there today, and nobody sends them there.

*Hash* below is SHA-256 in base64url (43 characters) over the ASCII bytes of a record's `payload`, or of a body's `text`, exactly as sent.

### The roster

```json
{
  "v": 1, "vault": "v_…", "n": 3, "prev": "<hash of roster 2>",
  "members": [
    {"kid": "d_…", "role": "phone", "jwk": {}, "day": {}, "open": {"alg": "p256", "key": {}}, "proof": "hardware"},
    {"kid": "d_…", "role": "kit", "jwk": {}, "open": {"alg": "p256", "key": {}}, "tried": 1800000000000},
    {"kid": "d_…", "role": "service", "jwk": {}, "open": {"alg": "p256", "key": {}}}
  ],
  "gone": [{"kid": "d_…", "last": 41}],
  "list": "<id of the list key that new items use>",
  "grants": [{"key": "<list key id>", "to": "d_…", "by": "d_…", "box": {}}]
}
```

- **`vault`** is `v_` and the first 22 characters of the hash of the first roster, which has no `vault`, no `prev` and `n` 1. So an id cannot be given to another vault.
- **`jwk`** is the key the member signs with; `kid` must be [its id](protocol.md#keys-and-device-ids). `day` is a phone's everyday key: what it signs counts only for declining and locking.
- **`open`** is what secrets are closed for. `alg` is `p256`; `rsa3072` is kept free for phones whose hardware cannot do it **[A2]**. The algorithm belongs to the member, not to the vault, so an
  iPhone and an Android phone can differ.
- **A chain**: each names the hash of the one before. A member goes by the newest it has, never back to a smaller `n`. A roster counts when it is signed by a `phone` of the one before, or by its `kit` within [these limits](#recovery).
- **`gone`**: phones that were taken out, each with the number of its last change that counts (0: none). What it signs after that is refused, whenever it says that it was written; so is what it had
  written without a connection and never sent. Its id never comes back: a phone that is let in again has made new keys, as at the hub.
- **`grants`**: list keys, each in a [box](protocol.md#boxes-for-one-device) with the context `aitrack-vault-wrap-v1` and the purpose `<vault>\nlist\n<key id>`. Only the new ones: earlier
  rosters have the others. A new phone or kit gets all of them, a service none.
- **`proof`**: `hardware` when the phone's maker vouched for its keys and that was checked, `word` when only the person did **[A5]**.
- At most 8 members: 5 phones, 1 kit, 2 services. No names in it: they are in the closed list of each phone.
- **Two rosters after the same one** (only a lying hub, or two people at the same moment, can bring that about; an honest hub takes the first): the vault is `split`. Nothing is changed or approved until a phone
  signs a roster on top of both (`also`: the hash of the other), with only the members that **both** have. Whoever is missing then is let in again with its code.

### A change

```json
{
  "v": 1, "vault": "v_…", "roster": "<hash>", "n": 42, "prev": "<hash of this phone's change 41>",
  "seen": [{"kid": "d_…", "n": 17, "hash": "…"}],
  "items": [
    {"item": "<32 hex>", "ver": "<hash of the new body>", "over": ["<hash of the body it replaces>"]},
    {"item": "<32 hex>", "over": ["…"], "gone": true}
  ]
}
```

- **`n` and `prev`**: each phone numbers its own changes without a gap.
- **`seen`**: the last change of each other phone that this one knew. That is how a missing one is noticed.
- **`over`**: which bodies this one takes the place of. The rule for [two phones](#two-phones-write) rests on it, and on no clock.
- **`same: true`** on an entry: only who can open it has changed, not what is in it (a new phone).
- **One signature for up to 200 items**, so that taking in 600 passwords asks for three fingerprints and not for 600.

A reader takes a change when: the signer is a `phone` in the roster it names, and that roster is in the chain; the signature fits; `n` follows the last one of that phone and `prev` is its hash; it is not
past the `last` of a phone that is gone. It takes a body when its hash is the `ver` of a change that it took.

### A body

`text` is the base64url of this JSON; `ver` is its hash. So a body cannot be exchanged for another, nor a part of it.

```json
{
  "v": 1, "item": "<32 hex>",
  "list": {"key": "<list key id>", "n": "…", "c": "…"},
  "parts": [
    {"id": "<32 hex>", "kind": "password", "by": "d_…", "n": "…", "c": "…",
     "wraps": [{"to": "d_…", "box": {}}]}
  ],
  "card": [{"to": "d_<service>", "by": "d_…", "box": {}}]
}
```

| section | what is in it | who opens it |
|---------|---------------|--------------|
| `list` | title, account, sites, app ids, tags, which kinds of parts there are, when each was changed; filled up to steps of 1 KB | phones, once the vault was unlocked (one confirmation for as long as it is open) |
| `parts` | one secret each: `password`, `api`, `totp` or `note`; filled up to steps of 256 bytes. At most 8 | a phone, with a confirmation; the kit |
| `card` | **only when the item is open to chats**: title, account, allowed hosts, methods and paths, the header the key goes into, limits | the service |

AES-256-GCM, with a new 12-byte nonce each time and this additional data:

```
aitrack-vault-v1\nlist\n<vault>\n<item>\n<list key id>\n<n>
aitrack-vault-v1\npart\n<vault>\n<item>\n<part id>\n<kind>\n<by>\n<n>
```

- **A wrap** is the part key in a box for one member: context `aitrack-vault-wrap-v1`, purpose `<vault>\n<item>\n<part id>`, from `by`. The purpose of a card's box is `<vault>\n<item>\ncard`.
- **A wrap for anybody but the phones and the kit of the roster that the change names makes the body invalid.** So no phone can be brought to close a secret for the service, by mistake or by a changed app, without the others noticing.
- **A part that did not change is taken over as it is**, with its `id` and `by`, and its wraps but for those of members that are gone: they are left out, which needs no key. So changing a title opens no secret. That is why a part is tied to vault, item and its own id, and the
  *version* only through the hash in the signed change.
- **A secret that changes** is a new part: new `id`, new key, new nonce.
- **Closing needs no secret key**, only the members' public ones: adding an item takes a signature and never opens anything else.
- A password's part may keep up to 5 earlier ones (`old`, each with the day it ended), for the site that did not take the new one. The person can clear them.
- A body has at most 32 KB. Recovery codes of a site are not taken; the app says why (they would undo the second factor).

### On the phone

A closed copy of rosters, changes and bodies, in the app's own folder and in no backup of the system: the vault works without a connection. In clear only while it is
used, and never in a log, a notification, a saved state, or a picture of the screen (`FLAG_SECURE`; on an iPhone a cover when the app leaves the front).
The list key is in memory while the vault is unlocked: until the app leaves the front, or 2 minutes without a touch. A secret is shown for 30 seconds. What is copied is marked as sensitive and taken out of the clipboard after 30 seconds.

## Two phones write

Phones write without asking each other, also without a connection. The rule:

> **A body counts until a change names it in `over`. When two count, both are kept and the person chooses.** No clock decides, and no password is lost silently.

| what happened | what comes out |
|---------------|----------------|
| Phone A changes an item, later phone B, which had A's change | B's names A's in `over`: B's counts |
| Both change the same item without knowing of each other | both count: the item is in `conflict`. The list says so, both are shown with phone and time, and the person picks one or keeps both as two items. The answer is a change over both |
| Both change different items | nothing to decide |
| A deletes, B changed the item without knowing | B's stays, and the item says that it was deleted on A. Deleting names what it deletes; it never takes away what it had not seen |
| Both delete | deleted |
| A stops opening the item to chats, B changes it without knowing | in `conflict`, and **an item in conflict is closed to chats**, whatever either says |
| A new phone was let in (`same`), and B changed the item without knowing | B's counts without a question: nothing else had changed. Of two that are both `same`, the one with the smaller hash. The app closes it for the new phone too before it goes out |

- **An item's id is used once.** After deleting, a new item gets a new id, so nothing old can come back under it.
- **Waiting to go out.** A change made without a connection is signed then, and goes as it is. Has the roster changed meanwhile, the hub does not take it (`409`): the app closes the items for the members of now and asks for one more
  confirmation. So a password written on a train is not closed for a phone that was taken out that morning.
- **Where the hub's order matters**: nowhere for items. For rosters the first one counts, and the second is made again on top of it.

## Phones come and go

### The first phone

1. The app makes the vault key and checks that it is in hardware. No finger or face set up, or no such hardware: no vault on this phone.
2. It signs the first roster: itself, and the kit.
3. The kit is saved and **tried**. Until then the vault is `setup` and takes trial items only.

### A second phone

Both directions, with the codes people know from [pairing](protocol.md#keys-and-device-ids) (80 bits, worked out by each from the keys themselves):

1. The new phone is in at the hub like any phone, with its strong key.
2. It signs a `vault.join` record, `{role, day, open, proof?}`, with its strong key, puts it on the hub for 10 minutes, and shows its **vault code**: the first 80 bits of the hash of that record, written like a device's code. So none
   of its keys can be exchanged on the way.
3. The person types that code on the first phone. It finds the record at the hub, works the code out itself, compares, checks the signature, and the proof **[A5]**.
4. The first phone shows the vault's code (the first 80 bits of the first roster's hash). The person types it on the new phone. So the new one cannot be led into another vault.
5. The first phone opens the part keys, closes each for the new phone too, and signs the roster and the changes. Many openings for one confirmation: **[A3]**.

A computer cannot do any of it, nor can its key: approving a device at the hub makes nobody a member.

### A phone is replaced

The new one is let in as a second phone; then the old one is taken out. In this order nothing has to be recovered. The app offers it as one way, *Move to a new phone*.

### A phone is lost, or taken out

1. **At once, from any computer or strong key**: take the phone off the hub (Settings → Cloud, as today). The hub then gives it nothing any more. That alone does not make it leave the vault: a computer has no say there.
2. **With another phone**: *Take out of the vault*. A new roster without it, `gone` with its last change, and a **new list key**. The app proposes this step by itself when a member is off the hub's list.
   **Without another phone**: [recovery](#recovery), which does the same.
3. **Change the secrets.** Nothing makes a device forget. The app lists every item the lost phone could open, the ones open to chats first, and ticks off each whose secret was changed since.

What it can still do: open what it had, if somebody gets past its lock *and* gives the finger or face. It gets nothing that is written from now on, neither the title nor the secret. Old bodies are **not** closed anew at this
point: it has them already, and doing it would only look like protection.

A hub that works together with the lost phone can go on giving it what it had, and keep the new roster from the other members. The service therefore asks for nothing by a roster older than the newest it saw, and
*Lock* on any phone stops it whatever the roster.

### A new fingerprint or face

Added on the phone, it ends the strong key and the vault key there. This is meant: whoever knows the PIN could have added theirs. For the vault that phone is a new one: let it in with the other phone, or with the kit.
The app warns before, names the kit, and says what happened after. Closed content stays on the phone, so nothing is lost with a kit.

### The service is taken out

A roster without it, and the cards for it go with the next change of each item. It holds no key that opens a secret by itself, so no secret has to be changed for this, except those a chat had used and that a site may have shown.
Taken off the hub, it reads nothing any more; the items stay, as they are the phones'.

## Recovery

One of two ways has to have worked before the vault is `ready`:

- **The kit.** Two P-256 keys, closed with AES-256-GCM under a key from Argon2id (RFC 9106; 256 MiB, 3 passes **[A6]**; 16 random bytes of salt) over **six words that the app picks at random** from a list of 7,776 (about 77 bits).
  A page to print with a QR code, or a file; the words are written down by hand and kept elsewhere. It has the vault's id, the hub's address, and the numbers of the last changes of that day.
  Never sent to the hub, a computer's vault folder or a cloud folder by the app. Nobody can reset the words.
- **A second phone.** It has opened a secret by itself. The app still recommends the kit: two phones can be in the same bag.

**The trial** is part of the setup. The app forgets what it knows of the kit, has the person scan the page and type the words, opens the trial item with it, and compares. Then a phone writes `tried` into the roster. Twice a year the app offers
to do it again. TOTP secrets are parts like others, so they come back too.

**Using it**, on a new phone:

1. The phone is let in at the hub as any device is. The person scans the page and types the words.
2. The phone asks the hub for the vault with an envelope of type `vault.read`, signed by the kit's key: read only, 15 minutes. The kit's key counts for this vault only.
3. It checks the whole chain, shows date and phone of the last change (*is that the last thing you did?*), and lists the phones that are in.
4. The person says which phones are gone (all are ticked). The kit's key signs the roster: exactly one new phone, no new service, and a **new kit**, as the old one was in use.
5. The new phone opens the part keys with the kit's key and closes them for itself and the new kit. The new kit is printed and tried at once; the old page is of no use any more.
6. The list of secrets to change is shown, as above.

- **Phones that are still in are told**: *the vault was opened with the recovery kit*. That is how a found kit shows.
- **The hub is lost**: any phone sends its copy to a new hub. **Hub and all phones lost**: only what was saved. The app offers to keep a closed copy of the vault next to the kit, and says from when it is.
- **Kit and all phones lost**: nothing opens the vault, by design.

## The hub

It stays a thin relay with the standard library only. It checks signatures and counts, and does not understand items.

### Where vaults are

Projects' [documents](protocol.md#documents-a-computer-publishes) do not fit: they belong to a project, only computers write them, and they keep old revisions, so that a deleted secret would stay. So there is a place of its own.

| method and path | who | what |
|-----------------|-----|------|
| `POST /v1/vaults` | the phone whose strong key signed it, in a session of that or its everyday key | `{roster}`: the first one. At most 3 made by one device, 20 in all |
| `GET /v1/vaults` | session | the ids of those the device is a member of |
| `GET /v1/vaults/{id}/rosters?after=` | member | the chain |
| `POST /v1/vaults/{id}/rosters` | a phone of it, or the kit after `vault.read` | `{roster}`; `409` when `prev` is not the last one |
| `GET /v1/vaults/{id}/changes?after=` | member | `{changes: [{seq, record}], last}`, in pages |
| `POST /v1/vaults/{id}/changes` | a phone of it | `{record, bodies: [{ver, text}]}`: all or nothing; the same record again is no second one; `409` when its roster is not the newest; `400` when a body is missing or one too many |
| `GET /v1/vaults/{id}/bodies/{ver}` | a phone; the service only one with a card for it | `{text}`; `404` for the service also when there is one without a card |
| `POST /v1/vaults/joins` | an active device | `{record}`: its `vault.join`, one at a time, for 10 minutes |
| `GET /v1/vaults/joins` | a phone of any vault | those that wait |
| `POST /v1/vaults/{id}/read` | an active device | `{envelope}` of type `vault.read`, by the kit's key: reading for 15 minutes |
| `DELETE /v1/vaults/{id}` | a phone of it | `{envelope}` of type `vault.remove`, by a strong key |

- **A phone counts by either key.** The everyday key has the stream and a session without a finger; it carries only what is closed and signed already. With the strong key alone, each look at the hub would ask for the person.
- **The hub goes by the roster it has**, and by its device list on top: both must let a device in. No member relies on the hub having done so.
- **An older hub** answers `404`: the vault works on the phone alone, and the app says that the hub needs an update before it is anywhere else.
- A stream event `vault` `{vault, roster, seq}` tells members that there is something new.
- **Limits**: 1,000 items and 32 MB of bodies a vault, 32 KB a body, 200 items a change, 20,000 changes. Past them `507`, and nothing that is there goes. The phone says it at 80 %.

### Deleting

- **A body that is replaced or deleted is removed from the hub's disk** when the change is taken, before the answer. Changes stay: they hold ids, hashes and times, no content.
- Phones delete theirs when they read the change. One that is off keeps it until then.
- **Snapshots of the server keep it longer**: [seven days](deploy.md#backups) on Lightsail, else as long as the person's own backups. It is closed there too. A disk may also keep what was deleted for a while.
  So deleting is tidying up. **A secret that must stop working is changed at the site**; the app says this when an item is deleted.
- **After going back to a snapshot** the hub has old rosters and changes. Phones know newer ones and send them again; each is signed by its writer, so any phone may bring it. A phone that was taken out is in the hub's list again until it is taken out once more.

### The device kind `vault`

The Mac's service is a device of a new kind, not `node`: a `node` may let devices in and gets the keys to projects.

| | `vault` |
|---|---|
| sign in, stream, send and take commands | yes |
| let devices in or take them out | no, except itself |
| register or be approved as `strong` | **no**: refused by hub, computer and phone, as *strong* alone would let it change devices |
| lead, documents, events, `status`, content keys | no |
| be the first device, with the setup code | no |

- It is named in every list of kinds: `hub/server/server.go`, `hub/envelope/payload.go`, `packages/core/src/cloud.ts`, `Seal.kt`. `Device.ChangesDevices` in `hub/server/store.go` is *computer or strong* today and has to exclude it by name.
- **Whatever is not a computer is taken for a phone in some places** (`packages/server/src/look.ts`, `cloud/admin.ts`, `Cloud.tsx`). There it gets a group of its own.
- **Older apps** take an approval of an unknown kind for malformed: they do not know the service and lose nothing else, as each approval is checked by itself. A test has to show it.
- A phone's vault needs no new kind.

### What the hub sees

That there is a vault, its members' ids and public keys, how many items, when each changes and by which phone, their sizes in steps, **which items are open to chats**, and when a request is made and answered.
Not: titles, sites, accounts, secrets, or what a request is for.

## A chat uses a secret

The service, its bridge for chats and the rules for API requests are work of the service's own repository. Here is what phone, hub and service say to each other.

### The service on the Mac

- **Pairing**: a `vault.join` record and codes in both directions, as for a second phone. The service shows its code in a Terminal that an administrator started, the person types it on the phone; the phone shows the vault's code, typed at the service. A phone signs the roster. The service keeps the vault's id and the newest roster it saw, and goes by nothing else.
- **It serves the chats' macOS user only.** The system says who is at the socket (`getpeereid`). A caller with the person's own user id is refused. So the service cannot be of use before the chats have a user of their own, whatever a setting says.
- **The installer is not run from a folder a chat can write to.** Programs and settings belong to root. Its digest is published with the release; the phone fetches and shows it by its own way, and the person compares before the administrator's password is typed.
- **Only the system's own window or `sudo` in a Terminal the person opened asks for that password.** No screen of the app or of a chat ever does, and the instructions say so. With chats as another user, a chat cannot draw over the person's screen or read their keys.
- **It never writes an item.** It cannot make an item open to chats, widen a rule or let a phone in: it would need a phone's signature.

### Messages

Service and phone use [commands](protocol.md#commands) as they are; in the box stands `vault` in place of `project`. The phone takes them only from a `service` of its roster. A computer's app does not know these actions and refuses them.

| action | from → to | args |
|--------|-----------|------|
| `vault.request` | service → each phone | `{ask}` |
| `vault.settled` | service → each phone | `{req, state}`: it was answered elsewhere, or ran out; the notification goes |
| `vault.answer` | phone → service | `{envelope}` of type `vault.release`, signed by the strong key |
| `vault.deny` | phone → service | `{req}`; the everyday key does |
| `vault.lock` | phone → service | none; the everyday key does |
| `vault.unlock` | phone → service | `{envelope}` of type `vault.unlock`, signed by the strong key |

**The question.** `ask` is the base64url of this JSON, and **`req`, the request's id, is its hash**. The phone works it out itself, so what it shows is what it approves:

```json
{
  "v": 1, "vault": "v_…", "roster": 3, "item": "…", "ver": "…", "part": "…",
  "use": "api", "host": "api.example.com", "method": "GET", "path": "/v1/things",
  "scope": {"count": 1, "seconds": 120},
  "by": {"project": "…", "chat": "…", "task": "…"}, "why": "<the chat's words, 300 characters>",
  "epk": {}, "at": 1800000000000, "until": 1800043200000
}
```

- **Title and account are not in it.** The phone takes them from its own copy of the item, and refuses when `host`, `method` or `path` is not within the card, the item is in conflict, `ver` is not the one that counts, or the item is not open to chats.
- `by` and `why` are what the chat claims. They stand apart, are cleaned like all words of chats, and never come before the host.
- An envelope lives 5 minutes, a request up to 12 hours: the service sends the same `ask` again when a phone connects. A phone tells of an id once.

**The answer.** The `vault.release` envelope is for the service's id and has

```json
{"vault": "v_…", "req": "…", "item": "…", "ver": "…", "part": "…", "scope": {"count": 1, "seconds": 120}, "box": {}}
```

`box` is the part key for the request's `epk`: context `aitrack-vault-release-v1`, purpose `<vault>\n<req>\n<part id>`, from the strong key's id to the service's. The phone opens its own wrap, closes the key again for this one request, and signs.

- **An envelope in an envelope**, because the hub takes a command only in a session of the key that signed it. The everyday key carries it, so approving asks for no extra sign-in. How many confirmations are left, one or two: **[A4]**.
- **The service checks, in this order**: the envelope's rules; that the signer is a `phone` in the newest roster it knows; that `req` waits; that vault, item, version and part are those of the request; that the scope is not wider; the time. Then it writes `running` to the disk, **before** anything is done.
- **A TOTP secret is never released.** For a sign-in later on, the phone sends the code of the moment instead of a key. A personal item is never released to a request of a chat: the phone has no such button.
- **Two phones answer**: the first answer that arrives counts, the other phone hears `gone`.
- A wider scope (*these paths, 20 requests, 15 minutes at most*) is chosen on the phone, never proposed as already chosen. `DELETE`, and paths marked in the card, are asked for one by one. The service then keeps the part key in memory until the scope ends, it is locked, or it restarts.

**Filling in the Mac's browser** (last step) will be a request of its own, `use: "fill"`, from the extension in the person's own browser over another socket. The service does not know which personal items there are: it passes on the page's exact
address, and the phone looks whether something fits. It stays off while chats run as the person's user.

### What a chat hears

| the chat gets | when |
|---------------|------|
| `waiting` | a request is with the phone |
| `done`, with the cleaned answer | it was used |
| `denied`, `expired` | |
| `locked` | the person locked the vault, or it is not set up |
| `none` | there is no such item **open to chats**. The same word, after the same time, for one that is personal, in conflict or not there: the service does not know a personal item's name, so it cannot tell |
| `failed` | anything else. Why is in the service's log only, without secrets |

On the board such a task waits. The vault is **not** a new `kind` in [`waiting`](protocol.md#board): an older phone would show it as a question to be decided. The desktop app shows the state, and cannot approve, add or change anything.

## States

Turkish words of the first draft on the right, for whoever reads both.

**A vault**, on each phone:

| state | | |
|-------|--|--|
| `setup` | recovery was not tried; trial items only | kuruluyor |
| `ready` | | hazır |
| `behind` | something is missing in the history: reading goes on, with a warning; what is missing is asked for again | eksik |
| `split` | two rosters after the same one | ayrılmış |
| `out` | this phone is no member any more, or its keys ended | çıkarılmış |

**An item**: `here` (only on this phone, waits to go out) → `saved`; `conflict`; `deleted`. Beside that, `personal` or `open` (to chats).

**A request**, at the service:

```text
asked ──► approved ──► running ──► done
  │           │           └──────► failed
  ├► denied   └► expired
  └► expired
```

(*onay_bekliyor, onaylandi, calisiyor, basarili, hata, reddedildi, sure_doldu*)

- `running` is reached once for each request; a wider scope counts each use on the disk before it is made.
- After a restart, `running` becomes `failed`, and `asked` and `approved` become `expired`: the request's key was in memory only. Nothing is tried again by itself.
- Doubt, a broken message, a time that ran out, a lost connection: never `approved`.
- At most 1 open request for a chat, 5 in all. After `denied`, the same chat cannot ask for the same item for 10 minutes.
- `lock`: every open request is `denied`, every scope ends. Only the strong key unlocks.

## Rules and where they hold

The twelve rules of the first draft, which no step may loosen. One that cannot be kept stops the work.

| # | rule | here |
|---|------|------|
| 1 | Nothing returns, shows or exports a secret to a chat or a computer | [what a chat hears](#what-a-chat-hears) has fixed words. Showing and the closed copy are on the phone only |
| 2 | The vault has a trust list of its own | the [roster](#the-roster) |
| 3 | A phone is added by hand, with a code; a computer's approval counts for nothing | [second phone](#a-second-phone) |
| 4 | What opens a secret for the service is signed by a *strong* key | `vault.release`; the everyday key only declines and locks |
| 5 | The managing AI cannot answer, approve or change a request | not a question of the board; only a phone's signature counts |
| 6 | An approval covers request, target, account, use, scope and time | `req` is the hash of all of them but the account; `item` and `ver` fix that one |
| 7 | The page is made from what is signed; the chat's words stand apart | [the question](#messages) |
| 8 | No secret in clear in a log, clipboard, environment, argument, temporary file, crash dump or on the hub | [on the phone](#on-the-phone); in the service by its own tests. **One exception on the phone**: the person copies a password themselves, and it is cleared |
| 9 | In doubt: no | [States](#states) |
| 10 | A personal item looks to a chat as if it were not there | the service has no card of it, so it knows no more itself |
| 11 | No new cryptography | [keys](#the-other-keys) |
| 12 | No real secret in tests, documents and examples | made-up ones, listed in `.gitleaks.toml` with the reason |

**Changed from the first draft, with the reason**: the store belongs to the phones and not to the Mac's service (the phone has to work alone), so taking the service off the hub leaves the items as they are, and the question
how long to keep them is gone. Versions are hashes with `over` instead of one counter `rev` (two writers). The signed list of all items is the chain of changes. The everyday key may *read* closed content. TOTP secrets are parts in
the vault, not under a key of one phone, or a second phone and recovery would not have them; still no computer gets one.

## Attacks to try

Each step tests its own; made-up secrets only. After every run the made-up secret is searched for in logs, the hub's data, the app's files and the service's folder, plain and as base64, hex and URL text.

| from | try | expected |
|------|-----|----------|
| hub | change a byte of a roster, change or body; exchange parts or wraps of two items; bring back an old body or roster; leave out a change; give two phones different ones | refused, or `behind` / `split` |
| hub | say that a `vault` device is a `node`, or that a stranger is a member | nothing changes |
| hub | keep an approval, send it twice, put it on another request | refused: id, times, `req` |
| hub's disk | look for a deleted or replaced body | not there |
| computer's key | sign a roster, a change, a release; approve a phone and have it read the vault | refused, `403` |
| `vault` device | approve a device, register as *strong*, take the lead, write a document, ask for a personal body | refused, `404` for the last |
| everyday key | sign a change, a roster, a release, an unlock | refused |
| phone that is out | read; write with the old roster; write with an old date | refused, also by members that get it from the hub |
| kit | change an item, release, let in a service or two phones | refused |
| two phones | change, delete, open and close the same item without a connection, in every order | the [table](#two-phones-write), on both the same |
| phone | software key, made-up proof, a new fingerprint, screenshot, the list of recent apps | refused, ended, black |
| recovery | from nothing but the page and the words; wrong words; an old kit; an old history | works; refused; refused; the person is asked |
| chat | read the service's folder, memory and socket; `ps`, `lsof`, `sudo -n`, `launchctl`; act as another chat; find a personal item by name or by time; long, unseen or turned text in `why`; flood it | nothing learned; shown as a claim; `none`; cleaned; limits |
| API request | redirect, DNS that changes, `..`, double encoding, a `Host` or header of the chat's; a site that sends the key back | the service's rules. What a site hides well is not found: the allowed host has to be one to trust |
| service | end it at every step | [States](#states): nothing is done twice |
| browser, later | similar address, form in a frame, changed page | nothing is filled in |

## Assumptions that wait for the key trial

The trial of the phones' keys (Kasa 2, ATS-79) runs at the same time. Whoever builds the hub's part settles these first and changes this document. None was measured here.

| | assumed | if it is not so |
|---|---------|-----------------|
| **A1** | The vault key is ECDH P-256 in hardware on both systems and opens the same box. iPhone: Secure Enclave, current fingers or face only. Android 13 and newer: Keystore, open for a few seconds after a class 3 confirmation, and ended by a new fingerprint. (Asking at *each* agreement needs `CryptoObject(KeyAgreement)`, which Android's reference lists [since 36.1](https://developer.android.com/reference/android/hardware/biometrics/BiometricPrompt.CryptoObject); it is taken where it is there) | Android uses `rsa3072` wraps, RSA-OAEP with SHA-256, asked for at each use. The format has the place for it: `alg` of the member. If neither stays in hardware, that phone gets no vault |
| **A2** | Android 12 is possible with `rsa3072`. ECDH there loses [places of the Keystore](security.md#android-12-the-encryption-key-is-in-the-app) at each use on some phones | the vault needs Android 13, and the app says so. The rest of the app goes on with 12 |
| **A3** | One confirmation opens many wraps in a row: for a new phone, a new kit, moving. The dialog says that all of the vault is opened | where each opening asks (RSA): a further P-256 pair, the *sweep key*. Each part key is closed for it too; its private half is closed for each phone, is opened by one confirmation for just these three uses, and is new after a phone goes |
| **A4** | Approving a request takes at most two confirmations: open, sign | with one: better. With three: the way through the everyday key is wrong somewhere, look again |
| **A5** | Android can prove where a key is and what it asks for (key attestation), and the first phone and the service can check that. An iPhone cannot prove it for a key of this sort: Apple attests [keys made for App Attest](https://developer.apple.com/documentation/devicecheck/dcappattestservice). The strong keys that phones have today were made without asking for a proof; the vault then needs a new one | see [open decision 1](#open-decisions) |
| **A6** | Argon2id with 256 MiB runs on the phones that count | 64 MiB, 3 passes, 4 lanes, the smaller of the two choices in [RFC 9106](https://www.rfc-editor.org/rfc/rfc9106#section-4). Never less: then the kit is made on a stronger phone. The numbers stand in the kit |
| **A7** | Without a paid Apple account the vault itself works on an iPhone. Filling in for other apps, and notifications while the app is closed, may not | copying from the app stays, and what is missing is said there |

Simulator and emulator do not count for A1 to A5: they have no such hardware.

## Open decisions

For the owner. Until there is an answer, the recommendation holds.

1. **Phones that cannot prove their key.** The first draft refuses them; every iPhone would be one **[A5]**. *Recommended*: Android has to prove it. An iPhone is let in on the person's word, given with the code, and the vault shows *not proven* beside it (`proof: word`).
2. **What the kit is.** *Recommended*: a page and six words, kept apart, as described. The other way: only a longer code to write down, with the closed keys on the hub. Easier to keep, but one paper less between a finder and the vault, and the first draft keeps the kit off the hub.
3. **How many Macs with a service.** *Recommended*: one at first. The format has room for two.
4. **Attached to a sign-in later**: how a session is handed to a chat, and what becomes of the `needs-sign-in` label. Not needed before that work begins.

Decided before: the service is in its own repository, under Apache-2.0; hub, phone and desktop changes are here.

## Order of work

| step | builds | needs from here |
|------|--------|-----------------|
| Kasa 2 (ATS-79) | nothing; measures | settles A1 to A7 |
| Kasa 4 (ATS-81) | hub, record types, `protocol/vectors/vault.json` in Go, TypeScript and Kotlin; kind `vault` | [What is stored](#what-is-stored), [The hub](#the-hub). First brings this document in line with Kasa 2 |
| Kasa 5 (ATS-82) | the phone's vault and recovery | everything but the service |
| Kasa 6 (ATS-83) | filling in on the phone, taking in a CSV | exact match of address or app |
| Kasa 7 (ATS-84) | chats as a macOS user of their own | before the service |
| Kasa 8 (ATS-85) | the service, in its own repository | [A chat uses a secret](#a-chat-uses-a-secret); passes the same `vault.json` in Rust |
| Kasa 9 (ATS-86) | approving on the phone, the state on the desktop | [Messages](#messages), [States](#states) |
| Kasa 10 (ATS-87) | filling in the Mac's browser | `use: "fill"` |

When a part is built, its format moves to [protocol.md](protocol.md) and what stays as a risk to [security.md](security.md); this document keeps the reasons.
