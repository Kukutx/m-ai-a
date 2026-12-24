import { defineConfig } from "vitest/config";

// How many databases the tests have, and so how many files run at once: one, or TEST_DATABASES (CI). A file that uses
// the database drops its schema and makes it anew, so two never share one: each worker has its own (test/setup). The
// next free worker takes the next file, the larger ones first, so all end at about the same time.
const databases = Number(process.env.TEST_DATABASES) || 1;

export default defineConfig({
  test: {
    ...(databases > 1
      ? { maxWorkers: databases, globalSetup: ["test/setup/databases.ts"], setupFiles: ["test/setup/ownDatabase.ts"] }
      : { fileParallelism: false }),
    testTimeout: 20_000,
    // Setup hooks migrate a fresh schema, which can be slow on some machines.
    hookTimeout: 60_000,
  },
});
