/**
 * Requests in charge of somebody who may no longer answer them: disabled, removed, another role or other sites,
 * a revoked key. They go back to their queue, the visitor reads it and those who may answer are told; one nobody wrote in
 * for days goes back quietly; those of people who are only away stay theirs. Needs TEST_DATABASE_URL (the schema is
 * dropped and recreated).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { alertRecipients } from "../src/inbox/alerts.js";
import { returnLeftRequests } from "../src/inbox/leavers.js";
import { newId } from "../src/lib/ids.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://www.example.org";

describe.skipIf(!DB)("requests of people who may no longer answer (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;
  const sites: Record<string, string> = {};
  const log = createLogger("silent");

  const req = (method: string, path: string, token?: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { ...(path.startsWith("/v1/admin") ? {} : { origin: ORIGIN }), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status: number) => {
    const r = await res;
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status = 200, token = adminKey) => json(req(method, `/v1/admin${path}`, token, body), status);
  const round = () => returnLeftRequests({ sql, bus: s.bus, log });

  /** Somebody of the team, signed in, with alerts on in one browser; `online` false: their console closed long ago. */
  const person = async (name: string, role = "agent", online = true) => {
    const u = await createUser(sql, tenantId, { email: `${name.toLowerCase()}-${Math.random().toString(36).slice(2, 8)}@example.org`, name, role: role as "agent" });
    const token = (await redeemLoginCode(sql, await createLoginCode(sql, u!.id), 1, { ip: null, userAgent: null }))!.token;
    if (!online) await sql`UPDATE console_sessions SET last_seen_at = now() - interval '3 hours' WHERE user_id = ${u!.id}`;
    await sql`
      INSERT INTO operator_push_devices (id, tenant_id, user_id, session_hash, endpoint_hash, subscription)
      SELECT ${newId("opd")}, ${tenantId}, user_id, token_hash, decode(md5(${newId("x")}), 'hex'), 'unread' FROM console_sessions WHERE user_id = ${u!.id}`;
    return { id: u!.id, token };
  };
  const visitor = async (site = "main") => {
    const token = (await json(req("POST", "/v1/sessions", undefined, { widgetId: sites[site]!, anonymousId: `visitor-${Math.random().toString(36).slice(2)}-abcdefghijkl` }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", token, {}), 201)).id as string;
    await json(req("POST", `/v1/conversations/${conv}/handoff`, token, {}), 200);
    return { token, conv };
  };
  /** A request `who` took over. */
  const inCharge = async (who: { token: string }, o: { site?: string; team?: string } = {}) => {
    const v = await visitor(o.site);
    if (o.team) await sql`UPDATE conversations SET team_id = ${o.team} WHERE id = ${v.conv}`;
    await admin("POST", `/conversations/${v.conv}/assign`, {}, 200, who.token);
    return v;
  };
  const row = async (conv: string) =>
    (await sql<{ id: string; tenant_id: string; widget_id: string; mode: string; assignee_id: string | null; team_id: string | null; handoff_at: Date; handoff_asked_at: Date | null }[]>`
      SELECT id, tenant_id, widget_id, mode, assignee_id, team_id, handoff_at, handoff_asked_at FROM conversations WHERE id = ${conv}`)[0]!;
  const waiting = async () => ((await admin("GET", "/conversations?handoff=waiting&limit=100")).items as { id: string }[]).map((i) => i.id);
  const alerts = async (conv: string) => Number((await sql<{ n: string }[]>`SELECT count(*) AS n FROM jobs WHERE type = 'operator_alert' AND payload->>'kind' = 'request' AND payload->>'conversationId' = ${conv}`)[0]!.n);
  const updates = async (conv: string) =>
    (await sql<{ data: { conversation: Record<string, unknown> } }[]>`SELECT data FROM conversation_events WHERE conversation_id = ${conv} AND type = 'conversation.updated' ORDER BY id`).map((e) => e.data.conversation);

  beforeAll(async () => {
    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    // An organization of long ago, not one updated to 1.0.42 this second.
    await sql`UPDATE schema_migrations SET applied_at = applied_at - interval '1 year'`;
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", DEFAULT_LANGUAGE: "it", HANDOFFS_PER_HOUR_IP: "10000" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log, models });
    await s.bus.listen();
    app = createApp(s);
    tenantId = await createTenant(sql, "Ente di prova");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "bridge", k.hash, k.prefix);
    adminKey = k.key;
    const a = await admin("POST", "/assistants", { name: "Assistente", mainLanguage: "it", modelAlias: "standard", handoff: { enabled: true, message: "Un operatore ti risponderà.", url: null, label: null, confirm: false } }, 201);
    for (const site of ["main", "second"]) {
      const w = await admin("POST", "/widgets", { assistantId: a.id, name: `Sito ${site}`, allowedOrigins: [ORIGIN], defaultLocale: "it" }, 201);
      sites[site] = w.widget.id;
    }
  });

  beforeEach(async () => {
    await sql`UPDATE conversations SET mode = 'assistant', assignee_id = NULL, handoff_resolved_at = now() WHERE handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
    await sql`DELETE FROM console_users WHERE tenant_id = ${tenantId}`;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("a person disabled, removed or made a viewer: their request waits in the queue again, the visitor reads it, a colleague is told", async () => {
    const colleague = await person("Carla");
    const cases: [string, (id: string) => Promise<unknown>][] = [
      ["disabled", (id) => admin("PATCH", `/users/${id}`, { disabled: true })],
      ["removed", (id) => admin("DELETE", `/users/${id}`, undefined, 204)],
      ["viewer", (id) => admin("PATCH", `/users/${id}`, { role: "viewer" })],
    ];
    for (const [what, leave] of cases) {
      const who = await person("Lea");
      const v = await inCharge(who);
      expect(await round(), what).toBe(0);
      const before = await alerts(v.conv);
      await leave(who.id);
      expect(await round(), what).toBe(1);
      expect(await row(v.conv), what).toMatchObject({ mode: "assistant", assignee_id: null });
      expect(await waiting(), what).toEqual([v.conv]);
      // Those told of the request, and of what the visitor writes next, are those who may answer it now.
      expect(await alertRecipients(sql, await row(v.conv)), what).toEqual([colleague.id]);
      expect(await alerts(v.conv), what).toBe(before + 1);
      const seen = await json(req("GET", `/v1/conversations/${v.conv}`, v.token), 200);
      expect(seen, what).toMatchObject({ mode: "assistant", agentName: null, handoffEnded: null, handoffTransfer: { team: null } });
      expect((await updates(v.conv)).at(-1), what).toMatchObject({ mode: "assistant", handoffTransfer: { team: null } });
      // Once: the next round finds nothing.
      expect(await round(), what).toBe(0);
      expect((await sql`SELECT changes FROM audit_log WHERE target_id = ${v.conv} AND actor_type = 'system' AND action = 'conversations.release'`).map((r) => r.changes)).toMatchObject([{ resolve: false, reason: "whoever had it may no longer answer" }]);
      await admin("POST", `/conversations/${v.conv}/release`, { resolve: true });
    }
  });

  it("a request of a group goes back to that group, and a colleague takes it as any other", async () => {
    const [who, member, other] = [await person("Lea"), await person("Mara"), await person("Olga")];
    const team = await admin("POST", "/teams", { name: "Tributi", description: "", hours: null, contacts: null, memberIds: [who.id, member.id] }, 201);
    try {
      const v = await inCharge(who, { team: team.id });
      await admin("PATCH", `/users/${who.id}`, { disabled: true });
      expect(await round()).toBe(1);
      expect(await row(v.conv)).toMatchObject({ team_id: team.id });
      expect(await alertRecipients(sql, await row(v.conv))).toEqual([member.id]);
      expect((await updates(v.conv)).at(-1)).toMatchObject({ handoffTransfer: { team: "Tributi" } });
      // The administrators are told too if nobody of the group takes it: counted from its return.
      const [job] = await sql<{ payload: { since: string } }[]>`SELECT payload FROM jobs WHERE type = 'operator_escalation' AND payload->>'conversationId' = ${v.conv} ORDER BY created_at DESC LIMIT 1`;
      expect(Date.parse(job!.payload.since)).toBeGreaterThan((await row(v.conv)).handoff_at.getTime());
      await admin("POST", `/conversations/${v.conv}/assign`, {}, 200, other.token);
      expect(await round()).toBe(0);
      expect(await row(v.conv)).toMatchObject({ mode: "human", assignee_id: other.id });
    } finally {
      await admin("DELETE", `/teams/${team.id}`, undefined, 204);
    }
  });

  it("other sites: only the requests of the sites the person no longer works on go back", async () => {
    const who = await person("Lea");
    const [first, second] = [await inCharge(who, { site: "main" }), await inCharge(who, { site: "second" })];
    await admin("PATCH", `/users/${who.id}`, { widgetScope: [sites.main] });
    expect(await round()).toBe(1);
    expect(await row(first.conv)).toMatchObject({ mode: "human", assignee_id: who.id });
    expect(await row(second.conv)).toMatchObject({ mode: "assistant", assignee_id: null });
  });

  it("nobody's work moves while they may still answer: away, console closed, a key in use", async () => {
    const [away, closed] = [await person("Lea"), await person("Mara", "agent", false)];
    const mine = [await inCharge(away), await inCharge(closed), await inCharge({ token: adminKey })];
    await sql`UPDATE console_users SET away_since = now() - interval '2 hours' WHERE id = ${away.id}`;
    await sql`UPDATE console_sessions SET last_seen_at = now() - interval '3 hours' WHERE user_id = ${closed.id}`;
    expect(await round()).toBe(0);
    expect((await Promise.all(mine.map((v) => row(v.conv)))).map((r) => r.mode)).toEqual(["human", "human", "human"]);
  });

  it("a revoked key's requests go back; one from before keys left their id stays while a key may be answering it", async () => {
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "second bridge", k.hash, k.prefix);
    const v = await inCharge({ token: k.key });
    await sql`UPDATE admin_keys SET revoked_at = now() WHERE name = 'second bridge'`;
    expect(await round()).toBe(1);
    expect(await row(v.conv)).toMatchObject({ mode: "assistant" });

    // Taken over before 1.0.42: neither a person's id nor a key's. The organization's key may be the one that has it.
    const old = await inCharge({ token: adminKey });
    await sql`UPDATE conversations SET assignee_key_id = NULL, assignee_key_at = NULL, assigned_at = (SELECT applied_at FROM schema_migrations WHERE version = '029_handoff_identity.sql') - interval '1 hour' WHERE id = ${old.conv}`;
    expect(await round()).toBe(0);
    const kept = await sql<{ id: string }[]>`UPDATE admin_keys SET revoked_at = now() WHERE tenant_id = ${tenantId} AND revoked_at IS NULL RETURNING id`;
    try {
      expect(await round()).toBe(1);
    } finally {
      await sql`UPDATE admin_keys SET revoked_at = NULL WHERE id = ANY(${kept.map((r) => r.id)})`;
    }
  });

  it("one where nobody wrote for three days goes back quietly: in the list since it was asked, no line to the visitor, no alert", async () => {
    await person("Carla");
    const who = await person("Lea");
    const v = await inCharge(who);
    await sql`UPDATE messages SET created_at = now() - interval '80 hours' WHERE conversation_id = ${v.conv}`;
    await sql`UPDATE conversations SET handoff_at = now() - interval '90 hours', handoff_asked_at = now() - interval '90 hours', assigned_at = now() - interval '85 hours' WHERE id = ${v.conv}`;
    const [before, told] = [await row(v.conv), await alerts(v.conv)];
    await admin("DELETE", `/users/${who.id}`, undefined, 204);
    expect(await round()).toBe(1);
    expect(await waiting()).toEqual([v.conv]);
    expect(await row(v.conv)).toMatchObject({ mode: "assistant", handoff_at: before.handoff_at, handoff_asked_at: before.handoff_asked_at });
    expect(await alerts(v.conv)).toBe(told);
    expect((await updates(v.conv)).at(-1)).toMatchObject({ mode: "assistant" });
    expect((await updates(v.conv)).at(-1)).not.toHaveProperty("handoffTransfer");
  });

  /** The bus of a round, with `act` done just before the return of `conv` is told. */
  const justBefore = (conv: string, act: () => Promise<unknown>) => {
    let done = 0;
    const appendConversation = async (...args: Parameters<typeof s.bus.appendConversation>) => {
      if (args[0] === conv && !done++) await act();
      return s.bus.appendConversation(...args);
    };
    return { appendConversation: appendConversation as typeof s.bus.appendConversation, times: () => done };
  };

  it("one a colleague takes as its return is about to be told is not told as waiting, also where nobody wrote for days", async () => {
    const colleague = await person("Carla");
    for (const quiet of [false, true]) {
      const who = await person("Lea");
      const v = await inCharge(who);
      if (quiet) {
        await sql`UPDATE messages SET created_at = now() - interval '80 hours' WHERE conversation_id = ${v.conv}`;
        await sql`UPDATE conversations SET handoff_at = now() - interval '90 hours', handoff_asked_at = now() - interval '90 hours', assigned_at = now() - interval '85 hours' WHERE id = ${v.conv}`;
      }
      await sql`UPDATE console_users SET disabled = true WHERE id = ${who.id}`;
      const before = (await updates(v.conv)).length;
      const bus = justBefore(v.conv, () => admin("POST", `/conversations/${v.conv}/assign`, {}, 200, colleague.token));
      expect(await returnLeftRequests({ sql, bus, log }), String(quiet)).toBe(1);
      expect(bus.times(), String(quiet)).toBe(1);
      expect(await row(v.conv), String(quiet)).toMatchObject({ mode: "human", assignee_id: colleague.id });
      expect((await updates(v.conv)).slice(before).map((c) => c.mode), String(quiet)).toEqual(["human"]);
    }
  });

  it("nor once it was moved, also by a server of the version before, which counts no change of a request that waits", async () => {
    const who = await person("Lea");
    const v = await inCharge(who);
    const team = await admin("POST", "/teams", { name: "Tributi", description: "", hours: null, contacts: null, memberIds: [] }, 201);
    try {
      await sql`UPDATE console_users SET disabled = true WHERE id = ${who.id}`;
      const before = (await updates(v.conv)).length;
      const bus = justBefore(v.conv, () => sql`UPDATE conversations SET team_id = ${team.id}, handoff_transferred_at = now(), handoff_notified_at = now(), updated_at = now() WHERE id = ${v.conv}`);
      expect(await returnLeftRequests({ sql, bus, log })).toBe(1);
      expect(bus.times()).toBe(1);
      expect((await updates(v.conv)).slice(before)).toEqual([]);
    } finally {
      await admin("DELETE", `/teams/${team.id}`, undefined, 204);
    }
  });

  it("a colleague taking it over at that moment keeps it; two servers return it once; a suspended organization's waits", async () => {
    const [who, colleague] = [await person("Lea"), await person("Carla")];
    const v = await inCharge(who);
    await sql`UPDATE console_users SET disabled = true WHERE id = ${who.id}`;
    // The colleague's take-over holds the row, not yet committed, when the round looks.
    let commit!: () => void;
    const held = new Promise<void>((ok) => (commit = ok));
    let holding!: () => void;
    const started = new Promise<void>((ok) => (holding = ok));
    const takeOver = sql.begin(async (tx) => {
      await tx`UPDATE conversations SET assignee_id = ${colleague.id}, assignee_name = 'Carla', assigned_at = now() WHERE id = ${v.conv}`;
      holding();
      await held;
    });
    await started;
    expect(await round()).toBe(0);
    commit();
    await takeOver;
    expect(await round()).toBe(0);
    expect(await row(v.conv)).toMatchObject({ mode: "human", assignee_id: colleague.id });

    await sql`UPDATE console_users SET disabled = true WHERE id = ${colleague.id}`;
    await sql`UPDATE tenants SET status = 'suspended' WHERE id = ${tenantId}`;
    try {
      expect(await round()).toBe(0);
    } finally {
      await sql`UPDATE tenants SET status = 'active' WHERE id = ${tenantId}`;
    }
    const events = (await updates(v.conv)).length;
    expect((await Promise.all([round(), round(), round()])).reduce((a, b) => a + b, 0)).toBe(1);
    expect((await updates(v.conv)).length).toBe(events + 1);
  });
});
