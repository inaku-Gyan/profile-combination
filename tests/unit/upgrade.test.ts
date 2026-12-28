import { readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { expect, test, vi } from "vite-plus/test";
import { operate } from "../../src/operation.js";
import { Session } from "../../src/session.js";
import type { Environment } from "../../src/snapshot.js";
import { decode, stateKey } from "../../src/state.js";
import { settingContent } from "../../src/units.js";
import { validate } from "../../src/validation.js";
import { fixture, root, sources } from "./fixtures.js";

const pack = (data: unknown) => deflateRawSync(JSON.stringify(data)).toString("base64");
const old = pack({
  v: 3,
  r: [],
  i: [],
  m: [],
  g: [],
  t: true,
  d: false,
  s: [],
  c: settingContent(new Map()),
});
const legacy = { [stateKey]: old };
const ui = { open: vi.fn(), confirm: async () => true };

test("v3 is a warning, leaves the entire tree visible and allows a reviewed or direct Apply", async () => {
  const f = await fixture({
    Base: { ...root, font: 14 },
    Vue: { ...sources("Base"), ...legacy, font: 18 },
    Slidev: { ...sources("Vue"), ...legacy, font: 14 },
  });
  const { findings } = await validate(f.env);
  expect(findings).toHaveLength(2);
  expect(findings[0]).toMatchObject({
    category: "warning",
    profile: "Vue",
    message: expect.stringMatching(/v3.*v4/),
    location: { file: f.path("Vue") },
  });
  const view = (await Session.start(f.env, "apply")).view();
  expect(view.tree.edges.map((e) => [e.source, e.target])).toEqual([
    ["Base", "Vue"],
    ["Vue", "Slidev"],
  ]);
  expect(view.canApply).toBe(true);
  expect(view.warnings.join()).toMatch(/v3/);
  const plan = await operate(f.env, { op: "apply", preview: true });
  expect(plan.status).toBe("ok");
  expect(plan.plans?.[0]?.settings).toMatchObject([{ path: ["font"], action: "change" }]);
  expect((await f.get("Vue"))[stateKey]).toBe(old);
  expect((await operate(f.env, { op: "apply", planId: plan.planId! })).status).toBe("ok");
  for (const name of ["Vue", "Slidev"]) {
    const doc = await f.get(name);
    expect(doc.font).toBe(14);
    expect(decode(doc)?.tracksSettings).toBe(true);
  }
  expect((await validate(f.env)).findings).toEqual([]);
});

test("old-state import needs a manager review even with force, then accepts current values", async () => {
  const before = { ...sources("Base"), ...legacy, font: 18 };
  const f = await fixture({ Base: { ...root, font: 14 }, Work: before });
  for (const force of [false, true]) {
    expect(await operate(f.env, { op: "import", force })).toMatchObject({
      status: "blocked",
      code: "importReviewRequired",
      message: expect.stringContaining("Work"),
    });
  }
  const s = await Session.start(f.env, "import");
  expect(s.view().warnings.join()).toMatch(/first import/i);
  await s.handle({ action: "apply" }, { ...ui, confirm: async () => false });
  expect(await f.get("Work")).toEqual(before);
  await s.handle({ action: "apply" }, ui);
  const doc = await f.get("Work");
  expect(doc).toMatchObject({
    font: 18,
    "profileCombination.settings": { override: { font: 18 } },
  });
  expect(decode(doc)?.tracksSettings).toBe(true);
  expect((await operate(f.env, { op: "import" })).status).toBe("ok");
});

test("a legacy root is cleared on Apply only and never becomes a target", async () => {
  const before = { ...legacy, ...root, font: 18 };
  const f = await fixture({ Base: before, W: sources("Base") });
  expect((await operate(f.env, { op: "import" })).status).toBe("ok");
  expect(await f.get("Base")).toEqual(before);
  expect((await operate(f.env, { op: "apply" })).status).toBe("ok");
  expect(await f.get("Base")).toEqual({ ...root, font: 18 });
  expect((await f.get("W")).font).toBe(18);
});

test("an old baseline survives both extension operations until the verified list matches", async () => {
  const doc = { ...legacy, "profileCombination.extensions": { install: ["org.tool"] } };
  const f = await fixture({ Vue: doc });
  await f.installed("Vue", ["org.extra"]);
  const calls: string[] = [];
  const env: Environment = {
    ...f.env,
    probe: () => async (id) => ({
      id,
      requires: [],
      pack: [],
      protected: false,
      version: "1",
      origin: "gallery",
      verified: true,
      applicationScoped: false,
      folder: id + "-1",
    }),
    run: async (p, op) => {
      expect(await f.get(p.id)).toEqual(doc);
      calls.push(op.id);
      await f.installed(p.id, op.install ? ["org.tool", "org.extra"] : ["org.tool"]);
    },
  };
  const plan = await operate(env, { op: "apply", preview: true });
  expect(plan.plans?.[0]?.extensions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "org.tool", action: "install" }),
      expect.objectContaining({ id: "org.extra", action: "uninstall" }),
    ]),
  );
  expect(calls).toEqual([]);
  const result = await operate(env, { op: "apply", planId: plan.planId! });
  expect(result.status, JSON.stringify(result)).toBe("ok");
  expect(calls).toEqual(["org.tool", "org.extra"]);
  expect(decode(await f.get("Vue"))?.actual).toEqual({ "org.tool": "installed" });
  expect((await operate(env, { op: "apply" })).results).toEqual([]);
});

test("a skipped or failed extension change never advances a legacy target", async () => {
  const before = { ...legacy, "profileCombination.extensions": { install: [] } };
  const f = await fixture({ W: before });
  await f.installed("W", ["some.tool"]);
  expect((await operate(f.env, { op: "apply" })).status).toBe("blocked");
  expect(await f.get("W")).toEqual(before);
  const run = vi.fn(async () => {
    throw new Error("Removal failed");
  });
  expect((await operate({ ...f.env, run }, { op: "apply" })).status).toBe("failed");
  expect(run).toHaveBeenCalledOnce();
  expect(await f.get("W")).toEqual(before);
});

test("legacy upgrades never infer an empty source or installation list from lost files", async () => {
  const p = {
    ...legacy,
    "profileCombination.sources": [{ builtin: "default", settings: true, extensions: true }],
    font: 18,
  };
  const f = await fixture({ Default: { font: 14 }, W: p });
  await unlink(f.path("Default"));
  expect((await operate(f.env, { op: "apply" })).status).not.toBe("ok");
  await f.put("Default", { font: 14 });
  await unlink(join(f.profile("W"), "extensions.json"));
  expect((await operate(f.env, { op: "apply" })).status).toBe("blocked");
  expect(await f.get("W")).toEqual(p);
});

test("damaged, oversized and future states cannot authorize a sync or hide verified links", async () => {
  const f = await fixture({ R: root, W: sources("R") });
  for (const [state, pattern] of [
    ["truncated", /damaged/i],
    [pack({ v: 5 }), /v5.*update/i],
    [pack("X".repeat(8 * 1024 * 1024)), /8 MiB/],
  ] as const) {
    await f.put("W", { ...sources("R"), [stateKey]: state });
    const before = await readFile(f.path("W"), "utf8");
    const view = (await Session.start(f.env)).view();
    expect(view.tree.edges).toHaveLength(1);
    expect(view.canApply).toBe(false);
    const issues = (await validate(f.env)).findings;
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ category: "error", message: expect.stringMatching(pattern) });
    for (const op of ["apply", "import"] as const)
      expect((await operate(f.env, { op })).status).toBe("invalid");
    expect(await readFile(f.path("W"), "utf8")).toBe(before);
  }
});
