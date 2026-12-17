/**
 * Kinds of knowledge source on the connector interface (1.0.55): every type has one, the rest of the server asks it
 * instead of naming types, GET /v1/admin/source-kinds describes them with their settings' JSON Schema, the bodies
 * clients send are taken as before (the settings now checked by the kind, with the same 400 paths), and no secret
 * ever comes back.
 */
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { ApiSourceConfig, SourceKindInfo, SourceType } from "@m-ai-a/protocol";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, dueSources, getSource, insertAdminKey, isPushedSource, readsWithHeaders, type SourceRow } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import { issueDetail, openApiDocument } from "../src/http/define.js";
import type { Services } from "../src/http/env.js";
import { isListSource, type ApiSyncState } from "../src/knowledge/apiSyncState.js";
import { apiConnector } from "../src/knowledge/connectors/api.js";
import type { SourceConnector, SyncContext } from "../src/knowledge/connectors/connector.js";
import { openHeaders } from "../src/knowledge/connectors/jsonApi.js";
import { documentsDigest, ingestSource, upsertDocument } from "../src/knowledge/ingest.js";
import { safeFetch } from "../src/knowledge/safeFetch.js";
import { connectorOf, isKnownSourceType, knownConnectorOf, readTypes, sourceKinds } from "../src/knowledge/connectors/registry.js";
import { checkSettings, hideWriteOnly, settingsJsonSchema, writeOnlyPaths } from "../src/knowledge/connectors/settings.js";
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
  });

  it("reads a kind it does not know (a newer version's) as cautiously as can be, and never changes it", () => {
    const unknown = connectorOf("csv");
    expect(unknown).toMatchObject({ type: "csv", intake: "read", address: true, credentials: true, list: false, schedule: { defaultHours: null, maxHours: null } });
    expect(unknown.config).toBeUndefined();
    expect(unknown.plan).toBeUndefined();
    expect(unknown.fetch).toBeUndefined();
    // Read paths: its address only to who may see credentials, nothing pushed, no list guard.
    expect([readsWithHeaders("csv" as SourceType), isPushedSource("csv" as SourceType), isListSource("csv")]).toEqual([true, false, false]);
    for (const name of ["constructor", "toString", "__proto__"]) expect(isKnownSourceType(name), name).toBe(false);
    expect(isKnownSourceType("api")).toBe(true);
    expect(() => knownConnectorOf("csv")).toThrow(/does not know csv sources/);
    expect(knownConnectorOf("api")).toBe(connectorOf("api"));
    expect(readTypes()).toEqual(["website", "sitemap", "url", "api", "suggestions"]);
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

/** A kind made up for the tests: a repository read with a token (`pat`), write-only and required, and a group with a write-only part. */
const fakeKind = (): SourceConnector => ({
  ...connectorOf("url"),
  type: "url",
  config: {
    schema: z
      .object({
        repo: z.string().min(1),
        pat: z.string().min(8).meta({ writeOnly: true }),
        auth: z.object({ user: z.string(), password: z.string().meta({ writeOnly: true }) }).optional(),
        keys: z.array(z.string().meta({ writeOnly: true })).optional(),
        either: z.union([z.string().meta({ writeOnly: true }), z.number()]).optional(),
      })
      .refine((v) => v.repo !== "forbidden", { message: "not that one", path: ["repo"] }),
    required: true,
    store: (input: Record<string, unknown>) => ({ config: { repo: input.repo } }),
  },
});

describe("a kind's settings, whatever the kind", () => {
  it("finds every write-only part in the JSON Schema of the settings, and hides them in a copy for the audit log", () => {
    const kind = fakeKind();
    expect(writeOnlyPaths(settingsJsonSchema(kind))).toEqual([["pat"], ["auth", "password"], ["keys", "*"], ["either"]]);
    expect(writeOnlyPaths(settingsJsonSchema(connectorOf("api")))).toEqual([["headers"]]);
    // A map hidden whole keeps the names of its entries (a header's), never a value.
    expect(hideWriteOnly(connectorOf("api"), { fields: { title: "t" }, headers: { "X-Key": "v", Authorization: "Bearer x" } })).toEqual({ fields: { title: "t" }, headers: { "X-Key": "[redacted]", Authorization: "[redacted]" } });
    const sent = { repo: "a/b", pat: "ghp_0123456789", auth: { user: "anna", password: "pw-secret" }, keys: ["k1", "k2"], either: "s3", other: 1 };
    expect(hideWriteOnly(kind, sent)).toEqual({ repo: "a/b", pat: "[redacted]", auth: { user: "anna", password: "[redacted]" }, keys: ["[redacted]", "[redacted]"], either: "[redacted]", other: 1 });
    // The settings sent are left as they were; empty values stay empty.
    expect(sent.pat).toBe("ghp_0123456789");
    expect(hideWriteOnly(kind, { repo: "a/b", pat: "" })).toEqual({ repo: "a/b", pat: "" });
    expect(hideWriteOnly(connectorOf("url"), { pat: "x" })).toEqual({ pat: "x" });
  });

  it("checks settings against the kind's schema, a change without its write-only fields, with the same 400 paths", () => {
    const kind = fakeKind();
    const fail = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return (e as { details?: unknown }).details;
      }
      throw new Error("no 400");
    };
    // Creating: the token is required.
    expect(fail(() => checkSettings(kind, { repo: "a/b" }))).toEqual([expect.objectContaining({ path: "config.pat" })]);
    expect(checkSettings(kind, { repo: "a/b", pat: "ghp_0123456789" })).toEqual({ repo: "a/b", pat: "ghp_0123456789" });
    // Changing: left out, the stored one stays (the kind's store decides); sent, it is checked as on creation.
    expect(checkSettings(kind, { repo: "a/b" }, true)).toEqual({ repo: "a/b" });
    expect(fail(() => checkSettings(kind, { repo: "a/b", pat: "short" }, true))).toEqual([expect.objectContaining({ path: "config.pat" })]);
    expect(checkSettings(kind, { repo: "a/b", auth: { user: "anna" } }, true)).toEqual({ repo: "a/b", auth: { user: "anna" } });
    expect(fail(() => checkSettings(kind, { repo: "a/b", pat: "ghp_0123456789", auth: { user: "anna" } }))).toEqual([expect.objectContaining({ path: "config.auth.password" })]);
    // Everything else as on creation, the schema's own checks included.
    expect(fail(() => checkSettings(kind, { repo: "" }, true))).toEqual([expect.objectContaining({ path: "config.repo" })]);
    expect(fail(() => checkSettings(kind, { repo: "forbidden" }, true))).toEqual([expect.objectContaining({ path: "config.repo", message: "not that one" })]);
  });

  it("lets a connector read the network only through its sync's fetch", () => {
    const dir = fileURLToPath(new URL("../src/knowledge/connectors/", import.meta.url));
    // jsonApi.ts is the reader the api connector calls: it takes the sync's fetch (ApiReadOptions.fetch).
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".ts") && x !== "jsonApi.ts")) {
      // The code without its comments; a method named fetch (`async fetch(`) is not a call.
      const code = readFileSync(join(dir, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      expect(code, f).not.toMatch(/(?<!(?:[.\w]|async\s))fetch\(|globalThis\.fetch|node:https?|node:net|undici|safeFetch/);
    }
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
    let requests = 0;
    const ctx: SyncContext = {
      sql,
      log: createLogger("silent"),
      tenantId,
      // The sync's fetch, the outbound checks bound (here private addresses allowed, for the local stand-in).
      fetch: (url, o) => (requests++, safeFetch(url, { ...o, allowPrivate: true })),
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
    return { ctx, stored, checks: () => checks, requests: () => requests };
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

  it("describes a source's settings in the API reference as an api source's ApiSourceConfig or another kind's object", () => {
    const doc = openApiDocument("https://example.org", "test") as { paths: Record<string, Record<string, { requestBody?: { content: Record<string, { schema: { properties: Record<string, unknown> } }> } }>> };
    for (const [path, method] of [["/v1/admin/sources", "post"], ["/v1/admin/sources/{id}", "patch"]] as const) {
      const config = doc.paths[path]![method]!.requestBody!.content["application/json"]!.schema.properties.config as { anyOf: { type?: string; properties?: Record<string, { writeOnly?: boolean }>; required?: string[] }[] };
      expect(config.anyOf, path).toHaveLength(2);
      expect(Object.keys(config.anyOf[0]!.properties!)).toEqual(expect.arrayContaining(["itemsPath", "fields", "pagination", "headers"]));
      expect(config.anyOf[0]!.properties!.headers!.writeOnly).toBe(true);
      expect(config.anyOf[1]).toMatchObject({ type: "object" });
      expect(config).not.toHaveProperty("propertyNames");
    }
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
    // Every request through the sync's own fetch.
    expect(run.requests()).toBe(2);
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
  it("reads like the sync's own api branch: the same documents, notes, validators and list", async () => {
    const config = { itemsPath: "data", fields: { id: "id", title: "name", body: "text" }, pagination: { type: "page", size: 2 } };
    const bySync = await admin("POST", "/sources", { name: "By the sync", type: "api", url: `${base}/items`, config }, 201);
    const byConnector = await admin("POST", "/sources", { name: "By the connector", type: "api", url: `${base}/items`, config }, 201);
    const deps = { ...s.ingest, apiPageDelayMs: 0 };
    /** What a read stored, without what names the source. */
    const documents = (id: string) =>
      sql<{ external_id: string; title: string; url: string | null; content_hash: string; chunks: string[] }[]>`
        SELECT d.external_id, d.title, d.url, d.content_hash, array(SELECT c.content FROM chunks c WHERE c.document_id = d.id ORDER BY c.ord) AS chunks
        FROM documents d WHERE d.source_id = ${id} ORDER BY d.external_id`;
    /** The connector's read, its documents stored as the sync stores them. */
    const connectorRead = async () => {
      const source = (await getSource(sql, tenantId, byConnector.id))!;
      const ctx: SyncContext = {
        sql,
        log: createLogger("silent"),
        tenantId,
        fetch: (url, o) => safeFetch(url, { ...o, allowPrivate: true }),
        allowPrivate: true,
        secretsKey: s.secretsKey,
        pageDelayMs: 0,
        state: null,
        check: () => {},
        store: (doc) => upsertDocument(deps, source, doc),
        endsRead: () => false,
      };
      return apiConnector.fetch!(source, await apiConnector.plan!(source, ctx), ctx);
    };
    for (const pageFails of [false, true]) {
      failing = pageFails;
      await ingestSource(deps, tenantId, bySync.id);
      const read = await connectorRead();
      const synced = (await getSource(sql, tenantId, bySync.id))!;
      const state = synced.sync_state as ApiSyncState | null;
      expect(synced.status, `page fails: ${pageFails}`).toBe("succeeded");
      // The same documents, and what the sync said is what the read says.
      expect(await documents(byConnector.id)).toEqual(await documents(bySync.id));
      expect(read.notes.join("; ") || null).toBe(synced.last_error);
      expect(read.partialNotes).toEqual(state?.partial?.notes ?? []);
      if (!pageFails) {
        // A complete read: the validators the sync kept, and the list it measured.
        expect(read.validators!.pages).toEqual(state!.pages);
        expect(read.list).toEqual({ items: state!.goodItems, failed: false });
        expect(read.partial).toBeNull();
      } else {
        // A read in part: no validators kept, nothing removed, the last complete list's measure kept.
        expect(read.validators).toBeNull();
        expect(state!.pages).toBeUndefined();
        expect(read.partial).not.toBeNull();
        expect(read.list).toEqual({ items: 2, failed: true });
        expect(state!.goodItems).toBe(3);
      }
    }
    failing = false;
  });

  it("answers for a source of a kind it does not know, and neither changes nor reads it", async () => {
    // A row a newer version wrote (its type is not in this version's check).
    await sql`ALTER TABLE knowledge_sources DROP CONSTRAINT IF EXISTS knowledge_sources_type_check`;
    const id = "src_newkind";
    await sql`INSERT INTO knowledge_sources (id, tenant_id, name, type, url, access, max_pages, sync_interval_hours, config, secret_headers_enc)
              VALUES (${id}, ${tenantId}, 'Newer', 'csv', ${`${base}/data.csv`}, ${["public"]}, 10, 1, ${sql.json({ sheet: "x" })}, NULL)`;
    await sql`UPDATE knowledge_sources SET updated_at = now() - interval '2 hours' WHERE id = ${id}`;
    try {
      const listed = (await admin("GET", "/sources", undefined, 200)).find((x: { id: string }) => x.id === id);
      expect(listed).toMatchObject({ type: "csv", config: null });
      expect((await admin("GET", `/sources/${id}`, undefined, 200)).config).toBeNull();
      // Never changed by a server that does not know it.
      expect((await call("PATCH", `/sources/${id}`, { name: "Renamed" })).status).toBe(409);
      // Not scheduled here, and a sync asked of it fails saying why.
      expect((await dueSources(sql, 500)).map((x) => x.id)).not.toContain(id);
      await expect(ingestSource({ ...s.ingest, apiPageDelayMs: 0 }, tenantId, id)).rejects.toThrow(/cannot read csv sources/);
    } finally {
      await sql`DELETE FROM knowledge_sources WHERE id = ${id}`;
    }
  });
});
