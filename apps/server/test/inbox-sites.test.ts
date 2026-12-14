/**
 * The inbox of an organization with many sites (1.0.50): filters, counts and the unanswered view; people limited to
 * some sites see only those everywhere; quick replies; the organizations of one e-mail.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { MAX_SAVED_REPLIES } from "../src/http/routes/savedReplies.js";
import { newId } from "../src/lib/ids.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const H = 3600_000;

describe.skipIf(!DB)("inbox for many sites (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let tenantId: string;
  let adminKey: string;
  let siteA: string;
  let siteB: string;
  let assistantA: string;
  let assistantB: string;
  let agentA: string;
  let agentAll: string;
  let agentAId: string;
  let analystA: string;
  let analystAll: string;
  const ids: Record<string, string> = {};

  const req = (method: string, path: string, token: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status = 200) => {
    const r = await res;
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const as = (token: string) => (method: string, path: string, body?: unknown, status = method === "POST" ? 201 : 200) => json(req(method, `/v1/admin${path}`, token, body), status);
  const session = async (userId: string) => (await redeemLoginCode(sql, await createLoginCode(sql, userId), 1, { ip: null, userAgent: "test" })).token;
  const listIds = async (token: string, query: string) => ((await as(token)("GET", `/conversations?${query}`)).items as { id: string }[]).map((c) => c.id).sort();

  /** A conversation of a site that a visitor handed to a person `age` ago, with their question. */
  const handed = async (key: string, widgetId: string, assistantId: string, age: number, title: string, extra: Record<string, unknown> = {}) => {
    const id = newId("conv");
    const at = new Date(Date.now() - age);
    await sql`INSERT INTO conversations ${sql({ id, tenant_id: tenantId, assistant_id: assistantId, widget_id: widgetId, subject_id: `anon:${key}-visitor`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, ...extra })}`;
    await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: id, role: "user", content: `Question about ${title}`, status: "complete", created_at: at })}`;
    ids[key] = id;
    return id;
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
    adminKey = k.key;
    const admin = as(adminKey);
    assistantA = (await admin("POST", "/assistants", { name: "Anagrafe" })).id;
    assistantB = (await admin("POST", "/assistants", { name: "Tributi" })).id;
    siteA = (await admin("POST", "/widgets", { assistantId: assistantA, name: "Servizi demografici" })).widget.id;
    siteB = (await admin("POST", "/widgets", { assistantId: assistantB, name: "Tributi" })).widget.id;
    agentAId = (await createUser(sql, tenantId, { email: "anna@comune.example", name: "Anna", role: "agent", widgetScope: [siteA] })).id;
    agentA = await session(agentAId);
    agentAll = await session((await createUser(sql, tenantId, { email: "bruno@comune.example", name: "Bruno", role: "agent" })).id);
    analystA = await session((await createUser(sql, tenantId, { email: "dora@comune.example", name: "Dora", role: "analyst", widgetScope: [siteA] })).id);
    analystAll = await session((await createUser(sql, tenantId, { email: "elio@comune.example", name: "Elio", role: "analyst" })).id);

    await handed("oldA", siteA, assistantA, 3 * 24 * H, "Cambio di residenza");
    await handed("newA", siteA, assistantA, 10 * 60_000, "Carta d'identità");
    await handed("oldB", siteB, assistantB, 30 * H, "Rateizzazione TARI");
    await handed("newB", siteB, assistantB, 5 * 60_000, "Avviso IMU");
    await handed("doneB", siteB, assistantB, 2 * H, "Orari ufficio", { handoff_resolved_at: new Date(Date.now() - H) });
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("filters the queue by site, assistant and text, oldest waiting first", async () => {
    const admin = as(adminKey);
    const waiting = (await admin("GET", "/conversations?handoff=waiting&sort=waiting_oldest")).items.map((c: { id: string }) => c.id);
    expect(waiting).toEqual([ids.oldA, ids.oldB, ids.newA, ids.newB]);
    expect(await listIds(adminKey, `handoff=waiting&widgetId=${siteB}`)).toEqual([ids.oldB, ids.newB].sort());
    expect(await listIds(adminKey, `handoff=waiting&assistantId=${assistantA}`)).toEqual([ids.oldA, ids.newA].sort());
    expect(await listIds(adminKey, "handoff=any&q=tari")).toEqual([ids.oldB]);
    // Patterns are text, not wildcards.
    expect(await listIds(adminKey, "handoff=any&q=%25")).toEqual([]);
    expect(await listIds(adminKey, `handoff=any&q=${ids.newA}`)).toEqual([ids.newA]);
  });

  it("puts requests nobody took for the set hours in Unanswered, without closing them", async () => {
    const admin = as(adminKey);
    expect(await listIds(adminKey, "handoff=waiting&stale=only")).toEqual([ids.oldA, ids.oldB].sort());
    expect(await listIds(adminKey, "handoff=waiting&stale=exclude")).toEqual([ids.newA, ids.newB].sort());
    await admin("GET", "/conversations?handoff=active&stale=only", undefined, 400);
    let counts = await admin("GET", "/conversations/counts");
    expect(counts).toMatchObject({ waiting: 4, unanswered: 2, active: 0, resolved: 1, staleHours: 24, waitingBySite: { [siteA]: 2, [siteB]: 2 } });
    // Two days: only the request of three days ago.
    await admin("PATCH", "/settings", { inboxStaleHours: 48 });
    expect((await admin("GET", "/settings")).inboxStaleHours).toBe(48);
    counts = await admin("GET", "/conversations/counts");
    expect(counts).toMatchObject({ waiting: 4, unanswered: 1, staleHours: 48 });
    expect(await listIds(adminKey, "handoff=waiting&stale=only")).toEqual([ids.oldA]);
    await admin("PATCH", "/settings", { inboxStaleHours: 0 }, 400);
    await admin("PATCH", "/settings", { inboxStaleHours: 24 });
    // Still waiting: nothing was closed.
    expect((await admin("GET", `/conversations/${ids.oldA}`)).handoffResolvedAt).toBeNull();
    // The counts follow the filters, but the sites' counts show every site to choose from.
    counts = await admin("GET", `/conversations/counts?widgetId=${siteA}`);
    expect(counts).toMatchObject({ waiting: 2, unanswered: 1, waitingBySite: { [siteA]: 2, [siteB]: 2 } });
  });

  it("shows a person limited to some sites only theirs, everywhere", async () => {
    const anna = as(agentA);
    expect(await listIds(agentA, "handoff=any")).toEqual([ids.oldA, ids.newA].sort());
    expect(await listIds(agentA, `handoff=any&widgetId=${siteB}`)).toEqual([]);
    expect(await listIds(agentAll, "handoff=waiting")).toHaveLength(4);
    const counts = await anna("GET", "/conversations/counts");
    expect(counts).toMatchObject({ waiting: 2, unanswered: 1, resolved: 0 });
    expect(Object.keys(counts.waitingBySite)).toEqual([siteA]);
    // Another site's conversation is not there for them, whatever they try.
    await anna("GET", `/conversations/${ids.oldB}`, undefined, 404);
    await anna("GET", `/conversations/${ids.oldB}/messages`, undefined, 404);
    await anna("POST", `/conversations/${ids.oldB}/assign`, {}, 404);
    await anna("POST", `/conversations/${ids.oldB}/reply`, { content: "Hello" }, 404);
    await anna("POST", `/conversations/${ids.oldB}/release`, { resolve: true }, 404);
    await anna("POST", `/conversations/${encodeURIComponent(ids.oldB)}/draft`, undefined, 404);
    expect((await anna("GET", `/conversations/${ids.oldA}`)).id).toBe(ids.oldA);
    // Sites: only theirs.
    expect((await anna("GET", "/widgets")).map((w: { id: string }) => w.id)).toEqual([siteA]);
    await anna("GET", `/widgets/${siteB}`, undefined, 404);
    // A visitor's data across every site is not for them.
    await anna("GET", `/subjects/${encodeURIComponent("anon:oldB-visitor")}/memories`, undefined, 403);
    // Insights: counts and visitors' questions of their sites only.
    const dora = as(analystA);
    const ins = await dora("GET", "/insights?days=30");
    expect(ins.conversations).toBe(2);
    expect(ins.quotesWithheld).toBeUndefined();
    expect(JSON.stringify(ins.topQuestions)).not.toContain("TARI");
    expect(JSON.stringify(ins.topQuestions)).toContain("Cambio di residenza");
    const other = await dora("GET", `/insights?days=30&widgetId=${siteB}`);
    expect(other.conversations).toBe(0);
    expect(other.topQuestions).toEqual([]);
    // The organization's people see all, and narrow it down when they want.
    expect((await as(analystAll)("GET", "/insights?days=30")).conversations).toBe(5);
    const tributi = await as(analystAll)("GET", `/insights?days=30&assistantId=${assistantB}`);
    expect(tributi.conversations).toBe(3);
    expect(JSON.stringify(tributi.topQuestions)).not.toContain("Cambio di residenza");
  });

  it("lets admins limit a person to some sites, and back to all", async () => {
    const admin = as(adminKey);
    await admin("PATCH", `/users/${agentAId}`, { widgetScope: ["wgt_unknown"] }, 400);
    await admin("PATCH", `/users/${agentAId}`, { widgetScope: [] }, 400);
    const u = await admin("PATCH", `/users/${agentAId}`, { widgetScope: [siteA, siteB] });
    expect(u.widgetScope).toEqual([siteA, siteB]);
    expect(await listIds(agentA, "handoff=waiting")).toHaveLength(4);
    expect((await as(agentA)("GET", "/me")).widgetScope).toEqual([siteA, siteB]);
    await admin("PATCH", `/users/${agentAId}`, { widgetScope: null });
    expect((await as(agentA)("GET", "/me")).widgetScope).toBeNull();
    await admin("PATCH", `/users/${agentAId}`, { widgetScope: [siteA] });
    expect(await listIds(agentA, "handoff=waiting")).toEqual([ids.oldA, ids.newA].sort());
  });

  it("limits only roles that change no settings or people, which could reach every site otherwise", async () => {
    const admin = as(adminKey);
    // Owners and admins reach every site through users, webhooks and settings: no limit for them.
    for (const role of ["owner", "admin"]) {
      const r = await admin("POST", "/users", { email: `${role}-limited@comune.example`, role, widgetScope: [siteA] }, 400);
      expect(r.error.details.reason).toBe("scope_role");
    }
    const ed = await admin("POST", "/users", { email: "admin-all@comune.example", role: "admin" });
    expect((await admin("PATCH", `/users/${ed.id}`, { widgetScope: [siteA] }, 400)).error.details.reason).toBe("scope_role");
    // A limited person made an admin loses the limit with it; an editor (knowledge only) can be limited.
    const fabio = await admin("POST", "/users", { email: "fabio@comune.example", role: "analyst", widgetScope: [siteA] });
    expect(fabio.widgetScope).toEqual([siteA]);
    expect((await admin("PATCH", `/users/${fabio.id}`, { role: "editor" })).widgetScope).toEqual([siteA]);
    expect((await admin("PATCH", `/users/${fabio.id}`, { role: "admin" })).widgetScope).toBeNull();
    // A limit left in the database on such a role (before 1.0.50's check) is not applied.
    await sql`UPDATE console_users SET widget_scope = ${[siteA]} WHERE id = ${ed.id}`;
    const edToken = await session(ed.id);
    expect(await listIds(edToken, "handoff=waiting")).toHaveLength(4);
    expect((await as(edToken)("GET", "/me")).widgetScope).toBeNull();
  });

  it("keeps the team's quick replies and each person's own", async () => {
    const admin = as(adminKey);
    const anna = as(agentA);
    const bruno = as(agentAll);
    const team = await admin("POST", "/saved-replies", { title: "Saluto", body: "Buongiorno, sono {operator}.", language: "it", personal: false });
    expect(team).toMatchObject({ personal: false, language: "it" });
    // An API key has no replies of its own.
    await admin("POST", "/saved-replies", { title: "Mine", body: "x" }, 400);
    const own = await anna("POST", "/saved-replies", { title: "Verifico", body: "Un attimo, verifico." });
    expect(own.personal).toBe(true);
    // Agents keep their own; the team's are for those who set up the console.
    await anna("POST", "/saved-replies", { title: "Team", body: "x", personal: false }, 403);
    await anna("PATCH", `/saved-replies/${team.id}`, { title: "Changed" }, 403);
    await anna("DELETE", `/saved-replies/${team.id}`, undefined, 403);
    // Someone else's own replies are not there for them.
    expect((await bruno("GET", "/saved-replies")).map((r: { id: string }) => r.id)).toEqual([team.id]);
    await bruno("PATCH", `/saved-replies/${own.id}`, { title: "Mine now" }, 404);
    await bruno("DELETE", `/saved-replies/${own.id}`, undefined, 404);
    expect((await anna("GET", "/saved-replies")).map((r: { id: string }) => r.id)).toEqual([team.id, own.id]);
    expect((await anna("PATCH", `/saved-replies/${own.id}`, { body: "Verifico e le rispondo." })).body).toBe("Verifico e le rispondo.");
    // Order: their own; the team's order is for admins.
    await anna("PUT", "/saved-replies/order", { ids: [team.id] }, 403);
    const own2 = await anna("POST", "/saved-replies", { title: "Arrivederci", body: "Buona giornata." });
    const mine = (list: { id: string; personal: boolean }[]) => list.filter((r) => r.personal).map((r) => r.id);
    expect(mine(await anna("GET", "/saved-replies"))).toEqual([own.id, own2.id]);
    expect(mine(await anna("PUT", "/saved-replies/order", { ids: [own2.id, own.id] }))).toEqual([own2.id, own.id]);
    await anna("DELETE", `/saved-replies/${own2.id}`, undefined, 204);
    // Then the ready-made ones for a public office.
    const examples = await admin("POST", "/saved-replies/examples", { language: "it" });
    expect(examples.length).toBeGreaterThanOrEqual(5);
    expect(examples.every((r: { personal: boolean; language: string }) => !r.personal && r.language === "it")).toBe(true);
    expect(JSON.stringify(examples)).not.toMatch(/assistente virtuale|intelligenza artificiale/i);
    expect((await anna("GET", "/saved-replies?language=en")).every((r: { language: string | null }) => r.language === null)).toBe(true);
    await anna("DELETE", `/saved-replies/${own.id}`, undefined, 204);
    // A limit per organization.
    await sql`INSERT INTO saved_replies (id, tenant_id, owner_id, title, body, position)
      SELECT 'rep_fill' || g, ${tenantId}, NULL, 'Fill ' || g, 'x', 100 + g FROM generate_series(1, ${MAX_SAVED_REPLIES} - (SELECT count(*)::int FROM saved_replies WHERE tenant_id = ${tenantId})) g`;
    const full = await admin("POST", "/saved-replies", { title: "One more", body: "x", personal: false }, 400);
    expect(full.error.details).toEqual({ reason: "too_many" });
  });

  it("lists no organizations by e-mail alone", async () => {
    // Someone's e-mail on an account of another organization would name theirs: only the sign-in, after the password, names them.
    const other = await createTenant(sql, "Unione dei Comuni");
    await createUser(sql, other, { email: "ANNA@comune.example", name: "Anna", role: "viewer" });
    expect((await app.request("/v1/admin/me/organizations", { headers: { authorization: `Bearer ${agentA}` } })).status).toBe(404);
    expect((await as(agentA)("GET", "/me")).tenantName).toBe("Comune di Prova");
  });

  it("keeps every organization to its own conversations, sites and replies, also by id", async () => {
    // Another organization, with its own site, request and quick reply.
    const otherTenant = await createTenant(sql, "Altro Comune");
    const k2 = generateAdminKey();
    await insertAdminKey(sql, otherTenant, "other", k2.hash, k2.prefix);
    const other = as(k2.key);
    const a2 = (await other("POST", "/assistants", { name: "Altro" })).id;
    const w2 = (await other("POST", "/widgets", { assistantId: a2, name: "Altro sito" })).widget.id;
    const c2 = newId("conv");
    await sql`INSERT INTO conversations ${sql({ id: c2, tenant_id: otherTenant, assistant_id: a2, widget_id: w2, subject_id: "anon:other-visitor", subject_kind: "anonymous", title: "Segreto di un altro comune", handoff_at: new Date() })}`;
    await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: otherTenant, conversation_id: c2, role: "user", content: "Segreto", status: "complete" })}`;
    const r2 = await other("POST", "/saved-replies", { title: "Loro", body: "x", personal: false });

    const before = await as(adminKey)("GET", "/conversations/counts");
    for (const token of [adminKey, agentAll, agentA]) {
      const me = as(token);
      // By id: not there, whatever the route.
      await me("GET", `/conversations/${c2}`, undefined, 404);
      await me("GET", `/conversations/${c2}/messages`, undefined, 404);
      await me("GET", `/conversations/${c2}/runs`, undefined, 404);
      await me("POST", `/conversations/${c2}/assign`, { force: true }, 404);
      await me("POST", `/conversations/${c2}/reply`, { content: "Hello" }, 404);
      await me("POST", `/conversations/${c2}/release`, { resolve: true }, 404);
      // Nor as a page cursor: it would date another organization's conversation.
      expect((await me("GET", `/conversations?handoff=any&cursor=${c2}`)).items).toEqual([]);
      await me("POST", `/conversations/${c2}/draft`, undefined, 404);
      await me("GET", `/widgets/${w2}`, undefined, 404);
      await me("PATCH", `/saved-replies/${r2.id}`, { title: "Nostra" }, 404);
      // Lists, search and quick replies: none of it.
      expect(await listIds(token, "handoff=any")).not.toContain(c2);
      expect(await listIds(token, `handoff=any&q=${c2}`)).toEqual([]);
      expect(await listIds(token, "handoff=any&q=segreto")).toEqual([]);
      expect(await listIds(token, `handoff=any&widgetId=${w2}`)).toEqual([]);
      expect((await me("GET", "/saved-replies")).map((r: { id: string }) => r.id)).not.toContain(r2.id);
    }
    await as(adminKey)("DELETE", `/conversations/${c2}`, undefined, 404);
    // Counts, exports and insights stay those of the organization.
    expect(await as(adminKey)("GET", "/conversations/counts")).toEqual(before);
    expect((await as(adminKey)("GET", `/conversations/counts?widgetId=${w2}`)).waiting).toBe(0);
    const exported = await (await req("GET", "/v1/admin/conversations/export?days=30", adminKey)).text();
    expect(exported).toContain(ids.oldA);
    expect(exported).not.toContain(c2);
    expect((await as(analystAll)("GET", `/insights?days=30&widgetId=${w2}`)).conversations).toBe(0);
    // And the other way round.
    await other("GET", `/conversations/${ids.oldA}`, undefined, 404);
    expect(await listIds(k2.key, "handoff=any")).toEqual([c2]);
    expect((await sql`SELECT 1 FROM conversations WHERE id = ${c2}`).length).toBe(1);
  });

  it("greets the visitor as the person who takes the request over, in the visitor's language", async () => {
    const admin = as(adminKey);
    const lastMessage = async (id: string) => (await admin("GET", `/conversations/${id}/messages`)).items.at(-1);
    const count = async (id: string) => (await admin("GET", `/conversations/${id}/messages`)).items.length;
    const it1 = await handed("greetIt", siteA, assistantA, 30 * 60_000, "Residenza");
    await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: it1, role: "user", content: "Buongiorno, vorrei sapere quali documenti servono per cambiare la residenza.", status: "complete" })}`;
    // On by default: as the person, with the built-in text.
    await admin("POST", `/conversations/${it1}/assign`, { displayName: "Marco" }, 200);
    expect(await lastMessage(it1)).toMatchObject({ role: "assistant", author: { type: "human", name: "Marco" }, content: "Ciao, sono Marco di Servizi demografici. Come posso aiutarti?" });
    // Taking it over again changes nothing for the visitor; someone else taking it greets again, as themselves.
    const n = await count(it1);
    await admin("POST", `/conversations/${it1}/assign`, { displayName: "Marco" }, 200);
    expect(await count(it1)).toBe(n);
    await as(agentAll)("POST", `/conversations/${it1}/assign`, { force: true }, 200);
    expect(await lastMessage(it1)).toMatchObject({ author: { name: "Bruno" }, content: "Ciao, sono Bruno di Servizi demografici. Come posso aiutarti?" });

    // The organization's own text, for its language; the others keep theirs.
    const g = await admin("GET", "/saved-replies/greeting");
    expect(g).toMatchObject({ enabled: true, texts: {}, defaults: { it: "Ciao, sono {operator} di {site}. Come posso aiutarti?" } });
    await as(agentA)("PUT", "/saved-replies/greeting", { enabled: false }, 403);
    const bad = await admin("PUT", "/saved-replies/greeting", { enabled: true, texts: { it: "Buongiorno, sono l'assistente virtuale del Comune." } }, 400);
    expect(bad.error.details).toMatchObject({ reason: "speaks_as_ai", language: "it" });
    await admin("PUT", "/saved-replies/greeting", { enabled: true, texts: { it: "Buongiorno, sono {operator} dell'ufficio {site}. Mi dica pure." } });
    const it2 = await handed("greetIt2", siteB, assistantB, 20 * 60_000, "TARI");
    await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: it2, role: "user", content: "Buongiorno, posso pagare la tassa dei rifiuti a rate?", status: "complete" })}`;
    await admin("POST", `/conversations/${it2}/assign`, { displayName: "Marco" }, 200);
    expect((await lastMessage(it2)).content).toBe("Buongiorno, sono Marco dell'ufficio Tributi. Mi dica pure.");
    const en = await handed("greetEn", siteB, assistantB, 10 * 60_000, "Tax");
    await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: en, role: "user", content: "Hello, can I pay the waste tax in instalments please?", status: "complete" })}`;
    await admin("POST", `/conversations/${en}/assign`, { displayName: "Marco" }, 200);
    expect((await lastMessage(en)).content).toBe("Hi, I'm Marco from Tributi. How can I help you?");

    // A first reply that takes the request over is the person's own greeting: nothing is added.
    const direct = await handed("greetReply", siteA, assistantA, 5 * 60_000, "Diretto");
    const before = await count(direct);
    await admin("POST", `/conversations/${direct}/reply`, { content: "Buongiorno, la aiuto io.", displayName: "Marco" });
    expect(await count(direct)).toBe(before + 1);
    // Off: nothing is sent.
    await admin("PUT", "/saved-replies/greeting", { enabled: false });
    const off = await handed("greetOff", siteA, assistantA, 5 * 60_000, "Spento");
    const was = await count(off);
    await admin("POST", `/conversations/${off}/assign`, { displayName: "Marco" }, 200);
    expect(await count(off)).toBe(was);
    expect((await admin("GET", "/saved-replies/greeting")).enabled).toBe(false);
  });
});
