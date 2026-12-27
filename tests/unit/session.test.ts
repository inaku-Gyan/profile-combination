import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { apply } from "../../src/apply.js";
import { preview } from "../../src/plan.js";
import { Session } from "../../src/session.js";
import { snapshot } from "../../src/snapshot.js";
import { stateKey } from "../../src/state.js";
import { unit } from "../../src/units.js";
import { fixture, source, sources } from "./fixtures.js";

function interaction() {
  return { confirm: vi.fn(async () => true), open: vi.fn(async () => {}) };
}

test("the management page cannot use message-supplied paths, forge a choice, or bypass confirmation", async () => {
  const f = await fixture({ Base: { font: 14 }, Work: { local: 2, font: 18 } });
  const panel = await Session.start(f.env);
  const ui = interaction();
  await expect(panel.handle({ action: "json", id: "../../file" }, ui)).rejects.toThrow();
  await panel.handle({ action: "json", id: "Work", path: "elsewhere" }, ui);
  expect(ui.open).toHaveBeenCalledWith(f.path("Work"), true);
  await panel.handle({ action: "save", id: "Work", config: { sources: [source("Base")] } }, ui);
  expect((await f.get("Work")).font).toBe(18);
  expect(panel.view().pending).toBe(1);
  await expect(panel.handle({ action: "apply" }, ui)).rejects.toThrow();
  await expect(
    panel.handle({ action: "choose", id: "Work", choice: "delete", key: "not reviewed" }, ui),
  ).rejects.toThrow();
  await expect(
    panel.handle({ action: "choose", id: "Work", choice: "inherit", key: unit("local") }, ui),
  ).rejects.toThrow();
  await panel.handle({ action: "choose", id: "Work", choice: "inherit", key: unit("font") }, ui);
  expect(panel.view().pending).toBe(0);
  ui.confirm.mockResolvedValueOnce(false);
  await panel.handle({ action: "apply" }, ui);
  expect((await f.get("Work")).font).toBe(18);
  expect((await f.get("Base"))[stateKey]).toBeUndefined();
  await panel.handle({ action: "apply" }, ui);
  expect((await f.get("Work")).font).toBe(14);
  expect((await f.get("Work")).local).toBe(2);
  expect(panel.view().results.every((r) => r.ok)).toBe(true);
});

test("changing merge granularity alone cannot manufacture direct changes along a path", async () => {
  const f = await fixture({
    Default: {},
    Base: { options: { color: "blue" } },
    Work: sources("Base"),
  });
  const s = await snapshot(f.env);
  await apply(s, preview(s));
  await f.put("Default", {
    "profileCombination.global.settings": { mergeRules: { options: "deep" } },
  });
  const current = await snapshot(f.env);
  const batch = preview(current);
  expect(batch.conflicts).toEqual([]);
  expect(batch.plans).toHaveLength(1);
});
test("a removed target settings file is reported and cannot be recreated as an empty profile", async () => {
  const f = await fixture({ A: { font: 14 }, B: sources("A") });
  const s = await snapshot(f.env);
  await apply(s, preview(s));
  await unlink(f.path("B"));
  const current = await Session.start(f.env);
  expect(
    current
      .view()
      .profiles.find((p) => p.id === "B")!
      .problems.join(),
  ).toContain("missing");
  await expect(
    current.handle({ action: "save", id: "B", config: {} }, interaction()),
  ).rejects.toThrow();
});
test("blocked names and dependent targets stay untouched even with explicit ID references", async () => {
  const f = await fixture(
    {
      fake: { "profileCombination.id": "duplicate", font: 20 },
      B: { "profileCombination.sources": [{ id: "duplicate", settings: true, extensions: true }] },
      Base: { font: 17 },
      C: sources("Base"),
    },
    { fake: "Default" },
  );
  const runner = vi.fn(async () => {});
  const env = { ...f.env, run: runner };
  const s = await snapshot(env),
    b = preview(s);
  expect(b.errors.has("B")).toBe(true);
  await expect(apply(s, b)).rejects.toThrow();
  expect((await f.get("C")).font).toBeUndefined();
  expect((await f.get("fake"))[stateKey]).toBeUndefined();
  expect((await f.get("B"))[stateKey]).toBeUndefined();
  expect(runner).not.toHaveBeenCalled();
});

test("missing extension manifest is safe for a new target, never treated as removal after an install", async () => {
  const f = await fixture({
    A: {},
    B: { "profileCombination.sources": [source("A", false, true)] },
  });
  const data = JSON.stringify([
    { identifier: { id: "x.tool" }, version: "1", metadata: { source: "gallery" } },
  ]);
  const path = (id: string) => join(f.profile(id), "extensions.json");
  await writeFile(path("A"), data);
  await unlink(path("B"));
  const env = {
    ...f.env,
    run: vi.fn(async () => {
      await writeFile(path("B"), data);
    }),
  };
  const s = await snapshot(env);
  await apply(s, preview(s));
  expect(env.run).toHaveBeenCalledOnce();
  expect(await readFile(path("B"), "utf8")).toBe(data);
  await unlink(path("A"));
  const blocked = preview(await snapshot(env));
  expect(blocked.plans).toEqual([]);
  expect(blocked.errors.get("B")).toContain("Cannot verify");
});

test("a child decision must wait for its parent and partial sync is rejected", async () => {
  const f = await fixture({
    A: { font: 14 },
    B: { font: 16, ...sources("A") },
    C: { font: 18, ...sources("B") },
  });
  const session = await Session.start(f.env),
    ui = interaction();
  expect(session.view().plans[1]?.rows[0]?.waitingFor).toBe("B");
  await expect(session.handle({ action: "target", id: "B", checked: false }, ui)).rejects.toThrow();
  await expect(
    session.handle({ action: "choose", id: "C", key: unit("font"), choice: "override" }, ui),
  ).rejects.toThrow();
  await session.handle({ action: "choose", id: "B", key: unit("font"), choice: "inherit" }, ui);
  const child = session.view().plans.find((p) => p.id === "C")!;
  expect(child.rows[0]).toMatchObject({ upstream: 14, choice: undefined });
  expect(session.view().pending).toBe(1);
});

test("Default rule changes do not cause conflicts and a missing Default file cannot clear a target", async () => {
  const f = await fixture({
    Default: { options: { color: "blue" } },
    Work: {
      "profileCombination.sources": [{ builtin: "default", settings: true, extensions: false }],
    },
  });
  const s = await snapshot(f.env);
  await apply(s, preview(s));
  await f.put("Default", {
    options: { color: "blue" },
    "profileCombination.global.settings": { mergeRules: { options: "deep" } },
  });
  await f.put("Work", { ...(await f.get("Work")), local: 42 });
  expect(preview(await snapshot(f.env)).conflicts).toHaveLength(0);
  await unlink(f.path("Default"));
  const missing = await snapshot(f.env);
  for (const b of [preview(missing), preview(missing, { restore: new Set(["Work"]) })]) {
    expect(b.plans).toEqual([]);
    expect(b.errors.get("Work")).toContain("Missing settings file");
  }
});

test("a shared extension list does not count as a direct edit or become a removal on restore", async () => {
  const f = await fixture({ Base: { font: 14 }, Work: sources("Base") });
  await f.register([f.entries[0], { ...f.entries[1], useDefaultFlags: { extensions: true } }]);
  const data = JSON.stringify([
    { identifier: { id: "x.tool" }, version: "1", metadata: { source: "gallery" } },
  ]);
  await writeFile(join(f.extensions, "extensions.json"), data);
  const s = await snapshot(f.env);
  await apply(s, preview(s));
  await f.put("Base", { ...(await f.get("Base")), font: 16 });
  expect(preview(await snapshot(f.env)).conflicts).toEqual([]);
  await f.register(f.entries);
  await writeFile(join(f.profile("Work"), "extensions.json"), data);
  await f.put("Work", { ...(await f.get("Work")), font: 18 });
  const recovery = preview(await snapshot(f.env), { restore: new Set(["Work"]) });
  expect(recovery.plans[0]?.ops.actions).toEqual([]);
  expect(recovery.plans[0]?.final.has("x.tool")).toBe(true);
});

test("Ignore re-evaluates the child, supports undo and writes only after confirmation", async () => {
  const f = await fixture({
    Default: {
      "profileCombination.global.settings": { ignore: ["other"], mergeRules: { theme: "deep" } },
    },
    A: { font: 14 },
    B: { ...sources("A"), font: 18 },
    C: sources("B"),
  });
  const panel = await Session.start(f.env);
  const ui = interaction();
  const choose = (choice: string) =>
    panel.handle({ action: "choose", id: "B", key: unit("font"), choice }, ui);
  const child = () => panel.view().plans.find((p) => p.id === "C")!.rows[0]!;
  expect(panel.view().globalIgnore.settings).toEqual(["other"]);
  expect(panel.view().mergeRules.theme).toBe("deep");
  const base = panel.view().profiles.find((p) => p.builtin)!;
  await panel.handle({ action: "json", id: base.id }, ui);
  expect(ui.open).toHaveBeenCalledWith(f.path("Default"), true);
  await choose("override");
  expect(child().upstream).toBe(18);
  await choose("ignore");
  expect(child().upstream).toBe(14);
  expect(panel.view().plans[0]!.newIgnores).toEqual([{ key: unit("font"), label: "font" }]);
  await panel.handle({ action: "undoIgnore", id: "B", key: unit("font") }, ui);
  expect(child().waitingFor).toBe("B");
  await choose("ignore");
  ui.confirm.mockResolvedValueOnce(false);
  await panel.handle({ action: "apply" }, ui);
  expect(await f.get("B")).toEqual({ ...sources("A"), font: 18 });
  expect(await f.get("C")).toEqual(sources("B"));
  await panel.handle({ action: "refresh" }, ui);
  expect(child().waitingFor).toBe("B");
  await choose("ignore");
  await panel.handle({ action: "apply" }, ui);
  expect(ui.confirm).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.stringContaining("Ignore in B · font"),
    "Apply changes",
  );
  expect((await f.get("C")).font).toBe(14);
  expect((await f.get("B")).font).toBe(18);
  expect((await f.get("B"))["profileCombination.settings"]).toEqual({ ignore: ["font"] });
  expect(panel.view().plans[0]!.newIgnores).toEqual([]);
  expect(panel.view().pending).toBe(0);
  const conf = structuredClone(panel.view().profiles.find((p) => p.id === "B")!.config);
  conf.settings.ignore = [];
  await panel.handle({ action: "save", id: "B", config: conf }, ui);
  expect(panel.view().plans[0]!.rows[0]!.choice).toBeUndefined();
  expect(child().waitingFor).toBe("B");
  expect(panel.view().pending).toBe(2);
});

test("preview can ignore a literal child and a missing extension together without invoking a CLI", async () => {
  const f = await fixture({
    Base: { "files.exclude": { "a.b": true, c: true } },
    Work: { "profileCombination.sources": [source("Base", true, true)] },
  });
  await writeFile(
    join(f.profile("Base"), "extensions.json"),
    JSON.stringify([
      { identifier: { id: "pub.test" }, version: "1", metadata: { source: "gallery" } },
    ]),
  );
  const panel = await Session.start(f.env),
    ui = interaction();
  expect(panel.view().canApply).toBe(false);
  for (const key of [unit(["files.exclude", "a.b"]), "pub.test"])
    await panel.handle({ action: "choose", id: "Work", choice: "ignore", key }, ui);
  expect(panel.view().canApply).toBe(true);
  await panel.handle({ action: "apply" }, ui);
  expect(await f.get("Work")).toMatchObject({
    "files.exclude": { c: true },
    "profileCombination.settings": { ignore: [["files.exclude", "a.b"]] },
    "profileCombination.extensions": { ignore: ["pub.test"] },
  });
  expect((await f.get("Work"))["files.exclude"]).toEqual({ c: true });
  await panel.handle({ action: "mode", mode: "restore", id: "Work" }, ui);
  expect(panel.view().plans[0]!.newIgnores).toEqual([]);
  await expect(
    panel.handle({ action: "choose", id: "Work", choice: "ignore", key: "pub.test" }, ui),
  ).rejects.toThrow();
  await expect(
    panel.handle({ action: "undoIgnore", id: "Work", key: "pub.test" }, ui),
  ).rejects.toThrow();
});

test("ignore cannot bypass a removal rule or a blocked parent replacement", async () => {
  const f = await fixture({
    Base: { "files.exclude": null, blocked: 10 },
    Work: {
      ...sources("Base"),
      "files.exclude": { local: true },
      "profileCombination.settings": { ignore: [["files.exclude", "local"]], remove: ["blocked"] },
    },
  });
  const panel = await Session.start(f.env),
    ui = interaction();
  const choose = (choice: string, key = "files.exclude") =>
    panel.handle({ action: "choose", id: "Work", key: unit(key), choice }, ui);
  await expect(choose("ignore", "blocked")).rejects.toThrow(/removal/);
  for (const action of ["inherit", "delete"]) await expect(choose(action)).rejects.toThrow();
  expect(panel.view().canApply).toBe(false);
  await choose("ignore");
  expect(panel.view().canApply).toBe(true);
  await panel.handle({ action: "apply" }, ui);
  expect((await f.get("Work"))["files.exclude"]).toEqual({ local: true });
});
