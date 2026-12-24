/** One scenario's own hub, computer and phone, with a road between each and the hub, and what it writes down. */

import { mkdir, cp } from "node:fs/promises";
import path from "node:path";
import { deviceCode } from "@aitrack/core";
import { CloudAdmin } from "../../packages/server/src/cloud/admin.ts";
import { deviceKey, type HubClient } from "../../packages/server/src/cloud/node.ts";
import { doublingHub, Road } from "./net.ts";
import { Computer, Hub, Phone, SmallDisk, repo, until } from "./parts.ts";

export class Failed extends Error {}

export interface Setup {
  /** Megabytes of a disk of its own for the hub, or for the computer. */
  hubDisk?: number;
  computerDisk?: number;
  /** How far the clocks are off from the start (ms). */
  phoneOff?: number;
  computerOff?: number;
  phone?: "now" | "first";
  /** The computer talks to a hub that gives it each command twice. */
  doubled?: boolean;
}

export class World {
  hub!: Hub;
  /** The computer's side of the hub: its keys, and what it lets in. */
  admin!: CloudAdmin;
  computer!: Computer;
  phone!: Phone;
  phoneRoad!: Road;
  computerRoad!: Road;
  hubDisk: SmallDisk | null = null;
  computerDisk: SmallDisk | null = null;
  doubling: Awaited<ReturnType<typeof doublingHub>> | null = null;
  /** What does not hold yet, for a reason that is known. */
  readonly open: string[] = [];
  private readonly began = performance.now();

  constructor(
    readonly dir: string,
    private readonly tell: (line: string) => void,
  ) {}

  say(line: string): void {
    this.tell(`${((performance.now() - this.began) / 1000).toFixed(1).padStart(6)} s  ${line}`);
  }

  /**
   * What should hold and does not yet: known, and somebody's work. It does not stop the trial, and it is not
   * kept quiet either: the end of the trial names it, until it holds.
   */
  shouldHold(what: string, ok: unknown, why: string): void {
    if (ok) return this.say(what);
    this.open.push(`${what} — ${why}`);
    this.say(`STILL OPEN: ${what} — ${why}`);
  }

  /** What has to be so now. */
  check(what: string, ok: unknown, seen?: unknown): void {
    if (!ok) throw new Failed(`${what}${seen === undefined ? "" : ` — it was ${JSON.stringify(seen)}`}`);
    this.say(what);
  }

  /** What has to become so in time; how long it took (ms). */
  async sees(what: string, ok: () => unknown, ms = 20_000): Promise<number> {
    const t = performance.now();
    if (!(await until(ok, ms))) throw new Failed(`${what} — not within ${ms / 1000} s; the phone shows ${this.phoneShows()}`);
    const took = performance.now() - t;
    this.say(`${what}${took > 1000 ? ` (${(took / 1000).toFixed(1)} s)` : ""}`);
    return took;
  }

  phoneShows(): string {
    const { projects, ...s } = this.phone?.shown ?? {};
    return JSON.stringify({ ...s, code: undefined, on: projects?.["landing-page"]?.on, tasks: Object.fromEntries(Object.entries(projects?.["landing-page"]?.tasks ?? {}).filter(([, t]) => t.status !== "todo" || t.later)), messages: projects?.["landing-page"]?.messages.length });
  }

  /** The person sets it all up: the hub, the computer with the setup code, the phone with the computer's code. */
  async begin(o: Setup = {}): Promise<this> {
    await mkdir(this.dir, { recursive: true });
    if (o.hubDisk) this.hubDisk = await SmallDisk.make(this.dir, "hub-disk", o.hubDisk);
    if (o.computerDisk) this.computerDisk = await SmallDisk.make(this.dir, "computer-disk", o.computerDisk);
    this.hub = await Hub.start(path.join(this.hubDisk?.dir ?? this.dir, "hub"), path.join(this.dir, "hub.log"));
    if (o.doubled) this.doubling = await doublingHub(this.hub.url);
    this.phoneRoad = await Road.to(this.hub.url);
    this.computerRoad = await Road.to(this.doubling?.url ?? this.hub.url);

    const data = path.join(this.computerDisk?.dir ?? this.dir, "computer");
    this.admin = new CloudAdmin(data);
    await this.admin.connect({ hub: this.computerRoad.url, hubId: "hub.test", name: "Trial computer", setupCode: await this.hub.setupCode() });
    const project = path.join(this.dir, "project", "landing-page.aitrack");
    await mkdir(path.dirname(project));
    await cp(path.join(repo, "examples", "landing-page.aitrack"), project);
    const home = path.join(this.dir, "home");
    await mkdir(home);
    this.computer = await Computer.start(data, project, home, path.join(this.dir, "computer.log"), o.computerOff);
    // A manager that reads and does nothing: a program of the tests, not an AI.
    const key = (await this.computer.ask("GET", "/api/projects")).body as { projects?: Array<{ key: string }> } & Array<{ key: string }>;
    const r = await this.computer.ask("POST", `/api/projects/${(key.projects ?? key)[0]!.key}/manager`, { enabled: true, provider: "codex", binary: path.join(repo, "packages/server/test/fixtures/fake-agent.mjs") });
    if (r.status >= 300) throw new Error(`the manager could not be set: ${JSON.stringify(r.body)}`);

    this.phone = await Phone.start(path.join(this.dir, "phone"), o.phone ?? "now", path.join(this.dir, "phone.log"), o.phoneOff);
    return this;
  }

  /** Lets the phone in, with the codes on both screens. */
  async pair(): Promise<void> {
    await this.phone.register(this.phoneRoad.url, "Trial phone", await deviceCode((await deviceKey(this.admin.files)).jwk));
    await this.sees("the phone waits to be let in", () => this.phone.shown.stage === "Waiting", 45_000);
    await this.admin.approve(this.phone.shown.code!, false, false);
    await this.live("the phone is let in and shows the board");
  }

  /**
   * The phone is connected and shows the board, and does not say that the computer is away: until then it sends
   * nothing. After a hub that was away it may be back before the computer is.
   */
  live(what: string, ms = 45_000): Promise<number> {
    return this.sees(what, () => this.phone.shown.link === "Live" && this.phone.project?.tasks["T-01"] && this.phone.project.on !== false, ms);
  }

  /**
   * The hub stops as by a power cut, and the phone has noticed: what it shows as connected after that is a new
   * connection. When the hub is back within half a second the phone shows "connected" all the time, also while it is not.
   */
  async hubGoes(): Promise<void> {
    await this.hub.crash();
    await this.sees("the phone notices that the hub is gone", () => this.phone.shown.link === "Lost");
  }

  client(): Promise<HubClient> {
    return this.admin.client();
  }

  /** The hub's events of the project: each one's own id. */
  async hubEvents(): Promise<string[]> {
    const r = await (await this.client()).call<{ events: Array<{ oid: string }> }>("GET", "v1/projects/landing-page/events?after=0&limit=5000");
    return r.events.map((e) => e.oid);
  }

  /** Both ends still work together: the phone asks for something, the computer does it, and the phone shows it. */
  async works(what: string, task = "T-04"): Promise<void> {
    const at = new Date(Date.now() + 3_600_000 + Math.floor(Math.random() * 1_000_000));
    const ok = await this.phone.later(task, at);
    this.check(`${what}: the computer did what the phone asked`, ok, this.phone.shown.notice);
    await this.sees(`${what}: the phone shows it`, () => this.phone.project?.tasks[task]?.later === at.toISOString());
  }

  async end(): Promise<void> {
    await this.phone?.stop().catch(() => undefined);
    await this.computer?.stop().catch(() => undefined);
    await this.hub?.crash().catch(() => undefined);
    this.doubling?.close();
    this.phoneRoad?.close();
    this.computerRoad?.close();
    await this.hubDisk?.remove();
    await this.computerDisk?.remove();
  }
}
