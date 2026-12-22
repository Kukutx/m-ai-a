/**
 * Whom an organization serves, for the built-in wording (1.0.55, tenants.sector): `general` uses neutral words,
 * `public` the wording written for a public administration. Organizations that existed before 1.0.55 are `public`
 * (migration 104), new ones `general`.
 */
import type { OrganizationSector } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** A stored value as a sector: anything else (null on a row an older version wrote) is the default, `general`. */
export const toSector = (raw: unknown): OrganizationSector => (raw === "public" ? "public" : "general");

/** The organization's sector, read now. */
export async function readSector(sql: Tx, tenantId: string): Promise<OrganizationSector> {
  const [t] = await sql<{ sector: string | null }[]>`SELECT sector FROM tenants WHERE id = ${tenantId}`;
  return toSector(t?.sector);
}

const SECTOR_TTL_MS = 30_000;
const SECTOR_CACHE_MAX = 1000;
const sectors = new Map<string, { at: number; sector: Promise<OrganizationSector> }>();

/**
 * readSector for public requests and runs: at most one read per organization every SECTOR_TTL_MS on this instance, so a
 * change reaches the others within that time (this one at once, see forgetSector).
 */
export function cachedSector(sql: Tx, tenantId: string, now = Date.now()): Promise<OrganizationSector> {
  const hit = sectors.get(tenantId);
  if (hit && now - hit.at >= 0 && now - hit.at < SECTOR_TTL_MS) return hit.sector;
  const entry = { at: now, sector: readSector(sql, tenantId) };
  sectors.delete(tenantId);
  if (sectors.size >= SECTOR_CACHE_MAX) sectors.delete(sectors.keys().next().value!);
  sectors.set(tenantId, entry);
  // A failed read is not kept.
  entry.sector.catch(() => {
    if (sectors.get(tenantId) === entry) sectors.delete(tenantId);
  });
  return entry.sector;
}

/** After the sector changed here: this instance uses the new one at once. */
export function forgetSector(tenantId: string): void {
  sectors.delete(tenantId);
}
