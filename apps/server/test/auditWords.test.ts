/**
 * The audit log keeps how long a text written in a conversation was, never the text (1.0.58): it outlives the
 * conversation and the person's erasure, and goes out with the `audit.recorded` webhook. Needs TEST_DATABASE_URL (the
 * schema is dropped and recreated).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { withoutWords } from "../src/lib/audit.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://www.example.org";
/** What somebody wrote. */
const WORDS = "ZAFFERANO e il mio IBAN";

describe("a body without its words", () => {
  it("has the length of each field named, and the rest as it was", () => {
    expect(withoutWords({ content: "ciao", note: "a chi", displayName: "Anna", history: [{ role: "user" }], gone: null }, ["content", "note", "history", "gone", "none"])).toEqual({ characters: 4, noteCharacters: 5, displayName: "Anna", historyCharacters: 17, gone: null });
  });
});

describe.skipIf(!DB)("what people write in a conversation is not in the audit log (postgres)", { timeout: 60_000 }, () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let tenantId: string;
  let adminKey: string;
  let widgetId: string;
  let assistantId: string;

  const json = async (res: Response | Promise<Response>, status: number) => {
    const r = await res;
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const req = (method: string, path: string, token?: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { ...(path.startsWith("/v1/admin") ? {} : { origin: ORIGIN }), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const admin = (method: string, path: string, body?: unknown, status = 200) => json(req(method, `/v1/admin${path}`, adminKey, body), status);
  const request = async () => {
    const token = (await json(req("POST", "/v1/sessions", undefined, { widgetId, anonymousId: `visitor-${Math.random().toString(36).slice(2)}-abcdefghijkl` }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", token, {}), 201)).id as string;
    await json(req("POST", `/v1/conversations/${conv}/handoff`, token, {}), 200);
    return conv;
  };
  /** The latest entry of `action`, as stored. */
  const entry = async (action: string) => (await sql<{ changes: unknown }[]>`SELECT changes FROM audit_log WHERE tenant_id = ${tenantId} AND action = ${action} ORDER BY id DESC LIMIT 1`)[0]?.changes;

  beforeAll(async () => {
    sql = createSql(DB!, 6);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", DEFAULT_LANGUAGE: "it" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Ente di prova");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "bridge", k.hash, k.prefix);
    adminKey = k.key;
    assistantId = (await admin("POST", "/assistants", { name: "Assistente", mainLanguage: "it", modelAlias: "standard", handoff: { enabled: true, message: "Un operatore ti risponderà.", url: null, label: null, confirm: false } }, 201)).id;
    widgetId = (await admin("POST", "/widgets", { assistantId, name: "Sito", allowedOrigins: [ORIGIN], defaultLocale: "it" }, 201)).widget.id;
    // The log as it leaves the server.
    await admin("POST", "/webhooks", { url: "https://siem.example.org/x", events: ["audit.recorded"] }, 201);
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("of a reply, a transfer's note, a correction, a test question and a played message: the length", async () => {
    const conv = await request();
    await admin("POST", `/conversations/${conv}/reply`, { content: WORDS, displayName: "Ufficio" }, 201);
    expect(await entry("conversations.reply")).toEqual({ characters: WORDS.length, displayName: "Ufficio" });

    const team = await admin("POST", "/teams", { name: "Tributi", description: "", hours: null, contacts: null, memberIds: [] }, 201);
    await admin("POST", `/conversations/${conv}/transfer`, { teamId: team.id, note: WORDS });
    expect(await entry("conversations.transfer")).toEqual({ teamId: team.id, noteCharacters: WORDS.length });

    // An answer written for a visitor's question, and changed later by somebody who does not say so.
    const source = await admin("POST", "/sources", { name: "Risposte", type: "answers" }, 201);
    const answer = await admin("PUT", `/sources/${source.id}/answers`, { question: WORDS, answer: `${WORDS}: sì`, fromVisitor: true });
    expect(await entry("answers.upsert")).toMatchObject({ questionCharacters: WORDS.length, answerCharacters: WORDS.length + 4 });
    await admin("PUT", `/sources/${source.id}/answers`, { id: answer.id, question: WORDS, answer: `${WORDS}: no` });
    expect(await entry("answers.upsert")).toMatchObject({ id: answer.id, questionCharacters: WORDS.length });
    // One of the office's own stays readable: it is configuration.
    await admin("PUT", `/sources/${source.id}/answers`, { question: "Orari?", answer: "Dalle 9" });
    expect(await entry("answers.upsert")).toMatchObject({ question: "Orari?", answer: "Dalle 9" });

    const suite = await admin("POST", "/evals", { name: "Prove", assistantId }, 201);
    const { items } = await admin("POST", `/evals/${suite.id}/cases`, { cases: [{ question: WORDS, history: [{ role: "user", content: WORDS }], fromVisitor: true }, { question: "Orari?" }] }, 201);
    expect(await entry("eval-cases.create")).toMatchObject({ cases: [{ questionCharacters: WORDS.length, fromVisitor: true }, { question: "Orari?" }] });
    await admin("PATCH", `/evals/${suite.id}/cases/${items[0].id}`, { question: WORDS });
    expect(await entry("eval-cases.update")).toEqual({ questionCharacters: WORDS.length });

    const channel = (await admin("POST", "/widgets", { kind: "channel", assistantId, name: "Chat", defaultLocale: "it", theme: { privacyUrl: "https://example.org/privacy" } }, 201)).widget.id;
    await admin("PUT", `/widgets/${channel}/channel`, { provider: "simulator", settings: {}, secrets: {} });
    await admin("POST", `/widgets/${channel}/channel/simulate`, { from: "+390000000001", name: WORDS, text: WORDS });
    expect(await entry("channels.simulate")).toEqual({ from: "[redacted]", name: null, textCharacters: WORDS.length });

    const log = await sql`SELECT * FROM audit_log`;
    const sent = await sql<{ body: string }[]>`SELECT payload->>'body' AS body FROM jobs WHERE type = 'deliver_webhook' AND payload->>'event' = 'audit.recorded'`;
    // The entries went out.
    for (const action of ["conversations.reply", "conversations.transfer", "channels.simulate"]) expect(JSON.stringify(sent), action).toContain(action);
    expect(JSON.stringify(log)).not.toContain("ZAFFERANO");
    expect(JSON.stringify(log)).not.toContain("+390000000001");
    expect(JSON.stringify(sent)).not.toContain("ZAFFERANO");
  });

  it("a route that writes in a conversation is on this list: a new one says here what the log keeps of it", () => {
    const writes = app.routes.filter((r) => ["POST", "PUT", "PATCH"].includes(r.method) && r.path.startsWith("/v1/admin/conversations/")).map((r) => `${r.method} ${r.path.slice("/v1/admin/conversations/".length)}`);
    expect([...new Set(writes)].sort()).toEqual([
      "POST :id/assign",
      "POST :id/channel/outgoing/:outId/cancel",
      "POST :id/channel/outgoing/:outId/retry",
      "POST :id/draft",
      "POST :id/release",
      // Its length only, above; by e-mail in mailReply.test.ts.
      "POST :id/reply",
      "POST :id/reply/email",
      "POST :id/transfer",
    ]);
  });
});
