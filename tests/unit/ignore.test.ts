import { readFile } from "node:fs/promises";
import { expect, test, vi } from "vite-plus/test";
import { execute, fixture, root, source, sources } from "./fixtures.js";
import { decode, stateKey } from "../../src/state.js";
import { snapshot } from "../../src/snapshot.js";
import { preview } from "../../src/plan.js";
import { apply } from "../../src/apply.js";
import { unit } from "../../src/units.js";

const settings = "profileCombination.settings",
  ext = "profileCombination.extensions",
  mini = "editor.minimap.enabled";
test("a local toggle never enters B or shadows ancestors, even in a diamond", async () => {
  const f = await fixture({
    Root: { ...root, [mini]: true },
    A: { ...sources("Root"), [settings]: { ignore: [mini] }, [mini]: false },
    B: sources("Root"),
    W: sources("B", "A"),
  });
  await execute(f.env);
  const a = await f.get("A"),
    state = decode(a)!;
  expect(a[mini]).toBe(false);
  expect((await f.get("W"))[mini]).toBe(true);
  expect(state.ignore).toContain(unit(mini));
  for (const m of [state.own, state.actual, state.upstream]) expect(m[unit(mini)]).toBeUndefined();
  await f.put("A", { ...a, [mini]: true });
  await execute(f.env, { mode: "import" });
  expect((await f.get("A"))[stateKey]).toBe(a[stateKey]);
  const next = await f.get("A");
  delete next[mini];
  await f.put("A", next);
  await execute(f.env);
  expect((await f.get("A"))[mini]).toBeUndefined();
});
test("ignore immediately forgets tracked membership. Re-entering a unit uses first import while others remain inherited", async () => {
  const f = await fixture({ R: { ...root, font: 1, x: 1 }, W: sources("R") });
  await execute(f.env);
  await f.put("W", { ...(await f.get("W")), font: 2, [settings]: { ignore: ["font"] } });
  await execute(f.env);
  const w = await f.get("W");
  expect(decode(w)?.actual[unit("font")]).toBeUndefined();
  await f.put("R", { ...root, font: 3, x: 2 });
  await f.put("W", { ...w, [settings]: {} });
  expect(preview(await snapshot(f.env)).pending).toBe(0);
  await execute(f.env, { mode: "import" });
  expect((await f.get("W"))[settings]).toEqual({ override: { font: 2 } });
  await execute(f.env);
  expect(await f.get("W")).toMatchObject({ font: 2, x: 2 });
});
test("preserve ignored children, comments, shared keys, language scopes and out of scope MCP", async () => {
  const f = await fixture({
    Default: { "workbench.settings.applyToAllProfiles": ["shared"] },
    Base: {
      ...root,
      "files.exclude": { a: true, b: true },
      x: 1,
      "[python]": { x: 2 },
      shared: 1,
      mcp: { secret: 1 },
    },
    W: `{
 // note
 "profileCombination.sources":[{"profile":"Base","settings":true,"extensions":false}],
 "profileCombination.settings":{"ignore":["x",["files.exclude","a"]]},
 "files.exclude":{"a":false}, "x":7, "shared":6, "mcp":{"private":true}
 }`,
  });
  await execute(f.env);
  expect(await f.get("W")).toMatchObject({
    "files.exclude": { a: false, b: true },
    x: 7,
    "[python]": { x: 2 },
    shared: 6,
    mcp: { private: true },
  });
  expect(await readFile(f.path("W"), "utf8")).toContain("// note");
  await f.put("Base", { ...root, "files.exclude": null });
  const snap = await snapshot(f.env),
    batch = preview(snap, { force: true });
  expect(batch.errors.get("W")).toMatch(/ignored/);
  await expect(apply(snap, batch)).rejects.toThrow();
});
test("ordinary ignored extensions stay local when installed or missing and never block ancestors", async () => {
  const key = "test.tool",
    local = "test.private";
  const f = await fixture({
    Base: root,
    W: {
      "profileCombination.sources": [source("Base", true, true)],
      [ext]: { ignore: [key, local] },
    },
    Child: { "profileCombination.sources": [source("W", true, true)] },
  });
  await f.installed("Base", [key]);
  await f.installed("W", [local]);
  const run = vi.fn(async () => {});
  const batch = preview(await snapshot({ ...f.env, run }));
  await f.installed("Child", [key]);
  await execute({ ...f.env, run });
  expect(batch.plans.map((p) => p.ops.missing)).toEqual([[], [key]]);
  const saved = await f.get("W");
  expect(decode(saved)?.actual).toEqual({});
  await f.installed("W", []);
  await execute({ ...f.env, run }, { mode: "import" });
  expect((await f.get("W"))[ext]).toEqual({ ignore: [key, local] });
  expect(run).not.toHaveBeenCalled();
});
test("Default only supplies requested, unignored items without a writable baseline", async () => {
  const f = await fixture({
    Default: { x: 1, y: 2, [settings]: { ignore: ["x"] } },
    A: {
      "profileCombination.sources": [{ builtin: "default", settings: true, extensions: false }],
    },
  });
  await execute(f.env);
  expect((await f.get("Default"))[stateKey]).toBeUndefined();
  expect((await f.get("A")).x).toBeUndefined();
  expect((await f.get("A")).y).toBe(2);
});
