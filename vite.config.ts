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
  pack: {
    entry: ["src/extension.ts"],
    platform: "node",
    target: "node20",
    format: "cjs",
    dts: false,
    sourcemap: true,
    deps: {
      neverBundle: ["vscode"],
    },
  },
});
