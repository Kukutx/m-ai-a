/**
 * A suggested assistant name (`nameIsSuggestion`, 1.0.55, Quick setup's) is made free in the insert's transaction:
 * setups at once never get the same name, and a name sent without the flag is kept as sent. Needs TEST_DATABASE_URL
 * for the second part.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, freeName, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;

describe("freeName", () => {
  it("keeps a free name, else takes the first free number from 2, within 100 characters", () => {
    expect(freeName("Help", new Set(["Other"]))).toBe("Help");
    expect(freeName("Help", new Set(["Help"]))).toBe("Help (2)");
    expect(freeName("Help", new Set(["Help", "Help (2)", "Help (4)"]))).toBe("Help (3)");
    const long = "x".repeat(100);
    expect(freeName(long, new Set([long]))).toBe(`${"x".repeat(96)} (2)`);
  });

  it("never cuts a character such as an emoji in half, so the stored name still counts as taken", () => {
    // 100 UTF-16 units with the emoji where « (2)» begins: it goes whole.
    const stem = `${"a".repeat(95)}\u{1F600}bbb`;
    const first = freeName(stem, new Set([stem]));
    expect(first).toBe(`${"a".repeat(95)} (2)`);
    // As the database gives it back (UTF-8 both ways), the next suggestion sees it and takes the next number.
    const stored = Buffer.from(first, "utf8").toString("utf8");
    expect(freeName(stem, new Set([stem, stored]))).toBe(`${"a".repeat(95)} (3)`);
    // An emoji that fits stays.
    const fits = `${"a".repeat(94)}\u{1F600}bbbb`;
    expect(freeName(fits, new Set([fits]))).toBe(`${"a".repeat(94)}\u{1F600} (2)`);
  });
});

describe.skipIf(!DB)("a suggested assistant name (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let key: string;
  let otherKey: string;

  const create = async (body: Record<string, unknown>, as = key) => {
    const r = await app.request("/v1/admin/assistants", {
      method: "POST",
      headers: { authorization: `Bearer ${as}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(r.status, await r.clone().text()).toBe(201);
    return ((await r.json()) as { name: string }).name;
  };

  beforeAll(async () => {
    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    for (const [name, set] of [["Names", (k: string) => (key = k)], ["Other names", (k: string) => (otherKey = k)]] as const) {
      const tenant = await createTenant(sql, name);
      const k = generateAdminKey();
      await insertAdminKey(sql, tenant, "test", k.hash, k.prefix);
      set(k.key);
    }
  });

  afterAll(async () => {
    if (!sql) return;
    await s.executor.shutdown(1000);
    await sql.end({ timeout: 5 });
  });

  it("gives setups at once each a free name, and keeps a name sent without the flag", async () => {
    expect(await create({ name: "Customer support" })).toBe("Customer support");
    const names = await Promise.all(Array.from({ length: 5 }, () => create({ name: "Customer support", nameIsSuggestion: true })));
    expect(new Set(names).size).toBe(5);
    expect([...names].sort()).toEqual(["Customer support (2)", "Customer support (3)", "Customer support (4)", "Customer support (5)", "Customer support (6)"]);
    // A free suggestion is kept, and another tenant's names do not count.
    expect(await create({ name: "Front desk", nameIsSuggestion: true })).toBe("Front desk");
    expect(await create({ name: "Customer support", nameIsSuggestion: true }, otherKey)).toBe("Customer support");
    // Typed by the admin: kept as sent, as before.
    expect(await create({ name: "Customer support" })).toBe("Customer support");
  });
});
