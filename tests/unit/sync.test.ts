import { readFile } from "node:fs/promises";
import { expect, test } from "vite-plus/test";
import { saveConfig } from "../../src/apply.js";
import { preview } from "../../src/plan.js";
import { bindingPath, snapshot } from "../../src/snapshot.js";
const stateKey = "profileCombination.state";
import { unit } from "../../src/units.js";
import { root, fixture, execute, source, sources } from "./fixtures.js";

const settings = "profileCombination.settings";
const imp = (id: string) => ({ mode: "import", target: { id, resource: "settings" } }) as const;

test("apply uses the full graph, then import all current settings of one selected profile", async () => {
  const f = await fixture({
    Work: sources("Python"),
    Python: sources("Base"),
    Base: { ...root, font: 14, indent: 2, flag: false },
  });
  const first = await execute(f.env);
  expect(first.plans.map((p) => p.item.p.name)).toEqual(["Python", "Work"]);
  expect(await f.get("Base")).not.toHaveProperty(stateKey);
  const child = await f.get("Work");
  expect(child).toMatchObject({ font: 14, indent: 2, flag: false });
  const middle = await f.get("Python");
  await f.put("Python", { ...middle, font: 16, [settings]: { override: { indent: 4 } } });
  await execute(f.env, imp("Python"));
  const imported = await f.get("Python");
  expect(imported).toMatchObject({
    font: 16,
    indent: 2,
    [settings]: { override: { font: 16 } },
  });
  expect(await f.get("Work")).toEqual(child);
  await execute(f.env, imp("Python"));
  expect(await f.get("Python")).toEqual(imported);
  expect(await f.get("Work")).toEqual(child);
  await execute(f.env);
  expect(await f.get("Work")).toMatchObject({ font: 16, indent: 2 });
  await f.put("Python", { ...(await f.get("Python")), [settings]: { override: {} } });
  await execute(f.env);
  expect(await f.get("Work")).toMatchObject({ font: 14, indent: 2 });
});

test("initial import adopts equal values, owns local values, and excludes missing items", async () => {
  const f = await fixture({
    Root: { ...root, same: 1, diff: 2, later: 3, explicit: 4 },
    A: {
      ...sources("Root"),
      same: 1,
      diff: 20,
      only: null,
      explicit: 4,
      [settings]: { override: { explicit: 4 } },
    },
  });
  const snap = await snapshot(f.env);
  const batch = preview(snap);
  expect(batch.plans[0]?.final.get(unit("diff"))).toBe(2);
  await expect(readFile(bindingPath(f.env))).rejects.toMatchObject({ code: "ENOENT" });
  await execute(f.env, imp("A"));
  const data = await f.get("A");
  expect(data[settings]).toEqual({
    override: { diff: 20, only: null, explicit: 4 },
    remove: ["later"],
  });
  expect(data.later).toBeUndefined();
  await f.put("Root", { ...root, same: 5, diff: 6, later: 7, explicit: 8 });
  await execute(f.env);
  expect(await f.get("A")).toMatchObject({ same: 5, diff: 20, only: null, explicit: 4 });
  expect((await f.get("A")).later).toBeUndefined();
});
test("importing a deletion adds a removal only while upstream provides that unit", async () => {
  const f = await fixture({
    Base: { ...root, a: 1, b: 2 },
    Work: { ...sources("Base"), [settings]: { override: { b: 4, c: 3 } } },
  });
  await execute(f.env);
  const data = await f.get("Work");
  delete data.a;
  delete data.b;
  delete data.c;
  await f.put("Work", data);
  await execute(f.env, imp("Work"));
  const conf = await f.get("Work");
  expect(conf[settings]).toEqual({ override: {}, remove: ["a", "b"].sort() });
  await execute(f.env);
  expect((await f.get("Work")).a).toBeUndefined();
});
test("an applied target can become a stateless root without changing the current file contents", async () => {
  const f = await fixture({
    Base: { ...root, font: 14 },
    Work: sources("Base"),
    Child: sources("Work"),
  });
  await execute(f.env);
  await f.put("Work", { ...root, font: 18, [stateKey]: "old" });
  await execute(f.env);
  expect(await f.get("Work")).toEqual({ ...root, font: 18, [stateKey]: "old" });
  expect((await f.get("Child")).font).toBe(18);
  expect((await snapshot(f.env)).bindings['["Child","profile:Work"]']).toBe("Work");
  await f.put("Work", { font: 18, ...sources("Base") });
  expect(preview(await snapshot(f.env)).errors.size).toBe(0);
});
test("dropping the last source releases the resource, ID and ignore by themselves never take over", async () => {
  const f = await fixture({
    A: { ...root, font: 14 },
    B: sources("A"),
    C: { "profileCombination.id": "test", font: 1 },
    D: { [settings]: { ignore: ["z"] }, font: 2 },
  });
  await execute(f.env);
  const data = await f.get("B");
  delete data["profileCombination.sources"];
  await f.put("B", data);
  await execute(f.env);
  expect((await f.get("B")).font).toBe(14);
  expect((await f.get("C"))[stateKey]).toBeUndefined();
  expect((await f.get("D"))[stateKey]).toBeUndefined();
});
test("re-binding is local to the direct sources and a stale native ID blocks both directions", async () => {
  const f = await fixture({
    base: { ...root, font: 14 },
    mid: sources("base"),
    work: sources("mid"),
  });
  await execute(f.env);
  await f.put("new", root);
  await f.register([{ name: "base", location: "new" }, ...f.entries.slice(1)]);
  const snap = await snapshot(f.env);
  expect(preview(snap).errors.get("mid")).toContain("Rebind");
  await expect(saveConfig(snap, "work", { sources: [source("mid")] }, true)).rejects.toThrow(
    /Rebind/,
  );
  await saveConfig(snap, "mid", { sources: [source("base")] }, true);
  await execute(f.env);
});
test("an unrelated apply or import preserves unmatched removals and existing path notation", async () => {
  const mask = ["absent", ["font"]];
  const f = await fixture({
    Default: { "workbench.settings.applyToAllProfiles": ["shared"] },
    Base: { ...root, font: 14, tab: 2 },
    Work: { ...sources("Base"), [settings]: { remove: mask }, shared: 1 },
  });
  await execute(f.env);
  const before = await f.get("Work");
  expect(before[settings]).toEqual({ remove: mask });
  expect(before.shared).toBe(1);
  delete before.tab;
  await f.put("Work", before);
  await execute(f.env, imp("Work"));
  expect((await f.get("Work"))[settings]).toEqual({ remove: [...mask, "tab"] });
});
test("empty language groups in the definition survive unrelated changes", async () => {
  const f = await fixture({
    A: { ...sources(), [settings]: { override: { "[python]": {} } }, tab: 2 },
  });
  await execute(f.env, imp("A"));
  expect((await f.get("A"))[settings]).toEqual({ override: { "[python]": {}, tab: 2 } });
});
