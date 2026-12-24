/** The website (site/): two languages, one contact address, nothing from other servers, no prices, and what a server and a shared link need. */

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

  /** Builds a copy of site/ with another contact address. */
  function build(contact: string, ...args: string[]): { status: number | null; said: string } {
    rmSync(path.join(dir, "site/dist"), { recursive: true, force: true });
    writeFileSync(path.join(dir, "site/contact.json"), JSON.stringify({ contact }));
    const r = spawnSync(process.execPath, [path.join(dir, "site/build.mjs"), ...args], { encoding: "utf8" });
    return { status: r.status, said: r.stdout + r.stderr };
  }

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "aitrack-site-"));
    cpSync(path.join(repo, "site"), path.join(dir, "site"), { recursive: true });
    for (const folder of ["docs", "apps"]) symlinkSync(path.join(repo, folder), path.join(dir, folder));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("shows a marked place while there is no address, and is not built for publishing then", () => {
    expect(build("CONTACT-NOT-SET").status).toBe(0);
    for (const p of PAGES) {
      expect(read(p)).toContain('class="address unset"');
      expect(read(p)).not.toContain("mailto:");
    }
    expect(build("CONTACT-NOT-SET", "--publish")).toMatchObject({ status: 1, said: expect.stringContaining("no contact address") });
    expect(existsSync(path.join(dir, "site/dist"))).toBe(false);
  });

  it.each([
    ["hello@example.com", "mailto:hello@example.com"],
    ["https://example.com/contact", "https://example.com/contact"],
  ])("takes the address from one place for both languages: %s", (contact, href) => {
    expect(build(contact, "--publish").status).toBe(0);
    for (const p of PAGES) {
      // Within the marks that keep Cloudflare from hiding an address behind a script.
      expect(/<!--email_off-->(.+)<!--\/email_off-->/.exec(read(p))?.[1]).toContain(`<a href="${href}">`);
      expect(read(p)).not.toContain("unset");
    }
  });

  it.each(["", "hello", "http://example.com", "javascript:alert(1)", 'a@b.c"><script>'])("refuses what is no address: %s", (contact) => {
    expect(build(contact).status).toBe(1);
  });

  it("loads only its own files, all of which are there, and runs nothing", () => {
    build("CONTACT-NOT-SET");
    for (const p of PAGES) {
      const html = read(p);
      expect(html).not.toMatch(/<script|<iframe|<form|<style|\son\w+=|style="/i);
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
    expect(read("style.css")).not.toMatch(/url\(|@import/);
  });

  it("is black and white: colour comes only from the app's own pictures", () => {
    build("CONTACT-NOT-SET");
    const css = read("style.css");
    expect(css).not.toMatch(/\b(rgba?|hsla?|oklch|oklab|lab|lch|color)\(/);
    const colours = css.match(/#[0-9a-f]{3,8}\b/gi)!;
    expect(colours.length).toBeGreaterThan(5);
    for (const c of colours) {
      const full = c.length === 4 ? [...c.slice(1)].map((x) => x + x).join("") : c.slice(1, 7);
      const parts = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
      expect(Math.max(...parts) - Math.min(...parts), c).toBeLessThanOrEqual(12);
    }
  });

  it("gives a shared link its own title, words and picture in each language", () => {
    build("CONTACT-NOT-SET");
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
    expect(build("hello@example.com", "--publish").status).toBe(0);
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
    const shape = (v: unknown): unknown => (typeof v === "string" ? "text" : Array.isArray(v) ? v.map(shape) : Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, shape(x)])));
    expect(shape(tr)).toEqual(shape(en));
    expect(JSON.stringify([en, tr])).not.toMatch(/[$€₺]|\b(price|pay|paid|payment|subscri\w+|for free|buy|fiyat\w*|ücret\w*|öde(me|n|y)\w*|abone\w*|satın)\b/i);
  });
});
