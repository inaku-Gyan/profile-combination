import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { apply } from "../../src/apply.js";
import { preview } from "../../src/plan.js";
import { snapshot } from "../../src/snapshot.js";
import { validate } from "../../src/validation.js";
import { execute, fixture, root, source, sources } from "./fixtures.js";

const ext = "profileCombination.extensions";
const both = { "profileCombination.sources": [source("Base", true, true)] };
const id = "test.tool";
test("requirements propagate before installation and a never installed ID survives repeated imports", async () => {
  const f = await fixture({
    Base: { ...root, font: 15 },
    Target: { ...both, [ext]: { install: ["test.local"] } },
    Child: { "profileCombination.sources": [source("Target", false, true)] },
  });
  await f.installed("Base", [id]);
  const run = vi.fn(async () => {});
  for (let i = 0; i < 2; i++) {
    const batch = preview(await snapshot({ ...f.env, run }));
    for (const plan of batch.plans) expect(plan.ops.missing.sort()).toEqual(["test.local", id]);
    expect((await f.get("Target")).font).toBeUndefined();
    await execute(
      { ...f.env, run },
      { mode: "import", target: { id: "Target", resource: "settings" } },
    );
    expect((await f.get("Target"))[ext]).toEqual({ install: ["test.local"] });
  }
  expect(run).not.toHaveBeenCalled();
});
test("a known inherited copy can be removed only after the last source stops providing it", async () => {
  const f = await fixture({
    Base: root,
    B: root,
    T: { "profileCombination.sources": [source("Base", false, true), source("B", false, true)] },
  });
  for (const name of ["Base", "B", "T"]) await f.installed(name, [id]);
  await f.installed("B", []);
  await execute(f.env);
  await f.installed("Base", []);
  expect((await validate(f.env)).findings).toMatchObject([
    { category: "blocker", message: expect.stringMatching(/CLI/) },
  ]);
  const run = vi.fn(async () => f.installed("T", []));
  await execute({ ...f.env, run });
  expect(run).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "T" }), { id });
});
test("undeclared categories stay unchanged until explicitly managed", async () => {
  const f = await fixture({ T: sources() });
  await f.installed("T", [id]);
  const env = { ...f.env, run: vi.fn(async () => f.installed("T", [])) };
  const snap = await snapshot(env),
    batch = preview(snap);
  expect(batch.errors.size).toBe(0);
  await apply(snap, batch);
  expect(env.run).not.toHaveBeenCalled();
  await f.put("T", { ...sources(), [ext]: { remove: [id] } });
  await execute(env);
  expect(env.run).toHaveBeenCalledTimes(1);
});
test("global membership never becomes personal demand, but an existing personal requirement survives", async () => {
  const f = await fixture({ Mine: { ...sources(), [ext]: { install: [id] } }, Other: sources() });
  await f.installed("Default", [id], true);
  await f.installed("Mine", [id]);
  await f.installed("Other", [id]);
  await execute(f.env);
  const saved = await f.get("Other");
  expect(saved[ext]).toBeUndefined();
  expect((await f.get("Mine"))[ext]).toEqual({ install: [id] });
  await f.installed("Default", []);
  await f.installed("Mine", []);
  await f.installed("Other", []);
  const after = preview(await snapshot(f.env));
  expect(after.plans.map((p) => p.ops.missing)).toEqual([[id], []]);
});
test("only current global exclusions fail, including mixed case in a draft", async () => {
  const f = await fixture({ A: { ...sources(), [ext]: { remove: [id] } }, B: sources() });
  await execute(f.env);
  await f.installed("Default", [id], true);
  const draft = JSON.stringify({ ...sources(), [ext]: { remove: ["bad", "TEST.tool"] } });
  const report = await validate(f.env, (file) => (file === f.path("A") ? draft : undefined));
  const loc = report.findings.find((x) => x.message.includes("applies to all"))!.location!;
  expect(draft.slice(loc.character, loc.character + loc.length)).toBe('"TEST.tool"');
  expect(preview(await snapshot(f.env)).errors.has("A")).toBe(true);
  await f.put("A", { ...(await f.get("A")), [ext]: {} });
  expect((await validate(f.env)).findings).toEqual([]);
  await execute(f.env);
});
test("an invalid global list never authorizes changes to personal requirements", async () => {
  const f = await fixture({ A: { ...sources(), [ext]: { install: [id] } } });
  const file = join(f.extensions, "extensions.json");
  await writeFile(file, "bad");
  const snap = await snapshot(f.env);
  await expect(apply(snap, preview(snap))).rejects.toThrow();
  expect(await readFile(file, "utf8")).toBe("bad");
});
test("sharing extensions excludes the profile and blocks dependents", async () => {
  const f = await fixture({
    Base: { ...root, x: 1 },
    Work: both,
    Child: { "profileCombination.sources": [source("Work", true, true)] },
  });
  await f.register(
    f.entries.map((e) => ({ ...e, useDefaultFlags: { extensions: e.name === "Work" } })),
  );
  await f.installed("Default", ["test.common"]);
  await f.installed("Base", [id]);
  const batch = preview(await snapshot(f.env));
  expect(batch.errors.get("Child")).toMatch(/Missing/);
  expect(batch.plans).toEqual([]);
  expect(await f.get("Work")).toEqual(both);
});
