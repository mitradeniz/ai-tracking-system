/** What a file says, as it may go into the information: one line of plain text, without anything secret. */

import { PROJECT_INFO_LIMITS as L } from "@aitrack/core";
import { HIDDEN, words } from "../cloud/words.ts";

/**
 * One line, cut to a length; undefined when nothing is left. An expression of a workflow may name a secret, and a
 * command may set a variable: what is in them is taken out before what looks like a key is.
 */
export function line(value: unknown, max: number = L.name): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value
    .slice(0, 4000)
    .split("${{")
    .map((part, i) => (i ? `…${part.includes("}}") ? part.slice(part.indexOf("}}") + 2) : ""}` : part))
    .join("")
    // "A=b", also behind a flag: "-e A=b", "--build-arg=A=b", "-DA=b". Not "--mode=b".
    .replace(/(^|[\s;&|("'`=,]|\s-[De](?=[A-Z_]))([A-Za-z_]\w{0,80})=("[^"]{0,2000}"|'[^']{0,2000}'|[^\s;&|"']{1,2000})/g, `$1$2=${HIDDEN}`)
    // "curl -u name:password", and what follows a flag for a sign-in.
    .replace(/((?:^|\s)(?:-u|--user|--(?:[a-z]{1,20}-){0,3}auth))(?:\s|=)\S+/gi, `$1 ${HIDDEN}`)
    .replace(/\s+/g, " ");
  return words(text, max).text || undefined;
}

/** A version as a file names it. An address or a path in its place (which may hold a sign-in) is none. */
export function version(value: unknown): string | undefined {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  return /^(?=.*[\d*])[\w.^~<>=*|,! +-]{1,40}$/.test(text) ? line(text) : undefined;
}

/** A name as package managers have it. */
export function packageName(value: string): string | undefined {
  return /^[@\w][\w./:-]{0,140}$/.test(value) ? line(value) : undefined;
}

/** Begins what is no sentence about the project and goes on to the next empty line: a quote, a list, a table, a picture, HTML. */
const ASIDE = /^(?:<|!\[|\[!\[|\||>|[-*+] |\d+[.)] |-{3,}$|\*{3,}$|\[[^\]]{1,80}\]:)/;

/**
 * What a README says first, right under its title. Nothing when that is only pictures, a list or what leads to one: the
 * first words of a chapter further down ("Install …") do not say what the project is.
 */
export function firstParagraph(markdown: string): string | undefined {
  const lines = markdown.slice(0, 8000).split(/\r?\n/).map((l) => l.trim());
  let taken: string[] = [];
  let headings = 0;
  let aside = false;
  let until: string | undefined;
  for (const [i, l] of lines.entries()) {
    if (until) {
      if (l.includes(until)) until = undefined;
      continue;
    }
    const fence = /^(?:```|~~~)/.exec(l)?.[0];
    const under = l !== "" && /^(?:=+|-{2,})$/.test(lines[i + 1] ?? "");
    if (l && !fence && !l.startsWith("<!--") && !l.startsWith("#") && !under && !aside && !/^=+$/.test(l) && !ASIDE.test(l)) {
      taken.push(l);
      continue;
    }
    if (taken.length && !taken.at(-1)!.endsWith(":")) break;
    taken = [];
    const comment = l.startsWith("<!--");
    aside = l !== "" && !fence && !comment && (aside || ASIDE.test(l));
    if (fence) until = fence;
    else if (comment && !l.includes("-->")) until = "-->";
    else if ((under || l.startsWith("#")) && (headings += 1) > 1) break;
  }
  if (taken.at(-1)?.endsWith(":")) return undefined;
  const text = taken
    .join(" ")
    .slice(0, 1500)
    .replace(/!\[[^\]]{0,200}\]\([^)]{0,500}\)/g, "")
    .replace(/\[([^\]]{0,200})\]\([^)]{0,500}\)/g, "$1")
    .replace(/<[^<>]{0,300}>/g, "")
    .replace(/[*`]/g, "");
  return line(text, L.about);
}
