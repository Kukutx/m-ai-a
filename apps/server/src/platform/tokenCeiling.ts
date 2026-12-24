/**
 * An organization's daily token ceiling (1.0.55), set by the provider (PUT /v1/platform/tenants/{id}/token-ceiling),
 * off by default. It is held against the usage ledger as a site's daily token budget is (lib/rateLimit.ts): the model
 * tokens of the current UTC day, every site together, deleted conversations included. Past it, the organization's
 * answers are quotes of its sources (the extractive mode, which uses no tokens): they degrade, they do not fail.
 */
import type { Sql } from "../db/pool.js";
import { budgetUsedUp } from "../lib/rateLimit.js";

/** The ceiling and today's use when the organization reached it; null when it has none or is below it. */
export async function tokenCeilingReached(sql: Sql, tenantId: string): Promise<{ ceiling: number; used: number } | null> {
  const [t] = await sql<{ daily_token_ceiling: number | null }[]>`SELECT daily_token_ceiling FROM tenants WHERE id = ${tenantId}`;
  const ceiling = t?.daily_token_ceiling ?? null;
  if (ceiling === null) return null;
  const [u] = await sql<{ total: string | null }[]>`
    SELECT sum(input_tokens + output_tokens) AS total FROM usage_ledger
    WHERE tenant_id = ${tenantId} AND day = (now() AT TIME ZONE 'UTC')::date`;
  const used = Number(u?.total ?? 0);
  return used >= ceiling ? { ceiling, used } : null;
}

/** Whether a site has no model tokens left today: its daily budget is used up, or its organization's ceiling is reached. */
export async function tokensGone(sql: Sql, defaultBudget: number | null | undefined, w: { tenantId: string; widgetId: string; budget: number | null }): Promise<boolean> {
  return (await budgetUsedUp(sql, defaultBudget, w)) !== null || (await tokenCeilingReached(sql, w.tenantId)) !== null;
}
