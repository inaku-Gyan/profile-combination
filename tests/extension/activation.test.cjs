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
