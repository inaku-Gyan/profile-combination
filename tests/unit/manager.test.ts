import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { builtIn } from "../../src/profiles.js";
import { Session } from "../../src/session.js";
import { snapshot } from "../../src/snapshot.js";
import { validate } from "../../src/validation.js";
import { fixture, root, sources } from "./fixtures.js";

const ui = { open: async () => {}, confirm: async () => true };
const enroll = (id: string, role = "target") => ({ action: "enroll", id, role });

test("only the manager lists unconfigured profiles, without exposing or validating their contents", async () => {
  const f = await fixture({
    Base: root,
    Work: sources("Shared"),
    Shared: {},
    Notes: { "profileCombination.id": "notes" },
    Broken: '{"profileCombination.id":',
    Scratch: '{"private":"secret",',
    Unused: {},
  });
  await f.register([
    ...f.entries.map((e) => ({
      ...e,
      useDefaultFlags: { settings: ["Shared", "Unused"].includes(e.name) },
    })),
    { location: "builtin/agents", name: "Agents" },
    { location: "tmp", name: "Temporary", isTransient: true },
    { location: "other", name: "Internal", isInternal: true },
  ]);
  await writeFile(join(f.profile("Scratch"), "extensions.json"), "broken");
  const view = (await Session.start(f.env)).view();
  expect(view.profiles.map((p) => [p.name, p.role])).toEqual([
    ["Default", "shared"],
    ["Base", "root"],
    ["Work", "target"],
    ["Shared", "shared"],
    ["Notes", "inactive"],
    ["Broken", "inactive"],
  ]);
  expect(view.errors.map((e) => e.id)).toEqual(["Broken"]);
  expect(view.unmanaged.map((p) => [p.id, p.shared])).toEqual([
    ["Scratch", false],
    ["Unused", true],
  ]);
  expect(JSON.stringify(view)).not.toContain("secret");
  expect(view.plans.map((p) => p.id)).toEqual(["Work"]);
  const snap = await snapshot(f.env);
  expect(snap.catalog.unmanaged).toBeUndefined();
  expect([...snap.items.keys()]).toEqual(view.profiles.map((p) => p.id));
  expect((await validate(f.env)).checked).toBe(6);
});

test("broken global rules leave Default accessible for repair and block the preview", async () => {
  const f = await fixture({
    Default: { "profileCombination.global.extensions": true },
    A: sources(),
    B: {},
  });
  const s = await Session.start(f.env);
  expect(s.view().unmanaged.map((p) => p.id)).toEqual(["B"]);
  expect(s.view().errors.map((e) => e.id)).toContain(builtIn);
  expect(s.view().canApply).toBe(false);
  await expect(snapshot(f.env)).rejects.toThrow();
});

test("opening JSON uses the registered path and saving an explicit role preserves JSONC and current content", async () => {
  const text = '\uFEFF{\r\n  // keep\r\n  "editor.tabSize": 3,\r\n}\r\n';
  const f = await fixture({ Scratch: text, Empty: {}, More: {} });
  await unlink(f.path("Empty"));
  const s = await Session.start(f.env);
  const open = vi.fn(async () => {});
  await s.handle({ action: "json", id: "Empty", path: "other" }, { ...ui, open });
  expect(open).toHaveBeenCalledWith(f.path("Empty"), false);
  expect(await readFile(f.path("Scratch"), "utf8")).toBe(text);
  await s.handle(enroll("Scratch"), ui);
  expect(await readFile(f.path("Scratch"), "utf8")).toContain("\uFEFF{\r\n  // keep");
  expect(await f.get("Scratch")).toEqual({ "editor.tabSize": 3, ...sources() });
  await s.handle(enroll("Empty", "root"), ui);
  expect(await f.get("Empty")).toEqual(root);
  expect(s.view().profiles.map((p) => p.role)).toEqual(["shared", "target", "root"]);
  expect(s.view().unmanaged.map((p) => p.id)).toEqual(["More"]);
  await expect(readFile(join(f.env.storage, "bindings.json"))).rejects.toMatchObject({
    code: "ENOENT",
  });
});

test("enrollment rejects invalid messages, shared settings, duplicates, dirty files and concurrent changes", async () => {
  const f = await fixture({ Default: {}, A: {}, B: {}, C: {}, D: {}, Bad: "{" }, { C: "B" });
  const entries = f.entries.map((e) => ({ ...e, useDefaultFlags: { settings: e.name === "D" } }));
  await f.register(entries);
  let dirty = false;
  const s = await Session.start({ ...f.env, dirty: () => dirty });
  const open = vi.fn(async () => {});
  await s.handle({ action: "json", id: "D" }, { ...ui, open });
  expect(open).toHaveBeenCalledWith(f.path("Default"), true);
  for (const msg of [
    enroll(builtIn),
    enroll("A", "wrong"),
    enroll("B"),
    enroll("D"),
    enroll("Bad"),
    { action: "save", id: "A", config: { root: true } },
  ])
    await expect(s.handle(msg, ui)).rejects.toThrow();
  dirty = true;
  await expect(s.handle(enroll("A"), ui)).rejects.toThrow(/pending/);
  dirty = false;
  for (const changes of [
    { name: "Renamed" },
    { useDefaultFlags: { settings: true } },
    { useDefaultFlags: { extensions: true } },
  ]) {
    await f.register(entries.map((e) => (e.name === "A" ? { ...e, ...changes } : e)));
    await expect(s.handle(enroll("A"), ui)).rejects.toThrow(/changed/);
  }
  await f.register(entries);
  await f.put("A", { font: 19 });
  await expect(s.handle(enroll("A"), ui)).rejects.toThrow(/changed/);
  expect(await f.get("A")).toEqual({ font: 19 });
  expect(await f.get("Default")).toEqual({});
  expect(await readFile(f.path("Bad"), "utf8")).toBe("{");
});
