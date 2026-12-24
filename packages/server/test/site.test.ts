/** The website (site/): two languages, one contact address, nothing from other servers, no prices. */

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
      expect(read(p)).toContain(`<a href="${href}">`);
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
      const loaded = [...html.matchAll(/<img[^>]* src="([^"]+)"|<link rel="(?:icon|stylesheet)" href="([^"]+)"/g)].map((m) => m[1] ?? m[2]!);
      expect(loaded.length).toBeGreaterThan(7);
      for (const file of loaded) expect(existsSync(path.join(dir, "site/dist", path.dirname(p), file)), `${p}: ${file}`).toBe(true);
      const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
      for (const [, to] of html.matchAll(/<a[^>]* href="#([^"]+)"/g)) expect(ids, p).toContain(to);
      for (const [, to] of html.matchAll(/<a[^>]* href="(https?:[^"]+)"/g)) expect(to).toMatch(/^https:\/\/github\.com\/mitradeniz\/ai-tracking-system(\/|$)/);
      // Files that the page sends to on GitHub.
      for (const [, file] of html.matchAll(/\/blob\/main\/([^"#]+)"/g)) expect(existsSync(path.join(repo, file!)), file).toBe(true);
    }
    expect(read("style.css")).not.toMatch(/url\(|@import/);
  });

  it("says the same in both languages, and names no price", async () => {
    const { en, tr } = (await import(path.join(repo, "site/texts.mjs"))) as { en: object; tr: object };
    const shape = (v: unknown): unknown => (typeof v === "string" ? "text" : Array.isArray(v) ? v.map(shape) : Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, shape(x)])));
    expect(shape(tr)).toEqual(shape(en));
    expect(JSON.stringify([en, tr])).not.toMatch(/[$€₺]|\b(price|pay|paid|payment|subscri\w+|for free|buy|fiyat\w*|ücret\w*|öde(me|n|y)\w*|abone\w*|satın)\b/i);
  });
});
