const assert = require("node:assert/strict");
const vscode = require("vscode");

suite("Profile Combination", () => {
  test("configuration validation activates the extension on demand", async () => {
    const extension = vscode.extensions.getExtension("inaku-Gyan.profile-combination");
    assert.ok(extension, "The extension must be discoverable before activation");
    assert.equal(extension.isActive, false);

    const result = await vscode.commands.executeCommand("profileCombination.validate");

    assert.equal(extension.isActive, true);
    assert.ok((await vscode.commands.getCommands()).includes("workbench.actions.view.problems"));
    assert.deepEqual(result, { checked: 3, errors: 0, warnings: 0, blockers: 0 });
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

  test("the desktop commands apply definitions and import current settings without a dialog, and open the editor for conflicts", async () => {
    const { readFile, writeFile } = require("node:fs/promises");
    const { join } = require("node:path");
    const extension = vscode.extensions.getExtension("inaku-Gyan.profile-combination");
    assert.ok(extension);
    await vscode.commands.executeCommand("profileCombination.manage");
    const api = extension.exports;
    for (let count = 0; count < 100 && !api.ready(); count++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(api.ready(), "The packaged Webview must load its script and send ready.");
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
    const ui = { confirm: async () => true };
    const file = (id = "bb22") => join(env.user, "profiles", id, "settings.json");
    const current = async (id = "bb22") => JSON.parse(await readFile(file(id), "utf8"));
    const session = api.session();
    const view = session.view();
    await vscode.commands.executeCommand("profileCombination.showCliGuide");
    assert.equal(vscode.window.activeTextEditor?.document.uri.scheme, "profile-combination-guide");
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
    await session.handle({ action: "apply" }, { confirm: async () => false });
    assert.equal((await current())["editor.fontSize"], undefined);
    const applied = await vscode.commands.executeCommand("profileCombination.apply");
    assert.ok(
      applied && typeof applied === "object" && "status" in applied && applied.status === "ok",
      JSON.stringify(applied),
    );
    assert.equal((await current())["editor.fontSize"], 14);
    assert.equal((await current())["extensions.autoUpdate"], undefined);
    assert.equal((await current("aa11"))["profileCombination.state"], undefined);
    await writeFile(file(), JSON.stringify({ ...(await current()), "editor.tabSize": 3 }));
    const imported = await vscode.commands.executeCommand("profileCombination.import");
    assert.ok(
      imported && typeof imported === "object" && "status" in imported && imported.status === "ok",
      JSON.stringify(imported),
    );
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
    const result = await vscode.commands.executeCommand("profileCombination.import");
    assert.ok(
      result && typeof result === "object" && "status" in result && result.status === "conflict",
      JSON.stringify(result),
    );
    const conflict = api.session();
    assert.equal(conflict.view().conflicts.length, 1);
    assert.equal(conflict.view().mode, "import");
    assert.equal(conflict.view().canApply, false);
    assert.deepEqual(await vscode.commands.executeCommand("profileCombination.validate"), {
      checked: 3,
      errors: 0,
      warnings: 0,
      blockers: 1,
    });
    await conflict.handle(
      {
        action: "choose",
        id: "bb22",
        key: JSON.stringify(["editor.fontSize"]),
        choice: "override",
      },
      ui,
    );
    assert.equal(conflict.view().canApply, true);
    await conflict.handle({ action: "apply" }, ui);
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

suite("Sync state upgrades", () => {
  test("an older baseline redirects Import to the manager and allows direct Apply", async () => {
    const { readFile, writeFile } = require("node:fs/promises");
    const { join } = require("node:path");
    const { deflateRawSync, inflateRawSync } = require("node:zlib");
    const extension = vscode.extensions.getExtension("inaku-Gyan.profile-combination");
    assert.ok(extension);
    const api = await extension.activate();
    const env = await api.environment();
    assert.match(env.user, /isolated-[^/\\]+[/\\]user-data[/\\]User$/);
    const path = join(env.user, "profiles", "bb22", "settings.json");
    const saved = await readFile(path, "utf8");
    const key = "profileCombination.state";
    const old = { v: 3, r: [], i: [], m: [], g: [], t: false, d: false, s: [], c: "a".repeat(43) };
    const data = {
      [key]: deflateRawSync(JSON.stringify(old)).toString("base64"),
      "profileCombination.settings": { override: { "editor.fontSize": 18 } },
      "editor.fontSize": 19,
    };
    try {
      await writeFile(path, JSON.stringify(data));
      const result = await vscode.commands.executeCommand("profileCombination.import");
      assert.ok(
        result &&
          typeof result === "object" &&
          "code" in result &&
          result.code === "importReviewRequired",
      );
      assert.equal(api.session().view().mode, "import");
      assert.match(api.session().view().warnings.join(), /v3.*first import/i);
      assert.equal(await readFile(path, "utf8"), JSON.stringify(data));
      await vscode.commands.executeCommand("profileCombination.apply");
      const next = JSON.parse(await readFile(path, "utf8"));
      assert.equal(next["editor.fontSize"], 18);
      assert.equal(JSON.parse(inflateRawSync(Buffer.from(next[key], "base64")).toString()).v, 4);
    } finally {
      await writeFile(path, saved);
    }
  });
});

suite("Resource rules in a desktop host", () => {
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
    const base = join(env.user, "profiles", "aa11", "settings.json");
    const work = join(env.user, "profiles", "bb22", "settings.json");
    const originals = await Promise.all([readFile(base, "utf8"), readFile(work, "utf8")]);
    const current = async () => JSON.parse(await readFile(work, "utf8"));
    const key = "editor.minimap.enabled";
    try {
      await writeFile(
        base,
        JSON.stringify({ "profileCombination.root": true, [key]: false, "editor.fontSize": 14 }),
      );
      await writeFile(
        work,
        JSON.stringify({
          [key]: true,
          [prefix + "sources"]: [{ profile: "Base", settings: true, extensions: false }],
        }),
      );
      const panel = api.session();
      const ui = { confirm: async () => true };
      await panel.handle({ action: "mode", mode: "import" }, ui);
      assert.equal(panel.view().pending, 0);
      await panel.handle(
        { action: "choose", id: "bb22", key: JSON.stringify([key]), choice: "ignore" },
        ui,
      );
      assert.equal(panel.view().canApply, true);
      assert.equal((await current())[prefix + "settings"], undefined);
      await panel.handle({ action: "apply" }, ui);
      await vscode.commands.executeCommand("profileCombination.apply");
      const saved = await current();
      assert.deepEqual(saved[prefix + "settings"], { ignore: [key] });
      assert.equal(saved[key], true);
      assert.equal(saved["editor.fontSize"], 14);
      delete saved[key];
      await writeFile(work, JSON.stringify({ ...saved, "editor.fontSize": 18 }));
      await vscode.commands.executeCommand("profileCombination.import");
      await vscode.commands.executeCommand("profileCombination.apply");
      assert.equal((await current())[key], undefined);
      assert.equal((await current())["editor.fontSize"], 18);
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

suite("CLI guide and request handler", () => {
  test("opens a Markdown document from the content provider without a workspace file", async () => {
    const extension = vscode.extensions.getExtension("inaku-Gyan.profile-combination");
    assert.ok(extension);
    const env = await (await extension.activate()).environment();
    await vscode.commands.executeCommand("profileCombination.showCliGuide");
    const doc = vscode.window.activeTextEditor?.document;
    assert.ok(doc);
    assert.equal(doc.uri.scheme, "profile-combination-guide");
    assert.equal(doc.languageId, "markdown");
    assert.equal(doc.isDirty, false);
    assert.ok(doc.getText().includes(env.storage));
    assert.ok(doc.getText().includes("code --open-url"));
    assert.ok(doc.getText().includes("powershell.exe"));
    await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
  });
  test("valid terminal operations return structured files without opening a preview", async () => {
    const { mkdir, writeFile, readFile } = require("node:fs/promises");
    const { randomUUID } = require("node:crypto");
    const { join } = require("node:path");
    const extension = vscode.extensions.getExtension("inaku-Gyan.profile-combination");
    assert.ok(extension);
    const api = await extension.activate(),
      env = await api.environment(),
      session = api.session();
    assert.match(env.user, /isolated-/);
    for (const op of ["validate", "apply", "import"]) {
      const id = randomUUID(),
        dir = join(env.storage, "cli", "v1", id);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "request.json"), JSON.stringify({ op }));
      const link = vscode.Uri.parse(
        vscode.env.uriScheme + "://inaku-gyan.profile-combination/request/" + id,
      );
      await api.handler.handleUri(link);
      const result = JSON.parse(await readFile(join(dir, "response.json"), "utf8"));
      assert.equal(result.id, id);
      assert.equal(result.status, "ok", JSON.stringify(result));
      assert.equal(api.session(), session);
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
      const result = await vscode.commands.executeCommand("profileCombination.apply");
      assert.ok(
        result && typeof result === "object" && "status" in result && result.status === "ok",
        JSON.stringify(result),
      );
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
