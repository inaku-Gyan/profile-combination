import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { test, expect, vi } from "vite-plus/test";
import { apply, preflight, saveConfig } from "../../src/apply.js";
import { preview, prepare } from "../../src/plan.js";
import { snapshot } from "../../src/snapshot.js";
const stateKey = "profileCombination.state";
import { fixture, root, source, sources, execute } from "./fixtures.js";

const settings = "profileCombination.settings",
  extensions = "profileCombination.extensions";
const target = { id: "Work", resource: "settings" } as const;
const ext = { id: "Work", resource: "extensions" } as const;
const both = { "profileCombination.sources": [source("Base", true, true)] };

test("scoped settings ignore missing extensions, unrelated branches and unselected sources, including on recheck", async () => {
  const work = {
    "profileCombination.sources": [source("Base"), source("Lost", false, true)],
    [extensions]: { install: ["missing.tool"] },
    [settings]: { ignore: ["mine"] },
    mine: 7,
  };
  const f = await fixture({ Base: { ...root, theme: "dark" }, Work: work, Bad: sources("No") });
  await writeFile(join(f.profile("Work"), "extensions.json"), "invalid");
  const env = { ...f.env, probe: vi.fn(), run: vi.fn() };
  const snap = await snapshot(env);
  expect(preview(snap).errors.size).toBeGreaterThan(0);
  const batch = await prepare(snap, undefined, target);
  expect(batch.errors.size).toBe(0);
  expect(batch.plans.map((p) => p.item.p.name)).toEqual(["Work"]);
  await f.put("Bad", { ...sources("Still missing"), x: 12 });
  await apply(snap, batch, true);
  expect(await f.get("Work")).toMatchObject({ ...work, theme: "dark" });
  expect((await f.get("Work"))[stateKey]).toBeUndefined();
  expect(env.probe).not.toHaveBeenCalled();
  expect(env.run).not.toHaveBeenCalled();
  expect(await f.get("Bad")).toEqual({ ...sources("Still missing"), x: 12 });
});
test("a saved upstream target supplies its rules even during a focused import", async () => {
  const base = { [settings]: { override: { x: "saved" } }, x: "local" };
  const f = await fixture({
    Base: base,
    Work: { ...both, x: "saved", custom: 42, [extensions]: { install: ["org.ext"] } },
    Child: sources("Work"),
  });
  await execute(f.env, { target, mode: "import" });
  expect((await f.get("Work"))[settings]).toEqual({ override: { custom: 42 } });
  expect((await f.get("Work"))[extensions]).toEqual({ install: ["org.ext"] });
  expect(await f.get("Base")).toEqual(base);
  expect(await f.get("Child")).toEqual(sources("Work"));
});
test("each resource preserves unapplied local edits and original bindings", async () => {
  const f = await fixture({
    Base: { ...root, x: 1 },
    Tools: root,
    Work: { "profileCombination.sources": [source("Base"), source("Tools", false, true)] },
  });
  await f.installed("Tools", ["dev.one"]);
  await f.installed("Work", ["dev.one"]);
  await execute(f.env);
  const first = await f.get("Work");
  await f.put("Work", { ...first, x: 2 });
  await f.installed("Work", ["dev.one", "dev.extra"]);
  const run = vi.fn(async () => f.installed("Work", ["dev.one"]));
  const env = { ...f.env, run };
  await execute(env, { target: ext });
  const next = await f.get("Work");
  expect(next.x).toBe(2);
  expect(run).toHaveBeenCalledTimes(1);
  expect(next).toEqual({ ...first, x: 2 });
  expect(Object.keys((await snapshot(env)).bindings)).toHaveLength(2);
  await f.installed("Work", []);
  await execute(env, { target, mode: "import" });
  const saved = await f.get("Work");
  expect(saved[settings]).toEqual({ override: { x: 2 } });
  expect(saved[stateKey]).toBeUndefined();
  expect(Object.keys((await snapshot(env)).bindings)).toHaveLength(2);
  expect(run).toHaveBeenCalledTimes(1);
});
test("an extension-only first sync never marks settings accepted, even on legacy state", async () => {
  const legacy = deflateRawSync(JSON.stringify({ v: 2 })).toString("base64");
  const f = await fixture({ Base: { ...root, x: 1 }, Work: { ...both, x: 5, [stateKey]: legacy } });
  await execute(f.env, { target: ext });
  expect((await f.get("Work"))[stateKey]).toBe(legacy);
  await execute(f.env, { target, mode: "import" });
  expect((await f.get("Work"))[settings]).toEqual({ override: { x: 5 } });
});
test("preflight checks the selected source and rejects a stale or incomplete plan", async () => {
  const f = await fixture({ Base: { ...root, x: 1 }, Work: both });
  const snap = await snapshot(f.env);
  const batch = preview(snap, { target });
  await expect(preflight(snap, { ...batch, plans: [] })).rejects.toThrow(/scope changed/);
  await f.put("Base", { ...root, x: 2 });
  await expect(apply(snap, batch)).rejects.toThrow(/changed since preview/);
  expect(await f.get("Work")).toEqual(both);
  await f.register([
    { location: "Other", name: "Base" },
    { location: "Work", name: "Work" },
  ]);
  await f.put("Other", { ...root, x: 1 });
  await expect(apply(snap, batch)).rejects.toThrow(/changed since preview/);
});
test("section saves ignore other drafts, empty switches and unrelated rule errors", async () => {
  const f = await fixture({
    Work: { ...sources(), [extensions]: { install: ["dev.tool"], ignore: ["dev.tool"] } },
  });
  const empty = { settings: true, extensions: false };
  await saveConfig(
    await snapshot(f.env),
    "Work",
    { settings: {}, id: "altered", extensions: null },
    false,
    empty,
    "settings",
  );
  expect(await f.get("Work")).toEqual({
    ...sources(),
    [extensions]: { install: ["dev.tool"], ignore: ["dev.tool"] },
    [settings]: { override: {} },
  });
  await saveConfig(
    await snapshot(f.env),
    "Work",
    { extensions: { ignore: ["dev.tool"] }, settings: "invalid" },
    false,
    { ...empty, settings: false },
    "extensions",
  );
  await saveConfig(
    await snapshot(f.env),
    "Work",
    { id: "work", sources: [], root: false, settings: {} },
    false,
    { ...empty, settings: false },
    "metadata",
  );
  expect(await f.get("Work")).toEqual({
    ...sources(),
    "profileCombination.id": "work",
    [settings]: { override: {} },
    [extensions]: { ignore: ["dev.tool"] },
  });
});
test("a focused operation cannot enable an unselected resource or write a read-only profile", async () => {
  const f = await fixture({ Base: root, Work: sources("Base") });
  const snap = await snapshot(f.env);
  for (const request of [ext, { ...target, id: "Base" }, { ...target, id: "missing" }]) {
    const batch = preview(snap, { target: request });
    expect(batch.errors.size).toBe(1);
    await expect(apply(snap, batch)).rejects.toThrow(/No safe operations/);
  }
});

test("scoped writes forget removed references but keep the other resource's bindings", async () => {
  const tools = source("Tools", false, true);
  const f = await fixture({
    Base: { ...root, x: 1 },
    New: { ...root, x: 2 },
    Tools: root,
    Work: { "profileCombination.sources": [source("Base"), tools] },
  });
  await execute(f.env);
  await f.put("Work", {
    ...(await f.get("Work")),
    "profileCombination.sources": [source("New"), tools],
  });
  await execute(f.env, { target });
  expect(Object.values((await snapshot(f.env)).bindings).sort()).toEqual(["New", "Tools"]);
});
