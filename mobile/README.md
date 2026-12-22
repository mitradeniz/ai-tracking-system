# Mobile app (Kotlin Multiplatform: iOS and Android)

> **Status: its logic runs, its screens are not built yet.** The shared code (protocol, trust, the hub
> client, the app's state) was compiled for the JVM and run against the real hub and the real desktop
> app: pairing, the board, commands and their answers. The screens (Compose), Ktor's client, the
> Android Keystore part and the Swift files were written where neither the Android SDK, Xcode nor those
> packages could be reached. Build them on a Mac with Android Studio and Xcode; expect small fixes.

What it does now:

- **Pairing.** Makes the phone's key (Secure Enclave on iOS, Android Keystore on Android; never
  exportable), registers on the hub and shows a code made from that key; you type it on your computer
  (Settings → Cloud → Approve a device). You type the computer's code on the phone too: so the phone
  knows your computer, and shows only what it, or a computer it approved, wrote.
- **Projects** with their board (what each task is doing, what is blocked or in review), published by
  the computer that runs them (the hub document `board`).
- **The manager**: its conversation, writing to it (`manager.message`), changing or taking back a
  message (`manager.edit`, `manager.unsend`), images both ways (`AppModel.write` and `AppModel.image`;
  the screens do not use them yet), stopping its look (`manager.stop`), handing a task to it (`task.handBack`), stopping all runs (`stop.all`). Each is a
  command signed by the phone, closed for that computer and checked by it (docs/cloud/protocol.md).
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
   point its framework build phase at `:composeApp`, and add the three Swift files from `iosApp/iosApp/`.
   The Secure Enclave needs a real iPhone. Installing on your own iPhone works with a free Apple ID
   (the app expires after 7 days); TestFlight, the App Store and push notifications need the
   Apple Developer Program.
