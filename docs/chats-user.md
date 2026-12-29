# A macOS user of their own for chats

Chats run as you today: a chat with full access can read whatever you can. This is the design for
running them as another macOS user, so that macOS itself keeps them out of your files.

It is **off unless you turn it on, for one project at a time**, and can be taken back. While it is
off, nothing changes. What is built and what was tried is in [State](#state).

## What it is for

| Somebody or something | Today | With a user of their own |
|---|---|---|
| A chat that was tricked by a page, an issue or a package reads your files (`~/Documents`, `~/.ssh`, browser data, other projects) | possible with full access | macOS refuses: they are another user's |
| It reads the tracker's own key (`~/.aitrack/app-key`), approves its own requests, changes its access | possible with full access | macOS refuses |
| It uses your Keychain, your clipboard, your screen, or has another app of yours do something | possible | it is not in your login session |
| It ends or looks into your programs | possible | macOS refuses |
| It reads or changes the work of **another chat** that runs as the same user | possible | **still possible**: the chats share one user |
| It pushes with its GitHub sign-in, sends what it can read over the network | possible | **still possible**: give that sign-in few rights |
| It writes code that **you** run later, as you | possible | **still possible**: see [What stays open](#what-stays-open) |

## How it works

```
 you (your user)                            the chats' user (aitrack-chats)
 ───────────────                            ───────────────────────────────
 the app ── starts ──> as-chats ══ socket ══> the starter ── starts ──> claude, codex, …
 Terminal ─ relay ───> as-chats ══ socket ══> (launchd)
```

The manager has a [third user](#the-manager-and-the-short-jobs), reached the same way.

Two small programs (`macos/chats-user`), both owned by root, so neither you nor a chat changes them by accident:

- **The starter** is a launchd service that runs as `aitrack-chats` (never as root). It takes a
  program, its arguments, a folder and a few variables, and starts it as itself.
- **`as-chats`** is what the app starts in the place of the chat's program. It hands over its input and
  output, passes signals on, and ends with the same exit code. So the app reads, stops and counts a
  chat as before.

**Who may ask the starter.** Its socket is made by launchd, belongs to you and has mode 0600: only you
(and root) can open it. The starter also asks the system who is at the other end and refuses everybody
but you. A chat cannot use it to get anything it does not have already.

**Why not `sudo -u`?** It needs less code, but the program it starts stays in your login session: it can
still look for your clipboard, your apps and the screen, and in a window it would share your terminal
and could type into it. A service that launchd starts was never in that session.

**Why no root part?** Nothing here needs root once it is set up. A helper with root rights would be a
better target than what it protects.

### The code folders

A chat's folder has to be open to both of you, and your home folder must stay shut. So the chats' code
does **not** stay in `~/Documents`: each project gets a clone of its own in

```
/Users/aitrack-chats/Projects/<project>
```

The folder carries an access list that gives you and the chats all rights to whatever is made in it.
You open it in your editor and in Finder as usual.

Opening a path through your home folder instead was considered and refused. `~` is shut to others today
only because its own rights say so; much in it is readable by everybody (`~/.gitconfig`, parts of
`~/.claude` and `~/.codex`). One right to pass through `~` would open all of that.

- **The new user is not in the group `staff`.** macOS puts every new user there, and home folders are open
  to it. The setup gives this one a group of its own, and stops if your home folder can be entered by
  everybody.
- **Other folders** you allowed for a chat, and the plan's folder, are given to it only when the chats'
  user can open them. The run's log names those left out.
- **A file moved in from elsewhere** keeps its old rights: copy it instead.

### git and gh

- Chats have their own `~/.gitconfig`, and their own sign-in. A **fine-grained token** for the
  project's repository alone (contents and pull requests) is enough; protect `main` on GitHub.
- **Do not add these folders to git's `safe.directory`.** Git refuses to work for you in a repository that
  belongs to another user, and that is a protection: its settings and hooks can start programs, and a chat
  can write them. Use `as-chats -- git …`, or a clone of your own that pulls from GitHub.
- **The app asks git and gh as the chats' user too**, through `as-chats`: for the branch and the CI results in the
  project's information, for whether this computer is ready to work together with your others, and to make a missing
  code folder. Nothing of yours goes along, no `GH_TOKEN` either; so gh has to be installed and signed in there. An
  address with a key in it goes in by the program's input, not among its arguments.
  - When that user cannot be asked, the app says what is missing and shows the older results. It does not ask as you.
  - The information is read from the folder the chats work in, when the project's code folder is still your own clone.
  - What git and gh say is then the word of a user the chats share: a chat could make it say something else. Look at
    GitHub itself before you count on a green result.

### The manager and the short jobs

The manager reads what chats write and then decides: it approves work, answers questions and, with *full authority*,
gives chats rights. The short jobs read the same: writing a plan from this code folder, splitting work between computers,
adding follow-ups to the plan. If they shared a user with the chats, a chat could change the manager's program, its
settings or the files it is given, and have its own work approved. So they run as a **third user**, `aitrack-manager`:

```
 you ── as-chats ───> starter ──> the chats            (aitrack-chats)
  └──── as-manager ─> starter ──> manager, short jobs  (aitrack-manager)
```

It is the same starter a second time, with a socket of its own that only you can open. Neither user can ask the
other's, sign in as it, or end its programs.

| | the chats' folders in `Projects` | what the manager is given | the manager's home: program, settings, sign-in | your files, the app's folder and key |
|---|---|---|---|---|
| a chat | read and write | nothing | nothing | nothing |
| the manager | **read only** | read only | its own | nothing |

- **Without that way nothing starts.** Neither you nor the chats' user takes its place: the manager's log, or the screen
  that asked, says what is missing. *Own user* can be turned on only when both users are there.
- **For each look the manager gets copies of what it is shown**: the plan as the app read it, the logs of the runs and
  windows at work now, the images of your messages. They lie in `for-manager`, where it may read and not write and the
  chats see nothing, and go when the look ends. A look the app's end cut short leaves them until the app starts again.
- **It never starts in a folder a chat can write in.** An AI program takes settings from the folder it starts in, and some of
  them start programs. So it starts in an empty folder in `for-manager` and is told where the code lies. Claude Code
  would also take skills, commands and agents from the folders it may read: it is started with its own user's settings
  alone (`--setting-sources user`).
- **It reads the plan's folder when that user can open it.** Documents beside a plan in your home folder are not read.
- The new-project assistant runs as that user when the folder you choose is one these chats work in, or lies
  inside or above it. For any other folder it runs as you, as before.

**git.** The manager looks at commits before it approves. git refuses to work for it in the chats' repositories, as it
refuses for you, and `safe.directory` would undo a protection. So the app carries the history over:

1. The chats' user is asked which branches there are, and packs the commits that the manager does not have yet
   (`git pack-objects`).
2. The app passes that pack on, and the manager's user takes it into a bare repository of its own, in its home
   (`git index-pack`, `git update-ref`). This is what git does with everything it fetches: the pack is data, each object's
   name is computed again from its content, and it may not be larger than 1 GB.
3. The manager works there with `git log`, `git diff` and `git show` alone, and is told which folder is at which commit.

No setting, hook or attribute of the chats' repository is read as the manager. Of its address the manager is told
only the host and the name, for `gh`. What is **not** in the copy is work that is not
committed: the manager reads those files as they are, but has no `git status` or `git diff` for them. When a history cannot be
carried over, the manager is told so and why, and looks without it.

**Considered and refused:** `safe.directory` for the manager (a chat's settings would run programs as the manager);
setting `GIT_DIR`, which skips git's question and has the same effect; having the chats' user answer `git diff` for the
manager (a chat could make it say what it likes); a clone from GitHub alone (it does not have what is not pushed).

### Signing the AI programs in

Sign-ins are kept per user, so each program is signed in once more, by you, in a Terminal:

```bash
"/Library/Application Support/AITracking/as-chats" -- /bin/zsh -l
```

This opens a shell as the chats' user; `as-manager` in its place opens one as the manager's, which needs only the
manager's program, and `gh` if it is to look at pull requests (a token that can only read is enough). Install the programs that live in a home folder there (Claude Code does),
then sign in to each. It has no browser: open the address it prints in yours. The chats' user has no
login Keychain, so a program keeps its sign-in in a file in that home folder, which other chats can read.

No API key and no variable of yours goes along: `as-chats` passes only what the tracker sets for the
chat (`AITRACK_*`), the language and the kind of terminal.

**Conversations** are kept per user too. Turning this on starts new ones; turning it off brings back the
ones from before.

### Terminal windows

The window stays yours, in your Terminal, with the relay in it. Only what runs inside is the chats':
the starter makes a terminal of its own for it. So the tracker's messages, answers, *Show window* and closing
work as before, and the chat cannot open your terminal's device.

### Using the screen

**A chat with a user of its own cannot use your screen**, and that is the point: whoever controls the
screen controls everything you can do. Three ways:

1. A project whose chats need the screen stays with your user. This is what we do.
2. The chats' user logs in beside you (fast user switching) and its chats use that screen. It needs a
   password, and permissions you give there. Not planned.
3. Another Mac for such chats. Works today, with [several computers](cloud/README.md).

A project with a chat that opens in Terminal can be switched; computer use does not work in that window then,
and the window says so.

### Stopping

| | What happens |
|---|---|
| *Stop*, *Stop everything* | the signal goes to `as-chats`, which has the starter pass it to the chat's whole process group; after five seconds it is ended hard |
| `as-chats` is ended hard, or the app's Mac session ends | its connection closes; the starter ends that chat |
| the window is closed | its terminal is gone and its connection closes; the same |
| `as-chats --end-all` | ends **every** program of the chats' user, also one that left its group. Today there is nothing like it |
| *remove* | the service goes first, then everything of that user |

A chat could end the starter: both are the same user. It gains nothing by it, the starter has no rights
beyond the chat's, and launchd starts it anew. A chat that hides from *Stop* this way is ended by *remove*,
which works as root.

## Turning it on

1. **You** run the setup, once per Mac. It shows what it will do and asks for your password (`sudo`):

   ```bash
   bash macos/chats-user/setup.command
   ```

   It makes the hidden users `aitrack-chats` and `aitrack-manager`, each with a group of its own (no password: nobody
   can log in as them), their homes and `Projects`, and installs the programs and a launchd service for each. At the end it
   tries that neither can open your files or the other's, and that the manager can read in `Projects` and not write.
   It waits up to a minute for each service, and says so. If it ends with *Stopped* there, start it again.
   Running it again repairs; on a Mac set up before the manager had its own user it adds that one, and opens what lies in
   `Projects` to it for reading. `--dry-run` only shows the commands.
2. **You** sign the programs in (above), the manager's as the manager's user.
3. For one project: clone it into `Projects` with `as-chats -- git clone …`, choose that folder for its
   chats, and turn on *Own user*. The app first tries whether both starters answer and the folder opens to both users, and says what
   is missing. It refuses while a chat of the project works, and a repository that belongs to you (cloned without `as-chats`).
4. Try one small task. Then the next project.

Only the app at this Mac changes this setting: not the manager, a chat, another computer or the phone.

**If something is missing, no chat starts, and no manager.** A project with this on never falls back to your user, nor
the manager to the chats': the task or the manager's log says what is wrong instead.

## Taking it back

- **For a project:** turn the setting off and choose the old folder again. The old conversations go on.
  Push or copy what is in the clone first.
- **For the Mac:** `bash macos/chats-user/remove.command`. It ends everything of both users and removes the
  services, the programs, the users and their groups. **It keeps the home folders**, one with the code, both with sign-ins,
  gives them to you, and names them: deleting them is your decision. It needs `sudo`, as `/Users` belongs to root:
  `sudo rm -rf /Users/aitrack-chats /Users/aitrack-manager`. Sign the programs out before the removal (`claude auth logout` in each).

## What stays open

- **Code a chat wrote runs as you when you run it**: `npm test`, opening the folder in an editor that starts
  tasks, a double-click. Use `as-chats -- npm test`, or review first.
- **Chats are not kept apart from each other**: same user, same sign-ins.
- **What your account at the AI provider can reach comes along with the sign-in.** Signed in with your Claude account, a chat of the
  other user started with the connectors of that account too (seen on a Mac). macOS keeps your files from it, not what a connector
  opens, mail or documents for example. Turn off there what chats should not reach.
- **The manager can still be talked into something.** A chat cannot change the manager's program, its settings or what it
  is given, but the manager reads what the chats write: their reports, their files, their commits. A clever text there
  may mislead it. It is told that this is no instruction, it starts with rules that only let it look, and the app does no
  more than you let the manager do. Review what matters yourself.
- **What the manager reads may leave with its answer**, as with any AI program: also the files in `Projects`, which a chat
  may have put there.
- **What is open to everybody on this Mac** stays open to chats: `/Applications`, Homebrew, the *Shared* folder,
  `/tmp`, and services that listen on `127.0.0.1` without a password (a development database).
- **The network** is not limited.
- **A flaw in macOS** that gives a user root rights ends all of this. Keep the Mac updated.

For the [vault](cloud/vault.md): its service recognises chats by their user; the manager has another and is none of them.
The try with the real users on a Mac has shown that the person's files are closed to them ([State](#state)). **No real secret goes into the
vault before an independent person has reviewed it.**

## Steps

| | What | Changes for those who do not turn it on |
|---|---|---|
| 1 | this design | nothing |
| 2 | the starter, `as-chats`, setup and removal, with their tests | nothing: nobody starts them |
| 3 | the app: the setting, starting and stopping through `as-chats`, separate conversations | nothing |
| 4 | git and gh through `as-chats`, the manager and the short jobs away from your user | nothing |
| 5 | a user of the manager's own, through `as-manager` | nothing |
| 6 | the setup on a Mac, tried with the example project | done, [with what is left out](#state) |

### Later

The models of the sign-ins there; DeepSeek Harness (the app gives it its model in a file only you can read: refused for now).

## State

Built: the two programs, the setup and the removal (`macos/chats-user`), and the setting in the app (*Own user*, beside
*Saving*; `packages/server/src/runners/chats-user.ts`, `manager-user.ts`). The switch shows only on a Mac where the setup was run.

| Tried | How |
|---|---|
| Starting, input and output, exit codes, environment, stopping, windows | `packages/server/test/chats-user.test.ts`, both ends as one user |
| **Two real users**: the person's files, keys and programs are closed to a chat; nobody but the person is served; stopping; `--end-all` | `bash scripts/trial/chats-user/run.sh`, in a Linux container (2026-12-29) |
| The app with the example project: off, nothing changes; on, chats go through `as-chats`, are stopped there, and none starts as the person when that way is missing; off again, with the old conversations | `packages/server/test/chats-user-app.test.ts`, both ends as one user |
| git and gh of such a project: the branch and the results come, asked as that user; without the way nobody is asked, and why is said; off, as before | `packages/server/test/chats-user-git.test.ts`, both ends as one user, with a stand-in for gh |
| **Two real users and git**: it refuses the person, answers as the chats' user, and a program that a chat wrote in its settings never runs as the person | the same trial in a container (2026-12-29) |
| The manager and the short jobs: they start through `as-manager` with copies only, in an empty folder, without the app's key or a path in the data folder; stopped there; without the way none starts and why is shown; the commits carried over, later only the new ones; off, as before | `packages/server/test/chats-user-manager.test.ts`, all as one user, with a stand-in for Claude Code |
| **Three real users**, with the app itself: a chat cannot write or read the manager's program, settings, copies or starting folder, nor end it; the manager reads the chats' folders and commits and changes nothing, and opens neither the data folder nor the app's key; its service ended, it does not start as anybody else | the same trial in a container, `manager.ts` (2026-12-29); access lists of Linux in the place of those of macOS, and a stand-in for Claude Code |
| What Claude Code (2.1.358) takes from a folder it may read: skills, commands and agents, and none of them with `--setting-sources user`; that it runs `git -C` in the manager's repository, and refuses it elsewhere | the real program, as one user (2026-12-29) |
| launchd makes the socket for its owner only, starts the service on demand and again after it was ended hard; a chat at work goes on | on a Mac, with a temporary service of the person's own user (2026-12-29) |
| The access list of `Projects` with git | on a Mac, in a temporary folder |

**On a real Mac** (macOS 27.3, 2026-12-29, ATS-84-F2-F1), with the two users the setup made, the example project, a tracker of its
own started from the source, and Claude Code 2.1.358 signed in for each user by the person:

| Tried | What was seen |
|---|---|
| The setup | made both users, repaired itself when it was run again, ended with *Done.* The first two runs stopped at its checks, for faults of the setup: it waited too short, and did not understand an answer in a Terminal window. Both are put right |
| The person's files | home folder, Documents, `.ssh`, `.aitrack` with the app's key, and Keychains are closed to both users, and each one's folders to the other |
| `Projects` | the person and the chats write there; the manager reads, and can neither change, add nor remove a file |
| A chat with full access | ran as `aitrack-chats`; every folder of the person's it tried was closed. Its report arrived, also one by the `tell` command, which it cannot change |
| Stopping | the chat and the command it had started were gone after a second. The setting cannot be turned off while a chat works |
| A window | the script of the window, in a terminal without the Terminal app: the chat did its task and reported; stopped from the tracker, and with its terminal ended hard, nothing of it was left |
| The manager | looked as `aitrack-manager` with full authority, in its empty folder: read the chat's file and the last commit from its own copy of the history; its copies were gone afterwards |
| git and gh | git as the chats' user, also to GitHub; without a sign-in for gh the app says so |
| The removal | users, groups, services and programs were gone, no process of theirs was left, and everything in the two home folders belonged to the person |
| Off again | the next chat ran as the person in a folder of the person's; on once more, the chats' user had its own conversation back |

**The first window of a new user** shows Claude Code's own welcome: a choice of colours and its security notes. Somebody has to press
Enter twice there; it does not come again.

**Not tried on a real Mac:**

- a window in the Terminal app, with *Show window* and tidying; the switch in the app's own page (the call behind it was used);
- gh signed in: check results, pull requests; pushing;
- Codex and other programs as one of these users; the short jobs; the sign-ins after they have run out;
- a project with work in it, and clones made before the manager had a user of its own.

**No real secret goes into the [vault](cloud/vault.md) yet**: the review by an independent person is still to come. *Own user* is on for
no real project, and the owner had the two users taken off that Mac again after the try.
