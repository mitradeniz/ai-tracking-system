// Builds the website into site/dist: plain HTML and CSS and one script, English at /, every other language in a folder of its own. No packages.
//   node site/build.mjs                 to look at it: open site/dist/index.html
//   node site/build.mjs --publish       for the server: links end in / there, and files have their version in the address
//   node site/build.mjs --out <folder>  somewhere else
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pictures } from "./pictures.mjs";
import { languages } from "./texts.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, "..");
const at = process.argv.indexOf("--out");
const out = at > 0 ? path.resolve(process.argv[at + 1]) : path.join(here, "dist");

const SITE = "https://aitrackingsystem.com";
/**
 * The branch whose README and guides the page sends to. The cloud version is described on "cloud" until that branch is
 * in "main": then write "main" here, and nowhere else.
 */
const BRANCH = "cloud";
const REPOSITORY = "https://github.com/mitradeniz/ai-tracking-system";
/** The repository's page, with that branch's README; and one of its files. */
const GITHUB = BRANCH === "main" ? REPOSITORY : `${REPOSITORY}/tree/${BRANCH}`;
const FILES = `${REPOSITORY}/blob/${BRANCH}`;
const publish = process.argv.includes("--publish");
/** A server gives a folder's page by itself; a page opened from the disk has to name the file. */
const index = publish ? "" : "index.html";

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/**
 * The Eye of Ra alone, out of the logo as the person chose it: the paths of docs/images/logo.svg by their place in it,
 * without the sprayed drops and the .ai. The pupil stands apart, as it looks around.
 */
const EYE_PATHS = [0, 1, 2, 4, 5, 6, 8, 9, 10, 15, 16, 17, 19, 20, 21, 23, 24];
const PUPIL_PATHS = [13, 14];
const logo = [...readFileSync(path.join(repo, "docs/images/logo.svg"), "utf8").matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]);
if (logo.length !== 56) stop("docs/images/logo.svg is another drawing now: look up the eye's paths in it anew.");
const paths = (list) => list.map((i) => logo[i]).join(" ");
const eyeSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="125 195 790 720"><path fill="#fff" d="${paths([...EYE_PATHS, ...PUPIL_PATHS])}"/></svg>\n`;

/** What the hub has in hand, as a picture: letters without a meaning, the same at each build. */
const noise = createHash("sha512").update("what the hub sees").digest("base64url").slice(0, 84);

const en = languages.en;
/** The folders, which are the names of the files in texts/. */
const all = Object.entries(languages);
const folder = (key) => (key === "en" ? "" : `${key}/`);
const url = (key) => `${SITE}/${folder(key)}`;
const CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; script-src 'self'; base-uri 'none'; form-action 'none'">`;

/** The words that the script needs, on the part of the page it works in. */
const words = (o) => `data-words="${esc(JSON.stringify(o))}"`;

/** The project's own code, for the standing stones: from the first function on, without comments and spaces. */
const carved = (file) => {
  const code = readFileSync(path.join(repo, file), "utf8").replace(/\/\*[^]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "");
  const from = code.search(/^(export )?(async )?(function|func|class|fun|internal|data class) /m);
  return [path.basename(file), code.slice(Math.max(0, from)).replace(/[^\x21-\x7e]+/g, "").slice(0, 420)];
};
const hall = (files) => `<div class="hall js-only"><canvas aria-hidden="true" data-code="${esc(JSON.stringify(files.map(carved)))}"></canvas></div>`;
const HALLS = [
  ["packages/core/src/seal.ts", "hub/server/server.go", "packages/server/src/manager.ts", "packages/core/src/cloud.ts", "hub/server/store.go"],
  ["packages/server/src/cloud/offers.ts", "packages/core/src/computers.ts", "hub/server/stream.go", "packages/server/src/cloud/trust.ts"],
].map(hall);

/** The board to play with. Without the script it is not shown. */
const play = (t, up) => `<section id="play" class="play js-only" ${words(t.play)}>
  <h2>${esc(t.play.head)}</h2>
  <p class="lead">${esc(t.play.text)}</p>
  <div class="desk">
    <div class="lanes">
${t.play.lanes
  .map(
    (name, i) => `<section class="lane"><h3>${esc(name)} <small></small></h3><ol>
${t.play.tasks
  .filter((k) => k.lane === i)
  .map((k) => `<li><button type="button" class="task" data-id="${k.id}"><span class="id">${k.id}</span><b>${esc(k.title)}</b><span class="now"></span></button></li>`)
  .join("\n")}
</ol></section>`,
  )
  .join("\n")}
    </div>
    <section class="hand" aria-live="polite"><h3>${esc(t.play.hand)}</h3><img src="${up}eye.svg" width="790" height="720" alt=""><p class="asks"></p><div class="answers"></div></section>
  </div>
  <div class="controls">
    <button type="button" class="switch" role="switch" aria-checked="false" data-do="ra">${esc(t.play.ra)}</button>
    <button type="button" class="plain" data-do="again">${esc(t.play.again)}</button>
    <p class="log" role="log"></p>
  </div>
  <p class="note">${esc(t.play.note)}</p>
</section>`;

/** A book's pages: what it is about, a page for each step, and at the end the order of the work. */
const leaves = (b, l) => [
  [b.id, b.caption, `<h3>${esc(b.head)}</h3><p>${esc(b.text)}</p>`],
  ...b.how.map(([title, text], i) => [`${b.id}-${i + 1}`, "", `<h4>${esc(l.how)} · ${i + 1}</h4><h3>${esc(title)}</h3><p>${esc(text)}</p>`]),
  [`rising-${b.order.length}`, "", `<h4>${esc(b.head)}</h4><h3>${esc(l.order)}</h3><ol class="order">${b.order.map((h) => `<li>${esc(h)}</li>`).join("")}</ol>`],
];

/** The shelf. Without the script the books lie open below each other. */
const shelf = ({ books, ...l }, up) => {
  l.books = Object.entries(books).map(([id, [spine, head, caption, text, how, order]]) => ({ id, spine, head, caption, text, how, order }));
  const row = (books, from) => `<div class="shelf">
${books.map((b, i) => `<button type="button" class="book b${from + i + 1}" aria-pressed="false"><span>${esc(b.spine)}</span></button>`).join("\n")}
    </div>`;
  return `<section id="library">
  <h2>${esc(l.head)}</h2>
  <p class="lead">${esc(l.text)}</p>
  <div class="shelves js-only">
    ${row(l.books.slice(0, 6), 0)}
    ${row(l.books.slice(6), 6)}
  </div>
  <div class="table">
${l.books.map((b, i) => `<article class="tome b${i + 1}">
${leaves(b, l).map(([picture, under, text], k, all) => `<div class="spread"><div class="leaf picture"><figure><img src="${up}books/${picture}.svg" width="480" height="344" alt="" loading="lazy">${under ? `<figcaption>${esc(under)}</figcaption>` : ""}</figure>${k ? "" : `<div class="cover js-only" aria-hidden="true"><span>${esc(b.spine)}</span></div>`}</div><div class="leaf words">${text}<i class="folio">${k + 1} / ${all.length}</i></div></div>`).join("\n")}
</article>`).join("\n")}
  </div>
  <p class="turns js-only"><button type="button" class="back" aria-label="${esc(l.back)}"><span>←</span></button><output></output><button type="button" class="next" aria-label="${esc(l.next)}"><span>→</span></button></p>
  <p class="note">${esc(l.note)}</p>
</section>`;
};

function page(key, t) {
  const up = key === "en" ? "" : "../";
  /** The start of another language's page; from the start page itself, to it, a dot. */
  const to = (k) => `${up}${folder(k)}${index}` || "./";
  const pairs = (list, tag) => list.map(([head, text]) => `<li><${tag}>${esc(head)}</${tag}> ${tag === "h3" ? `<p>${esc(text)}</p>` : esc(text)}</li>`).join("\n");
  const screen = (n, alt, lazy = true) => `<img class="screen s${n}" src="${up}phone.png" width="1724" height="905" alt="${esc(alt)}"${lazy ? ' loading="lazy"' : ""}>`;
  const readme = `${FILES}/${key === "tr" ? "README.tr.md" : "README.md"}`;
  return `<!DOCTYPE html>
<html lang="${t.lang}" dir="${t.dir}">
<head>
<meta charset="utf-8">
${CSP}
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(t.title)}</title>
<meta name="description" content="${esc(t.description)}">
<meta name="theme-color" content="#0b0806">
<meta property="og:type" content="website">
<meta property="og:site_name" content="AI Tracking System">
<meta property="og:locale" content="${t.locale}">
<meta property="og:title" content="${esc(t.title)}">
<meta property="og:description" content="${esc(t.description)}">
<meta property="og:image" content="${SITE}/share-${key}.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(t.shareAlt)}">
<meta property="og:url" content="${url(key)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="${url(key)}">
${all.map(([k, o]) => `<link rel="alternate" hreflang="${o.lang}" href="${url(k)}">`).join("\n")}
<link rel="alternate" hreflang="x-default" href="${url("en")}">
<link rel="icon" href="${up}icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="${up}icon-180.png">
<link rel="stylesheet" href="${up}style.css">
<script src="${up}site.js" defer></script>
</head>
<body>
<a class="skip" href="#main">${esc(t.skip)}</a>
<canvas class="wall js-only" aria-hidden="true"></canvas>
<canvas class="gaze js-only" aria-hidden="true"></canvas>
<header class="bar">
  <a class="name" href="#top"><img src="${up}logo.svg" width="1730" height="830" alt="AI Tracking System"></a>
  <nav>
    <a class="wide" href="#what">${esc(t.nav.what)}</a>
    <a class="wide js-only" href="#play">${esc(t.nav.play)}</a>
    <a class="wide" href="#phone">${esc(t.nav.phone)}</a>
    <a class="wide" href="#needs">${esc(t.nav.needs)}</a>
    <a class="wide" href="#questions">${esc(t.nav.questions)}</a>
    <a href="#setup">${esc(t.nav.setup)}</a>
    <a class="source" href="${GITHUB}">GitHub</a>
    <details class="langs"><summary aria-label="${esc(t.languages)}: ${t.name}">${t.name}</summary><ul>
${all.map(([k, o]) => `<li><a href="${to(k)}" lang="${o.lang}" hreflang="${o.lang}" dir="${o.dir}" data-key="${k}"${k === key ? ' aria-current="page"' : ""}>${o.name}</a></li>`).join("\n")}
    </ul></details>
  </nav>
  <span class="perch js-only"></span>
</header>
<main id="main">

<section class="hero" id="top">
  <img class="eye no-js" src="${up}eye.svg" width="790" height="720" alt="">
  <div>
    <h1>${t.hero.head.map((s) => `<span>${esc(s)}</span>`).join(" ")}</h1>
    <p class="lead">${esc(t.hero.text)}</p>
    <p class="do"><a class="button" href="#setup">${esc(t.hero.setup)}</a> <a href="${GITHUB}">${esc(t.hero.source)}</a></p>
  </div>
</section>

<section class="many" id="many">
  <h2>${t.many.head.map((s) => `<span>${esc(s)}</span>`).join(" ")}</h2>
  <p class="lead">${esc(t.many.text)}</p>
  <figure class="watch" aria-label="${esc(t.many.label)}">
${t.many.machines
  .map(
    ([name, chats]) => `<section class="machine"><h3>${esc(name)}</h3><ul>
${chats.map(([tool, task, is]) => `<li><b>${esc(tool)}</b> <span>${esc(task)}</span> <small>${esc(is)}</small></li>`).join("\n")}
</ul></section>`,
  )
  .join("\n")}
    <div class="ra"><img src="${up}eye.svg" width="790" height="720" alt=""><h3>${esc(t.many.ra[0])}</h3><p>${esc(t.many.ra[1])}</p></div>
    <div class="you"><h3>${esc(t.many.you[0])}</h3><p>${esc(t.many.you[1])}</p></div>
  </figure>
  <ul class="grid four">
${pairs(t.many.items, "h3")}
  </ul>
  <p class="note">${esc(t.many.note)}</p>
</section>

${HALLS[0]}

<section class="paper sheet creed" id="manifesto">
  <p class="prompt" dir="ltr">$ cat /etc/manifesto</p>
  <h2 class="hidden">${esc(t.manifesto.head)}</h2>
  <ul>
${t.manifesto.lines.map(([head, text]) => `<li><strong>${esc(head)}</strong> <span>${esc(text)}</span></li>`).join("\n")}
  </ul>
</section>

<section id="what">
  <h2>${esc(t.what.head)}</h2>
  <p class="lead">${esc(t.what.text)}</p>
  <ol class="grid three steps">
${pairs(t.what.steps, "h3")}
  </ol>
</section>

${shelf(t.library, up)}

${play(t, up)}

<section class="paper lapis" id="can">
  <h2>${esc(t.can.head)}</h2>
  <ul class="grid three">
${pairs(t.can.items, "h3")}
  </ul>
  <a class="shot" href="${up}board.png"><img src="${up}board.png" width="2880" height="1720" alt="${esc(t.can.imageAlt)}" loading="lazy"></a>
</section>

<section id="phone">
  <h2>${esc(t.phone.head)}</h2>
  <p class="lead">${esc(t.phone.text)}</p>
  <ul class="screens">
${t.phone.screens.map(([head, text, alt], i) => `<li>${screen(i + 1, alt)}<h3>${esc(head)}</h3><p>${esc(text)}</p></li>`).join("\n")}
  </ul>
  <ul class="grid three">
${pairs(t.phone.more, "h3")}
  </ul>
</section>

<section class="split more" id="computers">
  <div>
    <h2>${esc(t.computers.head)}</h2>
    <p class="lead">${esc(t.computers.text)}</p>
    <ul class="facts">
${pairs(t.computers.items, "strong")}
    </ul>
    <p>${esc(t.computers.note)}</p>
  </div>
  <figure>
    <img src="${up}computers.png" width="1164" height="1042" alt="${esc(t.computers.imageAlt)}" loading="lazy">
    <figcaption>${esc(t.computers.caption)}</figcaption>
  </figure>
</section>

<section class="paper sheet">
  <h2>${esc(t.way.head)}</h2>
  <p class="lead">${esc(t.way.text)}</p>
  <ol class="way" id="hub">
    <li><h3>${esc(t.way.computer[0])}</h3><p class="says no-js">${esc(t.way.message)}</p><textarea class="says js-only" rows="3" maxlength="90" aria-label="${esc(t.way.type)}">${esc(t.way.message)}</textarea><p>${esc(t.way.computer[1])}</p></li>
    <li class="hub"><h3>${esc(t.way.hub[0])}</h3><p class="says" dir="ltr" role="img" aria-label="${esc(t.way.noiseLabel)}">${noise}</p><p>${esc(t.way.hub[1])}</p></li>
    <li><h3>${esc(t.way.phone[0])}</h3><p class="says">${esc(t.way.message)}</p><p>${esc(t.way.phone[1])}</p></li>
  </ol>
  <p class="note js-only">${esc(t.way.live)}</p>
</section>

<section class="paper sheet split" id="security">
  <div>
    <h2>${esc(t.security.head)}</h2>
    <ul class="facts">
${pairs(t.security.items, "strong")}
    </ul>
    <p><a href="${FILES}/docs/cloud/security.md">${esc(t.security.link)}</a></p>
  </div>
  <figure>
    <img class="top" src="${up}cloud.png" width="1160" height="2007" alt="${esc(t.security.imageAlt)}" loading="lazy">
    <figcaption>${esc(t.security.caption)}</figcaption>
  </figure>
</section>

${HALLS[1]}

<section id="needs">
  <h2>${esc(t.needs.head)}</h2>
  <p class="lead">${esc(t.needs.text)}</p>
  <table>
    <thead><tr>${t.needs.columns.map((c) => `<th scope="col">${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>
${t.needs.rows.map(([name, does, needs]) => `<tr><th scope="row">${esc(name)}</th><td>${esc(does)}</td><td>${esc(needs)}</td></tr>`).join("\n")}
    </tbody>
  </table>
  <h3 class="also">${esc(t.needs.alsoHead)}</h3>
  <ul class="grid three">
${pairs(t.needs.also, "h3").replaceAll("h3>", "h4>")}
  </ul>
  <p class="note"><a href="${readme}">${esc(t.needs.link)}</a></p>
</section>

<section class="paper ochre">
  <h2>${esc(t.state.head)}</h2>
  <ul class="grid four">
${pairs([t.state.tried, t.state.untried, t.state.next, t.state.missing], "h3")}
  </ul>
</section>

<section class="paper ochre" id="questions">
  <h2>${esc(t.faq.head)}</h2>
  <div class="questions">
${t.faq.items.map(([ask, answer]) => `<details><summary>${esc(ask)}</summary><p>${esc(answer)}</p></details>`).join("\n")}
  </div>
</section>

<section class="talk js-only" id="terminal" ${words({ ...t.term, creed: t.manifesto.lines, needs: t.needs.rows })}>
  <h2>${esc(t.term.head)}</h2>
  <p class="lead">${esc(t.term.text)}</p>
  <div class="term" dir="ltr">
    <img src="${up}eye.svg" width="790" height="720" alt="">
    <div class="out" role="log"></div>
    <label><span aria-hidden="true">root:~$</span><input type="text" aria-label="${esc(t.term.label)}" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="40"></label>
  </div>
  <p class="chips">${t.term.chips.map((c) => `<button type="button" class="plain">${c}</button>`).join(" ")}</p>
</section>

<section class="split" id="setup">
  <div>
    <h2>${esc(t.setup.head)}</h2>
    <p class="lead">${esc(t.setup.text)}</p>
    <p class="do"><a class="button" href="${FILES}/docs/cloud/deploy.md">${esc(t.setup.guideLink)}</a></p>
  </div>
  <div>
    <h3>${esc(t.setup.stepsHead)}</h3>
    <ol class="need">
${t.setup.steps.map((n) => `<li>${esc(n)}</li>`).join("\n")}
    </ol>
    <h3>${esc(t.setup.needHead)}</h3>
    <ul class="need">
${t.setup.need.map((n) => `<li>${esc(n)}</li>`).join("\n")}
    </ul>
    <p>${esc(t.setup.source)} <a href="${GITHUB}">${esc(t.setup.sourceLink)}</a></p>
  </div>
</section>

</main>
<footer class="bar">
  <span>${esc(t.foot.line)}</span>
  <nav>
    <a href="${FILES}/LICENSE.md">${esc(t.foot.license)}</a>
    <a href="${FILES}/CHANGELOG.md">${esc(t.foot.changes)}</a>
    <a href="${FILES}/SECURITY.md">${esc(t.foot.security)}</a>
  </nav>
</footer>
</body>
</html>
`;
}

/** For an address that is not there. It may be asked for in any folder, so its links start at the top. */
const notFound = () => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
${CSP}
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(en.lost[0])}</title>
<meta name="theme-color" content="#0b0806">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css">
</head>
<body>
<main class="lost">
  <img class="logo" src="/logo.svg" width="1730" height="830" alt="${esc(en.hero.logoAlt)}">
  <h1>${esc(en.lost[0])}</h1>
  <p><a href="/">${esc(en.lost[1])}</a></p>
  <ul>
${all
  .filter(([k]) => k !== "en")
  .map(([k, o]) => `<li lang="${o.lang}" dir="${o.dir}">${esc(o.lost[0])} <a href="/${folder(k)}">${esc(o.lost[1])}</a></li>`)
  .join("\n")}
  </ul>
</main>
</body>
</html>
`;

const sitemap = () => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${all
  .map(([k]) => `<url><loc>${url(k)}</loc>${all.map(([l, o]) => `<xhtml:link rel="alternate" hreflang="${o.lang}" href="${url(l)}"/>`).join("")}</url>`)
  .join("\n")}
</urlset>
`;

// Only what this script writes is taken away: the folder may be somebody's, with --out.
if (at < 0) rmSync(out, { recursive: true, force: true });
for (const [key, t] of all) {
  mkdirSync(path.join(out, folder(key)), { recursive: true });
  writeFileSync(path.join(out, folder(key), "index.html"), page(key, t));
  cpSync(path.join(here, `share/${key}.png`), path.join(out, `share-${key}.png`));
}
writeFileSync(path.join(out, "404.html"), notFound());
writeFileSync(path.join(out, "sitemap.xml"), sitemap());
writeFileSync(path.join(out, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);
// What a page cannot say about itself, read by Cloudflare Pages: always HTTPS, and never inside another site's page.
writeFileSync(path.join(out, "_headers"), `/*
  Strict-Transport-Security: max-age=31536000
  Content-Security-Policy: frame-ancestors 'none'
  X-Frame-Options: DENY
  Permissions-Policy: camera=(), microphone=(), geolocation=()
`);
writeFileSync(path.join(out, "eye.svg"), eyeSvg);
mkdirSync(path.join(out, "books"));
for (const [id, svg] of Object.entries(pictures)) writeFileSync(path.join(out, "books", `${id}.svg`), svg);
writeFileSync(path.join(out, "site.js"), readFileSync(path.join(here, "site.js"), "utf8").replace("{ eye: \"\", pupil: \"\" }", JSON.stringify({ eye: paths(EYE_PATHS), pupil: paths(PUPIL_PATHS) })));
for (const file of ["style.css", "icon-180.png"]) cpSync(path.join(here, file), path.join(out, file));
// The pictures are the README's own: one of each in the repository.
for (const [from, to] of [
  ["docs/images/logo.svg", "logo.svg"],
  ["site/phone.png", "phone.png"],
  ["docs/images/hero-dark.png", "board.png"],
  ["site/computers.png", "computers.png"],
  ["site/cloud.png", "cloud.png"],
  ["apps/desktop/build/icon.svg", "icon.svg"],
  // The phone app's own font.
  ["mobile/composeApp/src/commonMain/composeResources/font/jetbrains_mono_regular.ttf", "mono-400.ttf"],
  ["mobile/composeApp/src/commonMain/composeResources/font/jetbrains_mono_bold.ttf", "mono-700.ttf"],
  ["mobile/composeApp/src/commonMain/composeResources/files/licenses/JetBrainsMono-OFL.txt", "font-license.txt"],
]) cpSync(path.join(repo, from), path.join(out, to));

/**
 * Browsers keep the style, the script, pictures and fonts for hours, and the pages not at all. So on the server each of
 * those files is asked for with a mark of what is in it: another content is another address, and nobody gets a new page
 * with an old style. The fonts come first, as their marks are part of the style's content.
 */
function mark(file, pattern, folder = "") {
  const text = readFileSync(path.join(out, file), "utf8");
  writeFileSync(path.join(out, file), text.replace(pattern, (whole, before, name, after) => {
    const asked = path.join(out, folder, name);
    if (!existsSync(asked)) stop(`${file} asks for ${name}, which is not there.`);
    return `${before}${name}?v=${createHash("sha256").update(readFileSync(asked)).digest("hex").slice(0, 10)}${after}`;
  }));
}
if (publish) {
  mark("style.css", /(url\(")([^":]+)("\))/g);
  const kept = "(?:css|js|svg|png)";
  for (const [key] of all) {
    mark(`${folder(key)}index.html`, new RegExp(`((?:src|href)=")([^":?]+\\.${kept})(")`, "g"), folder(key));
    mark(`${folder(key)}index.html`, new RegExp(`(content="${SITE}/)([^":?]+\\.${kept})(")`, "g"));
  }
  mark("404.html", new RegExp(`((?:src|href)="/)([^":?]+\\.${kept})(")`, "g"));
}
console.log(path.join(out, "index.html"));
