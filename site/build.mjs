// Builds the website into site/dist: plain HTML and CSS, English at /, Turkish at /tr/. No packages, no script on the page.
//   node site/build.mjs                 to look at it: open site/dist/index.html
//   node site/build.mjs --publish       for the server: stops while site/contact.json has no address; links end in / there
//   node site/build.mjs --out <folder>  somewhere else
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { en, lost, tr } from "./texts.mjs";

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
const NOT_SET = "CONTACT-NOT-SET";
const publish = process.argv.includes("--publish");
/** A server gives a folder's page by itself; a page opened from the disk has to name the file. */
const index = publish ? "" : "index.html";

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Where "get in touch" leads: site/contact.json, and nowhere else. */
const { contact } = JSON.parse(readFileSync(path.join(here, "contact.json"), "utf8"));
const isMail = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(contact);
if (contact !== NOT_SET && !isMail && !/^https:\/\/\S+$/.test(contact)) stop(`"${contact}" is neither an e-mail address nor a link that starts with https://`);
if (contact === NOT_SET && publish) stop("There is no contact address yet. Write it into site/contact.json.");

function stop(why) {
  console.error(why);
  process.exit(1);
}

const contactBox = (t) =>
  contact === NOT_SET
    ? `<p class="address unset">${esc(t.contact.placeholder)}</p>`
    : // Cloudflare would put a script in place of an e-mail address, and this page runs none: these marks keep it as it is.
      `<!--email_off--><p class="address"><a href="${esc(isMail ? `mailto:${contact}` : contact)}">${esc(contact.replace(/^https:\/\//, ""))}</a></p><!--/email_off-->`;

/** What the hub has in hand, as a picture: letters without a meaning, the same at each build. */
const noise = createHash("sha512").update("what the hub sees").digest("base64url").slice(0, 84);

const url = (lang) => `${SITE}/${lang === "en" ? "" : "tr/"}`;
const CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'">`;

function page(t) {
  const up = t.lang === "en" ? "" : "../";
  const other = `${t.lang === "en" ? "tr/" : "../"}${index}`;
  const pairs = (list, tag) => list.map(([head, text]) => `<li><${tag}>${esc(head)}</${tag}> ${tag === "h3" ? `<p>${esc(text)}</p>` : esc(text)}</li>`).join("\n");
  const screen = (n, alt, lazy = true) => `<img class="screen s${n}" src="${up}phone.png" width="1724" height="905" alt="${esc(alt)}"${lazy ? ' loading="lazy"' : ""}>`;
  const readme = `${FILES}/${t.lang === "en" ? "README.md" : "README.tr.md"}`;
  return `<!DOCTYPE html>
<html lang="${t.lang}">
<head>
<meta charset="utf-8">
${CSP}
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(t.title)}</title>
<meta name="description" content="${esc(t.description)}">
<meta name="theme-color" content="#000000">
<meta property="og:type" content="website">
<meta property="og:site_name" content="AI Tracking System">
<meta property="og:locale" content="${t.lang === "en" ? "en_US" : "tr_TR"}">
<meta property="og:title" content="${esc(t.title)}">
<meta property="og:description" content="${esc(t.description)}">
<meta property="og:image" content="${SITE}/share-${t.lang}.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(t.shareAlt)}">
<meta property="og:url" content="${url(t.lang)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="${url(t.lang)}">
<link rel="alternate" hreflang="en" href="${url("en")}">
<link rel="alternate" hreflang="tr" href="${url("tr")}">
<link rel="alternate" hreflang="x-default" href="${url("en")}">
<link rel="icon" href="${up}icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="${up}icon-180.png">
<link rel="stylesheet" href="${up}style.css">
</head>
<body>
<a class="skip" href="#main">${esc(t.skip)}</a>
<header class="bar">
  <a class="name" href="#top">AI Tracking System</a>
  <nav>
    <a class="wide" href="#how">${esc(t.nav.how)}</a>
    <a class="wide" href="#phone">${esc(t.nav.phone)}</a>
    <a class="wide" href="#computers">${esc(t.nav.computers)}</a>
    <a class="wide" href="#questions">${esc(t.nav.questions)}</a>
    <a href="#contact">${esc(t.nav.contact)}</a>
    <a href="${GITHUB}">GitHub</a>
    <a href="${other}" lang="${t.other.lang}" hreflang="${t.other.lang}">${t.other.label}</a>
  </nav>
</header>
<main id="main">

<section class="hero" id="top">
  <div>
    <img class="logo" src="${up}logo.svg" width="1730" height="830" alt="${esc(t.hero.logoAlt)}">
    <h1>${t.hero.head.split(/(?<=\.) /).map((s) => `<span>${esc(s)}</span>`).join(" ")}</h1>
    <p class="lead">${esc(t.hero.text)}</p>
    <p class="do"><a class="button" href="#contact">${esc(t.hero.contact)}</a> <a href="${GITHUB}">${esc(t.hero.source)}</a></p>
  </div>
  ${screen(1, t.phone.screens[0][2], false)}
</section>

<section class="paper" id="how">
  <h2>${esc(t.what.head)}</h2>
  <ol class="grid three steps">
${pairs(t.what.steps, "h3")}
  </ol>
  <a class="shot" href="${up}board.png"><img src="${up}board.png" width="2880" height="1720" alt="${esc(t.what.imageAlt)}" loading="lazy"></a>
  <ul class="grid four">
${pairs(t.what.items, "h3")}
  </ul>
  <p class="note">${esc(t.what.local)} <a href="${readme}">${esc(t.what.localLink)}</a></p>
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

<section class="paper">
  <h2>${esc(t.way.head)}</h2>
  <p class="lead">${esc(t.way.text)}</p>
  <ol class="way">
    <li><h3>${esc(t.way.computer[0])}</h3><p class="says">${esc(t.way.message)}</p><p>${esc(t.way.computer[1])}</p></li>
    <li class="hub"><h3>${esc(t.way.hub[0])}</h3><p class="says" role="img" aria-label="${esc(t.way.noiseLabel)}">${noise}</p><p>${esc(t.way.hub[1])}</p></li>
    <li><h3>${esc(t.way.phone[0])}</h3><p class="says">${esc(t.way.message)}</p><p>${esc(t.way.phone[1])}</p></li>
  </ol>
</section>

<section class="paper split" id="security">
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

<section class="paper">
  <h2>${esc(t.state.head)}</h2>
  <ul class="grid four">
${pairs([t.state.tried, t.state.untried, t.state.next, t.state.missing], "h3")}
  </ul>
</section>

<section class="paper" id="questions">
  <h2>${esc(t.faq.head)}</h2>
  <div class="questions">
${t.faq.items.map(([ask, answer]) => `<details><summary>${esc(ask)}</summary><p>${esc(answer)}</p></details>`).join("\n")}
  </div>
</section>

<section class="split" id="contact">
  <div>
    <h2>${esc(t.contact.head)}</h2>
    <p class="lead">${esc(t.contact.text)}</p>
    ${contactBox(t)}
    <p class="write">${esc(t.contact.write)}</p>
  </div>
  <div>
    <h3>${esc(t.contact.stepsHead)}</h3>
    <ol class="need">
${t.contact.steps.map((n) => `<li>${esc(n)}</li>`).join("\n")}
    </ol>
    <h3>${esc(t.contact.needHead)}</h3>
    <ul class="need">
${t.contact.need.map((n) => `<li>${esc(n)}</li>`).join("\n")}
    </ul>
    <p>${esc(t.contact.guide)} <a href="${FILES}/docs/cloud/deploy.md">${esc(t.contact.guideLink)}</a>. ${esc(t.contact.source)} <a href="${GITHUB}">${esc(t.contact.sourceLink)}</a></p>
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
<title>${esc(lost.title)}</title>
<meta name="theme-color" content="#000000">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css">
</head>
<body>
<main class="lost">
  <img class="logo" src="/logo.svg" width="1730" height="830" alt="${esc(en.hero.logoAlt)}">
  <h1>${esc(lost.en[0])}</h1>
  <p><a href="/">${esc(lost.en[1])}</a></p>
  <div lang="tr">
    <h2>${esc(lost.tr[0])}</h2>
    <p><a href="/tr/">${esc(lost.tr[1])}</a></p>
  </div>
</main>
</body>
</html>
`;

const sitemap = () => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${["en", "tr"]
  .map((lang) => `<url><loc>${url(lang)}</loc>${["en", "tr"].map((l) => `<xhtml:link rel="alternate" hreflang="${l}" href="${url(l)}"/>`).join("")}</url>`)
  .join("\n")}
</urlset>
`;

// Only what this script writes is taken away: the folder may be somebody's, with --out.
if (at < 0) rmSync(out, { recursive: true, force: true });
mkdirSync(path.join(out, "tr"), { recursive: true });
writeFileSync(path.join(out, "index.html"), page(en));
writeFileSync(path.join(out, "tr/index.html"), page(tr));
writeFileSync(path.join(out, "404.html"), notFound());
writeFileSync(path.join(out, "sitemap.xml"), sitemap());
writeFileSync(path.join(out, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);
for (const file of ["style.css", "icon-180.png", "share-en.png", "share-tr.png"]) cpSync(path.join(here, file), path.join(out, file));
// The pictures are the README's own: one of each in the repository.
for (const [from, to] of [
  ["docs/images/logo.svg", "logo.svg"],
  ["docs/images/phone.png", "phone.png"],
  ["docs/images/hero-dark.png", "board.png"],
  ["docs/images/computers.png", "computers.png"],
  ["docs/images/cloud.png", "cloud.png"],
  ["apps/desktop/build/icon.svg", "icon.svg"],
]) cpSync(path.join(repo, from), path.join(out, to));
console.log(`${path.join(out, "index.html")}${contact === NOT_SET ? "\nNo contact address yet (site/contact.json): the page shows a marked place for it." : ""}`);
