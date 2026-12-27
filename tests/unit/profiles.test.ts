import { readFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { test, expect } from "vite-plus/test";
import { config, parseSettings, patch, rules } from "../../src/config.js";
import { builtIn, discover, lookup, writable } from "../../src/profiles.js";
import { Session } from "../../src/session.js";
import { validate } from "../../src/validation.js";
import { fixture, root, sources } from "./fixtures.js";

test.each(["agents", "builtin/agents", "builtin\\agents"])(
  "Manage Profiles ignores the built-in Agents window profile at %s",
  async (location) => {
    const f = await fixture({ Work: root });
    await f.register([...f.entries, { name: "Agents", location }]);
    const session = await Session.start(f.env);
    expect(session.view().profiles.map((p) => p.id)).toEqual([builtIn, "Work"]);
    expect(await validate(f.env)).toMatchObject({ checked: 2, findings: [] });
  },
);

test("the internal Agents name still counts when checking CLI profile names", async () => {
  const f = await fixture({ work: root }, { work: "Agents" });
  await f.register([{ name: "Agents", location: "builtin/agents" }, ...f.entries]);
  const cat = await discover(f.user);
  expect(() => lookup(cat, { profile: "Agents" })).toThrow(/Duplicate or reserved/);
});

test("the built-in profile and exact CLI name are protected independently of display language", async () => {
  const f = await fixture(
    { Default: {}, a: root, b: root, c: root, d: root, e: root, f: root },
    { a: "Default", b: "default", c: "默认", d: "Other", e: "Other", f: "__default__profile__" },
  );
  const cat = await discover(f.user);
  const base = lookup(cat, { builtin: "default" });
  expect(base.id).toBe(builtIn);
  expect(() => writable(base)).toThrow();
  expect(() => lookup(cat, { profile: "Default" })).toThrow(/reserved/);
  expect(() => lookup(cat, { profile: "Other" })).toThrow(/ambiguous/);
  for (const id of ["b", "c", "f"])
    expect(lookup(cat, { profile: cat.profiles.get(id)!.name }).id).toBe(id);
  expect(() => lookup(cat, { profile: "DEFAULT" })).toThrow();
});

test("custom ID survives rename and is never confused with the native ID, name or duplicate copy", async () => {
  const alias = { "profileCombination.id": "base" };
  const f = await fixture({ a: alias, base: root, z: {} });
  await f.register([
    { name: "Renamed", location: { scheme: "file", path: f.profile("a") } },
    ...f.entries.slice(1),
  ]);
  const cat = await discover(f.user);
  expect(lookup(cat, { id: "base" }).name).toBe("Renamed");
  expect(lookup(cat, { profile: "base" }).id).toBe("base");
  expect(() => lookup(cat, { profile: "a" })).toThrow();
  await f.put("z", alias);
  const duplicate = await discover(f.user);
  expect(() => lookup(duplicate, { id: "base" })).toThrow();
  expect(() => lookup(duplicate, { profile: "z" })).toThrow(/Duplicate/);
});

test("only user files define inheritance, shared settings alias Default and shared extensions remain separate", async () => {
  const f = await fixture({
    Default: {
      "profileCombination.global.settings": { mergeRules: { x: "deep" } },
      "workbench.settings.applyToAllProfiles": ["y"],
      font: 14,
    },
    one: { font: 20 },
    two: sources("one"),
    broken: "{bad}",
  });
  await f.register(
    f.entries.map((p) => ({
      ...p,
      useDefaultFlags: { settings: p.name === "one", extensions: p.name === "two" },
    })),
  );
  const before = await readFile(f.registry, "utf8");
  const cat = await discover(f.user, ["z"]);
  const shared = lookup(cat, { profile: "one" });
  expect(shared.data.font).toBe(14);
  expect(() => writable(shared)).toThrow();
  expect(lookup(cat, { profile: "two" }).sharedExtensions).toBe(true);
  expect(cat.rules.x).toBe("deep");
  for (const key of ["y", "z", "mcp"]) expect(cat.shared.has(key)).toBe(true);
  expect(() => lookup(cat, { profile: "broken" })).toThrow();
  expect(await readFile(f.registry, "utf8")).toBe(before);
  expect((await f.get("one")).font).toBe(20);
});

test("rejects unknown registry shapes, escaping directories and linked files", async () => {
  const f = await fixture({ a: {}, b: {} });
  for (const bad of [
    null,
    [{ name: "a", location: ".." }],
    [{ name: "Agents", location: "../agents" }],
    [{ name: "Agents", location: "builtin/other" }],
    [{ name: "Agents", location: "other/agents" }],
    [{ name: "Agents", location: "builtin/../agents" }],
    [{ name: "Agents", location: "builtin\\..\\agents" }],
    [{ name: "a", location: "a", useDefaultFlags: { settings: 1 } }],
  ]) {
    await f.register(bad);
    await expect(discover(f.user)).rejects.toThrow();
  }
  await f.register(f.entries);
  await symlink(f.path("a"), join(f.user, "settings.json"));
  await expect(discover(f.user)).rejects.toThrow(/regular/);
});

test("JSONC changes keep the BOM, comments, CRLF, literal dotted keys and unrelated content", () => {
  const old = '\uFEFF{\r\n  // user note\r\n  "x.y": {"a.b":true},\r\n  "z": "unrelated",\r\n}\r\n';
  const result = patch(old, [
    { path: ["x.y", "a.b"], value: null },
    { path: ["new.key"], value: 1 },
  ]);
  expect(result).toContain("\uFEFF{\r\n  // user note");
  expect(parseSettings(result)).toEqual({ "x.y": { "a.b": null }, z: "unrelated", "new.key": 1 });
  for (const s of ['{"a":1,"a":2}', "{", "[]", "", "null"])
    expect(() => parseSettings(s)).toThrow();
});

test("reject malformed controls, ambiguous references and invalid nested rules", () => {
  for (const source of [
    { profile: "X", id: "x" },
    { builtin: "Default" },
    { profile: "" },
    { id: "x", foo: true },
  ]) {
    expect(() => config({ sources: [{ ...source, settings: true, extensions: true }] })).toThrow();
  }
  expect(() => config({ settings: { remove: [[]] } })).toThrow();
  expect(() => config({ sources: [{ id: "x", settings: false, extensions: false }] })).toThrow();
  expect(() => rules({ theme: { strategy: "deep", children: { nested: "typo" } } })).toThrow();
});
