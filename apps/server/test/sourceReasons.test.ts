/**
 * Sources that say why a site gives nothing (1.0.55): a site robots.txt closes, pages that need JavaScript, a site
 * whose every page asks not to be indexed, the check at the address before saving, canonical addresses kept within
 * what a source reads, two writes of one new document at once, and a sync that hangs. The outbound fetch is a
 * stand-in that answers from `web` and follows redirects as the real one does. Against Postgres (TEST_DATABASE_URL,
 * whose schema is dropped and recreated).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, getSource, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { GENERATED_DOCUMENT_PREFIX, ingestSource, upsertDocument, type IngestDeps } from "../src/knowledge/ingest.js";
import type { SafeFetchOptions } from "../src/knowledge/safeFetch.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;

/** The stand-in web, by address: a redirect (`to`), or a page (`html`, `status` 200 by default), after `wait` when set. */
const web = new Map<string, { to?: string; html?: string; status?: number; type?: string; wait?: Promise<void> }>();
vi.mock("../src/knowledge/safeFetch.js", async (original) => {
  const real = await original<typeof import("../src/knowledge/safeFetch.js")>();
  return {
    ...real,
    safeFetch: async (rawUrl: string, opts: SafeFetchOptions) => {
      let url = new URL(rawUrl);
      for (let hop = 0; hop <= (opts.maxRedirects ?? real.MAX_REDIRECTS); hop++) {
        const why = real.refusedBeforeLookup(url, opts.allowPrivate);
        if (why) throw new real.FetchBlockedError(why, real.refusedBeforeLookup(url, true) !== null, url.hostname);
        opts.onRequest?.(url);
        const page = web.get(url.href);
        if (page?.wait) await page.wait;
        if (page?.to) {
          url = new URL(page.to, url);
          continue;
        }
        const body = page?.html ?? "Not found";
        return { url: url.href, status: page ? (page.status ?? 200) : 404, contentType: page?.type ?? "text/html; charset=utf-8", body, bytes: Buffer.from(body), headers: {} };
      }
      throw new real.FetchBlockedError("too many redirects");
    },
  };
});

/** A page with its title as heading, a sentence, links and what goes in its head. */
const page = (title: string, links: string[] = [], head = "") =>
  `<!doctype html><html><head><title>${title}</title>${head}</head><body><main><h1>${title}</h1><p>The text of ${title}, long enough to keep.</p>${links.map((l) => `<a href="${l}">${l}</a>`).join("")}</main></body></html>`;
/** A page that shows its content only with JavaScript. */
const scriptShell = (links: string[] = []) =>
  `<!doctype html><html><head><title>App</title><script src="/assets/app.js"></script></head><body><noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div>${links.map((l) => `<a href="${l}"></a>`).join("")}</body></html>`;
const NOINDEX = '<meta name="robots" content="noindex">';
const S = "https://site.example";

describe.skipIf(!DB)("sources that say why a site gives nothing", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let tenantId: string;
  let adminKey: string;
  let deps: IngestDeps;

  const admin = async (method: string, path: string, body?: unknown, status = 200) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${adminKey}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  /** A source made directly (no sync queued: each test runs its syncs itself). */
  const source = async (type: string, url: string | null, maxPages = 20) => {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO knowledge_sources (id, tenant_id, name, type, url, access, max_pages)
      VALUES (${`src_${Math.random().toString(36).slice(2, 12)}`}, ${tenantId}, ${type}, ${type}, ${url}, ${["public"]}, ${maxPages}) RETURNING id`;
    return row!.id;
  };
  const docs = async (id: string) => (await sql<{ external_id: string; url: string | null }[]>`SELECT external_id, url FROM documents WHERE source_id = ${id} ORDER BY external_id`).map((d) => [d.external_id, d.url]);
  const shown = async (id: string) => admin("GET", `/sources/${id}`);
  const sync = (id: string, d: IngestDeps = deps) => ingestSource(d, tenantId, id).catch((err: unknown) => err);

  beforeAll(async () => {
    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Reasons");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    deps = s.ingest;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  beforeEach(() => web.clear());

  it("says a site robots.txt closes: only the start page is read, and nothing else goes", async () => {
    web.set(`${S}/robots.txt`, { html: "User-agent: *\nDisallow: /\n\nUser-agent: m\nAllow: /\n" });
    web.set(`${S}/`, { html: page("Home", ["/news", "/services"]) });
    web.set(`${S}/news`, { html: page("News") });
    const id = await source("website", `${S}/`);
    // Read once while the site was open: its pages stay while robots.txt closes them now.
    await sql`INSERT INTO documents (id, tenant_id, source_id, external_id, title, url, content_hash) VALUES ('doc_old1', ${tenantId}, ${id}, ${`${S}/news`}, 'News', ${`${S}/news`}, 'x')`;
    expect(await sync(id)).toBeUndefined();
    const src = await shown(id);
    expect(src.status).toBe("succeeded");
    expect(src.syncNotes).toEqual([{ code: "robots_closed", params: { count: 2, url: `${S}/robots.txt` } }]);
    expect(await docs(id)).toEqual([[`${S}/`, `${S}/`], [`${S}/news`, `${S}/news`]]);

    // A start page with no text of its own (its links are pictures): nothing was read, and the sync says why.
    web.set(`${S}/`, { html: `<!doctype html><html><head><title>x</title></head><body><a href="/news"><img src="/news.png" alt=""></a> <a href="/services"><img src="/services.png" alt=""></a></body></html>` });
    const empty = await source("website", `${S}/`);
    await sync(empty);
    expect((await shown(empty)).syncError).toEqual({ code: "robots_closed", params: { url: `${S}/robots.txt` } });

    // A site that closes only part of itself is read as usual, without the note.
    web.set(`${S}/robots.txt`, { html: "User-agent: *\nDisallow: /services\n" });
    web.set(`${S}/`, { html: page("Home", ["/news", "/services"]) });
    await sync(id);
    expect((await shown(id)).syncNotes).toEqual([]);
  });

  it("says a site needs JavaScript when its pages give no text and show the signs of it", async () => {
    web.set(`${S}/robots.txt`, { status: 404 });
    web.set(`${S}/app/`, { html: scriptShell(["/app/a"]) });
    web.set(`${S}/app/a`, { html: scriptShell() });
    const id = await source("website", `${S}/app/`);
    await sync(id);
    const src = await shown(id);
    expect([src.status, src.syncError]).toEqual(["failed", { code: "needs_javascript", params: { url: `${S}/app/` } }]);
    // A single page the same; a page without text and without those signs is only that.
    web.set(`${S}/one`, { html: scriptShell() });
    const one = await source("url", `${S}/one`);
    await sync(one);
    expect((await shown(one)).syncError).toEqual({ code: "needs_javascript", params: { url: `${S}/one` } });
    web.set(`${S}/one`, { html: "<html><head><title>x</title></head><body><p>Hi</p></body></html>" });
    await sync(one);
    expect((await shown(one)).syncError).toEqual({ code: "no_pages", params: { failed: 0 } });
  });

  it("empties a source whose every page asks not to be indexed, after a complete read, and keeps the documents the server made", async () => {
    web.set(`${S}/robots.txt`, { status: 404 });
    web.set(`${S}/site/`, { html: page("Home", ["/site/a"]) });
    web.set(`${S}/site/a`, { html: page("A") });
    const id = await source("website", `${S}/site/`);
    const after = vi.fn();
    await sync(id, { ...deps, afterSync: after });
    expect((await docs(id)).length).toBe(2);
    expect(after).toHaveBeenCalledWith(tenantId, id);
    const src0 = (await getSource(sql, tenantId, id))!;
    await upsertDocument(deps, src0, { externalId: `${GENERATED_DOCUMENT_PREFIX}list`, title: "List", url: null, content: "A list the server made of this source's pages." });

    // One page fails: nothing is removed, as for any read that failed.
    web.set(`${S}/site/`, { html: page("Home", ["/site/a"], NOINDEX) });
    web.set(`${S}/site/a`, { status: 503 });
    await sync(id);
    expect((await docs(id)).length).toBe(3);

    web.set(`${S}/site/a`, { html: page("A", [], NOINDEX) });
    after.mockClear();
    expect(await sync(id, { ...deps, afterSync: after })).toBeUndefined();
    const src = await shown(id);
    expect([src.status, src.syncError, src.documentCount]).toEqual(["failed", { code: "noindex", params: { pages: 2 } }, 1]);
    expect(await docs(id)).toEqual([[`${GENERATED_DOCUMENT_PREFIX}list`, null]]);
    expect(after).toHaveBeenCalledWith(tenantId, id);
    // Not tried again: the job ends with the source's reason.
    expect(src.lastError).toMatch(/every page read \(2\) asks not to be indexed/);
  });

  it("keeps the documents the server made out of a sync's removals", async () => {
    web.set(`${S}/robots.txt`, { status: 404 });
    web.set(`${S}/g/`, { html: page("Home", ["/g/a"]) });
    web.set(`${S}/g/a`, { html: page("A") });
    const id = await source("website", `${S}/g/`);
    await sync(id);
    const src0 = (await getSource(sql, tenantId, id))!;
    await upsertDocument(deps, src0, { externalId: `${GENERATED_DOCUMENT_PREFIX}list`, title: "List", url: null, content: "A list the server made of this source's pages." });
    web.set(`${S}/g/`, { html: page("Home") });
    await sync(id);
    expect(await docs(id)).toEqual([[`${S}/g/`, `${S}/g/`], [`${GENERATED_DOCUMENT_PREFIX}list`, null]]);
  });

  it("stores a page under its canonical address only where the source reads it", async () => {
    web.set(`${S}/robots.txt`, { html: "User-agent: *\nDisallow: /c/closed\n" });
    const canonical = (to: string) => `<link rel="canonical" href="${to}">`;
    web.set(`${S}/c/`, { html: page("Home", ["/c/a", "/c/b", "/c/d", "/c/e"]) });
    web.set(`${S}/c/a`, { html: page("A", [], canonical(`${S}/c/a-main`)) });
    web.set(`${S}/c/b`, { html: page("B", [], canonical("https://other.example/b")) });
    web.set(`${S}/c/d`, { html: page("D", [], canonical(`${S}/elsewhere/d`)) });
    web.set(`${S}/c/e`, { html: page("E", [], canonical(`${S}/c/closed/e`)) });
    const id = await source("website", `${S}/c/`);
    await sync(id);
    expect(await docs(id)).toEqual([
      [`${S}/c/`, `${S}/c/`],
      [`${S}/c/a-main`, `${S}/c/a-main`],
      [`${S}/c/b`, `${S}/c/b`],
      [`${S}/c/d`, `${S}/c/d`],
      [`${S}/c/e`, `${S}/c/e`],
    ]);
    // A single page: on its own site only.
    web.set(`${S}/single`, { html: page("Single", [], canonical("https://other.example/single")) });
    const one = await source("url", `${S}/single`);
    await sync(one);
    expect(await docs(one)).toEqual([[`${S}/single`, `${S}/single`]]);
  });

  it("stores one new document written twice at once, with the passages of one write", async () => {
    const id = await source("manual", null);
    const src = (await getSource(sql, tenantId, id))!;
    // Both writes read that the document is new, then write together.
    let arrived = 0;
    let open!: () => void;
    const together = new Promise<void>((r) => (open = r));
    const fence = async () => {
      if (++arrived === 2) open();
      await together;
    };
    const write = (text: string) => upsertDocument(deps, src, { externalId: "faq", title: "FAQ", url: null, content: text }, fence);
    const results = await Promise.allSettled([write("First version of the answers, long enough."), write("Second version of the answers, long enough.")]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
    const [doc] = await sql<{ id: string; n: number; orphans: number }[]>`
      SELECT d.id, (SELECT count(*)::int FROM chunks c WHERE c.document_id = d.id) AS n,
        (SELECT count(*)::int FROM chunks c WHERE c.source_id = ${id} AND c.document_id <> d.id) AS orphans
      FROM documents d WHERE d.source_id = ${id}`;
    expect(doc!.n).toBe(1);
    expect(doc!.orphans).toBe(0);
    const ids = results.map((r) => (r as PromiseFulfilledResult<{ id: string }>).value.id);
    expect(ids).toEqual([doc!.id, doc!.id]);
  });

  it("frees the source of a sync that hangs at the longest run time, and the hung sync writes nothing after", async () => {
    let release!: () => void;
    web.set(`${S}/robots.txt`, { status: 404 });
    web.set(`${S}/h/`, { html: page("Before"), wait: new Promise<void>((r) => (release = r)) });
    const id = await source("website", `${S}/h/`);
    const short: IngestDeps = { ...deps, maxRunMs: 300, syncLease: { seconds: 1, renewMs: 50 } };
    const hung = sync(id, short);
    await new Promise((r) => setTimeout(r, 1800));
    // The claim lapsed: the next sync reads the source.
    web.set(`${S}/h/`, { html: page("After") });
    expect(await sync(id, short)).toBeUndefined();
    expect((await shown(id)).status).toBe("succeeded");
    const titles = async () => (await sql<{ title: string }[]>`SELECT title FROM documents WHERE source_id = ${id}`).map((r) => r.title);
    expect(await titles()).toEqual(["After"]);
    // The hung one goes on: it stops at its next step and changes nothing.
    web.set(`${S}/h/`, { html: page("Before") });
    release();
    await hung;
    expect(await titles()).toEqual(["After"]);
    expect((await shown(id)).status).toBe("succeeded");
  });

  it("looks at an address before it is saved, and says what a sync would meet", async () => {
    web.set(`${S}/robots.txt`, { html: "User-agent: *\nDisallow: /closed/\n" });
    web.set(`${S}/ok/`, { html: page("Ok", ["/ok/a"]) });
    web.set(`${S}/closed/`, { html: page("Closed", ["/closed/a"]) });
    web.set(`${S}/js/`, { html: scriptShell() });
    web.set(`${S}/hidden/`, { html: page("Hidden", ["/hidden/a"], NOINDEX) });
    web.set(`${S}/moved`, { to: `${S}/ok/` });
    const check = (type: string, url: string) => admin("POST", "/sources/check-address", { type, url });
    expect(await check("website", `${S}/ok/`)).toEqual({ landed: null, problems: [] });
    expect(await check("website", `${S}/closed/`)).toEqual({ landed: null, problems: [{ code: "robots_closed", params: { url: `${S}/robots.txt` } }] });
    // A single page is the address typed in: robots.txt is not asked.
    expect(await check("url", `${S}/closed/`)).toEqual({ landed: null, problems: [] });
    expect(await check("website", `${S}/js/`)).toEqual({ landed: null, problems: [{ code: "needs_javascript", params: { url: `${S}/js/` } }] });
    expect(await check("website", `${S}/hidden/`)).toEqual({ landed: null, problems: [{ code: "noindex", params: { pages: 1 } }] });
    expect(await check("url", `${S}/moved`)).toEqual({ landed: `${S}/ok/`, problems: [] });
    expect(await check("url", `${S}/missing`)).toEqual({ landed: null, problems: [{ code: "http_status", params: { status: 404, url: `${S}/missing` } }] });
    web.set(`${S}/sitemap.xml`, { html: "<urlset></urlset>", type: "application/xml" });
    expect(await check("sitemap", `${S}/sitemap.xml`)).toEqual({ landed: null, problems: [{ code: "list_empty", params: { listedBy: "sitemap" } }] });
    // An address on a private network is refused as a sync refuses it, with nothing sent.
    expect(await check("website", "http://10.0.0.7/")).toEqual({ landed: null, problems: [{ code: "private_network", params: { url: "http://10.0.0.7/" } }] });
  });

  it("refuses robots.txt that redirects to an address the server does not call: the site's rules are unknown", async () => {
    web.set(`${S}/robots.txt`, { to: "http://10.1.2.3/robots.txt" });
    web.set(`${S}/r/`, { html: page("Home") });
    const id = await source("website", `${S}/r/`);
    await sync(id);
    const src = await shown(id);
    expect(src.status).toBe("failed");
    expect(src.lastError).toMatch(/^robots\.txt redirects to an address this server does not call: the site's rules are unknown/);
    expect(await docs(id)).toEqual([]);
  });
});
