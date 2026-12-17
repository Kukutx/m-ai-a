/**
 * Usage export: conversations, questions, use and an estimated cost per hour, day or month (in a time zone) and per
 * organisation, assistant, widget or model connection, as JSON or CSV. Conversations and questions are counted in SQL
 * from conversations and runs with the overview's rules; use from the usage events (lib/usageEvents.ts: every model
 * call, search, embedding and ranking, in answers and outside them, deleted conversations included), each at the time
 * it ended. Priced when read, like the overview's cost estimate: the console connections' prices for input and output,
 * the input price for the prompt cache's tokens; searches, embeddings and ranking have no price (quantities only).
 */
import { isCalendarDay, USAGE_EXPORT_MAX_DAYS, type UsageBucket, type UsageExport, type UsageExportRow, type UsageGroup } from "@m-ai-a/protocol";
import type { Config } from "../config.js";
import type { Sql } from "../db/pool.js";
import { CSV_BOM, CSV_EOL, csvNumber, csvText, type CsvSeparator } from "../lib/csv.js";
import { badRequest } from "../lib/errors.js";
import { inSites, type Sites } from "../lib/siteFilter.js";
import type { UsageUnit } from "../lib/usageEvents.js";
import type { ModelRegistry } from "../models/registry.js";
import { deploymentKind } from "./capacity.js";
import { fewAtATime, REPORT_QUERY_WIDTH } from "./fewAtATime.js";
import { conversationsIn } from "./overview.js";

export interface UsageExportDeps {
  sql: Sql;
  models: ModelRegistry;
  cfg: Partial<Pick<Config, "OUTBOUND_ALLOW_PRIVATE_NETWORKS">>;
}

export interface UsageExportRequest {
  from: string;
  to?: string | undefined;
  bucket: UsageBucket;
  by: UsageGroup;
  /** An IANA zone the database knows (checked by the route). */
  tz: string;
  /**
   * A person limited to some sites (1.0.51): those sites' runs, conversations and use only, without use that belongs
   * to no site (model calls outside answers, indexing).
   */
  sites?: Sites;
}

/**
 * The range as instants: a day is its midnight in `tz`, `to` defaults to now. 400 when it is empty or longer than the
 * bucket allows (counted in days of `tz`, so a range across a clock change is not cut short by its extra hour).
 */
export async function usageRange(sql: Sql, q: UsageExportRequest): Promise<{ from: Date; to: Date }> {
  const at = (v: string | undefined) => (v === undefined ? sql`now()` : isCalendarDay(v) ? sql`(${v}::date)::timestamp AT TIME ZONE ${q.tz}` : sql`${v}::timestamptz`);
  const [r] = await sql<{ from: Date; to: Date; days: number }[]>`
    SELECT f AS from, t AS to, extract(epoch FROM (t AT TIME ZONE ${q.tz}) - (f AT TIME ZONE ${q.tz}))::float8 / 86400 AS days
    FROM (SELECT ${at(q.from)} AS f, ${at(q.to)} AS t) x`;
  const { from, to, days } = r!;
  if (to.getTime() <= from.getTime()) throw badRequest("invalid query", [{ path: "to", message: "must be after from", code: "custom", reason: "range_empty" }]);
  const max = USAGE_EXPORT_MAX_DAYS[q.bucket];
  if (days > max) {
    throw badRequest("invalid query", [{ path: "to", message: `at most ${max} days with bucket=${q.bucket}`, code: "custom", reason: "range_too_long", maximum: max }]);
  }
  return { from, to };
}

interface RunGroup {
  b: Date;
  k: string | null;
  runs: number;
  failed: number;
}
interface UseGroup {
  b: Date;
  k: string | null;
  dep: string | null;
  unit: UsageUnit;
  q: number;
}
interface ConversationGroup {
  b: Date;
  k: string | null;
  conversations: number;
  handoffs: number;
  resolved: number;
}

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** `2026-10-25T02:00:00+02:00`: an instant with the offset of `tz` at that moment. */
function withOffset(at: Date, tz: string): { iso: string; local: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const local = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  const minutes = Math.round((Date.parse(`${local}Z`) - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  return { iso: `${local}${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`, local };
}

/** The bucket's label in local time: hour `2026-10-25 02:00`, day `2026-10-25`, month `2026-10`. */
const label = (local: string, bucket: UsageBucket) => (bucket === "hour" ? local.slice(0, 16).replace("T", " ") : bucket === "day" ? local.slice(0, 10) : local.slice(0, 7));

export async function usageExport(d: UsageExportDeps, tenantId: string, q: UsageExportRequest): Promise<UsageExport> {
  const { sql } = d;
  const { from, to } = await usageRange(sql, q);
  const { bucket, by, tz } = q;
  const b = (col: ReturnType<typeof sql>) => sql`date_trunc(${bucket}, ${col}, ${tz})`;
  // The group of a run: its conversation's assistant, its widget, or the model that answered it.
  const runKey = by === "assistant" ? sql`cv.assistant_id` : by === "widget" ? sql`r.widget_id` : by === "connection" ? sql`r.deployment_id` : sql`NULL::text`;
  const runJoin = by === "assistant" ? sql`JOIN conversations cv ON cv.id = r.conversation_id` : sql``;
  // The group of a use: whose assistant or site it was (none outside answers, unless an assistant's), or its model.
  const useKey = by === "assistant" ? sql`e.assistant_id` : by === "widget" ? sql`e.widget_id` : by === "connection" ? sql`e.deployment_id` : sql`NULL::text`;
  const sites = q.sites ?? null;
  const inRange = sql`r.tenant_id = ${tenantId} AND r.created_at >= ${from} AND r.created_at < ${to}${inSites(sql, sites, sql`r.widget_id`)}`;
  const convKey = by === "assistant" ? sql`c.assistant_id` : by === "widget" ? sql`c.widget_id` : sql`NULL::text`;

  const [runs, use, conversations, tenant, assistants, widgets, connections] = await fewAtATime(REPORT_QUERY_WIDTH, [
    () => sql<RunGroup[]>`
      SELECT ${b(sql`r.created_at`)} AS b, ${runKey} AS k, count(*)::int AS runs, count(*) FILTER (WHERE r.status = 'failed')::int AS failed
      FROM runs r ${runJoin}
      WHERE ${inRange}
      GROUP BY 1, 2`,
    // Every use, on the model or service that served it (for its price).
    () => sql<UseGroup[]>`
      SELECT ${b(sql`e.created_at`)} AS b, ${useKey} AS k, e.deployment_id AS dep, e.unit, sum(e.quantity)::float8 AS q
      FROM usage_events e
      WHERE e.tenant_id = ${tenantId} AND e.created_at >= ${from} AND e.created_at < ${to}${inSites(sql, sites, sql`e.widget_id`)}
      GROUP BY 1, 2, 3, 4`,
    // A conversation is not one model's: no conversation figures per connection.
    () =>
      by === "connection"
        ? Promise.resolve([] as ConversationGroup[])
        : sql<ConversationGroup[]>`
      WITH c AS (${conversationsIn(sql, tenantId, from, to, sites)})
      SELECT ${b(sql`c.created_at`)} AS b, ${convKey} AS k, count(*)::int AS conversations,
        count(*) FILTER (WHERE handed)::int AS handoffs,
        count(*) FILTER (WHERE engaged AND NOT handed AND NOT down AND NOT gap)::int AS resolved
      FROM c GROUP BY 1, 2`,
    () => sql<{ id: string; name: string }[]>`SELECT id, name FROM tenants WHERE id = ${tenantId}`,
    () => (by === "assistant" ? sql<{ id: string; name: string }[]>`SELECT id, name FROM assistants WHERE tenant_id = ${tenantId}` : Promise.resolve([])),
    () => (by === "widget" ? sql<{ id: string; name: string }[]>`SELECT id, name FROM widgets WHERE tenant_id = ${tenantId}${inSites(sql, sites, sql`id`)}` : Promise.resolve([])),
    () =>
      sql<{ id: string; name: string; provider: string; base_url: string | null; input_price_per_mtok: number | null; output_price_per_mtok: number | null }[]>`
        SELECT id, name, provider, base_url, input_price_per_mtok, output_price_per_mtok FROM model_connections WHERE tenant_id = ${tenantId}`,
  ]);

  // Prices and kinds as on the overview: only console connections have prices; models on your network cost nothing.
  const models = d.models.forTenant(tenantId);
  const conn = new Map(connections.map((c) => [c.id, c]));
  const priced = new Map(
    connections.filter((c) => c.input_price_per_mtok !== null || c.output_price_per_mtok !== null).map((c) => [c.id, { inp: c.input_price_per_mtok ?? 0, out: c.output_price_per_mtok ?? 0 }]),
  );
  const withCost = priced.size > 0;
  const kinds = new Map<string, string>();
  const paid = (dep: string) => {
    if (!kinds.has(dep)) kinds.set(dep, deploymentKind(dep, conn.get(dep), models, d.cfg.OUTBOUND_ALLOW_PRIVATE_NETWORKS ?? false));
    return ["cloud", "other"].includes(kinds.get(dep)!);
  };
  const names = new Map<string, string>(
    by === "assistant" ? assistants.map((a) => [a.id, a.name]) : by === "widget" ? widgets.map((w) => [w.id, w.name]) : connections.map((c) => [c.id, c.name]),
  );

  const rows = new Map<string, UsageExportRow & { at: Date }>();
  const row = (at: Date, key: string | null): UsageExportRow & { at: Date } => {
    const id = by === "organisation" ? tenantId : key;
    const k = `${at.toISOString()}\u0000${id ?? ""}`;
    let r = rows.get(k);
    if (!r) {
      r = {
        at,
        bucket: "",
        bucketStart: "",
        bucketEnd: "",
        groupId: id,
        groupName: by === "organisation" ? (tenant[0]?.name ?? null) : id === null ? null : (names.get(id) ?? id),
        conversations: by === "connection" ? null : 0,
        handoffs: by === "connection" ? null : 0,
        resolved: by === "connection" ? null : 0,
        runs: 0,
        failedRuns: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        searches: 0,
        embedTokens: 0,
        reranks: 0,
        estimatedCost: withCost ? 0 : null,
        costPartial: false,
      };
      rows.set(k, r);
    }
    return r;
  };
  /**
   * Tokens read (the cache's included) and written on one model: the cost at its price (the prompt cache's tokens at
   * the input price), or a partial cost when an outside model has none.
   */
  const charge = (r: UsageExportRow, dep: string | null, read: number, out: number) => {
    if (!dep || read + out <= 0) return;
    const p = priced.get(dep);
    if (p && r.estimatedCost !== null) r.estimatedCost += (read * p.inp + out * p.out) / 1e6;
    else if (withCost && !p && paid(dep)) r.costPartial = true;
  };
  for (const g of runs) {
    const r = row(g.b, g.k);
    r.runs += g.runs;
    r.failedRuns += g.failed;
  }
  // Use not tied to an assistant or a site (model calls outside answers, indexing): a row without a group there.
  const spent = new Map<string, { r: UsageExportRow; dep: string | null; read: number; out: number }>();
  for (const u of use) {
    const r = row(u.b, u.k);
    if (u.unit === "input" || u.unit === "cache_read" || u.unit === "cache_write") r.inputTokens += u.q;
    if (u.unit === "output") r.outputTokens += u.q;
    if (u.unit === "cache_read") r.cacheReadTokens += u.q;
    if (u.unit === "cache_write") r.cacheWriteTokens += u.q;
    if (u.unit === "search") r.searches += u.q;
    if (u.unit === "embed") r.embedTokens += u.q;
    if (u.unit === "rerank") r.reranks += u.q;
    if (u.unit === "search" || u.unit === "embed" || u.unit === "rerank") continue;
    const k = `${u.b.toISOString()}\u0000${u.k ?? ""}\u0000${u.dep ?? ""}`;
    const m = spent.get(k) ?? spent.set(k, { r, dep: u.dep, read: 0, out: 0 }).get(k)!;
    if (u.unit === "output") m.out += u.q;
    else m.read += u.q;
  }
  for (const m of spent.values()) charge(m.r, m.dep, m.read, m.out);
  for (const c of conversations) {
    const r = row(c.b, c.k);
    r.conversations! += c.conversations;
    r.handoffs! += c.handoffs;
    r.resolved! += c.resolved;
  }

  // Each bucket ends where the next one starts. A day or a month by the rule of its start: one across a clock change
  // has 23 or 25 hours, and where clocks change at midnight (Santiago, Cairo) the next day starts at 01:00 or 00:00.
  // Where they go back at midnight (Azores, Havana) the first hour of the day happens twice: it starts at the first.
  // An hour is an hour, unless the clock moves by half an hour (Lord Howe): then it starts or ends at the change, the
  // first quarter hour in or out of it (offsets and their changes fall on quarter hours).
  const starts = [...new Set([...rows.values()].map((r) => r.at.toISOString()))];
  const edges = new Map<string, { s: Date; e: Date }>();
  if (starts.length) {
    const step = `1 ${bucket}`;
    const list =
      bucket === "hour"
        ? await sql<{ b: Date; s: Date; e: Date }[]>`
      SELECT b, s, coalesce((SELECT min(q) FROM generate_series(s + interval '15 minutes', s + interval '1 hour', interval '15 minutes') q
        WHERE date_trunc('hour', q, ${tz}) <> b), s + interval '1 hour') AS e
      FROM (SELECT b, coalesce((SELECT min(q) FROM generate_series(b, b + interval '45 minutes', interval '15 minutes') q WHERE date_trunc('hour', q, ${tz}) = b), b) AS s
        FROM unnest(${starts}::timestamptz[]) AS b) x`
        : await sql<{ b: Date; s: Date; e: Date }[]>`
      SELECT b, coalesce((SELECT min(q) FROM generate_series(b - interval '1 hour', b, interval '15 minutes') q WHERE date_trunc(${bucket}, q, ${tz}) = b), b) AS s,
        coalesce((SELECT min(q) FROM generate_series(n - interval '1 hour', n, interval '15 minutes') q WHERE date_trunc(${bucket}, q, ${tz}) = n), n) AS e
      FROM (SELECT b, date_trunc(${bucket}, (b AT TIME ZONE ${tz}) + ${step}::interval) AT TIME ZONE ${tz} AS n
        FROM unnest(${starts}::timestamptz[]) AS b) x`;
    for (const x of list) edges.set(x.b.toISOString(), { s: x.s, e: x.e });
  }
  const out = [...rows.values()].map(({ at, ...r }) => {
    const edge = edges.get(at.toISOString()) ?? { s: at, e: at };
    const start = withOffset(edge.s, tz);
    return {
      ...r,
      bucket: label(start.local, bucket),
      bucketStart: start.iso,
      bucketEnd: withOffset(edge.e, tz).iso,
      inputTokens: Math.round(r.inputTokens),
      outputTokens: Math.round(r.outputTokens),
      cacheReadTokens: Math.round(r.cacheReadTokens),
      cacheWriteTokens: Math.round(r.cacheWriteTokens),
      searches: Math.round(r.searches),
      embedTokens: Math.round(r.embedTokens),
      reranks: Math.round(r.reranks),
      estimatedCost: r.estimatedCost === null ? null : round6(r.estimatedCost),
      at,
    };
  });
  out.sort((a, b) => a.at.getTime() - b.at.getTime() || (a.groupName ?? "").localeCompare(b.groupName ?? "") || (a.groupId ?? "").localeCompare(b.groupId ?? ""));
  return {
    from: withOffset(from, tz).iso,
    to: withOffset(to, tz).iso,
    timeZone: tz,
    bucket,
    by,
    costEstimated: withCost,
    items: out.map(({ at: _, ...r }) => r),
  };
}

const CSV_GROUP: Record<UsageGroup, string> = { organisation: "organisation", assistant: "assistant", widget: "widget", connection: "connection" };

/**
 * The export as CSV for spreadsheets (lib/csv.ts: a byte order mark, quoted text kept from running as a formula, CRLF),
 * line by line (the route streams them). `semicolon` separates with ";" and writes decimals with a comma. The columns
 * of 1.0.55 (the prompt cache's tokens, searches, embedding tokens, documents ranked) come after the earlier ones.
 */
export function* usageCsvLines(e: UsageExport, separator: CsvSeparator): Generator<string> {
  const sep = separator === "semicolon" ? ";" : ",";
  const text = csvText;
  const num = (v: number | null) => csvNumber(v, separator);
  const g = CSV_GROUP[e.by];
  const head = [
    "bucket",
    "bucket_start",
    "bucket_end",
    `${g}_id`,
    `${g}_name`,
    "conversations",
    "handoffs",
    "resolved_by_assistant",
    "runs",
    "failed_runs",
    "input_tokens",
    "output_tokens",
    "estimated_cost",
    "cost_partial",
    "cache_read_tokens",
    "cache_write_tokens",
    "searches",
    "embedding_tokens",
    "reranked_documents",
  ];
  yield `${CSV_BOM}${head.join(sep)}${CSV_EOL}`;
  for (const r of e.items) {
    yield [
        text(r.bucket),
        text(r.bucketStart),
        text(r.bucketEnd),
        text(r.groupId),
        text(r.groupName),
        num(r.conversations),
        num(r.handoffs),
        num(r.resolved),
        num(r.runs),
        num(r.failedRuns),
        num(r.inputTokens),
        num(r.outputTokens),
        num(r.estimatedCost),
        r.costPartial ? "true" : "false",
        num(r.cacheReadTokens),
        num(r.cacheWriteTokens),
        num(r.searches),
        num(r.embedTokens),
        num(r.reranks),
      ].join(sep) + CSV_EOL;
  }
}

/** The whole export as one CSV text. */
export const usageCsv = (e: UsageExport, separator: CsvSeparator): string => [...usageCsvLines(e, separator)].join("");
