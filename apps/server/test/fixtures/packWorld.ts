/**
 * An installation for the pack tests (TEST_DATABASE_URL; the schema is dropped and recreated): one organisation with an
 * assistant that uses one of everything, secrets in headers and inside addresses, console users of every reading role,
 * a second organisation, and a local server that counts any call the server makes (private addresses are allowed).
 */
import { createServer, type Server } from "node:http";
import { pino } from "pino";
import { expect } from "vitest";
import { McpServerInput, type ImportPlan } from "@m-ai-a/protocol";
import { generateAdminKey } from "../../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../../src/auth/console.js";
import { loadConfig } from "../../src/config.js";
import { createSql, type Sql } from "../../src/db/pool.js";
import { migrate } from "../../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../../src/db/store.js";
import { createApp } from "../../src/http/app.js";
import type { Services } from "../../src/http/env.js";
import { createMcpServer } from "../../src/mcp/servers.js";
import { ModelRegistry } from "../../src/models/registry.js";
import { createServices } from "../../src/services.js";

export const ORIGIN = "https://www.comune.example";
/** Values seeded into headers and addresses: never in a file, an answer, the audit log or a log line. */
export const MARKERS = ["MARKER_HEADER_1", "MARKER_HEADER_2", "MARKER_HEADER_3", "MARKER_HEADER_4", "MARKER_USER_1", "MARKER_QUERY_1", "MARKER_QUERY_2"];

export type Doc = Record<string, unknown> & { inputs: { name: string; type: string; suggested?: string; incomplete?: boolean }[] };
export type Obj = Record<string, unknown>;

/** `_port` is kept for the callers; the local server takes a free port (parallel jobs never clash). */
export function packWorld(_port?: number) {
  const db = process.env.TEST_DATABASE_URL;
  let server: Server | null = null;
  let app: ReturnType<typeof createApp>;

  const w = {
    db,
    /** The local server's address, known after setup. */
    local: "",
    sql: null as unknown as Sql,
    s: null as unknown as Services,
    /** Calls the local server received. */
    hits: 0,
    logLines: [] as string[],
    tenantId: "",
    adminKey: "",
    otherKey: "",
    otherTenantId: "",
    identitySecret: "",
    tokens: {} as Record<string, string>,
    ids: {} as Record<string, string>,

    async call(key: string, method: string, path: string, body?: unknown) {
      const r = await app.request(`/v1/admin${path}`, {
        method,
        headers: { authorization: `Bearer ${key}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      });
      const text = await r.text();
      let json: unknown = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        /* not JSON */
      }
      return { status: r.status, text, json: json as Record<string, unknown> & ImportPlan, headers: r.headers };
    },
    async admin(method: string, path: string, body?: unknown, status = 200) {
      const r = await w.call(w.adminKey, method, path, body);
      expect(r.status, r.text).toBe(status);
      return r.json as Record<string, any>;
    },
    exportOf: (id: string, key?: string) => w.call(key ?? w.adminKey, "POST", `/assistants/${id}/export`),
    async fileOf(id: string): Promise<Doc> {
      const r = await w.exportOf(id);
      expect(r.status, r.text).toBe(200);
      return JSON.parse(r.text) as Doc;
    },
    async dry(body: Record<string, unknown>, key?: string): Promise<ImportPlan> {
      const r = await w.call(key ?? w.adminKey, "POST", "/imports", body);
      expect(r.status, r.text).toBe(200);
      return r.json;
    },
    object(plan: ImportPlan, key: string) {
      const o = plan.objects.find((x) => x.key === key);
      expect(o, `${key} in ${plan.objects.map((x) => x.key).join(", ")}; blockers ${JSON.stringify(plan.blockers)}`).toBeTruthy();
      return o!;
    },
    codes: (list: { code: string }[]) => list.map((x) => x.code),
    /** A fingerprint of every table but the request limiter's and the keys' and sessions' last use. */
    async snapshot() {
      const tables = await w.sql<{ table_name: string }[]>`
        SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
          AND table_name NOT IN ('rate_limits', 'admin_keys', 'console_sessions') ORDER BY 1`;
      const out: Record<string, string> = {};
      for (const { table_name } of tables) {
        const [row] = await w.sql.unsafe<{ h: string }[]>(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM "${table_name}" t`);
        out[table_name] = row!.h;
      }
      return out;
    },
    async tenantKey(name: string) {
      const id = await createTenant(w.sql, name);
      const k = generateAdminKey();
      await insertAdminKey(w.sql, id, "test", k.hash, k.prefix);
      return { id, key: k.key };
    },

    async setup() {
      server = createServer((_req, res) => {
        w.hits++;
        res.setHeader("content-type", "application/json");
        res.end('{"items":[]}');
      });
      await new Promise<void>((ok) => server!.listen(0, "127.0.0.1", ok));
      const local = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      w.local = local;
      w.sql = createSql(db!, 6);
      await w.sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
      await migrate(w.sql);
      const cfg = loadConfig({
        SECRET_KEY: "test-secret-key-0123456789abcdefghijkl",
        DATABASE_URL: db,
        LOG_LEVEL: "debug",
        SERVE_WIDGET: "false",
        SERVE_CONSOLE: "false",
        OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true",
        INGEST_ALLOW_PRIVATE_NETWORKS: "true",
      });
      const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"], private: ["extractive"] } });
      const log = pino({ level: "debug" }, { write: (line: string) => void w.logLines.push(line) });
      w.s = createServices(cfg, { sql: w.sql, log, models });
      app = createApp(w.s);
      const a = await w.tenantKey("Comune");
      w.tenantId = a.id;
      w.adminKey = a.key;
      const other = await w.tenantKey("Altro ente");
      w.otherKey = other.key;
      w.otherTenantId = other.id;
      for (const role of ["editor", "analyst", "agent", "viewer"] as const) {
        const user = await createUser(w.sql, w.tenantId, { email: `${role}@comune.example`, name: role, role });
        w.tokens[role] = (await redeemLoginCode(w.sql, await createLoginCode(w.sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
      }
      const { ids, admin } = w;
      ids.manual = (await admin("POST", "/sources", { name: "Manuali", type: "manual" }, 201)).id;
      await admin("PUT", `/sources/${ids.manual}/documents`, { title: "Guida al servizio", url: "https://docs.comune.example/guida", content: "# Guida\n\nIl servizio si richiede allo sportello." });
      ids.doc = (await admin("GET", `/sources/${ids.manual}/documents`))[0].id;
      ids.answers = (await admin("POST", "/sources", { name: "Domande frequenti", type: "answers" }, 201)).id;
      await admin("PUT", `/sources/${ids.answers}/answers`, { question: "Quando apre lo sportello?", answer: "Dal lunedì al venerdì, 9-12." });
      await admin("PUT", `/sources/${ids.answers}/answers`, { question: "Dove si trova?", answer: "In piazza del Municipio 1." });
      ids.api = (await admin("POST", "/sources", {
        name: "Servizi", type: "api", url: `${local}/servizi?key=MARKER_QUERY_1`,
        config: { itemsPath: "items", fields: { title: "title", body: "body" }, headers: { Authorization: "Bearer MARKER_HEADER_1" } },
      }, 201)).id;
      ids.feed = (await admin("POST", "/sources", { name: "Domande del sito", type: "suggestions", url: `${local}/feed`, feed: { headers: { "X-Feed-Key": "MARKER_HEADER_4" } } }, 201)).id;
      ids.page = (await admin("POST", "/sources", { name: "Pagina", type: "url", url: "https://www.comune.example/orari" }, 201)).id;
      ids.action = (await admin("POST", "/actions", {
        name: "order_status", title: "Pratica", description: "Lo stato di una pratica", method: "GET",
        url: "https://bot:MARKER_USER_1@shop.example/orders/{id}?sig=MARKER_QUERY_2", headers: { "X-Api-Key": "MARKER_HEADER_2" }, confirm: true,
      }, 201)).id;
      // Created without contacting it (the route connects at once).
      ids.mcp = (await createMcpServer(w.sql, w.s.secretsKey, w.tenantId, McpServerInput.parse({ name: "anagrafe", title: "Anagrafe", url: `${local}/mcp`, headers: { Authorization: "MARKER_HEADER_3" } }))).id;
      ids.playbook = (await admin("POST", "/playbooks", { name: "cambio_residenza", title: "Cambio di residenza", description: "Quando qualcuno chiede di cambiare residenza.", instructions: "1. Chiedi il comune di provenienza." }, 201)).id;
      ids.assistant = (await admin("POST", "/assistants", {
        name: "Sportello", instructions: "Rispondi sui servizi. Vedi https://www.comune.example/servizi.",
        sourceIds: [ids.manual, ids.answers, ids.api, ids.page], actionIds: [ids.action], mcpServerIds: [ids.mcp], playbookIds: [ids.playbook],
        suggestionSources: { feedSourceId: ids.feed, verifiedAnswers: true }, templateId: "public-services",
      }, 201)).id;
      const widget = await admin("POST", "/widgets", {
        assistantId: ids.assistant, name: "Sito del Comune", allowedOrigins: [ORIGIN], dailyTokenBudget: 5000,
        theme: { links: [{ label: "Contatti", url: "https://www.comune.example/contatti" }] },
      }, 201);
      ids.widget = widget.widget.id;
      w.identitySecret = widget.identitySecret;
      ids.suite = (await admin("POST", "/evals", { name: "Domande di prova", assistantId: ids.assistant }, 201)).id;
      await admin("POST", `/evals/${ids.suite}/cases`, {
        cases: [
          { question: "Come si richiede il servizio?", expectedSources: [ids.doc] },
          { question: "E poi?", history: [{ role: "user", content: "Carta d'identità" }] },
          { question: "E poi?", history: [{ role: "user", content: "Passaporto" }] },
        ],
      }, 201);
      w.hits = 0;
    },
    /** Sixty dry runs a minute per organisation: the tests ask for more. */
    async resetLimits() {
      await w.sql`DELETE FROM rate_limits`;
    },
    async teardown() {
      await new Promise((ok) => (server ? server.close(ok) : ok(undefined)));
      if (!w.sql) return;
      await w.s.executor.shutdown(1000);
      await w.sql.end({ timeout: 5 });
    },
  };
  return w;
}
