import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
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
 * The app's key: in the data folder, readable only by this user, and never sent anywhere. Any user of
 * this computer can take the tracker's port while it is free, so whoever answers there first has to show
 * that it has the key (`provenToken`). Requests carry the control token, which is made from the key.
 *
 * Versions before this one sent what is in "control-token" itself: that file goes, and nothing takes it any more.
 */
export async function ensureAppKey(dataDir: string): Promise<string> {
  const key = await ensureKey(path.join(dataDir, "app-key"));
  await rm(path.join(dataDir, "control-token"), { force: true }).catch(() => undefined);
  return key;
}

const made = (key: string, ...from: string[]): string => createHmac("sha256", key).update(from.join("\n")).digest("hex");

/** One start of the tracker: its control token, and how it shows that it has the app's key. */
export interface TrackerRun {
  /**
   * Reading and changing need it, on top of the loopback and same-origin checks. Another one each start:
   * a page that still sends it after the tracker ended gives nothing away to whoever has the port then.
   */
  token: string;
  /** Answers a question ("nonce") for the address the tracker listens at: passed on from another port the answer is wrong. */
  prove(nonce: string, address: string): { run: string; proof: string };
}

const tokenOf = (key: string, run: string): string => made(key, "aitrack control token", run);
const proofOf = (key: string, address: string, nonce: string, run: string): string => made(key, "aitrack tracker", address, nonce, run);

export function newRun(key: string): TrackerRun {
  const run = randomBytes(16).toString("hex");
  return { token: tokenOf(key, run), prove: (nonce, address) => ({ run, proof: proofOf(key, address, nonce, run) }) };
}

/** What `prove` takes: nothing that could be read as something else that is made from the key. */
export const NONCE = /^[a-f0-9]{64}$/;

/**
 * The control token of the tracker at this address, when it shows that it has this key; null when nobody
 * answers or somebody else does (another data folder's tracker, another user's program). Sends no key.
 */
export async function provenToken(url: string, key: string): Promise<string | null> {
  const nonce = randomBytes(32).toString("hex");
  try {
    const res = await fetch(`${url}/api/proof?nonce=${nonce}`, { redirect: "error", signal: AbortSignal.timeout(3000) });
    const { run, proof } = (await res.json()) as { run?: unknown; proof?: unknown };
    if (!res.ok || typeof run !== "string" || typeof proof !== "string" || !/^[a-f0-9]{32}$/.test(run)) return null;
    return tokenMatches(proofOf(key, new URL(url).host, nonce, run), proof) ? tokenOf(key, run) : null;
  } catch {
    return null;
  }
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
