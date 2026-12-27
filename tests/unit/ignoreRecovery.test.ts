import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { apply, preflight } from "../../src/apply.js";
import { preview } from "../../src/plan.js";
import { snapshot, type Environment } from "../../src/snapshot.js";
import { decode, stateKey } from "../../src/state.js";
import { unit } from "../../src/units.js";
import { fixture, source, sources } from "./fixtures.js";

const settings = "profileCombination.settings",
  extensions = "profileCombination.extensions";
const both = { "profileCombination.sources": [source("Base", true, true)] };
const restore = { restore: new Set(["Work"]) };
async function commit(env: Environment, recovery = false) {
  const snap = await snapshot(env);
  const batch = preview(snap, recovery ? restore : {});
  expect([...batch.errors]).toEqual([]);
  expect(batch.pending).toBe(0);
  expect((await apply(snap, batch)).filter((r) => !r.ok)).toEqual([]);
  return batch;
}
test("a new ignore protects against saved own values, removals and inheritance before the next sync", async () => {
  const f = await fixture({
    Base: { fromBase: 1, blocked: 2 },
    Work: { ...sources("Base"), [settings]: { remove: ["blocked"] }, local: "old", other: 1 },
  });
  await commit(f.env);
  const first = await f.get("Work");
  const ignore = ["local", "fromBase", "blocked"];
  const current = {
    ...first,
    local: "current",
    other: 2,
    fromBase: undefined,
    blocked: "private",
    [settings]: { ignore },
  };
  await f.put("Work", current);
  const snap = await snapshot(f.env);
  for (const batch of [preview(snap), preview(snap, restore)]) {
    expect(batch.plans[0]!.rows.map((r) => r.key)).toEqual([unit("other")]);
    const state = batch.plans[0]!.state;
    expect(state.definition.settings).toEqual({ ignore, remove: [] });
    expect([...state.definition.own.keys()]).toEqual([unit("other")]);
    expect(Object.keys(state.result)).toEqual([unit("other")]);
    expect(state.upstream).toEqual({});
  }
  expect((await f.get("Work"))[stateKey]).toBe(first[stateKey]);
  await commit(f.env, true);
  const after = await f.get("Work");
  expect(after).toMatchObject({
    other: 1,
    local: "current",
    blocked: "private",
    [settings]: { ignore },
  });
  expect(after.fromBase).toBeUndefined();
  expect(decode(after)!.definition.own.has(unit("local"))).toBe(false);
  expect(preview(await snapshot(f.env)).pending).toBe(0);
});

test("restoring twice after unignoring keeps unrecorded local items until a successful sync", async () => {
  const f = await fixture({
    Base: { font: 14, fromBase: 1 },
    Work: { ...sources("Base"), [settings]: { ignore: ["font", "fromBase", "theme"] } },
  });
  await commit(f.env);
  await f.put("Work", { ...(await f.get("Work")), [settings]: undefined, font: 18, theme: "blue" });
  for (let i = 0; i < 2; i++) {
    const batch = await commit(f.env, true);
    expect(batch.plans[0]!.rows).toEqual([]);
    const data = await f.get("Work");
    expect(data).toMatchObject({ font: 18, theme: "blue" });
    expect(data[settings]).toBeUndefined();
    expect(data.fromBase).toBeUndefined();
  }
  const batch = preview(await snapshot(f.env));
  expect(batch.plans[0]!.rows.find((r) => r.key === unit("font"))?.choice).toBeUndefined();
  expect(batch.plans[0]!.rows.find((r) => r.key === unit("fromBase"))?.group).toBe("new");
  expect(batch.plans[0]!.rows.find((r) => r.key === unit("theme"))?.choice).toBe("override");
});

test("restoring a descendant respects a newly ignored value in an ancestor's old definition", async () => {
  const f = await fixture({ Base: { own: 1 }, Work: sources("Base") });
  await commit(f.env);
  await f.put("Base", { ...(await f.get("Base")), [settings]: { ignore: ["own"] } });
  const batch = preview(await snapshot(f.env), restore);
  expect(batch.plans[0]!.final.has(unit("own"))).toBe(false);
  expect(batch.plans[0]!.rows).toMatchObject([{ key: unit("own"), upstream: undefined }]);
  expect(decode(await f.get("Base"))!.definition.own.has(unit("own"))).toBe(true);
});

test.each([null, ["new"], false])(
  "atomic parent %j cannot overwrite an ignored child",
  async (value) => {
    const key = "files.exclude";
    const f = await fixture({ Base: { [key]: value }, Work: sources("Base") });
    await commit(f.env);
    const local = { keep: false, other: true };
    await f.put("Work", {
      ...(await f.get("Work")),
      [key]: local,
      [settings]: { ignore: [[key, "keep"]] },
    });
    const snap = await snapshot(f.env);
    const batch = preview(snap);
    const row = batch.plans[0]!.rows[0]!;
    expect(row).toMatchObject({
      key: unit(key),
      protectedChild: key + " › keep",
      preventRemove: true,
      protectLocal: true,
      choice: undefined,
      local: { other: true },
    });
    const pick = (choice: "delete" | "inherit" | "override") =>
      preview(snap, {
        decisions: new Map([["Work", new Map([[row.key, { choice, signature: row.signature }]])]]),
      });
    for (const unsafe of [pick("delete"), pick("inherit"), preview(snap, restore)])
      await expect(preflight(snap, unsafe)).rejects.toThrow();
    expect(preview(snap, restore).errors.get("Work")).toMatch(/ignored/);
    expect((await apply(snap, pick("override"))).every((r) => r.ok)).toBe(true);
    expect((await f.get("Work"))[key]).toEqual(local);
    expect(preview(await snapshot(f.env)).pending).toBe(0);
  },
);

test("even a first inherited null needs review if it would wipe a local ignored child", async () => {
  const f = await fixture({
    Base: { "files.exclude": null },
    Work: {
      ...sources("Base"),
      "files.exclude": { keep: false },
      [settings]: { ignore: [["files.exclude", "keep"]] },
    },
  });
  const batch = preview(await snapshot(f.env));
  expect(batch.pending).toBe(1);
  expect(batch.plans[0]!.rows[0]?.protectedChild).toContain("keep");
});

test("an ignored edit after preview still invalidates the full-file write stamp", async () => {
  const f = await fixture({
    Base: { font: 1 },
    Work: { ...sources("Base"), [settings]: { ignore: ["x"] } },
  });
  const snap = await snapshot(f.env);
  await f.put("Work", { ...(await f.get("Work")), x: false });
  await expect(apply(snap, preview(snap))).rejects.toThrow(/changed/);
  expect((await f.get("Work")).font).toBeUndefined();
  expect((await f.get("Base"))[stateKey]).toBeUndefined();
});

async function installed(f: Awaited<ReturnType<typeof fixture>>, name: string, ids: string[]) {
  const list = ids.map((id) => ({
    identifier: { id },
    version: "1",
    relativeLocation: id + "-1",
    metadata: { source: "gallery" },
  }));
  const path = join(f.profile(name), "extensions.json");
  await writeFile(path, JSON.stringify(list));
  return path;
}

test("an ignored extension loses installation records without a CLI call or a remove rule", async () => {
  const f = await fixture({ Base: {}, Work: both });
  const id = "pub.tool";
  await installed(f, "Base", [id]);
  const run = vi.fn(async () => {
    await installed(f, "Work", [id]);
  });
  const env = { ...f.env, run };
  await commit(env);
  const previous = await f.get("Work");
  expect(decode(previous)!.installed).toEqual([id]);
  run.mockClear();
  await f.put("Work", { ...previous, [extensions]: { ignore: [id] } });
  const path = await installed(f, "Work", []);
  const snap = await snapshot(env);
  const batch = preview(snap, restore);
  expect(batch.plans[0]!.ops.actions).toEqual([]);
  await installed(f, "Work", [id]);
  await expect(preflight(snap, batch)).rejects.toThrow(/changed/);
  await installed(f, "Work", []);
  await commit(env, true);
  await commit(env);
  expect(await readFile(path, "utf8")).toBe("[]");
  const current = await f.get("Work");
  expect(current[extensions]).toEqual({ ignore: [id] });
  expect(decode(current)!.installed).toEqual([]);
  expect(run).not.toHaveBeenCalled();
  await f.put("Work", { ...current, [extensions]: undefined });
  await commit(env, true);
  expect(run).not.toHaveBeenCalled();
  expect(preview(await snapshot(env)).plans[0]!.rows[0]?.group).toBe("new");
});

test.each(["pack", "dependency"])(
  "ignored extensions still protect %s removals in sync and restore",
  async (kind) => {
    const f = await fixture({
      Base: {},
      Work: { ...both, [extensions]: { ignore: ["pub.local"] } },
    });
    const run = vi.fn(async () => {});
    const env = { ...f.env, run };
    await commit(env);
    for (const name of ["tool", "local"]) {
      const path = join(f.extensions, "pub." + name + "-1");
      await mkdir(path);
      await writeFile(
        join(path, "package.json"),
        JSON.stringify({
          publisher: "pub",
          name,
          version: "1",
          extensionPack: name === "tool" && kind === "pack" ? ["pub.local"] : [],
          extensionDependencies: name === "local" && kind === "dependency" ? ["pub.tool"] : [],
        }),
      );
    }
    await installed(f, "Work", ["pub.tool", "pub.local"]);
    const snap = await snapshot(env);
    const row = preview(snap).plans[0]!.rows[0]!;
    const removal = preview(snap, {
      decisions: new Map([
        ["Work", new Map([[row.key, { choice: "delete", signature: row.signature }]])],
      ]),
    });
    for (const batch of [removal, preview(snap, restore)]) {
      expect(batch.errors.get("Work")).toContain("pub.local");
      await expect(apply(snap, batch)).rejects.toThrow();
    }
    expect(run).not.toHaveBeenCalled();
  },
);

test("clearing a child ignore while switching to replace preserves the newly atomic value until sync", async () => {
  const global = "profileCombination.global.settings";
  const f = await fixture({
    Default: { [global]: { mergeRules: { options: "deep" } } },
    Base: {},
    Work: {
      ...sources("Base"),
      options: { keep: "secret", other: 1 },
      [settings]: { ignore: [["options", "keep"]] },
    },
  });
  await commit(f.env);
  await f.put("Default", { [global]: { mergeRules: { options: "replace" } } });
  await f.put("Work", {
    ...(await f.get("Work")),
    options: { keep: "current", other: 2 },
    [settings]: undefined,
  });
  const batch = await commit(f.env, true);
  expect(batch.plans[0]!.rows).toEqual([]);
  expect((await f.get("Work")).options).toEqual({ keep: "current", other: 2 });
  const saved = decode(await f.get("Work"))!;
  expect(saved.definition.own.size).toBe(0);
  expect(saved.result).toEqual({});
  expect(preview(await snapshot(f.env)).plans[0]!.rows[0]).toMatchObject({
    group: "unchanged",
    choice: "override",
  });
});

test("replacing a whole remove with one child ignore still reviews the other children", async () => {
  const key = "files.exclude";
  const f = await fixture({
    Base: { [key]: { keep: true, other: true } },
    Work: { ...sources("Base"), [settings]: { remove: [key] } },
  });
  await commit(f.env);
  await f.put("Work", { ...(await f.get("Work")), [settings]: { ignore: [[key, "keep"]] } });
  const snap = await snapshot(f.env);
  expect(preview(snap).plans[0]!.rows).toMatchObject([
    { key: unit([key, "other"]), choice: undefined },
  ]);
  const recovery = preview(snap, restore);
  expect(recovery.plans[0]!.final.size).toBe(0);
  expect(recovery.plans[0]!.state.definition.settings.remove).toEqual([[key, "other"]]);
});
