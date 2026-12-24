/**
 * A website whose pages suddenly shrink keeps them until someone confirms (1.0.59), as a sitemap or an API does: a start
 * page that answers with a notice and leads nowhere, a read that finds less than half of the pages, or an address a person
 * corrected that leaves pages outside, removes nothing.
 * Against Postgres (TEST_DATABASE_URL, whose schema is dropped and recreated) and a test site on this machine.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { migrate } from "../src/db/migrate.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { ingestJob } from "../src/knowledge/ingest.js";
import { JobWorker } from "../src/knowledge/jobs.js";
import { type HeldPage, outsideStart, pagesToLose } from "../src/knowledge/startAddress.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;

/** What an address answers: a page's links, or a status, a redirect, its canonical address, its text. */
interface Page {
  links?: string[];
  status?: number;
  redirect?: string;
  canonical?: string;
  text?: string;
  /** What happens once before it answers. */
  meanwhile?: () => Promise<unknown>;
}
const site = { pages: {} as Record<string, Page>, robots: null as string | null, sitemap: [] as string[] };

/** A site of a start page and `n` pages it links, all under `prefix`. */
const linked = (n: number, prefix = "/", from = 1): Record<string, Page> => {
  const paths = Array.from({ length: n }, (_, i) => `${prefix}p${from + i}`);
  return { [prefix]: { links: paths }, ...Object.fromEntries(paths.map((p) => [p, {}])) };
};

describe("the pages outside a start address", () => {
  const held = (...urls: string[]): HeldPage[] => urls.map((url) => ({ external_id: url, url, read_at: [url], left_out: null }));
  const S = "https://www.site.example";
  const none = new Set<string>();

  it("are those read at no address in its folder, however the site is written", () => {
    const pages = held(`${S}/it/`, `${S}/it/news/a`, `${S}/en/`, "https://other.example/it/a");
    const at = (start: string) => outsideStart(pages, start).map((d) => d.url);
    expect(at(`${S}/it/`)).toEqual([`${S}/en/`, "https://other.example/it/a"]);
    expect(at("http://site.example/it/")).toEqual(at(`${S}/it/`));
    expect(at(`${S}/it/home.html`)).toEqual(at(`${S}/it/`));
    expect(at(`${S}/`)).toEqual(["https://other.example/it/a"]);
    // Read inside, though it names an address elsewhere as its own. One left out of the answers is outside like any other.
    expect(outsideStart([{ external_id: "https://other.example/x", url: "https://other.example/x", read_at: [`${S}/it/x`], left_out: null }, { ...held(`${S}/en/`)[0]!, left_out: "page" }], `${S}/it/`).map((d) => d.url)).toEqual([`${S}/en/`]);
    expect(outsideStart(held("file:x"), `${S}/`)).toHaveLength(1);
  });

  it("wait for a confirmation only when a person corrected the address and they are not found again", () => {
    const pages = held(`${S}/it/`, `${S}/it/a`, `${S}/en/`, `${S}/en/b`);
    const lose = (start: string, found: string[], o: { corrected?: boolean; gone?: Set<string>; from?: HeldPage[] } = {}) =>
      pagesToLose(o.from ?? pages, start, new Set(found), o.gone ?? none, { alone: false, corrected: o.corrected ?? true });
    expect(lose(`${S}/it/`, [`${S}/it/`, `${S}/it/a`])).toEqual({ held: 4, outside: 2 });
    // More pages than before do not make up for them.
    expect(lose(`${S}/it/`, [`${S}/it/`, ...Array.from({ length: 50 }, (_, i) => `${S}/it/n${i}`)])).toEqual({ held: 4, outside: 2 });
    // Found again, said to be gone by the site, or left out of the answers: nothing to ask.
    expect(lose(`${S}/it/`, pages.map((d) => d.external_id))).toEqual({ held: 4, outside: 0 });
    expect(lose(`${S}/it/`, [`${S}/it/`], { gone: new Set([`${S}/en/`, `${S}/en/b`]) })).toEqual({ held: 2, outside: 0 });
    expect(lose(`${S}/it/`, [`${S}/it/`], { from: pages.map((d) => (d.url!.includes("/en/") ? { ...d, left_out: "page" } : d)) }).outside).toBe(0);
    // What would go with a page that is in use is counted with it.
    expect(lose(`${S}/it/`, [`${S}/it/`], { from: pages.map((d) => (d.url!.endsWith("/en/") ? { ...d, left_out: "page" } : d)) })).toEqual({ held: 4, outside: 2 });
    expect(lose(`${S}/it/`, [`${S}/it/`], { gone: new Set([`${S}/en/`]) })).toEqual({ held: 4, outside: 2 });
    // The same paths on another site prove nothing: it may be another office's, built alike.
    const N = "https://new-name.example";
    expect(lose(`${N}/`, ["/it/", "/it/a", "/en/", "/en/b"].map((p) => N + p)).outside).toBe(4);
    // On the site itself another path is another page.
    expect(lose(`${S}/new/`, ["/new/", "/new/a"].map((p) => S + p)).outside).toBe(4);
    // Nobody corrected it: as before, those outside go unasked.
    expect(lose(`${S}/it/`, [`${S}/it/`, `${S}/it/a`], { corrected: false })).toEqual({ held: 2, outside: 0 });
  });
});

describe.skipIf(!DB)("a website that suddenly shrinks (postgres)", () => {
  let server: Server;
  let base: string;
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;

  const admin = async (method: string, path: string, body?: unknown, status = 200) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${adminKey}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    expect(r.status, `${method} ${path}: ${text}`).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const runJobs = async () => {
    const worker = new JobWorker(sql, s.log, { ingest_source: ingestJob(s.ingest) });
    while (await worker.tick(["ingest_source"])) {}
    await sql`UPDATE jobs SET status = 'failed' WHERE type = 'ingest_source' AND status = 'queued'`;
  };
  const sync = async (id: string, body?: unknown) => {
    await admin("POST", `/sources/${id}/sync`, body, 202);
    await runJobs();
    return admin("GET", `/sources/${id}`);
  };
  const accept = (id: string, list: { id: string }) => sync(id, { acceptShorterList: { id: list.id } });
  const create = async (name: string, path = "/", type = "website") => {
    const src = await admin("POST", "/sources", { name, type, url: `${base}${path}`, maxPages: 100 }, 201);
    await runJobs();
    return src.id as string;
  };
  /** The source's documents, by path. */
  const docs = async (id: string) => (await sql<{ external_id: string }[]>`SELECT external_id FROM documents WHERE source_id = ${id} ORDER BY 1`).map((d) => d.external_id.replace(base, ""));
  const outcomes = async (id: string) =>
    (await sql<{ action: string; changes: { reason?: string } }[]>`SELECT action, changes FROM audit_log WHERE target_id = ${id} AND action LIKE 'sources.shorter-list%' ORDER BY id`).map(
      (r) => `${r.action.replace("sources.shorter-list-", "")}${r.changes.reason ? `: ${r.changes.reason}` : ""}`,
    );

  beforeAll(async () => {
    server = createServer(async (rq, rs) => {
      const u = new URL(rq.url ?? "/", "http://x");
      if (u.pathname === "/robots.txt") return site.robots === null ? void rs.writeHead(404).end() : void rs.writeHead(200, { "content-type": "text/plain" }).end(site.robots);
      if (u.pathname === "/sm.xml")
        return void rs.writeHead(200, { "content-type": "application/xml" }).end(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${site.sitemap.map((p) => `<url><loc>${base}${p}</loc></url>`).join("")}</urlset>`);
      const p = site.pages[u.pathname];
      const { meanwhile } = p ?? {};
      if (meanwhile) {
        delete p!.meanwhile;
        await meanwhile();
      }
      if (!p || p.status) return void rs.writeHead(p?.status ?? 404).end("no page");
      if (p.redirect) return void rs.writeHead(302, { location: p.redirect }).end();
      const title = `Page ${u.pathname}`;
      rs.writeHead(200, { "content-type": "text/html" }).end(
        `<!doctype html><html><head><title>${title}</title>${p.canonical ? `<link rel="canonical" href="${p.canonical}">` : ""}</head><body><main><h1>${title}</h1><p>${p.text ?? `What ${u.pathname} says, long enough to be stored.`}</p>${(p.links ?? []).map((l) => `<a href="${l}">${l}</a>`).join(" ")}</main></body></html>`,
      );
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    sql = createSql(DB!, 8);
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
    s = createServices(cfg, { sql, log: createLogger("silent"), models: new ModelRegistry({ deployments: [], aliases: { standard: [] } }) });
    app = createApp(s);
    const k = generateAdminKey();
    await insertAdminKey(sql, await createTenant(sql, "Organization"), "ci", k.hash, k.prefix);
    adminKey = k.key;
  });

  beforeEach(async () => {
    Object.assign(site, { pages: {}, robots: null, sitemap: [] });
    await sql`DELETE FROM knowledge_sources`;
  });

  afterAll(async () => {
    server?.close();
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("keeps every page when the start page answers with a notice that leads nowhere, and is itself again when the site is back", async () => {
    site.pages = linked(5);
    const id = await create("Site");
    const all = ["/", "/p1", "/p2", "/p3", "/p4", "/p5"];
    expect(await docs(id)).toEqual(all);

    site.pages = { "/": { text: "Checking your browser before you reach the site: please wait." } };
    const notice = await sync(id);
    expect(await docs(id)).toEqual(all);
    expect(notice).toMatchObject({ status: "succeeded", documentCount: 6, shorterList: { items: 1, lastComplete: 6, held: true, toRemove: 5, listedBy: "website" } });
    expect(notice.lastError).toBe("the start page led to no other page, and the source holds 6 documents, so nothing was removed (if the website really has fewer pages now, accept the shorter list)");
    // The same notice again is the same list.
    expect((await sync(id)).shorterList).toEqual(notice.shorterList);
    // Overview says it, as for the other lists.
    const { alerts } = await admin("GET", "/capacity?days=7&tz=UTC");
    expect(alerts.filter((a: { code: string }) => a.code === "source_list_refused")).toMatchObject([{ params: { source: "Site", listedBy: "website", items: 1, lastComplete: 6, measure: "held" } }]);

    site.pages = linked(5);
    expect(await sync(id)).toMatchObject({ status: "succeeded", documentCount: 6, shorterList: null, lastError: null });
  });

  it("keeps the pages behind a notice at another address, or one that links other sites only", async () => {
    site.pages = linked(5);
    const id = await create("Site");
    site.pages = { "/": { redirect: "/maintenance" }, "/maintenance": { links: ["https://elsewhere.example/status"] } };
    expect(await sync(id)).toMatchObject({ status: "succeeded", shorterList: { items: 1, toRemove: 6 } });
    expect(await docs(id)).toEqual(["/", "/maintenance", "/p1", "/p2", "/p3", "/p4", "/p5"]);
    // The start page as the only one the rules of the site still allow: that is the reason said, and the others stay.
    site.pages = linked(5);
    site.robots = "User-agent: *\nDisallow: /p";
    expect(await sync(id)).toMatchObject({ status: "succeeded", shorterList: null, syncNotes: [{ code: "robots_closed", params: { count: 5 } }], documentCount: 7 });
    site.robots = null;
    expect(await sync(id)).toMatchObject({ shorterList: null, documentCount: 6 });
    expect(await docs(id)).toEqual(["/", "/p1", "/p2", "/p3", "/p4", "/p5"]);
  });

  it("never removes the other pages of a small site on a start page that leads nowhere", async () => {
    site.pages = linked(1);
    const id = await create("Small site");
    site.pages["/"] = {};
    expect(await sync(id)).toMatchObject({ status: "succeeded", documentCount: 2, shorterList: { items: 1, lastComplete: 2, toRemove: 1 } });
    // A page the site itself says is gone goes at once, though the start page is all that is left.
    site.pages = { "/": { links: ["/p1"] } };
    expect(await sync(id)).toMatchObject({ status: "succeeded", documentCount: 1, shorterList: null });
    // A site of one page has nothing to lose, also when its page moves.
    site.pages = { "/": { redirect: "/home" }, "/home": {} };
    expect(await sync(id)).toMatchObject({ status: "succeeded", documentCount: 1, shorterList: null });
    expect(await docs(id)).toEqual(["/home"]);
  });

  it("removes exactly the pages shown once somebody confirms that the site is smaller, and none when others would go", async () => {
    site.pages = linked(6);
    const id = await create("Site");
    site.pages = linked(2);
    const short = await sync(id);
    expect(short).toMatchObject({ documentCount: 7, shorterList: { items: 3, lastComplete: 7, toRemove: 4, titles: ["Page /p3", "Page /p4", "Page /p5", "Page /p6"] } });
    expect(short.lastError).toBe("the website led to 3 pages, less than half of the 7 documents the source holds, so nothing was removed (if the website really has fewer pages now, accept the shorter list)");
    // By then the site has other pages: the confirmation was for another list.
    site.pages = { "/": { links: ["/p3", "/p4"] }, "/p3": {}, "/p4": {} };
    const other = await accept(id, short.shorterList);
    expect(other).toMatchObject({ documentCount: 7, shorterList: { items: 3, toRemove: 4, titles: ["Page /p1", "Page /p2", "Page /p5", "Page /p6"] } });
    expect(other.lastError).toContain("the accepted shorter list of 3 pages was not applied: it would remove other documents than those accepted");
    // A page could not be read: what it leads to is unknown, so the confirmation is not used either.
    site.pages["/p4"] = { status: 500 };
    expect(await accept(id, other.shorterList)).toMatchObject({ documentCount: 7, shorterList: null, syncNotes: [{ code: "pages_unread" }] });
    site.pages["/p4"] = {};
    const again = await sync(id);
    expect(await accept(id, again.shorterList)).toMatchObject({ status: "succeeded", documentCount: 3, shorterList: null, lastError: null });
    expect(await docs(id)).toEqual(["/", "/p3", "/p4"]);
    expect(await outcomes(id)).toEqual(["not-applied: changed", "not-applied: incomplete", "applied"]);
  });

  it("removes what is gone by itself while at least half of the pages are there, as before", async () => {
    site.pages = linked(5);
    const id = await create("Site");
    site.pages = linked(3);
    expect(await sync(id)).toMatchObject({ status: "succeeded", documentCount: 4, shorterList: null, lastError: null });
    // A site made again at new addresses, with fewer pages but no less than half: the old ones go.
    site.pages = linked(2, "/", 11);
    expect(await sync(id)).toMatchObject({ status: "succeeded", documentCount: 3, shorterList: null });
    expect(await docs(id)).toEqual(["/", "/p11", "/p12"]);
  });

  it("removes the pages the site says are gone, also when it keeps the others for a confirmation", async () => {
    site.pages = linked(9);
    const id = await create("Site");
    // Two answer 404 and 410, five are no longer linked: three are left of the eight nobody said anything about.
    site.pages = { "/": { links: ["/p1", "/p2", "/p3", "/p4"] }, "/p1": {}, "/p2": {}, "/p3": { status: 404 }, "/p4": { status: 410 } };
    const short = await sync(id);
    expect(short).toMatchObject({ status: "succeeded", shorterList: { items: 3, lastComplete: 8, toRemove: 5 } });
    expect(await docs(id)).toEqual(["/", "/p1", "/p2", "/p5", "/p6", "/p7", "/p8", "/p9"]);
    expect(await accept(id, short.shorterList)).toMatchObject({ documentCount: 3, shorterList: null });
  });

  it("does not count what was left out: neither a folder nor a page left out makes a site look shorter", async () => {
    site.pages = { ...linked(2), ...linked(6, "/old/") };
    site.pages["/"]!.links!.push("/old/");
    const id = await create("Site");
    expect(await docs(id)).toHaveLength(10);
    await admin("POST", `/sources/${id}/left-out`, { folder: "/old/" });
    expect(await sync(id)).toMatchObject({ status: "succeeded", documentCount: 3, shorterList: null, lastError: null });

    // Four pages of six left out one by one, then gone from the site: nobody misses them.
    const pages = async (source: string) => (await admin("GET", `/sources/${source}/pages?limit=50`)).items as { id: string; url: string }[];
    site.pages = linked(5);
    const second = await create("Second site");
    for (const p of await pages(second)) if (/\/p[2-5]$/.test(p.url)) await admin("POST", `/sources/${second}/left-out`, { documentId: p.id });
    site.pages = linked(1);
    expect(await sync(second)).toMatchObject({ status: "succeeded", documentCount: 2, shorterList: null });

    // Of the pages in use a site may still lose too many; what is asked is how many documents go. (The marks of the first two would hold here too.)
    for (const s of [id, second]) await admin("DELETE", `/sources/${s}`, undefined, 204);
    site.pages = linked(5);
    const third = await create("Third site");
    await admin("POST", `/sources/${third}/left-out`, { documentId: (await pages(third)).find((x) => x.url.endsWith("/p5"))!.id });
    site.pages = linked(1);
    expect(await sync(third)).toMatchObject({ documentCount: 6, shorterList: { items: 2, lastComplete: 5, toRemove: 4 } });
  });

  it("asks before the pages outside an address a person corrected go, and says at the save how many they are", async () => {
    site.pages = { ...linked(6), ...linked(1, "/office/") };
    site.pages["/"]!.links!.push("/office/");
    const id = await create("Site");
    expect(await docs(id)).toHaveLength(9);
    const save = async (path: string) => {
      const saved = await admin("PATCH", `/sources/${id}`, { url: `${base}${path}` });
      await runJobs();
      return { saved, now: await admin("GET", `/sources/${id}`) };
    };
    const narrowed = await save("/office/");
    expect(narrowed.saved).toMatchObject({ reread: "queued", outside: 7 });
    expect(narrowed.now).toMatchObject({ status: "succeeded", documentCount: 9, shorterList: { items: 2, lastComplete: 9, held: true, toRemove: 7, outside: 7, oldUrl: `${base}/`, listedBy: "website" }, acceptedRemoved: null });
    expect(narrowed.now.lastError).toBe("7 of the 9 documents the source holds are outside its new address, so nothing was removed (if the new address is right, accept the shorter list)");
    // The next reads ask the same, and Overview says so; a read in part forgets nothing.
    expect((await sync(id)).shorterList).toEqual(narrowed.now.shorterList);
    const { alerts } = await admin("GET", "/capacity?days=7&tz=UTC");
    expect(alerts.filter((a: { code: string }) => a.code === "source_list_refused")).toMatchObject([{ params: { source: "Site", listedBy: "website", items: 2, outside: 7 } }]);
    site.pages["/office/p1"] = { status: 500 };
    expect(await sync(id)).toMatchObject({ documentCount: 9, shorterList: null, syncNotes: [{ code: "pages_unread" }] });
    site.pages["/office/"] = { status: 500 };
    expect(await sync(id)).toMatchObject({ status: "failed", documentCount: 9 });
    Object.assign(site.pages, linked(1, "/office/"));
    expect((await sync(id)).shorterList).toEqual(narrowed.now.shorterList);

    // Corrected back: nothing is outside, and nothing was lost meanwhile.
    expect(await save("/")).toMatchObject({ saved: { outside: 0 }, now: { status: "succeeded", documentCount: 9, shorterList: null, lastError: null } });
    // The address was right: once somebody confirms, those pages go, and the next reads ask nothing. How many went is said until then.
    const again = await save("/office/");
    expect(await accept(id, again.now.shorterList)).toMatchObject({ status: "succeeded", documentCount: 2, shorterList: null, acceptedRemoved: 7 });
    expect(await docs(id)).toEqual(["/office/", "/office/p1"]);
    expect(await sync(id)).toMatchObject({ status: "succeeded", documentCount: 2, shorterList: null, lastError: null, acceptedRemoved: null });
    expect(await sql`SELECT coalesce(sync_state ? 'outside', false) AS waits FROM knowledge_sources WHERE id = ${id}`).toEqual([{ waits: false }]);
    // A wider address leaves nothing outside.
    expect(await save("/")).toMatchObject({ saved: { outside: 0 }, now: { documentCount: 9, shorterList: null } });
  });

  it("says from which address the documents outside the new one are, also when it is corrected again", async () => {
    site.pages = { ...linked(3, "/a/"), ...linked(2, "/b/"), ...linked(1, "/c/") };
    const id = await create("Site", "/a/");
    const save = async (path: string) => {
      await admin("PATCH", `/sources/${id}`, { url: `${base}${path}` });
      await runJobs();
      const { shorterList } = await admin("GET", `/sources/${id}`);
      return shorterList && [shorterList.outside, shorterList.oldUrl.replace(base, "")];
    };
    expect(await save("/b/")).toEqual([4, "/a/"]);
    // The first address, while its documents wait; then back to it, where those read meanwhile are outside.
    expect(await save("/c/")).toEqual([7, "/a/"]);
    expect(await save("/a/")).toEqual([5, "/c/"]);
  });

  it("asks also when the new address has more pages than the old one, and counts every document that would go", async () => {
    site.pages = { ...linked(3, "/a/"), ...linked(9, "/b/") };
    const id = await create("Site", "/a/");
    await admin("POST", `/sources/${id}/left-out`, { externalId: `${base}/a/p3` });
    expect(await admin("PATCH", `/sources/${id}`, { url: `${base}/b/` })).toMatchObject({ outside: 4 });
    await runJobs();
    const asked = await admin("GET", `/sources/${id}`);
    expect(asked).toMatchObject({ status: "succeeded", documentCount: 14, shorterList: { items: 10, outside: 4, toRemove: 4 } });
    expect(asked.lastError).toContain("4 of the 4 documents the source holds are outside its new address");
    // Left out while the question stands: the same documents go.
    await admin("POST", `/sources/${id}/left-out`, { externalId: `${base}/a/p2` });
    expect((await docs(id)).filter((d) => d.startsWith("/a/"))).toHaveLength(4);
    expect(await accept(id, asked.shorterList)).toMatchObject({ documentCount: 10, shorterList: null, acceptedRemoved: 4 });
    // Nobody is asked for documents the answers do not use.
    for (const d of await docs(id)) await admin("POST", `/sources/${id}/left-out`, { externalId: base + d });
    expect(await admin("PATCH", `/sources/${id}`, { url: `${base}/a/` })).toMatchObject({ outside: 0 });
    await runJobs();
    expect(await admin("GET", `/sources/${id}`)).toMatchObject({ status: "succeeded", documentCount: 4, shorterList: null });
  });

  it("says how many documents went after a yes, also when none of them was in use any more", async () => {
    site.pages = { ...linked(3, "/a/"), ...linked(9, "/b/") };
    const id = await create("Site", "/a/");
    await admin("PATCH", `/sources/${id}`, { url: `${base}/b/` });
    await runJobs();
    const { shorterList } = await admin("GET", `/sources/${id}`);
    expect(shorterList).toMatchObject({ outside: 4, toRemove: 4 });
    for (const d of ["/a/", "/a/p1", "/a/p2", "/a/p3"]) await admin("POST", `/sources/${id}/left-out`, { externalId: base + d });
    expect(await accept(id, shorterList)).toMatchObject({ status: "succeeded", documentCount: 10, shorterList: null, lastError: null, acceptedRemoved: 4 });
    expect(await outcomes(id)).toEqual(["not-applied: not_needed"]);
    expect(await sync(id)).toMatchObject({ documentCount: 10, acceptedRemoved: null });
  });

  it("asks also for a document used again after the save, before the read or while it runs", async () => {
    for (const when of ["before", "while"]) {
      site.pages = { ...linked(3, "/a/"), ...linked(9, "/b/") };
      const id = await create("Site", "/a/");
      for (const d of await docs(id)) await admin("POST", `/sources/${id}/left-out`, { externalId: base + d });
      const useAgain = () => admin("DELETE", `/sources/${id}/left-out?externalId=${encodeURIComponent(`${base}/a/p2`)}`);
      if (when === "while") site.pages["/b/p5"]!.meanwhile = useAgain;
      expect(await admin("PATCH", `/sources/${id}`, { url: `${base}/b/` }), when).toMatchObject({ outside: 0 });
      if (when === "before") await useAgain();
      await runJobs();
      expect(await admin("GET", `/sources/${id}`), when).toMatchObject({ status: "succeeded", documentCount: 14, shorterList: { outside: 4, toRemove: 4, oldUrl: `${base}/a/` } });
    }
  });

  it("shows in Overview what a source with folders left out refused", async () => {
    site.pages = { ...linked(5), ...linked(2, "/old/") };
    site.pages["/"]!.links!.push("/old/");
    const id = await create("Site");
    await admin("POST", `/sources/${id}/left-out`, { folder: "/old/" });
    await sync(id);
    site.pages = { "/": { text: "Checking your browser before you reach the site: please wait." } };
    expect((await sync(id)).shorterList).toMatchObject({ items: 1, lastComplete: 6 });
    const { alerts } = await admin("GET", "/capacity?days=7&tz=UTC");
    expect(alerts.filter((a: { code: string }) => a.code === "source_list_refused")).toMatchObject([{ params: { source: "Site", listedBy: "website", items: 1, lastComplete: 6 } }]);
  });

  it("knows the pages a site names at another address", async () => {
    // Pages whose own address is on another host still belong to the site read.
    const paths = ["/", "/p1", "/p2", "/p3"];
    site.pages = Object.fromEntries(paths.map((p) => [p, { canonical: `https://www.site.example${p}`, links: p === "/" ? paths.slice(1) : [] }]));
    const other = await create("Site with another name");
    expect(await docs(other)).toHaveLength(4);
    site.pages = { "/": { canonical: "https://www.site.example/" } };
    expect(await sync(other)).toMatchObject({ documentCount: 4, shorterList: { items: 1, lastComplete: 4, toRemove: 3 } });
  });

  it("goes by every page it found when a sitemap lists what the start page does not link", async () => {
    site.robots = `Sitemap: ${base}/sm.xml`;
    site.sitemap = ["/p1", "/p2", "/p3", "/p4"];
    site.pages = { ...linked(4), "/": {} };
    const id = await create("Site without links");
    expect(await docs(id)).toHaveLength(5);
    site.sitemap = ["/p1", "/p2", "/p3"];
    expect(await sync(id)).toMatchObject({ documentCount: 4, shorterList: null });
  });
});
