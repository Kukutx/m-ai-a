/**
 * Larger text and answers read aloud (1.0.55): the widget settings in the admin API and the public config. Not saved,
 * they follow the design: on with the institutional one, off with the others; saved, the setting decides. Off, the
 * public config says nothing of them (configs read as before). Needs TEST_DATABASE_URL (the schema is dropped and
 * recreated); skipped otherwise.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readingAidOn } from "@m-ai-a/protocol";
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

describe("reading aids: the default follows the design", () => {
  it("not saved: on with the institutional design only; saved: the setting", () => {
    expect(readingAidOn(undefined, "institutional")).toBe(true);
    for (const preset of ["default", "minimal", "rounded", undefined]) expect(readingAidOn(undefined, preset), String(preset)).toBe(false);
    expect(readingAidOn(false, "institutional")).toBe(false);
    expect(readingAidOn(true, "default")).toBe(true);
  });
});

describe.skipIf(!DB)("reading aids: the widget settings (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let assistantId: string;

  const req = (method: string, path: string, body?: unknown, token?: string) =>
    app.request(path, {
      method,
      headers: {
        origin: ORIGIN,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status: number) => {
    const r = await res;
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body: unknown, status: number) => json(req(method, `/v1/admin${path}`, body, adminKey), status);
  const publicFeatures = async (id: string) => (await json(req("GET", `/v1/widgets/${id}/config`), 200)).features as Record<string, unknown>;
  const widget = async (theme: Record<string, unknown>, features: Record<string, unknown> = {}) =>
    (await admin("POST", "/widgets", { assistantId, name: `Sito ${Math.random()}`, allowedOrigins: [ORIGIN], theme, features }, 201)).widget as {
      id: string;
      theme: Record<string, unknown>;
      features: Record<string, unknown>;
    };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: process.env.TEST_LOG ?? "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    s = createServices(cfg, { sql, log: createLogger((process.env.TEST_LOG ?? "silent") as "silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Reading");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    assistantId = (await admin("POST", "/assistants", { name: "Reading aids" }, 201)).id;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("not saved: off with the generic design, nothing of them in the config; on with the institutional one", async () => {
    const plain = await widget({ preset: "default" });
    expect(plain.features).not.toHaveProperty("largerText");
    expect(plain.features).not.toHaveProperty("readAloud");
    const f = await publicFeatures(plain.id);
    expect(f).not.toHaveProperty("largerText");
    expect(f).not.toHaveProperty("readAloud");

    const pa = await widget({ preset: "institutional" });
    expect(await publicFeatures(pa.id)).toMatchObject({ largerText: true, readAloud: true });
  });

  it("saved: the setting decides, whatever the design, and reads back from the admin API", async () => {
    const pa = await widget({ preset: "institutional" }, { largerText: false, readAloud: true });
    expect(pa.features).toMatchObject({ largerText: false, readAloud: true });
    const f = await publicFeatures(pa.id);
    expect(f).not.toHaveProperty("largerText");
    expect(f.readAloud).toBe(true);

    const plain = await widget({ preset: "default" }, { largerText: true });
    expect(await publicFeatures(plain.id)).toMatchObject({ largerText: true });
    expect(await publicFeatures(plain.id)).not.toHaveProperty("readAloud");
    const saved = await admin("PATCH", `/widgets/${plain.id}`, { features: { ...plain.features, largerText: false, readAloud: true } }, 200);
    expect(saved.features).toMatchObject({ largerText: false, readAloud: true });
    expect(await publicFeatures(plain.id)).toMatchObject({ readAloud: true });
    expect(await publicFeatures(plain.id)).not.toHaveProperty("largerText");
  });

  it("refuses a value that is not true or false, marked where it is", async () => {
    const plain = await widget({ preset: "default" });
    const err = await admin("PATCH", `/widgets/${plain.id}`, { features: { ...plain.features, readAloud: "yes" } }, 400);
    expect(JSON.stringify(err)).toContain("readAloud");
  });
});
