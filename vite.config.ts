import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    printWidth: 100,
  },
  lint: {
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  test: {
    include: ["tests/unit/**/*.test.ts"],
  },
  pack: [
    {
      entry: ["src/extension.ts"],
      platform: "node",
      // The UMD entry uses dynamic require calls that cannot be bundled.
      inputOptions: { resolve: { mainFields: ["module", "main"] } },
      target: "node20",
      format: "cjs",
      dts: false,
      sourcemap: true,
      deps: {
        neverBundle: ["vscode"],
        alwaysBundle: ["jsonc-parser"],
        onlyBundle: ["jsonc-parser"],
      },
    },
    {
      entry: { panel: "src/webview.ts" },
      outDir: "dist/ui",
      copy: ["node_modules/@vscode/codicons/dist/codicon.ttf"],
      deps: { onlyBundle: ["@vscode/codicons", "jsonc-parser"], alwaysBundle: ["jsonc-parser"] },
      platform: "browser",
      target: "es2022",
      format: "esm",
      sourcemap: true,
      dts: false,
    },
  ],
});
