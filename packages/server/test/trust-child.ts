/**
 * Another process that changes a trust list, for cloud-trust-processes.test.ts:
 *   trust-child.ts <what> <file or data folder> [ids or keys]
 */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { deviceId, exportPublicJwk, generateDeviceKey } from "@aitrack/core";
import { cloudCommand } from "../src/cloud/cli.ts";
import { locked } from "../src/cloud/lock.ts";
import { TrustStore } from "../src/cloud/trust.ts";

const [what, at, ...rest] = process.argv.slice(2) as [string, string, ...string[]];

switch (what) {
  // Adds so many keys, one after the other, and prints their ids.
  case "add": {
    const list = new TrustStore(at);
    const jwks = await Promise.all(Array.from({ length: Number(rest[0]) }, async () => exportPublicJwk((await generateDeviceKey()).publicKey)));
    process.stdout.write("ready\n");
    for (const jwk of jwks) {
      await list.addLocal(jwk, "Pad");
      process.stdout.write(`${await deviceId(jwk)}\n`);
    }
    break;
  }
  // What the person types in Terminal.
  case "cloud":
    await cloudCommand([...rest, "--data-dir", at]);
    break;
  // Has the lock until it is killed.
  case "hold":
    await locked(at, () => {
      process.stdout.write("ready\n");
      return new Promise(() => setInterval(() => undefined, 1000));
    });
    break;
  // An app from before there was a lock: it read the list, and writes that back each time it is told to, and says so.
  case "older": {
    const text = readFileSync(at, "utf8");
    process.stdout.write("ready\n");
    for await (const _ of createInterface({ input: process.stdin })) {
      writeFileSync(`${at}.older.tmp`, text);
      renameSync(`${at}.older.tmp`, at);
      process.stdout.write("written back\n");
    }
    break;
  }
}
