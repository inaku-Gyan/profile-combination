import { expect, test } from "vite-plus/test";
import { conflicts, differences, digests, layers, trace, type Units } from "../../src/graph.js";
import { discover } from "../../src/profiles.js";
import { fixture, source, sources } from "./fixtures.js";

test("ordered multi-level branches visit each common ancestor once per resource", async () => {
  const f = await fixture({
    Base: {},
    Web: sources("Base"),
    Back: sources("Base"),
    Work: { "profileCombination.sources": [source("Web"), source("Back", true, true)] },
  });
  const c = await discover(f.user);
  const g = trace(c, c.profiles.get("Work")!);
  expect(layers(g, "settings").map((p) => p.id)).toEqual(["Base", "Web", "Back"]);
  expect(layers(g, "extensions").map((p) => p.id)).toEqual(["Back"]);
  expect(
    conflicts(
      g,
      new Map([
        ["Web", ["a"]],
        ["Back", ["a"]],
      ]),
    ),
  ).toEqual([]);
  expect(
    conflicts(
      g,
      new Map([
        ["Base", ['["font"]']],
        ["Work", ["x.plugin"]],
      ]),
    ),
  ).toEqual([{ path: ["Base", "Web", "Work"], upstream: ['["font"]'], downstream: ["x.plugin"] }]);
  expect(
    conflicts(
      g,
      new Map([
        ["Base", ["a"]],
        ["Back", ["b"]],
      ]),
    )[0]?.path,
  ).toEqual(["Base", "Back"]);
});
test("a cycle or a native ID replacement blocks only dependent graphs", async () => {
  const f = await fixture({
    X: sources("Y"),
    Y: sources("X"),
    Self: sources("Self"),
    A: {},
    B: sources("A"),
  });
  const c = await discover(f.user);
  expect(() => trace(c, c.profiles.get("X")!)).toThrow(/X → Y → X/);
  expect(() => trace(c, c.profiles.get("Self")!)).toThrow(/Circular/);
  const saved = trace(c, c.profiles.get("B")!).bindings;
  await f.put("new", {});
  await f.register([
    { name: "A", location: "new" },
    { name: "B", location: "B" },
  ]);
  const d = await discover(f.user);
  expect(() => trace(d, d.profiles.get("B")!, saved)).toThrow(/Rebind/);
});
test("direct changes are relative to the last applied target, independent of new upstream values", () => {
  const state = (size: number, other: unknown, ext: string): Units =>
    new Map<string, unknown>([
      ['["font"]', size],
      ['["custom"]', other],
      ["x.plugin", ext],
    ]);
  const old = digests(state(14, { a: 1, b: 2 }, "1.0"));
  const newer = digests(state(16, { b: 2, a: 1 }, "2.0"));
  const current = digests(state(14, { b: 2, a: 1 }, "disabled"));
  expect(differences(old, current)).toEqual([]);
  expect(differences(newer, current)).toEqual(['["font"]']);
});
