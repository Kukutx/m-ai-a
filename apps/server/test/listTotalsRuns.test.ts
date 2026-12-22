/**
 * The lists' totals in a widget's run and in the console's preview (against Postgres, TEST_DATABASE_URL; the schema is
 * dropped and recreated): given to the model for «how many», never shown to the browser before the answer, never taken
 * for a passage found when Insights counts questions without an answer, and shown under the answer when it is cited.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createSource, createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { apiScopeKey } from "../src/knowledge/apiSyncState.js";
import { upsertDocument } from "../src/knowledge/ingest.js";
import { LIST_TOTALS_ID } from "../src/knowledge/listings.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest, SourcePassage } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://comune.example";

/** Records what it is given; cites the lists' totals when told to, else says it does not know. */
class Recorder implements ChatModel {
  readonly id = "recorder";
  readonly provider = "test";
  readonly model = "recorder";
  requests: ChatRequest[] = [];
  citesTotals = false;
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.requests.push(req);
    const totals = req.sources.find((s) => s.documentId === LIST_TOTALS_ID);
    yield { type: "text", text: this.citesTotals && totals ? `Ci sono 3 eventi [${totals.index}].` : "Non lo so." };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

describe.skipIf(!DB)("the lists' totals in runs (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;
  let assistantId: string;
  let widgetId: string;
  const model = new Recorder();

  const req = (method: string, path: string, o: { token?: string; body?: unknown } = {}) =>
    app.request(path, {
      method,
      headers: { origin: ORIGIN, ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...(o.body !== undefined ? { "content-type": "application/json" } : {}) },
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }), status);
  const events = async (token: string, runId: string) => {
    const res = await req("GET", `/v1/runs/${runId}/events`, { token });
    expect(res.status).toBe(200);
    return (await res.text())
      .split("\n\n")
      .map((f) => f.split("\n").find((l) => l.startsWith("data: ")))
      .filter((l): l is string => !!l)
      .map((l) => JSON.parse(l.slice(6)) as { type: string; data: Record<string, any> });
  };
  /** One question in a new conversation: what the model was given, what the browser was sent, and the run's counts. */
  const ask = async (content: string) => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: `totals-${Math.random().toString(36).slice(2)}-abcdefghijklmnop` } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const before = model.requests.length;
    const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content } }), 202);
    for (const end = Date.now() + 60_000; Date.now() < end; ) {
      const run = await json(req("GET", `/v1/runs/${r.run.id}`, { token }));
      if (run.status !== "queued" && run.status !== "running") break;
      await new Promise((ok) => setTimeout(ok, 20));
    }
    expect(model.requests.length).toBe(before + 1);
    const evs = await events(token, r.run.id);
    const [row] = await sql<{ source_count: number | null; unanswered: boolean | null }[]>`SELECT source_count, unanswered FROM runs WHERE id = ${r.run.id}`;
    // The answer's webhook, queued after the run's end.
    let hook: Record<string, any> | undefined;
    for (let i = 0; i < 100 && !hook; i++) {
      if (i) await new Promise((ok) => setTimeout(ok, 20));
      hook = (await sql<{ body: string }[]>`SELECT payload->>'body' AS body FROM jobs WHERE type = 'deliver_webhook'`)
        .map((x) => JSON.parse(x.body) as { type: string; data: Record<string, any> })
        .find((b) => b.type === "message.completed" && b.data.runId === r.run.id)?.data;
    }
    return {
      hookSourceCount: hook?.sourceCount as number | undefined,
      given: model.requests.at(-1)!.sources,
      shown: evs.filter((e) => e.type === "retrieval.completed").flatMap((e) => e.data.sources as { documentId: string }[]),
      citations: (evs.find((e) => e.type === "message.completed")?.data.message.citations ?? []) as { documentId: string; snippet: string }[],
      sourceCount: row!.source_count,
      unanswered: row!.unanswered,
    };
  };
  const totalsOf = (sources: SourcePassage[]) => sources.find((x) => x.documentId === LIST_TOTALS_ID);

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(model, ["recorder"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    // An API list of events, read in full (its sync state says so), with a description only admins wrote.
    const events = await createSource(sql, tenantId, { name: "Eventi", type: "api", description: "Feed interno degli eventi", url: "https://example.com/api/eventi", access: ["public"], maxPages: 100 });
    const deps = { sql, log: createLogger("silent"), embeddings: null, allowPrivate: true };
    for (const [id, title, day] of [
      ["e1", "Concerto in piazza", "2099-01-10"],
      ["e2", "Mercatino solidale", "2099-02-10"],
      ["e3", "Mostra di presepi", "2099-03-10"],
    ] as const)
      await upsertDocument(deps, { id: events.id, tenant_id: tenantId, access: ["public"] }, { externalId: id, title, url: `${ORIGIN}/eventi/${id}`, content: `${title}: ingresso libero.`, eventStart: day });
    await sql`UPDATE knowledge_sources SET status = 'succeeded', sync_state = ${sql.json({ goodItems: 3, scope: apiScopeKey(events) } as never)} WHERE id = ${events.id}`;
    assistantId = (
      await admin(
        "POST",
        "/assistants",
        { name: "Comune", modelAlias: "recorder", sourceIds: [events.id], followUps: false, queryRewrite: false, agenticSearch: false, guardrails: { moderation: false, promptInjection: false } },
        201,
      )
    ).id;
    widgetId = (await admin("POST", "/widgets", { assistantId, name: "Comune", allowedOrigins: [ORIGIN] }, 201)).widget.id;
    await admin("POST", "/webhooks", { url: "https://hooks.example.com/m-ai-a", events: ["message.completed"] }, 201);
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("gives the model the lists' totals for «how many», and keeps them from the browser until cited", async () => {
    model.citesTotals = false;
    const r = await ask("quanti eventi ci sono?");
    const totals = totalsOf(r.given)!;
    expect(totals.content).toContain("- Eventi (Feed interno degli eventi): 3, ");
    expect(totals.index).toBe(r.given.length);
    // Before the answer the browser gets the passages found only: no admin's description.
    expect(r.shown.length).toBe(r.given.length - 1);
    expect(r.shown.some((x) => x.documentId === LIST_TOTALS_ID)).toBe(false);
    expect(r.sourceCount).toBe(r.given.length - 1);
    expect(r.hookSourceCount).toBe(r.given.length - 1);
    // Cited: shown under the answer like any source.
    model.citesTotals = true;
    const cited = await ask("quanti eventi ci sono?");
    expect(cited.citations.map((c) => c.documentId)).toEqual([LIST_TOTALS_ID]);
    expect(cited.unanswered).toBe(false);
  });

  it("does not count the lists' totals as a passage found: a question the search found nothing for is still a gap", async () => {
    model.citesTotals = false;
    const r = await ask("quanti dipendenti lavorano qui?");
    expect(r.given.map((x) => x.documentId)).toEqual([LIST_TOTALS_ID]);
    expect(r.sourceCount).toBe(0);
    // The answer's webhook says the same as the run.
    expect(r.hookSourceCount).toBe(0);
    expect(r.unanswered).toBe(true);
  });

  it("adds nothing to a question that does not ask how many", async () => {
    const r = await ask("concerto in piazza");
    expect(r.given.length).toBeGreaterThan(0);
    expect(totalsOf(r.given)).toBeUndefined();
  });

  it("gives them in the console's preview too", async () => {
    model.citesTotals = false;
    await admin("POST", "/assistants/preview", { assistantId, question: "quanti eventi ci sono?", history: [] }, 200);
    expect(totalsOf(model.requests.at(-1)!.sources)!.content).toContain("- Eventi (Feed interno degli eventi): 3, ");
    await admin("POST", "/assistants/preview", { assistantId, question: "concerto in piazza", history: [] }, 200);
    expect(totalsOf(model.requests.at(-1)!.sources)).toBeUndefined();
  });
});
