import { readFile, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { apply, preflight } from "../../src/apply.js";
import { preview } from "../../src/plan.js";
import { bindingPath, snapshot } from "../../src/snapshot.js";
import { stateKey } from "../../src/state.js";
import { validate } from "../../src/validation.js";
import { fixture, root, source, sources, execute } from "./fixtures.js";

test.each(["apply", "import"] as const)(
  "errors and a changed managed scope stop all writes for %s under the lock",
  async (mode) => {
    const f = await fixture({
      Base: { ...root, font: 14 },
      Work: sources("Base"),
      Other: sources(),
      Unrelated: "{bad",
    });
    const snap = await snapshot(f.env),
      batch = preview(snap, { mode });
    await preflight(snap, batch);
    await f.put("Other", { "profileCombination.id": " trailing " });
    await expect(apply(snap, batch)).rejects.toThrow(/changed/);
    const current = await snapshot(f.env);
    await expect(
      apply(current, preview(current, { mode, force: mode === "import" })),
    ).rejects.toThrow();
    await f.put("Other", sources());
    await f.put("Unrelated", sources());
    await expect(apply(snap, batch)).rejects.toThrow(/scope/);
    expect(await f.get("Work")).toEqual(sources("Base"));
    await expect(readFile(bindingPath(f.env))).rejects.toMatchObject({ code: "ENOENT" });
  },
);
test("an independent typo, malformed configured file, obsolete state and dirty draft each block a forced operation", async () => {
  const f = await fixture({ Root: root, Work: sources("Root"), Other: sources() });
  for (const broken of [
    { "profileCombination.source": [] },
    '{"profileCombination.sources":',
    { [stateKey]: "bad" },
  ]) {
    await f.put("Other", broken);
    const snap = await snapshot(f.env);
    expect(preview(snap, { mode: "import", force: true }).errors.has("Other")).toBe(true);
  }
  await f.put("Other", {});
  const snap = await snapshot({
    ...f.env,
    buffer: (path) => (path === f.path("Other") ? JSON.stringify(root) : undefined),
  });
  expect(preview(snap, { mode: "import", force: true }).errors.has("Other")).toBe(true);
});
test("a previously bound missing target must not be recreated", async () => {
  const f = await fixture({ R: root, T: sources("R") });
  await execute(f.env);
  await unlink(f.path("T"));
  expect(preview(await snapshot(f.env)).errors.get("T")).toMatch(/missing/);
});
test("full UTF-8 JSONC size including comments warns without preventing local execution", async () => {
  const f = await fixture({
    W: "{\n// " + "中".repeat(34100) + '\n"profileCombination.sources": []\n}',
  });
  const batch = await execute(f.env);
  expect(batch.warnings.join()).toContain("100 KB");
  expect((await validate(f.env)).findings).toMatchObject([{ category: "warning", profile: "W" }]);
});
test("a failed removal stops later operations and preserves the unfinished baseline", async () => {
  const f = await fixture({
    First: sources(),
    W: { ...sources(), "profileCombination.extensions": { remove: ["a.x", "a.y"] } },
    After: sources(),
    Child: sources("W"),
  });
  await execute(f.env);
  const old = await f.get("W"),
    after = await f.get("After");
  await f.installed("W", ["a.x", "a.y"]);
  await f.put("First", { ...sources(), "profileCombination.settings": { override: { x: 1 } } });
  const run = vi.fn(async () => {
    throw new Error("CLI unavailable");
  });
  const snap = await snapshot({ ...f.env, run });
  const batch = preview(snap);
  const result = await apply(snap, batch);
  expect(result[0]?.status).toBe("completed");
  expect(result[1]).toMatchObject({ status: "failed", name: "W" });
  expect(result.slice(2).every((r) => r.status === "notRun")).toBe(true);
  expect(run).toHaveBeenCalledTimes(1);
  expect(await f.get("W")).toEqual(old);
  expect(await f.get("After")).toEqual(after);
});
test("a changed source or a changed installation list invalidates an existing preview", async () => {
  const f = await fixture({ Base: { ...root, x: 1 }, W: sources("Base") });
  const snap = await snapshot(f.env);
  const plan = preview(snap);
  await f.put("Base", { ...root, x: 2 });
  await expect(preflight(snap, plan)).rejects.toThrow(/changed/);
  await f.put("Base", { ...root, x: 1 });
  await writeFile(join(f.profile("W"), "extensions.json"), "invalid");
  await expect(preflight(snap, plan)).rejects.toThrow();
});
test.each([true, false])(
  "only guard an observed Default settings file on an active settings edge (%s)",
  async (settings) => {
    const f = await fixture({
      Base: { ...root, font: 14 },
      W: {
        "profileCombination.sources": [
          source("Base"),
          { builtin: "default", settings, extensions: true },
        ],
      },
    });
    await execute(f.env);
    await execute(f.env);
    await f.put("Default", { tab: 2 });
    await execute(f.env);
    const before = await f.get("W");
    await unlink(f.path("Default"));
    for (const mode of ["apply", "import"] as const) {
      const batch = preview(await snapshot(f.env), { mode, force: mode === "import" });
      expect(batch.errors.has("W")).toBe(settings);
    }
    expect(await f.get("W")).toEqual(before);
  },
);

test("finished targets keep their identity bindings even when another branch later fails", async () => {
  const f = await fixture({
    Base: root,
    A: sources("Base"),
    B: { ...sources("Base"), "profileCombination.extensions": { remove: ["test.local"] } },
  });
  await f.installed("B", ["test.local"]);
  const snap = await snapshot({
    ...f.env,
    run: async () => {
      throw new Error("disconnected");
    },
  });
  const results = await apply(snap, preview(snap));
  expect(results.find((r) => r.status === "failed")?.name).toBe("B");
  expect((await snapshot(f.env)).bindings).toEqual({ '["A","profile:Base"]': "Base" });
});
