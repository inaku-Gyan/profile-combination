const assert = require("node:assert/strict");
const vscode = require("vscode");

suite("Profile Combination", () => {
  test("the self-check command activates the extension on demand", async () => {
    const extension = vscode.extensions.getExtension("inaku-Gyan.profile-combination");
    assert.ok(extension, "The extension must be discoverable before activation");
    assert.equal(extension.isActive, false);

    const message = await vscode.commands.executeCommand("profileCombination.selfCheck");

    assert.equal(extension.isActive, true);
    assert.equal(message, `Profile Combination is running in VS Code ${vscode.version}.`);
  });
});

suite("Desktop profiles", () => {
  test("commands open one editor. Isolated host reads, confirms, syncs and restores two profiles", async () => {
    const { readFile, writeFile } = require("node:fs/promises");
    const { join } = require("node:path");
    const extension = vscode.extensions.getExtension("inaku-Gyan.profile-combination");
    assert.ok(extension);
    await vscode.commands.executeCommand("profileCombination.manage");
    const api = extension.exports;
    for (let count = 0; count < 100 && !api.ready(); count++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(api.ready(), "The packaged Webview must load its script and send ready.");
    const env = await api.environment();
    assert.match(env.user, /isolated-[^/\\]+[/\\]user-data[/\\]User$/);
    assert.ok(env.application.includes("extensions.autoUpdate"));
    await vscode.commands.executeCommand("profileCombination.sync");
    const ui = { confirm: async () => true };
    const file = (id = "bb22") => join(env.user, "profiles", id, "settings.json");
    const current = async (id = "bb22") => JSON.parse(await readFile(file(id), "utf8"));
    const session = api.session();
    const view = session.view();
    assert.equal(view.plans[0]?.name, "Work", JSON.stringify(view));
    assert.equal(view.plans[0].rows.length, 1);
    await session.handle({ action: "apply" }, { confirm: async () => false });
    assert.equal((await current())["editor.fontSize"], undefined);
    await session.handle({ action: "apply" }, ui);
    assert.equal((await current())["editor.fontSize"], 14, JSON.stringify(session.view()));
    assert.equal((await current())["extensions.autoUpdate"], undefined);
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
    assert.equal(session.view().conflicts.length, 1);
    await session.handle({ action: "restore", id: "bb22", checked: true }, ui);
    await session.handle({ action: "apply" }, ui);
    assert.equal((await current())["editor.fontSize"], 14);
    assert.equal((await current("aa11"))["editor.fontSize"], 16);
  });
});

suite("Desktop extension CLI", () => {
  test("the same installation removes a synthetic VSIX only from its named profile", async () => {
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
    await env.run(
      { name: "Work", id: "bb22", sharedSettings: false, sharedExtensions: false, problems: [] },
      { install: false, id },
    );
    assert.deepEqual(JSON.parse(await readFile(userFile, "utf8")), []);
    assert.equal(JSON.parse(await readFile(baseFile, "utf8"))[0].identifier.id, id);
  });
});
