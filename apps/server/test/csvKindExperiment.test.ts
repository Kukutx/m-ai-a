/** Experiment: a new source kind (csv) through the connector interface, end to end. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { ingestSource } from "../src/knowledge/ingest.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
let csv = 'code;name;text\n1;Ufficio anagrafe;"Apre il lunedì; chiude alle 12."\n2;Ufficio tributi;Riceve su appuntamento il martedì.\n3;Biblioteca;Aperta dal martedì al sabato.\n';
let site: Server;
let base: string;

beforeAll(async () => {
  site = createServer((_rq, rs) => rs.writeHead(200, { "content-type": "text/csv" }).end(csv));
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => site.close(() => r())));

describe.skipIf(!DB)("a csv kind (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;
  const admin = async (method: string, path: string, body?: unknown, status?: number) => {
    const r = await app.request(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${adminKey}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const c = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", INGEST_ALLOW_PRIVATE_NETWORKS: "true" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(c, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Csv");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
  });
  afterAll(async () => {
    await s?.executor.shutdown(1000);
    await sql?.end({ timeout: 5 });
  });

  it("is listed with its settings' schema, checked on save, read and pruned by the shared sync", async () => {
    const kinds = await admin("GET", "/source-kinds", undefined, 200);
    expect(kinds.find((k: { type: string }) => k.type === "csv")).toMatchObject({ intake: "read", unit: "items", config: { required: true, schema: { type: "object", required: expect.arrayContaining(["titleColumn", "textColumns"]) } } });
    const bad = await admin("POST", "/sources", { name: "Uffici", type: "csv", url: `${base}/uffici.csv`, config: { titleColumn: "name" } }, 400);
    expect(bad.error.details[0]).toMatchObject({ path: "config.textColumns" });
    const src = await admin("POST", "/sources", { name: "Uffici", type: "csv", url: `${base}/uffici.csv`, config: { titleColumn: "name", textColumns: ["text"], idColumn: "code", delimiter: ";" } }, 201);
    expect(src.config).toMatchObject({ titleColumn: "name", delimiter: ";" });
    await ingestSource(s.ingest, tenantId, src.id);
    const docs = async () =>
      (await sql<{ external_id: string; title: string; content: string }[]>`
        SELECT d.external_id, d.title, (SELECT string_agg(c.content, ' ' ORDER BY c.ord) FROM chunks c WHERE c.document_id = d.id) AS content
        FROM documents d WHERE d.source_id = ${src.id} ORDER BY d.external_id`).map((d) => [d.external_id, d.title, d.content]);
    expect(await docs()).toEqual([
      ["1", "Ufficio anagrafe", expect.stringContaining("Apre il lunedì; chiude alle 12.")],
      ["2", "Ufficio tributi", expect.stringContaining("Riceve su appuntamento il martedì.")],
      ["3", "Biblioteca", expect.stringContaining("Aperta dal martedì al sabato.")],
    ]);
    csv = "code;name;text\n1;Ufficio anagrafe;Apre il lunedì e il giovedì.\n3;Biblioteca;Aperta dal martedì al sabato.\n";
    await ingestSource(s.ingest, tenantId, src.id);
    expect((await docs()).map((d) => d[0])).toEqual(["1", "3"]);
    expect(await admin("GET", `/sources/${src.id}`, undefined, 200)).toMatchObject({ status: "succeeded", documentCount: 2, lastError: null });
  });
});
