import { expect, test } from "vite-plus/test";
import { bindingKey } from "../../src/graph.js";
import { inheritance } from "../../src/inheritance.js";
import { builtIn, discover } from "../../src/profiles.js";
import { Session } from "../../src/session.js";
import { levels, treeEdges } from "../../src/ui/layers.js";
import { treeHint } from "../../src/ui/tree.js";
import { fixture, root, source, sources } from "./fixtures.js";

const refs = "profileCombination.sources";

test("the tree merges common ancestors, keeps source order and lists standalone roles separately", async () => {
  const f = await fixture({
    R: { ...root, "profileCombination.id": "base" },
    Left: { [refs]: [{ id: "base", settings: true, extensions: true }] },
    Right: { [refs]: [source("R", false, true)] },
    End: { [refs]: [source("Left"), source("Right", false, true)] },
    Empty: sources(),
    Solo: root,
    Rules: { "profileCombination.id": "other" },
    Outside: {},
  });
  const session = await Session.start(f.env);
  const tree = session.view().tree;
  expect(tree.issues).toEqual([]);
  expect(tree.standalone).toEqual(["Empty", "Solo"]);
  expect(levels(tree.edges).map((r) => r.nodes)).toEqual([["R"], ["Left", "Right"], ["End"]]);
  expect(levels(treeEdges(tree.edges, "settings")).map((r) => r.nodes)).toEqual([
    ["R"],
    ["Left"],
    ["End"],
  ]);
  const ext = levels(treeEdges(tree.edges, "extensions"));
  expect(ext.map((r) => r.nodes)).toEqual([["R"], ["Left", "Right"], ["End"]]);
  expect(ext[2]?.incoming[0]?.edge.order).toBe(2);
  expect(session.view().tree).toEqual(tree);
});

test("missing, ambiguous, unbound and circular branches leave verified links visible", async () => {
  const f = await fixture(
    {
      Base: root,
      New: root,
      Rules: { "profileCombination.id": "id" },
      Twin1: root,
      Twin2: root,
      A: sources("B"),
      B: { [refs]: [source("A", false, true)] },
      Self: sources("Self"),
      Leaf: sources("Unconfigured", "Rules", "Duplicate", "New", "Base", "Base"),
      Unconfigured: {},
    },
    { Twin1: "Duplicate", Twin2: "Duplicate" },
  );
  const tree = inheritance(await discover(f.user), { [bindingKey("Leaf", source("New"))]: "Old" });
  expect(tree.edges).toEqual([
    { source: "Base", target: "Leaf", order: 5, settings: true, extensions: false },
  ]);
  const issues = tree.issues.join("\n");
  for (const message of [
    "Circular inheritance",
    "Self",
    "Unconfigured",
    "Duplicate",
    "Rebind",
    "Declare Rules",
    "Duplicate source",
  ])
    expect(issues).toContain(message);
  expect(tree.standalone).toEqual(["New"]);
});

test("a long link reserves intermediate slots and shared extension targets have no incoming extension links", async () => {
  const f = await fixture({
    Middle: { [refs]: [{ builtin: "default", settings: true, extensions: true }] },
    Last: { [refs]: [source("Middle"), { builtin: "default", settings: true, extensions: false }] },
    Shared: { [refs]: [source("Middle", false, true)] },
  });
  await f.register(
    f.entries.map((e) => ({ ...e, useDefaultFlags: { extensions: e.name === "Shared" } })),
  );
  const tree = (await Session.start(f.env)).view().tree;
  const rows = levels(tree.edges);
  expect(tree.standalone).toEqual([]);
  expect(rows[0]?.nodes).toEqual([builtIn]);
  expect(rows[1]?.nodes).toHaveLength(2);
  const through = rows[1]?.nodes.find((s) => typeof s !== "string");
  expect(through).toMatchObject({ source: builtIn, target: "Last", order: 2, extensions: false });
  expect(rows[2]?.incoming.map((s) => s.from)).toContain(through);
  expect(levels(treeEdges(tree.edges, "extensions")).map((r) => r.nodes)).toEqual([
    [builtIn],
    ["Middle"],
  ]);
});

test("empty and entirely unconfigured inventories have no graph", async () => {
  const f = await fixture({ A: {} });
  const s = await Session.start(f.env);
  expect(s.view().tree).toEqual({ edges: [], issues: [], standalone: [] });
  expect(treeHint(s.view())).toContain("Use as a target");
  expect(levels([])).toEqual([]);
});

test("the tree offers a next step for the profiles available on this desktop", async () => {
  const f = await fixture({ Base: root, Shared: {} });
  const entries = f.entries.map((e) => ({
    ...e,
    useDefaultFlags: { settings: e.name === "Shared" },
  }));
  await f.register(entries);
  const hint = async () => treeHint((await Session.start(f.env)).view());
  expect(await hint()).toContain("Create a profile");

  await f.register([...entries, { name: "Work", location: "Work" }]);
  await f.put("Work", sources());
  expect(await hint()).toContain("Metadata");
  await f.put("Work", sources("Missing"));
  expect(await hint()).toContain("review its configuration");
  await f.put("Work", sources("Base"));
  expect(await hint()).toContain("Arrows");
});

test("paths through a profile include every upstream and downstream branch but exclude bypasses", async () => {
  const f = await fixture({
    Root: root,
    Other: root,
    Parent: sources("Root"),
    Sibling: sources("Parent"),
    Work: sources("Parent", "Other"),
    Left: sources("Work", "Parent"),
    Right: sources("Work"),
    End: sources("Root", "Left", "Right", "Sibling", "Work"),
    Solo: sources(),
  });
  const { edges } = (await Session.start(f.env)).view().tree;
  const through = (id: string) => treeEdges(edges, "all", id);
  expect(through("Work").map((e) => [e.source, e.target, e.order])).toEqual([
    ["Root", "Parent", 1],
    ["Parent", "Work", 1],
    ["Other", "Work", 2],
    ["Work", "Left", 1],
    ["Work", "Right", 1],
    ["Left", "End", 2],
    ["Right", "End", 3],
    ["Work", "End", 5],
  ]);
  expect(through("Other")).toEqual(through("Work").slice(2));
  expect(through("End")).toEqual(edges);
  expect(through("Solo")).toEqual([]);
});

test("resource filters break paths before tracing them through a profile", async () => {
  const f = await fixture({
    Root: root,
    Before: sources("Root"),
    Work: { [refs]: [source("Root"), source("Before", false, true)] },
    After: sources("Work"),
    Leaf: { [refs]: [source("After", false, true)] },
  });
  const { edges } = (await Session.start(f.env)).view().tree;
  expect(treeEdges(edges, "settings", "Work")).toEqual([edges[1], edges[3]]);
  expect(treeEdges(edges, "extensions", "Work")).toEqual([edges[2]]);
  expect(treeEdges(edges, "extensions", "Root")).toEqual([]);
  expect(treeEdges(edges, "all", "Work")).toEqual(edges);
});
