/**
 * `aitrack cloud …`: set this computer up for the cloud hub, and manage which devices it trusts.
 * Nothing here sends a command; it registers, approves, trusts and revokes.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { DeviceKind, PublicJwk } from "@aitrack/core";
import { defaultDataDir } from "../store.ts";
import { deviceKey, HubClient, NodeFiles, TrustStore, type CloudConfig } from "./node.ts";

export const CLOUD_HELP = `aitrack cloud — this computer and the cloud hub

  aitrack cloud init --hub <url> --name <this computer> [--hub-id <host>] [--setup-code <code>]
      Makes this computer's key (once), registers it and turns the hub on for it. With the setup
      code (first device only) it is active at once; otherwise approve it from an active device
      after comparing the code it shows.
  aitrack cloud status                    Hub, this computer's id, the keys it trusts.
  aitrack cloud devices                   Devices on the hub.
  aitrack cloud approve <kid> --code <code> [--strong]
      Approve a waiting device (compare its code first) and trust it on this computer.
  aitrack cloud trust <kid> --yes [--strong]
      Trust an active device for commands on this computer (compare its id on that device first).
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
  pairCode?: string;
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
      else out(`Waits for approval. On an active device, check that it shows this code: ${r.pairCode}`);
      return;
    }
    case "status": {
      const c = await client(files);
      const trust = (await new TrustStore(files.trust).load()).list();
      out(`Hub: ${c.config.hub} (${c.config.hubId})${c.config.enabled === false ? " — off" : ""}`);
      out(`This computer: ${c.key.kid} (${c.config.name})`);
      out(`Trusted keys (${trust.length}):`);
      for (const k of trust) out(`  ${k.kid}  ${k.name}${k.strong ? "  [strong]" : ""}  via ${k.via}`);
      return;
    }
    case "devices": {
      const c = await client(files);
      const { devices } = await c.call<{ devices: HubDevice[] }>("GET", "v1/devices");
      for (const d of devices) out(`${d.kid}  ${d.state.padEnd(8)} ${d.kind.padEnd(8)} ${d.name}${d.pairCode ? `  code ${d.pairCode}` : ""}`);
      return;
    }
    case "approve": {
      const kid = rest[0];
      const code = arg(rest, "--code");
      if (!kid || !code) throw new Error("Give the device's id and --code (the code it shows).");
      const c = await client(files);
      const { devices } = await c.call<{ devices: HubDevice[] }>("GET", "v1/devices");
      const d = devices.find((x) => x.kid === kid && x.state === "pending");
      if (!d) throw new Error("No device with that id waits for approval.");
      if (d.pairCode !== code) throw new Error("The code does not match: do not approve it.");
      const strong = rest.includes("--strong");
      await c.approve({ kid: d.kid, name: d.name, kind: d.kind, jwk: d.jwk, ...(strong && { strong }) });
      await (await new TrustStore(files.trust).load()).addLocal(d.jwk, d.name, strong);
      out(`Approved and trusted here: ${d.name} (${d.kid})`);
      return;
    }
    case "trust": {
      const kid = rest[0];
      if (!kid || !rest.includes("--yes")) throw new Error("Give the device's id and --yes once you compared it with the id that device shows.");
      const c = await client(files);
      const { devices } = await c.call<{ devices: HubDevice[] }>("GET", "v1/devices");
      const d = devices.find((x) => x.kid === kid && x.state === "active");
      if (!d) throw new Error("No active device with that id.");
      await (await new TrustStore(files.trust).load()).addLocal(d.jwk, d.name, rest.includes("--strong"));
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
