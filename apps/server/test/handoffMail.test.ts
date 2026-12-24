/**
 * E-mail to the office about requests for a person (1.0.55): the setting through the API (default off, checks, who may
 * change it, the audit, a server without mail), and the rounds that mail: waiting with nobody online, a contact left, a
 * request taken or ended first, the reminder, one e-mail for a burst, restarts and two servers, a mail server that
 * refuses. Nothing the person wrote may reach an e-mail: every text they could have typed carries MARK.
 * Time passes by moving the stored times back. Needs TEST_DATABASE_URL (the schema is dropped and recreated); skipped
 * otherwise.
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
import { newId } from "../src/lib/ids.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { eventOf, GAP_SECONDS, GATHER_SECONDS, mailWaiting, requestLink } from "../src/runs/handoffMail.js";
import { noticeMail, testMail } from "../src/runs/handoffMailTexts.js";
import { createServices } from "../src/services.js";
import { TestMailer } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://www.example.org";
const BASE = "https://assistente.example.org";
const MARK = "ZQX-7f3c-visitor-words";
const HANDOFF = { enabled: true, message: "Un operatore ti risponderà al più presto.", url: null, label: null, confirm: false, waitMinutes: 60 };

describe("e-mail to the office: rules and texts (no database)", () => {
  const now = new Date("2026-12-17T10:00:00Z");
  const ago = (s: number) => new Date(now.getTime() - s * 1000);
  const base = { since: ago(60), outside: false, contact_at: null, first_at: null, mailed_contact_at: null, reminded_at: null };

  it("waits GATHER, then mails a wait only while nobody is online", () => {
    expect(eventOf({ ...base, since: ago(GATHER_SECONDS - 1) }, { now, online: false, reminderMinutes: 15 })).toBeNull();
    expect(eventOf(base, { now, online: false, reminderMinutes: 15 })).toBe("waiting");
    expect(eventOf(base, { now, online: true, reminderMinutes: 15 })).toBeNull();
    expect(eventOf({ ...base, outside: true }, { now, online: false, reminderMinutes: 15 })).toBe("outside");
    // Mailed once: never again.
    expect(eventOf({ ...base, first_at: ago(10) }, { now, online: false, reminderMinutes: 15 })).toBeNull();
  });

  it("mails a contact whoever is online, once per contact", () => {
    const left = ago(GATHER_SECONDS + 1).toISOString();
    expect(eventOf({ ...base, contact_at: left, first_at: ago(50) }, { now, online: true, reminderMinutes: 15 })).toBe("contact");
    expect(eventOf({ ...base, contact_at: ago(5).toISOString() }, { now, online: true, reminderMinutes: 15 })).toBeNull();
    expect(eventOf({ ...base, contact_at: left, mailed_contact_at: left, first_at: ago(50) }, { now, online: true, reminderMinutes: 15 })).toBeNull();
  });

  it("reminds once after the delay, not outside hours, not when off", () => {
    const long = { ...base, since: ago(15 * 60), first_at: ago(14 * 60) };
    expect(eventOf(long, { now, online: true, reminderMinutes: 15 })).toBe("reminder");
    expect(eventOf({ ...long, since: ago(15 * 60 - 1) }, { now, online: true, reminderMinutes: 15 })).toBeNull();
    expect(eventOf({ ...long, reminded_at: ago(1) }, { now, online: false, reminderMinutes: 15 })).toBeNull();
    expect(eventOf({ ...long, outside: true }, { now, online: false, reminderMinutes: 15 })).toBeNull();
    expect(eventOf(long, { now, online: false, reminderMinutes: null })).toBeNull();
  });

  it("says the channel, the time in the hours' zone and the link, in it, en and zh", () => {
    const items = [{ kind: "waiting" as const, channel: "Sportello\nonline", at: new Date("2026-12-17T09:02:00Z"), link: requestLink(BASE, "conv_1") }];
    const it_ = noticeMail({ organisation: "Ufficio", items, timeZone: "Europe/Rome" }, "it");
    expect(it_.subject).toBe("Una persona attende un operatore: Sportello online");
    expect(it_.text).toContain("10:02 (Europe/Rome)");
    expect(it_.text).toContain(`${BASE}/admin/#/inbox?tab=waiting&c=conv_1`);
    expect(noticeMail({ organisation: "Office", items, timeZone: null }, "en").text).toContain("09:02 (UTC)");
    expect(noticeMail({ organisation: "办公室", items, timeZone: null }, "zh").subject).toContain("有人在等待工作人员");
    const two = noticeMail({ organisation: "Ufficio", items: [items[0]!, { ...items[0]!, kind: "contact" }], timeZone: null }, "it");
    expect(two.subject).toBe("Ufficio: 2 richieste di un operatore");
    expect(two.text).toContain("Lasciato alle");
  });

  it("a wait is mailed while nobody who answers is online and available: the texts say so, not that the console is closed (1.0.55)", () => {
    const items = [{ kind: "waiting" as const, channel: "Sportello", at: new Date("2026-12-17T09:02:00Z"), link: requestLink(BASE, "conv_1") }];
    const said = (["it", "en", "zh"] as const).map((l) => [noticeMail({ organisation: "Ufficio", items, timeZone: null }, l).text, testMail("Ufficio", l).text].join("\n"));
    expect(said[0]).toContain("nessuno che può rispondere è collegato e disponibile");
    expect(said[1]).toContain("nobody who answers is online and available");
    expect(said[2]).toContain("没有能回复的人在线并可用");
    for (const text of said) expect(text).not.toMatch(/console aperta|console open|打开控制台/);
  });
});

describe.skipIf(!DB)("e-mail to the office (postgres)", () => {
  let sql: Sql;
  let sql2: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let agentToken: string;
  let agentUserId: string;
  let tenantId: string;
  let widgetId: string;
  const mail = new TestMailer();
  const log = createLogger("silent");

  const req = (method: string, path: string, opts: { token?: string; body?: unknown; origin?: string | null } = {}) =>
    app.request(path, {
      method,
      headers: {
        ...(opts.origin === null ? {} : { origin: ORIGIN }),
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
  const admin = (method: string, path: string, body?: unknown, status?: number, token = adminKey) => json(req(method, `/v1/admin${path}`, { token, body, origin: null }), status);
  const deps = (mailer = mail, db = sql) => ({ sql: db, mailer, log, publicBaseUrl: BASE });
  const round = (mailer = mail, db = sql) => mailWaiting(deps(mailer, db));

  /** A visitor whose request for a person waits, with MARK in everything they wrote. */
  const waiting = async (opts: { contact?: boolean } = {}) => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: `visitor-${Math.random().toString(36).slice(2)}-abcdefghijkl` } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: conv, role: "user", content: `Mi chiamo Mario, ${MARK}`, status: "complete" })}`;
    await sql`UPDATE conversations SET title = ${`Titolo ${MARK}`} WHERE id = ${conv}`;
    await json(req("POST", `/v1/conversations/${conv}/handoff`, { token, body: { reason: `Motivo ${MARK}` } }), 200);
    if (opts.contact) await json(req("POST", `/v1/conversations/${conv}/handoff/contact`, { token, body: { email: "mario.zqx7f3c@example.org", phone: "+39 06 7777 3333", message: `Messaggio ${MARK}` } }), 200);
    return conv;
  };
  /** `seconds` pass for every stored time these rounds read. */
  const pass = async (seconds: number) => {
    const d = `${seconds} seconds`;
    await sql`UPDATE conversations SET handoff_at = handoff_at - ${d}::interval, handoff_asked_at = handoff_asked_at - ${d}::interval,
      handoff_notified_at = handoff_notified_at - ${d}::interval,
      handoff_contact = CASE WHEN handoff_contact IS NULL THEN NULL ELSE jsonb_set(handoff_contact, '{at}', to_jsonb(to_char(((handoff_contact->>'at')::timestamptz - ${d}::interval) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) END
      WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL`;
    await sql`UPDATE handoff_mail_sent SET requested_at = requested_at - ${d}::interval, first_at = first_at - ${d}::interval, reminded_at = reminded_at - ${d}::interval,
      contact_at = to_char((contact_at::timestamptz - ${d}::interval) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE tenant_id = ${tenantId}`;
    await sql`UPDATE handoff_mail_settings SET since = since - ${d}::interval, last_sent_at = last_sent_at - ${d}::interval WHERE tenant_id = ${tenantId}`;
  };
  const online = (on: boolean) => sql`UPDATE console_sessions SET last_seen_at = ${on ? sql`now()` : sql`now() - interval '1 hour'`} WHERE user_id = ${agentUserId}`;
  const setAddresses = (addresses: string[], extra: Record<string, unknown> = {}) => admin("PUT", "/handoff-mail", { addresses, ...extra }, 200);
  const closeAll = () => sql`UPDATE conversations SET handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
  /** No visitor text in any field of any e-mail sent. */
  const clean = () => {
    for (const m of mail.sent) {
      const all = JSON.stringify(m);
      expect(all).not.toContain(MARK);
      expect(all).not.toContain("zqx7f3c");
      expect(all).not.toContain("7777");
      expect(all).not.toContain("Mario");
    }
  };

  beforeAll(async () => {
    sql = createSql(DB!, 8);
    sql2 = createSql(DB!, 4);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const c = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", DEFAULT_DAILY_TOKEN_BUDGET: "0", PUBLIC_BASE_URL: BASE, DEFAULT_LANGUAGE: "it" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"], quotes: ["extractive"] } });
    s = createServices(c, { sql, log, models, mailer: mail });
    app = createApp(s);
    tenantId = await createTenant(sql, "Ufficio di prova");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    const user = await createUser(sql, tenantId, { email: "agent@example.org", name: "Operatore", role: "agent" });
    agentUserId = user!.id;
    agentToken = (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
    const src = await admin("POST", "/sources", { name: "Servizi", type: "manual" }, 201);
    const a = await admin("POST", "/assistants", { name: "Assistente", sourceIds: [src.id], mainLanguage: "it", modelAlias: "standard", handoff: HANDOFF }, 201);
    const w = await admin("POST", "/widgets", { assistantId: a.id, name: "Sportello online", allowedOrigins: [ORIGIN], defaultLocale: "it", features: { feedback: true, sources: true, history: true, contactForm: true } }, 201);
    widgetId = w.widget.id;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql2.end({ timeout: 5 });
      await sql.end({ timeout: 5 });
    }
  });

  beforeEach(async () => {
    await closeAll();
    await online(false);
    mail.sent = [];
    mail.fail = false;
    await sql`UPDATE handoff_mail_settings SET last_sent_at = NULL WHERE tenant_id = ${tenantId}`;
  });

  it("is off by default: no address, nothing sent for a waiting request", async () => {
    expect(await admin("GET", "/handoff-mail", undefined, 200)).toEqual({ addresses: [], reminderMinutes: 15, mailConfigured: true });
    await waiting();
    await pass(GATHER_SECONDS + 5);
    expect(await round()).toBe(0);
    expect(mail.sent).toHaveLength(0);
    expect(await sql`SELECT 1 FROM handoff_mail_sent`).toHaveLength(0);
  });

  it("checks the addresses: e-mail addresses, at most 10, lower case, each once", async () => {
    expect(JSON.stringify(await admin("PUT", "/handoff-mail", { addresses: ["not an address"] }, 400))).toContain("office_email");
    await admin("PUT", "/handoff-mail", { addresses: Array.from({ length: 11 }, (_, i) => `u${i}@example.org`) }, 400);
    await admin("PUT", "/handoff-mail", { addresses: ["a@example.org"], reminderMinutes: 2 }, 400);
    const saved = await setAddresses([" Ufficio@Example.org ", "ufficio@example.org", "sportello@example.org"]);
    expect(saved).toEqual({ addresses: ["ufficio@example.org", "sportello@example.org"], reminderMinutes: 15, mailConfigured: true });
    // The reminder is kept when omitted, and may be off.
    expect((await setAddresses(["ufficio@example.org"], { reminderMinutes: null })).reminderMinutes).toBeNull();
    expect((await setAddresses(["ufficio@example.org"])).reminderMinutes).toBeNull();
    expect((await setAddresses(["ufficio@example.org"], { reminderMinutes: 30 })).reminderMinutes).toBe(30);
  });

  it("is read by every role and changed only by those who change settings; audited", async () => {
    await setAddresses(["ufficio@example.org"], { reminderMinutes: 15 });
    expect((await admin("GET", "/handoff-mail", undefined, 200, agentToken)).addresses).toEqual(["ufficio@example.org"]);
    expect(JSON.stringify(await admin("PUT", "/handoff-mail", { addresses: ["altro@example.org"] }, 403, agentToken))).toContain("config:write");
    await admin("POST", "/handoff-mail/test", undefined, 403, agentToken);
    expect((await admin("GET", "/handoff-mail", undefined, 200)).addresses).toEqual(["ufficio@example.org"]);
    const audit = await sql<{ action: string; changes: any }[]>`SELECT action, changes FROM audit_log WHERE tenant_id = ${tenantId} AND action LIKE 'handoff-mail.%' ORDER BY at DESC, id DESC`;
    expect(audit[0]).toMatchObject({ action: "handoff-mail.upsert", changes: { addresses: ["ufficio@example.org"], reminderMinutes: 15 } });
    await admin("POST", "/handoff-mail/test", undefined, 200);
    const [t] = await sql<{ action: string }[]>`SELECT action FROM audit_log WHERE tenant_id = ${tenantId} ORDER BY at DESC, id DESC LIMIT 1`;
    expect(t!.action).toBe("handoff-mail.test");
  });

  it("sends the test e-mail to each saved address, never to one only typed", async () => {
    await setAddresses(["ufficio@example.org", "sportello@example.org"]);
    expect(await admin("POST", "/handoff-mail/test", { addresses: ["intruso@example.org"] }, 200)).toEqual({ sent: 2, failed: 0 });
    expect(mail.sent.map((m) => m.to).sort()).toEqual(["sportello@example.org", "ufficio@example.org"]);
    expect(mail.sent[0]!.subject).toContain("Ufficio di prova");
    mail.fail = true;
    expect(await admin("POST", "/handoff-mail/test", undefined, 200)).toEqual({ sent: 0, failed: 2 });
    await setAddresses([]);
    mail.fail = false;
    expect(JSON.stringify(await admin("POST", "/handoff-mail/test", undefined, 409))).toContain("no_addresses");
  });

  it("mails the office once when someone waits and nobody is online, without what they wrote", async () => {
    await setAddresses(["ufficio@example.org", "sportello@example.org"]);
    const conv = await waiting();
    // Not before GATHER: a request taken at once sends nothing.
    expect(await round()).toBe(0);
    await pass(GATHER_SECONDS + 1);
    expect(await round()).toBe(2);
    expect(mail.sent.map((m) => m.to).sort()).toEqual(["sportello@example.org", "ufficio@example.org"]);
    const [m] = mail.sent;
    expect(m!.subject).toBe("Una persona attende un operatore: Sportello online");
    expect(m!.text).toContain(`${BASE}/admin/#/inbox?tab=waiting&c=${conv}`);
    expect(m!.text).toContain("Ufficio di prova");
    clean();
    // A restart (another round, from nothing in memory) sends nothing more, even after the gap.
    await pass(GAP_SECONDS + 1);
    expect(await round()).toBe(0);
    expect(mail.sent).toHaveLength(2);
  });

  it("names the console while the organization still has the first setup's name: the test e-mail and the notice", async () => {
    await sql`UPDATE tenants SET name = 'Default' WHERE id = ${tenantId}`;
    try {
      await setAddresses(["ufficio@example.org"]);
      expect(await admin("POST", "/handoff-mail/test", undefined, 200)).toEqual({ sent: 1, failed: 0 });
      await waiting();
      await pass(GATHER_SECONDS + 1);
      expect(await round()).toBe(1);
      expect(mail.sent).toHaveLength(2);
      for (const m of mail.sent) {
        expect(`${m.subject}\n${m.text}`).toContain("M-AI-A");
        expect(`${m.subject}\n${m.text}`).not.toContain("Default");
      }
    } finally {
      await sql`UPDATE tenants SET name = 'Ufficio di prova' WHERE id = ${tenantId}`;
      // This file's visitors share one address: this one does not count towards its hourly limit for the tests after.
      await sql`DELETE FROM rate_limits`;
    }
  });

  it("sends nothing while someone who answers has the console open", async () => {
    await setAddresses(["ufficio@example.org"]);
    await online(true);
    await waiting();
    await pass(GATHER_SECONDS + 1);
    expect(await round()).toBe(0);
    // They close the console with the request still waiting: now the office is told.
    await online(false);
    expect(await round()).toBe(1);
    clean();
  });

  it("sends nothing for a request taken, handed back or closed before its e-mail", async () => {
    await setAddresses(["ufficio@example.org"]);
    const taken = await waiting();
    const released = await waiting();
    const closed = await waiting();
    await admin("POST", `/conversations/${taken}/assign`, {}, 200);
    await admin("POST", `/conversations/${released}/assign`, {}, 200);
    await admin("POST", `/conversations/${released}/release`, {}, 200);
    await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE id = ${closed}`;
    await pass(GATHER_SECONDS + 1);
    expect(await round()).toBe(0);
    expect(mail.sent).toHaveLength(0);
  });

  it("puts a burst of requests in one e-mail, and the next waits the gap", async () => {
    await setAddresses(["ufficio@example.org"]);
    await waiting();
    await waiting();
    await waiting();
    await pass(GATHER_SECONDS + 1);
    expect(await round()).toBe(1);
    expect(mail.sent[0]!.subject).toBe("Ufficio di prova: 3 richieste di un operatore");
    expect(mail.sent[0]!.text.match(/\/admin\/#\/inbox\?tab=waiting&c=/g)).toHaveLength(3);
    const later = await waiting();
    await pass(GATHER_SECONDS + 1);
    // Within the gap: nothing yet.
    expect(await round()).toBe(0);
    await pass(GAP_SECONDS);
    expect(await round()).toBe(1);
    expect(mail.sent[1]!.text).toContain(later);
    clean();
  });

  it("mails a contact left, whoever is online, without the contact", async () => {
    await setAddresses(["ufficio@example.org"]);
    await online(true);
    const conv = await waiting({ contact: true });
    await pass(GATHER_SECONDS + 1);
    expect(await round()).toBe(1);
    expect(mail.sent[0]!.subject).toBe("Una persona ha lasciato un contatto: Sportello online");
    expect(mail.sent[0]!.text).toContain(conv);
    clean();
    await pass(GAP_SECONDS + 1);
    expect(await round()).toBe(0);
  });

  it("reminds once when nobody has taken the request", async () => {
    await setAddresses(["ufficio@example.org"], { reminderMinutes: 15 });
    await waiting();
    await pass(GATHER_SECONDS + 1);
    expect(await round()).toBe(1);
    await pass(10 * 60);
    expect(await round()).toBe(0);
    await pass(5 * 60);
    expect(await round()).toBe(1);
    expect(mail.sent[1]!.subject).toBe("Ancora in attesa di un operatore: Sportello online");
    await pass(60 * 60);
    expect(await round()).toBe(0);
    expect(mail.sent).toHaveLength(2);
    clean();
  });

  it("sends no reminder with the reminder off", async () => {
    await setAddresses(["ufficio@example.org"], { reminderMinutes: null });
    await waiting();
    await pass(GATHER_SECONDS + 1);
    expect(await round()).toBe(1);
    await pass(4 * 60 * 60);
    expect(await round()).toBe(0);
  });

  it("does not mail about requests that waited before the first address was saved", async () => {
    await setAddresses([]);
    await waiting();
    await pass(GATHER_SECONDS + 1);
    await setAddresses(["ufficio@example.org"]);
    expect(await round()).toBe(0);
  });

  it("two servers at once send one e-mail", async () => {
    await setAddresses(["ufficio@example.org"]);
    await waiting();
    await pass(GATHER_SECONDS + 1);
    mail.holding = true;
    // Both rounds read the organization's row before either records anything: what they record waits for this lock.
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    let locked!: () => void;
    const holding = new Promise<void>((r) => (locked = r));
    const holder = sql.begin(async (tx) => {
      await tx`LOCK TABLE handoff_mail_sent IN SHARE ROW EXCLUSIVE MODE`;
      locked();
      await gate;
    });
    await holding;
    const both = Promise.all([round(mail, sql), round(mail, sql2)]);
    const stopped = async () =>
      Number((await sql2`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%INSERT INTO handoff_mail_sent%'`)[0]!.n);
    for (let i = 0; i < 100 && (await stopped()) === 0; i++) await new Promise((r) => setTimeout(r, 50));
    expect(await stopped()).toBe(1);
    // The other round has had time to read the row too (and, without the row's lock, to stop at the same insert).
    await new Promise((r) => setTimeout(r, 500));
    open();
    await holder;
    await new Promise((r) => setTimeout(r, 200));
    mail.release();
    const [a, b] = await both;
    expect(a + b).toBe(1);
    expect(mail.sent).toHaveLength(1);
  });

  it("a mail server that refuses every address: tried again after the gap", async () => {
    await setAddresses(["ufficio@example.org"]);
    await waiting();
    await pass(GATHER_SECONDS + 1);
    mail.fail = true;
    expect(await round()).toBe(0);
    mail.fail = false;
    expect(await round()).toBe(0);
    await pass(GAP_SECONDS + 1);
    expect(await round()).toBe(1);
  });

  it("without mail on the server: the addresses are kept, the page is told, nothing is sent", async () => {
    const none = new TestMailer(false);
    const c = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", DEFAULT_LANGUAGE: "it" });
    const s2 = createServices(c, { sql, log, models: s.models, mailer: none });
    const app2 = createApp(s2);
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await app2.request(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${adminKey}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: await r.json() };
    };
    const saved = await call("PUT", "/handoff-mail", { addresses: ["ufficio@example.org"] });
    expect(saved).toMatchObject({ status: 200, body: { addresses: ["ufficio@example.org"], mailConfigured: false } });
    const test = await call("POST", "/handoff-mail/test");
    expect(test.status).toBe(409);
    expect(JSON.stringify(test.body)).toContain("mail_not_configured");
    const conv = await waiting();
    await pass(GATHER_SECONDS + 1);
    expect(await round(none)).toBe(0);
    expect(none.sent).toHaveLength(0);
    // Nothing recorded either: the request is mailed about once the server has mail.
    expect(await sql`SELECT 1 FROM handoff_mail_sent WHERE conversation_id = ${conv}`).toHaveLength(0);
    expect((await sql<{ last_sent_at: Date | null }[]>`SELECT last_sent_at FROM handoff_mail_settings WHERE tenant_id = ${tenantId}`)[0]!.last_sent_at).toBeNull();
    await s2.executor.shutdown(1000);
  });

  it("mails nothing for a suspended organization", async () => {
    await setAddresses(["ufficio@example.org"]);
    await waiting();
    await pass(GATHER_SECONDS + 1);
    await sql`UPDATE tenants SET status = 'suspended' WHERE id = ${tenantId}`;
    try {
      expect(await round()).toBe(0);
      expect(mail.sent).toHaveLength(0);
    } finally {
      await sql`UPDATE tenants SET status = 'active' WHERE id = ${tenantId}`;
    }
    expect(await round()).toBe(1);
  });

  it("checks the gap again under the lock: a round that found the organization due before another server mailed sends nothing", async () => {
    await setAddresses(["ufficio@example.org"]);
    await waiting();
    await pass(GATHER_SECONDS + 1);
    // This round reads which organizations are due, then waits here, before it takes the organization's row.
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    let read!: () => void;
    const hasRead = new Promise<void>((r) => (read = r));
    let first = true;
    const slow = new Proxy(sql, {
      apply(target, self, args: unknown[]) {
        if (!first) return Reflect.apply(target, self, args);
        first = false;
        return (async () => {
          const rows = await Reflect.apply(target, self, args);
          read();
          await gate;
          return rows;
        })();
      },
    });
    const late = round(mail, slow);
    await hasRead;
    // Another server mails meanwhile; then a new request is ready to mail.
    expect(await round()).toBe(1);
    const next = await waiting();
    const d = `${GATHER_SECONDS + 1} seconds`;
    await sql`UPDATE conversations SET handoff_at = handoff_at - ${d}::interval, handoff_asked_at = handoff_asked_at - ${d}::interval WHERE id = ${next}`;
    open();
    expect(await late).toBe(0);
    expect(mail.sent).toHaveLength(1);
  });

  it("mails a group's request to the group's own address when it has one, the others to the office", async () => {
    await setAddresses(["ufficio@example.org"]);
    const team = await admin("POST", "/teams", { name: "Tributi", description: "Tasse e tributi locali", hours: null, contacts: { url: null, phone: null, email: "Tributi@Example.org" }, memberIds: [] }, 201);
    const plain = await admin("POST", "/teams", { name: "Anagrafe", description: "Certificati e residenza", hours: null, contacts: { url: null, phone: null, email: null }, memberIds: [] }, 201);
    try {
      const a = await waiting();
      const b = await waiting();
      const c = await waiting();
      await sql`UPDATE conversations SET team_id = ${team.id} WHERE id = ${a}`;
      await sql`UPDATE conversations SET team_id = ${plain.id} WHERE id = ${b}`;
      await pass(GATHER_SECONDS + 1);
      expect(await round()).toBe(2);
      const to = Object.fromEntries(mail.sent.map((m) => [m.to, m.text]));
      expect(Object.keys(to).sort()).toEqual(["tributi@example.org", "ufficio@example.org"]);
      expect(to["tributi@example.org"]).toContain(`c=${a}`);
      expect(to["tributi@example.org"]).not.toContain(`c=${b}`);
      expect(to["ufficio@example.org"]).toContain(`c=${b}`);
      expect(to["ufficio@example.org"]).toContain(`c=${c}`);
      expect(to["ufficio@example.org"]).not.toContain(`c=${a}`);
      clean();
    } finally {
      await closeAll();
      await admin("DELETE", `/teams/${team.id}`, undefined, 204);
      await admin("DELETE", `/teams/${plain.id}`, undefined, 204);
    }
  });

  it("a group's request waits for the group: someone of another group online does not count", async () => {
    await setAddresses(["ufficio@example.org"]);
    const other = await createUser(sql, tenantId, { email: `altro-${Math.random().toString(36).slice(2, 8)}@example.org`, name: "Altro", role: "agent" });
    await redeemLoginCode(sql, await createLoginCode(sql, other!.id), 1, { ip: null, userAgent: null });
    const team = await admin("POST", "/teams", { name: "Tributi", description: "", hours: null, contacts: { url: null, phone: null, email: null }, memberIds: [agentUserId] }, 201);
    try {
      const conv = await waiting();
      await sql`UPDATE conversations SET team_id = ${team.id} WHERE id = ${conv}`;
      await pass(GATHER_SECONDS + 1);
      // The other person is online, the group's member is not: the office is told.
      await sql`UPDATE console_sessions SET last_seen_at = now() WHERE user_id = ${other!.id}`;
      expect(await round()).toBe(1);
      await closeAll();
      mail.sent = [];
      await pass(GAP_SECONDS + 1);
      // The group's member online: nothing.
      const two = await waiting();
      await sql`UPDATE conversations SET team_id = ${team.id} WHERE id = ${two}`;
      await online(true);
      await pass(GATHER_SECONDS + 1);
      expect(await round()).toBe(0);
    } finally {
      await sql`UPDATE console_sessions SET last_seen_at = now() - interval '1 hour' WHERE user_id = ${other!.id}`;
      await closeAll();
      await admin("DELETE", `/teams/${team.id}`, undefined, 204);
    }
  });

  it("counts only people who may answer on the request's site, for a general request and a group's (the alerts' rule)", async () => {
    await setAddresses(["ufficio@example.org"]);
    const a = await admin("POST", "/assistants", { name: "Altro sito", mainLanguage: "it", modelAlias: "standard", handoff: HANDOFF }, 201);
    const elsewhere = (await admin("POST", "/widgets", { assistantId: a.id, name: "Altro sportello", allowedOrigins: [ORIGIN], defaultLocale: "it" }, 201)).widget.id as string;
    const team = await admin("POST", "/teams", { name: "Tributi", description: "", hours: null, contacts: { url: null, phone: null, email: null }, memberIds: [agentUserId] }, 201);
    // The only person online may answer only on the other site.
    await sql`UPDATE console_users SET widget_scope = ${[elsewhere]} WHERE id = ${agentUserId}`;
    await online(true);
    const next = async () => {
      await closeAll();
      mail.sent = [];
      await pass(GAP_SECONDS + 1);
    };
    try {
      // A general request here: nobody who may answer it is there, so the office is told.
      await waiting();
      await pass(GATHER_SECONDS + 1);
      expect(await round()).toBe(1);
      await next();
      // A group's request here, its member online for the other site only: told too.
      const two = await waiting();
      await sql`UPDATE conversations SET team_id = ${team.id} WHERE id = ${two}`;
      await pass(GATHER_SECONDS + 1);
      expect(await round()).toBe(1);
      await next();
      // She may answer here too: nothing, for either.
      await sql`UPDATE console_users SET widget_scope = ${[widgetId, elsewhere]} WHERE id = ${agentUserId}`;
      await waiting();
      const four = await waiting();
      await sql`UPDATE conversations SET team_id = ${team.id} WHERE id = ${four}`;
      await pass(GATHER_SECONDS + 1);
      expect(await round()).toBe(0);
    } finally {
      await sql`UPDATE console_users SET widget_scope = NULL WHERE id = ${agentUserId}`;
      await online(false);
      await closeAll();
      await admin("DELETE", `/teams/${team.id}`, undefined, 204);
    }
  });
});
