# Mobile app (Kotlin Multiplatform: iOS and Android)

> **Status: the Android app builds and opens.** `:shared:jvmTest` passes, and the app was started on an
> Android 15 emulator: it makes its keys in the Android Keystore, shows its own code (the same one after a
> restart), and says so when it cannot reach a hub. The shared code (protocol, trust, the hub client, the
> app's state) ran against the real hub and the real desktop app on the JVM; **pairing from the Android app
> itself has not been tried yet**. The screens are a plain skeleton until the new design. The iOS part (the
> iOS targets, the Swift files) has never been compiled and is off by default (see *Building*).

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
| `composeApp/` | the screens (Compose Multiplatform), iOS `MainViewController` |
| `androidApp/` | the installable Android app: `MainActivity` and the manifest. A module of its own because the Android Gradle plugin 9 no longer builds an app out of a multiplatform module |
| `iosApp/iosApp/` | the Swift entry and the Secure Enclave signer (CryptoKit) |

## Looks and the eye

`composeApp/…/Look.kt` has the three looks (green, Ra, liquid glass): colors, corners and font, in one place.
`LookTheme(look) { … }` gives them to what is inside, Material's parts included; a screen takes its colors from
`Look.current.colors` and never writes one itself. The app uses the green one until there is a setting.
JetBrains Mono 2.304 and Inter 4.1 (SIL Open Font License, in `composeResources/files/licenses`, which goes
into the app) and the texts (English and Turkish) are in `composeApp/src/commonMain/composeResources`.

`Eye(ring, mood, size)` (`Eye.kt`) is drawn from the design's own paths, for 40 to 320 dp. The ring has one
part per task (`shared/…/Ring.kt`: `ringOf` turns a board into parts, `ringArcs` into angles). It holds still
when the phone's animations are off, and tells a screen reader what it shows ("2 tasks wait for you").

![The four states in the three looks](docs/eye-moods.png)

To see it with example data (debug builds only): `--es look holo|ra|liquid`, `--es page moods|sizes|rings`.

```sh
adb shell am start -S -n com.aitrackingsystem.app/.EyeGalleryActivity --es look ra --es page moods
```

## Building

What is needed: JDK 17 or newer (Android Studio's own does: `JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"`)
and the Android SDK with platform 37.1, found through `ANDROID_HOME` or `sdk.dir` in `mobile/local.properties`
(not committed). Android Studio installs both. Gradle comes with the wrapper.

```sh
cd mobile
./gradlew :shared:jvmTest :composeApp:assembleDebug
```

The app is then in `androidApp/build/outputs/apk/debug/androidApp-debug.apk`
(`:composeApp:assembleDebug` builds `:androidApp:assembleDebug`). On a phone with USB debugging on, or a
running emulator (Android 12 or newer):

```sh
adb install -r androidApp/build/outputs/apk/debug/androidApp-debug.apk
adb shell am start -n com.aitrackingsystem.app/.MainActivity
```

In Android Studio: open `mobile/` and run the `androidApp` configuration.

**Versions** (`gradle/libs.versions.toml`, `gradle/wrapper/gradle-wrapper.properties`) go together: the
Kotlin plugin names the newest Gradle and Android plugin it works with
([table](https://kotlinlang.org/docs/gradle-configure-project.html)), so do not take a newer one that
Android Studio offers without looking there.

**iOS** is behind a Gradle property, as it needs Xcode and a large compiler download:
`./gradlew -Paitrack.ios=true …` adds the iOS targets. Create the Xcode project with Android Studio's KMP
wizard (or from JetBrains' template), point its framework build phase at `:composeApp` with that property,
and add the three Swift files from `iosApp/iosApp/`. The Secure Enclave needs a real iPhone. Installing on
your own iPhone works with a free Apple ID (the app expires after 7 days); TestFlight, the App Store and
push notifications need the Apple Developer Program.
