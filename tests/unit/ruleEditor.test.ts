import { readFile, writeFile } from "node:fs/promises";
import { test, expect, vi } from "vite-plus/test";
import { builtIn } from "../../src/profiles.js";
import { type FieldText, type FieldSource } from "../../src/jsonFields.js";
import { Session } from "../../src/session.js";
import { bindingPath } from "../../src/snapshot.js";
import { fixture, sources, root, execute } from "./fixtures.js";

const settings = "profileCombination.settings";
const extensions = "profileCombination.extensions";
const globalSettings = "profileCombination.global.settings";
const globalExtensions = "profileCombination.global.extensions";
const ui = { confirm: async () => false, open: async () => {} };
function profile(s: Session, id: string) {
  return s.view().profiles.find((p) => p.id === id)!;
}
function draft(source: FieldSource, values: FieldText) {
  return { version: source.version, values: { ...source.values, ...values } };
}
function globalSave(s: Session, values: FieldText, id = builtIn) {
  return s.handle(
    { action: "saveGlobalRules", id, config: draft(profile(s, builtIn).globalFields!, values) },
    ui,
  );
}
function localSave(s: Session, id: string, values: FieldText, keep = false) {
  return s.handle(
    {
      action: "save",
      part: "settings",
      id,
      config: { ...draft(profile(s, id).settingsFields, values), keep },
    },
    ui,
  );
}

test("global edits refresh independent profiles without writing their files, bindings or installations", async () => {
  const old =
    '\uFEFF{\r\n  "profileCombination.state":{ /* opaque */ "v":0, },\r\n  "profileCombination.settings":{"ignore":["personal"]},\r\n  "font": 2 // keep\r\n}\r\n';
  const work = {
    ...sources(),
    [settings]: { override: {} },
    [extensions]: { install: [] },
    font: 42,
  };
  const f = await fixture({ Default: old, Work: work, Base: root });
  await f.installed("Work", ["dev.local"]);
  const run = vi.fn();
  const s = await Session.start({ ...f.env, run });
  const before = profile(s, "Work");
  expect(before.effects.settings.current).toBe(true);
  expect(before.effects.extensions.current).toBe(true);
  expect(before.globalFields).toBeUndefined();
  const values = {
    settingsIgnore: '[\n  // local font\n  "font",\n  ["my.map","a.b"],\n]',
    extensionsIgnore: '["Dev.Local",]',
    mergeRules: '{"my.map":{"strategy":"shallow","children":{"a.b":"deep"}},}',
  };
  await globalSave(s, values);
  expect(s.view().globalIgnore).toEqual({
    settings: ["font", ["my.map", "a.b"]],
    extensions: ["dev.local"],
  });
  expect(s.view().mergeRules["my.map"]).toEqual({
    strategy: "shallow",
    children: { "a.b": "deep" },
  });
  expect(profile(s, builtIn).globalFields!.values).toEqual(values);
  expect(profile(s, builtIn).config.settings.ignore).toEqual(["personal"]);
  expect(profile(s, "Work").effects.settings.current).toBe(false);
  expect(profile(s, "Work").effects.extensions.current).toBe(false);
  expect(await f.get("Work")).toEqual(work);
  expect(await f.get("Base")).toEqual(root);
  await expect(readFile(bindingPath(f.env))).rejects.toMatchObject({ code: "ENOENT" });
  expect(run).not.toHaveBeenCalled();
  const revised = values.settingsIgnore.replace("local font", "renamed");
  await globalSave(s, { settingsIgnore: revised });
  expect(profile(await Session.start(f.env), builtIn).globalFields!.values.settingsIgnore).toBe(
    revised,
  );
  await globalSave(s, { settingsIgnore: "", extensionsIgnore: " [] ", mergeRules: " " });
  const saved = await readFile(f.path("Default"), "utf8");
  expect(saved).toContain('  "profileCombination.state":{ /* opaque */ "v":0, },\r\n');
  expect(saved).toContain("// keep");
  expect(saved).not.toContain("renamed");
  expect(await f.get("Default")).toMatchObject({
    [globalSettings]: {},
    [globalExtensions]: {},
    font: 2,
  });
  expect(profile(s, "Work").effects.settings.current).toBe(true);
  expect(profile(s, "Work").effects.extensions.current).toBe(true);
});

test("all new conflicts are reported by profile and field, including branches outside Default", async () => {
  const f = await fixture({
    Default: {},
    Work: { [extensions]: { install: ["dev.first"], remove: ["dev.second"] } },
    Root: { ...root, [settings]: { ignore: [["files.exclude", "**/tmp"]] } },
    Other: { [settings]: { override: { font: 14 }, remove: ["word"] } },
    RulesOnly: { [settings]: { ignore: [["files.exclude", "etc"]] } },
  });
  const s = await Session.start(f.env);
  await expect(
    globalSave(s, {
      settingsIgnore: '["font","word"]',
      extensionsIgnore: '["dev.FIRST","dev.second"]',
      mergeRules: '{"files.exclude":"replace"}',
    }),
  ).rejects.toThrow(
    /Work .*extensions\.remove.*dev.second[\s\S]*Work .*extensions\.install.*dev.first[\s\S]*Root .*settings\.ignore[\s\S]*Other .*settings\.remove[\s\S]*Other .*settings\.override[\s\S]*RulesOnly .*settings\.ignore/,
  );
  expect(await f.get("Default")).toEqual({});
  expect(s.view().globalIgnore.extensions).toEqual([]);
});

test("global repair tolerates existing unrelated errors and overlapping ignores", async () => {
  const f = await fixture({
    Default: { [globalSettings]: { ignore: ["font"] } },
    Work: { [settings]: { override: { font: 14 }, ignore: ["another"] } },
    Broken: { [extensions]: { install: ["x.y"], remove: ["x.y"] } },
    BadSyntax: '{"profileCombination.root":',
  });
  const s = await Session.start(f.env);
  expect(profile(s, "Work").ruleIssues).not.toHaveLength(0);
  await globalSave(s, { settingsIgnore: '["another"]' });
  expect(profile(s, "Work").ruleIssues).toEqual([]);
  expect(profile(s, "Broken").ruleIssues).not.toHaveLength(0);
  expect(await f.get("Default")).toEqual({ [globalSettings]: { ignore: ["another"] } });
});

test("scope and semantic validation are enforced by the host even without UI validation", async () => {
  const f = await fixture({ Default: {}, Base: root, Work: sources() });
  const s = await Session.start(f.env);
  for (const id of ["Base", "Work"])
    await expect(globalSave(s, {}, id)).rejects.toThrow(/Only Default/);
  for (const values of [
    { settingsIgnore: '["profileCombination.root"]' },
    { extensionsIgnore: '["noPublisher"]' },
    { settingsIgnore: '[["font","notIndependent"]]' },
    { settingsIgnore: "{}" },
    { mergeRules: '{"x":{"strategy":"deep","children":{"y":"other"}}}' },
    { mergeRules: '{"x":"replace","x":"deep"}' },
    { mergeRules: '{},"injected":0' },
    { override: '{"x":1}' },
  ])
    await expect(globalSave(s, values)).rejects.toThrow();
  for (const id of ["Base", builtIn]) {
    const file = id === builtIn ? "Default" : id;
    await expect(localSave(s, id, { override: '{"x":1}' })).rejects.toThrow();
    await localSave(s, id, { ignore: '[/* local */"word",]' });
    expect(await f.get(file)).toMatchObject({ [settings]: { ignore: ["word"] } });
    await localSave(s, id, { ignore: " " });
    expect((await f.get(file))[settings]).toEqual({});
  }
  expect(s.view().globalIgnore.settings).toEqual([]);
  await expect(localSave(s, "Work", { remove: "[1]" })).rejects.toThrow();
  expect(await f.get("Work")).toEqual(sources());
});

test("global saves recheck the file and keep a refreshed snapshot from accepting a stale draft", async () => {
  const f = await fixture({ Default: {}, Work: sources() });
  const s = await Session.start(f.env);
  const config = draft(profile(s, builtIn).globalFields!, { settingsIgnore: '["ours"]' });
  await f.put("Default", { [globalSettings]: { ignore: ["theirs"] } });
  const save = () => s.handle({ action: "saveGlobalRules", id: builtIn, config }, ui);
  await expect(save()).rejects.toThrow(/changed/);
  await s.afterValidation(() => true);
  await expect(save()).rejects.toThrow(/changed/);
  await f.put("Work", { [extensions]: { install: ["dev.local"] } });
  await expect(globalSave(s, { extensionsIgnore: '["dev.local"]' })).rejects.toThrow(/Work/);
  expect((await f.get("Default"))[globalSettings]).toEqual({ ignore: ["theirs"] });
  const dirty = await Session.start({ ...f.env, dirty: (p) => p === f.path("Default") });
  await expect(globalSave(dirty, {})).rejects.toThrow();
  await writeFile(f.path("Default"), '{"profileCombination.global.settings":true}');
  const broken = await Session.start(f.env);
  await expect(globalSave(broken, {})).rejects.toThrow();
  expect((await f.get("Default"))[globalSettings]).toBe(true);
});

test("clearing a pre-existing empty field removes only that field", async () => {
  const f = await fixture({
    Default: {
      [globalSettings]: { ignore: [], mergeRules: {} },
      [globalExtensions]: { ignore: [] },
    },
    Work: { ...sources(), [settings]: { ignore: [] } },
  });
  const s = await Session.start(f.env);
  await globalSave(s, { settingsIgnore: "", mergeRules: "  " });
  expect(await f.get("Default")).toEqual({
    [globalSettings]: {},
    [globalExtensions]: { ignore: [] },
  });
  await localSave(s, "Work", { ignore: "" });
  expect((await f.get("Work"))[settings]).toEqual({});
});

test("empty editors do not create a file or enroll a resource", async () => {
  const f = await fixture({ Work: { ...sources(), font: 10 } });
  const s = await Session.start(f.env);
  await globalSave(s, { mergeRules: "  " });
  await expect(readFile(f.path("Default"))).rejects.toMatchObject({ code: "ENOENT" });
  await localSave(s, "Work", { ignore: '["font"]' });
  expect((await f.get("Work"))[settings]).toEqual({ ignore: ["font"] });
  expect(profile(s, "Work").scope.settings).toBe(false);
  await localSave(s, "Work", { ignore: "[]", override: " ", remove: "" }, true);
  expect((await f.get("Work"))[settings]).toEqual({ override: {} });
  expect(profile(s, "Work").scope.settings).toBe(true);
  await localSave(s, "Work", {}, false);
  expect((await f.get("Work"))[settings]).toEqual({});
  await execute(f.env);
  expect((await f.get("Work")).font).toBe(10);
  await localSave(s, "Work", {}, true);
  await execute(f.env);
  expect((await f.get("Work")).font).toBeUndefined();
});

test("local JSONC saves update only settings and retain a previous empty negative declaration", async () => {
  const f = await fixture({
    Work: { ...sources(), [settings]: { remove: [] }, [extensions]: { ignore: ["pub.item"] } },
  });
  const s = await Session.start(f.env);
  await localSave(s, "Work", { ignore: '["font"]' }, true);
  expect((await f.get("Work"))[settings]).toEqual({ ignore: ["font"], remove: [] });
  const values = {
    override: '{\n  "abc": { /* keep */ "items": [], },\n}',
    ignore: '[["[python]","fmt"]]',
    remove: '["theme",]',
  };
  await localSave(s, "Work", values, true);
  expect(profile(s, "Work").settingsFields.values).toEqual(values);
  await localSave(s, "Work", { override: values.override.replace("keep", "revised") }, true);
  expect(await readFile(f.path("Work"), "utf8")).toContain("/* revised */");
  await localSave(s, "Work", { remove: "", ignore: "" }, true);
  expect((await f.get("Work"))[settings]).toEqual({ override: { abc: { items: [] } } });
  expect((await f.get("Work"))[extensions]).toEqual({ ignore: ["pub.item"] });
});
