/**
 * Tasks for chats on other computers (docs/cloud/protocol.md, "A task for another computer"). The computer that manages
 * a project asks another one to begin a ready task that no chat here can take now; that one decides by its own settings
 * and answers.
 *
 * A task runs on one computer at a time. So it is written down here before it is sent, and from then on it goes to
 * nobody else, and to no chat here, until the other computer said that it does not take it, or its events show what
 * became of it. An answer that does not come frees nothing: the other computer may have begun and gone off. Only the
 * same one is asked again, or the person takes the task back.
 */

import { existsSync } from "node:fs";
import { CLOCK_SKEW_MS, readTakeAnswer, type AwayWait, type PlaceWhy, type TakeArgs } from "@aitrack/core";
import type { CommandOutcome } from "./node.ts";
import { readJson, writeSecretJson } from "./trust.ts";

/** A task that a chat on another computer may begin. "at": only that one, as its chat has the task already. */
export interface Wish extends TakeArgs {
  at?: string;
  /** It needs the person's sign-ins. */
  main?: true;
  /** While the computers work together: the one it is for, and why that one. */
  to?: string;
  why?: PlaceWhy;
}

/** A task that was sent. */
interface Sent extends TakeArgs {
  to: string;
  /** The command's id, and until when the other computer may still take it. */
  jti?: string;
  until: number;
  /** It said yes: the event that says so is on its way. */
  event?: string;
  why?: PlaceWhy;
}

/** What the project's own computer knows and does. */
export interface Shop {
  /**
   * The ready tasks that no chat here can take now, in the order they are given out; while the computers work together,
   * those that are for another one now. "asked": the person asks, so also when nothing goes out by itself.
   */
  wanted(key: string, asked?: boolean): Wish[];
  /** The ones of which it is said why no other computer has them. Left out: those that are wanted. */
  waiting?(key: string): Wish[];
  /** Whether this one can still go, to that computer when it is for it alone: nobody here has begun it meanwhile, nor one in its way. Asked in the same moment it is written down. */
  free(key: string, task: string, to?: string): boolean;
  /** Whether there is news of a task that was sent: this event, or that it is not ready any more. */
  settled(key: string, task: string, event?: string): boolean;
  /** It began on another computer; "why": why there, when that is known. */
  began(key: string, task: string, to: string, why?: PlaceWhy): Promise<void>;
  /** A task that was sent is not waited for any more. When no other computer took it, a chat here may have it. */
  back(key: string): void;
  /** Where a chat worked last. */
  lastAt(key: string, chat: string): string | undefined;
}

export interface Line {
  /** This computer manages the project and is connected. */
  ready(project: string): boolean;
  connected(): boolean;
  computers(): string[];
  /** The person does not trust that computer any more. */
  gone(kid: string): boolean;
  /** Known to be off, as of the last look. */
  off(kid: string): boolean;
  /**
   * Sends a command and gives the answer that the other computer signed; null when none came while it could still be
   * taken. "before" runs before it goes out, with its id and the time until which it may be taken. Fails only when
   * nothing went out.
   */
  ask(to: string, project: string, action: "ping" | "task.take", args: TakeArgs | undefined, life: number, before?: (jti: string, until: number) => Promise<void>): Promise<CommandOutcome | null>;
  /** The answer to a command of an earlier start, when it is there now. */
  answer(to: string, jti: string): Promise<CommandOutcome | null>;
}

/** What comes of it within this time; undefined when nothing does. */
export const wait = <T>(work: Promise<T>, ms: number): Promise<T | undefined> => {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise<undefined>((done) => (timer = setTimeout(() => done(undefined), ms)))]).finally(() => clearTimeout(timer));
};

export class Offers {
  /**
   * How long a command may be taken; how long an answer is waited for, and how long it says that a computer is there;
   * when one that said no is asked again, at first and at most.
   */
  readonly times = { life: 60_000, pong: 8_000, answer: 20_000, there: 10_000, again: 60_000, most: 300_000 };
  /** By project and task. */
  private sent: Record<string, Record<string, Sent>> = {};
  /** What a computer said last: of a chat, or of the tasks only the main computer takes. */
  private readonly said = new Map<string, AwayWait & { at: number; for: number }>();
  /** When a computer last answered. */
  private readonly heard = new Map<string, number>();
  /** Those whose answer this start of the app waits for. */
  private readonly waiting = new Set<Sent>();
  private readonly turn = new Map<string, Promise<unknown>>();
  private readonly due = new Set<string>();
  private stopped = false;
  /** What the person sees of a project, and what was said of a failure last. */
  private readonly shown = new Map<string, string>();
  private failed = "";

  constructor(
    private readonly file: string,
    private readonly shop: Shop,
    private readonly line: Line,
    private readonly log: (message: string) => void = () => undefined,
    /** What the person sees of it is not the same any more. */
    private readonly changed: () => void = () => undefined,
  ) {}

  async load(): Promise<this> {
    const sent = await readJson<typeof this.sent | null | undefined>(this.file, undefined);
    if (sent && typeof sent === "object") this.sent = sent;
    else if (sent === null || existsSync(this.file)) this.log(`cloud: the list of tasks sent to other computers (${this.file}) cannot be read; whether one of them began is known only from the other computer's news`);
    return this;
  }

  stop(): void {
    this.stopped = true;
  }

  private save(): Promise<void> {
    return this.stopped ? Promise.resolve() : writeSecretJson(this.file, this.sent, true);
  }

  /** Whether any task was sent of which that is not known. */
  get any(): boolean {
    return Object.keys(this.sent).length > 0;
  }

  /** The computer a task was sent to, while it is not known what became of it. */
  to(project: string, task: string): string | undefined {
    return this.sent[project]?.[task]?.to;
  }

  /** Whether a computer may still begin a task at this one's word. One that did is on the hub, for whoever manages the project next. */
  open(project: string): boolean {
    return Object.values(this.sent[project] ?? {}).some((s) => s.event === undefined && Date.now() <= s.until);
  }

  /** Why ready tasks wait for another computer, by task. */
  waits(key: string, project: string): Record<string, AwayWait[]> {
    const out: Record<string, AwayWait[]> = {};
    for (const s of Object.values(this.sent[project] ?? {})) out[s.task] = [{ computer: s.to, why: s.event ? "sent" : "asked" }];
    const others = this.line.computers();
    if (!others.length) return out;
    for (const w of this.shop.waiting?.(key) ?? this.shop.wanted(key)) {
      if (out[w.task]) continue;
      if (!this.line.connected()) out[w.task] = [{ why: "hub" }];
      else {
        const said = this.places(key, w).flatMap((kid) => this.word(project, w, kid) ?? []);
        if (said.length) out[w.task] = said.map(({ computer, why, until }) => ({ computer, why, ...(until && { until }) }));
      }
    }
    return out;
  }

  /** The computers a task may go to: first where its chat worked last. */
  private places(key: string, w: Wish): string[] {
    const all = this.line.computers();
    if (w.at ?? w.to) return all.filter((kid) => kid === (w.at ?? w.to));
    const last = this.shop.lastAt(key, w.chat);
    return [...all.filter((kid) => kid === last), ...all.filter((kid) => kid !== last)];
  }

  private placeOf = (project: string, w: Wish, kid: string, why?: AwayWait["why"]) => (why === "main" ? `${kid}\n${project}\nmain` : why === "off" || why === "load" ? kid : why === "paths" ? `${kid}\n${project}\n${w.chat}\n${w.task}` : `${kid}\n${project}\n${w.chat}`);

  /** What a computer said last about such a task. */
  private word(project: string, w: Wish, kid: string) {
    return this.said.get(kid) ?? (w.main ? this.said.get(this.placeOf(project, w, kid, "main")) : undefined) ?? this.said.get(this.placeOf(project, w, kid)) ?? this.said.get(this.placeOf(project, w, kid, "paths"));
  }

  /** Whether a computer may be asked for such a task now: it did not just say no, and its chat was not sent another one. */
  may(project: string, w: Wish, kid: string): boolean {
    const word = this.word(project, w, kid);
    return (!word || performance.now() - word.at >= word.for) && !Object.values(this.sent[project] ?? {}).some((s) => s.chat === w.chat && s.to === kid);
  }

  /** The tasks that were sent and are not known to be anywhere yet, and to whom. */
  under(project: string): Array<{ task: string; computer: string }> {
    return Object.values(this.sent[project] ?? {}).map((s) => ({ task: s.task, computer: s.to }));
  }

  private note(project: string, w: Wish, kid: string, why: AwayWait["why"], until?: string): AwayWait {
    const place = this.placeOf(project, w, kid, why);
    const before = this.said.get(place);
    // The same no again and again is asked for less and less often, but whether it is on.
    const wait = before?.why === why && why !== "off" ? Math.min(before.for * 2, this.times.most) : this.times.again;
    const word = { computer: kid, why, ...(until && { until }) };
    this.said.set(place, { ...word, at: performance.now(), for: wait });
    return word;
  }

  /** Something happened on another computer: what it said before may not be so any more. */
  news(kid: string): void {
    for (const place of [...this.said.keys()]) if (place === kid || place.startsWith(`${kid}\n`)) this.said.delete(place);
  }

  /** One thing after the other in a project. */
  private inTurn<T>(project: string, work: () => Promise<T>): Promise<T> {
    const next = (this.turn.get(project) ?? Promise.resolve()).catch(() => undefined).then(work);
    this.turn.set(project, next);
    return next;
  }

  /** Looks what can go to another computer now. Asked again while it looks, it looks once more. */
  async look(key: string, project: string): Promise<void> {
    if (this.due.has(project)) return;
    this.due.add(project);
    await this.inTurn(project, async () => {
      this.due.delete(project);
      if (this.stopped) return;
      await this.settle(key, project);
      if (!this.line.ready(project)) return;
      await this.askAgain(key, project);
      // Looked up anew after each that went: then its chat has no room, and others may be next.
      const asked = new Set<string>();
      for (let next = this.next(key, project, asked); next && !this.stopped && this.line.ready(project); next = this.next(key, project, asked)) {
        asked.add(`${next.w.task}\n${next.kid}`);
        await this.offer(key, project, next.w, next.kid);
      }
      this.failed = "";
    }).catch((e: Error) => {
      if (e.message !== this.failed) this.log(`cloud: a task could not be sent to another computer: ${e.message}`);
      this.failed = e.message;
    });
    this.show(key, project);
  }

  private show(key: string, project: string): void {
    const now = JSON.stringify(this.waits(key, project));
    if (now !== (this.shown.get(project) ?? "{}")) this.changed();
    this.shown.set(project, now);
  }

  private next(key: string, project: string, asked: ReadonlySet<string>): { w: Wish; kid: string } | undefined {
    const out = Object.values(this.sent[project] ?? {});
    for (const w of this.shop.wanted(key)) {
      // While the computers work together, a chat may be asked for on each of them.
      if (out.some((s) => s.task === w.task || (s.chat === w.chat && (!w.to || s.to === w.to)))) continue;
      for (const kid of this.places(key, w)) {
        const word = this.word(project, w, kid);
        if (asked.has(`${w.task}\n${kid}`) || (word && performance.now() - word.at < word.for)) continue;
        return { w, kid };
      }
    }
    return undefined;
  }

  /** The person asks for it: every computer that may take it is asked now, whatever it said before. */
  send(key: string, project: string, task: string, chat?: string): Promise<{ to?: string; waits: AwayWait[] }> {
    return this.inTurn(project, async () => {
      await this.settle(key, project);
      const waits: AwayWait[] = [];
      for (const w of this.shop.wanted(key, true).filter((x) => x.task === task && (chat === undefined || x.chat === chat))) {
        for (const kid of this.places(key, w)) {
          if (this.stopped || !this.line.ready(project)) break;
          const r = await this.offer(key, project, w, kid);
          if (r === "gone") return { waits };
          if (r === "sent") return { to: kid, waits };
          waits.push(r);
          // Nobody else is asked while this one may have begun.
          if (r.why === "asked") return { waits };
        }
      }
      return { waits };
    }).finally(() => this.show(key, project));
  }

  /** Whether a computer is there now, by its own answer. */
  private async alive(project: string, kid: string): Promise<"yes" | "off" | "refused"> {
    if (performance.now() - (this.heard.get(kid) ?? -Infinity) < this.times.there) return "yes";
    const pong = await wait(this.line.ask(kid, project, "ping", undefined, this.times.pong).catch(() => null), this.times.pong);
    if (!pong) return "off";
    this.said.delete(kid);
    if (!pong.ok) return "refused";
    this.heard.set(kid, performance.now());
    return "yes";
  }

  private async offer(key: string, project: string, w: Wish, kid: string): Promise<"sent" | "gone" | AwayWait> {
    const there = await this.alive(project, kid);
    if (there !== "yes") {
      const word = this.note(project, w, kid, there);
      // It was for that one alone: now another computer may have it, or this one.
      if (w.to) this.shop.back(key);
      return word;
    }
    if (this.stopped || !this.line.ready(project) || this.to(project, w.task) || !this.shop.free(key, w.task, w.to)) return "gone";
    // From here on nobody else gets it. Written down before it goes: a restart does not forget it.
    const sent: Sent = { task: w.task, chat: w.chat, to: kid, until: Number.MAX_SAFE_INTEGER, ...(w.why && { why: w.why }) };
    (this.sent[project] ??= {})[w.task] = sent;
    this.changed();
    return this.go(key, project, w, sent);
  }

  private async go(key: string, project: string, w: Wish, sent: Sent): Promise<"sent" | AwayWait> {
    // Asked before: it may have begun by that, whatever becomes of this one.
    const again = sent.jti !== undefined;
    this.waiting.add(sent);
    const answer = this.line
      .ask(sent.to, project, "task.take", { task: w.task, chat: w.chat }, this.times.life, async (jti, until) => {
        Object.assign(sent, { jti, until });
        await this.save();
      })
      .finally(() => this.waiting.delete(sent))
      .then(
        (outcome) => this.answered(key, project, w, sent, outcome),
        async (e: Error) => {
          // Nothing went out.
          if (!again) await this.drop(key, project, sent);
          throw e;
        },
      );
    const r = await wait(answer, this.times.answer);
    // A later answer still counts, and is seen to when it comes.
    if (r === undefined) answer.then(() => this.show(key, project), () => undefined);
    return r ?? { computer: sent.to, why: "asked" };
  }

  private async answered(key: string, project: string, w: Wish, sent: Sent, outcome: CommandOutcome | null): Promise<"sent" | AwayWait> {
    if (!outcome) return { computer: sent.to, why: "asked" };
    this.heard.set(sent.to, performance.now());
    const said = readTakeAnswer(outcome.ok, outcome.detail);
    if (outcome.ok) {
      // A yes in words this version does not know is one all the same: its events tell the rest.
      if (this.sent[project]?.[sent.task] === sent) {
        if (said && "event" in said) sent.event = said.event;
        await this.save();
        await this.shop.began(key, sent.task, sent.to, sent.why);
        await this.settle(key, project);
      }
      return "sent";
    }
    const no = said && "why" in said ? said : { why: outcome.code === "invalid" ? ("old" as const) : outcome.code === "elsewhere" ? ("apart" as const) : ("refused" as const) };
    const word = this.note(project, w, sent.to, no.why, "until" in no ? no.until : undefined);
    await this.drop(key, project, sent);
    return word;
  }

  /**
   * The one that has not answered: its answer may have come while this app was closed. When it can no longer take the
   * command, it is asked once more, if it is there: it has the task, begins it now, or says no.
   */
  private async askAgain(key: string, project: string): Promise<void> {
    for (const s of Object.values(this.sent[project] ?? {})) {
      if (this.stopped || this.waiting.has(s)) continue;
      const w = this.shop.wanted(key).find((x) => x.task === s.task && x.chat === s.chat) ?? s;
      const late = s.jti !== undefined && s.event === undefined ? await this.line.answer(s.to, s.jti).catch(() => null) : null;
      if (late) await this.answered(key, project, w, s, late);
      else if (Date.now() > s.until && !this.line.off(s.to) && (await this.alive(project, s.to)) === "yes" && this.sent[project]?.[s.task] === s) await this.go(key, project, w, s);
    }
  }

  /** Lets go of what is known by now: the board says where it is, or that computer is not one of the person's any more. */
  private async settle(key: string, project: string): Promise<void> {
    for (const s of Object.values(this.sent[project] ?? {})) {
      if (this.shop.settled(key, s.task, s.event) || (this.line.gone(s.to) && Date.now() > s.until)) await this.drop(key, project, s);
    }
  }

  private async drop(key: string, project: string, s: Sent): Promise<void> {
    const all = this.sent[project];
    if (all?.[s.task] !== s) return;
    delete all[s.task];
    if (!Object.keys(all).length) delete this.sent[project];
    await this.save().finally(() => this.shop.back(key));
  }

  /** The person takes a task back that nobody answered for. */
  async takeBack(key: string, project: string, task: string): Promise<void> {
    const s = this.sent[project]?.[task];
    if (!s) return;
    await this.drop(key, project, s);
    this.show(key, project);
  }
}

/** Until when another computer may take a command that is valid until "exp": its clock may be behind this one's. */
export const takenUntil = (exp: number): number => exp + CLOCK_SKEW_MS;
