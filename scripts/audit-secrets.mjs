// Looks for keys, tokens and personal data in this branch's history and in its files, on this computer: nothing is sent
// anywhere. It never prints a value, only the rule, the file and the line. Needs Go; run with: npm run audit:secrets
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** One version, whose content Go checks against its public list of checksums. */
const GITLEAKS = "github.com/zricethezav/gitleaks/v8@v8.30.1";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(path.join(tmpdir(), "audit-secrets-"));

const run = (command, args, options) => {
  const r = spawnSync(command, args, { encoding: "utf8", maxBuffer: 1 << 28, ...options });
  if (r.error) throw r.error;
  return r;
};

/** Runs one scan and says what it found. A scan that did not work is a failure, not a clean result. */
const scan = (what, cwd, args) => {
  const report = path.join(dir, "report.json");
  rmSync(report, { force: true });
  const r = run(path.join(dir, "gitleaks"), [...args, "--redact=100", "--no-banner", "--no-color", "--exit-code=9", "--report-format=json", `--report-path=${report}`], { cwd });
  if ((r.status !== 0 && r.status !== 9) || !existsSync(report)) throw new Error(`The scan of ${what} did not work:\n${r.stderr}`);
  const found = JSON.parse(readFileSync(report, "utf8"));
  if ((r.status === 9) !== found.length > 0) throw new Error(`The scan of ${what} contradicts its own report.`);
  // A scan of nothing would look clean.
  if (/\b(no|0) commits scanned|scanned ~0 bytes/.test(r.stderr)) throw new Error(`The scan of ${what} saw nothing:\n${r.stderr}`);
  for (const f of found) console.log(`${what}: ${f.RuleID} in ${f.File}:${f.StartLine}${f.Commit ? ` (commit ${f.Commit.slice(0, 7)})` : ""}`);
  console.log(`${what}: ${found.length ? `${found.length} found` : "nothing found"}`);
  return found.length;
};

try {
  if (run("git", ["rev-parse", "--is-shallow-repository"], { cwd: repo }).stdout.trim() !== "false") throw new Error("This clone has no whole history: git fetch --unshallow");
  const made = run("go", ["install", GITLEAKS], { cwd: dir, env: { ...process.env, GOBIN: dir, GOFLAGS: "" } });
  if (made.status !== 0) throw new Error(`gitleaks could not be built:\n${made.stderr}`);

  // What git knows of the folder as it is now, also when it is not committed yet; not what .gitignore leaves out.
  const tree = path.join(dir, "tree");
  for (const file of run("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: repo }).stdout.split("\0").filter(Boolean)) {
    if (!existsSync(path.join(repo, file)) || !lstatSync(path.join(repo, file)).isFile()) continue;
    mkdirSync(path.dirname(path.join(tree, file)), { recursive: true });
    cpSync(path.join(repo, file), path.join(tree, file));
  }

  // The history without its merges (git log shows no change of theirs); what a merge brought in is in the files.
  const found =
    scan("history", repo, ["git", ".", "--log-opts=HEAD", "--config=.gitleaks.toml"]) +
    scan("files", tree, ["dir", ".", "--config=.gitleaks.toml"]) +
    scan("files, personal data", tree, ["dir", ".", "--config=.github/gitleaks-files.toml"]);
  if (found) {
    console.log("\nA real key: do not push; revoke it first (SECURITY.md). No secret: an allowlist with its reason in .gitleaks.toml.");
    process.exitCode = 1;
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
