/**
 * The inbox of an organization with many sites (1.0.51): filters, counts and the unanswered view; people limited to
 * some sites see only those everywhere; quick replies; the organizations of one e-mail.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey, listOwnedConversations } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { MAX_SAVED_REPLIES } from "../src/http/routes/savedReplies.js";
import { LANGUAGES } from "../src/i18n/languages/index.js";
import { messages } from "../src/i18n/messages.js";
import { fillGreeting, teamForm } from "../src/inbox/greeting.js";
import { firstName } from "../src/runs/handoff.js";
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
  /** The statements the server ran, as written in its code (values as $), for what no answer can show. */
  const statements: string[] = [];
  const watched = (db: Sql): Sql =>
    new Proxy(db, {
      apply(target, self, args: unknown[]) {
        if (Array.isArray(args[0]) && "raw" in (args[0] as object)) statements.push((args[0] as string[]).join("$"));
        return Reflect.apply(target as unknown as (...a: unknown[]) => unknown, self, args);
      },
    });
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
    s = createServices(cfg, { sql: watched(sql), log: createLogger("silent"), models: new ModelRegistry({ deployments: [], aliases: { standard: [] } }) });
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

  it("exports to a limited person only the conversations of their sites, also when asked by visitor", async () => {
    const text = async (token: string, query: string) => {
      const r = await req("GET", `/v1/admin/conversations/export?${query}`, token);
      expect(r.status).toBe(200);
      return r.text();
    };
    const mine = await text(analystA, "days=30");
    expect(mine).toContain(ids.oldA);
    expect(mine).not.toContain(ids.oldB);
    expect(mine).not.toContain("TARI");
    const theirs = await text(analystA, `subjectId=${encodeURIComponent("anon:oldB-visitor")}`);
    expect(theirs).not.toContain(ids.oldB);
    // Everyone else's export keeps every site.
    expect(await text(analystAll, "days=30")).toContain(ids.oldB);
    // As a spreadsheet (1.0.52): the same conversations, one row per message under the header, as a file.
    const r = await req("GET", "/v1/admin/conversations/export?days=30&format=csv&separator=semicolon", analystA);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/csv");
    expect(r.headers.get("content-disposition")).toMatch(/^attachment; filename="conversations-\d{4}-\d{2}-\d{2}\.csv"$/);
    const bytes = new Uint8Array(await r.arrayBuffer());
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const [head, ...rows] = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes).slice(1).split("\r\n");
    expect(head).toBe("conversation_id;conversation_title;conversation_started_at;widget_id;assistant_id;visitor;visitor_kind;message_id;message_at;written_by;team_member;message;status;rating;rating_comment;offered_person;request_number");
    expect(rows.at(-1)).toBe("");
    expect(rows.some((row) => row.startsWith(`"${ids.oldA}";`))).toBe(true);
    expect(rows.join("\n")).not.toContain(ids.oldB);
    expect(rows.join("\n")).not.toContain("TARI");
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
    // A limited person made an admin reaches every site while an admin, and gets their sites back with a limitable role,
    // not every site; an editor (knowledge only) can be limited.
    const fabio = await admin("POST", "/users", { email: "fabio@comune.example", role: "analyst", widgetScope: [siteA] });
    expect(fabio.widgetScope).toEqual([siteA]);
    expect((await admin("PATCH", `/users/${fabio.id}`, { role: "editor" })).widgetScope).toEqual([siteA]);
    expect((await admin("PATCH", `/users/${fabio.id}`, { role: "admin" })).widgetScope).toBeNull();
    expect(await listIds(await session(fabio.id), "handoff=waiting")).toHaveLength(4);
    expect((await admin("PATCH", `/users/${fabio.id}`, { role: "agent" })).widgetScope).toEqual([siteA]);
    expect(await listIds(await session(fabio.id), "handoff=waiting")).toEqual([ids.newA, ids.oldA].sort());
    expect((await admin("PATCH", `/users/${fabio.id}`, { role: "agent", widgetScope: null })).widgetScope).toBeNull();
    // A limit left in the database on such a role (before 1.0.51's check) is not applied.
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
    // Then the ready-made ones (1.0.55): a new organization's are for any organization, the public sector's for a public office.
    expect(await anna("GET", "/saved-replies/examples")).toEqual({ sector: "general" });
    const examples = await admin("POST", "/saved-replies/examples", { language: "it" });
    expect(examples.length).toBeGreaterThanOrEqual(5);
    expect(examples.every((r: { personal: boolean; language: string }) => !r.personal && r.language === "it")).toBe(true);
    expect(JSON.stringify(examples)).not.toMatch(/assistente virtuale|intelligenza artificiale/i);
    expect(examples.map((r: { title: string }) => r.title)).toContain("Sul sito");
    await sql`UPDATE tenants SET sector = 'public' WHERE id = ${tenantId}`;
    expect(await anna("GET", "/saved-replies/examples")).toEqual({ sector: "public" });
    const office = await anna("POST", "/saved-replies/examples", { language: "it", personal: true });
    expect(office.map((r: { title: string }) => r.title)).toContain("Servizio online");
    for (const r of office) await anna("DELETE", `/saved-replies/${r.id}`, undefined, 204);
    await sql`UPDATE tenants SET sector = 'general' WHERE id = ${tenantId}`;
    expect((await anna("GET", "/saved-replies?language=en")).every((r: { language: string | null }) => r.language === null)).toBe(true);
    await anna("DELETE", `/saved-replies/${own.id}`, undefined, 204);
    // A limit for the team's and one for each person's own: one person's never keep the team from adding.
    await sql`INSERT INTO saved_replies (id, tenant_id, owner_id, title, body, position)
      SELECT 'rep_own' || g, ${tenantId}, ${agentAId}, 'Mine ' || g, 'x', 100 + g FROM generate_series(1, ${MAX_SAVED_REPLIES}) g`;
    expect((await anna("POST", "/saved-replies", { title: "One more of mine", body: "x", personal: true }, 400)).error.details).toEqual({ reason: "too_many" });
    const room = await admin("POST", "/saved-replies", { title: "Still room for the team", body: "x", personal: false });
    await admin("DELETE", `/saved-replies/${room.id}`, undefined, 204);
    await sql`DELETE FROM saved_replies WHERE id LIKE 'rep_own%'`;
    await sql`INSERT INTO saved_replies (id, tenant_id, owner_id, title, body, position)
      SELECT 'rep_fill' || g, ${tenantId}, NULL, 'Fill ' || g, 'x', 100 + g FROM generate_series(1, ${MAX_SAVED_REPLIES} - (SELECT count(*)::int FROM saved_replies WHERE tenant_id = ${tenantId} AND owner_id IS NULL)) g`;
    const full = await admin("POST", "/saved-replies", { title: "One more", body: "x", personal: false }, 400);
    expect(full.error.details).toEqual({ reason: "too_many" });
    await anna("DELETE", `/saved-replies/${(await anna("POST", "/saved-replies", { title: "Mine still", body: "x", personal: true })).id}`, undefined, 204);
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
    // Its site is no site of ours to limit a person to.
    expect((await as(adminKey)("PATCH", `/users/${agentAId}`, { widgetScope: [w2] }, 400)).error.details).toMatchObject({ reason: "unknown_widget", widgets: [w2] });
    expect((await as(adminKey)("POST", "/users", { email: "elsewhere@comune.example", role: "agent", widgetScope: [siteA, w2] }, 400)).error.details.reason).toBe("unknown_widget");
    // And the other way round.
    await other("GET", `/conversations/${ids.oldA}`, undefined, 404);
    expect(await listIds(k2.key, "handoff=any")).toEqual([c2]);
    expect((await sql`SELECT 1 FROM conversations WHERE id = ${c2}`).length).toBe(1);
    // A visitor's own list, paged from another organization's conversation (newer than theirs): nothing, rather than
    // a page that starts where that conversation stands.
    const visitor = { tenantId, widgetId: siteA, subjectId: "anon:oldA-visitor" };
    expect((await listOwnedConversations(sql, visitor, 10, null)).map((r) => r.id)).toEqual([ids.oldA]);
    expect(await listOwnedConversations(sql, visitor, 10, c2)).toEqual([]);
  });

  it("greets the visitor as the person who takes the request over, in the visitor's language", async () => {
    const admin = as(adminKey);
    const lastMessage = async (id: string) => (await admin("GET", `/conversations/${id}/messages`)).items.at(-1);
    const count = async (id: string) => (await admin("GET", `/conversations/${id}/messages`)).items.length;
    const it1 = await handed("greetIt", siteA, assistantA, 30 * 60_000, "Residenza");
    await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: it1, role: "user", content: "Buongiorno, vorrei sapere quali documenti servono per cambiare la residenza.", status: "complete" })}`;
    // On by default: as the person, with the built-in text.
    await admin("POST", `/conversations/${it1}/assign`, { displayName: "Marco" }, 200);
    expect(await lastMessage(it1)).toMatchObject({ role: "assistant", author: { type: "human", name: "Marco" }, content: "Ciao, sono Marco. Come posso aiutarti?" });
    // Taking it over again changes nothing for the visitor; someone else taking it greets again, as themselves.
    const n = await count(it1);
    await admin("POST", `/conversations/${it1}/assign`, { displayName: "Marco" }, 200);
    expect(await count(it1)).toBe(n);
    await as(agentAll)("POST", `/conversations/${it1}/assign`, { force: true }, 200);
    expect(await lastMessage(it1)).toMatchObject({ author: { name: "Bruno" }, content: "Ciao, sono Bruno. Come posso aiutarti?" });

    // The organization's own text, for its language; the others keep theirs.
    const g = await admin("GET", "/saved-replies/greeting");
    expect(g).toMatchObject({ enabled: true, texts: {}, defaults: { it: "Ciao, sono {operator}. Come posso aiutarti?" } });
    await as(agentA)("PUT", "/saved-replies/greeting", { enabled: false }, 403);
    const bad = await admin("PUT", "/saved-replies/greeting", { enabled: true, texts: { it: "Buongiorno, sono l'assistente virtuale del Comune." } }, 400);
    expect(bad.error.details).toMatchObject({ reason: "speaks_as_ai", language: "it" });
    // Any wording for an AI assistant, wherever it stands: a person sends this text as themselves.
    for (const [language, text] of [
      ["it", "Ciao, sono Aria, l'assistente virtuale del Comune."],
      ["it", "Salve! Assistente virtuale del Comune: come posso aiutarla?"],
      ["en", "Hi, this is the AI assistant of the town hall."],
      ["de", "Hallo, hier spricht der virtuelle Assistent."],
      ["es", "Hola, le habla el asistente virtual."],
      ["zh", "您好，这里是AI客服。"],
      ["ja", "AIアシスタントです。"],
    ]) {
      expect((await admin("PUT", "/saved-replies/greeting", { enabled: true, texts: { [language!]: text } }, 400)).error.details, text).toMatchObject({ reason: "speaks_as_ai" });
    }
    // «ai» is an Italian word, not the AI.
    await admin("PUT", "/saved-replies/greeting", { enabled: true, texts: { it: "Ciao, sono {operator}: rispondo io ai tuoi messaggi." } });
    // Only {operator}: the widget's name is internal, and any other variable would reach visitors as written.
    const site = await admin("PUT", "/saved-replies/greeting", { enabled: true, texts: { it: "Buongiorno, sono {operator} dell'ufficio {site}." } }, 400);
    expect(site.error.details[0]).toMatchObject({ path: "texts.it", reason: "greeting_variable" });
    await admin("PUT", "/saved-replies/greeting", { enabled: true, texts: { it: "Buongiorno, sono {operator} dell'ufficio tributi. Mi dica pure." } });
    const it2 = await handed("greetIt2", siteB, assistantB, 20 * 60_000, "TARI");
    await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: it2, role: "user", content: "Buongiorno, posso pagare la tassa dei rifiuti a rate?", status: "complete" })}`;
    await admin("POST", `/conversations/${it2}/assign`, { displayName: "Marco" }, 200);
    expect((await lastMessage(it2)).content).toBe("Buongiorno, sono Marco dell'ufficio tributi. Mi dica pure.");
    const en = await handed("greetEn", siteB, assistantB, 10 * 60_000, "Tax");
    await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: en, role: "user", content: "Hello, can I pay the waste tax in instalments please?", status: "complete" })}`;
    await admin("POST", `/conversations/${en}/assign`, { displayName: "Marco" }, 200);
    expect((await lastMessage(en)).content).toBe("Hi, I'm Marco. How can I help you?");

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

  it("greets once per person, under the name they chose, else their first name, in the team's form of address", async () => {
    const admin = as(adminKey);
    await admin("PUT", "/saved-replies/greeting", { enabled: true, texts: {} });
    const asked = async (key: string, text: string, site = siteA, assistant = assistantA) => {
      const id = await handed(key, site, assistant, 5 * 60_000, key);
      await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: id, role: "user", content: text, status: "complete" })}`;
      return id;
    };
    const greeting = async (id: string) => (await admin("GET", `/conversations/${id}/messages`)).items.filter((m: { author?: { type: string } }) => m.author?.type === "human");
    const ITALIAN = "Buongiorno, vorrei sapere come si rinnova la carta d'identità.";
    const carlaId = (await createUser(sql, tenantId, { email: "carla.bianchi@comune.example", name: "Carla Bianchi", role: "agent" })).id;
    const laptop = await session(carlaId);
    const phone = await session(carlaId);

    // None set: the first name only, never the whole account name nor the e-mail address.
    expect(await as(laptop)("GET", "/me")).toMatchObject({ publicName: null, visitorName: "Carla" });
    const c1 = await asked("nameFirst", ITALIAN);
    expect((await as(laptop)("POST", `/conversations/${c1}/assign`, {}, 200)).assignee.name).toBe("Carla");
    const [hello] = await greeting(c1);
    expect(hello).toMatchObject({ author: { name: "Carla" }, content: "Ciao, sono Carla. Come posso aiutarti?" });
    expect(JSON.stringify(await admin("GET", `/conversations/${c1}/messages`))).not.toContain("Bianchi");

    // A person answers under this name: never one for the AI assistant or a bot, never an e-mail address.
    for (const [name, reason] of [
      ["Assistente virtuale del Comune", "speaks_as_ai"],
      ["Chatbot Tributi", "speaks_as_ai"],
      ["Aria AI", "speaks_as_ai"],
      ["Assistente", "speaks_as_ai"],
      ["paola.neri@comune.example.it", "name_is_email"],
    ]) {
      expect((await as(laptop)("PUT", "/me/public-name", { publicName: name }, 400)).error.details, name).toEqual([expect.objectContaining({ path: "publicName", reason })]);
    }
    expect(await as(laptop)("GET", "/me")).toMatchObject({ publicName: null, visitorName: "Carla" });
    expect(await as(laptop)("PUT", "/me/public-name", { publicName: "Assistente sociale Carla" })).toMatchObject({ visitorName: "Assistente sociale Carla" });
    // Only the person's own row, in their own organization: ids are unique, so only the statement shows it.
    statements.length = 0;
    await as(laptop)("PUT", "/me/public-name", { publicName: null });
    expect(statements.filter((q) => q.includes("UPDATE console_users SET public_name"))).toEqual([expect.stringMatching(/WHERE tenant_id = \$ AND id = \$ /)]);

    // Set in My account on one device, it follows the person to another; their next reply already uses it.
    expect(await as(laptop)("PUT", "/me/public-name", { publicName: "Carla B." })).toEqual({ publicName: "Carla B.", visitorName: "Carla B." });
    expect(await as(phone)("GET", "/me")).toMatchObject({ publicName: "Carla B.", visitorName: "Carla B." });
    expect((await as(phone)("POST", `/conversations/${c1}/reply`, { content: "Le serve il vecchio documento." }, 201)).author.name).toBe("Carla B.");
    const c2 = await asked("nameSet", ITALIAN);
    await as(phone)("POST", `/conversations/${c2}/assign`, {}, 200);
    expect((await greeting(c2))[0].content).toBe("Ciao, sono Carla B. Come posso aiutarti?");
    await as(phone)("PUT", "/me/public-name", { publicName: null });
    expect(await as(laptop)("GET", "/me")).toMatchObject({ publicName: null, visitorName: "Carla" });
    // Handed back and taken again by the same person: the visitor met them already, no second hello.
    const greeted = (await greeting(c1)).length;
    await as(laptop)("POST", `/conversations/${c1}/release`, { resolve: false, ifAssignment: (await as(laptop)("GET", `/conversations/${c1}`)).assignment }, 200);
    await as(laptop)("POST", `/conversations/${c1}/assign`, {}, 200);
    expect(await greeting(c1)).toHaveLength(greeted);
    // Also under another name since: the greeting goes by the person, not by the name (c2 met «Carla B.»).
    await as(phone)("POST", `/conversations/${c2}/release`, { resolve: false, ifAssignment: (await as(phone)("GET", `/conversations/${c2}`)).assignment }, 200);
    await as(phone)("POST", `/conversations/${c2}/assign`, {}, 200);
    expect((await greeting(c2)).map((m: { content: string }) => m.content)).toEqual(["Ciao, sono Carla B. Come posso aiutarti?"]);
    // The same for someone who took the request over by replying, then changed their name.
    const c5 = await asked("replied", ITALIAN);
    await as(laptop)("POST", `/conversations/${c5}/reply`, { content: "Buongiorno, verifico subito." }, 201);
    await as(laptop)("PUT", "/me/public-name", { publicName: "Carla Bianchi" });
    await as(laptop)("POST", `/conversations/${c5}/release`, { resolve: false, ifAssignment: (await as(laptop)("GET", `/conversations/${c5}`)).assignment }, 200);
    await as(laptop)("POST", `/conversations/${c5}/assign`, {}, 200);
    expect((await greeting(c5)).map((m: { content: string }) => m.content)).toEqual(["Buongiorno, verifico subito."]);
    await as(laptop)("PUT", "/me/public-name", { publicName: null });
    // Two colleagues with one first name are two people: the second greets too.
    const rossi = await createUser(sql, tenantId, { email: "marco.rossi@comune.example", name: "Marco Rossi", role: "agent" });
    const verdi = await createUser(sql, tenantId, { email: "marco.verdi@comune.example", name: "Marco Verdi", role: "agent" });
    const marcoRossi = await session(rossi.id);
    const marcoVerdi = await session(verdi.id);
    const c6 = await asked("twoMarcos", ITALIAN);
    await as(marcoRossi)("POST", `/conversations/${c6}/assign`, {}, 200);
    await as(marcoRossi)("POST", `/conversations/${c6}/release`, { resolve: false, ifAssignment: (await as(marcoRossi)("GET", `/conversations/${c6}`)).assignment }, 200);
    await as(marcoVerdi)("POST", `/conversations/${c6}/assign`, {}, 200);
    expect((await greeting(c6)).map((m: { content: string }) => m.content)).toEqual(["Ciao, sono Marco. Come posso aiutarti?", "Ciao, sono Marco. Come posso aiutarti?"]);
    // Who wrote is kept beside the messages (message_authors: messages keeps its row type), and goes with the conversation.
    expect((await sql<{ author_id: string }[]>`SELECT author_id FROM message_authors WHERE conversation_id = ${c6} ORDER BY author_id`).map((r) => r.author_id)).toEqual([rossi.id, verdi.id].sort());
    await sql`DELETE FROM conversations WHERE id = ${c6}`;
    expect(await sql`SELECT 1 FROM message_authors WHERE conversation_id = ${c6}`).toHaveLength(0);
    // A reply from before 1.0.51 carries only the name: under that name, no hello either.
    const c7 = await asked("olderReply", ITALIAN);
    await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: c7, role: "assistant", content: "Buongiorno, la aiuto io.", status: "complete", author_name: "Carla" })}`;
    await as(laptop)("POST", `/conversations/${c7}/assign`, {}, 200);
    expect((await greeting(c7)).map((m: { content: string }) => m.content)).toEqual(["Buongiorno, la aiuto io."]);
    expect((await admin("PUT", "/me/public-name", { publicName: "Desk" }, 400)).error.details.reason).toBe("not_a_user");

    // No name to give (only an e-mail address as the account's name): no greeting, rather than one under the team's name.
    const mailOnly = await session((await createUser(sql, tenantId, { email: "x@comune.example", name: "x@comune.example", role: "agent" })).id);
    expect(await as(mailOnly)("GET", "/me")).toMatchObject({ visitorName: null });
    const c3 = await asked("nameNone", ITALIAN);
    await as(mailOnly)("POST", `/conversations/${c3}/assign`, {}, 200);
    expect(await greeting(c3)).toEqual([]);

    // One form of address for all the team says, in every conversation: the assistants' while they agree (tu, Italian's
    // usual form, so far), Lei as soon as they do not, in the greeting, the examples and the texts shown in the console.
    await sql`DELETE FROM saved_replies WHERE tenant_id = ${tenantId}`; // the quick-reply test above left the most there can be
    const tu = await as(laptop)("POST", "/saved-replies/examples", { language: "it", personal: true });
    expect(tu.map((r: { title: string }) => r.title)).toContain("Sei ancora in linea?");
    await admin("PATCH", `/assistants/${assistantA}`, { style: { tone: "neutral", address: "formal" } });
    const c4 = await asked("formal", ITALIAN);
    await as(laptop)("POST", `/conversations/${c4}/assign`, {}, 200);
    expect((await greeting(c4))[0].content).toBe("Buongiorno, sono Carla. Come posso aiutarla?");
    // Tributi's assistant still says tu: its visitor is greeted in Lei as well, as the examples are.
    const c8 = await asked("mixedTu", ITALIAN, siteB, assistantB);
    await as(laptop)("POST", `/conversations/${c8}/assign`, {}, 200);
    expect((await greeting(c8))[0].content).toBe("Buongiorno, sono Carla. Come posso aiutarla?");
    expect((await admin("GET", "/saved-replies/greeting")).defaults).toMatchObject({ it: "Buongiorno, sono {operator}. Come posso aiutarla?", zh: "您好，我是{operator}，请问有什么可以帮您？" });
    const mixed = await as(laptop)("POST", "/saved-replies/examples", { language: "it", personal: true });
    expect(mixed.map((r: { body: string }) => r.body)).toContain("È ancora in linea? Se ha bisogno, sono qui.");
    await admin("PATCH", `/assistants/${assistantB}`, { style: { tone: "neutral", address: "formal" } });
    expect((await admin("GET", "/saved-replies/greeting")).defaults).toMatchObject({ it: "Buongiorno, sono {operator}. Come posso aiutarla?", zh: "您好，我是{operator}，请问有什么可以帮您？" });
    const lei = await as(phone)("POST", "/saved-replies/examples", { language: "it", personal: true });
    expect(lei.map((r: { body: string }) => r.body)).toContain("È ancora in linea? Se ha bisogno, sono qui.");
    expect(lei.map((r: { body: string }) => r.body).join(" ")).not.toMatch(/\b(ti|tuo|tua|puoi|hai|scrivi)\b/);
    // Every language the server greets in is there to change, the newer ones too.
    expect(Object.keys((await admin("GET", "/saved-replies/greeting")).defaults)).toEqual(expect.arrayContaining(["ar", "ro", "sl", "sq", "uk"]));
    for (const a of [assistantA, assistantB]) await admin("PATCH", `/assistants/${a}`, { style: { tone: "neutral", address: "default" } });
    expect((await admin("GET", "/saved-replies/greeting")).defaults.it).toBe("Ciao, sono {operator}. Come posso aiutarti?");
  });

  it("has the greeting in each language and form of address, with the person's name and nothing internal", () => {
    for (const l of LANGUAGES)
      for (const address of ["formal", "informal"] as const) {
        const text = messages(l, address).takeoverGreeting;
        expect([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]), `${l} ${address}`).toEqual(["operator"]);
        expect(fillGreeting(text, "Marco"), `${l} ${address}`).toContain("Marco");
      }
    expect([messages("it", "informal").takeoverGreeting, messages("it", "formal").takeoverGreeting, messages("it").takeoverGreeting]).toEqual([
      "Ciao, sono {operator}. Come posso aiutarti?",
      "Buongiorno, sono {operator}. Come posso aiutarla?",
      "Ciao, sono {operator}. Come posso aiutarti?",
    ]);
    expect(messages("de", "informal").takeoverGreeting).toContain("dir");
    // The team's form: the assistants' where they agree in that language, else formal.
    expect(teamForm([], "it")).toBe("default");
    expect(teamForm(["default", "informal"], "it")).toBe("informal");
    expect(teamForm(["default", "informal"], "fr")).toBe("formal");
    expect(teamForm(["formal", "default"], "it")).toBe("formal");
    expect(teamForm(["informal"], "de")).toBe("informal");
    expect(teamForm(["formal", "informal"], "ar")).toBe("formal");
    expect(messages("de").takeoverGreeting).toContain("Ihnen");
    expect(fillGreeting("Ciao, sono {operator}. Come posso aiutarti?", "Carla B.")).toBe("Ciao, sono Carla B. Come posso aiutarti?");
    expect(firstName("Anna Maria Rossi")).toBe("Anna Maria");
    expect(firstName("Maria Grazia Rossi")).toBe("Maria Grazia");
    expect(firstName("Gian Luca Bianchi")).toBe("Gian Luca");
    expect(firstName("Pier Paolo")).toBe("Pier Paolo");
    expect(firstName("Gian Marco De Luca")).toBe("Gian Marco");
    // A second word that may be the surname stays out.
    expect(firstName("Carla Rosa")).toBe("Carla");
    expect(firstName("Gian Rossi")).toBe("Gian");
    // Surname first in capitals, as Italian records write it: the first name follows it.
    expect(firstName("ROSSI Maria")).toBe("Maria");
    expect(firstName("ROSSI Maria Grazia")).toBe("Maria Grazia");
    expect(firstName("DE LUCA Gian Marco")).toBe("Gian Marco");
    expect(firstName("D'ANGELO Carla Rosa")).toBe("Carla Rosa");
    // All in capitals, or the surname last in capitals: the first word, as before.
    expect(firstName("MARIA ROSSI")).toBe("MARIA");
    expect(firstName("Maria ROSSI")).toBe("Maria");
    expect(firstName("ROSSI")).toBe("ROSSI");
    expect(firstName("Maria De Luca")).toBe("Maria");
    expect(firstName("Anna Rossi Bianchi")).toBe("Anna");
    expect(firstName("  ")).toBeNull();
    expect(firstName("anna.rossi@comune.example")).toBeNull();
  });
});
