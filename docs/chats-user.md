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

The manager reads what chats write, and so do the short jobs: writing a plan from this code folder, splitting work
between computers, adding follow-ups to the plan. They start through `as-chats` too, or not at all: then the manager's
log, or the screen that asked, says what is missing.

- **The app's folder stays closed to them**, the app's key and its records too. For each look the manager gets copies of what it is
  shown: the plan as the app read it, the logs of the runs and windows at work now, the images of your messages. They lie in
  `for-chats`, where that user may read and not write, and go when the look ends. A look the app's end cut short leaves
  them until the app starts again.
- **They work in the plan's folder when that user can open it**, else in the folder with the copies or in the chats' own.
  Documents beside a plan in your home folder are not read then.
- **Sign the manager's program in there too.** The models the app offers are still those of your own sign-in.
- The new-project assistant runs as that user when the folder you choose is one these chats work in, or lies
  inside or above it. For any other folder it runs as you, as before.

### Signing the AI programs in

Sign-ins are kept per user, so each program is signed in once more, by you, in a Terminal:

```bash
"/Library/Application Support/AITracking/as-chats" -- /bin/zsh -l
```

This opens a shell as the chats' user. Install the programs that live in a home folder there (Claude Code does),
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

   It makes the group and the hidden user `aitrack-chats` (no password: nobody can log in as it), its home and
   `Projects`, and installs the two programs and the launchd service. Running it again repairs.
   `--dry-run` only shows the commands.
2. **You** sign the programs in (above).
3. For one project: clone it into `Projects` with `as-chats -- git clone …`, choose that folder for its
   chats, and turn on *Own user*. The app first tries whether the starter answers and the folder opens, and says what
   is missing. It refuses while a chat of the project works, and a repository that belongs to you (cloned without `as-chats`).
4. Try one small task. Then the next project.

Only the app at this Mac changes this setting: not the manager, a chat, another computer or the phone.

**If something is missing, no chat starts.** A project with this on never falls back to your user: the task
says what is wrong instead.

## Taking it back

- **For a project:** turn the setting off and choose the old folder again. The old conversations go on.
  Push or copy what is in the clone first.
- **For the Mac:** `bash macos/chats-user/remove.command`. It ends everything of that user and removes the
  service, the programs, the user and the group. **It keeps the home folder** with the code, gives it to you,
  and names it: deleting it is your decision.

## What stays open

- **Code a chat wrote runs as you when you run it**: `npm test`, opening the folder in an editor that starts
  tasks, a double-click. Use `as-chats -- npm test`, or review first.
- **Chats are not kept apart from each other, nor from the manager**: same user, same sign-ins. A chat could change the
  manager's program or its settings there and so decide what it answers: approve its own work, or, with *full
  authority*, give chats rights. It could also read the copies the manager gets while a look goes on. The manager's
  answers still pass the app, which does no more than you let the manager do. So give the manager of such a
  project no more than you would give its chats, and review what matters yourself. A third user for the manager would
  close this ([later](#later)).
- **What is open to everybody on this Mac** stays open to chats: `/Applications`, Homebrew, the *Shared* folder,
  `/tmp`, and services that listen on `127.0.0.1` without a password (a development database).
- **The network** is not limited.
- **A flaw in macOS** that gives a user root rights ends all of this. Keep the Mac updated.

For the [vault](cloud/vault.md): its service recognises chats by this user, and the manager is one of them now. What it still
waits for is a try with the real second user on a Mac.

## Steps

| | What | Changes for those who do not turn it on |
|---|---|---|
| 1 | this design | nothing |
| 2 | the starter, `as-chats`, setup and removal, with their tests | nothing: nobody starts them |
| 3 | the app: the setting, starting and stopping through `as-chats`, separate conversations | nothing |
| 4 | git and gh, the manager and the short jobs through `as-chats` | nothing |
| 5 | the setup on a Mac, tried with the example project | needs the person |

### Later

A user of the manager's own, apart from the chats'; the models of the sign-ins there; DeepSeek Harness (the app gives it its model in a file only you can read: refused for now).

## State

Built: the two programs, the setup and the removal (`macos/chats-user`), and the setting in the app (*Own user*, beside
*Saving*; `packages/server/src/runners/chats-user.ts`). The switch shows only on a Mac where the setup was run.

| Tried | How |
|---|---|
| Starting, input and output, exit codes, environment, stopping, windows | `packages/server/test/chats-user.test.ts`, both ends as one user |
| **Two real users**: the person's files, keys and programs are closed to a chat; nobody but the person is served; stopping; `--end-all` | `bash scripts/trial/chats-user/run.sh`, in a Linux container (2026-12-29) |
| The app with the example project: off, nothing changes; on, chats go through `as-chats`, are stopped there, and none starts as the person when that way is missing; off again, with the old conversations | `packages/server/test/chats-user-app.test.ts`, both ends as one user |
| git and gh of such a project: the branch and the results come, asked as that user; without the way nobody is asked, and why is said; off, as before | `packages/server/test/chats-user-git.test.ts`, both ends as one user, with a stand-in for gh |
| **Two real users and git**: it refuses the person, answers as the chats' user, and a program that a chat wrote in its settings never runs as the person | the same trial in a container (2026-12-29) |
| The manager and the short jobs: they start through `as-chats` with copies only, without the app's key or a path in the data folder; stopped there; without the way none starts and why is shown; off, as before | `packages/server/test/chats-user-manager.test.ts`, both ends as one user, with a stand-in for Claude Code |
| **Two real users and the manager's copies**: that user reads them and cannot change them, and the data folder stays shut | the same trial in a container (2026-12-29) |
| launchd makes the socket for its owner only, starts the service on demand and again after it was ended hard; a chat at work goes on | on a Mac, with a temporary service of the person's own user (2026-12-29) |
| The access list of `Projects` with git | on a Mac, in a temporary folder |

**Not tried yet:** the setup and the removal themselves (only `--dry-run`), anything as another user of a Mac (the
manager and the group of its copies too), and the sign-ins there, gh's among them. They need the person: they make a user and ask for a password.
