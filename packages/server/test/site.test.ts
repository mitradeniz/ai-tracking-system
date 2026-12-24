/** The website (site/): two languages, no contact address, one script that asks and keeps nothing, nothing from other servers, no prices, and what a server and a shared link need. */

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGES = ["index.html", "tr/index.html"];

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
    for (const folder of ["docs", "apps", "mobile"]) symlinkSync(path.join(repo, folder), path.join(dir, folder));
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
      expect(html.match(/<script[^]*?<\/script>/gi)).toEqual([`<script src="${p.startsWith("tr/") ? "../" : ""}site.js" defer></script>`]);
      expect(html).toContain(`content="default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; script-src 'self'; base-uri 'none'; form-action 'none'"`);
      const loaded = [...html.matchAll(/<img[^>]* src="([^"]+)"|<link rel="(?:icon|apple-touch-icon|stylesheet)" href="([^"]+)"/g)].map((m) => m[1] ?? m[2]!);
      expect(loaded.length).toBeGreaterThan(9);
      for (const file of loaded) expect(there(path.join(path.dirname(p), file)), `${p}: ${file}`).toBe(true);
      // A picture taken anew may have another size; the page would keep the wrong place for it.
      for (const [, file, w, h] of html.matchAll(/<img[^>]* src="([^"]+\.png)" width="(\d+)" height="(\d+)"/g)) expect(size(path.join(path.dirname(p), file!)), file).toEqual([Number(w), Number(h)]);
      const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
      for (const [, to] of html.matchAll(/<a[^>]* href="#([^"]+)"/g)) expect(ids, p).toContain(to);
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
      for (const part of ['<section id="play"', '<section class="talk', '<textarea class="says', '<button type="button" class="halt']) expect(html.split("\n").find((l) => l.includes(part)), part).toMatch(/js-only/);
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

  it("is black and white: colour comes only from the app's own pictures", () => {
    build();
    const css = read("style.css");
    expect(css).not.toMatch(/\b(rgba?|hsla?|oklch|oklab|lab|lch|color)\(/);
    const colours = css.match(/#[0-9a-f]{3,8}\b/gi)!;
    expect(colours.length).toBeGreaterThan(5);
    for (const c of colours) {
      const full = c.length <= 5 ? [...c.slice(1)].map((x) => x + x).join("") : c.slice(1, 7);
      const parts = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
      expect(Math.max(...parts) - Math.min(...parts), c).toBeLessThanOrEqual(12);
    }
  });

  it("gives a shared link its own title, words and picture in each language", () => {
    build();
    for (const [p, lang, url] of [["index.html", "en", ""], ["tr/index.html", "tr", "tr/"]] as const) {
      const html = read(p);
      const meta = (name: string) => new RegExp(`<meta (?:name|property)="${name}" content="([^"]+)">`).exec(html)?.[1];
      expect(meta("og:title")).toBe(/<title>([^<]+)</.exec(html)![1]);
      expect(meta("og:description")).toBe(meta("description"));
      expect(meta("og:url")).toBe(`https://aitrackingsystem.com/${url}`);
      expect(html).toContain(`<link rel="canonical" href="https://aitrackingsystem.com/${url}">`);
      expect(meta("og:image")).toBe(`https://aitrackingsystem.com/share-${lang}.png`);
      expect(size(`share-${lang}.png`)).toEqual([Number(meta("og:image:width")), Number(meta("og:image:height"))]);
      for (const l of ["en", "tr", "x-default"]) expect(html).toContain(`<link rel="alternate" hreflang="${l}" href="https://aitrackingsystem.com/${l === "tr" ? "tr/" : ""}">`);
    }
    // The words on the pictures come from share.html, which has them once more.
    const drawn = readFileSync(path.join(repo, "site/share.html"), "utf8");
    for (const p of PAGES) for (const line of /<h1>(.+?)<\/h1>/.exec(read(p))![1]!.split(/<[^>]+>/).filter((x) => x.trim())) expect(drawn).toContain(`<span>${line.trim()}</span>`);
    expect(there("share.html")).toBe(false);
  });

  it("has what a server needs: both pages for search engines, and a page for a wrong address", () => {
    expect(build("--publish").status).toBe(0);
    expect(read("robots.txt")).toBe("User-agent: *\nAllow: /\n\nSitemap: https://aitrackingsystem.com/sitemap.xml\n");
    expect([...read("sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])).toEqual(["https://aitrackingsystem.com/", "https://aitrackingsystem.com/tr/"]);
    const lost = read("404.html");
    expect(lost).toContain('<meta name="robots" content="noindex">');
    expect(lost).not.toMatch(/<script|<style|style="/i);
    // It is shown for an address in any folder, so nothing in it may start from where it is.
    const uses = [...lost.matchAll(/ (?:src|href)="([^"]+)"/g)].map((m) => m[1]!);
    expect(uses).toEqual(expect.arrayContaining(["/", "/tr/", "/style.css", "/logo.svg", "/icon.svg"]));
    for (const to of uses) {
      expect(to).toMatch(/^\//);
      expect(there(to.endsWith("/") ? `${to}index.html` : to), to).toBe(true);
    }
    // The other language, without a file's name in the address.
    expect(read("index.html")).toContain('<a href="tr/"');
    expect(read("tr/index.html")).toContain('<a href="../"');
    for (const p of PAGES) expect(read(p)).not.toContain('index.html"');
  });

  it("says the same in both languages, and names no price", async () => {
    const { en, tr } = (await import(path.join(repo, "site/texts.mjs"))) as { en: object; tr: object };
    const shape = (v: unknown): unknown => (typeof v === "string" ? (/^T-\d+$/.test(v) ? v : "text") : typeof v !== "object" ? v : Array.isArray(v) ? v.map(shape) : Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, shape(x)])));
    expect(shape(tr)).toEqual(shape(en));
    expect(JSON.stringify([en, tr])).not.toMatch(/[$€₺]|\b(price|pay|paid|payment|subscri\w+|for free|buy|fiyat\w*|ücret\w*|öde(me|n|y)\w*|abone\w*|satın)\b/i);
  });
});
