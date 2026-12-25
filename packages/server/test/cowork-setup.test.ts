import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CoworkBlock, SplitChange } from "@aitrack/core";
import { startServer, type RunningServer } from "../src/index.ts";
import { repo, until } from "./hub.ts";

const FAKE = path.join(repo, "packages/server/test/fixtures/fake-agent.mjs");
const TOKEN = "0123456789abcdef0123456789abcdef";

// Setting up that the computers work together, on one computer: the others are in ready.test.ts.
describe("nothing changes before the person approves", { timeout: 60_000 }, () => {
  let dir: string;
  let file: string;
  let app: RunningServer;
  let key: string;
  const env = { ...process.env };

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-setup-"));
    const code = path.join(dir, "code");
    await mkdir(path.join(code, ".git"), { recursive: true });
    await mkdir(path.join(dir, "bin"));
    file = path.join(code, "page.aitrack");
    const plan = { format: "aitrack", version: 1, project: { id: "page", name: "Page" }, agents: [{ id: "a", name: "a" }], tasks: [{ id: "X", title: "The form", agent: "a", instructions: "Build the form" }, { id: "Y", title: "Y", agent: "a", allowedPaths: ["api/"] }] };
    await writeFile(file, JSON.stringify(plan, null, 2));
    // A git that knows this remote, and by which nothing can be sent anywhere.
    await remote("https://github.com/acme/shop.git");
    app = await startServer({ port: 0, dataDir: path.join(dir, "data"), projects: [file], watch: false, controlToken: TOKEN, cloud: false, ready: { path: async () => path.join(dir, "bin") } });
    key = app.manager.list()[0]!.key;
  });
  afterEach(async () => {
    await app.close();
    for (const k of ["FAKE_MANAGER_ANSWER", "FAKE_LOG", "FAKE_FORMAT"]) if (env[k] === undefined) delete process.env[k];
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  const remote = (url: string) => writeFile(path.join(dir, "bin", "git"), url ? `#!/bin/sh\ncase "$*" in *"get-url"*) echo "${url}";; *remote) echo origin;; *) exit 1;; esac\n` : "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const post = async (at: string, body: object = {}) => {
    const res = await fetch(`${app.url}/api/projects/${key}/${at}`, { method: "POST", headers: { "x-aitrack-token": TOKEN, "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as { error?: string; at: string; blocks: CoworkBlock[]; changes: SplitChange[]; summary?: string; id: string; here: object } };
  };
  const plan = () => readFile(file, "utf8");

  it("the check, the suggestion and its preview leave the plan as it is; the approval writes it and turns the mode on", async () => {
    const before = await plan();
    const check = await post("cowork/check");
    expect(check).toMatchObject({ status: 200, body: { here: { repo: "same" }, others: [], offline: true, blocks: [] } });
    Object.assign(process.env, { FAKE_FORMAT: "codex", FAKE_LOG: path.join(dir, "log"), FAKE_MANAGER_ANSWER: 'So: {"tasks":[{"id":"X","allowedPaths":["src/form/"],"why":"only the form"},{"id":"Y","allowedPaths":["src/"]}],"summary":"Two at once"}' });
    const { body: job } = await post("cowork/suggest", { provider: "codex", binary: FAKE, language: "tr" });
    const answered = async () => (await (await fetch(`${app.url}/api/authoring/generate/${job.id}`, { headers: { "x-aitrack-token": TOKEN } })).json()) as { state: string; answer?: string };
    await until(async () => (await answered()).state !== "running", 30_000);
    // It is told what is missing and may only read.
    const asked = JSON.parse((await readFile(path.join(dir, "log"), "utf8")).trim().split("\n").at(-1)!) as { stdin: string; args: string[]; cwd: string };
    expect(asked.stdin).toContain("X | The form | a | ready | after: - | paths: MISSING\n  Build the form");
    expect(asked.stdin).toContain("Y | Y | a | ready | after: - | paths: api/");
    expect(asked.stdin).toContain('Write "why" and "summary" in Turkish.');
    expect(asked.args.join(" ")).toContain("read-only");
    const { body: seen } = await post("cowork/preview", { answer: (await answered()).answer });
    expect(seen).toEqual({ changes: [{ id: "X", allowedPaths: ["src/form/"], why: "only the form" }], dropped: [{ task: "Y", why: "hasPaths" }], summary: "Two at once" });
    expect(await plan()).toBe(before);

    expect((await post("cowork/apply", { at: check.body.at, changes: seen.changes })).status).toBe(200);
    const now = JSON.parse(await plan()) as { settings: object; tasks: Array<{ allowedPaths: string[] }> };
    expect([now.settings, now.tasks.map((t) => t.allowedPaths)]).toEqual([{ cowork: true }, [["src/form/"], ["api/"]]]);
    // Off again at any time, and then not on by the settings.
    expect((await post("info", { name: "Page", cowork: false })).status).toBe(200);
    expect((await post("info", { name: "Page", cowork: true })).status).toBe(409);
    expect(await plan()).not.toContain("cowork");
  });

  it("without a repository that others reach it stays off, whoever asks", async () => {
    const before = await plan();
    await remote("");
    const { body } = await post("cowork/check");
    expect(body.blocks).toEqual([{ why: "noRemote" }]);
    expect((await post("cowork/apply", { at: body.at, changes: [] })).status).toBe(409);
    expect((await post("info", { cowork: true })).status).toBe(409);
    expect(await plan()).toBe(before);
  });

  it("only what the person saw is written: another check, a plan that changed, or an answer that makes no sense", async () => {
    const change = { id: "X", allowedPaths: ["src/"] };
    expect((await post("cowork/apply", { changes: [change] })).status).toBe(409);
    const { body } = await post("cowork/check");
    expect((await post("cowork/apply", { at: "2026-01-01T00:00:00.000Z", changes: [change] })).status).toBe(409);
    expect((await post("cowork/apply", { at: body.at, changes: "X" })).status).toBe(422);
    await app.manager.saveTask(key, { id: "X", title: "The form", agent: "a", allowedPaths: ["own/"] }, "update");
    const before = await plan();
    const late = await post("cowork/apply", { at: body.at, changes: [change] });
    expect([late.status, late.body.error]).toEqual([409, expect.stringContaining("plan changed")]);
    expect(await plan()).toBe(before);
    expect((await post("cowork/apply", { at: body.at, changes: [] })).status).toBe(200);
    // Once: for the next time the computers are looked at again.
    expect((await post("cowork/apply", { at: body.at, changes: [] })).status).toBe(409);
  });
});
