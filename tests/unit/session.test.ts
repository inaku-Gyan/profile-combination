import { readFile } from "node:fs/promises";
import { expect, test, vi } from "vite-plus/test";
import { Session } from "../../src/session.js";
import { unit } from "../../src/units.js";
import { execute, fixture, sources, source, root } from "./fixtures.js";
import { decode, stateKey } from "../../src/state.js";

const ui = { open: async () => {}, confirm: async () => true };
const settings = "profileCombination.settings";
const choice = (id: string, key: string, value: string) => ({
  action: "choose",
  id,
  key: unit(key),
  choice: value,
});
test("the manager validates actions, ignores message-supplied paths and keeps a cancelled preview read-only", async () => {
  const f = await fixture({ R: { ...root, x: 1 }, W: sources("R") });
  const s = await Session.start(f.env);
  const open = vi.fn(async () => {});
  await s.handle({ action: "json", path: "/not-used", id: "W" }, { ...ui, open });
  expect(open).toHaveBeenCalledWith(f.path("W"), true);
  for (const message of [
    choice("W", "bad", "inherit"),
    choice("W", "x", "override"),
    { action: "restore" },
    { action: "mode", mode: "restore" },
    { action: "apply", mode: "import" },
  ])
    await expect(s.handle(message, ui)).rejects.toThrow();
  const before = await readFile(f.path("W"), "utf8");
  await s.handle({ action: "apply" }, { ...ui, confirm: async () => false });
  expect(await readFile(f.path("W"), "utf8")).toBe(before);
  await s.handle({ action: "apply" }, ui);
  expect((await f.get("W")).x).toBe(1);
});
test("changing an upstream choice recalculates downstream conflicts and keeps independent selections", async () => {
  const f = await fixture({
    Root: { ...root, font: 14, tab: 2 },
    Python: sources("Root"),
    Work: sources("Python"),
  });
  await execute(f.env);
  await f.put("Root", { ...root, font: 16, tab: 4 });
  await f.put("Python", { ...(await f.get("Python")), font: 18 });
  await f.put("Work", { ...(await f.get("Work")), font: 20, tab: 6 });
  const s = await Session.start(f.env, "import");
  const row = (name: string) =>
    s
      .view()
      .plans.find((p) => p.id === "Work")!
      .rows.find((x) => x.key === unit(name))!;
  expect(row("font").waitingFor).toBe("Python");
  await expect(s.handle(choice("Work", "font", "inherit"), ui)).rejects.toThrow();
  await s.handle(choice("Work", "tab", "override"), ui);
  await s.handle(choice("Python", "font", "inherit"), ui);
  expect(row("font").upstream).toBe(16);
  await s.handle(choice("Work", "font", "inherit"), ui);
  await s.handle(choice("Python", "font", "override"), ui);
  expect(row("font").upstream).toBe(18);
  expect(row("font").choice).toBeUndefined();
  expect(row("tab").choice).toBe("override");
  await s.handle(choice("Work", "font", "inherit"), ui);
  await s.handle({ action: "apply" }, ui);
  expect((await f.get("Work")).font).toBe(20);
  await execute(f.env);
  expect(await f.get("Work")).toMatchObject({
    font: 18,
    tab: 6,
    [settings]: { override: { tab: 6 } },
  });
});
test("ignoring an override immediately recomputes the child and persists only on approval", async () => {
  const f = await fixture({
    Base: { ...root, x: 14 },
    W: { ...sources("Base"), [settings]: { override: { x: 16 } } },
    Child: sources("W"),
  });
  await execute(f.env);
  const s = await Session.start(f.env, "import");
  const offer = () => s.view().plans.find((p) => p.id === "Child")!.rows[0]?.upstream;
  await s.handle(choice("W", "x", "ignore"), ui);
  expect(offer()).toBe(14);
  expect((await f.get("W"))[settings]).toEqual({ override: { x: 16 } });
  await s.handle({ action: "undoIgnore", id: "W", key: unit("x") }, ui);
  expect(offer()).toBe(16);
  await s.handle(choice("W", "x", "ignore"), ui);
  await s.handle({ action: "apply" }, ui);
  await execute(f.env);
  const data = await f.get("W");
  expect(data[settings]).toMatchObject({ ignore: ["x"], override: {} });
  expect(data.x).toBe(16);
  expect(decode(data)?.actual).toEqual({});
  expect((await f.get("Child")).x).toBe(14);
});
test("a single override or removed child can follow again without freeing siblings", async () => {
  const key = "files.exclude";
  const f = await fixture({
    R: { ...root, font: 14, [key]: { a: true, b: true } },
    W: { ...sources("R"), [settings]: { override: { font: 18 }, remove: [key] } },
  });
  await execute(f.env);
  const s = await Session.start(f.env, "import");
  await s.handle(choice("W", "font", "inherit"), ui);
  await s.handle({ action: "choose", id: "W", key: unit([key, "a"]), choice: "inherit" }, ui);
  await s.handle({ action: "apply" }, ui);
  await execute(f.env);
  expect(await f.get("W")).toMatchObject({
    font: 14,
    [key]: { a: true },
    [settings]: { remove: [[key, "b"]] },
  });
});
test("force applies to the whole import and does not authorize post-preview edits", async () => {
  const f = await fixture({ R: { ...root, x: 14 }, W: sources("R") });
  await execute(f.env);
  await f.put("R", { ...root, x: 16 });
  const s = await Session.start(f.env, "import");
  await s.handle({ action: "force", enabled: true }, ui);
  expect(s.view().warnings.join()).toContain("Older inherited");
  await expect(
    s.handle(
      { action: "apply" },
      {
        ...ui,
        confirm: async () => {
          await f.put("R", { ...root, x: 17 });
          return true;
        },
      },
    ),
  ).rejects.toThrow(/changed/);
  expect(s.view().invalidated).toBe(true);
  expect((await f.get("W"))[settings]).toBeUndefined();
});
test("saving a role, overrides and requirements edits only the definition", async () => {
  const f = await fixture({ R: { ...root, font: 15 }, W: sources() });
  const s = await Session.start(f.env);
  await s.handle(
    {
      action: "save",
      id: "W",
      config: {
        id: "work",
        sources: [source("R")],
        settings: { override: { tab: 4 } },
        extensions: { install: ["test.tool"] },
      },
    },
    ui,
  );
  expect((await f.get("W"))[stateKey]).toBeUndefined();
  expect(s.view().plans[0]?.missing).toEqual(["test.tool"]);
  await s.handle({ action: "save", id: "W", config: { root: true } }, ui);
  expect(s.view().profiles.find((p) => p.id === "W")?.role).toBe("root");
});
test("resource rules and inline choices cannot erase ignored siblings", async () => {
  const f = await fixture({
    Base: { ...root, "files.exclude": null },
    Work: {
      ...sources("Base"),
      "files.exclude": { x: true },
      [settings]: { ignore: [["files.exclude", "x"]], remove: ["font"] },
    },
  });
  const s = await Session.start(f.env);
  await expect(s.handle(choice("Work", "files.exclude", "inherit"), ui)).rejects.toThrow();
  await expect(s.handle(choice("Work", "files.exclude", "delete"), ui)).rejects.toThrow();
  await expect(s.handle(choice("Work", "font", "ignore"), ui)).rejects.toThrow();
});
test("a merge rule change alone never imports inherited objects as local overrides", async () => {
  const f = await fixture({ Base: { ...root, options: { a: 1, b: 2 } }, W: sources("Base") });
  await execute(f.env);
  await f.put("Default", {
    "profileCombination.global.settings": { mergeRules: { options: "deep" } },
  });
  await execute(f.env, { mode: "import" });
  expect((await f.get("W"))[settings]).toBeUndefined();
  await execute(f.env);
});
test("changing an upstream decision from explicit null to absent invalidates downstream consent", async () => {
  const f = await fixture({ Base: { ...root, x: 1 }, Mid: sources("Base"), Work: sources("Mid") });
  await execute(f.env);
  await f.put("Mid", { ...(await f.get("Mid")), x: null });
  await f.put("Work", { ...(await f.get("Work")), x: 3 });
  const session = await Session.start(f.env, "import");
  const row = () => session.view().plans.find((p) => p.id === "Work")!.rows[0]!;
  await session.handle(choice("Mid", "x", "override"), ui);
  expect(row().upstream).toBeNull();
  await session.handle(choice("Work", "x", "inherit"), ui);
  expect(session.view().canApply).toBe(true);
  await session.handle(choice("Mid", "x", "delete"), ui);
  expect(row().upstream).toBeUndefined();
  expect(row().choice).toBeUndefined();
  expect(session.view().canApply).toBe(false);
});

test("settings validation only reads managed values and the native diff shows exactly the pending operation", async () => {
  const f = await fixture({
    Base: { ...root, x: null, y: true, untouched: 2 },
    Work: {
      ...sources("Base"),
      extra: 1,
      y: false,
      untouched: 3,
      [settings]: { ignore: ["untouched"] },
    },
  });
  const before = await f.get("Work");
  const s = await Session.start(f.env);
  const reviewSettings = vi.fn(async () => false);
  const interaction = { ...ui, reviewSettings };
  await s.handle({ action: "validateSettings", id: "Work" }, interaction);
  expect(
    s
      .view()
      .settingsReview?.rows.map((row) => [row.label, row.local, row.defined])
      .sort(),
  ).toEqual([
    ["extra", 1, undefined],
    ["x", undefined, null],
    ["y", false, true],
  ]);
  expect(reviewSettings).not.toHaveBeenCalled();
  await s.handle({ action: "applySettings", id: "Work" }, interaction);
  expect(reviewSettings).toHaveBeenCalledWith({
    profile: "Work",
    mode: "apply",
    left: { extra: 1, y: false },
    right: { x: null, y: true },
    warnings: [],
  });
  expect(await f.get("Work")).toEqual(before);
  reviewSettings.mockResolvedValueOnce(true);
  await s.handle({ action: "applySettings", id: "Work" }, interaction);
  expect(await f.get("Work")).toMatchObject({ x: null, y: true, untouched: 3 });
  expect((await f.get("Work")).extra).toBeUndefined();
});
test("scoped import resolves conflicts before showing only local rules and rejects post-review drift", async () => {
  const f = await fixture({
    Work: { x: 2, [settings]: { override: { x: 1 }, ignore: ["protected"] }, protected: true },
  });
  const s = await Session.start(f.env);
  const req = { action: "importSettings", id: "Work" };
  const reviewSettings = vi.fn(async () => false);
  await s.handle(req, { ...ui, reviewSettings });
  expect(reviewSettings).not.toHaveBeenCalled();
  expect(s.view().settingsReview).toMatchObject({
    id: "Work",
    kind: "import",
    rows: [{ label: "x", local: 2, defined: 1 }],
  });
  await expect(s.handle({ ...req, choices: {} }, ui)).rejects.toThrow(/conflict/);
  const chosen = { ...req, choices: { [unit("x")]: "override" } };
  await s.handle(chosen, { ...ui, reviewSettings });
  expect(reviewSettings).toHaveBeenCalledWith({
    profile: "Work",
    mode: "import",
    warnings: [],
    left: { [settings]: { override: { x: 1 }, ignore: ["protected"] } },
    right: { [settings]: { override: { x: 2 }, ignore: ["protected"] } },
  });
  expect((await f.get("Work"))[stateKey]).toBeUndefined();
  await expect(
    s.handle(chosen, {
      ...ui,
      reviewSettings: async () => {
        await f.put("Work", { ...(await f.get("Work")), x: 5 });
        return true;
      },
    }),
  ).rejects.toThrow(/changed since preview/);
  expect((await f.get("Work"))[settings]).toEqual({ override: { x: 1 }, ignore: ["protected"] });
});
test("extension apply runs without an extra confirmation and verifies dependencies and removals for this target only", async () => {
  const ext = "profileCombination.extensions";
  const f = await fixture({
    Work: { [ext]: { install: ["dev.tool"] }, tab: 22 },
    Other: { [ext]: { install: ["other.tool"] } },
  });
  await f.installed("Work", ["dev.extra"]);
  const installed = new Set(["dev.extra"]);
  const confirm = vi.fn(async () => false);
  const lookup = vi.fn(async (id: string) => ({
    id,
    version: "1",
    verified: true,
    origin: "gallery" as const,
    folder: id + "-1",
    applicationScoped: false,
    protected: false,
    requires: [],
    pack: [],
  }));
  const run = vi.fn(async (profile: { id: string }, op: { id: string; install?: unknown }) => {
    if (op.install) installed.add(op.id);
    else installed.delete(op.id);
    await f.installed(profile.id, [...installed]);
  });
  const s = await Session.start({ ...f.env, run, probe: () => lookup });
  await s.handle({ action: "applyExtensions", id: "Work", filter: "dev.tool" }, { ...ui, confirm });
  expect(s.view().results.filter((result) => !result.ok)).toEqual([]);
  expect(confirm).not.toHaveBeenCalled();
  expect(lookup.mock.calls).toEqual([["dev.tool"]]);
  expect(run.mock.calls.map(([p, op]) => [p.id, op.id])).toEqual([
    ["Work", "dev.tool"],
    ["Work", "dev.extra"],
  ]);
  expect((await f.get("Work")).tab).toBe(22);
  expect(decode(await f.get("Work"))?.tracksSettings).toBe(false);
  expect((await f.get("Other"))[stateKey]).toBeUndefined();
});

test("confirmed settings import can ignore one conflict and keep another as an override", async () => {
  const f = await fixture({ Work: { x: 22, y: 14, [settings]: { override: { x: 2, y: 4 } } } });
  const s = await Session.start(f.env);
  const req = { action: "importSettings", id: "Work" };
  await s.handle(req, ui);
  expect(s.view().settingsReview?.rows).toHaveLength(2);
  const interaction = {
    ...ui,
    reviewSettings: async ({ right }: { right: unknown }) => {
      expect(right).toEqual({ [settings]: { override: { y: 14 }, ignore: ["x"] } });
      return true;
    },
  };
  await s.handle(
    { ...req, choices: { [unit("x")]: "ignore", [unit("y")]: "override" } },
    interaction,
  );
  expect(await f.get("Work")).toMatchObject({
    x: 22,
    y: 14,
    [settings]: { override: { y: 14 }, ignore: ["x"] },
  });
  expect(decode(await f.get("Work"))?.tracksExtensions).toBe(false);
});
