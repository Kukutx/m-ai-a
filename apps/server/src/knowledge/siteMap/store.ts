/**
 * What a new organisation's site setup keeps (migration 084): each site's last reading, the organisation's facts with
 * the source of their document, and which sources keep a generated list of their pages. Every query names the tenant.
 */
import { OrganizationFacts, SiteRead } from "@m-ai-a/protocol";
import type { Sql } from "../../db/pool.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** Sites kept per organisation: the oldest reading goes when another site is read. */
export const MAX_SITES = 20;

/** Saves a site's reading in place of the last one of the same origin. */
export async function saveSiteRead(sql: Tx, tenantId: string, site: SiteRead): Promise<void> {
  await sql`
    INSERT INTO site_maps (tenant_id, origin, site, read_at) VALUES (${tenantId}, ${site.origin}, ${sql.json(site as never)}, ${site.readAt})
    ON CONFLICT (tenant_id, origin) DO UPDATE SET site = EXCLUDED.site, read_at = EXCLUDED.read_at`;
  await sql`
    DELETE FROM site_maps WHERE tenant_id = ${tenantId} AND origin NOT IN (
      SELECT origin FROM site_maps WHERE tenant_id = ${tenantId} ORDER BY read_at DESC, origin LIMIT ${MAX_SITES})`;
}

/** The organisation's sites as last read, most recent first; a reading this version cannot read is left out. */
export async function siteReads(sql: Tx, tenantId: string): Promise<SiteRead[]> {
  const rows = await sql<{ site: unknown }[]>`SELECT site FROM site_maps WHERE tenant_id = ${tenantId} ORDER BY read_at DESC, origin`;
  return rows.flatMap((r) => {
    const parsed = SiteRead.safeParse(r.site);
    return parsed.success ? [parsed.data] : [];
  });
}

/** The facts as stored: the facts, the source of their document, and how many times they were saved. */
export interface StoredFacts {
  facts: OrganizationFacts | null;
  sourceId: string | null;
  revision: number;
}

const NO_FACTS: StoredFacts = { facts: null, sourceId: null, revision: 0 };

function storedFacts(value: unknown): StoredFacts {
  if (!value || typeof value !== "object") return NO_FACTS;
  const v = value as { facts?: unknown; sourceId?: unknown; revision?: unknown };
  const facts = OrganizationFacts.safeParse(v.facts);
  return {
    facts: facts.success ? facts.data : null,
    sourceId: typeof v.sourceId === "string" ? v.sourceId : null,
    revision: typeof v.revision === "number" ? v.revision : 0,
  };
}

/** The organisation's facts; `lock`: inside a transaction, held until it ends (one save at a time). Null without the tenant. */
export async function organizationFacts(sql: Tx, tenantId: string, lock = false): Promise<StoredFacts | null> {
  const rows = lock
    ? await sql<{ organization_facts: unknown }[]>`SELECT organization_facts FROM tenants WHERE id = ${tenantId} FOR NO KEY UPDATE`
    : await sql<{ organization_facts: unknown }[]>`SELECT organization_facts FROM tenants WHERE id = ${tenantId}`;
  return rows[0] ? storedFacts(rows[0].organization_facts) : null;
}

export async function saveOrganizationFacts(sql: Tx, tenantId: string, value: StoredFacts): Promise<void> {
  // The revision is kept when the facts are removed, so a form read before cannot save over the removal.
  await sql`UPDATE tenants SET organization_facts = ${sql.json(value as never)} WHERE id = ${tenantId}`;
}

/** Whether the source keeps a generated list of its pages; null when there is no such source. */
export async function listDocumentOn(sql: Tx, tenantId: string, sourceId: string): Promise<boolean | null> {
  const rows = await sql<{ list_document: boolean | null }[]>`SELECT list_document FROM knowledge_sources WHERE tenant_id = ${tenantId} AND id = ${sourceId}`;
  return rows[0] ? rows[0].list_document === true : null;
}

/** Turns the list on or off; false when there is no such source. */
export async function setListDocument(sql: Tx, tenantId: string, sourceId: string, on: boolean): Promise<boolean> {
  const rows = await sql`UPDATE knowledge_sources SET list_document = ${on ? true : null} WHERE tenant_id = ${tenantId} AND id = ${sourceId} RETURNING id`;
  return rows.length > 0;
}
