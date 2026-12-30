import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { withoutControls } from "../../src/config.js";
import { bindingKey } from "../../src/graph.js";
import { builtIn } from "../../src/profiles.js";
import { Session } from "../../src/session.js";
import { bindingPath, readBindings } from "../../src/snapshot.js";
import { validate } from "../../src/validation.js";
import { fixture, root, source, sources } from "./fixtures.js";

const ui = { open: async () => {}, confirm: async () => true };
const stop = (id = "Work") => ({ action: "unmanage", id, confirmed: true });
const status = (s: Session, id = "Work") => s.view().profiles.find((p) => p.id === id)?.unmanage;

test.each([
  '\uFEFF{\r\n\t"font"  :  14,  // font\r\n}\r\n',
  '{\n  "font": 14 // keep this comment here\n}\n',
  '{"font":14,"other":{"profileCombination.id":true}}',
  '{ "font":14 /* comma , here */, }',
  "// start\n{\n  // empty\n}\n",
  "{}",
])("starting and stopping both roles restores the exact original JSONC in %j", async (text) => {
  const f = await fixture({ Work: text });
  const s = await Session.start(f.env);
  for (const role of ["target", "root"]) {
    await s.handle({ action: "enroll", id: "Work", role }, ui);
    await s.handle(stop(), ui);
    expect(await readFile(f.path("Work"), "utf8")).toBe(text);
  }
});

test("control removal preserves comment boundaries and the original trailing comma style", () => {
  const key = '"profileCombination.settings": {"ignore":[]},';
  const last = '"profileCombination.state": "old"';
  const ordinary = '  "font"  :  14 /* keep , */';
  for (const comma of [",", ""]) {
    const text = ["{", "  " + key, ordinary + ",", "  " + last + comma, "}"].join("\n");
    expect(withoutControls(text)).toBe(["{", ordinary + ",", "  " + last + comma, "}"].join("\n"));
  }
  expect(withoutControls('{"profileCombination.root":true,}')).toBe("{}");
});

test("a binding write failure restores the unchanged original settings", async () => {
  const data = { ...sources("Base"), font: 14 };
  const f = await fixture({ Base: root, Work: data });
  const path = bindingPath(f.env);
  const bindings = { [bindingKey("Work", source("Base"))]: "Base" };
  await mkdir(f.env.storage);
  await writeFile(path, JSON.stringify(bindings));
  const s = await Session.start({ ...f.env, dirty: (file) => file === path });
  await expect(s.handle(stop(), ui)).rejects.toThrow(/changed/i);
  expect(await f.get("Work")).toEqual(data);
  expect(await readBindings(f.env)).toEqual(bindings);
});

test("stop managing removes only the selected profile's controls and direct bindings", async () => {
  const original = [
    "\uFEFF{",
    "  // profileCombination.id stays in a comment",
    '  "profileCombination.id": "custom",',
    '  "editor.tabSize"  :  4, // keep my spacing',
    '  "profileCombination.sources": [{"profile":"Base","settings":true,"extensions":true}],',
    '  "profileCombination.settings": { /* retained note */ "override": {"editor.tabSize":4}},',
    '  "profileCombination.extensions": {"install":["org.tool"]},',
    '  "profileCombination.state": "broken",',
    '  "ProfileCombination.future": 1,',
    '  "profileCombination.global.settings": {},',
    '  "profileCombination.\\u0078": true /* keep , too */,',
    '  "other": {"profileCombination.settings":1},',
    '  "[rust]": {"profileCombination.state":3},',
    '  "profileCombination": "profileCombination.id",',
    '  "profileCombinationExtra.id": 2,',
    '  "profileCombination.typo": 0,',
    "}",
    "",
  ].join("\r\n");
  const f = await fixture({ Base: root, Work: original, Other: sources("Base") });
  await f.installed("Work", ["org.tool"]);
  await mkdir(f.env.storage);
  const retained = { [bindingKey("Other", source("Base"))]: "Base" };
  await writeFile(
    bindingPath(f.env),
    JSON.stringify({
      ...retained,
      [bindingKey("Work", source("Base"))]: "Base",
      [bindingKey("Work", source("Old"))]: "Old",
    }),
  );
  const files = [
    f.registry,
    f.path("Other"),
    f.path("Base"),
    join(f.profile("Work"), "extensions.json"),
  ];
  const contents = () => Promise.all(files.map((file) => readFile(file, "utf8")));
  const before = await contents();
  const run = vi.fn(),
    probe = vi.fn();
  const s = await Session.start({ ...f.env, run, probe });
  expect(status(s)).toEqual({ dependents: [], problem: "" });
  await expect(s.handle({ action: "unmanage", id: "Work" }, ui)).rejects.toThrow(/confirm/i);
  expect(await readFile(f.path("Work"), "utf8")).toBe(original);
  await s.handle(stop(), ui);
  expect(s.view().unmanaged.map((p) => p.id)).toEqual(["Work"]);
  expect(s.view().tree.edges.map((e) => e.target)).toEqual(["Other"]);
  expect(s.view().results).toMatchObject([{ ok: true, name: "Work" }]);
  expect(await readBindings(f.env)).toEqual(retained);
  expect(await f.get("Work")).toEqual({
    "editor.tabSize": 4,
    "profileCombination.state": "broken",
    other: { "profileCombination.settings": 1 },
    "[rust]": { "profileCombination.state": 3 },
    profileCombination: "profileCombination.id",
    "profileCombinationExtra.id": 2,
  });
  const after = await readFile(f.path("Work"), "utf8");
  expect(after).toMatch(/^\uFEFF\{\r\n/);
  expect(after.replaceAll("\r\n", "")).not.toContain("\n");
  for (const kept of [
    "// profileCombination.id stays",
    '"editor.tabSize"  :  4, // keep my spacing',
    "/* retained note */",
    "/* keep , too */",
  ])
    expect(after).toContain(kept);
  expect(await contents()).toEqual(before);
  expect((await validate(f.env)).checked).toBe(3);
  await expect(s.handle(stop(), ui)).rejects.toThrow();
  await s.handle({ action: "enroll", id: "Work", role: "target" }, ui);
  expect(status(s)).toEqual({ dependents: [], problem: "" });
  expect(await f.get("Work")).toMatchObject(sources());
  expect(await readBindings(f.env)).toEqual(retained);
  expect(run).not.toHaveBeenCalled();
  expect(probe).not.toHaveBeenCalled();
});

test.each([
  '{ "profileCombination.root": true, }',
  '{"profileCombination.sources":[]}',
  '{"profileCombination.id":"rules"}',
  '{"profileCombination.sources":"oops"}',
  '{"profileCombination.settings":{"invalid":false}}',
  '{"profileCombination.root":true, "profileCombination.id":"bad", "profileCombination.typo":[]}',
])("a safe profile can leave management even with invalid control fields in %s", async (text) => {
  const f = await fixture({ Work: text });
  const s = await Session.start(f.env);
  await s.handle(stop(), ui);
  expect(await f.get("Work")).toEqual({});
  expect(s.view().unmanaged[0]?.id).toBe("Work");
});

test("direct users include names, custom IDs, active bindings, cycles and hidden links", async () => {
  const f = await fixture({
    Work: { ...sources("One"), "profileCombination.id": "base" },
    One: sources("Work"),
    Two: { "profileCombination.sources": [{ id: "base", settings: false, extensions: true }] },
    Three: { ...sources("Work", "Work"), "profileCombination.unknown": true },
    Four: sources("FormerName"),
    Other: sources("Two"),
  });
  await f.register(
    f.entries.map((p) => ({ ...p, useDefaultFlags: { extensions: p.name === "Two" } })),
  );
  await mkdir(f.env.storage);
  await writeFile(
    bindingPath(f.env),
    JSON.stringify({ [bindingKey("Four", source("FormerName"))]: "Work" }),
  );
  const s = await Session.start(f.env);
  expect(status(s)?.dependents).toEqual(["One", "Three", "Four"]);
  await expect(s.handle(stop(), ui)).rejects.toThrow(/One.*Three.*Four/);
  expect(await f.get("Work")).toEqual({ ...sources("One"), "profileCombination.id": "base" });
});

test("reads only independent settings and refuses unsafe or ambiguous identities", async () => {
  const f = await fixture(
    {
      Default: { "profileCombination.global.settings": {} },
      Shared: root,
      Child: sources("Shared"),
      Work: root,
      Twin: root,
      A: { "profileCombination.id": "twice" },
      B: { "profileCombination.id": "twice" },
      Quick: root,
      Outside: {},
    },
    { Twin: "Work" },
  );
  await f.register(
    f.entries.map((p) => ({
      ...p,
      useDefaultFlags: { settings: p.name === "Shared", extensions: p.name === "Quick" },
    })),
  );
  const s = await Session.start(f.env);
  for (const id of [builtIn, "Shared", "Work", "Twin", "A", "B", "Outside", "missing"])
    await expect(s.handle(stop(id), ui)).rejects.toThrow();
  await expect(s.handle(stop("Quick"), ui)).rejects.toThrow();
  expect(await f.get("Quick")).toEqual(root);
  expect(await f.get("Shared")).toEqual(root);
  expect(await f.get("Default")).toEqual({ "profileCombination.global.settings": {} });
});

test.each([
  '{"profileCombination.root":',
  '{"profileCombination.id":"a","profileCombination.id":"b"}',
])("broken JSONC blocks the file and unresolved dependents", async (bad) => {
  const f = await fixture({ Work: root, Broken: bad, Unmanaged: "{" });
  const s = await Session.start(f.env);
  expect(status(s)?.problem).toContain("Broken");
  for (const id of ["Work", "Broken"]) await expect(s.handle(stop(id), ui)).rejects.toThrow();
  expect(await readFile(f.path("Broken"), "utf8")).toBe(bad);
  await f.put("Broken", {});
  await s.handle({ action: "refresh" }, ui);
  await s.handle(stop(), ui);
  expect(await f.get("Work")).toEqual({});
});

test("rechecks identity, sharing, saved and unsaved files, new users and bindings under the lock", async () => {
  const f = await fixture({ Work: sources("Base"), Base: root, Other: {} });
  let dirty = "";
  const s = await Session.start({
    ...f.env,
    dirty: (file) => file === dirty,
    buffer: (file) => (file === dirty ? "{}" : undefined),
  });
  const refuse = async () => {
    await expect(s.handle(stop(), ui)).rejects.toThrow();
    expect(await f.get("Work")).toEqual(sources("Base"));
  };
  dirty = f.path("Work");
  await refuse();
  dirty = "";
  for (const change of [
    { name: "New" },
    { useDefaultFlags: { settings: true } },
    { useDefaultFlags: { extensions: true } },
  ]) {
    await f.register(f.entries.map((p) => (p.name === "Work" ? { ...p, ...change } : p)));
    await refuse();
  }
  await f.register(f.entries);
  await f.put("Other", sources("Work"));
  await refuse();
  dirty = f.path("Other");
  await refuse();
  dirty = "";
  await f.put("Other", {});
  await f.put("Work", { ...sources("Base"), font: 32 });
  await expect(s.handle(stop(), ui)).rejects.toThrow(/changed/i);
  expect((await f.get("Work")).font).toBe(32);
  await f.put("Work", sources("Base"));
  await writeFile(
    bindingPath(f.env),
    JSON.stringify({ [bindingKey("Work", source("Base"))]: "Base" }),
  );
  await refuse();
});
