/**
 * The platform log's copy of each support step (the customer's own audit log holds the original): the operator's
 * reads and changes inside a support session, and the owners' decisions. Written through the platform's own writer.
 */
import type { Services } from "../http/env.js";
import { writePlatformEntry } from "../platform/log.js";

export interface SupportLogEntry {
  tenant_id: string;
  actor_type: string;
  actor_id: string | null;
  actor_name: string | null;
  support_grant_id: string | null;
  action: string;
  method: string;
  route: string;
  target_type: string;
  target_id: string | null;
  status: number;
  ip: string | null;
  user_agent: string | null;
  request_id: string | null;
  trace_id: string | null;
  changes: unknown;
}

export function copyToPlatformLog(s: Pick<Services, "sql">, e: SupportLogEntry): Promise<void> {
  return writePlatformEntry(s.sql, {
    actor: { type: e.actor_type as "support", id: e.actor_id, name: e.actor_name, grantId: e.support_grant_id },
    action: e.action,
    method: e.method,
    route: e.route,
    status: e.status,
    customerTenantId: e.tenant_id,
    target: { type: e.target_type, id: e.target_id },
    changes: e.changes,
    ip: e.ip,
    userAgent: e.user_agent,
    requestId: e.request_id,
    traceId: e.trace_id,
  }).then(() => undefined);
}
