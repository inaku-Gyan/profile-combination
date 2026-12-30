import { readFile } from "node:fs/promises";
import { expect, test } from "vite-plus/test";
import { parseSettings } from "../../src/config.js";
import { builtIn } from "../../src/profiles.js";
import { Session } from "../../src/session.js";
import { referenceDocument } from "../../src/settingsReference.js";
import { settings, unit } from "../../src/units.js";
import { fixture } from "./fixtures.js";

const global = "profileCombination.global.settings";
const local = "profileCombination.settings";
const shared = "workbench.settings.applyToAllProfiles";
const ui = { confirm: async () => false, open: async () => {} };

test("the reference separates fixed, application and explicitly shared names without exposing values", async () => {
  const f = await fixture({
    Default: {
      [local]: { ignore: ["local.only"] },
      [global]: { ignore: ["shared", ["files.exclude", "**/build"]] },
      [shared]: ["z", "shared", "shared", "app", "mcp", "a"],
      "window.newWindowProfile": "private-profile",
      mcp: { servers: { privateServer: {} } },
      "[typescript]": { shared: "private-value" },
      "editor.fontSize": 19,
      "terminal.integrated.env.linux": { token: "private-value" },
    },
  });
  const s = await Session.start({
    ...f.env,
    application: [
      "window.newWindowProfile",
      "app",
      "app",
      global,
      shared,
      "profileCombination.global.extensions",
    ],
  });
  expect(s.view().referenceCounts).toMatchObject({
    settingsIgnore: { user: 2, builtin: 8 },
    ignore: { user: 1, builtin: 5 },
    mergeRules: { user: 0, builtin: 10 },
  });
  const { text, sections } = referenceDocument(s.reference!);
  expect(text).not.toMatch(/private-|privateServer|editor.fontSize|integrated.env/);
  expect(parseSettings(text)).toMatchObject({
    globalExclusions: {
      savedIgnore: ["shared", ["files.exclude", "**/build"]],
      alwaysExcluded: ["profileCombination.*", shared, "mcp"],
      applicationSettings: ["app", "window.newWindowProfile"],
      sharedByVSCode: ["a", "shared", "z"],
    },
    defaultExclusions: {
      savedIgnore: ["local.only"],
      applicationSettings: ["window.newWindowProfile"],
      sharedByVSCode: ["shared"],
    },
  });
  for (const [i, key] of Object.values(sections).entries())
    expect(text.split("\n")[key]).toContain(Object.keys(parseSettings(text))[i]);
});

test("count protected declarations even when Default has no matching value, without counting other Ignore rules", async () => {
  const key = "window.newWindowProfile";
  const paths = [
    key,
    [key],
    "mcp",
    ["[python]", "files.exclude", "**/dist"],
    "files.exclude.**/dist",
    "ordinary",
  ];
  const f = await fixture({
    Default: {
      [shared]: ["files.exclude", key],
      [local]: { ignore: paths },
      [global]: { ignore: ["ordinary", shared, key], mergeRules: { "files.exclude": "shallow" } },
    },
  });
  const s = await Session.start({ ...f.env, application: [key, shared] });
  expect(s.view().referenceCounts).toEqual({
    settingsIgnore: { user: 3, builtin: 5, overlaps: 2 },
    ignore: { user: 6, builtin: 3, overlaps: 4 },
    mergeRules: { user: 1, builtin: 10 },
  });
  const { text, sections } = referenceDocument(s.reference!);
  const doc = parseSettings(text);
  expect(doc.defaultExclusions).toMatchObject({
    savedIgnore: paths,
    applicationSettings: [],
    sharedByVSCode: [],
  });
  const localText = text.split("\n").slice(sections.ignore).join("\n");
  expect(localText.match(/Already protected/g)).toHaveLength(4);
  expect(localText).toMatch(/"window.newWindowProfile".*Already protected.*application/i);
  expect(localText).toMatch(/"mcp".*Already protected.*MCP/);
  expect(localText).toMatch(/"\*\*\/dist".*Already protected.*shared/i);
  expect(localText).not.toMatch(/"ordinary".*Already protected/);
});

test("refresh picks up late application registrations for the reference and comparison together", async () => {
  const key = "window.newWindowProfile";
  const f = await fixture({
    Default: { [key]: "Work" },
    Work: {
      "profileCombination.sources": [{ builtin: "default", settings: true, extensions: false }],
    },
  });
  const session = await Session.start({
    ...f.env,
    application: [],
    readApplication: async () => [key],
  });
  const changes = () =>
    session.view().profiles.find((p) => p.name === "Work")!.effects.settings.current;
  expect(changes()).toBe(true);
  expect(session.reference!.local.application).toEqual([]);
  await session.handle({ action: "refresh" }, ui);
  expect(changes()).toBe(false);
  expect(session.reference!.local.application).toEqual([key]);
  expect(session.reference!.global.application).toEqual([key]);
});

test("the ten displayed strategies match the merge units and show saved exceptions", async () => {
  const rules = {
    "files.associations": "replace",
    "terminal.integrated.profiles.linux": { strategy: "shallow", children: { Tools: "deep" } },
    "custom.list": "deep",
  };
  const f = await fixture({ Default: { [global]: { mergeRules: rules } } });
  const s = await Session.start(f.env);
  const { text } = referenceDocument(s.reference!);
  expect(s.view().referenceCounts?.mergeRules).toEqual({ user: 3, builtin: 10 });
  expect(text).toContain('"files.associations": "shallow", // Saved rule uses replace');
  expect(text).toContain("// Saved rule uses shallow with child rules");
  const shallow = [
    "files.exclude",
    "files.associations",
    "files.watcherExclude",
    "search.exclude",
    "editor.codeActionsOnSave",
    "notebook.codeActionsOnSave",
    "terminal.integrated.profiles.linux",
    "terminal.integrated.profiles.osx",
    "terminal.integrated.profiles.windows",
  ];
  const deep = "workbench.colorCustomizations";
  expect(parseSettings(text).mergeRules).toEqual({
    saved: rules,
    fallback: "replace",
    builtIn: { ...Object.fromEntries(shallow.map((k) => [k, "shallow"])), [deep]: "deep" },
  });
  const sample = { x: { y: true } };
  for (const key of shallow)
    expect(settings({ [key]: sample }, {}, new Set()).has(unit([key, "x"]))).toBe(true);
  expect(settings({ [deep]: sample }, {}, new Set()).has(unit([deep, "x", "y"]))).toBe(true);
  expect(settings({ constructor: sample }, {}, new Set()).has(unit("constructor"))).toBe(true);
});

test("a dirty Default editor never substitutes draft rules for the saved rules", async () => {
  const f = await fixture({
    Default: { [shared]: ["saved.name"], [global]: { ignore: ["saved.ignore"] } },
  });
  for (const draft of [
    "{",
    JSON.stringify({
      [shared]: ["draft.name"],
      [global]: { mergeRules: { "draft.item": "deep" } },
    }),
  ]) {
    const s = await Session.start({ ...f.env, buffer: () => draft });
    expect(s.view().globalIgnore.settings).toEqual(["saved.ignore"]);
    expect(s.view().mergeRules).toEqual({});
    const { text } = referenceDocument(s.reference!);
    expect(text).toContain("saved.name");
    expect(text).not.toContain("draft.");
  }
});

test("only successful saves and refreshed files change the reference, without writing built-ins", async () => {
  const f = await fixture({ Default: {} });
  const s = await Session.start(f.env);
  const base = () => s.view().profiles.find((p) => p.builtin)!;
  const save = (mergeRules: string) => {
    const source = base().globalFields!;
    return s.handle(
      {
        action: "saveGlobalRules",
        id: builtIn,
        config: { ...source, values: { ...source.values, mergeRules } },
      },
      ui,
    );
  };
  const changes: string[] = [];
  s.onReferenceChange = (ref) => changes.push(ref ? referenceDocument(ref).text : "unavailable");
  expect(s.view().referenceCounts?.ignore).toEqual({ user: 0, builtin: 3, overlaps: 0 });
  await expect(save("{")).rejects.toThrow();
  expect(changes).toHaveLength(0);
  const value = '{/* secret comment */ "files.exclude": "replace"}';
  await save(value);
  expect(changes[0]).toContain("// Saved rule uses replace");
  expect(changes[0]).not.toContain("secret comment");
  expect(await f.get("Default")).toEqual({
    [global]: { mergeRules: { "files.exclude": "replace" } },
  });
  await save("{}");
  expect(changes[1]).not.toContain("// Saved rule uses replace");
  expect(await f.get("Default")).toEqual({ [global]: {} });
  await f.put("Default", { [local]: { ignore: ["local.key"] } });
  await s.handle({ action: "refresh" }, ui);
  expect(changes[2]).toContain("local.key");
  await f.put("Default", "{");
  await s.handle({ action: "refresh" }, ui);
  expect(changes[3]).toBe("unavailable");
  expect(s.view().referenceCounts).toBeUndefined();
  expect(await readFile(f.path("Default"), "utf8")).toBe("{");
});
