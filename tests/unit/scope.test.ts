import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { config, configured } from "../../src/config.js";
import { discover, role } from "../../src/profiles.js";
import { validate } from "../../src/validation.js";
import { fixture, root, sources, source } from "./fixtures.js";

test("probe top-level controls only, even if their values are invalid", () => {
  expect(configured('{"profileCombination.source": ')).toBe(true);
  expect(
    configured(
      '{/*"profileCombination.id"*/ "text":"profileCombination.sources","nested":{"profileCombination.root":false}}',
    ),
  ).toBe(false);
});
test("unmanaged profiles do not produce settings, extension or name diagnostics", async () => {
  const f = await fixture(
    { Base: root, Bad: "{", Other: { text: "profileCombination.root" } },
    { Bad: "Other" },
  );
  await writeFile(join(f.profile("Bad"), "extensions.json"), "invalid");
  const result = await validate(f.env, (path) => (path === f.path("Other") ? "{oops" : undefined));
  expect(result).toMatchObject({ checked: 2, findings: [] });
  expect(result.files.has(f.path("Bad"))).toBe(false);
  await f.put("Base", sources("Other"));
  const missing = await validate(f.env);
  expect(missing.findings).toContainEqual(
    expect.objectContaining({
      category: "error",
      profile: "Base",
      message: expect.stringMatching(/Declare a root/),
    }),
  );
});
test("root, explicit target, implicit target and rules-only configurations are distinct", async () => {
  const f = await fixture({
    A: root,
    B: sources(),
    C: { "profileCombination.settings": { override: { font: 14 } } },
    D: { "profileCombination.id": "d" },
    E: { "profileCombination.settings": { ignore: ["x"] } },
  });
  const catalog = await discover(f.user);
  expect([...catalog.profiles.values()].map(role)).toEqual([
    "shared",
    "root",
    "target",
    "target",
    "inactive",
    "inactive",
  ]);
  for (const v of [
    { sources: [source("A")] },
    { settings: { override: { x: 1 } } },
    { extensions: { install: ["x.y"] } },
    { settings: { remove: ["x"] } },
    { extensions: { remove: ["x.y"] } },
  ])
    expect(() => config({ root: true, ...v })).toThrow(/root/);
  expect(() => config({ root: "true" })).toThrow();
});
test("report positive declarations overlapping a removal, global ignore or protected setting", async () => {
  const f = await fixture({
    Default: { "profileCombination.global.settings": { ignore: [["files.exclude", "a"]] } },
    A: {
      "profileCombination.settings": {
        override: { "files.exclude": { a: true, b: true }, "profileCombination.state": 1 },
        remove: [["files.exclude", "b"]],
      },
      "profileCombination.extensions": { install: ["X.y"], ignore: ["x.y"] },
    },
  });
  const result = await validate(f.env);
  expect(result.findings.filter((x) => x.category === "error")).toHaveLength(4);
  expect(result.findings.every((f) => f.location)).toBe(true);
});
