/**
 * Keeping a conversation on the visitor's device (1.0.49): the widget setting in the admin API and the public config.
 * Off by default, and then nothing of it in either (configs read as before). Needs TEST_DATABASE_URL (the schema is
 * dropped and recreated); skipped otherwise.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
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
const ORIGIN = "https://www.example.org";

describe.skipIf(!DB)("keeping a conversation on the device: the widget setting (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let widgetId: string;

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
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }), status);
  /** The public config's features (read fresh: the server caches nothing per request here). */
  const publicFeatures = async () => (await json(req("GET", `/v1/widgets/${widgetId}/config`), 200)).features as Record<string, unknown>;
  // contactForm: the leave-a-contact form (1.0.49), off by default and always in the admin API.
  const BASE = { feedback: true, sources: true, history: true, voice: false, attachments: false, attachmentsToPerson: false, helpCenter: false, contactForm: false };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: process.env.TEST_LOG ?? "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    s = createServices(cfg, { sql, log: createLogger((process.env.TEST_LOG ?? "silent") as "silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Keep");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    const a = await admin("POST", "/assistants", { name: "Comune" }, 201);
    const w = await admin("POST", "/widgets", { assistantId: a.id, name: "Sito", allowedOrigins: [ORIGIN] }, 201);
    widgetId = w.widget.id;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("is off by default: nothing of it in the admin API or the public config", async () => {
    expect((await admin("GET", `/widgets/${widgetId}`, undefined, 200)).features).toEqual(BASE);
    const f = await publicFeatures();
    expect(f).not.toHaveProperty("keep");
    expect(f).not.toHaveProperty("keepDays");
  });

  it("on: saved and read back, and the public config sends it with its days (7 when not set)", async () => {
    const saved = await admin("PATCH", `/widgets/${widgetId}`, { features: { ...BASE, storage: "session", keep: true } }, 200);
    expect(saved.features).toEqual({ ...BASE, storage: "session", keep: true });
    expect(await publicFeatures()).toMatchObject({ storage: "session", keep: true, keepDays: 7 });

    await admin("PATCH", `/widgets/${widgetId}`, { features: { ...BASE, storage: "session", keep: true, keepDays: 30 } }, 200);
    expect((await admin("GET", `/widgets/${widgetId}`, undefined, 200)).features).toMatchObject({ keep: true, keepDays: 30 });
    expect(await publicFeatures()).toMatchObject({ keep: true, keepDays: 30 });
  });

  it("refuses days outside 1 to 30 or not whole, marked on features.keepDays; what was saved stays", async () => {
    for (const keepDays of [0, 31, 2.5, "7"]) {
      const err = await admin("PATCH", `/widgets/${widgetId}`, { features: { ...BASE, storage: "session", keep: true, keepDays } }, 400);
      expect(JSON.stringify(err), String(keepDays)).toContain("keepDays");
    }
    expect(await publicFeatures()).toMatchObject({ keep: true, keepDays: 30 });
  });

  it("on but with local storage (saved, as the console hides it): the public config says nothing of it", async () => {
    const saved = await admin("PATCH", `/widgets/${widgetId}`, { features: { ...BASE, storage: "local", keep: true, keepDays: 30 } }, 200);
    expect(saved.features).toMatchObject({ storage: "local", keep: true, keepDays: 30 });
    for (const storage of ["local", undefined]) {
      await admin("PATCH", `/widgets/${widgetId}`, { features: { ...BASE, ...(storage ? { storage } : {}), keep: true, keepDays: 30 } }, 200);
      const f = await publicFeatures();
      expect(f, String(storage)).not.toHaveProperty("keep");
      expect(f, String(storage)).not.toHaveProperty("keepDays");
    }
    // Back to the open tab only: offered again with the days saved.
    await admin("PATCH", `/widgets/${widgetId}`, { features: { ...BASE, storage: "session", keep: true, keepDays: 30 } }, 200);
    expect(await publicFeatures()).toMatchObject({ storage: "session", keep: true, keepDays: 30 });
  });

  it("off again (days left saved): the public config says nothing of it", async () => {
    await admin("PATCH", `/widgets/${widgetId}`, { features: { ...BASE, storage: "session", keep: false, keepDays: 10 } }, 200);
    const f = await publicFeatures();
    expect(f.storage).toBe("session");
    expect(f).not.toHaveProperty("keep");
    expect(f).not.toHaveProperty("keepDays");
  });

  it("the question at the first close (keepAsk, 1.0.55): saved and sent only with keeping offered; absent while off", async () => {
    const saved = await admin("PATCH", `/widgets/${widgetId}`, { features: { ...BASE, storage: "session", keep: true, keepAsk: true } }, 200);
    expect(saved.features).toMatchObject({ keep: true, keepAsk: true });
    expect(await publicFeatures()).toMatchObject({ storage: "session", keep: true, keepDays: 7, keepAsk: true });
    // Without keeping (off, or with local storage): nothing to ask about, so nothing of it in the config.
    for (const features of [{ storage: "session", keep: false }, { storage: "local", keep: true }]) {
      await admin("PATCH", `/widgets/${widgetId}`, { features: { ...BASE, ...features, keepAsk: true } }, 200);
      expect(await publicFeatures(), JSON.stringify(features)).not.toHaveProperty("keepAsk");
    }
    await admin("PATCH", `/widgets/${widgetId}`, { features: { ...BASE, storage: "session", keep: true, keepAsk: false } }, 200);
    expect(await publicFeatures()).not.toHaveProperty("keepAsk");
    const err = await admin("PATCH", `/widgets/${widgetId}`, { features: { ...BASE, storage: "session", keep: true, keepAsk: "yes" } }, 400);
    expect(JSON.stringify(err)).toContain("keepAsk");
  });
});
