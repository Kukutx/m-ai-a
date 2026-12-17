/**
 * The platform log (1.0.55): the platform organization's own audit log, with every operator's, platform key's and the
 * shared token's action, and scheduled jobs' acting for the platform. An entry about a customer names it
 * (`about_tenant_id`, no foreign key: it outlives the customer) and, unless the caller says otherwise, the same entry
 * goes to that customer's own audit log too, under the actor type `operator` (`system` for the token and jobs), so the
 * customer tells the provider's actions apart from its own.
 */
import type { Context } from "hono";
import type { PlatformLogEntry, PlatformLogQuery } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { emitWebhook } from "../webhooks/webhooks.js";
import { insertAudit, recordAudit, redactForAudit, toAuditEvent, type AuditInput, type AuditRow } from "../lib/audit.js";
import { activeTraceIds } from "../lib/telemetry.js";
import type { AppEnv } from "../http/env.js";
import { handlerRoute } from "../http/handlerRoute.js";
import { ensurePlatformOrganization, platformOrganizationId } from "./organization.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** How the shared token is named in logs (as before 1.0.55). */
export const PLATFORM_TOKEN_NAME = "platform operator";

export interface PlatformLogInput {
  /** Dotted, like the audit log's (`tenant.suspend`, `operators.invite`). */
  action: string;
  status: number;
  /** The customer the action is about; null for the platform's own (operators, keys, vendor settings). */
  tenantId: string | null;
  /** Default: the customer (`tenant`), else none. */
  target?: { type: string; id: string | null };
  /** Stored as given after redaction (no secret fields, no credential inside an address). */
  changes?: unknown;
  /** Also in the customer's own audit log (default: true when `tenantId` is set). False for a deletion. */
  customerLog?: boolean;
  /** Without a request (a scheduled job): who acted, as the logs name it. Default "scheduled job". */
  systemName?: string;
}

/** Who acted, from the request's platform caller (or the job). */
function actorOf(c: Context<AppEnv> | null, systemName: string | undefined): Pick<AuditInput, "actor_type" | "actor_id" | "actor_name"> {
  const op = c?.get("operator");
  if (!op) return { actor_type: "system", actor_id: null, actor_name: systemName ?? "scheduled job" };
  if (op.kind === "token") return { actor_type: "system", actor_id: null, actor_name: PLATFORM_TOKEN_NAME };
  return { actor_type: "operator", actor_id: op.id, actor_name: op.name };
}

/** The entry's common part, from the request (or the job). */
function entryOf(c: Context<AppEnv> | null, e: Omit<PlatformLogInput, "tenantId" | "customerLog"> & { target: { type: string; id: string | null } }): Omit<AuditInput, "tenant_id"> {
  const ids = activeTraceIds();
  return {
    ...actorOf(c, e.systemName),
    action: e.action,
    method: c?.req.method ?? "JOB",
    route: c ? (handlerRoute(c) || c.req.path).replace(/:(\w+)/g, "{$1}") : "",
    target_type: e.target.type,
    target_id: e.target.id,
    status: e.status,
    ip: c?.get("clientAddress") ?? null,
    user_agent: c?.req.header("user-agent")?.slice(0, 300) ?? null,
    request_id: c?.get("requestId") ?? null,
    trace_id: "trace_id" in ids ? ids.trace_id : null,
    changes: e.changes === undefined ? null : redactForAudit(e.changes),
  };
}

/** Only the customer's own audit log (its subscribers hear it): for a change every customer sees, logged once in the platform log. */
export async function recordCustomerAudit(sql: Tx, c: Context<AppEnv> | null, tenantId: string, e: Omit<PlatformLogInput, "tenantId" | "customerLog">): Promise<void> {
  await recordAudit(sql, { ...entryOf(c, { ...e, target: e.target ?? { type: "tenant", id: tenantId } }), tenant_id: tenantId });
}

/**
 * Writes an entry of the platform log (the platform organization is made on first need) and, for an action about a
 * customer, the same entry in its audit log. In the caller's transaction when `sql` is one: a deletion writes its entry
 * in the transaction that deletes, before the rows go. `c` null: a scheduled job.
 */
export async function recordPlatformLog(sql: Tx, c: Context<AppEnv> | null, e: PlatformLogInput): Promise<AuditRow> {
  const platform = await ensurePlatformOrganization(sql);
  const target = e.target ?? (e.tenantId ? { type: "tenant", id: e.tenantId } : { type: "platform", id: null });
  const base = entryOf(c, { ...e, target });
  const row = await insertAudit(sql, { ...base, tenant_id: platform.id, about_tenant_id: e.tenantId });
  if (e.tenantId && e.tenantId !== platform.id && e.customerLog !== false) await recordAudit(sql, { ...base, tenant_id: e.tenantId });
  // The platform organization's own subscribers (none today) hear it as any organization's would.
  await emitWebhook(sql, platform.id, "audit.recorded", toAuditEvent(row));
  return row;
}

/**
 * An entry the caller built itself (support sessions on a customer's /v1/admin, owners' decisions about them): the
 * platform log only, named after the customer it is about. The actor is as given (`operator`, `support` with its grant,
 * `user` for a customer's owner).
 */
export async function writePlatformEntry(sql: Tx, e: Omit<AuditInput, "tenant_id" | "about_tenant_id"> & { aboutTenantId: string | null }): Promise<AuditRow> {
  const platform = await ensurePlatformOrganization(sql);
  const { aboutTenantId, ...entry } = e;
  const row = await insertAudit(sql, { ...entry, tenant_id: platform.id, about_tenant_id: aboutTenantId });
  await emitWebhook(sql, platform.id, "audit.recorded", toAuditEvent(row));
  return row;
}

/** The platform log, newest first. Empty when there is no platform organization yet. */
export async function listPlatformLog(sql: Sql, q: PlatformLogQuery): Promise<{ items: PlatformLogEntry[]; nextCursor: string | null }> {
  const platformId = await platformOrganizationId(sql);
  if (!platformId) return { items: [], nextCursor: null };
  const action = q.action ? (q.action.endsWith(".") ? q.action : q.action.includes(".") ? q.action : `${q.action}.`) : null;
  const rows = await sql<(AuditRow & { about_name: string | null })[]>`
    SELECT a.*, t.name AS about_name FROM audit_log a LEFT JOIN tenants t ON t.id = a.about_tenant_id
    WHERE a.tenant_id = ${platformId}
      ${q.cursor ? sql`AND a.id < ${q.cursor}` : sql``}
      ${q.tenantId ? sql`AND a.about_tenant_id = ${q.tenantId}` : sql``}
      ${q.actorId ? sql`AND a.actor_id = ${q.actorId}` : sql``}
      ${action ? (action.endsWith(".") ? sql`AND a.action LIKE ${`${action.replace(/[%_\\]/g, "\\$&")}%`}` : sql`AND a.action = ${action}`) : sql``}
      ${q.from ? sql`AND a.at >= ${q.from}::timestamptz` : sql``}
      ${q.to ? sql`AND a.at < ${q.to}::timestamptz` : sql``}
    ORDER BY a.id DESC
    LIMIT ${q.limit + 1}`;
  const more = rows.length > q.limit;
  const page = more ? rows.slice(0, q.limit) : rows;
  return {
    items: page.map((r) => ({ ...toAuditEvent(r), tenant: r.about_tenant_id ? { id: r.about_tenant_id, name: r.about_name } : null })),
    nextCursor: more ? page[page.length - 1]!.id : null,
  };
}
