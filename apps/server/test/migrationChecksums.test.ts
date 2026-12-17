/**
 * Migration checksums: each applied migration's checksum is kept, a file changed after the database applied it
 * stops the start with a message naming it (and applies nothing), and a database from before checksums gets them.
 */
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate, migrationChecksum, MIGRATIONS_DIR } from "../src/db/migrate.js";
import { DatabaseStartupError, prepareDatabase, startupProblem, targetOf } from "../src/db/startup.js";

describe("a migration's checksum", () => {
  it("is the same for the file checked out with CRLF line endings or a byte-order mark, and changes with its text", () => {
    const body = "CREATE TABLE t (id text);\nALTER TABLE t ADD COLUMN n int;\n";
    expect(migrationChecksum(body.replace(/\n/g, "\r\n"))).toBe(migrationChecksum(body));
    expect(migrationChecksum(`\uFEFF${body}`)).toBe(migrationChecksum(body));
    expect(migrationChecksum(body.replace("int", "bigint"))).not.toBe(migrationChecksum(body));
    expect(migrationChecksum(body)).toMatch(/^[0-9a-f]{64}$/);
  });
});

const DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!DB)("migrations changed after they were applied (postgres)", () => {
  let sql: Sql;
  let dir: string;
  const write = (name: string, body: string) => writeFile(join(dir, name), body, "utf8");
  const recorded = async () =>
    Object.fromEntries((await sql<{ version: string; checksum: string | null }[]>`SELECT version, checksum FROM schema_migrations ORDER BY version`).map((r) => [r.version, r.checksum]));

  beforeAll(async () => {
    sql = createSql(DB!, 2);
  });
  beforeEach(async () => {
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = await mkdtemp(join(tmpdir(), "s2c-migrations-"));
    await write("001_a.sql", "CREATE TABLE a (id text PRIMARY KEY);\n");
    await write("002_b.sql", "CREATE TABLE b (id text PRIMARY KEY);\n");
  });
  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    await sql?.end({ timeout: 5 });
  });

  it("records each applied migration's checksum", async () => {
    expect(await migrate(sql, dir)).toEqual(["001_a.sql", "002_b.sql"]);
    expect(await recorded()).toEqual({
      "001_a.sql": migrationChecksum("CREATE TABLE a (id text PRIMARY KEY);\n"),
      "002_b.sql": migrationChecksum("CREATE TABLE b (id text PRIMARY KEY);\n"),
    });
    // Nothing to do, nothing changed: a run again applies nothing.
    expect(await migrate(sql, dir)).toEqual([]);
  });

  it("stops at a file changed after it was applied, names it, and applies nothing of the run", async () => {
    await migrate(sql, dir);
    await write("002_b.sql", "CREATE TABLE b (id text PRIMARY KEY, extra int);\n");
    await write("003_c.sql", "CREATE TABLE c (id text PRIMARY KEY);\n");
    const err = await migrate(sql, dir).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DatabaseStartupError);
    expect((err as DatabaseStartupError).message).toBe(
      "Migration 002_b.sql was changed after this database applied it, so the database does not have the change. Nothing was changed: put the file back as it was and make the change in a new migration (docs/operations.md, «Migrations»).",
    );
    // 003 was not applied, and 002's record is the one of the file as applied.
    expect(Object.keys(await recorded())).toEqual(["001_a.sql", "002_b.sql"]);
    expect((await sql`SELECT to_regclass('public.c') AS c`)[0]!.c).toBeNull();
    // Two files: both named.
    await write("001_a.sql", "CREATE TABLE a (id text PRIMARY KEY); -- changed\n");
    await expect(migrate(sql, dir)).rejects.toThrow(/^Migrations 001_a\.sql, 002_b\.sql were changed after this database applied them/);
    // Put back as applied: the run goes on.
    await write("001_a.sql", "CREATE TABLE a (id text PRIMARY KEY);\n");
    await write("002_b.sql", "CREATE TABLE b (id text PRIMARY KEY);\n");
    expect(await migrate(sql, dir)).toEqual(["003_c.sql"]);
  });

  it("says it at start for whoever runs the server, as it is, and the server starts on nothing changed", async () => {
    // The product's own migrations, as a server applies them at start; then one of them as if its file had changed.
    expect((await prepareDatabase(sql, DB!, () => {})).length).toBeGreaterThan(0);
    const [first] = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
    await sql`UPDATE schema_migrations SET checksum = ${"0".repeat(64)} WHERE version = ${first!}`;
    const err = await prepareDatabase(sql, DB!, () => {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DatabaseStartupError);
    expect(startupProblem(err, targetOf(sql, DB!))).toBe(err);
    expect((err as DatabaseStartupError).message).toMatch(new RegExp(`^Migration ${first!.replace(".", "\\.")} was changed after this database applied it`));
  });

  it("gives a database from before checksums the checksums of its files as they are, then checks them", async () => {
    // As 1.0.54 left it: no checksum column.
    await sql`CREATE TABLE schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
    await sql`CREATE TABLE a (id text PRIMARY KEY)`;
    await sql`INSERT INTO schema_migrations (version) VALUES ('001_a.sql')`;
    expect(await migrate(sql, dir)).toEqual(["002_b.sql"]);
    expect(await recorded()).toEqual({
      "001_a.sql": migrationChecksum("CREATE TABLE a (id text PRIMARY KEY);\n"),
      "002_b.sql": migrationChecksum("CREATE TABLE b (id text PRIMARY KEY);\n"),
    });
    // An earlier version applying a migration without a checksum (after a rollback) gets one at the next run.
    await write("003_c.sql", "CREATE TABLE c (id text PRIMARY KEY);\n");
    await sql`CREATE TABLE c (id text PRIMARY KEY)`;
    await sql`INSERT INTO schema_migrations (version) VALUES ('003_c.sql')`;
    expect(await migrate(sql, dir)).toEqual([]);
    expect((await recorded())["003_c.sql"]).toBe(migrationChecksum("CREATE TABLE c (id text PRIMARY KEY);\n"));
    await write("001_a.sql", "CREATE TABLE a (id text PRIMARY KEY, x int);\n");
    await expect(migrate(sql, dir)).rejects.toThrow(/^Migration 001_a\.sql was changed/);
  });

  it("does not take a file checked out with other line endings for a change", async () => {
    await migrate(sql, dir);
    await write("001_a.sql", "CREATE TABLE a (id text PRIMARY KEY);\r\n");
    expect(await migrate(sql, dir)).toEqual([]);
  });
});
