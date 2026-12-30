import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { apply } from "../../src/apply.js";
import { prefix } from "../../src/config.js";
import { preview } from "../../src/plan.js";
import { bindingPath, snapshot } from "../../src/snapshot.js";
import { validate } from "../../src/validation.js";
import { fixture, source, sources, root } from "./fixtures.js";

test("all configured profiles are checked and unrelated syntax errors are ignored", async () => {
  const f = await fixture({
    Default: {
      [prefix + "global.settings"]: {
        mergeRules: { theme: { strategy: "mistake", children: { "ui.a": "wrong" } } },
      },
    },
    Base: { ...root, [prefix + "id"]: "copy" },
    Work: {
      [prefix + "id"]: "copy",
      [prefix + "sources"]: [
        source("Base", false, false),
        source("MissingOne"),
        source("MissingTwo"),
      ],
      [prefix + "settings"]: { remove: [[]] },
      [prefix + "extensions"]: { remove: ["wrong", "wrong2"] },
      [prefix + "state"]: "private-invalid-state",
    },
    Unrelated: '{"key": 1,"key": 2}',
  });
  const { checked, findings } = await validate(f.env);
  expect(checked).toBe(3);
  expect(findings.filter((d) => d.profile === "Default")).toHaveLength(2);
  expect(findings.filter((d) => d.message.includes("Duplicate custom"))).toHaveLength(2);
  const errors = findings.filter((d) => d.profile === "Work");
  expect(errors).toHaveLength(7);
  expect(errors.filter((e) => e.message.includes("Missing source"))).toHaveLength(2);
  expect(errors.filter((e) => e.message.includes("publisher.name"))).toHaveLength(2);
  expect(errors.every((e) => e.location?.file === f.path("Work"))).toBe(true);
  expect(JSON.stringify(findings)).not.toContain("private-invalid-state");
  expect(findings.find((e) => e.profile === "Unrelated")?.message).toBeUndefined();
});

test("an unsaved editor wins over disk. BOM, CRLF, non-BMP characters and invalid array entries keep precise positions", async () => {
  const f = await fixture({ Work: "{broken", Other: {} });
  const line = '  {"profile":"🎨 Missing","settings":true,"extensions":false}';
  const input = '\uFEFF{\r\n  "profileCombination.sources":[null,\r\n' + line + "\r\n  ],\r\n}";
  const { findings } = await validate(f.env, (path) =>
    path === f.path("Work") ? input : undefined,
  );
  expect(findings).toHaveLength(3);
  const missing = findings.find((x) => x.message.includes("Missing source"))!;
  expect(missing.location).toEqual({
    file: f.path("Work"),
    line: 2,
    character: line.indexOf('"🎨'),
    length: '"🎨 Missing"'.length,
  });
  expect(findings.filter((x) => x.category === "blocker")).toHaveLength(1);
  expect(await readFile(f.path("Work"), "utf8")).toBe("{broken");
});

test("unknown controls fail and misplaced settings warn. Unknown ordinary values and unused exclusions are allowed", async () => {
  const f = await fixture({
    Default: sources("Not used"),
    Base: {
      [prefix + "sorces"]: [],
      [prefix + "global.settings"]: {},
      "editor.fontSize": "not validated",
      "vendor.unknown": { anything: null },
      "[python]": { [prefix + "id"]: "wrong" },
      [prefix + "settings"]: { remove: [["unknown", "x.y"]] },
      [prefix + "extensions"]: { remove: ["unused.tool"] },
    },
  });
  const { findings } = await validate(f.env);
  expect(findings).toHaveLength(4);
  expect(findings.filter((x) => x.category === "warning")).toHaveLength(3);
});
test("invalid Default JSON does not hide cycles, duplicate sources or identity mismatches", async () => {
  const f = await fixture({
    Default: '{"bad":}',
    A: { ...sources("B"), [prefix + "id"]: "base" },
    B: sources("C"),
    C: { [prefix + "sources"]: [source("A"), { id: "base", settings: true, extensions: false }] },
    D: sources("D"),
  });
  await mkdir(f.env.storage);
  await writeFile(
    bindingPath(f.env),
    JSON.stringify({ [JSON.stringify(["A", "profile:B"])]: "old" }),
  );
  const { findings } = await validate(f.env);
  const messages = findings.map((x) => x.message).join("\n");
  expect(messages).toMatch(/Invalid JSONC/);
  expect(messages).toContain("A → B → C → A");
  expect(messages).toContain("D → D");
  expect(messages).toContain("Duplicate source");
  expect(messages).toContain("binding");
});
test("shared profiles cannot be sources and duplicate native names cannot slip through", async () => {
  const f = await fixture(
    { A: root, B: root, C: "{broken", D: root, E: sources("C") },
    { A: "Work", B: "Work", D: "Default" },
  );
  await f.register(
    f.entries.map((entry) => ({ ...entry, useDefaultFlags: { settings: entry.location === "C" } })),
  );
  const { checked, findings } = await validate(f.env);
  expect(checked).toBe(5);
  expect(findings.filter((x) => x.message.includes("reserved name"))).toHaveLength(3);
  expect(findings.some((x) => x.profile === "E" && x.message.includes("Missing source"))).toBe(
    true,
  );
});

test("checking is read-only, never installs anything and only requires a CLI for an actual change", async () => {
  const f = await fixture({
    Base: { ...root, font: 14 },
    Work: { [prefix + "sources"]: [source("Base", true, true)] },
  });
  const data = JSON.stringify([
    { identifier: { id: "x.sample" }, version: "1", metadata: { source: "gallery" } },
  ]);
  const base = join(f.profile("Base"), "extensions.json");
  const work = join(f.profile("Work"), "extensions.json");
  const paths = [f.registry, f.path("Base"), f.path("Work"), base, work];
  const contents = () => Promise.all(paths.map((path) => readFile(path, "utf8")));
  expect((await validate(f.env)).findings).toEqual([]);
  await writeFile(base, data);
  const before = await contents();
  expect(await validate(f.env)).toMatchObject({
    findings: [{ category: "blocker", message: expect.stringContaining("CLI") }],
    differences: [{ profile: "Work", settings: 1, extensions: 1 }],
    incomplete: false,
  });
  const run = vi.fn(async () => {});
  expect((await validate({ ...f.env, run })).findings).toEqual([]);
  expect(run).not.toHaveBeenCalled();
  expect(await contents()).toEqual(before);
  await expect(readFile(bindingPath(f.env))).rejects.toMatchObject({ code: "ENOENT" });
});

test("a differing font size is reported separately from configuration diagnostics", async () => {
  const work = {
    [prefix + "settings"]: { override: { "editor.fontSize": 16 } },
    "editor.fontSize": 14,
  };
  const f = await fixture({ Work: work });
  const report = await validate(f.env);
  expect(report).toMatchObject({
    checked: 2,
    findings: [],
    incomplete: false,
    differences: [{ profile: "Work", settings: 1, extensions: 0, pending: 0 }],
  });
  expect(await f.get("Work")).toEqual(work);
  await f.put("Work", { ...work, "editor.fontSize": 16 });
  expect(await validate(f.env)).toMatchObject({ findings: [], differences: [], incomplete: false });
});

test("offline validation separates missing and explicitly removed extensions from potential dependencies", async () => {
  const f = await fixture({
    Base: { ...root, "editor.fontSize": 16 },
    Work: {
      [prefix + "sources"]: [source("Base", true, true)],
      [prefix + "extensions"]: { install: ["ORG.missing"], remove: ["org.remove"] },
    },
  });
  await f.installed("Base", ["org.missing", "org.remove"]);
  await f.installed("Work", ["org.remove", "org.possible"]);
  const run = vi.fn(),
    probe = vi.fn();
  expect(await validate({ ...f.env, run, probe })).toMatchObject({
    checked: 3,
    findings: [],
    differences: [{ profile: "Work", settings: 1, extensions: 2, pending: 1 }],
  });
  await f.installed("Work", ["org.missing", "org.possible"]);
  expect((await validate({ ...f.env, run, probe })).differences).toMatchObject([
    { profile: "Work", settings: 1, extensions: 1, pending: 0 },
  ]);
  expect(run).not.toHaveBeenCalled();
  expect(probe).not.toHaveBeenCalled();
  await expect(readFile(bindingPath(f.env))).rejects.toMatchObject({ code: "ENOENT" });
});

test("the same inherited setting counts once per differing target without becoming a diagnostic", async () => {
  const f = await fixture({
    Base: { ...root, font: 14 },
    Work: sources("Base"),
    Child: sources("Work"),
  });
  const snap = await snapshot(f.env);
  await apply(snap, preview(snap));
  await f.put("Base", { ...(await f.get("Base")), font: 16 });
  const expected = [
    { profile: "Work", settings: 1 },
    { profile: "Child", settings: 1 },
  ];
  expect(await validate(f.env)).toMatchObject({ findings: [], differences: expected });
  await f.put("Work", { ...(await f.get("Work")), font: 20 });
  const data = await f.get("Work");
  expect(await validate(f.env)).toMatchObject({ findings: [], differences: expected });
  expect(await f.get("Work")).toEqual(data);
});

test("the editor overlay counts changed, missing and extra merge units despite an unsaved blocker", async () => {
  const f = await fixture({
    Default: { [prefix + "enableLanguageService"]: false },
    Base: { ...root, "files.exclude": { out: false }, ignored: 1, application: 1 },
    Work: {
      ...sources("Base"),
      [prefix + "settings"]: { ignore: ["ignored"] },
      "files.exclude": { out: false, extra: true },
      ignored: 2,
      application: 2,
    },
    Scratch: { extra: true },
  });
  const draft = JSON.stringify({ ...root, "files.exclude": { out: true, missing: null } });
  const env = { ...f.env, application: ["application"] };
  const report = await validate(env, (file) => (file === f.path("Base") ? draft : undefined));
  expect(report).toMatchObject({
    checked: 3,
    findings: [{ category: "blocker", profile: "Base" }],
    incomplete: false,
    differences: [{ profile: "Work", settings: 3, extensions: 0 }],
  });
  expect((await validate(env)).differences).toMatchObject([{ profile: "Work", settings: 1 }]);
});

test("shared, ignored, protected, local and unmanaged installations do not inflate totals", async () => {
  const f = await fixture({
    Default: { [prefix + "global.extensions"]: { ignore: ["org.global"] } },
    Work: {
      [prefix + "extensions"]: { install: ["org.shared", "org.builtin"], ignore: ["org.ignore"] },
      local: 1,
    },
    SettingsOnly: { ...sources("Work"), [prefix + "settings"]: { override: {} } },
    Shared: { [prefix + "settings"]: { override: { missing: true } } },
  });
  await f.register(
    f.entries.map((entry) => ({
      ...entry,
      useDefaultFlags: { extensions: entry.name === "Shared" },
    })),
  );
  await f.installed("Default", ["org.shared"], true);
  await f.installed("SettingsOnly", ["org.local"]);
  await f.installed("Work", ["org.ignore", "org.global", "org.manual", "org.builtin"]);
  const list = join(f.profile("Work"), "extensions.json");
  const installed = JSON.parse(await readFile(list, "utf8"));
  installed[2].metadata.source = "vsix";
  await writeFile(list, JSON.stringify(installed));
  const env = { ...f.env, builtin: new Set(["org.builtin"]) };
  expect(await validate(env)).toMatchObject({
    checked: 3,
    findings: [],
    differences: [],
    incomplete: false,
  });
});

test("an unverified possible dependency is pending even without a confirmed difference", async () => {
  const f = await fixture({ Work: { [prefix + "extensions"]: { install: [] } } });
  await f.installed("Work", ["org.possible"]);
  await writeFile(join(f.extensions, "org.possible-1", "package.json"), "{");
  expect(await validate(f.env)).toMatchObject({
    findings: [{ category: "blocker" }],
    differences: [{ profile: "Work", settings: 0, extensions: 0, pending: 1 }],
  });
});

test.each(["Default", "Root", "Work"])(
  "an unreadable %s extension list still allows a settings comparison",
  async (name) => {
    const f = await fixture({
      Root: { ...root, font: 14 },
      Work: { [prefix + "sources"]: [source("Root", true, true)], font: 18 },
    });
    await f.installed("Root", ["org.a"]);
    await f.installed("Work", ["org.b"]);
    await writeFile(
      join(name === "Default" ? f.extensions : f.profile(name), "extensions.json"),
      "{",
    );
    const report = await validate(f.env);
    expect(report.incomplete).toBe(true);
    expect(report.differences).toEqual([
      { profile: "Work", settings: 1, extensions: 0, pending: 0, unavailable: ["extensions"] },
    ]);
    expect(report.findings.some((issue) => issue.category === "blocker")).toBe(true);
  },
);

test("errors affect only dependent resources and never turn missing inputs into extras", async () => {
  const f = await fixture({
    Base: { ...root, font: 14 },
    Settings: { [prefix + "sources"]: [source("Base"), source("Lost", false, true)] },
    Extensions: {
      [prefix + "settings"]: { override: "invalid" },
      [prefix + "extensions"]: { install: ["org.tool"] },
    },
    Child: { [prefix + "sources"]: [source("Extensions", true, true)] },
    Independent: sources("Base"),
  });
  await f.installed("Settings", ["org.possible"]);
  const result = await validate({ ...f.env, run: vi.fn() });
  expect(result.incomplete).toBe(true);
  expect(result.differences).toMatchObject([
    { profile: "Settings", settings: 1, extensions: 0, pending: 0, unavailable: ["extensions"] },
    { profile: "Extensions", settings: 0, extensions: 1, unavailable: ["settings"] },
    { profile: "Child", settings: 0, extensions: 1, unavailable: ["settings"] },
    { profile: "Independent", settings: 1, unavailable: [] },
  ]);
});

test("invalid global rules leave the other resource comparable across targets", async () => {
  const f = await fixture({
    Default: { [prefix + "global.settings"]: { mergeRules: { font: "bad" } } },
    Base: { ...root, font: 14 },
    Work: { [prefix + "sources"]: [source("Base", true, true)] },
    Review: { [prefix + "sources"]: [source("Work", true, true)] },
  });
  await f.installed("Base", ["org.tool"]);
  const env = { ...f.env, run: vi.fn() };
  expect(await validate(env)).toMatchObject({
    incomplete: true,
    differences: [
      { profile: "Work", settings: 0, extensions: 1, unavailable: ["settings"] },
      { profile: "Review", settings: 0, extensions: 1, unavailable: ["settings"] },
    ],
  });
  await f.put("Default", { [prefix + "global.extensions"]: { ignore: ["invalid"] } });
  expect(await validate(env)).toMatchObject({
    incomplete: true,
    differences: [
      { profile: "Work", settings: 1, extensions: 0, unavailable: ["extensions"] },
      { profile: "Review", settings: 1, extensions: 0, unavailable: ["extensions"] },
    ],
  });
});

test("an unreadable registry or binding file reports incomplete checks without exposing its contents", async () => {
  const f = await fixture({ Default: { [prefix + "typo"]: true }, Base: {} });
  await mkdir(f.env.storage);
  for (const path of [bindingPath(f.env), f.registry])
    await writeFile(path, '{"private-token": bad}');
  const { checked, findings } = await validate(f.env);
  expect(checked).toBe(1);
  expect(findings.filter((x) => x.category === "blocker")).toHaveLength(2);
  expect(findings.filter((x) => x.category === "error")).toHaveLength(1);
  expect(JSON.stringify(findings)).not.toContain("private-token");
});

test("an unreadable extension inventory is reported on the affected target without exposing its contents", async () => {
  const f = await fixture({
    Base: root,
    Work: { [prefix + "sources"]: [source("Base", true, true)] },
    SettingsOnly: sources("Base"),
  });
  await writeFile(join(f.profile("Base"), "extensions.json"), '{"secret": malformed}');
  const { findings } = await validate(f.env);
  expect(findings).toMatchObject([
    {
      category: "blocker",
      profile: "Work",
      message: expect.stringMatching(/Base.*extensions list/),
    },
  ]);
  expect(JSON.stringify(findings)).not.toContain("secret");
});
test("validation and the write guard both reject controls nested in declarations", async () => {
  const f = await fixture({
    BadOverride: {
      ...sources(),
      [prefix + "settings"]: { override: { "ProfileCombination.sources": [] } },
    },
    BadRemove: {
      ...sources(),
      [prefix + "settings"]: { remove: [["[python]", prefix + "sources"]] },
    },
    BadIgnore: { ...sources(), [prefix + "settings"]: { ignore: [prefix + "state"] } },
  });
  const { findings } = await validate(f.env);
  const errors = findings.filter((x) => x.category === "error").map((x) => x.profile);
  const batch = preview(await snapshot(f.env));
  for (const name of ["BadOverride", "BadIgnore", "BadRemove"]) {
    expect(errors).toContain(name);
    expect(batch.errors.has(name)).toBe(true);
  }
});
test("ignored Default declarations and language block controls are warnings", async () => {
  const f = await fixture({
    Default: {
      [prefix + "settings"]: { override: { x: 1 } },
      [prefix + "extensions"]: { install: ["p.e"] },
    },
    Target: { ...sources(), "[python]": { [prefix + "sources"]: [], [prefix + "typo"]: 42 } },
  });
  const { findings } = await validate(f.env);
  expect(findings.map((x) => x.category)).toEqual(Array(4).fill("warning"));
  expect(preview(await snapshot(f.env)).errors.size).toBe(0);
});
