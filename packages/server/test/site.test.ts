/** The website (site/): twelve languages, no contact address, one script that asks and keeps nothing, nothing from other servers, no prices, and what a server and a shared link need. */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const KEYS = ["en", "tr", "es", "zh", "hi", "ar", "pt", "fr", "de", "ru", "ja", "ko"];
const folder = (key: string) => (key === "en" ? "" : `${key}/`);
const PAGES = KEYS.map((k) => `${folder(k)}index.html`);
type Words = { lang: string; dir: string; name: string; locale: string; hero: { head: string[] }; library: { books: Record<string, [string, string, string, string, string[][], string[]]> } };
const languages = async () => ((await import(path.join(repo, "site/texts.mjs"))) as { languages: Record<string, Words> }).languages;

describe.skipIf(process.platform === "win32")("the website", () => {
  let dir = "";
  const read = (file: string) => readFileSync(path.join(dir, "site/dist", file), "utf8");
  const there = (file: string) => existsSync(path.join(dir, "site/dist", file));
  /** Width and height, as a PNG file says them itself. */
  const size = (file: string) => {
    const png = readFileSync(path.join(dir, "site/dist", file));
    return [png.readUInt32BE(16), png.readUInt32BE(20)];
  };

  /** Builds a copy of site/. */
  function build(...args: string[]): { status: number | null; said: string } {
    rmSync(path.join(dir, "site/dist"), { recursive: true, force: true });
    const r = spawnSync(process.execPath, [path.join(dir, "site/build.mjs"), ...args], { encoding: "utf8" });
    return { status: r.status, said: r.stdout + r.stderr };
  }

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "aitrack-site-"));
    cpSync(path.join(repo, "site"), path.join(dir, "site"), { recursive: true });
    for (const folder of ["docs", "apps", "mobile", "packages", "hub"]) symlinkSync(path.join(repo, folder), path.join(dir, folder));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("names no contact address, and sends to the setup guide", () => {
    for (const args of [[], ["--publish"]]) {
      expect(build(...args).status).toBe(0);
      for (const p of PAGES) {
        expect(read(p)).not.toMatch(/mailto:|[\w.+-]+@[\w-]+\.\w|get in touch|write to:|iletişim/i);
        expect(read(p)).toMatch(/<a class="button" href="https:[^"]+\/docs\/cloud\/deploy\.md">/);
      }
    }
  });

  it("loads only its own files, all of which are there, and runs only its one script", () => {
    build();
    for (const p of PAGES) {
      const html = read(p);
      expect(html).not.toMatch(/<iframe|<form|<style|\son\w+=|style="/i);
      expect(html.match(/<script[^]*?<\/script[^>]*>/gi)).toEqual([`<script src="${p === "index.html" ? "" : "../"}site.js" defer></script>`]);
      expect(html).toContain(`content="default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; script-src 'self'; base-uri 'none'; form-action 'none'"`);
      const loaded = [...html.matchAll(/<img[^>]* src="([^"]+)"|<link rel="(?:icon|apple-touch-icon|stylesheet)" href="([^"]+)"/g)].map((m) => m[1] ?? m[2]!);
      expect(loaded.length).toBeGreaterThan(9);
      for (const file of loaded) expect(there(path.join(path.dirname(p), file)), `${p}: ${file}`).toBe(true);
      // A picture taken anew may have another size; the page would keep the wrong place for it.
      for (const [, file, w, h] of html.matchAll(/<img[^>]* src="([^"]+\.png)" width="(\d+)" height="(\d+)"/g)) expect(size(path.join(path.dirname(p), file!)), file).toEqual([Number(w), Number(h)]);
      const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
      for (const [, to] of html.matchAll(/<a[^>]* href="#([^"]+)"/g)) expect(ids, p).toContain(to);
      // Every language is one click away from every page, and the page says which one it is.
      const menu = [...html.matchAll(/<a href="([^"]+)" lang="[^"]+" hreflang="[^"]+" dir="(?:ltr|rtl)" data-key="(\w+)"( aria-current="page")?>/g)];
      expect(menu.map((m) => m[2])).toEqual(KEYS);
      for (const [, to, key] of menu) expect(path.join(path.dirname(p), to!)).toBe(`${folder(key!)}index.html`);
      expect(menu.filter((m) => m[3]).map((m) => `${folder(m[2]!)}index.html`)).toEqual([p]);
      for (const [, to] of html.matchAll(/<a[^>]* href="(https?:[^"]+)"/g)) expect(to).toMatch(/^https:\/\/github\.com\/mitradeniz\/ai-tracking-system(\/|$)/);
      // Files that the page sends to on GitHub: all on the one branch that build.mjs names, and there.
      const branch = /^const BRANCH = "(main|cloud)";$/m.exec(readFileSync(path.join(repo, "site/build.mjs"), "utf8"))![1]!;
      const github = [...html.matchAll(/ href="https:\/\/github\.com\/mitradeniz\/ai-tracking-system([^"#]*)["#]/g)].map((m) => m[1]!);
      const files = github.filter((to) => to.startsWith("/blob/"));
      expect(files).toHaveLength(6);
      for (const to of files) {
        expect(to).toMatch(new RegExp(`^/blob/${branch}/`));
        expect(existsSync(path.join(repo, to.slice(`/blob/${branch}/`.length))), to).toBe(true);
      }
      for (const to of github.filter((x) => !files.includes(x))) expect(to).toBe(branch === "main" ? "" : `/tree/${branch}`);
    }
    const css = read("style.css");
    expect(css).not.toMatch(/@import/);
    expect([...css.matchAll(/url\("([^"]*)"\)/g)].map((m) => m[1])).toEqual(["mono-400.ttf", "mono-700.ttf"]);
    expect(css.match(/url\(/g)).toHaveLength(2);
    for (const file of ["mono-400.ttf", "mono-700.ttf", "font-license.txt"]) expect(there(file), file).toBe(true);
  });

  it("has a script that asks no server, keeps nothing, and writes no markup", () => {
    build();
    const js = read("site.js");
    expect(js).not.toMatch(/\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|import|importScripts|Worker|eval|Function|localStorage|sessionStorage|indexedDB|caches|cookie|innerHTML|outerHTML|insertAdjacentHTML|setAttributeNS|write)\b|https?:/);
    // The logo's eye was put in, as paths.
    expect(js).toMatch(/const EYE = \{"eye":"M[^"]{4000,}","pupil":"M[^"]+"\};/);
    expect(spawnSync(process.execPath, ["--check", path.join(dir, "site/dist/site.js")]).status).toBe(0);
  });

  it("reads without the script: what needs it is not shown then, and the rest is all there", () => {
    build();
    expect(read("style.css")).toContain("html:not(.js) .js-only, .js .no-js { display: none; }");
    for (const p of PAGES) {
      const html = read(p);
      for (const part of ['<section id="play"', '<section class="talk', '<textarea class="says', '<div class="hall']) expect(html.split("\n").find((l) => l.includes(part)), part).toMatch(/js-only/);
      expect(html).toContain('<p class="says no-js">');
    }
  });

  it("says where it runs and what it needs, as the project's own files say it", () => {
    build();
    const node = (JSON.parse(readFileSync(path.join(repo, "package.json"), "utf8")) as { engines: { node: string } }).engines.node.replace(">=", "");
    const sdk = Number(/^android-minSdk = "(\d+)"$/m.exec(readFileSync(path.join(repo, "mobile/gradle/libs.versions.toml"), "utf8"))![1]);
    // Android 12 is 31; 32 is 12L; from 33 on it is the number less 20.
    const android = sdk <= 32 ? 12 : sdk - 20;
    for (const p of PAGES) {
      const needs = /<section id="needs">[^]*?<\/section>/.exec(read(p))![0];
      for (const words of ["macOS 13", "Windows 10", "Linux", `Android ${android}`, `Node.js ${node}`]) expect(needs, words).toContain(words);
    }
  });

  it("keeps to the faded colours of the tomb's walls: nothing on it is glaring", () => {
    build();
    const css = read("style.css");
    expect(css).not.toMatch(/\b(rgba?|hsla?|oklch|oklab|lab|lch|color)\(/);
    const colours = css.match(/#[0-9a-f]{3,8}\b/gi)!;
    expect(colours.length).toBeGreaterThan(5);
    for (const c of colours) {
      const full = c.length <= 5 ? [...c.slice(1)].map((x) => x + x).join("") : c.slice(1, 7);
      const parts = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
      expect(Math.max(...parts) - Math.min(...parts), c).toBeLessThanOrEqual(160);
    }
  });

  it("has a shelf of books: each opens on pictures of its own, with a step on every page", async () => {
    build();
    const all = await languages();
    for (const key of KEYS) {
      const books = Object.entries(all[key]!.library.books);
      expect(books).toHaveLength(12);
      const shelf = /<section id="library">[^]*?<\/section>/.exec(read(`${folder(key)}index.html`))![0];
      expect(shelf.match(/<button type="button" class="book /g)).toHaveLength(12);
      const shown = [...shelf.matchAll(/ src="(?:\.\.\/)?books\/([\w-]+)\.svg"/g)].map((m) => m[1]);
      expect(shown).toEqual(books.flatMap(([id, book]) => [id, `${id}-1`, `${id}-2`, `${id}-3`, `rising-${book[5].length}`]));
    }
    // The pictures are drawings only: they load nothing and run nothing.
    for (const [id] of Object.entries(all.en!.library.books)) expect(read(`books/${id}.svg`)).not.toMatch(/<script|<image|href=|\son\w+=|url\((?!#)/i);
  });

  it("gives a shared link its own title, words and picture in each language", async () => {
    build();
    const all = await languages();
    expect(Object.keys(all)).toEqual(KEYS);
    for (const key of KEYS) {
      const [html, url, t] = [read(`${folder(key)}index.html`), folder(key), all[key]!];
      expect(html).toContain(`<html lang="${t.lang}" dir="${key === "ar" ? "rtl" : "ltr"}">`);
      const meta = (name: string) => new RegExp(`<meta (?:name|property)="${name}" content="([^"]+)">`).exec(html)?.[1];
      expect(meta("og:title")).toBe(/<title>([^<]+)</.exec(html)![1]);
      expect(meta("og:description")).toBe(meta("description"));
      expect(meta("og:url")).toBe(`https://aitrackingsystem.com/${url}`);
      expect(html).toContain(`<link rel="canonical" href="https://aitrackingsystem.com/${url}">`);
      expect(meta("og:image")).toBe(`https://aitrackingsystem.com/share-${key}.png`);
      expect(size(`share-${key}.png`)).toEqual([Number(meta("og:image:width")), Number(meta("og:image:height"))]);
      expect(meta("og:locale")).toBe(t.locale);
      expect([...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="https:\/\/aitrackingsystem\.com\/([^"]*)">/g)].map((m) => [m[1], m[2]])).toEqual([...KEYS.map((k) => [all[k]!.lang, folder(k)]), ["x-default", ""]]);
    }
    // The words on the pictures come from share.html, which has them once more.
    const drawn = readFileSync(path.join(repo, "site/share.html"), "utf8");
    for (const key of KEYS) {
      const card = new RegExp(`<div class="card" id="${key}"[^]*?<h1>(.+?)</h1>`).exec(drawn)?.[1];
      expect(card, key).toBe(all[key]!.hero.head.map((line) => `<span>${line}</span>`).join(""));
      expect(read(`${folder(key)}index.html`)).toContain(`<h1>${all[key]!.hero.head.map((line) => `<span>${line}</span>`).join(" ")}</h1>`);
    }
    expect(there("share.html")).toBe(false);
  });

  it("has what a server needs: all pages for search engines, and a page for a wrong address", () => {
    expect(build("--publish").status).toBe(0);
    expect(read("robots.txt")).toBe("User-agent: *\nAllow: /\n\nSitemap: https://aitrackingsystem.com/sitemap.xml\n");
    expect([...read("sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])).toEqual(KEYS.map((k) => `https://aitrackingsystem.com/${folder(k)}`));
    const headers = read("_headers").split("\n");
    expect(headers[0]).toBe("/*");
    for (const h of ["Strict-Transport-Security: max-age=31536000", "Content-Security-Policy: frame-ancestors 'none'", "X-Frame-Options: DENY"]) expect(headers).toContain(`  ${h}`);
    const lost = read("404.html");
    expect(lost).toContain('<meta name="robots" content="noindex">');
    expect(lost).not.toMatch(/<script|<style|style="/i);
    // It is shown for an address in any folder, so nothing in it may start from where it is.
    const uses = [...lost.matchAll(/ (?:src|href)="([^"?]+)(?:\?v=[0-9a-f]{10})?"/g)].map((m) => m[1]!);
    expect(uses).toEqual(expect.arrayContaining([...KEYS.map((k) => `/${folder(k)}`), "/style.css", "/logo.svg", "/icon.svg"]));
    for (const to of uses) {
      expect(to).toMatch(/^\//);
      expect(there(to.endsWith("/") ? `${to}index.html` : to), to).toBe(true);
    }
    // The other language, without a file's name in the address.
    expect(read("index.html")).toContain('<a href="tr/"');
    expect(read("tr/index.html")).toContain('<a href="../"');
    for (const p of PAGES) expect(read(p)).not.toContain('index.html"');
  });

  it("gives each kept file an address of its content on the server, in every language and on the 404 page", () => {
    const files = [...PAGES, "404.html", "style.css"];
    /** Every file asked for: where, its path, and its mark. */
    const asked = () =>
      files.flatMap((page) =>
        [...read(page).matchAll(/(?:(?:src|href)="|content="https:\/\/aitrackingsystem\.com\/|url\(")([^":?]+\.(?:css|js|svg|png|ttf))(?:\?v=([0-9a-f]{10}))?"/g)].map((m) => {
          const from = page === "404.html" || m[0].startsWith("content") ? "" : path.dirname(page);
          return { page, file: path.join(from, m[1]!.replace(/^\//, "")), mark: m[2] };
        }),
      );
    const marks = () => {
      const found = new Map<string, string>();
      for (const { page, file, mark } of asked()) {
        expect(there(file), `${page}: ${file}`).toBe(true);
        const right = createHash("sha256").update(readFileSync(path.join(dir, "site/dist", file))).digest("hex").slice(0, 10);
        expect(mark, `${page}: ${file}`).toBe(right);
        found.set(file, right);
      }
      return found;
    };
    expect(build("--publish").status).toBe(0);
    const first = marks();
    for (const file of ["style.css", "site.js", "logo.svg", "icon.svg", "icon-180.png", "phone.png", "board.png", "mono-400.ttf", "mono-700.ttf", "books/two.svg", "share-ar.png"]) expect([...first.keys()]).toContain(file);
    for (const page of files) expect(asked().filter((a) => a.page === page).length, page).toBeGreaterThan(1);
    // The same content, the same address; another content, another address, and only for that file.
    expect(build("--publish").status).toBe(0);
    expect(marks()).toEqual(first);
    const style = path.join(dir, "site/style.css");
    const before = readFileSync(style);
    writeFileSync(style, `${before}\n/* changed */\n`);
    try {
      expect(build("--publish").status).toBe(0);
      expect([...marks()].filter(([file, mark]) => first.get(file) !== mark).map(([file]) => file)).toEqual(["style.css"]);
    } finally {
      writeFileSync(style, before);
    }
    // Opened from the disk, the page names the files as they are.
    build();
    expect(asked().every((a) => a.mark === undefined)).toBe(true);
  });

  it("says the same in every language, and names no price", async () => {
    const all = await languages();
    const shape = (v: unknown): unknown => (typeof v === "string" ? (/^T-\d+$/.test(v) ? v : "text") : typeof v !== "object" ? v : Array.isArray(v) ? v.map(shape) : Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, shape(x)])));
    /** What must be the same everywhere: versions, ports, ids. */
    const facts = (v: unknown) => [...new Set(JSON.stringify(v).match(/macOS 13|Windows 10|Android 12|Node\.js 22\.12|Ubuntu 24\.04|JDK 17|37\.1|AES-256-GCM|127\.0\.0\.1|0\.3\.0|FSL-1\.1-ALv2|exe\b|AppImage/g))].sort();
    expect(facts(all.en)).toHaveLength(13);
    for (const key of KEYS) {
      expect(shape(all[key]), key).toEqual(shape(all.en));
      expect(facts(all[key]), key).toEqual(facts(all.en));
      // The terminal knows its commands by these names in every language.
      expect(JSON.stringify(all[key]), key).toContain("manifesto · needs · play · hub · guide · ra · stop · lang · whoami · sudo · clear");
    }
    expect(JSON.stringify(all)).not.toMatch(/gratis|gratuit|kostenlos|grátis|precio|preço|бесплатн|免费|価格|無料|무료|مجان|मुफ़्त/i);
    expect(JSON.stringify([all.en, all.tr])).not.toMatch(/[$€₺]|\b(price|pay|paid|payment|subscri\w+|for free|buy|fiyat\w*|ücret\w*|öde(me|n|y)\w*|abone\w*|satın)\b/i);
  });
});
