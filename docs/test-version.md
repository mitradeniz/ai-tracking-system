# The test version

`npm run desktop:test` builds this folder's code and opens the desktop app from it, beside the
installed one. Use it for every try-out: the two share nothing.

| | installed app | test version |
|---|---|---|
| data | `~/.aitrack` | `~/.aitrack-test` |
| port | 4317 | 4417, or the next free one |
| Electron's data and single-instance lock | the system's place for the app | `~/.aitrack-test/electron` |
| updates | Settings → Updates | none: run the command again after a change |

**How to tell it apart.** An orange **TEST** next to the name in the sidebar, in the floating window
and under the manager's eye; a **TEST** menu in the menu bar with its address and data folder; the
window is called *AI Tracking System TEST*, and its Dock icon has a TEST badge. (macOS shows the app
itself as "Electron", as it runs from source.)

**What it opens.** The first time, a copy of `examples/landing-page.aitrack` in its data folder; the
one in the repository is not touched. Do not open a project there that the installed app has open:
both would give the same task to a chat. To start over, close it and delete `~/.aitrack-test`.

**Chats.** The address in the prompts, the hooks of Terminal windows and `AITRACK_SERVER` are the
test version's own. It may be started from a chat of the installed app: it forgets that chat's
`AITRACK_*` variables and Claude Code session. If you pasted the [hook](agent-runners.md#hooks-for-sessions-you-open-yourself)
into your own Claude Code or Codex settings before it named `AITRACK_SERVER`, paste it again: the old
one tells the installed app about the test version's chats too.

**Another one beside it** (for example from a second worktree): give it a folder of its own.

```bash
AITRACK_DATA_DIR=/tmp/aitrack-two npm run desktop:test
```

`AITRACK_PORT` picks another port. The test version refuses `~/.aitrack` as its data folder, and a
port from which it could reach 4317. With a data folder that is already open, it brings that window
to the front and ends: the window still runs the code it was started with.

The code: `apps/desktop/src/edition.ts`; its tests: `apps/desktop/test/edition.test.ts`.
