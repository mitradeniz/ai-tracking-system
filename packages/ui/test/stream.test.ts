import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { Locked } from "../src/components/Locked.tsx";
import { I18nContext, translator, type Lang } from "../src/i18n.ts";
import { openStream } from "../src/stream.ts";

/** A tracker whose answers the test writes piece by piece. */
function tracker(statuses: number[] = []) {
  const calls: { url: string; headers: Record<string, string>; at: number }[] = [];
  const pipes: ReadableStreamDefaultController<Uint8Array>[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, at: Date.now() });
    const status = statuses.shift() ?? 200;
    if (status !== 200) return new Response("{}", { status });
    const body = new ReadableStream<Uint8Array>({
      start(pipe) {
        pipes.push(pipe);
        init.signal!.addEventListener("abort", () => pipe.error(new Error("aborted")));
      },
    });
    return new Response(body, { status });
  }) as typeof fetch;
  return { calls, pipes, fetcher };
}
const until = async (what: () => boolean) => {
  for (let i = 0; i < 400 && !what(); i += 1) await new Promise((r) => setTimeout(r, 5));
  expect(what()).toBe(true);
};
const bytes = (text: string) => new TextEncoder().encode(text);

let close: (() => void) | undefined;
afterEach(() => close?.());

describe("live events", () => {
  it("are asked for with the key in a header, never in the address", async () => {
    const t = tracker();
    close = openStream(() => undefined, { fetcher: t.fetcher, token: async () => "the-key" });
    await until(() => t.calls.length === 1);
    expect(t.calls[0]!.url).toBe("/api/stream");
    expect(t.calls[0]!.headers["x-aitrack-token"]).toBe("the-key");
  });

  it("are put together however they are cut on the way", async () => {
    const t = tracker();
    const seen: string[][] = [];
    close = openStream((name, data) => seen.push([name, data]), { fetcher: t.fetcher, token: async () => "k" });
    await until(() => t.pipes.length === 1);
    // Every byte on its own: also in the middle of a letter.
    for (const b of bytes('event: hello\ndata: {}\n\n: ping\n\nevent: activity\ndata: {"title":"Şema ağı"}\n\n')) t.pipes[0]!.enqueue(new Uint8Array([b]));
    t.pipes[0]!.enqueue(bytes("event: run\ndata: 1\n\nevent: changed\ndata: 2\n\nevent: half\nda"));
    await until(() => seen.length === 4);
    expect(seen).toEqual([["hello", "{}"], ["activity", '{"title":"Şema ağı"}'], ["run", "1"], ["changed", "2"]]);
  });

  it("connect again after a break, and stop when closed", async () => {
    const t = tracker();
    let down = 0;
    const seen: string[] = [];
    const end = openStream((name) => seen.push(name), { fetcher: t.fetcher, token: async () => "k", againMs: 10, onDown: () => (down += 1) });
    await until(() => t.pipes.length === 1);
    t.pipes[0]!.close();
    await until(() => t.pipes.length === 2);
    t.pipes[1]!.error(new Error("the tracker went away"));
    await until(() => t.pipes.length === 3);
    expect(down).toBe(2);
    t.pipes[2]!.enqueue(bytes("event: hello\ndata: {}\n\n"));
    await until(() => seen.length === 1);
    end();
    await new Promise((r) => setTimeout(r, 50));
    expect(t.calls.length).toBe(3);
    expect(down).toBe(2);
  });

  it("wait longer after a refused key, and ask for the key anew", async () => {
    const t = tracker([401]);
    const keys = ["old", "new"];
    close = openStream(() => undefined, { fetcher: t.fetcher, token: async () => keys.shift() ?? null, againMs: 1, refusedMs: 80 });
    await until(() => t.pipes.length === 1);
    expect(t.calls.map((c) => c.headers["x-aitrack-token"])).toEqual(["old", "new"]);
    expect(t.calls[1]!.at - t.calls[0]!.at).toBeGreaterThanOrEqual(75);
  });
});

describe("a page without the key", () => {
  const page = (lang: Lang, inApp: boolean) => renderToStaticMarkup(createElement(I18nContext.Provider, { value: { t: translator(lang), lang } }, createElement(Locked, { inApp })));

  it("says what to do, in both languages", () => {
    for (const lang of ["en", "tr"] as const) {
      const browser = page(lang, false);
      expect(browser).toContain("`aitrack serve`");
      expect(browser).toContain("#token=");
      // In the app there is no link to open.
      expect(page(lang, true)).not.toContain("aitrack serve");
    }
    expect(page("tr", false)).toContain("Bu sayfanın anahtarı yok");
  });
});
