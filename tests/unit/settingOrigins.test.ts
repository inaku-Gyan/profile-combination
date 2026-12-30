import { test, expect } from "vite-plus/test";
import { checkedTree } from "../../src/config.js";
import { builtIn } from "../../src/profiles.js";
import { inspectSettings } from "../../src/settingOrigins.js";
import { differenceMarkers, settingAt } from "../../src/settingPositions.js";
import { fixture, root, source, sources } from "./fixtures.js";

const rules = "profileCombination.settings";
const global = "profileCombination.global.settings";
const exclude = "files.exclude";

test("traces a diamond once, including a pinned override, removal and extra current setting", async () => {
  const f = await fixture({
    Base: { ...root, size: 10, font: 14, disabled: true, password: "unshown" },
    Web: { ...sources("Base"), [rules]: { override: { size: 16 }, remove: ["disabled"] } },
    Back: sources("Base"),
    Work: {
      ...sources("Web", "Back"),
      size: 10,
      font: 14,
      extra: null,
      disabled: false,
      [rules]: { override: { font: 14 } },
    },
  });
  const inspect = await inspectSettings(f.env);
  const work = inspect("Work")!;
  expect(work.describe(["size"])).toEqual([
    "Inherited from Web",
    "Differs from the definition. Apply will update it.",
    "Work ← Web",
    "Also considered · Work ← Web ← Base",
    "Low to high priority · Base supplies → Web overrides",
  ]);
  expect(work.describe(["font"])).toEqual([
    "Local override",
    "Matches the definition.",
    "Also considered · Work ← Web ← Base",
    "Low to high priority · Base supplies → Work overrides",
  ]);
  expect(work.describe(["disabled"])).toMatchObject([
    "Removed by Web",
    "Absent from the definition. Apply will remove it.",
    "Work ← Web",
    "Also considered · Work ← Web ← Base",
    "Low to high priority · Base supplies → Web removes disabled",
  ]);
  expect(work.describe(["extra"])[0]).toContain("Extra local");
  expect(work.describe(["password"]).join(" ")).toContain("Work ← Web ← Base");
  expect(work.describe(["password"]).join(" ")).not.toContain("unshown");
  expect(work.differences.map((d) => d.action).sort()).toEqual([
    "add",
    "remove",
    "remove",
    "update",
  ]);
  expect(inspect("Base")!.describe(["font"])[0]).toContain("Local source");
});

test("an ancestor removal supersedes earlier leaves, later declarations can restore one child", async () => {
  const f = await fixture({
    Base: { ...root, [exclude]: { "a.b": true, c: true }, options: { x: 1, secret: false } },
    Mid: { ...sources("Base"), [rules]: { remove: [exclude, ["options", "secret"]] } },
    Other: { ...root, [exclude]: { c: true } },
    Work: {
      ...sources("Mid", "Other"),
      [exclude]: { "a.b": true, c: true, d: false },
      options: { x: 1, secret: false },
      [rules]: { override: { [exclude]: { d: false } } },
    },
  });
  const w = (await inspectSettings(f.env))("Work")!;
  expect(w.describe([exclude, "a.b"])[0]).toBe("Removed by Mid");
  expect(w.describe([exclude, "c"])[0]).toBe("Inherited from Other");
  expect(w.describe([exclude, "d"])[0]).toBe("Local override");
  expect(w.describe([exclude]).join(" ")).toMatch(
    /Inherited from Other.*Local override.*1 to remove.*1 of 3/,
  );
  expect(w.describe(["options", "x"]).join(" ")).toMatch(
    /Inherited from Base.*whole.*Mid removes options/,
  );
});

test("uses raw language groups and nested merge units, protects shared settings and leaves ignores alone", async () => {
  const langs = "[typescript][javascript]";
  const setting = "tool.colors";
  const f = await fixture({
    Default: {
      [global]: { ignore: ["hidden"], mergeRules: { [setting]: "deep" } },
      "workbench.settings.applyToAllProfiles": ["shared"],
    },
    Base: { ...root, [langs]: { [setting]: { "ui.fg": "secret" } }, foo: null },
    Mid: { ...sources("Base"), [rules]: { ignore: ["foo"] }, foo: 10 },
    Work: {
      ...sources("Mid"),
      [rules]: { ignore: ["keep"] },
      keep: 1,
      app: true,
      mcp: {},
      shared: true,
      hidden: 2,
      [langs]: { [setting]: { "ui.fg": "new" } },
      foo: null,
    },
    Inactive: { "profileCombination.sources": [source("Base", false, true)], size: 4 },
    Unmanaged: { foo: 2 },
  });
  const inspect = await inspectSettings({ ...f.env, application: ["app"] });
  const w = inspect("Work")!;
  expect(w.differences).toEqual([
    { key: JSON.stringify([langs, setting, "ui.fg"]), action: "update" },
  ]);
  expect(w.describe([langs, setting, "ui.fg"]).join(" ")).toMatch(
    /Inherited from Base.*Work ← Mid ← Base/,
  );
  expect(w.describe(["foo"]).join(" ")).toMatch(/Matches.*Mid ignores/);
  expect(w.describe(["keep"])[0]).toBe("Local ignore");
  expect(w.describe(["hidden"])[0]).toBe("Global ignore");
  for (const name of ["mcp", "app", "shared"]) expect(w.describe([name])[0]).toContain("Protected");
  expect(inspect(builtIn)!.describe(["hidden"])[0]).toBe("Global ignore");
  expect(inspect("Inactive")!.describe(["size"])[0]).toContain("management is off");
  expect(inspect("Unmanaged")).toBeUndefined();
});

test("uses related unsaved editor definitions, distinguishes missing overrides and fails closed on broken branches", async () => {
  const f = await fixture({
    Base: { ...root, list: [1] },
    Work: { ...sources("Base"), list: [1], [rules]: { override: { newKey: null } } },
    Broken: { ...sources("Missing"), option: 2 },
    Conflict: { ...sources("Base"), [rules]: { ignore: ["x"], remove: ["x"] } },
  });
  const inspect = await inspectSettings({
    ...f.env,
    buffer: (file) =>
      file === f.path("Base") ? JSON.stringify({ ...root, list: [2] }) : undefined,
  });
  expect(inspect("Work")!.draft).toBe(true);
  expect(inspect("Work")!.describe(["list"])[1]).toContain("Differs");
  expect(inspect("Work")!.describe(["newKey"])[1]).toContain("add");
  for (const id of ["Broken", "Conflict"]) {
    const bad = inspect(id)!;
    expect(bad.differences).toEqual([]);
    expect(bad.describe(["option"])[0]).toContain("Cannot trace");
  }
  expect((await f.get("Base")).list).toEqual([1]);
});

test("locates JSONC keys and values without interpreting rule lists, strings or comments as settings", () => {
  const text = `{ // comment
    "profileCombination.settings": { "override": { "[python]": {"x.y": [ {"nested": 3} ]} }, "remove": ["abc"] },
    "profileCombination.sources": [{"profile":"Work"}],
    "profileCombination.state": {"anything":2},
    "files.exclude": { /* gap */ "**/a.b": true, },
  }`;
  const tree = checkedTree(text);
  const at = (word: string) => settingAt(tree, text.indexOf(word));
  for (const word of ["comment", "gap", "abc", "Work", "anything", "override", "remove"])
    expect(at(word)).toBeUndefined();
  for (const word of ["x.y", "nested", "3"]) expect(at(word)?.path).toEqual(["[python]", "x.y"]);
  for (const word of ["a.b", ": true", "true"]) expect(at(word)?.path).toEqual([exclude, "**/a.b"]);
});

test("labels current keys and groups missing paths at their nearest object without leaking values", async () => {
  const text = `{ "profileCombination.sources":[{"profile":"Base","settings":true,"extensions":false}],
    "files.exclude": {"a.b":false}, "extra":null }`;
  const f = await fixture({
    Base: { ...root, first: 1, second: "secret", [exclude]: { "a.b": true, c: true } },
    Work: text,
  });
  const work = (await inspectSettings(f.env))("Work")!;
  const markers = differenceMarkers(checkedTree(text), work.differences);
  expect(markers.map((m) => text.slice(m.offset, m.offset + m.length))).toEqual([
    '"a.b"',
    '"extra"',
    "{",
    "{",
  ]);
  expect(markers.find((m) => m.offset === 0)?.message).toContain("first, second");
  expect(markers.find((m) => m.offset === text.indexOf('{"a.b"'))?.message).toContain(
    "files.exclude › c",
  );
  expect(JSON.stringify(markers)).not.toContain("secret");
});
