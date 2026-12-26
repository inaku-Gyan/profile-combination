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
});
