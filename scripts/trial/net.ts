/** The ways between the devices and the hub: a road that can be slow, broken or silent, and a hub that sends commands twice. */

import { createServer as createHttpServer, request } from "node:http";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";

/** Everything that goes over it, whatever it is: as a network would. */
export class Road {
  /** How long each piece takes to arrive (ms), and how many bytes a second go in each direction. */
  delay = 0;
  rate = Infinity;
  /** "cut": connections break and none is made. "frozen": nothing arrives, and nobody is told; it goes on after "open". */
  private mode: "open" | "cut" | "frozen" = "open";
  private readonly pairs = new Set<Pair>();
  private readonly free = { up: 0, down: 0 };
  bytes = { up: 0, down: 0 };

  private constructor(private readonly server: ReturnType<typeof createServer>) {}

  static async to(url: string): Promise<Road> {
    const { hostname, port } = new URL(url);
    const server = createServer();
    const road = new Road(server);
    server.on("connection", (near) => {
      if (road.mode === "cut") return void near.destroy();
      const pair = new Pair(road, near, connect(Number(port), hostname));
      road.pairs.add(pair);
      pair.ended = () => road.pairs.delete(pair);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    return road;
  }

  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  cut(): void {
    this.mode = "cut";
    for (const p of [...this.pairs]) p.break();
  }

  freeze(): void {
    this.mode = "frozen";
  }

  open(): void {
    this.mode = "open";
    for (const p of this.pairs) p.go();
  }

  /** The connections there are now never bring anything again, and nobody is told; new ones work. */
  lose(): void {
    for (const p of this.pairs) p.lost = true;
  }

  get frozen(): boolean {
    return this.mode === "frozen";
  }

  /** When a piece of this size has gone over the road. */
  due(way: "up" | "down", size: number): number {
    this.bytes[way] += size;
    const start = Math.max(Date.now(), this.free[way]);
    this.free[way] = start + (size / this.rate) * 1000;
    return this.free[way] + this.delay;
  }

  close(): void {
    this.cut();
    this.server.close();
  }
}

/** One connection over a road. */
class Pair {
  lost = false;
  ended = () => undefined as unknown;
  private readonly ways: Array<() => void> = [];

  constructor(
    private readonly road: Road,
    private readonly near: Socket,
    private readonly far: Socket,
  ) {
    this.carry(near, far, "up");
    this.carry(far, near, "down");
    for (const s of [near, far]) {
      s.setNoDelay(true);
      // A connection that was lost ends on one side only: the other is not told.
      s.on("error", () => (this.lost ? undefined : this.break()));
      s.on("close", () => (this.lost ? undefined : this.break()));
    }
  }

  private carry(from: Socket, to: Socket, way: "up" | "down"): void {
    const waiting: Array<{ piece: Buffer | null; at: number }> = [];
    let timer: NodeJS.Timeout | undefined;
    const go = () => {
      clearTimeout(timer);
      while (waiting.length && !this.road.frozen && !this.lost) {
        const { piece, at } = waiting[0]!;
        const wait = at - Date.now();
        if (wait > 0) {
          timer = setTimeout(go, wait);
          return;
        }
        waiting.shift();
        if (piece) to.write(piece);
        else to.end();
      }
      if (waiting.length < 16 && !this.lost) from.resume();
    };
    from.on("data", (all: Buffer) => {
      // Small pieces, so that a slow road is slow all the way and not in jumps.
      const size = Math.max(512, Math.min(16_384, Math.ceil(this.road.rate / 10)));
      for (let i = 0; i < all.length; i += size) {
        const piece = all.subarray(i, i + size);
        waiting.push({ piece, at: this.road.due(way, piece.length) });
      }
      if (waiting.length >= 16) from.pause();
      go();
    });
    from.on("end", () => {
      waiting.push({ piece: null, at: 0 });
      go();
    });
    this.ways.push(go);
  }

  go(): void {
    for (const go of this.ways) go();
  }

  break(): void {
    this.near.destroy();
    this.far.destroy();
    this.ended();
  }
}

/** A hub that gives each command twice, and the last ones once more to whoever connects again: what a hub in the wrong hands could do. */
export async function doublingHub(hub: string) {
  const commands: string[] = [];
  let given = 0;
  const server = createHttpServer((req, res) => {
    const on = request(new URL(req.url ?? "/", hub), { method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      if (!req.url?.startsWith("/v1/stream")) return void r.pipe(res);
      for (const c of commands) {
        res.write(c);
        given += 1;
      }
      let rest = "";
      r.setEncoding("utf8");
      r.on("data", (text: string) => {
        rest += text;
        for (let end = rest.indexOf("\n\n"); end >= 0; end = rest.indexOf("\n\n")) {
          const event = rest.slice(0, end + 2);
          rest = rest.slice(end + 2);
          res.write(event);
          if (!event.startsWith("event: command\n")) continue;
          given += 2;
          commands.push(event);
          res.write(event);
        }
      });
      r.on("end", () => res.end());
    });
    on.on("error", () => res.destroy());
    res.on("close", () => on.destroy());
    req.pipe(on);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    /** How often a command went to the computer. */
    given: () => given,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
