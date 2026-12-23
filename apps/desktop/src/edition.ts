import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/**
 * Which app this is: the one people use, or the test version that `npm run desktop:test` opens
 * beside it (docs/test-version.md). The test version shares nothing with the installed app: it has
 * its own data folder, port, Electron data (and with it its own single-instance lock) and name.
 */

/**
 * An argument, not a variable: the chats an app starts get its variables, and a chat of the test
 * version must be able to start the normal app from source.
 */
export const TEST_FLAG = "--aitrack-test";

export const APP_NAME = "AI Tracking System";

/** The installed app's port: chats and hooks on this computer report to it. */
const APP_PORT = 4317;
const TEST_PORT = 4417;
/** How many ports the server tries, from the preferred one up (startServer). */
const PORT_TRIES = 10;

export interface Edition {
  test: boolean;
  name: string;
  dataDir: string;
  port: number;
  /** Electron's own data; undefined leaves it where Electron keeps it. */
  userData?: string;
  /** Whether the computer's cloud keys go to the Mac's Keychain (true: the person's own one; else the one in this file). */
  keychain: boolean | string;
}

/** Why the test version does not open: shown in the terminal it was started from. */
export class EditionError extends Error {}

type Env = Record<string, string | undefined>;

export function editionOf(argv: string[], env: Env, home = homedir(), platform: string = process.platform): Edition {
  const appData = path.join(home, ".aitrack");
  if (!argv.includes(TEST_FLAG)) {
    return { test: false, name: APP_NAME, dataDir: env.AITRACK_DATA_DIR ?? appData, port: Number(env.AITRACK_PORT ?? APP_PORT), keychain: platform === "darwin" };
  }
  const dataDir = path.resolve(env.AITRACK_DATA_DIR || path.join(home, ".aitrack-test"));
  if (isInside(dataDir, appData)) {
    throw new EditionError(`The test version does not open the installed app's data (${dataDir}). Leave AITRACK_DATA_DIR out, or give another folder.`);
  }
  // Nothing of a try-out in the person's own Keychain: a file, or the Keychain that is named for it.
  const keychain = (platform === "darwin" && env.AITRACK_KEYCHAIN) || false;
  return { test: true, name: `${APP_NAME} TEST`, dataDir, port: testPort(env.AITRACK_PORT), userData: path.join(dataDir, "electron"), keychain };
}

/**
 * Never a port from which the search for a free one could reach the installed app's: while that app
 * is closed, its chats' reports and hooks would arrive at the test version.
 */
function testPort(given: string | undefined): number {
  if (!given) return TEST_PORT;
  const port = Number(given);
  if (!Number.isInteger(port) || port < 1024 || port + PORT_TRIES - 1 > 65535) {
    throw new EditionError(`AITRACK_PORT is not a port the test version can use: ${given}`);
  }
  if (port <= APP_PORT && port + PORT_TRIES > APP_PORT) {
    throw new EditionError(`AITRACK_PORT=${given} is too close to the installed app's port (${APP_PORT}). Take another, for example ${TEST_PORT}.`);
  }
  return port;
}

/** Whether a folder is another one or lies in it, also through a link or in other letter case. */
function isInside(dir: string, parent: string): boolean {
  const target = identity(parent);
  for (let cur = dir; ; cur = path.dirname(cur)) {
    if (cur === parent || (target !== null && identity(cur) === target)) return true;
    if (path.dirname(cur) === cur) return false;
  }
}

function identity(dir: string): string | null {
  try {
    const s = statSync(dir);
    return `${s.dev}:${s.ino}`;
  } catch {
    return null;
  }
}

/** What Claude Code sets for the programs a session starts: who the session is and how to reach it. */
const CLAUDE_SESSION = /^CLAUDE(CODE$|_PID$|_EFFORT$|_CODE_(SESSION|CHILD|MESSAGING|STARTER|ENTRYPOINT|EXECPATH))/;

/**
 * The test version is often started by a chat of the installed app, whose variables name that app's
 * address, project and task. Everything the test version starts would inherit them and report there,
 * so they go. The data folder stays named, for programs that look it up themselves.
 */
export function separateEnv(env: Env, edition: Edition): void {
  for (const name of Object.keys(env)) {
    if ((name.startsWith("AITRACK_") && name !== "AITRACK_NO_LOGIN_SHELL") || CLAUDE_SESSION.test(name)) delete env[name];
  }
  env.AITRACK_DATA_DIR = edition.dataDir;
}

/**
 * Whether a tracker runs at this address and answers to this app's key. One that belongs to another
 * data folder (or to another user of the computer) does not: the app then starts its own beside it.
 */
export async function takesKey(url: string, key: () => Promise<string>): Promise<boolean> {
  try {
    const health = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(800) });
    if (!health.ok || ((await health.json()) as { name?: string }).name !== "ai-tracking-system") return false;
    return (await fetch(`${url}/api/control`, { headers: { "x-aitrack-token": await key() }, signal: AbortSignal.timeout(3000) })).ok;
  } catch {
    return false;
  }
}

/**
 * The project the test version opens the first time: a copy of the example in its data folder, so
 * the one in the repository stays as it is. Null once it has a project list, also an empty one.
 */
export function firstProject(dataDir: string, example: string): string | null {
  if (existsSync(path.join(dataDir, "registry.json")) || !existsSync(example)) return null;
  const copy = path.join(dataDir, "example", path.basename(example));
  if (!existsSync(copy)) {
    mkdirSync(path.dirname(copy), { recursive: true, mode: 0o700 });
    copyFileSync(example, copy);
  }
  return copy;
}
