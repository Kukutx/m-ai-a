/**
 * An anonymous visitor id closed to one conversation (1.0.55, migration 093): the server keeps the promise the
 * widget's "keep this conversation?" makes, whatever the browser does. Over the real routes: closed only while the id
 * owns that conversation alone, under the lock creation takes; then it starts no other and reads no other, gets no
 * session past its days or once deleted from the device, and is never opened again. Also: every answer on a visitor's
 * session is kept by no cache. Needs TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { MIGRATIONS_DIR, migrate } from "../src/db/migrate.js";
import { closeIdentity, createTenant, getAssistant, insertAdminKey, moveIdentity, revokeIdentity } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import { routeRegistry } from "../src/http/define.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { requestHandoff } from "../src/runs/handoff.js";
import { createServices } from "../src/services.js";
import { SSE_IDENTITY_CHECK_MS } from "../src/http/routes/chat.js";
import { purgeExpired } from "../src/lib/retention.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://www.example.org";
const SRC = fileURLToPath(new URL("../src", import.meta.url));

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") ? [p] : [];
  });

describe("one place creates a conversation", () => {
  it("the INSERT the closure check guards is the only one in the server", () => {
    const found = files(SRC).flatMap((f) => (readFileSync(f, "utf8").match(/INSERT\s+INTO\s+conversations\b/gi) ?? []).map(() => f));
    expect(found.map((f) => f.slice(SRC.length + 1).replace(/\\/g, "/"))).toEqual(["db/store.ts"]);
    // And in createConversation, after the closure check.
    const store = readFileSync(join(SRC, "db/store.ts"), "utf8");
    const fn = store.slice(store.indexOf("export async function createConversation("));
    expect(fn.indexOf("closedTo(tx, owner)")).toBeGreaterThan(0);
    expect(fn.indexOf("closedTo(tx, owner)")).toBeLessThan(fn.search(/INSERT\s+INTO\s+conversations\b/i));
  });
});

describe.skipIf(!DB)("an anonymous visitor id closed to one conversation (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let widgetId: string;
  let identitySecret: string;

  const req = (method: string, path: string, opts: { token?: string; body?: unknown } = {}) =>
    app.request(path, {
      method,
      headers: {
        origin: ORIGIN,
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }), status);
  let n = 0;
  /** A new anonymous visitor id (as the widget makes one), with a session. */
  const visitor = async () => {
    const anonymousId = `closedidtest${String(++n).padStart(12, "0")}`;
    const sess = await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId } }), 201);
    return { anonymousId, token: sess.token as string, closedTo: sess.closedTo as string | null | undefined };
  };
  const session = (anonymousId: string) => req("POST", "/v1/sessions", { body: { widgetId, anonymousId } });
  const create = (token: string) => req("POST", "/v1/conversations", { token, body: {} });
  const close = (token: string, id: string) => req("POST", `/v1/conversations/${id}/close-identity`, { token });
  const reason = async (res: Response | Promise<Response>, status: number) => (await json(res, status))?.error?.details?.reason;
  const closures = async () => (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM closed_identities`)[0]!.n;

  beforeAll(async () => {
    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: process.env.TEST_LOG ?? "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", HANDOFFS_PER_HOUR_IP: "1000" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    s = createServices(cfg, { sql, log: createLogger((process.env.TEST_LOG ?? "silent") as "silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Closed");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    const a = await admin("POST", "/assistants", { name: "Assistant", handoff: { enabled: true, message: "A person will write to you here.", url: null, label: null } }, 201);
    const w = await admin("POST", "/widgets", { assistantId: a.id, name: "Site", allowedOrigins: [ORIGIN] }, 201);
    widgetId = w.widget.id;
    identitySecret = w.identitySecret;
    const BASE = { feedback: true, sources: true, history: true, voice: false, attachments: false, attachmentsToPerson: false, helpCenter: false, contactForm: true };
    await admin("PATCH", `/widgets/${widgetId}`, { features: { ...BASE, storage: "session", keep: true, keepDays: 10 } }, 200);
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("closed to the one conversation it owns: until the widget's days; asked again, the same end", async () => {
    const v = await visitor();
    expect(v.closedTo).toBeNull();
    const a = await json(create(v.token), 201);
    const before = Date.now();
    const closed = await json(close(v.token, a.id), 200);
    expect(closed.conversationId).toBe(a.id);
    const until = Date.parse(closed.until);
    expect(until).toBeGreaterThan(before + 10 * 86_400_000 - 60_000);
    expect(until).toBeLessThan(Date.now() + 10 * 86_400_000 + 60_000);
    expect((await json(close(v.token, a.id), 200)).until).toBe(closed.until);
    // A new session for the id says so.
    expect((await json(session(v.anonymousId), 201)).closedTo).toBe(a.id);
  });

  it("then the id starts no other conversation, and reaches only its own through any visitor route", async () => {
    const v = await visitor();
    const a = await json(create(v.token), 201);
    await json(close(v.token, a.id), 200);
    expect(await reason(create(v.token), 409)).toBe("identity_closed");
    // A fresh session for the same id (what a direct API caller holding the id would do) is held the same way.
    const again = (await json(session(v.anonymousId), 201)).token as string;
    expect(await reason(create(again), 409)).toBe("identity_closed");
    expect((await json(req("GET", "/v1/conversations", { token: again }), 200)).items.map((c: { id: string }) => c.id)).toEqual([a.id]);
    await json(req("GET", `/v1/conversations/${a.id}`, { token: again }), 200);

    // A row that reached the id any other way (none does: the test above holds the one INSERT) is still not its own.
    const [other] = await sql<{ id: string }[]>`
      INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind)
      SELECT 'conv_closedaway' || ${String(n)}, tenant_id, assistant_id, widget_id, subject_id, subject_kind FROM conversations WHERE id = ${a.id}
      RETURNING id`;
    const [run] = await sql<{ id: string }[]>`
      INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version)
      SELECT 'run_closedaway' || ${String(n)}, tenant_id, ${other!.id}, widget_id, 'msg_none', 'completed', 'standard', 1 FROM conversations WHERE id = ${a.id}
      RETURNING id`;
    expect((await json(req("GET", "/v1/conversations", { token: again }), 200)).items.map((c: { id: string }) => c.id)).toEqual([a.id]);
    for (const path of [`/v1/conversations/${other!.id}`, `/v1/conversations/${other!.id}/messages`]) await json(req("GET", path, { token: again }), 404);
    await json(req("DELETE", `/v1/conversations/${other!.id}`, { token: again }), 404);
    await json(req("GET", `/v1/runs/${run!.id}`, { token: again }), 404);
    // Nor can the id be closed to that one instead.
    const [w] = await sql<{ tenant_id: string }[]>`SELECT tenant_id FROM widgets WHERE id = ${widgetId}`;
    const owner = { tenantId: w!.tenant_id, widgetId, subjectId: `anon:${v.anonymousId}` };
    expect(await closeIdentity(sql, owner, other!.id, 7)).toBeNull();
    expect(await closeIdentity(sql, owner, a.id, 7)).not.toBeNull();
  });

  it("an id that owns another conversation too is not closed: 409, nothing recorded, it goes on as before", async () => {
    // The question was off when B started under the same id (a setting changed between two conversations).
    const v = await visitor();
    const a = await json(create(v.token), 201);
    const b = await json(create(v.token), 201);
    const was = await closures();
    expect(await reason(close(v.token, a.id), 409)).toBe("other_conversations");
    expect(await reason(close(v.token, b.id), 409)).toBe("other_conversations");
    expect(await closures()).toBe(was);
    expect((await json(session(v.anonymousId), 201)).closedTo).toBeNull();
    await json(create(v.token), 201);
  });

  it("counts a conversation deleted from the visitor's history too only while it exists; once deleted, the id may close", async () => {
    const v = await visitor();
    const a = await json(create(v.token), 201);
    const b = await json(create(v.token), 201);
    expect(await reason(close(v.token, a.id), 409)).toBe("other_conversations");
    await json(req("DELETE", `/v1/conversations/${b.id}`, { token: v.token }), 204);
    await json(close(v.token, a.id), 200);
  });

  it("closing and creating at once: never both, never neither", async () => {
    for (let i = 0; i < 12; i++) {
      const v = await visitor();
      const a = await json(create(v.token), 201);
      const [closed, created] = await Promise.all([close(v.token, a.id), create(v.token)]);
      expect([closed.status === 200, created.status === 201].filter(Boolean), `round ${i}`).toHaveLength(1);
      const listed = (await json(req("GET", "/v1/conversations", { token: v.token }), 200)).items.map((c: { id: string }) => c.id);
      if (closed.status === 200) {
        expect(created.status).toBe(409);
        expect(listed).toEqual([a.id]);
      } else {
        expect(created.status).toBe(201);
        expect(await reason(closed, 409)).toBe("other_conversations");
        expect(listed).toHaveLength(2);
      }
    }
  });

  it("a signed-in user's id is not closed (403): their conversations follow their account", async () => {
    const now = Math.floor(Date.now() / 1000);
    const userToken = await new SignJWT({ sub: "resident-1", exp: now + 600 }).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode(identitySecret));
    const sess = await json(req("POST", "/v1/sessions", { body: { widgetId, userToken } }), 201);
    expect(sess).not.toHaveProperty("closedTo");
    const a = await json(create(sess.token), 201);
    await json(close(sess.token, a.id), 403);
    await json(create(sess.token), 201);
  });

  it("deleted from the device, or past its days: the id gets no session any more, and is never opened again", async () => {
    const v = await visitor();
    const a = await json(create(v.token), 201);
    await json(close(v.token, a.id), 200);
    await json(req("POST", `/v1/conversations/${a.id}/revoke-identity`, { token: v.token }), 204);
    expect(await reason(session(v.anonymousId), 409)).toBe("identity_ended");
    // Its session still running is refused (each route: the test below), and the closure is not set again.
    expect(await reason(create(v.token), 401)).toBe("identity_ended");
    expect(await reason(close(v.token, a.id), 401)).toBe("identity_ended");
    const [t] = await sql<{ tenant_id: string }[]>`SELECT tenant_id FROM widgets WHERE id = ${widgetId}`;
    expect(await closeIdentity(sql, { tenantId: t!.tenant_id, widgetId, subjectId: `anon:${v.anonymousId}` }, a.id, 7)).toBeNull();

    const w = await visitor();
    const b = await json(create(w.token), 201);
    await json(close(w.token, b.id), 200);
    await sql`UPDATE closed_identities SET until = now() - interval '1 second' WHERE conversation_id = ${b.id}`;
    expect(await reason(session(w.anonymousId), 409)).toBe("identity_ended");
    expect(await reason(create(w.token), 401)).toBe("identity_ended");
    // Past its days, asking again for the same conversation gives no end either.
    expect(await closeIdentity(sql, { tenantId: t!.tenant_id, widgetId, subjectId: `anon:${w.anonymousId}` }, b.id, 7)).toBeNull();
  });

  it("the closure outlives the conversation: deleted, the id still starts nothing", async () => {
    const v = await visitor();
    const a = await json(create(v.token), 201);
    await json(close(v.token, a.id), 200);
    await json(req("DELETE", `/v1/conversations/${a.id}`, { token: v.token }), 204);
    expect(await reason(create(v.token), 409)).toBe("identity_closed");
    expect((await json(req("GET", "/v1/conversations", { token: v.token }), 200)).items).toEqual([]);
  });

  it("migration 093 runs again safely", async () => {
    const file = readFileSync(join(MIGRATIONS_DIR, "093_closed_identities.sql"), "utf8");
    const was = await closures();
    await sql.begin((tx) => tx.unsafe(file));
    expect(await closures()).toBe(was);
  });

  it("every answer on a visitor's session (each GET route, errors too) is kept by no cache", async () => {
    const v = await visitor();
    const a = await json(create(v.token), 201);
    const ids: Record<string, string> = { id: a.id, attachmentId: "att_none" };
    const gets = routeRegistry().filter((r) => r.auth === "session" && r.method === "get");
    expect(gets.map((r) => r.path)).toEqual(expect.arrayContaining(["/v1/conversations", "/v1/conversations/{id}", "/v1/conversations/{id}/messages", "/v1/runs/{id}"]));
    for (const r of gets) {
      const path = r.path.replace(/\{(\w+)\}/g, (_, k: string) => ids[k] ?? "none");
      const ac = new AbortController();
      const res = await app.request(path, { headers: { origin: ORIGIN, authorization: `Bearer ${v.token}` }, signal: ac.signal });
      expect(res.headers.get("cache-control") ?? "", `${path} (${res.status})`).toMatch(/\bno-store\b/);
      ac.abort();
      await res.body?.cancel().catch(() => undefined);
    }
  });
  /** Every route behind a visitor's session, with a placeholder for each id in its path. */
  const sessionRoutes = (ids: Record<string, string>) =>
    routeRegistry()
      .filter((r) => r.auth === "session")
      .map((r) => ({ method: r.method.toUpperCase(), path: r.path.replace(/\{(\w+)\}/g, (_, k: string) => ids[k] ?? "none") }));
  /** Each route refuses the token as ended (401 identity_ended, kept by no cache): reads, writes and streams alike. */
  const refusedEverywhere = async (token: string, ids: Record<string, string>) => {
    const routes = sessionRoutes(ids);
    expect(routes.map((r) => `${r.method} ${r.path}`)).toEqual(
      expect.arrayContaining([
        "GET /v1/conversations",
        `GET /v1/conversations/${ids.id}/messages`,
        `POST /v1/conversations/${ids.id}/messages`,
        `GET /v1/conversations/${ids.id}/attachments/${ids.attachmentId}`,
        `POST /v1/conversations/${ids.id}/handoff`,
        `GET /v1/conversations/${ids.id}/events`,
        `GET /v1/runs/${ids.id}/events`,
        `POST /v1/messages/${ids.id}/feedback`,
        `POST /v1/conversations/${ids.id}/revoke-identity`,
      ]),
    );
    for (const r of routes) {
      const body = r.method === "GET" || r.method === "DELETE" ? undefined : {};
      const res = await req(r.method, r.path, { token, body });
      expect(res.headers.get("cache-control") ?? "", `${r.method} ${r.path}`).toMatch(/\bno-store\b/);
      expect(await reason(res, 401), `${r.method} ${r.path}`).toBe("identity_ended");
    }
  };
  const ownerOf = async (anonymousId: string) => {
    const [t] = await sql<{ tenant_id: string }[]>`SELECT tenant_id FROM widgets WHERE id = ${widgetId}`;
    return { tenantId: t!.tenant_id, widgetId, subjectId: `anon:${anonymousId}` };
  };
  const rowsOf = async (anonymousId: string) =>
    sql<{ conversation_id: string; ended: boolean }[]>`
      SELECT conversation_id, (revoked_at IS NOT NULL OR until <= now()) AS ended FROM closed_identities WHERE subject_id = ${`anon:${anonymousId}`}`;
  const revoke = (token: string, id: string) => req("POST", `/v1/conversations/${id}/revoke-identity`, { token });

  it("a session issued before the id ended is refused on every route: ended by the visitor, or past its days", async () => {
    const v = await visitor();
    const a = await json(create(v.token), 201);
    await json(close(v.token, a.id), 200);
    // A second session of the id, taken before it ends (a copy of the tab, or of the id).
    const copy = (await json(session(v.anonymousId), 201)).token as string;
    await json(req("GET", `/v1/conversations/${a.id}/messages`, { token: copy }), 200);
    await json(revoke(v.token, a.id), 204);
    await refusedEverywhere(copy, { id: a.id, attachmentId: "att_none" });
    await refusedEverywhere(v.token, { id: a.id, attachmentId: "att_none" });

    const w = await visitor();
    const b = await json(create(w.token), 201);
    await json(close(w.token, b.id), 200);
    await json(req("GET", `/v1/conversations/${b.id}`, { token: w.token }), 200);
    await sql`UPDATE closed_identities SET until = now() - interval '1 second' WHERE conversation_id = ${b.id}`;
    await refusedEverywhere(w.token, { id: b.id, attachmentId: "att_none" });
  });

  it("a new session of a closed id ends with its days at the latest", async () => {
    const v = await visitor();
    const a = await json(create(v.token), 201);
    await json(close(v.token, a.id), 200);
    const [row] = await sql<{ until: Date }[]>`
      UPDATE closed_identities SET until = now() + interval '90 seconds' WHERE conversation_id = ${a.id} RETURNING until`;
    const sess = await json(session(v.anonymousId), 201);
    expect(Date.parse(sess.expiresAt)).toBeLessThanOrEqual(row!.until.getTime());
    expect(Date.parse(sess.expiresAt)).toBeGreaterThan(Date.now() + 60_000);
    // An id not closed keeps the usual length.
    const w = await visitor();
    expect(Date.parse((await json(session(w.anonymousId), 201)).expiresAt)).toBeGreaterThan(Date.now() + 3_600_000);
  });

  it("No: an id never closed ends too, at once and for good, under the lock creation and closing take", async () => {
    const v = await visitor();
    const a = await json(create(v.token), 201);
    const copy = (await json(session(v.anonymousId), 201)).token as string;
    expect(await rowsOf(v.anonymousId)).toEqual([]);
    await json(revoke(v.token, a.id), 204);
    expect(await rowsOf(v.anonymousId)).toEqual([{ conversation_id: a.id, ended: true }]);
    expect(await reason(session(v.anonymousId), 409)).toBe("identity_ended");
    expect(await reason(create(copy), 401)).toBe("identity_ended");
    expect(await reason(req("GET", `/v1/conversations/${a.id}`, { token: copy }), 401)).toBe("identity_ended");
    // The conversation stays on the server, under the site's rules.
    expect((await sql`SELECT 1 FROM conversations WHERE id = ${a.id}`).length).toBe(1);
    // Nothing reopens it: not closing, not a store call, not another end.
    expect(await closeIdentity(sql, await ownerOf(v.anonymousId), a.id, 7)).toBeNull();
    await json(revoke(v.token, a.id), 401);

    // Not this id's conversation: nothing ends.
    const w = await visitor();
    await json(revoke(w.token, a.id), 404);
    expect(await rowsOf(w.anonymousId)).toEqual([]);

    // At the same time as a new conversation or the closure: the id always ends, whichever goes first.
    for (let i = 0; i < 8; i++) {
      const x = await visitor();
      const c = await json(create(x.token), 201);
      const [ended, created, closed] = await Promise.all([revoke(x.token, c.id), create(x.token), close(x.token, c.id)]);
      expect(ended.status, `round ${i}`).toBe(204);
      expect([201, 401, 409], `round ${i}`).toContain(created.status);
      expect([200, 401, 409], `round ${i}`).toContain(closed.status);
      expect(await reason(session(x.anonymousId), 409), `round ${i}`).toBe("identity_ended");
      expect((await rowsOf(x.anonymousId)).map((r) => r.ended), `round ${i}`).toEqual([true]);
    }
  });

  it("a signed-in user's id is not ended (403)", async () => {
    const now = Math.floor(Date.now() / 1000);
    const userToken = await new SignJWT({ sub: "resident-2", exp: now + 600 }).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode(identitySecret));
    const sess = await json(req("POST", "/v1/sessions", { body: { widgetId, userToken } }), 201);
    const a = await json(create(sess.token), 201);
    await json(revoke(sess.token, a.id), 403);
    await json(req("GET", `/v1/conversations/${a.id}`, { token: sess.token }), 200);
  });

  /** Ends an id as a page being left does (the widget's `keepalive` request): a plain-text body, no session, no preflight. */
  const end = (body: Record<string, unknown>, origin = ORIGIN) =>
    app.request("/v1/sessions/end", { method: "POST", headers: { origin, "content-type": "text/plain;charset=UTF-8" }, body: JSON.stringify(body) });

  it("as the page is left: the id ends without a session, from a plain-text body; a copy of its session reads nothing", async () => {
    const v = await visitor();
    const a = await json(create(v.token), 201);
    const copy = (await json(session(v.anonymousId), 201)).token as string;
    // Another id's conversation, another site, no such widget, not an id: nothing ends.
    const w = await visitor();
    const b = await json(create(w.token), 201);
    await json(end({ widgetId, anonymousId: v.anonymousId, conversationId: b.id }), 404);
    await json(end({ widgetId, anonymousId: v.anonymousId, conversationId: a.id }, "https://other.example.net"), 403);
    await json(end({ widgetId: "wdg_none", anonymousId: v.anonymousId, conversationId: a.id }), 404);
    await json(end({ widgetId, anonymousId: "short", conversationId: a.id }), 400);
    expect(await rowsOf(v.anonymousId)).toEqual([]);
    expect(await rowsOf(w.anonymousId)).toEqual([]);
    await json(req("GET", `/v1/conversations/${a.id}`, { token: copy }), 200);

    const res = await end({ widgetId, anonymousId: v.anonymousId, conversationId: a.id });
    expect(res.status, await res.clone().text()).toBe(204);
    expect(res.headers.get("cache-control") ?? "").toMatch(/\bno-store\b/);
    // The widget reads the answer from the site's page.
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(await rowsOf(v.anonymousId)).toEqual([{ conversation_id: a.id, ended: true }]);
    await refusedEverywhere(copy, { id: a.id, attachmentId: "att_none" });
    expect(await reason(session(v.anonymousId), 409)).toBe("identity_ended");
    // Sent again (a retry whose first answer was lost): the same end.
    await json(end({ widgetId, anonymousId: v.anonymousId, conversationId: a.id }), 204);
    expect(await rowsOf(v.anonymousId)).toEqual([{ conversation_id: a.id, ended: true }]);
    // The other visitor goes on.
    await json(req("GET", `/v1/conversations/${b.id}`, { token: w.token }), 200);
  });

  describe("the visitor stops keeping it (1.0.56): the conversation goes on under a new id, and the one it had ends", () => {
    const fresh = () => `nextidtest${String(++n).padStart(14, "0")}`;
    const ownerIs = async (id: string) => (await sql<{ subject_id: string }[]>`SELECT subject_id FROM conversations WHERE id = ${id}`)[0]?.subject_id;
    const links = async (...ids: string[]) =>
      sql<{ subject_id: string; root_subject_id: string }[]>`
        SELECT subject_id, root_subject_id FROM visitor_links WHERE subject_id IN ${sql(ids.map((i) => `anon:${i}`))} OR root_subject_id IN ${sql(ids.map((i) => `anon:${i}`))} ORDER BY created_at, subject_id`;

    it("nothing reads it with the id the device kept; the tab reads it, and may keep it again, with the new one", async () => {
      const v = await visitor();
      const a = await json(create(v.token), 201);
      const { until } = await json(close(v.token, a.id), 200);
      const copy = (await json(session(v.anonymousId), 201)).token as string;
      const next = fresh();
      await json(end({ widgetId, anonymousId: v.anonymousId, conversationId: a.id, nextAnonymousId: next }), 204);
      expect(await rowsOf(v.anonymousId)).toEqual([{ conversation_id: a.id, ended: true }]);
      expect(await ownerIs(a.id)).toBe(`anon:${next}`);
      expect(await reason(session(v.anonymousId), 409)).toBe("identity_ended");
      await refusedEverywhere(copy, { id: a.id, attachmentId: "att_none" });

      // Closed to it as the earlier id was, until the same end: what the closure held for that id holds for this one.
      const sess = await json(session(next), 201);
      expect(sess.closedTo).toBe(a.id);
      expect(await reason(create(sess.token), 409)).toBe("identity_closed");
      expect((await json(req("GET", "/v1/conversations", { token: sess.token }), 200)).items.map((c: { id: string }) => c.id)).toEqual([a.id]);
      await json(req("GET", `/v1/conversations/${a.id}/messages`, { token: sess.token }), 200);
      expect(await json(close(sess.token, a.id), 200)).toEqual({ conversationId: a.id, until });
      // Told twice (the first answer lost): the id has nothing left to end there, and nothing moves back.
      await json(end({ widgetId, anonymousId: v.anonymousId, conversationId: a.id, nextAnonymousId: fresh() }), 404);
      expect(await ownerIs(a.id)).toBe(`anon:${next}`);
    });

    it("only while the id has that conversation alone, and to an id never used: otherwise 409 and nothing changes", async () => {
      const v = await visitor();
      const a = await json(create(v.token), 201);
      const b = await json(create(v.token), 201);
      const move = (next: string) => end({ widgetId, anonymousId: v.anonymousId, conversationId: a.id, nextAnonymousId: next });
      expect(await reason(move(fresh()), 409)).toBe("other_conversations");
      await json(req("DELETE", `/v1/conversations/${b.id}`, { token: v.token }), 204);

      // Another visitor's id (with a conversation, ended, or only linked), and the same one: refused.
      const w = await visitor();
      const c = await json(create(w.token), 201);
      expect(await reason(move(w.anonymousId), 409)).toBe("other_conversations");
      await json(revoke(w.token, c.id), 204);
      await sql`DELETE FROM conversations WHERE id = ${c.id}`;
      expect(await reason(move(w.anonymousId), 409)).toBe("other_conversations");
      const linked = fresh();
      await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: linked, previousSession: (await visitor()).token } }), 201);
      expect(await reason(move(linked), 409)).toBe("other_conversations");
      expect(await reason(move(v.anonymousId), 409)).toBe("other_conversations");
      await json(move("short"), 400);
      expect(await ownerIs(a.id)).toBe(`anon:${v.anonymousId}`);
      expect(await rowsOf(v.anonymousId)).toEqual([]);

      // An id already ended moves nothing.
      await json(revoke(v.token, a.id), 204);
      expect(await reason(move(fresh()), 409)).toBe("other_conversations");
      expect(await ownerIs(a.id)).toBe(`anon:${v.anonymousId}`);
    });

    it("at the same time as a new conversation under the id: the one moved is the only one it had, or nothing moves", async () => {
      for (let i = 0; i < 12; i++) {
        const v = await visitor();
        const a = await json(create(v.token), 201);
        const next = fresh();
        const [moved, created] = await Promise.all([end({ widgetId, anonymousId: v.anonymousId, conversationId: a.id, nextAnonymousId: next }), create(v.token)]);
        expect([moved.status === 204, created.status === 201].filter(Boolean), `round ${i}`).toHaveLength(1);
        expect(await ownerIs(a.id), `round ${i}`).toBe(`anon:${moved.status === 204 ? next : v.anonymousId}`);
      }
    });

    it("the visitor is still counted once: the links that named the earlier id name the new one", async () => {
      const first = await visitor();
      await json(create(first.token), 201);
      const v = fresh();
      const token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: v, previousSession: first.token } }), 201)).token as string;
      const a = await json(create(token), 201);
      const next = fresh();
      await json(end({ widgetId, anonymousId: v, conversationId: a.id, nextAnonymousId: next }), 204);
      expect(await links(v, next)).toEqual([{ subject_id: `anon:${next}`, root_subject_id: `anon:${first.anonymousId}` }]);
      // Also as the first of a chain.
      const w = await visitor();
      const b = await json(create(w.token), 201);
      const later = fresh();
      await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: later, previousSession: w.token } }), 201);
      const root = fresh();
      await json(end({ widgetId, anonymousId: w.anonymousId, conversationId: b.id, nextAnonymousId: root }), 204);
      expect(await links(w.anonymousId, root)).toEqual([{ subject_id: `anon:${later}`, root_subject_id: `anon:${root}` }]);
    });

    it("a request about the visitor's data that names the earlier id still finds the conversation: exported and erased", async () => {
      const v = await visitor();
      const a = await json(create(v.token), 201);
      const other = await visitor();
      const b = await json(create(other.token), 201);
      await json(close(v.token, a.id), 200);
      const next = fresh();
      await json(end({ widgetId, anonymousId: v.anonymousId, conversationId: a.id, nextAnonymousId: next }), 204);
      await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: fresh(), previousSession: (await json(session(next), 201)).token } }), 201);
      expect(await links(next)).toHaveLength(1);
      // The end stays while the conversation does, past its days too.
      await purgeExpired(sql, 0);
      expect(await rowsOf(v.anonymousId)).toHaveLength(1);
      const subject = encodeURIComponent(`anon:${v.anonymousId}`);
      const exported = await req("GET", `/v1/admin/conversations/export?subjectId=${subject}`, { token: adminKey });
      const text = await exported.text();
      expect(exported.status, text).toBe(200);
      expect(text).toContain(a.id);
      expect(text).not.toContain(b.id);
      await admin("DELETE", `/subjects/${subject}`, undefined, 200);
      expect(await ownerIs(a.id)).toBeUndefined();
      expect(await ownerIs(b.id)).toBe(`anon:${other.anonymousId}`);
      expect(await rowsOf(v.anonymousId)).toEqual([]);
      expect(await rowsOf(next)).toEqual([]);
      expect(await links(next)).toEqual([]);
    });

    it("the same where the earlier id was closed to none, as it had others then", async () => {
      const v = await visitor();
      const [a, b] = [(await json(create(v.token), 201)).id as string, (await json(create(v.token), 201)).id as string];
      await json(req("POST", `/v1/conversations/${b}/handoff`, { token: v.token, body: {} }), 200);
      expect(await reason(end({ widgetId, anonymousId: v.anonymousId, conversationId: a }), 409)).toBe("request_waiting");
      expect(await rowsOf(v.anonymousId)).toEqual([{ conversation_id: "", ended: false }]);
      await json(req("DELETE", `/v1/conversations/${b}`, { token: v.token }), 204);
      const next = fresh();
      await json(end({ widgetId, anonymousId: v.anonymousId, conversationId: a, nextAnonymousId: next }), 204);
      expect(await ownerIs(a)).toBe(`anon:${next}`);
      expect((await json(session(next), 201)).closedTo).toBe(a);
      expect(await rowsOf(v.anonymousId)).toEqual([{ conversation_id: a, ended: true }]);
      const found = await (await req("GET", `/v1/admin/conversations/export?subjectId=${encodeURIComponent(`anon:${v.anonymousId}`)}`, { token: adminKey })).text();
      expect(found).toContain(a);
      expect((await admin("DELETE", `/subjects/${encodeURIComponent(`anon:${v.anonymousId}`)}`, undefined, 200)).deletedConversations).toBe(1);
      expect(await ownerIs(a)).toBeUndefined();
      expect([...(await rowsOf(v.anonymousId)), ...(await rowsOf(next))]).toEqual([]);
    });
  });

  describe("not at once while a person is asked for (1.0.56), whichever tab asked: the reply is read with the id, which ends later", () => {
    const next = () => `nextidwait${String(++n).padStart(14, "0")}`;
    const handoff = (token: string, id: string) => json(req("POST", `/v1/conversations/${id}/handoff`, { token, body: {} }), 200);
    /** A visitor's conversation, in two tabs (two sessions of its id), and the ways a tab ends the id. */
    const twoTabs = async () => {
      const v = await visitor();
      const a = await json(create(v.token), 201);
      const other = (await json(session(v.anonymousId), 201)).token as string;
      const body = { widgetId, anonymousId: v.anonymousId, conversationId: a.id as string };
      const ways = { "No or Delete": () => end(body), "Stop keeping": () => end({ ...body, nextAnonymousId: next() }), "with its session": () => revoke(v.token, a.id) };
      return { v, id: a.id as string, other, ways };
    };
    const closureOf = async (anonymousId: string) =>
      (
        await sql<{ conversation_id: string; until: Date; ended: boolean }[]>`
          SELECT conversation_id, until, (revoked_at IS NOT NULL OR until <= now()) AS ended FROM closed_identities WHERE subject_id = ${`anon:${anonymousId}`}`
      )[0];
    /** That many days later, for the id's end. */
    const daysPass = (anonymousId: string, days: number) => sql`UPDATE closed_identities SET until = until - make_interval(days => ${days}) WHERE subject_id = ${`anon:${anonymousId}`}`;
    /** The id ends in the widget's days (10) from now. */
    const inItsDays = (until: Date) => Math.abs(until.getTime() - Date.now() - 10 * 86_400_000) < 60_000;
    const answers = async (id: string) => {
      await admin("POST", `/conversations/${id}/assign`, { displayName: "Ada" }, 200);
      await admin("POST", `/conversations/${id}/reply`, { content: "Your papers are ready." }, 201);
    };
    const texts = async (token: string, id: string) =>
      (await json(req("GET", `/v1/conversations/${id}/messages`, { token }), 200)).items.map((m: { content: string }) => m.content);

    it("each way to give the id up gives it an end, in the widget's days: until then the tab that asked reads the reply, also once the team closed the request; then nothing reads it", async () => {
      for (const how of ["No or Delete", "Stop keeping", "with its session"] as const)
        for (const when of ["waits", "answers", "handed back"] as const) {
          const { v, id, other, ways } = await twoTabs();
          await handoff(other, id);
          if (when !== "waits") await answers(id);
          if (when === "handed back") await admin("POST", `/conversations/${id}/release`, { resolve: false }, 200);
          expect(await reason(ways[how](), 409), `${how}, ${when}`).toBe("request_waiting");
          const end = (await closureOf(v.anonymousId))!;
          expect(end, `${how}, ${when}`).toMatchObject({ conversation_id: id, ended: false });
          expect(inItsDays(end.until), `${how}, ${when}: ${end.until.toISOString()}`).toBe(true);

          if (when !== "answers") await answers(id);
          await admin("POST", `/conversations/${id}/release`, { resolve: true }, 200);
          await daysPass(v.anonymousId, 9);
          expect(await texts(other, id), `${how}, ${when}`).toContain("Your papers are ready.");
          const copy = (await json(session(v.anonymousId), 201)).token as string;
          await daysPass(v.anonymousId, 1);
          for (const token of [other, copy]) expect(await reason(req("GET", `/v1/conversations/${id}/messages`, { token }), 401), `${how}, ${when}`).toBe("identity_ended");
          expect(await reason(session(v.anonymousId), 409), `${how}, ${when}`).toBe("identity_ended");
          if (when === "waits") await refusedEverywhere(copy, { id, attachmentId: "att_none" });
        }
    });

    it("a request left, taken up, or handed back and still in the inbox: no way ends the id at once, and the tab that asked reads the reply; closed by the team, it ends", async () => {
      for (const kept of [false, true]) {
        const { v, id, other, ways } = await twoTabs();
        if (kept) await json(close(v.token, id), 200);
        // Kept on the device: its end stays the one the visitor was told.
        if (kept) await daysPass(v.anonymousId, 4);
        let before = await closureOf(v.anonymousId);
        expect(before !== undefined).toBe(kept);
        await handoff(other, id);
        const refused = async (when: string) => {
          for (const [how, run] of Object.entries(ways)) {
            expect(await reason(run(), 409), `${when}: ${how}`).toBe("request_waiting");
            // Given up again, it ends no later.
            const now = await closureOf(v.anonymousId);
            expect(now, `${when}: ${how}`).toEqual(before ?? { conversation_id: id, until: now!.until, ended: false });
            before = now;
          }
          await json(req("GET", `/v1/conversations/${id}`, { token: other }), 200);
          expect((await json(session(v.anonymousId), 201)).closedTo).toBe(id);
          expect(await reason(create(other), 409), when).toBe("identity_closed");
        };
        await refused("waits");
        await answers(id);
        await refused("answers");
        const read = await json(req("GET", `/v1/conversations/${id}/messages`, { token: other }), 200);
        expect(read.items.map((m: { content: string }) => m.content)).toContain("Your papers are ready.");
        await admin("POST", `/conversations/${id}/release`, { resolve: false }, 200);
        await refused("handed back");
        await admin("POST", `/conversations/${id}/release`, { resolve: true }, 200);
        // Not ended by that: the tab that asked still finds the reply, until it is deleted there or its days end.
        expect(await closureOf(v.anonymousId)).toEqual(before);
        expect((await json(req("GET", `/v1/conversations/${id}/messages`, { token: other }), 200)).items).toHaveLength(read.items.length);
        await json(ways["No or Delete"](), 204);
        expect(await rowsOf(v.anonymousId)).toEqual([{ conversation_id: id, ended: true }]);
        // Told again, whatever the conversation is by then: ended already.
        await sql`UPDATE conversations SET handoff_at = now(), handoff_resolved_at = NULL WHERE id = ${id}`;
        await json(ways["No or Delete"](), 204);
      }
    });

    it("an id with other conversations: given up with one of them, it reads them all until its days end, and starts none", async () => {
      // The request is in another conversation than the one given up, or in that one.
      for (const inOther of [true, false]) {
        const { v, id, other, ways } = await twoTabs();
        const b = (await json(create(v.token), 201)).id as string;
        const asked = inOther ? b : id;
        await handoff(other, asked);
        expect(await reason(ways["No or Delete"](), 409)).toBe("request_waiting");
        const end = (await closureOf(v.anonymousId))!;
        expect(end).toMatchObject({ conversation_id: "", ended: false });
        expect(inItsDays(end.until)).toBe(true);
        expect(await reason(ways["with its session"](), 409)).toBe("request_waiting");
        // Closed to none: the session says so, no conversation starts, and neither is kept.
        expect((await json(session(v.anonymousId), 201)).closedTo).toBeNull();
        expect(await reason(create(other), 409)).toBe("identity_closed");
        expect(await reason(close(v.token, id), 409)).toBe("other_conversations");
        expect(await reason(ways["Stop keeping"](), 409)).toBe("other_conversations");
        await answers(asked);
        await admin("POST", `/conversations/${asked}/release`, { resolve: true }, 200);
        expect(await texts(other, asked)).toContain("Your papers are ready.");
        expect((await json(req("GET", "/v1/conversations", { token: other }), 200)).items.map((c: { id: string }) => c.id).sort()).toEqual([id, b].sort());
        expect(await closureOf(v.anonymousId)).toEqual(end);
        // The one given up once more: where a person was asked for in another, that reply is still read.
        if (inOther) {
          expect(await reason(ways["No or Delete"](), 409)).toBe("request_waiting");
          expect(await texts(other, b)).toContain("Your papers are ready.");
        }
        await daysPass(v.anonymousId, 10);
        await refusedEverywhere(other, { id, attachmentId: "att_none" });
        await refusedEverywhere(other, { id: b, attachmentId: "att_none" });
        expect(await reason(session(v.anonymousId), 409)).toBe("identity_ended");
      }
    });

    it("a request being recorded while the id ends is waited for, and counted", async () => {
      for (const how of ["No or Delete", "Stop keeping"] as const) {
        const { v, id, ways } = await twoTabs();
        let record!: () => void;
        const recorded = new Promise<void>((ok) => (record = ok));
        let begun!: () => void;
        const writing = new Promise<void>((ok) => (begun = ok));
        // As the request does (runs/handoff.ts): the conversation's row changed, not committed yet.
        const request = sql.begin(async (tx) => {
          await tx`UPDATE conversations SET handoff_at = now(), handoff_notified_at = now() WHERE id = ${id}`;
          begun();
          await recorded;
        });
        await writing;
        let answered = false;
        const ending = Promise.resolve(ways[how]()).then((r) => ((answered = true), r));
        await new Promise((ok) => setTimeout(ok, 400));
        expect(answered, how).toBe(false);
        record();
        await request;
        expect(await reason(ending, 409), how).toBe("request_waiting");
        expect(await rowsOf(v.anonymousId)).toEqual([{ conversation_id: id, ended: false }]);
      }
    });

    it("a request on its way while the id ends waits for it, and is refused: none is recorded whose reply would reach nobody", async () => {
      for (const [how, asks, body] of [
        ["No or Delete", "handoff", {}],
        ["Stop keeping", "handoff", {}],
        ["No or Delete", "handoff/contact", { email: "visitor@example.org" }],
      ] as const) {
        const { v, id, other } = await twoTabs();
        const owner = await ownerOf(v.anonymousId);
        let commit!: () => void;
        const committed = new Promise<void>((ok) => (commit = ok));
        let begun!: () => void;
        const written = new Promise<void>((ok) => (begun = ok));
        const ending = sql.begin(async (tx) => {
          if (how === "No or Delete") expect(await revokeIdentity(tx, owner, id, 10)).toBe(true);
          else expect(await moveIdentity(tx, owner, id, `anon:${next()}`, 10)).toBeNull();
          begun();
          await committed;
        });
        await written;
        let answered = false;
        const asking = Promise.resolve(req("POST", `/v1/conversations/${id}/${asks}`, { token: other, body })).then((r) => ((answered = true), r));
        await new Promise((ok) => setTimeout(ok, 400));
        expect(answered, `${how}, ${asks}`).toBe(false);
        commit();
        await ending;
        expect(await reason(asking, 401), `${how}, ${asks}`).toBe("identity_ended");
        expect((await sql<{ handoff_at: Date | null }[]>`SELECT handoff_at FROM conversations WHERE id = ${id}`)[0]!.handoff_at).toBeNull();
      }
    });

    it("an answer still being written asks for no person once the id ended; gone on under a new id, it does", async () => {
      for (const how of ["No or Delete", "Stop keeping"] as const) {
        const { v, id, ways } = await twoTabs();
        const { tenantId, subjectId } = await ownerOf(v.anonymousId);
        await json(ways[how](), 204);
        const [conv] = await sql<{ assistant_id: string }[]>`SELECT assistant_id FROM conversations WHERE id = ${id}`;
        const assistant = (await getAssistant(sql, tenantId, conv!.assistant_id))!;
        // As the run does (runs/executor.ts), with the id it started under.
        const asked = await requestHandoff(
          { sql, models: s.models, log: createLogger("silent") },
          { tenantId, conversationId: id, assistant, reason: null, trigger: "assistant", subject: { id: subjectId, kind: "anonymous", name: null }, locales: ["it"] },
        );
        const [row] = await sql<{ handoff_at: Date | null }[]>`SELECT handoff_at FROM conversations WHERE id = ${id}`;
        expect([asked !== null, row!.handoff_at !== null], how).toEqual(how === "Stop keeping" ? [true, true] : [false, false]);
      }
    });

    it("both at the same moment, again and again: one holds, the other is refused, and neither waits on the other for ever", async () => {
      for (let i = 0; i < 24; i++) {
        const { v, id, other, ways } = await twoTabs();
        const ask = () => Promise.resolve(req("POST", `/v1/conversations/${id}/handoff`, { token: other, body: {} }));
        const stop = () => Promise.resolve(ways[i % 2 ? "No or Delete" : "Stop keeping"]());
        // Either starts first, the other from 0 to 25 ms later.
        const later = (run: () => Promise<Response>) => new Promise((ok) => setTimeout(ok, (i % 6) * 5)).then(run);
        const [asked, stopped] = await Promise.all(i % 4 < 2 ? [ask(), later(stop)] : [later(ask), stop()]);
        // 404: the session was read before the end, the conversation after it went on under its new id.
        expect(["200 409", "401 204", ...(i % 2 ? [] : ["404 204"])], `round ${i}: ${await asked.clone().text()} ${await stopped.clone().text()}`).toContain(`${asked.status} ${stopped.status}`);
        const [row] = await sql<{ handoff_at: Date | null }[]>`SELECT handoff_at FROM conversations WHERE id = ${id}`;
        expect(row!.handoff_at !== null, `round ${i}`).toBe(asked.status === 200);
        // Whichever it was, the id has an end.
        const end = await closureOf(v.anonymousId);
        expect([end?.ended, !end!.ended && inItsDays(end!.until)], `round ${i}`).toEqual(stopped.status === 204 ? [true, false] : [false, true]);
      }
    });
  });

  describe("erased, or past its retention, at the moment the visitor ends the id or stops keeping the conversation (1.0.56)", () => {
    const next = () => `nextiderase${String(++n).padStart(13, "0")}`;
    const erase = (anonymousId: string) => admin("DELETE", `/subjects/${encodeURIComponent(`anon:${anonymousId}`)}`, undefined, 200);
    /** A visitor's conversation with a message, in a tab whose id before is linked to it; `more`: others under the id. */
    const written = async (kept: boolean, more = 0) => {
      const before = await visitor();
      await json(create(before.token), 201);
      const v = await visitor();
      const { tenantId } = await ownerOf(v.anonymousId);
      const id = (await json(create(v.token), 201)).id as string;
      const ids = [id];
      for (let i = 0; i < more; i++) ids.push((await json(create(v.token), 201)).id as string);
      for (const c of ids) await sql`INSERT INTO messages ${sql({ id: `msg_erase_${c}`, tenant_id: tenantId, conversation_id: c, role: "user", content: "My name is Mario", status: "complete" })}`;
      if (kept && !more) await json(close(v.token, id), 200);
      await sql`INSERT INTO visitor_links ${sql({ tenant_id: tenantId, widget_id: widgetId, subject_id: `anon:${v.anonymousId}`, root_subject_id: `anon:${before.anonymousId}` })}`;
      const to = next();
      const body = { widgetId, anonymousId: v.anonymousId, conversationId: id };
      const left = async () => ({
        text: (await sql`SELECT 1 FROM messages WHERE conversation_id = ANY(${ids})`).length,
        conversations: (await sql`SELECT 1 FROM conversations WHERE id = ANY(${ids}) OR subject_id = ANY(${[`anon:${v.anonymousId}`, `anon:${to}`]})`).length,
        ids: (await sql`SELECT 1 FROM closed_identities WHERE conversation_id = ANY(${ids}) OR subject_id = ANY(${[`anon:${v.anonymousId}`, `anon:${to}`]})`).length,
        links: (await sql`SELECT 1 FROM visitor_links WHERE subject_id = ANY(${[`anon:${v.anonymousId}`, `anon:${to}`]})`).length,
      });
      return { v, tenantId, id, ids, to, left, end: () => end(body), move: () => end({ ...body, nextAnonymousId: to }) };
    };
    const NOTHING = { text: 0, conversations: 0, ids: 0, links: 0 };
    /** Runs `work` in a transaction left open until `done()`. */
    const held = async (work: (tx: import("postgres").TransactionSql<{}>) => Promise<void>) => {
      let commit!: () => void;
      const committed = new Promise<void>((ok) => (commit = ok));
      let ready!: () => void;
      const begun = new Promise<void>((ok) => (ready = ok));
      const running = sql.begin(async (tx) => {
        await work(tx);
        ready();
        await committed;
      });
      await Promise.race([begun, running]);
      return { done: () => (commit(), running) };
    };

    it("an erasure that meets a conversation going on under a new id waits for it, and erases it there too", async () => {
      for (const kept of [false, true]) {
        const w = await written(kept);
        const owner = await ownerOf(w.v.anonymousId);
        const moving = await held(async (tx) => {
          expect(await moveIdentity(tx, owner, w.id, `anon:${w.to}`, 10)).toBeNull();
        });
        let answered = false;
        const erasing = erase(w.v.anonymousId).then((r) => ((answered = true), r));
        await new Promise((ok) => setTimeout(ok, 400));
        expect(answered, `kept ${kept}`).toBe(false);
        await moving.done();
        expect((await erasing).deletedConversations, `kept ${kept}`).toBe(1);
        expect(await w.left(), `kept ${kept}`).toEqual(NOTHING);
      }
    });

    it("an end, a move or a closure that meets an erasure waits for it, and leaves nothing of the id behind", async () => {
      for (const how of ["end", "move", "close"] as const) {
        const w = await written(false);
        const owner = await ownerOf(w.v.anonymousId);
        // As the erasure does: the conversation deleted, its other statements still to come.
        const erasing = await held(async (tx) => {
          await tx`DELETE FROM conversations WHERE id = ${w.id}`;
          await tx`DELETE FROM closed_identities WHERE subject_id = ${owner.subjectId}`;
          await tx`DELETE FROM visitor_links WHERE subject_id = ${owner.subjectId}`;
        });
        let answered = false;
        const ran = Promise.resolve<boolean | string | Date | null>(how === "end" ? revokeIdentity(sql, owner, w.id, 10) : how === "move" ? moveIdentity(sql, owner, w.id, `anon:${w.to}`, 10) : closeIdentity(sql, owner, w.id, 7)).then((r) => ((answered = true), r));
        await new Promise((ok) => setTimeout(ok, 400));
        expect(answered, how).toBe(false);
        await erasing.done();
        expect(await ran, how).toBe(how === "end" ? true : how === "move" ? "other_conversations" : null);
        expect(await w.left(), how).toEqual(NOTHING);
      }
    });

    it("both at the same moment, again and again: the erasure takes all of it, whichever comes first, and neither waits for ever", async () => {
      for (let i = 0; i < 48; i++) {
        const w = await written(i % 4 < 2, i % 6 === 5 ? 2 : 0);
        // Also while a person is asked for: the id is then closed, to end later.
        if (i % 5 < 2) await sql`UPDATE conversations SET handoff_at = now() WHERE id = ANY(${w.ids})`;
        const later = <T>(run: () => Promise<T>) => new Promise((ok) => setTimeout(ok, (i % 8) * 2)).then(run);
        const stop = () => Promise.resolve(i % 2 ? w.end() : w.move());
        const [erased, stopped] = await Promise.all(i % 3 ? [erase(w.v.anonymousId), later(stop)] : [later(() => erase(w.v.anonymousId)), stop()]);
        expect([204, 404, 409], `round ${i}: ${await stopped.clone().text()}`).toContain(stopped.status);
        expect(erased.deletedConversations, `round ${i}`).toBe(w.ids.length);
        expect(await w.left(), `round ${i}: ${stopped.status}`).toEqual(NOTHING);
      }
    });

    it("retention at the same moment: the conversation goes in that pass or the next, under whichever id it has then", async () => {
      for (let i = 0; i < 48; i++) {
        const w = await written(i % 4 < 2, i % 6 === 5 ? 2 : 0);
        await sql`UPDATE conversations SET updated_at = now() - interval '40 days', handoff_at = ${i % 5 < 2 ? sql`now() - interval '40 days'` : null} WHERE id = ANY(${w.ids})`;
        const later = <T>(run: () => Promise<T>) => new Promise((ok) => setTimeout(ok, (i % 8) * 2)).then(run);
        const stop = () => Promise.resolve(i % 2 ? w.end() : w.move());
        const [, stopped] = await Promise.all(i % 3 ? [purgeExpired(sql, 30), later(stop)] : [later(() => purgeExpired(sql, 30)), stop()]);
        expect([204, 404, 409], `round ${i}: ${await stopped.clone().text()}`).toContain(stopped.status);
        await purgeExpired(sql, 30);
        // What stays for its days is the closure alone (the ids and the dates).
        expect(await w.left(), `round ${i}: ${stopped.status}`).toMatchObject({ text: 0, conversations: 0 });
        await sql`UPDATE closed_identities SET until = now() - interval '1 second' WHERE subject_id = ANY(${[`anon:${w.v.anonymousId}`, `anon:${w.to}`]})`;
        await sql`UPDATE visitor_links SET created_at = now() - interval '2 days' WHERE subject_id = ANY(${[`anon:${w.v.anonymousId}`, `anon:${w.to}`]})`;
        await purgeExpired(sql, 30);
        expect(await w.left(), `round ${i}: ${stopped.status}`).toEqual(NOTHING);
      }
    });

    it("a conversation in use at that moment makes retention wait for nothing: it goes in the next pass", async () => {
      const w = await written(false);
      await sql`UPDATE conversations SET updated_at = now() - interval '40 days' WHERE id = ${w.id}`;
      const using = await held(async (tx) => {
        await tx`SELECT 1 FROM conversations WHERE id = ${w.id} FOR NO KEY UPDATE`;
      });
      await purgeExpired(sql, 30);
      expect((await w.left()).text).toBe(1);
      await using.done();
      await purgeExpired(sql, 30);
      expect((await w.left()).text).toBe(0);
    });
  });

  it("a widget deleted while a visitor keeps a conversation of it: the database stops the deletion for it, which is tried again", async () => {
    const assistantId = (await admin("GET", `/widgets/${widgetId}`, undefined, 200)).assistantId as string;
    const { widget } = await admin("POST", "/widgets", { assistantId, name: "Closing site", allowedOrigins: [ORIGIN] }, 201);
    const anonymousId = `closedidgone${String(++n).padStart(12, "0")}`;
    const { token } = await json(req("POST", "/v1/sessions", { body: { widgetId: widget.id, anonymousId } }), 201);
    const id = (await json(create(token), 201)).id as string;
    const owner = { ...(await ownerOf(anonymousId)), widgetId: widget.id as string };
    let begun!: () => void;
    const locked = new Promise<void>((ok) => (begun = ok));
    let go!: () => void;
    const waiting = new Promise<void>((ok) => (go = ok));
    // The conversation first, then the widget (the closure's foreign key); the deletion takes them the other way round.
    const keeping = sql.begin(async (tx) => {
      await tx`SELECT 1 FROM conversations WHERE id = ${id} FOR NO KEY UPDATE`;
      begun();
      await waiting;
      return closeIdentity(tx, owner, id, 7);
    });
    await locked;
    const deleting = Promise.resolve(req("DELETE", `/v1/admin/widgets/${widget.id}`, { token: adminKey }));
    await new Promise((ok) => setTimeout(ok, 300));
    go();
    expect(await keeping).not.toBeNull();
    expect((await deleting).status).toBe(204);
    expect(await sql`SELECT 1 FROM conversations WHERE id = ${id}`).toHaveLength(0);
    expect(await rowsOf(anonymousId)).toEqual([]);
  });

  it("ending an id waits for the lock that creating a conversation and closing the id take", async () => {
    const v = await visitor();
    const a = await json(create(v.token), 201);
    const owner = await ownerOf(v.anonymousId);
    let release!: () => void;
    const released = new Promise<void>((ok) => (release = ok));
    let held!: () => void;
    const holding = new Promise<void>((ok) => (held = ok));
    // The owner's lock (store.ts lockOwner), held by another transaction.
    const holder = sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`owner:${owner.tenantId}:${owner.widgetId}:${owner.subjectId}`}, 0))`;
      held();
      await released;
    });
    await holding;
    let done = false;
    const ending = revokeIdentity(sql, owner, a.id, 10).then(() => (done = true));
    await new Promise((ok) => setTimeout(ok, 400));
    expect(done).toBe(false);
    expect(await rowsOf(v.anonymousId)).toEqual([]);
    release();
    await holder;
    await ending;
    expect(await rowsOf(v.anonymousId)).toEqual([{ conversation_id: a.id, ended: true }]);
  });

  /** An event stream read in steps: each step until `until` matches, the stream ends or the time runs out. */
  const eventStream = (res: Response) => {
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    let ended = false;
    return {
      async read(until: (events: string[]) => boolean, ms: number) {
        const events: string[] = [];
        const deadline = Date.now() + ms;
        while (!ended && Date.now() < deadline && !until(events)) {
          const r = await Promise.race([reader.read(), new Promise<null>((ok) => setTimeout(() => ok(null), deadline - Date.now()))]);
          if (!r) break;
          if (r.done) {
            ended = true;
            break;
          }
          buf += r.value;
          let i: number;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const ev = buf.slice(0, i).split("\n").find((l) => l.startsWith("event:"));
            if (ev) events.push(ev.slice(6).trim());
            buf = buf.slice(i + 2);
          }
        }
        return { events, ended };
      },
      cancel: () => reader.cancel().catch(() => {}),
    };
  };

  it("open event streams end before the next event once the id ended: a conversation's and an answer's", async () => {
    const v = await visitor();
    const a = await json(create(v.token), 201);
    // A person's message after the visitor ended the id: the open stream ends without it.
    const follow = await req("GET", `/v1/conversations/${a.id}/events`, { token: v.token });
    expect(follow.status).toBe(200);
    await new Promise((ok) => setTimeout(ok, SSE_IDENTITY_CHECK_MS + 200));
    await json(revoke(v.token, a.id), 204);
    await s.bus.appendConversation(a.id, "conversation.updated", { conversation: { id: a.id } } as never);
    const followed = eventStream(follow);
    expect(await followed.read((e) => e.includes("conversation.updated"), 4000)).toEqual({ events: [], ended: true });

    // An answer being written: the next piece of it is not sent.
    const w = await visitor();
    const b = await json(create(w.token), 201);
    const runId = `run_cx24stream${n}`;
    await sql`
      INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version)
      SELECT ${runId}, tenant_id, id, widget_id, 'msg_none', 'running', 'standard', 1 FROM conversations WHERE id = ${b.id}`;
    await s.bus.append(runId, 1, "run.started", { modelAlias: "standard" });
    const answer = await req("GET", `/v1/runs/${runId}/events`, { token: w.token });
    expect(answer.status).toBe(200);
    const answered = eventStream(answer);
    expect(await answered.read((e) => e.includes("run.started"), 3000)).toEqual({ events: ["run.started"], ended: false });
    await new Promise((ok) => setTimeout(ok, SSE_IDENTITY_CHECK_MS + 200));
    await json(revoke(w.token, b.id), 204);
    await s.bus.append(runId, 2, "message.delta", { messageId: "msg_none", text: "after the end" });
    expect(await answered.read((e) => e.includes("message.delta"), 4000)).toEqual({ events: [], ended: true });
    // Reconnecting says why.
    expect(await reason(req("GET", `/v1/runs/${runId}/events`, { token: w.token }), 401)).toBe("identity_ended");
  });

  it("an open event stream ends once its session is past its end", async () => {
    const v = await visitor();
    const a = await json(create(v.token), 201);
    const [t] = await sql<{ tenant_id: string; assistant_id: string }[]>`SELECT tenant_id, assistant_id FROM widgets WHERE id = ${widgetId}`;
    const soon = Math.floor(Date.now() / 1000) + 2;
    const short = (
      await s.sessions.sign(
        { tenantId: t!.tenant_id, widgetId, assistantId: t!.assistant_id, subjectId: `anon:${v.anonymousId}`, subjectKind: "anonymous", subjectName: null, access: ["public"] },
        soon,
      )
    ).token;
    const follow = await req("GET", `/v1/conversations/${a.id}/events`, { token: short });
    expect(follow.status).toBe(200);
    await new Promise((ok) => setTimeout(ok, soon * 1000 - Date.now() + 300));
    await s.bus.appendConversation(a.id, "conversation.updated", { conversation: { id: a.id } } as never);
    expect(await eventStream(follow).read((e) => e.includes("conversation.updated"), 4000)).toEqual({ events: [], ended: true });
  });

  it("erasing the visitor's data erases its closure too; retention drops an ended one once no conversation is left", async () => {
    const v = await visitor();
    const a = await json(create(v.token), 201);
    await json(close(v.token, a.id), 200);
    await json(revoke(v.token, a.id), 204);
    const w = await visitor();
    const b = await json(create(w.token), 201);
    await json(close(w.token, b.id), 200);
    expect(await rowsOf(v.anonymousId)).toHaveLength(1);
    await admin("DELETE", `/subjects/${encodeURIComponent(`anon:${v.anonymousId}`)}`, undefined, 200);
    expect(await rowsOf(v.anonymousId)).toEqual([]);
    expect(await rowsOf(w.anonymousId)).toHaveLength(1);

    // Retention: an ended id that still owns its conversation keeps its end; a closure still within its days too,
    // with its conversation deleted; an ended one with nothing left goes.
    const x = await visitor();
    const c = await json(create(x.token), 201);
    await json(revoke(x.token, c.id), 204);
    const y = await visitor();
    const d = await json(create(y.token), 201);
    await json(close(y.token, d.id), 200);
    await json(req("DELETE", `/v1/conversations/${d.id}`, { token: y.token }), 204);
    const z = await visitor();
    const e = await json(create(z.token), 201);
    await json(revoke(z.token, e.id), 204);
    await sql`DELETE FROM conversations WHERE id = ${e.id}`;
    await purgeExpired(sql, 0);
    expect(await rowsOf(x.anonymousId)).toHaveLength(1);
    expect(await rowsOf(y.anonymousId)).toHaveLength(1);
    expect(await rowsOf(z.anonymousId)).toEqual([]);
    // Past its days with its conversation gone: goes too.
    await sql`UPDATE closed_identities SET until = now() - interval '1 second' WHERE subject_id = ${`anon:${y.anonymousId}`}`;
    await purgeExpired(sql, 0);
    expect(await rowsOf(y.anonymousId)).toEqual([]);
  });

  it("errors on the visitor API are kept by no cache either, before any session is read", async () => {
    const v = await visitor();
    const a = await json(create(v.token), 201);
    const ended = await visitor();
    const e = await json(create(ended.token), 201);
    await json(revoke(ended.token, e.id), 204);
    const cases: [string, Promise<Response>, number][] = [
      ["no token", req("GET", "/v1/conversations"), 401],
      ["a token not ours", req("GET", "/v1/conversations", { token: "not-a-token" }), 401],
      ["another origin", app.request("/v1/conversations", { headers: { origin: "https://other.example.net", authorization: `Bearer ${v.token}` } }), 403],
      ["an ended id's new session", session(ended.anonymousId), 409],
      ["a body too large", req("POST", `/v1/conversations/${a.id}/messages`, { token: v.token, body: { content: "x".repeat(200 * 1024) } }), 413],
      ["no such route", req("GET", `/v1/conversations/${a.id}/nothing/here`, { token: v.token }), 404],
      // Before every body limit: an upload refused from the length it declares, before its session is read.
      [
        "an upload declaring more than it may be",
        app.request(`/v1/conversations/${a.id}/attachments?name=shot.png`, {
          method: "POST",
          headers: { origin: ORIGIN, authorization: `Bearer ${v.token}`, "content-type": "image/png", "content-length": String(64 * 1024 * 1024) },
          body: new ReadableStream({ start: (c) => (c.enqueue(new Uint8Array(16)), c.close()) }),
          duplex: "half",
        } as RequestInit),
        413,
      ],
      ["a session asked with a body too large", req("POST", "/v1/sessions", { body: { widgetId, anonymousId: "x".repeat(70 * 1024) } }), 413],
      ["an end with a body too large", req("POST", "/v1/sessions/end", { body: { widgetId, anonymousId: "x".repeat(70 * 1024) } }), 413],
      ["an end of an id not its own", req("POST", "/v1/sessions/end", { body: { widgetId, anonymousId: v.anonymousId, conversationId: e.id } }), 404],
    ];
    for (const [what, pending, status] of cases) {
      const res = await pending;
      expect(res.status, what).toBe(status);
      expect(res.headers.get("cache-control") ?? "", what).toMatch(/\bno-store\b/);
    }
  });
});
