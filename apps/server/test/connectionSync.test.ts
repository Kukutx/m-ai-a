/**
 * Loading the models admins connected in the console (ConnectionSync, 1.0.55): one connection that cannot be loaded is
 * left out on its own, and every other connection, of the same organisation and of the others, still loads. Before,
 * the first such row stopped the whole load. The database is a stand-in that returns the rows given.
 */
import { describe, expect, it, vi } from "vitest";
import type { Sql } from "../src/db/pool.js";
import { createLogger } from "../src/lib/log.js";
import { ConnectionSync, type ModelConnectionRow } from "../src/models/connections.js";
import { ModelRegistry } from "../src/models/registry.js";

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

/** A database that returns `rows` for the connections and no saved orders. */
const database = (rows: () => ModelConnectionRow[]) =>
  ((strings: TemplateStringsArray) => Promise.resolve(strings.join("?").includes("model_orders") ? [] : rows())) as unknown as Sql;

describe("loading the console's model connections", () => {
  it("leaves out only a connection that cannot be loaded, and says so once until it is saved again", async () => {
    // A connection whose id the server's own configuration uses, between two that load (sorted by organisation).
    let rows = [row({ id: "extractive", tenant_id: "t_a" }), row({ id: "mdl_a2", tenant_id: "t_a" }), row({ id: "mdl_b1", tenant_id: "t_b" })];
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const log = createLogger("silent");
    const warn = vi.spyOn(log, "warn");
    const sync = new ConnectionSync({ sql: database(() => rows), key: Buffer.alloc(32, 1), allowPrivate: false }, models, log);

    await sync.refresh();
    expect(models.tenantsWithDeployments().sort()).toEqual(["t_a", "t_b"]);
    expect(models.deployment("mdl_a2")?.provider).toBe("openai-compatible");
    expect(models.deployment("mdl_b1")?.provider).toBe("openai-compatible");
    // The server's own deployment stays what its configuration says.
    expect(models.serverDeployment("extractive")?.provider).toBe("builtin");
    expect(models.forTenant("t_a").firstModel("standard")?.id).toBe("mdl_a2");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatchObject({ connection: "extractive", tenantId: "t_a", err: expect.stringMatching(/server's own model configuration/) });

    // Loaded again (every 15 seconds): not said again.
    await sync.refresh();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(models.tenantsWithDeployments().sort()).toEqual(["t_a", "t_b"]);

    // Saved again (a new updated_at), still with that id: said once more.
    rows = rows.map((r) => (r.id === "extractive" ? { ...r, updated_at: new Date(at.getTime() + 1000) } : r));
    await sync.refresh();
    expect(warn).toHaveBeenCalledTimes(2);

    // Gone: the others stay.
    rows = rows.filter((r) => r.id !== "extractive");
    await sync.refresh();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(models.tenantsWithDeployments().sort()).toEqual(["t_a", "t_b"]);
  });
});
