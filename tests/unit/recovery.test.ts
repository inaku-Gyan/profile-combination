import { join } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { deflateRawSync } from "node:zlib";
import { test, expect } from "vite-plus/test";
import { apply } from "../../src/apply.js";
import { preview } from "../../src/plan.js";
import { snapshot } from "../../src/snapshot.js";
import { decode, stateKey } from "../../src/state.js";
import { fixture, sources, source } from "./fixtures.js";

const restore = (...ids: string[]) => ({ restore: new Set(ids) });
async function conflicted() {
  const f = await fixture({
    A: { font: 14 },
    B: { ...sources("A"), "profileCombination.settings": { remove: ["x"] } },
    C: { color: "blue" },
    D: sources("C"),
  });
  const snap = await snapshot(f.env);
  await apply(snap, preview(snap));
  await f.put("A", { ...(await f.get("A")), font: 16 });
  await f.put("B", {
    ...(await f.get("B")),
    font: 18,
    ...sources("A", "C"),
    "profileCombination.settings": { remove: ["y"] },
  });
  return f;
}

test.each([["A"], ["B"], ["A", "B"]])(
  "same-chain conflict refuses all sync writes and restores only requested definitions %s %s",
  async (...ids: string[]) => {
    const f = await conflicted();
    const initial = await Promise.all(
      ["A", "B", "C", "D"].map((id) => readFile(f.path(id), "utf8")),
    );
    const snap = await snapshot(f.env);
    const b = preview(snap);
    expect(b.conflicts[0]?.path).toEqual(["A", "B"]);
    expect(b.plans.map((p) => p.item.p.id).sort()).toEqual(["B", "D"]);
    expect(b.pending).toBeGreaterThan(0);
    await expect(apply(snap, b)).rejects.toThrow();
    expect(
      await Promise.all(["A", "B", "C", "D"].map((id) => readFile(f.path(id), "utf8"))),
    ).toEqual(initial);
    const repair = preview(snap, restore(...ids));
    expect(repair.errors.size).toBe(0);
    expect((await apply(snap, repair)).every((r) => r.ok)).toBe(true);
    expect((await f.get("A")).font).toBe(ids.includes("A") ? 14 : 16);
    const affected = await f.get("B");
    expect(affected.font).toBe(ids.includes("B") ? 14 : 18);
    if (ids.includes("B")) {
      expect(affected["profileCombination.sources"]).toEqual(
        sources("A")["profileCombination.sources"],
      );
      expect(affected["profileCombination.settings"]).toEqual({ remove: ["x"] });
    }
    expect(preview(await snapshot(f.env)).conflicts).toHaveLength(0);
  },
);
test("recover an older target using the latest confirmed upstream definition with a warning", async () => {
  const f = await fixture({ A: { font: 14 }, B: sources("A"), C: sources("A") });
  const first = await snapshot(f.env);
  await apply(first, preview(first));
  await f.put("A", { ...(await f.get("A")), font: 16 });
  const update = await snapshot(f.env);
  const prior = await f.get("B");
  const change = preview(update).plans[0]!.rows[0]!;
  await apply(
    update,
    preview(update, {
      decisions: new Map([
        ["B", new Map([[change.key, { choice: "inherit", signature: change.signature }]])],
        ["C", new Map([[change.key, { choice: "inherit", signature: change.signature }]])],
      ]),
    }),
  );
  // Model an older target state arriving via Settings Sync.
  await f.put("B", prior);
  expect((await f.get("B")).font).toBe(14);
  await f.put("A", { ...(await f.get("A")), font: 17 });
  await f.put("B", { ...(await f.get("B")), font: 18 });
  const snap = await snapshot(f.env);
  const fix = preview(snap, restore("B"));
  expect(fix.plans[0]?.notes.join()).toMatch(/differs/);
  await apply(snap, fix);
  expect((await f.get("A")).font).toBe(17);
  expect((await f.get("B")).font).toBe(16);
});

test("Default never gets state. Its current values are used for recovery. Settings Sync data can be reused on a new machine", async () => {
  const f = await fixture({
    Default: { font: 14 },
    B: {
      "profileCombination.sources": [{ builtin: "default", settings: true, extensions: false }],
    },
  });
  const first = await snapshot(f.env);
  await apply(first, preview(first));
  expect(await f.get("Default")).toEqual({ font: 14 });
  const g = await fixture({ Default: await f.get("Default"), B: await f.get("B") });
  expect(preview(await snapshot(g.env)).plans[0]!.rows[0]!.group).toBe("unchanged");
  await g.put("Default", { font: 16 });
  await g.put("B", { ...(await g.get("B")), font: 18 });
  const snap = await snapshot(g.env);
  const fix = preview(snap, restore("B"));
  expect(preview(snap).conflicts.length).toBe(1);
  expect(fix.conflicts.length).toBe(0);
  await apply(snap, fix);
  expect((await g.get("B")).font).toBe(16);
  expect(await g.get("Default")).toEqual({ font: 16 });
});
test("independent changes can sync but an unavailable VSIX prevents recovery writes", async () => {
  const f = await fixture({
    A: { font: 14 },
    B: { "profileCombination.sources": [source("A", true, true)] },
  });
  const extFile = join(f.profile("B"), "extensions.json");
  await writeFile(
    extFile,
    JSON.stringify([
      { identifier: { id: "local.tool" }, version: "1", metadata: { source: "vsix" } },
    ]),
  );
  const first = await snapshot(f.env);
  await apply(first, preview(first));
  await f.put("A", { ...(await f.get("A")), font: 16 });
  await writeFile(extFile, "[]");
  const fix = preview(await snapshot(f.env), restore("B"));
  expect(preview(await snapshot(f.env)).conflicts).toEqual([]);
  expect(fix.errors.get("B")).toMatch(/manually/);
  expect(fix.plans).toEqual([]);
  expect((await f.get("B")).font).toBe(14);
});
test("bad, unsupported and oversized recovery data are never interpreted as empty", () => {
  for (const v of [
    "bad!",
    false,
    deflateRawSync("{}").toString("base64"),
    deflateRawSync(" ".repeat(9 * 1024 * 1024)).toString("base64"),
  ]) {
    expect(() => decode({ [stateKey]: v })).toThrow(/Unreadable/);
  }
});

test("recovery re-evaluates local values and source definitions using today's merge rules", async () => {
  const f = await fixture({
    Default: {},
    A: { options: { remote: 1 } },
    B: { ...sources("A"), options: { personal: 2 } },
  });
  const original = await snapshot(f.env);
  const row = preview(original).plans[0]!.rows[0]!;
  const batch = preview(original, {
    decisions: new Map([
      ["B", new Map([[row.key, { choice: "override", signature: row.signature }]])],
    ]),
  });
  await apply(original, batch);
  await f.put("Default", {
    "profileCombination.global.settings": { mergeRules: { options: "deep" } },
  });
  await f.put("A", { ...(await f.get("A")), other: true });
  await f.put("B", { ...(await f.get("B")), options: { personal: 3 } });
  const conflict = await snapshot(f.env);
  const recovery = preview(conflict, restore("B"));
  expect(recovery.conflicts).toHaveLength(0);
  expect((await apply(conflict, recovery)).every((r) => r.ok)).toBe(true);
  expect((await f.get("B")).options).toEqual({ remote: 1, personal: 2 });
  expect((await f.get("B")).other).toBeUndefined();
});
test("recovery cannot verify an unreadable independent inventory even when it used to be empty", async () => {
  const f = await fixture({ A: { font: 14 }, B: sources("A") });
  const initial = await snapshot(f.env);
  await apply(initial, preview(initial));
  await f.put("B", { ...(await f.get("B")), font: 18 });
  await writeFile(join(f.profile("B"), "extensions.json"), "{");
  const current = await snapshot(f.env);
  const repair = preview(current, restore("B"));
  expect(repair.errors.get("B")).toMatch(/extensions list/);
  await expect(apply(current, repair)).rejects.toThrow();
  expect((await f.get("B")).font).toBe(18);
});
