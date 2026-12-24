/**
 * What the other computers of a project did, taken from the hub into this one's board (docs/cloud/protocol.md,
 * "Events of other computers"). Only what a computer signed that the person trusts here as one: a phone, a device that
 * was taken out and the hub itself change nothing. An event has no text, so there is none to take.
 *
 * Each event names the one its computer sent before it. So a hub that leaves one out is found out, and it is asked for
 * again from where the row was whole. What the newest ones are, only the hub knows: it can hold those back.
 */

import { EVENT_SOURCES, EVENT_TYPES, ID_PATTERN, PHONE_LIMITS, type TrackEvent } from "@aitrack/core";
import type { HubReader, OpenedEvent } from "./content.ts";
import { isComputer, readJson, writeSecretJson, type TrustStore } from "./trust.ts";

/** Events of a computer that are not here: after its number "after", up to "upTo". They would stand between two places of the hub's. */
interface Gap {
  after: number;
  upTo: number;
  from: number;
  to: number;
}

/** How far this computer is with the events of another one. */
interface Sender {
  /** Its number of the newest one, and where that stands on the hub. */
  last: number;
  place: number;
  gaps?: Gap[];
  /** Events closed with a key that it did not give this computer: the places of the first and the last, by the key. */
  closed?: Record<string, [number, number]>;
}

/** How far this computer is with a project. */
interface Reading {
  /** Which hub, and whose log here: another one of either starts anew. */
  hub: string;
  key: string;
  /** Up to this place all is read, of these computers. */
  after: number;
  of: string[];
  from: Record<string, Sender>;
}

/** The hub is asked again for what is missing after this long, besides at once and with each connection. */
const ASK_AGAIN_MS = 3_600_000;

/** The event as this computer keeps it: the fields named here and no others, whatever else its writer put there. */
export function eventOf({ by, at, body }: Pick<OpenedEvent<unknown>, "by" | "at" | "body">, now = Date.now()): TrackEvent | null {
  const doc = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const name = (v: unknown) => (typeof v === "string" && v.length <= 80 && ID_PATTERN.test(v) ? v : undefined);
  const type = EVENT_TYPES.find((t) => t === doc.type);
  const [task, agent] = [name(doc.task), name(doc.agent)];
  if (!type || !task || typeof doc.id !== "string" || !/^[\w.:-]{1,128}$/.test(doc.id)) return null;
  // It did not happen after it was signed, nor after now: a wrong clock there puts nothing behind what comes later.
  const said = Date.parse(String(doc.ts));
  const ts = new Date(Math.min(Number.isNaN(said) ? at : said, at, now)).toISOString();
  const waitingFor = type === "blocked" && Array.isArray(doc.waitsFor) ? doc.waitsFor.slice(0, PHONE_LIMITS.waitsFor).flatMap((v) => name(v) ?? []) : [];
  return {
    id: doc.id,
    ts,
    task,
    ...(agent && { agent }),
    type,
    ...(waitingFor.length && { waitingFor }),
    // Not "ui" when it does not say: that is the person's own word.
    source: EVENT_SOURCES.find((s) => s === doc.source) ?? "http",
    origin: by,
  };
}

/** Notes that an event is here, and what is missing before it. Whether something is that was not before. */
export function follow(s: Sender, seq: number, prev: number | undefined, place: number): boolean {
  const newer = place > s.place;
  const opens = newer && prev !== undefined && prev > s.last && !s.gaps?.some((g) => seq > g.after && seq <= g.upTo);
  const gap = s.gaps?.find((g) => seq > g.after && seq <= g.upTo);
  if (gap) {
    const rest = [...(prev !== undefined && prev > gap.after ? [{ ...gap, upTo: prev }] : []), ...(seq < gap.upTo ? [{ ...gap, after: seq }] : [])];
    s.gaps = s.gaps!.flatMap((g) => (g === gap ? rest : [g]));
    if (!s.gaps.length) delete s.gaps;
  } else if (opens) (s.gaps ??= []).push({ after: s.last, upTo: prev, from: s.place, to: place });
  // Its numbers may begin anew: a computer sends all of its events again for one that could not open them (node.ts).
  if (newer) Object.assign(s, { last: seq, place });
  return opens;
}

export class Others {
  private saved: Record<string, Reading> | null = null;
  private stopped = false;
  /** When the hub was asked for what is missing in a project last. */
  private readonly asked = new Map<string, number>();
  /** What was said to be missing last. */
  private readonly said = new Map<string, string>();

  constructor(
    private readonly file: string,
    private readonly hub: string,
    private readonly reader: Pick<HubReader, "events" | "takeKeys" | "has">,
    private readonly trust: TrustStore,
    /** Puts events into the project's log; the ones it has already are left out there. */
    private readonly add: (key: string, events: TrackEvent[]) => Promise<unknown>,
    private readonly log: (message: string) => void = () => undefined,
  ) {}

  async load(): Promise<this> {
    this.saved ??= await readJson<Record<string, Reading>>(this.file, {});
    return this;
  }

  /** The other computers that the person trusts here. */
  computers(): string[] {
    return this.trust
      .list()
      .filter(isComputer)
      .map((k) => k.kid)
      .sort();
  }

  /** Those of them that did something in a project (its id on the hub, as everywhere here). */
  seen(project: string): string[] {
    const from = this.saved?.[project]?.from ?? {};
    return this.computers().filter((kid) => from[kid]);
  }

  /** Those of them of which events are missing here: not on the hub, or closed for this computer. */
  missing(project: string): string[] {
    const from = this.saved?.[project]?.from ?? {};
    // Closed ones before one that opened are in a gap, if they are missing at all.
    const lacks = (s: Sender) => Boolean(s.gaps?.length) || Object.values(s.closed ?? {}).some(([, last]) => last > s.place);
    return this.computers().filter((kid) => from[kid] && lacks(from[kid]));
  }

  /** Whether it is time to ask for missing events once more. */
  due(project: string): boolean {
    return this.gaps(project).length > 0 && performance.now() - (this.asked.get(project) ?? -Infinity) > ASK_AGAIN_MS;
  }

  private gaps(project: string): Gap[] {
    const r = this.saved?.[project];
    return (r?.of ?? []).flatMap((kid) => r!.from[kid]?.gaps ?? []);
  }

  /** There is a new connection: what is missing is asked for with the next look. */
  connected(): void {
    this.asked.clear();
  }

  /** The app closes, or goes to another hub: nothing more is written down of this one. */
  stop(): void {
    this.stopped = true;
  }

  /**
   * Reads what is new in a project ("key": its log here), one call at a time. Nothing is asked while no other
   * computer is trusted.
   */
  async take(key: string, project: string): Promise<void> {
    const all = (await this.load()).saved!;
    await this.trust.load();
    const of = this.computers();
    let r = all[project];
    if (r?.hub !== this.hub || r.key !== key) r = all[project] = { hub: this.hub, key, after: 0, of: [], from: {} };
    // One that is trusted since: what it did before that was passed over. One that is not any more counts as new later.
    if (of.some((kid) => !r.of.includes(kid))) r.after = 0;
    r.of = of;
    if (!of.length) return;
    await this.opened(project, r);
    for (;;) {
      const page = await this.read(key, project, r, r.after);
      if (r.after > 0 && page.end < r.after) {
        // The hub's numbers began anew: it was set up again, or an older copy of it was put back.
        r.after = 0;
        for (const s of Object.values(r.from)) {
          s.place = 0;
          delete s.closed;
          for (const g of s.gaps ?? []) Object.assign(g, { from: 0, to: page.end });
        }
        continue;
      }
      const more = page.last > r.after && page.last < page.end;
      r.after = page.last;
      await this.save();
      if (!more) break;
    }
    await this.askAgain(key, project, r);
    this.tell(project);
  }

  /** Events that were closed for this computer, and are not any more: reads on from the first of them. */
  private async opened(project: string, r: Reading): Promise<void> {
    const waiting = r.of.flatMap((kid) => Object.entries(r.from[kid]?.closed ?? {}).map(([id, [first]]) => ({ kid, id, first })));
    if (!waiting.length) return;
    await this.reader.takeKeys(project);
    for (const { kid, id, first } of waiting) {
      if (!(await this.reader.has(project, kid, id))) continue;
      r.after = Math.min(r.after, first - 1);
      delete r.from[kid]!.closed![id];
    }
  }

  /** One page of the project's events: what is in it goes into the log, and is noted. */
  private async read(key: string, project: string, r: Reading, after: number) {
    const page = await this.reader.events(project, after);
    if (this.stopped) throw new Error("the app is closing");
    const theirs = page.events.filter((e) => r.of.includes(e.by));
    // Into the log first: when that fails, or the app ends, they are read once more.
    await this.add(key, theirs.flatMap((e) => eventOf(e) ?? []));
    const sender = (kid: string) => (r.from[kid] ??= { last: 0, place: 0 });
    for (const e of theirs) {
      const { prev } = (e.body ?? {}) as { prev?: unknown };
      if (Number.isSafeInteger(e.seq) && follow(sender(e.by), e.seq, Number.isSafeInteger(prev) ? (prev as number) : undefined, e.place)) this.asked.delete(project);
    }
    for (const c of page.closed) {
      if (!r.of.includes(c.by)) continue;
      const closed = (sender(c.by).closed ??= {});
      const [first, last] = closed[c.key] ?? [c.place, c.place];
      closed[c.key] = [Math.min(first, c.place), Math.max(last, c.place)];
    }
    return page;
  }

  /** What is missing is asked for once more, from where the row was whole: at once, and every now and then. */
  private async askAgain(key: string, project: string, r: Reading): Promise<void> {
    if (!this.due(project)) return;
    this.asked.set(project, performance.now());
    for (const g of this.gaps(project)) {
      for (let after = g.from; after < g.to; ) {
        const { last } = await this.read(key, project, r, after);
        if (last <= after) break;
        after = last;
      }
    }
    await this.save();
  }

  private tell(project: string): void {
    const now = this.missing(project).map((kid) => this.trust.get(kid)?.name ?? "another computer").join(", ");
    if (now && now !== this.said.get(project)) this.log(`cloud: some of what ${now} did in ${project} is missing here: the hub does not have it, or it is closed for this computer. The board may be behind; it is asked for again by itself`);
    this.said.set(project, now);
  }

  private save(): Promise<void> {
    return this.stopped ? Promise.resolve() : writeSecretJson(this.file, this.saved);
  }
}
