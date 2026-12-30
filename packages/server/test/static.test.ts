import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "vite";
import { startServer } from "../src/index.ts";
import { repo } from "./hub.ts";

const YEAR = "public, max-age=31536000, immutable";

/** The app's own page as the build makes it, and as the tracker gives it to a window. */
describe("the files of the app's page", () => {
  let dir: string;
  let app: Awaited<ReturnType<typeof startServer>>;
  const get = async (at: string) => {
    const res = await fetch(`${app.url}${at}`);
    return { status: res.status, type: res.headers.get("content-type"), cache: res.headers.get("cache-control"), text: await res.text() };
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aitrack-static-"));
    const uiDir = path.join(dir, "ui");
    await build({ root: path.join(repo, "packages/ui"), logLevel: "silent", build: { outDir: uiDir, emptyOutDir: true } });
    // Files whose name stays the same from one version to the next.
    await writeFile(path.join(uiDir, "favicon.svg"), "<svg/>");
    await mkdir(path.join(uiDir, "assets-old"));
    await writeFile(path.join(uiDir, "assets-old", "x.svg"), "<svg/>");
    app = await startServer({ port: 0, dataDir: path.join(dir, "data"), projects: [], uiDir, watch: false, cloud: false });
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it("are kept by the window only when their name changes with what is in them", async () => {
    const assets = await readdir(path.join(dir, "ui", "assets"));
    expect(assets.length).toBeGreaterThan(2);
    for (const name of assets) {
      expect(name).toMatch(/-[\w-]{8}\.\w+$/);
      expect(await get(`/assets/${name}`), name).toMatchObject({ status: 200, cache: YEAR });
    }
    // Asked for again at each opening.
    for (const at of ["/favicon.svg", "/assets-old/x.svg"]) expect(await get(at), at).toMatchObject({ status: 200, type: "image/svg+xml", cache: "no-cache" });
    // The page itself is not kept at all, whatever address it is the answer to.
    for (const at of ["/", "/index.html", "/some/project", "/assets/gone-12345678.js"]) expect(await get(at), at).toMatchObject({ status: 200, type: "text/html; charset=utf-8", cache: "no-store" });
  });

  it("show the logo from an address of its own content, not from the one that windows have kept an old copy of", async () => {
    const page = (await get("/")).text;
    const at = /<link rel="icon" href="([^"]+)"/.exec(page)?.[1];
    expect(at).toMatch(/^\/assets\/logo-[\w-]{8}\.svg$/);
    expect(await get(at!)).toMatchObject({ type: "image/svg+xml", cache: YEAR, text: await readFile(path.join(repo, "packages/ui/src/logo.svg"), "utf8") });
    const script = (await get(/<script[^>]* src="([^"]+)"/.exec(page)![1]!)).text;
    expect(script).toContain(at);
    for (const text of [page, script]) expect(text).not.toContain("favicon.svg");
  });
});
