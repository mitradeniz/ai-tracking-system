import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";

/**
 * Who is at the other end of a connection to the tracker: a program of this user, or somebody else's?
 *
 * Hooks a person pasted into their settings, and the report commands chats were given, had no key before
 * there was one. They go on working: a report or a hook without a key is taken when the system says that
 * its connection was opened by a program of the user the tracker runs as. (Such a program could read the
 * key as well.) When the system does not say it, the answer is no.
 */
export type CallerCheck = (connection: Connection) => Promise<boolean>;

/** The ends of a connection as the server's socket names them: "remote" is the caller. */
export type Connection = Partial<Record<"remoteAddress" | "localAddress", string> & Record<"remotePort" | "localPort", number>>;

/**
 * Both ends, the caller's first. A port alone names no connection: another caller can have the same one at
 * another address of this computer.
 */
const pair = (from: string, fromPort: number, to: string, toPort: number) => `${from}:${fromPort}->${to}:${toPort}`;

const LSOF = "/usr/sbin/lsof";
/** Where the tracker listens, and so where its callers are. */
const LOOPBACK = "127.0.0.1";
const LOOPBACK_HEX = "0100007F";

/** The connections of this user's programs to the server's port (macOS). */
function fromLsof(serverPort: number, uid: number): Promise<Set<string>> {
  return new Promise((resolve) => {
    // -a: the user and the address. lsof ends with 1 when it finds nothing. It takes 0.1 seconds, and up
    // to a second or two on a computer that is very busy.
    execFile(LSOF, ["-nP", "-a", "-u", String(uid), `-iTCP@${LOOPBACK}:${serverPort}`, "-Fn"], { timeout: 10_000, maxBuffer: 4 * 1024 * 1024 }, (_e, out) => resolve(lsofClients(String(out ?? ""), serverPort)));
  });
}

/** Reads `lsof -Fn`: only the client's end of a connection counts, not the server's own. */
export function lsofClients(out: string, serverPort: number): Set<string> {
  const found = new Set<string>();
  for (const line of out.split("\n")) {
    const m = /^n127\.0\.0\.1:(\d+)->127\.0\.0\.1:(\d+)$/.exec(line.trim());
    if (m && Number(m[2]) === serverPort) found.add(pair(LOOPBACK, Number(m[1]), LOOPBACK, serverPort));
  }
  return found;
}

/** Reads /proc/net/tcp (Linux), which names the user of each socket. */
export function procClients(text: string, serverPort: number, uid: number): Set<string> {
  const found = new Set<string>();
  for (const line of text.split("\n").slice(1)) {
    const [, local = "", remote = "", , , , , user] = line.trim().split(/\s+/);
    const [from, port = ""] = local.split(":");
    const [to, toPort = ""] = remote.split(":");
    if (from === LOOPBACK_HEX && to === LOOPBACK_HEX && parseInt(toPort, 16) === serverPort && Number(user) === uid) found.add(pair(LOOPBACK, parseInt(port, 16), LOOPBACK, serverPort));
  }
  return found;
}

async function clients(serverPort: number): Promise<Set<string>> {
  const uid = process.getuid?.();
  if (uid === undefined) return new Set();
  if (process.platform === "darwin") return fromLsof(serverPort, uid);
  if (process.platform === "linux") return procClients(await readFile("/proc/net/tcp", "utf8").catch(() => ""), serverPort, uid);
  return new Set();
}

/**
 * One look at the system at a time, however many ask: those who ask while one goes on share the next
 * (the one going on may have begun before they connected).
 */
export function ownCallers(look: (serverPort: number) => Promise<Set<string>> = clients): CallerCheck {
  let going: Promise<unknown> = Promise.resolve();
  let next: Promise<Set<string>> | null = null;
  return async ({ remoteAddress, remotePort, localAddress, localPort }) => {
    if (!remoteAddress || !remotePort || !localAddress || !localPort) return false;
    if (!next) {
      const mine = going.then(() => {
        next = null;
        return look(localPort);
      });
      next = mine;
      going = mine.catch(() => undefined);
    }
    return (await next.catch(() => new Set<string>())).has(pair(remoteAddress, remotePort, localAddress, localPort));
  };
}
