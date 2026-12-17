/**
 * The metering ledger (1.0.55, migration 075): one append-only row per consumption in usage_events, the usage ledger
 * its rollup in the same statement, and the figures up to 1.0.54 carried across. Needs TEST_DATABASE_URL (the schema
 * is dropped and recreated); skipped otherwise.
 */
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createSql, type Sql } from "../src/db/pool.js";
import { MIGRATIONS_DIR, migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { ingesting, meterUsage, usageEventsOf } from "../src/insights/usageMeter.js";
import { newId } from "../src/lib/ids.js";
import { createLogger } from "../src/lib/log.js";
import { tokensUsedToday } from "../src/lib/rateLimit.js";
import {
  emptyTotals,
  identified,
  meterInScope,
  modelTokens,
  recordUsage,
  settleUsage,
  trackUsageWrite,
  usageScope,
  usageTotals,
  USAGE_UNITS,
  withUsageScope,
  type UsageEvent,
} from "../src/lib/usageEvents.js";
import { tokensOf } from "../src/models/anthropic.js";
import { ModelRegistry, type ModelUsage } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest, TokenUsage } from "../src/models/types.js";
import { noteFailover, noteHelperUsage } from "../src/runs/timings.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;

/** Read-only, before upgrading to 1.0.55: runs whose helper calls say more tokens than the run itself (075 cuts them). */
const HELPERS_OVER_RUNS = `
  SELECT count(*)::int AS runs, coalesce(sum(greatest(s.hin - coalesce(r.input_tokens, 0), 0)), 0)::int AS input_over,
    coalesce(sum(greatest(s.hout - coalesce(r.output_tokens, 0), 0)), 0)::int AS output_over
  FROM runs r,
    LATERAL (SELECT coalesce(sum((h->>'inputTokens')::bigint), 0) AS hin, coalesce(sum((h->>'outputTokens')::bigint), 0) AS hout
             FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.timings->'helpers') = 'array' THEN r.timings->'helpers' ELSE '[]'::jsonb END) h) s
  WHERE s.hin > coalesce(r.input_tokens, 0) OR s.hout > coalesce(r.output_tokens, 0)`;
const METER = "075_usage_events.sql";
const SITE = "https://www.example.org";
const SECRET = "test-secret-key-0123456789abcdefghijkl";

describe("usage events of one model call", () => {
  const call = (u: Partial<ModelUsage>): ModelUsage => ({ deployment: "dep", tenantId: "ten_a", inputTokens: 0, outputTokens: 0, helper: false, ...u });
  const units = (events: UsageEvent[]) => Object.fromEntries(events.map((e) => [e.unit, e.quantity]));

  it("writes input without the cache's tokens, and the cache's reads and writes apart", () => {
    const e = usageEventsOf(call({ inputTokens: 1000, cacheReadTokens: 600, cacheWriteTokens: 300, outputTokens: 50 }), undefined);
    expect(units(e)).toEqual({ input: 100, output: 50, cache_read: 600, cache_write: 300 });
    expect(e.every((x) => x.tenantId === "ten_a" && x.deploymentId === "dep" && x.source === "other" && x.runId === null)).toBe(true);
    // Anthropic says input without the cache: every token read is the sum, and the cache's come back apart.
    const t = tokensOf({ input_tokens: 100, cache_read_input_tokens: 600, cache_creation_input_tokens: 300, output_tokens: 50 });
    expect(t).toEqual({ inputTokens: 1000, outputTokens: 50, cacheReadTokens: 600, cacheWriteTokens: 300 });
    expect(units(usageEventsOf(call(t), undefined))).toEqual({ input: 100, output: 50, cache_read: 600, cache_write: 300 });
    // Nothing is written for nothing used, and never a negative input (a provider whose figures do not add up).
    expect(usageEventsOf(call({}), undefined)).toEqual([]);
    expect(units(usageEventsOf(call({ inputTokens: 10, cacheReadTokens: 30 }), undefined))).toEqual({ cache_read: 30 });
  });

  it("takes whose use it is from the scope: an answer's run, its helper calls, a web search, a named source", () => {
    const run = { tenantId: "ten_r", assistantId: "ast_1", widgetId: "wgt_1", runId: "run_1" };
    const answer = usageEventsOf(call({ tenantId: null, inputTokens: 5 }), run);
    expect(answer).toEqual([{ tenantId: "ten_r", assistantId: "ast_1", widgetId: "wgt_1", runId: "run_1", source: "answer", unit: "input", quantity: 5, deploymentId: "dep", at: answer[0]!.at }]);
    expect(usageEventsOf(call({ inputTokens: 5, helper: true }), run)[0]).toMatchObject({ source: "helper", tenantId: "ten_a" });
    expect(units(usageEventsOf(call({ inputTokens: 5, helper: true, webSearch: { searches: 2 } }), run))).toEqual({ input: 5, search: 2 });
    expect(usageEventsOf(call({ inputTokens: 5, helper: true, webSearch: { searches: 1 } }), { ...run, source: "eval" })[0]!.source).toBe("official_search");
    expect(usageEventsOf(call({ inputTokens: 5 }), { source: "topic_report" })[0]!.source).toBe("topic_report");
    // No tenant on the call or the scope: nobody's use, nothing written.
    expect(usageEventsOf(call({ tenantId: null, inputTokens: 5 }), { source: "eval" })).toEqual([]);
  });

  it("nests scopes: an inner one adds to the outer, and the outer waits for the inner's writes", async () => {
    let done = false;
    await withUsageScope({ tenantId: "ten_a", runId: "run_1" }, async () => {
      await withUsageScope({ source: "official_search" }, async () => {
        expect(usageScope()).toMatchObject({ tenantId: "ten_a", runId: "run_1", source: "official_search" });
        trackUsageWrite(new Promise((r) => setTimeout(() => r((done = true)), 50)));
      });
      await settleUsage();
      expect(done).toBe(true);
    });
    expect(usageScope()).toBeUndefined();
  });

  it("waits for a scope's writes a few seconds at most: what is slower goes on in the background", async () => {
    let done = false;
    await withUsageScope({ tenantId: "ten_a" }, async () => {
      trackUsageWrite(new Promise((r) => setTimeout(() => r((done = true)), 300)));
      const t0 = Date.now();
      expect(await settleUsage(50)).toBe(false);
      expect(Date.now() - t0).toBeLessThan(250);
      expect(done).toBe(false);
      expect(await settleUsage(2000)).toBe(true);
      expect(done).toBe(true);
    });
    // Nothing to wait for: at once.
    expect(await settleUsage()).toBe(true);
  });

  it("writes use no model call reports (a law text read) as the scope's, only where the scope has a sink", async () => {
    const seen: UsageEvent[][] = [];
    const read = { source: "law_read", unit: "search", quantity: 2, deploymentId: "normattiva" } as const;
    meterInScope([read]);
    await withUsageScope({ tenantId: "ten_a", source: "eval" }, async () => meterInScope([read]));
    expect(seen).toEqual([]);
    await withUsageScope({ tenantId: "ten_a", assistantId: "ast_1", widgetId: "wgt_1", runId: "run_1", sink: (e) => seen.push(e) }, async () => {
      meterInScope([read]);
      // A request's tenant, known only once signed in.
      await withUsageScope({ tenantId: null, tenantOf: () => "ten_b" }, async () => meterInScope([read]));
    });
    expect(seen).toEqual([
      [{ tenantId: "ten_a", assistantId: "ast_1", widgetId: "wgt_1", runId: "run_1", ...read }],
      [{ tenantId: "ten_b", assistantId: "ast_1", widgetId: "wgt_1", runId: "run_1", ...read }],
    ]);
  });

  it("gives each event its own id once, so a write tried again is the same events", () => {
    const at = new Date("2026-12-01T00:00:00Z");
    const [a, b] = identified([
      { tenantId: "ten_a", source: "answer", unit: "input", quantity: 1 },
      { id: "00000000-0000-4000-8000-000000000001", tenantId: "ten_a", source: "answer", unit: "output", quantity: 1, at },
    ]);
    expect(a!.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(a!.at).toBeInstanceOf(Date);
    expect(b).toEqual({ id: "00000000-0000-4000-8000-000000000001", tenantId: "ten_a", source: "answer", unit: "output", quantity: 1, at });
    expect(identified([a!])).toEqual([a]);
  });
});

describe("metering the search models: embeddings and the reranker", () => {
  let server: Server;
  let base = "";
  let fail = false;
  /** Tokens the embeddings API says it read (null: it says none). */
  let said: number | null = 7;

  beforeAll(async () => {
    server = createServer((rq, rs) => {
      let body = "";
      rq.on("data", (d) => (body += d));
      rq.on("end", () => {
        if (fail) return rs.writeHead(500).end("busy");
        const b = JSON.parse(body) as { input?: string[]; documents?: string[] };
        rs.setHeader("content-type", "application/json");
        if (rq.url?.endsWith("/embeddings"))
          return rs.end(JSON.stringify({ data: b.input!.map((_, index) => ({ index, embedding: [1, 0, 0] })), ...(said === null ? {} : { usage: { prompt_tokens: said, total_tokens: said } }) }));
        rs.end(JSON.stringify({ results: b.documents!.map((_, index) => ({ index, relevance_score: 1 - index / 10 })) }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  });

  afterAll(async () => {
    await new Promise((r) => server?.close(r));
  });

  const registry = () => {
    const m = new ModelRegistry({
      deployments: [{ id: "extractive", provider: "builtin-extractive" }],
      aliases: { standard: ["extractive"] },
      embeddings: { id: "emb", baseUrl: base, model: "e-1" },
      rerank: { id: "rr", baseUrl: base, model: "r-1" },
    });
    const calls: { u: ModelUsage; events: UsageEvent[] }[] = [];
    m.setUsageListener((u) => calls.push({ u, events: usageEventsOf(u, usageScope()) }));
    return { m, calls };
  };
  const brief = (e: UsageEvent) => [e.tenantId, e.source, e.unit, e.quantity, e.deploymentId, e.runId ?? null];

  it("counts the tokens of each embedding request and the documents of each rerank, as the tenant's of the view or the scope", async () => {
    const { m, calls } = registry();
    // In an answer (the root registry, the run's scope): the question's embedding and the reranking are retrieval.
    await withUsageScope({ tenantId: "ten_r", runId: "run_1" }, async () => {
      expect(await m.embeddings!.embed(["question"])).toHaveLength(1);
      expect(await m.reranker!.rerank("question", ["a", "b", "c"], 2)).toEqual([0, 1, 2]);
    });
    // A tenant's own view: its tenant, whatever the scope.
    await m.forTenant("ten_t").embeddings!.embed(["x", "y"]);
    // Sources indexed (ingest): its own source, the tenant of the job or request it runs in.
    await withUsageScope({ tenantId: "ten_i" }, () => ingesting(m.embeddings!).embed(["chunk"]));
    // The API saying no usage: estimated from the texts.
    said = null;
    await withUsageScope({ tenantId: "ten_e" }, () => m.embeddings!.embed(["abcdefgh".repeat(10)]));
    said = 7;
    expect(calls.flatMap((c) => c.events.map(brief))).toEqual([
      ["ten_r", "retrieval", "embed", 7, "emb", "run_1"],
      ["ten_r", "retrieval", "rerank", 3, "rr", "run_1"],
      ["ten_t", "retrieval", "embed", 7, "emb", null],
      ["ten_i", "ingest", "embed", 7, "emb", null],
      ["ten_e", "retrieval", "embed", calls[4]!.u.embedTokens!, "emb", null],
    ]);
    expect(calls[4]!.u.embedTokens).toBeGreaterThan(0);
    // No input or output tokens: nothing for the token budget.
    expect(calls.every((c) => c.u.inputTokens === 0 && c.u.outputTokens === 0)).toBe(true);
  });

  it("counts nothing for a request the API did not answer, nor for nobody's call", async () => {
    const { m, calls } = registry();
    fail = true;
    try {
      await withUsageScope({ tenantId: "ten_f" }, async () => {
        await expect(m.embeddings!.embed(["x"])).rejects.toThrow();
        await expect(m.reranker!.rerank("q", ["a"], 1)).rejects.toThrow();
      });
    } finally {
      fail = false;
    }
    expect(calls).toEqual([]);
    // Outside any scope and on the root: told, but nobody's (nothing written).
    await m.embeddings!.embed(["x"]);
    expect(calls.map((c) => c.events)).toEqual([[]]);
  });
});

/** A model with known usage per call, the prompt cache's included. */
class Stub implements ChatModel {
  readonly provider = "test";
  readonly model = "stub";
  constructor(
    readonly id: string,
    readonly usage: TokenUsage,
  ) {}
  available() {
    return true;
  }
  async *stream(_req: ChatRequest): AsyncIterable<ChatChunk> {
    yield { type: "text", text: `Answer from ${this.id}.` };
    yield { type: "usage", ...this.usage };
  }
}

interface LedgerRow {
  tenant_id: string;
  widget_id: string;
  day: string;
  input_tokens: string;
  output_tokens: string;
  cache_read_tokens: string;
  cache_write_tokens: string;
  searches: string;
  embed_tokens: string;
  reranks: string;
  runs: number;
}

/** The ledger as numbers, per tenant, widget and day. */
async function ledgerRows(sql: Sql) {
  const rows = await sql<LedgerRow[]>`
    SELECT tenant_id, widget_id, to_char(day, 'YYYY-MM-DD') AS day, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
      searches, embed_tokens, reranks, runs
    FROM usage_ledger ORDER BY tenant_id, widget_id, day`;
  return rows.map((r) => ({
    key: `${r.tenant_id}/${r.widget_id}/${r.day}`,
    input: Number(r.input_tokens),
    output: Number(r.output_tokens),
    cache_read: Number(r.cache_read_tokens),
    cache_write: Number(r.cache_write_tokens),
    search: Number(r.searches),
    embed: Number(r.embed_tokens),
    rerank: Number(r.reranks),
    runs: r.runs,
  }));
}

/** The events summed the way the ledger is kept: per tenant, widget ('' for none) and UTC day. */
async function eventSums(sql: Sql) {
  const rows = await sql<{ key: string; unit: string; q: string }[]>`
    SELECT tenant_id || '/' || coalesce(widget_id, '') || '/' || to_char((created_at AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS key, unit, sum(quantity) AS q
    FROM usage_events GROUP BY 1, 2`;
  const out = new Map<string, Record<string, number>>();
  for (const r of rows) (out.get(r.key) ?? out.set(r.key, { ...emptyTotals() }).get(r.key)!)[r.unit] = Number(r.q);
  return out;
}

/** The rollup holds exactly the sum of the events, unit by unit, and no day without events has any quantity. */
async function expectRollupEqualsEvents(sql: Sql) {
  const sums = await eventSums(sql);
  for (const row of await ledgerRows(sql)) {
    const s = sums.get(row.key) ?? emptyTotals();
    for (const u of USAGE_UNITS) expect([row.key, u, row[u]]).toEqual([row.key, u, s[u as keyof typeof s] ?? 0]);
    sums.delete(row.key);
  }
  expect([...sums.keys()]).toEqual([]);
}

describe.skipIf(!DB)("usage events (postgres)", () => {
  let sql: Sql;
  let tenantId = "";
  let other = "";

  beforeAll(async () => {
    sql = createSql(DB!, 6);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    tenantId = await createTenant(sql, "Comune");
    other = await createTenant(sql, "Altro");
  });

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  it("writes each unit as it comes and rolls it up per tenant, widget and UTC day in the same statement", async () => {
    const at = new Date("2026-12-10T23:59:59Z");
    const next = new Date("2026-12-11T00:00:00Z");
    const base = { tenantId, assistantId: "ast_1", widgetId: "wgt_1", runId: "run_1", deploymentId: "dep_a" } as const;
    const written = await recordUsage(sql, [
      { ...base, source: "answer", unit: "input", quantity: 120, at },
      { ...base, source: "answer", unit: "output", quantity: 30, at },
      { ...base, source: "answer", unit: "cache_read", quantity: 900, at },
      { ...base, source: "answer", unit: "cache_write", quantity: 400, at },
      { ...base, source: "official_search", unit: "search", quantity: 1, at },
      { ...base, source: "retrieval", unit: "embed", quantity: 12, deploymentId: "embeddings", at },
      { ...base, source: "retrieval", unit: "rerank", quantity: 20, deploymentId: "rerank", at },
      // The next UTC day, and use that belongs to no widget.
      { ...base, source: "answer", unit: "input", quantity: 5, at: next },
      { tenantId, source: "ingest", unit: "embed", quantity: 700, deploymentId: "embeddings", at },
    ]);
    expect(written).toBe(9);
    const rows = await ledgerRows(sql);
    expect(rows.find((r) => r.key === `${tenantId}/wgt_1/2026-12-10`)).toEqual({
      key: `${tenantId}/wgt_1/2026-12-10`,
      input: 120,
      output: 30,
      cache_read: 900,
      cache_write: 400,
      search: 1,
      embed: 12,
      rerank: 20,
      runs: 0,
    });
    expect(rows.find((r) => r.key === `${tenantId}/wgt_1/2026-12-11`)).toMatchObject({ input: 5, output: 0 });
    expect(rows.find((r) => r.key === `${tenantId}//2026-12-10`)).toMatchObject({ embed: 700, input: 0 });
    await expectRollupEqualsEvents(sql);

    const day = await usageTotals(sql, tenantId, at, { to: next });
    expect(day).toEqual({ input: 120, output: 30, cache_read: 900, cache_write: 400, search: 1, embed: 712, rerank: 20 });
    // Cache tokens are model tokens, apart from input.
    expect(modelTokens(day)).toBe(1450);
    expect(await usageTotals(sql, tenantId, at, { runId: "run_1" })).toMatchObject({ input: 125, embed: 12 });
    // A person limited to some sites: their widgets only, never use that belongs to no widget.
    expect(await usageTotals(sql, tenantId, at, { sites: ["wgt_1"] })).toMatchObject({ input: 125, embed: 12 });
    expect(await usageTotals(sql, tenantId, at, { sites: [] })).toEqual(emptyTotals());
    expect(await usageTotals(sql, other, at)).toEqual(emptyTotals());
  });

  it("leaves out quantities that are not a whole number above 0, and events of a tenant that no longer exists", async () => {
    const at = new Date("2026-12-12T10:00:00Z");
    const e = (quantity: number, tenant = other): UsageEvent => ({ tenantId: tenant, widgetId: "wgt_9", source: "answer", unit: "input", quantity, at });
    expect(await recordUsage(sql, [e(0), e(-3), e(Number.NaN), e(0.4), e(7), e(9, "ten_gone")])).toBe(1);
    expect(await usageTotals(sql, other, at)).toMatchObject({ input: 7 });
    expect(await recordUsage(sql, [])).toBe(0);
    await expectRollupEqualsEvents(sql);
  });

  it("is append-only: a row is never changed", async () => {
    await expect(sql`UPDATE usage_events SET quantity = quantity + 1`).rejects.toThrow(/append-only/);
    await expect(sql`INSERT INTO usage_events (tenant_id, source, unit, quantity) VALUES (${tenantId}, 'answer', 'coins', 1)`).rejects.toThrow();
    await expect(sql`INSERT INTO usage_events (tenant_id, source, unit, quantity) VALUES (${tenantId}, 'answer', 'input', 0)`).rejects.toThrow();
  });

  it("adds concurrent writers up exactly, on the same ledger rows", async () => {
    const at = new Date("2026-12-13T08:00:00Z");
    const batch = (i: number): UsageEvent[] => [
      { tenantId, widgetId: "wgt_c", source: "answer", unit: "input", quantity: 10 + i, at },
      { tenantId, widgetId: "wgt_d", source: "helper", unit: "output", quantity: 1, at },
      { tenantId, source: "eval", unit: "input", quantity: 2, at },
    ];
    await Promise.all(Array.from({ length: 40 }, (_, i) => recordUsage(sql, batch(i))));
    const t = await usageTotals(sql, tenantId, at, { to: new Date("2026-12-14T00:00:00Z") });
    expect(t.input).toBe(40 * 10 + (39 * 40) / 2 + 40 * 2);
    expect(t.output).toBe(40);
    await expectRollupEqualsEvents(sql);
  });

  it("counts a new run as one answer of its day, and no longer its tokens: they arrive as events", async () => {
    await sql`INSERT INTO assistants (id, tenant_id, name, greeting) VALUES ('ast_r', ${tenantId}, 'A', 'Hi')`;
    await sql`INSERT INTO widgets (id, tenant_id, assistant_id, name, theme, features, identity_secret) VALUES ('wgt_r', ${tenantId}, 'ast_r', 'W', '{}', '{}', 'x')`;
    await sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind) VALUES ('cnv_r', ${tenantId}, 'ast_r', 'wgt_r', 'anon:x', 'anonymous')`;
    await sql`INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version, input_tokens, output_tokens, created_at)
              VALUES ('run_r', ${tenantId}, 'cnv_r', 'wgt_r', 'msg_x', 'completed', 'standard', 1, 50, 5, '2026-12-14T09:00:00Z')`;
    await sql`UPDATE runs SET input_tokens = 70 WHERE id = 'run_r'`;
    const row = (await ledgerRows(sql)).find((r) => r.key === `${tenantId}/wgt_r/2026-12-14`);
    expect(row).toMatchObject({ runs: 1, input: 0, output: 0 });
    await expectRollupEqualsEvents(sql);
  });

  it("writes an event once by its id: a write tried again after a failure whose outcome is not known adds nothing", async () => {
    const at = new Date("2026-12-15T08:00:00Z");
    const events = identified([
      { tenantId, widgetId: "wgt_i", source: "answer", unit: "input", quantity: 11, at },
      { tenantId, widgetId: "wgt_i", source: "answer", unit: "output", quantity: 2, at },
    ]);
    expect(await recordUsage(sql, events)).toBe(2);
    expect(await recordUsage(sql, events)).toBe(0);
    // The meter's first try is committed, then its connection is lost: it tries again, with the same events.
    let tries = 0;
    const query = sql as unknown as (s: TemplateStringsArray, ...v: unknown[]) => Promise<unknown>;
    const lost = ((strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = query(strings, ...values);
      return ++tries === 1 ? q.then(() => Promise.reject(new Error("connection lost"))) : q;
    }) as unknown as Sql;
    const log = { warn: vi.fn(), error: vi.fn() };
    await withUsageScope({ tenantId }, async () => {
      meterUsage(lost, log, [{ tenantId, widgetId: "wgt_i", source: "answer", unit: "input", quantity: 5, at }]);
      expect(await settleUsage(5000)).toBe(true);
    });
    expect([tries, log.warn.mock.calls.length, log.error.mock.calls.length]).toEqual([2, 1, 0]);
    expect(await usageTotals(sql, tenantId, at, { widgetId: "wgt_i" })).toMatchObject({ input: 16, output: 2 });
    await expectRollupEqualsEvents(sql);
  });

  it("empties the run id of a run that goes with its conversation, and allows no other change", async () => {
    const at = new Date("2026-12-16T09:00:00Z");
    await sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind) VALUES ('cnv_p', ${tenantId}, 'ast_r', 'wgt_r', 'anon:p', 'anonymous')`;
    await sql`INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version, created_at)
              VALUES ('run_p', ${tenantId}, 'cnv_p', 'wgt_r', 'msg_p', 'completed', 'standard', 1, ${at})`;
    const base = { tenantId, assistantId: "ast_r", widgetId: "wgt_r", source: "answer", unit: "input", at } as const;
    await recordUsage(sql, [
      { ...base, runId: "run_p", quantity: 40 },
      { ...base, runId: "run_r", quantity: 3 },
    ]);
    // Only that change: no other column with it, no other run id.
    await expect(sql`UPDATE usage_events SET run_id = NULL, quantity = 1 WHERE run_id = 'run_p'`).rejects.toThrow(/append-only/);
    await expect(sql`UPDATE usage_events SET run_id = NULL, widget_id = 'wgt_x' WHERE run_id = 'run_p'`).rejects.toThrow(/append-only/);
    await expect(sql`UPDATE usage_events SET run_id = 'run_x' WHERE run_id = 'run_p'`).rejects.toThrow(/append-only/);
    const ledger = await ledgerRows(sql);
    // The visitor erases the conversation: its run goes, the figures stay without its id.
    await sql`DELETE FROM conversations WHERE id = 'cnv_p'`;
    const rows = await sql<{ run_id: string | null; quantity: string }[]>`
      SELECT run_id, quantity FROM usage_events WHERE tenant_id = ${tenantId} AND created_at = ${at} ORDER BY quantity`;
    expect(rows.map((r) => [r.run_id, Number(r.quantity)])).toEqual([
      ["run_r", 3],
      [null, 40],
    ]);
    expect(await ledgerRows(sql)).toEqual(ledger);
    await expectRollupEqualsEvents(sql);
  });

  it("goes with its tenant, runs and all", async () => {
    const gone = await createTenant(sql, "Via");
    await sql`INSERT INTO assistants (id, tenant_id, name, greeting) VALUES ('ast_g', ${gone}, 'A', 'Hi')`;
    await sql`INSERT INTO widgets (id, tenant_id, assistant_id, name, theme, features, identity_secret) VALUES ('wgt_g', ${gone}, 'ast_g', 'W', '{}', '{}', 'x')`;
    await sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind) VALUES ('cnv_g', ${gone}, 'ast_g', 'wgt_g', 'anon:g', 'anonymous')`;
    await sql`INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version) VALUES ('run_g', ${gone}, 'cnv_g', 'wgt_g', 'msg_g', 'completed', 'standard', 1)`;
    await recordUsage(sql, [{ tenantId: gone, widgetId: "wgt_g", runId: "run_g", source: "answer", unit: "input", quantity: 9 }]);
    await sql`DELETE FROM tenants WHERE id = ${gone}`;
    expect(await sql`SELECT 1 FROM usage_events WHERE tenant_id = ${gone} UNION ALL SELECT 1 FROM usage_ledger WHERE tenant_id = ${gone}`).toHaveLength(0);
    await expectRollupEqualsEvents(sql);
  });
});

describe.skipIf(!DB)("migration 075: the figures up to 1.0.54 carried into events (postgres)", () => {
  let sql: Sql;
  let dir = "";

  beforeAll(() => {
    sql = createSql(DB!, 2);
    dir = mkdtempSync(join(tmpdir(), "ga-migrations-"));
    for (const f of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql") && f < METER)) copyFileSync(join(MIGRATIONS_DIR, f), join(dir, f));
  });

  afterAll(async () => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    await sql?.end({ timeout: 5 });
  });

  it("keeps every tenant's, widget's and day's tokens and answers, by run, helper and model where they are known", async () => {
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql, dir);
    const a = await createTenant(sql, "A");
    const b = await createTenant(sql, "B");
    for (const [t, i] of [[a, 0], [a, 1], [b, 2]] as const) {
      await sql`INSERT INTO assistants (id, tenant_id, name, greeting) VALUES (${`ast_${i}`}, ${t}, 'A', 'Hi')`;
      await sql`INSERT INTO widgets (id, tenant_id, assistant_id, name, theme, features, identity_secret) VALUES (${`wgt_${i}`}, ${t}, ${`ast_${i}`}, 'W', '{}', '{}', 'x')`;
      await sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind) VALUES (${`cnv_${i}`}, ${t}, ${`ast_${i}`}, ${`wgt_${i}`}, 'anon:x', 'anonymous')`;
    }
    let n = 0;
    const run = (tenant: string, i: number, at: string, inp: number | null, out: number | null, dep: string | null, helpers: unknown = null) =>
      sql`INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version, input_tokens, output_tokens, deployment_id, timings, created_at)
          VALUES (${`run_${n++}`}, ${tenant}, ${`cnv_${i}`}, ${`wgt_${i}`}, 'msg_x', 'completed', 'standard', 1, ${inp}, ${out}, ${dep},
            ${helpers === null ? null : sql.json({ helpers } as never)}, ${at}::timestamptz)`;
    await run(a, 0, "2026-11-30T23:59:59Z", 100, 10, "dep_a", [{ deployment: "dep_h", inputTokens: 30, outputTokens: 4 }]);
    await run(a, 0, "2026-12-01T00:00:00Z", 200, 20, "dep_a");
    await run(a, 1, "2026-12-01T12:00:00Z", null, null, null);
    await run(b, 2, "2026-12-01T12:00:00Z", 50, 5, "dep_b", "not a list");
    // Helper calls whose figures are more than the run's own: carried up to the run's figure, never beyond it.
    await run(a, 0, "2026-12-02T08:00:00Z", 20, 2, "dep_a", [
      { deployment: "dep_h", inputTokens: 30, outputTokens: 4 },
      { deployment: "dep_h2", inputTokens: 10, outputTokens: 1 },
    ]);
    // A run kept past the retention period (its conversation still open) on a day the ledger has dropped since.
    await run(a, 0, "2026-01-05T08:00:00Z", 60, 6, "dep_a");
    await sql`DELETE FROM usage_ledger WHERE tenant_id = ${a} AND day = '2026-01-05'`;
    // The check before upgrading: runs whose helper calls say more than the run itself.
    expect(await sql.unsafe(HELPERS_OVER_RUNS)).toEqual([{ runs: 1, input_over: 20, output_over: 3 }]);
    // A conversation deleted since: its tokens stay in the ledger only.
    await sql`UPDATE usage_ledger SET input_tokens = input_tokens + 1000, output_tokens = output_tokens + 100, runs = runs + 2
              WHERE tenant_id = ${a} AND widget_id = 'wgt_1' AND day = '2026-12-01'`;
    await sql`INSERT INTO usage_ledger (tenant_id, widget_id, day, input_tokens, output_tokens, runs) VALUES (${b}, 'wgt_gone', '2026-11-15', 77, 7, 1)`;
    // Model calls outside answers, per hour.
    await sql`INSERT INTO model_usage (tenant_id, hour, deployment_id, input_tokens, output_tokens) VALUES
              (${a}, '2026-12-01T09:00:00Z', 'dep_a', 300, 40), (${b}, '2026-12-02T10:00:00Z', 'dep_b', 0, 9)`;
    // The ledger as 1.0.54 kept it (tokens and answers only).
    const before = (
      await sql<{ key: string; inp: string; out: string; runs: number }[]>`
        SELECT tenant_id || '/' || widget_id || '/' || to_char(day, 'YYYY-MM-DD') AS key, input_tokens AS inp, output_tokens AS out, runs FROM usage_ledger`
    ).map((r) => ({ key: r.key, input: Number(r.inp), output: Number(r.out), runs: r.runs }));

    expect(await migrate(sql)).toEqual(readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql") && f >= METER).sort());
    const after = await ledgerRows(sql);
    // Every day of before keeps its tokens and answers; use outside answers joins under no widget ('').
    for (const r of before) expect(after.find((x) => x.key === r.key)).toMatchObject({ input: r.input, output: r.output, runs: r.runs });
    expect(after.filter((x) => !before.some((r) => r.key === x.key)).map((x) => [x.key, x.input, x.output, x.runs])).toEqual([
      [`${a}//2026-12-01`, 300, 40, 0],
      [`${b}//2026-12-02`, 0, 9, 0],
    ]);
    await expectRollupEqualsEvents(sql);

    // By run: the answer on the model that answered, the helper call on its own.
    const ev = await sql<{ run_id: string | null; source: string; unit: string; quantity: string; deployment_id: string | null; assistant_id: string | null; widget_id: string | null }[]>`
      SELECT run_id, source, unit, quantity, deployment_id, assistant_id, widget_id FROM usage_events ORDER BY run_id NULLS LAST, source, unit, quantity`;
    const list = ev.map((e) => [e.run_id, e.source, e.unit, Number(e.quantity), e.deployment_id, e.assistant_id, e.widget_id]);
    expect(list).toEqual([
      ["run_0", "answer", "input", 70, "dep_a", "ast_0", "wgt_0"],
      ["run_0", "answer", "output", 6, "dep_a", "ast_0", "wgt_0"],
      ["run_0", "helper", "input", 30, "dep_h", "ast_0", "wgt_0"],
      ["run_0", "helper", "output", 4, "dep_h", "ast_0", "wgt_0"],
      ["run_1", "answer", "input", 200, "dep_a", "ast_0", "wgt_0"],
      ["run_1", "answer", "output", 20, "dep_a", "ast_0", "wgt_0"],
      ["run_3", "answer", "input", 50, "dep_b", "ast_2", "wgt_2"],
      ["run_3", "answer", "output", 5, "dep_b", "ast_2", "wgt_2"],
      ["run_4", "helper", "input", 20, "dep_h", "ast_0", "wgt_0"],
      ["run_4", "helper", "output", 2, "dep_h", "ast_0", "wgt_0"],
      [null, "answer", "input", 77, null, null, "wgt_gone"],
      [null, "answer", "input", 1000, null, null, "wgt_1"],
      [null, "answer", "output", 7, null, null, "wgt_gone"],
      [null, "answer", "output", 100, null, null, "wgt_1"],
      [null, "other", "input", 300, "dep_a", null, null],
      [null, "other", "output", 9, "dep_b", null, null],
      [null, "other", "output", 40, "dep_a", null, null],
    ]);

    // Applied once more (a restore, by hand): nothing is carried again.
    const count = async () => (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM usage_events`)[0]!.n;
    const events = await count();
    const ledger = await ledgerRows(sql);
    await sql.begin((tx) => tx.unsafe(readFileSync(join(MIGRATIONS_DIR, METER), "utf8")));
    expect(await count()).toBe(events);
    expect(await ledgerRows(sql)).toEqual(ledger);

    // From now on: a new run adds an answer only; events add their tokens.
    await run(a, 0, "2026-12-01T14:00:00Z", 9, 1, "dep_a");
    await recordUsage(sql, [{ tenantId: a, widgetId: "wgt_0", runId: `run_${n - 1}`, source: "answer", unit: "input", quantity: 9, at: new Date("2026-12-01T14:00:00Z") }]);
    expect((await ledgerRows(sql)).find((x) => x.key === `${a}/wgt_0/2026-12-01`)).toMatchObject({ input: 209, output: 20, runs: 2 });
    await expectRollupEqualsEvents(sql);
  });

  it("carries what the ledger counted beyond the runs in one pass over the events, not one per day and site", async () => {
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql, dir);
    const t = await createTenant(sql, "Busy");
    await sql`INSERT INTO assistants (id, tenant_id, name, greeting) VALUES ('ast_b', ${t}, 'A', 'Hi')`;
    for (let w = 0; w < 5; w++) {
      await sql`INSERT INTO widgets (id, tenant_id, assistant_id, name, theme, features, identity_secret) VALUES (${`wgt_b${w}`}, ${t}, 'ast_b', 'W', '{}', '{}', 'x')`;
      await sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind) VALUES (${`cnv_b${w}`}, ${t}, 'ast_b', ${`wgt_b${w}`}, 'anon:x', 'anonymous')`;
    }
    // 90 days, 5 sites, 4 answers a day each; and as much again of conversations deleted since (the ledger only).
    await sql`
      INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version, input_tokens, output_tokens, deployment_id, created_at)
      SELECT 'run_' || d || '_' || w || '_' || k, ${t}, 'cnv_b' || w, 'wgt_b' || w, 'msg_x', 'completed', 'standard', 1, 100, 10, 'dep', '2026-01-01T12:00:00Z'::timestamptz + d * interval '1 day'
      FROM generate_series(0, 89) d, generate_series(0, 4) w, generate_series(1, 4) k`;
    await sql`UPDATE usage_ledger SET input_tokens = input_tokens * 2, output_tokens = output_tokens * 2`;
    await migrate(sql);
    const [sum] = await sql<{ inp: string; out: string; runs: string }[]>`SELECT sum(input_tokens) AS inp, sum(output_tokens) AS out, sum(runs) AS runs FROM usage_ledger`;
    expect([Number(sum!.inp), Number(sum!.out), Number(sum!.runs)]).toEqual([2 * 1800 * 100, 2 * 1800 * 10, 1800]);
    await expectRollupEqualsEvents(sql);
    // Step 2 as written, run again and rolled back: the events are read once, whatever the number of days and sites
    // (read once per ledger row, a year of a busy tenant held every answer back for a minute).
    const text = readFileSync(join(MIGRATIONS_DIR, METER), "utf8");
    const at = text.indexOf("INSERT INTO usage_events (tenant_id, widget_id, source, unit, quantity, created_at)");
    const step = text.slice(at, text.indexOf(";\n", at));
    const reads: number[] = [];
    await sql
      .begin(async (tx) => {
        await tx.unsafe("CREATE TEMP TABLE usage_carry_once AS SELECT true AS first");
        const [plan] = await tx.unsafe(`EXPLAIN (ANALYZE, FORMAT JSON) ${step}`);
        const walk = (n: Record<string, unknown>) => {
          if (n["Relation Name"] === "usage_events" && n["Node Type"] !== "ModifyTable") reads.push(Number(n["Actual Loops"]));
          for (const c of (n.Plans as Record<string, unknown>[] | undefined) ?? []) walk(c);
        };
        walk((plan!["QUERY PLAN"] as { Plan: Record<string, unknown> }[])[0]!.Plan);
        throw new Error("rolled back");
      })
      .catch((err: Error) => expect(err.message).toBe("rolled back"));
    expect(reads).toEqual([1]);
  });
});

describe.skipIf(!DB)("metering through the server: a stub model with known usage (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let key = "";
  let tenantId = "";
  const cached = new Stub("cached", { inputTokens: 1000, cacheReadTokens: 600, cacheWriteTokens: 300, outputTokens: 50 });

  const req = (method: string, path: string, body?: unknown, auth = `Bearer ${key}`) =>
    app.request(path, {
      method,
      headers: { origin: SITE, ...(auth ? { authorization: auth } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async (r: Response | Promise<Response>, status: number) => {
    const res = await r;
    const text = await res.text();
    expect(res.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status = 200) => json(req(method, `/v1/admin${path}`, body), status);

  beforeAll(async () => {
    sql = createSql(DB!, 10);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({
      SECRET_KEY: SECRET,
      DATABASE_URL: DB,
      LOG_LEVEL: "silent",
      SERVE_WIDGET: "false",
      SERVE_CONSOLE: "false",
      DEFAULT_DAILY_TOKEN_BUDGET: "0",
      RATE_LIMIT_RUNS_PER_MINUTE: "1000",
    });
    const models = new ModelRegistry(
      { deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } },
      { onHelperUsage: noteHelperUsage, onFailover: (from, err, helper) => noteFailover(from, err, helper ? "helper" : "answer") },
    );
    models.register(cached, ["cached"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    key = k.key;
  });

  afterAll(async () => {
    await s?.executor.shutdown(2000);
    await sql?.end({ timeout: 5 });
  });

  it("counts each unit of an answer on its run, widget, assistant and model, and the budget counts every token", async () => {
    const a = await admin("POST", "/assistants", { name: "Cached", modelAlias: "cached", followUps: false, queryRewrite: false }, 201);
    const w = (await admin("POST", "/widgets", { assistantId: a.id, name: "Site", allowedOrigins: [SITE] }, 201)).widget as { id: string };
    const anonymousId = `visitor-${newId("anon").slice(-20).toLowerCase()}`;
    const token = (await json(req("POST", "/v1/sessions", { widgetId: w.id, anonymousId }, ""), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", {}, `Bearer ${token}`), 201)).id as string;
    const runs: string[] = [];
    for (let i = 0; i < 2; i++) {
      const run = (await json(req("POST", `/v1/conversations/${conv}/runs`, { content: "What are the opening hours?" }, `Bearer ${token}`), 202)).run.id as string;
      const text = await (await req("GET", `/v1/runs/${run}/events`, undefined, `Bearer ${token}`)).text();
      expect(text).toContain("event: run.completed");
      runs.push(run);
    }
    // In the ledger as soon as the run ended: no wait.
    const ev = await sql<{ run_id: string; source: string; unit: string; quantity: string; deployment_id: string; widget_id: string; assistant_id: string }[]>`
      SELECT run_id, source, unit, quantity, deployment_id, widget_id, assistant_id FROM usage_events WHERE tenant_id = ${tenantId} AND run_id = ${runs[0]!} ORDER BY unit`;
    expect(ev.map((e) => [e.source, e.unit, Number(e.quantity), e.deployment_id, e.widget_id, e.assistant_id])).toEqual([
      ["answer", "cache_read", 600, "cached", w.id, a.id],
      ["answer", "cache_write", 300, "cached", w.id, a.id],
      ["answer", "input", 100, "cached", w.id, a.id],
      ["answer", "output", 50, "cached", w.id, a.id],
    ]);
    expect(await usageTotals(sql, tenantId, new Date(Date.now() - 3600_000), { widgetId: w.id })).toEqual({ ...emptyTotals(), input: 200, output: 100, cache_read: 1200, cache_write: 600 });
    expect(await tokensUsedToday(sql, tenantId, w.id)).toBe(2 * 1050);
    // /usage: every token read as input, the cache's also apart.
    const summary = await admin("GET", "/usage?days=1");
    expect(summary).toMatchObject({ runs: 2, inputTokens: 2000, outputTokens: 100, cacheReadTokens: 1200, cacheWriteTokens: 600, searches: 0, embedTokens: 0, reranks: 0 });
    // The run keeps its own figure: every token read.
    const [r] = await sql<{ input_tokens: number; output_tokens: number }[]>`SELECT input_tokens, output_tokens FROM runs WHERE id = ${runs[0]!}`;
    expect(r).toEqual({ input_tokens: 1000, output_tokens: 50 });
    await expectRollupEqualsEvents(sql);
  });

  it("counts a model call outside any answer as the tenant's, under no widget", async () => {
    const before = await usageTotals(sql, tenantId, new Date(Date.now() - 3600_000));
    expect(await s.models.forTenant(tenantId).complete("cached", { system: "Summarise.", prompt: "Text." })).toBe("Answer from cached.");
    const after = await vi.waitFor(async () => {
      const t = await usageTotals(sql, tenantId, new Date(Date.now() - 3600_000));
      expect(t.input).toBe(before.input + 100);
      return t;
    });
    expect(after).toMatchObject({ cache_read: before.cache_read + 600, cache_write: before.cache_write + 300, output: before.output + 50 });
    const [e] = await sql<{ source: string; widget_id: string | null; run_id: string | null }[]>`
      SELECT source, widget_id, run_id FROM usage_events WHERE tenant_id = ${tenantId} AND unit = 'input' ORDER BY created_at DESC LIMIT 1`;
    expect(e).toEqual({ source: "other", widget_id: null, run_id: null });
    // A named piece of work names its source.
    await withUsageScope({ source: "topic_report" }, () => s.models.forTenant(tenantId).complete("cached", { system: "Summarise.", prompt: "Text." }));
    await vi.waitFor(async () => {
      const rows = await sql`SELECT 1 FROM usage_events WHERE tenant_id = ${tenantId} AND source = 'topic_report'`;
      expect(rows.length).toBe(4);
    });
    await expectRollupEqualsEvents(sql);
  });

  /** A visitor on a new site of the cached model, with a conversation. */
  const visitor = async () => {
    const a = await admin("POST", "/assistants", { name: "Cached", modelAlias: "cached", followUps: false, queryRewrite: false }, 201);
    const w = (await admin("POST", "/widgets", { assistantId: a.id, name: "Site", allowedOrigins: [SITE] }, 201)).widget as { id: string };
    const anonymousId = `visitor-${newId("anon").slice(-20).toLowerCase()}`;
    const token = (await json(req("POST", "/v1/sessions", { widgetId: w.id, anonymousId }, ""), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", {}, `Bearer ${token}`), 201)).id as string;
    return { token, conv };
  };
  /** One question, its stream read to the end: the run's id. */
  const ask = async (v: { token: string; conv: string }) => {
    const run = (await json(req("POST", `/v1/conversations/${v.conv}/runs`, { content: "What are the opening hours?" }, `Bearer ${v.token}`), 202)).run.id as string;
    expect(await (await req("GET", `/v1/runs/${run}/events`, undefined, `Bearer ${v.token}`)).text()).toContain("event: run.completed");
    return run;
  };
  /** The events table locked against writes for `ms` (a busy ledger): resolves once locked, with the hold's end. */
  const holdWrites = async (ms: number): Promise<{ end: Promise<unknown> }> => {
    let locked!: () => void;
    const taken = new Promise<void>((r) => (locked = r));
    const done = sql.begin(async (tx) => {
      await tx`LOCK TABLE usage_events IN SHARE MODE`;
      locked();
      await new Promise((r) => setTimeout(r, ms));
    });
    await taken;
    return { end: done };
  };
  const eventsOf = async (run: string) => (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM usage_events WHERE run_id = ${run}`)[0]!.n;

  it("stores a run as ended only once its use is written, when the write takes a moment", async () => {
    // What the run's row says when it is stored as completed: how many of its events were written by then.
    await sql.unsafe(`
      CREATE TABLE IF NOT EXISTS test_run_ends (run_id text, events int);
      CREATE OR REPLACE FUNCTION test_run_end() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO test_run_ends SELECT NEW.id, (SELECT count(*) FROM usage_events WHERE run_id = NEW.id);
        RETURN NULL;
      END $$;
      DROP TRIGGER IF EXISTS test_run_end ON runs;
      CREATE TRIGGER test_run_end AFTER UPDATE OF status ON runs FOR EACH ROW
        WHEN (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION test_run_end();`);
    try {
      const v = await visitor();
      const hold = await holdWrites(1000);
      const run = await ask(v);
      await hold.end;
      expect(await sql`SELECT events FROM test_run_ends WHERE run_id = ${run}`).toEqual([{ events: 4 }]);
    } finally {
      await sql.unsafe("DROP TRIGGER IF EXISTS test_run_end ON runs");
    }
  });

  it("waits for its use a few seconds at most: a run whose events cannot be written yet still ends, and they follow", async () => {
    const v = await visitor();
    const hold = await holdWrites(8000);
    const run = await ask(v);
    // Ended while its events still wait (well before the hold ends), after waiting for them a while.
    const [r] = await sql<{ status: string; waited: number }[]>`
      SELECT status, extract(epoch FROM finished_at - started_at) * 1000 AS waited FROM runs WHERE id = ${run}`;
    expect([r!.status, await eventsOf(run)]).toEqual(["completed", 0]);
    expect(Number(r!.waited)).toBeGreaterThanOrEqual(2000);
    await hold.end;
    await vi.waitFor(async () => expect(await eventsOf(run)).toBe(4), { timeout: 5000 });
    await expectRollupEqualsEvents(sql);
  }, 30_000);
});
