const assert = require("node:assert/strict");
const vscode = require("vscode");

/** @param {() => boolean} predicate */
async function eventually(predicate) {
  for (let i = 0; i < 160; i++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail("Timed out waiting for " + predicate.toString());
}

function openUserSettings() {
  // Keep the native editor result in the workbench. It cannot be serialized
  // through the 1.100 extension host command bridge.
  return vscode.commands.executeCommand("runCommands", {
    commands: ["workbench.action.openSettingsJson"],
  });
}

suite("Profile Combination", () => {
  test("opening user settings activates the extension and scopes title actions to profile files", async () => {
    const { join } = require("node:path");
    const extension = vscode.extensions.getExtension("inaku-Gyan.profile-combination");
    assert.ok(extension, "The extension must be discoverable before activation");
    // VS Code may have requested JSONC language features during startup.
    assert.ok(extension.packageJSON.activationEvents.includes("onLanguage:jsonc"));
    if (extension.isActive) assert.equal(extension.exports.session(), undefined);
    await openUserSettings();
    await eventually(() => extension.isActive);
    const api = extension.exports;
    const { user } = await api.environment();
    const current = vscode.window.activeTextEditor?.document.uri;
    assert.ok(current);
    assert.equal(current.fsPath, join(user, "profiles", "bb22", "settings.json"));
    await eventually(() => api.settingsFiles().includes(current.toString()));
    const base = vscode.Uri.file(join(user, "profiles", "aa11", "settings.json"));
    await vscode.window.showTextDocument(base, {
      viewColumn: vscode.ViewColumn.Beside,
      preview: false,
    });
    await eventually(() => api.settingsFiles().includes(base.toString()));
    assert.ok(api.settingsFiles().includes(current.toString()));
    const other = vscode.Uri.file(join(user, ".vscode", "settings.json")).with({
      scheme: "untitled",
    });
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(other));
    await vscode.commands.executeCommand("profileCombination.manageSettings", other);
    assert.equal(api.session(), undefined);
    await vscode.commands.executeCommand("profileCombination.manageSettings", base);
    await eventually(() => api.ready());
    assert.ok(api.session());
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    await eventually(() => api.session() === undefined && api.settingsFiles().length === 0);
  });

  test("the manager loads again after closing during startup or just after ready", async () => {
    const extension = vscode.extensions.getExtension("inaku-Gyan.profile-combination");
    assert.ok(extension);
    const api = await extension.activate();
    const open = () => vscode.commands.executeCommand("profileCombination.manage");
    const close = async () => {
      await vscode.commands.executeCommand("workbench.action.closeAllEditors");
      await eventually(() => api.session() === undefined);
      assert.equal(api.ready(), false);
    };
    await open();
    try {
      // Close the first panel immediately, then close twice just after the script starts.
      for (let i = 0; i < 3; i++) {
        const previous = api.session();
        assert.ok(previous);
        await close();
        await open();
        assert.ok(api.session());
        assert.notEqual(api.session(), previous);
        await eventually(() => api.ready());
      }
    } finally {
      await close();
    }
  });

  test("configuration validation remains available independently of the manager", async () => {
    const result = await vscode.commands.executeCommand("profileCombination.validate");
    assert.ok((await vscode.commands.getCommands()).includes("workbench.actions.view.problems"));
    assert.deepEqual(result, { checked: 3, errors: 0, warnings: 0, blockers: 0 });
  });
});

suite("Settings editor language service", () => {
  test("compares unsaved entries, rechecks sources and separates warnings from validation", async () => {
    const { join } = require("node:path");
    const { readFile, writeFile } = require("node:fs/promises");
    const api = await vscode.extensions.getExtension("inaku-Gyan.profile-combination")?.activate();
    const env = await api.environment();
    assert.match(env.user, /isolated-[^/\\]+[/\\]user-data[/\\]User$/);
    const flag = "profileCombination.enableLanguageService";
    assert.ok(env.application.includes(flag));
    const base = join(env.user, "profiles", "aa11", "settings.json");
    const before = await readFile(base, "utf8");
    const file = join(env.user, "profiles", "bb22", "settings.json");
    const original = await readFile(file, "utf8");
    const config = () => vscode.workspace.getConfiguration();
    assert.equal(config().get(flag), true);
    await openUserSettings();
    const editor = vscode.window.activeTextEditor;
    assert.ok(editor);
    const doc = editor.document;
    const uri = doc.uri;
    const warnings = () =>
      vscode.languages
        .getDiagnostics(uri)
        .filter((d) => d.source === "Profile Combination · Settings");
    const hover = async (/** @type {string} */ name) => {
      const position = doc.positionAt(doc.getText().indexOf(name));
      /** @type {vscode.Hover[]} */
      const all = await vscode.commands.executeCommand(
        "vscode.executeHoverProvider",
        uri,
        position,
      );
      return all
        .flatMap((h) => h.contents)
        .map((c) => (typeof c === "string" ? c : c.value))
        .filter((s) => s.includes("**Profile Combination**"))
        .join(" ");
    };
    const replace = async (/** @type {string} */ text) => {
      const range = new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length));
      assert.ok(await editor.edit((edits) => edits.replace(range, text)));
    };
    const validate = () => vscode.commands.executeCommand("profileCombination.validate");
    try {
      await eventually(() => warnings().some((d) => d.message.includes("editor.fontSize")));
      assert.equal(doc.getText(warnings()[0]?.range), "{");
      const value = {
        ...JSON.parse(original),
        "editor.fontSize": 17,
        "editor.tabSize": 4,
        "profileCombination.settings": { override: { "editor.tabSize": 4 } },
      };
      await replace(JSON.stringify(value, null, 2));
      await eventually(() => warnings().some((d) => doc.getText(d.range) === '"editor.fontSize"'));
      assert.equal(warnings().length, 1);
      assert.equal(warnings()[0]?.severity, vscode.DiagnosticSeverity.Warning);
      assert.match(
        await hover("editor.fontSize"),
        /Inherited from Base[\s\S]+Differs[\s\S]+Work ← Base[\s\S]+unsaved/,
      );
      assert.match(await hover("17"), /Inherited from Base/);
      assert.match(await hover("editor.tabSize"), /Local override[\s\S]+Matches/);
      assert.match(await hover("4\n    }"), /Local override/);
      assert.equal(await hover("profileCombination.sources"), "");
      await writeFile(base, JSON.stringify({ ...JSON.parse(before), "editor.fontSize": 17 }));
      await eventually(() => warnings().length === 0);
      assert.match(await hover("editor.fontSize"), /Matches/);
      await writeFile(base, before);
      await eventually(() => warnings().length === 1);
      assert.deepEqual(await validate(), { checked: 3, errors: 0, warnings: 0, blockers: 1 });
      assert.equal(warnings().length, 1);

      await config().update(flag, false, vscode.ConfigurationTarget.Global);
      await eventually(() => !config().get(flag) && warnings().length === 0);
      assert.equal(await hover("editor.fontSize"), "");
      assert.ok(api.settingsFiles().includes(uri.toString()));
      assert.deepEqual(await validate(), { checked: 3, errors: 0, warnings: 0, blockers: 1 });
      assert.equal(warnings().length, 0);
      await config().update(flag, undefined, vscode.ConfigurationTarget.Global);
      await eventually(() => warnings().length === 1);
      assert.match(await hover("editor.fontSize"), /Differs/);
      await replace('{"profileCombination.sources": [');
      await eventually(() => warnings().length === 0);
      assert.equal(await hover("profileCombination.sources"), "");
      assert.equal(await readFile(file, "utf8"), original);
      await replace(original);
      await eventually(() => warnings().length === 1);
    } finally {
      if (!config().get(flag))
        await config().update(flag, undefined, vscode.ConfigurationTarget.Global);
      await writeFile(base, before);
      await vscode.window.showTextDocument(doc);
      await vscode.commands.executeCommand("workbench.action.files.revert");
      await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
    }
    await eventually(() => warnings().length === 0);
  });
});

suite("Configuration diagnostics", () => {
  test("checks unsaved JSON, locates all issues and invalidates stale diagnostics without saving", async () => {
    const { readFile } = require("node:fs/promises");
    const { join } = require("node:path");
    const extension = vscode.extensions.getExtension("inaku-Gyan.profile-combination");
    assert.ok(extension);
    const env = await (await extension.activate()).environment();
    const path = join(env.user, "profiles", "aa11", "settings.json");
    const uri = vscode.Uri.file(path);
    const original = await readFile(path, "utf8");
    const doc = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(doc);
    const diagnostics = () =>
      vscode.languages.getDiagnostics(uri).filter((d) => d.source === "Profile Combination");
    const validate = () => vscode.commands.executeCommand("profileCombination.validate");
    const edit = async (/** @type {string} */ text) => {
      const range = new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length));
      assert.ok(await editor.edit((e) => e.replace(range, text)));
    };
    try {
      await edit(
        JSON.stringify(
          {
            "profileCombination.sorces": [],
            "profileCombination.settings": {
              ignore: [["files.exclude", "**/tmp"]],
              remove: ["files.exclude"],
            },
            "profileCombination.sources": [
              { profile: "Missing A", settings: true, extensions: false },
              { profile: "Missing B", settings: false, extensions: true },
            ],
          },
          null,
          2,
        ),
      );
      assert.ok(doc.isDirty);
      assert.deepEqual(await validate(), { checked: 3, errors: 4, warnings: 0, blockers: 1 });
      const issues = diagnostics();
      assert.equal(issues.length, 5);
      const locations = issues
        .filter((d) => d.severity === vscode.DiagnosticSeverity.Error)
        .map((d) => doc.getText(d.range));
      assert.deepEqual(locations.sort(), [
        '"Missing A"',
        '"Missing B"',
        '"files.exclude"',
        '"profileCombination.sorces"',
      ]);
      assert.ok(issues.some((d) => d.code === "sync" && d.message.includes("Unsaved")));
      assert.ok(issues.some((d) => doc.getText(d.range) === '"profileCombination.sorces"'));
      assert.equal(await readFile(path, "utf8"), original);
      await edit('{"profileCombination.root":true,"editor.fontSize":15}');
      assert.equal(diagnostics().length, 0);
      assert.deepEqual(await validate(), { checked: 3, errors: 0, warnings: 0, blockers: 1 });
      assert.equal(diagnostics().length, 1);
      assert.equal(await readFile(path, "utf8"), original);
    } finally {
      await vscode.commands.executeCommand("workbench.action.files.revert");
    }
    assert.equal(doc.isDirty, false);
    assert.equal(diagnostics().length, 0);
    assert.deepEqual(await validate(), { checked: 3, errors: 0, warnings: 0, blockers: 0 });
  });

  test("invalidates a report after a closed profile changes on disk", async () => {
    const { readFile, writeFile } = require("node:fs/promises");
    const { join } = require("node:path");
    const extension = vscode.extensions.getExtension("inaku-Gyan.profile-combination");
    assert.ok(extension);
    const env = await (await extension.activate()).environment();
    const path = join(env.user, "profiles", "bb22", "settings.json");
    const original = await readFile(path, "utf8");
    const uri = vscode.Uri.file(path);
    const issues = () =>
      vscode.languages.getDiagnostics(uri).filter((d) => d.source === "Profile Combination");
    try {
      await writeFile(path, '{"profileCombination.sorces":[]}');
      const report = await vscode.commands.executeCommand("profileCombination.validate");
      assert.deepEqual(report, { checked: 3, errors: 1, warnings: 0, blockers: 0 });
      assert.equal(issues().length, 1);
      // The watcher is registered asynchronously in the desktop process.
      await new Promise((resolve) => setTimeout(resolve, 300));
    } finally {
      await writeFile(path, original);
    }
    for (let i = 0; i < 100 && issues().length; i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(issues().length, 0);
  });
});

suite("Desktop profiles", () => {
  test("identifies the window profile by native ID without an open folder", async () => {
    const api = await vscode.extensions.getExtension("inaku-Gyan.profile-combination")?.activate();
    assert.equal(vscode.workspace.workspaceFolders, undefined);
    const ids = ["__default__profile__", "aa11", "bb22", "cc33"];
    assert.equal(await api.windowProfile(ids), "bb22");
    assert.equal(await api.windowProfile(ids, "aa11"), "bb22");
    assert.equal(await api.windowProfile(["__default__profile__", "aa11"]), undefined);
    const entries = await vscode.commands.executeCommand("_getAllCommands", true);
    assert.ok(Array.isArray(entries));
    const manage = entries.filter((e) => e.command === "profileCombination.manage");
    assert.equal(manage.length, 1);
    assert.match(manage[0].precondition, /currentProfile not in/);
  });

  test("the manager previews downstream changes and imports only the selected settings", async () => {
    const { readFile, writeFile } = require("node:fs/promises");
    const { join } = require("node:path");
    const extension = vscode.extensions.getExtension("inaku-Gyan.profile-combination");
    assert.ok(extension);
    await vscode.commands.executeCommand("profileCombination.manage");
    const api = extension.exports;
    assert.ok(api.session(), "Manage Profiles must open a session.");
    await eventually(() => api.ready());
    /** @type {import("../../src/review.js").View} */
    const managed = api.session().view();
    assert.deepEqual(
      managed.profiles.map((p) => [p.name, p.icon]),
      [
        ["Default", undefined],
        ["Base", "rocket"],
        ["Work", "terminal-linux"],
      ],
    );
    assert.deepEqual(
      managed.unmanaged.map((p) => [p.name, p.icon]),
      [["Scratch", "book"]],
    );
    assert.deepEqual(managed.tree.edges, [
      { source: "aa11", target: "bb22", order: 1, settings: true, extensions: false },
    ]);
    assert.ok((await vscode.commands.getCommands()).includes("extension.open"));
    const env = await api.environment();
    assert.match(env.user, /isolated-[^/\\]+[/\\]user-data[/\\]User$/);
    assert.ok(env.application.includes("extensions.autoUpdate"));
    const ui = { confirm: async () => true, reviewSettings: async () => true };
    const file = (id = "bb22") => join(env.user, "profiles", id, "settings.json");
    const current = async (id = "bb22") => JSON.parse(await readFile(file(id), "utf8"));
    const session = api.session();
    const view = session.view();
    const commands = await vscode.commands.getCommands();
    for (const name of ["apply", "import", "showCliGuide"])
      assert.ok(!commands.includes("profileCombination." + name));
    assert.equal(api.handler, undefined);
    await vscode.commands.executeCommand("profileCombination.manage");
    assert.deepEqual(await vscode.commands.executeCommand("profileCombination.validate"), {
      checked: 3,
      errors: 0,
      warnings: 0,
      blockers: 0,
    });
    assert.equal(api.session(), session);
    assert.deepEqual(session.view(), view);
    assert.equal(view.plans[0]?.name, "Work", JSON.stringify(view));
    assert.equal(view.plans[0].rows.length, 1);
    await session.handle({ action: "preview", id: "aa11", resource: "settings" }, ui);
    assert.equal(session.view().ready, 1);
    assert.equal((await current())["editor.fontSize"], undefined);
    await session.handle({ action: "apply", planId: session.view().planId }, ui);
    assert.equal((await current())["editor.fontSize"], 14);
    assert.equal((await current())["extensions.autoUpdate"], undefined);
    assert.equal((await current("aa11"))["profileCombination.state"], undefined);
    await writeFile(file(), JSON.stringify({ ...(await current()), "editor.tabSize": 3 }));
    await session.handle({ action: "refresh" }, ui);
    await session.handle({ action: "importSettings", id: "bb22" }, ui);
    assert.deepEqual((await current())["profileCombination.settings"], {
      override: { "editor.tabSize": 3 },
    });
    for (const [id, size] of [
      ["aa11", 16],
      ["bb22", 18],
    ]) {
      await writeFile(
        file(String(id)),
        JSON.stringify({ ...(await current(String(id))), "editor.fontSize": size }),
      );
    }
    await session.handle({ action: "refresh" }, ui);
    await session.handle({ action: "importSettings", id: "bb22" }, ui);
    assert.equal((await current())["editor.fontSize"], 18);
    assert.equal((await current("aa11"))["editor.fontSize"], 16);
    assert.equal((await current())["profileCombination.settings"].override["editor.fontSize"], 18);
    assert.deepEqual(await current("cc33"), { "editor.tabSize": 3 });
  });

  test("starting and stopping management preserves local settings and checks unsaved editors", async () => {
    const { readFile } = require("node:fs/promises");
    const { join } = require("node:path");
    const api = await vscode.extensions.getExtension("inaku-Gyan.profile-combination")?.activate();
    await vscode.commands.executeCommand("profileCombination.manage");
    const env = await api.environment();
    assert.match(env.user, /isolated-[^/\\]+[/\\]user-data[/\\]User$/);
    const id = "cc33";
    const path = join(env.user, "profiles", id, "settings.json");
    const read = async () => JSON.parse(await readFile(path, "utf8"));
    const initial = await read();
    const session = api.session();
    const ui = { confirm: async () => false };
    await session.handle({ action: "refresh" }, ui);
    await session.handle({ action: "enroll", role: "target", id }, ui);
    const target = { ...initial, "profileCombination.sources": [] };
    assert.deepEqual(await read(), target);
    const stop = { action: "unmanage", id, confirmed: true };
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(path));
    const editor = await vscode.window.showTextDocument(doc);
    try {
      assert.ok(
        await editor.edit((edits) => edits.insert(new vscode.Position(0, 0), "// draft\n")),
      );
      await assert.rejects(session.handle(stop, ui), /pending/i);
      assert.deepEqual(await read(), target);
      assert.ok(doc.isDirty);
    } finally {
      await vscode.commands.executeCommand("workbench.action.files.revert");
      await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
    }
    await session.handle(stop, ui);
    assert.deepEqual(await read(), initial);
    assert.equal(session.view().unmanaged[0]?.id, id);
    await assert.rejects(session.handle({ ...stop, id: "aa11" }, ui), /Work/);
  });
});

suite("Resource rules in a desktop host", () => {
  test("Default saves global JSONC from another profile without changing the target", async () => {
    const { readFile, writeFile, unlink } = require("node:fs/promises");
    const { join } = require("node:path");
    const api = await vscode.extensions.getExtension("inaku-Gyan.profile-combination")?.activate();
    const env = await api.environment();
    assert.match(env.user, /isolated-[^/\\]+[/\\]user-data[/\\]User$/);
    const path = join(env.user, "settings.json");
    const work = join(env.user, "profiles", "bb22", "settings.json");
    const original = await readFile(path, "utf8").catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    const before = await readFile(work, "utf8");
    await vscode.commands.executeCommand("profileCombination.manage");
    const panel = api.session();
    const ui = { confirm: async () => false };
    await panel.handle({ action: "refresh" }, ui);
    const base = () =>
      panel.view().profiles.find((/** @type {{ builtin: boolean }} */ p) => p.builtin);
    const values = {
      settingsIgnore: '[/* editor */"editor.minimap.enabled",]',
      extensionsIgnore: '["example.local"]',
      mergeRules: '{"files.associations":"replace",}',
    };
    try {
      const config = { ...base().globalFields, values };
      await assert.rejects(
        panel.handle({ action: "saveGlobalRules", id: "bb22", config }, ui),
        /Default/,
      );
      await panel.handle({ action: "saveGlobalRules", id: base().id, config }, ui);
      assert.deepEqual(base().globalFields.values, values);
      assert.match(await readFile(path, "utf8"), /\/\* editor \*\//);
      assert.equal(await readFile(work, "utf8"), before);
      assert.deepEqual(await vscode.commands.executeCommand("profileCombination.validate"), {
        checked: 3,
        errors: 0,
        warnings: 0,
        blockers: 0,
      });
    } finally {
      if (original === undefined)
        await unlink(path).catch((error) => {
          if (error.code !== "ENOENT") throw error;
        });
      else await writeFile(path, original);
      await panel.handle({ action: "refresh" }, ui);
    }
  });

  test("the host separates application keys and preserves ignored settings through apply and import", async () => {
    const { readFile, writeFile } = require("node:fs/promises");
    const { join } = require("node:path");
    const extension = vscode.extensions.getExtension("inaku-Gyan.profile-combination");
    assert.ok(extension);
    const api = await extension.activate();
    const env = await api.environment();
    assert.match(env.user, /isolated-[^/\\]+[/\\]user-data[/\\]User$/);
    const prefix = "profileCombination.";
    for (const resource of ["settings", "extensions"]) {
      assert.ok(env.application.includes(prefix + "global." + resource));
      assert.ok(!env.application.includes(prefix + resource));
    }
    const registered = await env.readApplication();
    assert.ok(registered.includes("security.workspace.trust.untrustedFiles"));
    assert.ok(registered.includes("settingsSync.ignoredSettings"));
    assert.ok(registered.includes("settingsSync.ignoredExtensions"));
    assert.ok(registered.includes("window.newWindowProfile"));
    assert.ok(!registered.includes("editor.fontSize"));
    if (process.platform === "win32") {
      assert.ok(registered.includes("security.allowedUNCHosts"));
      assert.ok(registered.includes("security.restrictUNCAccess"));
    }
    const base = join(env.user, "profiles", "aa11", "settings.json");
    const work = join(env.user, "profiles", "bb22", "settings.json");
    const originals = await Promise.all([readFile(base, "utf8"), readFile(work, "utf8")]);
    const current = async () => JSON.parse(await readFile(work, "utf8"));
    const key = "editor.minimap.enabled";
    const appKey = "settingsSync.ignoredExtensions";
    try {
      await writeFile(
        base,
        JSON.stringify({
          "profileCombination.root": true,
          [key]: false,
          [appKey]: ["example.base"],
          "editor.fontSize": 14,
        }),
      );
      await writeFile(
        work,
        JSON.stringify({
          [key]: true,
          [appKey]: ["example.work"],
          [prefix + "sources"]: [{ profile: "Base", settings: true, extensions: false }],
        }),
      );
      const panel = api.session();
      const ui = { confirm: async () => true, reviewSettings: async () => true };
      await panel.handle({ action: "refresh" }, ui);
      await panel.handle(
        {
          action: "save",
          id: "bb22",
          part: "settings",
          config: {
            version: panel
              .view()
              .profiles.find((/** @type {{ id: string }} */ p) => p.id === "bb22").settingsFields
              .version,
            values: { override: "{}", ignore: JSON.stringify([key]), remove: "[]" },
            keep: false,
          },
        },
        ui,
      );
      await panel.handle({ action: "applySettings", id: "bb22" }, ui);
      const saved = await current();
      assert.deepEqual(saved[prefix + "settings"], { ignore: [key] });
      assert.deepEqual(saved[appKey], ["example.work"]);
      assert.equal(saved[key], true);
      assert.equal(saved["editor.fontSize"], 14);
      delete saved[key];
      await writeFile(work, JSON.stringify({ ...saved, "editor.fontSize": 18 }));
      await panel.handle({ action: "refresh" }, ui);
      await panel.handle({ action: "importSettings", id: "bb22" }, ui);
      await panel.handle({ action: "applySettings", id: "bb22" }, ui);
      assert.equal((await current())[key], undefined);
      assert.equal((await current())["editor.fontSize"], 18);
      assert.deepEqual((await current())[appKey], ["example.work"]);
      assert.deepEqual((await current())[prefix + "settings"].override, { "editor.fontSize": 18 });
      assert.deepEqual(await vscode.commands.executeCommand("profileCombination.validate"), {
        checked: 3,
        errors: 0,
        warnings: 0,
        blockers: 0,
      });
    } finally {
      await Promise.all([writeFile(base, originals[0]), writeFile(work, originals[1])]);
    }
  });
});

suite("Desktop extension CLI", () => {
  test("apply protects a local VSIX while the native CLI targets only its named profile", async () => {
    const { mkdir, readFile, writeFile } = require("node:fs/promises");
    const { join } = require("node:path");
    const { pathToFileURL } = require("node:url");
    const extension = vscode.extensions.getExtension("inaku-Gyan.profile-combination");
    assert.ok(extension);
    const env = await (await extension.activate()).environment();
    assert.match(env.extensions, /isolated-[^/\\]+[/\\]extensions$/);
    const id = "fixture.offline",
      version = "1.0.0",
      relativeLocation = id + "-" + version;
    const folder = join(env.extensions, relativeLocation);
    await mkdir(folder);
    await writeFile(
      join(folder, "package.json"),
      JSON.stringify({
        name: "offline",
        publisher: "fixture",
        version,
        engines: { vscode: "^1.100.0" },
      }),
    );
    const record = {
      identifier: { id },
      version,
      relativeLocation,
      location: { scheme: "file", path: pathToFileURL(folder).pathname },
      metadata: { source: "vsix" },
    };
    const userFile = join(env.user, "profiles", "bb22", "extensions.json");
    const baseFile = join(env.extensions, "extensions.json");
    for (const path of [userFile, baseFile]) await writeFile(path, JSON.stringify([record]));
    const settingsPath = join(env.user, "profiles", "bb22", "settings.json");
    const previous = await readFile(settingsPath, "utf8");
    try {
      await writeFile(
        settingsPath,
        JSON.stringify({ "profileCombination.extensions": { install: [] } }),
      );
      await vscode.commands.executeCommand("profileCombination.manage");
      const session = extension.exports.session();
      await session.handle({ action: "refresh" }, {});
      await session.handle({ action: "applyExtensions", id: "bb22" }, {});
      assert.ok(session.view().results.every((/** @type {{ok: boolean}} */ r) => r.ok));
      assert.equal(JSON.parse(await readFile(userFile, "utf8"))[0].identifier.id, id);
    } finally {
      await writeFile(settingsPath, previous);
    }
    await env.run(
      { name: "Work", id: "bb22", sharedSettings: false, sharedExtensions: false, problems: [] },
      { id },
    );
    assert.deepEqual(JSON.parse(await readFile(userFile, "utf8")), []);
    assert.equal(JSON.parse(await readFile(baseFile, "utf8"))[0].identifier.id, id);
  });
});

suite("Profile settings review", () => {
  test("one read-only JSONC tab follows the selected section and saved settings", async () => {
    const { readFile, writeFile, unlink } = require("node:fs/promises");
    const { join } = require("node:path");
    const api = await vscode.extensions.getExtension("inaku-Gyan.profile-combination")?.activate();
    await vscode.commands.executeCommand("profileCombination.manage");
    const env = await api.environment();
    assert.match(env.user, /isolated-[^/\\]+[/\\]user-data[/\\]User$/);
    const file = join(env.user, "settings.json");
    const original = await readFile(file, "utf8").catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    const session = api.session();
    const refresh = () => session.handle({ action: "refresh" }, {});
    const tabs = vscode.window.tabGroups;
    const references = () =>
      tabs.all.flatMap((group) =>
        group.tabs.filter(
          ({ input }) =>
            input instanceof vscode.TabInputText &&
            input.uri.scheme === "profile-combination-rules",
        ),
      );
    try {
      const saved = JSON.stringify({
        "extensions.autoUpdate": false,
        mcp: { secret: "private" },
        "profileCombination.global.settings": {
          ignore: ["extensions.autoUpdate", "editor.fontSize"],
        },
        "profileCombination.settings": { ignore: ["mcp", "extensions.autoUpdate"] },
      });
      await writeFile(file, saved);
      await refresh();
      assert.equal(session.view().referenceCounts.settingsIgnore.overlaps, 1);
      assert.equal(session.view().referenceCounts.ignore.overlaps, 2);
      await assert.rejects(api.showReference("../settings.json"), /Unknown settings section/);
      let uri;
      for (const [section, name] of [
        ["settingsIgnore", "globalExclusions"],
        ["mergeRules", "mergeRules"],
        ["ignore", "defaultExclusions"],
      ]) {
        await api.showReference(section);
        const editor = vscode.window.activeTextEditor;
        assert.ok(editor);
        const doc = editor.document;
        uri ??= doc.uri.toString();
        assert.equal(doc.uri.toString(), uri);
        assert.equal(doc.uri.scheme, "profile-combination-rules");
        assert.equal(doc.languageId, "jsonc");
        assert.equal(vscode.workspace.fs.isWritableFileSystem(doc.uri.scheme), undefined);
        assert.ok(doc.lineAt(editor.selection.active).text.includes('"' + name + '"'));
        assert.doesNotMatch(doc.getText(), /secret|private/);
        assert.match(doc.getText(), /"extensions\.autoUpdate".*Already protected.*application/);
        assert.equal(doc.getText().match(/Already protected/g)?.length, 3);
      }
      assert.equal(references().length, 1);
      assert.equal(await readFile(file, "utf8"), saved);
      const doc = vscode.window.activeTextEditor?.document;
      assert.ok(doc);
      const base = session
        .view()
        .profiles.find((/** @type {{ builtin: boolean }} */ p) => p.builtin);
      await session.handle(
        {
          action: "saveGlobalRules",
          id: base.id,
          config: {
            ...base.globalFields,
            values: { ...base.globalFields.values, mergeRules: '{"files.exclude":"replace"}' },
          },
        },
        {},
      );
      const waitFor = async (/** @type {RegExp} */ expected) => {
        for (let i = 0; i < 80 && !expected.test(doc.getText()); i++)
          await new Promise((resolve) => setTimeout(resolve, 25));
        assert.match(doc.getText(), expected);
      };
      await waitFor(/Saved rule uses replace/);
      await writeFile(
        file,
        JSON.stringify({ "profileCombination.settings": { ignore: ["example.local"] } }),
      );
      await refresh();
      await waitFor(/example\.local/);
      assert.doesNotMatch(doc.getText(), /Saved rule uses replace|Already protected/);
      assert.equal(doc.isDirty, false);
      assert.equal(references().length, 1);
    } finally {
      await tabs.close(references());
      if (original === undefined) await unlink(file);
      else await writeFile(file, original);
      await refresh();
    }
  });

  test("native readonly JSON diff is tied to the active review and closes on confirm or cancel", async () => {
    const api = await vscode.extensions.getExtension("inaku-Gyan.profile-combination")?.activate();
    await vscode.commands.executeCommand("profileCombination.manage");
    const tabs = vscode.window.tabGroups;
    // VS Code can publish the diff tab before the editor has taken focus.
    const activeReview = () => {
      const input = tabs.activeTabGroup.activeTab?.input;
      if (
        input instanceof vscode.TabInputTextDiff &&
        input.modified.scheme === "profile-combination-diff" &&
        vscode.window.activeTextEditor?.document.uri.toString() === input.modified.toString()
      )
        return input;
    };
    for (const action of ["close", "cancelSettings", "confirmSettings"]) {
      const result = api.reviewSettings({
        profile: "Synthetic",
        mode: action === "close" ? "import" : "apply",
        left: { font: 12 },
        right: { font: 14 },
        warnings: [],
      });
      for (let i = 0; i < 100 && !activeReview(); i++) await new Promise((r) => setTimeout(r, 50));
      const input = activeReview();
      assert.ok(input, "The settings diff must be active before " + action);
      const left = await vscode.workspace.openTextDocument(input.original);
      const right = await vscode.workspace.openTextDocument(input.modified);
      assert.equal(input.original.scheme, "profile-combination-diff");
      assert.equal(right.languageId, "json");
      assert.deepEqual(JSON.parse(left.getText()), { font: 12 });
      assert.deepEqual(JSON.parse(right.getText()), { font: 14 });
      assert.equal(vscode.workspace.fs.isWritableFileSystem(input.modified.scheme), undefined);
      if (action === "close")
        await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
      else await vscode.commands.executeCommand("profileCombination." + action);
      assert.equal(await result, action === "confirmSettings");
      assert.equal(activeReview(), undefined);
    }
  });
});
