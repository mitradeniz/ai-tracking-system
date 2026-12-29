/**
 * `aitrack cloud …`: set this computer up for the cloud hub, and manage which devices it trusts.
 * Nothing here sends a command; it registers, approves, trusts and revokes.
 */
import { ACCESS_LEVELS } from "@aitrack/core";
import { defaultDataDir } from "../store.ts";
import { CloudAdmin } from "./admin.ts";

export const CLOUD_HELP = `aitrack cloud — this computer and the cloud hub

  aitrack cloud init --hub <url> --name <this computer> [--hub-id <host>] [--setup-code <code>]
      Makes this computer's key (once), registers it and turns the hub on for it. With the setup
      code (first device only) it is active at once; otherwise approve it from an active device
      with the code it shows.
  aitrack cloud status                    Hub, this computer's id and code, the keys it trusts.
  aitrack cloud devices                   Devices on the hub.
  aitrack cloud approve <code> [--strong] [--computer]
      Approve a waiting device and trust it on this computer. Type the code from that device's own
      screen: it is made from the device's key, so nobody in between can put another key in its place.
  aitrack cloud trust <code> [--strong] [--computer]
      Trust an active device for commands on this computer (the code is on that device's screen).
  --strong: the device's key asks for you (Face ID, fingerprint) each time it signs.
  --computer: it is another computer of yours. Only computers and strong keys may approve and
      revoke devices for the others; say it only when the code is on a computer's screen.
  aitrack cloud untrust <kid>             Stop taking its commands here. It stays on the hub: a computer there can go on
                                          managing shared projects, and nothing starts here by itself then.
  aitrack cloud revoke <kid>              Revoke a device on the hub (and here).
  aitrack cloud lead first | backup | never
      Which computer manages a project (the manager and automatic dispatch) when several have it:
      this one before the others, only when no other does, or never.
  aitrack cloud access readonly | edit | full
      The most a chat on this computer may be allowed for another computer to give it a task, and for
      a phone to set it to. No command from another device changes this.
  aitrack cloud main yes | no
      Whether this is your main computer: tasks marked as needing your sign-ins go to its chats only.
  aitrack cloud off | on                  Stop or start using the hub on this computer.

  --data-dir <dir>  The app's data folder (default ~/.aitrack).
`;

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

const out = (s: string) => process.stdout.write(`${s}\n`);

/** The code as typed, also with spaces in it: everything before the first option. */
const typedCode = (args: string[]) => {
  const flag = args.findIndex((a) => a.startsWith("--"));
  return (flag < 0 ? args : args.slice(0, flag)).join("");
};

export async function cloudCommand(args: string[]): Promise<void> {
  const [sub, ...rest] = args;
  const admin = new CloudAdmin(arg(rest, "--data-dir") ?? defaultDataDir());
  const strong = rest.includes("--strong");
  const computer = rest.includes("--computer");
  switch (sub) {
    case "init": {
      const hub = arg(rest, "--hub");
      const name = arg(rest, "--name");
      if (!hub || !name) throw new Error("--hub and --name are required.");
      const r = await admin.connect({ hub, name, hubId: arg(rest, "--hub-id"), setupCode: arg(rest, "--setup-code") });
      out(`This computer: ${r.kid}`);
      if (r.state === "active") out("Active on the hub. Restart the app to connect.");
      else out(`Waits for approval (10 minutes). On an active computer: aitrack cloud approve ${r.code}`);
      return;
    }
    case "status": {
      const v = await admin.view();
      if (v.configBroken) {
        out(`This computer's settings for the hub are damaged and cannot be read, so it is not connected. Set it up again: aitrack cloud init --hub <url> --name <this computer>. The damaged file is kept (${admin.files.config}).`);
        return;
      }
      if (!v.configured) {
        out("This computer is not set up for a hub: aitrack cloud init");
        return;
      }
      out(`Hub: ${v.hub}${v.enabled ? "" : " — off"}${v.error ? ` — ${v.error}` : ""}`);
      if (v.clockOff !== undefined) out(`This computer's clock is ${Math.round(Math.abs(v.clockOff) / 60_000)} min ${v.clockOff > 0 ? "ahead of" : "behind"} the hub's: commands are refused until it is right. Let the system set the date and time automatically.`);
      if (v.kid) out(`This computer: ${v.kid} (${v.name}), code ${v.code}`);
      if (v.waitsUntil !== undefined) {
        const left = Math.ceil((v.waitsUntil - Date.now()) / 60_000);
        out(left > 0 ? `It waits for approval, for ${left} more min.` : "Nobody approved it in time, so its registration ran out. Register it again: aitrack cloud init with the same --hub and --name");
      }
      out(`Other devices reach at most this access here: ${v.access}${v.main ? "; your main computer" : ""}`);
      out(`Its keys: ${v.keys === "keychain" ? "in this Mac's Keychain" : "in a file only this user can read"}`);
      if (v.trustBroken) out("The list of trusted devices is damaged and cannot be read: nobody is trusted now. For each device you still use: aitrack cloud trust <the code on its screen>. The damaged file is kept.");
      const trusted = (v.devices ?? []).filter((d) => d.trusted);
      out(`Trusted devices (${trusted.length}):`);
      for (const d of trusted) out(`  ${d.kid}  ${d.trusted!.name}${d.trusted!.strong ? "  [strong]" : ""}${d.trusted!.computer ? "  [computer]" : d.trusted!.unconfirmed ? "  [computer, not confirmed]" : ""}  by ${d.trusted!.by ?? "a device that is not trusted here"}`);
      return;
    }
    case "devices": {
      const v = await admin.view();
      if (v.error) throw new Error(v.error);
      for (const d of v.devices ?? []) {
        // Its code is not printed: it has to come from the device's own screen.
        const note = d.me ? "  this computer" : d.trusted ? `  trusted here as ${d.trusted.name}` : d.state === "pending" ? (d.pairUntil !== undefined && d.pairUntil <= Date.now() ? "  its registration ran out: connect again on that device, then approve it" : "  waits: approve it with the code on its screen") : d.state === "active" ? (d.kind === "vault" ? "  only for its vault" : "  not trusted here") : "";
        const seen = d.online === undefined ? "" : d.online ? "  connected" : `  last seen: ${d.seenAt === undefined ? "not known yet" : new Date(d.seenAt).toLocaleString()}`;
        out(`${d.kid}  ${d.state.padEnd(8)} ${d.kind.padEnd(8)} ${d.name}${note}${seen}`);
      }
      return;
    }
    case "approve": {
      const d = await admin.approve(typedCode(rest), strong, computer);
      out(`${d.trusted ? "Approved and trusted here" : "Approved on the hub, as a vault's service (it gives no work here and reads nothing)"}: ${d.name} (${d.kid})`);
      return;
    }
    case "trust": {
      const d = await admin.trustActive(typedCode(rest), strong, computer);
      out(`Trusted here: ${d.name} (${d.kid})`);
      return;
    }
    case "untrust":
      if (!rest[0]) throw new Error("Give the device's id.");
      out((await admin.untrust(rest[0])) ? `No longer trusted here. If it is still on the hub, it can go on managing shared projects there. To take it out: aitrack cloud revoke ${rest[0]}` : "It was not trusted here.");
      return;
    case "revoke": {
      if (!rest[0]) throw new Error("Give the device's id.");
      const r = await admin.revoke(rest[0]);
      out(r.hub ? `Revoked: ${rest[0]}` : `No longer trusted here, but not revoked on the hub (${r.error}). Run it again when the hub can be reached.`);
      return;
    }
    case "lead": {
      const role = rest[0];
      if (role !== "first" && role !== "backup" && role !== "never") throw new Error("Give first, backup or never.");
      await admin.change({ lead: role });
      out(`Manages projects: ${role}. Restart the app.`);
      return;
    }
    case "access": {
      const access = ACCESS_LEVELS.find((a) => a === rest[0]);
      if (!access) throw new Error("Give readonly, edit or full.");
      await admin.change({ access });
      out(`Other devices reach at most this access here: ${access}.`);
      return;
    }
    case "main":
      if (rest[0] !== "yes" && rest[0] !== "no") throw new Error("Give yes or no.");
      await admin.change({ main: rest[0] === "yes" });
      out(rest[0] === "yes" ? "This is your main computer." : "This is not your main computer.");
      return;
    case "off":
    case "on":
      await admin.change({ enabled: sub === "on" });
      out(`The hub is ${sub} on this computer. Restart the app.`);
      return;
    default:
      process.stdout.write(CLOUD_HELP);
  }
}
