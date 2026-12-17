/**
 * The usage meter: every model call the registry makes (answers, helper calls, web searches; in runs and outside them)
 * becomes usage events (lib/usageEvents.ts), with the cache's tokens apart from input. Whose use it is comes from the
 * call (its tenant's view of the registry) and from the scope it runs in (withUsageScope: a run, a quality test...).
 * Model calls outside runs are still added up per hour in model_usage too, for the usage export until it reads the
 * events.
 */
import type { Sql } from "../db/pool.js";
import type { Logger } from "../lib/log.js";
import { recordUsage, trackUsageWrite, usageScope, type UsageEvent, type UsageScope, type UsageSource, type UsageUnit } from "../lib/usageEvents.js";
import type { ModelUsage } from "../models/registry.js";
import { inRun } from "../runs/timings.js";

const whole = (n: number | undefined) => (Number.isFinite(n) && n! > 0 ? Math.round(n!) : 0);

/** The events of one model call: input without the cache, output, the cache's reads and writes, searches. */
export function usageEventsOf(u: ModelUsage, scope: Readonly<UsageScope> | undefined, at = new Date()): UsageEvent[] {
  const tenantId = u.tenantId ?? scope?.tenantId ?? null;
  if (!tenantId) return [];
  const source: UsageSource = u.webSearch ? "official_search" : (scope?.source ?? (scope?.runId ? (u.helper ? "helper" : "answer") : "other"));
  const cacheRead = whole(u.cacheReadTokens);
  const cacheWrite = whole(u.cacheWriteTokens);
  const quantities: [UsageUnit, number][] = [
    ["input", Math.max(whole(u.inputTokens) - cacheRead - cacheWrite, 0)],
    ["output", whole(u.outputTokens)],
    ["cache_read", cacheRead],
    ["cache_write", cacheWrite],
    ["search", whole(u.webSearch?.searches)],
  ];
  return quantities
    .filter(([, q]) => q > 0)
    .map(([unit, quantity]) => ({
      tenantId,
      assistantId: scope?.assistantId ?? null,
      widgetId: scope?.widgetId ?? null,
      runId: scope?.runId ?? null,
      source,
      unit,
      quantity,
      deploymentId: u.deployment,
      at,
    }));
}

/**
 * Writes events now, once more after a second on a failure; a run waits for its own before it is stored as ended
 * (settleUsage). What still fails is logged with its quantities, never with text.
 */
export function meterUsage(sql: Sql, log: Pick<Logger, "warn" | "error">, events: UsageEvent[]): void {
  if (!events.length) return;
  const write = recordUsage(sql, events).catch(async (err: unknown) => {
    log.warn({ err }, "usage events not written; trying once more");
    await new Promise((r) => setTimeout(r, 1000));
    return recordUsage(sql, events).catch((again: unknown) => {
      log.error({ err: again, events: events.map((e) => ({ tenantId: e.tenantId, runId: e.runId, unit: e.unit, quantity: e.quantity })) }, "usage events lost");
      return 0;
    });
  });
  trackUsageWrite(write);
}

export function usageMeter(sql: Sql, log: Pick<Logger, "warn" | "error">): (u: ModelUsage) => void {
  return (u) => {
    meterUsage(sql, log, usageEventsOf(u, usageScope()));
    if (inRun() || !u.tenantId || u.inputTokens + u.outputTokens <= 0) return;
    // Not awaited: the call that used the tokens does not wait for the count.
    sql`
      INSERT INTO model_usage (tenant_id, hour, deployment_id, input_tokens, output_tokens)
      VALUES (${u.tenantId}, date_trunc('hour', now(), 'UTC'), ${u.deployment}, ${u.inputTokens}, ${u.outputTokens})
      ON CONFLICT (tenant_id, hour, deployment_id) DO UPDATE
        SET input_tokens = model_usage.input_tokens + EXCLUDED.input_tokens, output_tokens = model_usage.output_tokens + EXCLUDED.output_tokens`.catch(
      (err: unknown) => log.warn({ err, deployment: u.deployment }, "model usage outside a run not recorded"),
    );
  };
}
