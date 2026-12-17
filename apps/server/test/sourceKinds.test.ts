/**
 * Kinds of knowledge source on the connector interface (1.0.55): every type has one, the rest of the server asks it
 * instead of naming types, GET /v1/admin/source-kinds describes them with their settings' JSON Schema, the bodies
 * clients send are taken as before (the settings now checked by the kind, with the same 400 paths), and no secret
 * ever comes back.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { ApiSourceConfig, SourceKindInfo, SourceType } from "@m-ai-a/protocol";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, getSource, insertAdminKey, isPushedSource, readsWithHeaders, type SourceRow } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import { issueDetail } from "../src/http/define.js";
import type { Services } from "../src/http/env.js";
import { isListSource } from "../src/knowledge/apiSyncState.js";
import { apiConnector } from "../src/knowledge/connectors/api.js";
import type { SyncContext } from "../src/knowledge/connectors/connector.js";
import { openHeaders } from "../src/knowledge/connectors/jsonApi.js";
import { documentsDigest } from "../src/knowledge/ingest.js";
import { connectorOf, sourceKinds } from "../src/knowledge/connectors/registry.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const SECRET = "s3cret-value-never-returned";
const FEED_SECRET = "feed-s3cret-never-returned";
const KEY = Buffer.alloc(32, 7);

describe("the kinds of source", () => {
  it("has one connector for every type, named by it, in the order a console offers them", () => {
    for (const type of SourceType.options) {
      const c = connectorOf(type);
      expect(c.type).toBe(type);
      expect(c.title.length).toBeGreaterThan(0);
      expect(c.description.length).toBeGreaterThan(0);
    }
    expect(sourceKinds().map((k) => k.type)).toEqual(["website", "sitemap", "url", "api", "suggestions", "manual", "answers"]);
    for (const k of sourceKinds()) SourceKindInfo.parse(k);
    expect(() => connectorOf("ftp")).toThrow(/unknown source type/);
  });

  it("answers what the server asked of each type before, the same way", () => {
    const before = {
      url: { headers: false, pushed: false, list: false },
      sitemap: { headers: false, pushed: false, list: true },
      website: { headers: false, pushed: false, list: false },
      manual: { headers: false, pushed: true, list: false },
      answers: { headers: false, pushed: true, list: false },
      api: { headers: true, pushed: false, list: true },
      suggestions: { headers: true, pushed: false, list: false },
    } satisfies Record<SourceType, unknown>;
    for (const [type, was] of Object.entries(before)) {
      expect({ headers: readsWithHeaders(type as SourceRow["type"]), pushed: isPushedSource(type as SourceRow["type"]), list: isListSource(type) }, type).toEqual(was);
    }
    expect(connectorOf("manual").intake).toBe("documents");
    expect(connectorOf("answers").intake).toBe("answers");
    expect(connectorOf("api").unit).toBe("items");
    expect(connectorOf("website").unit).toBe("pages");
  });

  it("describes an api source's settings with their JSON Schema, headers write-only", () => {
    const api = sourceKinds().find((k) => k.type === "api")!;
    expect(api).toMatchObject({ intake: "read", unit: "items", address: true, credentials: true, list: true, schedule: { defaultHours: null, maxHours: null }, config: { required: true } });
    const schema = api.config!.schema as { properties: Record<string, { writeOnly?: boolean }>; required: string[] };
    expect(Object.keys(schema.properties)).toEqual(expect.arrayContaining(["itemsPath", "fields", "pagination", "headers"]));
    expect(schema.required).toEqual(["fields"]);
    expect(schema.properties.headers!.writeOnly).toBe(true);
    for (const k of sourceKinds().filter((x) => x.type !== "api")) expect(k.config, k.type).toBeNull();
    expect(sourceKinds().find((k) => k.type === "suggestions")).toMatchObject({ credentials: true, schedule: { defaultHours: 24, maxHours: 144 } });
  });

  it("stores an api source's headers sealed apart, never among its settings", () => {
    const store = apiConnector.config!.store;
    const cfg = ApiSourceConfig.parse({ fields: { title: "name", body: "text" }, headers: { "X-Api-Key": SECRET } });
    const created = store(cfg, { secretsKey: KEY, before: null });
    expect(JSON.stringify(created.config)).not.toContain(SECRET);
    expect(created.config).toMatchObject({ headerNames: ["X-Api-Key"] });
    expect(openHeaders(KEY, created.secretHeadersEnc ?? null, { kind: "source", id: "src_1", tenantId: "t_1" })).toEqual({ "X-Api-Key": SECRET });
    // A change without headers keeps the stored ones and their names; `{}` removes them.
    const before = { config: created.config } as unknown as SourceRow;
    const kept = store(ApiSourceConfig.parse({ fields: { title: "name", body: "text" } }), { secretsKey: KEY, before });
    expect(kept.secretHeadersEnc).toBeUndefined();
    expect(kept.config).toMatchObject({ headerNames: ["X-Api-Key"] });
    const removed = store(ApiSourceConfig.parse({ fields: { title: "name", body: "text" }, headers: {} }), { secretsKey: KEY, before });
    expect(removed.config).toMatchObject({ headerNames: [] });
    expect(openHeaders(KEY, removed.secretHeadersEnc ?? null, { kind: "source", id: "src_1", tenantId: "t_1" })).toEqual({});
    // A new source without headers has none sealed.
    const bare = store(ApiSourceConfig.parse({ fields: { title: "name", body: "text" } }), { secretsKey: KEY, before: null });
    expect(bare.config).toMatchObject({ headerNames: [] });
    expect(openHeaders(KEY, bare.secretHeadersEnc ?? null, { kind: "source", id: "src_1", tenantId: "t_1" })).toEqual({});
  });
});

describe.skipIf(!DB)("the kinds of source through the admin API (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;
  let site: Server;
  let base: string;
  const call = async (method: string, path: string, body?: unknown, key: string | null = adminKey) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    return { status: r.status, text, body: text ? JSON.parse(text) : null };
  };
  const admin = async (method: string, path: string, body: unknown, status: number) => {
    const r = await call(method, path, body);
    expect(r.status, r.text).toBe(status);
    return r.body;
  };
  let failing = false;
  const ITEMS = [1, 2, 3].map((id) => ({ id, name: `Item ${id}`, text: `Text of item number ${id}, long enough to index.` }));
  /** A sync's context around the api connector: documents "stored" in a list, item `failId` refused, a lost lease as `ends`. */
  const context = (state: SyncContext["state"], failId: string | null = null, ends = false) => {
    const stored: string[] = [];
    let checks = 0;
    const ctx: SyncContext = {
      sql,
      log: createLogger("silent"),
      tenantId,
      allowPrivate: true,
      secretsKey: s.secretsKey,
      pageDelayMs: 0,
      state,
      check: () => void checks++,
      store: async (doc) => {
        if (doc.externalId === failId) throw ends ? new Error("lease lost") : new Error("could not store");
        stored.push(doc.externalId);
      },
      endsRead: (err) => ends && (err as Error).message === "lease lost",
    };
    return { ctx, stored, checks: () => checks };
  };
  /** The 400 details the protocol gave before 1.0.55, when it checked an api source's `config` itself. */
  const protocolDetails = (config: unknown) => z.object({ config: ApiSourceConfig }).safeParse({ config }).error!.issues.map(issueDetail);

  beforeAll(async () => {
    site = createServer((rq, rs) => {
      const u = new URL(rq.url ?? "/", "http://x");
      if (u.pathname !== "/items") return rs.writeHead(200, { "content-type": "application/json" }).end("[]");
      // Two items a page, three in all; page 2 fails while `failing`, and every page has its validator.
      const page = Number(u.searchParams.get("page") ?? "1");
      if (page === 2 && failing) return rs.writeHead(500).end("busy");
      const etag = `"p${page}"`;
      if (rq.headers["if-none-match"] === etag) return rs.writeHead(304, { etag }).end();
      rs.writeHead(200, { "content-type": "application/json", etag }).end(JSON.stringify({ data: ITEMS.slice((page - 1) * 2, page * 2) }));
    });
    await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const c = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", INGEST_ALLOW_PRIVATE_NETWORKS: "true" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(c, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Source kinds");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
  });

  afterAll(async () => {
    await new Promise<void>((r) => site?.close(() => r()));
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("lists the kinds to a signed-in admin only", async () => {
    expect((await call("GET", "/source-kinds", undefined, null)).status).toBe(401);
    const kinds = await admin("GET", "/source-kinds", undefined, 200);
    expect(kinds).toEqual(JSON.parse(JSON.stringify(sourceKinds())));
  });

  it("takes every kind's create and change bodies as before, and never returns a secret", async () => {
    const api = { itemsPath: "data", fields: { id: "id", title: "name", body: "text" }, pagination: { type: "page", size: 2 } };
    const bodies: Record<SourceType, Record<string, unknown>> = {
      url: { name: "Page", type: "url", url: `${base}/page` },
      sitemap: { name: "Map", type: "sitemap", url: `${base}/sitemap.xml`, maxPages: 50, syncIntervalHours: 24 },
      website: { name: "Site", type: "website", url: `${base}/`, access: ["public"], description: "Offices and opening hours" },
      manual: { name: "Notes", type: "manual" },
      answers: { name: "Checked", type: "answers" },
      api: { name: "Catalog", type: "api", url: `${base}/catalog`, config: { ...api, headers: { "X-Api-Key": SECRET } } },
      suggestions: { name: "Most searched", type: "suggestions", url: `${base}/feed`, feed: { itemsPath: "data", headers: { "X-Feed-Key": FEED_SECRET } } },
    };
    const made: Record<string, { id: string; type: string; config: unknown; feed: unknown; syncIntervalHours: number | null }> = {};
    for (const [type, body] of Object.entries(bodies)) made[type] = await admin("POST", "/sources", body, 201);
    expect(made.api).toMatchObject({ config: { itemsPath: "data", headerNames: ["X-Api-Key"], pagination: { type: "page", size: 2 }, headersUnreadable: false }, syncIntervalHours: null });
    expect(made.suggestions).toMatchObject({ feed: { itemsPath: "data", headerNames: ["X-Feed-Key"] }, config: null, syncIntervalHours: 24 });
    for (const type of ["url", "sitemap", "website", "manual", "answers"]) expect(made[type]!.config, type).toBeNull();

    const patches: Record<SourceType, Record<string, unknown>> = {
      url: { name: "Page 2", url: `${base}/page2` },
      sitemap: { maxPages: 60, syncIntervalHours: null },
      website: { description: null, access: ["users"] },
      manual: { name: "Notes 2" },
      answers: { name: "Checked 2" },
      api: { config: { ...api, itemsPath: "items" } },
      suggestions: { feed: { itemsPath: "list" }, syncIntervalHours: 48 },
    };
    for (const [type, body] of Object.entries(patches)) await admin("PATCH", `/sources/${made[type]!.id}`, body, 200);
    const apiNow = await admin("GET", `/sources/${made.api!.id}`, undefined, 200);
    // Settings changed without headers keep the stored ones.
    expect(apiNow.config).toMatchObject({ itemsPath: "items", headerNames: ["X-Api-Key"] });
    const [row] = await sql<{ secret_headers_enc: string | null }[]>`SELECT secret_headers_enc FROM knowledge_sources WHERE id = ${made.api!.id}`;
    expect(openHeaders(s.secretsKey, row!.secret_headers_enc, { kind: "source", id: made.api!.id, tenantId })).toEqual({ "X-Api-Key": SECRET });

    const seen = [
      (await call("GET", "/source-kinds")).text,
      (await call("GET", "/sources")).text,
      ...(await Promise.all(Object.values(made).map(async (m) => (await call("GET", `/sources/${m.id}`)).text))),
      (await call("PATCH", `/sources/${made.api!.id}`, { name: "Catalog 2" })).text,
      JSON.stringify(made),
    ].join("\n");
    expect(seen).not.toContain(SECRET);
    expect(seen).not.toContain(FEED_SECRET);
    const stored = await sql<{ config: unknown }[]>`SELECT config FROM knowledge_sources WHERE tenant_id = ${tenantId}`;
    expect(JSON.stringify(stored)).not.toMatch(new RegExp(`${SECRET}|${FEED_SECRET}`));
  });

  it("refuses api settings with the details the protocol gave, at config.<field>", async () => {
    const missing = await admin("POST", "/sources", { name: "No config", type: "api", url: `${base}/catalog` }, 400);
    expect(missing.error).toMatchObject({ message: "invalid body", details: [{ path: "config", message: "config is required for api sources", code: "custom" }] });
    for (const bad of [{ itemsPath: "data" }, { fields: { title: "", body: "text" } }, { fields: { title: "name", body: "text" }, pagination: { type: "pages" } }, { fields: { title: "name", body: "text" }, headers: { "bad header": "x" } }]) {
      const created = await admin("POST", "/sources", { name: "Bad", type: "api", url: `${base}/catalog`, config: bad }, 400);
      expect(created.error.message).toBe("invalid body");
      expect(created.error.details).toEqual(protocolDetails(bad));
      expect(created.error.details[0].path).toMatch(/^config\./);
    }
    const src = (await admin("GET", "/sources", undefined, 200)).find((x: { type: string }) => x.type === "api");
    const changed = await admin("PATCH", `/sources/${src.id}`, { config: { itemsPath: 7, fields: { title: "name", body: "text" } } }, 400);
    expect(changed.error.details).toEqual(protocolDetails({ itemsPath: 7, fields: { title: "name", body: "text" } }));
    expect(changed.error.details[0].path).toBe("config.itemsPath");
  });

  it("sends documents and answers to the sources that take them, and syncs only those read", async () => {
    const list = await admin("GET", "/sources", undefined, 200);
    const of = (type: string) => list.find((x: { type: string }) => x.type === type);
    expect((await admin("POST", `/sources/${of("manual").id}/sync`, {}, 400)).error.message).toMatch(/PUT \/documents/);
    expect((await admin("POST", `/sources/${of("answers").id}/sync`, {}, 400)).error.message).toMatch(/PUT \/answers/);
    const doc = { title: "Opening hours", content: "The offices open at nine." };
    await admin("PUT", `/sources/${of("manual").id}/documents`, doc, 200);
    expect((await admin("PUT", `/sources/${of("answers").id}/documents`, doc, 400)).error.message).toMatch(/PUT \/answers/);
    expect((await admin("PUT", `/sources/${of("website").id}/documents`, doc, 400)).error.message).toMatch(/only be pushed to manual sources/);
    expect((await admin("POST", `/sources/${of("api").id}/files`, undefined, 400)).error.message).toMatch(/only be added to manual sources/);
  });

  it("reads an api source through its connector as the sync's own branch does", async () => {
    const config = { itemsPath: "data", fields: { id: "id", title: "name", body: "text" }, pagination: { type: "page", size: 2 } };
    const made = await admin("POST", "/sources", { name: "Paged", type: "api", url: `${base}/items`, config }, 201);
    const source = (await getSource(sql, tenantId, made.id))!;
    const api = apiConnector;

    // A complete read: every item stored, its list measured, the validators kept for the next read.
    failing = false;
    let run = context(null);
    const plan = await api.plan!(source, run.ctx);
    const read = await api.fetch!(source, plan, run.ctx);
    expect(run.stored).toEqual(["1", "2", "3"]);
    expect(run.checks()).toBeGreaterThan(0);
    expect(read).toMatchObject({ attempted: 3, failures: 0, kept: [], partial: null, notes: [], partialNotes: [], list: { items: 3, failed: false } });
    expect(read.validators!.key).toBe(plan.key);
    expect(read.validators!.pages.map((p) => p.etag)).toEqual(['"p1"', '"p2"']);

    // The same validators while the documents are as that read left them: nothing changed, nothing stored.
    const state = { key: plan.key, pages: read.validators!.pages, documents: await documentsDigest(sql, source.id) };
    run = context(state);
    const again = await api.fetch!(source, await api.plan!(source, run.ctx), run.ctx);
    expect(again.unchanged).toEqual({ requests: 2 });
    expect(run.stored).toEqual([]);
    // Other documents since: the validators no longer count.
    run = context({ ...state, documents: "other" });
    expect((await api.plan!(source, run.ctx)).known).toBeUndefined();

    // An item that could not be stored is kept as it was and makes the read incomplete for an acceptance.
    run = context(null, "2");
    const oneFailed = await api.fetch!(source, await api.plan!(source, run.ctx), run.ctx);
    expect(run.stored).toEqual(["1", "3"]);
    expect(oneFailed).toMatchObject({ attempted: 3, failures: 1, kept: ["2"], partial: null, notes: ["1 item(s) failed"], list: { items: 3, failed: true } });

    // A lost lease ends the read.
    run = context(null, "2", true);
    await expect(api.fetch!(source, await api.plan!(source, run.ctx), run.ctx)).rejects.toThrow("lease lost");

    // A page that fails: read in part, nothing to remove, said once; no validators of a read in part.
    failing = true;
    run = context(null);
    const partial = await api.fetch!(source, await api.plan!(source, run.ctx), run.ctx);
    expect(run.stored).toEqual(["1", "2"]);
    expect(partial.partial).toMatch(/page 2|HTTP 500|500/);
    expect(partial).toMatchObject({ attempted: 2, failures: 1, kept: [], partialNotes: [], list: { items: 2, failed: true }, validators: null });
    expect(partial.notes).toEqual([`could not read ${partial.partial}, so nothing was removed`]);
    failing = false;

    // No settings: the sync fails with its code before any request.
    run = context(null);
    await expect(api.plan!({ ...source, config: null }, run.ctx)).rejects.toMatchObject({ syncError: { code: "settings_missing" } });
  });
});
