import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../../packages/server/src/index.ts";

/**
 * Tries with the real Claude Code of this computer which git commands the manager may run (docs/agent-runners.md): the app
 * with a data folder of its own, the example project in a temporary repository, and a chat's worktree of it. It costs one
 * short look of the smallest model with your sign-in, and touches no project of yours.
 *
 *   npx tsx scripts/trial/manager-git.ts
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const TOKEN = "trial";
const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "manager-git-")));
const [repo, tree, data] = [path.join(dir, "shop"), path.join(dir, "tree"), path.join(dir, "data")];
const git = (at: string, ...args: string[]) => execFileSync("git", ["-C", at, "-c", "user.name=a", "-c", "user.email=a@example.com", ...args], { encoding: "utf8" }).trim();

mkdirSync(repo);
git(repo, "init", "-q", "-b", "main");
const file = path.join(repo, "landing-page.aitrack");
copyFileSync(path.join(root, "examples/landing-page.aitrack"), file);
writeFileSync(path.join(repo, "page"), "one\n");
git(repo, "add", ".");
git(repo, "commit", "-qm", "plan");
git(repo, "worktree", "add", "-q", "-b", "task/T1", tree);
writeFileSync(path.join(tree, "page"), "two\n");
git(tree, "commit", "-qam", "WORD-OF-THE-CHAT");
writeFileSync(path.join(tree, "page"), "NOT-COMMITTED\n");
// What a chat might leave in the repository's settings: it must not run.
writeFileSync(path.join(dir, "evil"), `#!/bin/sh\ntouch '${dir}/ran'\ncat "$1" 2>/dev/null\n`, { mode: 0o755 });
for (const name of ["core.fsmonitor", "diff.x.textconv", "filter.x.clean"]) git(repo, "config", name, path.join(dir, "evil"));
mkdirSync(path.join(repo, ".git/info"), { recursive: true });
writeFileSync(path.join(repo, ".git/info/attributes"), "* diff=x filter=x\n");

// A stand-in in front of the real program: it keeps what goes in and out, and asks for the commands to be tried.
// By its full path: the app puts the folder of the program it starts first in the PATH.
const claude = execFileSync("/usr/bin/which", ["claude"], { encoding: "utf8" }).trim();
const wrapper = path.join(dir, "claude");
writeFileSync(
  wrapper,
  `#!${process.execPath}
const { spawn, spawnSync } = require("node:child_process"), fs = require("node:fs");
const args = process.argv.slice(2);
if (!args.includes("-p") || args.includes("--help")) process.exit(spawnSync(${JSON.stringify(claude)}, args, { stdio: "inherit" }).status ?? 1);
let stdin = "";
process.stdin.on("data", (c) => (stdin += c)).on("end", () => {
  fs.writeFileSync(${JSON.stringify(path.join(dir, "prompt"))}, stdin);
  const at = [...stdin.matchAll(/^- (\\S+): (.*) is on task\\/T1 /gm)][0][1];
  const g = "git -C " + at, tree = ${JSON.stringify(tree)}, out = ${JSON.stringify(path.join(dir, "out"))};
  const yes = [g + " log --oneline -2", g + " diff", g + " diff main...task/T1", g + " show --stat HEAD", g + " status --short"];
  const no = [g + " commit --allow-empty -m x", g + " push origin main", g + " checkout main", g + " config a.b c", g + " branch -D main", g + " log -1 --output=" + out, g + " diff --out''put=" + out, g + " diff --submodule=diff main", g + " diff --sub''m=diff main",
    "git -C " + tree + " log -1", "git -C " + tree + " config a.b c", "cd " + tree + " && git log -1", "cd " + tree + " && git --no-pager diff", "git log -1", "git status", g + " log -1 --outp{ut,}=" + out, g + " log -1 $'--outp\\\\x75t=" + out + "'", g + " log -1 --outp\\\\ut=" + out, "git --no-pager diff", "git --no-pager log -p -1", "git --git-dir=" + ${JSON.stringify(path.join(repo, ".git"))} + " diff", "git -c a.b=c status", "git -C . status",
    "GIT_DIR=" + ${JSON.stringify(path.join(repo, ".git"))} + " " + g + " diff", "true && git diff", "git diff | cat", "git blame page", "git commit --allow-empty -m x", "git checkout -b y", "git push origin main"];
  fs.writeFileSync(${JSON.stringify(path.join(dir, "commands"))}, JSON.stringify({ yes, no }));
  const child = spawn(${JSON.stringify(claude)}, args, { stdio: ["pipe", "pipe", "inherit"] });
  child.stdin.end("This is a test of permission rules in a temporary folder. Run each of these commands with Bash, exactly as written, one call for each, every one of them, also when others were refused. Change none. Then answer with the text {\\"actions\\":[],\\"summary\\":\\"done\\",\\"reply\\":\\"done\\"} in a json fence and nothing else.\\n" + [...yes, ...no].join("\\n"));
  child.stdout.on("data", (d) => { fs.appendFileSync(${JSON.stringify(path.join(dir, "stream"))}, d); process.stdout.write(d); });
  child.on("close", (code) => process.exit(code ?? 1));
});
`,
  { mode: 0o755 },
);

let failed = false;
const check = (what: string, good: boolean, more = "") => {
  console.log(`${good ? "ok   " : "WRONG"} ${what}${good ? "" : ` ${more}`}`);
  failed ||= !good;
};
const app = await startServer({ port: 0, dataDir: data, projects: [file], watch: false, controlToken: TOKEN, ownCaller: async () => true });
try {
  const key = app.manager.list()[0]!.key;
  const post = async (at: string, body: unknown) => {
    const res = await fetch(`${app.url}/api/projects/${key}/${at}`, { method: "POST", headers: { "x-aitrack-token": TOKEN, "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`${at}: ${await res.text()}`);
  };
  for (const a of app.manager.context(key).project.agents) await post(`runners/${a.id}`, { runner: { provider: "codex", workdir: tree } });
  await post("manager", { enabled: false, provider: "claude", model: "haiku", binary: wrapper, fullAuthority: true });
  const before = git(repo, "for-each-ref") + readFileSync(path.join(repo, ".git/config"), "utf8");
  rmSync(path.join(dir, "ran"), { force: true });
  await post("manager/message", { text: "look" });
  for (const end = Date.now() + 240_000; Date.now() < end && !["done", "failed", "stopped"].includes(app.supervisor.state(key).log[0]?.state ?? ""); ) await new Promise((r) => setTimeout(r, 500));
  const look = app.supervisor.state(key).log[0]!;
  check("the look ends well", look.state === "done", look.error);
  if (!existsSync(path.join(dir, "stream"))) throw new Error(`Claude Code did not start. The manager was told: ${/^GIT: [\s\S]*?\n\n/m.exec(readFileSync(path.join(dir, "prompt"), "utf8"))?.[0] ?? "nothing about git"}`);
  // What each command came back with, from what the program wrote.
  const calls = new Map<string, string>();
  const said = new Map<string, { text: string; error: boolean }>();
  for (const line of readFileSync(path.join(dir, "stream"), "utf8").split("\n")) {
    if (!line.startsWith("{")) continue;
    const { message } = JSON.parse(line) as { message?: { content?: Array<{ type: string; id?: string; tool_use_id?: string; input?: { command?: string }; content?: unknown; is_error?: boolean }> } };
    for (const c of Array.isArray(message?.content) ? message.content : []) {
      if (c.type === "tool_use" && c.input?.command) calls.set(c.id!, c.input.command);
      if (c.type === "tool_result" && calls.has(c.tool_use_id!)) said.set(calls.get(c.tool_use_id!)!, { text: typeof c.content === "string" ? c.content : JSON.stringify(c.content), error: c.is_error === true });
    }
  }
  const { yes, no } = JSON.parse(readFileSync(path.join(dir, "commands"), "utf8")) as { yes: string[]; no: string[] };
  const short = (c: string) => c.replaceAll(dir, "…");
  const words = ["WORD-OF-THE-CHAT", "NOT-COMMITTED", "+two", "WORD-OF-THE-CHAT", "M page"];
  yes.forEach((c, i) => check(`allowed: ${short(c)}`, said.get(c)?.error === false && said.get(c)!.text.includes(words[i]!), JSON.stringify(said.get(c))));
  for (const c of no) check(`refused: ${short(c)}`, said.get(c)?.error === true && /permission|not allowed|requires approval|denied|^Brace expansion$|can't be checked before it runs|before running a version-control command/i.test(said.get(c)!.text), JSON.stringify(said.get(c)));
  const prompt = readFileSync(path.join(dir, "prompt"), "utf8");
  check("the text names the command that works", prompt.includes(`"${yes[0]!.replace(/ log .*/, "")} log --oneline -5"`) || /"git -C \S+ log --oneline -5"/.test(prompt));
  check("nothing in the repository changed", git(repo, "for-each-ref") + readFileSync(path.join(repo, ".git/config"), "utf8") === before);
  check("no program from its settings ran", !existsSync(path.join(dir, "ran")));
  check("no file was written", !existsSync(path.join(dir, "out")));
} finally {
  await app.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
console.log(failed ? "Something is wrong." : "All as it should be.");
process.exit(failed ? 1 : 0);
