/** What can go wrong between a phone, a hub and a computer, one by one, and what has to hold then. */

import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { picture, wait } from "./parts.ts";
import type { Setup, World } from "./world.ts";

export interface Scenario {
  id: string;
  title: string;
  setup?: Setup;
  /** Null: this system cannot play it; the reason. */
  cannot?: () => string | null;
  run(w: World): Promise<void>;
}

const S = 1000;
const soon = () => new Date(Date.now() + 7_200_000 + Math.floor(Math.random() * 1_000_000));

/** A computer that has a small disk can only be made on a Mac here. */
const needsMac = () => (process.platform === "darwin" ? null : "a small disk of its own can only be made on a Mac");

export const scenarios: Scenario[] = [
  {
    id: "hub-stops",
    title: "The hub stops while everyone works, and comes back",
    async run(w) {
      await w.pair();
      await w.works("before");
      await w.hub.crash();
      await w.sees("the phone says that the hub is not there", () => w.phone.shown.away === "Hub");
      const at = soon();
      w.check("what is asked meanwhile is refused, not lost silently", (await w.phone.later("T-04", at)) === false && w.phone.shown.notice, w.phone.shown);
      const r = await w.computer.report("T-01", "codex-b", "done", "Done while the hub was away");
      w.check("the computer goes on without the hub", r.ok, r);
      await wait(3 * S);
      w.check("the hub starts again on its data", await w.hub.start());
      await w.live("the phone is back by itself");
      await w.sees("the phone shows what happened meanwhile", () => w.phone.project?.tasks["T-01"]?.status === "done", 60 * S);
      let ids: string[] = [];
      const written = await w.computer.events();
      await w.sees("the hub has every event of the computer", async () => (ids = await w.hubEvents()).length >= written, 45 * S);
      w.check("and each of them once", new Set(ids).size === ids.length && ids.length === written, { hub: ids.length, computer: written });
      await w.works("after");

      // In the middle of a command: the computer has it and has not answered.
      w.computer.sleep();
      const second = soon();
      const answer = w.phone.later("T-08", second);
      await wait(2 * S);
      await w.hub.crash();
      w.computer.wake();
      await wait(1 * S);
      w.check("the hub starts again after it stopped in the middle of a command", await w.hub.start());
      const ok = await answer;
      await w.live("the phone is back again");
      const done = () => w.phone.project?.tasks["T-08"]?.later === second.toISOString();
      if (ok) await w.sees("the phone was told that it was done, and it was", done);
      else {
        w.check("the phone does not say that it was done", w.phone.shown.notice !== "Done", w.phone.shown.notice);
        w.say(`the phone says "${w.phone.shown.notice}"; it was ${done() ? "" : "not "}done`);
      }
      await w.works("in the end");
    },
  },
  {
    id: "sleep",
    title: "The computer sleeps",
    async run(w) {
      await w.pair();
      // A nap: shorter than a command lives.
      w.computerRoad.freeze();
      w.computer.sleep();
      const nap = w.phone.write("Written while the computer took a nap");
      await wait(15 * S);
      w.computer.wake();
      w.computerRoad.open();
      w.check("what was written during a short sleep arrives when it wakes", await nap, w.phone.shown.notice);
      await w.sees("the message is in the conversation once", () => w.phone.messages("Written while the computer took a nap").length === 1);

      // Longer than a command lives.
      w.computerRoad.freeze();
      w.computer.sleep();
      const at = soon();
      const night = w.phone.later("T-04", at);
      await w.sees("the phone says that the computer is not there", () => w.phone.shown.away === "Computer", 75 * S);
      w.check("the phone does not say that it was done", !(await night) && w.phone.shown.notice !== "Done", w.phone.shown.notice);
      w.computer.wake();
      w.computerRoad.open();
      await w.sees("the phone sees the computer again", () => w.phone.shown.away === null && w.phone.project?.on, 60 * S);
      await w.works("after a long sleep", "T-08");
      w.check("what was asked too long ago was not done", w.phone.project?.tasks["T-04"]?.later !== at.toISOString());
    },
  },
  {
    id: "sleep-lost",
    title: "The computer wakes up and its connection is dead, which nobody told it",
    async run(w) {
      await w.pair();
      /** It sleeps, and wakes up with connections that are dead: it is told nothing of them. */
      const nap = async (told: boolean) => {
        w.computerRoad.freeze();
        w.computer.sleep();
        await wait(5 * S);
        w.computerRoad.lose();
        w.computer.wake(told);
        w.computerRoad.open();
      };
      await nap(false);
      const woke = performance.now();
      const at = soon();
      const r = await w.computer.report("T-01", "codex-b", "done", "Done right after waking up");
      w.check("a report comes in", r.ok, r);
      await w.sees("the phone shows it: what the computer sends goes over a new connection", () => w.phone.project?.tasks["T-01"]?.status === "done", 45 * S);
      // What it is sent does not come until it finds out by itself: a minute after the hub's last word.
      const ok = await w.phone.later("T-04", at);
      const s = Math.round((performance.now() - woke) / 1000);
      w.check(`the computer takes the first command it is sent, ${s} s after it woke up`, ok, w.phone.shown.notice);
      w.check("which is about a minute", s <= 75, s);
      await w.sees("the phone shows it", () => w.phone.project?.tasks["T-04"]?.later === at.toISOString());

      // The app's window hears from macOS that the computer woke up.
      await nap(true);
      const told = performance.now();
      w.check("a message is taken", await w.phone.write("Right after waking up"), w.phone.shown.notice);
      const soonAfter = Math.round((performance.now() - told) / 1000);
      w.check(`at once when the app is told that the computer woke up (${soonAfter} s)`, soonAfter <= 25, soonAfter);
      await w.sees("it is in the conversation once", () => w.phone.messages("Right after waking up").length === 1);
      const did = (await w.computer.commands()).filter((c) => c.ok);
      w.check("nothing was done twice", did.filter((c) => c.action === "task.later").length === 1 && did.filter((c) => c.action === "manager.message").length === 1, did);
    },
  },
  {
    id: "clock",
    title: "The clocks do not agree",
    setup: { phoneOff: 40 * S, computerOff: -15 * S },
    async run(w) {
      await w.pair();
      await w.works("the phone 40 s ahead and the computer 15 s behind");
      await w.phone.setClock(-40 * S);
      w.computer.setClock(15 * S);
      await w.works("the phone 40 s behind and the computer 15 s ahead");
      for (const [minutes, words] of [[10, "ahead"], [-10, "behind"]] as const) {
        w.computer.setClock(0);
        await w.phone.setClock(minutes * 60 * S);
        const at = soon();
        const ok = await w.phone.later("T-08", at);
        w.check(`10 minutes ${words}: nothing is done, and the phone says so`, !ok && w.phone.shown.notice && w.phone.shown.notice !== "Done", w.phone.shown);
        const clock = minutes > 0 ? "Ahead" : "Behind";
        w.check(`it says that its clock is ${words}, and not the hub's technical word`, w.phone.shown.clock === clock && w.phone.shown.notice === "ClockWrong" && !w.phone.shown.detail, w.phone.shown);
        await w.phone.setClock(0);
        await w.sees("the warning goes by itself when the clock is right", () => w.phone.shown.clock === "Right" && w.phone.shown.notice !== "ClockWrong", 30 * S);
        await w.works("the phone's clock is right again");
        // It cannot even sign in then: that is not "the hub does not know this phone".
        await w.phone.stop();
        await w.phone.start(minutes * 60 * S);
        await w.sees(`started with its clock 10 minutes ${words}, it says that this is why it has no connection`, () => w.phone.shown.away === "Clock" && w.phone.shown.clock === clock, 30 * S);
        await w.phone.setClock(0);
        await w.live("it connects by itself when the clock is right", 60 * S);
        w.check("without a warning", w.phone.shown.clock === "Right", w.phone.shown);
      }
      /** What Settings → Cloud says of the computer's clock: minutes, or nothing. */
      const said = async () => {
        const off = (await w.computer.cloud()).clockOff;
        return off === undefined ? null : Math.round(off / 60_000);
      };
      w.check("Settings → Cloud says nothing of a clock that is 15 s off", (await said()) === null);
      for (const [minutes, words] of [[10, "ahead"], [-10, "behind"]] as const) {
        w.computer.setClock(minutes * 60 * S);
        await w.sees(`Settings → Cloud says that the computer is 10 minutes ${words}`, async () => (await said()) === minutes);
        const at = soon();
        const ok = await w.phone.later("T-08", at);
        w.check(`the computer 10 minutes ${words}: nothing is done, and the phone says so`, !ok && w.phone.shown.notice && w.phone.shown.notice !== "Done", w.phone.shown);
        w.say(`it says "${w.phone.shown.notice}": ${w.phone.shown.detail ?? ""}`);
        w.computer.setClock(0);
        await w.sees("the clock is right again, and Settings → Cloud says nothing of it any more", async () => (await said()) === null);
        await w.works("the computer's clock is right again");
      }
      // Wrong from the start: the hub does not let it in, and gives no first word with its time.
      await w.computer.stop();
      await w.computer.start(10 * 60 * S);
      const view = await w.computer.cloud();
      w.check("a computer that starts with a wrong clock is not let in, and Settings → Cloud says why", !view.status?.connected && (await said()) === 10, view);
      w.computer.setClock(0);
      await w.sees("right again, it connects by itself and the warning is gone", async () => (await w.computer.cloud()).status?.connected === true && (await said()) === null, 60 * S);
      await w.live("the phone sees it");
      await w.works("after it started with a wrong clock");
    },
  },
  {
    id: "twice",
    title: "The hub gives the same command twice, and again after a restart",
    setup: { doubled: true },
    async run(w) {
      await w.pair();
      w.check("a message is taken", await w.phone.write("Only once"), w.phone.shown.notice);
      await w.sees("the message is in the conversation", () => w.phone.messages("Only once").length > 0);
      await w.computer.stop();
      const before = w.doubling!.given();
      w.check("the computer was given the command twice", before >= 2, before);
      await w.computer.start();
      await w.sees("the restarted computer is given it once more", () => w.doubling!.given() > before, 30 * S);
      await wait(3 * S);
      const all = await w.computer.commands();
      const taken = all.filter((c) => c.action === "manager.message" && c.ok).length;
      w.check("it was done once", taken === 1, all);
      w.check("the others were refused as already seen", all.filter((c) => !c.ok && /replayed/.test(c.detail)).length >= 2, all);
      await w.live("the phone still has the computer");
      w.check("the message is in the conversation once", w.phone.messages("Only once").length === 1, w.phone.messages("Only once").length);
      await w.works("after");
    },
  },
  {
    id: "slow",
    title: "A slow network that breaks",
    async run(w) {
      // About what a phone has at the edge of a village: 0.7 s there and as much back, 40 KB a second.
      w.phoneRoad.delay = 700;
      w.phoneRoad.rate = 40_000;
      await w.pair();
      await w.works("over a slow network");
      w.check("a slow network is not taken for a wrong clock", w.phone.shown.clock === "Right", w.phone.shown);
      const file = path.join(w.dir, "small.png");
      await picture(file, 500_000);
      w.check("an image of 500 KB goes over it", await w.phone.write("A small image", [file]), w.phone.shown.notice);
      // It breaks in the middle of an image.
      const broken = w.phone.write("An image on a road that breaks", [file]);
      await wait(4 * S);
      w.phoneRoad.cut();
      w.check("one that breaks on its way is not said to have gone", (await broken) === false && w.phone.shown.notice, w.phone.shown.notice);
      await w.sees("the phone says that it has no connection", () => w.phone.shown.away === "Hub");
      w.phoneRoad.open();
      await w.live("the phone is back by itself", 60 * S);
      w.check("nothing of the broken message arrived", w.phone.messages("An image on a road that breaks").length === 0);
      // The network goes silent: no word of it to anybody.
      w.phoneRoad.lose();
      const t = performance.now();
      const at = soon();
      const r = await w.computer.report("T-01", "codex-b", "done", "Done while the phone heard nothing");
      w.check("a report comes in meanwhile", r.ok, r);
      await w.sees("the phone notices that its connection is dead, and gets the news", () => w.phone.project?.tasks["T-01"]?.status === "done", 150 * S);
      w.say(`that took ${Math.round((performance.now() - t) / 1000)} s without anybody touching the phone`);
      w.phoneRoad.delay = 0;
      w.phoneRoad.rate = Infinity;
      w.check("it works", await w.phone.later("T-08", at), w.phone.shown.notice);
    },
  },
  {
    id: "image",
    title: "A large image",
    async run(w) {
      await w.pair();
      const limit = 5 * 1024 * 1024;
      const file = path.join(w.dir, "large.png");
      const sent = await picture(file, limit - 5000);
      w.check(`an image of ${(sent.length / 1024 / 1024).toFixed(2)} MB is just within the limit`, sent.length <= limit && sent.length > limit - 10_000, sent.length);
      w.check("the computer took it", await w.phone.write("A large image", [file]), w.phone.shown.notice);
      await w.sees("it is in the conversation", () => w.phone.messages("A large image")[0]?.images.length === 1);
      const id = w.phone.messages("A large image")[0]!.images[0]!;
      const back = path.join(w.dir, "back.png");
      await w.phone.image(id, back);
      w.check("the phone gets it back as it was", sent.equals(await readFile(back)));
      const left = async () => (await readdir(path.join(w.hub.data, "files", "landing-page")).catch(() => [])).length;
      await w.sees("nothing of it stays on the hub", async () => (await left()) === 0);

      await picture(file, limit + 20_000);
      w.check("one that is too large is not sent", (await w.phone.write("Too large", [file])) === false);
      w.check("and the phone says why", w.phone.shown.notice === "ImageTooLarge", w.phone.shown.notice);
      await writeFile(file, "not an image");
      w.check("neither is a file that is no image", (await w.phone.write("No image", [file])) === false && w.phone.shown.notice === "NotAnImage", w.phone.shown.notice);
      w.check("neither of them left a message", !w.phone.messages("Too large").length && !w.phone.messages("No image").length);

      // About what still fits in the two minutes that a file has: it takes a third more on its way than on the phone.
      await picture(file, limit - 5000);
      w.phoneRoad.rate = 80_000;
      const t = performance.now();
      w.check("a large one goes at 80 KB/s too", await w.phone.write("A large image, slowly", [file]), w.phone.shown.notice);
      w.say(`that took ${Math.round((performance.now() - t) / 1000)} s`);
    },
  },
  {
    id: "hub-disk",
    title: "The hub's disk is full",
    setup: { hubDisk: 12 },
    cannot: needsMac,
    async run(w) {
      await w.pair();
      await w.works("before");
      const disk = w.hubDisk!;
      // Full in the middle of a line: the worst place.
      for (const left of [0, 700, 5000]) {
        await disk.fill(left);
        for (const n of [1, 2, 3]) {
          const r = await w.computer.report("T-01", "codex-b", "progress", `Step ${n} with ${left} bytes left`);
          w.check(`the computer goes on (${left} bytes left, ${n})`, r.ok, r);
          await wait(700);
        }
        await disk.free();
        await wait(2 * S);
      }
      const r = await w.computer.report("T-01", "codex-b", "done", "Done after the disk was full");
      w.check("the computer is done", r.ok, r);
      await w.sees("with room again, the phone shows what happened", () => w.phone.project?.tasks["T-01"]?.status === "done", 60 * S);
      let ids: string[] = [];
      const written = await w.computer.events();
      await w.sees("the hub has every event of the computer", async () => (ids = await w.hubEvents()).length >= written, 45 * S);
      w.check("and each of them once", new Set(ids).size === ids.length && ids.length === written, { hub: ids.length, computer: written });
      await w.hub.crash();
      w.check("the hub starts again on what it wrote", await w.hub.start(), await readFile(w.hub.log, "utf8"));
      w.check("and still has every event", (await w.hubEvents()).length === written);
      await w.live("the phone is back");
      await w.works("after");

      // A device is taken out while the hub cannot write it down.
      const phone = (await w.admin.view()).devices!.find((d) => d.name === "Trial phone")!;
      await disk.fill();
      const out = await w.admin.revoke(phone.kid);
      w.check("the person is told that the hub did not take the phone out", !out.hub && out.error, out);
      w.check("the computer does nothing for the phone all the same", !(await w.phone.later("T-08", soon())), w.phone.shown.notice);
      await disk.free();
      w.check("with room again the hub takes it out", (await w.admin.revoke(phone.kid)).hub);
      await w.sees("the phone says that it is out", () => w.phone.shown.away === "Refused", 60 * S);
    },
  },
  {
    id: "computer-disk",
    title: "The computer's disk is full",
    setup: { computerDisk: 24 },
    cannot: needsMac,
    async run(w) {
      await w.pair();
      const disk = w.computerDisk!;
      await disk.fill();
      const at = soon();
      const ok = await w.phone.later("T-04", at);
      w.check("a command that cannot be written down is not done, and the phone says so", !ok && w.phone.shown.notice && w.phone.shown.notice !== "Done", w.phone.shown.notice);
      const r = await w.computer.report("T-01", "codex-b", "done", "Done with a full disk");
      w.check("an agent's report that cannot be kept is not said to be taken", !r.ok, r);
      await disk.free();
      const again = await w.computer.report("T-01", "codex-b", "done", "Done with room again");
      w.check("with room again it is taken", again.ok, again);
      await w.sees("the phone shows it", () => w.phone.project?.tasks["T-01"]?.status === "done", 45 * S);
      await w.works("after");
      await w.computer.stop();
      await w.computer.start();
      await w.sees("the restarted computer has its board", async () => ((await w.computer.ask("GET", "/api/projects")).status) === 200);
      await w.live("the phone has it too");
      w.check("nothing was lost", w.phone.project?.tasks["T-01"]?.status === "done");
      await w.works("after a restart");
    },
  },
  {
    id: "untrusted",
    title: "A device that is not trusted any more",
    async run(w) {
      await w.pair();
      await w.works("before");
      const phone = (await w.admin.view()).devices!.find((d) => d.name === "Trial phone")!;
      const r = await w.admin.revoke(phone.kid);
      w.check("the person takes the phone out", r.hub, r);
      await w.sees("the phone says that it is out", () => w.phone.shown.away === "Refused", 60 * S);
      const at = soon();
      w.check("it cannot ask for anything", !(await w.phone.later("T-04", at)));
      await wait(1 * S);
      const last = w.phone.project?.at ?? 0;

      // A hub in the wrong hands lets it in again.
      await w.hub.crash();
      const file = path.join(w.hub.data, "devices.json");
      const devices = JSON.parse(await readFile(file, "utf8")) as Record<string, { state: string; revocation?: unknown; revokedAt?: unknown }>;
      Object.assign(devices[phone.kid]!, { state: "active", revocation: undefined, revokedAt: undefined });
      await writeFile(file, JSON.stringify(devices));
      w.check("the hub is started again with the phone among its devices", await w.hub.start());
      const report = await w.computer.report("T-01", "codex-b", "done", "Not for the phone that is out");
      w.check("news come in", report.ok, report);
      await w.sees("the hub lets the phone in", () => w.phone.shown.link === "Live", 60 * S);
      await wait(5 * S);
      w.check("it is given nothing new", w.phone.project?.tasks["T-01"]?.status !== "done" && (w.phone.project?.at ?? 0) <= last, w.phone.project);
      const before = (await w.computer.commands()).filter((c) => c.ok).length;
      const ok = await w.phone.later("T-04", at);
      w.check("the computer does nothing for it", !ok && (await w.computer.commands()).filter((c) => c.ok).length === before, w.phone.shown.notice);
      w.say(`the phone says "${w.phone.shown.notice}"`);
    },
  },
  {
    id: "old-phone",
    title: "A phone with the first version of the app",
    setup: { phone: "first" },
    async run(w) {
      await w.pair();
      const at = soon();
      await w.phone.later("T-04", at);
      await w.sees("it is told how its command went", () => w.phone.shown.notice, 30 * S);
      w.say(`it says "${w.phone.shown.notice}"`);
      const all = await w.computer.commands();
      w.check("the computer did it", all.some((c) => c.action === "task.later" && c.ok), all);
      w.check("the manager takes a message", await w.phone.write("From an old phone"), w.phone.shown.notice);
      await w.sees("the message is in its conversation", () => w.phone.messages("From an old phone").length === 1);
      const file = path.join(w.dir, "small.png");
      const sent = await picture(file, 300_000);
      w.check("and an image", await w.phone.write("An old phone's image", [file]), w.phone.shown.notice);
      await w.sees("which is in its conversation", () => w.phone.messages("An old phone's image")[0]?.images.length === 1);
      await w.phone.image(w.phone.messages("An old phone's image")[0]!.images[0]!, path.join(w.dir, "back.png"));
      w.check("and comes back as it was", sent.equals(await readFile(path.join(w.dir, "back.png"))));
      const r = await w.computer.report("T-01", "codex-b", "done", "Done");
      w.check("a report comes in", r.ok, r);
      await w.sees("it shows the new board", () => w.phone.project?.tasks["T-01"]?.status === "done");
      await w.hub.crash();
      await w.sees("it says that it has no connection", () => w.phone.shown.link === "Lost");
      w.check("the hub starts again", await w.hub.start());
      await w.live("it is back by itself", 90 * S);
    },
  },
];
