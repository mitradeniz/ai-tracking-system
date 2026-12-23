/**
 * The Mac's Keychain, through the system's own `security`: nothing to install, and it works for the
 * app and for `aitrack cloud …` alike. Electron's safeStorage does not: only the app could read what it
 * keeps, and only the very build that wrote it. The app is signed on the person's own Mac, without a
 * certificate, so each update is another program to the Keychain and would have to ask for the password.
 * What this protects from and what not: docs/cloud/security.md.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

/** Where small secrets are kept by name. */
export interface SecretStore {
  /** Null when there is none by this name; an error when it cannot be told (locked, refused). */
  read(account: string): Promise<string | null>;
  /** One that is there already stays as it is, unless it is to be replaced: read it back to know. */
  write(account: string, secret: string, replace?: boolean): Promise<void>;
}

/**
 * Why this computer's own key cannot be read, in a word the app's screen has sentences for: the Keychain
 * is locked, the key is not there, it is damaged, or anything else. Only this computer says these; what
 * the hub answers never becomes one (node.ts, hubProblem).
 */
export type KeyProblem = "key-locked" | "key-missing" | "key-damaged" | "key-failed";

export class KeyError extends Error {
  constructor(
    message: string,
    readonly problem: KeyProblem = "key-failed",
  ) {
    super(message);
  }
}

export class KeychainError extends KeyError {}

/** The item's name in Keychain Access. */
export const SERVICE = "AI Tracking System";
const SECURITY = "/usr/bin/security";
const NOT_FOUND = 44;
const EXISTS = 45;
/**
 * What it ends with when nobody unlocked the Keychain: the last byte of errSecInteractionRequired,
 * errSecInteractionNotAllowed (nobody can be asked, as over SSH), errSecAuthFailed (a wrong password) and
 * errSecUserCanceled. Not told from its text, which is in the person's language.
 */
const LOCKED = [29, 36, 51, 128];
/** macOS may ask the person to unlock the Keychain. Nothing goes on for ever because nobody answers. */
const WAIT_MS = 60_000;
/**
 * `security` cuts a line it reads at 4096 bytes and does what is left of it, without the Keychain that is
 * named at its end: a longer one is not sent.
 */
const MAX_LINE = 4000;
const ACCOUNT = /^[\w-]{1,64}$/;

function run(args: string[], input?: string): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve, reject) => {
    // By its full path, so nothing else on the PATH is given the secret.
    const p = spawn(SECURITY, args, { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      p.kill("SIGKILL");
      reject(new KeychainError("The Keychain did not answer: it may be locked and wait for its password.", "key-locked"));
    }, WAIT_MS);
    // First: when it cannot be started because no file is left, there is nothing to read from or write to.
    p.on("error", (e) => {
      clearTimeout(timer);
      reject(new KeychainError(`The Keychain cannot be used: ${e.message}`));
    });
    p.stdout?.on("data", (d: Buffer) => (out += d.toString("utf8")));
    p.stderr?.on("data", (d: Buffer) => (err += d.toString("utf8")));
    p.stdin?.on("error", () => undefined);
    p.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0 || code === NOT_FOUND || code === EXISTS) resolve({ code, out });
      else reject(new KeychainError(`The Keychain refused (${code}): ${err.replace(/\s+/g, " ").trim().slice(0, 200) || "no reason given"}`, LOCKED.includes(code ?? -1) ? "key-locked" : undefined));
    });
    p.stdin?.end(input ?? "");
  });
}

/** The Keychain new items go to. Looked up first: without one, macOS would ask the person where to put the item. */
async function defaultKeychain(): Promise<string> {
  const file = /"(.+)"/.exec((await run(["default-keychain", "-d", "user"])).out)?.[1];
  if (!file) throw new KeychainError("This user has no default Keychain.");
  return file;
}

/** The person's Keychains (new items go to the default one), or the one in this file. */
export function openKeychain(file?: string): SecretStore {
  const usable = (account: string) => {
    if (process.platform !== "darwin") throw new KeychainError("There is no Keychain on this computer: it is a Mac's.", "key-missing");
    if (!ACCOUNT.test(account)) throw new KeychainError("That is no name of an item.");
    if (file !== undefined && !existsSync(file)) throw new KeychainError(`There is no Keychain at ${file}.`, "key-missing");
  };
  return {
    async read(account) {
      usable(account);
      const { code, out } = await run(["find-generic-password", "-s", SERVICE, "-a", account, "-w", ...(file ? [file] : [])]);
      return code === NOT_FOUND ? null : out.replace(/\n$/, "");
    },
    async write(account, secret, replace = false) {
      usable(account);
      const to = file ?? (await defaultKeychain());
      if (/["\\\p{Cc}]/u.test(to) || !existsSync(to)) throw new KeychainError(`The Keychain at ${to} cannot be used.`);
      // On its input, not as an argument: every program of this computer can list the arguments of another.
      const line = `add-generic-password ${replace ? "-U " : ""}-s "${SERVICE}" -a ${account} -j "This computer's keys for the cloud hub" -X ${Buffer.from(secret, "utf8").toString("hex")} "${to}"\n`;
      if (Buffer.byteLength(line) > MAX_LINE) throw new KeychainError("That is too long for the Keychain.");
      await run(["-i"], line);
    },
  };
}
