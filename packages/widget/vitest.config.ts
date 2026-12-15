import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Uploads with progress use XMLHttpRequest, which happy-dom sends to the network: tests script fetch instead.
    setupFiles: ["test/setup.ts"],
  },
});
