import { expect, test } from "vite-plus/test";
import { layers, trace } from "../../src/graph.js";
import { discover } from "../../src/profiles.js";
import { fixture, source, sources, root } from "./fixtures.js";

test("ordered multi-level branches visit each common ancestor once per resource", async () => {
  const f = await fixture({
    Base: root,
    Web: sources("Base"),
    Back: sources("Base"),
    Work: { "profileCombination.sources": [source("Web"), source("Back", true, true)] },
  });
  const c = await discover(f.user);
  const g = trace(c, c.profiles.get("Work")!);
  expect(layers(g, "settings").map((p) => p.id)).toEqual(["Base", "Web", "Back"]);
  expect(layers(g, "extensions").map((p) => p.id)).toEqual(["Back"]);
});
test("a cycle or a native ID replacement blocks only dependent graphs", async () => {
  const f = await fixture({
    X: sources("Y"),
    Y: sources("X"),
    Self: sources("Self"),
    A: root,
    B: sources("A"),
  });
  const c = await discover(f.user);
  expect(() => trace(c, c.profiles.get("X")!)).toThrow(/X → Y → X/);
  expect(() => trace(c, c.profiles.get("Self")!)).toThrow(/Circular/);
  const saved = trace(c, c.profiles.get("B")!).bindings;
  await f.put("new", root);
  await f.register([
    { name: "A", location: "new" },
    { name: "B", location: "B" },
  ]);
  const d = await discover(f.user);
  expect(() => trace(d, d.profiles.get("B")!, saved)).toThrow(/Rebind/);
});
