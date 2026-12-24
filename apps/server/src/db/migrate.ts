import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Sql } from "./pool.js";

const here = dirname(fileURLToPath(import.meta.url));
/** migrations/ lives next to src/ and dist/ */
export const MIGRATIONS_DIR = join(here, "..", "..", "migrations");

/**
 * Apply pending *.sql migrations in order, each in a transaction of its own, so the locks one takes end with it and a server
 * of the version before, still at work, waits for no other. If one fails, those before it stay (each leaves a database that
 * version works with) and the next run goes on from it. A new database gets them all in one: nobody works in it, and it is
 * whole or empty. Several servers may start at once: an advisory lock lets one apply a file, and the others find it done.
 * Statements that cannot run in a transaction (CREATE INDEX CONCURRENTLY) do not belong in a migration. The pool's statement
 * limit does not apply: a migration on a large table, and the wait for another instance's, may take longer.
 */
export async function migrate(sql: Sql, dir = MIGRATIONS_DIR): Promise<string[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const applied: string[] = [];
  /** Applies the first pending file, or all of them in a new database. Empty: none was left. */
  const next = () =>
    sql.begin(async (tx) => {
      await tx`SET LOCAL statement_timeout = 0`;
      await tx`SELECT pg_advisory_xact_lock(7243001)`;
      await tx`CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
      const done = new Set((await tx<{ version: string }[]>`SELECT version FROM schema_migrations`).map((r) => r.version));
      const pending = files.filter((f) => !done.has(f));
      const now = done.size ? pending.slice(0, 1) : pending;
      for (const file of now) {
        const text = await readFile(join(dir, file), "utf8");
        // The error says which one it was (startup.ts shows it).
        await tx.unsafe(text).catch((err: unknown) => {
          throw err instanceof Error ? Object.assign(err, { migration: file }) : err;
        });
        await tx`INSERT INTO schema_migrations (version) VALUES (${file})`;
      }
      return now;
    });
  for (let now = await next(); now.length; now = await next()) applied.push(...now);
  return applied;
}
