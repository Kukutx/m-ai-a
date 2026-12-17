/**
 * The visitor's identity (1.0.55): an anonymous visitor's subject is a one-way tag of the id their browser keeps, so what
 * the server stores and shows (exports, the console, webhooks, actions) is never the id that reads their conversations;
 * the subjects stored before take that form with migration 080, and sessions started before the upgrade keep working;
 * a session from a user token ends with that token.
 * Set TEST_DATABASE_URL (the schema is dropped and recreated). Skipped otherwise.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { anonymousSubject, currentSubject } from "../src/auth/visitorSubject.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { MIGRATIONS_DIR, migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://www.comune.example.org";
const TAG = /^anon:[0-9a-f]{32}$/;
/** Ids as the widget makes them: 18 random bytes, base64url. */
const BROWSER_ID = "q8Lx-_0aB3cD4eF5gH6iJ7kL";
const OTHER_ID = "Zz9_yY8-xX7wW6vV5uU4tT3s";

describe("anonymous subjects", () => {
  it("are a tag of the id, one per tenant, and say nothing of the id", () => {
    const s = anonymousSubject("ten_1", BROWSER_ID);
    expect(s).toMatch(TAG);
    expect(s).not.toContain(BROWSER_ID);
    expect(anonymousSubject("ten_1", BROWSER_ID)).toBe(s);
    expect(anonymousSubject("ten_2", BROWSER_ID)).not.toBe(s);
    expect(anonymousSubject("ten_1", OTHER_ID)).not.toBe(s);
    // The tag sent as an id is another visitor, not this one.
    expect(anonymousSubject("ten_1", s.slice(5))).not.toBe(s);
  });

  it("a session token signed before 1.0.55 stands for the tag of its id; every other subject stays as it is", () => {
    expect(currentSubject("ten_1", "anonymous", `anon:${BROWSER_ID}`)).toBe(anonymousSubject("ten_1", BROWSER_ID));
    const tagged = anonymousSubject("ten_1", BROWSER_ID);
    expect(currentSubject("ten_1", "anonymous", tagged)).toBe(tagged);
    expect(currentSubject("ten_1", "user", "user:anon:citizen")).toBe("user:anon:citizen");
    expect(currentSubject("ten_1", "anonymous", "channel:thr_1")).toBe("channel:thr_1");
  });
});

describe.skipIf(!DB)("the visitor's identity (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  const tenants: { id: string; adminKey: string; widgetId: string; assistantId: string; identitySecret: string }[] = [];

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
  const admin = (t: number, method: string, path: string, body?: unknown) =>
    app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${tenants[t]!.adminKey}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status: number) => {
    const r = await res;
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const session = async (body: Record<string, unknown>, t = 0) =>
    (await json(req("POST", "/v1/sessions", { body: { widgetId: tenants[t]!.widgetId, ...body } }), 201)) as { token: string; expiresAt: string; subject: { id: string; kind: string } };
  const listed = async (token: string) => ((await json(req("GET", "/v1/conversations", { token }), 200)) as { items: { id: string }[] }).items.map((c) => c.id);
  const userToken = (t: number, claims: Record<string, unknown>) =>
    new SignJWT({ sub: "citizen-1", ...claims }).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode(tenants[t]!.identitySecret));

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    await s.bus.listen();
    app = createApp(s);
    for (const name of ["Comune di esempio", "Altro comune"]) {
      const id = await createTenant(sql, name);
      const k = generateAdminKey();
      await insertAdminKey(sql, id, "test", k.hash, k.prefix);
      tenants.push({ id, adminKey: k.key, widgetId: "", assistantId: "", identitySecret: "" });
      const t = tenants.length - 1;
      const a = await json(admin(t, "POST", "/assistants", { name: "Assistente" }), 201);
      const w = await json(admin(t, "POST", "/widgets", { assistantId: a.id, name: "Sito", allowedOrigins: [ORIGIN] }), 201);
      Object.assign(tenants[t]!, { widgetId: w.widget.id, assistantId: a.id, identitySecret: w.identitySecret });
    }
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(5000);
      await s?.bus.close();
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("an anonymous visitor's subject is a tag of the browser's id: the id reads their conversations again; the subject, the export and the console never hold the id", async () => {
    const first = await session({ anonymousId: BROWSER_ID });
    expect(first.subject.kind).toBe("anonymous");
    expect(first.subject.id).toMatch(TAG);
    expect(first.subject.id).not.toContain(BROWSER_ID);
    const conv = await json(req("POST", "/v1/conversations", { token: first.token, body: {} }), 201);
    // A question, so the spreadsheet export (one row per message) has a row.
    await json(req("POST", `/v1/conversations/${conv.id}/runs`, { token: first.token, body: { content: "Quando apre l'anagrafe?" } }), 202);

    // The same browser, later: its conversation again.
    const again = await session({ anonymousId: BROWSER_ID });
    expect(again.subject.id).toBe(first.subject.id);
    expect(await listed(again.token)).toEqual([conv.id]);

    // What is stored and what staff can see or download: the tag, never the id.
    const [row] = await sql<{ subject_id: string }[]>`SELECT subject_id FROM conversations WHERE id = ${conv.id}`;
    expect(row!.subject_id).toBe(first.subject.id);
    for (const format of ["ndjson", "csv"]) {
      const r = await admin(0, "GET", `/conversations/export?format=${format}&subjectId=${encodeURIComponent(first.subject.id)}`);
      const text = await r.text();
      expect(r.status, text).toBe(200);
      expect(text).toContain(conv.id);
      expect(text).not.toContain(BROWSER_ID);
    }
    const inbox = await admin(0, "GET", "/conversations");
    const inboxText = await inbox.text();
    expect(inbox.status, inboxText).toBe(200);
    expect(inboxText).toContain(first.subject.id);
    expect(inboxText).not.toContain(BROWSER_ID);

    // The tag is not a key: sent as an id, it is another visitor, with nothing of this one's.
    const guess = await session({ anonymousId: first.subject.id.slice("anon:".length) });
    expect(guess.subject.id).not.toBe(first.subject.id);
    expect(await listed(guess.token)).toEqual([]);

    // Another browser, another tenant: other subjects.
    expect((await session({ anonymousId: OTHER_ID })).subject.id).not.toBe(first.subject.id);
    const elsewhere = await session({ anonymousId: BROWSER_ID }, 1);
    expect(elsewhere.subject.id).toMatch(TAG);
    expect(elsewhere.subject.id).not.toBe(first.subject.id);
    expect(await listed(elsewhere.token)).toEqual([]);

    // Without an id of its own the visitor gets a tag too.
    expect((await session({})).subject.id).toMatch(TAG);
  });

  it("after the upgrade (migration 080) a visitor finds the conversations stored under their id before, also with a session started before it", async () => {
    // Rows as servers before 1.0.55 wrote them: the id itself after `anon:`, for a visitor, a memory and a person.
    const t = tenants[0]!;
    const oldId = "Mx3_kQ-9pLr2Vt8Wz5Yb1Nc0";
    const ids = { visitor: "conv_old_visitor", user: "conv_old_user", channel: "conv_old_channel" };
    await sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind, title) VALUES
      (${ids.visitor}, ${t.id}, ${t.assistantId}, ${t.widgetId}, ${`anon:${oldId}`}, 'anonymous', 'Cambio di residenza'),
      (${ids.user}, ${t.id}, ${t.assistantId}, ${t.widgetId}, 'user:citizen-9', 'user', 'Tari'),
      (${ids.channel}, ${t.id}, ${t.assistantId}, ${t.widgetId}, 'channel:thr_9', 'anonymous', 'Orari')`;
    await sql`INSERT INTO memories (id, tenant_id, subject_id, content) VALUES ('mem_old_visitor', ${t.id}, ${`anon:${oldId}`}, 'Vive a Roma'), ('mem_old_user', ${t.id}, 'user:citizen-9', 'Ha un cane')`;
    // A session token of that visitor signed before the upgrade (its subject is the id itself).
    const before = await s.sessions.sign({ tenantId: t.id, widgetId: t.widgetId, assistantId: t.assistantId, subjectId: `anon:${oldId}`, subjectKind: "anonymous", subjectName: null, access: ["public"] });

    const upgrade = () => sql.begin((tx) => tx.unsafe(readFileSync(join(MIGRATIONS_DIR, "080_anonymous_subjects.sql"), "utf8")));
    await upgrade();
    const subjects = async () =>
      Object.fromEntries((await sql<{ id: string; subject_id: string }[]>`SELECT id, subject_id FROM conversations WHERE id LIKE 'conv_old_%' UNION ALL SELECT id, subject_id FROM memories WHERE id LIKE 'mem_old_%'`).map((r) => [r.id, r.subject_id]));
    const tag = anonymousSubject(t.id, oldId);
    const after = await subjects();
    // The database and the server compute the same tag.
    expect(after).toEqual({ [ids.visitor]: tag, [ids.user]: "user:citizen-9", [ids.channel]: "channel:thr_9", mem_old_visitor: tag, mem_old_user: "user:citizen-9" });

    // Safe to run again: nothing changes.
    await upgrade();
    expect(await subjects()).toEqual(after);

    // The browser still holds the id: a new session finds the conversation; the session from before the upgrade too.
    const now = await session({ anonymousId: oldId });
    expect(now.subject.id).toBe(tag);
    expect(await listed(now.token)).toEqual([ids.visitor]);
    expect(await listed(before.token)).toEqual([ids.visitor]);
    const m = await json(req("GET", `/v1/conversations/${ids.visitor}/messages`, { token: before.token }), 200);
    expect(m.items).toEqual([]);
  });

  it("a session from a user token ends with that token, and after an hour at most", async () => {
    const now = () => Math.floor(Date.now() / 1000);
    const ends = async (exp: number) => Math.round(Date.parse((await session({ userToken: await userToken(0, { exp }) })).expiresAt) / 1000);
    // Ten minutes: the session ends with it (and the minute of clock difference a token is allowed), not an hour later.
    let at = now();
    let end = await ends(at + 600);
    expect(end).toBeGreaterThanOrEqual(at + 600);
    expect(end).toBeLessThanOrEqual(at + 600 + 61);
    // Its full hour: still an hour at most.
    at = now();
    end = await ends(at + 3600);
    expect(end).toBeLessThanOrEqual(at + 3600 + 1);
    expect(end).toBeGreaterThanOrEqual(at + 3599);

    // A token just past its end (still within the clock difference): the session ends with it, and is refused after.
    const late = await session({ userToken: await userToken(0, { exp: now() - 57 }) });
    expect(Date.parse(late.expiresAt)).toBeLessThanOrEqual((now() + 4) * 1000);
    await json(req("GET", "/v1/conversations", { token: late.token }), 200);
    await new Promise((r) => setTimeout(r, Math.max(0, Date.parse(late.expiresAt) - Date.now()) + 1100));
    await json(req("GET", "/v1/conversations", { token: late.token }), 401);
  }, 20_000);
});
