import { readFile, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { apply, preflight } from "../../src/apply.js";
import { preview } from "../../src/plan.js";
import { bindingPath, snapshot } from "../../src/snapshot.js";
const stateKey = "profileCombination.state";
import { validate } from "../../src/validation.js";
import { fixture, root, sources, execute } from "./fixtures.js";

test.each(["apply", "import"] as const)(
  "a changed source stops %s under the lock",
  async (mode) => {
    const f = await fixture({
      Base: { ...root, font: 14 },
      Work: sources("Base"),
      Other: sources(),
      Unrelated: "{bad",
    });
    const snap = await snapshot(f.env),
      batch = preview(snap, { mode, target: { id: "Work", resource: "settings" } });
    await preflight(snap, batch);
    await f.put("Base", { ...root, font: 17 });
    await expect(apply(snap, batch)).rejects.toThrow(/changed/);
    expect(await f.get("Work")).toEqual(sources("Base"));
    await expect(readFile(bindingPath(f.env))).rejects.toMatchObject({ code: "ENOENT" });
  },
);
test("an independent typo, malformed configured file, and dirty draft are reported in the overview", async () => {
  const f = await fixture({ Root: root, Work: sources("Root"), Other: sources() });
  for (const broken of [{ "profileCombination.source": [] }, '{"profileCombination.sources":']) {
    await f.put("Other", broken);
    const snap = await snapshot(f.env);
    expect(preview(snap).errors.has("Other")).toBe(true);
  }
  await f.put("Other", {});
  const snap = await snapshot({
    ...f.env,
    buffer: (path) => (path === f.path("Other") ? JSON.stringify(root) : undefined),
  });
  expect(preview(snap).errors.has("Other")).toBe(true);
});
test("a previously bound missing target must not be recreated", async () => {
  const f = await fixture({ R: { ...root, x: 1 }, T: sources("R") });
  await execute(f.env);
  await unlink(f.path("T"));
  expect(preview(await snapshot(f.env)).errors.get("T")).toMatch(/missing/);
});
test("full UTF-8 JSONC size including comments warns without preventing local execution", async () => {
  const f = await fixture({
    W: "{\n// " + "中".repeat(34200) + '\n"profileCombination.sources": []\n}',
  });
  const batch = await execute(f.env);
  expect(batch.warnings.join()).toContain("100 KB");
  expect((await validate(f.env)).findings).toMatchObject([{ category: "warning", profile: "W" }]);
});
test("a failed removal stops later operations and preserves existing definitions", async () => {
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
test("a Default file disappearing after preview stops the write", async () => {
  const f = await fixture({
    Default: { x: 1 },
    W: {
      "profileCombination.sources": [{ builtin: "default", settings: true, extensions: false }],
      [stateKey]: "unreadable",
    },
  });
  const snap = await snapshot(f.env);
  const batch = preview(snap, { target: { id: "W", resource: "settings" } });
  await unlink(f.path("Default"));
  await expect(apply(snap, batch)).rejects.toThrow(/changed/);
  expect((await f.get("W"))[stateKey]).toBe("unreadable");
});
test("finished targets keep their identity bindings even when another branch later fails", async () => {
  const f = await fixture({
    Base: { ...root, x: 1 },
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
