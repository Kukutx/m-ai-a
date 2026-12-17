/**
 * The usage ledger (migration 052): use and answers per tenant, widget and UTC day (answers on the day each started,
 * use on the day each call ended), kept when conversations are deleted. Since 1.0.55 (migration 075) it is the rollup of the usage events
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

export interface UsageSince {
  runs: number;
  /** Every token read, the prompt cache's included (`cacheReadTokens` and `cacheWriteTokens` are part of it). */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  searches: number;
  embedTokens: number;
  reranks: number;
}

/** A tenant's answers and use from the UTC day of `from` on, deleted conversations included. */
export async function usageSince(sql: Sql, tenantId: string, from: Date, sites: Sites = null): Promise<UsageSince> {
  const [r] = await sql<Record<"runs" | "inp" | "out" | "cr" | "cw" | "se" | "em" | "rr", string | null>[]>`
    SELECT sum(runs) AS runs, sum(input_tokens + cache_read_tokens + cache_write_tokens) AS inp, sum(output_tokens) AS out,
      sum(cache_read_tokens) AS cr, sum(cache_write_tokens) AS cw, sum(searches) AS se, sum(embed_tokens) AS em, sum(reranks) AS rr
    FROM usage_ledger WHERE tenant_id = ${tenantId} AND day >= (${from}::timestamptz AT TIME ZONE 'UTC')::date${inSites(sql, sites, sql`widget_id`)}`;
  const n = (v: string | null | undefined) => Number(v ?? 0);
  return {
    runs: n(r?.runs),
    inputTokens: n(r?.inp),
    outputTokens: n(r?.out),
    cacheReadTokens: n(r?.cr),
    cacheWriteTokens: n(r?.cw),
    searches: n(r?.se),
    embedTokens: n(r?.em),
    reranks: n(r?.rr),
  };
}
