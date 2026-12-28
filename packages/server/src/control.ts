import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { PRIVATE_DIR } from "./private.ts";

/** Reads a key from a file only this user can read, or makes a new one. */
async function ensureKey(file: string): Promise<string> {
  try {
    const existing = (await readFile(file, "utf8")).trim();
    if (/^[a-f0-9]{32,128}$/.test(existing)) {
      await chmod(file, 0o600).catch(() => undefined);
      return existing;
    }
  } catch {
    // Created below.
  }
  const key = randomBytes(24).toString("hex");
  await mkdir(path.dirname(file), { recursive: true, mode: PRIVATE_DIR });
  await writeFile(file, `${key}\n`, { encoding: "utf8", mode: 0o600 });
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

/** Where the key for reports and hooks is. */
export const chatKeyFile = (dataDir: string): string => path.join(path.resolve(dataDir), "chat-key");

/**
 * The key chats report with. It opens the endpoints for reports and hooks and no others, so a chat never
 * needs the control token. Like the app's key it is never sent: both sides show that they have it
 * (chatTalk; the chats' side is in tell.ts).
 *
 * Versions before this one sent what is in "report-key" itself, to whoever had the port: that file goes, and
 * nothing takes it any more. The curl commands that read it then end before they send anything.
 */
export async function ensureChatKey(dataDir: string): Promise<string> {
  const key = await ensureKey(chatKeyFile(dataDir));
  await rm(path.join(dataDir, "report-key"), { force: true }).catch(() => undefined);
  return key;
}

/**
 * What a chat shows that it is this chat, for what it does in the app (chat-actions.ts): the chats' key is the same for
 * all of them. It is made from the app's key, given to the program the tracker starts and to nobody else, and it is not
 * sent either: a message carries a proof made with it (`chatSigns`), for that message on that connection.
 */
export const chatToken = (appKey: string, project: string, chat: string): string => made(appKey, "aitrack chat", project, chat);
/** "sent": the proof of the chats' key that the message carries. */
export const chatSigns = (token: string, sent: string): string => made(token, "aitrack chat acts", sent);

const sha = (data: Buffer | string): string => createHash("sha256").update(data).digest("hex");
const madeForChats = (key: string, what: string, ...from: string[]): string => made(key, `aitrack chats: ${what}`, ...from);

/** One end of a connection, as the tracker sees it. */
interface Connection {
  remoteAddress?: string;
  remotePort?: number;
}

/** One connection's talk: whose it is and what each side asked. It is good for one message. */
interface Talk {
  address: string;
  from: string;
  mine: string;
  theirs: string;
}

/**
 * The tracker's side of a report or hook. On one connection: the chat asks for a proof for a value of its
 * own and is given one with a value of the tracker's; its message carries a proof made from both, the
 * address and the text; and the answer one made from the message's. So nothing is sent before the other
 * side is known, nothing can be sent again, and an answer belongs to one message.
 *
 * All of them are for the connection itself, by the address and port it was opened from: a program in
 * between that passes everything on has a connection of its own to the tracker, from another one.
 */
export function chatTalk(key: string) {
  const talks = new WeakMap<Connection, Talk>();
  return {
    /** Shows that this tracker has the key, for the address it listens at: passed on from another port the answer is wrong. */
    hello(connection: Connection, nonce: string, address: string): { nonce: string; proof: string } {
      const mine = randomBytes(32).toString("hex");
      const from = `${connection.remoteAddress}:${connection.remotePort}`;
      talks.set(connection, { address, from, mine, theirs: nonce });
      return { nonce: mine, proof: madeForChats(key, "tracker", address, from, nonce, mine) };
    },
    /** Whether this message comes from who asked on this connection and has the key; then the proof for an answer to it. */
    take(connection: Connection, given: string, method: string, at: string, body: Buffer): ((status: number, text: string) => string) | null {
      const talk = talks.get(connection);
      talks.delete(connection);
      if (!talk) return null;
      const sent = madeForChats(key, "message", talk.address, talk.from, talk.theirs, talk.mine, method, at, sha(body));
      return tokenMatches(sent, given) ? (status, text) => madeForChats(key, "answer", sent, String(status), sha(text)) : null;
    },
  };
}

export function tokenMatches(expected: string, given: string | undefined): boolean {
  if (!given) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}
