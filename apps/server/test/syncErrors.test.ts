/**
 * Why a sync failed, as a code with its figures (SourceSyncError, 1.0.52, C08): the console words it in the person's
 * language with what to do, and the server's own words stay in lastError. The classification without a database,
 * then real syncs against sites on this machine that fail in each way.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { ApiHeadersNeedHttps, ApiNoText, ApiPageError, ApiThrottled } from "../src/knowledge/connectors/jsonApi.js";
import { RobotsUnreachable, SiteUnreachable } from "../src/knowledge/crawl.js";
import { ingestGaveUp, ingestSource } from "../src/knowledge/ingest.js";
import { STOPPED_ERROR } from "../src/knowledge/jobs.js";
import { FetchBlockedError } from "../src/knowledge/safeFetch.js";
import { storedSyncError } from "../src/knowledge/syncErrorView.js";
import { pageErrorOf, SyncFailure, syncErrorOf } from "../src/knowledge/syncErrors.js";
import { UnreadableSecretError } from "../src/lib/storedSecrets.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
/** Errors as fetch (undici) reports them: a TypeError "fetch failed" with the network error as its cause. */
const fetchFailed = (code: string, message: string) => new TypeError("fetch failed", { cause: Object.assign(new Error(message), { code }) });

describe("the code of a failed sync", () => {
  const api = { url: "https://api.example.com/v1/news?key=secret", config: { itemsPath: "data.items" } };

  it("comes with the error when it was known where it was thrown", () => {
    expect(syncErrorOf(new SyncFailure("the feed returned no items", { code: "feed_empty", params: {} }), api)).toEqual({ code: "feed_empty", params: {} });
  });

  it("reads why a site gave no answer from the error's codes, never from its words", () => {
    expect(syncErrorOf(new SiteUnreachable("the site does not answer", "https://timeout.invalid", "not_found"), { url: "https://timeout.invalid/help/" })).toEqual({
      code: "site_unreachable",
      params: { url: "https://timeout.invalid", reason: "not_found" },
    });
    expect(syncErrorOf(new RobotsUnreachable("robots.txt answered HTTP 503", 503), { url: "https://www.example.com/help/" })).toEqual({
      code: "robots_unreachable",
      params: { status: 503, url: "https://www.example.com/robots.txt" },
    });
  });

  it("names the API's own problems, with the items path the source reads", () => {
    expect(syncErrorOf(new ApiPageError("HTTP 404", "http_error", 404), api)).toEqual({ code: "http_status", params: { status: 404, url: api.url } });
    expect(syncErrorOf(new ApiPageError("the response is not JSON", "not_json"), api)).toEqual({ code: "not_json", params: {} });
    expect(syncErrorOf(new ApiPageError('no list of items at "data.items"', "items_not_found"), api)).toEqual({ code: "items_not_found", params: { path: "data.items" } });
    expect(syncErrorOf(new ApiPageError("no answer", "timeout"), api)).toEqual({ code: "site_unreachable", params: { url: api.url, reason: "timeout" } });
    const unreachable = Object.assign(new ApiPageError("The server could not be reached", "unreachable"), { cause: fetchFailed("ECONNREFUSED", "connect ECONNREFUSED") });
    expect(syncErrorOf(unreachable, api)).toEqual({ code: "site_unreachable", params: { url: api.url, reason: "refused" } });
    expect(syncErrorOf(new ApiThrottled("HTTP 429", 429), api)).toEqual({ code: "throttled", params: { status: 429 } });
    expect(syncErrorOf(new ApiNoText("8 of 10 items have no text", 8, 10), api)).toEqual({ code: "no_text", params: { items: 8, total: 10 } });
    expect(syncErrorOf(new ApiHeadersNeedHttps("the API headers are only sent over https"), api)).toEqual({ code: "headers_need_https", params: {} });
    expect(syncErrorOf(new UnreadableSecretError("the saved API headers cannot be read"), api)).toEqual({ code: "headers_unreadable", params: {} });
  });

  it("tells a private address from a reserved one, and stores no code for what it cannot tell", () => {
    expect(syncErrorOf(new Error("x", { cause: new FetchBlockedError("blocked address 10.0.0.1 (private or reserved)") }), api)).toEqual({ code: "private_network", params: { url: api.url } });
    expect(syncErrorOf(new FetchBlockedError("blocked address 169.254.169.254", true), api)).toEqual({ code: "reserved_address", params: { url: api.url } });
    // The guard's other refusals whatever the setting are not a metadata service: credentials in the address, or not http(s).
    const site = { url: "https://www.example.com/sitemap.xml" };
    expect(syncErrorOf(new TypeError("fetch failed", { cause: new FetchBlockedError("credentials in URL are not allowed", true) }), site)).toEqual({ code: "address_not_allowed", params: { reason: "credentials" } });
    expect(pageErrorOf(new FetchBlockedError("unsupported protocol ftp:", true), "https://www.example.com/a", null)).toEqual({ code: "address_not_allowed", params: { reason: "protocol" } });
    expect(syncErrorOf(new FetchBlockedError("too many redirects"), site)).toBeNull();
    expect(syncErrorOf(new Error("the response is nested more than 64 levels deep"), api)).toBeNull();
    expect(syncErrorOf(new ApiPageError("page 3: the limit of 500 requests per sync was reached"), api)).toBeNull();
  });

  it("says why one page failed: its HTTP status, or the network's cause", () => {
    expect(pageErrorOf(new Error("HTTP 404"), "https://www.example.com/a", 404)).toEqual({ code: "http_status", params: { status: 404, url: "https://www.example.com/a" } });
    expect(pageErrorOf(fetchFailed("ENOTFOUND", "getaddrinfo ENOTFOUND www.example.invalid"), "https://www.example.invalid/a", null)).toEqual({
      code: "site_unreachable",
      params: { url: "https://www.example.invalid", reason: "not_found" },
    });
    expect(pageErrorOf(new Error("unsupported document"), "https://www.example.com/a", null)).toBeNull();
    // Node's own errors with a code are not the site's.
    const tooLong = Object.assign(new Error("Cannot create a string longer than 0x1fffffe8 characters"), { code: "ERR_STRING_TOO_LONG" });
    expect(pageErrorOf(tooLong, "https://www.example.com/big.html", null)).toBeNull();
    expect(pageErrorOf(Object.assign(new Error("bad"), { code: "EINVAL" }), "https://www.example.com/a", null)).toBeNull();
  });

  it("names a network error no reader classified (a sitemap's or llms.txt's own address) as the site giving no answer", () => {
    expect(syncErrorOf(fetchFailed("ECONNREFUSED", "connect ECONNREFUSED 127.0.0.1:9"), { url: "https://www.example.com/sitemap.xml" })).toEqual({
      code: "site_unreachable",
      params: { url: "https://www.example.com", reason: "refused" },
    });
    expect(syncErrorOf(Object.assign(new Error("x"), { code: "ERR_STRING_TOO_LONG" }), { url: "https://www.example.com/sitemap.xml" })).toBeNull();
  });

  it("is read back only when this version knows it, with addresses as the caller may see them", () => {
    expect(storedSyncError("http_status", { status: 401, url: "https://api.example.com/v1/news?key=secret" }, true)).toEqual({
      code: "http_status",
      params: { status: 401, url: "https://api.example.com/v1/news?key=secret" },
    });
    // A role that may not see the whole address of an API (it may hold a key) sees its origin, as the source's url.
    expect(storedSyncError("http_status", { status: 401, url: "https://api.example.com/v1/news?key=secret" }, false)).toEqual({
      code: "http_status",
      params: { status: 401, url: "https://api.example.com" },
    });
    expect(storedSyncError("robots_unreachable", { status: 503, url: "https://www.example.com/robots.txt" }, false)).toEqual({
      code: "robots_unreachable",
      params: { status: 503, url: "https://www.example.com/robots.txt" },
    });
    expect(storedSyncError("stopped", null, true)).toEqual({ code: "stopped", params: {} });
    // A later version's code, or figures that do not fit: none.
    expect(storedSyncError("a_later_code", {}, true)).toBeNull();
    expect(storedSyncError("http_status", { status: "x" }, true)).toBeNull();
    expect(storedSyncError(null, null, true)).toBeNull();
  });
});

describe.skipIf(!DB)("failed syncs store their code (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let site: Server;
  let base: string;
  /** An address nothing listens on. */
  let closed: string;
  let adminKey: string;
  let tenantId: string;
  const admin = async (method: string, path: string, body?: unknown, status?: number) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${adminKey}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  /** Syncs a new source once (it fails) and returns it as the API shows it. */
  const failed = async (body: Record<string, unknown>, ingest = s.ingest) => {
    const src = await admin("POST", "/sources", { name: `Failing ${body.type}`, ...body }, 201);
    await ingestSource(ingest, tenantId, src.id).catch(() => undefined);
    return admin("GET", `/sources/${src.id}`, undefined, 200);
  };

  beforeAll(async () => {
    site = createServer((rq, rs) => {
      const send = (type: string, body: string) => rs.writeHead(200, { "content-type": type }).end(body);
      if (rq.url === "/down/robots.txt" || rq.url === "/robots.txt") return void rs.writeHead(404).end();
      if (rq.url === "/gone.html") return void rs.writeHead(404).end("not found");
      if (rq.url === "/broken/llms.txt") return void rs.writeHead(500).end("error");
      if (rq.url === "/page.html") return send("text/html", "<!doctype html><title>Page</title><p>A page with enough text to be kept as a document.</p>");
      if (rq.url === "/hidden.html") return send("text/html", '<!doctype html><meta name="robots" content="noindex"><title>Hidden</title><p>A page that asks not to be indexed.</p>');
      if (rq.url === "/api/html") return send("text/html", "<!doctype html><p>A web page, not an API.</p>");
      if (rq.url === "/api/list") return send("application/json", JSON.stringify({ data: { items: [{ id: 1, title: "One", body: "The first item of the list." }] } }));
      if (rq.url?.startsWith("/api/denied")) return void rs.writeHead(401, { "content-type": "application/json" }).end("{}");
      if (rq.url === "/feed/empty") return send("application/json", JSON.stringify({ items: [] }));
      rs.writeHead(404).end();
    });
    await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    const gone = createServer();
    await new Promise<void>((r) => gone.listen(0, "127.0.0.1", r));
    closed = `http://127.0.0.1:${(gone.address() as AddressInfo).port}`;
    await new Promise((r) => gone.close(r));

    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({
      SECRET_KEY: "test-secret-key-0123456789abcdefghijkl",
      DATABASE_URL: DB,
      LOG_LEVEL: "silent",
      SERVE_WIDGET: "false",
      SERVE_CONSOLE: "false",
      INGEST_ALLOW_PRIVATE_NETWORKS: "true",
    });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Sync errors");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
  });

  afterAll(async () => {
    site?.close();
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("a website whose address does not resolve: the site gave no answer, the name not found", async () => {
    const src = await failed({ type: "website", url: "https://never-read.invalid/help/" });
    expect(src.status).toBe("failed");
    expect(src.lastError).toMatch(/does not answer at https:\/\/never-read\.invalid/);
    expect(src.syncError).toMatchObject({ code: "site_unreachable", params: { url: "https://never-read.invalid" } });
    // A machine without a name server says it could not look the name up for now.
    expect(["not_found", "lookup_failed"]).toContain(src.syncError.params.reason);
    // A new sync clears it with the words, while it runs and after.
    expect(await admin("POST", `/sources/${src.id}/sync`, undefined, 202)).toMatchObject({ status: "queued", lastError: null, syncError: null });
  });

  it("a single page on a server that refuses the connection, one that is gone, and one that asks not to be kept", async () => {
    expect((await failed({ type: "url", url: `${closed}/page.html` })).syncError).toEqual({ code: "site_unreachable", params: { url: closed, reason: "refused" } });
    expect((await failed({ type: "url", url: `${base}/gone.html` })).syncError).toEqual({ code: "http_status", params: { status: 404, url: `${base}/gone.html` } });
    // A page that asks not to be indexed says so (1.0.59; before: no pages, none failed).
    expect((await failed({ type: "url", url: `${base}/hidden.html` })).syncError).toEqual({ code: "noindex", params: { pages: 1 } });
  });

  it("a sitemap and an llms.txt on a server that refuses the connection: the site gave no answer", async () => {
    for (const path of ["sitemap.xml", "llms.txt"]) {
      const src = await failed({ type: "sitemap", url: `${closed}/${path}` });
      expect(src.status).toBe("failed");
      expect(src.syncError).toEqual({ code: "site_unreachable", params: { url: closed, reason: "refused" } });
    }
  });

  it("a code is not shown beside the words of a later failure written by a server that knows no codes (1.0.51)", async () => {
    const src = await failed({ type: "url", url: `${base}/gone.html` });
    expect(src.syncError).toMatchObject({ code: "http_status", params: { status: 404 } });
    // A 1.0.51 server (a rolling update, or after a rollback) syncs it again with its own SQL, which writes the words only.
    await sql`UPDATE knowledge_sources SET status = 'queued', last_error = NULL, updated_at = now() WHERE id = ${src.id}`;
    await sql`UPDATE knowledge_sources SET status = 'failed', last_error = 'robots.txt answered HTTP 503', updated_at = now() WHERE id = ${src.id}`;
    const later = await admin("GET", `/sources/${src.id}`, undefined, 200);
    expect([later.lastError, later.syncError]).toEqual(["robots.txt answered HTTP 503", null]);
  });

  it("llms.txt that answers an error, and a sitemap on a private network the server does not call", async () => {
    expect((await failed({ type: "sitemap", url: `${base}/broken/llms.txt` })).syncError).toEqual({ code: "http_status", params: { status: 500, url: `${base}/broken/llms.txt` } });
    const src = await failed({ type: "sitemap", url: `${base}/sitemap.xml` }, { ...s.ingest, allowPrivate: false });
    expect(src.lastError).toMatch(/INGEST_ALLOW_PRIVATE_NETWORKS=true/);
    expect(src.syncError).toEqual({ code: "private_network", params: { url: `${base}/sitemap.xml` } });
  });

  it("an API that answers a web page, and one without a list where the items should be", async () => {
    const fields = { title: "title", body: "body" };
    expect((await failed({ type: "api", url: `${base}/api/html`, config: { fields } })).syncError).toEqual({ code: "not_json", params: {} });
    expect((await failed({ type: "api", url: `${base}/api/list`, config: { itemsPath: "data.rows", fields } })).syncError).toEqual({ code: "items_not_found", params: { path: "data.rows" } });
  });

  it("a feed that answers an empty list keeps its last items, and says so", async () => {
    const src = await failed({ type: "suggestions", url: `${base}/feed/empty`, feed: { itemsPath: "items" } });
    expect(src.syncError).toEqual({ code: "feed_empty", params: {} });
  });

  it("a sync found stale after its last attempt stopped without finishing", async () => {
    const src = await admin("POST", "/sources", { name: "Stopped", type: "url", url: `${base}/page.html` }, 201);
    await sql`UPDATE knowledge_sources SET status = 'running' WHERE id = ${src.id}`;
    await sql`DELETE FROM jobs WHERE payload->>'sourceId' = ${src.id}`;
    await ingestGaveUp(s.ingest)({ id: "job_stale", tenant_id: tenantId, payload: { sourceId: src.id } } as never, STOPPED_ERROR);
    expect(await admin("GET", `/sources/${src.id}`, undefined, 200)).toMatchObject({ status: "failed", lastError: STOPPED_ERROR, syncError: { code: "stopped", params: {} } });
  });

  it("a sync that succeeds clears the code", async () => {
    const src = await failed({ type: "url", url: `${base}/gone.html` });
    expect(src.syncError).toMatchObject({ code: "http_status" });
    await admin("PATCH", `/sources/${src.id}`, { url: `${base}/page.html` }, 200);
    await ingestSource(s.ingest, tenantId, src.id);
    expect(await admin("GET", `/sources/${src.id}`, undefined, 200)).toMatchObject({ status: "succeeded", lastError: null, syncError: null });
  });

  it("an API's address, which may hold its key, is shown whole only to roles that may change it", async () => {
    const url = `${base}/api/denied?token=apisecretpart`;
    const src = await failed({ type: "api", url, config: { itemsPath: "data", fields: { title: "title", body: "body" } } });
    expect(src.syncError).toEqual({ code: "http_status", params: { status: 401, url } });
    const user = await admin("POST", "/users", { email: "viewer@example.com", name: "viewer", role: "viewer" }, 201);
    const token = (await redeemLoginCode(sql, await createLoginCode(sql, user.id), 1, { ip: null, userAgent: null }))!.token;
    const r = await app.request(`/v1/admin/sources/${src.id}`, { headers: { authorization: `Bearer ${token}` } });
    expect(r.status).toBe(200);
    expect((await r.json()).syncError).toEqual({ code: "http_status", params: { status: 401, url: base } });
  });
});
