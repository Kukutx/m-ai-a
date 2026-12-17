#!/usr/bin/env node
// Runs the server tests against a Postgres test database on any OS (the API tests drop and recreate its schema).
// TEST_DATABASE_URL is required: no address is guessed, since a PostgreSQL on its usual port may hold another program's data.
import { spawnSync } from "node:child_process";

if (!process.env.TEST_DATABASE_URL?.trim()) {
  console.error(
    "TEST_DATABASE_URL is not set. The server tests drop and recreate the public schema of that database: give them one " +
      "of their own (PostgreSQL with pgvector), e.g. TEST_DATABASE_URL=postgres://user:password@host:port/m_ai_a_test",
  );
  process.exit(2);
}
const result = spawnSync("pnpm", ["--filter", "@m-ai-a/server", "test", ...process.argv.slice(2)], {
  stdio: "inherit",
  shell: process.platform === "win32",
});
process.exit(result.status ?? 1);
