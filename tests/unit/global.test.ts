import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { apply } from "../../src/apply.js";
import { preview } from "../../src/plan.js";
import { snapshot } from "../../src/snapshot.js";
import { decode } from "../../src/state.js";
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
  for (const force of [false, true]) {
    const batch = preview(await snapshot({ ...f.env, run }));
    for (const plan of batch.plans) expect(plan.ops.missing.sort()).toEqual(["test.local", id]);
    expect((await f.get("Target")).font).toBeUndefined();
    expect(decode(await f.get("Target"))?.actual[id]).toBeUndefined();
    await execute({ ...f.env, run }, { mode: "import", force });
    expect((await f.get("Target"))[ext]).toEqual({ install: ["test.local"] });
  }
  expect(run).not.toHaveBeenCalled();
});
test("manual install adopts identical requirements, uninstall imports removal only for upstream requirements", async () => {
  const f = await fixture({ Base: root, T: both });
  await f.installed("Base", [id]);
  await f.installed("T", [id]);
  await execute(f.env);
  await f.installed("T", [id, "test.local"]);
  await execute(f.env, { mode: "import" });
  expect((await f.get("T"))[ext]).toEqual({ install: ["test.local"] });
  await f.installed("T", []);
  await execute(f.env, { mode: "import" });
  expect((await f.get("T"))[ext]).toEqual({ install: [], remove: [id] });
  expect((await execute(f.env)).plans[0]?.ops.missing).toEqual([]);
});
test("a known inherited copy can be removed only after the last source stops providing it", async () => {
  const f = await fixture({
    Base: root,
    B: root,
    T: { "profileCombination.sources": [source("Base", false, true), source("B", false, true)] },
  });
  for (const name of ["Base", "B", "T"]) await f.installed(name, [id]);
  await execute(f.env, { mode: "import" });
  await f.installed("B", []);
  await execute(f.env);
  await f.installed("Base", []);
  expect((await validate(f.env)).findings).toMatchObject([
    { category: "blocker", message: expect.stringMatching(/CLI/) },
  ]);
  const run = vi.fn(async () => f.installed("T", []));
  await execute({ ...f.env, run });
  expect(run).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "T" }), { id });
  expect(decode(await f.get("T"))!.actual[id]).toBeUndefined();
});
test("undeclared categories stay unchanged until explicitly managed", async () => {
  const f = await fixture({ T: sources() });
  await f.installed("T", [id]);
  const env = { ...f.env, run: vi.fn(async () => f.installed("T", [])) };
  const snap = await snapshot(env),
    batch = preview(snap, { force: true });
  expect(batch.errors.size).toBe(0);
  await apply(snap, batch);
  expect(env.run).not.toHaveBeenCalled();
  await f.put("T", { ...sources(), [ext]: { remove: [id] } });
  await execute(env, { force: true });
  expect(env.run).toHaveBeenCalledTimes(1);
});
test("global membership never becomes personal demand, but an existing personal requirement survives", async () => {
  const f = await fixture({ Mine: { ...sources(), [ext]: { install: [id] } }, Other: sources() });
  await f.installed("Default", [id], true);
  await f.installed("Mine", [id]);
  await f.installed("Other", [id]);
  await execute(f.env, { mode: "import" });
  const saved = await f.get("Other");
  expect(saved[ext]).toBeUndefined();
  expect(decode(saved)?.globalExtensions).toEqual([id]);
  expect(decode(saved)?.actual).toEqual({});
  expect((await f.get("Mine"))[ext]).toEqual({ install: [id] });
  await f.installed("Default", []);
  await f.installed("Mine", []);
  expect(preview(await snapshot(f.env)).pending).toBe(0);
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
  await expect(apply(snap, preview(snap, { force: true }))).rejects.toThrow();
  expect(await readFile(file, "utf8")).toBe("bad");
});
test("changing active sharing skips the entire shared category and keeps the other independent", async () => {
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
  await f.installed("Child", ["test.common"]);
  await execute(f.env);
  expect(batch.plans[0]?.ops).toMatchObject({ actions: [], missing: [] });
  expect(batch.plans[1]?.ops.missing).toEqual(["test.common"]);
  expect((await f.get("Work")).x).toBe(1);
  expect(decode(await f.get("Work"))?.tracksExtensions).toBe(false);
});
