/**
 * Website crawls over https and across hosts, which a test site on this machine cannot be: the outbound fetch is a
 * stand-in that answers from `web` and follows redirects as the real one does (the address check and `onRequest`
 * before each request, at most MAX_REDIRECTS of them). Against Postgres (TEST_DATABASE_URL, whose schema is dropped
 * and recreated).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { ingestSource } from "../src/knowledge/ingest.js";
import type { SafeFetchOptions } from "../src/knowledge/safeFetch.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;

/**
 * The stand-in web, by address: a redirect (`to`), or a page (`html`; `status`, 200 by default; with `etag`, 304 to a
 * request that names it), after `delayMs`.
 */
const web = new Map<string, { to?: string; html?: string; status?: number; delayMs?: number; etag?: string }>();
/** Every request sent, in order, and those answered 304. */
const requested: string[] = [];
const notModified: string[] = [];
vi.mock("../src/knowledge/safeFetch.js", async (original) => {
  const real = await original<typeof import("../src/knowledge/safeFetch.js")>();
  return {
    ...real,
    safeFetch: async (rawUrl: string, opts: SafeFetchOptions) => {
      let url = new URL(rawUrl);
      for (let hop = 0; hop <= (opts.maxRedirects ?? real.MAX_REDIRECTS); hop++) {
        const why = real.refusedBeforeLookup(url, opts.allowPrivate);
        if (why) throw new real.FetchBlockedError(why, real.refusedBeforeLookup(url, true) !== null);
        opts.onRequest?.(url);
        requested.push(url.href);
        const page = web.get(url.href);
        if (page?.delayMs) await new Promise((r) => setTimeout(r, page.delayMs));
        if (page?.to) {
          url = new URL(page.to, url);
          continue;
        }
        if (page?.etag && opts.headers?.["if-none-match"] === page.etag) {
          notModified.push(url.href);
          return { url: url.href, status: 304, contentType: "", body: "", bytes: Buffer.alloc(0), headers: { etag: page.etag } };
        }
        const body = page?.html ?? "Not found";
        const headers: Record<string, string> = page?.etag ? { etag: page.etag } : {};
        return { url: url.href, status: page ? (page.status ?? 200) : 404, contentType: "text/html; charset=utf-8", body, bytes: Buffer.from(body), headers };
      }
      throw new real.FetchBlockedError("too many redirects");
    },
  };
});

/** A page with its title as heading, a sentence and links. */
const page = (title: string, ...links: string[]) =>
  `<!doctype html><html><head><title>${title}</title></head><body><main><h1>${title}</h1><p>The text of ${title}, long enough to keep.</p>${links.map((l) => `<a href="${l}">${l}</a>`).join("")}</main></body></html>`;

describe.skipIf(!DB)("website crawls across hosts and schemes", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let tenantId: string;
  let adminKey: string;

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
  const titles = async (id: string) => (await admin("GET", `/sources/${id}/documents`)).map((d: { title: string }) => d.title).sort();
  const partialAlerts = async (id: string) =>
    ((await admin("GET", "/capacity?days=7&tz=UTC")).alerts as { code: string; params: Record<string, unknown>; target: { id: string } }[]).filter((a) => a.code === "source_sync_partial" && a.target.id === id);

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Hosts");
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
    requested.length = 0;
    notModified.length = 0;
  });

  it("follows a linked page's redirects through the other of http and https on its host, and reads the page only where the crawl reads links", async () => {
    const S = "https://site.example";
    const H = "http://site.example";
    web.set(`${S}/robots.txt`, { html: "User-agent: *\nDisallow: /dir/private\n" });
    const plain = ["p1", "p2", "p3", "p4"];
    web.set(`${S}/dir/`, { html: page("Home", ...["a", "b", "c", "d", "e", "f", "g", ...plain].map((p) => `/dir/${p}`)) });
    web.set(`${S}/dir/g`, { html: page("Page G") });
    for (const p of plain) web.set(`${S}/dir/${p}`, { html: page(`Plain ${p}`) });
    const plainTitles = plain.map((p) => `Plain ${p}`);
    // https, then http with a slash, then https again: read.
    web.set(`${S}/dir/a`, { to: `${H}/dir/a/` });
    web.set(`${H}/dir/a/`, { to: `${S}/dir/a/` });
    web.set(`${S}/dir/a/`, { html: page("Page A") });
    // Ends on http: asked for, but not read.
    web.set(`${S}/dir/b`, { to: `${H}/dir/b/` });
    web.set(`${H}/dir/b/`, { html: page("Page B over http") });
    // On the other scheme through a path robots.txt disallows, another host, another port, another folder: never asked for.
    web.set(`${S}/dir/c`, { to: `${H}/dir/private/c` });
    web.set(`${S}/dir/d`, { to: "http://www.site.example/dir/d" });
    web.set(`${S}/dir/e`, { to: "http://site.example:8080/dir/e" });
    web.set(`${S}/dir/f`, { to: `${H}/other/f` });
    for (const p of ["c", "d", "e", "f"]) web.set(`${S}/dir/${p}/`, { html: page(`Page ${p.toUpperCase()}`) });
    web.set(`${H}/dir/private/c`, { to: `${S}/dir/c/` });
    web.set("http://www.site.example/dir/d", { to: `${S}/dir/d/` });
    web.set("http://site.example:8080/dir/e", { to: `${S}/dir/e/` });
    web.set(`${H}/other/f`, { to: `${S}/dir/f/` });

    const src = await admin("POST", "/sources", { name: "Schemes", type: "website", url: `${S}/dir/` }, 201);
    await ingestSource(s.ingest, tenantId, src.id);
    // Pages never read before that lead outside the crawl are skipped without a word.
    expect(await admin("GET", `/sources/${src.id}`)).toMatchObject({ status: "succeeded", lastError: null, syncNotes: [] });
    expect(await titles(src.id)).toEqual(["Home", "Page A", "Page G", ...plainTitles]);
    expect(requested.filter((u) => u !== `${S}/robots.txt`).sort()).toEqual(
      [`${S}/dir/`, `${S}/dir/a`, `${H}/dir/a/`, `${S}/dir/a/`, `${S}/dir/b`, `${H}/dir/b/`, `${S}/dir/c`, `${S}/dir/d`, `${S}/dir/e`, `${S}/dir/f`, `${S}/dir/g`, ...plain.map((p) => `${S}/dir/${p}`)].sort(),
    );

    // Pages read before that now lead outside the crawl are no longer read, and the source says so, naming the
    // first by address (here the last to answer).
    web.set(`${H}/dir/a/`, { html: page("Page A over http"), delayMs: 300 });
    web.set(`${S}/dir/g`, { to: "https://elsewhere.example/g" });
    await ingestSource(s.ingest, tenantId, src.id);
    expect(await titles(src.id)).toEqual(["Home", ...plainTitles]);
    expect(requested).not.toContain("https://elsewhere.example/g");
    expect(await admin("GET", `/sources/${src.id}`)).toMatchObject({
      status: "succeeded",
      lastError: "2 page(s) read before now redirect where the crawl reads no link (another site, outside the folder, a path robots.txt disallows), so they were not read",
      syncNotes: [{ code: "pages_moved_out", params: { count: 2, url: `${S}/dir/a` } }],
    });
    expect(await partialAlerts(src.id)).toMatchObject([{ params: { type: "website", reason: "pages_moved_out", count: 2, url: `${S}/dir/a` } }]);
    // Once: the next sync has nothing more to say.
    await ingestSource(s.ingest, tenantId, src.id);
    expect(await admin("GET", `/sources/${src.id}`)).toMatchObject({ status: "succeeded", lastError: null, syncNotes: [] });
    await admin("DELETE", `/sources/${src.id}`, undefined, 204);
  });

  it("counts the forwards that led to a page by the shortest way there, whichever page answers first", async () => {
    const S = "https://forward.example";
    /** A page with no text that forwards at once, with links in its navigation. */
    const forward = (to: string, ...links: string[]) =>
      `<!doctype html><html><head><meta http-equiv="refresh" content="0; url=${to}"></head><body><nav>${links.map((l) => `<a href="${l}">Menu</a>`).join("")}</nav></body></html>`;
    // The start page forwards to /home and links /k; both forward to /y, /home after two forwards in a row, /k (which
    // answers last) after one; /y forwards on through /z1../z4.
    web.set(`${S}/`, { html: forward("/home", "/k") });
    web.set(`${S}/home`, { html: forward("/y") });
    web.set(`${S}/k`, { html: forward("/y"), delayMs: 100 });
    web.set(`${S}/y`, { html: forward("/z1") });
    for (let i = 1; i < 4; i++) web.set(`${S}/z${i}`, { html: forward(`/z${i + 1}`) });
    web.set(`${S}/z4`, { html: page("Page Z4") });
    const src = await admin("POST", "/sources", { name: "Forwards", type: "website", url: `${S}/` }, 201);
    await ingestSource(s.ingest, tenantId, src.id);
    // Through /k, /z4 is the fifth forward in a row: read.
    expect(await titles(src.id)).toEqual(["Page Z4"]);
    await admin("DELETE", `/sources/${src.id}`, undefined, 204);
  });

  /** A source at `start`, synced once: its status, the titles of its documents, and what was requested. */
  const syncOnce = async (start: string, name: string, ingest = s.ingest) => {
    const src = await admin("POST", "/sources", { name, type: "website", url: start }, 201);
    await ingestSource(ingest, tenantId, src.id).catch(() => {});
    const source = await admin("GET", `/sources/${src.id}`);
    const docs = await titles(src.id);
    await admin("DELETE", `/sources/${src.id}`, undefined, 204);
    return { source, titles: docs, requested: [...requested] };
  };
  /** A home page at `home` linking `links`, each a page titled by its path; robots.txt for `origin` when given. */
  const site = (home: string, links: string[], robots?: Record<string, string>) => {
    web.set(home, { html: page("Home", ...links) });
    for (const l of links) web.set(new URL(l, home).href, { html: page(`Page ${new URL(l, home).pathname}`) });
    for (const [origin, txt] of Object.entries(robots ?? {})) web.set(`${origin}/robots.txt`, { html: txt });
  };

  it("reads a site whose start address lands on www., without it, or on https, where it landed", async () => {
    for (const [typed, landed] of [
      ["https://site.example/dir/", "https://www.site.example/dir/"],
      ["https://www.site.example/dir/", "https://site.example/dir/"],
      ["http://site.example/dir/", "https://site.example/dir/"],
    ] as const) {
      web.clear();
      requested.length = 0;
      web.set(typed, { to: landed });
      site(landed, ["/dir/a", "b", "/other/c"]);
      // The sitemap the landed site lists: a page no link reaches.
      const origin = new URL(landed).origin;
      web.set(`${origin}/robots.txt`, { html: `User-agent: *\nDisallow: /dir/b\nSitemap: ${origin}/sitemap.xml\n` });
      web.set(`${origin}/sitemap.xml`, { html: `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/dir/orphan</loc></url></urlset>` });
      web.set(`${origin}/dir/orphan`, { html: page("Page /dir/orphan") });
      const { source, titles: read, requested: asked } = await syncOnce(typed, `Landing ${typed}`);
      expect(source, typed).toMatchObject({ status: "succeeded", url: typed, lastError: null });
      // The landed folder, by the landed site's robots.txt and sitemap: /other/ is outside it, /dir/b disallowed.
      expect(read, typed).toEqual(["Home", "Page /dir/a", "Page /dir/orphan"]);
      expect(asked).not.toContain(new URL("/other/c", landed).href);
      expect(asked).not.toContain(new URL("/dir/b", landed).href);
      // The start page is asked for once.
      expect(asked.filter((u) => u === typed)).toHaveLength(1);
      // robots.txt of the address typed in, then of where it landed.
      expect(asked.filter((u) => u.endsWith("/robots.txt"))).toEqual([`${new URL(typed).origin}/robots.txt`, `${new URL(landed).origin}/robots.txt`]);
    }
  });

  it("asks for the start page once, with what the last sync stored of it", async () => {
    web.set("https://site.example/", { html: page("Home", "/a"), etag: '"v1"' });
    web.set("https://site.example/a", { html: page("Page /a") });
    const src = await admin("POST", "/sources", { name: "Validators", type: "website", url: "https://site.example/" }, 201);
    await ingestSource(s.ingest, tenantId, src.id);
    requested.length = 0;
    await ingestSource(s.ingest, tenantId, src.id);
    expect(notModified).toEqual(["https://site.example/"]);
    expect(requested).toEqual(["https://site.example/robots.txt", "https://site.example/", "https://site.example/a"]);
    expect(await titles(src.id)).toEqual(["Home", "Page /a"]);
    await admin("DELETE", `/sources/${src.id}`, undefined, 204);
  });

  it("keeps the folder typed in when the start lands inside it, and takes the landed page's when it lands elsewhere", async () => {
    web.set("https://site.example/", { to: "/portal/home" });
    site("https://site.example/portal/home", ["/portal/a", "/news/b"]);
    expect((await syncOnce("https://site.example/", "Into a subfolder")).titles).toEqual(["Home", "Page /news/b", "Page /portal/a"]);
    web.clear();
    web.set("https://site.example/old/", { to: "/new/home" });
    site("https://site.example/new/home", ["/new/a", "/old/b"]);
    const moved = await syncOnce("https://site.example/old/", "Moved folder");
    expect(moved.titles).toEqual(["Home", "Page /new/a"]);
    expect(moved.requested).not.toContain("https://site.example/old/b");
  });

  it("reads where a start address on another domain lands, with that site's robots.txt", async () => {
    web.set("https://old-name.example/", { to: "https://new-name.example/" });
    site("https://new-name.example/", ["/a", "/private/b", "https://old-name.example/c"], {
      "https://old-name.example": "User-agent: *\nDisallow: /a\n",
      "https://new-name.example": "User-agent: *\nDisallow: /private\n",
    });
    const { source, titles: read, requested: asked } = await syncOnce("https://old-name.example/", "Renamed");
    expect(source).toMatchObject({ status: "succeeded", url: "https://old-name.example/" });
    // The robots.txt of the site it landed on judges its pages; the old name's pages are another site's.
    expect(read).toEqual(["Home", "Page /a"]);
    expect(asked).not.toContain("https://new-name.example/private/b");
    expect(asked).not.toContain("https://old-name.example/c");
  });

  it("fails as before when the start address loops or lands on a private address, and asks nothing more", async () => {
    web.set("https://loop.example/", { to: "https://loop.example/a" });
    web.set("https://loop.example/a", { to: "https://www.loop.example/" });
    web.set("https://www.loop.example/", { to: "https://loop.example/" });
    const loop = await syncOnce("https://loop.example/", "Loop");
    // The start page is asked for once: 5 redirects at most, then it fails as any page that cannot be read.
    expect(loop.source).toMatchObject({ status: "failed", syncError: { code: "no_pages", params: { failed: 1 } } });
    const chain = ["https://loop.example/", "https://loop.example/a", "https://www.loop.example/"];
    expect(loop.requested).toEqual(["https://loop.example/robots.txt", ...chain, ...chain]);
    requested.length = 0;
    web.set("https://inside.example/", { to: "http://10.1.2.3/" });
    const closed = await syncOnce("https://inside.example/", "Private", { ...s.ingest, allowPrivate: false });
    expect(closed.source).toMatchObject({ status: "failed", syncError: { code: "private_network" } });
    expect(closed.requested).toEqual(["https://inside.example/robots.txt", "https://inside.example/"]);
  });

  it("keeps the pages of a site read over http that now sends every address to https", async () => {
    site("http://site.example/dir/", ["/dir/a", "/dir/b"]);
    const src = await admin("POST", "/sources", { name: "To https", type: "website", url: "http://site.example/dir/" }, 201);
    await ingestSource(s.ingest, tenantId, src.id);
    expect(await titles(src.id)).toEqual(["Home", "Page /dir/a", "Page /dir/b"]);
    web.clear();
    for (const p of ["", "a", "b", "robots.txt"]) web.set(`http://site.example/dir/${p}`, { to: `https://site.example/dir/${p}` });
    web.set("http://site.example/robots.txt", { to: "https://site.example/robots.txt" });
    site("https://site.example/dir/", ["/dir/a", "/dir/b"]);
    await ingestSource(s.ingest, tenantId, src.id);
    expect(await admin("GET", `/sources/${src.id}`)).toMatchObject({ status: "succeeded", url: "http://site.example/dir/" });
    expect(await titles(src.id)).toEqual(["Home", "Page /dir/a", "Page /dir/b"]);
    await admin("DELETE", `/sources/${src.id}`, undefined, 204);
  });
});
