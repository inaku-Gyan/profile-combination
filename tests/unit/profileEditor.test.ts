import { join } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { test, expect } from "vite-plus/test";
import { Session, type View } from "../../src/session.js";
import { Drafts, tabsFor } from "../../src/ui/drafts.js";
import { extensionRows, moveRules, ruleMoves } from "../../src/ui/extensionRows.js";
import { sourceChoices } from "../../src/ui/sourceMenu.js";
import { fixture, root, source, sources } from "./fixtures.js";

const ext = "profileCombination.extensions";
const ui = { confirm: async () => false, open: async () => {} };
const work = (view: View) => view.profiles.find((p) => p.name === "Work")!;
const inventory = (view: View) => {
  const p = work(view);
  return extensionRows(p.inventory, view, p.config.extensions, p.scope.extensions);
};
test("source choices track the metadata draft without selecting a default or changing saved sources", async () => {
  const f = await fixture({
    Base: { ...root, "profileCombination.id": "base" },
    Python: root,
    Rules: { "profileCombination.id": "rules" },
    Broken: { "profileCombination.root": 42 },
    Sandbox: {},
    Work: sources("Base"),
  });
  const view = (await Session.start(f.env)).view();
  const target = work(view);
  const editor = new Drafts();
  editor.sync(target);
  const entries = editor.config.sources;
  const choices = () => sourceChoices(view.profiles, target, entries).map((c) => c.source);
  const builtin = { builtin: "default", settings: true, extensions: true };
  const python = source("Python", true, true);
  expect(choices()).toEqual([builtin, python]);
  expect(entries).toEqual([source("Base")]);
  entries.push(choices()[1]!);
  expect(choices()).toEqual([builtin]);
  entries.push(choices()[0]!);
  expect(choices()).toEqual([]);
  expect(editor.payload().sources).toEqual([source("Base"), python, builtin]);
  entries.shift();
  expect(choices()).toEqual([{ id: "base", settings: true, extensions: true }]);
  expect(target.config.sources).toEqual([source("Base")]);
});
test("a profile sharing extensions has no source editor", async () => {
  const f = await fixture({ Work: sources() });
  await f.register([{ ...f.entries[0], useDefaultFlags: { extensions: true } }]);
  const view = (await Session.start(f.env)).view();
  expect(view.unmanaged).toMatchObject([{ id: "Work", sharedExtensions: true }]);
  expect(view.profiles.map((p) => p.name)).toEqual(["Default"]);
});
test("drafts survive tab switches, discards and independent saves with invalid JSON in another tab", async () => {
  const f = await fixture({ Work: { ...sources(), [ext]: { ignore: ["dev.sample"] } } });
  const session = await Session.start(f.env);
  const editor = new Drafts();
  editor.sync(work(session.view()));
  editor.config.id = "my-work";
  editor.dirty.add("metadata");
  editor.tab = "settings";
  editor.settingsFields.values.override = "{";
  editor.dirty.add("settings");
  await expect(
    session.handle({ action: "save", id: "Work", part: editor.tab, config: editor.payload() }, ui),
  ).rejects.toThrow(/JSONC/);
  editor.tab = "extensions";
  moveRules(editor.config.extensions, new Set(["dev.sample"]), "install");
  editor.dirty.add("extensions");
  expect(editor.payload()).toEqual({
    extensions: { install: ["dev.sample"], remove: [], ignore: [] },
  });
  await session.handle(
    { action: "save", id: "Work", part: editor.tab, config: editor.payload(), empty: editor.empty },
    ui,
  );
  editor.newRule = "remove";
  editor.finish(editor.tab);
  expect(editor.newRule).toBe("install");
  editor.sync(work(session.view()));
  expect(editor.canSync("extensions")).toBe(false);
  expect(editor.config.id).toBe("my-work");
  expect(editor.settingsFields.values.override).toBe("{");
  editor.finish("metadata");
  editor.sync(work(session.view()));
  expect(editor.config.id).toBe("");
  expect(editor.settingsFields.values.override).toBe("{");
  expect(editor.canSync("extensions")).toBe(true);
  expect(editor.canSync("settings")).toBe(false);
  expect((await f.get("Work"))[ext]).toMatchObject({ install: ["dev.sample"], ignore: [] });
});
test("only Default has global rules and its three tabs retain independent drafts", async () => {
  const f = await fixture({ Default: {}, Work: sources(), Base: root });
  const session = await Session.start(f.env);
  const builtin = () => session.view().profiles.find((p) => p.builtin)!;
  for (const p of session.view().profiles) {
    expect(tabsFor(p.builtin)).toEqual(
      p.builtin ? ["settings", "extensions", "global"] : ["metadata", "settings", "extensions"],
    );
  }
  const editor = new Drafts();
  editor.sync(builtin());
  editor.tab = "global";
  editor.globalFields!.values.mergeRules = '{"x":"deep",}';
  editor.dirty.add("global");
  expect(editor.canSync("settings")).toBe(false);
  expect(editor.canSync("extensions")).toBe(false);
  editor.settingsFields.values.ignore = "[";
  editor.dirty.add("settings");
  editor.config.extensions.ignore.push("pub.local");
  editor.dirty.add("extensions");
  await session.afterValidation(() => true);
  editor.sync(builtin());
  await session.handle(
    { action: "saveGlobalRules", id: builtin().id, config: editor.payload() },
    ui,
  );
  editor.finish("global");
  editor.sync(builtin());
  expect(session.view().mergeRules).toEqual({ x: "deep" });
  expect(editor.settingsFields.values.ignore).toBe("[");
  expect(editor.config.extensions.ignore).toEqual(["pub.local"]);
  expect(await f.get("Default")).toEqual({
    "profileCombination.global.settings": { mergeRules: { x: "deep" } },
  });
  editor.finish("settings");
  editor.sync(builtin());
  expect(editor.canSync("settings")).toBe(true);
  expect(editor.canSync("extensions")).toBe(false);
  editor.globalFields!.values.mergeRules = "{";
  editor.dirty.add("global");
  editor.finish("global");
  editor.sync(builtin());
  expect(editor.globalFields!.values.mergeRules).toBe('{"x":"deep",}');
});

test("the empty-scope warning follows the current JSONC and Keep managing switch", async () => {
  const f = await fixture({ Work: sources() });
  const editor = new Drafts();
  editor.sync(work((await Session.start(f.env)).view()));
  const { values } = editor.settingsFields;
  expect(editor.clearsSettings()).toBe(false);
  values.remove = '["font",]';
  expect(editor.clearsSettings()).toBe(true);
  values.override = '{"word":false,}';
  expect(editor.clearsSettings()).toBe(false);
  values.remove = "  ";
  values.override = "  ";
  expect(editor.clearsSettings()).toBe(false);
  editor.empty.settings = true;
  expect(editor.clearsSettings()).toBe(true);
  values.override = "{";
  expect(editor.clearsSettings()).toBe(false);
});
test("the list uses current sources before a first apply and restores inherited rows on clearing local rules", async () => {
  const f = await fixture({
    Base: root,
    Work: {
      "profileCombination.sources": [source("Base", false, true)],
      [ext]: { remove: ["dev.base"], ignore: ["dev.ignore"] },
    },
  });
  await f.installed("Base", ["dev.base", "dev.missing"]);
  await f.installed("Work", ["dev.base", "dev.extra"]);
  const view = (await Session.start(f.env)).view();
  const rules = work(view).config.extensions;
  const row = (id: string) => inventory(view).rows.find((r) => r.id === id);
  expect(row("dev.base")).toMatchObject({ group: "Remove", status: "To remove" });
  expect(row("dev.extra")).toMatchObject({ status: "Pending", group: "Awaiting checks" });
  expect(row("dev.missing")).toMatchObject({
    status: "Missing",
    group: "Inherit",
    origin: "From Base",
  });
  expect(row("dev.ignore")).toMatchObject({ group: "Ignore", status: "" });
  moveRules(rules, new Set(["dev.missing"]), "ignore");
  moveRules(rules, new Set(["dev.base"]), "clear");
  expect(row("dev.base")).toMatchObject({ status: "", group: "Inherit", origin: "From Base" });
  expect(row("dev.extra")).toMatchObject({ status: "Extra", group: "Extra" });
  moveRules(rules, new Set(["dev.extra"]), "install");
  expect(row("dev.extra")).toMatchObject({ status: "", group: "Install" });
  expect(inventory(view).differences).toBe(0);
});
test("installed dependency and pack members follow their introducing group and removal contradictions are marked", async () => {
  const f = await fixture({
    Base: root,
    Work: { "profileCombination.sources": [source("Base", false, true)] },
  });
  await f.installed("Base", ["dev.pack"]);
  await f.installed("Work", ["dev.pack", "dev.member", "dev.dep"]);
  for (const [name, extra] of [
    ["pack", { extensionPack: ["dev.member"] }],
    ["member", { extensionDependencies: ["dev.dep"] }],
  ] as const)
    await writeFile(
      join(f.extensions, "dev." + name + "-1", "package.json"),
      JSON.stringify({ name, publisher: "dev", version: "1", ...extra }),
    );
  const view = (await Session.start(f.env)).view();
  const rules = work(view).config.extensions;
  expect(inventory(view).rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "dev.member", origin: "Member of dev.pack", group: "Inherit" }),
      expect.objectContaining({
        id: "dev.dep",
        origin: "Required by dev.member",
        group: "Inherit",
      }),
    ]),
  );
  moveRules(rules, new Set(["dev.pack"]), "install");
  expect(inventory(view).rows.every((r) => r.group === "Install")).toBe(true);
  const moves = ruleMoves(rules, new Set(["dev.pack", "dev.dep"]), false);
  expect(moves.get("install")).toEqual(new Set(["dev.dep"]));
  expect(moves.get("clear")).toEqual(new Set(["dev.pack"]));
  moveRules(rules, new Set(["dev.dep"]), "remove");
  expect(inventory(view).rows.find((r) => r.id === "dev.dep")).toMatchObject({ status: "Blocked" });
});
test("global, manual and unmanaged installations do not count as removals", async () => {
  const f = await fixture({ Work: sources() });
  await f.installed("Default", ["dev.all"], true);
  await f.installed("Work", ["dev.local", "dev.vsix"]);
  const path = join(f.profile("Work"), "extensions.json");
  const rows = JSON.parse(await readFile(path, "utf8"));
  rows[1].metadata.source = "vsix";
  await writeFile(path, JSON.stringify(rows));
  const result = inventory((await Session.start(f.env)).view());
  expect(result.rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "dev.all", group: "Protected" }),
      expect.objectContaining({ id: "dev.vsix", group: "Protected" }),
      expect.objectContaining({ id: "dev.local", group: "Unmanaged" }),
    ]),
  );
  expect(result.differences).toBe(0);
  const editor = new Drafts();
  editor.selectedExtensions = new Set(["dev.local", "dev.all", "dev.vsix", "dev.gone"]);
  editor.retainSelectable(result.rows);
  expect([...editor.selectedExtensions]).toEqual(["dev.local"]);
});
test("global coverage leaves one protected installation and a separate local rule until sharing ends", async () => {
  const f = await fixture({
    Default: { "profileCombination.global.extensions": { ignore: ["dev.skip"] } },
    Work: { ...sources(), [ext]: { install: ["dev.tool"], ignore: ["dev.all", "dev.skip"] } },
  });
  await f.installed("Default", ["dev.tool", "dev.all"], true);
  const view = (await Session.start(f.env)).view();
  const result = inventory(view);
  expect(result.rows.map((row) => row.group)).toEqual(["Protected", "Protected", "Protected"]);
  expect(result.protectedRules).toMatchObject([
    { id: "dev.tool", rule: "install", state: "covered", reason: "Provided globally" },
    { id: "dev.all", rule: "ignore", state: "covered", reason: "Provided globally" },
    { id: "dev.skip", rule: "ignore", state: "covered", reason: "Ignored globally" },
  ]);
  expect(result).toMatchObject({ differences: 0, missing: 0, removing: 0 });
  const editor = new Drafts();
  editor.selectedExtensions = new Set(["dev.all", "dev.skip", "dev.tool"]);
  editor.retainSelectable(result.rows);
  expect(editor.selectedExtensions.size).toBe(0);
  moveRules(work(view).config.extensions, new Set(["dev.tool"]), "clear");
  expect(inventory(view).protectedRules).toHaveLength(2);
  expect(inventory(view).rows).toContainEqual(
    expect.objectContaining({ id: "dev.tool", group: "Protected" }),
  );
  await f.installed("Default", []);
  await f.put("Default", {});
  const resumed = inventory((await Session.start(f.env)).view());
  expect(resumed.protectedRules).toEqual([]);
  expect(resumed.rows).toMatchObject([
    { id: "dev.tool", group: "Install", status: "Missing" },
    { id: "dev.all", group: "Ignore" },
    { id: "dev.skip", group: "Ignore" },
  ]);
});
test("shared removals, ignored requirements, manual installs and built-ins are not global duplicates", async () => {
  const f = await fixture({
    Default: { "profileCombination.global.extensions": { ignore: ["dev.skip"] } },
    Work: {
      ...sources(),
      [ext]: { install: ["dev.skip", "dev.local", "dev.builtin"], remove: ["dev.all"] },
    },
  });
  await f.installed("Default", ["dev.all", "dev.builtin"]);
  await f.installed("Work", ["dev.local"]);
  const shared = join(f.extensions, "extensions.json");
  const entries = JSON.parse(await readFile(shared, "utf8"));
  entries[0].metadata.isApplicationScoped = true;
  entries[1].metadata.isBuiltin = true;
  await writeFile(shared, JSON.stringify(entries));
  const manual = join(f.profile("Work"), "extensions.json");
  const local = JSON.parse(await readFile(manual, "utf8"));
  local[0].metadata.source = "vsix";
  await writeFile(manual, JSON.stringify(local));
  const view = (await Session.start(f.env)).view();
  expect(inventory(view).protectedRules).toMatchObject([
    { id: "dev.skip", state: "conflict" },
    { id: "dev.local", state: "protected", reason: "Local installation" },
    { id: "dev.builtin", state: "protected", reason: "Protected by VS Code" },
    { id: "dev.all", state: "conflict" },
  ]);
  expect(work(view).ruleIssues).toHaveLength(2);
});
test("mixed selections change only the counted IDs and preserve existing rule order", () => {
  const rules = {
    install: ["dev.first", "dev.second", "dev.third"],
    remove: ["dev.old", "dev.other"],
    ignore: ["dev.local"],
  };
  const selected = new Set(["dev.third", "dev.first", "dev.old", "dev.new", "dev.local"]);
  const moves = ruleMoves(rules, selected, false);
  expect([...moves].map(([to, ids]) => [to, ids.size])).toEqual([
    ["install", 3],
    ["remove", 4],
    ["ignore", 4],
    ["clear", 4],
  ]);
  moveRules(rules, moves.get("install")!, "install");
  expect(rules).toEqual({
    install: ["dev.first", "dev.second", "dev.third", "dev.old", "dev.new", "dev.local"],
    remove: ["dev.other"],
    ignore: [],
  });
  const next = ruleMoves(rules, selected, false);
  expect(next.has("install")).toBe(false);
  moveRules(rules, next.get("clear")!, "clear");
  expect(rules).toEqual({ install: ["dev.second"], remove: ["dev.other"], ignore: [] });
  expect(ruleMoves(rules, selected, false).has("clear")).toBe(false);
});
test("root selections can only ignore or clear explicit local rules", () => {
  const rules = { install: [], remove: [], ignore: ["dev.local"] };
  expect(ruleMoves(rules, new Set(), true).size).toBe(0);
  const selected = new Set(["dev.local", "dev.first"]);
  const moves = ruleMoves(rules, selected, true);
  expect([...moves.keys()]).toEqual(["ignore", "clear"]);
  expect(moves.get("ignore")).toEqual(new Set(["dev.first"]));
  expect(moves.get("clear")).toEqual(new Set(["dev.local"]));
  moveRules(rules, moves.get("ignore")!, "ignore");
  expect([...ruleMoves(rules, selected, true).keys()]).toEqual(["clear"]);
});
test("checking extensions does not edit a draft and survives unrelated saves and filters", async () => {
  const f = await fixture({ Work: { ...sources(), [ext]: { install: ["dev.first"] } } });
  const view = (await Session.start(f.env)).view();
  const editor = new Drafts();
  editor.sync(work(view));
  editor.tab = "extensions";
  const saved = structuredClone(editor.payload());
  editor.selectedExtensions.add("dev.first");
  editor.search = "other";
  editor.differences = true;
  editor.tab = "settings";
  editor.finish("settings");
  editor.sync(work(view));
  editor.tab = "extensions";
  editor.retainSelectable(inventory(view).rows);
  expect([...editor.selectedExtensions]).toEqual(["dev.first"]);
  expect(editor.canSync("extensions")).toBe(true);
  expect(editor.payload()).toEqual(saved);
  editor.finish("extensions");
  expect(editor.selectedExtensions.size).toBe(0);
});
test("unresolved sources never turn installed tools into confirmed extras", async () => {
  const f = await fixture({
    Work: { "profileCombination.sources": [source("Lost", false, true)] },
  });
  await f.installed("Work", ["dev.one"]);
  const view = (await Session.start(f.env)).view();
  expect(work(view).inventory.error).toContain("Lost");
  expect(inventory(view)).toMatchObject({
    rows: [{ id: "dev.one", status: "Pending" }],
    removing: 0,
  });
});
