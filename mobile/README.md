# Mobile app (Kotlin Multiplatform: iOS and Android)

> **Status: the Android app pairs with a computer and shows its projects.** Tried on an Android 15 emulator
> against the real hub and the test version of the desktop app: pairing, a wrong code refused, the hub and
> the computer going away and coming back, both languages, the three looks, type twice as large. Not tried
> on a real phone. The iOS part (the iOS targets, `iosMain`, the Swift files) has never been compiled and is
> off by default (see *Building*).

What it does now:

- **Pairing.** Makes the phone's key (Secure Enclave on iOS, Android Keystore on Android; never
  exportable), registers on the hub and shows a code made from that key; you type it on your computer
  (Settings → Cloud → Approve a device). You type the computer's code on the phone too: so the phone
  knows your computer, and shows only what it, or a computer it approved, wrote.
- **The eye** in the middle: whether something waits for you, and the ring of all tasks. Projects are on its
  left, the manager on its right, the settings (look, language, hub, computers and their codes) at the top.
- **No connection.** The eye closes when the hub cannot be reached, when the computer is off (no computer
  holds the lease `lead`), or when the hub does not take the phone any more. The app then shows when the
  computer was last seen and the last board, also after a restart; it says that what you write now is not
  sent, and sends nothing. It tries again by itself (after 1 second, then up to 30) and when it is opened.
  The last board is kept as it came from the hub, closed for this phone's key, and is not in backups.
- **Removing the phone** (Settings): the phone signs its own `device.revoke`, so the hub and the computers stop
  taking its key; then it deletes its two keys, the devices it believes, the hub's address and the last board,
  and starts again with a new code. When the hub cannot be told nothing is removed, unless you choose to delete
  on the phone only; the computer then still lists it. A phone that was removed on the computer does the same.
- **Projects** with their board (what each task is doing, what is blocked or in review), published by
  the computer that runs them (the hub document `board`).
- **The manager**: its conversation, writing to it (`manager.message`), changing or taking back a
  message (`manager.edit`, `manager.unsend`), images both ways (`AppModel.write` and `AppModel.image`;
  the screens have no images, editing or taking back yet), stopping its look (`manager.stop`), handing a task to it (`task.handBack`), stopping all runs (`stop.all`). Each is a
  command signed by the phone, closed for that computer and checked by it (docs/cloud/protocol.md).
- Live updates over the hub's stream while the app is open.

Not yet: strong keys (Face ID / fingerprint on every signature) on Android, notifications (ntfy /
UnifiedPush first, APNs once there is an Apple Developer account), what waits for you (the computers do not publish it yet: the
eye says so).

## Layout

| folder | what |
|--------|------|
| `shared/` | protocol (base64url, SHA-256, DER → r‖s, envelopes, device id), the hub client (Ktor, server-sent events), the app's state. Platform parts: Android Keystore signer, iOS preferences, HTTP engines |
| `shared/src/commonTest` | protocol tests against the values in `protocol/vectors/envelope.json`: `./gradlew :shared:jvmTest` |
| `composeApp/` | the screens (Compose Multiplatform), iOS `MainViewController` |
| `androidApp/` | the installable Android app: `MainActivity` and the manifest. A module of its own because the Android Gradle plugin 9 no longer builds an app out of a multiplatform module |
| `iosApp/iosApp/` | the Swift entry and the Secure Enclave signer (CryptoKit) |

![Pairing: the two codes, waiting for the approval, a wrong code, the eye opens](docs/app-pairing.png)

![The eye, the projects, a board, the settings](docs/app-screens.png)

![No connection: the hub, the computer, the manager's screen, large type](docs/app-no-connection.png)

## Texts

Every text is in `composeResources/values/strings.xml` (English) and `values-tr/strings.xml` (Turkish), and
the app opens in the phone's language. `TextsTest` fails when one is missing in a language, is not used, or
is written in the code. The shared code has no texts: it says what happened (`Notice`), the screens say it.

## Looks and the eye

`composeApp/…/Look.kt` has the three looks (green, Ra, liquid glass): colors, corners and font, in one place.
`LookTheme(look) { … }` gives them to what is inside, Material's parts included; a screen takes its colors from
`Look.current.colors` and never writes one itself. The app starts with the green one; the settings change it.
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

**Trying it with a hub on this computer.** A debug build may talk to `10.0.2.2` (this computer, seen from the
emulator) without https; a release build may not. The computer's side is the test version, never the
installed app ([test version](../docs/test-version.md)):

```sh
(cd hub && go run . -addr 127.0.0.1:4480 -id 10.0.2.2 -data /tmp/try-hub)   # the setup code: /tmp/try-hub/setup-code
npm run build && node packages/server/dist/cli.js cloud init --data-dir /tmp/try-mac --hub http://127.0.0.1:4480 \
  --hub-id 10.0.2.2 --name "Mac mini" --setup-code <setup code>
AITRACK_DATA_DIR=/tmp/try-mac npm run desktop:test
```

On the phone: *Hub address and this phone's name* → `http://10.0.2.2:4480`. The computer's code is in
Settings → Cloud, or in `cloud status --data-dir /tmp/try-mac`.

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
