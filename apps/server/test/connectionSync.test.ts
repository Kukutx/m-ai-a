/**
 * Loading the models connected in the console (1.0.59): one that cannot be loaded is left out by itself, and the others,
 * of its organization and of every other, still load. The administrator sees it on the connection.
 * The first part uses a stand-in database; the second needs TEST_DATABASE_URL (the schema is dropped and recreated).
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { migrate } from "../src/db/migrate.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import { createLogger } from "../src/lib/log.js";
import { ConnectionSync, type ModelConnectionRow } from "../src/models/connections.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const at = new Date("2026-12-01T10:00:00Z");
const row = (o: Partial<ModelConnectionRow> & Pick<ModelConnectionRow, "id" | "tenant_id">): ModelConnectionRow => ({
  name: o.id,
  provider: "openai-compatible",
  base_url: "https://llm.example.org/v1",
  model: "local",
  api_key_enc: null,
  api_key_hint: null,
  aliases: ["standard"],
  vision: false,
  context_tokens: null,
  enabled: true,
  trusted_private: false,
  input_price_per_mtok: null,
  output_price_per_mtok: null,
  output_marking: null,
  region: null,
  created_at: at,
  updated_at: at,
  ...o,
});
const registry = () => new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });

describe("loading the console's model connections", () => {
  /** A database that returns `rows` for the connections and no saved orders. */
  const setup = (rows: () => ModelConnectionRow[]) => {
    const sql = ((strings: TemplateStringsArray) => Promise.resolve(strings.join("?").includes("model_orders") ? [] : rows())) as unknown as Sql;
    const models = registry();
    const log = createLogger("silent");
    const warn = vi.spyOn(log, "warn");
    return { models, warn, sync: new ConnectionSync({ sql, key: Buffer.alloc(32, 1), allowPrivate: false }, models, log) };
  };

  // Each between two that load, in the order the rows are read.
  const faults = {
    "has the id of a deployment of the server's own configuration": () => row({ id: "extractive", tenant_id: "t_a" }),
    "cannot be made a model of": () =>
      Object.defineProperty(row({ id: "mdl_a1", tenant_id: "t_a" }), "vision", {
        get() {
          throw new Error("not readable");
        },
      }),
  };
  for (const [fault, make] of Object.entries(faults)) {
    it(`leaves out only one that ${fault}, and says so once until it is changed`, async () => {
      const bad = make();
      let rows = [row({ id: "mdl_0", tenant_id: "t_0" }), bad, row({ id: "mdl_a2", tenant_id: "t_a" }), row({ id: "mdl_b1", tenant_id: "t_b" })];
      const { models, warn, sync } = setup(() => rows);
      const loaded = (first = "mdl_a2") => {
        expect(models.tenantsWithDeployments().sort()).toEqual(["t_0", "t_a", "t_b"]);
        for (const id of ["mdl_0", "mdl_a2", "mdl_b1"]) expect(models.deployment(id)?.provider).toBe("openai-compatible");
        expect(models.serverDeployment("extractive")?.provider).toBe("builtin");
        expect(models.forTenant("t_a").firstModel("standard")?.id).toBe(first);
      };
      await sync.refresh();
      loaded();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![0]).toMatchObject({ connection: bad.id, tenantId: "t_a", err: expect.any(String) });
      expect(rows.map((r) => sync.loadFailed(r))).toEqual([false, true, false, false]);

      // Read again (every few seconds): not said again.
      await sync.refresh();
      loaded();
      expect(warn).toHaveBeenCalledTimes(1);

      // Saved again with the same fault: said once more.
      bad.updated_at = new Date(at.getTime() + 1000);
      await sync.refresh();
      expect(warn).toHaveBeenCalledTimes(2);

      // Put right (a new connection in its place): it loads, and is failed no more.
      rows = rows.map((r) => (r === bad ? row({ id: "mdl_a3", tenant_id: "t_a" }) : r));
      await sync.refresh();
      loaded("mdl_a3");
      expect(models.deployment("mdl_a3")?.provider).toBe("openai-compatible");
      expect(rows.some((r) => sync.loadFailed(r))).toBe(false);
      expect(warn).toHaveBeenCalledTimes(2);
    });
  }
});

const DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!DB)("a model connection that cannot be loaded, in the admin API (postgres)", () => {
  let sql: Sql;
  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  it("is marked for its own organization only, and no more once it is disconnected", async () => {
    sql = createSql(DB!, 4);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const s = createServices(cfg, { sql, log: createLogger("silent"), models: registry() });
    const app = createApp(s);
    const organization = async (name: string) => {
      const tenant = await createTenant(sql, name);
      const k = generateAdminKey();
      await insertAdminKey(sql, tenant, "test", k.hash, k.prefix);
      const call = async (method: string, path: string, body?: unknown) => {
        const r = await app.request(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${k.key}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
        const text = await r.text();
        expect(r.status, text).toBeLessThan(300);
        return text ? JSON.parse(text) : null;
      };
      const add = (n: string) => call("POST", "/model-connections", { name: n, provider: "openai-compatible", baseUrl: "https://llm.example.org/v1", model: "local", apiKey: "sk-0123456789" });
      return { call, add, list: async () => ((await call("GET", "/model-connections")) as { id: string; loadFailed?: boolean }[]).map((c) => [c.id, c.loadFailed ?? null]) };
    };
    const one = await organization("One");
    const two = await organization("Two");
    const broken = (await one.add("Broken")).id;
    const good = (await one.add("Good")).id;
    const theirs = (await two.add("Theirs")).id;
    // Its id is one the server's own configuration took since.
    await sql`UPDATE model_connections SET id = 'extractive', api_key_enc = NULL WHERE id = ${broken}`;
    await s.connections.refresh();
    expect((await one.list()).sort()).toEqual([["extractive", true], [good, null]].sort());
    expect(await two.list()).toEqual([[theirs, null]]);
    expect(s.models.deployment(good)?.provider).toBe("openai-compatible");
    expect(s.models.deployment(theirs)?.provider).toBe("openai-compatible");
    // Switched off, it is not loaded: nothing to put right.
    expect(await one.call("PATCH", "/model-connections/extractive", { enabled: false })).not.toHaveProperty("loadFailed");
    expect(await one.call("PATCH", "/model-connections/extractive", { enabled: true })).toMatchObject({ loadFailed: true });
    await one.call("DELETE", "/model-connections/extractive");
    expect(await one.list()).toEqual([[good, null]]);
  });
});
