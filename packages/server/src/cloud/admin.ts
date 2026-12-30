/**
 * Setting this computer up for the hub and deciding which devices it trusts: what `aitrack cloud …`
 * and the app's own screen do. Everything here is the person's choice on this computer.
 */

import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { hostname } from "node:os";
import path from "node:path";
import { ACCESS_LEVELS, deviceCode, encKeyOf, parseDeviceCode, PROJECT_ID, VITALS_OLD_MS, type AccessLevel, type DeviceKind, type Vitals } from "@aitrack/core";
import { HttpError } from "../manager.ts";
import { readHere } from "./here.ts";
import { lastRole, LEAD_ROLES, type LeadRole } from "./lead.ts";
import { giveUpKey, keyProblem, keysIn } from "./device-key.ts";
import type { KeyProblem } from "./keychain.ts";
import { deviceKey, HubClient, HubError, hubProblem, NodeFiles, readConfig, readPolicy, type CloudConfig, type CloudNode, type CloudStatus, type DeviceKey, type HubProblem, type Policy, type Stranger } from "./node.ts";
import { openElsewhere, projectsElsewhere, type Elsewhere, type HubProject } from "./open-project.ts";
import { goesWith, plainName, putAside, readJson, TrustStore, writeSecretJson, type HubDevice } from "./trust.ts";

const BROKEN = "This computer's settings for the hub are damaged and cannot be read";
/** After a device was taken out here, the list is read once more this many ms later. */
const SETTLE_MS = 200;

/** A device for the person to look at. Its code is never in it: that comes from the device's own screen. */
export interface DeviceView {
  kid: string;
  name: string;
  kind: DeviceKind;
  state: string;
  /** This computer itself. */
  me?: boolean;
  /**
   * Trusted here, under this name. "computer": the person said that it is one, so it may change devices.
   * "unconfirmed": paired as one before that was asked, so it may not until they say it. "with": the ids of
   * the devices that are no longer trusted here either when the person stops trusting it. By this
   * computer's own list, which decides that; the hub has no say in it. "by": "you", or the name of the
   * device that approved it; missing when that one is not trusted here.
   */
  trusted?: { name: string; strong?: boolean; computer?: boolean; unconfirmed?: boolean; by?: string; with?: string[] };
  strong?: boolean;
  /** The ids of the devices that go with it when this computer revokes it on the hub: they were let in through it. */
  with?: string[];
  /**
   * Whether another device that is in was connected to the hub when the list was read ("listedAt"), and when it was seen
   * last, in milliseconds, if it was not. By the hub's word, for showing only. Both are missing with a hub that does not
   * say it yet; "seenAt" alone when the hub has not seen it since it notes that.
   */
  online?: boolean;
  seenAt?: number;
  /**
   * For one that waits for approval: until when that is possible, in milliseconds by this computer's clock. Past: its
   * registration has run out, and it has to register again. Missing when the hub does not say it.
   */
  pairUntil?: number;
  /** When it was let in and taken out, in milliseconds by this computer's clock. By the hub's word, for showing only. */
  approvedAt?: number;
  revokedAt?: number;
}

export interface CloudView {
  configured: boolean;
  enabled?: boolean;
  hub?: string;
  name?: string;
  kid?: string;
  /** What the person types on another device to approve or trust this computer. */
  code?: string;
  /** Where this computer's keys are: the Mac's Keychain, or a file only its user can read. */
  keys?: "keychain" | "file";
  lead?: LeadRole;
  /** The most a chat here may be allowed for another computer to start it, and for a phone to set it to. */
  access?: AccessLevel;
  /** This is the main computer: tasks that need the person's sign-ins go to its chats. */
  main?: boolean;
  policy?: Policy;
  status?: CloudStatus;
  devices?: DeviceView[];
  /** Devices that are not trusted here and manage projects of this computer: nothing starts here by itself in these until the person decides. */
  strangers?: Stranger[];
  /**
   * This computer's key or the hub's list could not be read. The devices are then those of the last list
   * (read at "listedAt"; without it there was none yet), and what is trusted here. "problem" is what the
   * screen goes by; with one of the key's there is no "kid" and no "code".
   */
  error?: string;
  problem?: HubProblem | KeyProblem;
  listedAt?: string;
  /**
   * Not approved yet: until when the hub keeps this computer's registration, in milliseconds by this computer's
   * clock. Past: it has run out, and has to be made again. Missing when it is not known. For telling the person only.
   */
  waitsUntil?: number;
  /** This computer's clock is wrong by the hub's: by so many milliseconds (more than 0: ahead). Commands are refused then. */
  clockOff?: number;
  /** The list of trusted devices cannot be read: nobody is trusted until the person types a device's code again. */
  trustBroken?: true;
  /** It was set up, but its settings cannot be read ("configured" is false): it has to be set up again. */
  configBroken?: true;
}

/** A computer of the person, as the screen of all of them shows it. */
export interface ComputerView {
  kid?: string;
  name: string;
  /** This computer itself: "vitals" are of this moment. */
  me?: true;
  /** As in DeviceView: by the hub's word, when its list was read. */
  online?: boolean;
  seenAt?: number;
  /** What it said of itself last, and when, in milliseconds. Missing: it said nothing (an older version does not). */
  vitals?: Vitals;
  at?: number;
  /** "vitals" are how it is now: it is connected, and said so not long ago. Else they are how it was then. */
  now: boolean;
}

export interface ComputersView {
  /** This computer first. */
  computers: ComputerView[];
  /** Set up for the hub, and turned on. Without it there is only this computer. */
  cloud: boolean;
  /** Connected to the hub now, and its list was read: else what is said of the others is from before. */
  connected: boolean;
  listedAt?: string;
  /** The hub is older than this: it passes on nothing of how computers are doing. */
  hubOld?: true;
}

/** What is kept of a registration that waits for approval: whose, where, and until when (by this computer's clock). */
interface Wait {
  kid: string;
  hub: string;
  until: number;
}

/** The hub's devices as this process saw them last, and why there is no newer list. */
interface Seen {
  /** The hub and the key they are for: another one starts anew. */
  of: string;
  /** The look it comes from: one that was asked for earlier does not replace it. */
  turn: number;
  devices: HubDevice[];
  at?: string;
  /** The last look failed; the hub is not asked again before "until" (performance.now: also when the clock is set meanwhile). */
  failed?: { error: string; problem?: HubProblem; until: number; connected: boolean };
}

export class CloudAdmin {
  /** After a look that failed the screen's next ones wait; and how long it waits for a hub that does not answer. */
  readonly times = { pause: 15_000, answer: 6_000 };
  private own: HubClient | null = null;
  private seen: Seen | null = null;
  private turn = 0;
  /** Counts what the person changed: a list that was asked for before a change says nothing about it. */
  private changes = 0;

  constructor(
    dataDir: string,
    /** The running node, when the app runs it; and what starts or stops it after a change. */
    private readonly app?: { node(): CloudNode | null; restart(): Promise<void> },
    /** The running node's own, so the Keychain is asked once for both. */
    readonly files = new NodeFiles(path.join(dataDir, "cloud")),
  ) {}

  /** Null when this computer was never set up; refused when it was and its settings cannot be read. */
  async config(): Promise<CloudConfig | null> {
    const config = await readConfig(this.files.config);
    if (config instanceof Error) throw new HttpError(409, `${BROKEN}: set it up again, with the hub's address and this computer's name.`);
    return config;
  }

  trust(): Promise<TrustStore> {
    return new TrustStore(this.files.trust).load();
  }

  /** The projects on the hub that are not on this computer; needs the running node, as it has the keys to their plans. */
  async elsewhere(): Promise<HubProject[]> {
    return projectsElsewhere(this.running());
  }

  /** Opens one of them in a code folder ("add": puts its file in the list). */
  async openHere<T>(id: string, folder: string, add: (file: string) => Promise<T>): Promise<T> {
    return openElsewhere(this.running(), id, folder, add);
  }

  /**
   * Deletes a project on the hub that no computer shares any more, for all devices. Not one that is open here; whether
   * another computer still has it is the hub's to say, and it is named by its name in the list here.
   */
  async removeElsewhere(id: string): Promise<void> {
    if (!PROJECT_ID.test(id)) throw new HttpError(400, "That is not a project's id.");
    const node = this.running();
    const notHere = async () => {
      if ((await node.here()).includes(id)) throw new HttpError(409, "This project is on this computer already.");
    };
    await notHere();
    // It may just have been closed: what comes to the hub after the removal would make it there anew.
    await node.over(id);
    await notHere();
    const c = await this.client();
    await this.hub(async () => {
      try {
        await c.removeProject(id);
      } catch (e) {
        if (!(e instanceof HubError)) throw e;
        // Another device was first: it is gone, as the person wants it.
        if (e.status === 404 && e.message === "unknown project") return;
        if (e.status === 404 || e.status === 405) throw new HttpError(409, "The hub cannot remove projects yet: it has to be updated.");
        if (e.status !== 409) throw e;
        const trust = await this.trust();
        const names = e.computers.flatMap((kid) => trust.get(String(kid))?.name ?? []);
        throw new HttpError(409, `A computer still shares this project: ${names.join(", ") || "one that is not trusted here"}`);
      }
    });
  }

  private running(): Elsewhere {
    const hub = this.app?.node()?.elsewhere();
    if (!hub) throw new HttpError(409, "This computer is not connected to the hub now.");
    // Only what is asked there: a folder that cannot be read is not the hub's fault.
    return { ...hub, list: () => this.hub(() => hub.list()), read: (p) => this.hub(() => hub.read(p)) };
  }

  async client(): Promise<HubClient> {
    const config = await this.config();
    if (!config) throw new HttpError(409, "This computer is not set up for a hub yet.");
    return this.session(config, await deviceKey(this.files));
  }

  /**
   * One session for all that is asked here: the running node's, or one kept while there is none. A new one
   * each time would use up the hub's limit for this address, and push out the node's own (it keeps 20).
   */
  private session(config: CloudConfig, key: DeviceKey): HubClient {
    const fits = (c: HubClient | null | undefined): c is HubClient => Boolean(c) && placeOf(c!.config, c!.key) === placeOf(config, key);
    const running = this.app?.node()?.session;
    if (fits(running)) return running;
    if (!fits(this.own)) this.own = new HubClient(config, key);
    return this.own;
  }

  /** The hub's devices, for the screen: asked each time, but after a failure only once in a while. */
  private async look(config: CloudConfig, key: DeviceKey): Promise<Seen> {
    const of = placeOf(config, key);
    if (this.seen?.of !== of) this.seen = { of, turn: 0, devices: [] };
    const seen = this.seen;
    const connected = this.app?.node()?.status().connected === true;
    // Waited for, unless the node has found the hub again.
    if (seen.failed && performance.now() < seen.failed.until && (seen.failed.connected || !connected)) return seen;
    const turn = (this.turn += 1);
    const changes = this.changes;
    const newest = () => changes === this.changes && turn > seen.turn;
    try {
      const devices = await this.hub(() => inTime(this.session(config, key).devices(), this.app ? this.times.answer : undefined));
      if (newest()) Object.assign(seen, { turn, devices, at: new Date().toISOString(), failed: undefined });
    } catch (e) {
      const { message, cause } = e as Error;
      const problem = hubProblem(cause);
      if (newest()) seen.failed = { error: message, ...(problem && { problem }), until: performance.now() + this.times.pause, connected };
    }
    return seen;
  }

  /** The person changed something: the next look asks the hub at once, and what was done shows even if it fails. */
  private changed(...devices: HubDevice[]): void {
    this.changes += 1;
    if (!this.seen) return;
    this.seen.failed = undefined;
    if (devices.length) this.seen.devices = [...this.seen.devices.filter((d) => !devices.some((x) => x.kid === d.kid)), ...devices];
  }

  /** Makes this computer's keys (once), registers it and turns the hub on for it. */
  async connect(input: { hub: string; name: string; hubId?: string; setupCode?: string }): Promise<{ kid: string; state: string; code: string }> {
    let url: URL;
    try {
      url = new URL(input.hub);
    } catch {
      throw new HttpError(400, "Give the hub's address, like https://hub.example.com.");
    }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new HttpError(400, "The hub must be https (except on this computer).");
    if (url.username || url.password) throw new HttpError(400, "Leave names and passwords out of the hub's address.");
    const name = plainName(input.name);
    const saved = await readConfig(this.files.config);
    const broken = saved instanceof Error;
    const before = broken ? null : saved;
    // Whether it may manage projects was said once: that is not forgotten with the rest.
    const lead = broken ? await lastRole(this.files.lead) : before?.lead;
    const hub = `${url.origin}${url.pathname}`;
    // The same hub again (its approval ran out): the id it was set up with stays.
    const config: CloudConfig = { hub, hubId: input.hubId?.trim() || (before?.hub === hub ? before.hubId : url.hostname), name, enabled: true, ...(lead && { lead }) };
    const c = new HubClient(config, await deviceKey(this.files));
    // Registered first: a wrong address or code leaves what was set up before.
    const r = await this.hub(() => c.register(input.setupCode?.trim() || undefined));
    if (broken || (before && (before.hub !== config.hub || before.hubId !== config.hubId))) {
      // Another hub has none of the events yet; one that has them drops them.
      await writeSecretJson(this.files.state, {});
    }
    if (broken) await putAside(this.files.config);
    await writeSecretJson(this.files.config, config, true);
    if (r.state === "pending" && Number.isSafeInteger(r.pairUntil)) await writeSecretJson(this.files.wait, { kid: c.key.kid, hub, until: c.hereAt(r.pairUntil!) } satisfies Wait);
    else await rm(this.files.wait, { force: true });
    await this.app?.restart();
    this.changed();
    return { kid: c.key.kid, state: plainName(r.state), code: await deviceCode(c.key.jwk) };
  }

  private async hub<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      if (e instanceof HttpError) throw e;
      const said = e instanceof HubError ? new HttpError(e.status >= 400 && e.status < 500 ? 409 : 502, `The hub: ${plainText(e.message)}`) : new HttpError(502, `The hub cannot be reached: ${plainText((e as Error).message)}`);
      throw Object.assign(said, { cause: e });
    }
  }

  /** What the screen says in place of the code when this computer's key cannot be read. */
  private noKey(e: Error): Pick<CloudView, "error" | "problem"> {
    return { error: e.message, problem: keyProblem(e) };
  }

  /**
   * A new key for this computer when its own is gone or damaged, and only then: it is a new device, to be
   * registered and approved again. "aside" is where the old key's file is now, in the same folder.
   */
  async newKey(): Promise<{ code: string; aside: string }> {
    const r = await giveUpKey(this.files);
    if ("stays" in r) {
      // It was put back meanwhile: the node that could not start without it can now.
      if (r.sound && !this.app?.node()) await this.app?.restart();
      throw new HttpError(409, r.stays);
    }
    await this.app?.restart();
    this.changed();
    return { code: await deviceCode((await deviceKey(this.files)).jwk), aside: path.basename(r.aside) };
  }

  async view(): Promise<CloudView> {
    const config = await readConfig(this.files.config);
    // Connecting needs the key too, when there is one already; none is made just to look.
    if (!config || config instanceof Error) {
      const e = existsSync(this.files.key) && (await deviceKey(this.files).then(() => null, (e: Error) => e));
      return { configured: false, ...(config && { configBroken: true }), ...(e && { ...this.noKey(e), keys: await keysIn(this.files) }) };
    }
    // Locked, or not there: the screen says so, and what is trusted here can still be taken out.
    const key = await deviceKey(this.files).catch((e: Error) => e);
    const trust = await this.trust();
    const view: CloudView = {
      configured: true,
      enabled: config.enabled !== false,
      hub: config.hub,
      name: config.name,
      ...(key instanceof Error ? this.noKey(key) : { kid: key.kid, code: await deviceCode(key.jwk) }),
      keys: await keysIn(this.files),
      lead: config.lead ?? "first",
      ...(await readHere(this.files.here)),
      policy: await readPolicy(this.files.policy),
      ...(trust.broken !== undefined && { trustBroken: true }),
    };
    const trustedAs = (kid: string) => {
      const t = trust.get(kid);
      const goes = trust.goWith(kid);
      const by = t?.via === "local" ? "you" : trust.get(t?.via ?? "")?.name;
      return t && { trusted: { name: t.name, ...(t.strong && { strong: true }), ...(t.kind === "node" && (t.changesDevices ? { computer: true } : { unconfirmed: true })), ...(by && { by }), ...(goes.length > 0 && { with: goes }) } };
    };
    let listed: HubDevice[] = [];
    if (view.enabled && !(key instanceof Error)) {
      const { devices, at, failed } = await this.look(config, key);
      listed = devices;
      if (at) view.listedAt = at;
      if (failed) {
        Object.assign(view, { error: failed.error, ...(failed.problem && { problem: failed.problem }) });
        // Of this key at this hub; another one was not registered then.
        const wait = await readJson<Partial<Wait> | null>(this.files.wait, null);
        if (wait?.kid === key.kid && wait.hub === config.hub && Number.isFinite(wait.until)) view.waitsUntil = wait.until;
      } else if (devices.some((d) => d.kid === key.kid && d.state === "active")) await rm(this.files.wait, { force: true });
      // Not from a hub that is out of reach: the clock may have been set since it answered.
      const off = view.problem === "unreachable" ? undefined : this.session(config, key).wrongClock;
      if (off !== undefined) view.clockOff = off;
    }
    const node = this.app?.node();
    if (node) {
      view.status = node.status();
      const strangers = node.strangers();
      if (strangers.length) view.strangers = strangers;
    }
    view.devices = listed.map((d) => ({ kid: d.kid, name: plainName(d.name), kind: plainName(d.kind) as DeviceKind, state: plainName(d.state), ...(d.strong && { strong: true }), ...(d.kid === view.kid ? { me: true } : d.state === "active" && d.online !== undefined && { online: d.online, ...(d.seenAt !== undefined && { seenAt: d.seenAt }) }), ...(d.state === "pending" && d.pairUntil !== undefined && { pairUntil: d.pairUntil }), ...(d.approvedAt !== undefined && { approvedAt: d.approvedAt }), ...(d.revokedAt !== undefined && { revokedAt: d.revokedAt }), ...trustedAs(d.kid) }));
    // Trusted here, and the hub does not list it: shown, so the person can take it out.
    for (const t of trust.list()) if (!listed.some((d) => d.kid === t.kid)) view.devices.push({ kid: t.kid, name: t.name, kind: t.kind ?? "app", state: "unlisted", ...trustedAs(t.kid) });
    // Without the hub's list, by who let them in here.
    const known = [...listed, ...trust.list().filter((t) => !listed.some((d) => d.kid === t.kid)).map((t) => ({ kid: t.kid, state: "active", approvedBy: t.via }))];
    for (const d of view.devices) {
      const goes = d.me || d.state === "revoked" ? [] : goesWith(known, d.kid, view.kid ?? "");
      if (goes.length) d.with = goes;
    }
    return view;
  }

  /** The person's computers and how they are doing; "mine": how this one is. */
  async computers(mine: Vitals): Promise<ComputersView> {
    const view = await this.view();
    const node = this.app?.node();
    const connected = view.status?.connected === true && !view.error;
    const now = Date.now();
    const others = (view.devices ?? []).flatMap((d): ComputerView[] => {
      // Of those that are out nothing is shown, nor of one the person did not say is a computer.
      if (d.me || !d.trusted?.computer || d.state !== "active") return [];
      const told = node?.vitalsOf(d.kid);
      return [
        {
          kid: d.kid,
          name: d.trusted.name,
          ...(d.online !== undefined && { online: d.online }),
          ...(d.seenAt !== undefined && { seenAt: d.seenAt }),
          ...(told && { vitals: told.vitals, at: told.at }),
          now: connected && d.online === true && told !== undefined && now - told.at < VITALS_OLD_MS,
        },
      ];
    });
    return {
      computers: [{ ...(view.kid && { kid: view.kid }), name: view.name ?? plainName(hostname().replace(/\.local$/, "")), me: true, vitals: mine, at: now, now: true }, ...others.sort((a, b) => a.name.localeCompare(b.name))],
      cloud: view.configured && view.enabled === true,
      connected,
      ...(view.listedAt && { listedAt: view.listedAt }),
      ...(node?.hubWithoutVitals && { hubOld: true as const }),
    };
  }

  /** The device whose own key gives the code the person typed from its screen. */
  private async find(c: HubClient, typed: string, state: "pending" | "active", strong: boolean, computer: boolean): Promise<HubDevice> {
    const code = parseDeviceCode(typed);
    if (!code) throw new HttpError(400, "Type the code that device shows on its own screen (16 characters, like 7Z9C-R8J2-4KQM-X0TB).");
    for (const d of await this.hub(() => c.devices())) {
      if (d.state !== state || (await deviceCode(d.jwk)) !== code) continue;
      if (Boolean(d.strong) !== strong) {
        throw new HttpError(
          409,
          strong ? "That device did not register a key that asks for you each time it signs: leave that out." : "That device says its key asks for you (Face ID, fingerprint) each time it signs. If it does, say so and try again.",
        );
      }
      // What it is, it says itself, and the hub passes it on: only the person, who has it in front of them, knows.
      if ((d.kind === "node") !== computer) {
        throw new HttpError(
          409,
          computer
            ? "That device did not register as a computer: leave that out."
            : "That device says it is a computer. A computer may let other devices in and take them out. If it is one, say so and try again: the box in Settings → Cloud, or --computer in Terminal. If it is not, do not let it in.",
        );
      }
      return d;
    }
    throw new HttpError(
      404,
      state === "pending"
        ? "No device that waits for approval has a key with that code. Its registration may have run out: the hub keeps one for 10 minutes. Register it again on that device, then compare the code anew. If it was registered again and the code is the same there, do not approve anything: the hub lists another key for it."
        : "No active device has a key with that code. Check the code on the device's own screen; if it is the same there, do not approve anything: the hub lists another key for it.",
    );
  }

  /**
   * Lets a device that waits onto the hub, and trusts it here. "strong", "computer": what the person
   * says it is. The approval carries it to the other computers.
   */
  approve(typed: string, strong = false, computer = false): Promise<DeviceView> {
    return this.add(typed, "pending", strong, computer);
  }

  /** Trusts an active device here (another computer approved it). */
  trustActive(typed: string, strong = false, computer = false): Promise<DeviceView> {
    return this.add(typed, "active", strong, computer);
  }

  private async add(typed: string, state: "pending" | "active", strong: boolean, computer: boolean): Promise<DeviceView> {
    const c = await this.client();
    const d = await this.find(c, typed, state, strong, computer);
    // It is let onto the hub for its vault, and never into this computer's list: it gives no work here and reads nothing.
    const vault = d.kind === "vault";
    if (vault && state === "active") throw new HttpError(409, "That is a vault's service: it is on the hub already, and there is nothing to trust it with here.");
    if (d.kid === c.key.kid) throw new HttpError(409, "That is this computer's own code. Type the one on the other device.");
    const enc = await encKeyOf(d.enc, d.jwk);
    if (!enc) throw new HttpError(409, "That device's encryption key is not signed by the device: do not approve it.");
    const name = plainName(d.name);
    if (state === "pending") await this.hub(() => c.approve({ kid: d.kid, name, kind: d.kind, jwk: d.jwk, ...(strong && { strong }) }));
    if (!vault) await this.here(async () => (await this.trust()).addLocal(d.jwk, name, { strong, kind: d.kind, enc }));
    this.changed({ ...d, state: "active" });
    if (vault) return { kid: d.kid, name, kind: d.kind, state: "active" };
    await this.app?.node()?.trustChanged().catch(() => undefined);
    return { kid: d.kid, name, kind: d.kind, state: "active", trusted: { name, by: "you", ...(strong && { strong: true }), ...(computer && { computer: true }) } };
  }

  /** A change to this computer's own list; when it fails, the person is told why. */
  private async here<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      throw new HttpError(503, `The list of trusted devices could not be changed: ${(e as Error).message}`);
    }
  }

  /** Stops trusting a device here: it can neither command this computer nor read what it publishes from now on. */
  async untrust(kid: string): Promise<boolean> {
    try {
      return await this.here(async () => (await this.trust()).remove(kid, SETTLE_MS));
    } finally {
      await this.app?.node()?.trustChanged().catch(() => undefined);
    }
  }

  /** Revokes a device on the hub, for every computer; here at once, also when the hub cannot be reached. When it stays in the list here, that is an error, after the hub was told. */
  async revoke(kid: string): Promise<{ hub: boolean; error?: string }> {
    const c = await this.client();
    if (kid === c.key.kid) throw new HttpError(409, "This computer cannot revoke itself: do it from another device.");
    const stays = await this.here(async () => (await this.trust()).remove(kid, SETTLE_MS)).then(() => null, (e: Error) => e);
    try {
      const { revoked } = await this.hub(() => c.revoke(kid));
      const out = new Set([kid, ...(Array.isArray(revoked) ? revoked : [])]);
      this.changed(...(this.seen?.devices ?? []).filter((d) => out.has(d.kid)).map((d) => ({ ...d, state: "revoked" })));
      return { hub: true };
    } catch (e) {
      return { hub: false, error: (e as Error).message };
    } finally {
      await this.app?.node()?.trustChanged().catch(() => undefined);
      if (stays) throw stays;
    }
  }

  async change(patch: { enabled?: boolean; lead?: LeadRole; access?: AccessLevel; main?: boolean }): Promise<void> {
    const config = await this.config();
    if (!config) throw new HttpError(409, "This computer is not set up for a hub yet.");
    if (patch.lead !== undefined && !LEAD_ROLES.includes(patch.lead)) throw new HttpError(400, `"lead" is one of ${LEAD_ROLES.join(", ")}.`);
    if (patch.access !== undefined && !ACCESS_LEVELS.includes(patch.access)) throw new HttpError(400, `"access" is one of ${ACCESS_LEVELS.join(", ")}.`);
    if (patch.access !== undefined || patch.main !== undefined) await writeSecretJson(this.files.here, { ...(await readHere(this.files.here)), ...(patch.access && { access: patch.access }), ...(patch.main !== undefined && { main: patch.main }) }, true);
    if (patch.enabled !== undefined || patch.lead) {
      await writeSecretJson(this.files.config, { ...config, ...(patch.enabled !== undefined && { enabled: patch.enabled === true }), ...(patch.lead && { lead: patch.lead }) }, true);
      await this.app?.restart();
    } else await this.app?.node()?.hereChanged();
    this.changed();
  }

  get isSetUp(): boolean {
    return existsSync(this.files.config);
  }
}

/** Which hub, and as whom. */
const placeOf = (config: CloudConfig, key: DeviceKey) => JSON.stringify([config.hub, config.hubId, key.kid]);

/** Not longer than this, for a screen that waits; what comes later is let go. */
async function inTime<T>(work: Promise<T>, ms: number | undefined): Promise<T> {
  if (ms === undefined) return work;
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, late) => (timer = setTimeout(() => late(new DOMException("it does not answer", "TimeoutError")), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

/** A message from the hub, for a person to read: one line, no control characters, not endless. */
const plainText = (s: unknown) => String(s ?? "").replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 300);
