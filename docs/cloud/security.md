# Cloud security

The cloud version lets a phone and other computers make a computer run AI chats with full access.
The design keeps the hub, the one part on the internet, from being able to do that by itself.

## What protects what

| threat | what stops it |
|--------|---------------|
| The hub is taken over | It cannot make a computer run anything: commands are signed by the sending device and checked by the computer against keys **it** trusts. It cannot add a key to that list either: a new key is trusted only when the person types, on that computer, the code the new device shows (made from the device's own key, 80 bits, so the hub cannot offer another key for it), or by an approval signed by another computer or a strong key that the computer already trusts. It cannot read tasks, conversations or commands, nor show the phone a false board: content is encrypted for the devices the person approved and signed by the computer that wrote it (the phone takes none from another phone). What it can do: delay or drop messages (a revocation too), hold back news (the phone shows when the board was written), see who, when and how much, tell two computers that each of them manages a project, and give a wrong time: the computer then warns of its own clock on the screen, and no check goes by the hub's time. |
| A session token is stolen | It gives the hub's own view: closed content, sizes and times (until it expires, 12 hours, or the device is revoked; an open stream ends with it). It does not allow reading content or sending a command: the hub checks that a command is signed by the session's own device, and the computer checks it again. Nor does it allow deleting a project: that is signed each time, by a computer or a strong key. Nor putting something in the place of a document: the hub checks the signature of documents and events too, and takes no revision again that it still has. Readers leave out one that is older than what they saw. |
| A phone or laptop is lost | Revoke it from a computer (or from a phone with a strong key): the hub ends its sessions, its streams and what it has begun, hands on none of the commands it had sent, and takes nothing from it any more; with it go the devices it let in, and those they let in. Only the device you revoke it from stays, whoever let that in. Computers drop its key and every key it approved, at once or when they are next on. Whoever has a lost computer's key *and* the hub can make a device that was off drop the others too, never let one in: type the codes again there. What is published from then on is encrypted with a new key that it does not get, whatever the hub says about who had the old one ([how](#who-has-a-content-key)); what it could read before, it may have kept. The keys a phone signs with live in the Secure Enclave / Android Keystore and are not exportable. So does the key that opens what is closed for it, but not on Android 12: there it is in the app's own folder, closed with a key from the Keystore ([why, and what that risks](#android-12-the-encryption-key-is-in-the-app)). |
| A captured envelope is sent again | Each has a unique id and expires within 5 minutes; verifiers remember ids until they expire. A computer writes a command's id down before it runs it, so a restart does not make it run again. No approval, old or new, brings back a device that was taken out; only the person does. |
| The hub makes a computer say "refused" for a command that it then lets run, or tells one reader something else than another | A computer signs an answer only for a command whose signature it checked and whose id it has used up, so what it says stays true. A signed payload is taken only when it can be read in one way: the hub, the computers and the phone refuse the same ones ([protocol](protocol.md#envelope)). |
| A device signs something broken, to stop the computers that trust it | Each record of the hub's list is checked by itself; a broken one is passed over. An encryption key counts only when it is a point on the curve, so no device can keep the content of the others from being closed. |
| The clocks of two devices differ | A revocation is stronger than an approval, whatever the times in them, and counts at once ([protocol](protocol.md#trust)). |
| Somebody has the unlocked phone, or its key | They can do what the phone can: read, answer, write, stop. They cannot let a device of their own in, nor take the person's computers out: approving and revoking others takes a computer or a *strong* key. The hub refuses it and writes the try into its audit log; each computer, and each phone for its own list, checks it again, so a hub that was taken over changes nothing about it. The phone can take itself out. |
| A phone passes for a computer | A device says itself what it is, and the hub could change that. So the person confirms "it is a computer" when they type its code (a box that is never ticked by itself); without that it is not let in. If the hub calls a computer a phone, it is not let in as a computer either. |
| A high-risk command (changing a chat's access) | Only from a *strong* key: one that asks for Face ID or a fingerprint every time it signs. A key that is not strong cannot approve one that is. And only on a computer whose `policy.json` names it: [why](#changing-a-chats-access-from-the-phone). |
| The person's word on what a chat prepared | Only from a *strong* key too, and only for exactly what was shown: [how](#deciding-from-the-phone-what-a-chat-prepared). Every computer takes it, unless its `policy.json` leaves it out |
| An answer from the phone reaches another question than the person read (the hub holds it back, or a chat changes its question meanwhile) | An answer names its question by an id made from what was asked, with which options and when. The computer compares it with what waits now and does nothing when it is gone; of two answers that come at once, the second finds the question closed. |
| An answer gives a chat more than it has ("yes" to a command it may not run, the full access warning) | Marked `strong` by the computer: only from a *strong* key, like raising a chat's access, and offered only with exactly what it allows. Whether a key is strong is what this computer noted when it was approved, not what the command says. Words from the phone or from a chat never pick an option in a Terminal window: a text with the app's own mark for that is refused, in `task.answer` and in `task.reply`. While a chat asks for a right, it takes words too only from a *strong* key, whichever of its tasks or questions they are about, also when the manager may give that right by itself. |
| What somebody writes to a chat with the phone's everyday key, or notes when putting a task off, is taken by the manager for the person's full word | The computer keeps with the task which key the words came with, and says so where the manager reads them. In a look nobody asked for, the app then gives no right and approves nothing on that task, whatever the manager answers ([how](#the-phones-two-keys)). |
| Two projects on the computer have one id on the hub (a copied plan) | Neither goes to the hub and no command for that id is done, until the person gives one another id: Settings → Cloud names them. |
| A text from the phone or the manager is taken for a command by the chat's CLI (some signs at its start are commands there, `@name` attaches a file) | The computer passes it on as words: with "Message: " in front when it starts with anything but words, without control characters, and with `@name` quoted, so that the chat opens a file only with its own rights. A text that starts with `-` is no option of the CLI. In a Terminal window and in the background. |
| A chat writes a harmless question whose option does something else (presses *Yes* in its own Terminal window, asks for more than it says, hides a part with invisible characters) | A window's options are offered only when the app reads that very question, option by option, in the window. The right that is asked for stands on a line of its own; when a part of it is cut, hidden (characters nobody sees, a long gap) or taken out, no option is offered. Changing what an option tells the chat gives the question another id. |
| A text somebody left in the input line of a chat's Terminal window (a single `!` is enough) makes a command of the next message, or is sent with it | The computer looks at that line first, puts the text aside, and presses Enter only when the line shows the message alone; else the message is not sent, with the reason (`inputline.ts`, `windows.ts`). Somebody typing there in the very instant between that look and Enter is not caught. |
| Somebody wants to change what a computer's board says: that a task is done, say | A computer takes events only of the computers the person trusts, checked by their signature and their place; not the hub's, a phone's, or one's that was taken out or never confirmed as a computer. Only named fields are taken, and no text. While a task is with one computer, another one's events do not move it, except that the person reopened or approved it in the app there. An event sent again counts once, one left out is noticed and said. What stays: a computer you trust can say of a task nobody has begun that it is done, or that the person reopened or approved one, and the hub can hold back the newest events. |
| Somebody wants to change or read the plan that the computers share: its tasks are what chats are told to do | Only a revision signed by a computer the person trusts counts, for that project and that place; a phone's is refused by the hub and by each computer. It is closed with a key that phones do not get. Each says, signed, which revisions are in it, so a hub that puts an older one back, leaves one out or shows two computers different ones undoes no change: what one computer has comes back ([how](protocol.md#the-plan)). The folders of a computer are not in it and are not changed by it. What stays: a computer you trust can change every task and prompt, and so what the chats on your other computers are told; and the hub can hold back the newest revision. A computer that [opens a project from the hub](protocol.md#opening-a-project-that-is-not-here) goes by the same rule. It has nothing to compare with yet, so there the hub could show an older plan of that computer until it shows the newer one. |
| Somebody wants to read what a chat on one of the person's computers asks, or to answer it for the person | The question goes to the other computers closed with the key that only computers get, signed by the computer the chat runs on. The hub cannot open it, nor can a phone, a device that was not let in, or a computer that was taken out: there is a new key at once, and its own questions go from the boards. The phone reads it from the board of the computer that manages the project. A computer speaks only for the tasks that are with it. The answer is a signed command to the computer the chat runs on, which looks itself whether that question is open. **What gives a chat a right is shown everywhere and answered only on that computer**: elsewhere it has no options, and that computer refuses one, also from a phone's *strong* key, while another one manages the project ([how](protocol.md#what-the-chats-on-a-computer-ask)). What stays: a computer you trust that is taken over can show another text for an ordinary question than the chat wrote, or hide it, and can answer ordinary questions itself. |
| A manager on one computer gives a chat on another one a right, or answers for the person | The manager answers a chat elsewhere only with `task.decide`, and that computer takes it only for a plain question: nothing that gives a right, is about an account or a sign-in, or is on a task the person keeps. It decides that itself, from the question as its chat wrote it, not from what the command or the other computer says; the text of the manager is not what holds it back. It takes the command only from a computer the person let in, signed by it, while it manages the project; from a phone, a computer that was taken out or a third one it is refused, and so is every other thing the manager might want to do there. The person and the manager cannot both answer: the second one finds the question closed. `policy.json` without `task.decide` keeps all questions for the person ([how](protocol.md#the-managers-answer)). What stays: what a chat writes on one computer is read by the manager on another, which may have full authority over the chats there; it is shown to it as a question and not as an order, like the words of its own chats. An account or a right that is asked for in words nobody expected can pass for a plain question: the answer then is only words, and gives the chat nothing its settings do not. A computer you trust that is taken over could answer such questions before. |
| Somebody wants to start a chat on one of the person's computers in the name of another | `task.take` counts only from a computer the person let in, signed by it, and only while it manages the project; from a phone, a computer that was taken out or a third one it is refused. It names a task and a chat of the plan and nothing else, and it changes no setting. The computer that gets it goes by its own: automatic dispatch on, the chat set up there, its access within the limit that only the person at that computer sets ([how](protocol.md#the-limit-of-a-computer)). What stays: a computer you trust that is taken over can change the plan and then have its tasks begun on your others, with the access those chats have there. The limit is for that: *Edit files* or *Read only* where a chat with full access should start only by your own hand. |
| Somebody wants to draw the management of a project away from a backup | `project.handover` counts only from a computer the person let in, signed by it; from a phone, or a device that is not trusted here, it is refused, and what the hub says of who waits for the lease moves nothing. Only a computer that the person set as a backup lets go, and only after the hub has all that happened there ([how](protocol.md#back-from-a-backup)). What stays: a computer you trust that is taken over can get a project from a backup, as it could by taking the free lease before; and the hub decides who has the lease, so it can hold a project up. |
| Somebody learns from the check before computers work together who is signed in, or where the code is; or uses it to run something | `cowork.check` counts only from a computer the person let in, signed by it. It takes marks of repositories and nothing else, and is answered in fixed words (*same*, *yes*, *no*, *missing*): an answer with anything else in it is not read. `git` and the chats' programs are asked with commands that change nothing, from an empty folder of the app's own, so nothing that a chat left in the project's repository is run with the person's keys. An address with a key in it is not passed where other users of the computer could read it. A look counts for 10 seconds, so asking again does not keep the computer busy ([how](protocol.md#before-they-work-together)). What stays: a computer you trust that is taken over learns those words, and could claim to be ready when it is not; that starts nothing |
| A chat, or a computer that was taken over, uses `app.look` and `app.do` to get at another computer | The hub cannot write or read them, and they count only from a computer the person let in. That one does by its own settings what it does: the project has to be allowed there, the chat has the rights it was given there and no more than the other limits leave, and what the asking computer says of it can only lessen them. Cowork, automatic dispatch, leaving the list and folders the chat may not write in wait for a click at that computer; there is no command for the click, for permissions, access, devices or the main computer. A computer that was taken out gets no answer, and what it asked before can no longer be approved ([how](protocol.md#what-a-chat-asks-of-another-computer)). What stays: a trusted computer that is taken over can name any chat, so in a project the person allowed there it can add and set up chats with the rights of a chat that was set up there (it could give that chat a task before, too), and it learns what `tell look` says: names of projects, chats and devices, folders, and why tasks are stuck |
| The hub wants the same task to run on two computers | It cannot make up an answer or an event, as both are signed. An answer that it holds back keeps the task where it was sent: nobody else gets it. A computer begins only after its own event came back to it in line with the others'. What stays: a hub that lies about who manages the project *and* holds back events can have two computers do the same task. It learns nothing by it, and the board shows both when the events come. |
| A chat writes a password, a key or a folder into its words | They go to the phone closed, so the hub cannot read them; before that, what looks like one is taken out of the board and of what the manager writes (`words.ts`). It is found by how it looks, so not every one is. What goes to your other computers is cleaned in the same way, and again by the one that reads it. Events carry no words at all ([protocol](protocol.md#events)). What the person writes to the manager is not cleaned: a password typed there can be read on every device this computer trusts. |
| Somebody learns from a project's information where its code is, or a secret in its files | It goes out only for the projects that go out, closed like the board, so the hub cannot read it. Each field is named (`cloud/info.ts`): not the code folder, the repository's address, the scripts behind the commands or what a program wrote when it failed. The collector never opens `.env` or key files ([what is read](../project-info.md)); what looks like a key, a path or an address is taken out of the texts when they are read, and again before they go. Found by how it looks, so a secret in the words of a README may not be known as one. What a phone does learn: names of folders, technologies, commands, workflows and branches |
| A phone, or whoever has it, uses *Update* to run something, to read another folder, or to keep the computer busy | `project.refresh` takes the project and nothing else; with any argument it is refused. It runs nothing of the project: files are read, and `git` and `gh` asked. One collection at a time on the computer, none within a minute of the last one, and each ends after a minute. It counts like any command: signed by a trusted device, once, by the computer that manages the project, and only when `policy.json` lets it through; a policy file from before it does not |
| Someone registers devices | Registration is rate limited per address, and of the 20 devices that may wait at a time 5 may come from one address (a whole network, in IPv6). Strangers with many addresses can take all 20; a new device still finds a place where another one of yours is signed in from, at home on the same Wi-Fi for example. a new device waits (10 minutes) until an active device approves it with the code on the new device's screen. The first device needs the one-time setup code the hub writes to its data folder. |
| A computer that is not trusted any more is left on the hub | It reads nothing new and can give no work, but the hub still lets it hold the lease of a project: then nothing starts by itself on the person's computers. It can hold a project up in this way, but not change it on a computer that does not trust it. The app says so before the person stops trusting it and offers to revoke it too; while it manages a project the header and Settings → Cloud say that and what to do ([protocol](protocol.md#which-computer-manages-a-project)). Its name there is the hub's word, cleaned, and never without the note that it is not trusted. A hub that lies about who manages can cause the same warning, and hold a project up as if it were down |
| Its settings on a computer are changed | `trust.json` and `policy.json` are read again before each command, so taking a key out or allowing less counts at once, without a restart. What the computer publishes is closed anew, without the key that was taken out, within about 10 seconds, also when `aitrack cloud untrust` did it in Terminal: that waits for the app when it is changing the list, reads the list again afterwards, and says so if the device is still in it. A trust list that cannot be read trusts nobody and is not replaced by itself: it holds who was taken out ([protocol](protocol.md#trust)). A policy file that cannot be read, or has a field the app does not know, allows nothing but a ping, and nothing is published until it is repaired; a command that came with a later version is taken only when the file names it. Settings for the hub (`config.json`) that cannot be read count as set up and not connected: the computer leaves projects to another one that wants them, and Settings → Cloud, `aitrack cloud status` and the log say what to do. A project that `policy.json` leaves out is not published either ([protocol](protocol.md#which-projects-go-out)). |
| A chat is tricked (prompt injection) or makes a mistake | Not the hub's job: see the plan (a separate macOS user for chats, a narrow GitHub token, protected `main`, no production secrets on the computer). Until then a chat with full access can get this computer's keys like any program of the same user, also out of the Keychain ([below](#where-a-computer-keeps-its-keys)), and act as this computer towards devices that trust it. |

## Who has a content key

A computer closes what it publishes with a content key per project, gives that key to the devices it
trusts, and makes a new one as soon as a device that has it is not trusted any more. So it has to know
who has it, and it does not ask the hub:

- **It writes a device down before the key goes out** (`keys.json`, on the disk first). If that cannot be
  written, no key is sent. What the hub answers, or that it answers nothing, changes nothing about it.
- **The list only grows**, until there is a new key. The hub's own list decides what the hub is sent again
  (it may have been restored from a backup), and can add a device to the computer's list, never take one off.
- **The trust list is read again after each sending**, so a hub that takes its time does not get anything
  closed with the old key for a device that was taken out meanwhile.
- **Keys of versions before this one are not used any more**: they noted what the hub said. Each project gets
  a new key at the first start, and the devices that are trusted then get it by themselves.

The plan has a key of its own, by the same rules, for computers only: a phone reads the board and never needs the
instructions of a task. What the chats on a computer ask goes to the other computers with that key too.

What stays: a hub can hold back a *revocation* that was made on another device; this computer then goes on
trusting the device until it hears of it. Taken out on this computer, it counts here at once.

## Where a computer keeps its keys

A computer has a key it signs with, one that content is encrypted to, and the content keys of its
projects. Whoever has them is that computer to the hub and to the devices that trust it.

| | device keys | content keys (`keys.json`) |
|---|---|---|
| the desktop app on a Mac | the login Keychain, item *AI Tracking System* | the file, closed with a key from that item |
| Linux, and `aitrack` before the app ran | `device.json`, readable by its user only (0600) | the file, 0600 |

The app moves old files by itself when it starts (`device-key.ts`). The keys go into the Keychain and are
read back and compared; only then `device.json` is replaced, in one step, by a note that names the item.
Cut short anywhere, the keys are where the file says, and the next start finishes the move. When the
Keychain refuses, the file stays and works as before. Settings → Cloud says where the keys are, under this
computer's code; so does `aitrack cloud status`.

**What the Keychain protects from**

- Copies of the folder: a backup, a synced or shared folder, an archive sent to somebody, a disk that is
  read without the login password. The note alone is worth nothing, also on another Mac.
- A chat or a tool that reads the files of `~/.aitrack`, by mistake or because a text told it to, and with
  that puts the keys into a conversation, a log or a commit.

**What it does not protect from**

- **A program that runs as the same user and wants the keys.** It can ask the system for them exactly as
  the app does, `security find-generic-password -w`, and macOS shows no question while the Keychain is
  unlocked, which it is while the person is logged in. A chat with full access is such a program. Against
  it this is a step more, not a wall. The wall is a [separate macOS user for the chats](../chats-user.md), and another for the manager: built, off unless turned on, and not tried yet with real users on a Mac.
- Somebody at the unlocked Mac, an administrator, malware.
- What was copied before the move. The old file is removed, not overwritten, and older backups (Time
  Machine) still hold it. If that matters: revoke this computer from another device, delete
  `~/.aitrack/cloud/device.json`, and connect it again; it is a new device then.

**Why `security` and not Electron's `safeStorage`.** `safeStorage` ties the secret to the program that wrote
it. That sounds stronger, but the app is built and signed on the person's own Mac without a certificate,
so for macOS each update is another program: tried with two builds of the same small program, the second
was refused what the first had put there. Each update would ask for the login password, and a *Deny* would
leave the computer without its key. `aitrack cloud …` could not read it at all. And it would not be the wall
either: the packaged app can be started to run any script as itself (`ELECTRON_RUN_AS_NODE`), and the app's
own key is a file of the same user. With a Developer ID certificate this is worth another look.

**Good to know**

- A locked Keychain: macOS asks for its password when the app starts. Without it the hub stays off, the
  screen says why, and no new key is made. Unlock it and restart the app. Until then this computer does
  not manage a project that another computer wants, as when the hub cannot be reached.
- The screen tells four cases apart, by a fixed word from the computer's own code (`problem` in
  `GET /api/cloud`) and never by a text: `key-locked` (unlock, restart, the same device), `key-missing` and
  `key-damaged` (only a new key helps: the button *Connect as a new device*), and `key-failed` (anything
  else: restart, delete nothing). What the hub answers cannot become one of them, so a hub that was taken
  over cannot make the screen offer to give the key up. That the Keychain
  is locked is told from how `security` ends: 36 was measured with a locked one, 29, 51 and 128 are
  macOS's codes for the same (a question that is not allowed, a wrong password, *Cancel*).
- *Connect as a new device* asks once more, then `POST /api/cloud/new-key` (with the app's control token, like
  all of this screen). The server reads the key again at that moment and goes on only when it is missing or
  damaged: a key that is sound, locked away or not readable for an unknown reason stays, whatever the screen
  showed (409). `device.json` is not deleted but renamed to `device.json.<time>.old` in the same folder, and
  no older one is written over. No item of the Keychain is changed; the new key gets one of its own. The
  computer then registers at the hub and waits for approval, as any new device. A set-aside file can still
  hold (part of) the old key when the keys were in a file: delete it when it is of no more use. To go back,
  when the old item turns up in a backup: quit the app and give the file its old name again.
- After *a new device*: the old one stays on the hub until another computer revokes it. Do that when its key
  is lost; not when the folder was copied, because then the old one is the other Mac, which still works.
- Over SSH the login Keychain is usually locked: `security unlock-keychain` first.
- An older version of the app does not know the note: it reports that the key file cannot be read, and
  makes no new device. To go back for good, connect the computer again.
- The item stays when the app or its folder is deleted: remove *AI Tracking System* in Keychain Access.
- The test version (`npm run desktop:test`) keeps its keys in a file, so a try-out leaves nothing in the
  person's Keychain. `AITRACK_KEYCHAIN=<file>` names a Keychain made for a try-out.

## The hub

- Go standard library only: no third-party code on the internet-facing part. Its tests run locally (`npm run test:hub`); `govulncheck` (`npm run audit:hub`) runs on every pull request too ([more](#keys-in-the-repository-and-known-holes)).
- Runs as a static binary on a distroless, non-root image with a read-only root file system and no
  capabilities, behind Caddy (HTTPS). Only Caddy's ports are open to everyone. The way in to
  manage the server (SSH) is never left open to the internet; [Running the hub](deploy.md) says how to restrict it.
- Data in plain files under one folder (0700/0600): events and document revisions are appended, a
  line whole or not at all (also when the disk is full), and read from there: memory holds only where they are. The
  events of a request are one write, and what a crash leaves of the last write is dropped at the start. Damage in
  anything before it is not passed over: the hub does not start, and says in which file;
  devices, projects and the keys of each project are written whole and renamed into place. An audit log records sign-ins,
  approvals, revocations and commands (who, what, from where), never a token or the setup code. What
  somebody does who is not signed in (registers, is refused) has a log of its own (`audit-open.jsonl`), so that it
  pushes nothing out of the other. Each log keeps its last 4 to 8 MB, in two files. Of what a device can do over and
  over (sign in, send commands, try what it may not) the log takes 30 entries of a kind at once and then one a minute,
  each with how many were left out (`more`); approvals and revocations are always written.
- Limits: request size (16 KB without a session, else 1 MB, events 4 MB, documents 8 MB), 500 events or 200 keys per
  request, read entry by entry and no further than that, 128 KB per event, 200 items and 8 MB per change of a vault,
  6,000 events of a device at once and 3,000 a minute,
  images 8 MB, a day at most and 200 at a time,
  rate limits per address (open endpoints) and per device, 200 waiting commands from one device to another,
  what a device may have open, waiting or on its way at a time, counted as the memory it takes,
  security headers (CSP `default-src 'none'`, `nosniff`, `DENY` framing, `no-store`, HSTS behind TLS).
- **What it keeps has an end**, per project and in all, the list of devices too, and the oldest makes room
  ([the numbers](protocol.md#what-the-hub-keeps)). A device that is in can still push out old copies and use up room
  until it is taken out; it cannot use up the server, and the last revision of a document stays.
- **Taking a device out waits for nothing the hub writes.** The list of devices has a lock of its own, so a device
  that keeps the hub busy is out as soon as the list is saved, and of what it still has waiting nothing is done. What
  is on its way to the disk at that very moment, one write at most, may get there. The other devices hear of it, and
  the person has the answer, before the keys that were given to it are dropped; what a crash leaves of those is left out
  when the hub starts. A device taken out a second time takes nobody along.
- **Saving keys holds up only keys**, and the making of a project. Each project has a file of its own for them, so
  that a device with as many keys as it may give has no more written for one than what that project has. Events, documents,
  leases and whoever reads wait for none of it.
- **Whoever does not read does not fill its memory.** Events and commands are read when they are sent, what else waits
  for a stream has a limit, and a stream that is not read for a minute ends. A device can hold about 64 MB with its streams and
  requests and 16 MB with its commands, whatever it does. A request counts four times its size, or the size of its
  answer, and takes about that also when it is refused: tests measure it with the largest requests, well-formed ones
  and others. Only the content of one signed record, 64 KB at most, can take about 2 MB for the moment it is read.
  The keys it gave, 4,000 with up to 4 KB each, stay in memory as long as the hub keeps them.
  That is for each device: whoever may let others in can bring more of them.
- **How busy your computers are is closed to the hub** ([the rule](protocol.md#how-a-computer-is-doing)). Each says it in a record
  per device it trusts, all of one length. The hub sees which computer said something to which devices, and when: as there is a
  record when a chat begins or ends, it can guess from the times that something changed, but not what. It writes none of them to
  the disk. It can hold one back or bring an old one, which then has its old time and is not shown as now; it cannot make one up.
  Whose account waits for a limit is said to nobody, only the program's name.
- **Only a computer manages a project and writes its documents.** A phone does not get the lead, nor does its asking
  count as another computer that waits. Which device is a computer is what the one that let it in signed.

## The vault on the hub

[The vault](vault.md) is the first thing on the hub that is no copy of a computer's: it is the phones'. The hub's part and the phone's are built; [for made-up secrets only](vault.md#what-the-phones-first-version-does) until an independent person has reviewed them. What the hub was built against, each with a test (`hub/server/vaults_test.go`,
`protocol/vectors/vault.json`):

- **A computer's key opens and changes nothing there.** A chat that runs as the person can sign with it, and may let a device in at the hub. For the vault that makes nobody a member: a roster counts by a phone's *strong* key or not at all, and a computer that a roster calls
  a phone gets nothing from the hub.
- **Somebody with a phone's everyday key** can fetch what is closed and bring what the strong key signed. They sign no change, no roster and no removal.
- **A phone that was taken out** of the vault or off the hub, with either of its keys, gets nothing more and writes nothing more, also when another device brings what it signed. What it could open before, it may still know.
- **The vault's service** (kind `vault`) is refused by name everywhere but at its vault: it lets nobody in, gets no key to a project and hears of none. Computers and phones do not trust it. Of an item that is not open to chats it learns that there is one, not its text.
- **A hub that was taken over** can hold things back, delete them and see who is in, how many items there are, their sizes in steps and when they change. Whatever it changes or makes up is refused by each reader. That the newest changes are missing shows only with the next one.
- **What is replaced is deleted** from the hub's disk before the answer. A snapshot of the server has it for as long as that is kept, closed.
- **One who finds the recovery kit** needs a phone that is in at the hub, and reading with it is told to all phones, also later.
- **Left open**: whoever has a computer's key can still take a phone off the hub's list of devices, so that it no longer reaches the vault there. Nothing is lost by it: the phone has its copy. A hub can call the service something else than `vault` when the person lets it in;
  [the service has to look](vault.md#the-device-kind-vault).

On the phone (`mobile/shared`: `VaultModel.kt`, `KeystoreVaultKeys.kt`; `mobile/iosApp`: `VaultEnclave.swift`):

- **Somebody with the unlocked phone** opens nothing: each secret asks for the finger or face, the passcode does not do, and one that is added later ends the keys. The names in the vault show only after it was unlocked, for as long as the app is in front.
- **Another app** gets nothing from the screen or the list of recent apps. What is copied can be read by the app in front until it goes, after 30 seconds. **An iPhone does not let an app forbid screenshots**: a picture of an open secret stays in the photos until it is deleted, and the vault only says so.
- **Another app's form** gets a password only after two confirmations, and only when it is exactly the page or the app that the item names ([how that is known](vault.md#filling-in-on-the-phone)). The app keeps no list of the sites in the vault: at each sign-in the offer is the same, whether there is something for it or not. What was filled in is the other app's from then on.
- **A file taken in from another password manager** is read where it is; the app keeps no copy and does not delete it. It has all passwords in clear for as long as the person leaves it there.
- **Somebody who takes over the phone's system** while the vault is in use sees what is opened. The keys themselves do not leave the hardware.
- **A chat that asks for a secret** never gets it. The phone shows address, method, path and body as they are sent, holds them against the rules that the person set, and keeps what the chat says of itself apart, as nobody checked it. What is let go is closed for the service and for this one request. A chat can still talk the person into approving:
  the reason is its own words, and an allowed address does with the request what it does. So `DELETE`, and the paths the person names, are approved one by one.
- **A notification of a request** names nothing of it and has no button. Nothing is approved on the lock screen, by a computer or by the phone's everyday key: that one only rejects and locks.
- **A service that was taken over** learns the secrets that are approved from then on, and the title, account and rules of what is open to chats. It opens nothing by itself and gets nothing of a personal item.
- **The recovery page and the six words together are the vault.** The app never sends or keeps either, and does not know where the person saves the page: a folder that is copied to a cloud is one paper less for a finder.

## The phone's two keys

An Android phone has one key for every day and, when the person sets it up, a second one for what is risky.

| | everyday key | fingerprint key (*strong*) |
| --- | --- | --- |
| Asks for the person | never | at **every** signature, by a fingerprint |
| Signs | answers in words, ordinary options, messages, stopping, starting, putting off, looking | an option that gives a chat a right, a message to the manager or a change of one when the person chooses *With my fingerprint*, approving a device, removing a device, [a chat's access](#changing-a-chats-access-from-the-phone), [what a chat prepared](#deciding-from-the-phone-what-a-chat-prepared) |
| A message to the manager | is read and answered; what gives a chat a right, changes a setting, adds or removes a chat or approves work stays a question for the person | counts like one written at the computer |
| Words to a chat, a note when putting a task off | reach it, marked for the manager: until the person says something there that counts in full, it gives that task no right and does not approve it by itself | count like those written at the computer |
| Ends | when the phone is taken out | also when a fingerprint is added to the phone, or all are removed |

- **The computer enforces it, not the phone.** For the hub and the computers the second key is a device of its own, with
  its own code, that the person approves with the box "asks for Face ID or a fingerprint each time". Something
  risky signed by the everyday key is refused by the computer (`strong`), whatever the app on the phone shows or does.
- **A right is given only on the computer that manages the project**, which wrote the board the phone shows. What a chat on another
  computer asks for is answered at that computer, not with the fingerprint key either.
- **It holds for what is asked of the manager too.** The computer notes with each message whether the key that signed it is *strong*,
  and the app decides by that what it carries out of the manager's answer, action by action (`ACTION_KEYS` in
  `packages/server/src/runners/supervisor.ts`; an action that is not in that list is not done). It does not depend on what
  the manager makes of the message. Messages of different strength are never read in the same look; one that is changed counts as
  the key that changed it last; the strength stays with it when a look is stopped or fails. The person's standing notes
  are not dropped for the everyday key, and what such a message leaves in the manager's memory is marked there.
- **The Android Keystore enforces the fingerprint, not the app.** The key is made with
  `setUserAuthenticationParameters(0, AUTH_BIOMETRIC_STRONG)`: each use has to be unlocked on its own, for exactly the
  data that is signed. The phone's PIN does not do, so somebody who knows only the PIN cannot sign. They could add
  a fingerprint of their own, and that ends the key (`setInvalidatedByBiometricEnrollment`). It cannot be exported.
- **On an iPhone the Secure Enclave enforces it.** The key is made with `privateKeyUsage` and `biometryCurrentSet`, for this phone only and only while it is
  unlocked (`iosApp/iosApp/PersonEnclave.swift`): each signature has its own `LAContext`, which is ended after it; there is no button for the passcode, and another
  face or finger ends the key. The dialog has little room, so what comes from elsewhere is always read on a page of the app first. A phone that cannot
  read its key at the moment, because it is locked, never makes a new one over it. Not yet tried on a real iPhone.
- **What is signed is said** in the system's dialog: the project, the chat, the sort of right, the answer and the command;
  or the device's name and code, what it is, and whether it is strong, for a computer too. What the dialog may have no room for
  is shown whole on a page of the app first (on Android 12 it has one line for all of that and cuts the rest, so there a command is
  always read on the page). Letters are counted as wide as Android's own font has them; a text with a script that was not measured is
  always read on the page. The time of what is signed starts after that.
- **A message to the manager is signed as it was shown.** Characters that nobody sees (control characters, turned writing
  directions, tag letters, empty letters, signs for a look or a joint that change nothing) are taken out before the message is shown
  and signed, and every other blank is a plain space. What a chat asks is cleaned in the same way where the phone reads the board. A long one is read whole on the page; the
  dialog then says how it begins. Images are said by their number; they are the ones above the message.
  They leave the phone only after the finger, and the signature names each one with its key, so they cannot be exchanged on the way. A
  message with images is signed for 5 minutes and not for 2, as they go first; one that takes longer is not sent.
- **The choice is the person's, message by message.** *With my fingerprint* is off when the app starts, and then stays as the
  person left it in that project. A message sent with it and changed without it counts as an everyday one again.
- **What a device is comes from the phone's own list**, from the approvals that a device it trusts has signed, not from the
  hub's list. A device that is not in it is shown as unknown, with its code only, which is made from its key. (A device's name is
  one the hub gave, to the phone or to the computer that let the device in. One that looks like a
  device's code is not shown, however it is taken apart. Of any other at most 15 letters and digits are: a code has 16.)
- **What the person took out on the phone is out there at once**, with those it had let in, also when the hub says that it is
  done and then leaves the signature out of its list. The same goes for the fingerprint key itself: when it is turned off, the
  devices it had let in go here with it. The settings name them before.
- **A long list of devices has an end for the phone.** It looks at 500 of the hub's list at most, first at those it knows itself, then at
  the active ones, the newest first, and last at those that are out. The signature of an approval is checked once each time the list is read.
- **An answer belongs to the command this phone signed.** The phone goes by the id in its own signature, not by the one the hub says
  back, so an old "done" does not pass for an answer to a new command. The id is noted before the command leaves the phone. Each notice about a
  command names it, and stands by itself: "done" for one never takes the place of "not known" or "not done" of another. An answer that
  comes after the app has stopped waiting is told with the time of the command, and only while the person has asked for nothing else or the notice that nothing is
  known of it still stands. Six minutes after a command its id is forgotten.
- **What the hub says about sending is not how it went.** When the hub breaks off or reports a fault, the app waits a little for the
  computer's answer and then says that it is not known. When the hub says that it did not take a command, the app says that this is only the
  hub's word, and to look before trying again. The same goes for a device that is let in or taken out: once that is signed, the app says that it is
  not certain, and to look at the list on a computer. The fingerprint is not asked for only to hear how a command went.
- **The hub's words are not shown.** When it refuses, the app says so in a sentence of its own. An id that is not one of a project is left
  out, and a project's id is shown only after a board of it was opened.
- **What a chat asks is never replaced.** The app says the computer's own reasons ("stopped", "usage limit") in the phone's
  language only when the text is exactly one of them.
- **The hub's word alone deletes no key.** The phone deletes its fingerprint key when it has the signature of a device that may
  take it out. When the hub only says so, the key stays, the settings say it, and the person can delete it there.
- **No other app draws over this one** while it is open (`setHideOverlayWindows`): not over a code, nor over what is approved.
- **No picture of the page that is read before the fingerprint** (`FLAG_SECURE`): no screenshot and no recording.
  It holds for that page only. The question's card and the task's screen, where the same command can be read, can be photographed as before.
- **The list of recent apps shows no page of the app** (`UnlistedActivity`). It has two ways to show one, and each is closed on its own:
  - *The picture that Android keeps* once another app was opened: from Android 13 on the app has none taken (`setRecentsScreenshotEnabled`).
  - *The app's own windows, made small and still at work*, when the list is opened straight from the app. `FLAG_SECURE` does not help there:
    a screenshot is black, but the person in front of the phone reads the page. So the app covers all its windows, sheets too, as
    soon as it is not the foremost app, and uncovers them when it is again. What stands behind the system's question about notifications is black for that reason.
  - **Android 12** knows no way to leave out only the kept picture. The app covers itself there as well, and as that happens before Android takes the picture,
    the picture may be black too; but Android does not promise that, and it was not tried. Count on the last page being readable there.
  - **On a split screen** the app is not covered, or nobody could read it next to another app. A list opened from there shows it.
- **Not confirmed means not sent**: nothing leaves the phone, and nothing is tried with the other key.
- **Only "class 3" biometrics** count, Android's strongest class. Face unlock on most phones is not in it. A phone without it
  says what cannot be done there and that the computer does it; everything else works.
- **Two fingerprints at the first use.** The hub takes a command only in a session of the key that signed it, so the key
  signs in first. The dialog says that this one does nothing yet. The session lasts for hours, while the app runs.

What it does not do:

- **The computer cannot check that the key really asks for a finger.** It is the person's word, given with the box when they
  approve it. A changed app could register a key that asks nobody. (Android can attest how a key was made; the protocol
  has no place for that yet.)
- **The manager's own decisions are not the message's.** What the person let the manager do by itself (*Full authority*, *Full
  automation*) it goes on doing in the looks nobody asked for. It is told there that a message without a fingerprint is no
  reason for any of it, but what it reads can influence an AI. Who does not want that leaves these settings off.
  For a task the person last wrote about with the everyday key, the app itself holds it back: rights, approving and merging
  wait for the person there, and on a task those words name, by its id or its title, in capitals or not; settings and chats too, while
  the manager still reads the words. A task that they only describe in other words the app does not recognize.
  It ends when the person writes to that chat at the computer or with the fingerprint, names the task to the manager that way by its
  id, or the task is done. Picking one of a question's options does not start it: those are the chat's words. What a chat
  itself says after it read such words is the chat's, as always.
- **An image is not looked at by the dialog.** It says how many go; what is written in a picture reaches the manager with the message's strength.
- **A taken-over phone** (malware with the system's rights) can show one thing in the dialog and have another signed. It
  still needs the person's finger for each one.
- When the phone is taken out and the person does not confirm for the second key, that key is deleted on the phone and
  stays in the list on the hub until it is removed on a computer. Nobody can sign with it.

### Which build is on the phone

- **The release build, signed with the person's own key** (`mobile/release.sh`). A debug build lets a program on a computer that the phone allows for USB
  debugging into the app: its files, its memory and its everyday key. The release build does not, has no trial screens, and
  speaks only https.
- **The signing key is the person's.** It is not in the repository, and the build knows neither the key nor its password: Android's signing tool asks for it. Whoever has both
  can make an app that the phone takes for an update of this one, with everything the old one had.
- **USB debugging is turned off before the phone is paired.** While it is on, an allowed computer can read the screen, press buttons and
  install apps, whichever build is there. The app does not look whether it is on.
- **Another key is another app for Android:** the old one is taken out and uninstalled, and the phone is paired again.
  [The steps](../../mobile/README.md#on-your-own-phone).

### Keys that are not in secure hardware

Android's Keystore keeps keys in the phone's secure hardware when it has some, and in software when not. The app asks Android which it is and says it
in the settings (*This phone*), for the key it signs with (of its two the one kept worse) and the one it reads with. It keeps no phone out.

- **In software** somebody who controls the phone's system can copy the key: the one it signs with, to send commands as this phone until it is taken out; the
  one it reads with, to read what is closed for this phone.
- **The two can differ.** For phones whose key hardware is older than KeyMint, Android makes and uses the key that opens in software, also from Android 13 on (`generateKey` in its `km_compat.cpp`).
  On Android 12 that key is in the app (below), and the settings call that software too.
- **It is the phone's own word**, for the person who holds it. No computer checks it: a computer that wanted to would need a proof signed by the phone's maker (key attestation),
  which the app does not send.

### Android 12: the encryption key is in the app

A phone has another key besides those it signs with: the one that *opens* what is closed for the phone.

| | keys it signs with | key that opens |
| --- | --- | --- |
| Android 13 and newer | Android Keystore | Android Keystore |
| Android 12 and 12L | Android Keystore | the app's own folder, closed (AES-256-GCM) with a key that is in the Keystore |
| Android 13 and newer, updated from 12 with the app paired | Android Keystore | as on Android 12, until the phone is paired again |

- **Why.** Android 12's Keystore has 15 places for work under way. On phones whose key hardware is older than KeyMint, each use of
  a key like the one that opens takes a place and never gives it back. When all are gone, no app on the phone can use its keys until
  a restart. This happened on a real phone. The key that closes the file does not have this fault.
- **What still holds.** The keys the phone signs with cannot be exported on any version, so nobody can take them away and
  send commands as this phone. The folder is never in a backup, and a copy of it alone opens nothing.
- **What is left as a risk.** While the app uses the key, it is in the app's memory. Somebody who controls the running app (a rooted
  phone, malware with the system's rights) can copy it, and then read elsewhere what is closed for this phone, until the phone is
  taken out. Where the key is in the Keystore they could use it on the phone, but not take it away.
- **Pairing once more.** A phone with Android 12 that was paired before this change has a new key that opens, and computers keep the
  one they noted first: *Remove this phone* in the app, then pair it again.
- **After an update from Android 12 to 13** the phone goes on with the key it has, and nothing has to be paired. A new key in the
  Keystore would open nothing: computers keep the one they noted, and the person would not see why. The price: **on Android 13 and
  newer too, that phone's key is in the app's memory while it is used**, with the risk above. To move it into the Keystore,
  use *Remove this phone* in the app and pair it again. Tested with a stand-in for the Keystore (`PhoneCryptoTest.kt`), and on an Android 15
  emulator with its real Keystore, where the app was first made to act as on Android 12. An update of Android itself was not tried.

## What the review left open

A separate AI chat reviewed the code in four rounds in December 2026. After the last one, on 24 December, nothing that it rated critical or
high was open. This was, and stays here until it is closed.

The one point of medium weight, about two commands from the phone under way at once, is closed since, and so are the phone's small ones about
long lists of devices, approvals, fingerprints and names, and the hub's and the computer's about words from the phone's everyday key, the list
of devices, the commands of a device that was taken out, and projects that are made again. These small ones are open:

- **The first start of a newer hub on a full disk fails** until there is room; nothing is lost ([before an update](deploy.md#updates)).
- **When Android ends the app altogether**, nobody rewrites the notifications that are there until it starts again. The lock screen shows none
  with details even then, but on the unlocked phone they stay, also when the phone was taken out meanwhile.

## Tried as an attacker

On 24 December 2026, with a hub, a tracker and an app window of their own on one computer, and never on a server or an app in use:

| tried | outcome |
|-------|---------|
| The hub without a session, with a token in a wrong form or place, with forged, changed, expired and repeated signatures | refused |
| One device reaching for what is another's: commands, answers, keys, the lead, documents, approvals | refused |
| A device that was taken out: its session, its stream, its key, a command it had signed before | ended or refused |
| Broken, nested and too large requests, many half-open ones, more than the limits allow, guessing codes | refused; the hub went on |
| A hub that is not honest: commands repeated, changed, held back or made up, a list of devices that lies, nonsense for answers | nothing was done; no word of the plan could be read in its files |
| The tracker without its key, from another page's origin, under another host's name, with paths that lead out | refused |
| Scripts and links in every text of a project and a report, leaving the window, its permissions, Node in the page | shown as text, or refused |
| Texts from a plan, a chat or the phone as commands in a Terminal window | stayed words |
| Keys in the logs of the hub and the computer | none |
| A project folder made to do harm | the project's information gave nothing away and ran nothing. The app itself could be made to touch files outside the folder: closed, with tests ([the rule](../../SECURITY.md)) |
| A chat with *Edit files* leaving something in the shared git folder that runs later (25 December 2026; the real Codex 0.169, and for DeepSeek its sandbox without its AI) | closed for a worktree, with tests; what stays open with DeepSeek is in [the rule](../../SECURITY.md) |

Not tried: two real computers, a server with its proxy, Windows and Linux, and an attack that goes on for days.

### The phone tried as an attacker

On 25 December 2026, the release build (0.3.0) on an Android 15 emulator, with a trial hub and a trial computer. Never on a phone in use or a real hub.
The build was signed with Android's test key. To get behind TLS and into the app's own folder, two copies of it were used that differ
only in the manifest: one trusts a trial certificate, the other can also be debugged.

| tried | outcome |
|-------|---------|
| Keys, passwords, addresses of servers and folders of the builder in the APK | none; only the example address `https://hub.example.com` |
| Debugging it, reading its folder through `run-as` | refused |
| Its service, its receiver, its files' provider, called from outside; the try-out screens | refused, or not there. Only the app's start can be called, and a library's receiver that Android keeps for `adb` |
| A link or an intent of another app, also with nonsense and 3000 characters | opens a task's page at most; nothing is sent, answered or approved |
| Android's backup, also set to "from phone to phone" | refused; a copy of the app with backup allowed was taken, so the test would have shown it |
| A hub without encryption (`http://`), a false certificate in between | no connection, no word of the app in it |
| Getting the keys out with the app's own rights | not exportable |
| Signing with the fingerprint key without a finger, with the app's own rights | refused by Android's Keystore; after one more finger was added the key signs nothing any more |
| Words of the plan, names and tokens in the app's folder and in the system's log | none; what is kept of documents is as the hub has it, closed |
| A picture of the page before the fingerprint, the list of recent apps, the lock screen | black, empty, and nothing of the app. The list was looked at in screenshots only, which was [not enough](#the-phones-two-keys): opened straight from that page, it showed the page to the eye. Closed since |
| A hub that is not honest: 21 kinds of answers and events, among them nested 4 million deep, a compressed one of 900 MB, redirects, nonsense, 5000 projects | the app went on, **but for one kind: see below** |
| Harmful text in *Project info*: signs that turn the writing round or cannot be seen, HTML, links, 3000 characters, names of 400 | plain text, cut, addresses covered; names that are not whole are left out |

Found:

| weight | what | now |
|--------|------|-----|
| medium | **A hub could end the app** within half a minute after it was opened: an answer within the size limit, made of millions of `{}`, took all memory. Nothing could be read or signed that way, but the phone was of no use | closed: the parts of an answer and of an event are counted before it is read (`MAX_PARTS` in `Hub.kt`), with tests |
| low | The keys that a hub gave were kept on the phone also when they opened nothing, up to 9 MB for each project | closed, with a test: only those that open are kept |
| low | Android shows for a moment what was just copied; so it did with a chat's text | closed, with a test: marked as private, Android 13 and newer shows dots |
| low | A task's page and the chat can be photographed, and stand in the list of recent apps | the list: closed, with tests, [but for Android 12 and a split screen](#the-phones-two-keys). Screenshots: open on purpose, only the page before the fingerprint is kept from them |
| low | A hub can keep the phone busy with events without an end, which costs battery | open: whoever runs the hub can do that; taking the hub out of the phone ends it |

**What was left for a real phone, looked at once more** (later that day; the release build of `f1d82be` on an Android 15 emulator with a pretend
finger, a trial hub and a trial computer). The person decided that their own phone is not used for this. So what only a device can show stands here as not
tried, with the reason, and not as passed. One row got more later that day, when the person tried changing a chat's access on their phone.

| point | on the emulator | on a real phone |
|-------|-----------------|-----------------|
| Keys in secure hardware | The emulator has none, and the app says so: *In software, not in secure hardware*, with what that means | **not tried**: only a phone with such hardware can show it. The settings name the place of each key ([line 2](last-tries.md)) |
| Giving a right with the finger | A finger that the phone does not know, *Cancel*, too many wrong ones, the list of recent apps opened or the phone locked while the dialog stood there: the computer got nothing each time, and the app said so. A right finger put on the lock screen meanwhile did not count as a yes. With the right one the answer was taken once | **tried in part** on 25 December 2026 with the same mobile code, changing a chat's access: *Cancel* and a finger the phone does not know sent the computer nothing, the right one changed it ([notes](PROGRESS.md)). Giving a right to a waiting chat was tried with a real reader only in the debug build (24 December 2026: yes and *Cancel*). **Not tried**: too many wrong fingers, the recent apps or the lock while the dialog stands there |
| The lock screen while a question waits | *Something waits for you*, and no word of the task, the chat or the question; also with the list opened, the notification unfolded or tapped, and in the first picture after locking. After the PIN the details are there | **not tried**: a maker's own lock screen may arrange it differently ([line 8](last-tries.md)) |
| The list of recent apps | No page can be read there, as [said above](#the-phones-two-keys); tried again after the change with the release build, looking at the display itself and not at a screenshot: a project's page, a sheet, the page before the fingerprint and the system's dialog over it, the list opened from the app and from another one. Before the change all pages could be read, **also the one before the fingerprint** | **not tried**: a maker's own list may differ |
| What was copied | Android's short notice shows dots in place of a chat's words; its keyboard offered nothing of them | **not tried**: a maker's own keyboard or clipboard may keep it. Android 12 and older do not know the mark |
| A maker's way from phone to phone | Not there. Android's own way was refused above, and the app forbids both (`allowBackup`, `stays_here.xml`) | **not tried**: needs a second phone and the maker's tool, which may not keep to Android's rules. Even so, keys in the Keystore cannot be taken out; on Android 12 [the one for reading](#android-12-the-encryption-key-is-in-the-app) is in the app's folder |

In the system's log the app wrote none of the trial's words. Nothing new of high or medium weight was found. What a phone with root gives away
was not tried either: no phone in use is changed for that.

## Deciding from the phone what a chat prepared

`request.decide` ([protocol](protocol.md#what-a-chat-prepared)) approves or declines what a chat prepared. Unlike `access.set` it is **on by default**:

- **It only says yes or no.** What is done was written by a chat of this computer (or one of another computer the person trusts), in a project where the person allowed chats to prepare
  things. The phone cannot change a word of it, nor ask for something itself, and none of it changes devices, the main computer, sign-ins or a chat's access.
- **What it can do in the wrong hands**: whoever holds the phone, its lock *and* a finger could approve an opened project, a code folder, cowork, automatic dispatch or a project taken off the
  list. With the same key they can already allow a chat a command, which is more. To turn it off, write a `policy.json` without it.
- **The hub** cannot read a request, make one up, or approve one. It can keep a document back or put an old one in its place on a phone that starts anew: what is approved then is not what waits, and the computer
  refuses. The phone keeps no request over a restart, only the ids of those it has told you of.
- **A notification tells of a request and decides nothing.** It has no buttons; a tap opens the project's page, where the fingerprint is asked for as always. On the lock screen it says that something waits, and nothing of
  the project, the chat, the folder or the request ([how](../../mobile/README.md#notifications)). The hub can hold back the news of a request, or of its end, but cannot make one up.
- **A notification that the vault's recovery page was used** is the hub's word: it can keep it to itself or make one up. It names no item, and on the lock screen says that something waits ([when it does not come](vault.md#what-the-phones-first-version-does)).
- **A phone that was taken over** may show one thing and have another one signed. The computer notices only a request that does not wait. That is the limit of every signature on the phone, [as with access](#changing-a-chats-access-from-the-phone).
- **A chat's reason is a chat's word.** The card says so, and the page before the fingerprint leaves it out: there stands what will happen, on which computer, and who asks.
- **A folder's whole path** goes to the trusted devices with it, closed for the hub.

Each refusal has a test (`packages/server/test/phone-requests.test.ts`): the everyday key, a changed request, one that ran out, the same command twice, a phone that was taken out.

## What was said about a task

The computers tell each other which tasks are held back, with the person, put first or last spoken of from a phone, and what a chat waits for
([protocol](protocol.md#what-was-said-about-the-tasks)). It is in a document that was there before: signed by its computer, closed with the key that only computers get.

- **The hub** cannot read it and cannot write one. It can hold a document back or give out an older one: an older one is refused, and after a restart of the
  app its marks have lower numbers and change nothing. Held back, the others go on with what they knew. A computer that begins to manage a project
  waits until the hub has answered, but it cannot tell a hub that keeps the newest document to itself: then a task may begin before its time.
- **A phone** does not get the key, and a document signed by one is not read, whatever its place.
- **A device that is not trusted any more** is not read from then on. What it said while it was trusted stays, as with its events, and can be changed on every computer.
- **A computer that somebody took over** can put tasks off, let them go or hand them back to the manager. It could already change the plan. No mark
  gives a chat or the manager a right: what the manager may do is set on each computer, and the mark for words from a phone only takes rights away. Taking that
  mark away makes the manager there take those words like others of the person, which such a computer could write itself.
- **Nothing else goes along**: entries are named field by field, with a limit for each, and notes are cleaned. `cloud-marks.test.ts` looks for settings, folders and conversations in the document.

## What the manager keeps

The computers also tell each other the manager's standing notes and what it left for the person ([protocol](protocol.md#what-the-manager-keeps)), in the same document, with the same signature and the
same key. This is more than a mark: a note is free text, and a manager on another computer, perhaps with more rights, goes by it.

- **A note gives no right.** What a manager may do is set on the computer it runs on, and the app checks each action against that and against the key of the message, never against a note. `cloud-kept.test.ts` has a note
  that says the manager may approve, merge and grant, and a manager that tries it on the other computer: all of it is refused, and nothing in the settings changes.
- **Within its rights a note does count.** A manager that has *Full authority* on its computer may do on the strength of a note from another one what it may do anyway. So whoever took over one of the computers can steer the manager of the
  others, by a rule or by what was "left for the person", which keeps a task from being looked at. Such a computer could already change the plan and write in the chats' name; still, this goes further, as it works on a computer
  with more rights than its own. The app shows the person every note, and the prompt says which came from elsewhere and that none is a reason for a right. A model can be talked round all the same: what must not happen belongs into the settings, not into a note.
- **Words from a phone without the fingerprint keep their mark** wherever they go: `by: "phone"` on a note, `everyday` on what was left. The manager on another computer does not take it off by writing the same words itself, only the person does. A
  computer that was taken over could leave the mark out, as it could write the person's words itself.
- **A secret, a folder or an address of this computer** in a note keeps the whole note there; it is not told with a gap in it. This goes by patterns ([words](../../packages/server/src/cloud/words.ts)): a secret that looks like a common word is told, closed for the hub, to the person's other
  computers. A note's `id` is a hash of its words, inside the closed document, and is made only for notes that are told.
- **What was taken away leaves only its `id` and number.** A computer that is off keeps the words until it is on again.
- **A device that is not trusted any more** is not heard from then on; the notes it told stay, and the person can take them away on any computer. After a computer was lost, look through them.
- **The hub** can hold back or repeat a document, as with the marks: an older one changes nothing.

## Changing a chat's access from the phone

`access.set` ([protocol](protocol.md#a-chats-access)) is done by the computer, but no computer takes it by itself: the person names it in `policy.json`.

- **It gives more than an answer does.** A right that a chat asks for is one command or one folder, and the person reads which. `full` lets a chat run anything
  as this user, from its next run on, without a question; such a chat [can get this computer's keys](#where-a-computer-keeps-its-keys).
- **The fingerprint says that the person is there, not what they read.** What is signed is shown by the app on the phone. If that app was
  exchanged or the phone taken over, the dialog may say something else than what is signed. Off by default, one finger there does not open the computer.
  (A strong key is no small thing all the same: with it one can answer a chat that asks for a right, and write to the manager as at the computer.)
- **The phone has a button for it only where the computer says that it takes the command** (`can` in the [board](protocol.md#board)), and only with the
  fingerprint key. That is for the person's sake; what counts is the computer, which checks the key, its policy and the chat again. The phone shows the
  new access first, then the one now and the chat with its id, as two chats may have the same name and a name is only the plan's word.
- **The board now says how much each chat may do**, to every device this computer trusts, also with the command off. The hub cannot read it.
- **Less access is not a stop**: what a chat does now, and an open Terminal window, goes on with what it had. The phone says so before the signature.
- **It stops at the limit of the computer** ([`computer.json`](protocol.md#the-limit-of-a-computer)), which no command changes. The limit is `full` until the person sets less.
- **Looked at again with the button there: it stays off by default.** The reasons above hold as before, the person's own dialog on the phone is the only
  thing between a phone that was taken over and `full`, and turning it on once is a line in a file on the computer.

## Keys in the repository, and known holes

The repository is public, so a key in it is a key given away, also after it was taken out again.

**Looked through on 24 December 2026**, on our own computer, with gitleaks 8.30.1, rules of our own and values hidden:

| what | found |
|------|-------|
| the history of all branches and pull requests (565 commits, each version of each file, commit messages) | no key, token, password, signing key or `.env` |
| the texts of the pull requests, and the logs and files of all 387 CI runs | none |
| what is built: the Mac app, the release APK (not signed), the website | none; no source maps, and no folder of the computer they were built on |
| the words in all 85 pictures there ever were (read by machine, small print not surely) | none; the codes of devices in them belong to try-outs, and such a code is no secret |

What the tools marked was no secret each time: the test vectors' keys (made for them, used nowhere else), the control token the tests
start their own server with, an example in a test and one in a guide, and in the logs commit numbers and data of tests.

**On every pull request** (`.github/workflows/security.yml`; only reading rights, actions named by commit):

- `npm run audit:secrets` looks through the branch's history and its files for keys, private keys as the app writes them, and files that hold
  such; in the files also for home folders, addresses on the internet and addresses of our own servers. It says the rule, the file and the line, never the value.
  What is no secret stands in an allowlist with its reason: `.gitleaks.toml`, `.github/gitleaks-files.toml`.
  With made-up keys of eight kinds it was red each time, also for one that was taken out again in the next commit.
- `npm run audit:hub` looks for known holes that the hub's code reaches. It also runs every Monday once this is on `main`, as holes are found in code that did not change.
- GitHub's own scan for keys is on too, and refuses a push with one it knows.

It does not find everything: a password that looks like a word, or a key in a picture, passes. When a real one is found: revoke it first, then take it out.

**Known holes in what we use**, the same day:

| where | result |
|-------|--------|
| what goes into the app (npm) | none |
| tools for building and testing (npm) | none any more: `semver` 7.7.4 inside `electron-builder` was raised to 7.8.6 |
| the hub (Go) | none with Go 1.27.5; 5 with 1.27.3, with which `hub/Dockerfile` does not build |
| what goes into the Android app (172 packages) | none |
| tools for building it (119 packages) | 6 packages inside Google's Android plugin 9.4.1: guava, commons-lang3, jose4j, jdom2, two of Bouncy Castle |

The last six stay: they run only while we build, on our own files, and are not in the APK. They change with the Android plugin, and Kotlin 2.5.0 supports it up to 9.4.1.

## Not done yet

- **What the hub still sees**: device names, when each device is connected and was seen last (the approved devices see that too,
  [nobody else](protocol.md#who-is-connected); it stands in `seen.json` in the hub's folder, one time for each device, no history), project ids (from the plan's `project.id`), document names,
  sizes and times, and that an image went with a command (its size, not what it shows). What the chats on a computer ask
  changes with all they do and goes in steps of 4 KB: a long list of questions still shows as a larger document.
- **The newest events can be held back.** A hub that leaves out one in the middle is found out
  ([gaps](protocol.md#events-of-other-computers)); that it keeps the last ones to itself only shows with the next one it gives.
- **A review by a security expert** before anybody else's data goes through a hub. So far only an AI chat has reviewed the code
  ([what it left open](#what-the-review-left-open)).
- **Passkeys** for signing in from a browser on the final domain (`aitrackingsystem.com`).
- **Strong keys on an iPhone** were tried in the simulator only, which has no Secure Enclave and makes no key that asks for a face
  ([what the code asks of a real one](#the-phones-two-keys)). A real iPhone has to show that no signature comes without the face, and that a new face ends the key.
- **The hub's word about who let whom in is only shown.** The apps name the devices that go with one by the hub's own list
  (`approvedBy`). A hub that lies there can hide a name from the person; whom the computers stop trusting they go on deciding by the signed
  approvals. *Stop trusting* on a computer names them by that computer's own list, the one that decides it.
- **Removing a project from the hub** needs a computer or a strong key, and the hub refuses it while another computer that is in has
  something there ([the rule](protocol.md#removing-a-project-that-nobody-shares)). Whoever has a computer's key can delete what no other computer has a part in, copies
  all of it; such a key could already take out every other device. A phone's everyday key deletes nothing. A hub that lies can say that it deleted a project and keep it, or delete one unasked: the content stays closed for it either way,
  and a computer that has the project open sends it again.
- **When the only computer is lost** and no phone has a strong key, nobody can let a new computer in: start the hub
  with an empty data folder (it makes a new setup code) and pair the devices again. What the hub had were copies.
- **A try of the chats' and the manager's own macOS users on a real Mac** ([the design](../chats-user.md)). Where it is turned on, the chats, and git and gh for the app, run
  as one user, the manager and the short jobs as another, and none falls back to the person or to the other. A chat can write neither the manager's program and settings
  nor what it is given; the manager may read the chats' folders and not change them, and gets their commits as data, without their git settings. Tried with three real users
  in a container. What a chat writes can still mislead the manager, which reads it ([what stays open](../chats-user.md#what-stays-open)).
- **A computer-side limit on folders.** (There is one on [access](protocol.md#the-limit-of-a-computer) for what other devices start or set.)
- **Pinning base images by digest** in `hub/Dockerfile` and `deploy/compose.yaml`.
- **What the trial left open** ([the trial](trial.md#what-it-found-2026-12-23)), with the audit of all packages.

Report a vulnerability: see `SECURITY.md`.
