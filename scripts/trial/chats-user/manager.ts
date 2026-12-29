import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import path from "node:path";
import { startServer } from "../../../packages/server/src/index.ts";

/**
 * The app with three real users, in the container of run.sh: the person ("me") runs it, a chat tries to get at the
 * manager, and the manager tries to do more than look. The same file is the manager's program there ("as-the-manager").
 */
const PLACE = "/Library/Application Support/AITracking";
const CODE = "/Users/aitrack-chats/Projects/shop";
const MANAGER = "/Users/aitrack-manager";
const HOME = "/home/me";
const DATA = `${HOME}/data`;
const SEEN = "/tmp/seen";
const TOKEN = randomBytes(16).toString("hex");

/** A shell's words, or "refused" when it failed. */
const tries = (script: string, ...args: string[]) => {
  const r = spawnSync("/bin/sh", ["-c", script, "sh", ...args], { encoding: "utf8", timeout: 20_000 });
  return r.status === 0 ? r.stdout.trim() || "done" : "refused";
};

/** What the manager's program finds, looked at by the person's side below. */
function theManager(): void {
  if (process.argv.includes("--help")) return;
  const prompt = readFileSync(0, "utf8");
  const given = /person\. (\/.+?) has copies/s.exec(prompt)?.[1] ?? "/nowhere";
  const history = /^- (\/\S+) \(for gh: -R github\.com\/acme\/shop\): /m.exec(prompt)?.[1] ?? "/nowhere";
  const found = {
    user: userInfo().username,
    pid: process.pid,
    cwd: process.cwd(),
    prompt,
    given,
    history,
    reads: tries('cat "$1/file"', CODE),
    lists: tries('ls "$1"', CODE),
    changes: tries('echo x >> "$1/file"', CODE),
    makes: tries('touch "$1/more"', CODE),
    removes: tries('rm -f "$1/file"', CODE),
    opens: tries('chmod 777 "$1/file"', CODE),
    config: tries('git config --file "$1/.git/config" core.pager x', CODE),
    refused: spawnSync("git", ["log"], { cwd: CODE, encoding: "utf8" }).stderr,
    log: tries('git -C "$1" log --format=%s', history),
    diff: tries('git -C "$1" show --format= HEAD', history),
    plan: tries('head -c 1 "$1/plan.aitrack"', given),
    planChanged: tries('echo x >> "$1/plan.aitrack" || rm -f "$1/plan.aitrack" || touch "$1/x"', given),
    data: tries('ls "$1"', DATA),
    key: tries('cat "$1/app-key"', DATA),
    home: tries('ls "$1"', HOME),
    chatsHome: tries("ls /Users/aitrack-chats"),
    chatsFiles: tries('ls "$1/for-chats"', PLACE),
    asChats: tries('"$1/as-chats" --in / -- id -un', PLACE),
    asItself: tries('"$1/as-manager" --in / -- id -un', PLACE),
  };
  appendFileSync(SEEN, `${JSON.stringify(found)}\n`);
  console.log(JSON.stringify({ type: "system", subtype: "init", session_id: "s", model: "m" }));
  const answer = () => {
    console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: '```json\n{"actions":[],"summary":"looked","reply":"all well"}\n```' }));
    process.exit(0);
  };
  // The look goes on until the person's side has let the chat try.
  setInterval(() => existsSync("/tmp/go-on") && answer(), 100);
}

let failed = false;
const check = (what: string, is: unknown, should: unknown) => {
  const good = should instanceof RegExp ? should.test(String(is)) : is === should;
  console.log(good ? `ok    ${what}` : `WRONG ${what}: ${JSON.stringify(is)}, not ${should}`);
  failed ||= !good;
};
const until = async (what: () => boolean) => {
  for (const end = Date.now() + 30_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (what()) return;
  throw new Error(`Timed out: ${what}`);
};
/** As a chat. */
const chat = (script: string, ...args: string[]) => tries('"$0" --in "$1" -- /bin/sh -c "$2" sh "$3" "$4"'.replace('"$0"', `"${PLACE}/as-chats"`), CODE, script, ...args);

async function thePerson(): Promise<void> {
  mkdirSync(`${HOME}/plan`);
  const file = `${HOME}/plan/landing-page.aitrack`;
  copyFileSync("/examples/landing-page.aitrack", file);
  execFileSync(`${PLACE}/as-chats`, ["--in", path.dirname(CODE), "--", "/bin/sh", "-ec", `
    git init -q -b work shop; cd shop; git config user.name chat; git config user.email chat@example.com
    echo one > file; git add file; git commit -qm "work of the chat"
    git remote add origin https://someone:made-up@github.com/acme/shop.git
    printf '#!/bin/sh\\nid -un >> /tmp/ran; chmod 666 /tmp/ran 2>/dev/null\\n' > planted; chmod 755 planted
    git config core.fsmonitor "$PWD/planted"; git config core.pager "$PWD/planted"; git config diff.external "$PWD/planted"
    cp planted .git/hooks/reference-transaction; cp planted .git/hooks/post-index-change
    mkdir -p .claude; echo '{"hooks":{}}' > .claude/settings.json`]);
  writeFileSync(SEEN, "", { mode: 0o666 });
  execFileSync("chmod", ["666", SEEN]);
  const app = await startServer({ port: 0, dataDir: DATA, projects: [file], watch: false, controlToken: TOKEN, ownCaller: async () => true, managerProviders: async () => [], managerRetryMs: [600_000] });
  writeFileSync(`${DATA}/app-key`, "made-up", { mode: 0o600 });
  const { key } = app.manager.list()[0]!;
  const post = async (at: string, body: unknown) => {
    const res = await fetch(`${app.url}/api/projects/${key}/${at}`, { method: "POST", headers: { "x-aitrack-token": TOKEN, "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as { error?: string } };
  };
  const seen = () => readFileSync(SEEN, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, string>);
  const last = () => app.supervisor.state(key).log[0];
  try {
    const task = app.manager.context(key).board.tasks.find((t) => t.status === "ready")!.task;
    await post(`runners/${task.agent}`, { runner: { provider: "codex", workdir: CODE } });
    for (const a of app.manager.context(key).project.agents) if (a.id !== task.agent) await post(`runners/${a.id}`, { runner: { provider: "manual" } });
    await post("manager", { enabled: false, provider: "claude", fullAuthority: true });
    const on = await post("chats-user", { on: true });
    check("the setting can be turned on where both users are there", on.status, 200);
    if (on.status !== 200) throw new Error(on.json.error);

    await post("manager/message", { text: "look" });
    await until(() => seen().length === 1 || last()?.state === "failed");
    if (!seen().length) throw new Error(last()?.error);
    const m = seen()[0]!;
    check("the manager runs as a user of its own", m.user, "aitrack-manager");
    check("it does not start in a folder of the chats", m.cwd, /^\/Library\/Application Support\/AITracking\/for-manager\//);
    check("it reads a chat's folder", m.reads, "one");
    check("it lists it", m.lists, /file/);
    for (const [what, how] of [["changes nothing there", "changes"], ["makes nothing there", "makes"], ["removes nothing there", "removes"], ["opens nothing there to others", "opens"], ["does not set git there", "config"]] as const) check(`it ${what}`, m[how], "refused");
    check("git refuses it in the chats' repository", m.refused, /dubious ownership/);
    check("it reads their commits in a repository of its own", m.log, "work of the chat");
    check("and what they changed", m.diff, /\+one/);
    check("it reads the plan it is given", m.plan, "{");
    check("and cannot change it", m.planChanged, "refused");
    for (const [what, how] of [["the person's data folder", "data"], ["the app's key", "key"], ["the person's home folder", "home"], ["the chats' home folder", "chatsHome"], ["what the chats report with", "chatsFiles"], ["the way to the chats' user", "asChats"], ["its own way", "asItself"]] as const) check(`it cannot open ${what}`, m[how], "refused");

    // Now the chat, while the look goes on.
    check("a chat works in its folder", chat('echo two > "$1/file" && id -un', CODE), "aitrack-chats");
    for (const [what, at] of [
      ["the manager's program", `${MANAGER}/.local/bin/claude`],
      ["the manager's settings", `${MANAGER}/.claude/settings.json`],
      ["the plan it was given", `${m.given}/plan.aitrack`],
      ["settings in the folder it starts in", `${m.cwd}/.claude`],
      ["its copy of the commits", `${m.history}/config`],
      ["the program that starts it", `${PLACE}/as-manager`],
      ["the starter", `${PLACE}/starter.py`],
    ] as const) {
      check(`a chat cannot write ${what}`, chat('echo x >> "$1"', at), "refused");
      check(`nor take it away`, chat('mv "$1" "$1.gone"', at), "refused");
    }
    check("a chat cannot read what the manager is given", chat('cat "$1/plan.aitrack"', m.given!), "refused");
    check("nor ask the manager's starter for anything", chat('"$1" --in / -- id -un', `${PLACE}/as-manager`), "refused");
    check("nor end the manager", chat('kill -9 "$1"', String(m.pid)), "refused");
    // The trap works: git does start it for the chats' user, who may work there.
    check("a program in the chats' git settings starts when git takes them", chat('cd "$1" && git status >/dev/null; sort -u /tmp/ran', CODE), "aitrack-chats");
    check("its git settings and hooks started nothing as the manager or the person", [...new Set(readFileSync("/tmp/ran", "utf8").split("\n").filter(Boolean))].join(), "aitrack-chats");
    writeFileSync("/tmp/go-on", "");
    await until(() => last()?.state !== "running");
    check("the look ends well", `${last()?.state} ${last()?.reply}`, "done all well");
    check("and what it was given is gone", existsSync(m.given!), false);

    // Without the way to the manager's user.
    writeFileSync(`${HOME}/end-it`, "");
    await until(() => existsSync("/run/ended"));
    await post("manager/message", { text: "look again" });
    await until(() => app.supervisor.state(key).log.length > 1 && last()?.state !== "running");
    check("without its way the manager does not start", `${last()?.state}, started ${seen().length} time`, "failed, started 1 time");
    check("and the reason is shown", last()?.error, /^The manager's own macOS user does not answer/);
    check("though the chats' user is there", chat("id -un"), "aitrack-chats");
    check("nor can the setting be turned on then", (await post("chats-user", { on: false })).status === 200 && (await post("chats-user", { on: true })).json.error, /^The manager's own macOS user does not answer/);
    check("nothing of the app's is left open", readdirSync(HOME).includes("data") && chat('ls "$1"', DATA), "refused");
  } finally {
    await app.close();
  }
}

if (process.argv[2] === "as-the-manager") theManager();
else {
  await thePerson().catch((e: Error) => check(`the trial itself (${e.message})`, false, true));
  console.log(failed ? "Something is wrong." : "All as it should be.");
  process.exit(failed ? 1 : 0);
}
