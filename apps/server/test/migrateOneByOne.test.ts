/**
 * How migrate() applies what is pending: one transaction for each migration, so a lock ends with the one that took it and
 * a failure keeps those before it; a new database whole or not at all; several servers starting at once.
 * Needs TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";

const DB = process.env.TEST_DATABASE_URL;
/** A lock of this test's own: a migration that asks for it waits until the test lets it go. */
const GATE = 7243999;

describe.skipIf(!DB)("pending migrations (postgres)", () => {
  let sql: Sql;
  let other: Sql;
  let root: string;
  let folders = 0;
  /** A folder of migrations, by their names. */
  const folder = (files: Record<string, string>) => {
    const dir = join(root, String(++folders));
    mkdirSync(dir);
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    return dir;
  };
  const done = async () => (await other<{ version: string }[]>`SELECT version FROM schema_migrations ORDER BY applied_at, version`).map((r) => r.version);
  const exists = async (table: string) => (await other<{ t: string | null }[]>`SELECT to_regclass(${`public.${table}`})::text AS t`)[0]!.t !== null;
  const BASE = { "001_base.sql": "CREATE TABLE requests (id int);" };

  beforeAll(() => {
    sql = createSql(DB!, 2);
    other = createSql(DB!, 1);
    root = mkdtempSync(join(tmpdir(), "m-ai-a-migrate-"));
  });

  beforeEach(async () => {
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  });

  afterAll(async () => {
    await other?.end({ timeout: 5 });
    await sql?.end({ timeout: 5 });
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it("a table one of them locked is written again while the next one runs", async () => {
    await migrate(sql, folder(BASE));
    const dir = folder({
      ...BASE,
      "002_column.sql": "SET LOCAL lock_timeout = '5s';\nALTER TABLE requests ADD COLUMN note text;",
      "003_long.sql": `SELECT pg_advisory_xact_lock(${GATE});\nCREATE TABLE later (id int);`,
    });
    const holder = createSql(DB!, 1);
    try {
      await holder`SELECT pg_advisory_lock(${GATE})`;
      const run = migrate(sql, dir);
      const waits = async () => (await other`SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND objid = ${GATE} AND NOT granted`).length;
      await expect.poll(waits, { timeout: 10_000 }).toBe(1);
      // As a server of the version before writes, beside the long one.
      await other`SET statement_timeout = 3000`;
      await other`INSERT INTO requests (id) VALUES (1)`;
      expect(await done()).toEqual(["001_base.sql", "002_column.sql"]);
      expect(await exists("later")).toBe(false);
      await holder`SELECT pg_advisory_unlock(${GATE})`;
      expect(await run).toEqual(["002_column.sql", "003_long.sql"]);
      expect(await exists("later")).toBe(true);
    } finally {
      await holder.end({ timeout: 5 });
      await other`RESET statement_timeout`;
    }
  });

  it("one that fails leaves nothing of itself, those before it stay, and the next run goes on from it", async () => {
    await migrate(sql, folder(BASE));
    const files = { ...BASE, "002_column.sql": "ALTER TABLE requests ADD COLUMN note text;", "004_last.sql": "CREATE TABLE last (id int);" };
    await expect(migrate(sql, folder({ ...files, "003_wrong.sql": "CREATE TABLE half (id int);\nSELECT 1 / 0;" }))).rejects.toMatchObject({ code: "22012", migration: "003_wrong.sql" });
    expect(await done()).toEqual(["001_base.sql", "002_column.sql"]);
    expect([await exists("half"), await exists("last")]).toEqual([false, false]);
    expect(await migrate(sql, folder({ ...files, "003_wrong.sql": "CREATE TABLE half (id int);" }))).toEqual(["003_wrong.sql", "004_last.sql"]);
    expect(await migrate(sql, folder({ ...files, "003_wrong.sql": "CREATE TABLE half (id int);" }))).toEqual([]);
  });

  it("a new database gets all of them or none", async () => {
    await expect(migrate(sql, folder({ ...BASE, "002_wrong.sql": "SELECT 1 / 0;" }))).rejects.toMatchObject({ code: "22012" });
    expect([await exists("requests"), await exists("schema_migrations")]).toEqual([false, false]);
    expect(await migrate(sql, folder({ ...BASE, "002_right.sql": "SELECT 1;" }))).toEqual(["001_base.sql", "002_right.sql"]);
  });

  it("several servers that start at once apply each of them once, in order", async () => {
    await migrate(sql, folder(BASE));
    const later = Array.from({ length: 8 }, (_, i) => `${String(i + 2).padStart(3, "0")}_step.sql`);
    // Each needs the one before it, and would fail a second time.
    const dir = folder({ ...BASE, ...Object.fromEntries(later.map((f, i) => [f, i ? `ALTER TABLE step_${i} RENAME TO step_${i + 1};` : "CREATE TABLE step_1 (id int);"])) });
    const servers = [1, 2, 3].map(() => createSql(DB!, 1));
    try {
      const applied = await Promise.all(servers.map((s) => migrate(s, dir)));
      expect(applied.flat().sort()).toEqual(later);
      for (const one of applied) expect(one).toEqual([...one].sort());
      expect(await exists(`step_${later.length}`)).toBe(true);
    } finally {
      await Promise.all(servers.map((s) => s.end({ timeout: 5 })));
    }
  });
});
