// Writes the Public Suffix List into the phone app: under which names everybody can have a site of their own (docs/cloud/vault.md, "Which
// addresses are one site"). The app never fetches it. Run it before a release:
//   node scripts/suffixes.mjs            fetches the list from publicsuffix.org, at most once a day please
//   node scripts/suffixes.mjs <file>     takes a list that was fetched already
import { readFileSync, writeFileSync } from "node:fs";
import { domainToASCII, fileURLToPath } from "node:url";

const SOURCE = "https://publicsuffix.org/list/public_suffix_list.dat";
const OUT = fileURLToPath(new URL("../mobile/shared/src/commonMain/kotlin/com/aitrackingsystem/shared/SuffixList.kt", import.meta.url));
/** A class file holds at most 65,535 bytes in one text. */
const PIECE = 60_000;

function stop(why) {
  console.error(`Nothing was written: ${why}`);
  process.exit(1);
}

async function fetched() {
  const answer = await fetch(SOURCE, { signal: AbortSignal.timeout(60_000) });
  return answer.ok ? answer.text() : stop(`${SOURCE} answered ${answer.status}`);
}
const text = process.argv[2] ? readFileSync(process.argv[2], "utf8") : await fetched();

const version = /^\/\/ VERSION: (\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d_UTC)$/m.exec(text)?.[1] ?? stop("the list has no version");
const commit = /^\/\/ COMMIT: ([0-9a-f]{40})$/m.exec(text)?.[1] ?? stop("the list has no commit");
for (const part of ["ICANN", "PRIVATE"]) for (const end of ["BEGIN", "END"]) if (!text.includes(`// ===${end} ${part} DOMAINS===`)) stop(`${end} ${part} is missing`);

/** As a browser says it: a name in other letters is "xn--…". */
function rule(line) {
  const [, mark, name] = /^(!|\*\.)?(.+)$/.exec(line);
  const plain = domainToASCII(name);
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(plain)) stop(`not a rule: ${line}`);
  return (mark ?? "") + plain;
}
const rules = [...new Set(text.split("\n").map((l) => l.trim().split(/\s/)[0]).filter((l) => l && !l.startsWith("//")).map(rule))];
if (rules.length < 9_000) stop(`only ${rules.length} rules`);
for (const r of ["com", "com.tr", "co.uk", "github.io", "*.ck", "!www.ck"]) if (!rules.includes(r)) stop(`${r} is missing`);

let before = "";
try {
  before = /VERSION: (\S+)/.exec(readFileSync(OUT, "utf8"))?.[1] ?? "";
} catch {}
if (before > version) stop(`the app has a newer one (${before})`);

const pieces = [[]];
let size = 0;
let line = "";
function end() {
  if (size + line.length > PIECE) {
    pieces.push([]);
    size = 0;
  }
  pieces.at(-1).push(line);
  size += line.length;
  line = "";
}
for (const r of rules) {
  if (line.length + r.length > 150) end();
  line += `${r} `;
}
end();

writeFileSync(
  OUT,
  `// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Public Suffix List, both of its parts, without its comments and with names in other letters as "xn--…". It is the work of its
// contributors (${SOURCE}); unlike the rest of this project, this one file is under the MPL 2.0.
// VERSION: ${version}
// COMMIT: ${commit}
// Written by scripts/suffixes.mjs. Not to be changed by hand.

package com.aitrackingsystem.shared

${pieces.map((p, i) => `private const val PART_${i + 1} =\n${p.map((l) => `    "${l}"`).join(" +\n")}\n`).join("\n")}
/** ${rules.length} rules. "*.ck": every name right below ck is one; "!www.ck": but this one is not. */
internal fun suffixRules(): Set<String> = listOf(${pieces.map((_, i) => `PART_${i + 1}`).join(", ")}).flatMapTo(HashSet(${rules.length * 2})) { it.trimEnd().split(' ') }
`,
);
console.log(`${rules.length} rules of ${version}${before && before !== version ? `, before: ${before}` : ""}`);
