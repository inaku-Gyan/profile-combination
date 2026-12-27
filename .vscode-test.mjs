import { defineConfig } from "@vscode/test-cli";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(".vscode-test");
mkdirSync(root, { recursive: true });
const temp = mkdtempSync(join(root, "isolated-"));
const data = join(temp, "user-data"),
  user = join(data, "User"),
  extensions = join(temp, "extensions");
process.once("exit", () => rmSync(temp, { recursive: true, force: true, maxRetries: 3 }));
const profiles = [
  { location: "aa11", name: "Base", icon: "rocket" },
  { location: "builtin/agents", name: "Agents" },
  { location: "bb22", name: "Work", icon: "terminal-linux" },
  { location: "cc33", name: "Scratch", icon: "book" },
];
mkdirSync(join(user, "globalStorage"), { recursive: true });
writeFileSync(
  join(user, "globalStorage", "storage.json"),
  JSON.stringify({ userDataProfiles: profiles }),
);
mkdirSync(extensions);
writeFileSync(join(extensions, "extensions.json"), "[]");
for (const { name, location } of profiles) {
  const dir = join(user, "profiles", location);
  mkdirSync(dir, { recursive: true });
  if (location === "builtin/agents") continue;
  writeFileSync(join(dir, "extensions.json"), "[]");
  const settings =
    name === "Scratch"
      ? { "editor.tabSize": 3 }
      : name === "Base"
        ? { "profileCombination.root": true, "editor.fontSize": 14, "extensions.autoUpdate": false }
        : {
            "profileCombination.sources": [{ profile: "Base", settings: true, extensions: false }],
          };
  writeFileSync(join(dir, "settings.json"), JSON.stringify(settings));
}
export default defineConfig({
  version: "1.100.0",
  files: "tests/extension/**/*.test.cjs",
  launchArgs: [
    "--user-data-dir=" + data,
    "--extensions-dir=" + extensions,
    "--profile=Work",
    "--disable-extensions",
    "--disable-telemetry",
    "--disable-gpu",
  ],
  mocha: { timeout: 20000 },
});
