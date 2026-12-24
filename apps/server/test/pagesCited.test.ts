/**
 * How often the answers cite the pages of a source (1.0.59), against Postgres (TEST_DATABASE_URL, whose schema is
 * dropped and recreated): answers and not citations, only the assistant's own finished ones, within the period and what
 * the organization still keeps, and for a person limited to some sites only the answers given there.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { migrate } from "../src/db/migrate.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { upsertDocument } from "../src/knowledge/ingest.js";
import { newId } from "../src/lib/ids.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://comune.example";
const DAY = 86_400_000;

describe.skipIf(!DB)("how often a source's pages are cited (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let tenantId: string;
  let adminKey: string;
  let otherTenant: string;
  let museum: string;
  let portal: string;
  let source: string;
  let assistantId: string;
  /** Document ids by title. */
  const doc: Record<string, string> = {};

  const call = async (token: string, method: string, path: string, body?: unknown, status = 200) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { origin: ORIGIN, authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    expect(r.status, `${method} ${path}: ${text}`).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number) => call(adminKey, method, path, body, status);
  const pages = (q: string, token = adminKey) => call(token, "GET", `/sources/${source}/pages?${q}`);
  /** `title: cited by` of a list, in its order. */
  const cited = (list: { items: { title: string; citedBy: number | null }[] }) => list.items.map((p) => `${p.title}: ${p.citedBy}`);

  /** One message, `daysAgo` old, citing these documents (one citation each time a title is given). */
  const say = async (titles: string[], daysAgo: number, o: { widget?: string; role?: string; status?: string; author?: string; tenant?: string } = {}) => {
    const conversation = newId("conv");
    const tenant = o.tenant ?? tenantId;
    const when = new Date(Date.now() - daysAgo * DAY);
    await sql`INSERT INTO conversations (id, tenant_id, widget_id, assistant_id, subject_id, subject_kind, created_at, updated_at)
      VALUES (${conversation}, ${tenant}, ${o.widget ?? portal}, ${assistantId}, ${newId("anon")}, 'anonymous', ${when}, ${when})`;
    const citations = titles.map((t, i) => ({ index: i + 1, documentId: doc[t] ?? t, title: t, url: null }));
    await sql`INSERT INTO messages (id, tenant_id, conversation_id, role, content, citations, status, author_name, created_at)
      VALUES (${newId("msg")}, ${tenant}, ${conversation}, ${o.role ?? "assistant"}, 'x', ${sql.json(citations)}, ${o.status ?? "complete"}, ${o.author ?? null}, ${when})`;
    return when.toISOString();
  };

  beforeAll(async () => {
    sql = createSql(DB!, 4);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    s = createServices(cfg, { sql, log: createLogger("silent"), models: new ModelRegistry({ deployments: [], aliases: { standard: [] } }) });
    app = createApp(s);
    tenantId = await createTenant(sql, "Comune");
    otherTenant = await createTenant(sql, "Altro ente");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    source = (await admin("POST", "/sources", { name: "Documenti", type: "manual" }, 201)).id;
    for (const title of ["Anagrafe", "Bandi", "Cimiteri", "Dehors", "Edilizia"])
      doc[title] = (await upsertDocument(s.ingest, { id: source, tenant_id: tenantId, access: ["public"] }, { externalId: title.toLowerCase(), title, url: null, content: `Il testo della pagina ${title}, abbastanza lungo.` })).id;
    await sql`UPDATE documents SET created_at = now() - interval '400 days' WHERE source_id = ${source} AND title <> 'Edilizia'`;
    assistantId = (await admin("POST", "/assistants", { name: "Comune", modelAlias: "standard", sourceIds: [source] }, 201)).id;
    const site = async (name: string) => (await admin("POST", "/widgets", { assistantId, name, allowedOrigins: [ORIGIN] }, 201)).widget.id as string;
    portal = await site("Portale");
    museum = await site("Museo");
  });

  afterAll(async () => {
    if (!sql) return;
    await s?.executor.shutdown(1000);
    await sql.end({ timeout: 5 });
  });

  it("says that there is nothing to count before the first answer", async () => {
    const r = await pages("days=90");
    expect(r.cited).toMatchObject({ days: 90, answers: 0, citing: 0, yourSites: false, keptDays: null });
    expect(cited(r)).toEqual(["Anagrafe: 0", "Bandi: 0", "Cimiteri: 0", "Dehors: 0", "Edilizia: 0"]);
  });

  it("counts the assistant's finished answers of the period, each once, and gives the last one's time", async () => {
    await say(["Anagrafe"], 200);
    await say(["Anagrafe", "Anagrafe", "Bandi"], 40);
    const last = await say(["Anagrafe"], 3);
    await say(["Dehors"], 20, { widget: museum });
    // None of these is an answer of the assistant that used the page, or not one of this organization.
    await say(["Cimiteri"], 2, { role: "user" });
    await say(["Cimiteri"], 2, { status: "failed" });
    await say(["Cimiteri"], 2, { author: "Anna" });
    await say(["Cimiteri"], 2, { tenant: otherTenant });
    // Answers that cite something else, or nothing.
    await say(["doc_somewhere_else"], 5);
    await say([], 5);

    const r = await pages("days=90&tz=Europe/Rome");
    expect(r.cited).toMatchObject({ days: 90, answers: 5, citing: 3, yourSites: false, keptDays: null });
    expect(cited(r)).toEqual(["Anagrafe: 2", "Bandi: 1", "Cimiteri: 0", "Dehors: 1", "Edilizia: 0"]);
    expect(r.items[0].lastCitedAt).toBe(last);
    expect(r.items[2].lastCitedAt).toBeNull();
    // The period starts at midnight there, as the Overview's does; it holds today.
    expect(new Date(r.cited.from).toLocaleTimeString("it-IT", { timeZone: "Europe/Rome" })).toBe("00:00:00");
    expect(Date.now() - Date.parse(r.cited.from)).toBeLessThan(90 * DAY + 3_600_000);
    expect(Math.abs(Date.parse(r.cited.to) - Date.now())).toBeLessThan(60_000);
    // A page read for the first time within the period had less time to be cited.
    expect(Date.now() - Date.parse(r.items[4].addedAt)).toBeLessThan(DAY);

    expect(cited(await pages("days=30"))).toEqual(["Anagrafe: 1", "Bandi: 0", "Cimiteri: 0", "Dehors: 1", "Edilizia: 0"]);
    expect(cited(await pages("days=365"))[0]).toBe("Anagrafe: 3");
  });

  it("counts from the first conversation of the organization when the period starts before", async () => {
    const r = await pages("days=365");
    expect(Math.abs(Date.now() - 200 * DAY - Date.parse(r.cited.from))).toBeLessThan(60_000);
  });

  it("lists the most cited first, and those never cited that the answers may use", async () => {
    const most = await pages("days=90&show=cited");
    expect(cited(most)).toEqual(["Anagrafe: 2", "Dehors: 1", "Bandi: 1"]);
    expect(most).toMatchObject({ total: 3, pages: 5 });
    expect(cited(await pages("days=90&show=cited&limit=1&offset=1"))).toEqual(["Dehors: 1"]);
    expect(cited(await pages("days=90&show=never_cited"))).toEqual(["Cimiteri: 0", "Edilizia: 0"]);
    expect(cited(await pages("days=30&show=never_cited"))).toEqual(["Bandi: 0", "Cimiteri: 0", "Edilizia: 0"]);
    expect(cited(await pages("days=90&show=never_cited&q=edil"))).toEqual(["Edilizia: 0"]);

    // One left out is no longer to be corrected; what it was cited for stays to be seen.
    await admin("POST", `/sources/${source}/left-out`, { documentId: doc.Cimiteri });
    await admin("POST", `/sources/${source}/left-out`, { documentId: doc.Bandi });
    expect(cited(await pages("days=90&show=never_cited"))).toEqual(["Edilizia: 0"]);
    expect((await pages("days=90&show=cited")).items.map((p: { title: string; leftOut: string | null }) => [p.title, p.leftOut])).toEqual([["Anagrafe", null], ["Dehors", null], ["Bandi", "page"]]);
    for (const t of ["Cimiteri", "Bandi"]) await admin("DELETE", `/sources/${source}/left-out?documentId=${doc[t]}`);
  });

  it("counts for a person limited to some sites only the answers given there", async () => {
    const user = await createUser(sql, tenantId, { email: "museo@comune.example", name: "Museo", role: "editor", widgetScope: [museum] });
    const token = (await redeemLoginCode(sql, await createLoginCode(sql, user.id), 1, { ip: null, userAgent: "test" }))!.token;
    const r = await pages("days=365", token);
    expect(r.cited).toMatchObject({ answers: 1, citing: 1, yourSites: true });
    expect(cited(r)).toEqual(["Anagrafe: 0", "Bandi: 0", "Cimiteri: 0", "Dehors: 1", "Edilizia: 0"]);
    // Not even since when the others have conversations.
    expect(Math.abs(Date.now() - 20 * DAY - Date.parse(r.cited.from))).toBeLessThan(60_000);
    expect(cited(await pages("days=365&show=cited", token))).toEqual(["Dehors: 1"]);
  });

  it("says when the conversations of the period are kept for less", async () => {
    await sql`UPDATE tenants SET retention_days = 10 WHERE id = ${tenantId}`;
    const r = await pages("days=90");
    expect(r.cited).toMatchObject({ days: 90, keptDays: 10, answers: 3, citing: 1 });
    expect(Math.abs(Date.now() - 10 * DAY - Date.parse(r.cited.from))).toBeLessThan(60_000);
    expect((await pages("days=7")).cited.keptDays).toBeNull();
    await sql`UPDATE tenants SET retention_days = NULL WHERE id = ${tenantId}`;
  });

  it("counts nothing unless it is asked to", async () => {
    const r = await pages("show=all");
    expect(r.cited).toBeNull();
    expect(r.items[0]).toMatchObject({ title: "Anagrafe", citedBy: null, lastCitedAt: null });
    // The two filters need a period: the usual one.
    expect((await pages("show=never_cited")).cited.days).toBe(90);
    await call(adminKey, "GET", `/sources/${source}/pages?days=0`, undefined, 400);
  });
});
