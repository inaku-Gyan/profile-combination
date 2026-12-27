import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { apply } from "../../src/apply.js";
import { prefix } from "../../src/config.js";
import { preview } from "../../src/plan.js";
import { bindingPath, snapshot } from "../../src/snapshot.js";
import { validate } from "../../src/validation.js";
import { fixture, source, sources } from "./fixtures.js";

test("every local profile is checked, even when Default and an unconfigured profile are broken", async () => {
  const f = await fixture({
    Default: {
      [prefix + "global.settings"]: {
        mergeRules: { theme: { strategy: "mistake", children: { "ui.a": "wrong" } } },
      },
    },
    Base: { [prefix + "id"]: "copy" },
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
  expect(checked).toBe(4);
  expect(findings.filter((d) => d.profile === "Default")).toHaveLength(2);
  expect(findings.filter((d) => d.message.includes("Duplicate custom"))).toHaveLength(2);
  const errors = findings.filter((d) => d.profile === "Work");
  expect(errors).toHaveLength(8);
  expect(errors.filter((e) => e.message.includes("Missing source"))).toHaveLength(2);
  expect(errors.filter((e) => e.message.includes("publisher.name"))).toHaveLength(2);
  expect(errors.every((e) => e.location?.file === f.path("Work"))).toBe(true);
  expect(JSON.stringify(findings)).not.toContain("private-invalid-state");
  expect(findings.find((e) => e.profile === "Unrelated")?.message).toContain("Duplicate JSON");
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

test("unknown controls and misplaced settings warn. Unknown ordinary values and unused exclusions are allowed", async () => {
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
  expect(findings.every((x) => x.category === "warning")).toBe(true);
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
test("shared settings use Default once and duplicate native names cannot slip through", async () => {
  const f = await fixture(
    { A: {}, B: {}, C: "{broken", D: {} },
    { A: "Work", B: "Work", D: "Default" },
  );
  await f.register(
    f.entries.map((entry) => ({ ...entry, useDefaultFlags: { settings: entry.location === "C" } })),
  );
  const { checked, findings } = await validate(f.env);
  expect(checked).toBe(5);
  expect(findings).toHaveLength(3);
  expect(findings.every((x) => x.message.includes("reserved name"))).toBe(true);
});

test("checking is read-only, never installs anything and only requires a CLI for an actual change", async () => {
  const f = await fixture({
    Base: { font: 14 },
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
  expect((await validate(f.env)).findings).toMatchObject([
    { category: "blocker", message: expect.stringContaining("CLI") },
  ]);
  const run = vi.fn(async () => {});
  expect((await validate({ ...f.env, run })).findings).toEqual([]);
  expect(run).not.toHaveBeenCalled();
  expect(await contents()).toEqual(before);
  await expect(readFile(bindingPath(f.env))).rejects.toMatchObject({ code: "ENOENT" });
});

test("changes requiring a decision are normal. Direct changes along one chain are a sync blocker", async () => {
  const f = await fixture({ Base: { font: 14 }, Work: sources("Base"), Child: sources("Work") });
  const snap = await snapshot(f.env);
  await apply(snap, preview(snap));
  await f.put("Base", { ...(await f.get("Base")), font: 16 });
  expect((await validate(f.env)).findings).toEqual([]);
  await f.put("Work", { ...(await f.get("Work")), font: 20 });
  const data = await f.get("Work");
  expect((await validate(f.env)).findings).toMatchObject([
    { category: "blocker", message: expect.stringContaining("Base → Work") },
  ]);
  expect(await f.get("Work")).toEqual(data);
});

test("an unreadable registry or binding file reports incomplete checks without exposing its contents", async () => {
  const f = await fixture({ Default: { [prefix + "typo"]: true }, Base: {} });
  await mkdir(f.env.storage);
  for (const path of [bindingPath(f.env), f.registry])
    await writeFile(path, '{"private-token": bad}');
  const { checked, findings } = await validate(f.env);
  expect(checked).toBe(1);
  expect(findings.filter((x) => x.category === "blocker")).toHaveLength(2);
  expect(findings.filter((x) => x.category === "warning")).toHaveLength(1);
  expect(JSON.stringify(findings)).not.toContain("private-token");
});

test("an unreadable extension inventory does not expose its contents or block settings-only validation", async () => {
  const f = await fixture({
    Base: {},
    Work: { [prefix + "sources"]: [source("Base", true, true)] },
    SettingsOnly: sources("Base"),
  });
  await writeFile(join(f.profile("Base"), "extensions.json"), '{"secret": malformed}');
  const { findings } = await validate(f.env);
  expect(findings).toMatchObject([
    { category: "blocker", profile: "Work", message: expect.stringContaining("extensions list") },
  ]);
  expect(JSON.stringify(findings)).not.toContain("secret");
});
