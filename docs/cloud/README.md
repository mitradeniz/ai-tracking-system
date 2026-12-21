# Cloud version

Work in progress on the `cloud` branch. The plan: the tracker's state in the cloud, several computers
(each with its own AI accounts) working on the same projects, and an iOS/Android app to follow the
work and talk to the manager from the phone.

| part | where | state |
|------|-------|-------|
| Signed envelopes (ES256) | `packages/core/src/cloud.ts`, `hub/envelope`, `protocol/vectors` | done, tested in TypeScript and Go against shared vectors |
| Hub (Go, standard library only) | `hub/` | devices and pairing, sign-in, events, documents with revisions, signed commands and results, leases, stream; tested |
| Node (this app on a computer) | `packages/server/src/cloud/` | key, trust list, policy, event push, commands, board and manager documents for the phone; `aitrack cloud …`; tested against the real hub |
| Deployment | `hub/Dockerfile`, `deploy/` | written, not yet run on a server |
| Mobile app (Kotlin Multiplatform, iOS and Android) | `mobile/` | pairing, board, manager (conversation, stop, hand back); **written, not compiled yet** |
| Lead lease (manager and dispatch on one computer at a time) | hub: done; app: not wired yet | |
| End-to-end encryption, passkeys, separate macOS user | — | planned |

- [Protocol](protocol.md) · [Security](security.md) · [Running the hub](deploy.md) · [Progress](PROGRESS.md)
