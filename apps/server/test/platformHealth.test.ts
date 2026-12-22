/**
 * The health of each organisation for the provider's console (platform/health.ts): figures read from what each
 * organisation already stores, never a person's address, a conversation or a visitor. Needs TEST_DATABASE_URL (the
 * schema is dropped and recreated); skipped otherwise.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createUser } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { healthDeps, siteBudget, tenantHealth, withHealth, type HealthDeps } from "../src/platform/health.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const PLATFORM = "platform-token-0123456789abcdefghijklmnop";

describe("a site's daily budget, as the answers apply it", () => {
  it("takes the site's own, else the organisation's, else the installation's; 0 is no limit", () => {
    expect(siteBudget(1000, 500, 2000)).toBe(1000);
    expect(siteBudget(null, 500, 2000)).toBe(500);
    expect(siteBudget(null, null, 2000)).toBe(2000);
    expect(siteBudget(0, 500, 2000)).toBeNull();
    expect(siteBudget(null, 0, 2000)).toBeNull();
    expect(siteBudget(null, null, 0)).toBeNull();
    expect(siteBudget(null, null, null)).toBeNull();
  });
});

describe.skipIf(!DB)("platform health (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let deps: HealthDeps;
  let busy: string;
  let quiet: string;
  let key: string;
  let siteA: string;
  let siteB: string;

  const admin = async (method: string, path: string, body?: unknown, status = 200) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", DEFAULT_DAILY_TOKEN_BUDGET: "2000", PLATFORM_ADMIN_TOKEN: PLATFORM });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"], fast: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    deps = healthDeps(s);

    busy = await createTenant(sql, "Comune di esempio");
    quiet = await createTenant(sql, "Comune vuoto");
    const k = generateAdminKey();
    await insertAdminKey(sql, busy, "test", k.hash, k.prefix);
    key = k.key;

    // Two sites: one with its own budget, one on the organisation's.
    const src = await admin("POST", "/sources", { name: "Servizi", type: "manual" }, 201);
    const failing = await admin("POST", "/sources", { name: "Portale", type: "manual" }, 201);
    const a = await admin("POST", "/assistants", { name: "Sportello", sourceIds: [src.id] }, 201);
    siteA = (await admin("POST", "/widgets", { assistantId: a.id, name: "Sito principale", dailyTokenBudget: 1000 }, 201)).widget.id;
    siteB = (await admin("POST", "/widgets", { assistantId: a.id, name: "Sportello digitale" }, 201)).widget.id;
    await sql`UPDATE tenants SET daily_token_budget = 500 WHERE id = ${busy}`;
    await sql`UPDATE knowledge_sources SET status = 'failed', failing_since = '2026-12-01T08:00:00Z' WHERE id = ${failing.id}`;

    // People: an owner with a password and no second factor (counted), one with an authenticator app, one disabled,
    // one without a password (single sign-on or a link only), and an admin without a factor (not an owner).
    const person = async (email: string, role: "owner" | "admin" | "viewer", set: { password?: boolean; totp?: boolean; disabled?: boolean; login?: string }) => {
      const u = (await createUser(sql, busy, { email, name: email.split("@")[0]!, role }))!;
      await sql`UPDATE console_users SET
        password_hash = ${set.password ? "scrypt$x" : null}, totp_secret_enc = ${set.totp ? "enc" : null},
        disabled = ${set.disabled ?? false}, last_login_at = ${set.login ?? null}
        WHERE id = ${u.id}`;
    };
    await person("anna@example.org", "owner", { password: true, login: "2026-12-16T09:00:00Z" });
    await person("bruno@example.org", "owner", { password: true, totp: true, login: "2026-12-17T07:30:00Z" });
    await person("carla@example.org", "owner", { password: true, disabled: true, login: "2026-12-17T08:00:00Z" });
    await person("dario@example.org", "owner", {});
    await person("elena@example.org", "admin", { password: true });
    await person("fabio@example.org", "viewer", { password: true });

    // Today's tokens (UTC day) per site, and yesterday's, which do not count.
    const ledger = (widget: string, daysAgo: number, input: number, output: number) =>
      sql`INSERT INTO usage_ledger (tenant_id, widget_id, day, input_tokens, output_tokens, runs)
        VALUES (${busy}, ${widget}, (now() AT TIME ZONE 'UTC')::date - ${daysAgo}::int, ${input}, ${output}, 1)`;
    await ledger(siteA, 0, 600, 300);
    await ledger(siteB, 0, 400, 200);
    await ledger(siteA, 1, 50_000, 50_000);

    // Conversations: one waiting for a person, one whose wait ended, one taken by a person, one deleted while waiting.
    const conv = async (id: string, set: string) => {
      await sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind, title)
        VALUES (${id}, ${busy}, ${a.id}, ${siteA}, 'anon_1', 'anonymous', 'Carta di identità')`;
      await sql.unsafe(`UPDATE conversations SET ${set} WHERE id = '${id}'`);
    };
    await conv("conv_wait", "handoff_at = now() - interval '5 minutes', updated_at = '2026-12-17T10:00:00Z'");
    await conv("conv_done", "handoff_at = now() - interval '1 hour', handoff_resolved_at = now(), updated_at = '2026-12-15T10:00:00Z'");
    await conv("conv_taken", "handoff_at = now() - interval '1 hour', mode = 'human', updated_at = '2026-12-14T10:00:00Z'");
    await conv("conv_gone", "handoff_at = now() - interval '1 hour', deleted_at = now(), updated_at = '2026-12-13T10:00:00Z'");
  });
  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(500);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("counts people, sign-ins, activity, sources and today's tokens from what the organisation stores", async () => {
    const h = (await tenantHealth(deps, [busy])).get(busy)!;
    expect(h.people).toEqual({ active: 5, owners: 3, ownersWithoutSecondFactor: 1 });
    // The latest sign-in of anyone, a disabled person's included: when the console was last used.
    expect(h.lastSignInAt).toBe("2026-12-17T08:00:00.000Z");
    expect(h.lastConversationAt).toBe("2026-12-17T10:00:00.000Z");
    expect(h.handoffsWaiting).toBe(1);
    expect(h.failingSources).toEqual({ count: 1, since: "2026-12-01T08:00:00.000Z" });
    expect(h.tokensToday).toBe(1500);
    expect(h.sites).toMatchObject({ total: 2, paused: 0 });
    // Sites without allowed websites or a privacy notice are not ready; nothing is unknown.
    expect(h.sites.notReady).toBe(2);
    expect(h.sites.blockingSteps).toBeGreaterThanOrEqual(2);
    expect(h.siteList).toBeUndefined();
    expect(Date.parse(h.computedAt)).not.toBeNaN();
  });

  it("measures each site against its own budget, else the organisation's", async () => {
    const h = (await tenantHealth(deps, [busy], { sites: true })).get(busy)!;
    const byId = new Map(h.siteList!.map((x) => [x.id, x]));
    expect(byId.get(siteA)).toMatchObject({ name: "Sito principale", kind: "website", paused: false, ready: false, tokensToday: 900, dailyBudget: 1000 });
    expect(byId.get(siteB)).toMatchObject({ name: "Sportello digitale", tokensToday: 600, dailyBudget: 500 });
    expect(byId.get(siteA)!.open!.blocking).toBeGreaterThan(0);
    // The fullest site's share: B has used 600 of 500.
    expect(h.budgetUsedToday).toBe(1.2);
    expect(h.sitesOverBudget).toBe(1);
  });

  it("an organisation with nothing yet: zeros and no dates, never an error", async () => {
    const h = (await tenantHealth(deps, [quiet])).get(quiet)!;
    expect(h).toMatchObject({
      lastConversationAt: null,
      lastSignInAt: null,
      people: { active: 0, owners: 0, ownersWithoutSecondFactor: 0 },
      sites: { total: 0, paused: 0, notReady: 0, blockingSteps: 0 },
      tokensToday: 0,
      budgetUsedToday: null,
      sitesOverBudget: 0,
      failingSources: { count: 0, since: null },
      handoffsWaiting: 0,
    });
  });

  it("leaves out ids that do not exist and keeps the order of the items given", async () => {
    const map = await tenantHealth(deps, [quiet, "ten_missing", busy, busy]);
    expect([...map.keys()].sort()).toEqual([busy, quiet].sort());
    const items = await withHealth(deps, [{ id: "ten_missing" }, { id: quiet }, { id: busy }]);
    expect(items.map((i) => [i.id, Boolean(i.health)])).toEqual([["ten_missing", false], [quiet, true], [busy, true]]);
    expect(await tenantHealth(deps, [])).toEqual(new Map());
  });

  it("a readiness that cannot be computed reads unknown, never ready, and is logged", async () => {
    const warned: unknown[] = [];
    const broken: HealthDeps = { ...deps, readiness: { ...deps.readiness, models: undefined as never }, log: { warn: (o: unknown) => void warned.push(o) } as never };
    const h = (await tenantHealth(broken, [busy], { sites: true })).get(busy)!;
    expect(h.sites.notReady).toBeNull();
    expect(h.sites.blockingSteps).toBeNull();
    expect(h.siteList!.every((x) => x.ready === null && x.open === null)).toBe(true);
    // The other figures still come.
    expect(h.tokensToday).toBe(1500);
    expect(warned).toHaveLength(1);
  });

  it("the platform API gives it on request, and each site on a customer's page", async () => {
    const get = async (path: string) => {
      const r = await app.request(path, { headers: { authorization: `Bearer ${PLATFORM}` } });
      const text = await r.text();
      expect(r.status, text).toBe(200);
      return JSON.parse(text);
    };
    const find = (list: { items: { id: string; health?: Record<string, unknown> }[] }) => list.items.find((t) => t.id === busy)!;
    expect(find(await get("/v1/platform/tenants?limit=50")).health).toBeUndefined();
    const listed = find(await get("/v1/platform/tenants?limit=50&health=true")).health!;
    expect(listed).toMatchObject({ tokensToday: 1500, handoffsWaiting: 1, people: { owners: 3, ownersWithoutSecondFactor: 1 }, sitesOverBudget: 1 });
    expect(listed.siteList).toBeUndefined();
    const one = await get(`/v1/platform/tenants/${busy}`);
    expect(one.health.siteList.map((x: { name: string }) => x.name).sort()).toEqual(["Sito principale", "Sportello digitale"]);
  });

  it("holds figures and site names only: no address, person's name or conversation", async () => {
    const h = (await tenantHealth(deps, [busy], { sites: true })).get(busy)!;
    const text = JSON.stringify(h);
    expect(text).not.toMatch(/@|anna|bruno|Carta|anon_1|conv_/i);
  });
});
