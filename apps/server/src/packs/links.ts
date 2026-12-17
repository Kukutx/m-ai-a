/**
 * Links (pack_links): where each object of an assistant stands in a pack, and the checksum of its form when it was
 * last exported or imported. The assistant's own row holds the pack's id.
 */
import type { Sql } from "../db/pool.js";
import type { LinkKind } from "./objects.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export interface LinkRow {
  kind: LinkKind;
  object_id: string;
  slug: string;
  pack_id: string | null;
  checksum: string;
  updated_at: Date;
}

/** The slug the assistant's own row carries. */
export const ASSISTANT_SLUG = "assistant";

export async function linksOf(sql: Tx, tenantId: string, assistantId: string): Promise<LinkRow[]> {
  return sql<LinkRow[]>`
    SELECT kind, object_id, slug, pack_id, checksum, updated_at FROM pack_links
    WHERE tenant_id = ${tenantId} AND assistant_id = ${assistantId} ORDER BY kind, slug`;
}

/** One export or import at a time writes an assistant's links. */
export const lockLinks = (tx: Tx, assistantId: string) => tx`SELECT pg_advisory_xact_lock(hashtext(${`pack-links:${assistantId}`}))`;

/** Drops links whose object no longer exists, in the caller's transaction: their slug is free again. */
export async function dropStaleLinks(tx: Tx, tenantId: string, assistantId: string): Promise<void> {
  await tx`
    DELETE FROM pack_links l WHERE l.tenant_id = ${tenantId} AND l.assistant_id = ${assistantId} AND NOT CASE l.kind
      WHEN 'assistant' THEN true
      WHEN 'widget' THEN EXISTS (SELECT 1 FROM widgets x WHERE x.tenant_id = l.tenant_id AND x.id = l.object_id)
      WHEN 'source' THEN EXISTS (SELECT 1 FROM knowledge_sources x WHERE x.tenant_id = l.tenant_id AND x.id = l.object_id)
      WHEN 'action' THEN EXISTS (SELECT 1 FROM actions x WHERE x.tenant_id = l.tenant_id AND x.id = l.object_id)
      WHEN 'mcp_server' THEN EXISTS (SELECT 1 FROM mcp_servers x WHERE x.tenant_id = l.tenant_id AND x.id = l.object_id)
      WHEN 'playbook' THEN EXISTS (SELECT 1 FROM playbooks x WHERE x.tenant_id = l.tenant_id AND x.id = l.object_id)
      WHEN 'eval_suite' THEN EXISTS (SELECT 1 FROM eval_suites x WHERE x.tenant_id = l.tenant_id AND x.id = l.object_id)
      ELSE false END`;
}

/**
 * Writes the links of what was just exported or imported, in the caller's transaction (which holds lockLinks): the
 * pack's id on the assistant's row, and each object's slug and checksum. Links of objects the assistant no longer
 * uses stay, so that one used again keeps its slug (dropStaleLinks first).
 */
export async function writeLinks(
  tx: Tx,
  tenantId: string,
  assistantId: string,
  packId: string,
  assistantChecksum: string,
  rows: { kind: LinkKind; objectId: string; slug: string; checksum: string }[],
): Promise<void> {
  await tx`
    INSERT INTO pack_links (tenant_id, assistant_id, kind, object_id, slug, pack_id, checksum)
    VALUES (${tenantId}, ${assistantId}, 'assistant', ${assistantId}, ${ASSISTANT_SLUG}, ${packId}, ${assistantChecksum})
    ON CONFLICT (assistant_id, kind, object_id) DO UPDATE SET pack_id = EXCLUDED.pack_id, checksum = EXCLUDED.checksum, updated_at = now()`;
  for (const r of rows) {
    // A machine name taken over by another object (the old one renamed): that object's slug is out of date.
    await tx`DELETE FROM pack_links WHERE assistant_id = ${assistantId} AND kind = ${r.kind} AND slug = ${r.slug} AND object_id <> ${r.objectId}`;
    await tx`
      INSERT INTO pack_links (tenant_id, assistant_id, kind, object_id, slug, checksum)
      VALUES (${tenantId}, ${assistantId}, ${r.kind}, ${r.objectId}, ${r.slug}, ${r.checksum})
      ON CONFLICT (assistant_id, kind, object_id) DO UPDATE SET slug = EXCLUDED.slug, checksum = EXCLUDED.checksum, updated_at = now()`;
  }
}
