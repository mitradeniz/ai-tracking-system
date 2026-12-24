<div align="center">

<img src="docs/images/matrix.svg" width="100%" alt="AI TRACKING SYSTEM in white block letters over falling code rain, with the logo (the Eye of Ra and a sprayed .ai whose a is a circled A) and a glider; a line types itself: the plan is the program, the agents are the processes, you are root.">

# AI Tracking System

**Mission control for a swarm of AI coding chats.**
Local. Masterless. Watched over by Ra.

![version](https://img.shields.io/badge/version-0.3.0-f5f4ef?style=flat-square&labelColor=111111)
![platforms](https://img.shields.io/badge/macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-desktop-f5f4ef?style=flat-square&labelColor=111111)
![agents](https://img.shields.io/badge/runs-Codex%20%C2%B7%20Claude%20Code%20%C2%B7%20Copilot%20%C2%B7%20Antigravity-f5f4ef?style=flat-square&labelColor=111111)
![local first](https://img.shields.io/badge/runs%20on-127.0.0.1-8fcfa6?style=flat-square&labelColor=111111)
![no telemetry](https://img.shields.io/badge/telemetry-none-8fcfa6?style=flat-square&labelColor=111111)
![ethos](https://img.shields.io/badge/%E2%92%B6-no%20masters%2C%20just%20agents-f5f4ef?style=flat-square&labelColor=000000)

**English** · [Türkçe](README.tr.md)

</div>

```text
$ cat /etc/manifesto
  no masters. just agents.     every chat runs in its own session. you write the plan, not the orders.
  follow the green task.       green = everything it waits for is done and its chat is free. send it.
  the board knows.             every task says why it waits. every problem comes with its fix.
  sleep. ra keeps watch.       an AI CLI answers, approves and re-plans while you are away.
  you speak, ra goes quiet.    write to a chat yourself and its task is yours until you hand it back.
  127.0.0.1 by default.        no account. no telemetry. the plan is a file you commit.
  a phone? your own hub.       a small server of yours carries it, closed. it cannot read a word.
```

<details>
<summary><b>Contents</b></summary>

- [The Eye Watch](#-the-eye-watch)
- [The loop](#-the-loop)
- [What's inside](#-whats-inside)
- [Jack in](#-jack-in)
- [Updates](#-updates)
- [First run](#-first-run)
- [Chats that run themselves](#-chats-that-run-themselves)
- [When it breaks](#-when-it-breaks)
- [On your phone](#-on-your-phone)
- [How it works](#-how-it-works)
- [Reporting from a chat](#-reporting-from-a-chat)
- [Make it yours](#-make-it-yours)
- [Commands](#-commands)
- [Where your data lives · Security](#-where-your-data-lives--security)
- [FAQ](#-faq)
- [Down the stack](#-down-the-stack)
- [Roadmap](#%EF%B8%8F-roadmap)
- [License](#-license)

</details>

## 👁 The Eye Watch

`>_ sleep. ra keeps watch.`

<img src="docs/images/ra.svg" width="100%" alt="THE EYE WATCH: the logo, the Eye of Ra over a sprayed .ai, in white on a black glass disk over falling code; a terminal lists what it watches: Codex building T-07, CI queued for T-12, Claude asking about T-09, T-04 approved and merged, T-11 with you while Ra stays quiet.">

Flip the **Manager** switch and hand the project to an AI CLI you choose — for the night, for the weekend, for the boring part. It is the manager; its eye is Ra.

**It never polls.** It sleeps until something moves — a report, a question, a run that ended — then wakes its CLI, decides and sleeps again.

**What it does while you are away**

- answers chats that wait, picks options on their questions, parks tasks that wait for others, sends failed ones again, folds work left for later into the plan
- answers a chat that asks for an approval while it watches what it started — merge the green PR while the other one's CI runs — and the watch goes on
- with *Full automation*: reviews finished work itself (the change and its checks), sends back what is not done, approves the rest
- with *Merge green PRs into main*: has a reviewed task's own chat merge its PRs when the checks are green
- with *Full authority*: decides as you would — grants the permissions chats need, moves tasks between chats, takes duplicates out, sets each chat's model and effort, decides what goes first, looks at the machine with read-only commands, stops what is really stuck
- **⚡ Optimize tokens & speed** has it go over the whole project once
- **🧭 Have the manager check** has it look at one task at once — finished but blocked, *Waiting for CI* with nothing running, its report lost — and put it where it really is: reviewed and approved, its chat told what to do, or left to you with what

**The eye.** While it runs, Ra floats above every app — drag it anywhere. It looks around while all is calm, spins up while the manager thinks, and turns red when something breaks. Click it and it projects a hologram:

- **what it does right now** — the task it looks at, its last step, a long command and why; **■ Stop** it any time
- **models at work** — every running chat, its task, its last step, its timer
- **what they watch** — *Waiting for CI*, *CI queued*, *Merging*, *Tests & build*, *Deploying*, *Device test*
- **progress**, **errors**, **latest news**, and what it **approved** and why
- **write to it** right there: "approve T-05", "tell Claude A to go on" — it acts and answers. Attach images; change or take back a message that waits; **■** stops the answer
- tabs when several projects run; a red **!** on the one that broke

Three skins: green hologram, the Eye of Ra in black glass, white liquid glass.

<img src="docs/images/eye.gif" alt="The Manager switch shows what the manager may do; Hand over to the manager is clicked and a green eye pops up over the board. Clicking it opens a cone of light and a hologram panel: 11% of the project done, three models at work with their tasks and timers, and the latest news" width="100%">

> [!IMPORTANT]
> **You speak, Ra goes quiet.** Write to a chat yourself — in its Terminal window or from the app — and its task is **With you**: Ra does not answer it, approve it, move it or stop it, and its report waits for you. Only asking how it goes (*"ne durumda?"*, *"status?"*) leaves it with Ra. Hand it back with **Hand to the manager** under its card, by telling the chat *"report to the manager"*, or by telling Ra; **👤 With you** in the header hands them all back at once.
>
> **Some keys never leave your hand:** payments, accounts, legal terms, publishing, deleting. **Autonomy for the work. Sovereignty for the human.**

More: [docs/agent-runners.md → The manager](docs/agent-runners.md#the-manager).

## ⚡ The loop

`>_ follow the green task.`

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/hero-light.png">
  <img src="docs/images/hero-dark.png" alt="The board: one lane per chat, black and white, the tasks that can be sent right now are green" width="100%">
</picture>

> [!TIP]
> A task turns **green** when everything it depends on is done and its chat is free. Send it — paste the prompt into that chat, or let a Codex / Claude Code / Copilot / Antigravity chat **run it by itself**. The chat reports back, the board moves, the next tasks turn green. If something breaks, the task gets a red **!** with a fix prompt ready to send.

<img src="docs/images/board.gif" alt="T-01 and T-02 are copied and marked sent, the chats report started and done, T-03, T-04 and T-05 turn green, then T-04 is sent and gets blocked with a reason" width="100%">

<details>
<summary>What happens in this clip</summary>

1. **T-01** and **T-02** are green: they depend on nothing and their chats are free.
2. Clicking a green task opens the drawer: **which chat** gets it and the **full prompt** — shared context, task, allowed paths, acceptance criteria and how to report.
3. **Copy prompt and mark as sent** puts the prompt on the clipboard; the task moves to *Sent*.
4. The chats report `started`, then `done`. **T-03**, **T-04** and **T-05** unlock and turn green.
5. **T-04** is sent and its chat reports `blocked` with a reason — the card says *Needs you* with the reason, and you get a notification.

</details>

Switch on **Auto-dispatch** and free chats start their ready tasks on their own; commands stream in, a chat asks, you answer from the drawer, finished work unlocks the next tasks:

<img src="docs/images/runners.gif" alt="Turning on auto-dispatch: Codex and Claude Code chats start their tasks, Claude waits for a reply, the reply is sent from the task drawer with the run's time, tool calls, context and tokens, and finished tasks unlock the next ones" width="100%">

<table>
<tr>
<td width="300"><img src="docs/images/floating.gif" alt="Floating window: one click sends T-02, T-03 and T-04 to their chats; live commands, timers, context use and a red ! for a task with problems" width="300"></td>
<td>

**The floating window** stays on top of every app — your editor, the Codex app, Claude — on every desktop:

- what each chat is doing, with its live command and timer
- what **needs you**: tasks to send, replies, approvals, problems (**!**)
- **one click** sends the next task, answers a chat, allows a refused step, stops a run
- views: overview, compact list, mini lanes

<kbd>⇧</kbd><kbd>⌘</kbd><kbd>F</kbd>, or from the sidebar.

</td>
</tr>
</table>

## ✨ What's inside

`>_ everything you need to run a swarm. nothing that phones home.`

| | |
| --- | --- |
| 🆕 **New project wizard** | Folder, chats (found among the AI CLIs on your machine) and a plan written by Claude Code or Codex — or by any AI with copy and paste, or by you. No JSON to write. |
| ✏️ **Plan editor** | Tasks, prompts, dependencies, allowed paths and acceptance criteria, edited in the app. |
| 🟢 **A board that knows what's next** | Tasks unlock when their dependencies are done and their chat has room; every other task says why it waits. |
| 🤖 **Chats that run themselves** | Codex CLI, Claude Code, Copilot CLI, Antigravity CLI, Cursor CLI, DeepSeek CLI or any command, in their own session, in your repository, streaming live. |
| ⚡ **Auto-dispatch** | Free chats pick up their most urgent ready task, up to *N* at once. |
| 👁 **Ra, the manager** | An AI CLI runs the project while you are away — [above](#-the-eye-watch). **🧭** on a stuck card has it check that task now. |
| 🖥️ **Computer use** | Claude Code chats can open in a Terminal window; the tracker reads it, answers its folder questions and types the next messages in. **🪟** on the card brings that window to the front. |
| ⏰ **Look at it later** | Hold a task back until a time; then it goes first. |
| 📋 **Proposed tasks** | Work a chat left for later becomes a proposed task: add it, ignore it, or fold them all into the plan. |
| ❗ **Problems in plain words** | What failed, was skipped or needs you — in your language, with a fix prompt and buttons for decisions. |
| ⏱️ **Run details** | Time, tool calls, tokens, turns, list price, context use — live. |
| 🪟 **Floating window** | The swarm on top of every app, one click to act. |
| 🧩 **Panels and layouts** | Build your own screens; black and white, colour only where status speaks. |
| 🔄 **One-click updates** | On macOS the app updates itself from your clone. |
| 📱 **Your phone** | An Android app shows what waits for you and takes your answer, over a small server of your own that cannot read it — [below](#-on-your-phone). Optional. |
| 🔌 **Works with any chat** | Chats you run by hand report over HTTP, a CLI, an inbox file, a pasted block or a hook. |

## 📦 Jack in

`>_ no account. just your machine.`

| You need | Why |
| --- | --- |
| **Node.js 22.12+** | To build the app. The installed app does not need it. |
| **git** | To clone and to update. On macOS: `xcode-select --install`. |
| An AI CLI *(optional)* | `codex`, `claude`, `copilot` or `gemini`, signed in, for chats that run themselves. Without one, chats work by copy and paste. |

**macOS — double-click install** (recommended):

```bash
git clone https://github.com/mitradeniz/ai-tracking-system.git
```

Open the folder in Finder and double-click **`install-macos.command`**. It installs the dependencies (the first run downloads Electron, ~150 MB), builds, packages the app for this Mac, puts **AI Tracking System** in Applications and opens it. `.aitrack` files open in the app.

> [!IMPORTANT]
> Keep the cloned folder — updates are built there. If macOS refuses the installer, **right-click → Open** once. The app is signed ad hoc on your own machine: it is meant for your computer, not for sharing as a download.

<details>
<summary><b>macOS disk image · Windows · Linux · from source</b></summary>

**Disk image:** double-click **`make-dmg-macos.command`** — it builds `release/AI-Tracking-System-<version>-<commit>-<arch>.dmg` and opens it; quit the app, drag it onto Applications.

**Windows and Linux:**

```bash
git clone https://github.com/mitradeniz/ai-tracking-system.git
cd ai-tracking-system
npm install
npm run dist        # installers in apps/desktop/release/ (.exe, .AppImage)
```

The builds are not code-signed; on Windows choose *More info → Run anyway*.

**From source, or in a browser tab:**

```bash
npm install
npm run desktop                                   # build and start the desktop app
npm run serve -- examples/landing-page.aitrack    # same UI in a browser, at the link it prints
```

`serve` prints a link with the control token, a new one each time it starts: open that one in the browser. A page without it shows no project.

</details>

## 🔄 Updates

`>_ git pull, but polite.`

<table>
<tr>
<td width="380"><img src="docs/images/updates.png" alt="Settings → Updates: this version, 3 new changes on GitHub with their commit messages, Check now, Update and restart, and the two automatic options" width="380"></td>
<td>

**On macOS the app updates itself.** When GitHub has something new, **↑ Update available** shows at the bottom of the sidebar: click it, read the new commits, **Update and restart**. It keeps working while the new version is built, then reopens with *"Updated to …"*. Projects, layouts, run settings and task status stay.

It checks when it opens and every 6 hours; it can also install by itself when no chat is running.

Commits that are only in your clone are not seen by the app: run `./install-macos.command` once.

</td>
</tr>
</table>

<details>
<summary><b>How it works · other ways · troubleshooting</b></summary>

There is no download server: the app updates the git clone it was installed from, with the same scripts you can double-click.

1. **Check.** `git fetch` in the clone; your branch is compared with the one it follows (usually `origin/main`). Nothing changes.
2. **Update.** `update-macos.command` runs in the background: `git pull --ff-only`, then `install-macos.command`.
3. **Rebuild and swap.** Locked dependencies, build, package, quit the app, replace it, open the new version.
4. **Report back.** Progress in `~/.aitrack/update-status.json`, output in `~/.aitrack/update.log`.

Only **fast-forward** updates: nothing is merged, rebased or overwritten, and local changes stop it (except a rewritten `package-lock.json`, which is restored). Running chats stop when the app restarts, so it asks first; interrupted runs go on with **Reply** or **Send**.

| Other ways | How |
| --- | --- |
| macOS | Double-click `update-macos.command`, or `npm run update:mac` |
| Windows / Linux | `git pull && npm install && npm run dist`, then install the new build |
| From source | `git pull && npm install && npm run desktop` |

| Message | What to do |
| --- | --- |
| *The app does not know which folder it was installed from.* | Double-click `install-macos.command` in your clone once. |
| *git was not found.* | `xcode-select --install` |
| *The clone has local changes.* | Commit or stash them (`git stash`), then update. |
| *Your clone and GitHub both have new commits.* | `git pull` in the clone, then update. |
| *The update failed: …* | Read `~/.aitrack/update.log`, fix the cause (often an old Node.js or no network), try again. |

</details>

## 🚀 First run

`>_ from an empty folder to a running swarm.`

<table>
<tr>
<td width="440"><img src="docs/images/new-project.png" alt="New project wizard, step 3: Create with AI here, Use another AI or Start empty; the plan written by Claude Code is shown as four tasks with their chats and dependencies before anything is saved" width="440"></td>
<td>

1. **+ New project** — a name, the folder (usually your repository's root) and the plan's language.
2. **Chats** — the wizard finds Claude Code, Codex, Copilot and Antigravity on your machine and suggests a team; rename them, say what each is good at, let them run themselves.
3. **Plan** — **Create with AI here** (a CLI writes the tasks, read-only in your folder), **Use another AI** (copy, paste, check), or **Start empty**. You see the tasks and what they wait for before anything is saved.
4. **Send the green tasks** — **Send ▶**, **Copy prompt and mark as sent**, or **Auto-dispatch**.
5. **Watch.** Chats report `started`, `done`, `blocked`; **Needs you** collects what waits for you.

To try it first, open `examples/landing-page.aitrack`.

</td>
</tr>
</table>

<table>
<tr>
<td width="440"><img src="docs/images/task-editor.png" alt="Task editor: title, the chat that takes it, the chats that can also take it, the tasks it waits for (tasks that would create a cycle are disabled), prompts in order, instructions, acceptance, allowed paths, estimate and tags" width="440"></td>
<td>

**The plan is the program. Edit it live.** **+ Task** in the header or a lane; open a task → **Edit** to change who takes it, what it waits for (no cycles), its prompts, instructions, allowed paths and acceptance. **Prompts** opens the library. Every change is written back to the `.aitrack` file with its formatting kept, so the diff stays small.

</td>
</tr>
</table>

## 🤖 Chats that run themselves

`>_ no masters. just agents.`

Click a lane's **⚙ by hand** badge once, pick a CLI, and **Send** gives it the task directly.

| | |
| --- | --- |
| **Runs with** | Codex CLI · Claude Code · GitHub Copilot CLI · Antigravity CLI · Cursor CLI · DeepSeek CLI · any command. Installed CLIs are found with their versions. |
| **Model and effort** | Picked from each CLI's own list; **Default** leaves it to the CLI. |
| **Where** | The project's code folder, or a folder per chat (a git worktree when several chats edit code). |
| **Access** | Read only · edit files (default) · full access. Refused steps come on one card with **Allow and continue**. |
| **Computer use** | Claude Code on macOS: **Open in a Terminal window**. With Python 3 the tracker reads the window, answers its folder questions, puts its other questions on the task and types the next messages in. **🪟 Show window** brings it to the front with its tab chosen. |
| **Conversation** | One session that goes on, or a new one per task. |
| **Status** | *Started*, *done* from the report, **waiting for your reply** when it asks — answer with **Reply** (<kbd>⌘</kbd><kbd>↵</kbd>). A chat that watches what it started says what: *CI queued*, *Merging*, *Tests & build*… — and can ask at the same time: 🔴 *Awaits approval* (Ra answers) or 🟠 *Needs you*. A report it wrote another way is still read; one that cannot be read blocks the task with the reason. |
| **Stop and go on** | **Stop** anywhere; **Reply** or **Send** goes on where it stopped. |
| **Usage limits** | The task waits with the reset time; nothing new goes to that CLI; at the reset it goes on by itself. |
| **Your own sessions** | A one-line hook for Claude Code and Codex moves the board while you work in a session you opened yourself. |

> [!IMPORTANT]
> The CLIs run on your machine with **your own sign-in and plan**. Run settings stay in `~/.aitrack/runners.json`, never in the project file; the tracker answers only to the app's control token, so a shared `.aitrack` file or a web page cannot start anything.

Everything else: **[docs/agent-runners.md](docs/agent-runners.md)**.

## ❗ When it breaks

`>_ when it breaks, it says so. in your language.`

<table>
<tr>
<td width="380"><img src="docs/images/problems.png" alt="Task drawer: two problems the chat reported in plain words, each with a fix prompt, and the run's time, tool calls, context and tokens" width="380"></td>
<td>

**Problems, in plain words.** What a chat could not do, skipped or needs from you gets a red **!** on cards, lanes, *Needs you* and the floating window. Each comes with a **fix prompt** — edit, copy or send it in one click. A decision comes with the chat's options as buttons. Refused steps come on one card that says what each does and how risky it is, with **Allow and continue**. Mark a problem **Resolved** or **Ignore** it.

**Run details.** Time, tool calls, tokens, turns, list price and how full the context is.

**Your own prompts.** Add instructions when sending, write to a chat at any time, keep the ones you reuse under **My prompts**.

</td>
</tr>
</table>

## 📱 On your phone

`>_ leave the desk. keep the swarm.`

An **Android app** shows what waits for you and takes your answer. Between it and your computer is the **hub**: a small server that you run yourself. No Google push, no other service. All of this is optional: without a hub the app works as it always did.

<img src="docs/images/phone.png" alt="Four screens of the phone app with the example project: the eye with a question and its options as buttons; the task with that question, why it waits and what its chat wrote; the project's board; the conversation with the manager" width="100%">

- **What waits for you** is under the eye: the question, its options as buttons, the recommended one filled. Approve finished work, or send it back in words.
- **Every project and task**: what its chat wrote last, write to it, look at it later, bring its window to the front on the computer, stop it.
- **The manager**: the same conversation as in the eye, with images from the camera or your photos.
- **Notifications** while the app is closed, if you want them. The lock screen says only that something waits.
- **Stop everything**, on every computer that can be reached.

```mermaid
flowchart LR
    subgraph home["Your computers"]
      D["🖥️ Desktop app<br/>chats · board · Ra<br/>decides which device it obeys"]
    end
    subgraph server["Your server"]
      H["Hub, behind Caddy (HTTPS)<br/>passes on what it cannot read"]
    end
    subgraph hand["Your hand"]
      P["📱 Android app<br/>its keys stay on the phone"]
    end
    D -- "board, conversation, results" --> H
    H -- "board, conversation, results" --> P
    P -- "commands: answer, write, stop" --> H
    H -- "commands" --> D
```

The AI chats and the manager run on your computers, never on the server. Everything on the arrows is signed by the device that sent it and closed for the devices you approved.

### Set it up

| You need | |
| --- | --- |
| **A server and a domain name** | Any Ubuntu 24.04 server with 1 GB of memory: at AWS Lightsail about 7 dollars a month. |
| **The desktop app** | [Installed](#-jack-in) on your computer. |
| **An Android phone** | Android 12 or newer, and a USB cable that carries data. The app is in no store: you build it and put it on the phone. |
| **To build it** | A Mac or Linux terminal, JDK 17 or newer and the Android SDK with platform 37.1. [Android Studio](https://developer.android.com/studio) installs both. |

**1 · The hub.** Create the server with these lines as its launch script, with your own name in place of `hub.example.com`, or run them on it as root. Without a name the script stops and changes nothing:

```sh
#!/bin/sh
export HUB_HOST=hub.example.com
curl -fsSL --retry 10 --retry-all-errors -o /root/aitrack-setup.sh \
  https://raw.githubusercontent.com/mitradeniz/ai-tracking-system/main/deploy/server-setup.sh &&
  bash /root/aitrack-setup.sh
```

Point a DNS `A` record with that name at the server's address, open its ports 80 and 443 to everyone, and SSH only to yourself. After 5 to 10 minutes `https://hub.example.com/v1/health` answers `{"ok":true,…}`; if the DNS record came later than the hub, run `sudo docker restart aitrack-caddy-1` once. On the server, `sudo aitrack-hub-code` prints the code for your first device; it works once. Every click at Lightsail, updates and backups: [docs/cloud/deploy.md](docs/cloud/deploy.md).

**2 · Your computer.** In the desktop app: **Settings → Cloud → Open**. Type the hub's address (`https://hub.example.com`), a name for this computer and the setup code, then **Connect**. The screen now shows this computer's own code.

<img src="docs/images/cloud.png" alt="Settings → Cloud: connected to the hub, the code of this computer, the field to approve a device, and the approved phone in the list of devices" width="560">

**3 · Your phone.** You sign the app with a key of your own. Make it once; it asks for a new password. Keep the file and the password safe and out of the repository ([how](mobile/README.md#on-your-own-phone)):

```bash
umask 077
mkdir -p "$HOME/aitrack-phone-key"
"$JAVA_HOME/bin/keytool" -genkeypair -storetype PKCS12 -keystore "$HOME/aitrack-phone-key/phone.p12" \
  -alias phone -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=AI Tracking System"
```

Build the app and sign it; the signing tool asks for that password:

```bash
git clone https://github.com/mitradeniz/ai-tracking-system.git
cd ai-tracking-system/mobile
./release.sh "$HOME/aitrack-phone-key/phone.p12"
```

Turn on USB debugging on the phone, plug it in ([how](mobile/README.md#on-your-own-phone)) and install:

```bash
adb install -r androidApp/build/outputs/apk/release/androidApp-release.apk
```

> [!IMPORTANT]
> **Now turn USB debugging off again, before you pair.** While it is on, a program on a computer that the phone allows can read its screen and press its buttons. `adb devices` must not name the phone any more.

An app signed with another key, such as a debug build from before, has to be uninstalled first, and the phone is then [paired anew](mobile/README.md#changing-the-key).

If Gradle finds no Java or no SDK: `JAVA_HOME` is Android Studio's own Java (on a Mac `/Applications/Android Studio.app/Contents/jbr/Contents/Home`), `ANDROID_HOME` the SDK (on a Mac `~/Library/Android/sdk`), and `adb` is in its `platform-tools`.

Open **AI Tracking System** on the phone. Under *Hub address* type **your** hub's address. Type the computer's code and press **Connect**. Now type the phone's code on the computer, under **Approve a device**, leave *That device is a computer* unticked, and press **Approve**. The eye opens. Take each code only from the screen of the device it belongs to.

<details>
<summary><b>See it first, without a server</b></summary>

With [Go](https://go.dev/dl/) on your computer, the hub runs there and an Android emulator on the same computer (Android Studio has one) reaches it:

```bash
git clone https://github.com/mitradeniz/ai-tracking-system.git
cd ai-tracking-system
(cd hub && go run . -data /tmp/aitrack-hub)       # leave it running; the setup code is in /tmp/aitrack-hub/setup-code
```

In a second terminal, in the same folder:

```bash
npm install && npm run desktop:test               # the test version: data of its own, only the example project
```

And in a third one, with an emulator running. The debug build is for trying only: the app from step 3 takes nothing but https, and this one does not belong on the phone you use:

```bash
cd ai-tracking-system/mobile
./gradlew :androidApp:assembleDebug
adb install -r androidApp/build/outputs/apk/debug/androidApp-debug.apk
adb reverse tcp:8080 tcp:8080
```

Then connect the computer (step 2) and pair the app as at the end of step 3, with `http://localhost:8080` as the hub's address on both. It works for as long as the hub runs.

</details>

### Security in short

- **The hub cannot read** your tasks, conversations, images or commands: they are encrypted for the devices you approved (P-256, AES-256-GCM).
- **The hub cannot give orders.** Your computer does only what a device it trusts has signed, once, and nothing older than five minutes. Trust comes from the code you typed, never from the hub.
- **A lost phone** is taken out on the computer (**Revoke**). The key it signs with cannot be copied off the phone, and what is written afterwards is closed without it.
- **Risky things ask for a finger.** Giving a chat a right and letting a device in or out take the computer, or a second key on the phone that wants your fingerprint each time. A message to the manager can be sent with it too, and then counts like one written at the computer.
- **What the hub does see**: device names, project ids, when and how much is sent, and from which address.
- **What this does not stop**: a chat with full access runs as you, and could take your computer's keys.
- **How far to trust it**: **no security expert has reviewed it.** A separate AI chat did, in four rounds in December 2026. What it rated critical, high or medium is closed; some small points are still open, and [written down](SECURITY.md#how-far-to-trust-it).

More: [docs/cloud/security.md](docs/cloud/security.md) · [the protocol](docs/cloud/protocol.md).

### What was tried, and what was not

| | |
| --- | --- |
| **These steps** | Followed from an empty folder on 23 December 2026: the server's script on a fresh Ubuntu 24.04 in a container, with a certificate of its own instead of a public one; the way without a server with the desktop app's test version on a Mac and an Android 15 emulator. Making the key, `release.sh`, installing over another key and opening the app came later, on the same day: on a Mac and that emulator, with throwaway keys. |
| **A real phone** | A Xiaomi with Android 12 and a real server: pairing, answering, writing to the manager with an image, stopping, changing networks, notifications with the phone locked. [The whole list](mobile/README.md). |
| **When things go wrong** | [Eleven scenarios](docs/cloud/trial.md) with a real hub: it dies, the computer sleeps, clocks are wrong, the network is slow, a disk is full, a command comes twice. |
| **Not tried** | A computer with Windows or Linux on the hub, beyond the automatic tests. A Mac that really sleeps (the trial stands in for it). The way over Tailscale. The phone app with a screen reader, and its use of the battery over a night. The signed release build with a real hub and on a real phone (the phone above had a debug build), and `release.sh` on Linux. |
| **Not there yet** | An iPhone app: its code has never been compiled. One board for several computers: today each has its own, and they agree on who manages. |

## 🧭 How it works

`>_ the plan is the program. the agents are the processes. you are root.`

```mermaid
flowchart LR
    F["📄 .aitrack file<br/>chats · tasks · dependsOn · prompts"] --> T
    subgraph T["Local tracker · 127.0.0.1:4317"]
      direction TB
      G[task graph] --> B[board state]
      L[(event log)] --> B
    end
    T --> UI["🖥️ Desktop app<br/>panels · floating window · Ra"]
    UI -- "copy prompt & mark sent" --> C["🤖 AI chats<br/>Claude · Codex · Copilot · Antigravity · you"]
    T -- "Send ▶ runs the CLI" --> C
    C -- "started / blocked / done / issues" --> L
```

1. **Plan.** A `.aitrack` file: the chats, the tasks and what they really wait for, the prompts. Write it by hand or [let an AI write it](docs/authoring-with-ai.md).
2. **Open.** The app checks it (unknown ids, cycles, missing prompts) and lays it out as a graph.
3. **Dispatch.** By hand, with **Send ▶**, or with **auto-dispatch**.
4. **Track.** Every report is an event in a log; the board is its replay. Lose the board, keep the log, lose nothing.

<details>
<summary><b>Task lifecycle</b></summary>

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Waiting
    Waiting --> Ready: dependencies done
    Ready --> Sent: send
    Sent --> InProgress: started
    InProgress --> Blocked: blocked / waiting for your reply
    Blocked --> InProgress: you reply
    InProgress --> Review: done (approval on)
    InProgress --> Done: done
    Review --> Done: approved
    InProgress --> Failed: failed
    Failed --> Ready: reopen
    Done --> [*]
```

| State | Meaning |
| --- | --- |
| Waiting | Some dependencies are not done yet. |
| Ready / **Send now** | Dependencies done and a chat has room. Green. |
| Sent | Given to a chat; not started yet. |
| In progress | The chat reported `started` or `progress`, or its run is producing output — or it watches what it started (*CI queued*, *Merging*…). |
| Blocked | The chat waits for something, or asks you (*waiting for your reply*). |
| In review | Waiting for approval — yours, or Ra's when you let it. |
| Done | Unblocks what waits for it. |
| Failed | The chat gave up, with a reason. Reopen it to send it again. |

</details>

The file format: [docs/file-format.md](docs/file-format.md) · JSON Schema: [`schema/aitrack.schema.json`](schema/aitrack.schema.json) · `npm run validate -- path/to/project.aitrack`.

## 📡 Reporting from a chat

`>_ information wants to be tracked.`

Every prompt ends with a short **REPORTING** section, so chats know how to report:

| Channel | When |
| --- | --- |
| **Command** `~/.aitrack/tell report '{…}'` | The chat runs on your machine. |
| **CLI** `aitrack-report --task T-03 --status done` | Same, with a fallback to the inbox. |
| **Inbox file** `.aitrack/inbox/<task>-<status>-<ms>.json` | The chat is in a sandbox that cannot reach localhost. |
| **Paste** an ` ```aitrack-report ` block | Cloud chats that cannot reach your disk. |
| **Run output** | Chats that run themselves: read automatically. |
| **Hooks** | Claude Code and Codex sessions you open yourself. |

A report can list **problems** with fix prompts, `waitingFor` other tasks, `followUps` for later and `choices` for a decision:

```json
{
  "task": "T-05",
  "status": "done",
  "summary": "Signup endpoint with rate limiting",
  "issues": [
    { "title": "Email sending not tested", "kind": "needs-you",
      "fix": "SMTP settings are now in .env.local. Send a test signup and report again." }
  ]
}
```

Details: [docs/agent-reporting.md](docs/agent-reporting.md).

## 🎨 Make it yours

`>_ your board. your rules.`

<img src="docs/images/customize.gif" alt="Customizing the Overview layout: adding a chat lanes panel, changing the accent, switching between the light and dark themes, folding the sidebar into a rail" width="100%">

**Panels** (ready to send, chat lanes, flow, list, needs you, activity, progress) you add, drag, resize and filter by chat · as many **layouts** as you like · **theme** dark, light or system, accent, density, text size, glass · **English** or **Türkçe** · pinned and ordered **projects** · a sidebar that folds into a rail.

| Keys | Action |
| --- | --- |
| <kbd>⌘</kbd><kbd>B</kbd> | Fold the sidebar |
| <kbd>⇧</kbd><kbd>⌘</kbd><kbd>F</kbd> | Floating window |
| <kbd>⌘</kbd><kbd>O</kbd> | Open a `.aitrack` file |
| <kbd>⌘</kbd><kbd>↵</kbd> | Send the reply in the task drawer |
| <kbd>Esc</kbd> | Close the drawer or a dialog |

On Windows and Linux, <kbd>Ctrl</kbd> instead of <kbd>⌘</kbd>.

## 🧰 Commands

`>_ for the terminal natives.`

| Command | What it does |
| --- | --- |
| `npm run desktop` | Build everything and start the desktop app. |
| `npm run serve -- [files…]` | Tracker and web UI on `127.0.0.1:4317` (`--port`, `--data-dir`). |
| `npm run dev:web` | Development: tracker with reload plus the Vite dev server. |
| `npm run desktop:test` | The desktop app from this folder, beside the installed one, with [data of its own](docs/test-version.md). |
| `npm run dist` | Installers with electron-builder. |
| `npm run install:mac` / `npm run update:mac` | The installer / updater, from the terminal. |
| `npm test` · `npm run typecheck` · `npm run test:hub` | Tests (Vitest), TypeScript checks, the hub's tests (Go). |
| `npm run validate -- <files…>` | Validate `.aitrack` files. |

Environment: `AITRACK_PORT` (`4317`), `AITRACK_DATA_DIR` (`~/.aitrack`), `AITRACK_SERVER` (reporter CLI).

<details>
<summary>Repository layout</summary>

```text
packages/core       file format (zod), task graph, board logic, prompts — no I/O
packages/server     local tracker: event log, inbox, agent runners, hooks, the manager, HTTP API, SSE
packages/ui         React UI: panels, layouts, floating window, Ra; English and Turkish
packages/reporter   aitrack-report CLI for agents, zero dependencies
apps/desktop        Electron shell: windows, floating window, the eye, in-app updates
hub/ deploy/        the hub (Go, standard library only) and what puts it on a server
mobile/             the Android app (Kotlin, Compose Multiplatform)
protocol/           examples that the TypeScript, Go and Kotlin code are all tested against
schema/ examples/ scripts/ docs/
```

</details>

## 💾 Where your data lives · Security

`>_ 127.0.0.1 by default. reports are data. data never runs.`

| What | Where |
| --- | --- |
| The plan | Your `.aitrack` file, in your repository |
| Task status (event log) | `~/.aitrack/events/` |
| Run settings, run output, the manager's log | `~/.aitrack/runners.json`, `~/.aitrack/runs/`, `~/.aitrack/manager/` |
| The app's key (each start's control token is made from it); the key for reports and hooks | `~/.aitrack/app-key`; `~/.aitrack/chat-key` |
| The hub's address, the devices you trust | `~/.aitrack/cloud/`, only when you connect a hub; on a Mac the keys are in the Keychain |
| Layouts, appearance, saved prompts | Inside the app, on this computer |

- The tracker listens on **127.0.0.1 only**, refuses foreign `Host` headers and cross-origin writes. Update checks talk to GitHub through `git`, and the AI CLIs you start talk to their own providers; nothing else goes out unless you connect a hub.
- **With a hub** the app calls your server, nobody calls in: [what is closed, and what the hub still sees](#security-in-short).
- Reading your projects, starting agents and every change need the **control token**; reports and hooks have a key of their own that opens nothing else. Run settings never go into project files.
- Reports are data: they change task status and are shown as text, never executed.
- Never put secrets in `.aitrack` files or reports — the file is meant to be committed.

More: [SECURITY.md](SECURITY.md).

## ❓ FAQ

`>_ the usual suspects.`

<details>
<summary><b>Does it talk to Claude or Codex for me?</b></summary>

Yes, if you want: a chat set to run by itself is started through its official CLI, with your sign-in, and you reply from the app. Chats you run by hand keep working with copy and paste. See [docs/agent-runners.md](docs/agent-runners.md).

</details>

<details>
<summary><b>Do I have to write JSON?</b></summary>

No. **New project** writes the file, and tasks, prompts and chats are edited in the app. It stays readable JSON for pull requests.

</details>

<details>
<summary><b>Will Ra answer a chat I am talking to?</b></summary>

No. Once you write to a chat yourself, its task is **With you** until you hand it back — with **Hand to the manager** under its card, by telling the chat *"report to the manager"* or *"continue with the manager"*, or by telling Ra. Just asking *"status?"* or *"ne durumda?"* does not take it: Ra waits until the chat has answered you, then goes on.

</details>

<details>
<summary><b>I use Claude in the desktop app. Does Send open a chat there?</b></summary>

No. **Send** runs the `claude` CLI (Claude Code) in the project's folder with the same account. Keep a desktop-app chat *by hand*: copy the prompt in one click and add the hook so the board still moves.

</details>

<details>
<summary><b>A chat stops at "permission denied" or "working folder not found".</b></summary>

*Permission denied:* its access level did not allow a step — the problem lists each refused step with **Allow and continue**. *Working folder not found:* the plan names a code folder that is not on this computer — **Create the folder** or pick another in **Project settings → Code folder**.

</details>

<details>
<summary><b>Do I need the hub? Can you see my projects?</b></summary>

No, and no. Without a hub the app works as it always did, on this computer. The hub is only for the phone and for further computers, it runs on a server of yours, and we run none for you. What passes through it is closed for the devices you approved.

</details>

<details>
<summary><b>My chat runs in the cloud and cannot reach localhost.</b></summary>

Use the inbox file, or paste the `aitrack-report` block every prompt asks the chat to end with.

</details>

## 🐇 Down the stack

`>_ from a switch to a swarm. the same argument all the way up.`

<details>
<summary><b>Every layer of computing taught one lesson about power. This app is put together from them.</b></summary>

**`0x00` · the switch** — A transistor is a door, open or shut. It means nothing and obeys nothing. Underneath, everything on this board is that small: a task is *waiting*, *ready* or *done*, and the green you see is a gate that just opened.

**`0x01` · the order**

```asm
wait:   mov   rax, [task.status]
        cmp   rax, DONE
        jne   wait              ; the first supervisor: ask. ask. ask again.
```

The first supervisor was a busy-wait. Ra does not poll: it sleeps until something changes.

**`0x02` · the pipe**

```sh
$ ready_tasks | xargs -P "$free_chats" -n 1 send    # roughly what auto-dispatch does
```

Nobody rules a pipeline. Every chat runs in its own session, its own folder, its own CLI, and talks to the board through one narrow pipe: the report.

**`0x03` · the log**

```text
03:15:58  T-07  dispatched  codex-a
03:41:22  T-07  blocked     "staging or prod?"
03:42:10  T-07  done        PR #42
```

The truth is not the state but the story of how it got there. The board is only the log's replay.

**`0x04` · the loopback** — `inet 127.0.0.1` ◀ the only address it listens on. No account, no telemetry. For the phone it calls out to your hub; nothing calls in.

**`0x05` · the commons** — The plan is source: one JSON file in your repository, readable, diffable, forkable. Whoever has the file has the project.

**`0x06` · the weights** — Then the switches learned to write. A tool that talks back needs another kind of control: not orders, but a plan, a log and a clear way to say *no*.

**`0x07` · the swarm**

```text
[codex-a]   ▶ T-07  building            [claude-b]  ⏸ asks: "which bucket?"
[copilot]   ✓ T-04  done                [claude-ci] ⏳ CI queued · mac-mini
[ra]        👁 wakes · answers claude-b · puts T-09 first · sleeps
```

Many minds, one plan, no master. **Autonomy for the work. Sovereignty for the human.**

**`0xFF` · return** — `switch ─▶ order ─▶ pipe ─▶ log ─▶ loopback ─▶ commons ─▶ weights ─▶ swarm ─▶ you`. Power works best at the edges. Run it on your own machine.

</details>

## 🗺️ Roadmap

`>_ the swarm keeps growing.`

- [x] Chats that run themselves, auto-dispatch, hooks
- [x] Problems with fix prompts, run details, your own prompts
- [x] Ra: the manager, its eye, full authority, *With you*
- [x] Computer use in Terminal windows, usage limits, look at it later
- [x] One-click updates on macOS, new project wizard, plan editor, disk image
- [x] Show window, have the manager check, watch and ask at once
- [x] The phone: an Android app over a hub of your own, end-to-end encrypted
- [ ] Several computers on one board (0.4.0)
- [ ] The phone app on an iPhone
- [ ] Signed and notarized releases on GitHub Releases (no clone, no Node.js)
- [ ] One-click updates on Windows and Linux
- [ ] Update channels: `stable` and `beta`

## 📜 License

`>_ take it. change it. share it. just don't sell it back as a rival.`

[Functional Source License 1.1, ALv2 Future License](LICENSE.md) (`FSL-1.1-ALv2`). You may use, read, change and share the app and the hub, also at work and for your clients. You may not offer them to others as a commercial product or service that competes with this one. Each version becomes [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) two years after its release. The license's text is what counts, not this summary.

---

```diff
+ ░▒▓█ EOF █▓▒░
+ while (alive) { plan(); dispatch(); report(); sleep(until_something_changes); }
```

<div align="center">

<sub>Ⓐ ░▒▓ built by humans and their agents, for agents and their humans ▓▒░ Ⓐ</sub>

Version 0.3 · the file format is versioned and stays backward compatible within a major version · [License](LICENSE.md): [FSL-1.1-ALv2](https://fsl.software) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

</div>
