import { expect, test } from "vite-plus/test";
import { parseSettings, patch } from "../../src/config.js";
import { settings, settingsEdits, unit } from "../../src/units.js";
import { fixture, sources, root, execute } from "./fixtures.js";
const split = (data: Record<string, unknown>) => settings(data, {}, new Set(["mcp", "shared"]));
test("literal keys, language groups, raw settings and replacement units round trip", () => {
  const data = {
    "files.exclude": { "**/*.js": true },
    "[javascript]": { "editor.rulers": [80] },
    "[typescript][javascript]": { "editor.rulers": [100] },
    shared: 2,
    mcp: {},
    "profileCombination.id": "base",
    "unknown.foo": { x: false },
    "editor.rulers": [80],
    "workbench.colorCustomizations": { "[Dark]": { "editor.background": "#111" } },
  };
  const a = split(data);
  expect(a.size).toBe(6);
  expect(a.get(unit(["files.exclude", "**/*.js"]))).toBe(true);
  expect(a.get(unit(["workbench.colorCustomizations", "[Dark]", "editor.background"]))).toBe(
    "#111",
  );
  expect(a.get(unit("unknown.foo"))).toEqual({ x: false });
  expect(a.get(unit(["[javascript]", "editor.rulers"]))).toEqual([80]);
  const b = new Map(a);
  b.delete(unit(["[javascript]", "editor.rulers"]));
  b.set(unit(["files.exclude", "**/out"]), true);
  b.set(unit("editor.rulers"), null);
  const parsed = parseSettings(patch(JSON.stringify(data), settingsEdits(data, a, b)));
  expect(parsed).toEqual({
    ...data,
    "[javascript]": undefined,
    "editor.rulers": null,
    "files.exclude": { "**/*.js": true, "**/out": true },
  });
});
test("nested strategy exceptions and terminal commands never mix executable and arguments", () => {
  const terminal = "terminal.integrated.profiles.linux";
  const data = {
    example: {
      "ui.palette": { "fg.dark": { x: 1 } },
      runner: { args: ["one"] },
      ui: { palette: { a: 2 } },
    },
    [terminal]: { Tools: { path: "bash", args: ["--norc"] } },
  };
  const a = settings(
    data,
    { example: { strategy: "deep", children: { runner: "replace", "ui.palette": "shallow" } } },
    new Set(),
  );
  expect(a.get(unit(["example", "ui.palette", "fg.dark"]))).toEqual({ x: 1 });
  expect(a.get(unit(["example", "runner"]))).toEqual({ args: ["one"] });
  expect(a.get(unit(["example", "ui", "palette", "a"]))).toBe(2);
  const key = unit([terminal, "Tools"]);
  const incoming = split({ [terminal]: { Tools: { path: "zsh" } } });
  expect(incoming.get(key)).toEqual({ path: "zsh" });
  expect(a.get(key)).toEqual({ path: "bash", args: ["--norc"] });
});
test("diamonds preserve local priority and a later explicit value can reverse a removal", async () => {
  const opts = "profileCombination.settings";
  const f = await fixture({
    Root: { ...root, font: 14, word: "on", extra: 1 },
    Web: { ...sources("Root"), [opts]: { override: { font: 16 }, remove: ["word"] } },
    Back: sources("Root"),
    Work: sources("Web", "Back"),
  });
  await execute(f.env);
  expect(await f.get("Work")).toMatchObject({ font: 16, extra: 1 });
  expect((await f.get("Work")).word).toBeUndefined();
  await f.put("Back", { ...(await f.get("Back")), [opts]: { override: { word: "off" } } });
  await execute(f.env);
  expect((await f.get("Work")).word).toBe("off");
});
test("a child removal applies to a literal key inside an otherwise atomic setting", async () => {
  const f = await fixture({
    Base: { ...root, "x.opt": { "x.y": 1, other: 2 } },
    Work: { ...sources("Base"), "profileCombination.settings": { remove: [["x.opt", "x.y"]] } },
  });
  await execute(f.env);
  expect((await f.get("Work"))["x.opt"]).toEqual({ other: 2 });
});
