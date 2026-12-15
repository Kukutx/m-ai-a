/**
 * The theme's pictures (1.0.49: headerIconUrl, messageIconUrl, welcomeImageUrl): stored and served as saved, in the
 * admin API and the public config; refused unless https; dropped by a save without them; and a widget without them
 * serves the config it served before. How an empty chat starts (welcomeStyle, 1.0.50) when a widget has not saved it.
 * Needs TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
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
const SITE = "https://www.example.org";
const KEYS = ["headerIconUrl", "messageIconUrl", "welcomeImageUrl"] as const;
const SET = {
  headerIconUrl: "https://cdn.example.org/mark.svg",
  messageIconUrl: "https://cdn.example.org/mark-64.png",
  welcomeImageUrl: "https://cdn.example.org/mascot-320.png",
};

describe.skipIf(!DB)("theme pictures in the admin API and the public config (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let key = "";
  let assistantId = "";

  const req = (method: string, path: string, body?: unknown, auth = true) =>
    app.request(path, {
      method,
      headers: { origin: SITE, ...(auth ? { authorization: `Bearer ${key}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async (r: Promise<Response>, status: number) => {
    const res = await r;
    const text = await res.text();
    expect(res.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const config = async (widgetId: string) => json(req("GET", `/v1/widgets/${widgetId}/config`, undefined, false), 200);
  const widget = async (theme: Record<string, unknown>) =>
    (await json(req("POST", "/v1/admin/widgets", { assistantId, name: "Site", allowedOrigins: [SITE], theme }), 201)).widget;

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Org");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    key = k.key;
    assistantId = (await json(req("POST", "/v1/admin/assistants", { name: "A" }), 201)).id;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("stores them, returns them and serves them to visitors as saved; they need no button file", async () => {
    const w = await widget({ iconUrl: "https://cdn.example.org/avatar.png", ...SET });
    expect(w.theme).toMatchObject(SET);
    expect((await json(req("GET", `/v1/admin/widgets/${w.id}`), 200)).theme).toMatchObject(SET);
    const c = await config(w.id);
    expect(c.theme).toMatchObject(SET);
    expect(c).not.toHaveProperty("launcherLook");
  });

  it("serves none for a widget without them, and a save without them drops them", async () => {
    const plain = await widget({});
    const c = await config(plain.id);
    for (const k of KEYS) {
      expect(plain.theme).not.toHaveProperty(k);
      expect(c.theme).not.toHaveProperty(k);
    }
    const w = await widget(SET);
    await json(req("PATCH", `/v1/admin/widgets/${w.id}`, { theme: { headerIconUrl: SET.headerIconUrl } }), 200);
    const after = await config(w.id);
    expect(after.theme.headerIconUrl).toBe(SET.headerIconUrl);
    expect(after.theme).not.toHaveProperty("messageIconUrl");
    expect(after.theme).not.toHaveProperty("welcomeImageUrl");
  });

  it("how an empty chat starts (1.0.50): as saved; not saved, the start screen with its picture for a widget with one, else a conversation; in the admin API, and hero in the public config", async () => {
    const cases: [Record<string, unknown>, "bubble" | "hero"][] = [
      // As a widget saved before 1.0.50: a picture and no welcomeStyle keeps the start screen it had.
      [{ welcomeImageUrl: SET.welcomeImageUrl }, "hero"],
      [{ headerIconUrl: SET.headerIconUrl, messageIconUrl: SET.messageIconUrl }, "bubble"],
      [{ welcomeImageUrl: SET.welcomeImageUrl, welcomeStyle: "bubble" }, "bubble"],
      [{ welcomeStyle: "hero" }, "hero"],
    ];
    for (const [theme, style] of cases) {
      const w = await widget(theme);
      const what = JSON.stringify(theme);
      // Stored as saved: the style is worked out when it is read.
      const [row] = await sql<{ theme: Record<string, unknown> }[]>`SELECT theme FROM widgets WHERE id = ${w.id}`;
      expect(row!.theme.welcomeStyle, what).toBe(theme.welcomeStyle);
      expect(w.theme.welcomeStyle, what).toBe(style);
      expect((await json(req("GET", `/v1/admin/widgets/${w.id}`), 200)).theme.welcomeStyle, what).toBe(style);
      // Visitors get `hero` only: without it the widget starts as a conversation, so the config stays as it was.
      expect((await config(w.id)).theme.welcomeStyle, what).toBe(style === "hero" ? "hero" : undefined);
    }
  });

  it("refuses an address that is not https, naming the field", async () => {
    for (const k of KEYS) {
      for (const bad of ["http://cdn.example.org/a.png", "javascript:alert(1)", "data:image/png;base64,AAAA"]) {
        const r = await json(req("POST", "/v1/admin/widgets", { assistantId, name: "Site", allowedOrigins: [SITE], theme: { [k]: bad } }), 400);
        expect(JSON.stringify(r), `${k} ${bad}`).toContain(k);
      }
    }
  });
});
