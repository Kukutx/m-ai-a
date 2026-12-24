/**
 * The figures of a person limited to some sites (1.0.51): Overview, Usage, Health and forecast, the usage export and the
 * readiness list count only their sites, also with an empty list (none); topic analyses, of every site, are refused.
 * A person of the whole organization keeps every site.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { noteKeywordOnlySearch } from "../src/knowledge/searchHealth.js";
import { newId } from "../src/lib/ids.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!DB)("figures of a person limited to some sites (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let tenantId: string;
  let siteA: string;
  let siteB: string;
  /** Analysts: one limited to site A, one for the whole organization. */
  let limited: string;
  let whole: string;
  /** People limited to no site at all (a list emptied in the database) and an editor limited to site A. */
  let nowhere: string;
  let editorA: string;

  const call = async (token: string, path: string, status: number, body?: unknown) => {
    const r = await app.request(`/v1/admin${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return JSON.parse(text);
  };
  const get = (token: string, path: string) => call(token, path, 200);
  /** Any method, any body (the export is NDJSON): the status and the text. */
  const raw = async (token: string, method: string, path: string) => {
    const r = await app.request(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${token}` } });
    return { status: r.status, text: await r.text() };
  };
  const session = async (userId: string) => (await redeemLoginCode(sql, await createLoginCode(sql, userId), 1, { ip: null, userAgent: "test" })).token;

  /**
   * A conversation of a site with one question answered (tokens in and out), and what else is given: the model that
   * answered (`dep`) and how fast, a failover away from it with the error, a question the knowledge did not answer, a day.
   */
  const conversation = async (
    widgetId: string,
    assistantId: string,
    o: {
      inp: number; out: number; status?: string; feedback?: "up" | "down"; handedOff?: boolean; attachment?: number;
      dep?: string; ms?: number; failover?: string; unanswered?: boolean; at?: Date;
    },
  ) => {
    const id = newId("conv");
    const at = o.at ?? new Date();
    await sql`INSERT INTO conversations ${sql({
      id, tenant_id: tenantId, assistant_id: assistantId, widget_id: widgetId, subject_id: `anon:${id}`, subject_kind: "anonymous",
      handoff_at: o.handedOff ? at : null, created_at: at, updated_at: at,
    })}`;
    const question = newId("msg");
    await sql`INSERT INTO messages ${sql({ id: question, tenant_id: tenantId, conversation_id: id, role: "user", content: `Question ${id}`, status: "complete", created_at: at })}`;
    const answer = newId("msg");
    await sql`INSERT INTO messages ${sql({ id: answer, tenant_id: tenantId, conversation_id: id, role: "assistant", content: "Answer", status: "complete", feedback: o.feedback ?? null, created_at: at })}`;
    const timings = o.failover ? sql.json({ failovers: [{ deployment: o.dep, error: o.failover, phase: "answer" }] }) : null;
    await sql`INSERT INTO runs ${sql({
      id: newId("run"), tenant_id: tenantId, conversation_id: id, widget_id: widgetId, user_message_id: question, assistant_message_id: answer,
      status: o.status ?? "completed", model_alias: "standard", assistant_version: 1, input_tokens: o.inp, output_tokens: o.out,
      first_token_ms: o.ms ?? 400, finished_at: at, created_at: at, deployment_id: o.dep ?? null, timings, unanswered: o.unanswered ?? null,
    })}`;
    if (o.attachment)
      await sql`INSERT INTO attachments ${sql({ id: newId("att"), tenant_id: tenantId, conversation_id: id, name: "a.pdf", media_type: "application/pdf", size: o.attachment, data: Buffer.from("x") })}`;
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", UPLOAD_STORAGE_PER_TENANT: "60000" });
    s = createServices(cfg, { sql, log: createLogger("silent"), models: new ModelRegistry({ deployments: [], aliases: { standard: [] } }) });
    app = createApp(s);
    tenantId = await createTenant(sql, "Comune di Prova");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "setup", k.hash, k.prefix);
    const post = async (path: string, body: unknown) => {
      const r = await app.request(`/v1/admin${path}`, { method: "POST", headers: { authorization: `Bearer ${k.key}`, "content-type": "application/json" }, body: JSON.stringify(body) });
      expect(r.status, await r.clone().text()).toBe(201);
      return r.json();
    };
    const assistantA = (await post("/assistants", { name: "Anagrafe" })).id;
    const assistantB = (await post("/assistants", { name: "Tributi" })).id;
    siteA = (await post("/widgets", { assistantId: assistantA, name: "Servizi demografici" })).widget.id;
    siteB = (await post("/widgets", { assistantId: assistantB, name: "Tributi" })).widget.id;
    limited = await session((await createUser(sql, tenantId, { email: "dora@comune.example", name: "Dora", role: "analyst", widgetScope: [siteA] }))!.id);
    whole = await session((await createUser(sql, tenantId, { email: "elio@comune.example", name: "Elio", role: "analyst" }))!.id);
    const nowhereId = (await createUser(sql, tenantId, { email: "nina@comune.example", name: "Nina", role: "analyst", widgetScope: [siteA] }))!.id;
    await sql`UPDATE console_users SET widget_scope = '{}' WHERE id = ${nowhereId}`;
    nowhere = await session(nowhereId);
    editorA = await session((await createUser(sql, tenantId, { email: "ugo@comune.example", name: "Ugo", role: "editor", widgetScope: [siteA] }))!.id);

    // Site A: one question, liked. Site B: two, one failed, one handed to a person and disliked, a file; the site is paused.
    await conversation(siteA, assistantA, { inp: 100, out: 10, feedback: "up", attachment: 1000, dep: "depA", ms: 400 });
    await conversation(siteB, assistantB, { inp: 2000, out: 200, status: "failed" });
    // Answered by site A's model too, slowly.
    await conversation(siteB, assistantB, { inp: 4000, out: 400, feedback: "down", handedOff: true, attachment: 50_000, dep: "depA", ms: 8000 });
    // Site B also: a slow answer by its own model after a failover whose error names its backend, a question its
    // knowledge did not answer, and the week before last.
    await conversation(siteB, assistantB, { inp: 3000, out: 300, dep: "depB", ms: 9000, failover: "429 from https://llm.tributi.example/v1", unanswered: true });
    await conversation(siteB, assistantB, { inp: 5000, out: 500, dep: "depB", ms: 8000, at: new Date(Date.now() - 9 * 86400_000) });
    await sql`UPDATE widgets SET paused_at = now(), paused_by = 'test' WHERE id = ${siteB}`;
    // A model call outside answers (a topic report): no site's.
    await sql`INSERT INTO model_usage ${sql({ tenant_id: tenantId, hour: new Date(Math.floor(Date.now() / 3600_000) * 3600_000), deployment_id: "report", input_tokens: 70_000, output_tokens: 7000 })}`;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("gives the Overview of their sites", async () => {
    const mine = await get(limited, "/overview?days=7");
    const all = await get(whole, "/overview?days=7");
    expect([mine.current.conversations, mine.current.questions, mine.current.handoffs, mine.current.feedbackUp, mine.current.feedbackDown]).toEqual([1, 1, 0, 1, 0]);
    expect([all.current.conversations, all.current.questions, all.current.handoffs, all.current.feedbackUp, all.current.feedbackDown]).toEqual([4, 4, 1, 1, 1]);
    expect(mine.daily.reduce((n: number, d: { conversations: number }) => n + d.conversations, 0)).toBe(1);
    expect(all.daily.reduce((n: number, d: { conversations: number }) => n + d.conversations, 0)).toBe(4);
    const { waitingHandoffs, downvoted, failedAnswers, pausedWidgets } = mine.attention;
    expect({ waitingHandoffs, downvoted, failedAnswers, paused: pausedWidgets.length }).toEqual({ waitingHandoffs: 0, downvoted: 0, failedAnswers: 0, paused: 0 });
    expect(all.attention).toMatchObject({ waitingHandoffs: 1, downvoted: 1, failedAnswers: 1 });
    expect(all.attention.pausedWidgets.map((w: { id: string }) => w.id)).toEqual([siteB]);
    // The week before, and the questions the knowledge did not answer: theirs too.
    expect([mine.previous.conversations, mine.attention.knowledgeGaps]).toEqual([0, 0]);
    expect([all.previous.conversations, all.attention.knowledgeGaps]).toEqual([1, 1]);
  });

  it("gives the Usage of their sites", async () => {
    const mine = await get(limited, "/usage?days=7");
    const all = await get(whole, "/usage?days=7");
    expect([mine.runs, mine.failedRuns, mine.inputTokens, mine.outputTokens, mine.feedbackUp, mine.feedbackDown]).toEqual([1, 0, 100, 10, 1, 0]);
    expect([all.runs, all.failedRuns, all.inputTokens, all.outputTokens, all.feedbackUp, all.feedbackDown]).toEqual([4, 1, 9100, 910, 1, 1]);
  });

  it("gives the Health and forecast of their sites: answers, budgets and files", async () => {
    const mine = await get(limited, "/capacity?days=7");
    const all = await get(whole, "/capacity?days=7");
    expect([mine.current.answers, mine.current.failed, mine.current.inputTokens, mine.current.outputTokens]).toEqual([1, 0, 100, 10]);
    expect([all.current.answers, all.current.failed, all.current.inputTokens, all.current.outputTokens]).toEqual([4, 1, 9100, 910]);
    const used = (r: { budgets: { widgetId: string; usedToday: number }[] }) => Object.fromEntries(r.budgets.map((x) => [x.widgetId, x.usedToday]));
    expect(used(mine)).toEqual({ [siteA]: 110 });
    expect(used(all)).toEqual({ [siteA]: 110, [siteB]: 9900 });
    expect(mine.storage.attachmentBytes).toBe(1000);
    expect(all.storage.attachmentBytes).toBe(51_000);
    // Their sites' models: how fast for their sites (a model site B uses too), and no failover of another site.
    const models = (r: { deployments: { id: string; failedOver: number; p95FirstTokenMs: number | null }[] }) =>
      r.deployments.map((x) => [x.id, x.failedOver, x.p95FirstTokenMs === null ? null : Math.round(x.p95FirstTokenMs)]).sort();
    expect(models(mine)).toEqual([["depA", 0, 400]]);
    expect(models(all)).toEqual([["depA", 0, 7620], ["depB", 1, 9000]]);
    expect([mine.current.failovers, mine.current.p95FirstTokenMs, mine.previous.answers]).toEqual([0, 400, 0]);
    expect([all.current.failovers, all.previous.answers]).toEqual([1, 1]);
  });

  it("tells them of the organization's ceiling only once it is used up, without its figures", async () => {
    const seen = async (token: string) => {
      const r = await get(token, "/capacity?days=7");
      return [r.ceiling, r.alerts.find((a: { code: string }) => a.code.startsWith("ceiling"))?.params ?? null];
    };
    try {
      await sql`UPDATE tenants SET daily_token_ceiling = 100000000 WHERE id = ${tenantId}`;
      expect((await seen(whole))[0]).toMatchObject({ limit: 100_000_000, usedUp: false });
      expect(await seen(limited)).toEqual([null, null]);
      // Site B alone uses it up: the answers of the limited person's site are quotes too.
      await sql`UPDATE tenants SET daily_token_ceiling = 9000 WHERE id = ${tenantId}`;
      const [all, told] = await seen(whole);
      expect(all).toMatchObject({ limit: 9000, usedUp: true });
      expect(told).toMatchObject({ ceiling: 9000, used: all.usedToday });
      expect(await seen(limited)).toEqual([
        { limit: null, usedToday: null, usedUp: true, resetsAt: all.resetsAt, runsOutAt: null, averageDaily: null },
        { ceiling: null, used: null, resetsAt: all.resetsAt },
      ]);
    } finally {
      await sql`UPDATE tenants SET daily_token_ceiling = NULL WHERE id = ${tenantId}`;
    }
  });

  it("exports the usage of their sites only", async () => {
    const from = new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10);
    const rows = async (token: string, by: string) => (await get(token, `/usage/export?format=json&bucket=month&by=${by}&from=${from}`)).items;
    const total = (items: { runs: number; inputTokens: number; conversations: number | null }[]) =>
      items.reduce((t, r) => ({ runs: t.runs + r.runs, inputTokens: t.inputTokens + r.inputTokens, conversations: t.conversations + (r.conversations ?? 0) }), { runs: 0, inputTokens: 0, conversations: 0 });
    expect(total(await rows(limited, "organisation"))).toEqual({ runs: 1, inputTokens: 100, conversations: 1 });
    expect(total(await rows(whole, "organisation"))).toEqual({ runs: 4, inputTokens: 79_100, conversations: 4 });
    expect((await rows(limited, "widget")).map((r: { groupId: string }) => r.groupId)).toEqual([siteA]);
    // The whole organization also has a row of no site: the model calls outside answers.
    expect((await rows(whole, "widget")).map((r: { groupId: string | null }) => r.groupId ?? "none").sort()).toEqual(["none", siteA, siteB].sort());
  });

  it("checks the readiness of their sites only", async () => {
    const ids = async (token: string) => (await get(token, "/readiness")).items.map((w: { widgetId: string }) => w.widgetId).sort();
    expect(await ids(limited)).toEqual([siteA]);
    expect(await ids(whole)).toEqual([siteA, siteB].sort());
  });

  it("shows nothing to someone limited to no site at all", async () => {
    const o = await get(nowhere, "/overview?days=7");
    expect([o.current.conversations, o.current.questions, o.previous.conversations, o.attention.knowledgeGaps, o.attention.pausedWidgets.length]).toEqual([0, 0, 0, 0, 0]);
    expect([(await get(nowhere, "/usage?days=7")).runs, (await get(nowhere, "/usage?days=7")).inputTokens]).toEqual([0, 0]);
    const c = await get(nowhere, "/capacity?days=7");
    expect([c.current.answers, c.budgets.length, c.deployments.length, c.storage.attachmentBytes]).toEqual([0, 0, 0, 0]);
    const from = new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10);
    expect((await get(nowhere, `/usage/export?format=json&bucket=month&by=widget&from=${from}`)).items).toEqual([]);
    expect((await get(nowhere, "/readiness")).items).toEqual([]);
    // Beyond the figures: an empty list is no site, never every site (the review's RV2), next to the whole organization.
    const [b] = await sql<{ id: string }[]>`SELECT id FROM conversations WHERE widget_id = ${siteB} AND handoff_at IS NOT NULL`;
    expect([(await get(nowhere, "/insights?days=30")).conversations, (await get(whole, "/insights?days=30")).conversations]).toEqual([0, 5]);
    expect((await get(nowhere, "/conversations?handoff=any")).items).toEqual([]);
    expect((await get(whole, "/conversations?handoff=any")).items.map((c: { id: string }) => c.id)).toEqual([b!.id]);
    const counts = await get(nowhere, "/conversations/counts");
    expect([counts.waiting, counts.unanswered, counts.active, counts.resolved, counts.waitingBySite]).toEqual([0, 0, 0, 0, {}]);
    expect((await get(whole, "/conversations/counts")).waitingBySite).toEqual({ [siteB]: 1 });
    expect(await raw(nowhere, "GET", "/conversations/export?days=30")).toEqual({ status: 200, text: "" });
    expect((await raw(whole, "GET", "/conversations/export?days=30")).text.trim().split("\n")).toHaveLength(5);
    expect(await get(nowhere, "/widgets")).toEqual([]);
    expect((await get(whole, "/widgets")).map((w: { id: string }) => w.id).sort()).toEqual([siteA, siteB].sort());
    expect((await raw(nowhere, "GET", `/widgets/${siteA}`)).status).toBe(404);
    expect((await raw(nowhere, "GET", `/conversations/${b!.id}`)).status).toBe(404);
    expect((await raw(nowhere, "GET", `/conversations/${b!.id}/messages`)).status).toBe(404);
    expect((await raw(whole, "GET", `/conversations/${b!.id}/messages`)).status).toBe(200);
    expect(JSON.parse((await raw(nowhere, "GET", "/insights/topics")).text).error.details).toMatchObject({ reason: "site_scope" });
    // The organization's ceiling counts every site: its figures are not theirs.
    expect(JSON.parse((await raw(nowhere, "GET", "/usage/ceiling")).text).error.details).toMatchObject({ reason: "site_scope" });
    expect((await call(limited, "/usage/ceiling", 403)).error.details).toMatchObject({ reason: "site_scope" });
    expect(await get(whole, "/usage/ceiling")).toHaveProperty("dailyTokenCeiling");
    const erase = await raw(nowhere, "DELETE", "/subjects/anon:x");
    expect([erase.status, JSON.parse(erase.text).error.details]).toEqual([403, expect.objectContaining({ reason: "site_scope" })]);
  });

  it("neither shows nor starts topic analyses, which cover every site, for someone limited to some sites", async () => {
    const report = newId("top");
    await sql`INSERT INTO topic_reports ${sql({
      id: report, tenant_id: tenantId, assistant_id: null, days: 30, period_from: new Date(Date.now() - 30 * 86400_000), period_to: new Date(),
      status: "completed", trigger: "schedule", method: "model", question_count: 4, topics: sql.json([]),
      summary: sql.json({ conversations: 4, questions: 4, resolutionRate: 0.5, satisfaction: null, handoffs: 1 }), completed_at: new Date(),
    })}`;
    expect((await call(limited, "/insights/topics", 403)).error.details).toMatchObject({ reason: "site_scope" });
    expect((await call(editorA, "/insights/topics", 403, { days: 30 })).error.details).toMatchObject({ reason: "site_scope" });
    expect((await sql`SELECT count(*)::int AS n FROM topic_reports WHERE tenant_id = ${tenantId}`)[0]!.n).toBe(1);
    expect((await get(whole, "/insights/topics")).items[0].summary).toMatchObject({ conversations: 4, handoffs: 1 });
    // One report by its id: the same (the review's U2).
    expect((await call(limited, `/insights/topics/${report}`, 403)).error.details).toMatchObject({ reason: "site_scope" });
    expect((await get(whole, `/insights/topics/${report}`)).summary).toMatchObject({ conversations: 4, handoffs: 1 });
  });

  it("leaves the organization's file cap and its searches by words only out of their Health", async () => {
    noteKeywordOnlySearch(tenantId, null);
    const codes = (r: { alerts: { code: string }[] }) => r.alerts.map((a) => a.code);
    const mine = await get(limited, "/capacity?days=7");
    const all = await get(whole, "/capacity?days=7");
    // The whole organization: 51,000 of 60,000 bytes, and the searches of every site.
    expect(all.storage.attachmentCap).toBe(60_000);
    expect(codes(all)).toEqual(expect.arrayContaining(["storage_high", "search_keyword_only"]));
    // Their sites' 1,000 bytes are not compared with the organization's cap.
    expect(mine.storage).toMatchObject({ attachmentBytes: 1000, attachmentCap: null });
    expect(codes(mine)).not.toContain("storage_high");
    expect(codes(mine)).not.toContain("search_keyword_only");
  });
});
