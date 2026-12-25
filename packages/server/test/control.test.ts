import { afterEach, describe, expect, it } from "vitest";
import { controlled, NotAllowed, TerminalControl, thisMac, type Allowed, type Mac } from "../src/runners/control.ts";

const TERMINAL = "com.apple.Terminal";
const MS = { answer: 40, opens: 5, look: 20, lookMost: 60 };
const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i += 1) await new Promise((r) => setTimeout(r, 10));
  expect(check()).toBe(true);
};

/** A Mac whose person answers when the test says so. */
class FakeMac implements Mac {
  asked = 0;
  opened = 0;
  answered: Array<() => void> = [];
  constructor(public says: Allowed) {}
  look = async () => this.says;
  ask = () => {
    this.asked += 1;
    return this.box();
  };
  open = async () => {
    this.opened += 1;
    this.says = "asks";
  };
  /** What is asked of the terminal hangs until the person answers macOS. */
  box = () =>
    new Promise<string>((resolve, reject) => {
      this.answered.push(() => (this.says === "yes" ? resolve("shown") : reject(new Error("Not authorized to send Apple events to Terminal. (-1743)"))));
    });
  answer(says: Allowed) {
    this.says = says;
    for (const f of this.answered.splice(0)) f();
  }
}

describe("the permission to control the terminal app", () => {
  const open: TerminalControl[] = [];
  afterEach(() => open.splice(0).forEach((c) => c.close()));
  const made = (mac: Mac) => {
    let changes = 0;
    const control = new TerminalControl(() => void (changes += 1), mac, MS);
    open.push(control);
    return { control, changes: () => changes };
  };

  it("has macOS ask when the person chooses Terminal windows, once, and says that it waits", async () => {
    const mac = new FakeMac("asks");
    const { control, changes } = made(mac);
    void control.ask(undefined);
    void control.ask("Terminal");
    await until(() => control.note("Terminal") === "asking");
    expect(mac.asked).toBe(1);
    mac.answer("yes");
    await until(() => control.note("Terminal") === undefined);
    expect(changes()).toBe(2);
    await control.ask("Terminal");
    expect(mac.asked).toBe(1);
  });

  it("asks nobody when it is allowed, was refused, or that terminal app needs no permission", async () => {
    for (const says of ["yes", "refused"] as const) {
      const mac = new FakeMac(says);
      const { control } = made(mac);
      await control.ask("Terminal");
      expect(mac.asked).toBe(0);
      expect(control.note("Terminal")).toBe(says === "yes" ? undefined : "refused");
    }
    const mac = new FakeMac("asks");
    const { control } = made(mac);
    await control.ask("Warp");
    expect(await control.during("Warp", async () => "activated")).toBe("activated");
    expect([mac.asked, control.note("Warp"), controlled("Warp"), controlled("iTerm2")]).toEqual([0, undefined, null, "com.googlecode.iterm2"]);
  });

  it("opens the terminal app first when it is closed, as macOS says nothing about it then", async () => {
    const mac = new FakeMac("closed");
    const { control } = made(mac);
    void control.ask("Terminal");
    await until(() => mac.asked === 1);
    expect(mac.opened).toBe(1);
    mac.answer("refused");
    await until(() => control.note("Terminal") === "refused");
  });

  it("does not wait for the person: says that macOS asks, and the window still comes once they allow it", async () => {
    const mac = new FakeMac("asks");
    const { control } = made(mac);
    let shown = 0;
    const show = () => mac.box().then((r) => ((shown += 1), r));
    await expect(control.during("Terminal", show)).rejects.toEqual(new NotAllowed("asking"));
    // Asked again meanwhile: no second box.
    await expect(control.during("Terminal", show)).rejects.toEqual(new NotAllowed("asking"));
    expect(mac.answered).toHaveLength(1);
    expect(control.note("Terminal")).toBe("asking");
    mac.answer("yes");
    await until(() => shown === 1 && control.note("Terminal") === undefined);
  });

  it("says that it was refused, before asking and right after; allowed later in System Settings, the note goes by itself", async () => {
    const mac = new FakeMac("asks");
    const { control } = made(mac);
    const said = expect(control.during("Terminal", mac.box)).rejects.toEqual(new NotAllowed("refused"));
    await until(() => mac.answered.length === 1);
    mac.answer("refused");
    await said;
    let ran = false;
    await expect(control.during("Terminal", async () => (ran = true))).rejects.toEqual(new NotAllowed("refused"));
    expect(ran).toBe(false);
    mac.says = "yes";
    await until(() => control.note("Terminal") === undefined);
    expect(await control.during("Terminal", async () => "shown")).toBe("shown");
  });

  it("waits for a slow terminal app that it may control, and keeps other errors as they are", async () => {
    const mac = new FakeMac("yes");
    const { control } = made(mac);
    expect(await control.during("Terminal", () => new Promise((r) => setTimeout(() => r("shown"), 120)))).toBe("shown");
    await expect(control.during("Terminal", () => Promise.reject(new Error("out of windows")))).rejects.toThrow("out of windows");
    // Allowed within the first seconds.
    mac.says = "asks";
    const shown = control.during("Terminal", mac.box);
    await until(() => mac.answered.length === 1);
    mac.says = "yes";
    setTimeout(() => mac.answer("yes"), 80);
    expect(await shown).toBe("shown");
  });

  it("looks the permission up without asking, and reads what macOS says", async () => {
    const ran: string[][] = [];
    let says = "0\n";
    const mac = thisMac(async (command, args) => (ran.push([command, ...args]), says));
    for (const [out, is] of [["0\n", "yes"], ["-1744\n", "asks"], ["-1743\n", "refused"], ["-600\n", "closed"], ["7\n", "unknown"]] as const) {
      says = out;
      expect(await mac.look(TERMINAL)).toBe(is);
    }
    // The last argument is "ask the person if needed".
    expect(ran[0]!.join(" ")).toMatch(/0x2a2a2a2a, 0x2a2a2a2a, false\)/);
    expect(ran[0]!.at(-1)).toBe(TERMINAL);
    await mac.ask(TERMINAL);
    expect(ran.at(-1)!.at(-1)).toContain(`tell application id "${TERMINAL}" to count windows`);
    expect(await thisMac(() => Promise.reject(new Error("no osascript"))).look(TERMINAL)).toBe("unknown");
  });
});
