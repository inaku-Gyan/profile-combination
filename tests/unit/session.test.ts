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
