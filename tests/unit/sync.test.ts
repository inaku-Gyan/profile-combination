import { expect, test } from "vite-plus/test";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { apply, saveConfig } from "../../src/apply.js";
import { config, prefix } from "../../src/config.js";
import { preview, type Batch } from "../../src/plan.js";
import { snapshot } from "../../src/snapshot.js";
import { decode, stateKey } from "../../src/state.js";
import { unit } from "../../src/units.js";
import type { Choice, Selection } from "../../src/merge.js";
import { fixture, sources, source } from "./fixtures.js";

function choose(b: Batch, choice: Choice = "inherit") {
  const decisions = new Map<string, Map<string, Selection>>();
  for (const p of b.plans)
    decisions.set(
      p.item.p.id,
      new Map(
        p.rows.filter((r) => !r.choice).map((r) => [r.key, { choice, signature: r.signature }]),
      ),
    );
  return { decisions };
}
test("full preview is read-only and applies unopened intermediates before their children", async () => {
  const f = await fixture({
    Base: { font: 14 },
    Web: sources("Base"),
    Work: { ...sources("Web"), local: 2 },
  });
  const before = await readFile(f.path("Work"), "utf8");
  const s = await snapshot(f.env);
  expect(preview(s).plans.map((p) => p.item.p.name)).toEqual(["Web", "Work"]);
  const b = preview(s);
  expect(await readFile(f.path("Work"), "utf8")).toBe(before);
  expect(b.plans[0]?.final.get(unit("font"))).toBe(14);
  const result = await apply(s, b);
  expect(result.every((r) => r.ok)).toBe(true);
  expect((await f.get("Web")).font).toBe(14);
  expect((await f.get("Base")).font).toBe(14);
  const data = await f.get("Work");
  expect(data.font).toBe(14);
  const state = decode(data)!;
  expect(state.definition.own.has(unit("font"))).toBe(false);
  expect(state.definition.own.get(unit("local"))).toBe(2);
  const next = await snapshot(f.env);
  const repeat = preview(next);
  expect(repeat.plans[0]!.rows.every((r) => r.group === "unchanged")).toBe(true);
  await apply(next, repeat);
  expect((await f.get("Work"))[stateKey]).toBe(data[stateKey]);
});

test("upstream choices invalidate affected child decisions only", async () => {
  const f = await fixture({
    A: { font: 14 },
    B: { ...sources("A"), font: 16 },
    C: { ...sources("B"), font: 19, y: 4 },
  });
  const s = await snapshot(f.env);
  const first = preview(s);
  expect(first.pending).toBe(2);
  const picks = choose(first);
  const now = preview(s, picks);
  expect(now.plans[1]!.rows.find((r) => r.key === unit("font"))!.upstream).toBe(14);
  expect(now.pending).toBe(1);
  const child = now.plans[1]!.rows.find((r) => r.key === unit("font"))!;
  picks.decisions.get("C")!.set(child.key, { choice: "inherit", signature: child.signature });
  const ready = preview(s, picks);
  expect(ready.pending).toBe(0);
  expect((await apply(s, ready)).every((r) => r.ok)).toBe(true);
  expect((await f.get("C")).font).toBe(14);
  expect((await f.get("C")).y).toBe(4);
});
test.each([undefined, []])(
  "removing all sources (%j) asks before removal and preserves local values",
  async (value) => {
    const f = await fixture({ Base: { font: 14 }, Work: { ...sources("Base"), mine: 1 } });
    const s = await snapshot(f.env);
    await apply(s, preview(s));
    await f.put("Work", { ...(await f.get("Work")), [prefix + "sources"]: value });
    const next = await snapshot(f.env);
    const b = preview(next);
    expect(b.pending).toBe(1);
    await expect(apply(next, b)).rejects.toThrow(/Choose/);
    await apply(next, preview(next, choose(b)));
    const data = await f.get("Work");
    expect(data.font).toBeUndefined();
    expect(data.mine).toBe(1);
  },
);

test("a broken branch prevents every write, including independent targets", async () => {
  const f = await fixture({
    X: { font: 14 },
    Y: sources("X"),
    Z: sources("Missing"),
    Else: { ok: true },
    Good: sources("Else"),
  });
  const s = await snapshot(f.env);
  const b = preview(s);
  expect(b.errors.has("Z")).toBe(true);
  await f.put("X", { font: 22 });
  await expect(apply(s, b)).rejects.toThrow();
  expect(await f.get("Y")).toEqual(sources("X"));
  expect((await f.get("Good")).ok).toBeUndefined();
  const dirty = await snapshot({ ...f.env, dirty: (path) => path === f.path("Y") });
  expect(preview(dirty).errors.has("Y")).toBe(true);
});

test("JSONC, graphical config, alias references and explicit same-name rebind use identical controls", async () => {
  const f = await fixture({
    A: { "profileCombination.id": "base", value: 12 },
    B: '{ // keep\n "personal":"hi",\n}',
  });
  await saveConfig(
    await snapshot(f.env),
    "B",
    config({ sources: [{ id: "base", settings: true, extensions: false }] }),
  );
  const s = await snapshot(f.env);
  await apply(s, preview(s));
  expect(await readFile(f.path("B"), "utf8")).toContain("// keep");
  await f.put("copy", await f.get("A"));
  await f.register([{ location: "copy", name: "New" }, f.entries[1]]);
  const restored = await snapshot(f.env);
  expect(preview(restored).errors.get("B")).toContain("Rebind");
  await saveConfig(restored, "B", restored.items.get("B")!.p.config, true);
  expect(preview(await snapshot(f.env)).errors.size).toBe(0);
});

test("partial CLI failure keeps a complete recovery point. Retry never repeats successful installs", async () => {
  const f = await fixture({
    A: {},
    B: { "profileCombination.sources": [source("A", true, true)] },
  });
  const s = await snapshot(f.env);
  await apply(s, preview(s));
  const old = (await f.get("B"))[stateKey];
  const extensions = ["x.ok", "x.error"].map((id) => ({
    identifier: { id },
    version: "1",
    relativeLocation: id + "-1",
    metadata: { source: "gallery" },
  }));
  for (const e of extensions) {
    const folder = join(f.extensions, e.relativeLocation);
    await mkdir(folder);
    await writeFile(
      join(folder, "package.json"),
      JSON.stringify({ publisher: "x", name: e.identifier.id.split(".")[1], version: "1" }),
    );
  }
  await writeFile(join(f.profile("A"), "extensions.json"), JSON.stringify(extensions));
  const calls: string[] = [];
  let fail = true;
  const installed: typeof extensions = [];
  const env = {
    ...f.env,
    run: async (_p: unknown, op: { id: string }) => {
      calls.push(op.id);
      if (op.id === "x.error" && fail) throw new Error("offline");
      installed.push(extensions.find((e) => e.identifier.id === op.id)!);
      await writeFile(join(f.profile("B"), "extensions.json"), JSON.stringify(installed));
    },
  };
  const fresh = await snapshot(env);
  const first = preview(fresh);
  expect(first.pending).toBe(2);
  const results = await apply(fresh, preview(fresh, choose(first)));
  expect(results.some((r) => !r.ok)).toBe(true);
  const partial = decode(await f.get("B"))!;
  expect(partial.definition).toEqual(decode({ [stateKey]: old })?.definition);
  expect((await f.get("B"))[stateKey]).toBe(old);
  fail = false;
  const retry = await snapshot(env);
  const second = preview(retry);
  // The completed install is visible, but its ownership still needs confirmation.
  expect(second.pending).toBe(2);
  expect((await apply(retry, preview(retry, choose(second)))).every((r) => r.ok)).toBe(true);
  expect(calls).toEqual(["x.ok", "x.error", "x.error"]);
  expect(decode(await f.get("B"))!.result).toMatchObject({
    "x.ok": "installed",
    "x.error": "installed",
  });
});

test("saving a new source binds it locally and a rebind cannot authorize a different layer", async () => {
  const f = await fixture({ A: { font: 14 }, B: {}, C: sources("B") });
  await saveConfig(await snapshot(f.env), "B", { sources: [source("A")] });
  await f.put("replacement", { font: 16 });
  await f.register([{ location: "replacement", name: "A" }, f.entries[1], f.entries[2]]);
  const changed = await snapshot(f.env);
  expect(preview(changed).errors.get("B")).toContain("Rebind");
  await expect(saveConfig(changed, "C", changed.items.get("C")!.p.config, true)).rejects.toThrow(
    /Rebind/,
  );
  await saveConfig(changed, "B", changed.items.get("B")!.p.config, true);
  expect(preview(await snapshot(f.env)).errors.size).toBe(0);
});

test("new global merge rules do not turn inherited values of an intermediate into overrides", async () => {
  const f = await fixture({
    Default: {},
    A: { options: { font: 14 } },
    B: sources("A"),
    C: sources("B"),
  });
  const original = await snapshot(f.env);
  await apply(original, preview(original));
  await f.put("Default", {
    "profileCombination.global.settings": { mergeRules: { options: "deep" } },
  });
  await f.put("A", { ...(await f.get("A")), options: { font: 16 } });
  const result = preview(await snapshot(f.env));
  expect(result.conflicts).toEqual([]);
  expect(result.plans[0]?.rows.find((r) => r.key === unit(["options", "font"]))?.upstream).toBe(16);
});
