import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant } from "../src/db/store.js";
import { purgeExpired } from "../src/lib/retention.js";

const DB = process.env.TEST_DATABASE_URL;

// One retention pass deletes at most 20 batches of 500 conversations; more past their period wait for the next pass,
// and the server says so instead of keeping them quietly.
describe.skipIf(!DB)("retention backlog (postgres)", () => {
  let sql: Sql;
  let tenantId: string;

  beforeAll(async () => {
    sql = createSql(DB!, 3);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    tenantId = await createTenant(sql, "Retention");
    await sql`UPDATE tenants SET retention_days = 30 WHERE id = ${tenantId}`;
    await sql`INSERT INTO assistants (id, tenant_id, name, greeting) VALUES ('ast_ret', ${tenantId}, 'A', 'Hi')`;
    await sql`INSERT INTO widgets (id, tenant_id, assistant_id, name, identity_secret, features, theme) VALUES ('wgt_ret', ${tenantId}, 'ast_ret', 'W', 'x', '{}', '{}')`;
  });

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  const expired = (n: number) => sql`
    INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind, updated_at)
    SELECT 'cnv_ret_' || g, ${tenantId}, 'ast_ret', 'wgt_ret', 'anon', 'anonymous', now() - interval '40 days'
    FROM generate_series(1, ${n}) g`;
  const left = async () => (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM conversations`)[0]!.n;

  it("says when a pass stops at its limit, and the next pass goes on", async () => {
    await expired(10_001);
    const backlog: number[] = [];
    expect(await purgeExpired(sql, 0, { onBacklog: (deleted) => backlog.push(deleted) })).toBe(10_000);
    expect(backlog).toEqual([10_000]);
    expect(await left()).toBe(1);
    expect(await purgeExpired(sql, 0, { onBacklog: (deleted) => backlog.push(deleted) })).toBe(1);
    expect(backlog).toEqual([10_000]);
    expect(await left()).toBe(0);
  });

  it("is quiet when a pass deletes everything due", async () => {
    await expired(499);
    const backlog: number[] = [];
    expect(await purgeExpired(sql, 0, { onBacklog: (deleted) => backlog.push(deleted) })).toBe(499);
    expect(backlog).toEqual([]);
  });
});
