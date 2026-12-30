import { expect, test } from "vite-plus/test";
import { display } from "../../src/review.js";
import { preview } from "../../src/plan.js";
import { snapshot } from "../../src/snapshot.js";
import { fixture, root, sources, execute } from "./fixtures.js";

const settings = "profileCombination.settings";
test.each(["apply", "import"] as const)(
  "%s handles simultaneous edits according to direction",
  async (mode) => {
    const f = await fixture({
      Root: { ...root, font: 14 },
      A: sources("Root"),
      Other: sources("Root"),
      B: sources("Other"),
    });
    await execute(f.env);
    await f.put("Root", { ...root, font: 16 });
    await f.put("A", { ...(await f.get("A")), font: 18 });
    await execute(f.env, { mode, target: { id: "A", resource: "settings" } });
    expect((await f.get("A")).font).toBe(mode === "apply" ? 16 : 18);
    expect((await f.get("A"))[settings]).toEqual(
      mode === "apply" ? undefined : { override: { font: 18 } },
    );
    expect((await f.get("Other")).font).toBe(14);
    expect((await f.get("B")).font).toBe(14);
  },
);
test("preview shows the resolved object when the local setting is a scalar", async () => {
  const f = await fixture({
    Base: { ...root, "files.exclude": { dist: true } },
    W: { ...sources("Base"), "files.exclude": null },
  });
  const snap = await snapshot(f.env);
  const view = display(snap, preview(snap), [], false);
  expect(view.plans[0]?.rows[0]?.result).toEqual({ dist: true });
});
test("unmanaged extensions never enter content conflicts or uninstall plans", async () => {
  const f = await fixture({ W: sources() });
  await f.installed("W", ["test.local"]);

  const batch = preview(await snapshot(f.env));
  expect(batch.errors.size).toBe(0);
  expect(batch.plans[0]?.ops.actions).toEqual([]);
});
