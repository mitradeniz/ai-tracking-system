# Project info

What a project is made of, on one screen: its technologies with their versions, its folders, its CI and CD, and the commands to test, build and check it. Open it with **Project info** above the board, or in the project's **⋯** menu.

Nothing is collected by itself. **Update** reads the project's files, asks GitHub for the last results, and keeps what it found with the time. The next time you open the app it is still there, as old as the date says. No AI is asked, so it costs nothing of your usage limits.

- While an update goes on the button says so, and pressing again starts nothing.
- When an update does not work, the older information and its date stay, and the screen says why.
- What a project does not have is said in words ("No CI found"), and so is a file that could not be read.

## What is read

The code folder is the one the project's chats work in (`settings.repoPath`, otherwise the folder of the `.aitrack` file).

| Shown | From |
| --- | --- |
| Languages, libraries, tools | `package.json`, `.nvmrc`, `.node-version`, `go.mod`, `Cargo.toml`, `pyproject.toml`, `requirements.txt`, `build.gradle`, `build.gradle.kts`, `libs.versions.toml`, `gradle-wrapper.properties`, `Dockerfile`, `Containerfile` |
| Folders and packages | The folders themselves. A description is only there when a file has one: the `description` of a package, or the first words of the folder's `README.md` |
| CI and CD | `.github/workflows/*.yml` and `*.yaml`: when each runs, its jobs, and whether a job tests, builds, checks or publishes. That is told by the job's steps; when they do not say it, neither does the screen. Of other services (GitLab CI, Jenkins, …) only that they are there |
| Last results | GitHub, through its program `gh` if you have it and are signed in: the newest run of each workflow on the main branch and on the branch the folder is on |
| Commands | The scripts of `package.json`, the targets of a `Makefile`, and the usual commands of Go, Cargo, Gradle and pytest, marked as such |

Versions are the ones written in these files, not what is installed. Lock files are not read.

## What is never read, run or shown

- **Only the names above are opened.** `.env`, keys, password files and everything else in the folder stay closed. Some names (`tsconfig.json`, `yarn.lock`, `.gitlab-ci.yml`, …) only have to be there.
- **No link is followed**, not even one inside the project. A folder with a repository of its own, `node_modules` and what a build made are left out, and so are packages in folders such as `test` and `examples`.
- **Nothing of the project is run**: no script, no package manager, no build tool. The files are taken apart as data.
- **`git` and `gh` only read** (`git config --get`, `git symbolic-ref`, `gh repo view`, `gh run list`), without a shell and with a limit in time. One that lies in the project's folder is not started. `gh` runs in an empty folder of the app's and gets the repository by its name.
- **Taken out before anything is kept**: who signs in at the remote and with what, values of `env`, names of secrets and every other `${{ … }}` of a workflow, values given to variables and sign-in flags in a command, and what looks like a key.
- **Text from files is shown as text**, one line each, never as a part of the page.
- **Limits**: 512 KB a file (64 KB a workflow), 300 files and 16 MB in all, 1000 folders, 3 levels deep, one minute. When one is reached, the screen says that there is more. A home folder is not read at all.

What looks like a key is found by its form, so this is no reason to write one into a script. The information is kept on this computer, in `~/.aitrack/project-info/` (readable only by you).

With the [cloud version](cloud/README.md) on, a part of it also goes to the phones and computers you trust, encrypted, so that the hub cannot read it. Not among it: where the code folder is, the repository's address, the scripts behind the commands, and which file said what. The phone app shows it on the project's page, under *Project info*. A phone may ask for a new collection, at most one a minute, and can say nothing about how it is done. [What goes out, and how to turn the command off](cloud/protocol.md#info).

## For the code

The form is `ProjectInfoSchema` in `packages/core/src/project-info.ts`. Whoever gets the information from elsewhere reads it with `readProjectInfo(value)`: it leaves out entries it does not know, keeps to the limits (`PROJECT_INFO_LIMITS`), and gives `null` when it is not this form. The reasons (`RUNS_PROBLEMS`, `FILE_PROBLEMS`, `UPDATE_PROBLEMS`) and the kinds are fixed words, for each screen to say in its own language.

| Request (both need the control token) | |
| --- | --- |
| `GET /api/projects/:key/project-info` | `{ info, updating, failed? }`: what is kept, or `null` |
| `POST /api/projects/:key/project-info/update` | Begins to collect, answers `202` at once with the same form. Ask the first one until `updating` is `false` |

The collector is `packages/server/src/project-info/`; `files.ts` is its only way to a file. Tests: `project-info.test.ts` in `packages/server` and `packages/core`, `projectInfo.test.ts` in `packages/ui`.
