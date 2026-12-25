import { expect, it } from "vitest";
import { ClosedProject, Outgoing, writesTo } from "../src/cloud/outgoing.ts";

it("sends nothing about a closed project, and is over once all that began is, also what failed", async () => {
  const open = new Set(["page", "other"]);
  const out = new Outgoing((p) => open.has(p));
  const ends: Array<(e?: Error) => void> = [];
  const slow = () => new Promise<string>((done, failed) => ends.push((e) => (e ? failed(e) : done("sent"))));
  const [first, second, other] = [out.send("page", slow), out.send("page", slow), out.send("other", slow)];
  const failed = expect(second).rejects.toThrow("lost");
  open.delete("page");
  let asked = false;
  await expect(out.send("page", async () => (asked = true))).rejects.toBeInstanceOf(ClosedProject);
  expect(asked).toBe(false);
  let over = false;
  const all = out.over("page").then(() => (over = true));
  ends[0]!();
  expect(await first).toBe("sent");
  await new Promise((r) => setImmediate(r));
  expect(over).toBe(false);
  ends[1]!(new Error("lost"));
  await failed;
  // Not the other project's.
  await all;
  await out.over("nothing-of-it");
  ends[2]!();
  await other;
});

it("knows which requests write something about a project", () => {
  expect(writesTo("PUT", "v1/projects/page")).toBe("page");
  expect(writesTo("POST", "v1/projects/page/events")).toBe("page");
  expect(writesTo("PUT", "v1/projects/remove")).toBe("remove");
  for (const [method, at] of [["POST", "v1/projects/remove"], ["GET", "v1/projects/page/keys"], ["DELETE", "v1/projects/page/leases/lead"], ["POST", "v1/commands"]] as const) expect(writesTo(method, at)).toBeUndefined();
});
