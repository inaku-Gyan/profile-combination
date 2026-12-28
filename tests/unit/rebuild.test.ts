import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { expect, test, vi } from "vite-plus/test";
import { Session } from "../../src/session.js";
import { bindingPath } from "../../src/snapshot.js";
import { decode, stateKey } from "../../src/state.js";
import { unit } from "../../src/units.js";
import { fixture, root, sources, source, execute } from "./fixtures.js";

const encoded = (value: unknown) => deflateRawSync(JSON.stringify(value)).toString("base64");
const legacy = {
  [stateKey]: encoded({
    v: 3,
    r: [],
    t: false,
    g: [],
    m: [],
    i: [],
    d: false,
    s: [],
    c: "A".repeat(43),
  }),
};
const corrupt = { [stateKey]: "damaged-base64" };
const all = { action: "rebuildAll" };
const single = (id: string) => ({ action: "rebuild", id });
const ui = { open: vi.fn(), confirm: async () => true };

test("the manager explains a missing inherited extension before any click or Marketplace check", async () => {
  const id = "ms-vscode.remote-explorer";
  const f = await fixture({
    Vue: { ...legacy, "profileCombination.extensions": { install: [id] } },
    Slidev: { ...legacy, "profileCombination.sources": [source("Vue", false, true)] },
    Python: { ...legacy, "profileCombination.settings": { override: {} } },
  });
  await f.installed("Vue", [id]);
  const run = vi.fn(),
    probe = vi.fn();
  const s = await Session.start({ ...f.env, run, probe });
  const status = () => s.view().profiles.find((p) => p.id === "Slidev")!.rebuild;
  expect(
    s
      .view()
      .profiles.filter((p) => p.rebuild?.kind === "ready")
      .map((p) => p.name),
  ).toEqual(["Vue", "Python"]);
  expect(status()).toMatchObject({
    kind: "different",
    missing: [{ id, source: "Vue" }],
    canApply: true,
    canImport: true,
  });
  await s.handle({ action: "mode", mode: "import" }, ui);
  expect(status()).toMatchObject({ kind: "different", missing: [{ id, source: "Vue" }] });
  await f.installed("Slidev", [id]);
  await s.handle({ action: "refresh" }, ui);
  expect(status()).toEqual({ kind: "ready" });
  expect((await f.get("Slidev"))[stateKey]).toBe(legacy[stateKey]);
  for (const call of [run, probe]) expect(call).not.toHaveBeenCalled();
});

test("offer only actionable previews for differences, keeping the checks independent by resource", async () => {
  const f = await fixture({
    Tool: { ...legacy, "profileCombination.extensions": { install: ["org.tool"] } },
    Font: { ...legacy, "profileCombination.settings": { override: { font: 16 } }, font: 18 },
  });
  const s = await Session.start(f.env);
  const status = (id: string) => s.view().profiles.find((p) => p.id === id)!.rebuild;
  expect(status("Tool")).toMatchObject({
    kind: "different",
    missing: [{ id: "org.tool", source: "Tool" }],
    canApply: false,
    canImport: true,
  });
  expect(status("Font")).toEqual({
    kind: "different",
    settings: ["font"],
    missing: [],
    extra: [],
    canApply: true,
    canImport: true,
  });
  await writeFile(join(f.profile("Tool"), "extensions.json"), "{");
  await s.handle({ action: "refresh" }, ui);
  expect(status("Tool")).toMatchObject({ kind: "blocked" });
  // An unavailable installation list skips Tool on Apply, but blocks the whole Import.
  expect(status("Font")).toMatchObject({ canApply: true, canImport: false });
});

test("unreadable inventories never masquerade as missing extensions or enable a rebuild", async () => {
  const f = await fixture({
    Source: root,
    Target: {
      ...legacy,
      "profileCombination.sources": [source("Source", false, true)],
      "profileCombination.extensions": { install: ["org.tool"] },
    },
  });
  for (const name of ["Target", "Source"]) {
    await writeFile(join(f.profile(name), "extensions.json"), "{");
    const s = await Session.start({ ...f.env, run: vi.fn(), probe: vi.fn() });
    const target = s.view().profiles.find((p) => p.id === "Target")!;
    expect(target.missing).toEqual([]);
    expect(s.view().plans.find((p) => p.id === "Target")?.summary.extensions).toEqual([]);
    expect(target.rebuild).toMatchObject({
      kind: "blocked",
      message: expect.stringContaining("Cannot parse"),
    });
    const confirm = vi.fn(ui.confirm);
    await s.handle(single("Target"), { ...ui, confirm });
    expect(confirm).not.toHaveBeenCalled();
    expect(s.view().results[0]?.message).not.toContain("Missing");
    await f.installed(name, []);
  }
});

test("batch rebuild is offline and writes only the state of matching older targets after confirmation", async () => {
  const f = await fixture({
    Base: { ...root, font: 14 },
    Vue: { ...legacy, ...sources("Base"), font: 14 },
    Slidev: { ...legacy, ...sources("Vue"), font: 14 },
    Changed: { ...legacy, ...sources("Vue"), font: 22 },
    Broken: { ...corrupt, ...sources("Base"), font: 14 },
    New: sources("Vue"),
  });
  const text =
    '\uFEFF{\r\n  // keep sources\r\n  "profileCombination.sources": ' +
    JSON.stringify([source("Base")]) +
    ',\r\n  "profileCombination.state": "' +
    legacy[stateKey] +
    '", // keep this too\r\n  "font": 14,\r\n}\r\n';
  await f.put("Vue", text);
  const run = vi.fn(),
    probe = vi.fn();
  const s = await Session.start({ ...f.env, run, probe });
  expect(s.view().profiles.find((p) => p.id === "Changed")?.rebuild).toMatchObject({
    kind: "different",
    settings: ["font"],
    canApply: false,
    canImport: false,
  });
  const before = await Promise.all(f.entries.map((e) => readFile(f.path(e.name), "utf8")));
  const confirm = vi.fn(async (_title: string, detail: string) => {
    expect(detail).toMatch(/Vue.*v3/);
    expect(detail).toMatch(/Slidev.*v3/);
    expect(detail).toMatch(/Changed.*font/);
    expect(detail).not.toMatch(/Broken|damaged-base64|22/);
    return false;
  });
  await s.handle(all, { ...ui, confirm });
  expect(confirm, JSON.stringify(s.view().results)).toHaveBeenCalledOnce();
  expect(await Promise.all(f.entries.map((e) => readFile(f.path(e.name), "utf8")))).toEqual(before);
  await s.handle(all, ui);
  const vue = await f.get("Vue");
  expect(await readFile(f.path("Vue"), "utf8")).toBe(
    text.replace(legacy[stateKey]!, String(vue[stateKey])),
  );
  for (const id of ["Vue", "Slidev"]) {
    const b = decode(await f.get(id))!;
    expect(b.actual[unit("font")]).toEqual(b.upstream[unit("font")]);
    expect(b.own).toEqual({});
  }
  for (const [i, e] of f.entries.entries())
    if (!["Vue", "Slidev"].includes(e.name))
      expect(await readFile(f.path(e.name), "utf8")).toEqual(before[i]);
  expect(
    s
      .view()
      .results.filter((r) => r.ok)
      .map((r) => r.name),
  ).toEqual(["Vue", "Slidev"]);
  expect(s.view().results).toHaveLength(2);
  expect(s.view().profiles.find((p) => p.id === "Changed")?.rebuild).toMatchObject({
    kind: "different",
    settings: ["font"],
  });
  expect(run).not.toHaveBeenCalled();
  expect(probe).not.toHaveBeenCalled();
  await expect(readFile(bindingPath(f.env))).rejects.toMatchObject({ code: "ENOENT" });
});

test("single repair accepts damaged content only when managed values agree and keeps the original bindings", async () => {
  const f = await fixture({
    Base: { ...root, x: 1 },
    Work: sources("Base"),
    Other: sources("Work"),
  });
  await execute(f.env);
  const bound = await readFile(bindingPath(f.env), "utf8");
  const original = await f.get("Work");
  await f.put("Work", { ...original, ...corrupt, x: 2 });
  const confirm = vi.fn(ui.confirm);
  const s = await Session.start(f.env);
  expect(s.view().profiles.find((p) => p.id === "Work")?.rebuild).toMatchObject({
    kind: "different",
    settings: ["x"],
    canApply: false,
    canImport: false,
  });
  await s.handle(single("Work"), { ...ui, confirm });
  expect(s.view().results[0]?.message).toContain("x");
  expect(confirm).not.toHaveBeenCalled();
  expect((await f.get("Work"))[stateKey]).toBe(corrupt[stateKey]);
  await f.put("Work", { ...original, ...corrupt });
  await s.handle({ action: "refresh" }, ui);
  expect(s.view().profiles.find((p) => p.id === "Work")?.rebuild).toEqual({ kind: "ready" });
  await s.handle(single("Work"), { ...ui, confirm });
  expect(confirm, JSON.stringify(s.view().results)).toHaveBeenCalledOnce();
  expect(await f.get("Work")).toEqual(original);
  expect(await readFile(bindingPath(f.env), "utf8")).toBe(bound);
  expect(s.view().errors).toEqual([]);
  expect(s.view().tree.edges).toHaveLength(2);
});

test("a missing pack member, extra extension or unverifiable required manifest cannot be recorded as a match", async () => {
  const ext = "profileCombination.extensions";
  const f = await fixture({
    W: { ...legacy, [ext]: { install: ["org.tool"] } },
    Extra: { ...legacy, [ext]: { install: [] } },
    Broken: { ...legacy, [ext]: { install: ["org.broken"] } },
  });
  await f.installed("W", ["org.tool"]);
  await f.installed("Extra", ["org.extra"]);
  await f.installed("Broken", ["org.broken"]);
  await writeFile(join(f.extensions, "org.broken-1", "package.json"), "{");
  await writeFile(
    join(f.extensions, "org.tool-1", "package.json"),
    JSON.stringify({
      publisher: "org",
      name: "tool",
      version: "1",
      extensionPack: ["org.child"],
      extensionDependencies: ["org.dep"],
    }),
  );
  const run = vi.fn(),
    probe = vi.fn(),
    confirm = vi.fn(ui.confirm);
  const s = await Session.start({ ...f.env, run, probe });
  const byId = (id: string) => s.view().profiles.find((p) => p.id === id)!.rebuild;
  expect(byId("W")).toMatchObject({
    kind: "different",
    missing: [
      { id: "org.dep", via: [{ kind: "dependency", parent: "org.tool" }] },
      { id: "org.child", via: [{ kind: "member", parent: "org.tool" }] },
    ],
  });
  expect(byId("Extra")).toMatchObject({ kind: "different", extra: ["org.extra"] });
  expect(byId("Broken")).toMatchObject({
    kind: "blocked",
    message: expect.stringContaining("org.broken"),
  });
  await s.handle(all, { ...ui, confirm });
  const report = s
    .view()
    .results.map((r) => r.message)
    .join(" ");
  for (const id of ["org.child", "org.extra", "org.broken"]) expect(report).toContain(id);
  for (const e of f.entries) expect((await f.get(e.name))[stateKey]).toBe(legacy[stateKey]);
  for (const call of [run, probe, confirm]) expect(call).not.toHaveBeenCalled();
});

test("rebuilding follows ignore rules, native sharing and extension pack membership", async () => {
  const f = await fixture({
    Base: { ...root, x: 1, y: true },
    Work: {
      ...legacy,
      ...sources("Base"),
      x: 1,
      y: false,
      "profileCombination.settings": { ignore: ["y"] },
      "profileCombination.extensions": { install: ["org.tool"], ignore: ["org.ignored"] },
    },
    Shared: {
      ...legacy,
      ...sources("Base"),
      x: 1,
      y: true,
      "profileCombination.extensions": { install: ["org.missing"] },
    },
  });
  await f.register(
    f.entries.map((e) => ({ ...e, useDefaultFlags: { extensions: e.name === "Shared" } })),
  );
  await f.installed("Work", ["org.tool", "org.child", "org.ignored"]);
  await writeFile(
    join(f.extensions, "org.tool-1", "package.json"),
    JSON.stringify({ publisher: "org", name: "tool", version: "1", extensionPack: ["org.child"] }),
  );
  const s = await Session.start(f.env);
  await s.handle(all, ui);
  const data = await f.get("Work");
  expect(data.y).toBe(false);
  const b = decode(data)!;
  expect(Object.keys(b.actual).sort()).toEqual([unit("x"), "org.child", "org.tool"]);
  expect(Object.keys(b.own)).toEqual(["org.tool"]);
  expect(decode(await f.get("Shared"))?.tracksExtensions).toBe(false);
});

test("identities, inventory, dirty buffers and sources are rechecked before the first write", async () => {
  for (const what of ["alias", "extensions", "dirty", "source"]) {
    const f = await fixture({
      R: { ...root, x: 1 },
      A: { ...sources("R"), ...legacy, x: 1 },
      B: { ...sources("R"), ...legacy, x: 1 },
    });
    let dirty = false;
    const s = await Session.start({ ...f.env, dirty: (file) => dirty && file === f.path("B") });
    await expect(
      s.handle(all, {
        ...ui,
        confirm: async () => {
          if (what === "alias")
            await f.register(
              f.entries.map((e) => ({ ...e, name: e.name === "B" ? "Other" : e.name })),
            );
          if (what === "extensions") await f.installed("B", ["org.tool"]);
          if (what === "source") await f.put("R", { ...root, x: 2 });
          dirty = what === "dirty";
          return true;
        },
      }),
    ).rejects.toThrow(/changed|refresh/i);
    for (const name of ["A", "B"]) expect((await f.get(name))[stateKey]).toBe(legacy[stateKey]);
  }
});

test("forged messages cannot rebuild valid, missing, future, malformed, read-only or out-of-scope states", async () => {
  const f = await fixture({ Healthy: { "profileCombination.settings": { override: {} } } });
  await execute(f.env);
  const invalid = {
    Root: { ...root, ...legacy },
    Unmanaged: {},
    Only: legacy,
    Empty: { ...sources(), ...legacy },
    Future: { ...sources("Root"), [stateKey]: encoded({ v: 5 }) },
    Big: { ...sources("Root"), [stateKey]: encoded("X".repeat(8 * 1024 * 1024)) },
    Object: { ...sources("Root"), [stateKey]: {} },
    Absent: sources("Root"),
    Bad: '{"profileCombination.state":"a","profileCombination.state":"b"}',
    Shared: { ...legacy, ...sources("Root") },
  };
  for (const [name, doc] of Object.entries(invalid)) await f.put(name, doc);
  await f.register([
    ...f.entries,
    ...Object.keys(invalid).map((name) => ({
      name,
      location: name,
      useDefaultFlags: { settings: name === "Shared" },
    })),
  ]);
  const s = await Session.start(f.env);
  const confirm = vi.fn(ui.confirm);
  for (const id of ["Healthy", "__default__profile__", "Unknown", ...Object.keys(invalid)])
    await expect(s.handle(single(id), { ...ui, confirm })).rejects.toThrow();
  expect(confirm).not.toHaveBeenCalled();
});
