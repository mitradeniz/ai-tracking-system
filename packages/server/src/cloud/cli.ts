/**
 * `aitrack cloud …`: set this computer up for the cloud hub, and manage which devices it trusts.
 * Nothing here sends a command; it registers, approves, trusts and revokes.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { deviceCode, deviceId, parseDeviceCode, validJwk, type DeviceKind, type PublicJwk } from "@aitrack/core";
import { defaultDataDir } from "../store.ts";
import { deviceKey, HubClient, NodeFiles, TrustStore, type CloudConfig } from "./node.ts";

export const CLOUD_HELP = `aitrack cloud — this computer and the cloud hub

  aitrack cloud init --hub <url> --name <this computer> [--hub-id <host>] [--setup-code <code>]
      Makes this computer's key (once), registers it and turns the hub on for it. With the setup
      code (first device only) it is active at once; otherwise approve it from an active device
      with the code it shows.
  aitrack cloud status                    Hub, this computer's id and code, the keys it trusts.
  aitrack cloud devices                   Devices on the hub.
  aitrack cloud approve <code> [--strong]
      Approve a waiting device and trust it on this computer. Type the code from that device's own
      screen: it is made from the device's key, so nobody in between can put another key in its place.
  aitrack cloud trust <code> [--strong]
      Trust an active device for commands on this computer (the code is on that device's screen).
  --strong: the device's key asks for you (Face ID, fingerprint) each time it signs.
  aitrack cloud untrust <kid>             Stop taking its commands here.
  aitrack cloud revoke <kid>              Revoke a device on the hub (and here).
  aitrack cloud off | on                  Stop or start using the hub on this computer.

  --data-dir <dir>  The app's data folder (default ~/.aitrack).
`;

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

const out = (s: string) => process.stdout.write(`${s}\n`);

async function client(files: NodeFiles): Promise<HubClient> {
  const config = JSON.parse(await readFile(files.config, "utf8").catch(() => "null")) as CloudConfig | null;
  if (!config) throw new Error("This computer is not set up for a hub: run `aitrack cloud init` first.");
  return new HubClient(config, await deviceKey(files));
}

interface HubDevice {
  kid: string;
  name: string;
  kind: DeviceKind;
  jwk: PublicJwk;
  state: string;
  strong?: boolean;
}

/** A name from the hub, without what could move the cursor or colour the terminal. */
const plain = (s: unknown) => String(s ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 80) || "device";

/** The hub's list, with each device's id worked out here from its key: an id the hub gives is only its word. */
async function hubDevices(c: HubClient): Promise<HubDevice[]> {
  const { devices } = await c.call<{ devices?: HubDevice[] }>("GET", "v1/devices");
  const out: HubDevice[] = [];
  for (const d of devices ?? []) if (validJwk(d?.jwk)) out.push({ ...d, name: plain(d.name), state: plain(d.state), kind: plain(d.kind) as DeviceKind, kid: await deviceId(d.jwk) });
  return out;
}

/** The device whose own key gives the code the person typed. */
async function deviceWith(c: HubClient, args: string[], state: "pending" | "active"): Promise<{ device: HubDevice; strong: boolean }> {
  const flag = args.findIndex((a) => a.startsWith("--"));
  const code = parseDeviceCode((flag < 0 ? args : args.slice(0, flag)).join(""));
  if (!code) throw new Error("Type the code that device shows on its own screen (16 characters, like 7Z9C-R8J2-4KQM-X0TB).");
  for (const d of await hubDevices(c)) {
    if (d.state !== state || (await deviceCode(d.jwk)) !== code) continue;
    const strong = args.includes("--strong");
    if (Boolean(d.strong) !== strong) {
      throw new Error(strong ? "That device did not register a key that asks for you each time it signs: leave --strong out." : "That device says its key asks for you (Face ID, fingerprint) each time it signs. If it does, add --strong.");
    }
    return { device: d, strong };
  }
  throw new Error(`No ${state === "pending" ? "device that waits for approval" : "active device"} has a key with that code. Check the code on the device's own screen; if it is the same there, do not approve anything: the hub lists another key for it.`);
}

export async function cloudCommand(args: string[]): Promise<void> {
  const [sub, ...rest] = args;
  const files = new NodeFiles(path.join(arg(rest, "--data-dir") ?? defaultDataDir(), "cloud"));
  switch (sub) {
    case "init": {
      const hub = arg(rest, "--hub");
      const name = arg(rest, "--name");
      if (!hub || !name) throw new Error("--hub and --name are required.");
      const url = new URL(hub);
      if (url.protocol !== "https:" && !["localhost", "127.0.0.1", "::1"].includes(url.hostname)) throw new Error("The hub must be https (except on this computer).");
      const config: CloudConfig = { hub: url.toString(), hubId: arg(rest, "--hub-id") ?? url.hostname, name, enabled: true };
      await mkdir(files.dir, { recursive: true, mode: 0o700 });
      await writeFile(files.config, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
      const c = new HubClient(config, await deviceKey(files));
      const r = await c.register(arg(rest, "--setup-code"));
      out(`This computer: ${c.key.kid}`);
      if (r.state === "active") out("Active on the hub. Restart the app to connect.");
      else out(`Waits for approval (10 minutes). On an active computer: aitrack cloud approve ${await deviceCode(c.key.jwk)}`);
      return;
    }
    case "status": {
      const c = await client(files);
      const trust = (await new TrustStore(files.trust).load()).list();
      out(`Hub: ${c.config.hub} (${c.config.hubId})${c.config.enabled === false ? " — off" : ""}`);
      out(`This computer: ${c.key.kid} (${c.config.name}), code ${await deviceCode(c.key.jwk)}`);
      out(`Trusted keys (${trust.length}):`);
      for (const k of trust) out(`  ${k.kid}  ${k.name}${k.strong ? "  [strong]" : ""}  via ${k.via}`);
      return;
    }
    case "devices": {
      const c = await client(files);
      const trust = await new TrustStore(files.trust).load();
      for (const d of await hubDevices(c)) {
        const here = trust.get(d.kid);
        // Its code is not printed: it has to come from the device's own screen.
        const note = d.kid === c.key.kid ? "  this computer" : here ? `  trusted here as ${plain(here.name)}` : d.state === "pending" ? "  waits: approve it with the code on its screen" : "";
        out(`${d.kid}  ${d.state.padEnd(8)} ${d.kind.padEnd(8)} ${d.name}${note}`);
      }
      return;
    }
    case "approve": {
      const c = await client(files);
      const { device: d, strong } = await deviceWith(c, rest, "pending");
      await c.approve({ kid: d.kid, name: d.name, kind: d.kind, jwk: d.jwk, ...(strong && { strong }) });
      await (await new TrustStore(files.trust).load()).addLocal(d.jwk, d.name, strong);
      out(`Approved and trusted here: ${d.name} (${d.kid})`);
      return;
    }
    case "trust": {
      const c = await client(files);
      const { device: d, strong } = await deviceWith(c, rest, "active");
      await (await new TrustStore(files.trust).load()).addLocal(d.jwk, d.name, strong);
      out(`Trusted here: ${d.name} (${d.kid})`);
      return;
    }
    case "untrust": {
      const ok = await (await new TrustStore(files.trust).load()).remove(rest[0] ?? "");
      out(ok ? "No longer trusted here." : "It was not trusted here.");
      return;
    }
    case "revoke": {
      const kid = rest[0];
      if (!kid) throw new Error("Give the device's id.");
      await (await client(files)).revoke(kid);
      await (await new TrustStore(files.trust).load()).remove(kid);
      out(`Revoked: ${kid}`);
      return;
    }
    case "off":
    case "on": {
      const config = JSON.parse(await readFile(files.config, "utf8")) as CloudConfig;
      config.enabled = sub === "on";
      await writeFile(files.config, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
      out(`The hub is ${sub} on this computer. Restart the app.`);
      return;
    }
    default:
      process.stdout.write(CLOUD_HELP);
  }
}
