import { join } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { test, expect } from "vite-plus/test";
import { Session, type View } from "../../src/session.js";
import { Drafts } from "../../src/ui/drafts.js";
import { extensionRows, moveRule } from "../../src/ui/extensionRows.js";
import { fixture, root, source, sources } from "./fixtures.js";

const ext = "profileCombination.extensions";
const ui = { confirm: async () => false, open: async () => {} };
const work = (view: View) => view.profiles.find((p) => p.name === "Work")!;
const inventory = (view: View) => {
  const p = work(view);
  return extensionRows(p.inventory, view.provided, p.config.extensions, p.scope.extensions);
};
test("drafts survive tab switches, discards and independent saves with invalid JSON in another tab", async () => {
  const f = await fixture({ Work: { ...sources(), [ext]: { ignore: ["dev.sample"] } } });
  const session = await Session.start(f.env);
  const editor = new Drafts();
  editor.sync(work(session.view()));
  editor.config.id = "my-work";
  editor.dirty.add("metadata");
  editor.tab = "settings";
  editor.overrides = "{";
  editor.dirty.add("settings");
  expect(() => editor.payload()).toThrow();
  editor.tab = "extensions";
  moveRule(editor.config.extensions, "dev.sample", "install");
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
  expect(editor.overrides).toBe("{");
  editor.finish("metadata");
  editor.sync(work(session.view()));
  expect(editor.config.id).toBe("");
  expect(editor.overrides).toBe("{");
  expect(editor.canSync("extensions")).toBe(true);
  expect(editor.canSync("settings")).toBe(false);
  expect((await f.get("Work"))[ext]).toMatchObject({ install: ["dev.sample"], ignore: [] });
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
  moveRule(rules, "dev.missing", "ignore");
  moveRule(rules, "dev.base", "clear");
  expect(row("dev.base")).toMatchObject({ status: "", group: "Inherit", origin: "From Base" });
  expect(row("dev.extra")).toMatchObject({ status: "Extra", group: "Extra" });
  moveRule(rules, "dev.extra", "install");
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
  moveRule(rules, "dev.pack", "install");
  expect(inventory(view).rows.every((r) => r.group === "Install")).toBe(true);
  moveRule(rules, "dev.dep", "remove");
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
