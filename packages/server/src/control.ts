import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { PRIVATE_DIR } from "./private.ts";

/** Reads a key from a file only this user can read, or makes a new one. The file is `before` + the key. */
async function ensureKey(file: string, before = ""): Promise<string> {
  try {
    const text = (await readFile(file, "utf8")).trim();
    const existing = text.startsWith(before) ? text.slice(before.length) : "";
    if (/^[a-f0-9]{32,128}$/.test(existing)) {
      await chmod(file, 0o600).catch(() => undefined);
      return existing;
    }
  } catch {
    // Created below.
  }
  const key = randomBytes(24).toString("hex");
  await mkdir(path.dirname(file), { recursive: true, mode: PRIVATE_DIR });
  await writeFile(file, `${before}${key}\n`, { encoding: "utf8", mode: 0o600 });
  await chmod(file, 0o600).catch(() => undefined);
  return key;
}

/**
 * Reading and changing need the control token, on top of the loopback and same-origin checks:
 * any user of this computer can reach the tracker's port. The token lives in the data folder (readable
 * only by this user); the desktop app passes it to its windows, and `aitrack serve` prints a link with it.
 */
export function ensureControlToken(dataDir: string): Promise<string> {
  return ensureKey(path.join(dataDir, "control-token"));
}

/** Where the key for reports and hooks is, as the header it is sent in: `curl -H @<file>` reads it. */
export const reportKeyFile = (dataDir: string): string => path.join(path.resolve(dataDir), "report-key");

/**
 * The key chats report with. It opens the endpoints for reports and hooks and no others, so a chat never
 * needs the control token. curl reads it from the file: on a command line every user could see it.
 */
export function ensureReportKey(dataDir: string): Promise<string> {
  return ensureKey(reportKeyFile(dataDir), "X-Aitrack-Token: ");
}

export function tokenMatches(expected: string, given: string | undefined): boolean {
  if (!given) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}
