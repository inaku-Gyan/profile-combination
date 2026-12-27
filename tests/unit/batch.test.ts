import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, expect, vi } from "vite-plus/test";
import { apply, saveConfig } from "../../src/apply.js";
import { preview } from "../../src/plan.js";
import { Session } from "../../src/session.js";
import { bindingPath, snapshot } from "../../src/snapshot.js";
import { decode, stateKey } from "../../src/state.js";
import { unit } from "../../src/units.js";
import { validate } from "../../src/validation.js";
import { fixture, source, sources } from "./fixtures.js";

const tools = ["pub.first", "pub.second"].map((id) => ({
  identifier: { id },
  version: "1",
  metadata: { source: "gallery" },
}));
const extendsBase = { "profileCombination.sources": [source("Base", false, true)] };
const ui = () => ({ open: vi.fn(async () => {}), confirm: vi.fn(async () => true) });
const path = (dir: string) => join(dir, "extensions.json");
const globalExt = { ...tools[0], metadata: { source: "gallery", isApplicationScoped: true } };
const exclusion = "profileCombination.extensions";

test("a global exclusion is located in the unsaved original array even beside an invalid entry", async () => {
  const f = await fixture({ Work: sources("Base"), Base: {}, Unrelated: {} });
  await writeFile(path(f.extensions), JSON.stringify([globalExt]));
  const draft = JSON.stringify({ [exclusion]: { remove: ["bad", "PUB.First", "pub.other"] } });
  const report = await validate(f.env, (file) =>
    file === f.path("Unrelated") ? draft : undefined,
  );
  const hit = report.findings.find((r) => r.message.includes("applies to all"));
  expect(hit).toMatchObject({
    category: "error",
    profile: "Unrelated",
    location: { file: f.path("Unrelated"), character: draft.indexOf('"PUB.First"') },
  });
  expect(report.findings.filter((r) => r.category === "error")).toHaveLength(2);
  expect(await f.get("Unrelated")).toEqual({});
  expect(await f.get("Work")).toEqual(sources("Base"));
});
test("only relevant global exclusions block the entire sync and can be fixed via the editor", async () => {
  const excluded = { [exclusion]: { remove: ["PUB.FIRST"] } };
  const f = await fixture({
    Base: excluded,
    Work: sources("Base"),
    Other: { tabs: 2 },
    Study: sources("Other"),
    Unrelated: excluded,
  });
  await writeFile(path(f.extensions), JSON.stringify([globalExt]));
  const session = await Session.start(f.env);
  const view = session.view();
  expect(view.globalExtensions).toEqual(["pub.first"]);
  expect(view.profiles.find((p) => p.name === "Base")?.problems).toEqual([]);
  expect(view.errors.map((e) => e.id)).toContain("Base");
  expect(view.canApply).toBe(false);
  const api = ui();
  await expect(session.handle({ action: "apply" }, api)).rejects.toThrow();
  expect(api.confirm).not.toHaveBeenCalled();
  expect((await f.get("Study")).tabs).toBeUndefined();
  await expect(
    saveConfig(await snapshot(f.env), "Base", { extensions: excluded[exclusion] }),
  ).rejects.toThrow(/all profiles/);
  await session.handle({ action: "save", id: "Base", config: {} }, api);
  expect(session.view().canApply).toBe(true);
  expect((await validate(f.env)).findings.map((r) => r.profile)).toEqual(["Unrelated"]);
  await session.handle({ action: "apply" }, api);
  expect((await f.get("Study")).tabs).toBe(2);
  expect(await f.get("Unrelated")).toEqual(excluded);
});
test("a previously legal exclusion in a checkpoint never restores a global exclusion", async () => {
  const f = await fixture({
    Base: {},
    Work: { ...extendsBase, [exclusion]: { remove: ["pub.first"] } },
  });
  const s = await snapshot(f.env);
  await apply(s, preview(s));
  await writeFile(path(f.extensions), JSON.stringify([globalExt]));
  await f.put("Work", { ...(await f.get("Work")), [exclusion]: undefined });
  const now = await snapshot(f.env);
  expect((await validate(f.env)).findings).toEqual([]);
  const b = preview(now, { restore: new Set(["Work"]) });
  expect(b.errors.size).toBe(0);
  expect(b.plans[0]?.ops.actions).toEqual([]);
  await apply(now, b);
  expect((await f.get("Work"))[exclusion]).toBeUndefined();
  expect(decode(await f.get("Work"))?.definition.extensions.remove).toEqual([]);
});
test("an unreadable profile with unknown scope blocks all writes", async () => {
  const f = await fixture({ Base: { font: 14 }, Work: sources("Base"), Unknown: "{" });
  const s = await snapshot(f.env);
  const b = preview(s);
  expect(b.errors.has("Unknown")).toBe(true);
  await expect(apply(s, b)).rejects.toThrow();
  expect(await f.get("Work")).toEqual(sources("Base"));
});
test.each([
  "before",
  "during",
  "new target",
  "global scope",
  "invalid global rules",
  "dirty editor",
])("any stale preview aborts before the first install (%s)", async (when) => {
  const f = await fixture({ Base: {}, Work: extendsBase, Study: sources("Base"), Other: {} });
  await writeFile(path(f.profile("Base")), JSON.stringify(tools));
  const run = vi.fn(async () => {});
  let dirty = false;
  const env = { ...f.env, run, dirty: (file: string) => dirty && file === f.path("Study") };
  const panel = await Session.start(env);
  const api = ui();
  const change = async () => {
    if (when === "global scope") await writeFile(path(f.extensions), JSON.stringify([globalExt]));
    else if (when === "invalid global rules")
      await f.put("Default", {
        "profileCombination.global.settings": { mergeRules: { font: "unknown" } },
      });
    else if (when === "dirty editor") dirty = true;
    else if (when === "new target") await f.put("Other", sources("Base"));
    else await f.put("Study", { ...sources("Base"), tabs: 2 });
  };
  if (when === "before") await change();
  else
    api.confirm.mockImplementationOnce(async () => {
      await change();
      return true;
    });
  await expect(panel.handle({ action: "apply" }, api)).rejects.toThrow(/changed|merge strategy/);
  expect(api.confirm).toHaveBeenCalledTimes(when === "before" ? 0 : 1);
  expect(panel.view().canApply).toBe(false);
  expect(run).not.toHaveBeenCalled();
  expect(await f.get("Work")).toEqual(extendsBase);
  expect(await f.get("Base")).toEqual({});
  await expect(readFile(bindingPath(env))).rejects.toMatchObject({ code: "ENOENT" });
});
test("first CLI failure stops the current target and every remaining independent branch", async () => {
  const f = await fixture({
    Base: {},
    Work: extendsBase,
    Else: { tabSize: 2 },
    Study: sources("Else"),
  });
  await writeFile(path(f.profile("Base")), JSON.stringify(tools));
  const run = vi.fn(async () => {
    throw new Error("Injected install failure");
  });
  const env = { ...f.env, run };
  const s = await snapshot(env);
  const results = await apply(s, preview(s));
  expect(run).toHaveBeenCalledTimes(1);
  expect(results[0]?.message).toMatch(/Failed.*pub.first/);
  expect(results[1]?.message).toMatch(/Not run.*pub.second/);
  expect(results.slice(1).every((r) => r.message.startsWith("Not run"))).toBe(true);
  expect(await f.get("Study")).toEqual(sources("Else"));
  expect(await f.get("Work")).toEqual(extendsBase);
  expect(await f.get("Base")).toEqual({});
  await expect(readFile(bindingPath(env))).rejects.toMatchObject({ code: "ENOENT" });
});
test("preview discloses changes to the source recovery point, even with no target rows", async () => {
  const f = await fixture({ Base: { font: 14 }, Work: extendsBase });
  const s = await snapshot(f.env);
  await apply(s, preview(s));
  await f.put("Base", { ...(await f.get("Base")), font: 18 });
  const panel = await Session.start(f.env);
  expect(panel.view().plans[0]?.rows).toEqual([]);
  expect(panel.view().metadata).toMatchObject([
    { name: "Base", changes: [{ label: "font", before: 14, after: 18 }] },
  ]);
  const api = ui();
  api.confirm.mockResolvedValueOnce(false);
  await panel.handle({ action: "apply" }, api);
  expect(decode(await f.get("Base"))?.definition.own.get(unit("font"))).toBe(14);
  expect((await f.get("Base")).font).toBe(18);
  await panel.handle({ action: "apply" }, api);
  expect(decode(await f.get("Base"))?.definition.own.get(unit("font"))).toBe(18);
  expect((await f.get("Work")).font).toBeUndefined();
});
test("standalone restore is empty by default, cannot fall through, and only restores the explicit list", async () => {
  const f = await fixture({
    Base: { font: 14 },
    Work: sources("Base"),
    Study: sources("Base"),
    Empty: {},
  });
  const s = await snapshot(f.env);
  await apply(s, preview(s));
  await f.put("Work", { ...(await f.get("Work")), local: 20 });
  const study = await f.get("Study");
  const panel = await Session.start(f.env, true);
  const api = ui();
  expect(panel.view()).toMatchObject({ mode: "restore", plans: [], canApply: false });
  await expect(panel.handle({ action: "apply" }, api)).rejects.toThrow();
  await panel.handle({ action: "restore", id: "Work", checked: true }, api);
  await panel.handle({ action: "restore", id: "Empty", checked: true }, api);
  expect(panel.view().errors[0]?.message).toMatch(/recovery point/);
  await expect(panel.handle({ action: "apply" }, api)).rejects.toThrow();
  expect(api.confirm).not.toHaveBeenCalled();
  await panel.handle({ action: "restore", id: "Empty", checked: false }, api);
  await expect(panel.handle({ action: "apply", mode: "sync" }, api)).rejects.toThrow();
  await panel.handle({ action: "apply", mode: "restore" }, api);
  expect(api.confirm).toHaveBeenCalledWith(
    expect.any(String),
    expect.stringMatching(/Work.*1 removed/s),
    "Restore selected profiles",
  );
  expect((await f.get("Work")).local).toBeUndefined();
  expect(await f.get("Study")).toEqual(study);
  expect(panel.view().plans).toEqual([]);
  expect(panel.view().mode).toBe("restore");
  await panel.handle({ action: "mode", mode: "restore", id: "Base" }, api);
  expect(panel.view().plans[0]?.notes.join()).toMatch(/first time/);
  api.confirm.mockResolvedValueOnce(false);
  const base = await f.get("Base");
  await panel.handle({ action: "apply" }, api);
  expect(api.confirm).toHaveBeenCalledWith(
    expect.any(String),
    expect.stringContaining("first time"),
    "Restore selected profiles",
  );
  expect(await f.get("Base")).toEqual(base);
  expect((await f.get("Empty"))[stateKey]).toBeUndefined();
});
test("an interrupted restore reports the first install and keeps the previous checkpoint", async () => {
  const f = await fixture({ Base: { font: 14 }, Work: sources("Base"), Study: sources("Base") });
  const list = path(f.profile("Work"));
  await writeFile(list, JSON.stringify(tools));
  const first = await snapshot(f.env);
  await apply(first, preview(first));
  await writeFile(list, "[]");
  const work = { ...(await f.get("Work")), font: 18 };
  const study = { ...(await f.get("Study")), font: 20 };
  await f.put("Work", work);
  await f.put("Study", study);
  const run = vi.fn(async () => {
    if (run.mock.calls.length === 2) throw new Error("Second install failed");
    await writeFile(list, JSON.stringify(tools.slice(0, 1)));
  });
  const env = { ...f.env, run };
  const now = await snapshot(env);
  const request = { restore: new Set(["Work", "Study"]) };
  const results = await apply(now, preview(now, request));
  expect(results).toMatchObject([
    { name: "Work", ok: true, message: "Completed · Install pub.first" },
    { name: "Work", ok: false, message: expect.stringMatching(/Failed.*pub.second/) },
    { name: "Work", ok: false, message: expect.stringMatching(/^Not run/) },
    { name: "Study", ok: false, message: expect.stringMatching(/^Not run/) },
    { name: "Local profiles", ok: false, message: expect.stringMatching(/^Not run/) },
  ]);
  expect(await f.get("Work")).toEqual(work);
  expect(await f.get("Study")).toEqual(study);
  const retry = preview(await snapshot(env), request);
  expect(retry.plans[0]?.ops.actions).toEqual([{ id: "pub.second", install: true }]);
});

test("a changed source invalidates the entire restore, even if its original value returns", async () => {
  const f = await fixture({ Base: { font: 14 }, Work: sources("Base"), Study: sources("Base") });
  const s = await snapshot(f.env);
  await apply(s, preview(s));
  const base = await f.get("Base");
  const work = { ...(await f.get("Work")), font: 18 };
  await f.put("Work", work);
  const panel = await Session.start(f.env, true);
  const api = ui();
  for (const id of ["Work", "Study"])
    await panel.handle({ action: "restore", id, checked: true }, api);
  api.confirm.mockImplementationOnce(async () => {
    await f.put("Base", { ...base, font: 17 });
    return true;
  });
  await expect(panel.handle({ action: "apply", mode: "restore" }, api)).rejects.toThrow(/changed/);
  await f.put("Base", base);
  await expect(panel.handle({ action: "apply", mode: "restore" }, api)).rejects.toThrow();
  expect(api.confirm).toHaveBeenCalledTimes(1);
  expect(await f.get("Work")).toEqual(work);
  await panel.handle({ action: "refresh" }, api);
  expect(panel.view().plans).toHaveLength(0);
});
test("a checkpoint exclusion requires a readable global inventory on restore", async () => {
  const f = await fixture({
    Base: {},
    Work: { ...sources("Base"), [exclusion]: { remove: ["pub.first"] } },
  });
  const s = await snapshot(f.env);
  await apply(s, preview(s));
  await f.put("Work", { ...(await f.get("Work")), [exclusion]: undefined });
  await writeFile(path(f.extensions), "{");
  const b = preview(await snapshot(f.env), { restore: new Set(["Work"]) });
  expect(b.errors.get("Work")).toContain("global extensions");
  expect(b.plans).toEqual([]);
});
