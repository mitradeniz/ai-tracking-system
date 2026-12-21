# Mobile app (Kotlin Multiplatform: iOS and Android)

> **Status: written, not compiled yet.** It was written where neither Kotlin's packages, the Android
> SDK nor Xcode could be reached. Build it on a Mac with Android Studio and Xcode; expect small fixes.

What it does now:

- **Pairing.** Makes the phone's key (Secure Enclave on iOS, Android Keystore on Android; never
  exportable), registers on the hub and shows a 6-digit code. On your computer:
  `aitrack cloud approve <the phone's id> --code <code>` approves it and trusts it there.
- **Projects** with their board (what each task is doing, what is blocked or in review), published by
  the computer that runs them (the hub document `board`).
- **The manager**: its conversation, writing to it (`manager.message`), stopping its look
  (`manager.stop`), handing a task to it (`task.handBack`), stopping all runs (`stop.all`). Each is a
  command signed by the phone and checked by the computer (docs/cloud/protocol.md).
- Live updates over the hub's stream while the app is open.

Not yet: strong keys (Face ID / fingerprint on every signature) on Android, notifications (ntfy /
UnifiedPush first, APNs once there is an Apple Developer account), a nicer design, Turkish texts.

## Layout

| folder | what |
|--------|------|
| `shared/` | protocol (base64url, SHA-256, DER → r‖s, envelopes, device id), the hub client (Ktor, server-sent events), the app's state. Platform parts: Android Keystore signer, iOS preferences, HTTP engines |
| `shared/src/commonTest` | protocol tests against the values in `protocol/vectors/envelope.json`: `./gradlew :shared:jvmTest` |
| `composeApp/` | the screens (Compose Multiplatform), Android `MainActivity`, iOS `MainViewController` |
| `iosApp/iosApp/` | the Swift entry and the Secure Enclave signer (CryptoKit) |

## Building

1. Open `mobile/` in Android Studio (with the Kotlin Multiplatform plugin). It downloads Gradle's
   wrapper and the packages; let it update versions in `gradle/libs.versions.toml` if it offers.
2. Android: run the `composeApp` configuration on a phone or emulator.
3. iOS: create the Xcode project with Android Studio's KMP wizard (or from JetBrains' template),
   point its framework build phase at `:composeApp`, and add the two Swift files from `iosApp/iosApp/`.
   The Secure Enclave needs a real iPhone. Installing on your own iPhone works with a free Apple ID
   (the app expires after 7 days); TestFlight, the App Store and push notifications need the
   Apple Developer Program.
