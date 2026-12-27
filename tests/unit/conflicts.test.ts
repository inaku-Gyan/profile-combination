import { expect, test } from "vite-plus/test";
import { apply } from "../../src/apply.js";
import { display } from "../../src/review.js";
import { preview } from "../../src/plan.js";
import { snapshot } from "../../src/snapshot.js";
import { unit } from "../../src/units.js";
import { fixture, root, sources, source, execute } from "./fixtures.js";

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
    const before = await Promise.all(["Root", "A", "Other", "B"].map(f.get));
    const snap = await snapshot(f.env),
      batch = preview(snap, { mode });
    if (mode === "apply") {
      expect(batch.pending).toBe(0);
      await execute(f.env);
      for (const id of ["A", "Other", "B"]) expect((await f.get(id)).font).toBe(16);
    } else {
      expect(batch.conflicts).toEqual([{ key: unit("font"), path: ["Root", "A"] }]);
      await expect(apply(snap, batch)).rejects.toThrow(/conflict/);
      expect(await Promise.all(["Root", "A", "Other", "B"].map(f.get))).toEqual(before);
      const forced = await execute(f.env, { mode, force: true });
      expect(forced.warnings[0]).toContain("all managed");
      expect(await f.get("A")).toMatchObject({ [settings]: { override: { font: 18 } }, font: 18 });
      expect(await f.get("Other")).toMatchObject({
        [settings]: { override: { font: 14 } },
        font: 14,
      });
      expect((await f.get("B"))[settings]).toBeUndefined();
    }
  },
);
test("an import cannot swallow pending A edits, even after an unrelated import", async () => {
  const f = await fixture({ A: { ...sources(), [settings]: { override: { font: 14, tab: 2 } } } });
  await execute(f.env);
  await f.put("A", {
    ...(await f.get("A")),
    tab: 3,
    [settings]: { override: { font: 16, tab: 2 } },
  });
  await execute(f.env, { mode: "import" });
  await f.put("A", { ...(await f.get("A")), font: 18 });
  for (const mode of ["apply", "import"] as const)
    expect(preview(await snapshot(f.env), { mode }).pending).toBe(mode === "import" ? 1 : 0);
  await f.put("A", { ...(await f.get("A")), font: 16 });
  await execute(f.env, { mode: "import" });
  expect((await f.get("A"))[settings]).toEqual({ override: { font: 16, tab: 3 } });
});
test("masked changes, unrelated keys and identical concurrent edits do not conflict on import", async () => {
  const f = await fixture({
    Base: { ...root, x: 1, y: 1, z: 1 },
    Later: { ...root, x: 9 },
    W: { ...sources("Base", "Later"), [settings]: { override: { y: 2 } } },
    Child: sources("W"),
  });
  await execute(f.env);
  await f.put("Base", { ...root, x: 2, y: 3, z: 4 });
  await f.put("W", { ...(await f.get("W")), x: 10, y: 5, z: 4, tab: 2 });
  await execute(f.env, { mode: "import" });
  expect((await f.get("W"))[settings]).toEqual({ override: { x: 10, y: 5, tab: 2 } });
  await execute(f.env);
  expect(await f.get("Child")).toMatchObject({ x: 10, y: 5, z: 4, tab: 2 });
});
test("resource switches exclude changes and parent replacement is one conflict", async () => {
  const f = await fixture({
    Base: { ...root, "files.exclude": { a: true, b: false } },
    W: sources("Base"),
    E: { "profileCombination.sources": [source("Base", false, true)] },
  });
  await execute(f.env);
  await f.put("Base", { ...root, "files.exclude": null });
  for (const id of ["W", "E"])
    await f.put(id, { ...(await f.get(id)), "files.exclude": { a: false, b: false } });
  const batch = preview(await snapshot(f.env), { mode: "import" });
  expect(batch.conflicts).toEqual([{ key: unit("files.exclude"), path: ["Base", "W"] }]);
});
test("preview shows the resolved object when the local setting is a scalar", async () => {
  const f = await fixture({
    Base: { ...root, "files.exclude": { dist: true } },
    W: { ...sources("Base"), "files.exclude": null },
  });
  const snap = await snapshot(f.env);
  const view = display(snap, preview(snap, { force: true }), [], false);
  expect(view.plans[0]?.rows[0]?.result).toEqual({ dist: true });
});
test("unmanaged extensions never enter content conflicts or uninstall plans", async () => {
  const f = await fixture({ W: sources() });
  await f.installed("W", ["test.local"]);
  const batch = preview(await snapshot(f.env));
  expect(batch.pending).toBe(0);
  expect(batch.errors.size).toBe(0);
  expect(batch.plans[0]?.ops.actions).toEqual([]);
});
