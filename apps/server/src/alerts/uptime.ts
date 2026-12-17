/**
 * When the server answered (E8). Every instance writes a heartbeat each minute: the latest stretch of time
 * (`uptime_spans`) is extended, or, after a gap longer than GAP_MS (nobody answered: the server or its database was
 * down), a new one starts and the gap is recorded as a `server_down` alert, announced once with both times. Monthly
 * availability is the share of the month covered by stretches. A heartbeat is written only by an instance that can
 * write to its database and is not shutting down, so it measures what visitors get: an answer needs both.
 *
 * What this cannot see: the server up but unreachable from outside (the proxy, the certificate, DNS). An outside
 * probe of /readyz covers that (docs/operations.md), and the two are read together.
 */
import type { AvailabilityMonth } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { recordPast } from "./store.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export const HEARTBEAT_MS = 60_000;
/** A gap longer than this between two heartbeats is time nobody answered (two missed heartbeats and a margin). */
export const GAP_MS = 150_000;
const MINUTE = 60_000;

/** One heartbeat. Returns the gap it closed, when the server had not answered for longer than GAP_MS. */
export async function heartbeat(sql: Sql, gapMs = GAP_MS): Promise<{ from: Date; to: Date } | null> {
  return sql.begin(async (tx) => {
    // One writer at a time across instances: two must not both start a new stretch.
    await tx`SELECT pg_advisory_xact_lock(hashtextextended('m-ai-a:uptime', 0))`;
    const [last] = await tx<{ id: string; last_at: Date; now: Date }[]>`
      SELECT id, last_at, now() AS now FROM uptime_spans ORDER BY last_at DESC LIMIT 1`;
    const [{ now }] = last ? [last] : await tx<{ now: Date }[]>`SELECT now() AS now`;
    if (last && now.getTime() - last.last_at.getTime() <= gapMs) {
      await tx`UPDATE uptime_spans SET last_at = greatest(last_at, ${now}) WHERE id = ${last.id}`;
      return null;
    }
    await tx`INSERT INTO uptime_spans (started_at, last_at) VALUES (${now}, ${now})`;
    if (!last) return null;
    const gap = { from: last.last_at, to: now };
    const minutes = Math.round((gap.to.getTime() - gap.from.getTime()) / MINUTE);
    await recordPast(tx, null, { code: "server_down", severity: "critical", params: { minutes, from: gap.from.toISOString(), to: gap.to.toISOString() }, ...gap });
    return gap;
  });
}

export interface Span {
  started_at: Date;
  last_at: Date;
}

/** When measuring started (the first heartbeat ever), or null. */
export async function measuredSince(db: Tx): Promise<Date | null> {
  const [r] = await db<{ first: Date | null }[]>`SELECT min(started_at) AS first FROM uptime_spans`;
  return r?.first ?? null;
}

/**
 * The time in [from, to) that no stretch covers, as outages. The latest stretch counts up to `to` while its last
 * heartbeat is at most GAP_MS before `now` (the server answers now).
 */
export function outagesIn(spans: Span[], from: Date, to: Date, now: Date, gapMs = GAP_MS): { from: Date; to: Date }[] {
  const covered = spans
    .map((s, i) => {
      const live = i === spans.length - 1 && now.getTime() - s.last_at.getTime() <= gapMs;
      return { a: s.started_at.getTime(), b: live ? Math.max(s.last_at.getTime(), now.getTime()) : s.last_at.getTime() };
    })
    .sort((x, y) => x.a - y.a);
  const out: { from: Date; to: Date }[] = [];
  let at = from.getTime();
  const end = Math.min(to.getTime(), now.getTime());
  for (const c of covered) {
    if (c.b <= at) continue;
    if (c.a >= end) break;
    if (c.a > at) out.push({ from: new Date(at), to: new Date(c.a) });
    at = Math.max(at, c.b);
  }
  if (at < end) out.push({ from: new Date(at), to: new Date(end) });
  return out;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/** The UTC month YYYY-MM as [start, end). */
export function monthBounds(month: string): { from: Date; to: Date } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 1)) };
}

export const monthOf = (d: Date) => d.toISOString().slice(0, 7);

/** The `count` UTC months up to the one of `now`, newest first. */
export function lastMonths(now: Date, count: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) out.push(monthOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
  return out;
}

/**
 * Availability of one month: from the later of its start, when measuring started and `notBefore` (an organization's
 * creation), to its end or now. Null figures when none of the month was measured.
 */
export async function monthAvailability(db: Tx, month: string, o: { targetPercent: number; notBefore?: Date | null; now?: Date; since?: Date | null }): Promise<AvailabilityMonth> {
  const now = o.now ?? new Date();
  const b = monthBounds(month);
  const since = o.since === undefined ? await measuredSince(db) : o.since;
  const from = new Date(Math.max(b.from.getTime(), since?.getTime() ?? Infinity, o.notBefore?.getTime() ?? 0));
  const to = new Date(Math.min(b.to.getTime(), now.getTime()));
  if (!since || from >= to) {
    return { month, from: b.from.toISOString(), to: to.toISOString(), availablePercent: null, downMinutes: 0, belowTarget: false, outages: [] };
  }
  const spans = await db<Span[]>`
    SELECT started_at, last_at FROM uptime_spans WHERE last_at >= ${new Date(from.getTime() - GAP_MS)} AND started_at < ${to} ORDER BY started_at`;
  // Every stretch that starts before `to` is here, so the last one is the latest of all when it can still be running.
  const outages = outagesIn(spans, from, to, now);
  const total = to.getTime() - from.getTime();
  const down = outages.reduce((sum, x) => sum + (x.to.getTime() - x.from.getTime()), 0);
  const percent = round2(((total - down) / total) * 100);
  return {
    month,
    from: from.toISOString(),
    to: to.toISOString(),
    availablePercent: percent,
    downMinutes: round2(down / MINUTE),
    belowTarget: percent < o.targetPercent,
    outages: outages.map((x) => ({ from: x.from.toISOString(), to: x.to.toISOString(), minutes: round2((x.to.getTime() - x.from.getTime()) / MINUTE) })),
  };
}

/** An organization's answers in [from, to) and the share that failed with an error (percent), for its monthly figure. */
export async function answerFailures(db: Tx, tenantId: string, from: Date, to: Date): Promise<{ answers: number; failedPercent: number | null }> {
  const [r] = await db<{ answers: number; failed: number }[]>`
    SELECT count(*)::int AS answers, count(*) FILTER (WHERE status = 'failed')::int AS failed
    FROM runs WHERE tenant_id = ${tenantId} AND created_at >= ${from} AND created_at < ${to} AND status IN ('completed', 'failed')`;
  return { answers: r!.answers, failedPercent: r!.answers ? round2((r!.failed / r!.answers) * 100) : null };
}
