/**
 * An organization's daily token ceiling (1.0.55), set by the provider (PUT /v1/platform/tenants/{id}/token-ceiling),
 * off by default. The use it is held against is the usage meter's (lib/usageLedger.ts): every model token of the
 * current UTC day, every site together, the prompt cache's included, as a site's daily token budget counts them.
 */
import type { Sql } from "../db/pool.js";
import { usageSince, utcDaysStart } from "../lib/usageLedger.js";

/** The ceiling and today's use when the organization reached it; null when it has none or is below it. */
export async function tokenCeilingReached(sql: Sql, tenantId: string, now = new Date()): Promise<{ ceiling: number; used: number } | null> {
  const [t] = await sql<{ daily_token_ceiling: number | null }[]>`SELECT daily_token_ceiling FROM tenants WHERE id = ${tenantId}`;
  const ceiling = t?.daily_token_ceiling ?? null;
  if (ceiling === null) return null;
  const today = await usageSince(sql, tenantId, utcDaysStart(1, now));
  const used = today.inputTokens + today.outputTokens;
  return used >= ceiling ? { ceiling, used } : null;
}
