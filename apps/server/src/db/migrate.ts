import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Sql } from "./pool.js";
import { DatabaseStartupError } from "./startup.js";

const here = dirname(fileURLToPath(import.meta.url));
/** migrations/ lives next to src/ and dist/ */
export const MIGRATIONS_DIR = join(here, "..", "..", "migrations");

/** The checksum of a migration's text: SHA-256, without a byte-order mark and with LF line endings (a Windows checkout reads the same). */
export const migrationChecksum = (body: string): string =>
  createHash("sha256").update(body.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n"), "utf8").digest("hex");

/**
 * The start-up error of migrations this database applied whose files have changed since: it does not have the change.
 * A function, not a subclass: startup.ts imports this module, so its class is not defined yet when this one loads.
 */
export function changedMigrations(files: string[]): DatabaseStartupError {
  const one = files.length === 1;
  const names = files.join(", ");
  return new DatabaseStartupError(
    `${one ? `Migration ${names} was` : `Migrations ${names} were`} changed after this database applied ${one ? "it" : "them"}, so the database does not have the change. Nothing was changed: put the file${one ? "" : "s"} back as ${one ? "it was" : "they were"} and make the change in a new migration (docs/operations.md, «Migrations»).`,
    `the checksum of ${names} differs from the one recorded in schema_migrations`,
  );
}

/**
 * Apply pending *.sql migrations in order, all in one transaction under an advisory lock: if one
 * fails, none of this run's migrations stay applied. Statements that cannot run in a transaction
 * (CREATE INDEX CONCURRENTLY) do not belong in a migration. The pool's statement limit does not apply:
 * a migration on a large table, and the wait for another instance's run, may take longer.
 *
 * Each applied migration's checksum is recorded; a file changed after the database applied it stops the run
 * (changedMigrations) before anything is applied. Migrations applied before checksums were kept get the
 * checksum of their file as it is at the first run that keeps them.
 */
export async function migrate(sql: Sql, dir = MIGRATIONS_DIR): Promise<string[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const bodies = new Map<string, string>();
  for (const file of files) bodies.set(file, await readFile(join(dir, file), "utf8"));
  const applied: string[] = [];
  await sql.begin(async (tx) => {
    await tx`SET LOCAL statement_timeout = 0`;
    await tx`SELECT pg_advisory_xact_lock(7243001)`;
    await tx`CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
    // Versions that apply a migration without it (a rollback) leave it empty; the next run of this one fills it.
    await tx`ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum text`;
    const done = new Map((await tx<{ version: string; checksum: string | null }[]>`SELECT version, checksum FROM schema_migrations`).map((r) => [r.version, r.checksum]));
    const changed = files.filter((f) => done.has(f) && done.get(f) !== null && done.get(f) !== migrationChecksum(bodies.get(f)!));
    if (changed.length) throw changedMigrations(changed);
    for (const file of files) {
      const checksum = migrationChecksum(bodies.get(file)!);
      if (done.has(file)) {
        if (done.get(file) === null) await tx`UPDATE schema_migrations SET checksum = ${checksum} WHERE version = ${file} AND checksum IS NULL`;
        continue;
      }
      await tx.unsafe(bodies.get(file)!);
      await tx`INSERT INTO schema_migrations (version, checksum) VALUES (${file}, ${checksum})`;
      applied.push(file);
    }
  });
  return applied;
}
