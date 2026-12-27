import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, expect, vi } from "vite-plus/test";
import { operate } from "../../src/operation.js";
import { decode } from "../../src/state.js";
import { parseRequest } from "../../src/cli.js";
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
  await execute(f.env, { mode: "import", force: true });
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
  await execute(env, { mode: "import" });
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
  expect(report.findings).toEqual([
    expect.objectContaining({
      profile: "W",
      category: "error",
      message: expect.stringMatching(/org.tool → org.dep/),
    }),
  ]);
  expect((await prepare(await snapshot(f.env))).errors.has("W")).toBe(true);
});
test("import folds only proven new dependencies and members, preserving explicit and ambiguous ones", async () => {
  const ids = [
    "org.pack",
    "org.member",
    "org.dep",
    "org.lib",
    "org.cycle1",
    "org.cycle2",
    "org.unknown",
  ];
  const f = await fixture({ W: { [ext]: { install: ["org.lib"] } } });
  await f.installed("W", ids);
  await manifest(f.extensions, "pack", {
    extensionPack: ["org.member"],
    extensionDependencies: ["org.dep"],
  });
  await manifest(f.extensions, "dep", { extensionDependencies: ["org.lib"] });
  await manifest(f.extensions, "cycle1", { extensionPack: ["org.cycle2"] });
  await manifest(f.extensions, "cycle2", { extensionPack: ["org.cycle1"] });
  await manifest(f.extensions, "unknown", { extensionPack: "bad" });
  await execute(f.env, { mode: "import" });
  expect((await f.get("W"))[ext]).toEqual({
    install: ["org.lib", "org.pack", "org.cycle1", "org.cycle2", "org.unknown"],
  });
  await execute(f.env);
  await f.installed(
    "W",
    ids.filter((x) => x !== "org.member"),
  );
  await manifest(f.extensions, "pack", {
    extensionPack: ["org.member"],
    extensionDependencies: ["org.dep"],
  });
  await execute(f.env, { mode: "import" });
  expect((await f.get("W"))[ext]).toMatchObject({ remove: ["org.member"] });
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
  const report = await operate(env, { op: "apply", preview: true });
  expect(report.status).toBe("ok");
  expect(JSON.stringify(report)).not.toMatch(/private|profileCombination.state/);
  expect(report.plans?.[0]?.extensions).toContainEqual(
    expect.objectContaining({ id: "org.dep", action: "install", reason: "Required by org.main" }),
  );
  expect(await f.get("W")).toEqual(before);
  expect(calls).toEqual([]);
  const cmd = { op: "apply", planId: report.planId! } as const;
  expect(parseRequest(JSON.stringify(cmd))).toEqual(cmd);
  const result = await operate(env, cmd);
  expect(result.status, JSON.stringify(result)).toBe("ok");
  expect(calls).toEqual(["+org.dep", "+org.main", "-org.extra"]);
  const saved = await f.get("W");
  expect(saved.token).toBe("private");
  expect(decode(saved)?.actual["org.main"]).toBe("installed");
  expect(decode(saved)?.actual["org.dep"]).toBe("installed");
  expect((await operate(env, { op: "apply" })).results).toEqual([]);
  expect(await f.get("W")).toEqual(saved);
  expect((await operate(env, cmd)).code).toBe("stalePlan");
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
  const preview = await operate(f.env, { op: "apply", preview: true });
  expect(preview.status).toBe("partial");
  expect(preview.plans?.find((p) => p.profile === "Bad")?.skips.length).toBe(1);
  const result = await operate(f.env, { op: "apply" });
  expect(result.status).toBe("partial");
  expect(result.results).toContainEqual(
    expect.objectContaining({ name: "Bad", status: "skipped" }),
  );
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
  const result = await operate({ ...f.env, run }, { op: "apply" });
  expect(result.status).toBe("partial");
  expect(result.results?.filter((r) => r.status === "skipped").map((r) => r.name)).toEqual([
    "W",
    "Child",
  ]);
  expect((await f.get("S")).x).toBe(4);
  expect(run).not.toHaveBeenCalled();
});
test.each(["missing", "changedVersion", "extra"])(
  "installation %s stops immediately, leaving settings and baseline untouched",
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
    const result = await operate(env, { op: "apply" });
    expect(result.status).toBe("failed");
    expect(result.results?.[0]?.status).toBe("failed");
    expect(result.results?.slice(1).every((r) => r.status === "notRun")).toBe(true);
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
  const { planId } = await operate(env, { op: "apply", preview: true });
  for (const version of ["2", "offline"]) {
    const result = await operate(
      {
        ...env,
        probe: () => async (id) => {
          if (version === "offline") throw new Error("offline");
          return { ...record(id), version };
        },
      },
      { op: "apply", planId: planId! },
    );
    expect(result.code).toBe("stalePlan");
  }
  expect((await f.get("Other")).x).toBeUndefined();
  expect(run).not.toHaveBeenCalled();
});
test.each([
  { op: "apply", force: true },
  { op: "apply", preview: "yes" },
  { op: "apply", preview: true, planId: "a".repeat(43) },
  { op: "import", preview: true },
  { op: "apply", planId: "oops" },
])("reject invalid request %s", (data) =>
  expect(parseRequest(JSON.stringify(data))).toBeUndefined(),
);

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
  const result = await operate(env, { op: "apply", preview: true });
  expect(result.status).toBe("ok");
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
  const result = await operate(env, { op: "apply", preview: true });
  expect(result.plans![0]?.extensions[0]?.action).toBe("keep");
  await execute(env, { mode: "import" });
  expect((await f.get("W"))[ext]).toEqual({ install: [] });
});

test("a settings override is attributed to the target even with a source", async () => {
  const f = await fixture({
    Base: { ...root, x: 9 },
    W: { "profileCombination.sources": [source("Base")], [setting]: { override: { x: 4 } } },
  });
  const result = await operate(f.env, { op: "apply", preview: true });
  expect(result.plans![0]?.settings[0]?.source).toBe("W");
});

test("the apply report flags unimported changes and lists global extensions only once", async () => {
  const f = await fixture({ W: { [ext]: { install: [] } } });
  await f.installed("Default", ["org.shared"], true);
  await f.installed("W", ["org.shared"]);
  await execute(f.env);
  await f.installed("W", ["org.shared", "org.extra"]);
  const result = await operate({ ...f.env, run: vi.fn() }, { op: "apply", preview: true });
  expect(result.globalExtensions).toEqual(["org.shared"]);
  expect(result.plans?.[0]?.extensions).toMatchObject([
    { id: "org.extra", action: "uninstall", replacesLocal: true },
  ]);
  expect(result.plans?.[0]?.clearsExtensions).toBe(true);
});
