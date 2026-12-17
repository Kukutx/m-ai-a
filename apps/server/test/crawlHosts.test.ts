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

/** The stand-in web, by address: a redirect (`to`), or a page (`html`; `status`, 200 by default), after `delayMs`. */
const web = new Map<string, { to?: string; html?: string; status?: number; delayMs?: number }>();
/** Every request sent, in order. */
const requested: string[] = [];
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
        const body = page?.html ?? "Not found";
        return { url: url.href, status: page ? (page.status ?? 200) : 404, contentType: "text/html; charset=utf-8", body, bytes: Buffer.from(body), headers: {} };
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
});
