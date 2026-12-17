/**
 * The usage meter: every model call the registry makes (answers, helper calls, web searches; in runs and outside them)
 * and every request to its embedding model and reranker becomes usage events (lib/usageEvents.ts), with the cache's
 * tokens apart from input. Whose use it is comes from the call (its tenant's view of the registry) and from the scope
 * it runs in (withUsageScope: a run, a job, a request once signed in).
 * Model calls outside runs are still added up per hour in model_usage too, for the usage export until it reads the
 * events.
 */
import type { Sql } from "../db/pool.js";
import type { Logger } from "../lib/log.js";
import { identified, recordUsage, scopeTenant, trackUsageWrite, usageScope, withUsageScope, type UsageEvent, type UsageScope, type UsageSource, type UsageUnit } from "../lib/usageEvents.js";
import type { ModelUsage } from "../models/registry.js";
import type { EmbeddingModel } from "../models/types.js";
import { inRun } from "../runs/timings.js";

const whole = (n: number | undefined) => (Number.isFinite(n) && n! > 0 ? Math.round(n!) : 0);

/**
 * The events of one call: input without the cache, output, the cache's reads and writes, searches, embedding tokens,
 * documents ranked. Whose: the call's tenant, else the scope's; nobody's (nothing written) without one.
 */
export function usageEventsOf(u: ModelUsage, scope: Readonly<UsageScope> | undefined, at = new Date()): UsageEvent[] {
  const tenantId = u.tenantId ?? scopeTenant(scope);
  if (!tenantId) return [];
  const search = u.embedTokens !== undefined || u.rerankDocuments !== undefined;
  const source: UsageSource = u.webSearch
    ? "official_search"
    : (scope?.source ?? (search ? "retrieval" : scope?.runId ? (u.helper ? "helper" : "answer") : "other"));
  const cacheRead = whole(u.cacheReadTokens);
  const cacheWrite = whole(u.cacheWriteTokens);
  const quantities: [UsageUnit, number][] = [
    ["input", Math.max(whole(u.inputTokens) - cacheRead - cacheWrite, 0)],
    ["output", whole(u.outputTokens)],
    ["cache_read", cacheRead],
    ["cache_write", cacheWrite],
    ["search", whole(u.webSearch?.searches)],
    ["embed", whole(u.embedTokens)],
    ["rerank", whole(u.rerankDocuments)],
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
 * Writes events now, once more after a second on a failure (the same events, by their ids: never twice); a run waits
 * for its own before it is stored as ended (settleUsage, a few seconds at most). What still fails is logged with its
 * quantities, never with text.
 */
export function meterUsage(sql: Sql, log: Pick<Logger, "warn" | "error">, given: UsageEvent[]): void {
  if (!given.length) return;
  const events = identified(given);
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

/**
 * The embedding model as sources are indexed with it (documents, answers, source descriptions): its tokens count as
 * `ingest`, the tenant's whose request or job it runs in.
 */
export function ingesting(m: EmbeddingModel): EmbeddingModel {
  return { ...pick(m), embed: (texts, signal, onUsage) => withUsageScope({ source: "ingest" }, () => m.embed(texts, signal, onUsage)) };
}

const pick = (m: EmbeddingModel): Omit<EmbeddingModel, "embed"> => ({
  id: m.id,
  model: m.model,
  baseUrl: m.baseUrl,
  privateOverride: m.privateOverride,
  region: m.region,
  batchSize: m.batchSize,
});
