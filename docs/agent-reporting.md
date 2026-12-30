# Reporting from an agent

Every task prompt copied from the app ends with a **REPORTING** section, so you normally do not need to explain any of this to a chat. This page is the reference for that section, for custom `templates.report`, and for tools that want to report programmatically.

## The report

```json
{
  "project": "landing-page",
  "task": "T-03",
  "agent": "codex-a",
  "status": "done",
  "summary": "Tokens and Button/Input/Field/Card with stories and axe checks.",
  "pr": "https://github.com/acme/web/pull/42",
  "verify": "npm run storybook, open Components/Field"
}
```

| Field | Required | Notes |
| --- | --- | --- |
| `task` | yes | Task id from the `.aitrack` file. |
| `status` | yes | `started`, `progress`, `blocked`, `review`, `done` or `failed`. |
| `project` | no | Project id. Needed only when several open projects have the same task id. |
| `agent` | no | Chat id. Defaults to the chat the task was sent to, or its owner. |
| `summary` / `message` | no | What changed (`done`) or what is happening (`progress`). |
| `reason` | for `blocked` / `failed` | Why. Shown on the board. |
| `pr` | no | Pull request URL or branch; several as a list (`["…/1066", "…/1068"]`) are kept, each shown as a link. |
| `verify` | no | How a human can check the result. |
| `issues` | no | Problems: what failed or what a person must do or decide. See below. |
| `followUps` | no | Work left for later, proposed as new tasks. See below. |
| `waitingFor` | no | With `blocked`: ids of tasks of the plan the chat waits for. See below. |

Text fields are limited to 20 000 characters (`pr`: 2 000). Inbox files and pasted text may also hold a JSON array of reports.

Reports are read the way chats write them: `null` fields are left out, an unknown problem `kind` is dropped, a problem written as `text`, `message` or `summary` (or as one string) gets its first line as its title and the rest as its detail, `type` is read as its `kind`, and a sentence in `waitingFor` (not a task id) becomes the `reason` when there is none. A turn that ends with an `aitrack-report` block the tracker still cannot read (not valid JSON, a status it does not know) is not taken for a turn without a report: the task waits with **Its report could not be read: …** and why, so the manager or you tell the chat what to fix and to send it again.

### Waiting for another task (`waitingFor`)

A chat that cannot go on until another task of the plan is done — its code merged, its contract written — reports `blocked` with the ids of those tasks:

```json
{"task": "CLA-01", "status": "blocked", "reason": "The PRs open once CLD-01 is merged.", "waitingFor": ["CLD-01"]}
```

The task then needs nothing from the person: it shows as *waiting for CLD-01*, lets its chat take other ready tasks meanwhile (even the one it waits for, when that is the same chat's), raises no problem, and the ids become dependencies of the task in the plan file, so it is not sent too early next time (one that would make a cycle is left out; a note in the task's history says what was added). When every task it waits for is done, the task is ready again for the same chat, ahead of the chat's other work; with automatic dispatch it is sent as soon as the chat is free, with a note that lists what was finished (summary and PR) and asks the chat to go back to the task's branch and go on where it stopped. A task waited for that was already done when the chat stopped does not count: the task stays blocked for the person. `"waitingFor": "CLD-01"` (one id) is read too.

### Work left for later (`followUps`)

A chat that worked around something — a placeholder instead of an image another tool could not make, a check it had no time to add — finishes its task and writes down the rest, instead of stopping for the person:

```json
"followUps": [
  {"title": "Replace the placeholder images", "detail": "web/img/*.svg are placeholders until the reference pack exists.", "agent": "codex-c", "after": ["T-05"]}
]
```

Only `title` is needed; `agent` is the chat that should do it, `after` the tasks it must wait for (one id is read too). Each one becomes a **proposed task**: the board shows *Chats left N tasks for later*, and the task drawer lists them too. A proposal can be **added to the plan** (a new task `<task>-F1`, … for the chosen chat, depending on the task it came from and on `after`, with the prompts and milestone of that task), **ignored** (and brought back later), or folded in with the others by an AI CLI: **Fold into the current plan** sends the plan, the open proposals and the open notes to Claude Code, Codex, Gemini or Copilot, which answers with new tasks, links to tasks that already cover a proposal, and proposals to ignore; the app checks the answer (known chats, existing dependencies, no cycles) and shows it before anything is written. The same work proposed again by the same task is not listed twice. With the CLI: `--follow-ups '[{"title":"…"}]'`. API: `POST /api/projects/:key/proposals/add` (`{id, agent?}`), `…/proposals/state` (`{ids, state: "ignored" | "open"}`), `…/proposals/integrate` (`{provider, model?}`, a job like the plan generator's), `…/proposals/preview` (`{answer}`) and `…/proposals/apply` (`{plan}`).

### Problems (`issues`)

A report can list what did not go as planned, so it is not buried in the summary:

```json
"issues": [
  {
    "title": "Stripe test key missing, payment step not tried",
    "detail": "STRIPE_SECRET_KEY is not set; the flow is written but not tested end to end.",
    "kind": "needs-you",
    "fix": "STRIPE_SECRET_KEY is now set in .env.local. Run the payment flow end to end, fix what fails and report again."
  }
]
```

What a chat checked about the environment or the project, so other chats need not check it again, goes under `facts`, one short sentence each with how it was checked (at most ten; a single string is read as one): `"facts": ["pgvector 0.8 is enabled on the dev database (psql -c '\\dx')"]`. The app keeps them for the project, and in saving mode gives them to the next tasks (see [agent runners](agent-runners.md)).

`kind` is `error` (default), `missing`, `needs-you` or `warning`. A `warning` is a **note**: it needs no answer, raises no **!**, and is listed under *Notes* in the task drawer, where it can be marked seen or folded into the plan with the proposals; anything else is a problem for the person, so the prompt asks chats to report only what failed or what a person must do or decide, to write work for later as `followUps` and plain information in the `summary`; `fix` is a prompt that would solve it. A decision only the person can make can carry `choices`, up to five options shown as buttons, the recommended one first: `"choices": [{"label": "Separate repository", "reply": "I move the commits there and go on.", "recommended": true}, {"label": "Same repository"}]`. `label` is the button, `reply` what the chat is told when it is picked (the label when left out). A chat that needs a permission it does not have — a command, network access in its sandbox, a folder outside its working folder, computer use — names it in a `needs-you` problem: `"permission": {"kind": "command", "value": "npm ci"}` (`kind` is `command`, `network`, `folder` or `computer-use`; `value` the command's first words or the folder's absolute path; `"permission": "network"` is read too). The task prompt asks chats to do this instead of asking the person to run the step for them or writing scripts for them to run. The task prompt asks chats to write `title` and `detail` in the project's language (`settings.language`), in plain words. The app marks such tasks with a red **!** (a `done` one only with a calm count of its open notes, and one that asks the person something is also listed under *Done, with a question for you*), lists the problems in the task drawer and keeps each fix prompt ready to copy or send to the chat. Problems stay until the task is sent again, reported `done` without problems, approved or reopened; a report with `"issues": []` clears them. In the drawer each one can be marked **Resolved** or **Ignore**d (`POST /api/projects/:key/tasks/:task/issues` with `{index, title, state: "resolved" | "ignored" | "open"}`, or `{issues: [{index, title}, …], state}` for several in one event); a closed problem no longer counts, is listed under *Resolved and ignored* and can be opened again. With the CLI: `--issues '[{"title":"…","fix":"…"}]'`.

Reports are read leniently: a JSON report may have code marks (three backticks) in its words, `null` means a field is not set, an unknown `kind` falls back to `error`, and when a chat forgets the `aitrack-report` fence, a JSON object with `task` and `status` in its final message (or in a ```` ```json ```` block) is taken as the report. An `aitrack-report` block written as `key: value` lines instead of JSON is read for its plain fields (`status`, `summary`, `reason`, `pr`, `verify`, `waitingFor`, `facts`; problems and follow-ups need JSON). Other names chats use for a status count: `in review`, `ready for review` → `review`; `completed`, `finished`, `merged` → `done`; `in progress`, `working` → `progress`; `waiting`, `needs you` → `blocked`; `error` → `failed`. A report in a run's final message that names no task is that run's task's.

| Status | Effect on the board |
| --- | --- |
| `started`, `progress` | In progress. The chat stays busy. |
| `blocked` | Blocked, with the reason. The chat stays busy until it reports again or you reopen the task. |
| `review` | In review; waits for your approval. Frees the chat. |
| `done` | Done — or In review when the project has `requireApproval: true`. Dependents may turn green. |
| `failed` | Failed, with the reason. Frees the chat; the task is not sent again until you reopen it. |

## Channels

Use the first one that works. All four end up as the same event in the log.

### 1. The command in the prompt (HTTP)

```bash
~/.aitrack/tell report --server http://127.0.0.1:4317 '{"task":"T-03","status":"started"}'
```

The tracker writes `tell` into its data folder each time it starts, and the prompts name it with its path. It needs nothing installed. Without the JSON argument it reads the report from standard input. It ends with 0 when the tracker took the report, else with 1 and the reason.

Response:

```json
{ "ok": true, "key": "p-1a2b3c4d5e6f", "task": "T-03", "status": "in_progress", "next": [{ "id": "T-06", "title": "Landing page" }] }
```

`next` lists the tasks this chat could take next, most urgent first. The status code is `201`. Errors: `400` invalid report, `401` no key (below), `404` no open project has the task, `409` the task id exists in several projects (add `project`).

`tell` makes sure that it talks to your tracker before it says anything: both show that they have the key in `~/.aitrack/chat-key`, and the key itself is never sent ([how](../SECURITY.md#threat-model)). The key opens nothing but reports, hooks and [the look at the app](#looking-at-the-app). If another program has the port, or the tracker is closed, nothing is sent: use one of the ways below.

A `POST` of your own (`curl`, a script) is still taken, as long as the system (macOS, Linux) says that this very connection (address and port of both ends) comes from a program of the user the tracker runs as; from anybody else it is refused. But it does not check who listens, so prefer `tell`.

The tracker only accepts requests addressed to a loopback host with `Content-Type: application/json`, and refuses cross-origin browser requests. See [SECURITY.md](../SECURITY.md).

#### Looking at the app

The same program tells a chat how the app itself is set up, so that it can find out why something does not work before it asks you:

```bash
~/.aitrack/tell look                          # version, hub, devices, open projects, and those on the hub that are not open here
~/.aitrack/tell look --project <id>           # one project: folders, chats, manager, cowork, tasks that are stuck
~/.aitrack/tell look --project <id> --check   # and whether your computers are ready to work together on it (up to a minute)
~/.aitrack/tell look --computer <name> [...]  # another of your computers, over the hub (below)
```

It answers in JSON and **changes nothing**. `--check` asks your computers what *Set up cowork* asks them; it does not count for your approval there. The answer names files and folders on your computer, projects, chats, devices and why tasks are stuck, so it does not belong in a public place. It never has keys, codes, accounts, conversations or a chat's own command and arguments; of those it says only that there are some. The chats' instructions name the command.

#### Doing things in the app

A chat that the app started can also set up projects for you, where you allow it (*Settings → What chats do in the app*, or the list of projects on the hub):

```bash
~/.aitrack/tell do list                                                   # what it may do, and in which projects
~/.aitrack/tell do open      --project <id on the hub> --folder <path>    # open a project of the hub here
~/.aitrack/tell do folder    --project <id> --folder <path>               # choose the code folder
~/.aitrack/tell do add-chat  --project <id> --name <name> [--tool claude] [--role <words>]
~/.aitrack/tell do set-chat  --project <id> --chat <id> [--tool <program>] [--model <m>] [--effort <e>] [--session keep|perTask]
~/.aitrack/tell do cowork    --project <id> [--changes '[{"id":"T1","allowedPaths":["src/"]}]']   # you click
~/.aitrack/tell do dispatch  --project <id> --auto on|off                                         # you click
~/.aitrack/tell do remove    --project <id>                                                       # off the list; you click
```

`--why <words>` is shown to you with each of them.

| | |
| --- | --- |
| Without asking, in a project you allowed | `open`, `folder`, `add-chat`, `set-chat` |
| Prepared by the chat, done when you click *Approve* | `cowork`, `dispatch`, `remove`; also `open` and `folder` when the chat itself may not write in that folder |
| Yours alone: the command does not have it, and the app refuses it | approving, trusting or revoking devices, the main computer, access limits, sign-ins, removing something from the hub, what chats may do |

- **The permission** is for one project, and any chat the app started may use it, also a chat of another project. Only you give it and take it back. It belongs to the project's file, or to its id on the hub while it is not open here, so a chat that gives its own project another id gains nothing. It ends when the project leaves the list or its file moves.
- **No chat gets more access this way.** A new chat starts as you set new chats to start, but with nothing that the chat which adds it does not have itself. Access, plan approval, network, allowed steps, folders, windows and command lines cannot be set at all, a chat that has a program keeps it, and settings you locked stay.
- **The code folder** has to be in a git repository, and not your home folder or the app's data. A chat chooses without asking only a folder it may write in itself: one it was started in or that you gave it, or any with full access.
- **What waits for you** stands above the board, and on your phone when the project is on the hub. There *Approve* and *Reject* ask for your fingerprint, and the computer does only exactly what the phone showed. A chat that asks again replaces its request, and a click on the old one does nothing. After a *No* the same is not asked again for an hour.
- **Everything is written down**, also what was refused: when, which chat, in which project. It is kept in `chat-actions.json` in the app's data folder. All chats together can do or ask for 60 things in an hour.
- **Which chat it is** the app knows by a token it gives the program it starts. A session you opened by hand, or one from before the update, has none and cannot do this. The token is not sent: the message carries a proof made with it.

#### On another of your computers

With `--computer <name>` (its name in *Settings → Cloud*) both commands ask another of your computers, over the hub and without ssh:

```bash
~/.aitrack/tell look --computer Mini --project <id>
~/.aitrack/tell do add-chat --computer Mini --project <id> --name <name> --tool claude
```

- **The hub only carries it.** What is asked and what is answered is signed by the one computer and closed for the other ([how](cloud/protocol.md#what-a-chat-asks-of-another-computer)). Only a computer that you approved as one of yours is answered; a phone is not.
- **The other computer goes by its own settings.** What you allowed on the computer the chat runs on does not count there: allow the project there too, on that computer. A chat counts there as the chat with its id that you set up *there*, never with more than it has on its own computer or than you let other computers have a chat there do. One you did not set up there can add chats, but only with read access; raising that is yours.
- **What waits for a click waits on that computer**, in its *What chats do in the app*, with the name of the computer that asked. No chat and no other computer can approve it; your phone can, with your fingerprint. If you take that computer out meanwhile, its request can no longer be approved.
- **A folder** is a full path on the other computer (`~` would be yours here).
- **When it does not work it says why**: the computer is off, its app is too old and has to be updated, the project is not open there, or its rules do not allow it. If no answer comes to a `do`, it says that nobody knows whether it was done: look first, then ask again.

A computer with a `~/.aitrack/cloud/policy.json` takes this only when `allow` names `app.look` and `app.do`.

What this does not stop: a chat with full access, or one that may run any command without asking, works as you. It could read another chat's token or the app's own key.

### 2. The `aitrack-report` CLI

A zero-dependency Node.js script in this repository (`packages/reporter/bin/aitrack-report.mjs`, Node 18+). It tells the tracker the way `tell` does and, if that fails, writes the inbox file for you:

```bash
node /path/to/ai-tracking-system/packages/reporter/bin/aitrack-report.mjs \
  --task T-03 --status blocked --reason "Needs the colour palette from T-01"
```

Options: `--project`, `--agent`, `--summary`, `--reason`, `--pr`, `--verify`, `--issues <json>`, `--follow-ups <json>`, `--waiting-for <ids>` (comma-separated), `--server` (default `$AITRACK_SERVER` or `http://127.0.0.1:4317`), `--key-file` (default `$AITRACK_CHAT_KEY_FILE` or `~/.aitrack/chat-key`; it is never sent), `--inbox` (default `<repo root>/.aitrack/inbox`), `--no-http`.

### 3. Inbox file

For chats that run in a sandbox without access to your localhost (cloud agents, containers): write the report JSON to a new file in the repository:

```text
.aitrack/inbox/T-03-done-1762962000000.json
```

The tracker scans, every few seconds, the inbox of the repository that holds the `.aitrack` file and — when `settings.repoPath` is set — of that repository and all its `git worktree`s. Processed files move to `.aitrack/inbox/processed/` as `<name>.json.txt`; invalid ones to `.aitrack/inbox/rejected/` with an `.error.txt` next to them. Links are not followed: neither the inbox nor a report file may be one. Keep `.aitrack/inbox/` in `.gitignore`.

A cloud agent working on a remote branch cannot reach your disk; use channel 4 for those.

### 4. Paste

Every prompt asks the chat to end its final message with a fenced block:

````text
```aitrack-report
{"project":"landing-page","task":"T-03","agent":"codex-a","status":"done","summary":"…","pr":"…","verify":"…"}
```
````

Copy the chat's last message (or just the block) into **Paste report** in the app. Several blocks in one paste are fine.

### 5. Run output and hooks

A chat that [runs by itself](agent-runners.md) does not need any of the above: the tracker starts it and reads the `aitrack-report` block from its final message (`source: "runner"`). Sessions you open by hand in Claude Code or Codex can send their turn starts and ends through a [hook](agent-runners.md#hooks-for-sessions-you-open-yourself) (`source: "hook"`).

## Marking by hand

Every state can also be set from the task drawer: mark sent, started, done, blocked (with a reason), failed, approve, reopen, or add a note. Manual changes are events too, with `source: "ui"`.
