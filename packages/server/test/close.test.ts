import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { startServer } from "../src/index.ts";

it("has written what the person changed last when the app is closed, and writes nothing after that", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "aitrack-close-"));
  try {
    const file = path.join(dir, "demo.aitrack");
    await writeFile(file, JSON.stringify({ format: "aitrack", version: 1, project: { id: "demo", name: "Demo" }, agents: [{ id: "a", name: "A" }], tasks: [{ id: "T1", title: "One", agent: "a" }] }));
    for (let round = 1; round <= 5; round += 1) {
      const app = await startServer({ port: 0, dataDir: path.join(dir, "data"), projects: [file], watch: false, cloud: false });
      const { key } = app.manager.list()[0]!;
      for (let i = 1; i <= 30; i += 1) app.supervisor.personChanged(key, [`change ${round}/${i} on`]);
      await app.close();
      const folder = path.join(dir, "data", "manager");
      expect((await readdir(folder)).filter((name) => name !== "images")).toEqual([`${key}.json`]);
      expect(await readFile(path.join(folder, `${key}.json`), "utf8")).toContain(`change ${round}/30 on`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
