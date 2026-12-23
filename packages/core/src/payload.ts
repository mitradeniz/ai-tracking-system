/**
 * The JSON of a signed payload, taken only when it can be read in one way. Everybody who checks a signature
 * reads the payload for themselves, in TypeScript, Go and Kotlin, and their JSON readers differ in what
 * they let pass: a name that stands there twice, "KID" for "kid", 1e3, half of a character, text after the
 * end. The hub would then take one thing for signed and a computer another. So all three refuse what
 * leaves a choice, by the same rules (docs/cloud/protocol.md, "One reading"), tried on the same examples
 * (protocol/vectors/envelope.json). Not exported from core.
 */

import { fromBase64url } from "./webcrypto.ts";

const MAX_DEPTH = 32;
/** Small letters only: a reader that does not look at the case finds the same name. */
const NAME = /^[a-z]{1,32}$/;
const WHOLE = /^(?:0|[1-9][0-9]{0,15})$/;
const TOKEN = /"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/g;

export const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** The object in a payload (base64url of UTF-8 JSON); null when it is none, or could be read in another way too. */
export function readPayload(encoded: string): Record<string, unknown> | null {
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(fromBase64url(encoded));
    const value = JSON.parse(text) as unknown;
    return isObject(value) && oneReading(text) ? value : null;
  } catch {
    return null;
  }
}

/** Whether this text, which is JSON, has nothing in it that others read differently. */
function oneReading(text: string): boolean {
  /** The names so far of each object that is open; null for a list. */
  const open: Array<Set<string> | null> = [];
  let before = "";
  for (const [token] of text.matchAll(TOKEN)) {
    if (token === "{" || token === "[") {
      if (open.push(token === "{" ? new Set() : null) > MAX_DEPTH) return false;
    } else if (token === "}" || token === "]") open.pop();
    else if (token.startsWith('"')) {
      const s = JSON.parse(token) as string;
      // Half of a character that takes two: Go puts another one in its place.
      if (/\p{Cs}/u.test(s)) return false;
      const names = open.at(-1);
      if (names && before !== ":") {
        if (!NAME.test(s) || names.has(s)) return false;
        names.add(s);
      }
    } else if (/^[-0-9]/.test(token) && !(WHOLE.test(token) && Number.isSafeInteger(Number(token)))) return false;
    before = token;
  }
  return true;
}
