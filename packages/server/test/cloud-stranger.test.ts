import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deviceCode } from "@aitrack/core";
import type { CloudView } from "../src/cloud/admin.ts";
import { cloudCommand } from "../src/cloud/cli.ts";
import { CloudNode, deviceKey, HubClient, NodeFiles, TrustStore, type HubDevice } from "../src/cloud/node.ts";
import { startServer, type RunningServer } from "../src/index.ts";
import type { RunnerState } from "../src/runners/runs.ts";
import { go, noTasks, repo, startHub, until, type TestHub } from "./hub.ts";

const TOKEN = "0123456789abcdef0123456789abcdef";
const PROJECT = "stranger-page";

describe.skipIf(!go)("a project that a computer manages which is not trusted here", () => {
  let dir: string;
  let hub: TestHub;
  let app: RunningServer;
  let key: string;
  let files: NodeFiles;
  let projectName: string;
  const nodes: CloudNode[] = [];
  /** How often the screens were told of something new in the project. */
  let told = 0;

  const call = async (method: string, at: string, body?: unknown) => {
    const res = await fetch(`${app.url}${at}`, { method, headers: { "content-type": "application/json", "x-aitrack-token": TOKEN }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return { status: res.status, json: (await res.json()) as unknown };
  };
  const ask = async <T>(method: string, at: string, body?: unknown): Promise<T> => {
    const { status, json } = await call(method, at, body);
    expect(status, JSON.stringify(json)).toBe(200);
    return json as T;
  };
  const screen = () => ask<CloudView>("GET", "/api/cloud");
  const state = () => ask<RunnerState>("GET", `/api/projects/${key}/runners`);
  /** What the header of the project goes by. */
  const lead = async () => (await state()).lead;

  /** Another computer with the project on this hub, let in by this one: for the hub only, nobody is trusted by it here. */
  const computer = async (name: string) => {
    const own = new NodeFiles(path.join(dir, name.toLowerCase(), "cloud"));
    await mkdir(own.dir, { recursive: true });
    await writeFile(own.config, JSON.stringify({ hub: hub.url, hubId: "hub.test", name }));
    const { key: k } = new HubClient({ hub: hub.url, hubId: "hub.test", name }, await deviceKey(own));
    const client = new HubClient({ hub: hub.url, hubId: "hub.test", name }, k);
    await client.register(undefined, "node");
    const boss = new HubClient({ hub: hub.url, hubId: "hub.test", name: "Mini" }, await deviceKey(files));
    await boss.approve({ kid: k.kid, name, kind: "node", jwk: k.jwk });
    const none = async () => "ok";
    const node = new CloudNode(
      own,
      path.join(dir, name.toLowerCase(), "events"),
      {
        projects: () => [{ key: "p", hubId: PROJECT, name: "Theirs" }],
        run: none, tasks: noTasks, handBack: none, stopRuns: none, stopLook: none, message: none, editMessage: none, unsend: none, addImage: none, readImage: async () => new Uint8Array(),
        board: () => ({ v: 1 }),
        manager: () => null,
      },
      () => undefined,
    );
    await node.start();
    nodes.push(node);
    return { node, kid: k.kid, code: await deviceCode(k.jwk) };
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-cloud-stranger-"));
    hub = await startHub(dir);
    const data = path.join(dir, "mini");
    files = new NodeFiles(path.join(data, "cloud"));
    await mkdir(files.dir, { recursive: true });
    await cloudCommand(["init", "--hub", hub.url, "--hub-id", "hub.test", "--name", "Mini", "--setup-code", hub.setupCode, "--data-dir", data]);
    // It leaves the projects to the others at first, so that who manages them is no change of what it does itself.
    await cloudCommand(["lead", "never", "--data-dir", data]);
    const plan = path.join(dir, "page.aitrack");
    const example = JSON.parse(await readFile(path.join(repo, "examples", "landing-page.aitrack"), "utf8")) as { project: { id: string; name: string } };
    projectName = example.project.name;
    await writeFile(plan, JSON.stringify({ ...example, project: { ...example.project, id: PROJECT } }));
    app = await startServer({ port: 0, dataDir: data, projects: [plan], watch: false, controlToken: TOKEN, managerDelayMs: 60_000 });
    key = app.manager.list()[0]!.key;
    app.runs.on("runners", () => void (told += 1));
    await until(async () => (await screen()).status?.connected === true, 15_000);
  }, 120_000);

  afterAll(async () => {
    for (const n of nodes) n.stop();
    await app?.close();
    await hub?.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it("is said with the computer's name, never its id, until the person trusts it or revokes it", { timeout: 150_000 }, async () => {
    // A trusted one first: named, and no warning.
    const studio = await computer("Studio");
    await ask("POST", "/api/cloud/trust", { code: studio.code, strong: false, computer: true });
    await until(async () => (await lead())?.name === "Studio", 30_000);
    expect(await lead()).toEqual({ here: false, holder: studio.kid, name: "Studio" });
    expect(await screen()).not.toHaveProperty("strangers");

    // It stops, and one that nobody trusts here takes over: the screens hear of it, although this computer still manages nothing.
    const old = await computer("Old Mac");
    told = 0;
    studio.node.stop();
    await until(async () => (await lead())?.name === "Old Mac", 45_000);
    expect(await lead()).toEqual({ here: false, holder: old.kid, name: "Old Mac", untrusted: true });
    await until(() => told > 0, 15_000);
    expect((await screen()).strangers).toEqual([{ kid: old.kid, name: "Old Mac", projects: [projectName] }]);

    // Trusted: like any other. Not any more: the warning, at once.
    await ask("POST", "/api/cloud/trust", { code: old.code, strong: false, computer: true });
    expect(await lead()).toEqual({ here: false, holder: old.kid, name: "Old Mac" });
    expect(await screen()).not.toHaveProperty("strangers");
    told = 0;
    await ask("POST", "/api/cloud/untrust", { kid: old.kid });
    expect(told).toBeGreaterThan(0);
    expect(await lead()).toMatchObject({ untrusted: true, name: "Old Mac" });
    // It is on the hub as before: what the question before it says is so.
    const listed = (await screen()).devices!.find((d) => d.kid === old.kid);
    expect(listed).toMatchObject({ name: "Old Mac", kind: "node", state: "active" });
    expect(listed).not.toHaveProperty("trusted");

    // This computer wants it now, and does not get it: nothing starts here, and a task is not sent from here.
    await ask("POST", "/api/cloud/settings", { lead: "first" });
    await until(async () => (await lead())?.untrusted === true, 30_000);
    const task = app.manager.context(key).project.tasks[0]!.id;
    expect(await call("POST", `/api/projects/${key}/tasks/${task}/away`, {})).toEqual({ status: 409, json: { error: "A computer that is not trusted here manages this project now: revoke it, or trust it again with its code if it is yours." } });

    // What the hub says of it is only shown: without what would hide or turn text, and nothing in its place when there is no name.
    const seen = (app.cloud as unknown as { devices: HubDevice[] }).devices;
    const it_ = seen.find((d) => d.kid === old.kid)!;
    for (const [name, shown] of [["Old\u202e\u200b Mac\n", "Old Mac"], ["x".repeat(300), "x".repeat(80)], ["", undefined], [undefined, undefined]] as const) {
      Object.assign(it_, { name });
      const l = app.cloud!.leadOf(key);
      expect(l.untrusted).toBe(true);
      expect(l.name).toBe(shown);
      expect(app.cloud!.strangers()[0]!.name).toBe(shown);
    }
    seen.splice(seen.indexOf(it_), 1);
    expect(app.cloud!.leadOf(key)).toEqual({ here: false, holder: old.kid, untrusted: true });
    expect(app.cloud!.strangers()).toEqual([{ kid: old.kid, projects: [projectName] }]);

    // Out of the hub: this computer takes over by itself.
    expect(await ask("POST", "/api/cloud/revoke", { kid: old.kid })).toEqual({ hub: true });
    await until(async () => (await lead()) === undefined, 60_000);
    expect(app.cloud!.leadOf(key)).toEqual({ here: true });
    expect(await screen()).not.toHaveProperty("strangers");
  });

  it("names nobody by an id where a name is missing: who approved a device, and whom a task was sent to", { timeout: 30_000 }, async () => {
    const [pad, gone] = await Promise.all(["Pad", "Gone"].map((n) => hub.phone(n)));
    await new TrustStore(files.trust).addLocal(pad!.key.jwk, "Pad", { enc: pad!.key.enc });
    const list = JSON.parse(await readFile(files.trust, "utf8")) as { keys: Array<{ kid: string; via: string }> };
    list.keys.find((k) => k.kid === pad!.key.kid)!.via = gone!.key.kid;
    await writeFile(files.trust, JSON.stringify(list));
    const view = await screen();
    expect(view.devices!.find((d) => d.kid === pad!.key.kid)?.trusted).toEqual({ name: "Pad" });
    const task = app.manager.context(key).project.tasks[0]!.id;
    const offers = (app.cloud as unknown as { offers: { any: boolean; to(hubId: string, task: string): string | undefined } }).offers;
    Object.defineProperty(offers, "any", { value: true, configurable: true });
    const before = offers.to.bind(offers);
    offers.to = () => gone!.key.kid;
    try {
      expect(app.cloud!.sentTo(key, task)).toBe("");
      expect(() => app.manager.refuseElsewhere(key, task)).toThrow(`${task} was sent to another computer, and it is not known yet whether it began there.`);
      offers.to = () => pad!.key.kid;
      await app.cloud!.trust.load();
      expect(() => app.manager.refuseElsewhere(key, task)).toThrow(`${task} was sent to another computer (Pad), and it is not known yet`);
    } finally {
      offers.to = before;
      Reflect.deleteProperty(offers, "any");
    }
  });
});
