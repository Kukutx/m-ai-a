/**
 * A reply by e-mail to the address a visitor left with the leave-a-contact form (1.0.55): the texts in every language of
 * the server, and through the API: sent in the organization's name and the conversation's language with nothing else of
 * the visitor's, kept in the conversation, audited without the address or the text; refused without mail on the server,
 * without an address left, to someone else's request, to a role that does not reply, to another organization, past the
 * limits; nothing kept when the mail server refuses. Needs TEST_DATABASE_URL for the API part (the schema is dropped and
 * recreated); skipped otherwise.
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
import { MAIL_REPLY_LIMITS } from "../src/http/routes/mailReply.js";
import { LANGUAGES } from "../src/i18n/languages/index.js";
import { fromAddress } from "../src/lib/mail.js";
import { newId } from "../src/lib/ids.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { MAIL_REPLY_TEXTS, mailReplyMail } from "../src/runs/mailReplyTexts.js";
import { createServices } from "../src/services.js";
import { TestMailer } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://www.example.org";
const MARK = "ZQX-7f3c-visitor-words";
const VISITOR_MAIL = "mario.zqx7f3c@example.org";
const OFFICE_MAIL = "sportello@example.org";
const HANDOFF = { enabled: true, message: "Un operatore ti risponderà.", url: null, label: null, confirm: false, waitMinutes: 60 };

describe("reply by e-mail: texts (no database)", () => {
  it("has a subject, a footer and a line for whoever left no request in every language of the server", () => {
    expect(Object.keys(MAIL_REPLY_TEXTS).sort()).toEqual([...LANGUAGES].sort());
    for (const lang of LANGUAGES) {
      const m = mailReplyMail({ organisation: "Ufficio di prova", content: "Testo" }, lang);
      expect(m.subject, lang).toContain("Ufficio di prova");
      expect(m.text.startsWith("Testo\n\n-- \nUfficio di prova"), lang).toBe(true);
      expect(m.text.trim().split("\n"), lang).toHaveLength(5);
    }
  });

  it("keeps the reply as written, then the footer; the name on one line", () => {
    const m = mailReplyMail({ organisation: "Ufficio\ndi prova", content: "  Buongiorno,\r\nil documento è pronto.\r\n\r\nSaluti  " }, "it");
    expect(m.subject).toBe("Ufficio di prova: risposta alla Sua richiesta");
    expect(m.text).toBe(
      "Buongiorno,\nil documento è pronto.\n\nSaluti\n\n-- \nUfficio di prova: risposta alla richiesta che ha lasciato sul sito.\n" +
        "Se non ha lasciato nessuna richiesta, può ignorare questa e-mail.\n",
    );
    expect(mailReplyMail({ organisation: "Office", content: "Hi" }, "en").subject).toBe("Office: reply to your request");
  });

  it("takes the address of MAIL_FROM for the organization's name", () => {
    expect(fromAddress("M-AI-A <no-reply@example.org>")).toBe("no-reply@example.org");
    expect(fromAddress("no-reply@example.org")).toBe("no-reply@example.org");
  });
});

describe.skipIf(!DB)("reply by e-mail (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let quiet: ReturnType<typeof createApp>;
  let adminKey: string;
  let otherKey: string;
  let agentToken: string;
  let otherAgentToken: string;
  let viewerToken: string;
  let tenantId: string;
  let widgetId: string;
  let assistantId: string;
  const mail = new TestMailer();
  const none = new TestMailer(false);
  const log = createLogger("silent");

  const req = (method: string, path: string, opts: { token?: string; body?: unknown; on?: ReturnType<typeof createApp> } = {}) =>
    (opts.on ?? app).request(path, {
      method,
      headers: {
        ...(path.startsWith("/v1/admin") ? {} : { origin: ORIGIN }),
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
  const admin = (method: string, path: string, body?: unknown, status?: number, token = adminKey, on?: ReturnType<typeof createApp>) =>
    json(req(method, `/v1/admin${path}`, { token, body, ...(on ? { on } : {}) }), status);
  const reply = (conv: string, content: string, status: number, token = adminKey) => admin("POST", `/conversations/${conv}/reply/email`, { content }, status, token);

  /** A visitor who asked for a person and left a contact, with MARK in everything they wrote. */
  const visitor = async (opts: { email?: string | null; text?: string } = {}) => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: `visitor-${Math.random().toString(36).slice(2)}-abcdefghijkl` } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: conv, role: "user", content: opts.text ?? `Buongiorno, mi chiamo Mario e vorrei sapere come rinnovare la carta d'identità, ${MARK}`, status: "complete" })}`;
    await json(req("POST", `/v1/conversations/${conv}/handoff`, { token, body: { reason: `Motivo ${MARK}` } }), 200);
    const email = opts.email === undefined ? VISITOR_MAIL : opts.email;
    await json(req("POST", `/v1/conversations/${conv}/handoff/contact`, { token, body: { ...(email ? { email } : {}), phone: "+39 06 7777 3333", message: `Messaggio ${MARK}` } }), 200);
    return conv;
  };
  /** Nothing the visitor wrote or left, but the address it goes to, in any e-mail sent. */
  const clean = () => {
    for (const m of mail.sent) {
      const { to, ...rest } = m;
      const all = JSON.stringify(rest);
      expect(all).not.toContain(MARK);
      expect(all).not.toContain("zqx7f3c");
      expect(all).not.toContain("7777");
      expect(all).not.toContain("Mario");
      expect(to).toBe(VISITOR_MAIL);
    }
  };

  beforeAll(async () => {
    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const c = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", DEFAULT_DAILY_TOKEN_BUDGET: "0", DEFAULT_LANGUAGE: "it" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"], quotes: ["extractive"] } });
    s = createServices(c, { sql, log, models, mailer: mail });
    app = createApp(s);
    quiet = createApp(createServices(c, { sql, log, models, mailer: none }));
    tenantId = await createTenant(sql, "Ufficio di prova");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    const sign = async (email: string, name: string, role: "agent" | "viewer") => {
      const user = await createUser(sql, tenantId, { email, name, role });
      return (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
    };
    agentToken = await sign("agent@example.org", "Anna", "agent");
    otherAgentToken = await sign("agent2@example.org", "Bruno", "agent");
    viewerToken = await sign("viewer@example.org", "Carla", "viewer");
    const src = await admin("POST", "/sources", { name: "Servizi", type: "manual" }, 201);
    const a = await admin("POST", "/assistants", { name: "Assistente", sourceIds: [src.id], mainLanguage: "it", modelAlias: "standard", handoff: HANDOFF }, 201);
    assistantId = a.id;
    const w = await admin("POST", "/widgets", { assistantId, name: "Sportello online", allowedOrigins: [ORIGIN], defaultLocale: "it", features: { feedback: true, sources: true, history: true, contactForm: true } }, 201);
    widgetId = w.widget.id;
    const other = await createTenant(sql, "Altra organizzazione");
    const k2 = generateAdminKey();
    await insertAdminKey(sql, other, "test", k2.hash, k2.prefix);
    otherKey = k2.key;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  beforeEach(async () => {
    mail.sent = [];
    mail.fail = false;
    await sql`DELETE FROM rate_limits`;
  });

  it("sends the reply in the organization's name and the conversation's language, nothing else of the visitor's, and keeps it", async () => {
    const conv = await visitor();
    expect(await admin("GET", `/conversations/${conv}/reply/email`, undefined, 200, agentToken)).toEqual({ available: true, reason: null, from: "Ufficio di prova" });
    const before = await admin("GET", `/conversations/${conv}`, undefined, 200);
    const msg = await reply(conv, "  Buongiorno, il documento è pronto allo sportello.  ", 201, agentToken);
    expect(msg).toMatchObject({ role: "assistant", content: "Buongiorno, il documento è pronto allo sportello.", author: { type: "human", name: "Anna" }, via: "email" });
    expect(mail.sent).toHaveLength(1);
    const m = mail.sent[0]!;
    expect(m).toMatchObject({ to: VISITOR_MAIL, fromName: "Ufficio di prova", subject: "Ufficio di prova: risposta alla Sua richiesta" });
    expect(m.replyTo).toBeUndefined();
    expect(m.text).toContain("Buongiorno, il documento è pronto allo sportello.\n\n-- \nUfficio di prova: risposta alla richiesta che ha lasciato sul sito.");
    clean();
    // Kept in the conversation; the request stays as it was (not taken over).
    const rows = await sql<{ content: string; author_name: string }[]>`SELECT content, author_name FROM messages WHERE conversation_id = ${conv} AND role = 'assistant'`;
    expect(rows).toEqual([{ content: "Buongiorno, il documento è pronto allo sportello.", author_name: "Anna" }]);
    const after = await admin("GET", `/conversations/${conv}`, undefined, 200);
    expect(after.mode).toBe(before.mode);
    expect(after.assignee ?? null).toEqual(before.assignee ?? null);
    // Audited with the length only: neither the address nor the text.
    const [a] = await sql<{ action: string; target_id: string; changes: unknown }[]>`
      SELECT action, target_id, changes FROM audit_log WHERE tenant_id = ${tenantId} ORDER BY at DESC, id DESC LIMIT 1`;
    expect(a).toEqual({ action: "conversations.reply-email", target_id: conv, changes: { characters: 49, replyTo: false } });
    // Read back as sent by e-mail; a reply in the chat is not.
    await admin("POST", `/conversations/${conv}/reply`, { content: "Le ho scritto anche per e-mail." }, 201, agentToken);
    const thread = (await admin("GET", `/conversations/${conv}/messages`, undefined, 200, agentToken)).items.filter((m: { author?: unknown }) => m.author);
    expect(thread.map((m: { content: string; via?: string }) => [m.content, m.via ?? null])).toEqual([
      ["Buongiorno, il documento è pronto allo sportello.", "email"],
      ["Le ho scritto anche per e-mail.", null],
    ]);
  });

  it("writes in the visitor's language, and the answer goes to the office's public address when one is set", async () => {
    await admin("PATCH", `/assistants/${assistantId}`, { handoff: { ...HANDOFF, email: OFFICE_MAIL } }, 200);
    try {
      const conv = await visitor({ text: `Hello, I would like to know how to renew my identity card, please. ${MARK}` });
      await reply(conv, "Good morning, your document is ready.", 201);
      expect(mail.sent[0]).toMatchObject({ subject: "Ufficio di prova: reply to your request", replyTo: OFFICE_MAIL });
      expect(mail.sent[0]!.text).toContain("Ufficio di prova: a reply to the request you left on the website.");
      clean();
    } finally {
      await admin("PATCH", `/assistants/${assistantId}`, { handoff: { ...HANDOFF, email: null } }, 200);
    }
  });

  it("says why it cannot: no mail on this server, no address left; nothing sent or kept", async () => {
    const conv = await visitor();
    expect(await admin("GET", `/conversations/${conv}/reply/email`, undefined, 200, adminKey, quiet)).toEqual({ available: false, reason: "mail_not_configured", from: "Ufficio di prova" });
    expect(JSON.stringify(await admin("POST", `/conversations/${conv}/reply/email`, { content: "Testo" }, 409, adminKey, quiet))).toContain("mail_not_configured");
    const phoneOnly = await visitor({ email: null });
    expect((await admin("GET", `/conversations/${phoneOnly}/reply/email`, undefined, 200)).reason).toBe("no_contact_email");
    expect(JSON.stringify(await reply(phoneOnly, "Testo", 409))).toContain("no_contact_email");
    expect(mail.sent).toHaveLength(0);
    expect(await sql`SELECT 1 FROM messages WHERE conversation_id IN (${conv}, ${phoneOnly}) AND role = 'assistant'`).toHaveLength(0);
  });

  it("refuses another organization's conversation as if it did not exist, and a role that does not reply", async () => {
    const conv = await visitor();
    await admin("GET", `/conversations/${conv}/reply/email`, undefined, 404, otherKey);
    await reply(conv, "Testo", 404, otherKey);
    expect(JSON.stringify(await reply(conv, "Testo", 403, viewerToken))).toContain("conversations:reply");
    await reply(conv, " ", 400);
    expect(mail.sent).toHaveLength(0);
  });

  it("refuses a request someone else handles, as a reply in the chat does", async () => {
    const conv = await visitor();
    await admin("POST", `/conversations/${conv}/assign`, {}, 200, otherAgentToken);
    expect(JSON.stringify(await reply(conv, "Testo", 409, agentToken))).toContain("already_handled");
    expect(mail.sent).toHaveLength(0);
    // Whoever handles it may.
    await reply(conv, "Testo", 201, otherAgentToken);
    expect(mail.sent).toHaveLength(1);
  });

  it("keeps nothing when the mail server refuses, and stops past the limit of a conversation", async () => {
    const conv = await visitor();
    mail.fail = true;
    expect(JSON.stringify(await reply(conv, "Testo", 503))).toContain("mail_failed");
    expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${conv} AND role = 'assistant'`).toHaveLength(0);
    mail.fail = false;
    for (let i = 1; i < MAIL_REPLY_LIMITS.conversationPerHour; i++) await reply(conv, `Testo ${i}`, 201);
    expect(JSON.stringify(await reply(conv, "Uno di troppo", 429))).toContain("rate_limited");
    expect(mail.sent).toHaveLength(MAIL_REPLY_LIMITS.conversationPerHour - 1);
    // Another conversation is not held back by this one.
    await reply(await visitor(), "Testo", 201);
  });
});
