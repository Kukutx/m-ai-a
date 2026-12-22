/**
 * Migration 104 (1.0.55): every organization that exists before it reads the public-administration wording (`public`),
 * a new one the neutral words (`general`). Needs TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
 */
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSql, type Sql } from "../src/db/pool.js";
import { MIGRATIONS_DIR, migrate } from "../src/db/migrate.js";

const DB = process.env.TEST_DATABASE_URL;
const ADDED = "104_tenant_sector.sql";

describe.skipIf(!DB)("migration 104: the organization's sector (postgres)", () => {
  let sql: Sql;
  let dir: string;

  beforeAll(async () => {
    sql = createSql(DB!, 1);
    dir = mkdtempSync(join(tmpdir(), "m-ai-a-104-"));
    for (const f of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql") && f < ADDED)) copyFileSync(join(MIGRATIONS_DIR, f), join(dir, f));
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql, dir);
    await sql`INSERT INTO tenants (id, name) VALUES ('ten_old1', 'A'), ('ten_old2', 'B')`;
  });

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("sets the organizations of before to public and a new one to general; only the two values", async () => {
    copyFileSync(join(MIGRATIONS_DIR, ADDED), join(dir, ADDED));
    await migrate(sql, dir);
    await sql`INSERT INTO tenants (id, name) VALUES ('ten_new', 'C')`;
    const rows = await sql<{ id: string; sector: string }[]>`SELECT id, sector FROM tenants ORDER BY id`;
    expect(rows.map((r) => `${r.id}:${r.sector}`)).toEqual(["ten_new:general", "ten_old1:public", "ten_old2:public"]);
    await expect(sql`UPDATE tenants SET sector = 'other' WHERE id = 'ten_new'`).rejects.toThrow(/check/i);
  });
});
