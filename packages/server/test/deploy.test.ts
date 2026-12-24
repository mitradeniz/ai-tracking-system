/** What a stranger who sets up a hub of their own depends on: nobody else's address, and a script that asks for theirs. */

import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const script = path.join(repo, "deploy/server-setup.sh");

describe.skipIf(process.platform === "win32")("deploy/server-setup.sh", () => {
  let dir = "";
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "aitrack-deploy-"));
    // Stand-ins that only write down that they were called; "id" says "not root", so the script never gets further than that.
    for (const name of ["id", "tee", "apt-get", "git", "docker", "swapon", "fallocate", "chmod"]) {
      writeFileSync(path.join(dir, name), `#!/bin/sh\necho ${name} >>"${dir}/called"\necho 1000\n`);
      chmodSync(path.join(dir, name), 0o755);
    }
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function run(shell: string, env: Record<string, string> = {}): { status: number | null; said: string; called: string } {
    rmSync(path.join(dir, "called"), { force: true });
    const r = spawnSync(shell, [script], { env: { PATH: `${dir}:/usr/bin:/bin`, ...env }, encoding: "utf8" });
    return { status: r.status, said: r.stdout + r.stderr, called: existsSync(path.join(dir, "called")) ? readFileSync(path.join(dir, "called"), "utf8").trim() : "" };
  }

  it.each([{}, { HUB_HOST: "" }])("does nothing without a host name and says what to write (%o)", (env) => {
    const r = run("/bin/bash", env as Record<string, string>);
    expect(r).toMatchObject({ status: 1, called: "" });
    for (const says of ["Nothing was changed", "sudo HUB_HOST=hub.example.com bash server-setup.sh", "export HUB_HOST=hub.example.com", "sudo aitrack-hub-update"]) expect(r.said).toContain(says);
  });

  it("goes on with one, and still refuses what is none", () => {
    expect(run("/bin/bash", { HUB_HOST: "hub.example.com" })).toMatchObject({ status: 1, called: "id", said: "Run it as root (sudo).\n" });
  });

  it.skipIf(!existsSync("/bin/dash"))("says in dash that it needs bash, with a host name or without", () => {
    for (const env of [{}, { HUB_HOST: "hub.example.com" }]) {
      const r = run("/bin/dash", env as Record<string, string>);
      expect(r).toMatchObject({ status: 1, called: "" });
      expect(r.said).toMatch(/^This needs bash, not sh: .*\n$/);
    }
  });
});

it("no file has the address of somebody's real hub", () => {
  const lines = execFileSync("git", ["grep", "-nIE", "hub\\.[a-z0-9-]+\\.[a-z]"], { cwd: repo, encoding: "utf8" }).split("\n");
  const found = lines.flatMap((l) => [...l.matchAll(/(?<![\w.-])hub\.([a-z0-9-]+)\.(com|net|org|dev|app|io)\b/g)].filter((m) => m[1] !== "example").map(() => l));
  expect(found).toEqual([]);
  // The example that is signed has it inside its payload too.
  const { valid } = JSON.parse(execFileSync("git", ["show", ":protocol/vectors/envelope.json"], { cwd: repo, encoding: "utf8" })) as { valid: Array<{ name: string; envelope: { payload: string } }> };
  const auth = valid.find((v) => v.name === "auth")!;
  expect(JSON.parse(Buffer.from(auth.envelope.payload, "base64url").toString()).aud).toBe("hub.example.com");
});

it("a server is set up from the released branch, main", () => {
  expect(readFileSync(script, "utf8")).toContain('\nBRANCH="${BRANCH:-main}"\n');
  const address = /ai-tracking-system\/([\w.-]+)\/deploy\/server-setup\.sh/g;
  // The guide has the lines; the READMEs show the cloud version and send to the website for the setup.
  for (const [file, branches] of [["docs/cloud/deploy.md", ["main"]], ["README.md", []], ["README.tr.md", []]] as const) {
    const text = readFileSync(path.join(repo, file), "utf8");
    expect([...text.matchAll(address)].map((m) => m[1]), file).toEqual(branches);
    if (!branches.length) expect(text, file).toContain("https://aitrackingsystem.com");
  }
  // git grep ends with 1 when it finds nothing.
  const others = spawnSync("git", ["grep", "-nIE", "ai-tracking-system/((tree|blob|raw|refs/heads)/)?cloud/", "--", "*.md", "deploy", "hub"], { cwd: repo, encoding: "utf8" });
  expect(others).toMatchObject({ status: 1, stdout: "" });
});
