import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { apply } from "../../src/apply.js";
import { preview } from "../../src/plan.js";
import { snapshot } from "../../src/snapshot.js";
import { decode, encode, stateKey } from "../../src/state.js";
import { fixture, source } from "./fixtures.js";

const id = "test.one";
const local = { identifier: { id }, version: "1", metadata: { source: "gallery" } };
const shared = { ...local, metadata: { source: "gallery", isApplicationScoped: true } };
const settings = { "profileCombination.sources": [source("Base", false, true)] };
async function group() {
  const f = await fixture({
    Base: {},
    Own: settings,
    Child: settings,
    Another: { "profileCombination.sources": [source("Base")] },
    Empty: {},
  });
  const put = (name: string, data: unknown[]) =>
    writeFile(
      join(name === "Default" ? f.extensions : f.profile(name), "extensions.json"),
      JSON.stringify(data),
    );
  const run = vi.fn(async (p: { name: string }) => put(p.name, [local]));
  const env = { ...f.env, run };
  await put("Base", [local]);
  await put("Own", [local]);
  const sn = await snapshot(env);
  await apply(sn, preview(sn));
  expect(run).toHaveBeenCalledTimes(1);
  run.mockClear();
  return { ...f, run, env, putList: put };
}
test("global scope masks both sides of a comparison without changing personal ownership", async () => {
  const f = await group();
  await f.putList("Default", [
    shared,
    { ...local, identifier: { id: "test.onlydefault" } },
    { ...local, identifier: { id: "test.builtin" }, metadata: { isBuiltin: true } },
  ]);
  const sn = await snapshot(f.env);
  expect([...sn.globalExtensions]).toEqual([id]);
  const b = preview(sn);
  expect(b.conflicts).toEqual([]);
  expect(b.pending).toBe(0);
  expect(
    b.plans.every((p) => p.rows.every((row) => row.key !== id) && p.ops.actions.length === 0),
  ).toBe(true);
  await apply(sn, b);
  for (const name of ["Base", "Own", "Child", "Another"]) {
    const state = decode(await f.get(name))!;
    expect(state.globalExtensions).toEqual([id]);
    expect(state.definition.own.has(id)).toBe(["Base", "Own"].includes(name));
  }
  expect(await f.get("Empty")).toEqual({});
  await f.putList("Default", []);
  const back = preview(await snapshot(f.env));
  expect(back.pending).toBe(0);
  expect(back.plans.find((p) => p.item.p.name === "Own")!.state.definition.own.has(id)).toBe(true);
  expect(back.plans.find((p) => p.item.p.name === "Child")!.state.definition.own.has(id)).toBe(
    false,
  );
  expect(back.plans.find((p) => p.item.p.name === "Another")!.final.has(id)).toBe(false);
  expect(f.run).not.toHaveBeenCalled();
});
test("leaving global scope only asks about missing or extra copies", async () => {
  const f = await group();
  await f.putList("Default", [shared]);
  const sn = await snapshot(f.env);
  await apply(sn, preview(sn));
  await f.putList("Default", []);
  await f.putList("Own", []);
  await f.putList("Another", [local]);
  const result = preview(await snapshot(f.env));
  expect(result.conflicts).toEqual([]);
  expect(result.pending).toBe(2);
  const own = result.plans.find((p) => p.item.p.id === "Own")!;
  expect(own.rows[0]).toMatchObject({ choice: undefined, restoreOwn: true });
  const back = preview(await snapshot(f.env), {
    decisions: new Map([
      ["Own", new Map([[id, { choice: "override", signature: own.rows[0]!.signature }]])],
    ]),
  });
  expect(back.plans.find((p) => p.item.p.id === "Own")?.ops.actions).toEqual([
    { id, install: true },
  ]);
  expect(result.plans.find((p) => p.item.p.id === "Another")?.rows[0]).toMatchObject({
    choice: undefined,
    protectLocal: true,
  });
  expect(f.run).not.toHaveBeenCalled();
});
test("legacy state keeps verified ownership and asks about an unknown ordinary ID", async () => {
  const f = await group();
  const data = await f.get("Child");
  const old = decode(data)!;
  delete old.globalExtensions;
  old.installed = [];
  await f.put("Child", { ...data, [stateKey]: encode(old) });
  expect(preview(await snapshot(f.env)).pending).toBe(0);
  old.upstream = {};
  await f.put("Child", { ...data, [stateKey]: encode(old) });
  expect(preview(await snapshot(f.env)).pending).toBe(1);
  await f.putList("Default", [shared]);
  const b = preview(await snapshot(f.env));
  expect(b.pending).toBe(0);
  expect(b.plans.every((p) => !p.ops.actions.length)).toBe(true);
});
test("a former source keeps its own globally provided IDs when becoming a target", async () => {
  const f = await group();
  await f.putList("Default", [shared]);
  await f.putList("Base", []);
  const sharedOnly = await snapshot(f.env);
  await apply(sharedOnly, preview(sharedOnly));
  await f.put("Base", {
    ...(await f.get("Base")),
    "profileCombination.sources": [source("Empty")],
  });
  const target = await snapshot(f.env);
  const sync = preview(target);
  expect(sync.pending).toBe(0);
  expect((await apply(target, sync)).every((r) => r.ok)).toBe(true);
  expect(decode(await f.get("Base"))?.definition.own.get(id)).toBe("gallery");
  await f.putList("Default", []);
  const back = preview(await snapshot(f.env));
  expect(back.plans.find((p) => p.item.p.id === "Base")?.rows[0]).toMatchObject({
    key: id,
    choice: undefined,
    restoreOwn: true,
  });
  expect(f.run).not.toHaveBeenCalled();
});

test("removing an inherited ID from both inventories is a single compatible review", async () => {
  const f = await group();
  await f.putList("Base", []);
  await f.putList("Child", []);
  const batch = preview(await snapshot(f.env));
  expect(batch.conflicts).toEqual([]);
  const child = batch.plans.find((p) => p.item.p.id === "Child")!;
  expect(child.rows).toMatchObject([
    { key: id, localChange: true, sourceChange: true, choice: undefined },
  ]);
  expect(child.ops.actions).toEqual([]);
});
test("a missing global inventory cannot erase a recorded personal requirement", async () => {
  const f = await group();
  await f.putList("Default", [shared]);
  const before = await snapshot(f.env);
  await apply(before, preview(before));
  await f.put("Own", { ...(await f.get("Own")), "profileCombination.sources": [source("Base")] });
  await writeFile(join(f.extensions, "extensions.json"), "{");
  const unreadable = await snapshot(f.env);
  for (const batch of [preview(unreadable), preview(unreadable, { restore: new Set(["Own"]) })]) {
    expect(batch.errors.get("Own")).toContain("global extensions");
    await expect(apply(unreadable, batch)).rejects.toThrow();
  }
  expect(decode(await f.get("Own"))?.definition.own.has(id)).toBe(true);
  expect(f.run).not.toHaveBeenCalled();
});

test("a remaining source keeps an inherited extension when a later source uninstalls it", async () => {
  const f = await fixture({
    Base: {},
    Other: {},
    Work: {
      "profileCombination.sources": [source("Base", false, true), source("Other", false, true)],
    },
  });
  const put = (name: string, list: unknown[]) =>
    writeFile(join(f.profile(name), "extensions.json"), JSON.stringify(list));
  await put("Base", [local]);
  await put("Other", [local]);
  const run = vi.fn(async () => put("Work", [local]));
  const env = { ...f.env, run };
  const before = await snapshot(env);
  await apply(before, preview(before));
  await put("Other", []);
  const after = await snapshot(env);
  const batch = preview(after);
  expect(batch.pending).toBe(0);
  expect(batch.plans[0]?.ops.actions).toEqual([]);
  expect(batch.plans[0]?.rows[0]).toMatchObject({ key: id, provider: "Base", choice: "inherit" });
  expect((await apply(after, batch)).every((r) => r.ok)).toBe(true);
  expect(run).toHaveBeenCalledTimes(1);
  expect(preview(await snapshot(env)).pending).toBe(0);
});
