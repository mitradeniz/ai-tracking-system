import { mkdirSync, rmSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { newContentKey, sealContent } from "@aitrack/core";
import { CloudNode, ContentKeys, deviceKey, HubClient, NodeFiles, TrustStore, type NodeActions } from "../src/cloud/node.ts";
import { go, noTasks, startHub, until, type TestHub } from "./hub.ts";

const PROJECT = "demo";

/** The keys file as this version writes it. */
interface Kept {
  own?: Record<string, { id: string; key: string; gave: string[]; there: string[] }>;
}
const kept = async (file: string) => JSON.parse(await readFile(file, "utf8")) as Kept;

describe("the content keys' own record", () => {
  let dir: string;
  let file: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-record-"));
    file = path.join(dir, "keys.json");
  });
  afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const trusts = (...kids: string[]) => new Set(kids);

  it("has a device from before its key goes out, whatever the hub says of it later", async () => {
    const keys = new ContentKeys(file);
    const { key, missing } = await keys.mine(PROJECT, trusts("d_lost", "d_stays"));
    expect(missing).toEqual(["d_lost", "d_stays"]);
    await keys.giving(PROJECT, key.id, ["d_lost", "d_stays"]);
    expect((await kept(file)).own![PROJECT]).toMatchObject({ id: key.id, gave: ["d_lost", "d_stays"], there: [] });
    // Sent, and it goes again as long as the hub does not have it.
    expect((await keys.mine(PROJECT, trusts("d_lost", "d_stays"))).missing).toEqual(["d_lost", "d_stays"]);
    await keys.kept(PROJECT, key.id, ["d_lost", "d_stays"], false);
    expect(await keys.mine(PROJECT, trusts("d_lost", "d_stays"))).toEqual({ key, missing: [] });
    // The hub has none of it, or only some: that is what goes again, and no more.
    await keys.kept(PROJECT, key.id, ["d_stays"], true);
    expect(await keys.mine(PROJECT, trusts("d_lost", "d_stays"))).toEqual({ key, missing: ["d_lost"] });
    await keys.kept(PROJECT, key.id, [], true);
    expect((await kept(file)).own![PROJECT]).toMatchObject({ gave: ["d_lost", "d_stays"], there: [] });
    // Taken out, also seen from the next start: a new key, which nobody has.
    const next = await new ContentKeys(file).mine(PROJECT, trusts("d_stays"));
    expect(next.key.id).not.toBe(key.id);
    expect(next.key.key).not.toBe(key.key);
    expect(next.missing).toEqual(["d_stays"]);
    expect((await kept(file)).own![PROJECT]).toMatchObject({ gave: [], there: [] });
  });

  it("takes a device from the hub that it does not have itself: the file may come from a backup", async () => {
    const keys = new ContentKeys(file);
    const { key } = await keys.mine(PROJECT, trusts("d_stays"));
    await keys.kept(PROJECT, key.id, ["d_stays", "d_lost"], true);
    expect((await keys.mine(PROJECT, trusts("d_stays"))).key.id).not.toBe(key.id);
    // What it says of another key changes nothing.
    const now = (await keys.mine(PROJECT, trusts("d_stays"))).key;
    await keys.kept(PROJECT, key.id, ["d_lost"], true);
    expect((await keys.mine(PROJECT, trusts("d_stays"))).key).toEqual(now);
    await expect(keys.giving(PROJECT, key.id, ["d_stays"])).rejects.toThrow("There is a new content key since.");
  });

  it("does not go on with a key of an older version, whose list may leave a device out; others' keys stay", async () => {
    const theirs = { [PROJECT]: { d_other: [newContentKey()] } };
    // One that names nobody, as a hub could make it, and one that looks whole.
    for (const to of [[], ["d_stays"]]) {
      const old = newContentKey();
      const before = { mine: { [PROJECT]: { ...old, to } }, theirs };
      const files = new NodeFiles(path.join(dir, `old-${to.length}`));
      await mkdir(files.dir, { recursive: true });
      const me = await deviceKey(files);
      const local = newContentKey();
      const closed = await sealContent(me.sign, me.kid, local, "this-computer", "doc:keys", { at: Date.now(), seq: 0, body: before });
      for (const [body, who] of [[before, undefined], [before, { ...me, local }], [closed, { ...me, local }]] as const) {
        await writeFile(file, JSON.stringify(body));
        const keys = await new ContentKeys(file, who).load();
        const { key, missing } = await keys.mine(PROJECT, trusts("d_stays"));
        expect([key.id === old.id, key.key === old.key, missing]).toEqual([false, false, ["d_stays"]]);
        expect(await keys.theirs(PROJECT, "d_other")).toEqual(theirs[PROJECT]!.d_other);
        // Once: the next start has the new one, and the old one is gone from the file.
        expect((await new ContentKeys(file, who).mine(PROJECT, trusts("d_stays"))).key).toEqual(key);
        expect(await readFile(file, "utf8")).not.toContain(old.key);
      }
    }
  });
});

// Against the real Go hub, with a hub in the wrong hands in between: it plays along with the device that was
// taken out (its session goes on, it gets every document and event) and does not say the truth to the computer.
describe.skipIf(!go)("a device that was taken out, and a hub that does not tell the truth", () => {
  let dir: string;
  let hub: TestHub;
  let boss: HubClient;
  const running: CloudNode[] = [];

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-removed-"));
    hub = await startHub(dir);
    boss = new HubClient({ hub: hub.url, hubId: "hub.test", name: "Boss" }, await deviceKey(new NodeFiles(path.join(dir, "boss"))));
    await boss.register(hub.setupCode);
  }, 120_000);
  afterEach(() => running.splice(0).forEach((n) => n.stop()));
  afterAll(async () => {
    await hub?.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  /** What the hub says to the computer in place of the truth; undefined: the truth. "pass" lets the request through to it. */
  type Lie = (at: string, body: string, pass: () => Promise<Response>) => Promise<Response | undefined> | undefined;
  const says = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

  /** A computer with one project, and two phones it trusts: "lost" will be taken out, "stays" will not. */
  async function scene(name: string) {
    const data = path.join(dir, name);
    const files = new NodeFiles(path.join(data, "cloud"));
    await mkdir(files.dir, { recursive: true });
    await mkdir(path.join(data, "events"));
    await writeFile(files.config, JSON.stringify({ hub: hub.url, hubId: "hub.test", name }));
    const key = await deviceKey(files);
    const project = `${PROJECT}-${name}`;
    await new HubClient({ hub: hub.url, hubId: "hub.test", name }, key).register(undefined, "node");
    await boss.approve({ kid: key.kid, name, kind: "node", jwk: key.jwk });
    /** On the hub, and not trusted by the computer yet. */
    const known = async (who: string) => {
      const p = await hub.phone(`${name}-${who}`);
      await p.client.register(undefined, "app");
      await boss.approve({ kid: p.key.kid, name: who, kind: "app", jwk: p.key.jwk });
      return Object.assign(p, { isTrusted: () => new TrustStore(files.trust).addLocal(p.key.jwk, who, { enc: p.key.enc }) });
    };
    const phone = async (who: string) => {
      const p = await known(who);
      await p.isTrusted();
      await p.trust.addLocal(key.jwk, name);
      return {
        kid: p.key.kid,
        /** The board and the events it can open now, with every key the hub ever had for it. */
        sees: async () => ({
          board: (await p.reader.doc<{ n: number }>(project, "board").catch(() => null))?.body.n ?? null,
          events: (await p.reader.events<{ id: string }>(project).catch(() => ({ events: [] }))).events.map((e) => e.body.id),
        }),
      };
    };
    const [lost, stays] = [await phone("lost"), await phone("stays")];

    let n = 1;
    let lie: Lie = () => undefined;
    let before = () => undefined as void;
    const asked: string[] = [];
    const logs: string[] = [];
    const none = async () => "ok";
    const actions: NodeActions = {
      projects: () => [{ key: "p-1", hubId: project, name }],
      run: none, tasks: noTasks, handBack: none, stopRuns: none, stopLook: none, message: none, editMessage: none, unsend: none, addImage: none, readImage: async () => new Uint8Array(),
      board: () => (before(), { v: 1, n }),
      manager: () => null,
    };
    const between: typeof fetch = async (input, init) => {
      const at = `${init?.method ?? "GET"} ${String(input).slice(hub.url.length)}`;
      asked.push(at);
      return (await lie(at, String(init?.body ?? ""), () => fetch(input, init))) ?? fetch(input, init);
    };
    let node: CloudNode;
    return {
      files,
      project,
      lost,
      stays,
      known,
      asked,
      logs,
      /** Done right before the board is closed. */
      beforeBoard: (what: () => void) => void (before = what),
      lies: (l: Lie) => void (lie = l),
      async start() {
        node = new CloudNode(files, path.join(data, "events"), actions, (m) => void logs.push(m), between);
        running.push(node);
        await node.start();
        await until(() => node.status().connected);
        return node;
      },
      stop: () => node.stop(),
      /** The person takes the phone out on this computer. */
      remove: async () => void (await (await new TrustStore(files.trust).load()).remove(lost.kid)),
      /** The board changes and something happens; the computer publishes both. */
      async news(next: number) {
        n = next;
        await writeFile(path.join(data, "events", "p-1.jsonl"), JSON.stringify({ id: `ev-${next}`, type: "note" }) + "\n", { flag: "a" });
      },
    };
  }
  const keysOf = (project: string) => `/v1/projects/${project}/keys`;

  it.each([
    ["says it is busy", async () => says({ error: "too many requests" }, 429)],
    ["says it failed", async () => says({ error: "disk full" }, 500)],
  ] as const)("opens nothing new when the hub took its key and %s", { timeout: 30_000 }, async (what, answer) => {
    const s = await scene(what.replace(/\W+/g, "-"));
    // The hub has the grants, and hands them out.
    s.lies((at, _body, pass) => (at === `POST ${keysOf(s.project)}` ? pass().then(answer) : undefined));
    await s.news(1);
    const node = await s.start();
    await until(async () => (await s.lost.sees()).board === 1 && (await s.stays.sees()).board === 1);

    await s.remove();
    await s.news(2);
    await node.trustChanged();
    await node.pushAll();
    await until(async () => (await s.stays.sees()).board === 2 && (await s.stays.sees()).events.includes("ev-2"));
    expect(await s.lost.sees()).toEqual({ board: null, events: ["ev-1"] });
  });

  it("opens nothing new when the connection ends each time the hub has its key", { timeout: 30_000 }, async () => {
    const s = await scene("cut");
    let cut = 0;
    let cuts = true;
    s.lies((at, _body, pass) =>
      cuts && at === `POST ${keysOf(s.project)}`
        ? pass().then(() => {
            cut += 1;
            throw new TypeError("fetch failed");
          })
        : undefined,
    );
    await s.news(1);
    const node = await s.start();
    await until(() => cut > 0);
    await s.remove();
    cuts = false;
    await s.news(2);
    await node.trustChanged();
    await until(async () => (await s.stays.sees()).board === 2);
    expect((await s.lost.sees()).board).toBeNull();
  });

  it("opens nothing that waited for the hub's answer when it was taken out meanwhile", { timeout: 30_000 }, async () => {
    const s = await scene("late");
    const third = await s.known("third");
    await s.news(1);
    const node = await s.start();
    await until(async () => (await s.lost.sees()).board === 1 && (await s.stays.sees()).board === 1);
    await node.trustChanged();
    // One more device gets the key before the next event is closed, and the hub takes its time to say it has it.
    let answers: (() => void) | undefined;
    s.lies((at, _body, pass) => (at === `POST ${keysOf(s.project)}` && !answers ? pass().then((r) => new Promise<Response>((done) => (answers = () => done(r)))) : undefined));
    await third.isTrusted();
    await s.news(2);
    const pushed = node.pushAll();
    await until(() => Boolean(answers));
    await s.remove();
    answers!();
    await pushed;
    await until(async () => (await s.stays.sees()).events.includes("ev-2"));
    expect((await s.lost.sees()).events).toEqual(["ev-1"]);
  });

  it.each([
    ["an empty list", () => ({ given: [] })],
    ["no list", () => ({})],
    ["a list without it", (stays: string, key: string) => ({ given: [{ to: stays, key }] })],
    ["a list that is none", (stays: string, key: string) => ({ given: [null, "x", { to: 5, key }, { to: stays }] })],
  ] as const)("opens nothing new when the hub answers with %s of who has the key", { timeout: 30_000 }, async (what, list) => {
    const s = await scene(what.replace(/\W+/g, "-"));
    await s.news(1);
    await s.start();
    await until(async () => (await s.lost.sees()).board === 1 && (await s.stays.sees()).board === 1);
    s.stop();

    // The computer connects again. The hub knows nothing of the phone's key, and says the phone is not there to be given one.
    const { id } = (await kept(s.files.keys)).own![s.project]!;
    s.asked.length = 0;
    s.lies(async (at, _body, pass) => {
      if (at === `GET ${keysOf(s.project)}?given=1`) return says(list(s.stays.kid, id));
      if (at !== "GET /v1/devices") return undefined;
      const all = (await (await pass()).json()) as { devices: Array<{ kid: string; state: string }> };
      return says({ ...all, devices: all.devices.map((d) => (d.kid === s.lost.kid ? { ...d, state: "pending" } : d)) });
    });
    const node = await s.start();
    await until(() => s.asked.includes(`GET ${keysOf(s.project)}?given=1`));
    await s.news(2);
    await node.publishAll();
    await until(async () => (await s.stays.sees()).board === 2);

    await s.remove();
    await s.news(3);
    await node.trustChanged();
    await node.pushAll();
    await until(async () => (await s.stays.sees()).board === 3 && (await s.stays.sees()).events.includes("ev-3"));
    const seen = await s.lost.sees();
    expect(seen.board).toBeNull();
    expect(seen.events).not.toContain("ev-3");
  });

  it("opens nothing new when the hub refuses to say who has the key", { timeout: 30_000 }, async () => {
    const s = await scene("refused");
    await s.news(1);
    await s.start();
    await until(async () => (await s.lost.sees()).board === 1 && (await s.stays.sees()).board === 1);
    s.stop();
    let refuses = true;
    s.lies((at) => (refuses && at === `GET ${keysOf(s.project)}?given=1` ? Promise.resolve(says({ error: "no" }, 500)) : undefined));
    const node = await s.start();
    await s.remove();
    await s.news(2);
    await node.trustChanged();
    await node.pushAll();
    expect((await s.lost.sees()).events).toEqual(["ev-1"]);
    refuses = false;
    await until(async () => (await s.stays.sees()).board === 2 && (await s.stays.sees()).events.includes("ev-2"));
    expect(await s.lost.sees()).toEqual({ board: null, events: ["ev-1"] });
  });

  it("is written down before its key is sent, and gets none while that cannot be written", { timeout: 30_000 }, async () => {
    const s = await scene("first");
    const sent: Array<[boolean, string[]]> = [];
    s.lies(async (at, body) => {
      if (at !== `POST ${keysOf(s.project)}`) return undefined;
      const grants = (JSON.parse(body) as { grants: Array<{ payload: string }> }).grants.map((g) => (JSON.parse(Buffer.from(g.payload, "base64url").toString("utf8")) as { body: { to: string; key: string } }).body);
      const own = (await kept(s.files.keys)).own![s.project]!;
      sent.push([grants.every((g) => g.key === own.id && own.gave.includes(g.to)), grants.map((g) => g.to).sort()]);
      return undefined;
    });
    // A folder in the file's place: it cannot be written.
    let full = true;
    s.beforeBoard(() => {
      if (!full) return;
      rmSync(s.files.keys, { recursive: true, force: true });
      mkdirSync(s.files.keys);
    });
    await s.start();
    await until(() => s.logs.some((l) => l.includes(`could not send ${s.project}/board`)));
    expect(s.asked).not.toContain(`POST ${keysOf(s.project)}`);
    expect(s.asked.filter((a) => a.startsWith("PUT") && a.includes("/docs/"))).toEqual([]);
    full = false;
    await rm(s.files.keys, { recursive: true });
    await until(async () => (await s.stays.sees()).board === 1);
    expect(sent).toEqual([[true, [s.lost.kid, s.stays.kid].sort()]]);
  });

  it("opens nothing new when it was given its key by an older version that did not know of it any more", { timeout: 30_000 }, async () => {
    const s = await scene("older");
    await s.news(1);
    await s.start();
    await until(async () => (await s.lost.sees()).board === 1 && (await s.stays.sees()).board === 1);
    s.stop();
    const { id, key } = (await kept(s.files.keys)).own![s.project]!;
    await writeFile(s.files.keys, JSON.stringify({ mine: { [s.project]: { id, key, to: [s.stays.kid] } } }));
    await s.remove();
    await s.news(2);
    await s.start();
    await until(async () => (await s.stays.sees()).board === 2 && (await s.stays.sees()).events.includes("ev-2"));
    expect(await s.lost.sees()).toEqual({ board: null, events: ["ev-1"] });
  });

  it("opens nothing that is sent while the hub is slow with the list of devices", { timeout: 30_000 }, async () => {
    const s = await scene("slow");
    await s.news(1);
    const node = await s.start();
    await until(async () => (await s.lost.sees()).board === 1 && (await s.stays.sees()).board === 1);
    let go = () => undefined as void;
    s.lies((at) => (at === "GET /v1/devices" ? new Promise((r) => (go = () => r(undefined))) : undefined));
    // Its key was used this very moment.
    await s.news(2);
    await node.pushAll();
    await until(async () => (await s.lost.sees()).events.includes("ev-2"));
    await s.news(3);
    await node.pushAll();
    await s.remove();
    const changed = node.trustChanged();
    await s.news(4);
    await node.pushAll();
    await until(async () => (await s.stays.sees()).events.includes("ev-4"));
    expect((await s.lost.sees()).events).not.toContain("ev-4");
    go();
    await changed;
  });
});
