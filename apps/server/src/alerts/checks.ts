/**
 * The checks that raise and resolve alerts, run every few minutes by one instance at a time:
 * - each active organization's Overview codes (the capacity report's alerts, as the console shows them);
 * - background jobs due and taken by no worker (no instance runs RUN_WORKER, or its worker is stuck), for the
 *   installation and for each organization whose work waits;
 * - e-mail given up or still being tried after several refusals;
 * - this month's availability below AVAILABILITY_TARGET_PERCENT.
 * Each check owns its codes: it resolves the open alerts of those codes it no longer finds.
 */
import { CapacityAlertCode } from "@m-ai-a/protocol";
import type { Logger } from "pino";
import type { Config } from "../config.js";
import type { Sql } from "../db/pool.js";
import { capacity, type CapacityDeps } from "../insights/capacity.js";
import { metrics } from "../lib/metrics.js";
import type { ModelRegistry } from "../models/registry.js";
import { reconcile, type Finding } from "./store.js";
import { monthAvailability, monthOf } from "./uptime.js";

export const CAPACITY_CODES: readonly string[] = CapacityAlertCode.options;
export const JOBS_CODES = ["jobs_stuck"] as const;
export const MAIL_CODES = ["mail_failing"] as const;
export const AVAILABILITY_CODES = ["availability_low"] as const;

/** E-mails still being tried after this many refusals count as failing, before they are given up. */
const MAIL_RETRYING_AFTER = 3;
/** An e-mail given up keeps mail failing for this long. */
const MAIL_DROPPED_WINDOW = "6 hours";

export interface CheckDeps {
  sql: Sql;
  models: ModelRegistry;
  key: Buffer;
  log: Pick<Logger, "warn">;
  cfg: Pick<Config, "JOBS_STUCK_MINUTES" | "AVAILABILITY_TARGET_PERCENT"> & CapacityDeps["cfg"];
  now?: () => Date;
}

/** What an organization's Overview says needs attention now (today's figures, UTC), as findings. */
export async function capacityFindings(d: CheckDeps, tenantId: string): Promise<Finding[]> {
  // As the console's Overview asks for it (GET /v1/admin/capacity), over today.
  const report = await capacity({ sql: d.sql, models: d.models, cfg: d.cfg, key: d.key }, tenantId, 1, "UTC");
  return report.alerts.map((a) => ({
    code: a.code,
    // One alert per thing: a source, a widget, a model; per kind of secret; else the whole organization.
    subject: a.target?.id ?? (typeof a.params.kind === "string" ? a.params.kind : ""),
    severity: a.severity,
    params: a.params,
    target: a.target,
  }));
}

/** Background jobs due and not taken: per type for the gauges, per organization and in all for the alerts. */
export async function jobsFindings(d: Pick<CheckDeps, "sql" | "cfg">): Promise<{ installation: Finding[]; byTenant: Map<string, Finding[]> }> {
  const rows = await d.sql<{ tenant_id: string; type: string; n: number; oldest: number }[]>`
    SELECT tenant_id, type, count(*)::int AS n, extract(epoch FROM now() - min(run_after))::float8 AS oldest
    FROM jobs WHERE status = 'queued' AND run_after <= now() GROUP BY tenant_id, type`;
  const byType = new Map<string, { n: number; oldest: number }>();
  for (const r of rows) {
    const t = byType.get(r.type) ?? { n: 0, oldest: 0 };
    byType.set(r.type, { n: t.n + r.n, oldest: Math.max(t.oldest, r.oldest) });
  }
  metrics.jobsWaiting.reset([...byType].map(([type, t]) => [{ type }, t.n]));
  metrics.jobsOldestWait.reset([...byType].map(([type, t]) => [{ type }, Math.round(t.oldest)]));

  const limit = d.cfg.JOBS_STUCK_MINUTES * 60;
  const stuck = rows.filter((r) => r.oldest >= limit);
  const finding = (list: typeof rows): Finding => ({
    code: "jobs_stuck",
    severity: "critical",
    params: {
      count: list.reduce((s, r) => s + r.n, 0),
      oldestMinutes: Math.floor(Math.max(...list.map((r) => r.oldest)) / 60),
      types: [...new Set(list.map((r) => r.type))].sort().join(", "),
    },
    target: null,
  });
  const byTenant = new Map<string, Finding[]>();
  for (const tenant of new Set(stuck.map((r) => r.tenant_id))) byTenant.set(tenant, [finding(stuck.filter((r) => r.tenant_id === tenant))]);
  return { installation: stuck.length ? [finding(stuck)] : [], byTenant };
}

/** E-mail failing: given up in the last hours, or still tried after several refusals; in all and per organization. */
export async function mailFindings(sql: Sql): Promise<{ installation: Finding[]; byTenant: Map<string, Finding[]> }> {
  const rows = await sql<{ tenant_id: string | null; dropped: number; retrying: number }[]>`
    SELECT tenant_id,
      count(*) FILTER (WHERE status IN ('failed', 'expired') AND ended_at > now() - ${MAIL_DROPPED_WINDOW}::interval)::int AS dropped,
      count(*) FILTER (WHERE status IN ('queued', 'sending') AND attempts >= ${MAIL_RETRYING_AFTER})::int AS retrying
    FROM mail_outbox GROUP BY tenant_id`;
  const bad = rows.filter((r) => r.dropped + r.retrying > 0);
  const finding = (list: typeof rows): Finding => ({
    code: "mail_failing",
    severity: "warning",
    params: { dropped: list.reduce((s, r) => s + r.dropped, 0), retrying: list.reduce((s, r) => s + r.retrying, 0) },
    target: null,
  });
  const byTenant = new Map<string, Finding[]>();
  for (const r of bad) if (r.tenant_id) byTenant.set(r.tenant_id, [finding([r])]);
  return { installation: bad.length ? [finding(bad)] : [], byTenant };
}

/**
 * One round of every check. `db` runs the writes (the maintenance task's connection); the reports read through the
 * pool. A check that fails for one organization is logged and the others go on; its alerts stay as they were.
 */
export async function runChecks(d: CheckDeps, db: Sql = d.sql): Promise<{ tenants: number; raised: number; resolved: number }> {
  let raised = 0;
  let resolved = 0;
  const add = (r: { raised: string[]; resolved: string[] }) => {
    raised += r.raised.length;
    resolved += r.resolved.length;
  };
  const tenants = await d.sql<{ id: string }[]>`SELECT id FROM tenants WHERE status = 'active' ORDER BY id`;

  const jobs = await jobsFindings(d);
  add(await reconcile(db, null, JOBS_CODES, jobs.installation));
  const mail = await mailFindings(d.sql);
  add(await reconcile(db, null, MAIL_CODES, mail.installation));

  const now = d.now?.() ?? new Date();
  const month = await monthAvailability(d.sql, monthOf(now), { targetPercent: d.cfg.AVAILABILITY_TARGET_PERCENT, now });
  add(
    await reconcile(db, null, AVAILABILITY_CODES, month.belowTarget
      ? [{ code: "availability_low", subject: month.month, severity: "warning", params: { percent: month.availablePercent, target: d.cfg.AVAILABILITY_TARGET_PERCENT, month: month.month, downMinutes: month.downMinutes }, target: null }]
      : []),
  );

  // Organizations no longer active, or deleted: their open alerts of these checks are over for now.
  await db`
    UPDATE alerts SET resolved_at = now()
    WHERE resolved_at IS NULL AND tenant_id IS NOT NULL AND tenant_id <> ALL(${tenants.map((t) => t.id)})`;

  for (const t of tenants) {
    add(await reconcile(db, t.id, JOBS_CODES, jobs.byTenant.get(t.id) ?? []));
    add(await reconcile(db, t.id, MAIL_CODES, mail.byTenant.get(t.id) ?? []));
    try {
      add(await reconcile(db, t.id, CAPACITY_CODES, await capacityFindings(d, t.id)));
    } catch (err) {
      d.log.warn({ err, tenantId: t.id }, "the alert checks of an organization failed");
    }
  }
  return { tenants: tenants.length, raised, resolved };
}
