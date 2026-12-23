# Cloud version

Work in progress on the `cloud` branch. The plan: the tracker's state in the cloud, several computers
(each with its own AI accounts) working on the same projects, and an iOS/Android app to follow the
work and talk to the manager from the phone.

| part | where | state |
|------|-------|-------|
| Signed envelopes (ES256) | `packages/core/src/cloud.ts`, `hub/envelope`, `protocol/vectors` | done, tested in TypeScript, Go and Kotlin against shared vectors |
| End-to-end encryption | `packages/core/src/seal.ts`, `mobile/shared` | done: events, documents, commands and results; tested in TypeScript and Kotlin |
| What the phone shows and its task commands | `packages/core/src/phone.ts`, `protocol/vectors/phone.json` | the contract, and the computer's side of it (`packages/server/src/cloud/board.ts`, `tasks.ts`): done, tested against the real hub; the phone's screens are built on it next |
| Hub (Go, standard library only) | `hub/` | devices and pairing, sign-in, events, documents with revisions, signed commands and results, leases, stream; tested |
| Node (this app on a computer) | `packages/server/src/cloud/` | key (on a Mac in the Keychain), trust list, policy, event push, commands, board and manager documents for the phone; Settings → Cloud in the app and `aitrack cloud …`; tested against the real hub |
| Deployment | `hub/Dockerfile`, `deploy/` | written, not yet run on a server |
| Mobile app (Kotlin Multiplatform, iOS and Android) | `mobile/` | pairing, board, manager (conversation, stop, hand back). Its logic was run against the real hub and app; **its screens and platform parts are not built yet** |
| One computer manages a project (lease) | `packages/server/src/cloud/lead.ts` | done; the computers do not share one board yet |
| Passkeys, separate macOS user | — | planned |

- Trying it out: [the test version](../test-version.md) (`npm run desktop:test`), separate from the installed app
- What holds when things go wrong, and the packages we use: [the trial](trial.md) (`npx tsx scripts/trial/run.ts`)
- [Protocol](protocol.md) · [Security](security.md) · [Running the hub](deploy.md) · [Progress](PROGRESS.md)
