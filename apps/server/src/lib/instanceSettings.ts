/**
 * Settings of the whole installation, one JSON object per key in instance_settings ('vendor', 'sign-in-page'). Shared by
 * every tenant, so a tenant changes them only while it is the installation's only one and the platform API is off (else
 * the platform operator does), and a tenant never sees the name of another tenant's person who saved them.
 */
import type { Sql } from "../db/pool.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** One key's stored object and who saved it when. */
export interface StoredSetting {
  value: unknown;
  updatedAt: Date | null;
  updatedBy: string | null;
  /** The tenant of whoever saved it; null for the platform operator. */
  updatedByTenant: string | null;
}

/** Who saved them when the platform operator did. */
export const PLATFORM_OPERATOR = "platform operator";

interface Row {
  value: unknown;
  updated_at: Date;
  updated_by: string | null;
  updated_by_tenant: string | null;
}
const stored = (row: Row): StoredSetting => ({ value: row.value, updatedAt: row.updated_at, updatedBy: row.updated_by, updatedByTenant: row.updated_by_tenant });

export async function readInstanceSetting(sql: Tx, key: string): Promise<StoredSetting> {
  const [row] = await sql<Row[]>`SELECT value, updated_at, updated_by, updated_by_tenant FROM instance_settings WHERE key = ${key}`;
  return row ? stored(row) : { value: {}, updatedAt: null, updatedBy: null, updatedByTenant: null };
}

/** Whether a tenant may change them: not with the platform API on, nor once the installation has another tenant. */
export async function tenantMayChangeInstance(sql: Tx, platformApi: boolean): Promise<boolean> {
  if (platformApi) return false;
  const [r] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM (SELECT 1 FROM tenants WHERE kind = 'customer' LIMIT 2) t`;
  return r!.n <= 1;
}

/**
 * Applies a change in one statement (fields left out stay; null clears one), so two saves of different fields both hold.
 * `by`: who saves (`tenantId` null for the platform operator). A change of nothing keeps who saved them and when
 * (`changed: false`). A tenant's change holds only while it is the installation's only tenant, checked in the same
 * statement, so one sent as a second tenant is created changes nothing once that tenant exists: null.
 */
export async function writeInstanceSetting(
  sql: Tx,
  key: string,
  change: Record<string, unknown>,
  by: { name: string | null; tenantId: string | null },
): Promise<(StoredSetting & { changed: boolean }) | null> {
  const json = sql.json(change as never);
  const [r] = await sql<(Partial<Row> & { allowed: boolean })[]>`
    WITH allowed AS (SELECT ${by.tenantId}::text IS NULL OR (SELECT count(*) FROM (SELECT 1 FROM tenants WHERE kind = 'customer' LIMIT 2) t) <= 1 AS ok),
    w AS (
      INSERT INTO instance_settings (key, value, updated_at, updated_by, updated_by_tenant)
      SELECT ${key}, jsonb_strip_nulls(${json}::jsonb), now(), ${by.name}, ${by.tenantId}
      WHERE (SELECT ok FROM allowed) AND (jsonb_strip_nulls(${json}::jsonb) <> '{}'::jsonb OR EXISTS (SELECT 1 FROM instance_settings WHERE key = ${key}))
      ON CONFLICT (key) DO UPDATE SET value = jsonb_strip_nulls(instance_settings.value || ${json}::jsonb),
        updated_at = now(), updated_by = EXCLUDED.updated_by, updated_by_tenant = EXCLUDED.updated_by_tenant
      WHERE instance_settings.value IS DISTINCT FROM jsonb_strip_nulls(instance_settings.value || ${json}::jsonb)
      RETURNING value, updated_at, updated_by, updated_by_tenant)
    SELECT (SELECT ok FROM allowed) AS allowed, w.* FROM (SELECT 1) one LEFT JOIN w ON true`;
  if (!r!.allowed) return null;
  return r!.updated_at ? { ...stored(r as Row), changed: true } : { ...(await readInstanceSetting(sql, key)), changed: false };
}

/** Saved by the platform operator: no tenant, and the operator's name (a deleted tenant's save has neither). */
export const savedByOperator = (s: Pick<StoredSetting, "updatedBy" | "updatedByTenant">): boolean =>
  s.updatedByTenant === null && s.updatedBy === PLATFORM_OPERATOR;

/** Who saved them, as `viewer` (a tenant, or null for the platform operator) may see it: a person of another tenant is not named. */
export const visibleSaver = (s: Pick<StoredSetting, "updatedBy" | "updatedByTenant">, viewer: string | null): string | null =>
  viewer === null || s.updatedByTenant === viewer || savedByOperator(s) ? s.updatedBy : null;
