/**
 * The whole way from a phone to a computer and back, when things go wrong. One command:
 *
 *   npx tsx scripts/trial/run.ts                 every scenario
 *   npx tsx scripts/trial/run.ts sleep image     only these
 *   npx tsx scripts/trial/run.ts --list          what there is
 *   --jobs 4   how many at a time     --keep   keep the folder with everyone's logs
 *
 * It is the real hub (hub/, built with Go), the server of the test version (packages/server), and the phone's own
 * shared code (mobile/shared, without its screens). All in a folder of its own: the installed app, its data and the
 * Keychain are not touched, and no AI is started. docs/cloud/trial.md says what it needs and what it cannot show.
 */

import { execFile, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { FIRST_PHONE, hubProgram, killAll, out, repo, SmallDisk } from "./parts.ts";
import { scenarios, type Scenario } from "./scenarios.ts";
import { World } from "./world.ts";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name) && Boolean(args.splice(args.indexOf(name), 1));
const option = (name: string, or: string) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1]! : or);
const keep = flag("--keep");
const list = flag("--list");
const jobs = Math.max(1, Number(option("--jobs", "4")) || 1);

if (list) {
  for (const s of scenarios) console.log(`${s.id.padEnd(14)} ${s.title}`);
  process.exit(0);
}
const unknown = args.filter((a) => !scenarios.some((s) => s.id === a));
if (unknown.length) {
  console.error(`There is no scenario "${unknown[0]}". There is: ${scenarios.map((s) => s.id).join(", ")}`);
  process.exit(2);
}
const chosen = scenarios.filter((s) => !args.length || args.includes(s.id));

const run = promisify(execFile);
const tail = (e: unknown) => {
  const { stdout = "", stderr = "" } = e as { stdout?: string; stderr?: string };
  return `${stdout}${stderr}`.trim().split("\n").slice(-25).join("\n") || String(e);
};

/** The phone's code as a program, by mobile's own Gradle. Quick when nothing changed. */
async function phone(age: "now" | "first"): Promise<void> {
  let shared = path.join(repo, "mobile", "shared");
  if (age === "first") {
    const source = path.join(out, "first-source");
    await mkdir(source, { recursive: true });
    const archive = path.join(out, "first.tar");
    try {
      execFileSync("git", ["archive", "-o", archive, FIRST_PHONE, "mobile/shared/src"], { cwd: repo, stdio: "pipe" });
    } catch (e) {
      throw new Error(`The first phone's code (${FIRST_PHONE}) is not in this clone; it needs the whole history (git fetch --unshallow).\n${tail(e)}`);
    }
    execFileSync("tar", ["-xf", archive, "-C", source]);
    shared = path.join(source, "mobile", "shared");
  }
  const gradle = path.join(repo, "mobile", process.platform === "win32" ? "gradlew.bat" : "gradlew");
  await run(
    gradle,
    ["-p", path.join(repo, "scripts/trial/phone"), "--project-cache-dir", path.join(out, `gradle-${age}`), `-Pshared=${shared}`, `-Page=${age}`, `-Pout=${path.join(out, age)}`, `-Pkotlin.project.persistent.dir=${path.join(out, "kotlin")}`, "--max-workers=3", "--console=plain", "-q", "handset"],
    { cwd: repo, maxBuffer: 1 << 26 },
  );
}

async function build(): Promise<void> {
  await mkdir(out, { recursive: true });
  const ages = [...new Set(chosen.map((s) => s.setup?.phone ?? "now"))];
  await Promise.all([run("go", ["build", "-o", hubProgram, "."], { cwd: path.join(repo, "hub") }), (async () => { for (const a of ages) await phone(a); })()]);
}

type Result = { scenario: Scenario; state: "passed" | "failed" | "not run"; seconds: number; why?: string; open: string[] };

async function play(s: Scenario, dir: string): Promise<Result> {
  const began = performance.now();
  const seconds = () => Math.round((performance.now() - began) / 1000);
  const why = s.cannot?.();
  if (why) return { scenario: s, state: "not run", seconds: 0, why, open: [] };
  const w = new World(path.join(dir, s.id), (line) => console.log(`[${s.id}] ${line}`));
  try {
    await w.begin(s.setup);
    await s.run(w);
    return { scenario: s, state: "passed", seconds: seconds(), open: w.open };
  } catch (e) {
    const said = (e as Error).name === "Error" ? (e as Error).message : ((e as Error).stack ?? String(e));
    console.log(`[${s.id}] FAILED: ${said}`);
    return { scenario: s, state: "failed", seconds: seconds(), why: said, open: w.open };
  } finally {
    await w.end();
  }
}

const clean = () => {
  killAll();
  SmallDisk.removeAll();
};
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => (clean(), process.exit(130)));

console.log("Building the hub and the phone…");
try {
  await build();
} catch (e) {
  console.error(`Could not build:\n${tail(e)}`);
  process.exit(2);
}
const dir = await mkdtemp(path.join(tmpdir(), "aitrack-trial-"));
const results: Result[] = [];
const waiting = [...chosen];
await Promise.all(Array.from({ length: Math.min(jobs, chosen.length) }, async () => {
  for (let s = waiting.shift(); s; s = waiting.shift()) results.push(await play(s, dir));
}));
clean();

console.log("");
const marks = { passed: "PASSED ", failed: "FAILED ", "not run": "NOT RUN" };
for (const s of chosen) {
  const r = results.find((x) => x.scenario === s)!;
  console.log(`${marks[r.state]}  ${s.id.padEnd(14)} ${s.title} (${r.seconds} s)`);
  if (r.why) console.log(`         ${r.why.split("\n")[0]}`);
  for (const o of r.open) console.log(`         still open: ${o}`);
}
const failed = results.filter((r) => r.state === "failed").length;
const missing = results.filter((r) => r.state === "not run").length;
const open = results.reduce((n, r) => n + r.open.length, 0);
console.log(`\n${results.length - failed - missing} of ${chosen.length} passed${missing ? `, ${missing} could not be played here` : ""}${open ? `; ${open} known ${open > 1 ? "things are" : "thing is"} still open` : ""}.`);
if (failed || keep) console.log(`Everyone's logs: ${dir}`);
// Something the computer started may still be writing in its home as it ends.
else await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
process.exit(failed ? 1 : 0);
