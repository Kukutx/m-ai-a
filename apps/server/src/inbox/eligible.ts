/**
 * Who may answer a request (1.0.55): the one rule for the alerts, a group's presence (what the widget and the card say),
 * the office e-mail and the Inbox of one's own groups. An enabled console user whose role has every permission asked (by
 * default, answering visitors) and who works on the request's site: every site, or a limit that includes it (for the
 * roles a limit applies to, see scopable). Without a site (the console's own lists of groups): any site.
 */
import type postgres from "postgres";
import { ROLE_PERMISSIONS, type Permission, type Role } from "@m-ai-a/protocol";
import { scopable } from "../auth/permissions.js";
import type { Sql } from "../db/pool.js";

type Tx = Sql | postgres.TransactionSql<{}>;
type Fragment = postgres.PendingQuery<postgres.Row[]>;

/** The roles with every one of `permissions`. */
export const rolesWith = (permissions: readonly Permission[]): Role[] =>
  (Object.keys(ROLE_PERMISSIONS) as Role[]).filter((r) => permissions.every((p) => ROLE_PERMISSIONS[r].includes(p)));

/** Answering visitors: what a request asks of the people told of it. */
export const ANSWER: readonly Permission[] = ["conversations:reply"];

/**
 * The rule as a condition on `u`, an alias of console_users in the query. `site`: the request's widget, as an id or a
 * column of the query (a fragment); null: any site.
 */
export function eligible(sql: Tx, u: "u", site: string | Fragment | null, permissions: readonly Permission[] = ANSWER): Fragment {
  const roles = rolesWith(permissions);
  const scoped = roles.filter(scopable);
  const a = sql.unsafe(u) as unknown as Fragment;
  const within = site === null ? sql`` : sql`AND (NOT (${a}.role = ANY(${scoped})) OR ${a}.widget_scope IS NULL OR ${site} = ANY(${a}.widget_scope))`;
  return sql`(NOT ${a}.disabled AND ${a}.role = ANY(${roles}) ${within})` as Fragment;
}

/**
 * Nobody of the request's group may answer it (no members, or none left who may on its site): the request is then
 * everybody's, in the alerts (alertedOf) and in the Inbox of one's own groups (conversationWhere). A condition on `c`, a
 * request or a pair of group and site: its tenant_id, widget_id and team_id. What it takes from `c` is all in WHERE, so
 * PostgreSQL can answer it for many pairs at once (an anti-join) and not pair by pair.
 */
export const nobodyInGroup = (sql: Tx): Fragment =>
  sql`NOT EXISTS (
    SELECT 1 FROM team_members m JOIN console_users u ON u.id = m.user_id
    WHERE m.tenant_id = c.tenant_id AND m.team_id = c.team_id AND u.tenant_id = c.tenant_id AND ${eligible(sql, "u", sql`c.widget_id` as Fragment)})` as Fragment;

/**
 * The console users who may answer a request of `conv` (eligible), by id. `team`: only that group's members among them;
 * `user`: only that person, if they still may; `permissions`: the full list of rights asked (default: answering; an
 * administrator's escalation asks ["config:write", "conversations:reply"]).
 */
export async function eligibleUsers(
  sql: Tx,
  conv: { tenant_id: string; widget_id: string | null },
  o: { permissions?: readonly Permission[]; team?: string | null; user?: string | null } = {},
): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    SELECT u.id FROM console_users u
    WHERE u.tenant_id = ${conv.tenant_id} AND ${eligible(sql, "u", conv.widget_id, o.permissions)}
      ${o.user ? sql`AND u.id = ${o.user}` : sql``}
      ${o.team ? sql`AND u.id IN (SELECT user_id FROM team_members WHERE tenant_id = ${conv.tenant_id} AND team_id = ${o.team})` : sql``}
    ORDER BY u.id`;
  return rows.map((r) => r.id);
}
