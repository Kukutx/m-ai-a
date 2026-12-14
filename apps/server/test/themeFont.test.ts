/**
 * The font settings (1.0.49: font, fontStack, textSize): stored and served as saved, in the admin API and the public
 * config; values that change nothing left out of the public config; refused when they could break the chat's CSS; and a
 * widget without them serves the config it served before.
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
const KEYS = ["font", "fontStack", "textSize"] as const;
const SET = { font: "custom", fontStack: '"Titillium Web", Arial', textSize: "large" };

describe.skipIf(!DB)("font settings in the admin API and the public config (postgres)", () => {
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
    const w = await widget(SET);
    expect(w.theme).toMatchObject(SET);
    expect((await json(req("GET", `/v1/admin/widgets/${w.id}`), 200)).theme).toMatchObject(SET);
    const c = await config(w.id);
    expect(c.theme).toMatchObject(SET);
    expect(c).not.toHaveProperty("launcherLook");
  });

  it("serves the config of before for a widget without them, or with values that change nothing", async () => {
    const plain = await config((await widget({ accentColor: "#305631" })).id);
    const same = await widget({ accentColor: "#305631", font: "preset", textSize: "normal" });
    // The admin API keeps what was saved; visitors get the config of a widget without them.
    expect(same.theme).toMatchObject({ font: "preset", textSize: "normal" });
    const c = await config(same.id);
    for (const k of KEYS) {
      expect(plain.theme).not.toHaveProperty(k);
      expect(c.theme).not.toHaveProperty(k);
    }
    expect(JSON.stringify(c.theme)).toBe(JSON.stringify(plain.theme));
    // The families count only with the custom font; a save without them drops them.
    const site = await config((await widget({ font: "site", fontStack: "Arial" })).id);
    expect(site.theme.font).toBe("site");
    expect(site.theme).not.toHaveProperty("fontStack");
    const w = await widget(SET);
    await json(req("PATCH", `/v1/admin/widgets/${w.id}`, { theme: { textSize: "small" } }), 200);
    const after = await config(w.id);
    expect(after.theme.textSize).toBe("small");
    expect(after.theme).not.toHaveProperty("font");
    expect(after.theme).not.toHaveProperty("fontStack");
  });

  it("refuses a custom font without families and font lists that could break the chat's styles, naming the field", async () => {
    const bad = async (theme: object, field: string) => {
      const r = await json(req("POST", "/v1/admin/widgets", { assistantId, name: "Site", allowedOrigins: [SITE], theme }), 400);
      expect(JSON.stringify(r), JSON.stringify(theme)).toContain(field);
    };
    await bad({ font: "custom" }, "fontStack");
    for (const s of ["Arial;}:host{--ga-bg:red}", "Arial</style>", '"Open Sans', "url(https://x.org/f.woff)"]) await bad({ font: "custom", fontStack: s }, "fontStack");
    await bad({ font: "comic" }, "font");
    await bad({ textSize: "huge" }, "textSize");
  });
});
