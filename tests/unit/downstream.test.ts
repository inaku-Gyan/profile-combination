import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { Session } from "../../src/session.js";
import { builtIn } from "../../src/profiles.js";
import { bindingPath } from "../../src/snapshot.js";
import { validate } from "../../src/validation.js";
import { fixture, root, source, sources } from "./fixtures.js";

const ui = {
  open: vi.fn(async () => {}),
  confirm: vi.fn(async () => false),
  reviewSettings: async () => true,
};
const settings = "profileCombination.settings",
  extensions = "profileCombination.extensions",
  legacy = "profileCombination.state";
const inherit = (...names: string[]) => ({
  "profileCombination.sources": names.map((n) => source(n, true, true)),
});
const start = (id: string, resource = "settings") => ({ action: "preview", id, resource });
const confirm = (s: Session) => s.handle({ action: "apply", planId: s.view().planId }, ui);
function profile(s: Session, id: string) {
  return s.view().profiles.find((p) => p.id === id)!;
}

test("the default apply follows only selected edges, folds diamonds once and resolves complete source lists", async () => {
  const f = await fixture({
    Base: { ...root, size: 16, flag: true },
    Other: { ...root, size: 10, color: "red" },
    Middle: inherit("Base"),
    Left: { ...sources("Middle"), [settings]: { override: { size: 19 } } },
    Right: sources("Middle", "Other"),
    Leaf: sources("Left", "Right"),
    Sibling: sources("Base"),
    Tools: { "profileCombination.sources": [source("Middle", false, true)] },
    Below: sources("Tools"),
    Bad: sources("Unrelated"),
  });
  await f.installed("Middle", ["example.extra"]);
  const run = vi.fn(),
    probe = vi.fn();
  const s = await Session.start({ ...f.env, run, probe });
  await s.handle({ action: "applySettings", id: "Middle" }, ui);
  expect(s.view().plans.map((p) => p.id)).toEqual(["Middle", "Left", "Right", "Leaf"]);
  expect(s.view().plans.every((p) => p.summary.extensions.length === 0)).toBe(true);
  expect((await f.get("Middle")).size).toBeUndefined();
  const old = s.view().planId;
  await s.handle({ action: "refresh" }, ui);
  await expect(s.handle({ action: "apply", planId: old }, ui)).rejects.toThrow();
  await s.handle(start("Middle"), ui);
  await confirm(s);
  expect(s.view().results.every((r) => r.ok)).toBe(true);
  expect((await f.get("Middle")).size).toBe(16);
  expect((await f.get("Left")).size).toBe(19);
  expect(await f.get("Leaf")).toMatchObject({ size: 10, flag: true, color: "red" });
  for (const id of ["Sibling", "Tools", "Below", "Bad"])
    expect((await f.get(id)).size).toBeUndefined();
  expect(profile(s, "Middle").effects.settings).toMatchObject({
    branch: false,
    current: false,
    downstream: true,
  });
  expect(profile(s, "Base").effects.settings.branch).toBe(true);
  expect(profile(s, "Middle").effects.extensions.branch).toBe(true);
  expect(run).not.toHaveBeenCalled();
  expect(probe).not.toHaveBeenCalled();
});

test("import and current-only apply become no-ops independently of downstream apply", async () => {
  const f = await fixture({
    Root: { ...root, font: 14 },
    Mid: { ...sources("Root"), font: 14 },
    Leaf: { ...sources("Mid"), font: 14 },
  });
  const s = await Session.start(f.env);
  const changes = () => profile(s, "Mid").effects.settings;
  expect(changes()).toMatchObject({ current: false, branch: false });
  await f.put("Mid", { ...sources("Root"), font: 16 });
  await s.handle({ action: "validateSettings", id: "Mid" }, ui);
  expect(changes()).toMatchObject({ current: true, branch: true });
  const reviewSettings = vi.fn(async () => true);
  await s.handle({ action: "importSettings", id: "Mid" }, { ...ui, reviewSettings });
  expect(changes()).toMatchObject({ current: false, branch: true });
  expect((await f.get("Mid"))[settings]).toEqual({ override: { font: 16 } });
  expect((await f.get("Leaf")).font).toBe(14);
  await s.handle({ action: "importSettings", id: "Mid" }, { ...ui, reviewSettings });
  await s.handle(
    { action: "applySettings", id: "Mid", onlyCurrent: true },
    { ...ui, reviewSettings },
  );
  expect(reviewSettings).toHaveBeenCalledOnce();
  await s.handle(start("Mid"), ui);
  expect(s.view().ready).toBe(1);
  await confirm(s);
  expect((await f.get("Leaf")).font).toBe(16);
  expect(changes()).toMatchObject({ current: false, branch: false });
  await f.put("Mid", { ...sources("Root"), font: 12 });
  await s.handle({ action: "refresh" }, ui);
  await s.handle({ action: "applySettings", id: "Mid", onlyCurrent: true }, ui);
  expect((await f.get("Mid")).font).toBe(14);
  expect((await f.get("Leaf")).font).toBe(16);
  expect(profile(s, "Leaf").effects.settings.downstream).toBe(false);
});

test.each(["added", "removed", "shared", "changed", "unbound"] as const)(
  "a %s descendant invalidates the entire preview before its first write",
  async (change) => {
    const f = await fixture({
      Base: { ...root, x: true },
      Mid: sources("Base"),
      Leaf: sources("Mid"),
      Other: sources(),
    });
    const s = await Session.start(f.env);
    await s.handle(start("Base"), ui);
    if (change === "added") await f.put("Other", sources("Leaf"));
    if (change === "removed") await f.put("Leaf", sources());
    if (change === "changed") await f.put("Leaf", { ...sources("Mid"), x: false });
    if (change === "shared")
      await f.register(
        f.entries.map((e) => ({ ...e, useDefaultFlags: { extensions: e.name === "Leaf" } })),
      );
    if (change === "unbound") await f.put("Leaf", sources("Mid", "Missing"));
    await expect(confirm(s)).rejects.toThrow();
    expect(await f.get("Mid")).toEqual(sources("Base"));
    await expect(readFile(bindingPath(f.env))).rejects.toMatchObject({ code: "ENOENT" });
  },
);

test.each([builtIn, "Base"])(
  "source %s edits only ignore rules and applies only to its descendants",
  async (id) => {
    const name = id === builtIn ? "Default" : id;
    const data = {
      ...(id === builtIn
        ? {
            "profileCombination.global.settings": { ignore: ["global"] },
            [extensions]: { install: ["example.ignored"] },
          }
        : root),
      x: true,
      private: 1,
      [legacy]: "keep",
    };
    const ref =
      id === builtIn
        ? { builtin: "default", settings: true, extensions: true }
        : source(name, true, true);
    const f = await fixture({
      [name]: data,
      Child: { "profileCombination.sources": [ref] },
      Other: sources(),
    });
    await f.installed(name, ["example.keep", "example.skip"]);
    await f.installed("Child", ["example.keep", "example.local"]);
    const run = vi.fn(async () => f.installed("Child", ["example.keep"]));
    const s = await Session.start({ ...f.env, run });
    expect(profile(s, id).effects.settings.current).toBe(false);
    for (const [part, ignore] of [
      ["settings", "private"],
      ["extensions", "example.skip"],
    ] as const) {
      await s.handle({ action: "save", id, part, config: { [part]: { ignore: [ignore] } } }, ui);
      await expect(
        s.handle(
          { action: "save", id, part, config: { [part]: { remove: ["example.keep"] } } },
          ui,
        ),
      ).rejects.toThrow();
    }
    expect(run).not.toHaveBeenCalled();
    const before = await f.get(name);
    expect(before).toMatchObject({
      ...data,
      [settings]: { ignore: ["private"] },
      [extensions]: {
        ...(id === builtIn ? { install: ["example.ignored"] } : {}),
        ignore: ["example.skip"],
      },
    });
    await s.handle(start(id), ui);
    expect(s.view().plans.map((p) => p.id)).toEqual(["Child"]);
    await confirm(s);
    expect((await f.get("Child")).x).toBe(true);
    expect((await f.get("Child")).private).toBeUndefined();
    await s.handle(start(id, "extensions"), ui);
    expect(s.view().plans[0]?.summary.settings).toEqual([]);
    await confirm(s);
    expect(run).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "Child" }), {
      id: "example.local",
    });
    expect(await f.get(name)).toEqual(before);
    expect(profile(s, id).effects.extensions.branch).toBe(false);
    await expect(s.handle({ action: "importSettings", id }, ui)).rejects.toThrow();
  },
);

test.each([{ settings: true }, { extensions: true }, { settings: true, extensions: true }])(
  "shared profile %o cannot be managed, used or edited",
  async (flags) => {
    const f = await fixture({
      Default: { safe: true },
      Shared: { ...root, secret: 1234 },
      Child: sources("Shared"),
    });
    const before = await f.get("Shared");
    await f.register(
      f.entries.map((e) => (e.name === "Shared" ? { ...e, useDefaultFlags: flags } : e)),
    );
    const s = await Session.start(f.env);
    expect(s.view().unmanaged.map((p) => p.id)).toEqual(["Shared"]);
    expect(JSON.stringify(s.view())).not.toContain("secret");
    expect(profile(s, "Child").blocked).toMatch(/Missing/);
    expect((await validate(f.env)).checked).toBe(2);
    for (const action of [
      "enroll",
      "unmanage",
      "save",
      "applySettings",
      "applyExtensions",
      "importSettings",
      "json",
    ])
      await expect(
        s.handle({ action, id: "Shared", confirmed: true, role: "root", config: root }, ui),
      ).rejects.toThrow();
    expect(await f.get("Shared")).toEqual(before);
    expect(await f.get("Default")).toEqual({ safe: true });
    await f.register(f.entries);
    await s.handle({ action: "refresh" }, ui);
    expect(profile(s, "Shared").role).toBe("root");
  },
);

test("a stale record never authorizes management or changes the import, even on an unrelated edit", async () => {
  const data = {
    ...sources("Base"),
    [legacy]: { invalid: true },
    [settings]: { remove: ["files.exclude"], override: { pin: 1, obsolete: true } },
    pin: 1,
    extra: 42,
  };
  const f = await fixture({
    Base: { ...root, "files.exclude": { a: true, b: false }, pin: 1, missing: 2 },
    Work: data,
    Old: { [legacy]: 42 },
  });
  const s = await Session.start(f.env);
  expect(s.view().unmanaged.map((p) => p.id)).toEqual(["Old"]);
  expect((await validate(f.env)).findings).toEqual([]);
  await s.handle({ action: "importSettings", id: "Work" }, ui);
  const saved = await f.get("Work");
  expect(saved[settings]).toEqual({
    remove: ["files.exclude", "missing"],
    override: { pin: 1, extra: 42 },
  });
  expect(saved[legacy]).toEqual(data[legacy]);
  expect(profile(s, "Work").effects.settings.current).toBe(false);
  await s.handle({ action: "unmanage", id: "Work", confirmed: true }, ui);
  expect((await f.get("Work"))[legacy]).toEqual(data[legacy]);
  expect((await f.get("Old"))[legacy]).toBe(42);
});

test("an unreadable root inventory cannot authorize uninstalling a child's tools", async () => {
  const f = await fixture({ Base: root, Child: inherit("Base") });
  await f.installed("Child", ["example.tool"]);
  await writeFile(join(f.profile("Base"), "extensions.json"), "unreadable");
  const run = vi.fn();
  const s = await Session.start({ ...f.env, run });
  await s.handle(start("Base", "extensions"), ui);
  expect(s.view().canApply).toBe(false);
  expect(s.view().plans[0]?.summary.skips.length).toBeGreaterThan(0);
  await expect(confirm(s)).rejects.toThrow();
  expect(run).not.toHaveBeenCalled();
});

test("global validation refreshes availability without displacing an active review", async () => {
  const f = await fixture({ Base: { ...root, font: 16 }, Child: { ...sources("Base"), font: 16 } });
  const s = await Session.start(f.env);
  expect(profile(s, "Child").effects.importSettings).toBe(false);
  await f.put("Child", { ...sources("Base"), font: 14 });
  expect(await s.afterValidation(() => false)).toBeUndefined();
  expect(profile(s, "Child").effects.importSettings).toBe(false);
  const refreshed = await s.afterValidation(() => true);
  expect(refreshed?.view.profiles.find((p) => p.id === "Child")?.effects.importSettings).toBe(true);
  await s.handle(start("Base"), ui);
  const plan = s.view().planId;
  expect(plan).toBeTruthy();
  expect(await s.afterValidation(() => true)).toBeUndefined();
  expect(s.view().planId).toBe(plan);
  expect(s.view().canApply).toBe(true);
});

test("a protected child can block Apply while Import safely adopts other local values", async () => {
  const f = await fixture({
    Base: { ...root, "files.exclude": null },
    Work: {
      ...sources("Base"),
      [settings]: { ignore: [["files.exclude", "private"]] },
      "files.exclude": { private: true, other: false },
    },
  });
  const s = await Session.start(f.env);
  expect(profile(s, "Work").effects.settings.current).toBe(false);
  expect(profile(s, "Work").effects.importSettings).toBe(true);
  await s.handle({ action: "importSettings", id: "Work" }, ui);
  const saved = await f.get("Work");
  expect(saved["files.exclude"]).toEqual({ private: true, other: false });
  expect(saved[settings]).toMatchObject({ override: { "files.exclude": { other: false } } });
  expect(profile(s, "Work").effects.importSettings).toBe(false);
});
