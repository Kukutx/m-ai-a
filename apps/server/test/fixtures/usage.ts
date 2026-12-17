/**
 * Use written as the usage meter writes it (1.0.54): for tests that store runs or other work directly in the
 * database, whose tokens the ledger counts only as usage events.
 */
import type { Sql } from "../../src/db/pool.js";
import { recordUsage, type UsageSource } from "../../src/lib/usageEvents.js";

export async function spend(
  sql: Sql,
  u: { tenantId: string; widgetId?: string | null; runId?: string | null; assistantId?: string | null; deploymentId?: string | null; source?: UsageSource; input?: number; output?: number; at?: Date },
): Promise<void> {
  const base = {
    tenantId: u.tenantId,
    widgetId: u.widgetId ?? null,
    runId: u.runId ?? null,
    assistantId: u.assistantId ?? null,
    deploymentId: u.deploymentId ?? null,
    source: u.source ?? (u.runId || u.widgetId ? "answer" : "other"),
    ...(u.at ? { at: u.at } : {}),
  } as const;
  await recordUsage(sql, [
    { ...base, unit: "input", quantity: u.input ?? 0 },
    { ...base, unit: "output", quantity: u.output ?? 0 },
  ]);
}
