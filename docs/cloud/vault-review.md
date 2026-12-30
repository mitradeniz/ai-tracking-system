# Vault: security review of 30 December 2026

**Who did this: an AI chat (Claude), not a person, and nobody from outside the project.** It read the code as an attacker would and tried to break it. It does not take the place of the review by an
independent person who knows Rust and cryptography, which [the design](vault.md) asks for.

**Outcome.** Two important faults and one small one, all put right, and a list of limits. The second one was put right after the review, by the chat that wrote the service. The reviewer then [tried to get past that fix](#the-fix-for-2-tried-again): it holds, and four faults beside it are put right.

| | weight | where | state |
|---|--------|-------|-------|
| [1](#1-a-change-of-one-item-could-take-another-one-along) | important: passwords could be lost | phone and service | put right, with tests |
| [2](#2-cleaning-an-answer-gave-hints-about-the-key) | important: a chat could learn a key | service | put right after the review, with tests; [tried again](#the-fix-for-2-tried-again) by the reviewer |
| [3](#3-reading-with-a-kit-outlived-the-kit) | low | hub | put right, with a test |
| [4](#small-things-left-as-they-are) | low | all | written down |

**Recommendation: no real secret goes into the vault yet; the warning in the app stays.** Before that changes: the fixes for 1, 2 and 3 are in the app, the service and the hub that are
really used, and a person who knows this field has looked at the parts named under [For the person who reviews it next](#for-the-person-who-reviews-it-next). The owner decides.

## What was read

| repository | commit read | fixes on top |
|------------|-------------|--------------|
| `ai-tracking-system`, branch `cloud` | `b6c019c` | `f2fa887` (phone), `c5286cb` (hub), branch `task/ATS-90` |
| the vault's service and browser extension (`aitrack-kasa`, not public) | `7f1fd6b`, branch `review/ATS-87-F2` | `373c95f`, branch `review/ATS-90`; for 2 `a475a7b`, branch `task/ATS-90-F1`; for what was found beside it `725b4b0`, branch `review/ATS-90-F1-F1`, which has all the others in it |

- **Design and format**: `vault.md`, `packages/core/src/vault.ts` and `vault-shape.ts`, the list of cases in `protocol/vectors/vault.json`.
- **Hub**: `hub/envelope/vault.go`, `hub/server/vaults.go`, `vaults_http.go`.
- **Phone**: the vault code in `mobile/shared` with the key code for Android and iPhone; in `mobile/composeApp` the vault's screens: items, chats, browser, second phone, joining, taking in a CSV file, losing a phone; `VaultFiller.kt` and the manifest.
- **Service**: all crates but the trial one, the extension, the installer and its scripts.

Reports and the word *tried* in the documents were not taken as proof.

**How independent this chat is.** It wrote no part of the vault. Earlier it wrote general code of the hub and the phone app, and the setup of the chats' own macOS user, on all of which the vault rests. It judges those less freely.

## How

1. Read each part, and for every rule look for who enforces it on the other side: does the phone check what the hub is trusted with, does the service check what the phone promises?
2. Play each party as the liar: the hub, a chat on the Mac, a web page, a phone that was taken out, whoever finds the recovery page.
3. Show each suspicion with a test that fails, or a small trial. What could not be shown is [listed as such](#not-proven).
4. Put right what is small and certain; report what would change the design or the format.
5. Hold all libraries against the lists of known faults.

Made-up data only. The hub in use, the installed apps and the service's `main` were not touched.

## Findings

### 1. A change of one item could take another one along

**Important, put right.** A change says which versions of an item it replaces. The phone and the service looked these versions up over the whole vault, not only in the item the change is about. An honest hub refuses such a change.
A hub that lies, together with a phone that was once a member, could get one counted.

- **What it could do**: when two lists are joined, passwords of other items disappeared without a word. At the service other items stopped counting for chats. Nothing could be read this way.
- **Proof**: `aChangeOfOneItemTakesNoOtherAlong` (phone, `VaultModelTest`) and `a_change_of_one_item_leaves_the_others_alone` (service, `crates/format/tests/book.rs`) failed before and pass now.
- **Fix**: what a change replaces is looked up in its own item only. The stored format is the same.

### 2. Cleaning an answer gave hints about the key

**Important, put right on the same day** (ATS-90-F1), shown with a trial. It concerned secrets that are open to chats, not personal items. The service takes the key out of what a site answers. It took out pieces of the key too, and the gaps could tell a chat
something about a key it must not know.

- **Decided by the owner**: if only a piece of the key is seen in an answer, the chat gets nothing of that answer, the approval ends, and the phone is told. The chat hears `failed`, as for any other failure, and not what was seen. The whole key is still taken out as before.
- **Proof**: the review's trial is now a test with a made-up key and the real hub. It failed before and passes now. Others hold the answer's text, its type, refusals, answers that come in parts and the encoded forms the service knows to the same rule, and check that the approval is over and the phone is told.
- **The price**: a request can break off at a site that shows how a key begins.
- **What is left**: that an answer was held back is itself a small hint. Each one costs an approval by the person, and the phone is told each time. Whoever is told so more than once, or without a reason, should change the key. A short or common password can still be guessed as a whole.
  The phone app shows it once for each time, with the item's name while the vault is open, and advises the same (ATS-90-F1-F2, [how](vault.md#what-the-services-first-version-does)).

#### The fix for 2, tried again

On the same day the reviewer read the fix (`clean.rs` and `desk.rs` at `284877f`) and tried to get past it, with made-up keys only, partly with the real hub (ATS-90-F1-F1).

| tried | result |
|-------|--------|
| guesses written at the site before, in the answer's text, its type, refusals and answers in parts | held back |
| the key and pieces of it as JSON, HTML, URL, base64 and hex, also one in another | held back or taken out; **a key with spaces was missed where a form writes them as `+`**: put right |
| other headers | a chat hears nothing of them, so they tell nothing |
| twelve calls at the same moment under one approval | one more request was made, held back, and the approval was over for all of them |
| whether the phone hears of it | yes, each time |
| how long an answer takes | **a right guess that the chat sent itself took up to eighty times as long as a wrong one**, with the same answer and no word to the phone: put right |
| long answers | **up to seven letters of the key could stand where an answer is cut**: put right |
| keys of an unusual form | **a Basic key without a name or without a password ended the service**, before anything was sent: put right |
| 285,000 random texts, the old cleaning against the new | no crash; 19 differ, each looked at and explained by the changes |

Weights: the time is important, as it was a second way to what finding 2 is about, though slower; the other three are low. Each has a test that failed before. What a chat hears, the limits and the format are as they were.
The time was compared on this computer, in a test and in a trial with the real hub; a difference too small to show there is not ruled out.

### 3. Reading with a kit outlived the kit

**Low, put right.** Whoever shows the recovery kit may read the closed vault for 15 minutes. When the person made a new kit in that time, because somebody else had the old one, that reader could go on until the 15 minutes were over.
Now reading ends with the kit. **Proof**: `TestReadingWithAKitEndsWithThatKit` (`hub/server`) failed before and passes now.

### Small things, left as they are

Hub:

- A device of the owner that is no member, but knows a vault's id and brings a validly signed roster, learns from the refusal the number of the newest roster, or of a phone's last change. It cannot simply be hidden: a phone that the hub does not list
  finds out from this very answer that there are two lists.
- A lying hub can hold back the newest changes, or make a phone say that lists differ. The phone shows it and loses nothing. That it can hold back is in the [threat model](vault.md#threat-model).

Phone:

- `proof: hardware` of the phone that made the vault, or that came in with the kit, is its own word; nobody checked it. The check of a second phone does not ask Google's list of withdrawn certificates.
- On Android the key that lets a secret go can be used by this app for five seconds after a confirmation, not for one signature only.
- A phone that is a member and has been taken over can do everything. One that was taken out keeps the secrets it could open before: change them.
- When the app writes a file it does not wait for the folder to be on disk too: after a power cut right then the last step can be missing.
- On iPhone the closed recovery page stays in the temporary folder if the app is ended while the file dialog is open. Without the six words it opens nothing.

Service:

- While a phone cannot be reached, telling it holds up the next message for up to 15 seconds.
- When filling in is turned on, only Chrome, Chromium and Edge are looked at for settings that stand in the way.
- After a restart, a command that was already seen could be taken again for up to five minutes. No case was found in which it does anything: its request is gone, and an unlock from before the last lock does not count.

### Not proven

- That the time a wrong word, key or code takes tells something. Not measured, but for [cleaning an answer](#the-fix-for-2-tried-again).
- That the iPhone's and Android's key stores behave as their makers say. There was no real phone here.
- That no copy of a secret stays in memory. Kotlin, Swift and the libraries of the service make copies that cannot all be wiped; the code wipes its own.

## Read and found sound

- The rules for rosters are the same in Go, Kotlin, TypeScript and Rust: who may sign, in which order, who may be missing. The hub's word is never enough for any of them.
- What a phone lets go is tied to one request, item, version, part, service and time, and is signed with a key that signs nothing else. Sent twice, it is refused.
- The vault's id comes from its first roster, and each secret is closed with the item, part, writer and key in the additional data: parts cannot be exchanged.
- The service keeps a lock on disk before it says that it is locked, checks an address after looking it up, follows no redirect and uses no proxy, and knows its callers by their macOS user.
- The extension checks address, frame, page and form again right before it fills in; Android's filling in checks app certificate and address, and offers nothing in doubt.
- No other app can draw over the vault's pages on Android, and they cannot be pictured. The app's code writes no log of its own.

## Checks that were run

| what | result |
|------|--------|
| phone: `:shared:jvmTest`, `:composeApp:testAndroidHostTest` | 379 pass and 143 pass |
| hub: `npm run test:hub` | all pass, also with the race detector |
| format in TypeScript: `vault.test.ts`, `npm run typecheck` | 11 pass, no error |
| service: `cargo test` with the hub of this branch (`scripts/trial.sh`), `cargo clippy` | 62 pass, no warning |
| the same after fault 2 was put right (`a475a7b`) | 66 pass, no warning |
| the same after the fix was tried again (`725b4b0`) | 71 pass, no warning |
| Rust libraries: `cargo audit`, list of 29 December 2026 | 88 packages, none known |
| npm packages: `npm audit` | none known |
| Go: `govulncheck` 1.11.0, list of 16 December 2026 | the hub uses no library. The Go 1.27.3 of this computer has five faults that the hub would reach; [known since 23 December](trial.md#the-packages-2026-12-23), and `hub/Dockerfile` builds with 1.27.5 or newer only |
| Android and Kotlin libraries: the public list of OSV for Maven, compared on this computer | 172 packages, 10 entries name one of them, none for the version used |

## Not looked at

- **Any real device**: no real phone, finger, face or key hardware; no real site or API; the service was not installed, and its installer and the browser were not run in this review.
- The Swift code was read, not run. Apple's and Google's own parts were taken as described.
- The inner workings of the cryptographic libraries, and Argon2 in `Argon2.kt` beyond its published examples.
- The service's trial crate (`crates/trial`) and its papers on installing and on Safari; the values, as against the cases, in `protocol/vectors/vault.json`.
- The rest of the system, such as pairing, the relay of messages and the desktop app, but for the places the vault touches.
- The server, its settings and its backups.

## For the person who reviews it next

In this order: finding 2 and its fix; `VaultBook.kt` and `VaultModel.kt` (which change counts, joining two lists, recovery) beside `crates/format/src/book.rs`; how the service sends a request and cleans the answer; the keys on real phones; `Argon2.kt`.
