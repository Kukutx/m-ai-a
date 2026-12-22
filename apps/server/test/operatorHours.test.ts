/**
 * Operator hours (1.0.49) through the API: reading and saving them (roles, checks, audit), the state in the widget's
 * public config, and a request for a person outside them (contact mode: nothing recorded or sent; message mode:
 * recorded without a limit, marked, the webhook says so) or within them. Without hours everything is as before.
 * Needs TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { handoffResult } from "../src/runs/tools.js";
import { messages } from "../src/i18n/messages.js";
import { createServices } from "../src/services.js";

// The texts on hours in the formal form of address marked «Lei» (1.0.55), whatever the language files have: a request
// of an assistant set to the formal form shows the mark only when its texts are read in that form.
vi.mock("../src/i18n/messages.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/i18n/messages.js")>();
  const formal = { handoffRecorded: "«Lei» {when}.", handoffUnavailable: "«Lei» nessuno.", handoffRecordedSoon: "«Lei» presto.", availableNow: "«Lei» ora." };
  return { ...real, messages: (...a: Parameters<typeof real.messages>) => (a[1] === "formal" ? { ...real.messages(...a), ...formal } : real.messages(...a)) };
});

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://www.comune.example";
const HANDOFF = { enabled: true, message: "Un operatore ti risponderà al più presto.", url: "https://www.comune.example/contatti", label: null, confirm: false };
const ALL_DAY = [{ from: "00:00", to: "24:00" }];

/** A day `days` from today (UTC), YYYY-MM-DD. */
const dayAhead = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
/** Closed now: open only from 09:00 to 10:00 (UTC) in three days. */
const closedNow = (outsideHours: "contact" | "message", extra: Record<string, unknown> = {}) => ({
  timeZone: "UTC",
  weekly: {},
  exceptions: [{ date: dayAhead(3), ranges: [{ from: "09:00", to: "10:00" }] }],
  outsideHours,
  ...extra,
});
const openNow = { timeZone: "UTC", weekly: { mon: ALL_DAY, tue: ALL_DAY, wed: ALL_DAY, thu: ALL_DAY, fri: ALL_DAY, sat: ALL_DAY, sun: ALL_DAY } };

describe.skipIf(!DB)("operator hours (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let agentToken: string;
  let tenantId: string;
  let widgetId: string;
  let assistantId: string;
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
  const setHours = (hours: unknown) => admin("PUT", "/operator-hours", { hours }, 200);
  const visitor = async () => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: `visitor-${Math.random().toString(36).slice(2)}-abcdefghijkl` } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    return { token, conv };
  };
  const handoff = (v: { token: string; conv: string }) => json(req("POST", `/v1/conversations/${v.conv}/handoff`, { token: v.token, body: {} }), 200);
  const config = () => json(req("GET", `/v1/widgets/${widgetId}/config`), 200);
  const requested = async (conv: string) =>
    (await sql<{ body: string }[]>`SELECT payload->>'body' AS body FROM jobs WHERE type = 'deliver_webhook' ORDER BY created_at, id`)
      .map((x) => JSON.parse(x.body) as { type: string; data: Record<string, any> })
      .filter((b) => b.type === "handoff.requested" && b.data.conversation.id === conv);
  const row = async (conv: string) =>
    (await sql<{ handoff_at: Date | null; handoff_outside_at: Date | null }[]>`SELECT handoff_at, handoff_outside_at FROM conversations WHERE id = ${conv}`)[0]!;

  beforeAll(async () => {
    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const c = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", DEFAULT_DAILY_TOKEN_BUDGET: "0" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"], quotes: ["extractive"] } });
    s = createServices(c, { sql, log, models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    const user = await createUser(sql, tenantId, { email: "agent@comune.example", name: "Operatore", role: "agent" });
    agentToken = (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
    await admin("POST", "/webhooks", { url: "https://hooks.example.com/m-ai-a", events: ["handoff.requested"] }, 201);
    const src = await admin("POST", "/sources", { name: "Servizi", type: "manual" }, 201);
    const a = await admin("POST", "/assistants", { name: "Assistente", sourceIds: [src.id], mainLanguage: "it", modelAlias: "standard", handoff: HANDOFF }, 201);
    const w = await admin("POST", "/widgets", { assistantId: a.id, name: "Sito", allowedOrigins: [ORIGIN], defaultLocale: "it" }, 201);
    widgetId = w.widget.id;
    assistantId = a.id;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("without hours: always open, and the config and the request are as before", async () => {
    expect(await admin("GET", "/operator-hours", undefined, 200)).toEqual({ hours: null, status: null, visitors: null });
    const cfg = await config();
    expect(cfg.handoff).not.toHaveProperty("availability");
    expect(cfg.languages.it).not.toHaveProperty("availability");
    const v = await visitor();
    const r = await handoff(v);
    expect(r).not.toHaveProperty("recorded");
    expect(r).not.toHaveProperty("available");
    expect(r).not.toHaveProperty("opensAt");
    expect(r.message).toBe(HANDOFF.message);
    expect((await row(v.conv)).handoff_at).not.toBeNull();
    const [hook] = await requested(v.conv);
    expect(hook!.data).not.toHaveProperty("outsideHours");
  });

  it("checks the schedule: reasons with their path; unknown keys refused", async () => {
    const bad = await admin("PUT", "/operator-hours", { hours: { timeZone: "Europe/Rome", weekly: { mon: [{ from: "17:00", to: "09:00" }] } } }, 400);
    expect(JSON.stringify(bad)).toContain("hours_order");
    const zone = await admin("PUT", "/operator-hours", { hours: { timeZone: "Europe/Roma", weekly: { mon: ALL_DAY } } }, 400);
    expect(JSON.stringify(zone)).toContain("time_zone");
    const never = await admin("PUT", "/operator-hours", { hours: { timeZone: "Europe/Rome", weekly: {} } }, 400);
    expect(JSON.stringify(never)).toContain("hours_never_open");
    await admin("PUT", "/operator-hours", { hours: { ...openNow, extra: true } }, 400);
    expect((await admin("GET", "/operator-hours", undefined, 200)).hours).toBeNull();
  });

  it("agents read the hours, only config:write saves them; a save is audited", async () => {
    await setHours(openNow);
    const seen = await admin("GET", "/operator-hours", undefined, 200, agentToken);
    expect(seen.status).toEqual({ open: true, opensAt: null, closesAt: null });
    await admin("PUT", "/operator-hours", { hours: null }, 403, agentToken);
    const audit = await admin("GET", "/audit-log?limit=20", undefined, 200);
    expect(audit.items.some((e: { action: string }) => e.action === "operator-hours.upsert")).toBe(true);
  });

  it("open now: the config says so per language; a request is passed on with available", async () => {
    await setHours(openNow);
    const cfg = await config();
    expect(cfg.handoff.availability).toEqual({ open: true, opensAt: null, closesAt: null, recorded: true });
    expect(cfg.languages.it.availability).toBe("Una persona del team è disponibile ora.");
    const v = await visitor();
    const r = await handoff(v);
    expect(r).toMatchObject({ recorded: true, available: true, opensAt: null, message: HANDOFF.message });
    expect(r.expiresAt).not.toBeNull();
    expect(await row(v.conv)).toMatchObject({ handoff_outside_at: null });
    const [hook] = await requested(v.conv);
    expect(hook!.data).toMatchObject({ outsideHours: false, opensAt: null });
  });

  it("closed, contact mode: nothing recorded or sent; the visitor reads when the team is back", async () => {
    const view = await setHours(closedNow("contact"));
    const opensAt = `${dayAhead(3)}T09:00:00.000Z`;
    expect(view.status).toEqual({ open: false, opensAt, closesAt: null });
    const cfg = await config();
    // Nothing reaches the team now (1.0.54): the widget offers no request.
    expect(cfg.handoff.availability).toEqual({ open: false, opensAt, closesAt: null, recorded: false });
    expect(cfg.languages.it.availability).toMatch(/^Il team torna .+ alle 9:00\.$/);
    const v = await visitor();
    const r = await handoff(v);
    expect(r).toMatchObject({ recorded: false, available: false, opensAt, url: HANDOFF.url, expiresAt: null });
    expect(r.message).toMatch(/^Al momento non c'è nessuno del team disponibile\. Il team torna .+ alle 9:00\.$/);
    expect(await row(v.conv)).toEqual({ handoff_at: null, handoff_outside_at: null });
    expect(await requested(v.conv)).toEqual([]);
    // The model is told the request was not passed on.
    expect(handoffResult(r, "Italian")).toContain("NOT passed on");
  });

  it("closed, contact mode: the admin's own text, in the visitor's language when written", async () => {
    await setHours(closedNow("contact", { message: "L'ufficio è chiuso. Chiami lo 035 123456.", messages: { en: "The office is closed." } }));
    const r = await handoff(await visitor());
    expect(r.message).toBe("L'ufficio è chiuso. Chiami lo 035 123456.");
  });

  it("closed, message mode: recorded without a limit, marked, the webhook and the Inbox say so", async () => {
    await setHours(closedNow("message"));
    const opensAt = `${dayAhead(3)}T09:00:00.000Z`;
    const v = await visitor();
    const r = await handoff(v);
    expect(r).toMatchObject({ recorded: true, available: false, opensAt, expiresAt: null });
    expect(r.message).toMatch(/^Ho inoltrato la richiesta al team\. .+\. Il team torna .+ alle 9:00: la risposta arriverà qui\.$/);
    const stored = await row(v.conv);
    expect(stored.handoff_at).not.toBeNull();
    expect(stored.handoff_outside_at).not.toBeNull();
    const [hook] = await requested(v.conv);
    expect(hook!.data).toMatchObject({ outsideHours: true, opensAt });
    const inbox = await admin("GET", `/conversations/${v.conv}`, undefined, 200);
    expect(inbox.handoffOutsideHours).toBe(true);
    expect(handoffResult(r, "Italian")).toContain("do not promise a quick reply");
    // Asked again: one request, the team is not notified twice.
    await handoff(v);
    expect(await requested(v.conv)).toHaveLength(1);
  });

  it("with handoff off, the config has no availability", async () => {
    await setHours(openNow);
    await admin("PATCH", `/assistants/${assistantId}`, { handoff: { ...HANDOFF, enabled: false } }, 200);
    const cfg = await config();
    expect(cfg.handoff).not.toHaveProperty("availability");
    expect(cfg.languages.it).not.toHaveProperty("availability");
    await admin("PATCH", `/assistants/${assistantId}`, { handoff: HANDOFF }, 200);
    await setHours(null);
  });

  it("a request outside the hours or with nobody online: the texts in the assistant's form of address (1.0.55)", async () => {
    const current = await admin("GET", `/assistants/${assistantId}`, undefined, 200);
    await admin("PATCH", `/assistants/${assistantId}`, { style: { ...current.style, address: "formal" } }, 200);
    try {
      // The start screen's line too (the config), with someone online.
      await setHours(openNow);
      await admin("GET", "/operator-hours", undefined, 200, agentToken);
      expect((await config()).languages.it.availability).toBe("«Lei» ora.");
      await setHours(closedNow("message"));
      expect((await handoff(await visitor())).message).toMatch(/^«Lei» .+ alle 9:00\.$/);
      await setHours(closedNow("contact"));
      expect((await handoff(await visitor())).message).toMatch(/^«Lei» nessuno\. Il team torna .+ alle 9:00\.$/);
      // Within the hours, nobody online (the agent's session used long ago), then online again.
      await setHours(openNow);
      await sql`UPDATE console_sessions SET last_seen_at = now() - interval '10 minutes'`;
      expect((await handoff(await visitor())).message).toBe("«Lei» presto.");
    } finally {
      await admin("GET", "/operator-hours", undefined, 200, agentToken);
      await admin("PATCH", `/assistants/${assistantId}`, { style: { ...current.style, address: "default" } }, 200);
      await setHours(null);
    }
    // The default form: the usual texts, as before.
    await setHours(closedNow("message"));
    expect((await handoff(await visitor())).message).toMatch(/^Ho inoltrato la tua richiesta al team\./);
    await setHours(null);
  });

  // Last: it signs the only console user out.
  it("within the hours, available only while someone who answers in the Inbox is online; signed out: not available", async () => {
    await setHours(openNow);
    // The agent's session was used just now (signed in for these tests).
    expect((await config()).handoff.availability).toMatchObject({ open: true });
    // Online for 3 minutes after the last use: 2 minutes ago yes, 4 minutes ago no.
    await sql`UPDATE console_sessions SET last_seen_at = now() - interval '2 minutes'`;
    expect((await config()).handoff.availability).toMatchObject({ open: true });
    await sql`UPDATE console_sessions SET last_seen_at = now() - interval '4 minutes'`;
    expect((await config()).handoff.availability).toMatchObject({ open: false });
    // Used long ago (a tab left open on another page, a closed browser): not online.
    await sql`UPDATE console_sessions SET last_seen_at = now() - interval '10 minutes'`;
    let cfg = await config();
    expect(cfg.handoff.availability).toEqual({ open: false, opensAt: null, closesAt: null, recorded: true });
    expect(cfg.languages.it.availability).toBe("Al momento non c'è nessuno del team disponibile.");
    // Any console request marks it as used again (the Inbox asks every few seconds).
    await admin("GET", "/operator-hours", undefined, 200, agentToken);
    expect((await config()).handoff.availability).toMatchObject({ open: true });
    // A role that does not answer in the Inbox does not count.
    await sql`UPDATE console_users SET role = 'viewer' WHERE email = 'agent@comune.example'`;
    expect((await config()).handoff.availability).toMatchObject({ open: false });
    await sql`UPDATE console_users SET role = 'agent' WHERE email = 'agent@comune.example'`;
    expect((await config()).handoff.availability).toMatchObject({ open: true });
    // The last one signs out: at once nobody is available; the public config says only that, never who.
    await json(req("POST", "/v1/admin/logout", { token: agentToken, origin: null }), 204);
    cfg = await config();
    expect(cfg.handoff.availability).toEqual({ open: false, opensAt: null, closesAt: null, recorded: true });
    expect(JSON.stringify(cfg)).not.toMatch(/Operatore|agent@/);
    // A request is still taken, with no limit on its wait (it waits in the Inbox for someone to come); the visitor reads
    // that it was passed on and nobody is there now, not the assistant's message that someone will reply (1.0.54).
    const v = await visitor();
    const r = await handoff(v);
    expect(r).toMatchObject({ recorded: true, available: false, opensAt: null, message: messages("it").handoffRecordedSoon, lang: "it" });
    expect(r.expiresAt).toBeNull();
    expect((await admin("GET", `/conversations/${v.conv}`, undefined, 200)).waitingSince).not.toBeNull();
    expect(handoffResult(r, "Italian")).toContain("Nobody from the team is online right now");
    await setHours(null);
    // Without hours: as before, whoever is online.
    expect((await config()).handoff).not.toHaveProperty("availability");
  });
});
