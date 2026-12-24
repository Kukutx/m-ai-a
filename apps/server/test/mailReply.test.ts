/**
 * A reply by e-mail to the address a visitor left with the leave-a-contact form (1.0.55): the texts in every language of
 * the server, and through the API: sent in the organization's name and the conversation's language with nothing else of
 * the visitor's, kept in the conversation with the address it went to, audited without the address or the text; answers to
 * the office's address (the group's, else the assistant's), or a footer saying they are not read (never to MAIL_FROM);
 * refused with the organization's setting off, without mail on the server, without an address left, when the person left
 * another address meanwhile, to someone else's request, to a role that does not reply, to another organization, past the
 * limits of a conversation, a person and the organization (every try counts); one e-mail for a retry of the same dialog
 * (same key), none for the same text again from another tab; nothing kept when the mail server refuses, kept and marked
 * uncertain when it does not answer (never sent twice); a slow mail server holds back no other reply. Needs
 * TEST_DATABASE_URL for the API part (the schema is dropped and recreated); skipped otherwise.
 */
import { readFileSync } from "node:fs";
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
import { fromAddress, type MailMessage } from "../src/lib/mail.js";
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
  it("has a subject, a footer, a line for answers not read and one for whoever left no request in every language of the server", () => {
    expect(Object.keys(MAIL_REPLY_TEXTS).sort()).toEqual([...LANGUAGES].sort());
    for (const lang of LANGUAGES) {
      const m = mailReplyMail({ organisation: "Ufficio di prova", content: "Testo", answered: true }, lang);
      expect(m.subject, lang).toContain("Ufficio di prova");
      expect(m.text.startsWith("Testo\n\n-- \nUfficio di prova"), lang).toBe(true);
      expect(m.text.trim().split("\n"), lang).toHaveLength(5);
      const n = mailReplyMail({ organisation: "Ufficio di prova", content: "Testo", answered: false }, lang);
      expect(n.text.trim().split("\n"), lang).toHaveLength(6);
      expect(n.text, lang).toContain(MAIL_REPLY_TEXTS[lang].noReplies);
    }
  });

  it("keeps the reply as written, then the footer; the name on one line", () => {
    const m = mailReplyMail({ organisation: "Ufficio\ndi prova", content: "  Buongiorno,\r\nil documento è pronto.\r\n\r\nSaluti  ", answered: false }, "it");
    expect(m.subject).toBe("Ufficio di prova: risposta alla richiesta");
    expect(m.text).toBe(
      "Buongiorno,\nil documento è pronto.\n\nSaluti\n\n-- \nUfficio di prova: risposta alla richiesta lasciata sul sito.\n" +
        "Questa e-mail non riceve risposte: per continuare, tornare sul sito.\n" +
        "Se non è stata lasciata alcuna richiesta, questa e-mail può essere ignorata.\n",
    );
    expect(mailReplyMail({ organisation: "Office", content: "Hi", answered: true }, "en").subject).toBe("Office: reply to your request");
    // Italian impersonal: neither Lei nor tu.
    const it = MAIL_REPLY_TEXTS.it;
    const all = [it.subject("X"), it.footer("X"), it.notYours, it.noReplies].join(" ");
    expect(all).not.toMatch(/\b(Sua|Suo|Lei|ha lasciato|può ignorare|torni|tua|tuo|hai|torna)\b/);
  });

  it("leaves migration 101 as first committed; what came later is in 105", () => {
    const m101 = readFileSync(new URL("../migrations/101_reply_email_via.sql", import.meta.url), "utf8");
    expect(m101).toContain("ADD COLUMN IF NOT EXISTS via text");
    expect(m101).not.toMatch(/via_address|request_key|mail_reply/);
    const m105 = readFileSync(new URL("../migrations/105_reply_email_state.sql", import.meta.url), "utf8");
    for (const c of ["via_address", "request_key", "via_state", "mail_reply"]) expect(m105).toContain(c);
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
  let analystToken: string;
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
  const reply = (conv: string, content: string, status: number, token = adminKey, extra: { to?: string; key?: string } = {}) =>
    admin("POST", `/conversations/${conv}/reply/email`, { content, to: VISITOR_MAIL, ...extra }, status, token);

  const tokens = new Map<string, string>();
  const visitorToken = async (conv: string) => tokens.get(conv)!;
  /** A visitor who asked for a person and left a contact, with MARK in everything they wrote. */
  const visitor = async (opts: { email?: string | null; text?: string } = {}) => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: `visitor-${Math.random().toString(36).slice(2)}-abcdefghijkl` } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    tokens.set(conv, token);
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
    const sign = async (email: string, name: string, role: "agent" | "viewer" | "analyst") => {
      const user = await createUser(sql, tenantId, { email, name, role });
      return (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
    };
    agentToken = await sign("agent@example.org", "Anna", "agent");
    otherAgentToken = await sign("agent2@example.org", "Bruno", "agent");
    viewerToken = await sign("viewer@example.org", "Carla", "viewer");
    analystToken = await sign("analyst@example.org", "Dario", "analyst");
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

  /** The mail server fails with `err` (after taking the message when `took`) while `run` runs. */
  const failing = async (err: Error, took: boolean, run: () => Promise<void>) => {
    const send = mail.send;
    mail.send = async (m: MailMessage) => {
      if (took) mail.sent.push(m);
      throw err;
    };
    try {
      await run();
    } finally {
      mail.send = send;
    }
  };

  beforeEach(async () => {
    mail.sent = [];
    mail.fail = false;
    await sql`DELETE FROM rate_limits`;
  });

  it("a visitor reads the console's name, not the one the first setup gave the organization", async () => {
    await sql`UPDATE tenants SET name = 'Default' WHERE id = ${tenantId}`;
    try {
      const conv = await visitor();
      expect(await admin("GET", `/conversations/${conv}/reply/email`, undefined, 200, agentToken)).toMatchObject({ from: "M-AI-A" });
      await reply(conv, "Il documento è pronto.", 201, agentToken);
      expect(mail.sent[0]).toMatchObject({ to: VISITOR_MAIL, fromName: "M-AI-A", subject: "M-AI-A: risposta alla richiesta" });
      expect(mail.sent[0]!.text).not.toContain("Default");
    } finally {
      await sql`UPDATE tenants SET name = 'Ufficio di prova' WHERE id = ${tenantId}`;
    }
  });

  it("sends the reply in the organization's name and the conversation's language, nothing else of the visitor's, and keeps it", async () => {
    const conv = await visitor();
    expect(await admin("GET", `/conversations/${conv}/reply/email`, undefined, 200, agentToken)).toEqual({ available: true, reason: null, from: "Ufficio di prova", to: VISITOR_MAIL, replyTo: null });
    // Who reads conversations but does not reply learns whether it can be sent, not the address.
    expect((await admin("GET", `/conversations/${conv}/reply/email`, undefined, 200, analystToken)).to).toBeNull();
    const before = await admin("GET", `/conversations/${conv}`, undefined, 200);
    const msg = await reply(conv, "  Buongiorno, il documento è pronto allo sportello.  ", 201, agentToken);
    expect(msg).toMatchObject({ role: "assistant", content: "Buongiorno, il documento è pronto allo sportello.", author: { type: "human", name: "Anna" }, via: "email", viaAddress: VISITOR_MAIL });
    expect(mail.sent).toHaveLength(1);
    const m = mail.sent[0]!;
    expect(m).toMatchObject({ to: VISITOR_MAIL, fromName: "Ufficio di prova", subject: "Ufficio di prova: risposta alla richiesta" });
    // No office address: answers do not go to the server's shared sender, and the e-mail says they are not read.
    expect(m.replyTo).toBeUndefined();
    expect(m.text).toContain("Buongiorno, il documento è pronto allo sportello.\n\n-- \nUfficio di prova: risposta alla richiesta lasciata sul sito.\nQuesta e-mail non riceve risposte");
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
    expect(thread.map((m: { content: string; via?: string; viaAddress?: string }) => [m.content, m.via ?? null, m.viaAddress ?? null])).toEqual([
      ["Buongiorno, il documento è pronto allo sportello.", "email", VISITOR_MAIL],
      ["Le ho scritto anche per e-mail.", null, null],
    ]);
    // The address only for those who reply to visitors.
    const seen = (await admin("GET", `/conversations/${conv}/messages`, undefined, 200, analystToken)).items.filter((m: { via?: string }) => m.via);
    expect(seen).toHaveLength(1);
    expect(seen[0].viaAddress).toBeUndefined();
  });

  it("writes in the visitor's language, and the answer goes to the office's public address when one is set", async () => {
    await admin("PATCH", `/assistants/${assistantId}`, { handoff: { ...HANDOFF, email: OFFICE_MAIL } }, 200);
    try {
      const conv = await visitor({ text: `Hello, I would like to know how to renew my identity card, please. ${MARK}` });
      await reply(conv, "Good morning, your document is ready.", 201);
      expect(mail.sent[0]).toMatchObject({ subject: "Ufficio di prova: reply to your request", replyTo: OFFICE_MAIL });
      expect(mail.sent[0]!.text).toContain("Ufficio di prova: a reply to the request you left on the website.");
      expect(mail.sent[0]!.text).not.toContain(MAIL_REPLY_TEXTS.en.noReplies);
      expect(await admin("GET", `/conversations/${conv}/reply/email`, undefined, 200)).toMatchObject({ replyTo: OFFICE_MAIL });
      clean();
      // The group's contact e-mail comes first.
      const team = newId("team");
      await sql`INSERT INTO teams ${sql({ id: team, tenant_id: tenantId, name: "Anagrafe", contacts: sql.json({ email: "anagrafe@example.org" }) })}`;
      const grouped = await visitor();
      await sql`UPDATE conversations SET team_id = ${team} WHERE id = ${grouped}`;
      await reply(grouped, "Buongiorno, il documento è pronto.", 201);
      expect(mail.sent[1]).toMatchObject({ replyTo: "anagrafe@example.org" });
    } finally {
      await admin("PATCH", `/assistants/${assistantId}`, { handoff: { ...HANDOFF, email: null } }, 200);
    }
  });

  it("says why it cannot: no mail on this server, no address left; nothing sent or kept", async () => {
    const conv = await visitor();
    expect(await admin("GET", `/conversations/${conv}/reply/email`, undefined, 200, adminKey, quiet)).toMatchObject({ available: false, reason: "mail_not_configured", from: "Ufficio di prova" });
    expect(JSON.stringify(await admin("POST", `/conversations/${conv}/reply/email`, { content: "Testo", to: VISITOR_MAIL }, 409, adminKey, quiet))).toContain("mail_not_configured");
    // The organization's setting: on by default, off refuses.
    expect((await admin("GET", "/settings", undefined, 200)).mailReply).toBe(true);
    await admin("PATCH", "/settings", { mailReply: false }, 200);
    try {
      expect((await admin("GET", `/conversations/${conv}/reply/email`, undefined, 200)).reason).toBe("mail_reply_off");
      expect(JSON.stringify(await reply(conv, "Testo", 409))).toContain("mail_reply_off");
    } finally {
      await admin("PATCH", "/settings", { mailReply: true }, 200);
    }
    // The person left another address after the console showed the first: nothing sent, the new one returned.
    await json(req("POST", `/v1/conversations/${conv}/handoff/contact`, { token: await visitorToken(conv), body: { email: "nuovo.zqx7f3c@example.net" } }), 200);
    expect(JSON.stringify(await reply(conv, "Testo", 409))).toMatch(/contact_changed.*nuovo\.zqx7f3c@example\.net|nuovo\.zqx7f3c@example\.net.*contact_changed/);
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

  it("keeps nothing when the mail server refuses (the try counts), and stops past the limit of a conversation", async () => {
    const conv = await visitor();
    await failing(Object.assign(new Error("550 mailbox unavailable"), { responseCode: 550, code: "EENVELOPE" }), false, async () => {
      expect(JSON.stringify(await reply(conv, "Testo", 503))).toContain("mail_failed");
    });
    expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${conv} AND role = 'assistant'`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM message_authors WHERE conversation_id = ${conv}`).toHaveLength(0);
    for (let i = 1; i < MAIL_REPLY_LIMITS.conversationPerHour; i++) await reply(conv, `Testo ${i}`, 201);
    expect(JSON.stringify(await reply(conv, "Uno di troppo", 429))).toContain("rate_limited");
    expect(mail.sent).toHaveLength(MAIL_REPLY_LIMITS.conversationPerHour - 1);
    // Another conversation is not held back by this one.
    await reply(await visitor(), "Testo", 201);
  });

  it("stops past the limit of a person and of the organization", async () => {
    const limits = { ...MAIL_REPLY_LIMITS };
    try {
      MAIL_REPLY_LIMITS.personPerHour = 2;
      await reply(await visitor(), "Uno", 201, agentToken);
      await reply(await visitor(), "Due", 201, agentToken);
      expect(JSON.stringify(await reply(await visitor(), "Tre", 429, agentToken))).toContain("rate_limited");
      // A colleague is not held back by it.
      await reply(await visitor(), "Tre", 201, otherAgentToken);
      MAIL_REPLY_LIMITS.personPerHour = limits.personPerHour;
      MAIL_REPLY_LIMITS.organisationPerDay = 4;
      await reply(await visitor(), "Quattro", 201, otherAgentToken);
      expect(JSON.stringify(await reply(await visitor(), "Cinque", 429))).toContain("rate_limited");
      expect(mail.sent).toHaveLength(4);
    } finally {
      Object.assign(MAIL_REPLY_LIMITS, limits);
    }
  });

  /** The mail server holds the first send until `release`, then takes it or fails with `err`; the next sends go through. */
  const holdFirst = (err?: Error) => {
    let release!: () => void;
    let entered!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const inFirst = new Promise<void>((r) => (entered = r));
    let calls = 0;
    const send = mail.send;
    mail.send = async (m: MailMessage) => {
      if (calls++ === 0) {
        entered();
        await held;
        if (err) throw err;
      }
      mail.sent.push(m);
    };
    return { inFirst, release: () => release(), restore: () => (release(), (mail.send = send)) };
  };

  it("sends one e-mail for a retry of the same dialog (same key); while the first is being sent, it says so", async () => {
    const conv = await visitor();
    const hold = holdFirst();
    try {
      const first = reply(conv, "Buongiorno.", 201, agentToken, { key: "dialog-key-0001" });
      await hold.inFirst;
      // Still with the mail server: neither "kept" nor "sent", as it may yet be refused.
      const during = await reply(conv, "Buongiorno.", 409, agentToken, { key: "dialog-key-0001" });
      expect(JSON.stringify(during)).toContain("being_sent");
      hold.release();
      const a = await first;
      const b = await reply(conv, "Buongiorno.", 200, agentToken, { key: "dialog-key-0001" });
      expect(b.id).toBe(a.id);
      expect(b).toMatchObject({ via: "email", viaAddress: VISITOR_MAIL });
      expect(b.viaUncertain).toBeUndefined();
    } finally {
      hold.restore();
    }
    expect(mail.sent).toHaveLength(1);
    expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${conv} AND role = 'assistant'`).toHaveLength(1);
    // Another reply (a new key) is another e-mail.
    await reply(conv, "Ancora.", 201, agentToken, { key: "dialog-key-0002" });
    expect(mail.sent).toHaveLength(2);
  });

  it("tells a retry of the same dialog the reply is being sent, and a refusal then keeps nothing", async () => {
    const conv = await visitor();
    const hold = holdFirst(Object.assign(new Error("550 no"), { responseCode: 550, code: "EENVELOPE" }));
    try {
      const first = reply(conv, "Testo.", 503, agentToken, { key: "retry-key-0001" });
      await hold.inFirst;
      const during = await reply(conv, "Testo.", 409, agentToken, { key: "retry-key-0001" });
      expect(JSON.stringify(during)).toContain("being_sent");
      expect(JSON.stringify(during)).not.toContain("viaUncertain");
      hold.release();
      await first;
    } finally {
      hold.restore();
    }
    expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${conv} AND role = 'assistant'`).toHaveLength(0);
    expect(mail.sent).toHaveLength(0);
    // The same dialog sends it again now.
    await reply(conv, "Testo.", 201, agentToken, { key: "retry-key-0001" });
    expect(mail.sent).toHaveLength(1);
  });

  it("treats a reply left being sent by a stopped server as not confirmed", async () => {
    const conv = await visitor();
    const sent = await reply(conv, "Prima del riavvio.", 201, agentToken, { key: "stale-key-0001" });
    await sql`UPDATE message_authors SET via_state = 'sending' WHERE message_id = ${sent.id}`;
    await sql`UPDATE messages SET created_at = now() - interval '5 minutes' WHERE id = ${sent.id}`;
    expect(await reply(conv, "Prima del riavvio.", 200, agentToken, { key: "stale-key-0001" })).toMatchObject({ id: sent.id, viaUncertain: true });
    const other = await reply(conv, "Prima del riavvio.", 409, agentToken, { key: "stale-key-0002" });
    expect(JSON.stringify(other)).toContain("already_sent");
    expect(JSON.stringify(other)).toContain("uncertain");
    expect(mail.sent).toHaveLength(1);
  });

  it("holds back no other reply of the organization while the mail server is slow", async () => {
    const [one, two] = [await visitor(), await visitor()];
    // The mail server holds the first e-mail until released; the next ones go through.
    let release!: () => void;
    let entered!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const inFirst = new Promise<void>((r) => (entered = r));
    let calls = 0;
    const send = mail.send;
    mail.send = async (m: MailMessage) => {
      if (calls++ === 0) {
        entered();
        await held;
      }
      mail.sent.push(m);
    };
    try {
      const first = reply(one, "Primo.", 201, agentToken, { key: "slow-key-0001" });
      await inFirst;
      const second = await Promise.race([reply(two, "Secondo.", 201, otherAgentToken), new Promise((r) => setTimeout(() => r("stalled"), 3000))]);
      expect(second).not.toBe("stalled");
      // The held one is kept as being sent: a reader sees it may not have gone out.
      const thread = await admin("GET", `/conversations/${one}/messages`, undefined, 200);
      expect(thread.items.find((m: { content: string }) => m.content === "Primo.")).toMatchObject({ via: "email", viaUncertain: true });
      release();
      expect(await first).toMatchObject({ via: "email", viaAddress: VISITOR_MAIL });
    } finally {
      release();
      mail.send = send;
    }
    const after = await admin("GET", `/conversations/${one}/messages`, undefined, 200);
    expect(after.items.find((m: { content: string }) => m.content === "Primo.").viaUncertain).toBeUndefined();
    expect(mail.sent).toHaveLength(2);
  });

  it("keeps an e-mail the mail server did not confirm, marked, and never sends it twice", async () => {
    const conv = await visitor();
    await failing(Object.assign(new Error("Timeout"), { code: "ETIMEDOUT", command: "CONN" }), true, async () => {
      const first = await reply(conv, "Il documento è pronto.", 202, agentToken, { key: "late-key-0001" });
      expect(first).toMatchObject({ via: "email", viaAddress: VISITOR_MAIL, viaUncertain: true });
      // A retry of the same dialog: the kept message, nothing sent.
      const again = await reply(conv, "Il documento è pronto.", 200, agentToken, { key: "late-key-0001" });
      expect(again).toMatchObject({ id: first.id, viaUncertain: true });
    });
    expect(mail.sent).toHaveLength(1);
    const thread = await admin("GET", `/conversations/${conv}/messages`, undefined, 200, agentToken);
    expect(thread.items.filter((m: { via?: string }) => m.via === "email")).toMatchObject([{ viaUncertain: true }]);
  });

  it("does not send the same text to the same address again from another tab", async () => {
    const conv = await visitor();
    const a = await reply(conv, "Buongiorno.", 201, agentToken, { key: "tab-a-key-0001" });
    const b = await reply(conv, "Buongiorno.", 409, agentToken, { key: "tab-b-key-0001" });
    expect(JSON.stringify(b)).toContain("already_sent");
    expect(JSON.stringify(b)).toContain(a.id);
    await reply(conv, "Buongiorno, ancora.", 201, agentToken, { key: "tab-b-key-0002" });
    expect(mail.sent).toHaveLength(2);
  });

  it("sends one e-mail for the same key, and for the same text, from tabs sending at the same moment", async () => {
    const [one, two] = [await visitor(), await visitor()];
    const post = (conv: string, content: string, key: string) =>
      req("POST", `/v1/admin/conversations/${conv}/reply/email`, { token: agentToken, body: { content, to: VISITOR_MAIL, key } });
    const sameKey = await Promise.all([post(one, "Uguale.", "race-key-0001"), post(one, "Uguale.", "race-key-0001"), post(one, "Uguale.", "race-key-0001")]);
    const sameText = await Promise.all([post(two, "Stesso testo.", "race-tab-0001"), post(two, "Stesso testo.", "race-tab-0002"), post(two, "Stesso testo.", "race-tab-0003")]);
    // One sends; a repeat during its send hears it is being sent (409), after it the first's message (200).
    const keyStatuses = sameKey.map((r) => r.status).sort();
    expect(keyStatuses.filter((x) => x === 201)).toHaveLength(1);
    expect(keyStatuses.every((x) => x === 201 || x === 200 || x === 409)).toBe(true);
    expect(sameText.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(mail.sent).toHaveLength(2);
    expect((await sql`SELECT count(*)::int AS n FROM messages WHERE conversation_id IN (${one}, ${two}) AND role = 'assistant'`)[0]!.n).toBe(2);
    // One key per conversation and author, also without the lock.
    const [a] = await sql<{ message_id: string; tenant_id: string }[]>`SELECT message_id, tenant_id FROM message_authors WHERE conversation_id = ${one} AND request_key = 'race-key-0001'`;
    const author = (await sql<{ author_id: string }[]>`SELECT author_id FROM message_authors WHERE message_id = ${a!.message_id}`)[0]!.author_id;
    await expect(
      sql`INSERT INTO message_authors (message_id, conversation_id, tenant_id, author_id, request_key) VALUES (${newId("msg")}, ${one}, ${a!.tenant_id}, ${author}, 'race-key-0001')`,
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("tells another tab the same text is being sent, not that it went, and a refusal then keeps nothing", async () => {
    const conv = await visitor();
    let go!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((r) => (go = r));
    const inSend = new Promise<void>((r) => (entered = r));
    const send = mail.send;
    mail.send = async () => {
      entered();
      await gate;
      throw Object.assign(new Error("550 no"), { responseCode: 550, code: "EENVELOPE" });
    };
    try {
      const a = reply(conv, "Testo unico.", 503, agentToken, { key: "ref-key-0001" });
      await inSend;
      const b = await reply(conv, "Testo unico.", 409, agentToken, { key: "ref-key-0002" });
      expect(JSON.stringify(b)).toContain("being_sent");
      expect(JSON.stringify(b)).not.toContain("already_sent");
      go();
      await a;
    } finally {
      go();
      mail.send = send;
    }
    expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${conv} AND role = 'assistant'`).toHaveLength(0);
    expect(mail.sent).toHaveLength(0);
    // Sent again now, it goes.
    await reply(conv, "Testo unico.", 201, agentToken, { key: "ref-key-0003" });
    expect(mail.sent).toHaveLength(1);
  });

  it("says a same text not confirmed by the mail server may have gone out", async () => {
    const conv = await visitor();
    await failing(Object.assign(new Error("Timeout"), { code: "ETIMEDOUT" }), true, async () => {
      await reply(conv, "Forse partita.", 202, agentToken, { key: "unc-key-0001" });
    });
    const b = await reply(conv, "Forse partita.", 409, agentToken, { key: "unc-key-0002" });
    expect(JSON.stringify(b)).toMatch(/already_sent/);
    expect(JSON.stringify(b)).toContain("uncertain");
    expect(mail.sent).toHaveLength(1);
  });
});
