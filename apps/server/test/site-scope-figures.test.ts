/**
 * The figures of a person limited to some sites (1.0.51): Overview, Usage, Health and forecast, the usage export and the
 * readiness list count only their sites; a person of the whole organization keeps every site.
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

  const get = async (token: string, path: string) => {
    const r = await app.request(`/v1/admin${path}`, { headers: { authorization: `Bearer ${token}` } });
    const text = await r.text();
    expect(r.status, text).toBe(200);
    return JSON.parse(text);
  };
  const session = async (userId: string) => (await redeemLoginCode(sql, await createLoginCode(sql, userId), 1, { ip: null, userAgent: "test" })).token;

  /** A conversation of a site with one question answered (tokens in and out), and what else is given. */
  const conversation = async (
    widgetId: string,
    assistantId: string,
    o: { inp: number; out: number; status?: string; feedback?: "up" | "down"; handedOff?: boolean; attachment?: number },
  ) => {
    const id = newId("conv");
    await sql`INSERT INTO conversations ${sql({
      id, tenant_id: tenantId, assistant_id: assistantId, widget_id: widgetId, subject_id: `anon:${id}`, subject_kind: "anonymous",
      handoff_at: o.handedOff ? new Date() : null,
    })}`;
    const question = newId("msg");
    await sql`INSERT INTO messages ${sql({ id: question, tenant_id: tenantId, conversation_id: id, role: "user", content: `Question ${id}`, status: "complete" })}`;
    const answer = newId("msg");
    await sql`INSERT INTO messages ${sql({ id: answer, tenant_id: tenantId, conversation_id: id, role: "assistant", content: "Answer", status: "complete", feedback: o.feedback ?? null })}`;
    await sql`
      INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, assistant_message_id, status, model_alias, assistant_version,
        input_tokens, output_tokens, first_token_ms, finished_at)
      VALUES (${newId("run")}, ${tenantId}, ${id}, ${widgetId}, ${question}, ${answer}, ${o.status ?? "completed"}, 'standard', 1, ${o.inp}, ${o.out}, 400, now())`;
    if (o.attachment)
      await sql`INSERT INTO attachments ${sql({ id: newId("att"), tenant_id: tenantId, conversation_id: id, name: "a.pdf", media_type: "application/pdf", size: o.attachment, data: Buffer.from("x") })}`;
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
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

    // Site A: one question, liked. Site B: two, one failed, one handed to a person and disliked, a file; the site is paused.
    await conversation(siteA, assistantA, { inp: 100, out: 10, feedback: "up", attachment: 1000 });
    await conversation(siteB, assistantB, { inp: 2000, out: 200, status: "failed" });
    await conversation(siteB, assistantB, { inp: 4000, out: 400, feedback: "down", handedOff: true, attachment: 50_000 });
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
    expect([all.current.conversations, all.current.questions, all.current.handoffs, all.current.feedbackUp, all.current.feedbackDown]).toEqual([3, 3, 1, 1, 1]);
    expect(mine.daily.reduce((n: number, d: { conversations: number }) => n + d.conversations, 0)).toBe(1);
    expect(all.daily.reduce((n: number, d: { conversations: number }) => n + d.conversations, 0)).toBe(3);
    const { waitingHandoffs, downvoted, failedAnswers, pausedWidgets } = mine.attention;
    expect({ waitingHandoffs, downvoted, failedAnswers, paused: pausedWidgets.length }).toEqual({ waitingHandoffs: 0, downvoted: 0, failedAnswers: 0, paused: 0 });
    expect(all.attention).toMatchObject({ waitingHandoffs: 1, downvoted: 1, failedAnswers: 1 });
    expect(all.attention.pausedWidgets.map((w: { id: string }) => w.id)).toEqual([siteB]);
  });

  it("gives the Usage of their sites", async () => {
    const mine = await get(limited, "/usage?days=7");
    const all = await get(whole, "/usage?days=7");
    expect([mine.runs, mine.failedRuns, mine.inputTokens, mine.outputTokens, mine.feedbackUp, mine.feedbackDown]).toEqual([1, 0, 100, 10, 1, 0]);
    expect([all.runs, all.failedRuns, all.inputTokens, all.outputTokens, all.feedbackUp, all.feedbackDown]).toEqual([3, 1, 6100, 610, 1, 1]);
  });

  it("gives the Health and forecast of their sites: answers, budgets and files", async () => {
    const mine = await get(limited, "/capacity?days=7");
    const all = await get(whole, "/capacity?days=7");
    expect([mine.current.answers, mine.current.failed, mine.current.inputTokens, mine.current.outputTokens]).toEqual([1, 0, 100, 10]);
    expect([all.current.answers, all.current.failed, all.current.inputTokens, all.current.outputTokens]).toEqual([3, 1, 6100, 610]);
    const used = (r: { budgets: { widgetId: string; usedToday: number }[] }) => Object.fromEntries(r.budgets.map((x) => [x.widgetId, x.usedToday]));
    expect(used(mine)).toEqual({ [siteA]: 110 });
    expect(used(all)).toEqual({ [siteA]: 110, [siteB]: 6600 });
    expect(mine.storage.attachmentBytes).toBe(1000);
    expect(all.storage.attachmentBytes).toBe(51_000);
  });

  it("exports the usage of their sites only", async () => {
    const from = new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10);
    const rows = async (token: string, by: string) => (await get(token, `/usage/export?format=json&bucket=month&by=${by}&from=${from}`)).items;
    const total = (items: { runs: number; inputTokens: number; conversations: number | null }[]) =>
      items.reduce((t, r) => ({ runs: t.runs + r.runs, inputTokens: t.inputTokens + r.inputTokens, conversations: t.conversations + (r.conversations ?? 0) }), { runs: 0, inputTokens: 0, conversations: 0 });
    expect(total(await rows(limited, "organisation"))).toEqual({ runs: 1, inputTokens: 100, conversations: 1 });
    expect(total(await rows(whole, "organisation"))).toEqual({ runs: 3, inputTokens: 76_100, conversations: 3 });
    expect((await rows(limited, "widget")).map((r: { groupId: string }) => r.groupId)).toEqual([siteA]);
    // The whole organization also has a row of no site: the model calls outside answers.
    expect((await rows(whole, "widget")).map((r: { groupId: string | null }) => r.groupId ?? "none").sort()).toEqual(["none", siteA, siteB].sort());
  });

  it("checks the readiness of their sites only", async () => {
    const ids = async (token: string) => (await get(token, "/readiness")).items.map((w: { widgetId: string }) => w.widgetId).sort();
    expect(await ids(limited)).toEqual([siteA]);
    expect(await ids(whole)).toEqual([siteA, siteB].sort());
  });
});
