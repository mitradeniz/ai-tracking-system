import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startCounter, STUCK, until } from "./hub.ts";

/** What stands between the app and the hub in the tests (startCounter). Here a hub that only notes what reaches it. */
describe("a request that is held back on its way to the hub", () => {
  let hub: Server;
  let between: Awaited<ReturnType<typeof startCounter>>;
  let came: Array<{ what: string; body: string }>;
  let release: () => void;

  beforeEach(async () => {
    came = [];
    hub = createServer((req, res) => {
      const parts: Buffer[] = [];
      const one = { what: `${req.method} ${req.url}`, body: "(not all of it)" };
      came.push(one);
      req.on("data", (d: Buffer) => parts.push(d)).on("end", () => {
        one.body = Buffer.concat(parts).toString("utf8");
        res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
      });
    });
    await new Promise<void>((r) => hub.listen(0, "127.0.0.1", r));
    between = await startCounter(`http://127.0.0.1:${(hub.address() as AddressInfo).port}`);
    const door = new Promise<void>((r) => (release = r));
    between.state.hold = (at) => (at === "PUT /held" ? door : undefined);
  });
  afterEach(() => {
    release();
    between.stop();
    hub.closeAllConnections();
    hub.close();
  });
  const put = (at: string, body: string, signal?: AbortSignal) => fetch(`${between.url}${at}`, { method: "PUT", body, signal });

  it.each([["a small one", 20], ["one that comes in many pieces", 3_000_000]])("gets there late, and with all that is in it: %s", async (_, size) => {
    const body = "é".repeat(size / 2);
    const answer = put("/held", body, AbortSignal.timeout(4000)).then((r) => r.json(), (e: Error) => e.name);
    await until(() => between.asked.includes("PUT /held"), STUCK);
    // Time enough for the whole of it to come here. Another one passes it meanwhile.
    expect((await put("/other", "x")).status).toBe(200);
    await new Promise((r) => setTimeout(r, 200));
    expect(came).toEqual([{ what: "PUT /other", body: "x" }]);
    release();
    expect(await answer).toEqual({ ok: true });
    expect(came.map((c) => [c.what, c.body === body])).toEqual([["PUT /other", false], ["PUT /held", true]]);
    expect(between.sent()).toBe(`x${body}`);
  });

  it("does not get there at all, not without its content either, when whoever sent it has given up", async () => {
    const gone = new AbortController();
    const answer = put("/held", "word", gone.signal).catch((e: Error) => e.name);
    await until(() => between.asked.includes("PUT /held"), STUCK);
    gone.abort();
    expect(await answer).toBe("AbortError");
    await new Promise((r) => setTimeout(r, 200));
    release();
    expect((await put("/other", "x")).status).toBe(200);
    await new Promise((r) => setTimeout(r, 200));
    expect(came.map((c) => c.what)).toEqual(["PUT /other"]);
  });
});
