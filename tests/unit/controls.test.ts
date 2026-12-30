import { expect, test } from "vite-plus/test";
import { apply, saveConfig } from "../../src/apply.js";
import { config, globalConfig, patch, parseSettings } from "../../src/config.js";
import { preview } from "../../src/plan.js";
import { snapshot } from "../../src/snapshot.js";
const stateKey = "profileCombination.state";
import { validate } from "../../src/validation.js";
import { fixture, source, sources, root } from "./fixtures.js";

test("resource options round trip independently and store the new definition", async () => {
  const f = await fixture({
    Base: { ...root, "files.exclude": { "**/*.js": true } },
    Work: sources(),
  });
  const options = {
    sources: [source("Base")],
    settings: {
      ignore: ["editor.minimap.enabled", ["[python]", "editor.wordWrap"]],
      remove: ["editor.fontSize"],
    },
    extensions: { ignore: ["pub.LOCAL"], remove: ["pub.other"] },
  };
  await saveConfig(await snapshot(f.env), "Work", options);
  const data = await f.get("Work");
  expect(data).toEqual({
    ...sources("Base"),
    "profileCombination.settings": options.settings,
    "profileCombination.extensions": { ignore: ["pub.local"], remove: ["pub.other"] },
  });
  const current = await snapshot(f.env);
  const result = await apply(current, preview(current));
  expect(result.every((r) => r.ok)).toBe(true);
  const saved = await f.get("Work");
  expect(saved["files.exclude"]).toEqual({ "**/*.js": true });
  expect(saved[stateKey]).toBeUndefined();
});

test("obsolete keys and malformed options are errors, even on an independent branch", async () => {
  const f = await fixture({
    Old: {
      "profileCombination.exclude": { settings: ["font"] },
      "profileCombination.mergeRules": {},
    },
    Work: sources(),
  });
  expect((await validate(f.env)).findings.filter((x) => x.category === "error")).toHaveLength(2);
  expect(preview(await snapshot(f.env)).errors.has("Old")).toBe(true);
});

test("only global settings accept merge rules and application objects cannot remove", () => {
  expect(() => config({ settings: { mergeRules: {} } })).toThrow();
  expect(() =>
    globalConfig({ "profileCombination.global.extensions": { mergeRules: {} } }),
  ).toThrow();
  expect(() => globalConfig({ "profileCombination.global.settings": { remove: [] } })).toThrow();
  expect(() => config({ extensions: { ignore: [["pub.name"]] } })).toThrow();
});

test("global, shared and local ignore lists combine once per physical resource", async () => {
  const f = await fixture({
    Default: {
      "profileCombination.global.settings": { ignore: ["all"] },
      "profileCombination.global.extensions": { ignore: ["pub.all"] },
      "profileCombination.settings": { ignore: ["default"] },
      "profileCombination.extensions": { ignore: ["pub.default"] },
    },
    A: {},
    B: {
      "profileCombination.settings": { ignore: ["all", "local"] },
      "profileCombination.extensions": { ignore: ["PUB.ALL", "pub.local"] },
    },
    C: { ...sources("A"), "profileCombination.global.extensions": { ignore: ["pub.wrong"] } },
  });
  await f.register(
    f.entries.map((p) => ({
      ...p,
      useDefaultFlags: { settings: p.name === "A", extensions: p.name === "B" },
    })),
  );
  const env = {
    ...f.env,
    application: ["profileCombination.global.settings", "profileCombination.global.extensions"],
  };
  const snap = await snapshot(env);
  expect(snap.items.has("A")).toBe(false);
  expect(snap.items.has("B")).toBe(false);
  expect(snap.items.get("C")?.ignore).toEqual(new Set(['["all"]', "pub.all"]));
  expect((await validate(env)).findings).toContainEqual(
    expect.objectContaining({ profile: "C", category: "warning" }),
  );
});

test("ignore honors literal language groups, nested child strategies and array boundaries", async () => {
  const f = await fixture({
    Default: {
      "profileCombination.global.settings": {
        mergeRules: { options: { strategy: "deep", children: { "a.b": "replace" } } },
      },
    },
    Base: root,
    Work: {
      ...sources("Base"),
      options: { arr: [{}] },
      "profileCombination.settings": {
        ignore: [
          ["[python][typescript]", "options", "ok", "deep.key"],
          ["files.exclude", "**/dist"],
          ["options", "a.b", "x"],
          ["options", "arr", "0"],
          ["terminal.integrated.profiles.linux", "Tools", "args"],
          ["[python]", "unknown", "child"],
        ],
      },
    },
  });
  const report = await validate(f.env);
  expect(report.findings).toHaveLength(4);
  for (const issue of report.findings) {
    expect(issue.category).toBe("error");
    expect(issue.message).toContain("mergeRules");
    expect(issue.location?.file).toBe(f.path("Work"));
  }
  const current = await snapshot(f.env);
  expect(preview(current).errors.has("Work")).toBe(true);
  await saveConfig(current, "Work", {
    sources: [source("Base")],
    settings: { ignore: [["options", "arr"]] },
  });
  expect((await validate(f.env)).findings).toEqual([]);
});

test("ancestor and descendant overlaps report the original remove entry and can be repaired", async () => {
  const f = await fixture({
    Default: { "profileCombination.global.settings": { ignore: [["files.exclude", "x.y"]] } },
    Base: root,
    Work: {
      ...sources("Base"),
      "profileCombination.settings": {
        ignore: ["editor.x"],
        remove: ["files.exclude", ["editor.x", "part"]],
      },
      "profileCombination.extensions": { ignore: ["Pub.Tool"], remove: ["PUB.TOOL"] },
    },
    Study: sources("Base"),
  });
  const findings = (await validate(f.env)).findings;
  expect(findings).toHaveLength(3);
  const data = JSON.stringify(await f.get("Work"));
  expect(
    findings.map((i) =>
      data.slice(i.location!.character, i.location!.character + i.location!.length),
    ),
  ).toEqual(['"files.exclude"', '["editor.x","part"]', '"PUB.TOOL"']);
  const snap = await snapshot(f.env);
  await expect(apply(snap, preview(snap))).rejects.toThrow();
  expect((await f.get("Study"))[stateKey]).toBeUndefined();
  await expect(saveConfig(snap, "Work", snap.items.get("Work")!.p.config)).rejects.toThrow(
    /overlaps/,
  );
  await saveConfig(snap, "Work", { sources: [source("Base")] });
  expect((await validate(f.env)).findings).toEqual([]);
});

test("a global path made indivisible by a rule change blocks even an independent chain", async () => {
  const f = await fixture({
    Default: {
      "profileCombination.global.settings": {
        ignore: [["files.exclude", "x.y"]],
        mergeRules: { "files.exclude": "replace" },
      },
    },
    Base: root,
    Work: sources("Base"),
  });
  const snap = await snapshot(f.env);
  expect((await validate(f.env)).findings).toContainEqual(
    expect.objectContaining({ category: "error", profile: "Default" }),
  );
  expect(preview(snap).errors.size).toBe(1);
  await expect(apply(snap, preview(snap))).rejects.toThrow();
});

test("a shared settings source cannot bypass an invalid path in Default", async () => {
  const f = await fixture({
    Default: { "profileCombination.settings": { ignore: [["whole", "child"]] } },
    Shared: {},
    Work: sources("Shared"),
  });
  await f.register(
    f.entries.map((p) => ({ ...p, useDefaultFlags: { settings: p.name === "Shared" } })),
  );
  const snap = await snapshot(f.env);
  expect((await validate(f.env)).findings).toMatchObject([
    { category: "error", profile: "Work", message: expect.stringContaining("Missing source") },
    { category: "error", profile: "Default" },
  ]);
  expect(preview(snap).errors.size).toBeGreaterThan(0);
  await expect(apply(snap, preview(snap))).rejects.toThrow();
});

test("neighboring JSONC edits preserve the exact legacy field including comments and whitespace", () => {
  const field = '"profileCombination.state"   : /* opaque */ { "old":1, "values":[1,  2] }';
  for (const text of ['\uFEFF{"old":true,' + field + "}", "{" + field + ', "old":true}']) {
    const updated = patch(text, [
      { path: ["old"], value: undefined },
      { path: ["next"], value: 2 },
    ]);
    expect(updated).toContain(field);
    expect(parseSettings(updated)).toEqual({ [stateKey]: { old: 1, values: [1, 2] }, next: 2 });
  }
});
