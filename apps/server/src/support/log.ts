/**
 * Support steps in both logs: the customer's own audit log holds the original, the platform log a copy named after the
 * customer (P1's writer, `writePlatformEntry`). Used for the operator's reads and changes inside a support session and
 * for the owners' decisions; the operator's own steps on /v1/platform go through `recordPlatformLog`, which writes both.
 */
import type { Context } from "hono";
import type { Actor } from "../auth/permissions.js";
import type { Sql } from "../db/pool.js";
import { handlerRoute } from "../http/handlerRoute.js";
import type { AppEnv } from "../http/env.js";
import { recordAudit, redactForAudit, type AuditInput } from "../lib/audit.js";
import { activeTraceIds } from "../lib/telemetry.js";
import { writePlatformEntry } from "../platform/log.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** The route as the logs write it (`/v1/admin/sources/{id}`), from the handler that answered. */
export const loggedRoute = (c: Context<AppEnv>): string => (handlerRoute(c) || c.req.path).replace(/:(\w+)/g, "{$1}");

/** An entry about one request of `actor` in its organization. */
export function entryFor(
  c: Context<AppEnv>,
  actor: Actor,
  e: { action: string; status: number; target: { type: string; id: string | null }; changes?: unknown },
): AuditInput {
  const ids = activeTraceIds();
  return {
    tenant_id: actor.tenantId,
    actor_type: actor.type,
    actor_id: actor.id,
    actor_name: actor.type === "user" ? (actor.email ?? actor.name) : actor.name,
    support_grant_id: actor.grantId ?? null,
    action: e.action,
    method: c.req.method,
    route: loggedRoute(c),
    target_type: e.target.type,
    target_id: e.target.id,
    status: e.status,
    ip: c.get("clientAddress") ?? null,
    user_agent: c.req.header("user-agent")?.slice(0, 300) ?? null,
    request_id: c.get("requestId") ?? null,
    trace_id: "trace_id" in ids ? ids.trace_id : null,
    changes: e.changes === undefined || e.changes === null ? null : redactForAudit(e.changes),
  };
}

/** The platform log's copy of a customer's entry. */
export async function copyToPlatformLog(sql: Tx, e: AuditInput): Promise<void> {
  const { tenant_id, about_tenant_id: _about, ...rest } = e;
  await writePlatformEntry(sql, { ...rest, aboutTenantId: tenant_id });
}

/** The entry in the customer's audit log (its webhooks hear it) and its copy in the platform log. */
export async function recordBoth(sql: Tx, e: AuditInput): Promise<void> {
  await recordAudit(sql, e);
  await copyToPlatformLog(sql, e);
}
