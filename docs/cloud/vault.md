# Vault: design

**State, 2026-12-29: the stored format, the hub's part and the phone's vault with its recovery are built, the rest is a design.** Built: [what is stored](#what-is-stored) with its examples (`protocol/vectors/vault.json`) in
TypeScript (`packages/core/src/vault.ts`), Go (`hub/envelope/vault.go`) and Kotlin (`Vault.kt`), [the hub](#the-hub) (`hub/server/vaults.go`), and
the vault in the phone app for Android and iPhone (`mobile/shared`: `VaultModel.kt`, `VaultBook.kt`, `VaultKit.kt`): [what its first version does](#what-the-phones-first-version-does), and what is left out.
The Mac's service is written too, in its own repository, and was tried from end to end with made-up keys, on 2026-12-30 also [installed on a real Mac](#the-service-on-a-real-mac) and taken off again.
It says what the vault protects from, what is stored and sent, and who may do what. What was decided by the owner is marked *decided*; what the trial of the phones' keys showed, and what
was not tried, stands [at the end](#what-the-key-trial-showed). Until an independent person who knows Rust and cryptography has reviewed the finished parts, the vault takes made-up secrets only, and the app says so on the screen.
The chats' own macOS user was [tried on a real Mac](../chats-user.md#state) on 2026-12-29: the person's files are closed to it.
An AI chat [read all parts as an attacker would](vault-review.md) on 2026-12-30; what it found is put right. The review by an independent person is still to come.

- [What it is](#what-it-is) · [Threat model](#threat-model) · [Members and keys](#members-and-keys) · [What is stored](#what-is-stored)
- [Two phones write](#two-phones-write) · [Phones come and go](#phones-come-and-go) · [Recovery](#recovery)
- [The hub](#the-hub) · [A chat uses a secret](#a-chat-uses-a-secret) · [States](#states)
- [Rules and where they hold](#rules-and-where-they-hold) · [Attacks to try](#attacks-to-try) · [The key trial](#what-the-key-trial-showed) · [The phone's first version](#what-the-phones-first-version-does) · [Open decisions](#open-decisions) · [Order of work](#order-of-work)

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
| **Somebody with the locked phone** | read its storage | items open only with a key that stays in the phone's hardware and asks for its person at every use | |
| **Somebody with the phone and its PIN** | add a fingerprint of their own | that ends the keys of the vault on this phone, for good (seen on Android 16; other versions [not tried](#what-the-key-trial-showed)): it opens and signs nothing any more | they see what the unlocked app shows without a finger: that there is a vault, not what is in it |
| **Somebody who finds the recovery kit** | try to open it | it is closed with words the app made (about 77 bits), through Argon2id; without a device that is in at the hub it has nothing to open | kit *and* words together are the vault. The other phones say so when a kit is used |
| **A website or app that looks like another** | get a password filled in | the address must be [one of the same site](#which-addresses-are-one-site), and where it is not exactly the same the person sees both; an app by its signing key too; nothing is filled into a frame of another site; an app that only says it shows a site [is not believed](#filling-in-on-the-phone) | the person can still copy a password and paste it anywhere; whoever took over another address of the same site can ask for what is there, and the person has to notice; on an iPhone there is no other way |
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
| *strong* key (P-256, signs, exists) | Keystore / Secure Enclave | at every signature | signs changes and rosters, unlocks and removes. Its device id is the member's id |
| **vault key** `open` (P-256, new) | Keystore / Secure Enclave, hardware only | at every use | opens what is closed for this member, and nothing else |
| **release key** `release` (P-256, signs, new) | Keystore / Secure Enclave, hardware only | with the same finger that opened the secret, for a moment | signs `vault.release` and [`vault.fill`](#filling-in-the-macs-browser), and nothing else |

- **Why a release key.** Approving a request opens a secret and signs. With the *strong* key that would be two confirmations, or the *strong* key would have to stay open for a moment, and then it could sign more than the
  person saw. The release key may stay open for that moment, as it can only let go the secret of a request. So the *strong* key's signature under a `vault.release` or `vault.fill` does not count, and the release key's counts under nothing else.
- **Android 36.1 or newer.** Asking at *each* opening needs `CryptoObject(KeyAgreement)`, which Android has [since 36.1](https://developer.android.com/reference/android/hardware/biometrics/BiometricPrompt.CryptoObject). An older phone
  gets no vault, and the app says so; the rest of the app goes on there. Unlocking the screen does not open these keys.

- **Why a new key to open.** The phone's present key for opening asks for nobody, and on Android 12 it is in the app's memory ([why](security.md#android-12-the-encryption-key-is-in-the-app)).
- **A key in software is refused**, unlike the phone's other keys: the vault is not set up on such a phone, and the app says why.
- All three keys that ask for the person end when a fingerprint or face is added to the phone, or all are removed. The app says so beforehand, and what to do [then](#a-new-fingerprint-or-face).
- PIN and pattern do not do instead of the finger.

### The other keys

| key | made | held |
|-----|------|------|
| part key (32 random bytes) | for each secret of an item, anew whenever that secret changes | only closed: for each phone, the kit and the sweep key |
| list key (32 random bytes) | with the vault, and anew when a phone or the kit goes | closed, for each phone and the kit |
| sweep key (P-256, opens) | with the vault, and anew when a phone goes | its private half closed, for each phone |
| kit's two keys (P-256: one signs, one opens) | on the phone, when the kit is made | in the kit only |
| service's two keys (P-256) | by the service | its own folder, 0600, of its own system user |
| request key (P-256, one pair for each request) | by the service | its memory only |

**The sweep key** is there because the vault key asks at every use: letting in a second phone would ask once for each secret. Every part key is closed for the sweep key too, and one confirmation opens its private half. It is used for
three things only: closing the secrets for a new phone, for a new kit, and moving to a new phone. The dialog says that all of the vault is opened. The kit does not hold it: after a recovery the new phone closes the parts anew with
the kit's key.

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

**A name that is not described here makes a roster, a change, a body, a join or an envelope of the vault malformed**, unlike in [other records](protocol.md#envelope): it may be a limit that a newer version set, or something
that somebody forgot to close. What is new gets another `v`.

Four new envelope types go with them, as they make somebody do something and must end: `vault.release` and `vault.unlock` (for the service), `vault.read` and `vault.remove` (for the hub).
Records and envelopes of these types are refused by what is there today, and nobody sends them there.

*Hash* below is SHA-256 in base64url (43 characters) over the ASCII bytes of a record's `payload`, or of a body's `text`, exactly as sent.

### The roster

```json
{
  "v": 1, "vault": "v_…", "n": 3, "prev": "<hash of roster 2>",
  "members": [
    {"kid": "d_…", "role": "phone", "jwk": {}, "day": {}, "release": {}, "open": {"alg": "p256", "key": {}}, "proof": "hardware"},
    {"kid": "d_…", "role": "kit", "jwk": {}, "open": {"alg": "p256", "key": {}}, "tried": 1800000000000},
    {"kid": "d_…", "role": "service", "jwk": {}, "open": {"alg": "p256", "key": {}}}
  ],
  "gone": [{"kid": "d_…", "last": 41}],
  "list": {"id": "<32 hex>", "grants": [{"to": "d_…", "box": {}}]},
  "sweep": {"id": "<32 hex>", "key": {}, "grants": [{"to": "d_…", "box": {}}]}
}
```

- **`vault`** is `v_` and the first 22 characters of the hash of the first roster, which has no `vault`, no `prev` and `n` 1. So an id cannot be given to another vault.
- **`jwk`** is the key the member signs with; `kid` must be [its id](protocol.md#keys-and-device-ids). `day` is a phone's everyday key: what it signs counts only for declining and locking. `release` signs `vault.release` only.
  All public keys in a roster are different ones: one key does one thing for one member.
- **`open`** is what secrets are closed for. `alg` is `p256`, and nothing else is taken: an iPhone's chip has no RSA, and an Android phone that could do only that gets no vault.
- **A chain**: each names the hash of the one before. A member goes by the newest it has, never back to a smaller `n`. A roster counts when it is signed by a `phone` of the one before, or by its `kit` within [these limits](#recovery).
- **`gone`**: whoever was taken out; a phone with the number of its last change that counts (0: none), a kit or service with 0. What a phone signs after that is refused, whenever it says that it was written; so is what it had
  written without a connection and never sent. The id never comes back: a phone that is let in again has made new keys, as at the hub. At most 32 in the life of a vault; then a new vault is made.
- **`list`, `sweep`**: the ids of the keys that count now, and for the sweep key its public half. **`grants`** gives them out, each in a [box](protocol.md#boxes-for-one-device) with the context `aitrack-vault-wrap-v1`, from whoever signs
  the roster, with the purpose `list\n<id>` or `sweep\n<id>`. The vault is not in the purpose: its id is made of the first roster, which has these boxes in it. The roster's signature ties them to the vault.
- **One box has the whole ring**: all list keys so far (or all private halves of sweep keys), the newest first, each as its 16-byte id and 32 bytes. So one opening gives them all, however many phones have gone.
- **Who gets them**: phones and the kit the list keys, phones the sweep keys, a service neither. When a key is new, everybody who may have it; else only who came in with this roster. The list key has to be new when a phone or a kit goes, the
  sweep key when a phone goes, and both in a roster by the kit or with `also`. An id is used once.
- **Who stays, stays as they were**: no key of a member changes, only `tried` of the kit may grow.
- **`proof`**: `hardware` when the phone's maker vouched for its keys and that was checked, `word` when only the person did. The other phones show the second as *not proven*.
- At most 8 members: 5 phones, 1 kit, 2 services. No names in it: they are in the closed list of each phone.
- **Two rosters after the same one** (only a lying hub, or two people at the same moment, can bring that about; an honest hub takes the first): the vault is `split`. Nothing is changed or approved until a phone
  signs a roster on top of both (`also`: the hash of the other), with only the members that **both** have. Whoever is missing then is let in again with its code. A hub that
  has later changes of a phone that is out than such a roster counts refuses it (`409`): then the vault goes to a hub without them, or a new one is made. [How the app does it](#two-lists-are-joined).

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
- **`over`**: which bodies this one takes the place of. The rule for [two phones](#two-phones-write) rests on it, and on no clock. It counts for the item of its entry only: a hash that belongs to another item says nothing about that one.
- **`same: true`** on an entry: only who can open it has changed, not what is in it (a new phone).
- **One signature for up to 200 items**, so that taking in 600 passwords asks for three fingerprints and not for 600.

Two entries of one change never name the same body. A reader takes a change when: the signer is a `phone` in the roster it names, and that roster is in the chain; the signature fits; it is not past the `last` of a phone
that is gone; `n` follows the last one of that phone and `prev` is its hash. It takes a body when its hash is the `ver` of a change that it took.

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
| `list` | title, account, sites, app ids, tags, which kinds of parts there are, when each was changed; filled up to steps of 1 KB with `fill` | phones, once the vault was unlocked (one confirmation for as long as it is open) |
| `parts` | one secret each: `password`, `api`, `totp` or `note`; filled up to steps of 256 bytes. At most 8 | a phone, with a confirmation; the kit |
| `card` | **only when the item is open to chats**: title, account, allowed hosts, methods and paths, the header the key goes into, limits; filled up to steps of 256 bytes | the service |

AES-256-GCM, with a new 12-byte nonce each time and this additional data:

```
aitrack-vault-v1\nlist\n<vault>\n<item>\n<list key id>\n<n>
aitrack-vault-v1\npart\n<vault>\n<item>\n<part id>\n<kind>\n<by>\n<n>
```

- **A wrap** is the part key in a box for one member, or for the sweep key (`to` is its id then): context `aitrack-vault-wrap-v1`, purpose `<vault>\n<item>\n<part id>`, from `by`. The purpose of a card's box is `<vault>\n<item>\ncard`.
- **A wrap for anybody but the phones and the kit of the roster that the change names, and the sweep keys up to then, makes the body invalid.** So does a `list` that is not closed with that roster's list key, and a card for anybody but a service. So no phone can be brought to close a secret for the service, by mistake or by a changed app, without the others noticing.
- **A part that did not change is taken over as it is**, with its `id` and `by`, and its wraps but for those of members that are gone: they are left out, which needs no key. So changing a title opens no secret. That is why a part is tied to vault, item and its own id, and the
  *version* only through the hash in the signed change.
- **A secret that changes** is a new part: new `id`, new key, new nonce.
- **Closing needs no secret key**, only the members' public ones: adding an item takes a signature and never opens anything else.
- A password's part may keep up to 5 earlier ones (`old`, each with the day it ended), for the site that did not take the new one. The person can clear them.
- **What is closed in `list` and `parts`** is JSON, filled up with `fill`. `list`: `{title, account, sites, apps, tags, changed, chats?}` (`changed`: when a secret of the item last did; `chats`: [for which requests chats may ask](#on-the-phone-that-approves), as in the card). A part: `{secret, at, old: [{secret, ended}]}`, only a password has `old`;
  `apps`: the apps on Android it is for, each `android://<SHA-512 of the certificate the app is signed with, base64url without "=">@<package>`, as Google's password manager writes them ([why both](#filling-in-on-the-phone));
  `totp` has `digits` and `period` besides, and its `secret` is the base32 text. SHA-1 only, as nearly every site: another kind is refused when it is added, not worked out wrongly later.
- `text` has at most 32,768 characters. Recovery codes of a site are not taken; the app says why (they would undo the second factor).

### On the phone

A closed copy of rosters, changes and bodies, in the app's own folder and in no backup of the system: the vault works without a connection. In clear only while it is
used, and never in a log, a notification, a saved state, or a picture of the screen (`FLAG_SECURE`; on an iPhone a cover as soon as the app is not in front).
**An iPhone lets no app forbid a screenshot**: there the vault hides itself while the screen is recorded or shown elsewhere, and after a screenshot it closes the secret and asks to delete the picture.
The list key is in memory while the vault is unlocked: until the app leaves the front, or 2 minutes without a touch. A secret is shown for 30 seconds. What is copied is marked as sensitive and taken out of the clipboard after 30 seconds.

**From the list to the clipboard** (ATS-97-F6). Whoever comes to the vault, or back to the app while it stands there, is asked for the finger at once; after a no there is *Unlock*, and no second question by itself. The button at an item then copies its password (without one: its one-time code of the moment, or its API key) after a finger of its own, as before. What is different: it is
opened for the clipboard only and stands in no view, so nobody who looks on sees it. A no, a lock while the finger is asked for, and an item that was changed meanwhile copy nothing. Of an item in conflict nothing is copied from the list, as its name does not say which of the two it would be.

**What was used last** stands above the list: the last three items that the person copied, showed or filled in. Which ones those are says something of the person, so it is never in clear outside the open vault: the phone keeps the ids of five at most in a file `used` beside the closed copy, closed with the list key like a title (`VaultTitle`, with the word `used` in the place of the item's id, which no
item can have), and filled up so that its length does not say how many there are. It is no record and no body: no hub, other phone, service, notification or log gets it, and no backup has it. It is not signed: whoever could write into the app's folder could put an older one back or spoil it, and then other items stand on top, or none. **What it does tell** somebody who reads the phone's storage: that there is one, and by the file's date when
the vault was used last. It goes with the vault when the phone is taken out.

Tried on an Android 16 (36.1) emulator with a made-up item and the system's own dialog (2027-01-01): a no copied nothing and wrote no `used`; after a yes the made-up password could be pasted in another app after 5 seconds and not any more after 34; a picture of the screen was black; the password was neither in the log nor in the app's files. Not tried on a real phone, and on the iPhone only compiled.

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

### Two lists are joined

The hub's list is the one that goes on; the phone's own is `also`. **The person decides**, on a phone that is in both, after they read which phones are in one of them only, how many changes are only here, and whether the recovery page or the service goes out.

1. The phone reads the hub's whole chain beside its own, checks it like its own, and changes nothing yet.
2. It signs the roster on top of both: the members that both have, a new list key, a new sweep key, and of whoever is out the last change that the hub has.
3. **Whoever goes out takes nothing along.** What such a phone changed or deleted in the hub's list may be meant to harm: a phone that was taken out can go on with the old list, together with a hub that hides that from it, and let in one of its own. So what the phone had of these items is written again beside it, and the person chooses. The app says before how many there are. What such a phone says about "brought already" or "only closed anew" is not believed. Where an honest phone that goes out had only closed items anew, they stand there twice, too: one more choice, but nothing lost.
4. **What was only in the phone's list is written again**, signed anew, on top of what the hub has. Such a change also names in `over` the form it had before, so that another phone with the same old list sees that it was brought already. Where both sides changed the same item, it is `in conflict`, and the person chooses.
5. Another phone goes over to the joined list by itself, and brings what only it had, when the newest roster it knows is one of the two that were joined. One that was behind sees two lists, and the person joins them there once more. The old chain stays in its files until nothing of it is missing.

- **Nothing is dropped silently.** A change that a phone cannot open (its key went out with the old list, or it is broken) does not keep the others back. It is counted on the screen until another phone brings it, or the person gives it up.
- **The page is not in both lists**: the vault is `setup` again until a new one was made and tried.
- **It cannot be done** on a phone that is not in the hub's list, or when the hub has later changes of a phone that would go out. The app says which. Everything can still be looked at there.

## Phones come and go

### The first phone

1. The app makes the vault key and checks that it is in hardware. No finger or face set up, or no such hardware: no vault on this phone.
2. It signs the first roster: itself, and the kit.
3. The kit is saved and **tried**. Until then the vault is `setup` and takes trial items only.

### A second phone

Both directions, with the codes people know from [pairing](protocol.md#keys-and-device-ids) (80 bits, worked out by each from the keys themselves):

1. The new phone is in at the hub like any phone, with its strong key.
2. It signs a `vault.join` record, `{v, role, jwk, day, release, open, proof?}` (`proof`: the certificates of its three new or strong keys, `{jwk, release, open}`; a service has neither `day` nor `release`), with its strong key, puts it on the hub for 10 minutes, and shows its **vault code**: the first 80 bits of the hash of that record, written like a device's code. So none
   of its keys can be exchanged on the way.
3. The person types that code on the first phone. It finds the record at the hub, works the code out itself, compares, checks the signature, and the proof.
4. The first phone opens the part keys, closes each for the new phone too, and signs the roster and the changes. One confirmation opens the [sweep key](#the-other-keys), and with it all of them.
5. The first phone then shows the code of **the roster with which it let the new one in** (the first 80 bits of its hash), and the person types it on the new phone. Through `prev` it stands for the whole list up to there. So the new phone can be led neither into another vault, nor into a list of the same vault that a phone which is out went on with. The vault's own code, that of the first roster, would fit such a list too; it is for the service only.

A computer cannot do any of it, nor can its key: approving a device at the hub makes nobody a member. **The recovery page stays as it is**: nothing of it is used, and it opens what the new phone writes too.

**What the proof has to say** (`KeyProof.kt`; checked by the phone that lets the other in, also by an iPhone). For each of the three keys the certificates have to follow each other up to one of Google's roots, whose hashes stand in the app (RSA and *Key Attestation CA1* of <https://android.googleapis.com/attestation/root>, read on 2026-12-29; the third there is for keys of another kind). The first one, and only that, says of the key:

- it is this one, made on the phone, in its secure hardware, for this app and signed as this app is (an iPhone cannot tell the second);
- it was asked for with `aitrack-vault-key-v1`, `strong`, `open` or `release`, and for the last two the id of the strong key, a line each: so no key passes for another one, or for another phone's;
- it is used with a finger only, the first two at each use, the release key for 5 seconds;
- the phone is locked and started a system that its maker or its owner signed.

**A proof that is wrong is always refused**, whatever the person says. An emulator's has no root of Google's. **Without a proof** the person is asked: only an iPhone cannot have one. The app cannot tell whether that is true, so the question says it, and the vault shows *not proven* for good. The app on Android does not ask to come in without a proof.

**Not looked at**: Google's list of revoked certificates, as that is a question to Google whenever a phone is let in; and the dates in the certificates, as a key stays where it is after they ran out.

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

Added on the phone, it ends the strong key, the vault key and the release key there. This is meant: whoever knows the PIN could have added theirs. For the vault that phone is a new one: let it in with the other phone, or with the kit.
The app warns before, names the kit, and says what happened after. Closed content stays on the phone, so nothing is lost with a kit.

### The service is taken out

A roster without it, and the cards for it go with the next change of each item. It holds no key that opens a secret by itself, so no secret has to be changed for this, except those a chat had used and that a site may have shown.
Taken off the hub, it reads nothing any more; the items stay, as they are the phones'.

## Recovery

One of two ways has to have worked before the vault is `ready`:

- **The kit.** Two P-256 keys, closed with AES-256-GCM under a key from Argon2id (RFC 9106; 256 MiB, 3 passes, 4 lanes, or 64 MiB where the phone does not give that much; 16 random bytes of salt) over **six words that the app picks at random** from a list of 7,776 (about 77 bits).
  A page to print, saved as a file (a QR code on it is not built yet); the words are written down by hand and kept elsewhere. It has the vault's id, the hub's address, and the numbers of the last changes of that day.
  Never sent to the hub, a computer's vault folder or a cloud folder by the app. Nobody can reset the words.
- **A second phone.** It has opened a secret by itself. The app still recommends the kit: two phones can be in the same bag.

**The trial** is part of the setup. The app forgets what it knows of the kit, has the person scan the page and type the words, opens the trial item with it, and compares. Then a phone writes `tried` into the roster. Twice a year the app offers
to do it again. TOTP secrets are parts like others, so they come back too.

**Using it**, on a new phone:

1. The phone is let in at the hub as any device is. The person scans the page and types the words.
2. The phone asks the hub for the vault with an envelope of type `vault.read`, signed by the kit's key: read only, 15 minutes, and no longer than this kit counts. The kit's key counts for this vault only.
3. It checks the whole chain, shows date and phone of the last change (*is that the last thing you did?*), and lists the phones that are in.
4. The person says which phones are gone (all are ticked). The kit's key signs the roster: exactly one new phone, no new service, and a **new kit**, as the old one was in use.
5. The new phone opens the part keys with the kit's key and closes them for itself and the new kit. The new kit is printed and tried at once; the old page is of no use any more.
6. The list of secrets to change is shown, as above.

- **Phones that are still in are told**: *the vault was opened with the recovery kit*. That is how a found kit shows. On Android also by a notification while the app is closed; [its limits](#what-the-phones-first-version-does).
- **The answer to a recovery can get lost**: the hub has taken the roster, nobody but the new phone may be in, and that phone does not know it. So its keys are the only ones, and are not made anew before the hub was asked. The phone notes the vault on its disk before it sends the roster, and the same page and words go on, also after the app was closed.
- **The hub is lost**: any phone sends its copy to a new hub. **Hub and all phones lost**: only what was saved. The app offers to keep a closed copy of the vault next to the kit, and says from when it is.
- **Kit and all phones lost**: nothing opens the vault, by design.

## The hub

It stays a thin relay with the standard library only. It checks signatures and counts, and does not understand items.

### Where vaults are

Projects' [documents](protocol.md#documents-a-computer-publishes) do not fit: they belong to a project, only computers write them, and they keep old revisions, so that a deleted secret would stay. So there is a place of its own.

| method and path | who | what |
|-----------------|-----|------|
| `POST /v1/vaults` | a phone in the last of these rosters | `{rosters}`: a new vault from its first one, or all of them at a hub that lost it. At most 3 made by one phone, 20 in all |
| `GET /v1/vaults` | session | `{vaults: [{vault, roster, seq}]}` of those the device is a member of: the numbers of the newest roster and the last change |
| `GET /v1/vaults/{id}/rosters?after=` | member | `{rosters, last, kit?}`, in pages; `kit`: when somebody read the vault with the kit last (the hub's word) |
| `POST /v1/vaults/{id}/rosters` | a phone of it, before or after these | `{rosters}` (≤ 200), each on top of the one before; those that are there are passed over. `409 {roster}` when they do not follow the newest, `409 {kid, last}` when one takes a phone out before its last change that is here |
| `GET /v1/vaults/{id}/changes?after=` | member | `{changes: [{seq, record}], last}`, in pages |
| `POST /v1/vaults/{id}/changes` | the phone that signed it | `{record, bodies: [{ver, text}]}`: all or nothing; the same record again is no second one; `409` when its roster is not the newest or a change before it is missing; `400` when a body is missing or one too many |
| the same, with `again: true` | any phone of it | a change that was taken once, for a hub that went back or lost it: its roster may be an older one, and bodies that were replaced since may be missing |
| `GET /v1/vaults/{id}/bodies/{ver}` | a phone; the service only one with a card for it | `{text}`; `404` for the service also when there is one without a card |
| `POST /v1/vaults/joins` | an active device | `{record}`: its `vault.join`, one at a time, for 10 minutes, 20 in all |
| `GET /v1/vaults/joins` | a phone of any vault | `{records}`: those that wait |
| `POST /v1/vaults/{id}/read` | an active phone | `{envelope}` of type `vault.read`, by the kit's key: this device reads for 15 minutes. The members hear of it |
| `POST /v1/vaults/{id}/remove` | a phone of it | `{envelope}` of type `vault.remove`, by its strong key. From then on `410 {envelope}`, so that no other phone brings the vault back unasked |

- **A phone counts by either key.** The everyday key has the stream and a session without a finger; it carries only what is closed and signed already. With the strong key alone, each look at the hub would ask for the person.
- **The hub goes by the roster it has**, and by its device list on top: both must let a device in. A phone is in while both its keys are, the strong one as *strong*; a computer that a roster calls a phone is none. No member relies on the hub having done so.
- **What does not count is refused with a word for it** (`why`: `malformed`, `roster`, `signer`, `signature`, `late`, `order`, `members`, `keys`, `hash`, `item`, `wraps`, looked at in this order), the same in all three languages.
- **An older hub** answers `404`: the vault works on the phone alone, and the app says that the hub needs an update before it is anywhere else.
- A stream event `vault` `{vault, roster, seq, kit?}` tells members that there is something new; `kit: true` that it was opened with the recovery kit.
- **Limits**: 1,000 items and 32 MB of bodies a vault, 32 KB a body, 200 items a change, 20,000 changes, 500 rosters, 16 MB of both, and 32 MB of both in all vaults. Past them `507`, and nothing that is there goes; deleting items goes on. The phone says it at 80 %.

### Deleting

- **A body that is replaced or deleted is removed from the hub's disk** when the change is taken, before the answer. What a crash leaves goes when the hub starts. Changes stay: they hold ids, hashes and times, no content.
- Phones delete theirs when they read the change. One that is off keeps it until then.
- **Snapshots of the server keep it longer**: [seven days](deploy.md#backups) on Lightsail, else as long as the person's own backups. It is closed there too. A disk may also keep what was deleted for a while.
  So deleting is tidying up. **A secret that must stop working is changed at the site**; the app says this when an item is deleted.
- **After going back to a snapshot** the hub has old rosters and changes. Phones know newer ones and send them again; each is signed by its writer, so any phone may bring it (`again`). A phone that came in after the snapshot sends all rosters from the first. A phone that was taken out is in the hub's list again until it is taken out once more.

### The device kind `vault`

The Mac's service is a device of a new kind, not `node`: a `node` may let devices in and gets the keys to projects. The hub opens each address to it by name; whatever is added later is closed to it.

| | `vault` |
|---|---|
| sign in, stream, send and take commands | yes |
| let devices in or take them out | no, except itself |
| register or be approved as `strong` | **no**: refused by hub, computer and phone, as *strong* alone would let it change devices |
| projects, lead, documents, events, files, `status`, content keys | no: neither to give nor to get |
| be in the trust list of a computer or phone | **no**: the hub lets it in, by a code the person types on a computer. It gives no work and reads nothing |
| be the first device, with the setup code | no |

- **A hub can call it something else.** One that says `app` for it would have the person trust it like a phone. So the service reads the approval that it got, and stops when that says another kind. (Not built: the service's own work.)
- In Settings → Cloud it has a group of its own, on the phone a line of its own under the devices that nobody vouches for. **The phone lets it into the vault, not at the hub**: that is done on a computer, and *Approve a new device* on the phone says that there is no such one.
- **Older apps** take an approval of a kind they do not know for malformed: they do not know the service and lose nothing else, as each approval is checked by itself.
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
| `vault.answer` | phone → service | `{envelope}` of type `vault.release`, signed by the release key |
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
- **`path` has the query with it**, just as it is sent. A request with a body has `"body": {"type": "application/json", "text": "…"}` in the question, 8 KB at most: the phone shows all of it, as it shows the path. So the person sees everything that is sent but the key.
- An envelope lives 5 minutes, a request up to 12 hours: the service sends the same `ask` again when a phone connects. A phone tells of an id once.

**The answer.** The `vault.release` envelope is for the service's id and has

```json
{"vault": "v_…", "req": "…", "item": "…", "ver": "…", "part": "…", "scope": {"count": 1, "seconds": 120}, "box": {}}
```

`box` is the part key for the request's `epk`: context `aitrack-vault-release-v1`, purpose `<vault>\n<req>\n<part id>`, from the member's id (its strong key's) to the service's. The phone opens its own wrap, closes the key again for this one request, and signs.

- **An envelope in an envelope**, because the hub takes a command only in a session of the key that signed it. The everyday key carries it, so approving asks for no extra sign-in. One confirmation is left: it opens the secret, and the release key signs in the same moment.
- **The service checks, in this order**: the envelope's rules; that the signer is the release key of a `phone` in the newest roster it knows; that `req` waits; that vault, item, version and part are those of the request; that the scope is not wider; the time. Then it writes `running` to the disk, **before** anything is done.
- **A TOTP secret is never released.** For a sign-in later on, the phone sends the code of the moment instead of a key. A personal item is never released to a request of a chat: the phone has no such button.
- **Two phones answer**: the first answer that arrives counts, the other phone hears `gone`.
- A wider scope (20 requests, 15 minutes at most) is chosen on the phone, never proposed as already chosen, and never wider than what was asked for. **It repeats the very same request**, with the same path and body; *these paths* of the first draft is not there. `DELETE`, and paths marked in the card, are asked for one by one. The service then keeps the part key in memory until the scope ends, it is locked, or it restarts.

**The card** of an item that is open to chats, for an API request. The phone writes it and holds the question against it with the same rules as the service. The service takes a card with a field it does not know for no card, as it could be a limit.

| field | |
|-------|--|
| `title`, `account` | as the person calls it; a chat asks by the title. `account` may be left out |
| `part` | the id of the part with the key, of the kind `api`. A key shorter than 8 characters is not used: it could not be found again in an answer |
| `hosts` | 1–20 names in small letters, no port, no address in numbers |
| `methods` | 1 or more of `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE` |
| `paths` | 1–20. One that ends with `/` stands for all below it, any other for itself alone. The query is not looked at |
| `header`, `prefix` | where the key goes, `Authorization` and `Bearer ` (with the space) for one. Not a header that says how a request is sent, nor `Cookie`. `prefix` may be left out |
| `once` | paths that are approved one request at a time; may be left out. Read loosely, as it is a limit: `/v1/pay/` means `/v1/pay`, `/v1/PAY`, what is written with `%`, and all below it too |
| `fill` | fills it up to a step of 256 bytes |

A path is written in one way only: no `.` or `..` between slashes, no `//`, no `;`, and after `%` nothing that would change where it goes (`/ \ . % ? # ;` or a control character), and no letter, digit, `-`, `_` or `~`: they need no `%`, and behind one the person could not read them.

### On the phone that approves

Kasa 9 (ATS-86), in the app for Android and iPhone: `VaultAsk.kt`, `VaultModel.kt`, `VaultChats.kt`.

**Letting the service in.** *Vault → Chats and the service on your Mac*: the code that the service shows is typed there, one confirmation signs the roster, and the phone shows the vault's code for the service. The same page locks and unlocks the service and takes it out; from then on no item is open to chats.
There is one service at a time.

**Opening an item to chats.** Only one with an API key, and only when the person sets it: addresses, methods, paths, paths that are always approved one by one, and the header. **Before the confirmation the old and the new value of each stand side by side**, also when it is changed later or closed.

- The rules stand twice: in the service's `card`, and as `chats` in the closed `list`, `{hosts, methods, paths, header, prefix?, once?}`. A phone cannot open the service's box, and has to know the rules to hold a request against them and to write the card anew. A name in it that a phone does not know: for that phone the item is not open.
- The card is written anew with every change of title, account, rules or key. It goes when the API key is taken out of the item, when the item is closed to chats, and with the service. A new service gets nothing that was open for the one before it.
- Two open items cannot have the same title, as the service finds them by it. The copy that *keep both* makes is personal. When two phones changed an item and do not say the same about chats, whichever the person chooses is closed to chats: one phone may just have closed it. The trial item of the recovery cannot be opened.

**What a request shows**, in this order: the address; method, path and query letter for letter, and in a word what the method does; the body, all of it; title and account from this phone's own copy; how often. Below a line, apart: chat, project and task **as the chat says**, with *nobody has checked it*, and its reason in quotation marks.
What cannot be seen in a text (a mark that turns the direction of writing, for one) is named by its number, a long blank by its length, and a line with letters written from the right keeps the order in which it is sent.

- While the vault is locked, address, action, scope and the chat's claims are there, title and account are not. Then there is only *Unlock* and *Reject*.
- *Approve* takes one confirmation. *Reject* takes none. *Once* is chosen beforehand; what the chat asked for beyond that has to be picked. `DELETE` and the paths under `once` are always approved one by one.
- **Not approved here**, only rejected: a request outside the rules, for an item that is closed to chats or in conflict, or for a version of it that this phone has not read yet.
- Requests are in the phone's memory only, never on its disk. The service ends a request without a word when its item changes, so the phone ends it too as soon as it knows of the change.

**The notification**, on Android: *A vault request waits for you. Open the app to look at it. It is approved only there.* It names neither address, item nor chat; on the lock screen it says *Something waits for you*. **It has no button**, a tap opens the vault. It rings once for each request and goes when there is none left.

**On the iPhone no notification comes while the app is closed.** The app has no connection then, and push needs a paid Apple account ([A7](#what-the-key-trial-showed): from Apple's table, and seen so in the simulator). The request is there when the app is opened; the service keeps it for up to 12 hours. Whoever has only an iPhone has to look.

**On the desktop** the task's card says *Waits for vault approval* while its chat waits, and Settings → Cloud says how the service is doing. Neither can approve, and neither knows what is asked: the computer sees only that its chat runs `aitrack-kasa`.

**Tried** with made-up secrets, the real hub, the real service and its real client, Android 16 in the emulator and iOS 27.2 in the simulator: letting the service in, opening an item, approving with the simulated finger and face (one confirmation, and the key was in the site's request but not in the chat's answer), rejecting, asking again
after that, three uses and no fourth, a request with a body, a request outside the rules, one for a personal item, a locked vault, a request that came while the app was closed. On Android also: the notification in the open, on the locked screen and after the app's process was ended, locking and unlocking the service, closing the item while
a request waits, taking the service out. The made-up key was in no log of the app.
**Read by another chat's agent as an attacker would** (from the code only): nothing by which a chat, the hub or a computer's key gets a secret for anything but what was approved. Five smaller faults, put right with tests: an item closed to chats could open again when a conflict was settled; long blanks, letters from the right, stacked accents and the font's joined signs could
hide or change the look of a body; any device of the hub could make the phone read the vault again and again. The sixth is the service's: its `main` takes paths (`%41`) that the phone does not show, so such requests fill its places unseen until the vault is locked. The fix (ATS-85-F3) is in the version that was [installed for the try](#the-service-on-a-real-mac); **the `main` there is still without it, so it is not to be installed from**.
**Not tried**: a real phone, so no real finger or face that opens two keys at once; two phones that answer the same request with the real service (in tests only); a real API, the quiet hours, TalkBack and VoiceOver. [Forms in the browser](#filling-in-the-macs-browser) have a card of their own.

### Filling in on the phone

Kasa 6 (ATS-83), on Android: `VaultFill.kt` and `VaultModel.fill` in `mobile/shared`, `Forms.kt`, `AppsHere.kt`, `FillScreen.kt` and `VaultApps.kt` in `composeApp`, `VaultFiller.kt` in `androidApp`. Since ATS-96 it also finds what was saved for [another address of the same site](#which-addresses-are-one-site), and [keeps what was typed](#keeping-what-was-typed). The person chooses this app as Android's autofill service (*Vault → Fill in passwords*).

**What happens.** In a sign-in's field Android offers *Fill in from the vault*. A tap opens a page of this app over the other one: one confirmation unlocks the vault, a second one opens the one password, and the form is filled in. Leaving the page in any way locks the vault. With several items for the place the person picks one, and also when the only one is for another address of the same site.

- **The offer says nothing of the vault.** It is locked while another app is in front, so nobody knows yet whether there is an item for this place, and the app keeps no list of sites that would tell: whoever holds the unlocked phone could try out which accounts the person has. So the same words stand at **every** sign-in that this app fills in, also where the vault has nothing.
- **An item is offered only for the same place**, on the page after the first confirmation. If there is none it says so, and there is no way to fill in another one all the same. The engine looks at the place once more before it asks for the second confirmation, whatever the page offered.
- **A site** is the same when one of the item's `sites` is `https://`, has no port and no name in it, and is [an address of the same site](#which-addresses-are-one-site): the rule of the Mac's browser.
- **An app** is the same when package **and** signing certificate are those in the item's `apps`; an app that changed its key by Android's rules is known by its earlier ones too. A package's name alone is free for anybody as long as the real app is not on the phone. The person picks the app from those installed (*Edit → Apps*), or it comes with a file from Google.
- **Who says which site it is.** Any app can say that a form in it is of any site. So a site counts only from nine browsers, known by package and certificate (`AppsHere.kt`, from Google's list for passkeys). In every other app a page is filled in neither by its site nor as part of the app.
- **A part of a page from somewhere else.** The browser has to name the site of the very field that is filled in, not only of the page around it. [Chrome does since version 145](https://chromium-review.googlesource.com/c/chromium/src/+/7838001).
  An older one names the page's site for every form in it: tried with Chrome 134, a frame of `evil.example.com` in a page of `shop.example.com` got the shop's (made-up) password. So nothing is offered in such a browser. A field on a page's screen that says no site at all is not filled in either: it can be the browser's own dialog, which asks for somebody else.
- **What Android does not tell**: the port of a page, so `https://shop.example.com:8443` gets what is for `https://shop.example.com`; and in an older browser whether the person went on to a page in spite of a wrong certificate. Chrome 162 offers nothing on such a page.
- **Nothing is offered**: on a page without `https`; when parts of the page are from another site than the rest, whoever's the field is; for a new password, a one-time code or a card; with two password fields; on a page whose password field does not hide what is in it; in another field than those that would be filled in; and in what Android reads off an old browser's address bar.
- **Both confirmations are for one place.** Android has the other app start the page, so that app holds a way to start it: it is for that app's one form, cannot be changed, and the page closes at once when somebody else starts it. The answer goes to that app, and to nobody else.
- Only the account of a sign-in in two steps takes one confirmation, as no secret is opened for it.
- **Not built**, and [what else Google's password manager does](#what-googles-password-manager-does-besides): a password made in the form, filling in the one-time code (it is copied), suggestions in the keyboard's own row.

**On the iPhone nothing is filled in.** iOS takes passwords for other apps only from a *credential provider* extension with Apple's AutoFill entitlement, and Apple gives that one to paid developer accounts only ([A7](#what-the-key-trial-showed): from Apple's table, not tried). There is no such account, so there is no extension. What works there: open the item, copy the account, *Show*, *Copy*, paste. A copied text stays on that iPhone and iOS takes it out of the clipboard after 30 seconds. **What is missing** by it: no offer in the form, and nobody but the person compares the address, so a page that looks like another can still get a password pasted in. The page *Fill in passwords* says so.

### Which addresses are one site

ATS-96, `Suffixes.kt` and `SuffixList.kt` in `mobile/shared`; for the forms on the phone, for those of the Mac's browser and for what is kept from either, as the phone decides for all of them. Before, only exactly the same address counted, and what was saved on `www.` was not found on the page to sign in.

- **Two addresses are of one site when they have the same registered domain**: `www.shop.example`, `shop.example` and `login.shop.example` find each other's items, either way round. `shop-example.com`, `shop.example.com.evil.example` and `shop.example.com.tr` are other sites than `shop.example.com`.
- **What the domain is, the [Public Suffix List](https://publicsuffix.org/) says**, with both of its parts, also the one for private names: `a.github.io` and `b.github.io` belong to two people, and so do `a.com.tr` and `b.com.tr`. For a name that is such an ending itself, and for an ending that the list does not know, only exactly the same address counts.
- **An item for exactly this address comes first.** For another one of the same site the person sees both, the page's and the item's, and nothing goes by itself: also the only item waits for a tap.
- **Nothing else got looser**: `https` on both sides, no port and no name in the item's address, the browsers by package and certificate, no page with parts of another site (`login.shop.example` in a frame of `www.shop.example` is another site there), an app by its signing key.
- **What it costs.** Whoever has one address below a domain can now ask for what was saved for another one below it: a forgotten subdomain that somebody took over, or pages of other people below a company's own domain that is not on the list. Every password manager of the usual kind takes this on; what is left is that the person sees both addresses and has to say yes.
- **The list is in the app and never fetched**, so no server hears of it. It is version `2026-12-23_14-22-00_UTC`, 10,637 rules. `node scripts/suffixes.mjs` fetches the newest one and writes `SuffixList.kt` anew; it refuses one that is older, cut short or without the rules every version has. **To be done before each release.** An old list knows no new endings, for which then only the exact address counts; and it takes the sites below a private name that is new on the list for one.
- **Licence**: the list is under the Mozilla Public License 2.0. That one file stays under it, with its notice, and says where it is from; the rest of the project keeps its own licence.

### Keeping what was typed

ATS-96, on Android 16 and newer: `VaultTyped.kt` and `VaultModel.keep` in `mobile/shared`, `Forms.kt` and `KeepScreen.kt` in `composeApp`, `VaultFiller.kt` and `VaultKeeper.kt` in `androidApp`.

**What happens.** The app tells Android which fields of a form to look out for. When the form is sent, **Android itself asks** whether the password is to be kept, with the page's address. Before a yes there, this app gets nothing of what was typed. After it a page of this app opens over the other one: one confirmation unlocks the vault, the person sees address and account, and *Keep it* takes one more to sign the change, or two when an old password has to be opened to stay beside the new one.

- **Where it is offered**: where the vault would fill in, by the same rules for sites, browsers and apps. Also with an empty vault, for a site it knows nothing of, and in forms for a new account or a new password. Not without a vault on this phone.
- **For the same account the item that is there is chosen**, and gets the new password; the one before it stays beside it. For another account a new item is chosen. The person can choose otherwise, and can change account and name. An item that has this very password already is left as it is, and the app says so.
- **Two or three passwords in one form**: the new one is what the form calls so, else what stands there twice, else the second of two. If that does not tell, nothing is kept.
- **A sign-in in two steps**: on the page that asks only for the account nobody is asked anything. The system holds that text, and gives it along when a password is typed later in the same window on a page of the same site.
- **Never kept**: one-time codes, and anything of a form with a card in it. Both are told by the hints a form gives and by what its fields are called, in English and Turkish; a page that names them otherwise can still have such a code offered, and the person says no.
- **The password** is in the memory of the app only, one at a time. It is in no notification, log, view or saved state, not in what the other app gets to open the page, and the page does not show it. It is let go when the page is left in any way, and after a minute if the page does not open. *What this cannot do*: wipe the text out of memory at once; that is for the system when it needs the room. Until the person answers, Android holds what was typed, as it does for any password manager.
- **Whether there is an item for this is not said before the vault is open**: so Android also asks when the person typed a password that the vault has.

**Tried** on 31 December 2026 with made-up passwords, a trial site with many addresses, the real hub and Chromium 162 on an Android 36.1 emulator (as for [filling in](#filling-in-on-the-phone), the trial build had Chromium's certificate in its list of browsers):

- Kept with no item for the site; on a page with account and password, in two steps, in a form for a new account. A new password for a known account, on another address of the site and in a form with old, new and repeated password: the item is changed, after the old password was opened.
- Kept on `www.`, found on `login.`, and the other way round, with both addresses on the page. Not found on `shop-example.com`, nor on `two.github.io` when kept on `one.github.io`.
- No question for a one-time code, a card, a page without `https` and a form in a foreign frame, nor after a sign-in that was filled in and sent unchanged.
- Left with *Close* and with the Home button: nothing kept, and the password not in the app's memory any more (a dump of its Java heap). None of the made-up passwords in the app's files, the system's, the log, the notifications or what `dumpsys` says of activities and autofill.

**Tried on a real phone** on 1 January 2027 (ATS-96-F4), a Samsung S26 with Android 17, the installed app and Chrome 159 itself, with made-up passwords only, which were deleted afterwards:

| tried | what came of it |
|-------|-----------------|
| An item for an address with `www.`, on the address to sign in of the same site | found and filled in |
| A password typed by hand in Chrome | the question whether to keep it came |
| A new password for an account that the vault has | the item was changed, and the password before it stayed in it |
| A password typed into another app | kept, and filled in there again |

**Not tried**: a form for a new account on a real phone (on the emulator only), nor there the other cases of the list above; a real site; and the Mac's browser with the new rule and this app (tests only; with a trial phone it was tried in [ATS-96-F1](#filling-in-the-macs-browser)).

### What Google's password manager does besides

Looked at for ATS-96; not built:

| Google's | here |
|----------|------|
| Suggestions in the keyboard's own row, with the account's name | one line under the field, without a name, as the vault is locked |
| Fills in after one confirmation, or none | two: to open the vault, and for the password |
| Knows which app belongs to which site ([Digital Asset Links](https://developers.google.com/digital-asset-links)) and offers one's password in the other | app and site are added to the item by hand, or come with Google's file |
| Makes a strong password in the form for a new account | made in the app, and copied |
| Passkeys | none |
| *Never for this site*; no question for a password it has | a no is not remembered; Android asks again at the next sign-in |
| Finds the account's field also where a page says nothing about it, in the first of two steps | filled in there only if the page says `username`; kept in either case |
| Fills in on versions before Android 16 and in any browser, also inside other apps | Android 16 and newer; nine known browsers; no pages inside other apps |
| Warns of passwords that were in a leak, of weak ones and of those used twice | no |
| The same on every device with the account, also in Chrome on a computer without the phone | the vault's phones; the Mac's browser asks the phone; nothing on the iPhone |

### Taking in another password manager's file

Kasa 6 (ATS-83), on Android and iPhone: `VaultCsv.kt`, `VaultModel.takeIn`, `VaultTake.kt`. *Vault → Take in passwords from a file* reads the CSV file that other password managers write: the columns of Google, Firefox, Apple, Bitwarden, 1Password, LastPass, KeePassXC, Dashlane, NordPass and Proton Pass are known.

- **The person is told before and after that the file has all passwords in clear.** The app reads it where it is, makes no copy, keeps none and **does not delete it**: afterwards it says to delete it, and where else to look.
- What was read is in memory only. It goes when it is taken in, when the vault is locked after the person has seen it (choosing the file locks it as well: that once it waits), and after 5 minutes without a touch.
- Before anything is taken in: how many there are, names and accounts, no password. What the vault has already for the same address and account is left out, unless the person ticks it; its password is not compared, as that would have to open it.
- **Nothing is guessed.** A file without a column of passwords, with two of them, or with a quotation mark that does not close is refused whole. A line with another number of columns than the first is left out and counted, and so is one without any secret.
- Password, one-time code, note, account, addresses, tags and apps are taken in, as personal items. A code of a sort this app cannot make is named and left out, the rest of the item is taken in. An address with `http://` is kept, and nothing is filled in for it.
- **Columns that are not taken in** and have something in them, such as an app's own extra fields, are named before and after, so that nobody deletes the file with the only copy of a PIN.
- At most 8 MB and 5,000 lines are read.
- One confirmation signs up to 100 items; up to 1,000 fit into a vault. What was signed stays when a later step does not come about, and the rest can go on from there.

**What was tried** (29 December 2026, made-up passwords, on an Android 36.1 emulator, which has no hardware for keys; no real phone):

| tried | what came of it |
|-------|-----------------|
| A trial app that an item names | filled in after two confirmations, also when this app was not running |
| An app with a package one letter longer; the same package signed with another key | the page says there is nothing for it |
| An app that says its form is of `https://shop.example.com` | no offer |
| A trial site in Chromium 162, two items | the picked one is filled in |
| `www.shop.example.com`, `shop-example.com` | the page says there is nothing for it |
| `http://`; a new password; a search box | no offer |
| A frame of another site in the shop's page, and the shop in a frame of another page | no offer in the frame; the page's own form is filled in |
| Chrome 134, as it comes with the emulator | no offer since the site of the field has to be known |
| The filling page started by somebody else; left halfway | closes at once; the vault is locked |
| A CSV with a broken line | four taken in, one counted as left out; nothing of it in the app's folders or the system's log |

Chromium 162 is not signed as Chrome is, so the trial build had its certificate in the list of browsers; the app itself does not. Since then a sign-in in Chrome 159 itself and one in another app were filled in [on a real phone](#keeping-what-was-typed). **Not tried**: the other rows of this table and taking in a file on a real phone, and the other browsers of the list. The iPhone's part was tried in a simulator: the file was chosen in *Files*, four items were taken in and one line left out, no copy was in the app's folders, and the account of one was copied. The page *Fill in passwords* says there what is missing.

### Filling in the Mac's browser

Kasa 10 (ATS-87). The extension in the person's own browser asks the service, the service asks the phones, and a phone sends what goes into this one form. **The service does not know which personal items there are**: it passes on the page's address, and hears no item's name either.

| action | from → to | args |
|--------|-----------|------|
| `vault.request` | service → each phone | `{ask}` with `use: "fill"` |
| `vault.answer` | phone → service | `{envelope}` of type `vault.fill`, signed by the release key |
| `vault.offer` | service → each phone, for each closed on its own | `{offer, box}`: a new password that the person typed |
| `vault.saved` | phone → service | `{req}`: it was kept, or is; the everyday key says so |
| `vault.deny`, `vault.settled` | | as for a request; `settled` says `approved` for an offer that was kept |

**The question** for a form, `ask`, and its hash `req` as above. No item, no words of a chat, and it lives 2 minutes:

```json
{"v": 1, "vault": "v_…", "roster": 3, "use": "fill", "host": "shop.example.com", "epk": {}, "at": 1800000000000, "until": 1800000120000}
```

- **`host` is the page's own, as the browser says it and not the page.** The extension asks only for `https://` without a port. The phone offers an item only if one of its `sites` is `https://`, without a port or a name in it, and is **an address of [the same site](#which-addresses-are-one-site)**; if it is another one than the page's, both stand on the card. If nothing fits it says so, and has no button that fills in another item all the same.
- **Browser and phone show the same short code**: the first 4 characters of a code made of `req`'s 32 bytes the way [a device's code](protocol.md) is. Another program of this Mac may ask at the same moment; it cannot choose its code.
- **The answer** is the envelope `vault.fill`: `{"vault": "v_…", "req": "…", "box": {}}`. `box` is for the question's `epk`: context `aitrack-vault-release-v1`, purpose `<vault>\n<req>\nfill`, from the member's id to the service's. In it `{account, secret, code?}`, filled up to steps of 256 bytes. `code` is the one-time code of the moment; **what makes these codes is never sent.**
- `vault.release` never answers a form, nor `vault.fill` a request of a chat: the type is signed, and the purpose is another. The release key signs these two and nothing else.
- The service gives it to the browser once and keeps nothing. If the page goes, the browser hangs up and the phones hear `expired`. One form at a time; after 3 refusals nothing is asked for 10 minutes. Lock, taking the service out and turning it off end it.

**An offer** is another JSON of the same kind, `{"v", "vault", "roster", "use": "save", "host", "at", "until"}`, 10 minutes long; `req` is its hash. `box` is closed for the phone's vault key (`open`): context `aitrack-vault-offer-v1`, purpose `<vault>\n<req>\nsave`, from the service's id to the member's. In it `{account, secret}`. **The service writes no item**: the phone opens the offer with the person's confirmation, shows address and account, and saves a new item, or a new version of the one the person picks. The service closes it at once for each phone and cannot read it itself any more.

**It is off until an administrator turns it on, and closed while chats run as the person.** A chat with the person's rights could read the browser. So it takes the chats' own user ([chats-user.md](../chats-user.md)):

- The service answers only the one person's user it was turned on for, and nobody while there is no user `aitrack-chats`.
- Before each form and each offer, and once more before anything goes to the browser, the program between extension and service reads the app's own files: **every** project has to have *chats as a user of their own* on. One without it, a file that is missing or cannot be read: closed.
- **What this cannot do**: that second look runs as the person. A program that already runs as the person can get around it, ask the service itself, or read the browser. And no setting knows of an AI that the person starts in a Terminal themselves. What is left then is the phone: nothing goes without an approval there, with address and code.

**In the page** (since ATS-96-F1 the extension notices a typed password by itself): only the page's own document, never a frame; `https` without a port; one password field that can be seen; no form that sends to anything but `https`. What the phone sends goes only to the very document that asked.

- **To fill in**, the person presses *Fill in from the vault* below the field, or opens the extension. The page can see that button and could trick somebody into pressing it: what comes of it is a question on the phone, with the page's true address. The code stands in the extension's own window, which no page can reach.
- **After a password that the person typed themselves**, the extension's own window asks whether to keep it, once the sign-in seems to have worked. *Yes* makes the offer above, and the phone asks once more. The password is in the extension's memory only, never on the disk or in a log, and does not leave it before that yes. *No*, a closed tab or two minutes: it is let go. Nobody is asked about a password that came from the vault, a wrong one, or what a page made up.
- **A sign-in in two steps**: account and password on two pages are filled in with one approval, the second page within two minutes, in the same tab and at exactly the same address. When both were typed, they are kept as one.
- **The service is asked first whether it is open** (`ready`, which reaches no phone). While chats run as the person, or it is off or locked, there is neither a button nor a question, and nothing that was typed is held.

**What that costs**: the extension now runs on every `https` page instead of only the one that was clicked on, as nobody knows before which pages have a sign-in. If its code were bad or replaced, it could read each page the person opens and what they type there. For that `activeTab` and `scripting` went; what is left besides is the right to speak with the service. Its folder belongs to root, and it loads no code from outside. The table of both sides is in the service's `docs/design.md`.

**On the phone**, for Android and iPhone in the same code (ATS-87-F1; `VaultBrowser.kt` in `mobile/shared` and in `composeApp`, `VaultModel.kt`). What the browser asks stands above the chats' requests, as it waits only for a short time:

- **A form**: address and short code first, also while the vault is locked. Once it is open, the items for this site, those for exactly this address first. The only one is chosen, of several none is. If there is none, the card says so and has only *Reject*. *Fill in* takes one confirmation, and the engine looks at address, item and time once more, whatever the card offered.
- **The one-time code goes along only when the person ticks it**, for this one form. The secret that makes the codes is closed on its own, so opening it is a second confirmation. The service says nothing of what the form wants; most ask for a code on a later page.
- **An offer**: address and code; one confirmation opens it, then its account stands there too. The password itself is not shown. *Keep it* saves a new item (its name is the address, if the person types no other) or puts the password into an item for this site, which is chosen already when it is of the same account: then the password before it stays beside it, and the account becomes the one that was typed in the browser, if one was. An offer whose account has signs in it that nobody sees is not opened.
- It is kept **before** the service hears `vault.saved`. If the service does not answer, the phone says so, and the item is there.
- *Reject* takes no confirmation and no open vault. When a question ends elsewhere, is taken back or runs out, its card goes and a line says that it ended. A lock closes an opened offer again.
- **No yes is taken for a second after something on the page changed**, also for the chats' requests: a card that comes just now would else slide under the finger. The code stands in the system's dialog too. On an iPhone it stands there alone, without the address, as iOS writes these words into its log.
- The notification on Android is the one of the chats' requests and names nothing. **On an iPhone none comes while the app is closed**: whoever fills in a form has to open the app within the two minutes.

**Safari** was looked at and not built. The extension's own code would mostly do. But Safari hands messages only to an app that brings the extension along, and app and extension run in a sandbox of their own, which does not reach the service's socket as it is. It would take an app of ours, and a way from it to the service that has been reviewed. It runs for good only when signed, and to give it to anybody takes Apple's paid developer program; unsigned it has to be allowed again after each start of Safari. The other way, a *credential provider* as password managers have, needs that program too. **Recommended**: Chrome first, and Safari only if the owner wants that account; details in the service's `docs/safari.md`.

**Tried** with made-up passwords, the real hub, a trial phone and Chrome for Testing 158, a trial site for each case: fills in after the approval; not at a similar address, in a frame, without an approval, after a lock, on a page that was left or loaded anew, or while one project's chats run as the person; an offer reaches the phone. After it the passwords were searched for in the browser's folder, the service's and the hub's. **Tried with the phone's screens** (2026-12-29, Android emulator and iPhone simulator, the real service, the extension in Chrome for Testing, made-up passwords): a form filled in after a yes, also with the one-time code; a look-alike address, for which nothing was offered; a no; two minutes gone by; a locked vault; an offer kept over an item and as a new one. Only on Android: the page closed while the phone was asked, and the notification while the app is in the background. Only on the iPhone: a face that is not the right one, after which nothing is sent. **Not tried**: a real phone, so no real finger or face; two phones that are asked at once with the real service (in tests only); a phone whose clock is wrong by minutes, on which a form may count as run out; TalkBack and VoiceOver; the person's own Chrome, Edge and other browsers; the installation; real sites. Not built: making a password in the browser, forms in a shadow root, remembering a no.
**Tried for ATS-96-F1** (2026-12-31, the service's branch `task/ATS-96-F1`), in Chrome for Testing 158 with real clicks and keys, the real hub, a trial phone that goes by [the rule for a site](#which-addresses-are-one-site) with the app's own list, and made-up passwords: the question comes by itself after a sign-in and in a form for a new account, and after a yes the phone has account and password; after a no, a closed tab and two minutes the password was not in the extension's memory (the first try still found it there; put right), nor in any file of the browser, the service or the hub. An item for `www.` is filled in on `login.`, and not on a site that is only like it. Two steps, on two pages and on one, filled in and kept. Neither filled in nor asked on `http`, on a port and in frames of the same or another site. **Not tried** then: this version with the app's own code ([tried since, in an emulator](#extension-service-and-app-together)), a browser with a window, real sites.

#### Extension, service and app together

2027-01-02 (ATS-87-F3), with made-up passwords only. **The installed service and a real phone were not tried**: that takes an administrator's password and the owner's finger, and it was decided to leave it out.

What stood in for what:

- **The extension and the service** as they were reviewed (the service's branch `review/ATS-96-F1-F1`). The service ran as the trial program, started by hand as the Mac's own user: not installed, and not as `_aitrackkasa`.
- **The app** built from `cloud` at `f308186a`, as a debug build, on an Android 16 (36.1) emulator with its made-up finger. The release build takes no hub without `https`, and refused the trial hub, as it should.
- **Chrome 159**, the program that the Mac has, without a window and with an empty profile of its own. A trial site on the same Mac under made-up names, a trial hub, and a trial computer with the example project.
- **That chats have their own user** stood in a made-up settings file.

**Passed in the emulator**

| Tried | What was seen |
|---|---|
| Letting the service into the vault | the codes of service, computer and phone fitted, and it was ready |
| A password typed on a new account's page | the extension asked, after the yes the phone showed the same address and code, and kept account and password after two confirmations |
| Filling in after a yes | the field was empty before, and had the right account and password after the finger |
| No yes | nothing was filled in after *Reject*, after the system's dialog was closed, or with a finger that is not the right one |
| A yes that came too late | the page had been left while the dialog stood open: the phone said that the request does not fit any more, and the next page got nothing |
| Addresses that are only like it | `shop.examp1e.com` and `shop.example.com.example.net`: the phone offered nothing and had only *Reject* |
| Other addresses of the same site | the item for `shop.example.com` was filled in at `login.shop.example.com` and `www.example.com`; the phone showed both addresses and a warning |
| Three refusals within ten minutes | the service asked the phone nothing more, whatever was approved in between |
| A project whose chats run as the person | neither filled in nor asked |
| *Keep what I typed here*, with the vault locked first | opened with the finger, the offer went into the item of the same account, with the old password kept beside it; the next form got the new one |
| *No* to the extension's question | the phone was not asked |
| Nobody answers | after two minutes the browser said so, the field was empty, and the card was gone from the phone |
| What is left | none of the made-up passwords was in a file of the browser, the service, the hub or the trial computer, nor in the emulator's log |

**Did not pass**: nothing. No fault was found in extension, service or app.

**Not tried**

- the installed service, `fill on` as root and the files below `/Library`
- the chats' own macOS user with a real chat, together with filling in
- a real phone: a real finger that approves for the browser, and its key store
- Edge, which that Mac does not have; the person's own Chrome profile, and a browser with a window
- real sites; the iPhone with this version of the extension
- the one-time code and sign-ins in two steps with the app itself (the code was tried with the app and the extension before these)

**What the automatic tests cover beside that.** They know no app and no installation, a trial phone answers in its place:

- **The extension's 32 tries** (`scripts/trial.sh --browser`, all passed in Chrome 159): filling in with and without a yes, look-alike addresses, frames, `http` and ports, forms that send elsewhere or change meanwhile, the question after typing, sign-ins in two steps, and ten pages that mean harm.
- **The service's 71 tests** with the real hub (all passed): the format against the shared examples, pairing, chats' requests and their limits, cleaning an answer, who is served, a form and an offer with their ends. None of them installs anything.

### What the service's first version does

Kasa 8, 2026-12-29. Beyond what stands here: no redirect is followed, no address in a private network is reached, a chat chooses no header but the body's type, and it gets status, type and up to 200 KB of cleaned text.
A chat can call itself something else, so after 3 refusals of one item nobody can ask for it for 10 minutes. `vault.settled` says `approved`, `denied`, `expired` or `held`. An unlock that was signed before the last lock is refused. A new version of an item ends what was asked or allowed for the old one, and closing it to chats does too; what a phone allowed ends when that phone is taken out. Both hold while a request runs.
What the chat sent itself is not taken out of the answer: else `[removed]` would tell it whether a guess at the key is right.
**Where only a piece of the key is seen, the answer is held back** (*decided*, 2026-12-30; [why](vault-review.md#2-cleaning-an-answer-gave-hints-about-the-key)): the chat hears `failed`, the approval ends, however many times were left, and each phone is sent `vault.settled` with `{req, "state": "held", "item"}`, again every 4 minutes for up to 12 hours.
A phone goes by `req` and tells the person once (*first version*, 2026-12-30). It notes the `req` on its disk before it says anything, so neither the service's next message nor a new start of the app or a new connection makes it news again; what was read is forgotten after 30 days.
The vault says which item it was, that the chat got nothing and that the approval ended, and advises to change the key if the reason is not known or it happens again; from the second time within 30 days it says to change it. The item's name stands there only while the vault is open, and *Got it* only beside the name.
The first page says that it happened, without a name. On Android a notification comes too, once for each `req`; it names neither item nor site, and on a locked screen it says what all others say there. **On the iPhone there is no notification**, as for everything of the vault: it is said when the app is opened.
**Tried** on 2026-12-30 with a made-up key, the real hub, the real service (`task/ATS-90-F1`) and a trial site that answers with half of the key; Android 16 (36.1) in the emulator, iOS 27.2 in the simulator, the latter in Turkish too: the notification came with the app in the background, once, and said nothing on the locked screen; the service's repeats after 4 minutes brought no second one, not after it was swiped away, the connection was cut or the app was ended and opened; what was read on one phone stayed away there, and the other phone, let in meanwhile, still said it once. **Not tried**: a real phone, an answer held back by the installed service, a real API, and the full 12 hours of repeats.
The service by itself: tried with the real hub, a trial phone and a trial site that sends the key back in many forms. Installed: [below](#the-service-on-a-real-mac). **Not tried**: a real phone, a real API. Another chat read the code as an attacker would and put right what it found (2026-12-29, `docs/design.md` there).
**That does not count as the independent review**: nobody independent has reviewed it, and it takes made-up keys only until then.

#### The service on a real Mac

2026-12-30 (ATS-85-F2), macOS 27.3, with a made-up key, a trial hub and a trial computer on the same Mac, the app in an Android emulator and the [chats' own user](../chats-user.md). The person typed the administrator's password.
The package as it is was installed and started only. From pairing on it was a trial build that also believes the trial hub's certificate, and differs in nothing else.

- **Works**: installing, pairing, a request of `aitrack-chats` approved in the app (the answer had `[removed]` in the key's place), rejecting, locking and unlocking from the phone, an update that keeps the pairing.
- **Refused**: the person's own user and the manager's; a path and a site outside the rules.
- **The made-up key** was in no log, no output of the chat, nor in the service's folder or the hub's data.
- **Taking it off** left nothing of the service, and the hub has it as taken out. Two empty folders for browsers that this Mac does not have stayed below `/Library`.
- **Not tried**: a restart of the Mac, sleep, filling in the browser with the installed service, the package as it is with a hub, a real phone.

**No real secret goes in**: that waits for the independent review. The details are in the service's repository, `docs/design.md`.

### What a chat hears

| the chat gets | when |
|---------------|------|
| `waiting` | a request is with the phone |
| `done`, with the cleaned answer | it was used |
| `denied`, `expired` | |
| `locked` | the person locked the vault, or it is not set up |
| `none` | there is no such item **open to chats**. The same word, after the same time, for one that is personal, in conflict or not there: the service does not know a personal item's name, so it cannot tell |
| `failed` | anything else, also an answer that was held back. Why is in the service's log only, without secrets |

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
| 4 | What opens a secret for the service is signed by a key that asks for the person | `vault.release` and `vault.fill`, by the [release key](#a-phones-keys), which is for these alone; the everyday key only declines and locks |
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
| release key | sign a change, a roster, an unlock; approve a device | refused |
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
| browser | similar address, form in a frame, changed page, a form that sends openly; chats that run as the person; the other type of answer | nothing is filled in |
| page that takes what is typed | a site that names a field as it likes, sends a form by itself, or stands below the same domain | Android asks first, and the person sees address and account before anything is kept; the password before it stays beside the new one |

## What the key trial showed

Kasa 2 (ATS-79), 2026-12-29, with made-up data only: emulators with Android 12 and 16 (36.1), the iPhone simulator, and the security chip of a Mac.

| | question | answer |
|---|----------|--------|
| **A1** | One format that both systems open in hardware? | ECDH P-256 and the same box, among Android, the simulator, the Mac's chip and `seal.ts`. Asked at each use on Android 36.1 and newer. No RSA: an iPhone's chip has none |
| **A2** | Older Android? | no vault before 36.1 |
| **A3** | One confirmation for many openings? | not with a key that asks each time: hence the [sweep key](#the-other-keys) |
| **A4** | Confirmations for an approval? | one, with a [release key](#a-phones-keys) of its own |
| **A5** | Can a phone prove where its keys are? | Android's key attestation says level, times, the question and the app; the emulator's has no root of Google's and is refused, as it should be. An iPhone has nothing like it: `proof: word`, shown as *not proven* |
| **A6** | Argon2id with 256 MiB? | yes in the emulator (some 5 s) and the simulator (under 4 s), both on a Mac; [not measured on a real phone](#what-the-phones-first-version-does). If a phone cannot: 64 MiB, 3 passes, 4 lanes, the smaller choice of [RFC 9106](https://www.rfc-editor.org/rfc/rfc9106#section-4), and never less. The numbers stand in the kit |
| **A7** | Without a paid Apple account? | from Apple's table, not tried: sharing between the app's parts works; filling in for other apps, notifications while the app is closed and App Attest do not; the app is installed anew every 7 days |

**Not tried**: a real Android phone or iPhone, StrongBox, a face as the key and how often an iPhone asks, Android 13 to 16.0, what a new finger does on Android 12. Emulator and simulator have no such hardware, so **it is tried on real phones
before anybody keeps a secret there**; Kasa 5 (ATS-82) did not have one. The stored format does not depend on what is left, but for the one that this would show an Android phone cannot do it at all: that phone gets no vault.

## What the phone's first version does

Kasa 5 (ATS-82), 2026-12-29. In the app for Android and iPhone: set up, add, find, change, delete, make a password, one-time codes, earlier passwords, history, lock, conflicts, the recovery kit with its trial, a phone taken out. Every new item is personal; since Kasa 9 [one with an API key can be opened to chats](#on-the-phone-that-approves).

**Different from this design, or left out for now:**

- **The kit is always needed**: a second phone alone does not make the vault `ready`. While a new page is untried everything can be looked at, and nothing written.
- **A phone can still come in with the kit**, as before: that uses the page up, and no proof is asked for. An emulator, or an Android phone whose key was made before the app asked for a proof, comes in only this way; the second one can also make its key anew in the settings.
- *Move to a new phone* is not one way in the app: let the new one in, then take the old one out.
- Not built: removing the vault at the hub, the closed copy next to the kit, the QR code, and taking the phone off by itself when it is off the hub's list.
- Keys in software are taken in the debug build on an emulator and in the simulator only, and the screen says so.

**A new vault never takes the keys of one that this phone is in** (ATS-82-F1). Before *Set up a vault*, or a recovery of another vault, makes new keys, the hub is asked for the vaults that this phone is in, and each is checked as always. If the keys here are in one, nothing is set up; the app says why and opens the
page's screen. If the hub cannot be reached and a recovery was sent, or there are keys without a vault, nothing is set up either. Without keys nothing can be lost, and a first vault needs no hub. Whoever has lost page and words by then cannot open that vault any more; with a new signing key (Settings) a new
one can be set up. A hub that lies can only keep the person from a new vault with this, or say that a recovery never arrived.

**Taking the phone out ends its vault** (ATS-82-F1-F1). *Remove this phone* deletes the vault's copy and keys here, together with the pairing: a key that signs is let in once and never again. The question before it says so.

- **A vault whose page was tried**: it goes from this phone, and page and words bring it back. Changes that the hub does not have yet are counted: they are lost.
- **The newest page was not tried**: the keys here may be the only ones as well, when the person does not have that page. *Try the recovery page* leads there, and to a new one. This is also where a recovery ends whose answer got lost on a phone that still had its old copy: tried on an emulator, the app then finds by itself that it is in, but its new page was never shown.
- **A recovery was not finished**: the keys here may be the only ones. Shown in a test: after the pairing went, page and words opened that vault nowhere any more (the hub had taken the recovery, so the page was used up). *Finish the recovery* leads to the page and the words. In both cases who removes the phone all the same ticks first that nobody may be able to open the vault again.
- **No vault**: the question is as it was.

The other ways out:

| What happens | The vault on this phone |
|---|---|
| The hub, a computer or another phone takes this phone out; or the device that let it in is taken out, and this phone with it | copy and keys stay, but the hub gives this phone nothing more, and a recovery cannot be finished on it. The app deletes nothing by itself. Only *Remove this phone* does. When the keys here may be the only ones, it then says to open the vault with page and words on another phone first |
| The hub cannot be told | nothing goes, until the person deletes it *on this phone only*; the same words stand there |
| The key that signs is turned off, or taken out by somebody else | the copy stays, but does not open any more, also not with a new key: page and words are needed. A recovery that was not finished is lost with it. Turning it off here says both before |
| A new fingerprint or face, or all removed | the system ends the keys. The app cannot ask before, and says it afterwards |
| The app is deleted, or its data | all goes. The app cannot say anything before (iOS keeps the keys, the app deletes them at its next start) |

Keys that were left without a vault count as a recovery that was not finished, too: they come from nothing else.

Tried on an Android emulator with a trial hub and made-up data: no vault, a vault, a page not tried, a recovery whose answer was thrown away (*Finish the recovery*, and the same page opened the vault), and a phone taken out at the computer, there removed knowingly. On an iPhone simulator: the page not tried, and the recovery whose answer was thrown away, finished with the same page. Not tried: a real phone, a screen reader, and, outside a test, removing the phone while the hub cannot be told.

**When the page was used** the start screen and the vault say so in red, until the person says that it was them. On Android a notification comes too, also while the app is closed: *Your vault's recovery page was used*, and when. It names nothing of what is in the vault; on the lock screen it says *Something waits for you*, like all others. A tap
opens the app. It rings once for each use, in the quiet hours without a sound. **It does not come** when notifications are off in the app; when the phone was not connected and was taken out before it was again, as the hub then gives it nothing of the vault any more (the vault's screen says that); and when the hub keeps it to
itself. **On the iPhone there is no notification**: the app has no connection while it is closed, and push needs a paid Apple account (A7). There it is said when the app is opened.

**Twice a year** (182 days after the page was tried last) the vault asks to try it again. That is on its own screen only, and no notification.

**Tried** with made-up data, the real hub and the **computer off**: Android 16 (36.1) in the emulator and iOS 27.2 in the simulator, each of the things named above; a change without the hub, sent later; two phones that changed the same item; recovery from nothing but page and words
on an emptied Android phone and an emptied iPhone, and an Android phone's page opened on the iPhone, and the other way round, there with the hub's answer to the recovery thrown away and the button pressed again; wrong words, a wrong order and a page that was replaced: refused. On Android a new fingerprint: the keys end, the app says so, the kit brings the vault back. Android 15: no vault, and the app says why.

**Tried for a recovery that was not finished** (ATS-82-F1), with the real hub and an Android phone (36.1) in the emulator: the answer thrown away, the app closed and opened, *Set up a vault* pressed with the hub off and with the hub on. Both times nothing was set up, and the same page and words then opened the
vault with its item. Then the page was used on an iPhone in the simulator while the Android app was in the background: the notification came; on the locked screen it had no details, it stayed after the app's process was ended, and went with *That was me*. **Not tried**: real phones, the quiet hours and the reminder on a
device (both in tests only), and an iPhone whose recovery was not finished.

**Tried for the second phone and the two lists** (ATS-82-F2), with the real hub, made-up data, an Android phone (36.1) in the emulator and an iPhone in the simulator: the iPhone came in with the two codes, after the question and three confirmations on the first phone, and opened a password; a wrong code on either phone was refused; the old page and its words still opened the vault afterwards.
The emulator asked to come into the iPhone's vault with the proof that Android made for it, and was refused. Then the hub was put back to an older copy and each phone made a new page and an item while the other could not see it. The Android phone said so and joined the lists; the iPhone went over to the joined list by itself; both then had all items and could write. When the hub was put back while a phone still had everything, that phone filled it again and no second list came about.
After a second reading of the code the code for the new phone and the joining were made stricter (what phones that go out changed comes back; the code is that of the roster with the new phone in it). The way in was then tried again with the same kinds of devices: the app shows that code only after it let the phone in, a wrong one was refused, with the right one the iPhone was in and showed both items' names, and the old page still opened the vault. **In tests only** since then: opening a password on the second phone, the refused proof of an emulator, joining two lists, and a phone that is out together with a hub that lies.
The proof check says the same on Android's and Apple's side for 18 chains of real phones that Google publishes: 12 lead to Google's roots and are refused, as they were made for other apps and other uses. In a look past the question it read lock, system, use and app of each of them as they are. **Not tried**: a proof made by a real phone for this app, so whether every maker's phone gives one that passes is open; a real iPhone; more than three phones with two lists (three in a test).

**The made-up secrets were searched for** in logs, the app's files, clipboard, keyboard, list of recent apps, saved states and the hub's data, as text, UTF-16, hex and base64. They were in none of the app's or the hub's. Two things were found and put right on the iPhone: going straight to the list of
recent apps showed the open secret, and iOS wrote the *name* of an item into its log, as it was among the words for Face ID. What the person pastes into a field of *another* app is that app's and the keyboard's: Android's keyboard kept such a word.

**Read by another chat's agent as an attacker would**, before anybody used it: twelve faults, all put right, those in the engine with a test each (`VaultModelTest`). The heaviest: a recovery whose answer got lost and that was tried again made new keys, and nobody could open the vault any more.
Now the same keys and the same page are sent again. Others: an old password that could win over one that had waited, a waiting item that stayed open for a phone taken out, a hub that could end the vault with one unsigned answer (a `410` now only counts as a refusal), and words that stayed on the screen
(now five minutes without a touch).

**What stays as a limit**: when Android ends or freezes the app within the 30 seconds, a copied secret stays in the clipboard until the app is in front again, or until Android 13 and newer empty it after about an hour. And a secret that another phone sent at the very moment a page or a phone was
replaced may be closed for that phone only; the vault names such items, and the phone that can open them closes them for the rest.

**Tried on a real phone** is only [filling in and keeping](#keeping-what-was-typed), on one Samsung S26. **Not tried** there: recovery, a second phone, a face, and how long Argon2id takes; where that phone keeps the keys was not looked at. Not tried at all: a real iPhone; Touch ID; what a new face does on an iPhone (the simulator makes no key that ends); a screenshot or recording on the iPhone, for which the notice is only written; the vault filled to its limits; TalkBack and VoiceOver.
**No independent person has reviewed it**, and that agent does not count as one: made-up secrets only until then, and the app says so on each page of the vault.

## Open decisions

For the owner. Until there is an answer, the recommendation holds.

1. **Phones that cannot prove their key.** The first draft refuses them; every iPhone would be one. *Recommended*: Android has to prove it. An iPhone is let in on the person's word, given with the code, and the vault shows *not proven* beside it (`proof: word`).
2. **What the kit is.** *Recommended*: a page and six words, kept apart, as described. The other way: only a longer code to write down, with the closed keys on the hub. Easier to keep, but one paper less between a finder and the vault, and the first draft keeps the kit off the hub.
3. **How many Macs with a service.** *Recommended*: one at first. The format has room for two.
4. **Attached to a sign-in later**: how a session is handed to a chat, and what becomes of the `needs-sign-in` label. Not needed before that work begins.

Decided before: the service is in its own repository, under Apache-2.0; hub, phone and desktop changes are here.

## Order of work

| step | builds | needs from here |
|------|--------|-----------------|
| Kasa 2 (ATS-79) | nothing; measured | done: [what it showed](#what-the-key-trial-showed) |
| Kasa 4 (ATS-81) | hub, record types, `protocol/vectors/vault.json` in Go, TypeScript and Kotlin; kind `vault` | [What is stored](#what-is-stored), [The hub](#the-hub). Done |
| Kasa 5 (ATS-82) | the phone's vault and recovery; closing and signing in `Vault.kt` | everything but the service. Built, [with what is left out](#what-the-phones-first-version-does); **recovery and a second phone not tried on real phones** |
| Kasa 6 (ATS-83) | filling in on the phone, taking in a CSV | match of site or app. Built: [Android fills in, the iPhone copies](#filling-in-on-the-phone); [the file](#taking-in-another-password-managers-file) on both |
| ATS-96 | all addresses of one site, keeping what was typed | [the rule for a site](#which-addresses-are-one-site), for the phone and the Mac's browser; [keeping](#keeping-what-was-typed) on Android, four cases of it tried on a real phone |
| Kasa 7 (ATS-84) | chats as a macOS user of their own | before the service. Built, [off unless turned on](../chats-user.md); [tried on a real Mac](../chats-user.md#state) with the example project |
| Kasa 8 (ATS-85) | the service, in its own repository | [A chat uses a secret](#a-chat-uses-a-secret); passes the same `vault.json` in Rust. Written and [tried](#what-the-services-first-version-does), also [installed on a real Mac](#the-service-on-a-real-mac); restart and sleep not tried |
| Kasa 9 (ATS-86) | approving on the phone, letting the service in there, writing the card, the state on the desktop | [Messages](#messages) with the card, [States](#states). Built: [on the phone](#on-the-phone-that-approves); **not tried on real phones** |
| Kasa 10 (ATS-87) | filling in the Mac's browser | [its messages](#filling-in-the-macs-browser). Extension, service and the phone's screens are written and were tried together; [together with the app in an emulator](#extension-service-and-app-together) too; **not tried with the installed service, nor on real phones**. Since ATS-96-F1 it asks by itself whether to keep a typed password, and does sign-ins in two steps |

When a part is built, its format moves to [protocol.md](protocol.md) and what stays as a risk to [security.md](security.md); this document keeps the reasons.
