/**
 * Lanes: work of one lane goes one after the other, in the order it came, and work of different lanes at the same time.
 * Something that takes long holds up its own lanes only. A lane is a name; it is there as long as something is in it.
 */
export class Lanes {
  private readonly tails = new Map<string, Promise<unknown>>();

  /** Settles when all that is in these lanes now is over; undefined when nothing is. It never fails. */
  tail(names: string[]): Promise<unknown> | undefined {
    const ahead = names.flatMap((n) => this.tails.get(n) ?? []);
    return ahead.length ? Promise.all(ahead) : undefined;
  }

  /** What comes into these lanes from now on waits for this too. */
  hold(names: string[], work: Promise<unknown>): void {
    for (const n of names) {
      const tail: Promise<unknown> = Promise.allSettled([this.tails.get(n), work]).then(() => {
        if (this.tails.get(n) === tail) this.tails.delete(n);
      });
      this.tails.set(n, tail);
    }
  }

  /** Does the work once all that is ahead in its lanes is over, at once when nothing is. "after": lanes it waits for and does not hold up. */
  enter<T>(names: string[], work: (waited: boolean) => Promise<T>, after: string[] = []): Promise<T> {
    const ahead = this.tail([...names, ...after]);
    const done = ahead ? ahead.then(() => work(true)) : work(false);
    this.hold(names, done);
    return done;
  }
}
