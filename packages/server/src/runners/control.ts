import { runProgram, terminalAppName } from "./terminal.ts";

/**
 * Whether macOS lets this app control the terminal app (Privacy & Security → Automation), which bringing a window to the
 * front needs. macOS asks the person once, in a box on this Mac's screen, and holds up whatever was asked of the terminal
 * until they answer. The app never answers for them: it only has the box come at a good time, and says that it waits.
 */

/** What macOS says without asking anybody. "closed": it does not say while that app is not open. */
export type Allowed = "yes" | "asks" | "refused" | "closed" | "unknown";
/** What stands in the way: the person has not answered yet, or said no. */
export type ControlNote = "asking" | "refused";

export class NotAllowed extends Error {
  constructor(readonly why: ControlNote) {
    super(why === "asking" ? "macOS asks the person first" : "macOS does not allow it");
  }
}

/** Looks the permission up and asks nobody (the last argument, "askUserIfNeeded", is false). */
const LOOK = `function run(argv) {
  ObjC.import("Foundation");
  ObjC.bindFunction("AEDeterminePermissionToAutomateTarget", ["int", ["void *", "unsigned int", "unsigned int", "bool"]]);
  const target = $.NSAppleEventDescriptor.descriptorWithBundleIdentifier(argv[0]);
  return String($.AEDeterminePermissionToAutomateTarget(target.aeDesc, 0x2a2a2a2a, 0x2a2a2a2a, false));
}`;
const SAID: Record<string, Allowed> = { "0": "yes", "-1744": "asks", "-1743": "refused", "-600": "closed" };

/** The box stays for as long as the person needs; what is asked changes nothing in the terminal app. */
const ASK_S = 300;
const ASK = (bundle: string) => `with timeout of ${ASK_S} seconds
  tell application id "${bundle}" to count windows
end timeout`;

/** The terminal apps that are asked for a window, and so need the permission; the others are only opened. */
export function controlled(app: string | undefined): string | null {
  const name = terminalAppName(app);
  return /^terminal$/i.test(name) ? "com.apple.Terminal" : /^iterm/i.test(name) ? "com.googlecode.iterm2" : null;
}

/** What is asked of macOS (tests: a stand-in, so that no box comes). */
export interface Mac {
  look(bundle: string): Promise<Allowed>;
  /** Has macOS ask the person, when it does not know yet. Ends when they answered. */
  ask(bundle: string): Promise<unknown>;
  /** Opens the terminal app without bringing it to the front. */
  open(bundle: string): Promise<unknown>;
}

export const thisMac = (run: typeof runProgram = runProgram): Mac => ({
  look: async (bundle) => {
    try {
      return SAID[(await run("osascript", ["-l", "JavaScript", "-e", LOOK, bundle], 5000)).trim()] ?? "unknown";
    } catch {
      return "unknown";
    }
  },
  ask: (bundle) => run("osascript", ["-e", ASK(bundle)], (ASK_S + 10) * 1000),
  open: (bundle) => run("open", ["-g", "-j", "-b", bundle], 10_000),
});

const sleep = (ms: number) =>
  new Promise<void>((r) => {
    setTimeout(r, ms).unref?.();
  });

export class TerminalControl {
  private readonly notes = new Map<string, ControlNote>();
  /** Terminal apps macOS is asking about now: one box at a time. */
  private readonly asked = new Set<string>();
  private readonly known = new Set<string>();
  private timer: NodeJS.Timeout | undefined;
  private closed = false;
  private wait = 0;

  constructor(
    /** Something changed in what "note" gives. */
    private readonly changed: () => void,
    private readonly mac: Mac = thisMac(),
    /** How long what is asked of the terminal may take before macOS is looked at, and between two looks while something stands in the way. */
    private readonly ms = { answer: 4000, opens: 500, look: 5000, lookMost: 300_000 },
  ) {}

  /** What stands in the way of controlling this terminal app, as far as it is known. */
  note(app: string | undefined): ControlNote | undefined {
    const bundle = controlled(app);
    return bundle ? this.notes.get(bundle) : undefined;
  }

  /** The person is at this Mac and just chose Terminal windows: macOS asks them now, not when they are away with the phone. */
  async ask(app: string | undefined): Promise<void> {
    const bundle = controlled(app);
    if (!bundle || this.asked.has(bundle) || this.known.has(bundle)) return;
    this.asked.add(bundle);
    try {
      let now = await this.mac.look(bundle);
      if (now === "closed") {
        await this.mac.open(bundle);
        for (let i = 0; i < 20 && now === "closed" && !this.closed; i += 1) {
          await sleep(this.ms.opens);
          now = await this.mac.look(bundle);
        }
      }
      this.heard(bundle, now);
      if (now !== "asks" || this.closed) return;
      await this.mac.ask(bundle);
      this.heard(bundle, "yes");
    } catch {
      // Refused, not answered, or no such app: the look below says which.
    } finally {
      this.asked.delete(bundle);
      await this.look(bundle);
    }
  }

  /**
   * Does something with the terminal app ("work"), and does not wait for the person to answer macOS: NotAllowed then.
   * What was begun goes on, so the window still comes to the front when they allow it soon.
   */
  async during<T>(app: string, work: () => Promise<T>): Promise<T> {
    const bundle = controlled(app);
    if (!bundle) return work();
    const before = await this.mac.look(bundle);
    this.heard(bundle, before);
    if (before === "yes") return work();
    if (before === "refused") throw new NotAllowed("refused");
    if (this.asked.has(bundle)) throw new NotAllowed("asking");
    this.asked.add(bundle);
    const doing = work();
    const over = doing
      .then(
        () => true,
        () => false,
      )
      .then(async (did) => {
        this.asked.delete(bundle);
        if (did) this.heard(bundle, "yes");
        else await this.look(bundle);
      });
    if (await Promise.race([over.then(() => true), sleep(this.ms.answer).then(() => false)])) {
      return doing.catch((e) => {
        throw this.notes.has(bundle) ? new NotAllowed(this.notes.get(bundle)!) : e;
      });
    }
    const now = await this.mac.look(bundle);
    // Allowed just now: the terminal app is only slow.
    if (now === "yes") {
      this.heard(bundle, now);
      return doing;
    }
    this.heard(bundle, now === "refused" ? now : "asks");
    throw new NotAllowed(now === "refused" ? "refused" : "asking");
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
  }

  private async look(bundle: string): Promise<void> {
    this.heard(bundle, await this.mac.look(bundle));
  }

  private heard(bundle: string, said: Allowed): void {
    if (this.closed) return;
    const before = this.notes.get(bundle);
    if (said === "yes") {
      this.known.add(bundle);
      this.notes.delete(bundle);
    } else if (said === "asks" || said === "refused") {
      this.known.delete(bundle);
      this.notes.set(bundle, said === "asks" ? "asking" : said);
    }
    if (this.notes.get(bundle) === before) return;
    this.changed();
    this.wait = this.ms.look;
    this.lookAgain();
  }

  /** The person may allow it in System Settings, which tells nobody: looked up now and then, less and less often. */
  private lookAgain(): void {
    clearTimeout(this.timer);
    if (this.closed || !this.notes.size) return;
    this.timer = setTimeout(() => {
      void Promise.all([...this.notes.keys()].map((b) => this.look(b))).finally(() => {
        this.wait = Math.min(this.wait * 1.5, this.ms.lookMost);
        this.lookAgain();
      });
    }, this.wait);
    this.timer.unref?.();
  }
}
