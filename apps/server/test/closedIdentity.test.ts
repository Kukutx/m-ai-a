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
import { closeIdentity, createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import { routeRegistry } from "../src/http/define.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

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
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: process.env.TEST_LOG ?? "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    s = createServices(cfg, { sql, log: createLogger((process.env.TEST_LOG ?? "silent") as "silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Closed");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    const a = await admin("POST", "/assistants", { name: "Assistant" }, 201);
    const w = await admin("POST", "/widgets", { assistantId: a.id, name: "Site", allowedOrigins: [ORIGIN] }, 201);
    widgetId = w.widget.id;
    identitySecret = w.identitySecret;
    const BASE = { feedback: true, sources: true, history: true, voice: false, attachments: false, attachmentsToPerson: false, helpCenter: false, contactForm: false };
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
    // Its session still running reopens nothing: no other conversation, and the closure cannot be set again.
    expect(await reason(create(v.token), 409)).toBe("identity_closed");
    expect(await reason(close(v.token, a.id), 409)).toBe("other_conversations");

    const w = await visitor();
    const b = await json(create(w.token), 201);
    await json(close(w.token, b.id), 200);
    await sql`UPDATE closed_identities SET until = now() - interval '1 second' WHERE conversation_id = ${b.id}`;
    expect(await reason(session(w.anonymousId), 409)).toBe("identity_ended");
    expect(await reason(create(w.token), 409)).toBe("identity_closed");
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
});
