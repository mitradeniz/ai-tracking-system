# Mobile app (Kotlin Multiplatform: iOS and Android)

> **Status: part of 0.3.0, for Android.** Setting it up from the start: [the whole way](../docs/cloud/deploy.md#the-whole-way-from-the-start). Tried on an Android 15 emulator
> against the real hub and the test version of the desktop app: pairing, a wrong code refused, the hub and
> the computer going away and coming back, both languages, the three looks, type twice as large, what waits for
> the person coming and going, approving finished work, holding a task back, stopping everything; the chat with the manager (with a stand-in
> for its CLI, no AI): changing, taking back, stopping, sending again, images from the picker and the camera, a
> computer that falls silent. Tried on a real phone (Xiaomi, Android 12) against the real hub: pairing, answering a
> question, a message with an image to the manager (the real Claude Code) and its answer, opening a chat's window and
> stopping the chat (with a stand-in for its CLI), airplane mode, changing between Wi-Fi and mobile data, notifications while the app is closed and the phone locked.
> Also there, followed on the phone and in what the computer recorded, with the computer's screen looked at in the end: a message to the manager that waits in the queue
> changed and taken back, the message being read changed (it looks again and answers the new one), holding a task back
> for an hour, leaving a task to the manager, writing to a chat whose task is under way, stopping everything
> (the manager and the chat were stand-ins, no AI). Not seen on the phone
> itself: the new words of the message that was being read (the computer shows them). All of this was with the debug build; the signed release build was installed and opened on the emulator, and not tried yet with a hub or on a real phone. The fingerprint key too: a long permission given and cancelled, a computer approved and removed. Not tried yet: TalkBack. The iPhone app was tried in the simulator only (iOS 27.2), in a debug build
> against a hub of its own and the server of the test version with the example project: pairing, a wrong code refused, the projects, a task, answering a question, the hub going away and coming back,
> both languages, the light and the dark look, larger type, on its side; the chat with the manager (a stand-in, no AI): changing, taking back, stopping, a message that failed sent again, two images from the
> library; the key that asks for the person with the simulator's Face ID: made, approved, a permission given, refused with another face, a message sent with it. **Not on a real iPhone**, so neither the
> Secure Enclave nor a real face, nor a photo from the camera.

What it does now:

- **Pairing.** Makes the key the phone signs with (Secure Enclave on iOS, Android Keystore on Android; never
  exportable) and [the one that opens what is closed for it](#the-phones-keys-on-android-12), registers on the hub and shows a code made from that key; you type it on your computer
  (Settings → Cloud → Approve a device). You type the computer's code on the phone too: so the phone
  knows your computer, and shows only what it, or a computer it approved, wrote. The hub's address is yours to type: the app
  has none of its own. Later the phone keeps it, also when a new version is installed over the old one.
- **The eye** in the middle: whether something waits for you, and the ring of all tasks. When nothing waits it is large. Else it makes
  room for the first question, whose options (the recommended one filled) are on the screen before you scroll, in large type too: first
  the eye gets smaller, then the question's longer texts are cut, never the options (`FirstLook`, `FirstCard`). The card leads to its task,
  with all of the text. The first is the oldest that can be answered on this phone; an answered one keeps its place until the computer took it.
  The others are a line each, the first four of them, and below them stands how far each project is.
  A question that gives a chat a right (`strong`, an approval, a sign-in) is never cut, so a long one has to be scrolled before it is
  answered. It has buttons only with the fingerprint key; without it the card says how to set one up, or that the computer answers it.
  The number on the eye in the bar says how much waits, on every screen.
- **Waiting for you** (`WaitingScreen.kt`; a touch on one of those lines): everything that waits, whole, of all projects or of one. A card
  moved to the left asks until when it shall be put off. The manager's note is left out when every sentence of it stands in the
  question already (`Waiting.noteRepeats`); one word more, and it is shown.
- **The bar at the bottom** has five places: projects, the vault, the eye, the manager, the settings (look, language, hub,
  computers and their codes). Each is one touch away from everywhere. Back from a place of the bar is the eye; back from a page that
  was opened from another page is that page. A phone that cannot have a vault has the other four.
- **Stop**, at the top right of the eye's screen, asks first and says what it does: the chats stop, and automatic starting is off until you turn
  it on at the computer. It goes to every project whose computer can be reached; one that did not stop is named.
- **No connection.** The eye closes when the hub cannot be reached, when the computer is off (no computer
  holds the lease `lead`), or when the hub does not take the phone any more. The app then shows when the
  computer was last seen and the last board, also after a restart; it says that what you write now is not
  sent, and sends nothing. It tries again by itself (after 1 second, then up to 30), when it is opened, and as soon as
  the phone has another network (Wi-Fi, mobile data); what a computer answered meanwhile is asked for then.
  The last board is kept as it came from the hub, closed for this phone's key, and is not in backups.
- **A clock that is wrong** by more than a minute: every screen says so and what to do, until it is right. The hub refuses what is
  signed with it. The phone compares its clock with the hub's first word on the stream and the `Date` of each answer (`Hub.kt`).
- **A board that could not be read** (the hub was busy, the connection broke for a moment) is asked for again by itself,
  after 1 second, then up to 30, as long as the phone is connected (`shared/…/Unread.kt`).
- **Removing the phone** (Settings): the phone signs its own `device.revoke`, so the hub and the computers stop
  taking its key; then it deletes its keys, the devices it believes, the hub's address and the last board,
  and starts again with a new code. When the hub cannot be told nothing is removed, unless you choose to delete
  on the phone only; the computer then still lists it. A phone that was removed on the computer does the same.
- **The fingerprint key** (Settings, Android): a second key for giving a chat a right, for changing its access, for approving and removing
  devices, for removing a project from the hub that no computer shares any more (on the project's page), and for a message to the manager when you choose so. It asks for a fingerprint each time; the dialog says what
  is confirmed. It is approved on the computer with a code of its own and the box "asks for Face ID or a fingerprint". A phone
  without a safe enough sensor says what
  cannot be done there. The dialog names the project, the chat, the sort of right and the answer, or the device and what
  it may do. What it has no room for is read on a page of the app first (`Reader.kt`), and so is every text with letters whose
  width the app does not know (it knows those of western Europe and Turkey, Greek, Russian, Chinese, Japanese and Korean). A device's name and kind come from the
  phone's own list; one that is not in it is an "unknown device" with only its code. A device's name came from the hub once: at most 15 letters and digits
  of it are shown.
  Before a device is removed, the settings and the dialog name the devices that go with it, because they were approved through it. This phone can be one of
  them: when it removes the computer that approved it, it has to be paired again. Why it is made so: [the phone's two keys](../docs/cloud/security.md#the-phones-two-keys).
- **Projects**: a project's page, with the others as pills above it (`Pills.kt`), each with how much of it waits for you. The one you looked at last is
  shown; one that is gone does not leave its place to another. Below stand its eye, whose ring is a bar of how far the project is, the percentage, the tasks
  done of all (`85%`, `128 / 150 tasks done`) and a bar with every sort of task. The numbers are the desktop app's (`Progress` in `shared/…/Ring.kt`,
  rounded the same way). A project without a task says so.
- **Its filters**: *For you* (with what a chat prepared), *Running*, *Next* and *Done*, and *Blocked* when something is, each with its number. Without one you see
  what waits for you, what is blocked, what runs, and the next two tasks with a button for the others. A filter shows only its own tasks, long lists in steps of twenty;
  touch it again, or the button below the list, for all of them. *Project info*, what each chat may do and *Stop all runs* are behind the three dots, with
  who wrote the board and when. That stands on the page itself, in amber, when that computer cannot be reached or the board is older than a day. A computer
  writes only when something changed.
- **A task**: how it stands, its question, the manager's note, what its chat wrote last (two lines below a question, whole when touched), and the tasks it waits for or that wait for
  it. The answers stay at the foot of the page, in sight however long the text above them is and in large type too, with *Write to the chat* and *Look at it later*
  beside them. When they are so high that less than a quarter of the page would be left, the foot scrolls by itself (`WithFoot`). Where nothing can be picked, the one
  thing that helps stands there: start it, or open its window for a sign-in. Everything that the computer names for the task (`can`) is behind the three dots: start it, write to the chat, look at it
  later, leave to the manager, open its window, stop the chat; and so are the project's info and what each chat may do. An answer that gives a right shows all of what it allows once more before the fingerprint.
  What is half written stays until the computer took it. When no answer comes the app says that it is
  not known whether it was done, also when sending failed on the way: it may have arrived. What the app says about a request names it, and
  up to three such notices stand one below the other: "done" for one does not cover that nothing is known of another. An answer that comes
  later also says when the request was made, and is shown as long as you have asked for nothing else or its "not known" still
  stands; six minutes after the request none is taken any more.
- **With you, and what a chat waits for**: when you work on a task with its chat yourself, its card says *With you*, and its page since when and how long the manager leaves
  it alone. When the chat waits for something it started (CI, a deploy), the card and the page say what for, and until when at the latest if the computer knows. Once that time
  has passed nothing is said of it any more, also while the app is open. A computer that writes neither changes nothing on the screens.
- **What each chat may do**, from the project's or a task's menu (the three dots): read only, edit files or full access, as the computer's board says. *Change* is there only
  when the computer's `policy.json` names `access.set` ([how](../docs/cloud/protocol.md#a-chats-access)) and this phone has its fingerprint key; a chat run by hand or
  with a command of its own has no such setting. What the chat does now goes on with the old access.
- **What a chat prepared for you** (opening a project, its code folder, cowork, automatic dispatch, taking it off the list) stands under the eye and on the project's page: who asks, what happens on which
  computer, and what changes in the plan. *Approve* and *Reject* both ask for your fingerprint, and the page before it says the same once more. Without the fingerprint key, or when not all of it can be shown,
  the card says where to decide. With notifications on, you are told of a new one while the app is closed ([below](#notifications)). ([How](../docs/cloud/protocol.md#what-a-chat-prepared))
- **Project info**, from the same menu: technologies and versions, main folders, workflows with the last results on GitHub, and the test, build and check
  commands, to read only. The date and the computer that collected it stand first. *Update* has the computer that manages the project
  collect it again; no fingerprint is needed. If that does not work the app says why, and the old information stays with its date. No button, and why, when there is
  no connection, the computer is off, or its board does not name the command: its app is older or its `policy.json` leaves it out
  ([how](../docs/cloud/protocol.md#info)).
- **Old and new versions**: the app reads the board entry by entry (`shared/…/Board.kt`), leaves out what it
  does not know and shows the rest; a board from a later version asks you to update the app.
- **The manager**: its conversation, as in the eye on the desktop and by the same rules (`shared/…/Talks.kt`).
  A message that waits can be changed or taken back; changing the one it is reading makes its look start over;
  *Stop* ends the look; an answered one is changed and goes as a new one; a stopped or failed one is sent again. What
  the app wrote for you (a button) cannot be changed. A look that takes long can be stopped for an answer.
  Its answers are Markdown and shown so (`shared/…/Marks.kt` takes them apart like the desktop's `Markdown.tsx`,
  `composeApp/…/Marked.kt` draws them): headings, bold, italic, lists, quotes, code, tables and links to the web. A wide
  table or command moves sideways in its own place. Your own messages stay as you wrote them, and copying gives the answer with its marks.
  A task's page and its card show a chat's words the same way, but not a question that asks for a right: the command to allow may stand in it, so it is shown letter for letter.
  A long touch of a message opens what can be done with it (`ChatTalk.kt`): edit, copy, take back, send again; of an answer, copy. What is only possible for now, such
  as *Take back*, also stands below the message. A screen reader opens the same like a button, and has each of them among its own actions.
  *With my fingerprint*, the switch in the field, signs what you send, a change too, with the fingerprint key. It then counts like
  a message written at the computer; without it the manager leaves rights, approvals, settings and chats to you. The dialog shows the message and
  how many images go with it. Not confirmed, nothing is sent and what you wrote stays. Without that key it says how to get one.
  The projects are pills at the top, each with how much of it waits for you: the chosen one's manager is written to. The empty field names it too, and where the
  keyboard leaves no room for the pills it stands above the field. Something half written, or an image, stays with the project it was meant for; a pen on its pill says so.
  What of the project waits for you is a card below the conversation, and its button leads to the first of it.
- **The settings** are short lines that say how it stands, each with a page of its own (`SettingsScreen.kt`): notifications, look, language; computers, hub, trusted
  devices, fingerprint key; this phone's code and keys, and removing it. What has to be looked after says so in its line already: notifications that the phone does not
  show, a key that waits to be approved, a key that is not in secure hardware. A phone that the hub does not take any more finds its removal at the top.
- **Images** in the conversation: up to 6 in a message, from the system's photo picker or the camera app; neither needs
  a permission. The phone makes them anew from their pixels, upright and at most 2000 long (`Photos.android.kt`), and
  takes out whatever else is in the file, such as where it was taken, before it is sent (`shared/…/Pictures.kt`): an
  image that cannot be cleaned is not sent. Tapped, an image is shown large. They are kept in memory only: the file the camera writes
  is deleted as soon as the camera closes, with a photo or without, and one that was left when the system ended the app goes with the next start.
- **What is written stays** until the computer took it (`Drafts.kt`), one draft for each project, also when a message is
  changed in between. When the system ends the app in the background the words come back, the images do not. The
  field says how far a message is; when the computer does not answer it says that it is not known whether it arrived.
- Everything is a command signed by the phone, closed for that computer and checked by it (docs/cloud/protocol.md).
- Live updates over the hub's stream while the app is open, and on Android, when you turn notifications on, while it is
  closed: see *Notifications*.

Not yet, on the iPhone: notifications. [What is different there](#on-an-iphone).

## Layout

| folder | what |
|--------|------|
| `shared/` | protocol (base64url, SHA-256, DER → r‖s, envelopes, device id), the hub client (Ktor, server-sent events), the app's state. Platform parts: Android Keystore signer, what the iPhone keeps and its fingerprint or face key, HTTP engines |
| `shared/src/commonTest`, `jvmTest` | tests against the values in `protocol/vectors/` (envelopes, sealed content, the board and its commands): `./gradlew :shared:jvmTest`. What is about time is written with `timed` (`AppModelTest`), so that a busy computer changes nothing |
| `composeApp/src/androidHostTest` | tests of what needs Android, on the computer with Robolectric (the notifications, the camera's file, the page that gives no screenshot): `./gradlew :composeApp:testAndroidHostTest`. The first run loads Android's own code, about 300 MB |
| `composeApp/` | the screens (Compose Multiplatform), iOS `MainViewController` |
| `androidApp/` | the installable Android app: `MainActivity` and the manifest. A module of its own because the Android Gradle plugin 9 no longer builds an app out of a multiplatform module |
| `iosApp/` | the iPhone app: the Xcode project, the Swift entry, and the keys in the Secure Enclave (CryptoKit), the vault's two among them. The rest of the iPhone's own part is Kotlin: `iosMain` in `shared` and `composeApp` |
| `shared/src/iosTest` | tests of the iPhone's own part, on a simulator: `./gradlew -Paitrack.ios=true :shared:iosSimulatorArm64Test`, which runs the shared tests that need no file of the computer there too |

![Pairing: the two codes, waiting for the approval, a wrong code, the eye opens](docs/app-pairing.png)

![The eye with what waits, the projects, a project, a task, and choosing whose manager to write to](docs/app-screens.png)

![No connection: the hub, the computer, the manager's screen, large type](docs/app-no-connection.png)

## Texts

Every text is in `composeResources/values/strings.xml` (English) and `values-tr/strings.xml` (Turkish), and
the app opens in the phone's language. `TextsTest` fails when one is missing in a language, is not used, or
is written in the code. The shared code has no texts: it says what happened (`Notice`), the screens say it.

## Notifications

On Android, off until you say yes to the app's one question (or in the settings). No Firebase, ntfy or other service: the
app keeps its own connection to your hub and shows the notifications itself.

- **What you get.** One notification for each thing that waits for you: a chat's question or another task that needs you, and what a chat
  prepared. One more when somebody opened [the vault](#the-vault) with its recovery page, and one when a chat, or your browser on the Mac, asks for something in it: they name nothing of what is in it or asked, and a tap opens the app. A tap on the others opens the task, or the project's page at the request. Nothing can be answered or approved on the notification itself. Each is told once, also
  when the app or the phone started anew in between (`shared/…/Told.kt`; the phone keeps their ids and nothing of what they say), and not when
  you have the app open. When it is settled, here or elsewhere, its notification goes; only its own board says so, for a request the computer where it waits: one of a project that the hub does
  not name (any more) stays. One that opens a project may move to another project's page; it is not told again for that. After a restart of the phone, or an
  update of the app, those that still wait come back without a sound. In the *quiet hours* all come without a sound.
- **On the lock screen** it says "Something waits for you" and nothing else, whatever the phone's own setting for lock
  screens is: the app rewrites its notifications when the screen goes off, and gives the details back when the phone is
  unlocked (`Bell.kt`). It needs no connection for that; what it has no board for says no details until there is one again.
  One with details is marked so that Android itself keeps it off the lock screen. So when the system has ended the app and nobody is left to
  rewrite it, the lock screen shows nothing of it, or only how many things wait. That is Android's work on a phone that is locked with a PIN, a pattern, a
  password, a finger or a face; one without such a lock shows the details to whoever picks it up.
- **When you take the phone out in the app**, and when you turn notifications off, all of them go. When it was taken out on a
  computer the phone only hears that the hub refuses it, which nobody has signed: the notifications that are there stay and say no
  details any more, also on an unlocked phone. If the hub lets the phone in again they are not told a second time.
- **What keeps it connected** (`Watcher.kt`): a foreground service; Android shows a silent line for it. It has no
  connection of its own, it only keeps the app and its model running. When the connection ends it is tried again after 1
  second, then more and more rarely, up to 5 minutes (30 seconds while the app is open), and at once when the phone has another
  network. While the phone sleeps the app's own waits stand still, so an alarm wakes it about every 5 minutes (Android
  makes that 9 in deep sleep) to look whether the hub has gone silent (`AppModel.tick`). The processor is
  kept awake only for as long as something is read or tried, and for what the hub sends no longer than half an hour at a time;
  that fills again half as fast as time goes by (`WakeBudget.kt`). After that news may wait for the next alarm.
- **What it asks the phone for**: to show notifications (Android 13 and newer ask), and to be left out of battery
  optimization: in deep sleep Android cuts the network of all other apps, also of those with such a service. On Xiaomi phones
  also turn *Autostart* on (the settings have a button for it; the app cannot see whether it is on).
- **After a restart** it connects once the phone was unlocked for the first time: its keys and settings cannot be
  read before.

**The service's type is `specialUse`.** An app for Android 14 or newer has to name one. `dataSync` sounds right, but Android 15
ends it after 6 hours a day and does not let it start when the phone does. `remoteMessaging` is for handing text messages from
one device to another. `specialUse` is for what no other type covers, has no time limit and may start with the phone; its
drawback is a review by Google's store, where this app does not go.

## The phone's keys on Android 12

The key the phone signs with is in the Android Keystore on every phone. The one that opens what was closed for the phone is
there from Android 13 on. Android 12's Keystore loses one of its 15 places at each use of such a key (on phones whose
key hardware is older than KeyMint); when all are lost, every app on the phone that uses the Keystore stands still until
the phone is restarted. This happened on a real phone. So on Android 12 that key is in the app's own folder (never in a
backup), closed with an AES key that stays in the Keystore (`LockedKey.kt`); it is in the app's memory while it is used.
A phone with Android 12 that was paired before has to be paired once more. One that is updated to Android 13 goes on with
the key in its folder, so that it can still open what computers close for it; removed and paired again, it gets one in the
Keystore (`PhoneCrypto.kt`)
([what that risks, and why](../docs/cloud/security.md#android-12-the-encryption-key-is-in-the-app)).

**Whether secure hardware keeps them** stands under *Settings → This phone's code and keys*, for the key it signs with and the one it reads with
(`KeystorePlaces.kt`; Android's own word, `KeyInfo.securityLevel`). A phone without such hardware works all the same; the settings then say what that means.

## The vault

What it is and protects from, and what its first version leaves out: [vault.md](../docs/cloud/vault.md#what-the-phones-first-version-does). **Made-up secrets only**, until an independent person has reviewed it.

- `VaultModel` (what a person does, what goes to the hub), `VaultBook` (which rosters and changes count), `Vault` (the closed format, held to `protocol/vectors/vault.json`), `VaultKit` with `Argon2` (the recovery page), `Totp`, `Passwords`: all in `shared`, the same on both phones.
- The list (`VaultList.kt`): the finger is asked for on the way in (`Arriving`), an item's password is copied with one touch and a finger (`VaultModel.copied`), without being shown; what was used last stands above, the search below, and the rest behind the three dots. [What is kept of that, and how](../docs/cloud/vault.md#on-the-phone).
- Of the phone itself: `VaultKeys` (`KeystoreVaultKeys.kt`; `VaultEnclave.swift`), `VaultFiles` (a folder in no backup), `BigMemory` (Argon2id takes 256 MiB, outside the app's heap on Android).
- What chats ask for: `VaultAsk` (the question, the rules and what cannot be approved; the same as the service's `card.rs`), `VaultChats` in `composeApp` (the request, the service, the rules before and after). [What it does and what was tried](../docs/cloud/vault.md#on-the-phone-that-approves).
- What the browser on the Mac asks for: `VaultBrowser` in `shared` (a form, an offered password) and in `composeApp` (their cards). [What it does and what was tried](../docs/cloud/vault.md#filling-in-the-macs-browser).
- Filling in: `VaultFill` (which item belongs to a place, which fields of a form are meant) in `shared`; `Forms.kt` (what Android tells of another app's form), `AppsHere.kt` (which app it is, and the browsers that are believed) and `FillScreen` in `composeApp`; the service `VaultFiller.kt` in `androidApp`. [The rules](../docs/cloud/vault.md#filling-in-on-the-phone). On the iPhone it does not exist: it takes a paid Apple account.
  To try it in Chrome, turn on *Settings → Autofill and passwords → Autofill settings → Autofill using another service*; it has to be Chrome 145 or newer, and a page with a certificate that the phone trusts.
- Another password manager's file: `VaultCsv` in `shared`, `VaultTake` in `composeApp`.
- `shared/src/vaultTest` has a stand-in for the hub and one for the vault's service, which `jvmTest` of `shared` and the screen tests of `composeApp` share. With `AITRACK_SHOTS=<folder>` those tests write pictures of the screens, as the emulator's are black.
- The kit's six words come from the large word list of the Electronic Frontier Foundation, *EFF's New Wordlists for Random Passphrases* (Joseph Bonneau, July 2016), <https://www.eff.org/deeplinks/2016/07/new-wordlists-random-passphrases>, licensed under [CC BY 3.0 US](https://creativecommons.org/licenses/by/3.0/us/), unchanged but for the layout.

## Looks and the eye

`composeApp/…/Look.kt` has the looks (green, Ra, Ra on a light ground, liquid glass): colors, corners and font, in one place.
`LookTheme(look) { … }` gives them to what is inside, Material's parts included; a screen takes its colors from
`Look.current.colors` and never writes one itself. What the person chose is a `LookChoice`: *As the phone is* (Ra,
light or dark with the system), *Light*, *Dark*, *Green* or *Liquid glass*; `ChosenLook(settings) { … }` turns it into
a look, for every window of the app. A new phone starts with *As the phone is*. One that was in use before that choice
came keeps the dark Ra (`Settings.startLook`). The eye of Ra has the same colors on both grounds; only its ring differs.
`LookTest` measures that every text color has at least 4.5 to 1 on every ground, in every look.
JetBrains Mono 2.304 and Inter 4.1 (SIL Open Font License, in `composeResources/files/licenses`, which goes
into the app) and the texts (English and Turkish) are in `composeApp/src/commonMain/composeResources`.

`Eye(ring, mood, size)` (`Eye.kt`) is drawn from the design's own paths, for 40 to 320 dp. The ring has one
part per task (`shared/…/Ring.kt`: `ringOf` turns a board into parts, `ringArcs` into angles). It holds still
when the phone's animations are off, and tells a screen reader what it shows ("2 tasks wait for you").

![The four states in the green look, in Ra and in liquid glass](docs/eye-moods.png)

To see it with example data (debug builds only): `--es look holo|ra|ralight|liquid`, `--es page moods|sizes|rings`.

```sh
adb shell am start -S -n com.aitrackingsystem.app/.EyeGalleryActivity --es look ra --es page moods
```

## The screens with example data

A debug build has the whole app on the contract's example board (`protocol/vectors/phone.json`), without a hub.
Nothing is sent: a command only looks as if a computer did it. `--es board board|older|newer` (a computer of today,
from before, from after), `--es away hub|computer`, `--es clock ahead|behind`, `--es look phone|light|dark|holo|liquid`, `--es language tr|en`,
`--es alerts all|missing` (the notifications' part, with the phone's permissions in place or not),
`--es vault phone` (the vault of the app itself in the bar; without it there is none),
`--es keys hardware|software|unknown|phone` (where the keys are; two with a comma: the one that signs, the one that opens; `phone`: where the app's own are),
`--es projects many` (four more projects: a large one, one without a task, one that is done, one whose board has not come),
`--es access off` (the computer takes no change of a chat's access), `--es requests on|newer` (what chats prepared: one of each sort, or one of a later app),
`--es yours on|over` (tasks that are with you and a chat that waits for what it started; `over`: that wait's time has passed),
`--es info doc|empty|newer|broken|none` (what came of the project info) and `--es refresh InfoSlow` (why *Update* fails, a name of `Say`; without it, it works),
`--es strong none|notsetup|off|waiting|on|doubt|gone` (the fingerprint key; `on` opens the system's real dialog, with a key of the
example's own) and `--es long yes` (words that the dialog has no room for).

```sh
adb shell am start -S -n com.aitrackingsystem.app/.ExampleActivity --es language tr --es board board
```

With `--es yours on`, the card and the page of a task that is with you and whose chat waits for a build:

![A task's card with "With you" and what its chat waits for, and the same in sentences on the task's page](docs/app-with-you.png)

The chat with the manager in it:

![The chat with the manager in the green look, adding an image in Ra, and the chat in liquid glass](docs/app-chat.png)

## On your own phone

There is no store: you build the app, sign it with a key of your own and put it on the phone by cable. Android 12 or newer, a USB
cable that carries data (some only charge), and a hub with https (docs/cloud/deploy.md).

**Only the release build belongs on a phone that you use.** A debug build lets every program on a computer that the phone allows for USB
debugging into the app itself: its memory, its files, what it can sign. The release build does not, and has no trial screens. But USB debugging can also install
apps, read the screen and press buttons, whichever app is there. So **turning it off again is part of the installation**, not a matter of taste.

1. **Make your key, once.** It signs the app; Android takes an update only when it is signed with the same key.

   ```sh
   umask 077
   mkdir -p "$HOME/aitrack-phone-key"
   "$JAVA_HOME/bin/keytool" -genkeypair -storetype PKCS12 -keystore "$HOME/aitrack-phone-key/phone.p12" \
     -alias phone -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=AI Tracking System"
   ```

   It asks for a new password: a long one from your password manager, used for nothing else. The name in `-dname` can be read in
   the app, so leave yours out. (`JAVA_HOME`: see [Building](#building).)

   **Keep it** outside the repository, which is public (git ignores such files here, and `release.sh` refuses a key that lies inside).
   Put a copy of the file and the password in your password manager or on an encrypted disk. Send it to nobody, also not to an AI chat:
   whoever has both can make an app that your phone takes for an update of this one. **When it is lost** nothing is locked: make a
   new one and follow [Changing the key](#changing-the-key).
2. **Build and sign.** Clone the repository if you have not yet; this and the next steps are run in its folder `mobile/`:

   ```sh
   git clone https://github.com/mitradeniz/ai-tracking-system.git
   cd ai-tracking-system/mobile
   ./release.sh "$HOME/aitrack-phone-key/phone.p12"
   ```

   It builds the release, looks into the finished app (it must not be debuggable and have no trial screens in it) and only then asks for
   your password. The password goes to Android's signing tool and nowhere else: not into a file, a command or Gradle. At the end
   it says where the app is.
3. **On the phone:** Settings → About phone → tap *Build number* seven times (on Xiaomi: *OS version*). Then in
   *Developer options* turn on **USB debugging** (on Xiaomi also **Install via USB**).
4. **Plug it into the computer.** On the phone choose *File transfer* if it asks, and allow this computer when it
   asks about USB debugging; leave *Always allow from this computer* unticked. `adb devices` then names the phone followed by `device`; `unauthorized` means that the
   question on the phone is not answered yet, and an empty list that the cable or the step before is missing.
5. **Install** (from `mobile/`; `adb` is in the Android SDK's `platform-tools`):

   ```sh
   adb -s <the phone's name> install -r androidApp/build/outputs/apk/release/androidApp-release.apk
   ```

   `INSTALL_FAILED_UPDATE_INCOMPATIBLE` means that the app on the phone has another signature, for example a debug build from before:
   [Changing the key](#changing-the-key).
6. **Turn USB debugging off, before you pair.** In *Developer options*: *Revoke USB debugging authorizations*, then turn **USB debugging** off, and *Wireless debugging* and
   *Install via USB* too if they are on. To be sure: with the cable still in, `adb devices` does not name the phone any more. Do not go on while it does.
7. **Pair.** Open *AI Tracking System* on the phone and type your own
   hub's address under *Hub address*. Type the computer's code (on the computer: Settings → Cloud) and press *Connect*. Then type the phone's code on the computer,
   under *Approve a device*, leave *That device is a computer* unticked and press *Approve*. Type each code from the screen of the device it belongs to. The eye opens. Once the
   computer shows *Revoke* next to the phone, it is approved: do not press it. When the phone says that the hub has
   too many requests, wait: it goes on by itself (the phone and the computer at home share the hub's limit).

Steps 1, 2 and 5, installing over another key and opening the app were tried on 23 December 2026 on a Mac and an Android 15 emulator, with
throwaway keys. `release.sh` was not tried on Linux.

**An update** is steps 2 to 6 again, with the same key: the phone stays paired and the last board stays. The version stands in
`androidApp/build.gradle.kts`: with each release of the project `versionName` becomes its version, and `versionCode` grows with it.

### Changing the key

From a debug build to your own key, or from a lost key to a new one: Android does not put one over the other. The old app has to go, and its
keys, its pairing and its settings go with it. The phone is then a new device for your computers.

1. **Take the phone out while the old app is still there:** in the app, Settings → *Remove this phone*. If that is not possible any more, press
   *Revoke* next to the phone on the computer (Settings → Cloud).
   A [vault](#the-vault) on it goes too: have its recovery page and the words first, and finish a recovery that the app calls unfinished.
2. Uninstall the app, on the phone or with `adb -s <the phone's name> uninstall com.aitrackingsystem.app`.
3. Install the new one and turn USB debugging off (steps 2 to 6 above).
4. **Pair again** (step 7): the phone shows a new code. Then set up the fingerprint key and the notifications again, with what they ask the phone for.
5. On the computer the old entry of the phone must not be active any more (Settings → Cloud).

## Building

What is needed: JDK 17 or newer (Android Studio's own does: `JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"`)
and the Android SDK with platform 37.1, found through `ANDROID_HOME` or `sdk.dir` in `mobile/local.properties`
(not committed). [Android Studio](https://developer.android.com/studio) installs both; on a Mac the SDK is then in `~/Library/Android/sdk`. `adb` is in its `platform-tools`. Gradle comes with the wrapper.

```sh
cd mobile
./gradlew :shared:jvmTest :composeApp:testAndroidHostTest :composeApp:assembleDebug
```

This is the debug build, for developing: it can be debugged, has the trial screens and talks to a hub without https on this computer. The one for a phone
that you use is the release build: [On your own phone](#on-your-own-phone). The debug build is then in `androidApp/build/outputs/apk/debug/androidApp-debug.apk`
(`:composeApp:assembleDebug` builds `:androidApp:assembleDebug`). On a running emulator (Android 12 or newer), or on a phone kept for trying things:

```sh
adb install -r androidApp/build/outputs/apk/debug/androidApp-debug.apk
adb shell am start -n com.aitrackingsystem.app/.MainActivity
```

`./gradlew :androidApp:assembleRelease` alone gives an app without a signature, which no phone takes; `release.sh` signs it. The build
knows no key and no password, on purpose.

**Trying it with a hub on this computer.** A debug build may talk to `localhost` (and to `10.0.2.2`, this computer seen
from an emulator) without https; a release build may not. `adb reverse` carries the phone's `localhost` to this computer,
for a phone on the cable as for an emulator. The computer's side is the test version, never the installed app
([test version](../docs/test-version.md)). In the repository's folder, each in a terminal of its own:

```sh
(cd hub && go run . -data /tmp/aitrack-hub)   # the setup code: /tmp/aitrack-hub/setup-code
npm run desktop:test
adb reverse tcp:8080 tcp:8080
```

The hub's address is `http://localhost:8080` on both: in the test version under Settings → Cloud with the setup code, on
the phone under *Hub address*.

In Android Studio: open `mobile/` and run the `androidApp` configuration.

**Versions** (`gradle/libs.versions.toml`, `gradle/wrapper/gradle-wrapper.properties`) go together: the
Kotlin plugin names the newest Gradle and Android plugin it works with
([table](https://kotlinlang.org/docs/gradle-configure-project.html)), so do not take a newer one that
Android Studio offers without looking there.

### Updating a library

Gradle takes a library only when its SHA-256 is the one in `gradle/verification-metadata.xml`, so that nobody can exchange it on the way or
at its source later. Another version is refused until its checksums are there too:

1. Change the version in `gradle/libs.versions.toml` (which ones go together: above) and build. It stops with *Dependency verification failed*
   and names the files. When you changed **no** version, do not go on: a file is not what it was.
2. Let Gradle add the checksums of what it loads now:

   ```sh
   ./gradlew --write-verification-metadata sha256 :shared:jvmTest :composeApp:testAndroidHostTest :androidApp:assembleDebug :androidApp:assembleRelease
   ```

3. Look at `git diff gradle/verification-metadata.xml`. Only libraries that belong to the update may be new, and no line that was there may have
   changed. Gradle believes what it loaded at that moment: for a library that matters, compare with the checksum its maker publishes.
   Commit the file with the version. Entries of old versions do no harm; Gradle never removes them.

The file has what the Android app, its tests and the release build load. The Android build's own tool `aapt2` is another file on each system; those
for macOS, Linux and Windows are in it for the version used now. After an update of the Android plugin on one system, the first build on
another asks for step 2 there. The iPhone app's libraries are in it too; after an update add them with
`./gradlew -Paitrack.ios=true --write-verification-metadata sha256 :composeApp:linkDebugFrameworkIosSimulatorArm64 :composeApp:iosArm64ResolveResourcesFromDependencies :shared:linkDebugTestIosSimulatorArm64`. Not in it: what does not come through Gradle's libraries, which are the
Android SDK and the copy of Android that Robolectric loads for the tests. Android Studio's sources and descriptions are let through unchecked, as they never go into the app.
Gradle itself is checked by `distributionSha256Sum` in `gradle/wrapper/gradle-wrapper.properties`.

### The iPhone app

It needs a Mac with Apple silicon, Xcode and its iOS simulator. The first build loads Kotlin's compiler for Apple's systems (over 1 GB) and takes several minutes.

- In Xcode: open `mobile/iosApp/iosApp.xcodeproj`, choose a simulator, and run. Xcode has Gradle build the Kotlin part; without a `JAVA_HOME` it takes Android Studio's Java.
- In a terminal:

  ```sh
  cd mobile/iosApp
  xcodebuild -project iosApp.xcodeproj -scheme iosApp -destination "generic/platform=iOS Simulator" build
  ```

- On your own iPhone: choose your team under *Signing & Capabilities* in Xcode, and run it there. A free Apple ID does (the app expires after 7 days); TestFlight, the App
  Store and push notifications need the Apple Developer Program. The project names no team: do not commit yours.

The iOS targets are behind a Gradle property (`-Paitrack.ios=true`), so that who builds only the Android app needs neither Xcode nor that compiler.
The Debug build may reach a hub on the same Mac without https (`Info-Debug.plist`); the Release build may not.

### On an iPhone

- **The key that asks for the person** is in the Secure Enclave and asks for Face ID or Touch ID at each signature; the passcode does not do, and a face or finger added
  later ends it ([security](../docs/cloud/security.md#the-phones-two-keys)). iOS has room for a line or two in its own dialog, so what comes from elsewhere (a command, a message) is always read on a page of the app first.
- **No app can forbid a screenshot there.** The picture iOS keeps for the list of recent apps shows nothing of this app, whatever page it was on; opened straight from the app, the list shows the app
  itself for that moment, but never the open vault. On Android the page before a signature cannot be photographed at all.
- **In a simulator the keys protect nothing**: it has no Secure Enclave of its own, and it makes no key that asks for a face. The app asks for the simulated face itself there, so that the screens can be tried.
- **The texts name what the iPhone has**: *Face ID* or *Touch ID* where the Android app says *fingerprint*. Such a text has a second one in `strings.xml`, with `_apple` at the end of its name and
  `%9$s` where the name goes; `Words.kt` picks it for every screen, and `TextsTest` fails when one is missing. About another device the app says *a face or a finger*, as it does not know which.
- There are no notifications: the app has no connection while it is closed, and push needs a paid Apple account. So neither when somebody uses the vault's recovery page, **nor when a chat or the browser on the Mac asks for something in the vault**: both are there when the app is opened.
