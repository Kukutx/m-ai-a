/**
 * Where the lifecycle's steps are recorded: the organization's own audit log (unless `customerLog: false`) and the
 * platform log. Called inside the step's transaction, so a step and its entries commit together; the deletion's entry
 * is written before the organization's rows go.
 */
import type { Context } from "hono";
import { recordAudit, redactForAudit } from "../lib/audit.js";
import { activeTraceIds } from "../lib/telemetry.js";
import type { AppEnv } from "../http/env.js";

type Tx = import("postgres").TransactionSql<{}>;

export interface LifecycleEntry {
  action: string;
  status: number;
  tenantId: string;
  target?: { type: string; id: string | null };
  changes?: unknown;
  /** false: the platform log only (the deletion: the organization's log goes with it). */
  customerLog?: boolean;
}

/** The scheduled jobs' name in the logs. */
export const JOB_ACTOR = "scheduled job";

/** Records one step; `c` is the request, or null for a scheduled job. */
export async function lifecycleLog(tx: Tx, c: Context<AppEnv> | null, e: LifecycleEntry): Promise<void> {
  if (e.customerLog === false) return;
  const ids = activeTraceIds();
  await recordAudit(tx, {
    tenant_id: e.tenantId,
    actor_type: "system",
    actor_id: null,
    actor_name: c ? "platform operator" : JOB_ACTOR,
    action: e.action,
    method: c ? c.req.method : "JOB",
    route: c ? c.req.routePath : e.action,
    target_type: e.target?.type ?? "tenant",
    target_id: e.target ? e.target.id : e.tenantId,
    status: e.status,
    ip: c ? (c.get("clientAddress") ?? null) : null,
    user_agent: c ? (c.req.header("user-agent")?.slice(0, 300) ?? null) : null,
    request_id: c ? (c.get("requestId") ?? null) : null,
    trace_id: "trace_id" in ids ? ids.trace_id : null,
    changes: redactForAudit(e.changes ?? null),
  });
}
