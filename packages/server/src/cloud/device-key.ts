/**
 * This computer's own keys: made once, and the same for as long as it is this device on the hub. The
 * desktop app keeps them in the Mac's Keychain (keychain.ts) and moves them there by itself; `aitrack`
 * without the app, and Linux, keep them in a file only its user can read (device.json, 0600).
 *
 * device.json always says which: it holds the keys, or names the item in the Keychain. It goes from one
 * to the other in one step, after the Keychain gave the keys back, so whenever the move is cut short the
 * keys are where the file says. A version that knows no Keychain finds a file it cannot read and stops,
 * instead of making another device's keys.
 */

import { existsSync } from "node:fs";
import { open, readFile, rename, rm } from "node:fs/promises";
import {
  deviceId,
  exportPrivateJwk,
  generateDeviceKey,
  generateEncKey,
  importEncPrivateJwk,
  importPrivateJwk,
  newContentKey,
  publicJwk,
  validJwk,
  type ContentKey,
  type CryptoKeyLike,
  type PublicJwk,
} from "@aitrack/core";
import { KeychainError, KeyError, SERVICE, type KeyProblem } from "./keychain.ts";
import type { NodeFiles } from "./node.ts";
import { readJson, writeSecretJson } from "./trust.ts";

export interface DeviceKey {
  kid: string;
  jwk: PublicJwk;
  sign: CryptoKeyLike;
  /** Its encryption key: a pair of its own, stated to others in a record signed with the first. */
  enc: PublicJwk;
  encPrivate: CryptoKeyLike;
  /** Closes what else is secret in the folder (keys.json). Only with the keys in the Keychain: beside them it would protect nothing. */
  local?: ContentKey;
}

type PrivateJwk = PublicJwk & { d: string };
interface Pair {
  sign: PrivateJwk;
  enc: PrivateJwk;
}
/** What the item in the Keychain holds. */
type Item = Pair & { local: ContentKey };
interface Place {
  /** The item's account: this device's id. */
  account: string;
  /** The Keychain's file, when it is not one of the person's own. */
  file?: string;
}

const isPrivate = (k: unknown): k is PrivateJwk => validJwk(k) && typeof (k as { d?: unknown }).d === "string";
const bare = (k: PrivateJwk): PrivateJwk => ({ ...publicJwk(k), d: k.d });
const same = (a: PrivateJwk, b: PrivateJwk) => a.x === b.x && a.y === b.y && a.d === b.d;

function placeOf(saved: unknown): Place | null {
  const k = (saved as { keychain?: Partial<Place> } | null)?.keychain;
  return k && typeof k.account === "string" ? { account: k.account, ...(typeof k.file === "string" && { file: k.file }) } : null;
}

async function parseItem(text: string, account: string): Promise<Item | null> {
  try {
    const i = JSON.parse(text) as Partial<Item>;
    const whole = isPrivate(i.sign) && isPrivate(i.enc) && typeof i.local?.id === "string" && typeof i.local.key === "string";
    // Also one that looks whole and cannot be used.
    return whole && (await deviceId(i.sign!)) === account && (await imported(i as Item)) ? (i as Item) : null;
  } catch {
    return null;
  }
}

/** Per folder: one read or move at a time, and what the Keychain said, so it is not asked for each use. */
interface Seen {
  last: Promise<unknown>;
  item?: { account: string; item: Item };
  failed?: Error;
}
const folders = new WeakMap<NodeFiles, Seen>();
const seenOf = (files: NodeFiles): Seen => {
  let s = folders.get(files);
  if (!s) folders.set(files, (s = { last: Promise.resolve() }));
  return s;
};
function inTurn<T>(files: NodeFiles, work: () => Promise<T>): Promise<T> {
  const s = seenOf(files);
  const next = s.last.then(work, work);
  s.last = next.catch(() => undefined);
  return next;
}

async function imported({ sign, enc, local }: Pair & { local?: ContentKey }): Promise<DeviceKey> {
  return { kid: await deviceId(sign), jwk: publicJwk(sign), sign: await importPrivateJwk(sign), enc: publicJwk(enc), encPrivate: await importEncPrivateJwk(enc), ...(local && { local }) };
}

const asNew = (files: NodeFiles) => `To set this computer up as a new device: Settings → Cloud in the app, or move ${files.key} aside and connect again.`;

async function fromKeychain(files: NodeFiles, place: Place): Promise<Item> {
  const seen = seenOf(files);
  if (seen.item?.account === place.account) return seen.item.item;
  // The app's screen asks every few seconds: a locked Keychain is not to ask the person each time.
  if (seen.failed) throw seen.failed;
  try {
    const text = await files.open(place.file).read(place.account);
    const item = text === null ? null : await parseItem(text, place.account);
    if (!item) {
      throw new KeychainError(
        `This computer's key is ${text === null ? "not in the Keychain" : "damaged in the Keychain"} (“${SERVICE}”, ${place.account}). Was this folder copied from another Mac? ${asNew(files)}`,
        text === null ? "key-missing" : "key-damaged",
      );
    }
    seen.item = { account: place.account, item };
    return item;
  } catch (e) {
    seen.failed = e as Error;
    throw e;
  }
}

/** Into the Keychain; and only when it gives back the same, the file that says so in place of the keys. */
async function keep(files: NodeFiles, pair: Pair): Promise<Item> {
  const file = typeof files.keychain === "string" ? files.keychain : undefined;
  const store = files.open(file);
  const account = await deviceId(pair.sign);
  const look = async () => {
    const text = await store.read(account);
    const item = text === null ? null : await parseItem(text, account);
    return { text, item: item && same(item.sign, pair.sign) && same(item.enc, pair.enc) ? item : null };
  };
  // One with these keys is from a move that was cut short, and stays: what was closed with it still opens.
  // Its `security` may even be at work yet (it outlives an app that is killed), so nothing is written over.
  let { text, item } = await look();
  if (!item) {
    await store.write(account, JSON.stringify({ ...pair, local: newContentKey() } satisfies Item), text !== null);
    ({ text, item } = await look());
  }
  if (!item) throw new KeychainError("The Keychain did not give back what was put there.");
  await writeSecretJson(files.key, { kid: account, keychain: { account, ...(file && { file }) }, note: `This computer's keys are in the Mac's Keychain, as “${SERVICE}”.` }, true);
  const seen = seenOf(files);
  seen.item = { account, item };
  seen.failed = undefined;
  return item;
}

async function pairIn(files: NodeFiles, saved: PrivateJwk & { enc?: unknown }): Promise<Pair> {
  if (isPrivate(saved.enc)) return { sign: bare(saved), enc: bare(saved.enc) };
  // From before computers had an encryption key.
  const enc = await exportPrivateJwk((await generateEncKey(true)).privateKey);
  await writeSecretJson(files.key, { ...bare(saved), enc });
  return { sign: bare(saved), enc };
}

/** The keys this computer has; null when none were made yet. */
async function existing(files: NodeFiles): Promise<DeviceKey | null> {
  const saved = await readJson<unknown>(files.key, null);
  const place = placeOf(saved);
  if (place) return imported(await fromKeychain(files, place));
  // A key file that is there but cannot be read is not written over: that would be another device.
  const damaged = () => new KeyError(`This computer's key file is damaged: ${files.key}. ${asNew(files)}`, "key-damaged");
  if (isPrivate(saved)) {
    const pair = await pairIn(files, saved);
    return imported(pair).catch(() => Promise.reject(damaged()));
  }
  // Damaged is only what could be read: a key that is still whole must not be given up for a new one.
  if (existsSync(files.key)) throw await readFile(files.key).then(damaged, (e: Error) => new KeyError(`This computer's key file cannot be read: ${e.message}`));
  return null;
}

/** This computer's keys: read, or made once. */
export function deviceKey(files: NodeFiles): Promise<DeviceKey> {
  return inTurn(files, async () => {
    const there = await existing(files);
    if (there) return there;
    const pair: Pair = { sign: await exportPrivateJwk((await generateDeviceKey(true)).privateKey), enc: await exportPrivateJwk((await generateEncKey(true)).privateKey) };
    if (files.keychain) {
      const item = await keep(files, pair).catch(() => null);
      if (item) return imported(item);
    }
    await writeSecretJson(files.key, { ...pair.sign, enc: pair.enc });
    return imported(pair);
  });
}

/**
 * At the app's start: keys that are still in a file go to the Keychain. When that cannot be, they stay
 * where they are and work as before; the next start tries again. What failed before is asked anew.
 * True when they were moved now.
 */
export function moveKeys(files: NodeFiles, log: (message: string) => void): Promise<boolean> {
  return inTurn(files, async () => {
    seenOf(files).failed = undefined;
    if (!files.keychain) return false;
    const saved = await readJson<unknown>(files.key, null);
    if (!isPrivate(saved)) return false;
    try {
      await keep(files, await pairIn(files, saved));
      return true;
    } catch (e) {
      log(`cloud: this computer's keys stay in a file only this user can read: ${(e as Error).message}`);
      return false;
    }
  });
}

/** Moves a file to a new name beside it. The name is taken first, so nothing that is there is written over. */
async function putAside(file: string): Promise<string> {
  const at = new Date().toISOString().replace(/[-:]|\.\d+/g, "");
  for (let n = 1; ; n += 1) {
    const to = `${file}.${at}${n > 1 ? `-${n}` : ""}.old`;
    try {
      await (await open(to, "wx", 0o600)).close();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw e;
    }
    try {
      await rename(file, to);
      return to;
    } catch (e) {
      await rm(to, { force: true });
      throw e;
    }
  }
}

/**
 * Gives up keys that are gone or damaged: their file is put aside, and the next use makes new ones. This
 * computer is another device then, so the keys are read anew here, past what was seen before: the request
 * may come late, or from elsewhere than the screen's button. Keys that are sound, locked away, or not to be
 * read for a reason nobody knows stay as they are ("stays" says why). The Keychain is only read.
 */
export function giveUpKey(files: NodeFiles): Promise<{ aside: string } | { stays: string; sound: boolean }> {
  return inTurn(files, async () => {
    const seen = seenOf(files);
    const { item } = seen;
    seen.item = seen.failed = undefined;
    try {
      const key = await existing(files);
      return { stays: key ? "This computer's key is there and works: it stays." : "This computer has no key yet.", sound: key !== null };
    } catch (e) {
      const problem = keyProblem(e);
      if (problem === "key-missing" || problem === "key-damaged") return { aside: await putAside(files.key) };
      // Whoever works with it goes on.
      seen.item = item;
      return { stays: `This computer's key may still be good: it stays. ${(e as Error).message}`, sound: false };
    }
  });
}

/** Why deviceKey gave none, for the app's screen. */
export const keyProblem = (e: unknown): KeyProblem => (e instanceof KeyError ? e.problem : "key-failed");

/** Where the keys are, for the person to see. */
export async function keysIn(files: NodeFiles): Promise<"keychain" | "file"> {
  return placeOf(await readJson<unknown>(files.key, null)) ? "keychain" : "file";
}
