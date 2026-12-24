/**
 * Sources that say why a site gives nothing (1.0.59): a site robots.txt closes, pages that need JavaScript, pages that
 * ask not to be indexed; and the look at an address before it is saved, with how many pages there are and where. The
 * outbound fetch is a stand-in that answers from `web`, follows redirects and stops when its signal says so, as the
 * real one does. Against Postgres (TEST_DATABASE_URL, whose schema is dropped and recreated).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { checkAddress, CHECK_MAX_REQUESTS, CHECK_MS } from "../src/knowledge/addressCheck.js";
import { ingestSource } from "../src/knowledge/ingest.js";
import type { SafeFetchOptions } from "../src/knowledge/safeFetch.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;

/** The stand-in web, by address: a redirect (`to`), or a page (`html`, `status` 200 by default); `hangs`: no answer. */
const web = new Map<string, { to?: string; html?: string; status?: number; type?: string; hangs?: boolean }>();
/** Addresses asked for, redirects included. */
let asked: string[] = [];
vi.mock("../src/knowledge/safeFetch.js", async (original) => {
  const real = await original<typeof import("../src/knowledge/safeFetch.js")>();
  return {
    ...real,
    safeFetch: async (rawUrl: string, opts: SafeFetchOptions) => {
      let url = new URL(rawUrl);
      for (let hop = 0; hop <= (opts.maxRedirects ?? 5); hop++) {
        const why = real.refusedBeforeLookup(url, opts.allowPrivate);
        if (why) throw new real.FetchBlockedError(why, real.refusedBeforeLookup(url, true) !== null, real.hostOf(url));
        opts.onRequest?.(url);
        asked.push(url.href);
        opts.signal?.throwIfAborted();
        const page = web.get(url.href);
        if (page?.hangs) await new Promise((_, no) => opts.signal?.addEventListener("abort", () => no(opts.signal!.reason)));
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
const sitemapOf = (addresses: string[]) => `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${addresses.map((a) => `<url><loc>${a}</loc></url>`).join("")}</urlset>`;
const NOINDEX = '<meta name="robots" content="noindex">';
const S = "https://site.example";
const WWW = "https://www.site.example";
const many = (n: number, at: (i: number) => string) => Array.from({ length: n }, (_, i) => at(i));

describe.skipIf(!DB)("sources that say why a site gives nothing", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let tenantId: string;
  let adminKey: string;

  const call = async (token: string, method: string, path: string, body?: unknown, status = 200) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number) => call(adminKey, method, path, body, status);
  /** A source made directly (no sync queued: each test runs its syncs itself). */
  const source = async (type: string, url: string) => {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO knowledge_sources (id, tenant_id, name, type, url, access, max_pages)
      VALUES (${`src_${Math.random().toString(36).slice(2, 12)}`}, ${tenantId}, ${type}, ${type}, ${url}, ${["public"]}, 20) RETURNING id`;
    return row!.id;
  };
  const docs = async (id: string) => (await sql<{ external_id: string }[]>`SELECT external_id FROM documents WHERE source_id = ${id} ORDER BY external_id`).map((d) => d.external_id);
  const shown = (id: string) => admin("GET", `/sources/${id}`);
  const sync = async (id: string) => {
    await ingestSource(s.ingest, tenantId, id).catch(() => {});
    return shown(id);
  };
  const check = async (type: string, url: string) => {
    await sql`DELETE FROM rate_limits WHERE key LIKE 'source-check:%'`;
    return admin("POST", "/sources/check-address", { type, url });
  };
  const problems = async (type: string, url: string) => (await check(type, url)).problems;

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
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  beforeEach(() => {
    web.clear();
    asked = [];
  });

  // ------------------------------------------------------------------ a sync

  it("says a site robots.txt closes: only the start page is read, and nothing else goes", async () => {
    web.set(`${S}/robots.txt`, { html: "User-agent: *\nDisallow: /\n\nUser-agent: m\nAllow: /\n" });
    web.set(`${S}/`, { html: page("Home", ["/news", "/services"]) });
    web.set(`${S}/news`, { html: page("News") });
    const id = await source("website", `${S}/`);
    // Read once while the site was open: its pages stay while robots.txt closes them now.
    await sql`INSERT INTO documents (id, tenant_id, source_id, external_id, title, url, content_hash) VALUES ('doc_old1', ${tenantId}, ${id}, ${`${S}/news`}, 'News', ${`${S}/news`}, 'x')`;
    expect(await sync(id)).toMatchObject({ status: "succeeded", syncNotes: [{ code: "robots_closed", params: { count: 2, url: `${S}/robots.txt`, reader: "m-ai-a" } }], shorterList: null });
    expect(await docs(id)).toEqual([`${S}/`, `${S}/news`]);

    // A start page with no text of its own (its links are pictures): nothing was read, and the sync says why.
    web.set(`${S}/`, { html: `<!doctype html><html><head><title>x</title></head><body><a href="/news"><img src="/news.png" alt=""></a> <a href="/services"><img src="/services.png" alt=""></a></body></html>` });
    expect(await sync(await source("website", `${S}/`))).toMatchObject({ status: "failed", syncError: { code: "robots_closed", params: { url: `${S}/robots.txt`, reader: "m-ai-a" } } });

    // A site that closes only part of itself is read as usual, without the note.
    web.set(`${S}/robots.txt`, { html: "User-agent: *\nDisallow: /services\n" });
    web.set(`${S}/`, { html: page("Home", ["/news", "/services"]) });
    expect(await sync(id)).toMatchObject({ status: "succeeded", syncNotes: [] });
  });

  it("does not blame robots.txt for the folders left out", async () => {
    web.set(`${S}/robots.txt`, { html: "User-agent: *\nDisallow: /private\n" });
    web.set(`${S}/`, { html: page("Home", ["/news/a", "/private"]) });
    const id = await source("website", `${S}/`);
    await admin("POST", `/sources/${id}/left-out`, { folder: "/news/" });
    expect((await sync(id)).syncNotes).toEqual([]);
  });

  it("says a site needs JavaScript when its pages give no text and show the signs of it", async () => {
    web.set(`${S}/robots.txt`, { status: 404 });
    web.set(`${S}/app/`, { html: scriptShell(["/app/a"]) });
    web.set(`${S}/app/a`, { html: scriptShell() });
    expect(await sync(await source("website", `${S}/app/`))).toMatchObject({ status: "failed", syncError: { code: "needs_javascript", params: { url: `${S}/app/` } } });
    // A single page the same; a page without text and without those signs is only that.
    web.set(`${S}/one`, { html: scriptShell() });
    const one = await source("url", `${S}/one`);
    expect((await sync(one)).syncError).toEqual({ code: "needs_javascript", params: { url: `${S}/one` } });
    web.set(`${S}/one`, { html: "<html><head><title>x</title></head><body><p>Hi</p></body></html>" });
    expect((await sync(one)).syncError).toEqual({ code: "no_pages", params: { failed: 0 } });
  });

  it("says that the pages ask not to be indexed, and keeps what was read before", async () => {
    web.set(`${S}/robots.txt`, { status: 404 });
    web.set(`${S}/site/`, { html: page("Home", ["/site/a"]) });
    web.set(`${S}/site/a`, { html: page("A") });
    const id = await source("website", `${S}/site/`);
    await sync(id);
    web.set(`${S}/site/`, { html: page("Home", ["/site/a"], NOINDEX) });
    web.set(`${S}/site/a`, { html: page("A", [], NOINDEX) });
    expect(await sync(id)).toMatchObject({ status: "failed", syncError: { code: "noindex", params: { pages: 2 } }, documentCount: 2 });
  });

  it("reads nothing while robots.txt sends to an address the server does not call: the site's rules are unknown", async () => {
    web.set(`${S}/robots.txt`, { to: "http://10.1.2.3/robots.txt" });
    web.set(`${S}/r/`, { html: page("Home") });
    const id = await source("website", `${S}/r/`);
    const src = await sync(id);
    expect(src.status).toBe("failed");
    expect(src.lastError).toMatch(/^robots\.txt redirects to an address this server does not call: the site's rules are unknown/);
    expect(await docs(id)).toEqual([]);
  });

  // ------------------------------------------------------------------ before saving

  it("says before saving what stands in the way, as the sync would", async () => {
    web.set(`${S}/robots.txt`, { html: "User-agent: *\nDisallow: /closed/\n" });
    web.set(`${S}/closed/`, { html: page("Closed", ["/closed/a"]) });
    web.set(`${S}/js/`, { html: scriptShell() });
    web.set(`${S}/hidden/`, { html: page("Hidden", ["/hidden/a"], NOINDEX) });
    web.set(`${S}/sitemap.xml`, { html: "<urlset></urlset>", type: "application/xml" });
    expect(await problems("website", `${S}/closed/`)).toEqual([{ code: "robots_closed", params: { url: `${S}/robots.txt`, reader: "m-ai-a" } }]);
    // A single page is the address typed in: robots.txt is not asked, as a sync does not.
    expect(await check("url", `${S}/closed/`)).toMatchObject({ problems: [], pages: 1 });
    expect(await problems("website", `${S}/js/`)).toEqual([{ code: "needs_javascript", params: { url: `${S}/js/` } }]);
    expect(await problems("website", `${S}/hidden/`)).toEqual([{ code: "noindex", params: { pages: 1 } }]);
    expect(await problems("url", `${S}/missing`)).toEqual([{ code: "http_status", params: { status: 404, url: `${S}/missing` } }]);
    expect(await problems("sitemap", `${S}/sitemap.xml`)).toEqual([{ code: "list_empty", params: { listedBy: "sitemap" } }]);
    web.set(`${S}/robots.txt`, { status: 503 });
    expect(await problems("website", `${S}/js/`)).toEqual([{ code: "robots_unreachable", params: { status: 503, url: `${S}/robots.txt` } }]);
  });

  it("counts the pages and their folders, those robots.txt closes aside, and saves nothing", async () => {
    web.set(`${S}/robots.txt`, { html: `User-agent: *\nDisallow: /reserved/\nSitemap: ${S}/sm.xml\n` });
    web.set(`${S}/`, { html: page("Home", ["/contacts", "/reserved/x", "https://other.example/a", "/logo.png"]) });
    web.set(`${S}/contacts`, { html: page("Contacts") });
    const news = many(30, (i) => `${S}/news/${i}`);
    const services = many(10, (i) => `${S}/services/${i}`);
    for (const u of [...news, ...services]) web.set(u, { html: page(u) });
    web.set(`${S}/sm.xml`, { type: "application/xml", html: sitemapOf([...news, ...services, `${S}/reserved/a`, `${S}/reserved/b`]) });
    const before = await sql`SELECT (SELECT count(*) FROM knowledge_sources) AS s, (SELECT count(*) FROM documents) AS d, (SELECT count(*) FROM page_validators) AS v`;
    const r = await check("website", `${S}/`);
    expect(r).toMatchObject({ problems: [], landed: null, pages: 42, more: true, closed: 3, sections: [{ folder: "/news/", pages: 30 }, { folder: "/services/", pages: 10 }] });
    expect(r.looked.text).toBe(r.looked.pages);
    // A few pages of both folders, not the whole site, and none that robots.txt closes.
    expect(r.looked.pages).toBeLessThanOrEqual(20);
    expect(asked.some((u) => u.startsWith(`${S}/services/`))).toBe(true);
    expect(asked.filter((u) => u.includes("/reserved/"))).toEqual([]);
    expect(await sql`SELECT (SELECT count(*) FROM knowledge_sources) AS s, (SELECT count(*) FROM documents) AS d, (SELECT count(*) FROM page_validators) AS v`).toEqual(before);
    // A folder it lists is one a new source can leave out.
    const made = await admin("POST", "/sources", { name: "Site", type: "website", url: `${S}/`, leftOutFolders: [r.sections[0].folder] }, 201);
    expect(made.leftOutFolders).toEqual(["/news/"]);
    await admin("DELETE", `/sources/${made.id}`, undefined, 204);

    // The same for the sitemap itself, which lists all its pages; a small site is counted whole.
    expect(await check("sitemap", `${S}/sm.xml`)).toMatchObject({ problems: [], pages: 42, more: false });
    web.set(`${S}/robots.txt`, { status: 404 });
    web.set(`${S}/small/`, { html: page("Small", ["/small/a", "/small/b"]) });
    for (const p of ["a", "b"]) web.set(`${S}/small/${p}`, { html: page(p, ["/small/"]) });
    expect(await check("website", `${S}/small/`)).toMatchObject({ problems: [], pages: 3, more: false, closed: 0 });
  });

  it("says how many of the pages looked at need JavaScript when others have text", async () => {
    web.set(`${S}/robots.txt`, { status: 404 });
    web.set(`${S}/mixed/`, { html: page("Home", ["/mixed/a", "/mixed/b"]) });
    for (const p of ["a", "b"]) web.set(`${S}/mixed/${p}`, { html: scriptShell() });
    expect(await check("website", `${S}/mixed/`)).toMatchObject({ problems: [], looked: { pages: 3, text: 1, javascript: 2, noindex: 0 } });
  });

  it("names the address to use when the one given leads to another site or folder", async () => {
    web.set(`${S}/robots.txt`, { status: 404 });
    web.set(`${WWW}/robots.txt`, { html: "User-agent: *\nDisallow: /x\n" });
    web.set(`${S}/`, { to: `${WWW}/it/home` });
    web.set(`${WWW}/`, { to: `${WWW}/it/home` });
    web.set(`${WWW}/it/home`, { html: page("Home", ["/it/a", "/x"]) });
    web.set(`${WWW}/it/a`, { html: page("A") });
    // The same path there leads to the same page: it still says how much of the site to read.
    expect(await check("website", `${S}/`)).toMatchObject({ problems: [], landed: `${WWW}/`, pages: 2, closed: 1 });
    web.set(`${WWW}/`, { html: page("Another") });
    expect((await check("website", `${S}/`)).landed).toBe(`${WWW}/it/home`);
    web.set(`${S}/old/`, { to: `${S}/new/` });
    web.set(`${S}/new/`, { html: page("New") });
    expect((await check("website", `${S}/old/`)).landed).toBe(`${S}/new/`);
    // Within the folder given, the sync reads the same pages: nothing to change.
    web.set(`${WWW}/`, { to: `${WWW}/it/home` });
    expect((await check("website", `${WWW}/`)).landed).toBeNull();
  });

  it("calls only the addresses a sync may call", async () => {
    expect(await problems("website", "http://10.0.0.7/")).toEqual([{ code: "private_network", params: { url: "http://10.0.0.7/" } }]);
    expect(await problems("url", "http://169.254.169.254/latest/meta-data/")).toEqual([{ code: "reserved_address", params: { url: "http://169.254.169.254/latest/meta-data/" } }]);
    expect(await problems("url", "https://user:pass@site.example/")).toEqual([{ code: "address_not_allowed", params: { reason: "credentials" } }]);
    expect(asked).toEqual([]);
    // Nor a private one that the site leads to: from its address, its sitemaps or its links.
    web.set(`${S}/go`, { to: "http://10.0.0.7/admin" });
    expect((await problems("url", `${S}/go`))[0].code).toBe("private_network");
    web.set(`${S}/robots.txt`, { html: "Sitemap: http://10.0.0.7/sm.xml\n" });
    web.set(`${S}/p/`, { html: page("Home", ["http://10.0.0.7/a", "/p/go"]) });
    web.set(`${S}/p/go`, { to: "http://10.0.0.7/b" });
    expect((await check("website", `${S}/p/`)).problems).toEqual([]);
    expect(asked.filter((u) => u.includes("10.0.0.7"))).toEqual([]);
  });

  it("answers in time with what it knows, and sends few requests", async () => {
    const ms = { ...CHECK_MS, sitemaps: 200, pages: 400, all: 700 };
    web.set(`${S}/robots.txt`, { html: `Sitemap: ${S}/slow.xml\n` });
    web.set(`${S}/slow.xml`, { hangs: true });
    web.set(`${S}/`, { html: page("Home", ["/a", "/b"]) });
    web.set(`${S}/a`, { hangs: true });
    web.set(`${S}/b`, { html: page("B") });
    const since = Date.now();
    expect(await checkAddress("website", `${S}/`, { allowPrivate: false, ms })).toMatchObject({ problems: [], pages: 3, more: true });
    expect(Date.now() - since).toBeLessThan(3000);
    web.set(`${S}/`, { hangs: true });
    expect((await checkAddress("website", `${S}/`, { allowPrivate: false, ms })).problems).toEqual([{ code: "site_unreachable", params: { url: S, reason: "timeout" } }]);

    // A site of redirects and sitemap files without end.
    asked = [];
    const files = many(100, (i) => `${S}/sm/${i}.xml`);
    web.set(`${S}/robots.txt`, { html: `Sitemap: ${S}/index.xml\n` });
    web.set(`${S}/index.xml`, { type: "application/xml", html: `<sitemapindex>${files.map((f) => `<sitemap><loc>${f}</loc></sitemap>`).join("")}</sitemapindex>` });
    for (const [i, f] of files.entries()) web.set(f, { type: "application/xml", html: sitemapOf([`${S}/p/${i}`]) });
    web.set(`${S}/`, { html: page("Home") });
    expect((await check("website", `${S}/`)).more).toBe(true);
    expect(asked.length).toBeLessThanOrEqual(CHECK_MAX_REQUESTS);
  });

  it("is for who may add a source, a few times a minute", async () => {
    web.set(`${S}/one`, { html: page("One") });
    const session = async (role: "editor" | "viewer") => {
      const user = await createUser(sql, tenantId, { email: `${role}@site.example`, name: role, role });
      return (await redeemLoginCode(sql, await createLoginCode(sql, user.id), 1, { ip: null, userAgent: "test" }))!.token;
    };
    const [editor, viewer] = [await session("editor"), await session("viewer")];
    await sql`DELETE FROM rate_limits WHERE key LIKE 'source-check:%'`;
    await call(viewer, "POST", "/sources/check-address", { type: "url", url: `${S}/one` }, 403);
    for (let i = 0; i < 5; i++) await call(editor, "POST", "/sources/check-address", { type: "url", url: `${S}/one` });
    await call(editor, "POST", "/sources/check-address", { type: "url", url: `${S}/one` }, 429);
    await admin("POST", "/sources/check-address", { type: "api", url: `${S}/one` }, 400);
  });
});
