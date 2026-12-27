import { expect, test } from "vite-plus/test";
import { config, parseSettings, patch } from "../../src/config.js";
import { trace, type Units } from "../../src/graph.js";
import {
  combine,
  compare,
  definition,
  type Choice,
  type Contribution,
  type Decision,
} from "../../src/merge.js";
import { discover } from "../../src/profiles.js";
import { settings, settingsEdits, unit } from "../../src/units.js";
import { fixture, sources, source } from "./fixtures.js";
const split = (data: Record<string, unknown>) => settings(data, {}, new Set(["mcp", "shared"]));
const input = (values: Units): Contribution => ({ values, by: new Map(), fresh: new Set() });
const pick = (item: Decision, choice: Choice) =>
  new Map([[item.key, { choice, signature: item.signature }]]);
const base = config({ sources: [source("Base")] });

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
  const row = compare(base, a, input(incoming), undefined).rows.find((r) => r.key === key)!;
  const result = compare(base, a, input(incoming), undefined, pick(row, "inherit"));
  expect(result.final.get(key)).toEqual({ path: "zsh" });
});
test("first use folds 198, keeps 3, and asks for two choices. Equal settings and existing installs stay local", () => {
  const incoming = split(Object.fromEntries(Array.from({ length: 200 }, (_, i) => ["key" + i, i])));
  const a = split({ key0: -1, key1: -1, a: 2, b: 3, c: 4 });
  const first = compare(base, a, input(incoming), undefined);
  expect(first.rows.filter((r) => r.group === "review" && !r.choice)).toHaveLength(2);
  expect(first.rows.filter((r) => r.group === "new" && r.choice === "inherit")).toHaveLength(198);
  expect(first.rows.filter((r) => r.group === "unchanged" && r.choice === "override")).toHaveLength(
    3,
  );
  const same = split({ key0: 0 });
  same.set("a.b", "local");
  incoming.set("a.b", "gallery");
  expect(
    compare(base, same, input(incoming), undefined).rows.filter(
      (r) => r.group === "same" && r.choice === "override",
    ),
  ).toHaveLength(2);
});
test("daily changes have no defaults. Overrides, exclusions and returning to inheritance are explicit", () => {
  const original = input(split({ font: 14 }));
  const initial = compare(base, new Map(), original, undefined);
  const updated = input(split({ font: 16 }));
  const row = compare(base, initial.final, updated, initial.baseline).rows[0]!;
  expect(row.choice).toBeUndefined();
  const keep = compare(base, initial.final, updated, initial.baseline, pick(row, "override"));
  expect(keep.baseline.definition.own.get(unit("font"))).toBe(14);
  const deleted = compare(base, initial.final, updated, initial.baseline, pick(row, "delete"));
  expect(deleted.final.size).toBe(0);
  const masked = { ...base, exclude: deleted.baseline.definition.exclude };
  const stable = compare(masked, deleted.final, updated, deleted.baseline);
  expect(stable.rows[0]?.group).toBe("unchanged");
  const resume = compare(
    masked,
    deleted.final,
    updated,
    deleted.baseline,
    pick(stable.rows[0]!, "inherit"),
  );
  expect(resume.final.get(unit("font"))).toBe(16);
  expect(resume.baseline.definition.exclude.settings).toEqual([]);
  expect(resume.baseline.definition.own.size).toBe(0);
  const manual = compare(base, new Map(), updated, resume.baseline);
  expect(manual.rows[0]).toMatchObject({
    localChange: true,
    sourceChange: false,
    choice: undefined,
  });
});
test("a new source can batch only new keys. Day-to-day additions require a decision", async () => {
  const f = await fixture({ Base: { x: 1 }, New: { z: 2 }, Work: sources("Base", "New") });
  const c = await discover(f.user),
    p = c.profiles.get("Work")!;
  const prior = compare(base, new Map(), input(split({})), undefined);
  const contribution = combine(
    trace(c, p),
    new Map([...c.profiles].map(([id, n]) => [id, definition(n.config, split(n.data))])),
    prior.baseline,
  );
  const result = compare(p.config, new Map(), contribution, prior.baseline);
  expect(result.rows.map((r) => r.choice)).toEqual([undefined, "inherit"]);
});
test("diamond exclusions mask earlier contributions until an explicit local entry reintroduces them", async () => {
  const f = await fixture({ Base: {}, Web: {}, Back: {}, Work: {} });
  const c = await discover(f.user);
  for (const id of ["Web", "Back", "Work"])
    c.profiles.get(id)!.config.sources = (id === "Work" ? ["Web", "Back"] : ["Base"]).map((n) =>
      source(n, true, true),
    );
  const defs = new Map([...c.profiles].map(([id, p]) => [id, definition(p.config, new Map())]));
  const graph = trace(c, c.profiles.get("Work")!);
  const common = defs.get("Base")!;
  common.own.set(unit("font"), 14).set("x.plugin", "gallery");
  defs.get("Web")!.own.set(unit("font"), 16);
  defs.get("Web")!.exclude = { settings: [], extensions: ["x.plugin"] };
  expect(combine(graph, defs).values).toEqual(split({ font: 16 }));
  defs.get("Back")!.own.set("x.plugin", "gallery");
  expect(combine(graph, defs).values.has("x.plugin")).toBe(true);
});
test("type changes are one decision", () => {
  const a = split({ "files.exclude": { x: true, y: false } });
  const b = split({ "files.exclude": null });
  const preview = compare(base, a, input(b), undefined);
  expect(preview.rows).toHaveLength(1);
  expect(preview.rows[0]?.local).toEqual({ x: true, y: false });
  expect(preview.rows[0]?.upstream).toBeNull();
});

test("restoring a single child of an excluded setting keeps its siblings excluded", () => {
  const incoming = input(split({ "files.exclude": { a: true, "b.c": true } }));
  const conf = config({ ...base, exclude: { settings: ["files.exclude"] } });
  const first = compare(conf, new Map(), incoming, undefined);
  const restored = compare(
    conf,
    new Map(),
    incoming,
    first.baseline,
    pick(first.rows[0]!, "inherit"),
  );
  expect(restored.final).toEqual(split({ "files.exclude": { a: true } }));
  expect(restored.baseline.definition.exclude.settings).toEqual([["files.exclude", "b.c"]]);
  const repeat = compare(
    { ...conf, exclude: restored.baseline.definition.exclude },
    restored.final,
    incoming,
    restored.baseline,
  );
  expect(repeat.rows.every((r) => r.group === "unchanged")).toBe(true);
});

test("exclusions can remove individual paths inside an atomic source value", () => {
  const incoming = input(split({ options: { "a.b": { hidden: 1, visible: 2 } } }));
  const conf = config({ ...base, exclude: { settings: [["options", "a.b", "hidden"]] } });
  const first = compare(conf, new Map(), incoming, undefined);
  expect(first.final.get(unit("options"))).toEqual({ "a.b": { visible: 2 } });
  expect(incoming.values.get(unit("options"))).toEqual({ "a.b": { hidden: 1, visible: 2 } });
});
