/**
 * The computer of the trial, in a process of its own so that it can be put to sleep: the server of the test
 * version (what `npm run desktop:test` runs behind its window), with its own data and the example project.
 *
 *   computer.ts <data folder> <project file> <how far its clock is off, ms>
 */
const [data, project, off] = process.argv.slice(2) as [string, string, string];

/** How far this computer's clock is off: every Date of the process says so. */
const clock = { off: Number(off) };
const Real = Date;
globalThis.Date = class extends Real {
  constructor(...given: unknown[]) {
    if (given.length) super(...(given as [number]));
    else super(Real.now() + clock.off);
  }
  static override now(): number {
    return Real.now() + clock.off;
  }
} as DateConstructor;

const { startServer } = await import("../../packages/server/src/index.ts");
const app = await startServer({ port: 0, dataDir: data, projects: [project], keychain: false, managerDelayMs: 200 });
app.manager.on("warning", (e: unknown) => console.log(`${new Date().toISOString()} ${(e as Error)?.message ?? e}`));
process.on("message", (m: { off?: number; woke?: true }) => {
  if (m.off !== undefined) clock.off = m.off;
  // What the app's window does when macOS says that the computer woke up (apps/desktop/src/main.ts).
  if (m.woke) app.cloud?.wake();
});
process.on("disconnect", () => process.exit(0));
process.on("SIGTERM", () => void app.close().then(() => process.exit(0)));
process.send?.({ url: app.url, token: app.controlToken });
export {};
