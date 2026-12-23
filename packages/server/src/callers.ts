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
export type CallerCheck = (clientPort: number, serverPort: number) => Promise<boolean>;

const LSOF = "/usr/sbin/lsof";
const LOOPBACK = "0100007F";

/** The ports from which this user's programs are connected to the server's port (macOS). */
function fromLsof(serverPort: number, uid: number): Promise<Set<number>> {
  return new Promise((resolve) => {
    // -a: the user and the address. lsof ends with 1 when it finds nothing. It takes 0.1 seconds, and up
    // to a second or two on a computer that is very busy.
    execFile(LSOF, ["-nP", "-a", "-u", String(uid), `-iTCP@127.0.0.1:${serverPort}`, "-Fn"], { timeout: 10_000, maxBuffer: 4 * 1024 * 1024 }, (_e, out) => resolve(lsofClients(String(out ?? ""), serverPort)));
  });
}

/** Reads `lsof -Fn`: only the client's end of a connection counts, not the server's own. */
export function lsofClients(out: string, serverPort: number): Set<number> {
  const ports = new Set<number>();
  for (const line of out.split("\n")) {
    const m = /^n127\.0\.0\.1:(\d+)->127\.0\.0\.1:(\d+)$/.exec(line.trim());
    if (m && Number(m[2]) === serverPort) ports.add(Number(m[1]));
  }
  return ports;
}

/** Reads /proc/net/tcp (Linux), which names the user of each socket. */
export function procClients(text: string, serverPort: number, uid: number): Set<number> {
  const ports = new Set<number>();
  for (const line of text.split("\n").slice(1)) {
    const [, local = "", remote = "", , , , , user] = line.trim().split(/\s+/);
    const [from, port = ""] = local.split(":");
    const [to, toPort = ""] = remote.split(":");
    if (from === LOOPBACK && to === LOOPBACK && parseInt(toPort, 16) === serverPort && Number(user) === uid) ports.add(parseInt(port, 16));
  }
  return ports;
}

async function clients(serverPort: number): Promise<Set<number>> {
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
export function ownCallers(look: (serverPort: number) => Promise<Set<number>> = clients): CallerCheck {
  let going: Promise<unknown> = Promise.resolve();
  let next: Promise<Set<number>> | null = null;
  return async (clientPort, serverPort) => {
    if (!next) {
      const mine = going.then(() => {
        next = null;
        return look(serverPort);
      });
      next = mine;
      going = mine.catch(() => undefined);
    }
    return (await next.catch(() => new Set<number>())).has(clientPort);
  };
}
