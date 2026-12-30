# Cloud version

Since 0.3.0. A phone follows the projects on your computers, answers what waits for you and talks to the manager.
Everything goes through a hub that you run yourself and that cannot read it. It is optional: a computer without a
hub works as before. What it does, with pictures: [the README](../../README.md#-on-your-phone). How to set it up: [the whole way](deploy.md#the-whole-way-from-the-start).

| part | where | state |
|------|-------|-------|
| Signed envelopes (ES256) | `packages/core/src/cloud.ts`, `hub/envelope`, `protocol/vectors` | done; the same examples are tested in TypeScript, Go and Kotlin |
| End-to-end encryption | `packages/core/src/seal.ts`, `mobile/shared` | done: events, documents, commands and results; tested in TypeScript and Kotlin |
| Hub (Go, standard library only) | `hub/` | done: devices and pairing, sign-in, events, documents with revisions, signed commands and results, leases, stream |
| A computer on the hub | `packages/server/src/cloud/` | done: key (on a Mac in the Keychain), trust list, policy, events, commands, what the phone shows; Settings → Cloud in the app and `aitrack cloud …`; tested against the real hub |
| What the phone shows and may ask for | `packages/core/src/phone.ts`, `protocol/vectors/phone.json` | done; a computer does `access.set` only when its `policy.json` names it, and the phone offers it only then. What a chat prepared is approved there with the fingerprint key (`packages/core/src/phone-requests.ts`) |
| What a project is made of, for the phone | `packages/core/src/phone-info.ts`, `packages/server/src/cloud/info.ts`, `mobile/shared/…/Info.kt`, `mobile/composeApp/…/InfoScreen.kt` | done: the document `info` and the command `project.refresh` ([how](protocol.md#info)), and the phone's page *Project info* with *Update* |
| Phone app, Android | `mobile/` | done: pairing, the eye, projects, tasks, the manager with images, notifications, a second key that asks for a fingerprint. Tried on an emulator (Android 15) and on a phone (Android 12); [what exactly](../../mobile/README.md) |
| Phone app, iPhone | `mobile/iosApp`, `iosMain` | builds, and was tried in the simulator with the example project: pairing, projects, tasks, the chat with the manager; [what is different](../../mobile/README.md#on-an-iphone). Not on a real iPhone yet, and without notifications |
| One computer manages a project (lease) | `packages/server/src/cloud/lead.ts` | done |
| The computers of a project share its board | `packages/server/src/cloud/others.ts` | done for what happens to tasks: a task finished on one is finished on all, and each shows where a chat is. What a chat asks is shown on the others and on the phone, and can be answered there (`cloud/asks.ts`), but for what gives it a right: that is answered on its own computer. The manager of the project answers the plain ones ([which](protocol.md#the-managers-answer)). What else chats write is not shared, but for what stands before a question the manager answers |
| A task goes to a chat on another computer | `packages/server/src/cloud/offers.ts` | done: the computer that manages the project sends it, the other one decides by its own settings ([how](protocol.md#a-task-for-another-computer)). Tried with two data folders on one Mac, not yet with two Macs |
| The computers of a project share its plan | `packages/server/src/cloud/plans.ts`, `packages/core/src/plan-merge.ts` | done: changes from all of them go together, also those made without a connection, and what does not is asked ([how](protocol.md#the-plan)). A computer without the project opens it from the hub (`cloud/open-project.ts`, [how](protocol.md#opening-a-project-that-is-not-here)) |
| The server | `hub/Dockerfile`, `deploy/` | one script for Ubuntu 24.04 behind Caddy; it runs on a server at AWS Lightsail. The way over Tailscale is written and was not tried |
| Vault: passwords on the phone, and chats that use a secret without seeing it | `hub/server/vaults.go`, `packages/core/src/vault.ts`, `mobile/shared/…/Vault.kt` | [designed](vault.md); the hub's part and the stored format are built, the phone app has it for made-up secrets only; [security review](vault-review.md) |
| A separate macOS user for chats | `macos/chats-user` | [built, off unless turned on](../chats-user.md); the manager has another; not tried yet with real users on a Mac |
| Passkeys | — | planned |

- Trying it out without a server: [on one computer](deploy.md#trying-it-on-one-computer), with [the test version](../test-version.md)
- What is left to try on a real phone and a real computer: [the last tries](last-tries.md)
- What holds when things go wrong, and the packages we use: [the trial](trial.md) (`npx tsx scripts/trial/run.ts`)
- [Protocol](protocol.md) · [Security](security.md) · [Running the hub](deploy.md) · [Progress](PROGRESS.md)
