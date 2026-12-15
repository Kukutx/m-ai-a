/**
 * The figures of a person limited to some sites (1.0.51, the actor's `widgetScope`): filters on a site column, empty
 * for the whole organization (`null`). An empty list matches no row. Overview, Usage, Health and forecast and the
 * readiness list go through these, as Insights and the inbox do.
 */
import type postgres from "postgres";
import type { Sql } from "../db/pool.js";

/** The sites a person works on, or null for every site of the organization. */
export type Sites = readonly string[] | null;
type Fragment = postgres.PendingQuery<postgres.Row[]>;

/** ` AND <col> IN (<sites>)`, or nothing for the whole organization. */
export const inSites = (sql: Sql, sites: Sites | undefined, col: Fragment): Fragment =>
  sites ? sql` AND ${col} IN ${sites.length ? sql([...sites]) : sql`(NULL)`}` : sql``;

/** The same for rows that belong to a conversation (messages): through their conversation's site. */
export const inSiteConversations = (sql: Sql, tenantId: string, sites: Sites | undefined, col: Fragment): Fragment =>
  sites ? sql` AND ${col} IN (SELECT id FROM conversations WHERE tenant_id = ${tenantId}${inSites(sql, sites, sql`widget_id`)})` : sql``;
