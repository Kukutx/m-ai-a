/**
 * How often the answers cite the pages of a source (1.0.59), so that an office sees which ones visitors are answered
 * from and which ones never. Counted from the answers kept, when asked: nothing is stored for it.
 */
import type { SourcePageList } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { periodBounds } from "../insights/overview.js";
import { inSiteConversations, type Sites } from "../lib/siteFilter.js";
import { iso } from "../lib/time.js";

/** Days counted when a list needs a period and none was given. */
export const CITED_DAYS = 90;

export interface PagesCited {
  period: NonNullable<SourcePageList["cited"]>;
  /** The documents cited in the period, the most cited first. */
  pages: Map<string, { citedBy: number; lastCitedAt: string }>;
}

/**
 * The answers of the last `days` calendar days in `tz` that cite each document of the source: the assistant's own,
 * finished; a page cited twice in one counts once. The period starts later when conversations are kept for less or the
 * organization has none before. For a person limited to some sites (`sites`) only the answers given there.
 */
export async function pagesCited(
  sql: Sql,
  tenantId: string,
  sourceId: string,
  o: { days: number; tz: string; sites: Sites; defaultRetentionDays: number },
): Promise<PagesCited> {
  const bounds = await periodBounds(sql, o.days, o.tz);
  const here = inSiteConversations(sql, tenantId, o.sites, sql`m.conversation_id`);
  const [t] = await sql<{ kept_days: number; first: Date | null }[]>`
    SELECT coalesce(retention_days, ${o.defaultRetentionDays}::int) AS kept_days,
      (SELECT min(m.created_at) FROM messages m WHERE m.tenant_id = ${tenantId}${here}) AS first
    FROM tenants WHERE id = ${tenantId}`;
  let from = bounds.from.getTime();
  let keptDays: number | null = null;
  const kept = t && t.kept_days > 0 ? bounds.to.getTime() - t.kept_days * 86_400_000 : 0;
  if (kept > from) {
    from = kept;
    keptDays = t!.kept_days;
  }
  if (t?.first) from = Math.max(from, t.first.getTime());
  const start = new Date(from);
  const answers = sql`
    m.tenant_id = ${tenantId} AND m.created_at >= ${start} AND m.created_at < ${bounds.to}
    AND m.role = 'assistant' AND m.status = 'complete' AND m.author_name IS NULL${here}`;
  const [given] = await sql<{ answers: number }[]>`SELECT count(*)::int AS answers FROM messages m WHERE ${answers}`;
  // One row per document, and one (id null) for the source as a whole: an answer that cites two of its pages is one.
  const rows = await sql<{ id: string | null; cited_by: number; last_cited_at: Date | null }[]>`
    SELECT d.id, count(DISTINCT m.id)::int AS cited_by, max(m.created_at) AS last_cited_at
    FROM messages m
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(m.citations) = 'array' THEN m.citations ELSE '[]'::jsonb END) AS c(x)
      JOIN documents d ON d.id = c.x->>'documentId' AND d.tenant_id = m.tenant_id AND d.source_id = ${sourceId}
    WHERE ${answers}
    GROUP BY GROUPING SETS ((d.id), ())
    ORDER BY cited_by DESC, last_cited_at DESC, d.id`;
  return {
    period: { days: o.days, from: iso(start), to: iso(bounds.to), answers: given?.answers ?? 0, citing: rows.find((r) => r.id === null)?.cited_by ?? 0, yourSites: o.sites !== null, keptDays },
    pages: new Map(rows.flatMap((r) => (r.id !== null && r.last_cited_at ? [[r.id, { citedBy: r.cited_by, lastCitedAt: iso(r.last_cited_at) }] as const] : []))),
  };
}
