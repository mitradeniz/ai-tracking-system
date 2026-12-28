/**
 * Somebody's words on their way to a phone: cut to a length, without what never goes into a document
 * (docs/cloud/protocol.md): where files are on this computer, values of environment variables, keys.
 *
 * They are found by how they look, so this is a second line and not a promise: what holds is that the
 * document is closed for the devices the person approved. "whole" says whether the words are all there
 * and as they were written: only then may somebody say yes to them.
 */

import { withoutReports } from "@aitrack/core";

export interface Words {
  text: string;
  /** Nothing was cut, hidden or taken out. */
  whole: boolean;
}

/** Stands where something was taken out. */
export const HIDDEN = "•••";

/** The last part of a path; a home folder itself is "~" (its last part is the person's name). */
function lastPart(path: string): string {
  const p = path.replace(/^file:\/\//, "").replace(/\\ /g, " ").replace(/[\\/]+$/, "");
  if (/^(?:~|\$HOME|\$\{HOME\}|\/(?:Users|home)\/[^/]+|\/root|[A-Za-z]:\\Users\\[^\\]+)$/i.test(p)) return "~";
  return p.split(/[\\/]/).pop() || "~";
}

/** Folders that say where somebody's files are; the others may also be an address of a web page ("/home/…"). */
const ROOT = String.raw`(?:~|\$HOME|\$\{HOME\}|\/(?:Users|Volumes|private)|(?<![\w./-])\/(?:home|tmp|var|opt|etc|usr|mnt|root|srv|nix|workspace|Applications|Library|System)|(?<=\s-[A-Za-z])\/(?:home|tmp|var|opt|mnt|srv)|(?<![A-Za-z])[A-Za-z]:(?=\\))`;
const PART = String.raw`(?:\\ |[^\s"'\x60<>|;,()[\]{}*?!:\\/])`;
const PATH = new RegExp(String.raw`(?:file:\/\/)?${ROOT}(?:[\\/]${PART}+)+[\\/]?|(?:file:\/\/)?(?<![\w~])~\/(?=\s|$)`, "g");
/** The same in quotes, where a name may have spaces. */
const QUOTED = new RegExp(String.raw`(["'\x60])((?:file:\/\/)?${ROOT}[\\/](?:(?! [-~/&|])[^"'\x60\n;|&])*)\1`, "g");

/** A long run of letters and digits that nobody typed: a key without a known beginning. */
function looksRandom(s: string): boolean {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return false;
  if (/^[0-9a-f]{32,}$/i.test(s)) return true;
  const digits = (s.match(/\d/g) ?? []).length;
  if (/^[a-z0-9]+$/.test(s) || /^[A-Z0-9]+$/.test(s)) return digits >= 6;
  return digits >= 3 && (s.match(/[A-Z]/g) ?? []).length >= 3 && (s.match(/[a-z]/g) ?? []).length >= 3;
}

const VALUE = String.raw`("[^"\n]*"?|'[^'\n]*'?|[^\s"'\x60,;)&]+)`;
const SECRET = String.raw`(?:[\w-]{0,40}(?:password|passwd|passphrase|secret|token|api[-_ ]?key|access[-_ ]?key|private[-_ ]?key|credential)|parola(?:sı|nız|n)?|şifre(?:si|niz|n)?)`;

const RULES: Array<[RegExp, string | ((...m: string[]) => string)]> = [
  // The chat's report: it has prompts in it (a problem's "fix", what an option tells the chat). What is left of one that
  // withoutReports() did not know as one.
  [/```aitrack-report[\s\S]*?(?:```|$)/g, ""],
  // Colors of a terminal, and characters that nobody sees or that turn a line around.
  [/\u001b\[[0-9;?]*[A-Za-z]/g, ""],
  [/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028-\u202e\u2800\ufff9-\ufffb]/g, ""],
  // Everything that a font leaves out, but the sign that makes a symbol an emoji (⚠️, 1️⃣).
  [/(?!(?<=\p{Extended_Pictographic})\ufe0f|(?<=[0-9#*])\ufe0f\u20e3)\p{Default_Ignorable_Code_Point}/gu, ""],
  // Emptiness that pushes what follows out of sight.
  [/\n(?:[^\S\n]*\n){3,}/g, "\n\n"],
  [/[^\S\n]{40,}/g, " "],
  [/-----BEGIN [A-Z ]+-----[\s\S]*?(?:-----END [A-Z ]+-----|$)/g, HIDDEN],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?/g, HIDDEN],
  [/\b(?:sk|pk|rk)[-_][\w-]{16,}|\b(?:gh[a-z]_|github_pat_|glpat-|npm_|xox[a-z]-|hf_|dop_v1_)[\w-]{10,}|\b(?:AKIA|ASIA)[0-9A-Z]{12,}|\bAIza[\w-]{20,}/g, HIDDEN],
  // Who signs in, in an address.
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@"'`]+@/gi, `$1${HIDDEN}@`],
  [/\b(Bearer|Basic)\s+(?=\S*\d)[\w.~+/=-]{8,}/gi, `$1 ${HIDDEN}`],
  // Environment variables: the name may be said, the value not.
  [new RegExp(String.raw`(?<![A-Za-z0-9_])([A-Z][A-Z0-9_]{2,})=${VALUE}`, "g"), `$1=${HIDDEN}`],
  [new RegExp(String.raw`(?<![\p{L}\p{N}])(${SECRET})(["']?\s*[:=]\s*)${VALUE}`, "giu"), `$1$2${HIDDEN}`],
  [new RegExp(String.raw`((?<![\w-])--(?:[\w-]{0,40}(?:password|token|secret|key)))\s+${VALUE}`, "gi"), `$1 ${HIDDEN}`],
  [/(?<!\/commit\/|\/tree\/|\/blob\/)(?<![A-Za-z0-9+_=-])[A-Za-z0-9+_=-]{32,}/g, (m) => (looksRandom(m) ? HIDDEN : m)],
  [QUOTED, (_m, q, p) => `${q}${lastPart(p!)}${q}`],
  [PATH, (m) => lastPart(m)],
];

/** Cut to a length, not in the middle of a character. */
function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…`;
}

/** What was looked at before, by length and text: a board has the same words in it each time but for a few. */
const known = new Map<number, Map<string, Words>>();
/** So many texts of one length are kept: more than the boards of several big projects have in them. */
const KEPT = 10_000;

/** The words as they may go into a document, at most "max" characters of them. */
export function words(value: string | null | undefined, max: number): Words {
  if (!value) return { text: "", whole: true };
  let seen = known.get(max);
  if (!seen) known.set(max, (seen = new Map()));
  let out = seen.get(value);
  if (!out) {
    out = clean(value, max);
    if (seen.size >= KEPT) seen.clear();
    seen.set(value, out);
  }
  return { ...out };
}

function clean(value: string, max: number): Words {
  const raw = value.replace(/\r\n?/g, "\n").trim();
  // Before anything is cut: where a report ends shows only in the whole of it.
  let text = withoutReports(raw);
  // Only the beginning is looked at, and up to the end of a word: half a key would not be known as one.
  if (text.length > max * 4 + 400) {
    const start = text.slice(0, max * 4 + 400);
    text = start.slice(0, Math.max(start.search(/\s\S*$/), 0)) || HIDDEN;
  }
  // First without what may not go in, then cut: the other way round a cut could leave a part of it.
  for (const [what, by] of RULES) text = typeof by === "string" ? text.replace(what, by) : text.replace(what, by as (m: string) => string);
  text = clip(text.trim(), max);
  return { text, whole: text === raw };
}
