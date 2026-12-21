# Cloud branch — progress

Newest first. Plan and decisions: docs/cloud/README.md; the person's plan notes are outside the repo.

- Mobile app (`mobile/`, Kotlin Multiplatform with Compose Multiplatform): pairing with the phone's own key (Secure Enclave via CryptoKit in Swift, Android Keystore), projects with the board, the manager's conversation, writing to it, stopping its look, handing a task back, stopping all runs. Protocol code (base64url, SHA-256, DER → r‖s, envelopes, device id) with tests against the shared vectors. **Not compiled yet**: Kotlin packages, the Android SDK and Xcode were not reachable where it was written.
- The computer publishes the hub documents `board` (computed by `packages/core`) and `manager` (the manager's conversation and look) when they change; new command `manager.message`. Documents other than `plan` keep their last 10 revisions on the hub.

- Docs: protocol, security, deploy. Deployment files: `hub/Dockerfile`, `deploy/compose.yaml`, `deploy/Caddyfile`, `deploy/hub.env.example` (written; not run: no Docker daemon where they were written).
- Tests run locally only (no CI runners): `npm test` (TypeScript; includes the node-against-hub test when Go is installed), `npm run test:hub`, `npm run audit:hub`.
- Node side: `packages/server/src/cloud/` — device key (0600 file), trust list, policy, event push (each once), signed commands with results, `aitrack cloud init|status|devices|approve|trust|untrust|revoke|on|off`. Opt-in: nothing runs without `~/.aitrack/cloud/config.json`. Integration test against the real Go hub (`packages/server/test/cloud.test.ts`).
- Go hub (`hub/`, standard library only): setup code, registration and pairing codes, challenge sign-in, approvals and revocations (signed), projects, events with sequence numbers and de-duplication, documents with revisions and conflicts, signed commands with results, leases with epochs, server-sent stream with cursors, rate limits, size limits, security headers, audit log; file store that survives a crash mid-write. `go test -race` passes.
- Envelope (ES256, raw r‖s over `aitrack-v1.` + payload): TypeScript in `packages/core/src/cloud.ts`, Go in `hub/envelope`, shared test vectors in `protocol/vectors/envelope.json`.

## Next

- Build the mobile app on a Mac (Android Studio, Xcode) and fix what the compiler finds; strong keys on Android; notifications.
- Wire the lead lease into the app: the manager and automatic dispatch run on the computer that holds it.
- Pull other computers' events into this computer's board; plans as hub documents.
- Notifications: ntfy / UnifiedPush now, APNs once there is an Apple Developer account.
- End-to-end encryption; passkeys on aitrackingsystem.com; separate macOS user for chats.
