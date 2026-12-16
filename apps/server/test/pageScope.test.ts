/**
 * A paging cursor keeps the scope of the page it pages: a cursor that is a row of another visitor, another
 * conversation, another site or another organization answers exactly as an id that does not exist. And rating an
 * answer gives one answer for a message that is not there, is not an answer, or is someone else's.
 * Set TEST_DATABASE_URL (the schema is dropped and recreated). Skipped otherwise.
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
import { newId } from "../src/lib/ids.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://site.example";
const MIN = 60_000;

describe.skipIf(!DB)("paging cursors and the scope of the page (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  /** The organization's admin key, a person limited to the first site, and the other organization's admin key. */
  let adminKey: string;
  let limited: string;
  let otherKey: string;
  let site1: string;
  let site2: string;
  let otherSite: string;
  /** Visitor tokens: `me` and `neighbour` on the first site, `meElsewhere` (the same visitor id) on the second, `stranger` in the other organization. */
  const tokens: Record<"me" | "neighbour" | "meElsewhere" | "stranger", string> = { me: "", neighbour: "", meElsewhere: "", stranger: "" };
  /** Conversations and messages by name. */
  const conv: Record<string, string> = {};
  const msg: Record<string, string> = {};

  /** A fixed request id, so two answers can be compared whole. */
  const req = (method: string, path: string, opts: { token?: string; body?: unknown } = {}) =>
    app.request(path, {
      method,
      headers: {
        origin: ORIGIN,
        "x-request-id": "page-scope-test",
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  type Answer = { status: number; body: string };
  const answer = async (res: Response | Promise<Response>): Promise<Answer> => {
    const r = await res;
    return { status: r.status, body: await r.text() };
  };
  const json = async (res: Response | Answer | Promise<Response | Answer>, status: number) => {
    const given = await res;
    const r = given instanceof Response ? await answer(given) : given;
    expect(r.status, r.body).toBe(status);
    return r.body ? JSON.parse(r.body) : null;
  };
  const ids = (page: { items: { id: string }[] }) => page.items.map((i) => i.id);
  const session = async (widgetId: string, anonymousId: string) =>
    (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId } }), 201)).token as string;
  /** A visitor's conversation, last active `age` ago, handed to a person `handedAge` ago when given. */
  const conversation = async (name: string, token: string, age: number, handedAge?: number) => {
    const id = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const at = new Date(Date.now() - age);
    await sql`UPDATE conversations SET updated_at = ${at}, handoff_at = ${handedAge === undefined ? null : new Date(Date.now() - handedAge)} WHERE id = ${id}`;
    conv[name] = id;
    return id;
  };
  const message = async (name: string, conversation: string, role: "user" | "assistant", age: number) => {
    const [c] = await sql<{ tenant_id: string }[]>`SELECT tenant_id FROM conversations WHERE id = ${conversation}`;
    const id = newId("msg");
    await sql`INSERT INTO messages ${sql({ id, tenant_id: c!.tenant_id, conversation_id: conversation, role, content: `${name} text`, status: "complete", created_at: new Date(Date.now() - age) })}`;
    msg[name] = id;
    return id;
  };
  /** An id of the same kind that no row has. */
  const unknown = (prefix: "conv" | "msg") => newId(prefix);

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    s = createServices(cfg, { sql, log: createLogger("silent"), models: new ModelRegistry({ deployments: [], aliases: { standard: [] } }) });
    app = createApp(s);

    const tenantId = await createTenant(sql, "First organization");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "setup", k.hash, k.prefix);
    adminKey = k.key;
    const admin = (path: string, body: unknown, key = adminKey) => json(app.request(`/v1/admin${path}`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body) }), 201);
    const assistant = (await admin("/assistants", { name: "Help" })).id;
    site1 = (await admin("/widgets", { assistantId: assistant, name: "First site", allowedOrigins: [ORIGIN] })).widget.id;
    site2 = (await admin("/widgets", { assistantId: assistant, name: "Second site", allowedOrigins: [ORIGIN] })).widget.id;
    const user = await createUser(sql, tenantId, { email: "agent@site.example", name: "Agent", role: "agent", widgetScope: [site1] });
    limited = (await redeemLoginCode(sql, await createLoginCode(sql, user.id), 1, { ip: null, userAgent: "test" })).token;

    const otherTenant = await createTenant(sql, "Other organization");
    const k2 = generateAdminKey();
    await insertAdminKey(sql, otherTenant, "setup", k2.hash, k2.prefix);
    otherKey = k2.key;
    const otherAssistant = (await admin("/assistants", { name: "Help" }, otherKey)).id;
    otherSite = (await admin("/widgets", { assistantId: otherAssistant, name: "Their site", allowedOrigins: [ORIGIN] }, otherKey)).widget.id;

    tokens.me = await session(site1, "page-scope-me-abcdefghijklmn");
    tokens.neighbour = await session(site1, "page-scope-neighbour-abcdefgh");
    tokens.meElsewhere = await session(site2, "page-scope-me-abcdefghijklmn");
    tokens.stranger = await session(otherSite, "page-scope-stranger-abcdefghi");

    // Mine, older than everyone else's, so that a cursor of someone else's would page to them.
    await conversation("mineOld", tokens.me, 3 * 60 * MIN, 30 * MIN);
    await conversation("mineNew", tokens.me, 2 * 60 * MIN, 20 * MIN);
    await conversation("neighbour", tokens.neighbour, 10 * MIN, 40 * MIN);
    await conversation("meElsewhere", tokens.meElsewhere, 10 * MIN, 40 * MIN);
    await conversation("stranger", tokens.stranger, 10 * MIN, 40 * MIN);
    await message("question", conv.mineNew!, "user", 50 * MIN);
    await message("answer", conv.mineNew!, "assistant", 49 * MIN);
    await message("neighbourAnswer", conv.neighbour!, "assistant", 5 * MIN);
    await message("mineOldAnswer", conv.mineOld!, "assistant", 4 * MIN);
    await message("strangerAnswer", conv.stranger!, "assistant", 3 * MIN);
  });

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  it("pages a visitor's own conversations only from their own", async () => {
    const page = (cursor: string) => answer(req("GET", `/v1/conversations?limit=10&cursor=${cursor}`, { token: tokens.me }));
    expect(ids(await json(req("GET", "/v1/conversations?limit=1", { token: tokens.me }), 200))).toEqual([conv.mineNew]);
    expect(ids(await json(page(conv.mineNew!), 200))).toEqual([conv.mineOld]);
    const none = await page(unknown("conv"));
    expect(JSON.parse(none.body)).toEqual({ items: [], nextCursor: null });
    // Another visitor's on the same site, the same visitor id on another site, another organization's.
    for (const other of [conv.neighbour!, conv.meElsewhere!, conv.stranger!]) expect(await page(other)).toEqual(none);
  });

  it("pages a conversation's messages only from its own, for the visitor and in the console", async () => {
    const visitorPage = (cursor: string) => answer(req("GET", `/v1/conversations/${conv.mineNew}/messages?cursor=${cursor}`, { token: tokens.me }));
    const consolePage = (cursor: string) => answer(req("GET", `/v1/admin/conversations/${conv.mineNew}/messages?cursor=${cursor}`, { token: adminKey }));
    for (const page of [visitorPage, consolePage]) {
      expect(ids(await json(page(msg.answer!), 200))).toEqual([msg.question]);
      const none = await page(unknown("msg"));
      expect(JSON.parse(none.body)).toEqual({ items: [], nextCursor: null });
      // A message of another visitor's conversation, of another of mine, of another organization: all newer than mine.
      for (const other of [msg.neighbourAnswer!, msg.mineOldAnswer!, msg.strangerAnswer!]) expect(await page(other)).toEqual(none);
    }
  });

  it("pages the console's conversations only from the caller's sites and organization, in both orders", async () => {
    const page = (query: string, cursor: string) => answer(req("GET", `/v1/admin/conversations?${query}&cursor=${cursor}`, { token: limited }));
    for (const query of ["handoff=any", "handoff=waiting&sort=waiting_oldest"]) {
      const first = await json(req("GET", `/v1/admin/conversations?${query}`, { token: limited }), 200);
      expect(ids(first).sort()).toEqual([conv.mineNew, conv.mineOld, conv.neighbour].sort());
      const none = await page(query, unknown("conv"));
      expect(JSON.parse(none.body)).toEqual({ items: [], nextCursor: null });
      // The second site's conversation (outside the caller's sites) and another organization's.
      for (const other of [conv.meElsewhere!, conv.stranger!]) expect(await page(query, other)).toEqual(none);
    }
    // The caller's own rows still page.
    expect(ids(await json(page("handoff=any", conv.mineNew!), 200))).toEqual([conv.mineOld]);
    expect(ids(await json(page("handoff=waiting&sort=waiting_oldest", conv.mineOld!), 200))).toEqual([conv.mineNew]);
  });

  it("gives one answer to a rating of a message that is not there, not an answer, or someone else's", async () => {
    const rate = (id: string) => answer(req("POST", `/v1/messages/${id}/feedback`, { token: tokens.me, body: { rating: "up" } }));
    const none = await rate(unknown("msg"));
    expect(none.status).toBe(404);
    // My own question, another visitor's answer, another organization's answer.
    for (const other of [msg.question!, msg.neighbourAnswer!, msg.strangerAnswer!]) expect(await rate(other)).toEqual(none);
    expect((await rate(msg.answer!)).status).toBe(204);
  });
});
