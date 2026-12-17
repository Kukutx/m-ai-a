/**
 * The usage ledger (migration 052): use and answers per tenant, widget and UTC day (the day each answer started),
 * kept when conversations are deleted. Since 1.0.55 (migration 075) it is the rollup of the usage events
 * (lib/usageEvents.ts), kept by a trigger in the same statement as each insert; a trigger on `runs` counts the answers.
 * Use that belongs to no widget (model calls outside answers, ingestion) is under widget ''. The daily token budget
 * and the usage totals read it. It holds no text, no conversation and no visitor.
 */
import type { Sql } from "../db/pool.js";
import { inSites, type Sites } from "./siteFilter.js";

/** Midnight UTC starting a period of `days` whole UTC days that ends today (today is the last of them). */
export function utcDaysStart(days: number, now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1)));
}

/**
 * A tenant's answers and tokens from the UTC day of `from` on, deleted conversations included. `inputTokens` counts
 * every token read, the prompt cache's included.
 */
export async function usageSince(sql: Sql, tenantId: string, from: Date, sites: Sites = null): Promise<{ runs: number; inputTokens: number; outputTokens: number }> {
  const [r] = await sql<{ runs: string | null; inp: string | null; out: string | null }[]>`
    SELECT sum(runs) AS runs, sum(input_tokens + cache_read_tokens + cache_write_tokens) AS inp, sum(output_tokens) AS out
    FROM usage_ledger WHERE tenant_id = ${tenantId} AND day >= (${from}::timestamptz AT TIME ZONE 'UTC')::date${inSites(sql, sites, sql`widget_id`)}`;
  return { runs: Number(r?.runs ?? 0), inputTokens: Number(r?.inp ?? 0), outputTokens: Number(r?.out ?? 0) };
}
