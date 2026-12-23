/**
 * Migration 110 (1.0.59): an organization that has groups and never chose the word for them keeps «groups», the one its
 * people read until now; elsewhere nothing is saved, and the kind of organization decides. Needs TEST_DATABASE_URL (the
 * schema is dropped and recreated); skipped otherwise.
 */
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSql, type Sql } from "../src/db/pool.js";
import { MIGRATIONS_DIR, migrate } from "../src/db/migrate.js";
import { teamSettings } from "../src/inbox/teams.js";

const DB = process.env.TEST_DATABASE_URL;
const ADDED = "110_owner_invitations.sql";

describe.skipIf(!DB)("migration 110: the word for groups (postgres)", () => {
  let sql: Sql;
  let dir: string;

  beforeAll(async () => {
    sql = createSql(DB!, 1);
    dir = mkdtempSync(join(tmpdir(), "m-ai-a-110-"));
    for (const f of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql") && f < ADDED)) copyFileSync(join(MIGRATIONS_DIR, f), join(dir, f));
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql, dir);
    await sql`
      INSERT INTO tenants (id, name, sector) VALUES ('ten_groups', 'A', 'public'), ('ten_chose', 'B', 'public'), ('ten_auto', 'C', 'public'), ('ten_empty', 'D', 'public'), ('ten_firm', 'E', 'general')`;
    await sql`
      INSERT INTO teams (id, tenant_id, name) VALUES ('team_a1', 'ten_groups', 'One'), ('team_a2', 'ten_groups', 'Two'), ('team_b', 'ten_chose', 'One'), ('team_c', 'ten_auto', 'One')`;
    await sql`INSERT INTO team_settings (tenant_id, label) VALUES ('ten_chose', 'offices')`;
    await sql`INSERT INTO team_settings (tenant_id, choice) VALUES ('ten_auto', 'auto')`;
    copyFileSync(join(MIGRATIONS_DIR, ADDED), join(dir, ADDED));
    await migrate(sql, dir);
  });

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("changes no word anyone reads beside their groups", async () => {
    expect(await teamSettings(sql, "ten_groups")).toEqual({ label: "groups", choice: "visitor" });
    expect(await teamSettings(sql, "ten_chose")).toEqual({ label: "offices", choice: "visitor" });
    expect(await teamSettings(sql, "ten_auto")).toEqual({ label: "groups", choice: "auto" });
  });

  it("saves nothing where there are no groups: the kind of organization decides", async () => {
    expect((await sql<{ tenant_id: string }[]>`SELECT tenant_id FROM team_settings ORDER BY tenant_id`).map((r) => r.tenant_id)).toEqual(["ten_auto", "ten_chose", "ten_groups"]);
    expect((await teamSettings(sql, "ten_empty")).label).toBe("offices");
    expect((await teamSettings(sql, "ten_firm")).label).toBe("groups");
  });
});
