/**
 * The audit log keeps a kind's write-only settings (credentials) hidden whatever they are named (1.0.55): read from
 * the kind's schema, in audit_log.changes and in the audit.recorded event. For this file the api kind's settings get
 * a write-only token named `pat`, which no rule on names would hide.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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

vi.mock("@m-ai-a/protocol", async (importOriginal) => {
  const real = await importOriginal<typeof import("@m-ai-a/protocol")>();
  const { z } = await import("zod");
  return { ...real, ApiSourceConfig: real.ApiSourceConfig.extend({ pat: z.string().optional().meta({ writeOnly: true }) }) };
});

const DB = process.env.TEST_DATABASE_URL;
const PAT = "pat-0123456789-never-logged";
const HEADER = "header-s3cret-never-logged";

describe.skipIf(!DB)("the audit log and a kind's write-only settings (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let key: string;
  let tenantId: string;
  const send = async (method: string, path: string, body: unknown) => {
    const r = await app.request(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    const text = await r.text();
    expect(r.status, text).toBeLessThan(300);
    return JSON.parse(text);
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const c = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(c, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Audit of settings");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    key = k.key;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("hides them on create and change, in the entry and in its event, and keeps the rest", async () => {
    await send("POST", "/webhooks", { url: "https://siem.example/hook", events: ["audit.recorded"] });
    const fields = { title: "name", body: "text" };
    const made = await send("POST", "/sources", { name: "Repo", type: "api", url: "https://api.example/items", config: { fields, pat: PAT, headers: { "X-Key": HEADER } } });
    await send("PATCH", `/sources/${made.id}`, { config: { fields, pat: PAT } });
    // A change without settings is recorded as before.
    await send("PATCH", `/sources/${made.id}`, { name: "Repo 2" });

    const entries = await sql<{ action: string; changes: Record<string, unknown> }[]>`
      SELECT action, changes FROM audit_log WHERE tenant_id = ${tenantId} AND target_type = 'sources' ORDER BY at`;
    expect(entries.map((e) => e.action)).toEqual(["sources.create", "sources.update", "sources.update"]);
    expect(entries[0]!.changes).toMatchObject({ name: "Repo", type: "api", config: { fields, pat: "[redacted]", headers: { "X-Key": "[redacted]" } } });
    expect(entries[1]!.changes).toEqual({ config: { fields, pat: "[redacted]" } });
    expect(entries[2]!.changes).toEqual({ name: "Repo 2" });
    const events = await sql<{ body: string }[]>`SELECT payload->>'body' AS body FROM jobs WHERE tenant_id = ${tenantId} AND type = 'deliver_webhook'`;
    expect(events.filter((e) => e.body.includes("sources."))).toHaveLength(3);
    const kept = JSON.stringify([entries, events]);
    expect(kept).not.toContain(PAT);
    expect(kept).not.toContain(HEADER);
  });
});
