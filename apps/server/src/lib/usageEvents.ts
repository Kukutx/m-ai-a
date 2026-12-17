/**
 * The metering ledger (migration 075): every consumption is one append-only row of `usage_events` (tenant, assistant,
 * widget, run, source, unit, quantity, deployment). The usage ledger (052, lib/usageLedger.ts) is its rollup per
 * tenant, widget and UTC day, kept by a trigger in the same statement as each insert. Prices are not stored: whoever
 * reads the figures applies them. Numbers and ids only: no text, no conversation, no visitor.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { Sql } from "../db/pool.js";
import { inSites, type Sites } from "./siteFilter.js";

/**
 * What is counted. Model calls: `input` (tokens read without the cache), `output`, `cache_read` and `cache_write`
 * (tokens read from or written to the provider's prompt cache, never added into `input`). `search`: one search of
 * official websites or one reading of a law text. `embed`: tokens turned into vectors. `rerank`: documents ranked.
 */
export const USAGE_UNITS = ["input", "output", "cache_read", "cache_write", "search", "embed", "rerank"] as const;
export type UsageUnit = (typeof USAGE_UNITS)[number];

/** The units that are model tokens (what a token budget counts). */
export const TOKEN_UNITS: readonly UsageUnit[] = ["input", "output", "cache_read", "cache_write"];

/**
 * What consumed it. In an answer: `answer` (the model call that answers), `helper` (rewriting, safety check,
 * suggestions, summary), `official_search`, `law_read`, `retrieval` (the question's embedding, the reranker). Outside
 * answers: `ingest` (embedding sources), `topic_report`, `reply_draft`, `eval`, `preview`, `mcp`, `handoff_summary`,
 * `suggestion_check`, and `other` for figures carried from before 1.0.54 or a call nothing named. The column is open:
 * a new source needs no migration.
 */
export const USAGE_SOURCES = [
  "answer",
  "helper",
  "official_search",
  "law_read",
  "retrieval",
  "ingest",
  "topic_report",
  "reply_draft",
  "eval",
  "preview",
  "mcp",
  "handoff_summary",
  "suggestion_check",
  "other",
] as const;
export type UsageSource = (typeof USAGE_SOURCES)[number];

/** One consumption, as written. Ids not known are null; `at` defaults to now. */
export interface UsageEvent {
  /**
   * Its own id, made by the writer (a UUID; one is made when missing): a write tried again after a failure whose
   * outcome is not known (the connection lost after the commit) adds nothing twice.
   */
  id?: string;
  tenantId: string;
  assistantId?: string | null;
  widgetId?: string | null;
  runId?: string | null;
  source: UsageSource;
  unit: UsageUnit;
  /** A whole number above 0 (other quantities are not written). */
  quantity: number;
  /** The model connection, embedding model, reranker or search service that served it. */
  deploymentId?: string | null;
  at?: Date;
}

/** Quantities per unit (0 when nothing was used). */
export type UsageTotals = Record<UsageUnit, number>;

export const emptyTotals = (): UsageTotals => ({ input: 0, output: 0, cache_read: 0, cache_write: 0, search: 0, embed: 0, rerank: 0 });

/** All model tokens of the totals: input, output and the cache's. */
export const modelTokens = (t: UsageTotals): number => TOKEN_UNITS.reduce((n, u) => n + t[u], 0);

/** The events, each with its own id and time from now on: what is written again after a failure is the same events. */
export function identified(events: readonly UsageEvent[], now = new Date()): UsageEvent[] {
  return events.map((e) => (e.id && e.at ? e : { ...e, id: e.id ?? randomUUID(), at: e.at ?? now }));
}

/**
 * Write events in one statement (the ledger's rollup follows in the same statement). Quantities that are not a whole
 * number above 0 are left out; a tenant deleted meanwhile takes its events with it (none are written); an event whose
 * id is already written is not written again. Returns how many were written.
 * Call it on its own, never inside a longer transaction: the rollup locks the ledger's rows (tenant, widget, day) until
 * the commit, and two transactions that each write events in more than one statement, in other orders, can deadlock.
 */
export async function recordUsage(sql: Sql, events: readonly UsageEvent[]): Promise<number> {
  const rows = identified(events.filter((e) => Number.isFinite(e.quantity) && Math.round(e.quantity) > 0));
  if (!rows.length) return 0;
  const col = <T>(f: (e: UsageEvent) => T) => rows.map(f);
  const written = await sql`
    INSERT INTO usage_events (id, tenant_id, assistant_id, widget_id, run_id, source, unit, quantity, deployment_id, created_at)
    SELECT u.id, u.tenant_id, u.assistant_id, u.widget_id, u.run_id, u.source, u.unit, u.quantity, u.deployment_id, u.created_at
    FROM unnest(
      ${col((e) => e.id!)}::uuid[], ${col((e) => e.tenantId)}::text[], ${col((e) => e.assistantId ?? null)}::text[],
      ${col((e) => e.widgetId ?? null)}::text[], ${col((e) => e.runId ?? null)}::text[], ${col((e) => e.source)}::text[],
      ${col((e) => e.unit)}::text[], ${col((e) => Math.round(e.quantity))}::bigint[], ${col((e) => e.deploymentId ?? null)}::text[],
      ${col((e) => e.at!)}::timestamptz[]
    ) AS u(id, tenant_id, assistant_id, widget_id, run_id, source, unit, quantity, deployment_id, created_at)
    WHERE EXISTS (SELECT 1 FROM tenants t WHERE t.id = u.tenant_id)
    ON CONFLICT (id) DO NOTHING
    RETURNING 1`;
  return written.length;
}

/**
 * Whose use the calls made inside a piece of work are (withUsageScope): an answer's run, a quality test, a topic
 * report. What a call does not say itself (its tenant, when the model or search service is the installation's) comes
 * from here.
 */
export interface UsageScope {
  tenantId?: string | null;
  /** The tenant when it is known only later (a request, once signed in); read at each call. */
  tenantOf?: () => string | null | undefined;
  assistantId?: string | null;
  widgetId?: string | null;
  runId?: string | null;
  /**
   * What consumes inside it; unset: inside a run `answer`, `helper`, or `retrieval` (embeddings, reranker); outside one
   * `retrieval` for those and `other` for model calls. A web search is always `official_search`.
   */
  source?: UsageSource;
  /** Where use that no model call reports (law-text reads) is written (meterInScope). */
  sink?: (events: UsageEvent[]) => void;
}

/** The tenant of the scope: given, or known by now. */
export const scopeTenant = (s: Readonly<UsageScope> | undefined): string | null => s?.tenantId ?? s?.tenantOf?.() ?? null;

/**
 * Writes use that no model call reports (a law text read) as the current scope's: its tenant, assistant, widget and
 * run unless given. Nothing outside a scope with a sink.
 */
export function meterInScope(events: (Omit<UsageEvent, "tenantId"> & { tenantId?: string })[]): void {
  const s = scopes.getStore();
  const tenantId = scopeTenant(s);
  if (!s?.sink) return;
  const full = events.flatMap((e) => {
    const t = e.tenantId ?? tenantId;
    return t ? [{ assistantId: s.assistantId ?? null, widgetId: s.widgetId ?? null, runId: s.runId ?? null, ...e, tenantId: t }] : [];
  });
  if (full.length) s.sink(full);
}

interface ActiveScope extends UsageScope {
  /** Writes started inside the scope and not yet ended (settleUsage waits for them). */
  pending: Set<Promise<unknown>>;
}

const scopes = new AsyncLocalStorage<ActiveScope>();

/** Run `fn` with `scope` (added to the scope it runs in, if any, whose settleUsage() also waits for its writes). */
export function withUsageScope<T>(scope: UsageScope, fn: () => Promise<T>): Promise<T> {
  const outer = scopes.getStore();
  return scopes.run({ ...outer, ...scope, pending: outer?.pending ?? new Set() }, fn);
}

/** The scope calls are made in now, if any. */
export function usageScope(): Readonly<UsageScope> | undefined {
  return scopes.getStore();
}

/** Keeps a write made in the current scope until it ends, so settleUsage() can wait for it. */
export function trackUsageWrite(p: Promise<unknown>): void {
  const s = scopes.getStore();
  if (!s) return;
  s.pending.add(p);
  void p.finally(() => s.pending.delete(p)).catch(() => {});
}

/** How long a run waits for its own writes at most (settleUsage), well within the reaper's 12 seconds. */
export const SETTLE_USAGE_MS = 2500;

/**
 * Waits until every write started in the current scope has ended (a run's own, before it is stored as ended), for
 * `maxMs` at most: what is still being written then goes on in the background. True when all have ended.
 */
export async function settleUsage(maxMs = SETTLE_USAGE_MS): Promise<boolean> {
  const s = scopes.getStore();
  if (!s?.pending.size) return true;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<false>((r) => (timer = setTimeout(() => r(false), maxMs)));
  const all = (async () => {
    while (s.pending.size) await Promise.allSettled([...s.pending]);
    return true as const;
  })();
  try {
    return await Promise.race([all, late]);
  } finally {
    clearTimeout(timer);
  }
}

export interface UsageFilter {
  /** Up to (not including) this instant; default: now and later. */
  to?: Date;
  /** A person limited to some sites: those widgets only (use that belongs to no widget is left out). */
  sites?: Sites;
  widgetId?: string;
  assistantId?: string;
  runId?: string;
}

/**
 * A tenant's quantities per unit from the instant `from` (included), read from the events. For figures by whole UTC
 * days, `usageSince` (lib/usageLedger.ts) reads the rollup instead.
 */
export async function usageTotals(sql: Sql, tenantId: string, from: Date, f: UsageFilter = {}): Promise<UsageTotals> {
  const rows = await sql<{ unit: UsageUnit; q: string }[]>`
    SELECT unit, sum(quantity) AS q FROM usage_events
    WHERE tenant_id = ${tenantId} AND created_at >= ${from}
      ${f.to ? sql`AND created_at < ${f.to}` : sql``}
      ${f.widgetId !== undefined ? sql`AND widget_id = ${f.widgetId}` : sql``}
      ${f.assistantId !== undefined ? sql`AND assistant_id = ${f.assistantId}` : sql``}
      ${f.runId !== undefined ? sql`AND run_id = ${f.runId}` : sql``}
      ${inSites(sql, f.sites, sql`widget_id`)}
    GROUP BY unit`;
  const t = emptyTotals();
  for (const r of rows) if (r.unit in t) t[r.unit] = Number(r.q);
  return t;
}
