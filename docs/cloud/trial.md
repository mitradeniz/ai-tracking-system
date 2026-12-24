# The trial: a phone, a hub and a computer when things go wrong

```sh
npx tsx scripts/trial/run.ts                 # everything, about 3 minutes
npx tsx scripts/trial/run.ts image hub-disk  # only these
npx tsx scripts/trial/run.ts --list          # what there is
```

One command builds what it needs, plays each scenario with a hub, a computer and a phone of its own, says what it
sees, and ends with a list and exit code 0 only when all of them passed. `--jobs 2` plays fewer at a time on a busy
computer; `--keep` keeps the folder with everyone's logs (it is kept by itself when something failed).

| part | what it is |
|------|------------|
| the hub | `hub/`, built with Go, with its real limits |
| the computer | the server that `npm run desktop:test` runs behind its window (`packages/server`), in a process of its own, with the example project. The manager is a stand-in from the tests: no AI is started |
| the phone | the app's own shared code (`mobile/shared`) without its screens, with Android's network code (OkHttp), built by mobile's Gradle: `scripts/trial/phone` |
| the network | a road between each of them and the hub that can be slow, cut, or silent: `scripts/trial/net.ts` |

It needs Node, Go and a JDK (`JAVA_HOME`; Android Studio's own will do), and the repository's whole history for the
old phone. Everything it writes is in a temporary folder and in `scripts/trial/out` (ignored by git). The installed
app, `~/.aitrack`, port 4317 and the Keychain are not touched.

## What is played

| name | what happens | what has to hold |
|------|--------------|------------------|
| `hub-stops` | the hub is killed while all are connected, and once more while a command is being done | both come back by themselves; the hub has each event once; the phone never says "done" of something it was not told about |
| `sleep` | the computer sleeps for 15 seconds, then for longer than a command lives | what was asked before a short sleep is done after it; what is too old is not done; the phone says that the computer is away |
| `sleep-lost` | it wakes up and its connection is dead, which nobody told it; then once more, and the app hears that the computer woke up | it takes the first command it is sent, about a minute after it woke up, and at once when it is told; each is done once |
| `clock` | the clocks differ by up to 55 seconds, then by 10 minutes; the phone and the computer are also started with a wrong one | small differences do not matter; with large ones nothing is done, and the phone does not say it was; the phone says that its own clock is wrong and which way, and Settings → Cloud says it of the computer's, until it is right, and then they connect by themselves |
| `twice` | a hub gives the computer each command twice, and again after a restart | it is done once |
| `slow` | 0.7 s each way at 40 KB/s; a cut in the middle of an image; a connection that goes silent | commands work, and an image of 500 KB arrives; the slow way is not taken for a wrong clock; nothing half sent arrives; the phone notices the silence by itself in about a minute |
| `image` | an image just under 5 MB, one above it, and a file that is no image; the first once more at 80 KB/s | the first arrives and comes back byte for byte and leaves nothing on the hub, and arrives over the slow network too; the others are refused with the reason |
| `hub-disk` | the hub's disk fills up in the middle of what it writes (a small disk image; only on a Mac) | the computer goes on; with room again nothing is missing or there twice, and **the hub starts again**; a device that could not be taken out is not said to be |
| `computer-disk` | the same on the computer | a command that cannot be written down is not done; a report that cannot be kept is refused; nothing is lost |
| `untrusted` | the phone is taken out, and then a hub in the wrong hands lets it in again | the phone gets nothing new, and the computer does nothing for it |
| `old-phone` | the first version of the phone's code that was on a real phone (`bac3c3d`) | it pairs, reads the board, writes to the manager with an image, and comes back after the hub was away |

A scenario passes only when everything in the last column holds. What is known not to hold yet does not fail it, but
the trial names it at the end as **still open** until it does (`shouldHold` in `scripts/trial/world.ts`).

Whether the trial notices anything was tried too: with a computer that does a command each time it comes, with one
that goes on trusting a device that was taken out, and with the hub as it was before, the scenario for it fails.

## What it found (2026-12-23)

Fixed with it, in the hub:

- **After a full disk the hub did not start any more.** What had fitted of a line stayed in the file, the next line was
  written behind it, and a hub that finds a broken line in the middle of a file stops. Now a line is written whole or
  not at all. The same for devices: one that could not be saved is not known until a restart either.
- **An image that took longer than a minute was cut off by the hub**, though both devices allow two. Files have two
  minutes now; every other request still has one.

Fixed after it, in the phone (`mobile/shared`):

- **The phone gave up an image when the hub had not answered for 10 seconds**, which is OkHttp's own limit. For files
  both limits are two minutes now (`KtorTransport.kt`); every other request is as before. 500 KB arrive at 40 KB/s, and
  just under 5 MB at 80 KB/s, after 88 seconds. Below that a large image still does not fit in the two minutes.
- **The phone's clock, when wrong, was not named.** It showed the hub's words ("issued in the future", "expired"), and
  when it was started like that, that the hub does not know the phone: with a wrong clock it cannot sign in, so it never
  gets to the hub's first word. It now compares its clock with that word (`at`) and with the `Date` of each answer; how long
  an answer took does not count. Set right, the warning goes within 15 seconds. What is checked is as strict as before.

Fixed since, on the computer (ATS-20-F1):

- **After a sleep the computer took no command for five minutes** (302 seconds), when its connection had died meanwhile
  and nobody told it. It sent its boards all the time, so the phone showed it as on. The hub writes at least every 25
  seconds: now a computer that hears nothing for a minute connects again (51 seconds after it woke up here), and at once
  when macOS says that it woke up. The hub sends again what has no answer, and a command still runs once.
- **A computer's wrong clock was not named.** Settings → Cloud says now by how much it is off and what to do. It goes by
  the time in the hub's answers (HTTP's `Date`) and not by `at` in `hello`: a computer whose clock is wrong is not let
  in and gets no `hello`, and a clock that was set right would be noticed only with the next connection. The checks are
  as strict as before.

The trial knows of nothing that is still open. What it shows and nobody has asked for yet: when the *computer's* clock is
ahead, the hub does not take its answers, and the phone says after 90 seconds only that there was none; the reason is on
the computer's screen.

## What it cannot show

- Android itself: Doze, the notifications' service, the Keystore. What was tried on a real phone and what on an emulator is in
  [PROGRESS](PROGRESS.md). The battery use of a night was not measured.
- A Mac that really sleeps: here its process stands still and its network brings nothing, and the trial says in the
  app's place that the computer woke up. The real one's sockets may end sooner.
- A clock that is wrong by weeks: the hub's certificate is not valid then, and the app only says that the hub cannot be
  reached.
- The internet: Caddy, HTTPS and the server's own network are not between them.
- Two computers on one project, and a phone with a fingerprint key: their own tests have them.
- A disk that breaks, or loses what it said it had written.

## The packages (2026-12-23)

Looked for known holes, licenses that do not fit, and packages nobody looks after.

| where | packages | known holes | licenses |
|-------|----------|-------------|----------|
| the app and the server (npm, what is shipped) | 4: react, react-dom, scheduler, zod | none | MIT |
| tools for building and testing (npm) | 374 | 8 entries that come from two: `plist` (high) and `semver` (moderate), both inside `electron-builder` | MIT, ISC, BSD, Apache-2.0, BlueOak-1.0.0, 0BSD, Python-2.0, WTFPL; MPL-2.0 (`lightningcss`, unchanged, only while building) |
| the hub (Go) | none but Go's own library | none with Go 1.27.5; 5 that it reaches with 1.27.3 | BSD-3-Clause |
| the Android app (Gradle, what is in the APK) | 172 | none | Apache-2.0; `slf4j-api` MIT |
| tools for building it (Gradle) | 119 | 8 in 6 packages inside Google's Android plugin 9.4.1 (guava, commons-lang3, two of Bouncy Castle, jose4j, jdom2) | Apache-2.0, BSD, MIT, EDL, MPL-1.1; JNA (LGPL or Apache-2.0, as one likes) |

- **Go**: one of the five (GO-2026-6859, fixed in 1.27.4) lets anybody stop a hub that serves HTTP/1. A hub must be
  built with Go 1.27.5 or newer: `golang:1.27-alpine`, which `hub/Dockerfile` builds with, is that since 2026-12-17, and a build with an older one stops.
  A hub that was built before has to be built again.
- **`plist` and `semver`** read our own files while the Mac app is packed, on our own computer; they are not in the
  app. There is no version of `electron-builder` without them yet. `npm audit fix --force` would go back to an older
  one: do not.
- **GitHub's own list** showed 24 for this repository then (one critical), as it looks at `main`, where 0.2.0 still had older
  versions of `tar`, `cross-spawn` and `minimatch`. All three are only there for building and testing, and in 0.3.0 they are
  newer than the holes.
- **Nobody looks after** `boolean`, `glob` 7, `inflight` and `rimraf` 2 any more; they too are only there for
  `electron-builder`. Everything we chose ourselves had a release in the last five months.
- **Electron** is at 45.8.2 since then (it was 45.3.1 in this trial): Chromium's fixes come with it.

How: `npm audit` and `npm audit --omit=dev`; `npm run audit:hub`, and again with `GOTOOLCHAIN=go1.27.5`; the resolved
versions of `:androidApp:dependencies` (`releaseRuntimeClasspath`) and `buildEnvironment` asked at osv.dev, with the
licenses from each package's own POM.
