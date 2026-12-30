import { readFile } from "node:fs/promises";
import { expect, test, vi } from "vite-plus/test";
import { apply, saveConfig } from "../../src/apply.js";
import { preview, prepare } from "../../src/plan.js";
import { Session } from "../../src/session.js";
import { bindingPath, snapshot } from "../../src/snapshot.js";
import { validate } from "../../src/validation.js";
import { fixture, root, sources } from "./fixtures.js";

const key = "security.allowedUNCHosts";
const settings = "profileCombination.settings";
const ui = { confirm: async () => true, open: async () => {} };
const source = { ...root, font: 16, [key]: ["from-base"] };
const work = { ...sources("Base"), font: 12, [key]: ["local"] };

test("automatic protection blocks both kinds of conflicting declarations and locates the original entries", async () => {
  const f = await fixture({
    Default: {
      "workbench.settings.applyToAllProfiles": ["shared", "files.exclude"],
      "profileCombination.global.settings": { ignore: [key] },
    },
    Work: {
      [settings]: { remove: [key, "shared", "mcp", ["[python]", "files.exclude", "**/tmp"]] },
      "profileCombination.extensions": { install: [] },
      extra: 42,
    },
    Other: { [settings]: { override: { [key]: [] } } },
    Keep: { [settings]: { ignore: [key, "shared", "mcp"] } },
    Independent: { [settings]: { override: { x: 1 } } },
    Child: sources("Work"),
  });
  const env = { ...f.env, application: [key] };
  const saved = await readFile(f.path("Work"), "utf8");
  const result = await validate(env);
  const issues = result.findings.filter((i) => i.category === "error");
  expect(issues.filter((i) => i.profile === "Work").map((i) => i.location?.character)).toEqual(
    ['"security.allowedUNCHosts"', '"shared"', '"mcp"', '["[python]"'].map((entry) =>
      saved.indexOf(entry),
    ),
  );
  expect(issues.filter((i) => i.profile === "Other")).toHaveLength(1);
  expect(issues.some((i) => i.profile === "Keep")).toBe(false);
  const snap = await snapshot(env);
  const batch = preview(snap);
  expect(batch.errors.get("Work")).toContain(key);
  expect(batch.errors.get("Child")).toContain(key);
  expect(batch.errors.has("Independent")).toBe(false);
  await expect(apply(snap, batch)).rejects.toThrow();
  const target = { id: "Work", resource: "settings" } as const;
  expect(preview(snap, { target, mode: "import" }).errors.get("Work")).toContain(key);
  const extensions = await prepare(snap, undefined, { id: "Work", resource: "extensions" });
  await expect(apply(snap, extensions, true)).resolves.toEqual([]);
  expect(await readFile(f.path("Work"), "utf8")).toBe(saved);
  await saveConfig(snap, "Work", { settings: { ignore: [key] } }, false, undefined, "settings");
  expect((await f.get("Work")).extra).toBe(42);
});

test("late registrations reach the manager after validation, per-profile checks and a new preview", async () => {
  const f = await fixture({ Base: source, Work: work });
  let application: string[] = [];
  const s = await Session.start({
    ...f.env,
    application,
    readApplication: async () => application,
  });
  application = [key];
  const refreshed = await s.afterValidation(() => true);
  expect(refreshed?.view.referenceCounts?.settingsIgnore.builtin).toBe(4);
  application = [];
  await s.handle({ action: "validateSettings", id: "Work" }, ui);
  expect(s.view().settingsReview?.rows.map((r) => r.label)).toContain(key);
  application = [key];
  const reviewSettings = vi.fn(async () => false);
  await s.handle({ action: "applySettings", id: "Work" }, { ...ui, reviewSettings });
  expect(reviewSettings).toHaveBeenCalledWith(
    expect.objectContaining({ left: { font: 12 }, right: { font: 16 } }),
  );
  expect(s.reference?.global.application).toEqual([key]);
  application = [];
  await s.handle({ action: "preview", id: "Base", resource: "settings" }, ui);
  expect(s.view().plans[0]?.summary.settings.map((x) => x.path)).toContainEqual([key]);
});

test.each(["applySettings", "importSettings"])(
  "%s stops at confirmation if protection changes even for an unrelated key",
  async (action) => {
    const f = await fixture({ Base: source, Work: work });
    let application = [key];
    const s = await Session.start({
      ...f.env,
      application,
      readApplication: async () => application,
    });
    const reviewSettings = vi.fn(async () => {
      application = [key, "newly.registered"];
      return true;
    });
    await expect(s.handle({ action, id: "Work" }, { ...ui, reviewSettings })).rejects.toThrow(
      /protection.*changed/i,
    );
    expect(reviewSettings).toHaveBeenCalledOnce();
    expect(await f.get("Work")).toEqual(work);
    expect(s.reference?.global.application).toContain("newly.registered");
    expect(s.view().canApply).toBe(false);
    await expect(readFile(bindingPath(f.env))).rejects.toMatchObject({ code: "ENOENT" });
  },
);

test("a downstream plan expires even when a newly registered setting was already shared", async () => {
  const f = await fixture({
    Default: { "workbench.settings.applyToAllProfiles": [key] },
    Base: source,
    Work: work,
  });
  let application: string[] = [];
  const s = await Session.start({
    ...f.env,
    application,
    readApplication: async () => application,
  });
  const preview = { action: "preview", id: "Base", resource: "settings" };
  await s.handle(preview, ui);
  const apply = { action: "apply", planId: s.view().planId };
  application = [key];
  await expect(s.handle(apply, ui)).rejects.toThrow(/protection.*changed/i);
  expect(s.view().canApply).toBe(false);
  expect(await f.get("Work")).toEqual(work);
  await s.handle(preview, ui);
  expect(s.view().planId).not.toBe(apply.planId);
  await expect(s.handle(apply, ui)).rejects.toThrow(/Review/);
  await s.handle({ action: "apply", planId: s.view().planId }, ui);
  expect(await f.get("Work")).toEqual({ ...work, font: 16 });
});

test.each(["apply", "preview", "refresh", "validateSettings"])(
  "a failed schema read during %s invalidates a reviewed plan without touching settings or bindings",
  async (action) => {
    const f = await fixture({ Base: source, Work: work });
    let fail = false;
    const s = await Session.start({
      ...f.env,
      application: [key],
      readApplication: async () => {
        if (fail) throw new Error("Schema unavailable");
        return [key];
      },
    });
    const preview = { action: "preview", id: "Base", resource: "settings" };
    await s.handle(preview, ui);
    const req = { action: "apply", planId: s.view().planId };
    expect(s.view().canApply).toBe(true);
    fail = true;
    await expect(s.handle({ ...preview, ...req, action }, ui)).rejects.toThrow(
      /Schema unavailable/,
    );
    expect(s.view().canApply).toBe(false);
    fail = false;
    await expect(s.handle(req, ui)).rejects.toThrow(/Review/);
    expect(await f.get("Work")).toEqual(work);
    await expect(readFile(bindingPath(f.env))).rejects.toMatchObject({ code: "ENOENT" });
  },
);

test("settings saves check current protections but independent extension work needs no schema read", async () => {
  const f = await fixture({
    Work: {
      ...sources(),
      [settings]: { override: {} },
      "profileCombination.extensions": { install: [] },
    },
  });
  const readApplication = vi.fn(async () => [key]);
  const snap = await snapshot({ ...f.env, application: [], readApplication });
  await expect(
    saveConfig(snap, "Work", { settings: { remove: [key] } }, false, undefined, "settings"),
  ).rejects.toThrow();
  expect(readApplication).toHaveBeenCalled();
  expect((await f.get("Work"))[settings]).toEqual({ override: {} });
  readApplication.mockClear().mockRejectedValue(new Error("Schema unavailable"));
  const extensions = await prepare(snap, undefined, { id: "Work", resource: "extensions" });
  await apply(snap, extensions, true);
  expect(readApplication).not.toHaveBeenCalled();
});

test("registration order alone does not invalidate an import or include protected values", async () => {
  const f = await fixture({ Base: source, Work: work });
  const s = await Session.start({
    ...f.env,
    application: [key, "other"],
    readApplication: async () => ["other", key],
  });
  await s.handle(
    { action: "importSettings", id: "Work" },
    { ...ui, reviewSettings: async () => true },
  );
  expect((await f.get("Work"))[settings]).toEqual({ override: { font: 12 } });
});
