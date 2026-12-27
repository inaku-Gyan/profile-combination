import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { apply } from "../../src/apply.js";
import { settingContent, unit } from "../../src/units.js";
import { preview } from "../../src/plan.js";
import { snapshot, type Environment } from "../../src/snapshot.js";
import { decode, stateKey } from "../../src/state.js";
import { fixture, sources, source } from "./fixtures.js";

const minimap = "editor.minimap.enabled",
  settings = "profileCombination.settings",
  extensions = "profileCombination.extensions";
const ignore = { ignore: [minimap] };
const tool = "pub.test";
const both = (name: string) => ({ "profileCombination.sources": [source(name, true, true)] });
async function sync(env: Environment) {
  const snap = await snapshot(env);
  const batch = preview(snap);
  expect([...batch.errors]).toEqual([]);
  expect(batch.pending).toBe(0);
  expect((await apply(snap, batch)).filter((r) => !r.ok)).toEqual([]);
  return batch;
}
test("toggling a local minimap never enters decisions or the stored baseline, and descendants still see the ancestor", async () => {
  const f = await fixture({
    Base: { [minimap]: true },
    Mid: { ...sources("Base"), [minimap]: false, [settings]: ignore },
    Leaf: sources("Mid"),
  });
  const first = await sync(f.env);
  expect(first.plans[0]!.rows).toEqual([]);
  expect(first.plans[1]!.rows[0]!.provider).toBe("Base");
  const initial = await f.get("Mid");
  expect(initial[minimap]).toBe(false);
  expect((await f.get("Leaf"))[minimap]).toBe(true);
  const state = decode(initial)!;
  expect(state.definition.own.size).toBe(0);
  expect(state.definition.settings.ignore).toEqual([minimap]);
  expect(state.upstream).toEqual({});
  expect(state.result).toEqual({});
  expect(state.content).toBe(settingContent(new Map()));
  for (const value of [undefined, true, false]) {
    await f.put("Mid", { ...initial, [minimap]: value });
    const batch = await sync(f.env);
    expect(batch.conflicts).toEqual([]);
    expect(batch.plans[0]!.rows).toEqual([]);
    expect(batch.plans[1]!.rows[0]!.group).toBe("unchanged");
    const next = await f.get("Mid");
    expect(next[minimap]).toBe(value);
    expect(next[stateKey]).toBe(initial[stateKey]);
  }
});

test("ignore never shadows another source, including through a diamond", async () => {
  const f = await fixture({
    Base: { font: 14 },
    A: { ...sources("Base"), font: 16 },
    B: { ...sources("Base"), font: 18, [settings]: { ignore: ["font"] } },
    C: sources("A", "B"),
  });
  const snap = await snapshot(f.env);
  const first = preview(snap);
  const row = first.plans[0]!.rows[0]!;
  expect(first.plans[2]!.rows[0]?.waitingFor).toBe("A");
  const resolved = preview(snap, {
    decisions: new Map([
      ["A", new Map([[row.key, { choice: "override", signature: row.signature }]])],
    ]),
  });
  expect(resolved.pending).toBe(0);
  expect(resolved.plans[2]!.final.get(unit("font"))).toBe(16);
  expect((await apply(snap, resolved)).every((r) => r.ok)).toBe(true);
  expect((await f.get("B")).font).toBe(18);
});

test("losing a source through ignore requires manual review but unrelated source-only edits do not create a checkpoint", async () => {
  const f = await fixture({ A: { [minimap]: true }, B: sources("A") });
  await sync(f.env);
  const original = await f.get("A");
  await f.put("A", { ...original, [settings]: ignore });
  const snap = await snapshot(f.env);
  const batch = preview(snap);
  expect(batch.plans[0]!.rows).toMatchObject([
    { key: unit(minimap), local: true, upstream: undefined, choice: undefined, sourceChange: true },
  ]);
  expect(batch.metadata.get("A")!.definition.own.size).toBe(0);
  expect((await f.get("A"))[stateKey]).toBe(original[stateKey]);
  const row = batch.plans[0]!.rows[0]!;
  const resolved = preview(snap, {
    decisions: new Map([
      ["B", new Map([[row.key, { choice: "override", signature: row.signature }]])],
    ]),
  });
  await apply(snap, resolved);
  await f.put("A", { ...(await f.get("A")), [minimap]: false });
  expect(preview(await snapshot(f.env)).metadata.size).toBe(0);
});

test("literal children can stay local beside inherited values, with precise language scope and comments", async () => {
  const key = "files.exclude",
    path = [key, "**/dist"],
    wrap = "editor.wordWrap";
  const f = await fixture({
    Default: { "profileCombination.global.settings": { ignore: [wrap] } },
    A: {
      [key]: { "**/dist": true, "**/build": true },
      [wrap]: "on",
      "[python]": { [wrap]: "on" },
      "[python][javascript]": { [wrap]: "on" },
    },
    B: `{
   "profileCombination.sources":[{"profile":"A","settings":true,"extensions":false}],
   "profileCombination.settings":{"ignore":[["files.exclude","**/dist"],["[python]","editor.wordWrap"]]},
   "files.exclude":{
      // keep this switch
      "**/dist":false
   }
  }`,
  });
  await sync(f.env);
  const b = await f.get("B");
  expect(b[key]).toEqual({ "**/dist": false, "**/build": true });
  expect(await readFile(f.path("B"), "utf8")).toContain("// keep this switch");
  expect(b[wrap]).toBeUndefined();
  expect(b["[python]"]).toBeUndefined();
  expect(b["[python][javascript]"]).toEqual({ [wrap]: "on" });
  expect(decode(b)?.upstream[unit(path)]).toBeUndefined();
  expect(decode(await f.get("A"))!.result[unit(wrap)]).toBeUndefined();
  await f.put("B", { ...b, [key]: { "**/build": true } });
  const second = await sync(f.env);
  expect(second.plans[0]!.rows.some((r) => r.key === unit(path))).toBe(false);
  expect((await f.get("B"))[key]).toEqual({ "**/build": true });
});

test("forgetting an ignore uses first-sync behavior for those units only", async () => {
  const f = await fixture({
    A: { same: 1, diff: 2, added: 3, tracked: 4 },
    B: {
      ...sources("A"),
      same: 1,
      diff: 3,
      mine: 8,
      [settings]: { ignore: ["same", "diff", "added", "mine"] },
    },
  });
  await sync(f.env);
  await f.put("B", { ...(await f.get("B")), [settings]: undefined, tracked: 5 });
  const batch = preview(await snapshot(f.env));
  const row = (name: string) => batch.plans[0]!.rows.find((r) => r.key === unit(name));
  expect(row("same")).toMatchObject({ group: "same", choice: "override" });
  expect(row("diff")).toMatchObject({
    group: "review",
    choice: undefined,
    localChange: false,
    sourceChange: false,
  });
  expect(row("mine")).toMatchObject({ group: "unchanged", choice: "override" });
  expect(row("added")).toMatchObject({ group: "new", choice: "inherit" });
  expect(row("tracked")).toMatchObject({ localChange: true, choice: undefined });
  expect(batch.pending).toBe(2);
  expect(batch.conflicts).toEqual([]);
});

test("ordinary extensions are neither installed nor removed, and shared inventories respect both lists", async () => {
  const f = await fixture({
    Base: {},
    Mid: { ...both("Base"), [extensions]: { ignore: [tool] } },
    Leaf: both("Mid"),
  });
  const put = (name: string, ids: string[]) =>
    writeFile(
      join(name === "Default" ? f.extensions : f.profile(name), "extensions.json"),
      JSON.stringify(
        ids.map((id) => ({ identifier: { id }, version: "1", metadata: { source: "gallery" } })),
      ),
    );
  const run = vi.fn(async () => {});
  const env = { ...f.env, run };
  await put("Base", [tool]);
  await put("Leaf", [tool]);
  await sync(env);
  for (const ids of [[tool], []]) {
    await put("Mid", ids);
    const batch = await sync(env);
    const state = decode(await f.get("Mid"))!;
    expect(state.installed).toEqual([]);
    expect(state.upstream).toEqual({});
    expect(state.result).toEqual({});
    expect(state.definition.own.has(tool)).toBe(false);
    expect(state.definition.extensions.remove).toEqual([]);
    expect(batch.plans[0]!.rows).toEqual([]);
    expect(batch.plans[1]!.rows[0]).toMatchObject({ key: tool, provider: "Base" });
  }
  expect(run).not.toHaveBeenCalled();

  await f.put("Default", { [extensions]: { ignore: ["pub.shared"] } });
  await put("Default", [tool, "pub.shared", "pub.visible"]);
  await f.register(
    f.entries.map((p) => ({ ...p, useDefaultFlags: { extensions: p.name === "Mid" } })),
  );
  const batch = preview(await snapshot(env));
  const leaf = batch.plans.find((p) => p.item.p.id === "Leaf")!;
  expect(Object.keys(leaf.state.upstream)).toEqual(["pub.visible"]);
  expect(leaf.rows.some((r) => r.key === "pub.shared")).toBe(false);
});

test("a read-only Default observation never stores ignored fingerprints in the target", async () => {
  const f = await fixture({
    Default: { [minimap]: true, other: 1 },
    Work: {
      "profileCombination.sources": [{ builtin: "default", settings: true, extensions: false }],
      [settings]: ignore,
    },
  });
  await sync(f.env);
  const old = decode(await f.get("Work"))!;
  expect(Object.keys(old.observed.builtin!.result)).toEqual([unit("other")]);
  await f.put("Default", { [minimap]: false, other: 1 });
  await sync(f.env);
  expect(decode(await f.get("Work"))).toEqual(old);
});
