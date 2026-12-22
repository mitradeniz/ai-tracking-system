# Cloud branch — progress

Newest first. Plan and decisions: docs/cloud/README.md; the person's plan notes are outside the repo.

- **The chat with the manager, from the phone too.** Editing and taking back a message (`manager.edit`, `manager.unsend`), and images both ways: an image goes over the hub closed with a key of its own that travels in the command, and is deleted when it is taken (`files` in the protocol, `hub/server/files.go`). The phone asks for an image of the conversation with `manager.image`. The shared Kotlin code has all of it, with the conversation as the desktop shows it (`Talks.kt`); run against the real hub and app. The screens and the photo picker come with the new design.
- **End to end encrypted.** Events, the board, the manager's state, commands and their results are encrypted for the devices the person approved and signed by the one that wrote them (`packages/core/src/seal.ts`, vectors in `protocol/vectors/seal.json`); the hub refuses content in the clear. Tested against the real hub: none of the words is on its disk.
- **Trust**: a computer that was off takes the approvals and revocations it missed, in the order they were signed; an old approval never brings a device back. A command does not run twice, also after a restart.
- **One computer manages a project** (`lead.ts`): the manager and automatic dispatch run where the lease is; another takes over after 30 seconds. A computer alone with a project does not need the hub for it.
- **Settings → Cloud** in the app: connect, this computer's code, approve, stop trusting, revoke, who manages.
- **Phone**: the shared Kotlin code does all of this too, and was compiled for the JVM and run against the real hub and app. It had left out fields the others check (`v`, `alg`, `kty`, `crv`): it could not have signed in before. The phone now knows the computer by the computer's code.
- `hub/Dockerfile`: the data folder belongs to the user the hub runs as (written, not run).
- **Fixed: a hub that was taken over could get its own key trusted.** `aitrack cloud approve` and `trust` took the key the hub listed under an id without checking that the key had that id, and the pairing code came from the hub too. Now a device's code is made from its own key (`deviceCode`, vectors in `protocol/vectors/envelope.json`), the person types it from that device's screen, and only the key that gives it is approved. The hub makes no codes. Tested against a hub that lies (`packages/server/test/cloud-trust.test.ts`).
- Fixed with it: the running app kept its trust list and policy from when it started, so `untrust` counted only after a restart and could be undone by the app writing its list; both files are read again before each command. A policy file with a mistake in it allowed the default commands; it allows only a ping now.

- Mobile app (`mobile/`, Kotlin Multiplatform with Compose Multiplatform): pairing with the phone's own key (Secure Enclave via CryptoKit in Swift, Android Keystore), projects with the board, the manager's conversation, writing to it, stopping its look, handing a task back, stopping all runs. Protocol code (base64url, SHA-256, DER → r‖s, envelopes, device id) with tests against the shared vectors. **Not compiled yet**: Kotlin packages, the Android SDK and Xcode were not reachable where it was written.
- The computer publishes the hub documents `board` (computed by `packages/core`) and `manager` (the manager's conversation and look) when they change; new command `manager.message`. Documents other than `plan` keep their last 10 revisions on the hub.

- Docs: protocol, security, deploy. Deployment files: `hub/Dockerfile`, `deploy/compose.yaml`, `deploy/Caddyfile`, `deploy/hub.env.example` (written; not run: no Docker daemon where they were written).
- Tests run locally only (no CI runners): `npm test` (TypeScript; includes the node-against-hub test when Go is installed), `npm run test:hub`, `npm run audit:hub`.
- Node side: `packages/server/src/cloud/` — device key (0600 file), trust list, policy, event push (each once), signed commands with results, `aitrack cloud init|status|devices|approve|trust|untrust|revoke|on|off`. Opt-in: nothing runs without `~/.aitrack/cloud/config.json`. Integration test against the real Go hub (`packages/server/test/cloud.test.ts`).
- Go hub (`hub/`, standard library only): setup code, registration and pairing codes, challenge sign-in, approvals and revocations (signed), projects, events with sequence numbers and de-duplication, documents with revisions and conflicts, signed commands with results, leases with epochs, server-sent stream with cursors, rate limits, size limits, security headers, audit log; file store that survives a crash mid-write. `go test -race` passes.
- Envelope (ES256, raw r‖s over `aitrack-v1.` + payload): TypeScript in `packages/core/src/cloud.ts`, Go in `hub/envelope`, shared test vectors in `protocol/vectors/envelope.json`.

## Next

- Build the mobile app on a Mac (Android Studio, Xcode) and fix what the compiler finds; strong keys on Android; notifications.
- Pull other computers' events into this computer's board; plans as hub documents.
- Notifications: ntfy / UnifiedPush now, APNs once there is an Apple Developer account.
- Passkeys on aitrackingsystem.com; separate macOS user for chats.
