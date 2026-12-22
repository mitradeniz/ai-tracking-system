/**
 * Setting this computer up for the hub and deciding which devices it trusts: what `aitrack cloud …`
 * and the app's own screen do. Everything here is the person's choice on this computer.
 */

import { existsSync } from "node:fs";
import path from "node:path";
import { deviceCode, encKeyOf, parseDeviceCode, type DeviceKind } from "@aitrack/core";
import { HttpError } from "../manager.ts";
import type { LeadRole } from "./lead.ts";
import { keysIn } from "./device-key.ts";
import { deviceKey, HubClient, HubError, NodeFiles, readPolicy, type CloudConfig, type CloudNode, type CloudStatus, type Policy } from "./node.ts";
import { plainName, readJson, TrustStore, writeSecretJson, type HubDevice } from "./trust.ts";

const ROLES: readonly LeadRole[] = ["first", "backup", "never"];

/** A device for the person to look at. Its code is never in it: that comes from the device's own screen. */
export interface DeviceView {
  kid: string;
  name: string;
  kind: DeviceKind;
  state: string;
  /** This computer itself. */
  me?: boolean;
  /** Trusted here, under this name. */
  trusted?: { name: string; strong?: boolean; by: string };
  strong?: boolean;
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
  policy?: Policy;
  status?: CloudStatus;
  devices?: DeviceView[];
  /** This computer's key or the hub's list could not be read: only what is trusted here is shown. */
  error?: string;
}

export class CloudAdmin {
  constructor(
    dataDir: string,
    /** The running node, when the app runs it; and what starts or stops it after a change. */
    private readonly app?: { node(): CloudNode | null; restart(): Promise<void> },
    /** The running node's own, so the Keychain is asked once for both. */
    readonly files = new NodeFiles(path.join(dataDir, "cloud")),
  ) {}

  config(): Promise<CloudConfig | null> {
    return readJson<CloudConfig | null>(this.files.config, null);
  }

  trust(): Promise<TrustStore> {
    return new TrustStore(this.files.trust).load();
  }

  async client(): Promise<HubClient> {
    const config = await this.config();
    if (!config) throw new HttpError(409, "This computer is not set up for a hub yet.");
    return new HubClient(config, await deviceKey(this.files));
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
    const before = await this.config();
    const hub = `${url.origin}${url.pathname}`;
    // The same hub again (its approval ran out): the id it was set up with stays.
    const config: CloudConfig = { hub, hubId: input.hubId?.trim() || (before?.hub === hub ? before.hubId : url.hostname), name, enabled: true, ...(before?.lead && { lead: before.lead }) };
    const c = new HubClient(config, await deviceKey(this.files));
    // Registered first: a wrong address or code leaves what was set up before.
    const r = await this.hub(() => c.register(input.setupCode?.trim() || undefined));
    if (before && (before.hub !== config.hub || before.hubId !== config.hubId)) {
      // Another hub has none of the events yet.
      await writeSecretJson(this.files.state, {});
    }
    await writeSecretJson(this.files.config, config);
    await this.app?.restart();
    return { kid: c.key.kid, state: plainName(r.state), code: await deviceCode(c.key.jwk) };
  }

  private async hub<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      if (e instanceof HubError) throw new HttpError(e.status >= 400 && e.status < 500 ? 409 : 502, `The hub: ${plainText(e.message)}`);
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, `The hub cannot be reached: ${plainText((e as Error).message)}`);
    }
  }

  async view(): Promise<CloudView> {
    const config = await this.config();
    if (!config) return { configured: false };
    // Locked, or not there: the screen says so, and what is trusted here can still be taken out.
    const key = await deviceKey(this.files).catch((e: Error) => e);
    const trust = await this.trust();
    const node = this.app?.node();
    const view: CloudView = {
      configured: true,
      enabled: config.enabled !== false,
      hub: config.hub,
      name: config.name,
      ...(key instanceof Error ? { error: key.message } : { kid: key.kid, code: await deviceCode(key.jwk) }),
      keys: await keysIn(this.files),
      lead: config.lead ?? "first",
      policy: await readPolicy(this.files.policy),
      ...(node && { status: node.status() }),
    };
    const nameOf = (kid: string) => trust.get(kid)?.name ?? kid;
    const trustedAs = (kid: string) => {
      const t = trust.get(kid);
      return t && { trusted: { name: t.name, ...(t.strong && { strong: true }), by: t.via === "local" ? "you" : nameOf(t.via) } };
    };
    let listed: HubDevice[] = [];
    if (view.enabled && !(key instanceof Error)) {
      try {
        listed = await this.hub(() => new HubClient(config, key).devices());
      } catch (e) {
        view.error = (e as Error).message;
      }
    }
    view.devices = listed.map((d) => ({ kid: d.kid, name: plainName(d.name), kind: plainName(d.kind) as DeviceKind, state: plainName(d.state), ...(d.strong && { strong: true }), ...(d.kid === view.kid && { me: true }), ...trustedAs(d.kid) }));
    // Trusted here, and the hub does not list it: shown, so the person can take it out.
    for (const t of trust.list()) if (!listed.some((d) => d.kid === t.kid)) view.devices.push({ kid: t.kid, name: t.name, kind: t.kind ?? "app", state: "unlisted", ...trustedAs(t.kid) });
    return view;
  }

  /** The device whose own key gives the code the person typed from its screen. */
  private async find(c: HubClient, typed: string, state: "pending" | "active", strong: boolean): Promise<HubDevice> {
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
      return d;
    }
    throw new HttpError(
      404,
      `No ${state === "pending" ? "device that waits for approval" : "active device"} has a key with that code. Check the code on the device's own screen; if it is the same there, do not approve anything: the hub lists another key for it.`,
    );
  }

  /** Lets a device that waits onto the hub, and trusts it here. */
  approve(typed: string, strong = false): Promise<DeviceView> {
    return this.add(typed, "pending", strong);
  }

  /** Trusts an active device here (another computer approved it). */
  trustActive(typed: string, strong = false): Promise<DeviceView> {
    return this.add(typed, "active", strong);
  }

  private async add(typed: string, state: "pending" | "active", strong: boolean): Promise<DeviceView> {
    const c = await this.client();
    const d = await this.find(c, typed, state, strong);
    if (d.kid === c.key.kid) throw new HttpError(409, "That is this computer's own code. Type the one on the other device.");
    const enc = await encKeyOf(d.enc, d.jwk);
    if (!enc) throw new HttpError(409, "That device's encryption key is not signed by the device: do not approve it.");
    const name = plainName(d.name);
    if (state === "pending") await this.hub(() => c.approve({ kid: d.kid, name, kind: d.kind, jwk: d.jwk, ...(strong && { strong }) }));
    await (await this.trust()).addLocal(d.jwk, name, { strong, kind: d.kind, enc });
    await this.app?.node()?.trustChanged().catch(() => undefined);
    return { kid: d.kid, name, kind: d.kind, state: "active", trusted: { name, by: "you", ...(strong && { strong: true }) } };
  }

  /** Stops trusting a device here: it can neither command this computer nor read what it publishes from now on. */
  async untrust(kid: string): Promise<boolean> {
    const had = await (await this.trust()).remove(kid);
    await this.app?.node()?.trustChanged().catch(() => undefined);
    return had;
  }

  /** Revokes a device on the hub, for every computer; here at once, also when the hub cannot be reached. */
  async revoke(kid: string): Promise<{ hub: boolean; error?: string }> {
    const c = await this.client();
    if (kid === c.key.kid) throw new HttpError(409, "This computer cannot revoke itself: do it from another device.");
    await (await this.trust()).remove(kid);
    try {
      await this.hub(() => c.revoke(kid));
      return { hub: true };
    } catch (e) {
      return { hub: false, error: (e as Error).message };
    } finally {
      await this.app?.node()?.trustChanged().catch(() => undefined);
    }
  }

  async change(patch: { enabled?: boolean; lead?: LeadRole }): Promise<void> {
    const config = await this.config();
    if (!config) throw new HttpError(409, "This computer is not set up for a hub yet.");
    if (patch.lead !== undefined && !ROLES.includes(patch.lead)) throw new HttpError(400, `"lead" is one of ${ROLES.join(", ")}.`);
    await writeSecretJson(this.files.config, { ...config, ...(patch.enabled !== undefined && { enabled: patch.enabled === true }), ...(patch.lead && { lead: patch.lead }) });
    await this.app?.restart();
  }

  get isSetUp(): boolean {
    return existsSync(this.files.config);
  }
}

/** A message from the hub, for a person to read: one line, no control characters, not endless. */
const plainText = (s: unknown) => String(s ?? "").replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 300);
