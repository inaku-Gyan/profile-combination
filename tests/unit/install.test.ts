import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, expect, vi } from "vite-plus/test";
import { apply } from "../../src/apply.js";
import { describe } from "../../src/plan.js";
import type { Environment } from "../../src/snapshot.js";
async function summary(env: Environment) {
  const snap = await snapshot(env);
  const batch = await prepare(snap);
  expect(batch.errors.size).toBe(0);
  return {
    plans: batch.plans.map((plan) => describe(plan, snap.globalExtensions)),
    globalExtensions: [...snap.globalExtensions],
  };
}
async function runPlan(env: Environment) {
  const snap = await snapshot(env);
  return apply(snap, await prepare(snap));
}
import type { Runner, Installed } from "../../src/extensions.js";
import { validate } from "../../src/validation.js";
import { preview, prepare, groupedProblems } from "../../src/plan.js";
import { snapshot } from "../../src/snapshot.js";
import { fixture, root, execute, source } from "./fixtures.js";

const ext = "profileCombination.extensions";
const from = (name: string) => ({ "profileCombination.sources": [source(name, false, true)] });
test("manual providers remain local even with the same ID as a separate gallery requirement", async () => {
  const f = await fixture({
    Base: root,
    W: { ...from("Base"), [ext]: { install: ["org.declared"] } },
    Child: from("W"),
  });
  for (const name of ["Base", "W"]) {
    await f.installed(name, ["org.manual", "org.unknown", "org.declared"]);
    const file = join(f.profile(name), "extensions.json");
    const data = JSON.parse(await readFile(file, "utf8"));
    data[0].metadata.source = "vsix";
    delete data[1].metadata.source;
    data[2].metadata.source = "vsix";
    await writeFile(file, JSON.stringify(data));
  }
  expect((await f.get("W"))[ext]).toEqual({ install: ["org.declared"] });
  const [w, child] = preview(await snapshot(f.env)).plans;
  expect(w?.ops).toMatchObject({ actions: [], missing: [] });
  expect(child?.ops.missing).toEqual(["org.declared"]);
});
test("one broken Oxc manifest groups every affected removal", async () => {
  const ids = ["antfu.browse-lite", "antfu.vite", "dbaeumer.vscode-eslint"];
  const f = await fixture({ Vue: { [ext]: { install: ["oxc.oxc-vscode"] } } });
  await f.installed("Vue", [...ids, "oxc.oxc-vscode"]);
  await writeFile(
    join(f.extensions, "oxc.oxc-vscode-1", "package.json"),
    JSON.stringify({ publisher: "oxc", name: "oxc-vscode", version: "2" }),
  );
  const batch = preview(await snapshot(f.env));
  expect(groupedProblems(batch.plans[0]!.ops.skipped)).toEqual([
    { reason: expect.stringMatching(/oxc\.oxc-vscode.*version 1, found 2/), ids },
  ]);
});

function record(id: string, requires: string[] = [], pack: string[] = []): Installed {
  return { id, requires, pack, protected: false, version: "1", origin: "gallery", verified: true };
}
async function manifest(dir: string, name: string, data: Record<string, unknown>) {
  await writeFile(
    join(dir, "org." + name + "-1", "package.json"),
    JSON.stringify({ publisher: "org", name, version: "1", ...data }),
  );
}

test("isolated lookup is explicit and resolves new requirements once across targets", async () => {
  const f = await fixture({
    W: { [ext]: { install: ["org.pack"], remove: ["org.no"], ignore: ["org.local"] } },
    T: from("W"),
  });
  const lookup = vi.fn(async (id: string) => {
    if (id === "org.pack") return record(id, ["org.dep"], ["org.member", "org.no", "org.local"]);
    if (id === "org.dep") return record(id, ["org.lib"]);
    return record(id);
  });
  const env = { ...f.env, run: vi.fn(), probe: () => lookup };
  await validate(env);
  const snap = await snapshot(env);
  preview(snap);
  expect(lookup).not.toHaveBeenCalled();
  const batch = await prepare(snap);
  expect(batch.errors.size).toBe(0);
  expect(batch.plans.map((p) => p.expansion?.installs.map((x) => x.id))).toEqual([
    ["org.lib", "org.dep", "org.pack", "org.member"],
    ["org.lib", "org.dep", "org.pack", "org.member", "org.local"],
  ]);
  expect(lookup).toHaveBeenCalledTimes(5);
  expect(env.run).not.toHaveBeenCalled();
  expect(batch.planId).toEqual((await prepare(snap)).planId);
});
test("a verified required dependency cannot be removed even if also a pack member", async () => {
  const f = await fixture({
    W: { [ext]: { install: ["org.tool"], remove: ["org.dep"] } },
    Other: { [ext]: { install: [] } },
  });
  await f.installed("W", ["org.tool"]);
  await manifest(f.extensions, "tool", {
    extensionDependencies: ["org.dep"],
    extensionPack: ["org.dep"],
  });
  const report = await validate(f.env);
  expect(report.incomplete).toBe(true);
  expect(report.differences).toEqual([
    { profile: "W", settings: 0, extensions: 0, pending: 0, unavailable: ["extensions"] },
  ]);
  expect(report.findings).toEqual([
    expect.objectContaining({
      profile: "W",
      category: "error",
      message: expect.stringMatching(/org.tool → org.dep/),
    }),
  ]);
  expect((await prepare(await snapshot(f.env))).errors.has("W")).toBe(true);
});
test.each(["offline", "global", "replacement", "prerelease", "cycle"])(
  "preflight skips unsafe %s installs",
  async (kind) => {
    const f = await fixture({ W: { [ext]: { install: ["org.tool"] } } });
    const env = {
      ...f.env,
      run: vi.fn(),
      probe: () => async (id: string) => {
        if (kind === "offline") throw new Error("No connection.");
        return {
          ...record(id, kind === "cycle" ? [id] : []),
          applicationScoped: kind === "global",
          id: kind === "replacement" ? "org.other" : id,
          preRelease: kind === "prerelease",
        };
      },
    };
    const batch = await prepare(await snapshot(env));
    expect(batch.errors.size).toBe(0);
    expect(batch.plans[0]?.ops.skipped.size).toBe(1);
    expect(env.run).not.toHaveBeenCalled();
  },
);

const setting = "profileCombination.settings";
test("preview and direct apply install dependencies first, verify each change then remove extras", async () => {
  const f = await fixture({
    W: { [ext]: { install: ["org.main"] }, [setting]: { override: { token: "private" } } },
  });
  await f.installed("W", ["org.extra"]);
  const probe = () => async (id: string) => ({
    ...record(id, id === "org.main" ? ["org.dep"] : []),
    applicationScoped: false,
    folder: id + "-1",
  });
  const calls: string[] = [];
  const ids = new Set(["org.extra"]);
  const run: Runner = async (p, op) => {
    calls.push((op.install ? "+" : "-") + op.id);
    if (op.install) ids.add(op.id);
    else ids.delete(op.id);
    await f.installed(p.id, [...ids]);
    if (ids.has("org.main"))
      await manifest(f.extensions, "main", { extensionDependencies: ["org.dep"] });
  };
  const env = { ...f.env, run, probe };
  const before = await f.get("W");
  const report = await summary(env);
  expect(JSON.stringify(report)).not.toMatch(/private|profileCombination.state/);
  expect(report.plans?.[0]?.extensions).toContainEqual(
    expect.objectContaining({ id: "org.dep", action: "install", reason: "Required by org.main" }),
  );
  expect(await f.get("W")).toEqual(before);
  expect(calls).toEqual([]);
  const result = await runPlan(env);
  expect(result.every((r) => r.ok)).toBe(true);
  expect(calls).toEqual(["+org.dep", "+org.main", "-org.extra"]);
  const saved = await f.get("W");
  expect(saved.token).toBe("private");
  expect(saved["profileCombination.state"]).toBeUndefined();
  expect(await runPlan(env)).toEqual([]);
  expect(await f.get("W")).toEqual(saved);
  expect(calls).toHaveLength(3);
});
test("a blocked target does not advance anything and its child still follows its definition", async () => {
  const f = await fixture({
    Base: { ...root, x: 2 },
    Bad: { ...from("Base"), [ext]: { install: [] }, [setting]: { override: { x: 3 } }, x: 99 },
    Child: { "profileCombination.sources": [source("Bad")] },
    Other: { [setting]: { override: { z: 4 } } },
  });
  await f.installed("Bad", ["org.old"]);
  const before = await f.get("Bad");
  const preview = await summary(f.env);
  expect(preview.plans?.find((p) => p.profile === "Bad")?.skips.length).toBe(1);
  const result = await runPlan(f.env);
  expect(result).toContainEqual(expect.objectContaining({ name: "Bad", status: "skipped" }));
  expect(await f.get("Bad")).toEqual(before);
  expect((await f.get("Other")).z).toBe(4);
  expect((await f.get("Child")).x).toBe(3);
  expect((await snapshot(f.env)).bindings).toEqual({ '["Child","profile:Bad"]': "Bad" });
});
test("an unreadable root blocks only targets that need its unknown extensions", async () => {
  const f = await fixture({
    Base: { ...root, x: 4 },
    W: from("Base"),
    Child: from("W"),
    S: { "profileCombination.sources": [source("Base")] },
  });
  await writeFile(join(f.profile("Base"), "extensions.json"), "broken");
  await f.installed("W", ["org.mine"]);
  const run = vi.fn();
  const result = await runPlan({ ...f.env, run });
  expect(result.filter((r) => r.status === "skipped").map((r) => r.name)).toEqual(["W", "Child"]);
  expect((await f.get("S")).x).toBe(4);
  expect(run).not.toHaveBeenCalled();
});
test.each(["missing", "changedVersion", "extra"])(
  "installation %s stops immediately, leaving settings and definitions untouched",
  async (failure) => {
    const f = await fixture({
      W: { [ext]: { install: ["org.tool"] }, [setting]: { override: { x: 4 } } },
      Other: { [setting]: { override: { y: 5 } } },
    });
    const before = await f.get("W");
    const env = {
      ...f.env,
      probe: () => async (id: string) => ({
        ...record(id),
        version: failure === "changedVersion" ? "2" : "1",
        folder: id + "-1",
        applicationScoped: false,
      }),
      run: async () => {
        if (failure !== "missing")
          await f.installed("W", failure === "extra" ? ["org.tool", "org.extra"] : ["org.tool"]);
      },
    };
    const result = await runPlan(env);
    expect(result?.[0]?.status).toBe("failed");
    expect(result?.slice(1).every((r) => r.status === "notRun")).toBe(true);
    expect(await f.get("W")).toEqual(before);
    expect((await f.get("Other")).y).toBeUndefined();
  },
);
test("previews expire when the compatible version or skip scope changes, even across sessions", async () => {
  const f = await fixture({
    W: { [ext]: { install: ["org.tool"] } },
    Other: { [setting]: { override: { x: 1 } } },
  });
  const run = vi.fn();
  const env = { ...f.env, run, probe: () => async (id: string) => record(id) };
  const snap = await snapshot(env);
  const plan = await prepare(snap);
  for (const version of ["2", "offline"]) {
    const updated = await snapshot({
      ...env,
      probe: () => async (id: string) => {
        if (version === "offline") throw new Error("offline");
        return { ...record(id), version };
      },
    });
    await expect(apply(updated, plan, true)).rejects.toThrow(/changed/);
  }
  expect((await f.get("Other")).x).toBeUndefined();
  expect(run).not.toHaveBeenCalled();
});
test("a missing main extension can turn an unsafe removal into a retained dependency", async () => {
  const f = await fixture({
    W: { [ext]: { install: ["org.main"], ignore: ["org.ignored"] } },
  });
  await f.installed("W", ["org.ignored", "org.dep"]);
  await manifest(f.extensions, "ignored", { extensionDependencies: ["org.dep"] });
  const env = {
    ...f.env,
    run: vi.fn(),
    probe: () => async (id: string) => record(id, ["org.dep"]),
  };
  const result = await summary(env);
  expect(result.plans![0]?.extensions).toContainEqual(
    expect.objectContaining({
      id: "org.dep",
      action: "keep",
      reason: "Required by org.main",
    }),
  );
});

test("built-in IDs in the native inventory never become personal or removable", async () => {
  const f = await fixture({ W: { [ext]: { install: [] } } });
  await f.installed("W", ["org.builtin"]);
  const env = { ...f.env, run: vi.fn(), builtin: new Set(["org.builtin"]) };
  const result = await summary(env);
  expect(result.plans![0]?.extensions[0]?.action).toBe("keep");
  expect((await f.get("W"))[ext]).toEqual({ install: [] });
});

test("a settings override is attributed to the target even with a source", async () => {
  const f = await fixture({
    Base: { ...root, x: 9 },
    W: { "profileCombination.sources": [source("Base")], [setting]: { override: { x: 4 } } },
  });
  const result = await summary(f.env);
  expect(result.plans![0]?.settings[0]?.source).toBe("W");
});

test("the apply report flags unimported changes and lists global extensions only once", async () => {
  const f = await fixture({ W: { [ext]: { install: [] } } });
  await f.installed("Default", ["org.shared"], true);
  await f.installed("W", ["org.shared"]);
  await execute(f.env);
  await f.installed("W", ["org.shared", "org.extra"]);
  const result = await summary({ ...f.env, run: vi.fn() });
  expect(result.globalExtensions).toEqual(["org.shared"]);
  expect(result.plans?.[0]?.extensions).toMatchObject([
    { id: "org.extra", action: "uninstall", replacesLocal: true },
  ]);
  expect(result.plans?.[0]?.clearsExtensions).toBe(true);
});
