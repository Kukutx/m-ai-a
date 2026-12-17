/**
 * The daily token ceiling of a whole organization (1.0.55), set by the provider through the platform API. Each site
 * keeps its own daily budget; the ceiling counts every site together. Past either, answers are quotes of the sources
 * (the extractive mode, which uses no tokens): they degrade, they do not fail.
 */
import type { TokenCeilingView } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** Tokens every site of the organization used today (UTC), from the usage ledger: deleting a conversation does not give them back. */
export async function tenantTokensToday(sql: Tx, tenantId: string): Promise<number> {
  const [r] = await sql<{ total: string | null }[]>`
    SELECT sum(input_tokens + output_tokens) AS total FROM usage_ledger
    WHERE tenant_id = ${tenantId} AND day = (now() AT TIME ZONE 'UTC')::date`;
  return Number(r?.total ?? 0);
}

/** The same for several organizations in one query (a page of the platform's customer list). */
export async function tenantsTokensToday(sql: Tx, tenantIds: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>(tenantIds.map((id) => [id, 0]));
  if (!tenantIds.length) return out;
  const rows = await sql<{ tenant_id: string; total: string | null }[]>`
    SELECT tenant_id, sum(input_tokens + output_tokens) AS total FROM usage_ledger
    WHERE tenant_id IN ${sql(tenantIds as string[])} AND day = (now() AT TIME ZONE 'UTC')::date
    GROUP BY tenant_id`;
  for (const r of rows) out.set(r.tenant_id, Number(r.total ?? 0));
  return out;
}

/** The organization's ceiling, or null when the provider set none. */
export async function tenantCeiling(sql: Tx, tenantId: string): Promise<number | null> {
  const [r] = await sql<{ daily_token_ceiling: number | null }[]>`SELECT daily_token_ceiling FROM tenants WHERE id = ${tenantId}`;
  return r?.daily_token_ceiling ?? null;
}

/** When today's count starts again: the next UTC midnight. */
export const nextUtcMidnight = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));

/** The ceiling and what the organization used today, when the ceiling is reached (else null). */
export async function ceilingUsedUp(sql: Tx, tenantId: string): Promise<{ used: number; ceiling: number } | null> {
  const ceiling = await tenantCeiling(sql, tenantId);
  if (!ceiling) return null;
  const used = await tenantTokensToday(sql, tenantId);
  return used < ceiling ? null : { used, ceiling };
}

/** What the organization's own people see: the ceiling the provider set and today's use against it. */
export async function ceilingView(sql: Tx, tenantId: string, now = new Date()): Promise<TokenCeilingView> {
  const ceiling = await tenantCeiling(sql, tenantId);
  const usedToday = await tenantTokensToday(sql, tenantId);
  return { dailyTokenCeiling: ceiling, usedToday, usedUp: ceiling !== null && usedToday >= ceiling, resetsAt: nextUtcMidnight(now).toISOString() };
}
