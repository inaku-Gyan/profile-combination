import { defineConfig } from "@vscode/test-cli";

export default defineConfig({
  version: "1.100.0",
  files: "tests/extension/**/*.test.cjs",
  launchArgs: ["--disable-extensions", "--disable-telemetry", "--disable-gpu"],
  mocha: { timeout: 10000 },
});
