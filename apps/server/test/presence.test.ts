/**
 * A person's own state for visitors (1.0.55, /v1/admin/me/presence): away, they do not count as online, so within the
 * operator hours the widget says nobody is available when nobody else is, the hours page says what visitors are told, and
 * a request is not offered a person; available again, as before. Keys and roles that do not answer have no state.
 * Needs TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey, operatorOnline } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { messages } from "../src/i18n/messages.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://www.comune.example";
const HANDOFF = { enabled: true, message: "Un operatore ti risponderà al più presto.", url: "https://www.comune.example/contatti", label: null, confirm: false };
const ALL_DAY = [{ from: "00:00", to: "24:00" }];
const OPEN = { timeZone: "UTC", weekly: { mon: ALL_DAY, tue: ALL_DAY, wed: ALL_DAY, thu: ALL_DAY, fri: ALL_DAY, sat: ALL_DAY, sun: ALL_DAY } };
const IT = messages("it");

describe.skipIf(!DB)("available or away (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;
  let widgetId: string;
  const people: Record<"anna" | "bruno" | "editor", { id: string; token: string }> = {} as never;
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
  const away = (who: "anna" | "bruno" | "editor", on: boolean, status = 200) => admin("PUT", "/me/presence", { away: on }, status, people[who].token);
  const config = () => json(req("GET", `/v1/widgets/${widgetId}/config`), 200);
  const handoff = async () => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: `visitor-${Math.random().toString(36).slice(2)}-abcdefghijkl` } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    return json(req("POST", `/v1/conversations/${conv}/handoff`, { token, body: {} }), 200);
  };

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
    for (const [who, role] of [["anna", "agent"], ["bruno", "agent"], ["editor", "editor"]] as const) {
      const user = await createUser(sql, tenantId, { email: `${who}@comune.example`, name: who, role });
      people[who] = { id: user!.id, token: (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token };
    }
    const src = await admin("POST", "/sources", { name: "Servizi", type: "manual" }, 201);
    const a = await admin("POST", "/assistants", { name: "Assistente", sourceIds: [src.id], mainLanguage: "it", modelAlias: "standard", handoff: HANDOFF }, 201);
    const w = await admin("POST", "/widgets", { assistantId: a.id, name: "Sito", allowedOrigins: [ORIGIN], defaultLocale: "it" }, 201);
    widgetId = w.widget.id;
    await admin("PUT", "/operator-hours", { hours: OPEN }, 200);
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("a person who answers is available until they say otherwise; keys and other roles have no state", async () => {
    expect(await admin("GET", "/me/presence", undefined, 200, people.anna.token)).toEqual({ answers: true, away: false, awaySince: null, team: { open: true, opensAt: null, closesAt: null } });
    expect(await admin("GET", "/me/presence", undefined, 200)).toMatchObject({ answers: false, away: false, awaySince: null });
    expect(await admin("GET", "/me/presence", undefined, 200, people.editor.token)).toMatchObject({ answers: false, away: false });
    expect(JSON.stringify(await admin("PUT", "/me/presence", { away: true }, 403))).toContain('"reason":"console_user_only"');
    expect(JSON.stringify(await away("editor", true, 403))).toContain('"reason":"cannot_answer"');
    expect((await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM console_users WHERE away_since IS NOT NULL`)[0]!.n).toBe(0);
    await admin("PUT", "/me/presence", { flag: true }, 400, people.anna.token);
  });

  it("everyone who answers away: visitors are told nobody is available, the hours page says so, a request gets no person", async () => {
    expect(await operatorOnline(sql, tenantId)).toBe(true);
    expect((await config()).handoff.availability).toMatchObject({ open: true });
    const first = await away("anna", true);
    expect(first).toMatchObject({ answers: true, away: true, team: { open: true } });
    expect(Date.parse(first.awaySince)).toBeLessThanOrEqual(Date.now());
    // Bruno still answers: someone is available.
    expect(await operatorOnline(sql, tenantId)).toBe(true);
    expect(await away("bruno", true)).toMatchObject({ away: true, team: { open: false, opensAt: null, closesAt: null } });
    expect(await operatorOnline(sql, tenantId)).toBe(false);
    const cfg = await config();
    expect(cfg.handoff.availability).toMatchObject({ open: false, opensAt: null });
    expect(cfg.languages.it.availability).toBe(IT.handoffUnavailable);
    // The hours are open; what visitors are told is not.
    expect(await admin("GET", "/operator-hours", undefined, 200)).toMatchObject({ status: { open: true }, visitors: { open: false, opensAt: null, closesAt: null } });
    // A request now: recorded for the team, not offered as someone answering now.
    expect(await handoff()).toMatchObject({ available: false });
    // Away again keeps the time it started.
    expect((await away("anna", true)).awaySince).toBe(first.awaySince);
  });

  it("available again: counted as online again, on every device of theirs", async () => {
    await away("anna", true);
    await away("bruno", true);
    expect(await away("anna", false)).toMatchObject({ away: false, awaySince: null, team: { open: true } });
    expect(await operatorOnline(sql, tenantId)).toBe(true);
    expect((await config()).handoff.availability).toMatchObject({ open: true });
    expect(await admin("GET", "/operator-hours", undefined, 200)).toMatchObject({ status: { open: true }, visitors: { open: true } });
    // Stored on the person: a second sign-in of Bruno's reads it.
    const second = (await redeemLoginCode(sql, await createLoginCode(sql, people.bruno.id), 1, { ip: null, userAgent: null }))!.token;
    expect(await admin("GET", "/me/presence", undefined, 200, second)).toMatchObject({ away: true });
    await away("bruno", false);
  });

  it("in a group: a member who is away does not count, so the group says nobody of it can answer", async () => {
    const team = await admin("POST", "/teams", { name: "Anagrafe", memberIds: [people.anna.id] }, 201);
    const status = async () => (await admin("GET", "/teams", undefined, 200)).teams.find((t: { id: string }) => t.id === team.id).status;
    expect(await status()).toMatchObject({ open: true, online: 1 });
    await away("anna", true);
    expect(await status()).toMatchObject({ open: false, online: 0 });
    await away("anna", false);
    expect(await status()).toMatchObject({ open: true, online: 1 });
  });
});
