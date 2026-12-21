/**
 * The leave-a-contact form (1.0.49) through the API: off by default (not in the public config, refused), its checks,
 * and a contact left outside operator hours (contact mode, where a request alone is not recorded) and on an open
 * request: stored with the request, in the Inbox and in the `handoff.requested` webhook, with no limit on the wait.
 * Needs TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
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
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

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

describe.skipIf(!DB)("leave-a-contact form (postgres)", () => {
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

  const contact = (v: { token: string; conv: string }, body: unknown, status: number) => json(req("POST", `/v1/conversations/${v.conv}/handoff/contact`, { token: v.token, body }), status);
  const stored = async (conv: string) =>
    (await sql<{ handoff_at: Date | null; handoff_outside_at: Date | null; handoff_contact: Record<string, unknown> | null }[]>`
      SELECT handoff_at, handoff_outside_at, handoff_contact FROM conversations WHERE id = ${conv}`)[0]!;
  const setForm = (on: boolean) => admin("PATCH", `/widgets/${widgetId}`, { features: { feedback: true, sources: true, history: true, contactForm: on } }, 200);

  it("is off by default: not offered in the config, refused, nothing stored", async () => {
    expect((await admin("GET", `/widgets/${widgetId}`, undefined, 200)).features.contactForm).toBe(false);
    expect((await config()).features).not.toHaveProperty("contactForm");
    const v = await visitor();
    const off = await contact(v, { email: "mario.rossi@example.com" }, 403);
    expect(JSON.stringify(off)).toContain("contact_form_off");
    expect((await stored(v.conv)).handoff_contact).toBeNull();
    expect(await requested(v.conv)).toHaveLength(0);
  });

  it("checks what is left: an e-mail or a phone, a short message", async () => {
    await setForm(true);
    expect((await config()).features.contactForm).toBe(true);
    const v = await visitor();
    expect(JSON.stringify(await contact(v, {}, 400))).toContain("contact_needed");
    expect(JSON.stringify(await contact(v, { email: "  ", phone: "" }, 400))).toContain("contact_needed");
    expect(JSON.stringify(await contact(v, { email: "not-an-address" }, 400))).toContain("contact_email");
    expect(JSON.stringify(await contact(v, { phone: "call me" }, 400))).toContain("contact_phone");
    await contact(v, { phone: "+39 06 1234 5678", message: "x".repeat(501) }, 400);
    // Refused: nothing stored, nothing sent.
    expect((await stored(v.conv)).handoff_contact).toBeNull();
    expect(await requested(v.conv)).toHaveLength(0);
  });

  it("outside hours (contact mode): the contact makes a request, in the Inbox and the webhook, with no limit", async () => {
    await setForm(true);
    await setHours(closedNow("contact"));
    const v = await visitor();
    // The request alone is not recorded outside hours in contact mode.
    expect(await handoff(v)).toMatchObject({ recorded: false });
    expect((await stored(v.conv)).handoff_at).toBeNull();
    const r = await contact(v, { email: "Mario.Rossi@Example.com", message: "Vorrei sapere lo stato della mia pratica." }, 200);
    expect(r).toMatchObject({ recorded: true, expiresAt: null });
    const row = await stored(v.conv);
    expect(row.handoff_at).not.toBeNull();
    expect(row.handoff_outside_at).not.toBeNull();
    expect(row.handoff_contact).toMatchObject({ email: "mario.rossi@example.com", phone: null, message: "Vorrei sapere lo stato della mia pratica." });
    const hooks = await requested(v.conv);
    expect(hooks).toHaveLength(1);
    expect(hooks[0]!.data).toMatchObject({ outsideHours: true, contact: { email: "mario.rossi@example.com", phone: null } });
    const inbox = await admin("GET", `/conversations/${v.conv}`, undefined, 200, agentToken);
    expect(inbox.handoffContact).toMatchObject({ email: "mario.rossi@example.com", message: "Vorrei sapere lo stato della mia pratica." });
    expect(inbox.handoffExpiresAt).toBeNull();
    const waiting = await admin("GET", "/conversations?handoff=waiting", undefined, 200, agentToken);
    expect(waiting.items.find((c: { id: string }) => c.id === v.conv)?.handoffContact?.email).toBe("mario.rossi@example.com");
  });

  it("on an open request: stored and sent to the team at once, the wait without a limit", async () => {
    await setForm(true);
    await setHours(null);
    const v = await visitor();
    await handoff(v);
    expect(await requested(v.conv)).toHaveLength(1);
    await contact(v, { phone: "+39 06 1234 5678" }, 200);
    const hooks = await requested(v.conv);
    expect(hooks).toHaveLength(2);
    expect(hooks[0]!.data.contact).toBeUndefined();
    expect(hooks[1]!.data.contact).toMatchObject({ email: null, phone: "+39 06 1234 5678", message: null });
    expect(hooks[1]!.data.outsideHours).toBeUndefined();
    expect((await admin("GET", `/conversations/${v.conv}`, undefined, 200)).handoffExpiresAt).toBeNull();
    // The visitor's conversation says a contact was left (1.0.54: the widget shows no wait), never the contact itself.
    const mine = await json(req("GET", `/v1/conversations/${v.conv}`, { token: v.token }), 200);
    expect([mine.handoffContactLeft, mine.handoffExpiresAt, JSON.stringify(mine).includes("1234")]).toEqual([true, null, false]);
  });

  it("asked again after a hand-back, with the contact left before: still no limit, as the widget shows it (1.0.54)", async () => {
    await setForm(true);
    await setHours(null);
    const v = await visitor();
    await handoff(v);
    await contact(v, { email: "mario.rossi@example.com" }, 200);
    // A console sends the assignment it read with a hand-back or a close (1.0.55).
    const seen = async () => (await admin("GET", `/conversations/${v.conv}`, undefined, 200, agentToken)).assignment;
    await admin("POST", `/conversations/${v.conv}/assign`, {}, 200, agentToken);
    await admin("POST", `/conversations/${v.conv}/release`, { resolve: false, ifAssignment: await seen() }, 200, agentToken);
    const again = await handoff(v);
    expect(again.expiresAt).toBeNull();
    const mine = await json(req("GET", `/v1/conversations/${v.conv}`, { token: v.token }), 200);
    expect([mine.handoffContactLeft, mine.handoffExpiresAt]).toEqual([true, null]);
    // A new request once it was resolved: the contact is no more, the limit is back.
    await admin("POST", `/conversations/${v.conv}/release`, { resolve: true, ifAssignment: await seen() }, 200, agentToken);
    expect((await handoff(v)).expiresAt).not.toBeNull();
  });

  it("the contact left only for those who may reply to visitors: owner, admin, agent; never an editor or an analyst (1.0.54)", async () => {
    await setForm(true);
    await setHours(null);
    const v = await visitor();
    await contact(v, { email: "mario.rossi@example.com", phone: "+39 06 1234 5678", message: "Richiamatemi." }, 200);
    for (const role of ["owner", "admin", "agent", "editor", "analyst"] as const) {
      const user = await createUser(sql, tenantId, { email: `${role}-contact@comune.example`, name: role, role });
      const token = (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
      const one = await admin("GET", `/conversations/${v.conv}`, undefined, 200, token);
      const list = (await admin("GET", "/conversations?handoff=waiting", undefined, 200, token)).items.find((c: { id: string }) => c.id === v.conv);
      const sees = role === "owner" || role === "admin" || role === "agent";
      for (const c of [one, list]) {
        expect(c.handoffRequestedAt, role).not.toBeNull();
        if (sees) expect(c.handoffContact, role).toMatchObject({ email: "mario.rossi@example.com", phone: "+39 06 1234 5678", message: "Richiamatemi." });
        else expect([c.handoffContact, JSON.stringify(c).includes("mario.rossi")], role).toEqual([undefined, false]);
      }
    }
  });

  it("is in the visitor's data export (data access requests)", async () => {
    await setForm(true);
    await setHours(null);
    const v = await visitor();
    await contact(v, { email: "mario.rossi@example.com", message: "Richiamatemi." }, 200);
    const [{ subject_id }] = await sql<{ subject_id: string }[]>`SELECT subject_id FROM conversations WHERE id = ${v.conv}`;
    const res = await req("GET", `/v1/admin/conversations/export?subjectId=${encodeURIComponent(subject_id!)}`, { token: adminKey, origin: null });
    expect(res.status).toBe(200);
    const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l) as Record<string, any>);
    expect(lines.find((l) => l.id === v.conv)?.handoffContact).toMatchObject({ email: "mario.rossi@example.com", phone: null, message: "Richiamatemi." });
    // A conversation without one says so.
    const other = await visitor();
    const [{ subject_id: none }] = await sql<{ subject_id: string }[]>`SELECT subject_id FROM conversations WHERE id = ${other.conv}`;
    const empty = await req("GET", `/v1/admin/conversations/export?subjectId=${encodeURIComponent(none!)}`, { token: adminKey, origin: null });
    expect(JSON.parse((await empty.text()).trim()).handoffContact).toBeNull();
  });

  it("a person already joined: nothing stored, 409 handoff_taken (the visitor writes to them)", async () => {
    await setForm(true);
    await setHours(null);
    const v = await visitor();
    await handoff(v);
    await admin("POST", `/conversations/${v.conv}/assign`, { displayName: "Marco" }, 200, agentToken);
    const before = (await requested(v.conv)).length;
    const r = await contact(v, { email: "mario.rossi@example.com" }, 409);
    expect(JSON.stringify(r)).toContain("handoff_taken");
    expect((await stored(v.conv)).handoff_contact).toBeNull();
    expect(await requested(v.conv)).toHaveLength(before);
  });

  it("3 contacts per conversation per hour, and a limit per client IP: past them 429, nothing sent", async () => {
    await setForm(true);
    await setHours(null);
    const v = await visitor();
    for (let i = 0; i < 3; i++) await contact(v, { email: `mario${i}@example.com` }, 200);
    await contact(v, { email: "mario3@example.com" }, 429);
    expect((await stored(v.conv)).handoff_contact).toMatchObject({ email: "mario2@example.com" });
    expect(await requested(v.conv)).toHaveLength(3);
    // A new visitor each time, from the same address: only the IP's limit (20 by default) can refuse one.
    let refused: Response | null = null;
    for (let i = 0; i < 21 && !refused; i++) {
      const w = await visitor();
      const res = await req("POST", `/v1/conversations/${w.conv}/handoff/contact`, { token: w.token, body: { phone: "+39 06 1234 5678" } });
      if (res.status === 429) refused = res;
      else expect(res.status, await res.text()).toBe(200);
    }
    expect(refused?.status).toBe(429);
  });

  it("off again: refused, and the config no longer offers it", async () => {
    await setForm(false);
    expect((await config()).features).not.toHaveProperty("contactForm");
    const v = await visitor();
    await contact(v, { email: "mario.rossi@example.com" }, 403);
  });
});
