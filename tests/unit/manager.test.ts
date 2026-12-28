import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { builtIn } from "../../src/profiles.js";
import { Session } from "../../src/session.js";
import { snapshot } from "../../src/snapshot.js";
import { profileGlyph } from "../../src/ui/dom.js";
import { validate } from "../../src/validation.js";
import { fixture, root, sources } from "./fixtures.js";

const ui = { open: async () => {}, confirm: async () => true };
const enroll = (id: string, role = "target") => ({ action: "enroll", id, role });

test("the manager reads native icons across roles and falls back to the VS Code gear", async () => {
  const f = await fixture({
    Base: root,
    Work: sources("Base", "Shared"),
    Shared: {},
    Scratch: {},
    Other: {},
    Unknown: {},
  });
  const icons = ["rocket", "zap", "book", "snake", "file:///private/icon.png", "unknown-icon"];
  await f.register(
    f.entries.map((e, i) => ({
      ...e,
      icon: icons[i],
      useDefaultFlags: { settings: e.name === "Shared" },
    })),
  );
  const session = await Session.start(f.env);
  const view = session.view();
  expect(view.profiles.map((p) => p.icon)).toEqual([undefined, "rocket", "zap", "book"]);
  expect(view.unmanaged.map((p) => p.icon)).toEqual(["snake", undefined, "unknown-icon"]);
  expect(JSON.stringify(view)).not.toContain("private/icon");
  expect(view.errors).toEqual([]);
  expect(profileGlyph("rocket")).toBe("\ueb44");
  expect(profileGlyph("zap")).toBe("\uea86");
  for (const id of [undefined, "", "settings-view-bar-icon", "unknown-icon", "constructor"])
    expect(profileGlyph(id)).toBe("\ueb51");
});

test("changing only an icon refreshes the display without invalidating apply or enrollment", async () => {
  const f = await fixture({ Base: { ...root, font: 14 }, Work: sources("Base"), Scratch: {} });
  const session = await Session.start(f.env);
  const changeIcons = (icon: unknown) => f.register(f.entries.map((e) => ({ ...e, icon })));
  await changeIcons("mic");
  await session.handle({ action: "apply" }, ui);
  expect((await f.get("Work")).font).toBe(14);
  expect(session.view().profiles.find((p) => p.id === "Work")?.icon).toBe("mic");
  await changeIcons("terminal-linux");
  await session.handle({ action: "refresh" }, ui);
  expect(session.view().unmanaged[0]?.icon).toBe("terminal-linux");
  expect(session.view().plans[0]?.baseline).toBe(false);
  await changeIcons({ path: "external" });
  await session.handle(enroll("Scratch", "root"), ui);
  expect(await f.get("Scratch")).toEqual(root);
  expect(session.view().profiles.every((p) => p.icon === undefined)).toBe(true);
});

test("only the manager lists unconfigured profiles, without exposing or validating their contents", async () => {
  const f = await fixture({
    Base: root,
    Work: sources("Shared"),
    Shared: {},
    Notes: { "profileCombination.id": "notes" },
    Broken: '{"profileCombination.id":',
    Scratch: '{"private":"secret",',
    Unused: {},
  });
  await f.register([
    ...f.entries.map((e) => ({
      ...e,
      useDefaultFlags: { settings: ["Shared", "Unused"].includes(e.name) },
    })),
    { location: "builtin/agents", name: "Agents" },
    { location: "tmp", name: "Temporary", isTransient: true },
    { location: "other", name: "Internal", isInternal: true },
  ]);
  await writeFile(join(f.profile("Scratch"), "extensions.json"), "broken");
  const view = (await Session.start(f.env)).view();
  expect(view.profiles.map((p) => [p.name, p.role])).toEqual([
    ["Default", "shared"],
    ["Base", "root"],
    ["Work", "target"],
    ["Shared", "shared"],
    ["Notes", "inactive"],
    ["Broken", "inactive"],
  ]);
  expect(view.errors.map((e) => e.id)).toEqual(["Broken"]);
  expect(view.unmanaged.map((p) => [p.id, p.shared])).toEqual([
    ["Scratch", false],
    ["Unused", true],
  ]);
  expect(JSON.stringify(view)).not.toContain("secret");
  expect(view.plans.map((p) => p.id)).toEqual(["Work"]);
  const snap = await snapshot(f.env);
  expect(snap.catalog.unmanaged).toBeUndefined();
  expect([...snap.items.keys()]).toEqual(view.profiles.map((p) => p.id));
  expect((await validate(f.env)).checked).toBe(6);
});

test("broken global rules leave Default accessible for repair and block the preview", async () => {
  const f = await fixture({
    Default: { "profileCombination.global.extensions": true },
    A: sources(),
    B: {},
  });
  const s = await Session.start(f.env);
  expect(s.view().unmanaged.map((p) => p.id)).toEqual(["B"]);
  expect(s.view().errors.map((e) => e.id)).toContain(builtIn);
  expect(s.view().canApply).toBe(false);
  await expect(snapshot(f.env)).rejects.toThrow();
});

test("opening JSON uses the registered path and saving an explicit role preserves JSONC and current content", async () => {
  const text = '\uFEFF{\r\n  // keep\r\n  "editor.tabSize": 3,\r\n}\r\n';
  const f = await fixture({ Scratch: text, Empty: {}, More: {} });
  await unlink(f.path("Empty"));
  const s = await Session.start(f.env);
  const open = vi.fn(async () => {});
  await s.handle({ action: "json", id: "Empty", path: "other" }, { ...ui, open });
  expect(open).toHaveBeenCalledWith(f.path("Empty"), false);
  expect(await readFile(f.path("Scratch"), "utf8")).toBe(text);
  await s.handle(enroll("Scratch"), ui);
  expect(await readFile(f.path("Scratch"), "utf8")).toContain("\uFEFF{\r\n  // keep");
  expect(await f.get("Scratch")).toEqual({ "editor.tabSize": 3, ...sources() });
  await s.handle(enroll("Empty", "root"), ui);
  expect(await f.get("Empty")).toEqual(root);
  expect(s.view().profiles.map((p) => p.role)).toEqual(["shared", "target", "root"]);
  expect(s.view().unmanaged.map((p) => p.id)).toEqual(["More"]);
  await expect(readFile(join(f.env.storage, "bindings.json"))).rejects.toMatchObject({
    code: "ENOENT",
  });
});

test("enrollment rejects invalid messages, shared settings, duplicates, dirty files and concurrent changes", async () => {
  const f = await fixture({ Default: {}, A: {}, B: {}, C: {}, D: {}, Bad: "{" }, { C: "B" });
  const entries = f.entries.map((e) => ({ ...e, useDefaultFlags: { settings: e.name === "D" } }));
  await f.register(entries);
  let dirty = false;
  const s = await Session.start({ ...f.env, dirty: () => dirty });
  const open = vi.fn(async () => {});
  await s.handle({ action: "json", id: "D" }, { ...ui, open });
  expect(open).toHaveBeenCalledWith(f.path("Default"), true);
  for (const msg of [
    enroll(builtIn),
    enroll("A", "wrong"),
    enroll("B"),
    enroll("D"),
    enroll("Bad"),
    { action: "save", id: "A", config: { root: true } },
  ])
    await expect(s.handle(msg, ui)).rejects.toThrow();
  dirty = true;
  await expect(s.handle(enroll("A"), ui)).rejects.toThrow(/pending/);
  dirty = false;
  for (const changes of [
    { name: "Renamed" },
    { useDefaultFlags: { settings: true } },
    { useDefaultFlags: { extensions: true } },
  ]) {
    await f.register(entries.map((e) => (e.name === "A" ? { ...e, ...changes } : e)));
    await expect(s.handle(enroll("A"), ui)).rejects.toThrow(/changed/);
  }
  await f.register(entries);
  await f.put("A", { font: 19 });
  await expect(s.handle(enroll("A"), ui)).rejects.toThrow(/changed/);
  expect(await f.get("A")).toEqual({ font: 19 });
  expect(await f.get("Default")).toEqual({});
  expect(await readFile(f.path("Bad"), "utf8")).toBe("{");
});

test("initialize selected resources from a read-only preview and recheck before enrolling", async () => {
  const f = await fixture({
    Default: { "profileCombination.global.settings": { ignore: ["local"] } },
    A: { local: 1, font: 14 },
    B: { x: 1 },
  });
  await f.installed("A", ["org.pack", "org.dep"]);
  await f.installed("B", ["org.old"]);
  await writeFile(
    join(f.extensions, "org.pack-1", "package.json"),
    JSON.stringify({
      publisher: "org",
      name: "pack",
      version: "1",
      extensionDependencies: ["org.dep"],
    }),
  );
  const run = vi.fn(),
    probe = vi.fn();
  const s = await Session.start({ ...f.env, run, probe });
  await s.handle(
    { action: "initialize", id: "A", include: { settings: true, extensions: true } },
    ui,
  );
  const expected = {
    ...sources(),
    "profileCombination.settings": { override: { font: 14 } },
    "profileCombination.extensions": { install: ["org.pack"] },
  };
  expect(s.view().initial?.definition).toEqual(expected);
  expect(await f.get("A")).toEqual({ local: 1, font: 14 });
  await s.handle({ ...enroll("A"), initialize: true }, ui);
  expect(await f.get("A")).toEqual({ ...expected, local: 1, font: 14 });
  await s.handle(
    { action: "initialize", id: "B", include: { settings: false, extensions: true } },
    ui,
  );
  await f.installed("B", ["org.new"]);
  await expect(s.handle({ ...enroll("B"), initialize: true }, ui)).rejects.toThrow(/changed/);
  expect(await f.get("B")).toEqual({ x: 1 });
  await s.handle(
    { action: "initialize", id: "B", include: { settings: true, extensions: false } },
    ui,
  );
  await s.handle({ ...enroll("B"), initialize: true }, ui);
  expect(await f.get("B")).toEqual({
    x: 1,
    ...sources(),
    "profileCombination.settings": { override: { x: 1 } },
  });
  expect(run).not.toHaveBeenCalled();
  expect(probe).not.toHaveBeenCalled();
});
test("the editor can opt in and release empty declarations without implicitly enabling both", async () => {
  const f = await fixture({ W: { ...sources(), x: true } });
  const s = await Session.start(f.env);
  const save = (settings: boolean) =>
    s.handle(
      {
        action: "save",
        id: "W",
        config: s.view().profiles.find((p) => p.id === "W")!.config,
        empty: { settings, extensions: false },
      },
      ui,
    );
  await save(true);
  expect(await f.get("W")).toEqual({
    ...sources(),
    x: true,
    "profileCombination.settings": { override: {} },
  });
  expect(s.view().plans[0]?.summary.clearsSettings).toBe(true);
  await save(false);
  expect(s.view().plans[0]?.summary.scope).toEqual({ settings: false, extensions: false });
  expect((await f.get("W")).x).toBe(true);
});
test("only explicit Apply preview probes the Marketplace and cancellation or changed versions do not install", async () => {
  const f = await fixture({ W: { "profileCombination.extensions": { install: ["org.tool"] } } });
  let version = "1";
  const run = vi.fn();
  const probe = vi.fn(() => async (id: string) => ({
    id,
    version,
    origin: "gallery" as const,
    protected: false,
    pack: [],
    requires: [],
    verified: true,
  }));
  const s = await Session.start({ ...f.env, run, probe });
  await s.handle({ action: "refresh" }, ui);
  await s.handle({ action: "mode", mode: "import" }, ui);
  expect(probe).not.toHaveBeenCalled();
  await s.handle({ action: "mode", mode: "apply" }, ui);
  expect(probe).toHaveBeenCalledTimes(1);
  expect(s.view().plans[0]?.summary.extensions[0]).toMatchObject({
    action: "install",
    version: "1",
  });
  expect(s.view().canApply).toBe(true);
  await expect(s.handle({ action: "force", enabled: true }, ui)).rejects.toThrow();
  const activity = vi.fn();
  await s.handle({ action: "apply" }, { ...ui, activity, confirm: async () => false });
  expect(activity).not.toHaveBeenCalled();
  version = "2";
  await expect(s.handle({ action: "apply" }, { ...ui, activity })).rejects.toThrow(/changed/);
  expect(activity).toHaveBeenCalledWith(expect.stringContaining("Rechecking"));
  expect(s.view().invalidated).toBe(true);
  expect(run).not.toHaveBeenCalled();
});
