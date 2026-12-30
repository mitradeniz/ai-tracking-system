import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

// The tests run the code as it is written. People run it bundled into one file, in which a package may not load.
it("the bundled command starts", async () => {
  const root = path.join(import.meta.dirname, "..");
  const out = await mkdtemp(path.join(tmpdir(), "aitrack-cli-"));
  try {
    const { scripts, version } = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")) as { scripts: { build: string }; version: string };
    const file = path.join(out, "cli.mjs");
    const build = scripts.build.replace("--outfile=dist/cli.js", `--outfile="${file}"`);
    expect(build).toContain(file);
    execFileSync(build, { cwd: root, shell: true, stdio: "pipe", env: { ...process.env, PATH: `${path.join(root, "../../node_modules/.bin")}${path.delimiter}${process.env.PATH}` } });
    expect(execFileSync(process.execPath, [file, "--help"], { encoding: "utf8" })).toContain(`AI Tracking System ${version}`);
  } finally {
    await rm(out, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
