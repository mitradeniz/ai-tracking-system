import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deviceCode, newPayload, readPhoneBoard, signEnvelope, type PhoneBoard, type PublicJwk } from "@aitrack/core";
import { cloudCommand } from "../src/cloud/cli.ts";
import { CloudNode, ContentKeys, deviceKey, HubClient, NodeFiles, TrustStore, type NodeActions } from "../src/cloud/node.ts";
import { startServer } from "../src/index.ts";
import { go, readable, repo, startHub, until, wordsIn, noTasks, type TestHub } from "./hub.ts";

// The TypeScript node against the real Go hub: built here when Go is installed, skipped otherwise.
describe.skipIf(!go)("cloud node and the Go hub", () => {
  let dir: string;
  let hub: TestHub;
  let url: string;
  let setupCode: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-cloud-"));
    hub = await startHub(dir);
    ({ url, setupCode } = hub);
  }, 120_000);

  afterAll(() => hub?.stop());

  const phoneLike = (name: string) => hub.phone(name);
  const hubDisk = () => hub.disk();
  const PROJECT = "landing-page";

  it("pairs by the devices' own codes; the hub carries and stores only what it cannot read", { timeout: 60_000 }, async () => {
    const nodeFiles = new NodeFiles(path.join(dir, "node", "cloud"));
    await mkdir(nodeFiles.dir, { recursive: true });
    const aitrack = (...args: string[]) => cloudCommand([...args, "--data-dir", path.join(dir, "node")]);
    await aitrack("init", "--hub", url, "--hub-id", "hub.test", "--name", "Mac mini", "--setup-code", setupCode);
    const node = new HubClient({ hub: url, hubId: "hub.test", name: "Mac mini" }, await deviceKey(nodeFiles));
    const mac = { kid: node.key.kid, jwk: node.key.jwk, enc: node.key.enc };

    // The phone: waits, shows the code of its own key; the person types it on the computer.
    const phone = await phoneLike("Phone");
    const waiting = await phone.client.register(undefined, "app");
    expect(waiting.state).toBe("pending");
    expect(waiting).not.toHaveProperty("pairCode");
    await aitrack("approve", phone.code);
    expect((await new TrustStore(nodeFiles.trust).load()).get(phone.key.kid)).toMatchObject({ name: "Phone", via: "local", enc: phone.key.enc });
    // And the phone knows the computer by the computer's code.
    const onHub = (await phone.client.devices()).find((d) => d.kid === mac.kid)!;
    expect(await deviceCode(onHub.jwk)).toBe(await deviceCode(mac.jwk));
    await phone.trust.addLocal(onHub.jwk, "Mac mini");
    await phone.trust.sync(await phone.client.devices());
    expect(phone.trust.get(mac.kid)?.enc).toEqual(mac.enc);

    const eventsDir = path.join(dir, "node", "events");
    await mkdir(eventsDir, { recursive: true });
    const eventsFile = path.join(eventsDir, "p-local.jsonl");
    await writeFile(eventsFile, [{ id: "ev-1", type: "started", task: "T-01" }, { id: "ev-2", type: "done", task: "T-01", summary: "Gizli ödeme akışı" }].map((e) => JSON.stringify(e)).join("\n") + "\n");
    const calls: string[] = [];
    const kept: string[] = [];
    let board: Record<string, unknown> = { v: 1, counts: { total: 2, done: 1 }, tasks: [{ id: "T-01", title: "Gizli sayfa", status: "done" }] };
    const actions: NodeActions = {
      projects: () => [{ key: "p-local", hubId: PROJECT, name: "Gizli proje adı" }],
      run: async (key, task) => (calls.push(`run ${key} ${task}`), `started ${task}`),
      tasks: noTasks,
      handBack: async (_k, task) => (calls.push(`handBack ${task}`), "ok"),
      stopRuns: async () => (calls.push("stop"), "stopped 0"),
      stopLook: async (_k, then) => (calls.push(`look ${then}`), "stopped"),
      message: async (_k, text, images) => (calls.push(`message ${text}${images.map((i) => ` [${i}]`).join("")}`), "the manager reads it now"),
      editMessage: async (_k, id, text, images) => (calls.push(`edit ${id} ${text}${images.map((i) => ` [${i}]`).join("")}`), "changed"),
      unsend: async (_k, id) => (calls.push(`unsend ${id}`), "taken back"),
      addImage: async (_k, bytes) => (kept.push(Buffer.from(bytes).toString("utf8")), `img-${kept.length}`),
      readImage: async (_k, id) => {
        if (id !== "img-1") throw new Error("That image is not there any more.");
        return Buffer.from(kept[0]!);
      },
      board: () => board,
      manager: () => ({ v: 1, enabled: true, running: false, log: [{ message: "Gizli konuşma" }] }),
    };
    const logs: string[] = [];
    const cloud = new CloudNode(nodeFiles, eventsDir, actions, (m) => logs.push(m));
    expect(await cloud.start()).toBe(true);
    /** Sends a command and waits for its answer, opened. */
    const ask = async (from: HubClient, action: Parameters<HubClient["command"]>[2], args?: Record<string, unknown>) => {
      const { jti } = await from.command(mac, PROJECT, action, args);
      let r: Awaited<ReturnType<HubClient["result"]>> = null;
      await until(async () => Boolean((r = await from.result(jti, mac))));
      return r! as { ok: boolean; detail: string };
    };
    try {
      await until(async () => (await phone.client.call<{ last: number }>("GET", `v1/projects/${PROJECT}/events`).catch(() => ({ last: 0 }))).last === 2);
      const read = await phone.reader.events<{ id: string }>(PROJECT);
      expect(read.events.map((e) => [e.seq, e.body.id, e.by])).toEqual([[1, "ev-1", mac.kid], [2, "ev-2", mac.kid]]);
      // What happened to which task, and none of the words (cloud-out.test.ts).
      expect(read.events[1]!.body).toEqual({ id: "ev-2", type: "done", task: "T-01", prev: 1 });
      // Sent again (a restart that forgot how far it got): nothing twice. New lines go up when they come.
      await writeFile(nodeFiles.state, "{}");
      await writeFile(eventsFile, JSON.stringify({ id: "ev-3", type: "note", task: "T-02" }) + "\n", { flag: "a" });
      await cloud.pushAll();
      // One that was going on already takes the new line with it: pushAll does not wait for that.
      await until(async () => (await phone.client.call<{ last: number }>("GET", `v1/projects/${PROJECT}/events`)).last === 3);
      const more = await phone.reader.events<{ id: string }>(PROJECT, 2);
      expect(more.events.map((e) => [e.seq, e.body.id])).toEqual([[3, "ev-3"]]);

      // The board and the manager's state, for the phone; the same content is not written twice.
      await until(async () => Boolean(await phone.reader.doc(PROJECT, "manager")));
      expect(await phone.reader.doc(PROJECT, "board")).toMatchObject({ by: mac.kid, body: board });
      const rev = async () => (await phone.client.call<{ rev: number }>("GET", `v1/projects/${PROJECT}/docs/board`)).rev;
      const first = await rev();
      await cloud.publishAll();
      expect(await rev()).toBe(first);
      board = { ...board, counts: { total: 2, done: 2 } };
      await cloud.publishAll();
      // One that was going on already takes the new board with it: publishAll does not wait for that.
      await until(async () => (await phone.reader.doc<{ counts: { done: number } }>(PROJECT, "board"))?.body.counts.done === 2);
      expect((await phone.reader.doc<typeof board>(PROJECT, "board"))?.body.counts).toEqual({ total: 2, done: 2 });
      // Written once for the change, and not for the one before it.
      expect(await rev()).toBe(first + 1);

      // Commands and their results: closed for the one they are for, signed by the one that wrote them.
      expect(await ask(phone.client, "manager.message", { text: "Gizli soru: T-02 ne durumda?" })).toEqual({ ok: true, detail: "the manager reads it now" });
      expect(calls).toContain("message Gizli soru: T-02 ne durumda?");
      expect(await ask(phone.client, "task.run", { task: "T-02" })).toEqual({ ok: true, detail: "started T-02" });

      // An image goes over the hub closed, with its key in the command; taken, it is gone from there.
      const ref = await phone.client.putFile(PROJECT, Buffer.from("Gizli resim"));
      expect(await hubDisk()).toContain('{"n":');
      expect(await ask(phone.client, "manager.message", { text: "Bu ne?", images: [ref] })).toMatchObject({ ok: true });
      expect(calls).toContain("message Bu ne? [img-1]");
      expect(kept).toEqual(["Gizli resim"]);
      await expect(phone.client.takeFile(PROJECT, ref)).rejects.toThrow("no such file");
      expect(await ask(phone.client, "manager.message", { text: "Yine", images: [ref] })).toMatchObject({ ok: false });
      expect((await ask(phone.client, "manager.message", { text: "Yine", images: [{ ...(await phone.client.putFile(PROJECT, Buffer.from("x"))), key: ref.key }] })).detail).toMatch(/could not be opened/);
      expect(calls.filter((c) => c.startsWith("message Yine"))).toEqual([]);
      // A message is changed (the images it had by their id, new ones as files) and taken back.
      expect(await ask(phone.client, "manager.edit", { id: "msg-1", text: "Bu ne renk?", images: [{ id: "img-1" }, await phone.client.putFile(PROJECT, Buffer.from("İkinci"))] })).toEqual({ ok: true, detail: "changed" });
      expect(calls).toContain("edit msg-1 Bu ne renk? [img-1] [img-2]");
      expect(await ask(phone.client, "manager.unsend", { id: "msg-1" })).toEqual({ ok: true, detail: "taken back" });
      // The phone asks for an image of the conversation: its key comes in the answer, and is in no log.
      const image = await ask(phone.client, "manager.image", { id: "img-1" });
      const imageRef = JSON.parse(image.detail) as { file: string; key: string };
      expect(Buffer.from(await phone.client.takeFile(PROJECT, imageRef)).toString("utf8")).toBe("Gizli resim");
      expect(await readFile(nodeFiles.log, "utf8")).not.toContain(imageRef.key);
      expect(await ask(phone.client, "manager.image", { id: "../../key" })).toMatchObject({ ok: false });

      // The phone's key does not ask for the person: it can let nobody in and throw nobody out, not on the hub either.
      const finger = await phoneLike("Finger");
      await finger.client.register(undefined, "app", true);
      const listed = async (kid: string) => (await phone.client.devices()).find((d) => d.kid === kid);
      const approve = { kid: finger.key.kid, name: "Finger", kind: "app" as const, jwk: finger.key.jwk, strong: true };
      await expect(phone.client.approve(approve)).rejects.toThrow(/only a computer, or a key that asks for the person/);
      await expect(phone.client.revoke(mac.kid)).rejects.toThrow(/only a computer, or a key that asks for the person/);
      expect([(await listed(finger.key.kid))?.state, (await listed(mac.kid))?.state]).toEqual(["pending", "active"]);
      expect(cloud.trust.get(finger.key.kid)).toBeUndefined();
      expect(await ask(phone.client, "ping")).toEqual({ ok: true, detail: "pong" });

      // One whose key does, by the person's word on this computer: what it approves is trusted here too, and reads what this computer publishes.
      await aitrack("approve", finger.code, "--strong");
      await finger.trust.addLocal(mac.jwk, "Mac mini");
      expect((await ask(finger.client, "access.set", { access: "full" })).detail).not.toMatch(/Face ID/);
      const tablet = await phoneLike("Tablet");
      await tablet.client.register(undefined, "app");
      const second = { kid: tablet.key.kid, name: "Tablet", kind: "app" as const, jwk: tablet.key.jwk };
      await expect(finger.client.approve({ ...second, strong: true })).rejects.toThrow(/strength/);
      await finger.client.approve(second);
      await until(() => Boolean(cloud.trust.get(tablet.key.kid)?.enc));
      expect(cloud.trust.get(tablet.key.kid)).toMatchObject({ via: finger.key.kid });
      await tablet.trust.addLocal(mac.jwk, "Mac mini");
      await until(async () => Boolean(await tablet.reader.doc(PROJECT, "board")));
      expect(await ask(tablet.client, "manager.stop", { then: "again" })).toMatchObject({ ok: true });
      expect((await ask(tablet.client, "access.set", { access: "full" })).detail).toMatch(/Face ID/);

      // Revoked by the strong phone: gone here, and what is published from now on is closed for it.
      const tabletRaw = async () => (await phone.client.call<{ body: { key: string } }>("GET", `v1/projects/${PROJECT}/docs/board`)).body;
      const before = await tabletRaw();
      const had = (await new ContentKeys(tablet.files.keys).theirs(PROJECT, mac.kid)).map((k) => k.id);
      expect(had).toContain(before.key);
      await finger.client.revoke(tablet.key.kid);
      await until(() => !cloud.trust.get(tablet.key.kid)).catch((e: Error) => Promise.reject(new Error(`${e.message}: ${logs.join(" | ")}`)));
      await until(async () => !had.includes((await tabletRaw()).key));
      expect((await phone.reader.doc<typeof board>(PROJECT, "board"))?.body.counts).toEqual({ total: 2, done: 2 });

      // An active device this computer does not trust: its command is refused, and it reads nothing.
      const stranger = await phoneLike("Laptop");
      await stranger.client.register(undefined, "app");
      await node.approve({ kid: stranger.key.kid, name: "Laptop", kind: "app", jwk: stranger.key.jwk });
      await stranger.trust.addLocal(mac.jwk, "Mac mini");
      expect(await ask(stranger.client, "task.run", { task: "T-03" })).toEqual({ ok: false, code: "refused", detail: "refused: unknown or untrusted key" });
      expect(calls).not.toContain("run p-local T-03");
      expect(await stranger.reader.doc(PROJECT, "board")).toBeNull();
      expect((await stranger.reader.events(PROJECT)).events).toEqual([]);
      // Trusted with the code on its screen while the app runs: taken from now on. Taken out again: refused at once.
      await aitrack("trust", stranger.code);
      expect(await ask(stranger.client, "task.run", { task: "T-04" })).toMatchObject({ ok: true });
      await aitrack("untrust", stranger.key.kid);
      expect((await ask(stranger.client, "task.run", { task: "T-05" })).detail).toBe("refused: unknown or untrusted key");
      // Its approval on the hub does not bring it back when the lists are compared again.
      await cloud.trustChanged();
      expect((await new TrustStore(nodeFiles.trust).load()).get(stranger.key.kid)).toBeUndefined();

      // A hub that puts an older board back: the phone does not take it.
      const old = await phone.client.call<{ rev: number; body: unknown }>("GET", `v1/projects/${PROJECT}/docs/board`);
      board = { ...board, counts: { total: 3, done: 2 } };
      await cloud.publishAll();
      // It may be publishing at that moment (the list just changed): then it does so once more, and does not wait for that here.
      await until(async () => (await phone.reader.doc<{ counts: { total: number } }>(PROJECT, "board"))?.body.counts.total === 3);
      const lying = { call: async (m: string, p: string, b?: unknown) => (p.endsWith("/docs/board") ? old : phone.client.call(m, p, b)) } as unknown as HubClient;
      (phone.reader as unknown as { client: HubClient }).client = lying;
      expect(await phone.reader.doc(PROJECT, "board")).toBeNull();

      // This computer's policy: only what it allows, from the moment it says so.
      await writeFile(nodeFiles.policy, JSON.stringify({ allow: ["ping"] }));
      expect((await ask(phone.client, "task.reply", { task: "T-02", text: "go on" })).detail).toBe("refused: task.reply is not allowed on this computer");
      expect((await ask(phone.client, "ping")).detail).toBe("pong");

      // Every command is in this computer's own log; none of the words is on the hub's disk.
      const log = (await readFile(nodeFiles.log, "utf8")).trim().split("\n").map((l) => JSON.parse(l) as { detail: string });
      expect(log.map((l) => l.detail)).toEqual(expect.arrayContaining(["started T-02", "refused: unknown or untrusted key", "pong"]));
      const disk = readable(await hubDisk());
      expect(disk).toContain(PROJECT);
      // It would be seen: what the hub may read (who approved whom) is in base64 there, and is found.
      expect(wordsIn(disk, ["Phone", "device.trust"])).toEqual(["Phone", "device.trust"]);
      expect(wordsIn(disk, ["Gizli", "T-01", "T-02", "started", "manager.message", "task.run", "ne durumda"])).toEqual([]);
    } finally {
      cloud.stop();
    }

    // Off while the strong phone approved a device: it catches up when it is back.
    const finger = await phoneLike("Finger");
    const watch = await phoneLike("Watch");
    await watch.client.register(undefined, "app");
    await finger.client.approve({ kid: watch.key.kid, name: "Watch", kind: "app", jwk: watch.key.jwk });
    await new Promise((r) => setTimeout(r, 20));
    const again = new CloudNode(nodeFiles, eventsDir, actions, (m) => logs.push(m));
    await again.start();
    try {
      await until(() => Boolean(again.trust.get(watch.key.kid)?.enc));
      expect(again.trust.get(watch.key.kid)?.via).toBe(finger.key.kid);

      // A second computer, let in here as one: what the person does there counts here, and the other way round.
      const laptop = path.join(dir, "laptop");
      const there = (...args: string[]) => cloudCommand([...args, "--data-dir", laptop]);
      await there("init", "--hub", url, "--hub-id", "hub.test", "--name", "Laptop");
      const laptopKey = await deviceKey(new NodeFiles(path.join(laptop, "cloud")));
      await aitrack("approve", await deviceCode(laptopKey.jwk), "--computer");
      await there("trust", await deviceCode(mac.jwk), "--computer");
      const laptopNode = new CloudNode(new NodeFiles(path.join(laptop, "cloud")), path.join(laptop, "events"), { ...actions, projects: () => [] }, (m) => logs.push(m));
      await laptopNode.start();
      try {
        const pocket = await phoneLike("Pocket2");
        await pocket.client.register(undefined, "app");
        await there("approve", pocket.code);
        await until(() => again.trust.get(pocket.key.kid)?.via === laptopKey.kid);
        // Lost: taken out on the computer that did not let it in. The hub, the other computer and this one agree.
        await aitrack("revoke", pocket.key.kid);
        await until(() => !laptopNode.trust.get(pocket.key.kid) && !again.trust.get(pocket.key.kid));
        expect((await finger.client.devices()).find((d) => d.kid === pocket.key.kid)?.state).toBe("revoked");
        // The first phone takes itself out, without a strong key.
        await phone.client.revoke(phone.key.kid);
        await until(() => !again.trust.get(phone.key.kid));
        expect(again.trust.get(laptopKey.kid)).toMatchObject({ kind: "node", changesDevices: true });
      } finally {
        laptopNode.stop();
      }
    } finally {
      again.stop();
    }
  });

  it("hears of a device that is taken out while it connects, or while the hub does not give the list", { timeout: 30_000 }, async () => {
    const files = new NodeFiles(path.join(dir, "node", "cloud"));
    const boss = new HubClient({ hub: url, hubId: "hub.test", name: "Mac mini" }, await deviceKey(files));
    const [lost, second] = [await phoneLike("Lost"), await phoneLike("Lost too")];
    await lost.client.register(undefined, "app");
    await second.client.register(undefined, "app");
    const late = new NodeFiles(path.join(dir, "late", "cloud"));
    await mkdir(late.dir, { recursive: true });
    await writeFile(late.config, JSON.stringify({ hub: url, hubId: "hub.test", name: "Late" }));
    const me = new HubClient({ hub: url, hubId: "hub.test", name: "Late" }, await deviceKey(late));
    await me.register(undefined, "node");
    await boss.approve({ kid: me.key.kid, name: "Late", kind: "node", jwk: me.key.jwk });
    await boss.approve({ kid: lost.key.kid, name: "Lost", kind: "app", jwk: lost.key.jwk });
    await boss.approve({ kid: second.key.kid, name: "Lost too", kind: "app", jwk: second.key.jwk });
    await new TrustStore(late.trust).addLocal(boss.key.jwk, "Mac mini", { kind: "node" });
    // It has the list with the phone in it; the other computer takes the phone out; only then the hub answers its next request.
    let listed = false;
    let revoked = false;
    let busy = 0;
    let streams = 0;
    setFlagsFromString("--expose-gc");
    const collect = runInNewContext("gc") as () => void;
    const slow: typeof fetch = async (input, init) => {
      if (String(input).endsWith("/v1/stream")) streams += 1;
      // Between opening the stream and reading it, garbage is collected: that ended the stream.
      else if (streams) {
        collect();
        await new Promise((r) => setTimeout(r, 5));
      }
      if (busy && String(input).endsWith("/v1/devices")) {
        busy -= 1;
        return new Response('{"error":"too many requests"}', { status: 429 });
      }
      if (listed && !revoked) {
        revoked = true;
        await boss.revoke(lost.key.kid);
      }
      const res = await fetch(input, init);
      if (String(input).endsWith("/v1/devices")) listed = true;
      return res;
    };
    const none = async () => "ok";
    const node = new CloudNode(late, path.join(dir, "late", "events"), {
      projects: () => [{ key: "p-late", hubId: "late", name: "Late" }],
      run: none, tasks: noTasks, handBack: none, stopRuns: none, stopLook: none, message: none, editMessage: none, unsend: none, addImage: none, readImage: async () => new Uint8Array(),
      board: () => ({ v: 1 }),
      manager: () => null,
    }, () => undefined, slow);
    await node.start();
    try {
      await until(() => revoked && Boolean(node.trust.get(second.key.kid)) && !node.trust.get(lost.key.kid));
      // The hub says it once, and at that moment has no list to give.
      busy = 1;
      await boss.revoke(second.key.kid);
      await until(() => !node.trust.get(second.key.kid));
      expect(busy).toBe(0);
      expect(streams).toBe(1);
      expect(node.trust.get(boss.key.kid)).toBeDefined();
    } finally {
      node.stop();
    }
  });

  it("gives a project to one computer at a time, and to the next when it stops", { timeout: 60_000 }, async () => {
    // Two more computers with the same project, approved from the first.
    const boss = new HubClient({ hub: url, hubId: "hub.test", name: "Mac mini" }, await deviceKey(new NodeFiles(path.join(dir, "node", "cloud"))));
    const start = async (name: string, lead: "first" | "backup") => {
      const files = new NodeFiles(path.join(dir, name, "cloud"));
      await mkdir(files.dir, { recursive: true });
      await writeFile(files.config, JSON.stringify({ hub: url, hubId: "hub.test", name, lead }));
      const c = new HubClient({ hub: url, hubId: "hub.test", name }, await deviceKey(files));
      await c.register(undefined, "node");
      await boss.approve({ kid: c.key.kid, name, kind: "node", jwk: c.key.jwk });
      const none = async () => "ok";
      const node = new CloudNode(files, path.join(dir, name, "events"), {
        projects: () => [{ key: "p-shared", hubId: "shared", name: "Shared" }],
        run: none, tasks: noTasks, handBack: none, stopRuns: none, stopLook: none, message: none, editMessage: none, unsend: none, addImage: none, readImage: async () => new Uint8Array(),
        board: () => ({ v: 1, from: name }),
        manager: () => null,
      });
      const changes: boolean[] = [];
      node.onLead = () => changes.push(node.leadOf("p-shared").here);
      await node.start();
      return { node, kid: c.key.kid, changes, client: c };
    };
    const one = await start("one", "first");
    await until(() => one.changes.at(-1) === true);
    const two = await start("two", "first");
    try {
      await until(() => Boolean(two.node.leadOf("p-shared").holder));
      expect(two.node.leadOf("p-shared")).toMatchObject({ here: false, holder: one.kid });
      expect(two.changes).not.toContain(true);
      // Only the one that manages it publishes it.
      const by = async () => (await boss.call<{ body?: { kid: string } }>("GET", "v1/projects/shared/docs/board")).body?.kid;
      await until(async () => (await by()) === one.kid);
      await two.node.publishAll();
      expect(await by()).toBe(one.kid);
      // It stops: the other takes over at once, and publishes over it.
      one.node.stop();
      await until(() => two.changes.at(-1) === true, 15_000);
      expect(two.node.leadOf("p-shared")).toEqual({ here: true });
      await until(async () => (await by()) === two.kid);
    } finally {
      one.node.stop();
      two.node.stop();
    }
  });

  it("shows the phone what waits for the person with its options, and drops it once it is answered", { timeout: 90_000 }, async () => {
    // The app itself, with a copy of the example project, on this hub; its chats are a stand-in CLI.
    const data = path.join(dir, "studio");
    const token = "0123456789abcdef0123456789abcdef";
    const plan = path.join(dir, "studio-plan", "page.aitrack");
    await mkdir(path.dirname(plan), { recursive: true });
    const example = JSON.parse(await readFile(path.join(repo, "examples", "landing-page.aitrack"), "utf8")) as { project: { id: string }; settings: object };
    await writeFile(plan, JSON.stringify({ ...example, project: { ...example.project, id: "studio-page" }, settings: { ...example.settings, repoPath: path.dirname(plan) } }));
    const files = new NodeFiles(path.join(data, "cloud"));
    await mkdir(files.dir, { recursive: true });
    await writeFile(files.config, JSON.stringify({ hub: url, hubId: "hub.test", name: "Studio" }));
    const boss = new HubClient({ hub: url, hubId: "hub.test", name: "Mac mini" }, await deviceKey(new NodeFiles(path.join(dir, "node", "cloud"))));
    const studio = new HubClient({ hub: url, hubId: "hub.test", name: "Studio" }, await deviceKey(files));
    await studio.register(undefined, "node");
    await boss.approve({ kid: studio.key.kid, name: "Studio", kind: "node", jwk: studio.key.jwk });
    const phone = await phoneLike("Pocket");
    await phone.client.register(undefined, "app");
    await cloudCommand(["approve", phone.code, "--data-dir", data]);
    await phone.trust.addLocal(studio.key.jwk, "Studio");
    await phone.trust.sync(await phone.client.devices());

    const before = { ...process.env };
    Object.assign(process.env, { AITRACK_NO_LOGIN_SHELL: "1", FAKE_FORMAT: "codex", FAKE_SCENARIO: "sleep" });
    const app = await startServer({ port: 0, dataDir: data, projects: [plan], watch: false, controlToken: token, managerDelayMs: 60_000 });
    const key = app.manager.list()[0]!.key;
    const post = async (at: string, body: unknown) => {
      const res = await fetch(`${app.url}${at}`, { method: "POST", headers: { "content-type": "application/json", "x-aitrack-token": token }, body: JSON.stringify(body) });
      expect(res.status, `${at}: ${await res.clone().text()}`).toBeLessThan(300);
    };
    // Until the app told the hub about the project there is none.
    const board = async () => (await phone.reader.doc("studio-page", "board").catch(() => null))?.body;
    /** The board the phone has, once it is as asked: at most a few seconds after what was done. */
    const seen = async (check: (b: PhoneBoard) => boolean): Promise<PhoneBoard> => {
      let b: PhoneBoard | null = null;
      await until(async () => Boolean((b = readPhoneBoard(await board())) && check(b)), 7000, 250).catch(() => {
        throw new Error(`the phone still has ${JSON.stringify(b)}`);
      });
      return b!;
    };
    const about = (b: PhoneBoard, task: string) => (b.waiting ?? []).filter((w) => w.task === task);
    const asks = (task: string, agent: string, question: string) =>
      post("/api/report", {
        project: "studio-page", task, agent, status: "blocked", reason: "Zürafa kararı bekliyor", summary: "Zürafa sayfası hazır: /Users/zebra/gizli/plan.md",
        issues: [{ title: question, detail: "Leylak ile FLAMINGO_KEY=kuzgun arasında kaldım.", kind: "needs-you", fix: "Bukalemun istemi", choices: [{ label: "Kestane rengi", reply: "Karabatak gibi yap", recommended: true }, { label: "Menekşe rengi", reply: "Pelikan gibi yap" }] }],
      });
    try {
      // Codex A took T-01, which was planned for Codex B, and has a conversation to go on with.
      await post(`/api/projects/${key}/runners/codex-a`, { runner: { provider: "codex", binary: path.join(repo, "packages/server/test/fixtures/fake-agent.mjs"), sessionId: "fake-session" } });
      expect((await seen((b) => b.waiting !== undefined)).waiting).toEqual([]);

      // Held back until a time: no task changes, only when it goes. The phone knows it as soon.
      const later = new Date(Date.now() + 86_400_000).toISOString();
      await post(`/api/projects/${key}/later`, { task: "T-04", at: later, note: "Zebra ile" });
      expect((await seen((b) => Boolean(b.tasks.find((x) => x.id === "T-04")?.later))).tasks.find((x) => x.id === "T-04")?.later).toEqual({ at: later, by: "person", note: "Zebra ile" });

      await asks("T-01", "codex-a", "Ornitorenk hangi renk olsun?");
      const first = await seen((b) => about(b, "T-01").length > 0);
      expect(about(first, "T-01")).toEqual([
        {
          id: expect.any(String), task: "T-01", kind: "decision", agent: "codex-a", since: expect.any(String),
          question: "Ornitorenk hangi renk olsun?", detail: "Leylak ile FLAMINGO_KEY=••• arasında kaldım.",
          choices: [{ label: "Kestane rengi", recommended: true }, { label: "Menekşe rengi" }], text: true,
        },
      ]);
      expect(first.tasks.find((x) => x.id === "T-01")).toMatchObject({ shown: "needs_you", last: "Zürafa sayfası hazır: plan.md", can: ["task.answer", "task.reply", "task.later"] });
      for (const never of ["Bukalemun", "Karabatak", "Pelikan", "kuzgun", "zebra"]) expect(JSON.stringify(first), never).not.toContain(never);

      // Answered from the phone, in words: the chat that has it works on it, and it waits no more.
      const mac = { kid: studio.key.kid, jwk: studio.key.jwk, enc: studio.key.enc };
      const { jti } = await phone.client.command(mac, "studio-page", "task.reply", { task: "T-01", text: "Kestane olsun" });
      let result: Awaited<ReturnType<HubClient["result"]>> = null;
      await until(async () => Boolean((result = await phone.client.result(jti, mac))), 8000, 250);
      expect(result).toMatchObject({ ok: true });
      const answered = await seen((b) => !about(b, "T-01").length);
      expect(answered.tasks.find((x) => x.id === "T-01")).toMatchObject({ status: "in_progress" });
      // What was written to the chat is not what the chat wrote.
      expect(JSON.stringify(answered)).not.toContain("Kestane olsun");

      // Another one: resolved in the desktop app, then one that the manager gets when it is turned on.
      await asks("T-03", "codex-a", "Ornitorenk şapka taksın mı?");
      await seen((b) => about(b, "T-03").length === 1);
      await post(`/api/projects/${key}/tasks/T-03/issues`, { state: "resolved", title: "Ornitorenk şapka taksın mı?" });
      await post("/api/report", { project: "studio-page", task: "T-03", agent: "codex-a", status: "progress", summary: "Devam ediyorum" });
      await seen((b) => !about(b, "T-03").length);
      await asks("T-03", "codex-a", "Ornitorenk gözlük taksın mı?");
      await seen((b) => about(b, "T-03").length === 1);
      // Nothing happens to the task itself here, only to who answers it.
      await post(`/api/projects/${key}/tasks/T-03/person`, { yours: true });
      await post(`/api/projects/${key}/manager`, { enabled: true, provider: "codex", binary: path.join(repo, "packages/server/test/fixtures/fake-agent.mjs") });
      const mine = await seen((b) => Boolean(b.tasks.find((x) => x.id === "T-03")?.can?.includes("task.handBack")));
      expect(about(mine, "T-03")).toHaveLength(1);
      await phone.client.command(mac, "studio-page", "task.handBack", { task: "T-03" });
      await seen((b) => !about(b, "T-03").length);

      // None of the words is on the hub's disk, nor the board's own names for what waits.
      const disk = readable(await hubDisk());
      expect(wordsIn(disk, ["studio-page", "Pocket", "device.trust"])).toEqual(["studio-page", "Pocket", "device.trust"]);
      const all = "Ornitorenk hangi renk olsun şapka taksın gözlük Leylak FLAMINGO kuzgun Kestane Menekşe Bukalemun Karabatak Pelikan Zürafa zebra Zebra gizli plan.md needs_you decision choices".split(" ");
      expect(wordsIn(disk, all)).toEqual([]);
    } finally {
      await app.close();
      for (const k of ["AITRACK_NO_LOGIN_SHELL", "FAKE_FORMAT", "FAKE_SCENARIO"]) if (before[k] === undefined) delete process.env[k];
        else process.env[k] = before[k];
    }
  });
});
