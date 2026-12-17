/**
 * Settings of the whole installation, one JSON object per key in instance_settings ('vendor', 'sign-in-page'). Shared by
 * every tenant, so a tenant changes them only while it is the installation's only one and the platform API is off (else
 * the platform operator does), and a tenant never sees the name of another tenant's person who saved them.
 */
import type { Sql } from "../db/pool.js";
import { refuseOlderRevision } from "./errors.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** One key's stored object and who saved it when. */
export interface StoredSetting {
  value: unknown;
  updatedAt: Date | null;
  updatedBy: string | null;
  /** The tenant of whoever saved it; null for the platform operator. */
  updatedByTenant: string | null;
  /** How many saves changed it (1.0.55; 0 before then, or never saved): see Revision. */
  revision: number;
}

/** Who saved them when the platform operator did. */
export const PLATFORM_OPERATOR = "platform operator";

interface Row {
  value: unknown;
  updated_at: Date;
  updated_by: string | null;
  updated_by_tenant: string | null;
  revision: number;
}
const stored = (row: Row): StoredSetting => ({
  value: row.value,
  updatedAt: row.updated_at,
  updatedBy: row.updated_by,
  updatedByTenant: row.updated_by_tenant,
  revision: row.revision ?? 0,
});

export async function readInstanceSetting(sql: Tx, key: string): Promise<StoredSetting> {
  const [row] = await sql<Row[]>`SELECT value, updated_at, updated_by, updated_by_tenant, revision FROM instance_settings WHERE key = ${key}`;
  return row ? stored(row) : { value: {}, updatedAt: null, updatedBy: null, updatedByTenant: null, revision: 0 };
}

/** Whether a tenant may change them: not with the platform API on, nor once the installation has another tenant. */
export async function tenantMayChangeInstance(sql: Tx, platformApi: boolean): Promise<boolean> {
  if (platformApi) return false;
  const [r] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM (SELECT 1 FROM tenants LIMIT 2) t`;
  return r!.n <= 1;
}

/**
 * Applies a change in one statement (fields left out stay; null clears one), so two saves of different fields both hold.
 * `by`: who saves (`tenantId` null for the platform operator). A change of nothing keeps who saved them and when, and
 * the revision (`changed: false`). A tenant's change holds only while it is the installation's only tenant, checked in
 * the same statement, so one sent as a second tenant is created changes nothing once that tenant exists: null.
 * `revision`: as the caller read it (0: never saved); the statement writes only over that one, so of two changes sent
 * from the same revision one is saved and the other refused (409 `changed`, see refuseOlderRevision). Left out: no check.
 */
export async function writeInstanceSetting(
  sql: Tx,
  key: string,
  change: Record<string, unknown>,
  by: { name: string | null; tenantId: string | null },
  revision?: number,
): Promise<(StoredSetting & { changed: boolean }) | null> {
  const json = sql.json(change as never);
  const sent = revision ?? null;
  // A row is created only from "never saved" (0); an existing one is written only from its own revision. The insert is
  // tried for an existing row too, to reach the update, whose condition is evaluated on the row as the statement locks
  // it: a save committed meanwhile is never written over.
  const [r] = await sql<(Partial<Row> & { allowed: boolean })[]>`
    WITH allowed AS (SELECT ${by.tenantId}::text IS NULL OR (SELECT count(*) FROM (SELECT 1 FROM tenants LIMIT 2) t) <= 1 AS ok),
    w AS (
      INSERT INTO instance_settings (key, value, updated_at, updated_by, updated_by_tenant, revision)
      SELECT ${key}, jsonb_strip_nulls(${json}::jsonb), now(), ${by.name}, ${by.tenantId}, 1
      WHERE (SELECT ok FROM allowed)
        AND ((coalesce(${sent}::int, 0) = 0 AND jsonb_strip_nulls(${json}::jsonb) <> '{}'::jsonb) OR EXISTS (SELECT 1 FROM instance_settings WHERE key = ${key}))
      ON CONFLICT (key) DO UPDATE SET value = jsonb_strip_nulls(instance_settings.value || ${json}::jsonb),
        updated_at = now(), updated_by = EXCLUDED.updated_by, updated_by_tenant = EXCLUDED.updated_by_tenant,
        revision = instance_settings.revision + 1
      WHERE instance_settings.value IS DISTINCT FROM jsonb_strip_nulls(instance_settings.value || ${json}::jsonb)
        AND (${sent}::int IS NULL OR instance_settings.revision = ${sent}::int)
      RETURNING value, updated_at, updated_by, updated_by_tenant, revision)
    SELECT (SELECT ok FROM allowed) AS allowed, w.* FROM (SELECT 1) one LEFT JOIN w ON true`;
  if (!r!.allowed) return null;
  if (r!.updated_at) return { ...stored(r as Row), changed: true };
  // Nothing written: a change of nothing, or one sent from an older revision (checked on what is saved now).
  const now = await readInstanceSetting(sql, key);
  refuseOlderRevision(SETTING_NAMES[key] ?? "setting", revision, now.revision);
  return { ...now, changed: false };
}

/** What a refusal calls each key's settings. */
const SETTING_NAMES: Record<string, string> = { vendor: "vendor information", "sign-in-page": "sign-in page", "console-theme": "console theme" };

/** Saved by the platform operator: no tenant, and the operator's name (a deleted tenant's save has neither). */
export const savedByOperator = (s: Pick<StoredSetting, "updatedBy" | "updatedByTenant">): boolean =>
  s.updatedByTenant === null && s.updatedBy === PLATFORM_OPERATOR;

/** Who saved them, as `viewer` (a tenant, or null for the platform operator) may see it: a person of another tenant is not named. */
export const visibleSaver = (s: Pick<StoredSetting, "updatedBy" | "updatedByTenant">, viewer: string | null): string | null =>
  viewer === null || s.updatedByTenant === viewer || savedByOperator(s) ? s.updatedBy : null;
