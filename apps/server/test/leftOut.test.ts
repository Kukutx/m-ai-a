/**
 * Pages and folders of a source left out of the answers (1.0.59), and what the assistant has read of a page. The rules of
 * folders and page texts without a database; the rest against Postgres (TEST_DATABASE_URL, whose schema is dropped and
 * recreated), a test site on this machine and simulated models: a page left out reaches no answer by any way, through
 * every kind of sync and change, and is back at once when it is put back.
 */
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { migrate } from "../src/db/migrate.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { embedStaleChunks, ingestJob, upsertDocument } from "../src/knowledge/ingest.js";
import { JobWorker } from "../src/knowledge/jobs.js";
import { inFolder, LEFT_OUT_ANSWER, leaveOutPage, leftOutAddresses, pageAddress, parseFolder, repairLeftOut } from "../src/knowledge/leftOut.js";
import { listTotals } from "../src/knowledge/listings.js";
import { indexedPage } from "../src/knowledge/pages.js";
import { officialPassages } from "../src/knowledge/officialSources.js";
import { eventsInRange, retrieve } from "../src/knowledge/retrieve.js";
import { linksTo, readableText, sectionsOfPage, sectionsOfSite } from "../src/knowledge/sourcePages.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest, EmbeddingModel } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://comune.example";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("folders of a site", () => {
  const hosts = ["www.comune.example"];
  it("reads a folder as people write or paste it", () => {
    for (const [raw, folder] of [
      ["/archivio/", "/archivio/"],
      ["archivio", "/archivio/"],
      ["  /archivio  ", "/archivio/"],
      ["/archivio/*", "/archivio/"],
      ["/it//news/", "/it/news/"],
      ["https://www.comune.example/archivio/", "/archivio/"],
      ["http://comune.example/archivio", "/archivio/"],
      ["comune.example/archivio/2019/", "/archivio/2019/"],
      ["https://www.comune.example/citt%C3%A0/", "/città/"],
      ["/Archivio/", "/Archivio/"],
      ["/v1.2/", "/v1.2/"],
    ] as const)
      expect(parseFolder(raw, hosts), raw).toEqual({ folder });
  });

  it("says why it is not a folder", () => {
    for (const [raw, problem] of [
      ["", "not_a_folder"],
      ["/", "whole_site"],
      ["https://www.comune.example/", "whole_site"],
      ["comune.example", "whole_site"],
      ["https://altro.example/archivio/", "other_site"],
      ["https://www.comune.example/pagina.php?id=5", "is_a_page"],
      ["/pagina.php?id=5", "is_a_page"],
      ["/a/*/b/", "not_a_folder"],
      ["/a/../b/", "not_a_folder"],
      ["ftp://www.comune.example/a/", "not_a_folder"],
      [`/${"a".repeat(600)}/`, "too_long"],
    ] as const)
      expect(parseFolder(raw, hosts), raw).toEqual({ problem });
  });

  it("holds what is under it, whole names only, however the address is written", () => {
    const out = inFolder(["/news/", "/città/"]);
    expect(out("https://x.example/news/")).toBe("/news/");
    expect(out("https://x.example/news")).toBe("/news/");
    expect(out("https://x.example/News/2020/a.html?x=1")).toBe("/news/");
    expect(out("https://x.example/citt%C3%A0/a")).toBe("/città/");
    expect(out("https://x.example/newsletter/")).toBeNull();
    expect(out("https://x.example/it/news/")).toBeNull();
    expect(out("file:regolamento.pdf")).toBeNull();
    expect(out(null)).toBeNull();
    expect(inFolder([])("https://x.example/news/")).toBeNull();
  });

  it("compares the addresses of pages however they are written, and takes another query for another page", () => {
    const tari = pageAddress("https://www.comune.example/it/tari");
    for (const a of ["http://comune.example/it/tari/", "https://comune.example/it/tari/index.html", "https://WWW.Comune.example/it/tari/Index.PHP#rate", "https://comune.example/it/tari?utm_source=x", "https://comune.example/it/%74ari//"])
      expect(pageAddress(a), a).toBe(tari);
    for (const a of ["https://comune.example/it/tari?lang=en", "https://comune.example/it/tari?id=55", "https://comune.example/it/tari/rate", "https://comune.example/it", "https://servizi.comune.example/it/tari", "https://comune.example/it/tariindex.html"])
      expect(pageAddress(a), a).not.toBe(tari);
    // In another letter case it may be another page: whoever compares two goes by their titles too.
    expect(pageAddress("https://comune.example/it/Tari")).not.toBe(tari);
    expect(pageAddress("https://comune.example/it/Tari")!.toLowerCase()).toBe(tari);
    expect(pageAddress("https://comune.example/index.html")).toBe(pageAddress("http://www.comune.example"));
    expect(pageAddress("https://comune.example/citt%C3%A0/")).toBe(pageAddress("https://comune.example/città"));
    for (const none of [null, "", "file:orari.txt", "mailto:x@comune.example"]) expect(pageAddress(none)).toBeNull();
  });

  it("offers the folders worth choosing: inside the one that holds the site, never a single page", () => {
    const at = (path: string, n: number) => Array.from({ length: n }, (_, i) => `https://x.example${path}${i}`);
    expect(sectionsOfSite([...at("/it/news/a", 30), ...at("/it/servizi/b", 20), ...at("/en/c", 5), "https://x.example/it/contatti", "https://x.example/solo/uno"])).toEqual([
      { folder: "/it/news/", pages: 30 },
      { folder: "/it/servizi/", pages: 20 },
      { folder: "/en/", pages: 5 },
    ]);
    expect(sectionsOfSite([])).toEqual([]);
  });
});

describe("a page's text as a person reads it", () => {
  it("joins the passages of a section and keeps only the words of a link", () => {
    expect(
      sectionsOfPage([
        { heading: null, content: "Intro." },
        { heading: "Orari", content: "Lunedì [prenota](https://x.example/p_(1))." },
        { heading: "Orari", content: "Martedì." },
        { heading: "Costi › Pagamento", content: "<b>5 €</b>" },
      ]),
    ).toEqual({
      sections: [
        { heading: null, text: "Intro." },
        { heading: "Orari", text: "Lunedì prenota.\n\nMartedì." },
        { heading: "Costi › Pagamento", text: "<b>5 €</b>" },
      ],
      cut: false,
    });
    expect(sectionsOfPage([{ heading: null, content: "abcdef" }, { heading: null, content: "g" }], 3)).toEqual({ sections: [{ heading: null, text: "abc" }], cut: true });
    expect(readableText("vedi [nota] (allegato 1)")).toBe("vedi [nota] (allegato 1)");
  });

  it("tells a link to this page from one to another page that starts the same", () => {
    const url = "https://x.example/tari";
    for (const t of [`Vedi ${url}.`, `[Tari](${url})`, `[Tari](${url}/)`, `${url}#rate`, url]) expect(linksTo(t, url), t).toBe(true);
    for (const t of [`${url}-2024`, `${url}/rate`, `${url}?id=2`, "https://x.example/tar"]) expect(linksTo(t, url), t).toBe(false);
    expect(linksTo("https://x.example/", "/")).toBe(false);
    const since = performance.now();
    expect(linksTo("x", `https://x.example/${"/".repeat(200_000)}x`)).toBe(false);
    expect(performance.now() - since).toBeLessThan(1000);
  });
});

/** Answers with the words of its first source and its number, or that it does not know; keeps what it was given. */
class Quoter implements ChatModel {
  readonly id = "quoter";
  readonly provider = "test";
  readonly model = "quoter";
  requests: ChatRequest[] = [];
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.requests.push(req);
    const s = req.sources[0];
    yield { type: "text", text: s ? `Ecco: ${s.content.slice(0, 200)} [${s.index}].` : "Non lo so." };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

/** Every text at the same place: the search by meaning finds every passage it may read. */
const embeddings = (model = "e1"): EmbeddingModel => ({ id: model, model, embed: async (texts) => texts.map(() => [1, 0, 0]) });

interface Page {
  title: string;
  /** The page's text; it is long enough to be stored. */
  text: string;
  links?: string[];
  canonical?: string;
  redirect?: string;
  status?: number;
}

/** The test site: its pages by path, and by path and query where that is another page; its JSON answers; and the paths /sm.xml lists. */
const site = { pages: {} as Record<string, Page>, json: {} as Record<string, unknown>, sitemap: [] as string[], fetched: [] as string[], delay: (_path: string) => 0, robots: null as string | null };
const page = (title: string, text: string, more: Partial<Page> = {}): Page => ({ title, text: `${text} Testo sufficiente per essere conservato.`, ...more });

describe.skipIf(!DB)("pages and folders left out (postgres)", () => {
  let server: Server;
  let base: string;
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;
  let otherKey: string;
  const model = new Quoter();
  const log = createLogger("silent");

  const call = async (token: string, method: string, path: string, body?: unknown, status = 200) => {
    const r = await app.request(path.startsWith("/v1/") || path === "/mcp" ? path : `/v1/admin${path}`, {
      method,
      headers: { origin: ORIGIN, authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    expect(r.status, `${method} ${path}: ${text}`).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number) => call(adminKey, method, path, body, status);
  const runJobs = async () => {
    const worker = new JobWorker(sql, s.log, { ingest_source: ingestJob(s.ingest) });
    while (await worker.tick(["ingest_source"])) {}
    await sql`UPDATE jobs SET status = 'failed' WHERE type = 'ingest_source' AND status = 'queued'`;
  };
  const sync = async (id: string) => {
    await admin("POST", `/sources/${id}/sync`, undefined, 202);
    await runJobs();
    return admin("GET", `/sources/${id}`);
  };
  const create = async (name: string, type: string, path: string, extra: Record<string, unknown> = {}) => {
    const src = await admin("POST", "/sources", { name, type, ...(path ? { url: `${base}${path}` } : {}), ...extra }, 201);
    await runJobs();
    return src.id as string;
  };
  /** The source's documents by path: "used", or why it is left out. */
  const state = async (id: string) =>
    Object.fromEntries((await sql<{ external_id: string; left_out: string | null }[]>`SELECT external_id, left_out FROM documents WHERE source_id = ${id} ORDER BY external_id`).map((d) => [d.external_id.replace(base, ""), d.left_out ?? "used"]));
  /** Paths of the documents with a passage somebody may read: what a search can return, whoever asks. */
  const open = async (id: string) =>
    (await sql<{ external_id: string }[]>`SELECT DISTINCT d.external_id FROM documents d JOIN chunks c ON c.document_id = d.id WHERE d.source_id = ${id} AND c.access <> '{}' ORDER BY 1`).map((d) => d.external_id.replace(base, ""));
  const leaveOut = (id: string, body: Record<string, unknown>, status?: number) => admin("POST", `/sources/${id}/left-out`, body, status);
  const putBack = (id: string, q: Record<string, string>, status?: number) => admin("DELETE", `/sources/${id}/left-out?${new URLSearchParams(q)}`, undefined, status);
  const at = (path: string) => `${base}${path}`;
  /** A document sent by a program: what the answer says. */
  const push = (id: string, externalId: string, title: string, url?: string) =>
    admin("PUT", `/sources/${id}/documents`, { externalId, title, content: `${title}: un testo mandato da un programma.`, ...(url ? { url } : {}) });
  /** An API read as a list of items. */
  const API = { itemsPath: "items", fields: { id: "id", title: "title", body: "body", url: "url" }, pagination: { type: "none" } };
  const item = (id: string, title: string, url: string, text = `${title}, con un testo sufficiente per essere conservato.`) => ({ id, title, body: text, url: at(url) });
  /** Waits until this many of the test's connections wait for a lock. */
  const waitingForLocks = async (n: number) => {
    for (let i = 0; i < 1000; i++) {
      const [r] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (r!.n >= n) return;
      await sleep(10);
    }
    throw new Error(`fewer than ${n} waited for a lock`);
  };
  const drop = (id: string) => admin("DELETE", `/sources/${id}`, undefined, 204);
  const assistant = async (name: string, sourceIds: string[] = []) => (await admin("POST", "/assistants", { name, sourceIds }, 201)).id as string;
  const widget = async (name: string, assistantId: string) => (await admin("POST", "/widgets", { assistantId, name, allowedOrigins: [ORIGIN] }, 201)).widget.id as string;
  /** Somebody signed in, on every site or limited to some. */
  const session = async (email: string, role: "editor" | "viewer", widgetScope: string[] | null) =>
    (await redeemLoginCode(sql, await createLoginCode(sql, (await createUser(sql, tenantId, { email, name: email, role, widgetScope })).id), 1, { ip: null, userAgent: "test" }))!.token;

  beforeAll(async () => {
    server = createServer(async (rq, rs) => {
      const u = new URL(rq.url ?? "/", "http://x");
      if (u.pathname === "/robots.txt") return site.robots === null ? void rs.writeHead(404).end() : void rs.writeHead(200, { "content-type": "text/plain" }).end(site.robots);
      if (u.pathname === "/sm.xml")
        return void rs.writeHead(200, { "content-type": "application/xml" }).end(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${site.sitemap.map((p) => `<url><loc>${base}${p}</loc></url>`).join("")}</urlset>`);
      site.fetched.push(u.pathname);
      if (u.pathname in site.json) return void rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(site.json[u.pathname]));
      const p = site.pages[u.pathname + u.search] ?? site.pages[u.pathname];
      await sleep(site.delay(u.pathname));
      if (!p || p.status) return void rs.writeHead(p?.status ?? 404).end("no page");
      if (p.redirect) return void rs.writeHead(301, { location: p.redirect }).end();
      rs.writeHead(200, { "content-type": "text/html" }).end(
        `<!doctype html><html><head><title>${p.title}</title>${p.canonical ? `<link rel="canonical" href="${base}${p.canonical}">` : ""}</head><body><main><h1>${p.title}</h1><p>${p.text}</p>${(p.links ?? []).map((l) => `<a href="${l}">${l}</a>`).join(" ")}</main></body></html>`,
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
      RATE_LIMIT_RUNS_PER_MINUTE: "1000",
    });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(model, ["standard"]);
    s = createServices(cfg, { sql, log, models });
    app = createApp(s);
    const key = async (tenant: string) => {
      const k = generateAdminKey();
      await insertAdminKey(sql, tenant, "ci", k.hash, k.prefix);
      return k.key;
    };
    tenantId = await createTenant(sql, "Comune");
    adminKey = await key(tenantId);
    otherKey = await key(await createTenant(sql, "Altro ente"));
  });

  beforeEach(() => {
    Object.assign(site, { pages: {}, json: {}, sitemap: [], fetched: [], delay: () => 0, robots: null });
    model.requests = [];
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

  // ------------------------------------------------------------------ reading a page

  it("shows the text read of a page: plain, by section, with the page's address and the day it was read", async () => {
    site.pages["/tari"] = page("Tari", "La tassa sui rifiuti si paga in due rate. &lt;script&gt;alert(1)&lt;/script&gt;", { links: ["/rate"] });
    const id = await create("Sito", "url", "/tari");
    const [doc] = await admin("GET", `/sources/${id}/documents`);
    const read = await admin("GET", `/sources/${id}/documents/${doc.id}`);
    expect(read).toMatchObject({ title: "Tari", url: at("/tari"), leftOut: null, folder: null, movedFrom: null, verifiedAnswers: 0, cut: false, canChange: true });
    expect(Date.parse(read.updatedAt)).toBeGreaterThan(Date.now() - 60_000);
    const text = read.sections.map((x: { text: string }) => x.text).join("\n");
    expect(text).toContain("si paga in due rate");
    // The words of the page as text, never markup the page could put in the console: no address, no tag of its own.
    expect(text).toContain("<script>alert(1)</script>");
    expect(text).not.toContain("](");
    expect(text).not.toContain("<p>");
    // Another organization, and another source of this one, do not have it.
    await call(otherKey, "GET", `/sources/${id}/documents/${doc.id}`, undefined, 404);
    await call(otherKey, "GET", `/sources/${id}/pages`, undefined, 404);
    await call(otherKey, "POST", `/sources/${id}/left-out`, { documentId: doc.id }, 404);
    await call(otherKey, "DELETE", `/sources/${id}/left-out?documentId=${doc.id}`, undefined, 404);
    await admin("GET", `/sources/${id}/documents/doc_none`, undefined, 404);
    // How many verified answers send people there.
    const answers = await create("Risposte", "answers", "");
    await admin("PUT", `/sources/${answers}/answers`, { question: "Quando si paga la tari?", answer: `A giugno: [Tari](${at("/tari")}).` });
    await admin("PUT", `/sources/${answers}/answers`, { question: "Quali rate?", answer: `Vedi ${at("/tari-2024")}.` });
    expect((await admin("GET", `/sources/${id}/documents/${doc.id}`)).verifiedAnswers).toBe(1);
    await leaveOut(answers, { documentId: doc.id }, 400);
    await drop(answers);
    await drop(id);
  });

  // ------------------------------------------------------------------ every way to an answer

  it("reaches no answer by any way once it is left out, and all of them again when it is put back", async () => {
    const src = await create("Eventi", "manual", "");
    const push = async (externalId: string, title: string, content: string, day: string) =>
      (await admin("PUT", `/sources/${src}/documents`, { externalId, title, content, url: `${ORIGIN}/eventi/${externalId}`, publishedAt: day, eventStart: day })).id as string;
    const sagra = await push("sagra", "Sagra del tortello", "La sagra del tortello è in piazza, ingresso libero.", "2099-05-01");
    await push("mostra", "Mostra di presepi", "La mostra di presepi è in biblioteca.", "2099-05-02");
    await sql`UPDATE documents SET published_at = '2026-12-01' WHERE source_id = ${src}`;
    await embedStaleChunks({ sql, log, embeddings: embeddings() });
    const assistant = await admin("POST", "/assistants", { name: "Comune", modelAlias: "standard", sourceIds: [src], followUps: false, queryRewrite: false }, 201);
    const w = (await admin("POST", "/widgets", { assistantId: assistant.id, name: "Portale", allowedOrigins: [ORIGIN], features: { helpCenter: true } }, 201)).widget;
    const mcp = (await admin("POST", "/keys", { name: "ide", scopes: ["mcp"], access: ["public"] }, 201)).key as string;
    const visitor = (await (await app.request("/v1/sessions", { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ widgetId: w.id, anonymousId: "left-out-abcdefghijklmnop" }) })).json()) as { token: string };
    const tool = async (name: string, args: Record<string, unknown>) => {
      const r = await app.request("/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${mcp}`, "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": name },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} } } }),
      });
      const text = await r.text();
      expect(r.status, text).toBe(200);
      return text;
    };
    const p = { tenantId, sourceIds: [src], access: ["public"] };
    // Each way, and whether the page comes out of it.
    const ways: Record<string, () => Promise<boolean>> = {
      "search by words": async () => (await retrieve(sql, { embeddings: null }, log, { ...p, query: "sagra tortello" })).some((x) => x.documentId === sagra),
      "search by meaning": async () => (await retrieve(sql, { embeddings: embeddings() }, log, { ...p, query: "qualcosa di diverso" })).some((x) => x.documentId === sagra),
      "the latest news": async () => (await retrieve(sql, { embeddings: null }, log, { ...p, query: "ultime notizie" })).some((x) => x.documentId === sagra),
      "events of a period": async () => (await eventsInRange(sql, p, { from: "2099-05-01", to: "2099-05-31" })).events.some((x) => x.documentId === sagra),
      "a page by address": async () => !!(await indexedPage(sql, p, { url: `${ORIGIN}/eventi/sagra` })),
      "a page by document": async () => !!(await indexedPage(sql, p, { documentId: sagra })),
      "the visitor's search": async () => JSON.stringify(await call(visitor.token, "POST", "/v1/search", { query: "sagra tortello" })).includes("tortello"),
      "the help center's list": async () => JSON.stringify(await call(visitor.token, "GET", "/v1/help/articles?limit=50")).includes("tortello"),
      "a help article": async () => (await app.request(`/v1/help/articles/${sagra}`, { headers: { origin: ORIGIN, authorization: `Bearer ${visitor.token}` } })).status === 200,
      "MCP search": async () => (await tool("search_knowledge", { query: "sagra tortello" })).includes("in piazza"),
      "MCP document": async () => (await tool("get_document", { documentId: sagra })).includes("in piazza"),
      "an answer": async () => {
        model.requests = [];
        const conv = (await call(visitor.token, "POST", "/v1/conversations", {}, 201)).id;
        const r = await call(visitor.token, "POST", `/v1/conversations/${conv}/runs`, { content: "Dove si tiene la sagra del tortello?" }, 202);
        for (let i = 0; i < 300; i++) {
          const run = await call(visitor.token, "GET", `/v1/runs/${r.run.id}`);
          if (run.status !== "queued" && run.status !== "running") break;
          await sleep(20);
        }
        return JSON.stringify(model.requests).includes("in piazza");
      },
      "the console's test search": async () => JSON.stringify(await admin("GET", `/assistants/${assistant.id}/search?q=sagra%20tortello`)).includes("in piazza"),
    };
    const found = async () => Object.fromEntries(await Promise.all(Object.entries(ways).map(async ([name, way]) => [name, await way()] as const)));
    const every = (v: boolean) => Object.fromEntries(Object.keys(ways).map((k) => [k, v]));
    expect(await found()).toEqual(every(true));
    const out = await leaveOut(src, { documentId: sagra });
    expect(out).toEqual({ kind: "page", externalId: "sagra", title: "Sagra del tortello", leftOut: "page", folder: null, alsoIn: [], alsoHere: [] });
    expect(await found()).toEqual(every(false));
    // Nobody's search returns it, whatever groups they are in.
    expect(await retrieve(sql, { embeddings: embeddings() }, log, { ...p, access: ["public", "users", "staff"], query: "sagra tortello" })).not.toContainEqual(expect.objectContaining({ documentId: sagra }));
    expect(await admin("GET", `/sources/${src}`)).toMatchObject({ documentCount: 2, leftOutPages: 1, leftOutFolders: [] });
    await putBack(src, { documentId: sagra });
    expect(await found()).toEqual(every(true));
    await admin("DELETE", `/assistants/${assistant.id}`, undefined, 204);
    await drop(src);
  });

  it("does not count a page left out in the lists' totals", async () => {
    const src = await create("Servizi", "manual", "");
    for (const n of [1, 2, 3]) await admin("PUT", `/sources/${src}/documents`, { externalId: `s${n}`, title: `Servizio ${n}`, content: `Il servizio numero ${n} del comune.` });
    const { apiScopeKey } = await import("../src/knowledge/apiSyncState.js");
    await sql`UPDATE knowledge_sources SET type = 'api', url = 'https://x.example/api', config = '{}' WHERE id = ${src}`;
    const [row] = await sql`SELECT * FROM knowledge_sources WHERE id = ${src}`;
    await sql`UPDATE knowledge_sources SET sync_state = ${sql.json({ goodItems: 3, scope: apiScopeKey(row as never) } as never)} WHERE id = ${src}`;
    const totals = () => listTotals(sql, { tenantId, sourceIds: [src], access: ["public"] }, "2026-12-23");
    expect(await totals()).toMatchObject([{ items: 3, atLeast: false }]);
    await leaveOut(src, { externalId: "s2" });
    expect(await totals()).toMatchObject([{ items: 2, atLeast: false }]);
    await drop(src);
  });

  // ------------------------------------------------------------------ for good

  it("stays out through syncs: unchanged, with a new text, read again in full, gone and back", async () => {
    site.pages = { "/a": page("Avvisi", "Avvisi vecchi del 2019."), "/b": page("Bandi", "Bandi aperti.") };
    site.sitemap = ["/a", "/b"];
    const id = await create("Sito", "sitemap", "/sm.xml");
    expect(await open(id)).toEqual(["/a", "/b"]);
    await leaveOut(id, { externalId: at("/a") });
    expect(await state(id)).toEqual({ "/a": "page", "/b": "used" });
    expect(await open(id)).toEqual(["/b"]);
    await sync(id);
    expect(await open(id)).toEqual(["/b"]);
    // The text changes: stored new (the page stays current), still nobody's.
    site.pages["/a"] = page("Avvisi", "Avvisi vecchi del 2018, corretti.");
    await sync(id);
    expect(await open(id)).toEqual(["/b"]);
    expect((await sql`SELECT 1 FROM chunks c JOIN documents d ON d.id = c.document_id WHERE d.source_id = ${id} AND c.content LIKE '%corretti%'`).length).toBe(1);
    // Every page read and cut again, as after an upgrade of the reader.
    await sql`DELETE FROM page_validators WHERE source_id = ${id}`;
    await sql`UPDATE documents SET content_hash = 'old' WHERE source_id = ${id}`;
    await sync(id);
    expect(await state(id)).toEqual({ "/a": "page", "/b": "used" });
    expect(await open(id)).toEqual(["/b"]);
    // Gone from the site: the mark waits, and holds when the page is back.
    site.sitemap = ["/b"];
    await sync(id);
    expect(await state(id)).toEqual({ "/b": "used" });
    expect((await admin("GET", `/sources/${id}/pages?show=left_out`)).items).toMatchObject([{ id: null, externalId: at("/a"), leftOut: "page", updatedAt: null }]);
    site.sitemap = ["/a", "/b"];
    await sync(id);
    expect(await state(id)).toEqual({ "/a": "page", "/b": "used" });
    expect(await open(id)).toEqual(["/b"]);
    // Put back with its current text.
    await putBack(id, { externalId: at("/a") });
    expect(await open(id)).toEqual(["/a", "/b"]);
    await drop(id);
  });

  it("stays out when the source's readers change and its passages are embedded again; put back, it takes the readers of that day", async () => {
    const src = await create("Interno", "manual", "", { access: ["users"] });
    const doc = await admin("PUT", `/sources/${src}/documents`, { externalId: "ferie", title: "Ferie", content: "Le ferie del personale." });
    await admin("PUT", `/sources/${src}/documents`, { externalId: "orari", title: "Orari", content: "Gli orari del personale." });
    const access = async () =>
      Object.fromEntries((await sql<{ external_id: string; access: string[] }[]>`SELECT d.external_id, c.access FROM documents d JOIN chunks c ON c.document_id = d.id WHERE d.source_id = ${src}`).map((r) => [r.external_id, r.access]));
    await leaveOut(src, { documentId: doc.id });
    expect(await access()).toEqual({ ferie: [], orari: ["users"] });
    await admin("PATCH", `/sources/${src}`, { access: ["public"] });
    expect(await access()).toEqual({ ferie: [], orari: ["public"] });
    await embedStaleChunks({ sql, log, embeddings: embeddings("e2") });
    expect(await access()).toEqual({ ferie: [], orari: ["public"] });
    // Pushed again by the system that keeps it, unchanged, changed, and after that system deleted it.
    const again = (content: string) => admin("PUT", `/sources/${src}/documents`, { externalId: "ferie", title: "Ferie", content });
    await again("Le ferie del personale.");
    await again("Le ferie del personale, nuovo testo.");
    expect(await access()).toEqual({ ferie: [], orari: ["public"] });
    await admin("DELETE", `/sources/${src}/documents?externalId=ferie`, undefined, 204);
    const back = await again("Le ferie del personale, di nuovo.");
    expect(await access()).toEqual({ ferie: [], orari: ["public"] });
    await admin("PATCH", `/sources/${src}`, { access: ["staff"] });
    await putBack(src, { documentId: back.id });
    expect(await access()).toEqual({ ferie: ["staff"], orari: ["staff"] });
    await drop(src);
  });

  it("is taken out again when an older version, which knows no marks, gave it back", async () => {
    site.pages = { "/a": page("Avvisi", "Avvisi vecchi."), "/b": page("Bandi", "Bandi aperti."), "/v/c": page("Vecchia", "Pagina vecchia.") };
    site.sitemap = ["/a", "/b", "/v/c"];
    const id = await create("Sito", "sitemap", "/sm.xml");
    await leaveOut(id, { externalId: at("/a") });
    await leaveOut(id, { folder: "/v/" });
    // What 1.0.57 writes when the source's readers are saved.
    const older = () => sql`UPDATE chunks SET access = '{public}' WHERE source_id = ${id}`;
    await older();
    expect(await open(id)).toEqual(["/a", "/b", "/v/c"]);
    expect(await repairLeftOut(sql)).toBe(2);
    expect(await open(id)).toEqual(["/b"]);
    expect(await repairLeftOut(sql)).toBe(0);
    // The server does it when it starts.
    await older();
    const port = await new Promise<number>((ok) => {
      const probe = createServer().listen(0, "127.0.0.1", () => {
        const { port: free } = probe.address() as AddressInfo;
        probe.close(() => ok(free));
      });
    });
    const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      // Only what the server needs: no keys of this machine reach it.
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DATABASE_URL: DB, SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", HOST: "127.0.0.1", PORT: String(port), LOG_LEVEL: "warn", RUN_WORKER: "false" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let said = "";
    child.stdout.on("data", (chunk: Buffer) => void (said += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => void (said += chunk.toString()));
    try {
      for (let i = 0; i < 300 && (await open(id)).length > 1 && child.exitCode === null; i++) await sleep(200);
      expect(await open(id), said.slice(-2000)).toEqual(["/b"]);
    } finally {
      child.kill();
    }
    // And as a sync starts, before it reads anything.
    await older();
    site.delay = () => 300;
    await admin("POST", `/sources/${id}/sync`, undefined, 202);
    const running = runJobs();
    await sleep(150);
    expect(await open(id)).toEqual(["/b"]);
    await running;
    expect(await open(id)).toEqual(["/b"]);
    await drop(id);
  }, 90_000);

  it("stays out when it moves: a redirect, another canonical address, a new address with the same text", async () => {
    const old = page("Regolamento sale", "Regolamento per l'uso delle sale, versione superata.");
    site.pages = { "/": page("Home", "La pagina iniziale.", { links: ["/sale", "/tariffe", "/moduli"] }), "/sale": old, "/tariffe": page("Tariffe", "Le tariffe del 2019."), "/moduli": page("Moduli", "I moduli da compilare.") };
    const id = await create("Sito", "website", "/");
    for (const p of ["/sale", "/tariffe", "/moduli"]) await leaveOut(id, { externalId: at(p) });
    expect(await open(id)).toEqual(["/"]);
    // The first redirects to a new address where its text changed too; the second has a new address and its old one is gone; the third says another address is its own.
    site.pages["/sale"] = { ...old, redirect: "/servizi/sale" };
    site.pages["/servizi/sale"] = page("Regolamento sale", "Regolamento per l'uso delle sale, impaginato di nuovo.");
    delete site.pages["/tariffe"];
    site.pages["/servizi/tariffe"] = page("Tariffe", "Le tariffe del 2019.");
    site.pages["/moduli"] = page("Moduli", "I moduli da compilare, con una nota.", { canonical: "/servizi/moduli" });
    site.pages["/"]!.links = ["/sale", "/moduli", "/servizi/tariffe", "/tariffe"];
    await sync(id);
    expect(await state(id)).toEqual({ "/": "used", "/servizi/sale": "page", "/servizi/tariffe": "page", "/servizi/moduli": "page" });
    expect(await open(id)).toEqual(["/"]);
    const listed = await admin("GET", `/sources/${id}/pages?show=left_out`);
    expect(listed).toMatchObject({ total: 3, leftOut: 3, pages: 4 });
    expect(listed.items.map((x: { movedFrom: string; id: string | null }) => [x.movedFrom.replace(base, ""), x.id !== null])).toEqual([["/moduli", true], ["/sale", true], ["/tariffe", true]]);
    const audit = await sql<{ actor_type: string; changes: Record<string, string> }[]>`SELECT actor_type, changes FROM audit_log WHERE target_id = ${id} AND action = 'sources.leave-out-moved' ORDER BY changes->>'page'`;
    expect(audit.map((a) => [a.actor_type, a.changes.movedFrom!.replace(base, "")])).toEqual([["system", "/moduli"], ["system", "/sale"], ["system", "/tariffe"]]);
    // Put back at its new address, it stays in use through the next syncs, also read anew.
    await putBack(id, { externalId: at("/servizi/sale") });
    await sync(id);
    expect(await open(id)).toEqual(["/", "/servizi/sale"]);
    await admin("DELETE", `/sources/${id}/documents?externalId=${encodeURIComponent(at("/servizi/sale"))}`, undefined, 204);
    await sync(id);
    expect(await open(id)).toEqual(["/", "/servizi/sale"]);
    await drop(id);
  });

  it("is known by the text it has now when it moves, not by the one it had when it was left out", async () => {
    site.pages = { "/a": page("Avvisi", "Avvisi vecchi del 2019."), "/b": page("Bandi", "Bandi aperti.") };
    site.sitemap = ["/a", "/b"];
    const id = await create("Sito", "sitemap", "/sm.xml");
    await leaveOut(id, { externalId: at("/a") });
    site.pages["/a"] = page("Avvisi", "Avvisi vecchi del 2018, corretti.");
    await sync(id);
    delete site.pages["/a"];
    site.pages["/archivio/avvisi-comunali"] = page("Avvisi", "Avvisi vecchi del 2018, corretti.");
    site.sitemap = ["/archivio/avvisi-comunali", "/b"];
    await sync(id);
    expect(await state(id)).toEqual({ "/archivio/avvisi-comunali": "page", "/b": "used" });
    expect(await open(id)).toEqual(["/b"]);
    await drop(id);
  });

  it("stays out at its address written in another way, with another text; an address with another query is another page", async () => {
    const tari = (text: string, title = "Tari") => page(title, text);
    site.pages = { "/tari": tari("Le rate del 2019."), "/b": page("Bandi", "Bandi aperti.") };
    site.sitemap = ["/tari", "/b"];
    const id = await create("Sito", "sitemap", "/sm.xml");
    await leaveOut(id, { externalId: at("/tari") });
    // The site is published anew: every page with a text of its own.
    site.pages = {
      ...site.pages,
      "/tari/": tari("Le rate, pagina nuova con la barra."),
      "/tari/index.html": tari("Le rate, pagina nuova con il nome del file."),
      "/Tari": tari("Le rate, pagina nuova con la maiuscola."),
      "/TARI": tari("Un altro argomento, con le maiuscole.", "Tabella dei rifiuti"),
      "/tari?lang=en": tari("The instalments, in English."),
      "/tari/rate": tari("Le rate, una pagina sotto."),
    };
    site.sitemap = ["/tari/", "/tari/index.html", "/Tari", "/TARI", "/tari?lang=en", "/tari/rate", "/b"];
    await sync(id);
    expect(await state(id)).toEqual({ "/tari/": "page", "/tari/index.html": "page", "/Tari": "page", "/TARI": "used", "/tari?lang=en": "used", "/tari/rate": "used", "/b": "used" });
    expect(await open(id)).toEqual(["/TARI", "/b", "/tari/rate", "/tari?lang=en"].sort());
    // One of them used again, or left out again: every document of the source that is this page.
    const here = (r: { alsoHere: string[] }) => r.alsoHere.map((x) => x.replace(base, "")).sort();
    expect(here(await putBack(id, { externalId: at("/tari/") }))).toEqual(["/Tari", "/tari/index.html"]);
    expect(Object.values(await state(id))).toEqual(Array(7).fill("used"));
    await sync(id);
    expect(Object.values(await state(id)), "after a sync").toEqual(Array(7).fill("used"));
    expect(here(await leaveOut(id, { externalId: at("/Tari") }))).toEqual(["/tari/", "/tari/index.html"]);
    expect(await open(id)).toEqual(["/TARI", "/b", "/tari/rate", "/tari?lang=en"].sort());
    expect(here(await leaveOut(id, { externalId: at("/Tari") })), "nothing changed").toEqual([]);
    await drop(id);

    // One click takes them all out in the other sources, and one more puts them back.
    site.sitemap = ["/tari", "/b"];
    const one = await create("Uno", "sitemap", "/sm.xml");
    const sent: Record<string, [path: string, title: string]> = { Barra: ["/tari/", "Tari"], File: ["/tari/index.html", "Tari"], Lingua: ["/tari?lang=en", "Tari"], Maiuscola: ["/Tari", "Tari"], Tabella: ["/TARI", "Tabella dei rifiuti"],
      // As an API or a person may give it: tracking, a part of the page, a letter written by its code, two slashes, an empty query.
      Campagna: ["/tari?utm_source=lettera&fbclid=1", "Tari"], Parte: ["/tari#rate", "Tari"], Codice: ["/%74ari", "Tari"], Doppia: ["/tari//", "Tari"], Vuota: ["/tari/?", "Tari"] };
    const others: string[] = [];
    for (const [name, [path, title]] of Object.entries(sent)) {
      others.push(await create(name, "manual", ""));
      await push(others.at(-1)!, "d1", title, at(path));
    }
    const names = (r: { alsoIn: { name: string }[] }) => r.alsoIn.map((x) => x.name);
    const used = async () => (await Promise.all(others.map(open))).map((o) => o.length);
    const same = ["Barra", "Campagna", "Codice", "Doppia", "File", "Maiuscola", "Parte", "Vuota"];
    expect(names(await leaveOut(one, { externalId: at("/tari") }))).toEqual(same);
    expect(await used()).toEqual([0, 0, 1, 0, 1, 0, 0, 0, 0, 0]);
    expect(names(await putBack(one, { externalId: at("/tari") }))).toEqual(same);
    expect(await used()).toEqual(Array(10).fill(1));
    for (const x of [one, ...others]) await drop(x);

    // The home page has no name of its own.
    site.pages["/"] = page("Home", "La pagina iniziale.");
    const home = await create("Inizio", "url", "/");
    const [file, bare, inner] = [await create("Col nome", "manual", ""), await create("Senza barra", "manual", ""), await create("Interna", "manual", "")];
    await push(file, "d1", "Home", at("/index.php"));
    await push(bare, "d1", "Home", base);
    await push(inner, "d1", "Home", at("/home"));
    expect(names(await leaveOut(home, { externalId: at("/") }))).toEqual(["Col nome", "Senza barra"]);
    expect(await open(inner)).toEqual(["d1"]);
    for (const x of [home, file, bare, inner]) await drop(x);

    // With «www.» or without it, http or https: one site; another name is another one.
    const [www, plain, other] = [await create("Con www", "manual", ""), await create("Senza www", "manual", ""), await create("Altro sito", "manual", "")];
    await push(www, "d1", "Tari", "https://www.comune.example/tari");
    await push(plain, "d1", "Tari", "http://comune.example/tari/");
    await push(other, "d1", "Tari", "https://www.altro.example/tari");
    expect(names(await leaveOut(www, { externalId: "d1" }))).toEqual(["Senza www"]);
    expect(names(await putBack(plain, { externalId: "d1" }))).toEqual(["Con www"]);
    for (const x of [www, plain, other]) await drop(x);
  });

  it("takes an address written in another way for the same page only under the same title", async () => {
    site.pages = { "/faq": page("Domande frequenti", "Tutte le domande."), "/faq/": page("Scrivi una domanda", "Il modulo per scrivere una domanda."), "/faq/index.html": page("Domande frequenti", "Tutte le domande, un'altra copia.") };
    const before = await create("Modulo prima", "url", "/faq/");
    site.sitemap = ["/faq", "/faq/"];
    const id = await create("Sito", "sitemap", "/sm.xml");
    expect(await leaveOut(id, { externalId: at("/faq") })).toMatchObject({ alsoIn: [], alsoHere: [] });
    const later = await create("Modulo dopo", "url", "/faq/");
    const copy = await create("Copia dopo", "url", "/faq/index.html");
    // In its own source too, for a page read there for the first time.
    const small = await create("Una pagina", "sitemap", "/sm.xml", { maxPages: 1 });
    expect(await state(small)).toEqual({ "/faq": "page" });
    await admin("PATCH", `/sources/${small}`, { maxPages: 10 });
    await runJobs();
    expect([await state(before), await state(id), await state(later), await state(copy), await state(small)]).toEqual([
      { "/faq/": "used" },
      { "/faq": "page", "/faq/": "used" },
      { "/faq/": "used" },
      { "/faq/index.html": "page" },
      { "/faq": "page", "/faq/": "used" },
    ]);
    for (const x of [before, id, later, copy, small]) await drop(x);
  });

  it("looks again at a document stored already when it gets the address of a page left out", async () => {
    site.pages = { "/a": page("Avvisi", "Avvisi vecchi.") };
    const web = await create("Pagina", "url", "/a");
    await leaveOut(web, { externalId: at("/a") });
    const sent = await create("Mandati", "manual", "");
    expect((await push(sent, "d1", "Avvisi", at("/bozza"))).leftOut).toBe(null);
    expect((await push(sent, "d1", "Avvisi", at("/a/"))).leftOut).toBe("page");
    // Without an address before; and one that is another document at that address.
    await push(sent, "d2", "Avvisi");
    expect((await push(sent, "d2", "Avvisi", at("/a"))).leftOut).toBe("page");
    await push(sent, "d3", "Avviso del giorno", at("/oggi"));
    expect((await push(sent, "d3", "Avviso del giorno", at("/a"))).leftOut).toBe(null);
    site.json = { "/api/avvisi": { items: [item("1", "Avvisi", "/bozza")] } };
    const api = await create("Api", "api", "/api/avvisi", { config: API });
    expect(await state(api)).toEqual({ 1: "used" });
    site.json["/api/avvisi"] = { items: [item("1", "Avvisi", "/a")] };
    await sync(api);
    expect(await state(api)).toEqual({ 1: "page" });
    expect((await admin("GET", `/sources/${api}/pages`)).items).toMatchObject([{ leftOut: "page", byAddress: true }]);
    // Used again on purpose, it stays in use when it goes away from that address and comes back.
    await putBack(api, { externalId: "1" });
    for (const path of ["/bozza", "/a"]) {
      site.json["/api/avvisi"] = { items: [item("1", "Avvisi", path)] };
      await sync(api);
      expect(await state(api), path).toEqual({ 1: "used" });
    }
    for (const x of [web, sent, api]) await drop(x);
  });

  it("follows what is left out within one organization only", async () => {
    site.pages = { "/a": page("Avvisi", "Avvisi vecchi.") };
    const theirs = async (method: string, path: string, body?: unknown, status?: number) => call(otherKey, method, path, body, status);
    const before = (await theirs("POST", "/sources", { name: "Loro prima", type: "url", url: at("/a") }, 201)).id as string;
    await runJobs();
    const mine = await create("Pagina", "url", "/a");
    expect((await leaveOut(mine, { externalId: at("/a") })).alsoIn).toEqual([]);
    const later = (await theirs("POST", "/sources", { name: "Loro dopo", type: "url", url: at("/a") }, 201)).id as string;
    await runJobs();
    expect([await state(before), await state(later)]).toEqual([{ "/a": "used" }, { "/a": "used" }]);
    expect(await state(await create("Mia dopo", "url", "/a"))).toEqual({ "/a": "page" });
    // Theirs, left out by them, changes nothing here.
    await putBack(mine, { externalId: at("/a") });
    await theirs("POST", `/sources/${before}/left-out`, { externalId: at("/a") });
    expect(await state(mine)).toEqual({ "/a": "used" });
    for (const id of [before, later]) await theirs("DELETE", `/sources/${id}`, undefined, 204);
    for (const s of (await admin("GET", "/sources")) as { id: string; name: string }[]) if (["Pagina", "Mia dopo"].includes(s.name)) await drop(s.id);
  });

  it("does not take the mark to the page a removed one is sent to, nor to a copy that was already there", async () => {
    const same = page("Avviso", "Chiusura degli uffici per ferie.");
    site.pages = { "/": page("Home", "La pagina iniziale.", { links: ["/avviso", "/copia", "/vecchia"] }), "/avviso": same, "/copia": same, "/vecchia": page("Vecchia", "Una pagina vecchia.") };
    const id = await create("Sito", "website", "/");
    await leaveOut(id, { externalId: at("/avviso") });
    await leaveOut(id, { externalId: at("/vecchia") });
    // The copy was there, and somebody chose one of the two: it stays, also once the other is gone.
    expect(await open(id)).toEqual(["/", "/copia"]);
    site.pages["/vecchia"] = { ...same, redirect: "/novita" };
    site.pages["/novita"] = page("Novità", "Le novità del comune.");
    delete site.pages["/avviso"];
    await sync(id);
    expect(await state(id)).toEqual({ "/": "used", "/copia": "used", "/novita": "used" });
    expect(await open(id)).toEqual(["/", "/copia", "/novita"]);
    await drop(id);
  });

  // ------------------------------------------------------------------ several at once

  it("ends in one state when two people leave out and put back the same page at once", async () => {
    site.pages = { "/a": page("Avvisi", "Avvisi vecchi."), "/b": page("Bandi", "Bandi aperti.") };
    site.sitemap = ["/a", "/b"];
    const one = await create("Uno", "sitemap", "/sm.xml");
    const two = await create("Due", "sitemap", "/sm.xml");
    for (let round = 0; round < 6; round++) {
      await Promise.all([
        leaveOut(one, { externalId: at("/a") }),
        leaveOut(two, { externalId: at("/a") }),
        putBack(two, { externalId: at("/a") }),
        putBack(one, { externalId: at("/a") }),
        leaveOut(one, { folder: "/a/" }).then(() => putBack(one, { folder: "/a/" })),
        admin("PATCH", `/sources/${one}`, { access: [round % 2 ? "public" : "users"] }),
      ]);
      for (const id of [one, two]) {
        const marked = (await sql`SELECT 1 FROM left_out_pages WHERE source_id = ${id} AND external_id = ${at("/a")}`).length === 1;
        expect(await state(id)).toEqual({ "/a": marked ? "page" : "used", "/b": "used" });
        const [src] = await sql<{ access: string[] }[]>`SELECT access FROM knowledge_sources WHERE id = ${id}`;
        const rows = await sql<{ external_id: string; access: string[] }[]>`SELECT d.external_id, c.access FROM documents d JOIN chunks c ON c.document_id = d.id WHERE d.source_id = ${id} ORDER BY 1`;
        expect(rows.map((r) => r.access)).toEqual([marked ? [] : src!.access, src!.access]);
      }
    }
    // Pages are changed in both sources: the last word is the same in both.
    await leaveOut(one, { externalId: at("/a") });
    expect([(await state(one))["/a"], (await state(two))["/a"]]).toEqual(["page", "page"]);
    await runJobs();
    await drop(one);
    await drop(two);
  });

  it("asks about a list found empty with the number of its documents, without those of a folder left out, which go anyway", async () => {
    site.pages = { "/a": page("Avvisi", "Avvisi vecchi."), "/b": page("Bandi", "Bandi aperti."), "/n/1": page("Notizia 1", "La prima notizia.") };
    site.sitemap = ["/a", "/b", "/n/1"];
    const id = await create("Mappa", "sitemap", "/sm.xml");
    await leaveOut(id, { folder: "/n/" });
    site.sitemap = [];
    const asked = await sync(id);
    expect(asked).toMatchObject({ status: "failed", documentCount: 3, shorterList: { items: 0, toRemove: 2, titles: ["Avvisi", "Bandi"] } });
    // The yes is to that number.
    await admin("POST", `/sources/${id}/sync`, { acceptShorterList: { id: asked.shorterList.id } }, 202);
    await runJobs();
    expect(await state(id)).toEqual({});
    await drop(id);
  });

  it("holds when a page is left out while a sync reads it, and a folder put back meanwhile is not lost", async () => {
    site.pages = { "/a": page("Avvisi", "Avvisi vecchi."), "/n/1": page("Notizia 1", "La prima notizia."), "/n/2": page("Notizia 2", "La seconda notizia."), "/b": page("Bandi", "Bandi aperti.") };
    site.sitemap = ["/a", "/b", "/n/1", "/n/2"];
    const id = await create("Sito", "sitemap", "/sm.xml");
    await leaveOut(id, { folder: "/n/" });
    site.pages["/a"] = page("Avvisi", "Avvisi vecchi, con un testo nuovo.");
    site.delay = (p) => (p === "/a" ? 400 : 0);
    await admin("POST", `/sources/${id}/sync`, undefined, 202);
    // This read alone: the next one, which reads the folder again, would mend what this one loses.
    const running = new JobWorker(sql, s.log, { ingest_source: ingestJob(s.ingest) }).tick(["ingest_source"]);
    await sleep(200);
    await leaveOut(id, { externalId: at("/a") });
    // Put back while the sync that skips it runs: its pages are used at once, the sync does not remove them, and another one reads them.
    site.fetched = [];
    await putBack(id, { folder: "/n/" });
    expect(await open(id)).toEqual(["/b", "/n/1", "/n/2"]);
    await running;
    const kept = { "/a": "page", "/b": "used", "/n/1": "used", "/n/2": "used" };
    expect(await state(id)).toEqual(kept);
    expect(await open(id)).toEqual(["/b", "/n/1", "/n/2"]);
    expect(site.fetched).not.toContain("/n/1");
    expect(await admin("GET", `/sources/${id}`)).toMatchObject({ status: "queued" });
    await runJobs();
    expect(await state(id)).toEqual(kept);
    expect(await open(id)).toEqual(["/b", "/n/1", "/n/2"]);
    expect((await sql`SELECT 1 FROM chunks c JOIN documents d ON d.id = c.document_id WHERE d.source_id = ${id} AND c.content LIKE '%testo nuovo%'`).length).toBe(1);
    expect(site.fetched).toContain("/n/1");
    await drop(id);
  });

  it("goes with its source, also when it is deleted while pages are left out", async () => {
    site.pages = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`/p${i}`, page(`Pagina ${i}`, `Il testo della pagina ${i}.`)]));
    site.sitemap = Object.keys(site.pages);
    const id = await create("Sito", "sitemap", "/sm.xml");
    const answers = await Promise.all([
      ...site.sitemap.map(async (p) => (await app.request(`/v1/admin/sources/${id}/left-out`, { method: "POST", headers: { authorization: `Bearer ${adminKey}`, "content-type": "application/json" }, body: JSON.stringify({ externalId: at(p) }) })).status),
      app.request(`/v1/admin/sources/${id}`, { method: "DELETE", headers: { authorization: `Bearer ${adminKey}` } }).then((r) => r.status),
    ]);
    expect(answers.at(-1)).toBe(204);
    expect(answers.slice(0, -1).every((x) => x === 200 || x === 404)).toBe(true);
    for (const t of ["left_out_pages", "documents", "chunks"]) expect((await sql.unsafe(`SELECT 1 FROM ${t} WHERE source_id = '${id}'`)).length, t).toBe(0);
    await leaveOut(id, { externalId: at("/p0") }, 404);
    await putBack(id, { externalId: at("/p0") }, 404);
  });

  // ------------------------------------------------------------------ folders

  it("leaves a folder of a website out at once, stops reading it, removes it at the next sync, and reads it again when put back", async () => {
    site.pages = {
      "/": page("Home", "La pagina iniziale.", { links: ["/news/", "/newsletter", "/servizi/a", "/vai"] }),
      "/news/": page("Notizie", "Elenco delle notizie.", { links: ["/news/1", "/news/2"] }),
      "/news/1": page("Notizia 1", "La prima notizia."),
      "/news/2": page("Notizia 2", "La seconda notizia."),
      "/newsletter": page("Newsletter", "Iscriversi alla newsletter."),
      "/servizi/a": page("Servizio A", "Il servizio A."),
      "/vai": { ...page("Vai", ""), redirect: "/news/1" },
    };
    const id = await create("Sito", "website", "/");
    expect(Object.keys(await state(id))).toEqual(["/", "/news/", "/news/1", "/news/2", "/newsletter", "/servizi/a"]);
    await leaveOut(id, { externalId: at("/news/2") });
    expect((await admin("GET", `/sources/${id}/folders`)).sections).toEqual([{ folder: "/news/", pages: 3 }]);
    expect(await leaveOut(id, { folder: "news" })).toEqual({ kind: "folder", folder: "/news/", pages: 3, oneByOne: 1 });
    expect(await open(id)).toEqual(["/", "/newsletter", "/servizi/a"]);
    expect(await admin("GET", `/sources/${id}/folders`)).toEqual({ leftOut: [{ folder: "/news/", pages: 3, oneByOne: 1 }], sections: [] });
    // The page says which of the two leaves it out: its folder first, as that is what has to be put back.
    const doc = (await admin("GET", `/sources/${id}/pages?q=Notizia`)).items[1];
    expect(doc).toMatchObject({ title: "Notizia 2", leftOut: "folder", folder: "/news/" });
    expect(await admin("GET", `/sources/${id}/documents/${doc.id}`)).toMatchObject({ leftOut: "folder", folder: "/news/" });
    // Its own mark put back, the folder still holds.
    expect(await putBack(id, { externalId: at("/news/1") })).toMatchObject({ leftOut: "folder", folder: "/news/" });
    expect(await open(id)).toEqual(["/", "/newsletter", "/servizi/a"]);
    // A read in part removes nothing else, but the folder left out goes: it is no loss to protect from.
    const whole = site.pages;
    site.pages = { ...whole, "/newsletter": { ...whole["/newsletter"]!, status: 500 }, "/servizi/a": { ...whole["/servizi/a"]!, status: 500 } };
    expect(await sync(id)).toMatchObject({ status: "succeeded", leftOutPages: 0, documentCount: 3 });
    expect(await state(id)).toEqual({ "/": "used", "/newsletter": "used", "/servizi/a": "used" });
    site.pages = whole;
    site.fetched = [];
    const after = await sync(id);
    expect(after).toMatchObject({ status: "succeeded", syncNotes: [], leftOutFolders: ["/news/"], leftOutPages: 0, documentCount: 3 });
    expect(site.fetched.filter((p) => p.startsWith("/news/") && p !== "/news/1")).toEqual([]);
    expect(await state(id)).toEqual({ "/": "used", "/newsletter": "used", "/servizi/a": "used" });
    // Put back: the page left out by itself stays out, and the answer says how many are.
    expect(await putBack(id, { folder: "/news/" })).toEqual({ kind: "folder", folder: "/news/", pages: 0, oneByOne: 1 });
    expect((await admin("GET", `/sources/${id}`)).status).toBe("queued");
    await runJobs();
    expect(await state(id)).toEqual({ "/": "used", "/news/": "used", "/news/1": "used", "/news/2": "page", "/newsletter": "used", "/servizi/a": "used" });
    expect(await open(id)).toEqual(["/", "/news/", "/news/1", "/newsletter", "/servizi/a"]);
    // Sent again: nothing changes, and no other sync is queued.
    await putBack(id, { folder: "/news/" });
    expect((await admin("GET", `/sources/${id}`)).status).toBe("succeeded");
    await drop(id);
  });

  it("refuses a folder that holds everything, the start address, or is none", async () => {
    site.pages = { "/it/": page("Home", "La pagina iniziale.", { links: ["/it/a/1", "/it/a/2"] }), "/it/a/1": page("Uno", "La pagina uno."), "/it/a/2": page("Due", "La pagina due.") };
    site.sitemap = ["/it/a/1", "/it/a/2"];
    const web = await create("Sito", "website", "/it/");
    const map = await create("Mappa", "sitemap", "/sm.xml");
    const manual = await create("File", "manual", "");
    const why = async (id: string, folder: string) => (await leaveOut(id, { folder }, 400)).error.details.reason;
    expect(await why(web, "/it/")).toBe("holds_start");
    expect(await why(web, "/")).toBe("whole_site");
    expect(await why(web, "https://altro.example/a/")).toBe("other_site");
    expect(await why(web, "/it/a?id=1")).toBe("is_a_page");
    expect(await why(map, "/it/a/")).toBe("nothing_left");
    expect(await why(manual, "/a/")).toBe("no_folders");
    await leaveOut(web, { folder: "/it/a/", externalId: "x" }, 400);
    await leaveOut(web, {}, 400);
    expect(await open(map)).toEqual(["/it/a/1", "/it/a/2"]);
    expect((await admin("POST", "/sources", { name: "X", type: "website", url: at("/it/"), leftOutFolders: ["/it/"] }, 400)).error.details.reason).toBe("holds_start");
    expect((await admin("POST", "/sources", { name: "X", type: "manual", leftOutFolders: ["/it/"] }, 400)).error.details.reason).toBe("no_folders");
    for (const id of [web, map, manual]) await drop(id);
  });

  it("does not read folders left out from the start, nor count them against the page limit", async () => {
    site.pages = { "/n/1": page("Uno", "La notizia uno."), "/n/2": page("Due", "La notizia due."), "/s/1": page("Servizio", "Il servizio uno.") };
    site.sitemap = ["/n/1", "/n/2", "/s/1"];
    const id = await create("Mappa", "sitemap", "/sm.xml", { maxPages: 1, leftOutFolders: [at("/n/")] });
    expect(site.fetched).toEqual(["/s/1"]);
    expect(await state(id)).toEqual({ "/s/1": "used" });
    expect(await admin("GET", `/sources/${id}`)).toMatchObject({ status: "succeeded", syncNotes: [], leftOutFolders: ["/n/"] });
    // A sitemap that now lists only what is left out: an empty list protects the page the source holds.
    site.sitemap = ["/n/1", "/n/2"];
    expect(await sync(id)).toMatchObject({ status: "failed", syncError: { code: "list_empty" } });
    expect(await open(id)).toEqual(["/s/1"]);
    await drop(id);
    // One that never listed anything else is read without fault, with nothing in it.
    const none = await create("Mappa", "sitemap", "/sm.xml", { leftOutFolders: ["/n/"] });
    expect(await admin("GET", `/sources/${none}`)).toMatchObject({ status: "succeeded", documentCount: 0 });
    await drop(none);
  });

  it("never takes what was left out for a list that shrank", async () => {
    const names = Array.from({ length: 10 }, (_, i) => i);
    site.pages = { ...Object.fromEntries(names.map((i) => [`/n/${i}`, page(`Notizia ${i}`, `La notizia ${i}.`)])), ...Object.fromEntries([0, 1, 2].map((i) => [`/s/${i}`, page(`Servizio ${i}`, `Il servizio ${i}.`)])) };
    site.sitemap = Object.keys(site.pages);
    // A folder of ten of thirteen pages, left out, and gone from the site too.
    const one = await create("Cartella", "sitemap", "/sm.xml");
    // The same ten pages, one by one.
    const two = await create("Pagine", "sitemap", "/sm.xml");
    await leaveOut(one, { folder: "/n/" });
    for (const i of names) await leaveOut(two, { externalId: at(`/n/${i}`) });
    site.sitemap = ["/s/0", "/s/1", "/s/2"];
    for (const id of [one, two]) {
      expect(await sync(id)).toMatchObject({ status: "succeeded", shorterList: null, syncNotes: [] });
      expect(await state(id)).toEqual({ "/s/0": "used", "/s/1": "used", "/s/2": "used" });
    }
    // What is really lost is still protected, and only that is counted.
    site.sitemap = ["/s/0"];
    for (const id of [one, two]) expect((await sync(id)).shorterList).toMatchObject({ items: 1, lastComplete: 3, toRemove: 2 });
    await drop(one);
    await drop(two);
  });

  // ------------------------------------------------------------------ the same page elsewhere, and who may

  it("leaves the same page out in the organization's other sources too, only where the person may, and says nothing of the rest", async () => {
    site.pages = { "/a": page("Avvisi", "Avvisi vecchi."), "/b": page("Bandi", "Bandi aperti.") };
    site.sitemap = ["/a", "/b"];
    const ids = { one: await create("Uno", "sitemap", "/sm.xml"), two: await create("Due", "sitemap", "/sm.xml"), three: await create("Tre", "sitemap", "/sm.xml"), free: await create("Libera", "sitemap", "/sm.xml", { access: ["users"] }) };
    const mine = await widget("Museo", await assistant("Museo", [ids.one, ids.two]));
    const theirs = await widget("Portale", await assistant("Portale", [ids.two, ids.three]));
    const museum = await session("museo@comune.example", "editor", [mine]);
    const all = await session("tutti@comune.example", "editor", null);
    const viewer = await session("legge@comune.example", "viewer", null);
    const left = async () => Object.fromEntries(await Promise.all(Object.entries(ids).map(async ([k, id]) => [k, (await state(id))["/a"]] as const)));
    // Limited to the museum: its own source changes; the one it shares with the portal, the portal's and the restricted one nobody uses do not, and none is named.
    const r = await call(museum, "POST", `/sources/${ids.one}/left-out`, { externalId: at("/a") });
    expect(r.alsoIn).toEqual([]);
    expect(await left()).toEqual({ one: "page", two: "used", three: "used", free: "used" });
    for (const [id, status, canChange] of [[ids.one, 200, true], [ids.two, 200, false], [ids.three, 404, null], [ids.free, 404, null]] as const) {
      const list = await call(museum, "GET", `/sources/${id}/pages`, undefined, status);
      if (status === 200) expect(list.canChange).toBe(canChange);
      const [doc] = await admin("GET", `/sources/${id}/documents`);
      await call(museum, "GET", `/sources/${id}/documents/${doc.id}`, undefined, status);
      await call(museum, "GET", `/sources/${id}/folders`, undefined, status);
    }
    expect((await call(museum, "POST", `/sources/${ids.two}/left-out`, { externalId: at("/a") }, 403)).error.details.reason).toBe("site_scope");
    await call(museum, "DELETE", `/sources/${ids.two}/left-out?externalId=${encodeURIComponent(at("/a"))}`, undefined, 403);
    await call(museum, "POST", `/sources/${ids.two}/left-out`, { folder: "/b/" }, 403);
    await call(museum, "POST", `/sources/${ids.three}/left-out`, { externalId: at("/a") }, 404);
    // Who works on every site changes them all, and is told where.
    expect((await call(all, "POST", `/sources/${ids.one}/left-out`, { externalId: at("/a") })).alsoIn.map((x: { name: string }) => x.name)).toEqual(["Due", "Libera", "Tre"]);
    expect(await left()).toEqual({ one: "page", two: "page", three: "page", free: "page" });
    // Put back by the museum: only its own again.
    expect((await call(museum, "DELETE", `/sources/${ids.one}/left-out?externalId=${encodeURIComponent(at("/a"))}`)).alsoIn).toEqual([]);
    expect(await left()).toEqual({ one: "used", two: "page", three: "page", free: "page" });
    // Reading is for every role; leaving out is for who edits the knowledge.
    expect((await call(viewer, "GET", `/sources/${ids.one}/pages`)).canChange).toBe(false);
    await call(viewer, "POST", `/sources/${ids.one}/left-out`, { externalId: at("/b") }, 403);
    // Who and which, in the log.
    const log = await sql<{ actor_name: string; action: string; changes: Record<string, unknown> }[]>`SELECT actor_name, action, changes FROM audit_log WHERE target_id = ${ids.one} AND action IN ('sources.leave-out', 'sources.put-back') ORDER BY id`;
    expect(log.map((l) => [l.actor_name, l.action, l.changes.page, l.changes.title])).toEqual([
      ["museo@comune.example", "sources.leave-out", at("/a"), "Avvisi"],
      ["tutti@comune.example", "sources.leave-out", at("/a"), "Avvisi"],
      ["museo@comune.example", "sources.put-back", at("/a"), "Avvisi"],
    ]);
    expect(log[1]!.changes.alsoIn).toHaveLength(3);
    void theirs;
    for (const id of Object.values(ids)) await drop(id);
  });

  it("leaves other items alone when an API gives them all the address of one page", async () => {
    site.pages = { "/eventi": page("Eventi", "Tutti gli eventi del comune.") };
    const web = await create("Pagina", "url", "/eventi");
    const list = await create("Lista", "manual", "");
    for (const n of [1, 2]) await admin("PUT", `/sources/${list}/documents`, { externalId: `e${n}`, title: `Evento ${n}`, content: `L'evento numero ${n}.`, url: at("/eventi") });
    expect((await leaveOut(web, { externalId: at("/eventi") })).alsoIn).toEqual([]);
    expect(await open(list)).toEqual(["e1", "e2"]);
    await drop(web);
    await drop(list);
  });

  it("leaves a page out also in a source that reads it for the first time later, says so without naming the other source, and puts all back together", async () => {
    site.pages = { "/": page("Home", "La pagina iniziale.", { links: ["/a", "/b"] }), "/a": page("Avvisi", "Avvisi vecchi."), "/b": page("Bandi", "Bandi aperti.") };
    site.sitemap = ["/a", "/b"];
    const first = await create("Prima fonte", "sitemap", "/sm.xml");
    await leaveOut(first, { externalId: at("/a") });
    const map = await create("Mappa", "sitemap", "/sm.xml");
    const web = await create("Sito", "website", "/");
    const one = await create("Pagina", "url", "/a");
    const sent = await create("Mandati", "manual", "");
    expect(await push(sent, "d1", "Avvisi", at("/a"))).toMatchObject({ changed: true, leftOut: "page" });
    // Without an address there is nothing to compare; at another one it is another page.
    expect(await push(sent, "d2", "Avvisi")).toMatchObject({ leftOut: null });
    expect(await push(sent, "d3", "Avvisi", at("/avvisi"))).toMatchObject({ leftOut: null });
    const out = async () => Promise.all([map, web, one, sent].map(async (id) => (await state(id))[id === sent ? "d1" : "/a"]));
    expect(await out()).toEqual(["page", "page", "page", "page"]);
    expect(await Promise.all([map, web, one, sent].map(open))).toEqual([["/b"], ["/", "/b"], [], ["d2", "d3"]]);
    // Through the next syncs too.
    for (const id of [map, web, one]) await sync(id);
    expect(await out()).toEqual(["page", "page", "page", "page"]);
    // The list, the page and the log say why, not where: not everybody may see the other source.
    const listed = await admin("GET", `/sources/${web}/pages?show=left_out`);
    expect(listed.items).toMatchObject([{ externalId: at("/a"), leftOut: "page", byAddress: true, movedFrom: null }]);
    const text = await admin("GET", `/sources/${web}/documents/${listed.items[0].id}`);
    expect(text).toMatchObject({ leftOut: "page", byAddress: true, movedFrom: null });
    const log = await sql<{ target_id: string; actor_type: string; changes: Record<string, unknown> }[]>`SELECT target_id, actor_type, changes FROM audit_log WHERE action = 'sources.leave-out-by-address' AND target_id = ANY(${[map, web, one, sent]})`;
    expect(log.map((l) => l.target_id).sort()).toEqual([map, web, one, sent].sort());
    for (const l of log) expect(l).toMatchObject({ actor_type: "system", changes: { title: "Avvisi" } });
    for (const said of [listed, text, log]) expect(JSON.stringify(said)).not.toMatch(new RegExp(`Prima fonte|${first}`));
    expect((await admin("GET", `/sources/${first}/pages?show=left_out`)).items).toMatchObject([{ byAddress: false }]);
    // Used again from one of them: in all, and no sync takes it out again.
    expect((await putBack(web, { externalId: at("/a") })).alsoIn.map((x: { name: string }) => x.name)).toEqual(["Mandati", "Mappa", "Pagina", "Prima fonte"]);
    for (const id of [first, map, web, one]) await sync(id);
    expect(await out()).toEqual(["used", "used", "used", "used"]);
    for (const id of [first, map, web, one, sent]) await drop(id);
  });

  it("goes by the title too where an API or a person gives many documents the address of one page", async () => {
    site.pages = { "/eventi": page("Eventi", "Tutti gli eventi del comune.") };
    const web = await create("Pagina", "url", "/eventi");
    const before = await create("Inviati prima", "manual", "");
    await push(before, "1", "Evento 1", at("/eventi"));
    await push(before, "2", "Evento 2", at("/eventi"));
    await leaveOut(web, { externalId: at("/eventi") });
    site.json = { "/api/tutti": { items: [item("1", "Evento 1", "/eventi"), item("2", "Evento 2", "/eventi/"), item("3", "Eventi", "/eventi#tutti")] }, "/api/uno": { items: [item("1", "Evento 1", "/eventi")] } };
    const [all, one, sent] = [await create("Tutti", "api", "/api/tutti", { config: API }), await create("Uno", "api", "/api/uno", { config: API }), await create("Inviati", "manual", "")];
    expect(await state(all)).toEqual({ 1: "used", 2: "used", 3: "page" });
    expect(await state(one), "alone at that address").toEqual({ 1: "used" });
    // Sent one at a time, also to a source that had some.
    for (const [id, title] of [["1", "Evento 1"], ["2", "Eventi"], ["3", "Evento 3"]] as const) await push(sent, id, title, at("/eventi"));
    expect(await state(sent)).toEqual({ 1: "used", 2: "page", 3: "used" });
    await push(before, "3", "Evento 3", at("/eventi"));
    expect(await state(before)).toEqual({ 1: "used", 2: "used", 3: "used" });
    // One of those sent is left out: only that one, wherever it is, now and later.
    expect((await leaveOut(before, { externalId: "1" })).alsoIn.map((x: { name: string }) => x.name)).toEqual(["Inviati", "Tutti", "Uno"]);
    expect([await state(before), await state(all)]).toEqual([{ 1: "page", 2: "used", 3: "used" }, { 1: "page", 2: "used", 3: "page" }]);
    const after = await create("Inviati dopo", "manual", "");
    for (const n of ["1", "2", "3"]) await push(after, n, `Evento ${n}`, at("/eventi"));
    expect(await state(after)).toEqual({ 1: "page", 2: "used", 3: "used" });
    // Used again there: that one only, another one left out at the same address is still left out.
    await leaveOut(before, { externalId: "2" });
    await putBack(after, { externalId: "1" });
    await push(after, "2b", "Evento 2", at("/eventi"));
    await admin("DELETE", `/sources/${after}/documents?externalId=1`, undefined, 204);
    await push(after, "1", "Evento 1", at("/eventi"));
    expect(await state(after)).toEqual({ 1: "used", 2: "page", "2b": "page", 3: "used" });
    // The page itself, used again and left out again, takes along the item that is it.
    for (const [change, is] of [[putBack, "used"], [leaveOut, "page"]] as const) {
      await change(web, { externalId: at("/eventi") });
      expect((await state(all))[3]).toBe(is);
    }
    // Between pages of sites the address says enough where it is written alike, whatever the title is now.
    site.pages["/eventi"] = page("Eventi del 2025", "Tutti gli eventi del comune.");
    const again = await create("Pagina di nuovo", "url", "/eventi");
    expect(await state(again)).toEqual({ "/eventi": "page" });
    for (const id of [web, before, all, one, sent, after, again]) await drop(id);
  });

  it("takes the questions an API gives the parts of one page for documents of their own", async () => {
    site.pages = { "/faq": page("Domande frequenti", "Tutte le domande e le risposte.") };
    const question = (n: number) => item(String(n), `Domanda ${n}`, `/faq#q${n}`);
    site.json = { "/api/faq": { items: [1, 2, 3].map(question) }, "/api/altre": { items: [2, 3].map(question) } };
    const [first, other] = [await create("Prima", "api", "/api/faq", { config: API }), await create("Altre", "api", "/api/altre", { config: API })];
    const web = await create("Pagina", "url", "/faq");
    expect((await leaveOut(first, { externalId: "1" })).alsoIn).toEqual([]);
    expect([await state(first), await state(web)]).toEqual([{ 1: "page", 2: "used", 3: "used" }, { "/faq": "used" }]);
    const [second, later] = [await create("Seconda", "api", "/api/faq", { config: API }), await create("Pagina dopo", "url", "/faq")];
    expect([await state(second), await state(later)], "read later").toEqual([{ 1: "page", 2: "used", 3: "used" }, { "/faq": "used" }]);
    // New questions of a source read before.
    site.json["/api/altre"] = { items: [1, 2, 3, 4, 5].map(question) };
    await sync(other);
    expect(await state(other), "new questions").toEqual({ 1: "page", 2: "used", 3: "used", 4: "used", 5: "used" });
    for (const id of [first, second, web]) await sync(id);
    expect([await open(first), await open(second), await open(web)]).toEqual([["2", "3"], ["2", "3"], ["/faq"]]);
    // The whole page does not take its questions with it, now or later.
    const names = (r: { alsoIn: { name: string }[] }) => r.alsoIn.map((x) => x.name);
    expect(names(await leaveOut(web, { externalId: at("/faq") }))).toEqual(["Pagina dopo"]);
    const third = await create("Terza", "api", "/api/altre", { config: API });
    expect(await state(third), "the whole page").toEqual({ 1: "page", 2: "used", 3: "used", 4: "used", 5: "used" });
    // Used again, it does not bring the question back, nor the question the page.
    expect(names(await putBack(web, { externalId: at("/faq") }))).toEqual(["Pagina dopo"]);
    expect(await state(first)).toEqual({ 1: "page", 2: "used", 3: "used" });
    await leaveOut(web, { externalId: at("/faq") });
    expect(names(await putBack(first, { externalId: "1" }))).toEqual(["Altre", "Seconda", "Terza"]);
    expect([await state(web), await open(second)]).toEqual([{ "/faq": "page" }, ["1", "2", "3"]]);
    for (const id of [first, other, second, third, web, later]) await drop(id);
  });

  it("tells documents of one title at one address by the part of the page they name, or by their text", async () => {
    site.json = {
      "/api/parti": { items: [item("1", "Costi", "/sale#mattina"), item("2", "Costi", "/sale#sera"), item("3", "Costi", "/mostre", "I costi della mostra, con un testo sufficiente."), item("4", "Costi", "/mostre", "I costi del catalogo, con un testo sufficiente."), item("5", "Orari", "/orari", "Gli orari del 2023, con un testo sufficiente.")] },
    };
    const first = await create("Prima", "api", "/api/parti", { config: API });
    for (const id of ["1", "3", "5"]) await leaveOut(first, { externalId: id });
    const later = await create("Seconda", "api", "/api/parti", { config: API });
    expect(await state(later)).toEqual({ 1: "page", 2: "used", 3: "page", 4: "used", 5: "page" });
    // Alone with its title at its address, it is known also with another text.
    site.json["/api/nuovi"] = { items: [item("1", "Orari", "/orari", "Gli orari del 2024, con un testo sufficiente.")] };
    const changed = await create("Terza", "api", "/api/nuovi", { config: API });
    expect(await state(changed)).toEqual({ 1: "page" });
    for (const id of [first, later, changed]) await drop(id);
  });

  it("leaves a page out of later sources only when whoever left it out may change every source", async () => {
    site.pages = { "/a": page("Avvisi", "Avvisi vecchi.") };
    const give = (assistantId: string, sourceId: string) => admin("POST", `/assistants/${assistantId}/sources`, { sourceId });
    const one = await create("Uno", "url", "/a");
    const [museo, portale] = [await assistant("Museo", [one]), await assistant("Portale")];
    const museum = await session("museo2@comune.example", "editor", [await widget("Museo", museo)]);
    await widget("Portale", portale);
    const every = await session("tutti2@comune.example", "editor", null);
    /** Sources that get the page now: read from the site, and sent by hand; for the same site, another one, the staff and nobody. */
    const later = async () => {
      const ids: Record<string, string> = {};
      for (const [who, users, access] of [["mine", [museo], ["public"]], ["theirs", [portale], ["public"]], ["staff", [], ["users"]], ["nobodys", [], ["public"]]] as const) {
        ids[`${who}, read`] = await create("Dopo", "url", "", { url: at("/a"), access });
        ids[`${who}, sent`] = await create("Dopo", "manual", "", { access });
        for (const a of users) for (const kind of ["read", "sent"]) await give(a, ids[`${who}, ${kind}`]!);
        await push(ids[`${who}, sent`]!, "d1", "Avvisi", at("/a"));
      }
      return ids;
    };
    const states = async (ids: Record<string, string>) => [...new Set(await Promise.all(Object.entries(ids).map(async ([k, id]) => Object.values(await state(id)).map((v) => `${v}${v === "page" ? `: ${k}` : ""}`).join())))];
    const drops = async (ids: Record<string, string>) => {
      for (const id of Object.values(ids)) await drop(id);
    };
    const all = (ids: Record<string, string>) => Object.keys(ids).map((k) => `page: ${k}`);
    await call(museum, "POST", `/sources/${one}/left-out`, { externalId: at("/a") });
    expect(await state(one), "limited to one site").toEqual({ "/a": "page" });
    const now = await later();
    expect(await states(now), "limited to one site").toEqual(["used"]);
    await sync(one);
    expect(await state(one), "it holds where it was set").toEqual({ "/a": "page" });
    // Left out there again by who works on every site: everywhere, now and later.
    await call(every, "POST", `/sources/${one}/left-out`, { externalId: at("/a") });
    const after = await later();
    for (const ids of [now, after]) expect(await states(ids), "by who works everywhere").toEqual(all(ids));
    // A mark taken over is handed on like the first one.
    for (const id of [one, ...Object.values(now)]) await drop(id);
    const then = await later();
    expect(await states(then), "after marks taken over").toEqual(all(then));
    await drops(after);
    await drops(then);
    // Support works on what every visitor may read, not on every source.
    const seen = await create("Vista", "url", "/a");
    const support = { type: "support" as const, permissions: new Set(["knowledge:write"] as const), widgetScope: null };
    expect(await leaveOutPage(sql, { tenantId, sourceId: seen, page: { externalId: at("/a") }, who: support, by: null })).toMatchObject({ changed: true });
    const visible = await later();
    expect(await states(visible), "by support").toEqual(["used"]);
    await drops({ seen, ...visible });
    // While no other source has the page, leaving it out again makes the mark itself reach further.
    const only = await create("Sola", "url", "/a");
    await give(museo, only);
    await call(museum, "POST", `/sources/${only}/left-out`, { externalId: at("/a") });
    await call(every, "POST", `/sources/${only}/left-out`, { externalId: at("/a") });
    const next = await later();
    expect(await states(next), "left out again by who works everywhere").toEqual(all(next));
    await drops({ only, ...next });
  });

  it("keeps a page used again in use, whatever other sources leave out, until somebody leaves it out anew", async () => {
    const old = page("Avvisi", "Avvisi vecchi.");
    site.pages = { "/a": old, "/b": page("Bandi", "Bandi aperti.") };
    site.sitemap = ["/a", "/b"];
    const [one, two] = [await create("Uno", "sitemap", "/sm.xml"), await create("Due", "sitemap", "/sm.xml")];
    await assistant("Museo", [one]);
    const portal = await session("portale@comune.example", "editor", [await widget("Portale", await assistant("Portale", [two]))]);
    const both = async () => [(await state(one))["/a"] ?? "gone", (await state(two))["/a"] ?? "gone"];
    const list = async (paths: string[], ...ids: string[]) => {
      site.sitemap = paths;
      for (const id of ids) await sync(id);
    };
    await leaveOut(one, { externalId: at("/a") });
    expect(await both()).toEqual(["page", "page"]);
    // Used again in one of the two only, by somebody who works on that one.
    await call(portal, "DELETE", `/sources/${two}/left-out?externalId=${encodeURIComponent(at("/a"))}`);
    expect(await both()).toEqual(["page", "used"]);
    await sync(two);
    // A source added after that takes over the decision of before.
    const three = await create("Tre", "sitemap", "/sm.xml");
    expect(await state(three)).toEqual({ "/a": "page", "/b": "used" });
    await list(["/b"], two);
    expect(await both(), "missing for a day").toEqual(["page", "gone"]);
    await list(["/a", "/b"], two);
    expect(await both(), "and back").toEqual(["page", "used"]);
    // With another text, and then at another address, where the other source keeps it out.
    site.pages["/a"] = page("Avvisi", "Avvisi vecchi, corretti.");
    await list(["/a", "/b"], one, two);
    delete site.pages["/a"];
    site.pages["/avvisi"] = page("Avvisi", "Avvisi vecchi, corretti.");
    await list(["/avvisi", "/b"], one, two);
    expect([await state(one), await state(two)], "moved").toEqual([{ "/avvisi": "page", "/b": "used" }, { "/avvisi": "used", "/b": "used" }]);
    // Its address written in another way, with another text.
    site.pages["/avvisi/"] = page("Avvisi", "Avvisi riscritti da capo.");
    await list(["/avvisi/", "/b"], two);
    expect(await state(two), "written in another way").toEqual({ "/avvisi/": "used", "/b": "used" });
    // Left out anew while it is missing: that is the last word.
    await list(["/b"], two);
    await leaveOut(one, { externalId: at("/avvisi") });
    await list(["/avvisi/", "/b"], two);
    expect(await state(two), "left out anew").toEqual({ "/avvisi/": "page", "/b": "used" });
    for (const id of [one, two, three]) await drop(id);
  });

  it("keeps a page used again in use when its address leads to a new one with another text, not the other page an address may lead to", async () => {
    for (const way of ["a redirect", "another canonical address"]) {
      site.pages = { "/a": page("Avvisi", "Avvisi vecchi."), "/b": page("Bandi", "Bandi aperti."), "/archivio": page("Archivio", "Le pagine di una volta.") };
      site.sitemap = ["/a", "/b"];
      const [one, two] = [await create("Uno", "sitemap", "/sm.xml"), await create("Due", "sitemap", "/sm.xml")];
      const all = await create("Tutte", "url", "/archivio");
      await assistant("Museo", [one]);
      const portal = await session(`sposta-${way.length}@comune.example`, "editor", [await widget("Portale", await assistant("Portale", [two]))]);
      await leaveOut(one, { externalId: at("/a") });
      await leaveOut(all, { externalId: at("/archivio") });
      await call(portal, "DELETE", `/sources/${two}/left-out?externalId=${encodeURIComponent(at("/a"))}`);
      expect([(await state(one))["/a"], (await state(two))["/a"]], way).toEqual(["page", "used"]);
      const leadsTo = (path: string) => {
        site.pages["/a"] = way === "a redirect" ? { ...page("Avvisi", ""), redirect: path } : { ...site.pages[path]!, canonical: path };
      };
      // The other source reads the new address first, and its mark goes along.
      site.pages["/servizi/avvisi"] = page("Avvisi", "Avvisi riscritti da capo.");
      leadsTo("/servizi/avvisi");
      await sync(one);
      await sync(two);
      expect(await state(one), way).toEqual({ "/servizi/avvisi": "page", "/b": "used" });
      expect(await state(two), way).toEqual({ "/servizi/avvisi": "used", "/b": "used" });
      // Once more, from the address it has now: still the page somebody used again.
      site.pages["/avvisi-2025"] = page("Avvisi", "Avvisi di un altro anno.");
      leadsTo("/avvisi-2025");
      await sync(one);
      await sync(two);
      expect([await state(one), await state(two)], `${way}, twice`).toEqual([{ "/avvisi-2025": "page", "/b": "used" }, { "/avvisi-2025": "used", "/b": "used" }]);
      // Sent to a page of another title, which somebody left out: that is another page.
      leadsTo("/archivio");
      await sync(two);
      expect(await state(two), `${way}, another page`).toEqual({ "/archivio": "page", "/b": "used" });
      for (const id of [one, two, all]) await drop(id);
    }
  });

  it("keeps a page used again in use when it was missing or renamed before it moved, and when it is read at an address that names another", async () => {
    site.pages = {
      "/a": page("Avvisi", "Avvisi vecchi."),
      "/c": page("Carta dei servizi", "La carta di una volta.", { canonical: "/carta" }),
      "/d": page("Delibere", "Delibere vecchie."),
    };
    site.sitemap = ["/a", "/c", "/d"];
    const [one, two] = [await create("Uno", "sitemap", "/sm.xml"), await create("Due", "sitemap", "/sm.xml")];
    await assistant("Museo", [one]);
    const portal = await session("ritrova@comune.example", "editor", [await widget("Portale", await assistant("Portale", [two]))]);
    for (const path of ["/a", "/carta", "/d"]) {
      await leaveOut(one, { externalId: at(path) });
      await call(portal, "DELETE", `/sources/${two}/left-out?externalId=${encodeURIComponent(at(path))}`);
    }
    expect([await state(one), await state(two)]).toEqual([{ "/a": "page", "/carta": "page", "/d": "page" }, { "/a": "used", "/carta": "used", "/d": "used" }]);
    // One is missing for a day, one gets another title.
    site.pages["/d"] = page("Delibere e determine", "Delibere vecchie.");
    site.sitemap = ["/c", "/d"];
    await sync(two);
    expect(await state(two)).toEqual({ "/carta": "used", "/d": "used" });
    site.sitemap = ["/a", "/c", "/d"];
    await sync(one);
    // Then each has a new address and another text, which the other source reads first.
    site.pages["/servizi/avvisi"] = page("Avvisi", "Avvisi riscritti da capo.");
    site.pages["/a"] = page("Avvisi", "", { redirect: "/servizi/avvisi" });
    site.pages["/c"] = page("Carta dei servizi", "La carta di oggi, riscritta.", { canonical: "/carta-nuova" });
    site.pages["/atti"] = page("Delibere e determine", "Gli atti di oggi, riscritti.");
    site.pages["/d"] = page("Delibere e determine", "", { redirect: "/atti" });
    await sync(one);
    await sync(two);
    const moved = (is: string) => ({ "/servizi/avvisi": is, "/carta-nuova": is, "/atti": is });
    expect([await state(one), await state(two)]).toEqual([moved("page"), moved("used")]);
    for (const id of [one, two]) await drop(id);
  });

  it("keeps a page used again in use also when its source leaves out the same text at another address", async () => {
    site.pages = { "/a": page("Avvisi", "Avvisi vecchi.") };
    site.sitemap = ["/a"];
    const id = await create("Sito", "sitemap", "/sm.xml");
    await leaveOut(id, { externalId: at("/a") });
    site.pages["/avvisi"] = site.pages["/a"]!;
    site.sitemap = ["/a", "/avvisi"];
    await sync(id);
    expect(await state(id)).toEqual({ "/a": "page", "/avvisi": "page" });
    await putBack(id, { externalId: at("/avvisi") });
    expect(await state(id)).toEqual({ "/a": "page", "/avvisi": "used" });
    site.sitemap = ["/a"];
    await sync(id);
    expect(await state(id)).toEqual({ "/a": "page" });
    site.sitemap = ["/a", "/avvisi"];
    await sync(id);
    expect(await state(id)).toEqual({ "/a": "page", "/avvisi": "used" });
    await drop(id);
  });

  it("does not miss a page stored for the first time while it is left out elsewhere, whichever comes first", async () => {
    site.pages = { "/a": page("Avvisi", "Avvisi vecchi.") };
    const one = await create("Uno", "url", "/a");
    for (const order of ["stored first", "left out first"]) {
      const two = await create("Due", "manual", "");
      const store = () => push(two, "d1", "Avvisi", at("/a"));
      const out = () => leaveOut(one, { externalId: at("/a") });
      const [before, after] = order === "stored first" ? [store, out] : [out, store];
      // Holds the first one at its last write, after it looked: what it wrote is not to be seen yet.
      const both: Promise<unknown>[] = [];
      await sql.begin(async (tx) => {
        await tx`LOCK TABLE chunks IN SHARE MODE`;
        both.push(before());
        await waitingForLocks(1);
        both.push(after());
        await waitingForLocks(2);
      });
      await Promise.all(both);
      expect(await state(two), order).toEqual({ d1: "page" });
      expect(await open(two), order).toEqual([]);
      await putBack(one, { externalId: at("/a") });
      expect(await open(two), order).toEqual(["d1"]);
      await drop(two);
    }
    await drop(one);
  });

  it("says so when a file or a document left out is sent again, and uses it again when asked", async () => {
    const id = await create("File", "manual", "");
    const upload = async (text: string) => {
      const form = new FormData();
      form.append("file", new File([text], "orari.txt", { type: "text/plain" }));
      form.append("file", new File(["Il regolamento della biblioteca comunale."], "biblioteca.txt", { type: "text/plain" }));
      const r = await app.request(`/v1/admin/sources/${id}/files`, { method: "POST", headers: { authorization: `Bearer ${adminKey}` }, body: form });
      expect(r.status).toBe(200);
      return ((await r.json()) as { results: { name: string; documentId: string; changed: boolean; leftOut: string | null }[] }).results;
    };
    const hours = "Gli uffici sono aperti il lunedì mattina.";
    const [first] = await upload(hours);
    expect(first).toMatchObject({ name: "orari.txt", changed: true, leftOut: null });
    await leaveOut(id, { documentId: first!.documentId });
    // The same file, one with a new text, and one sent after it was deleted.
    expect(await upload(hours)).toMatchObject([{ changed: false, leftOut: "page" }, { changed: false, leftOut: null }]);
    expect(await upload(`${hours} E il martedì.`)).toMatchObject([{ changed: true, leftOut: "page" }, { leftOut: null }]);
    await admin("DELETE", `/sources/${id}/documents?externalId=${encodeURIComponent("file:orari.txt")}`, undefined, 204);
    const [again] = await upload(hours);
    expect(again).toMatchObject({ changed: true, leftOut: "page" });
    expect(await open(id)).toEqual(["file:biblioteca.txt"]);
    // The way back: by the document the answer names.
    await putBack(id, { documentId: again!.documentId });
    expect(await open(id)).toEqual(["file:biblioteca.txt", "file:orari.txt"]);
    expect((await upload(hours))[0]).toMatchObject({ leftOut: null });
    // The same for a program that sends documents.
    expect(await push(id, "d1", "Orari")).toMatchObject({ changed: true, leftOut: null });
    await leaveOut(id, { externalId: "d1" });
    expect(await push(id, "d1", "Orari")).toMatchObject({ changed: false, leftOut: "page" });
    await drop(id);
  });

  it("shows the pages of a source kept for some only to who may change sources", async () => {
    site.pages = { "/a": page("Avvisi", "Avvisi del personale."), "/b": page("Bandi", "Bandi aperti.") };
    site.sitemap = ["/a", "/b"];
    const open_ = await create("Aperta", "sitemap", "/sm.xml");
    const staff = await create("Personale", "sitemap", "/sm.xml", { access: ["users"] });
    // Verified answers kept for some that send people to a page of the open source.
    const answers = await create("Risposte", "answers", "", { access: ["users"] });
    await admin("PUT", `/sources/${answers}/answers`, { question: "Dove sono gli avvisi?", answer: `Qui: ${at("/a")}` });
    const doc = async (id: string) => (await admin("GET", `/sources/${id}/documents`))[0].id as string;
    let viewer = "";
    for (const [role, kept] of [["editor", 200], ["analyst", 404], ["agent", 404], ["viewer", 404]] as const) {
      const user = await createUser(sql, tenantId, { email: `ruolo-${role}@comune.example`, name: role, role, widgetScope: null });
      const who = (await redeemLoginCode(sql, await createLoginCode(sql, user.id), 1, { ip: null, userAgent: "test" }))!.token;
      viewer = who;
      for (const [id, status] of [[open_, 200], [staff, kept]] as const)
        for (const what of ["pages", "folders", `documents/${await doc(id)}`]) await call(who, "GET", `/sources/${id}/${what}`, undefined, status);
      expect((await call(who, "GET", `/sources/${open_}/documents/${await doc(open_)}`)).verifiedAnswers, role).toBe(role === "editor" ? 1 : 0);
      if (role !== "editor") for (const id of [open_, staff]) await call(who, "POST", `/sources/${id}/left-out`, { externalId: at("/b") }, 403);
    }
    // Once every visitor may read it, so may they.
    await admin("PATCH", `/sources/${staff}`, { access: ["public"] });
    expect((await call(viewer, "GET", `/sources/${staff}/pages`)).total).toBe(2);
    for (const id of [open_, staff, answers]) await drop(id);
  });

  // ------------------------------------------------------------------ the ways without an access list

  it("does not give an earlier answer back to the model once a page it cites is left out; the visitor's chat keeps it", async () => {
    site.pages = {
      "/tari": page("Tari", "La tassa comunale sui rifiuti per una famiglia di quattro persone costa 120 euro all'anno."),
      "/orari": page("Orari", "Gli uffici comunali aprono al pubblico ogni mattina feriale alle 9 precise."),
      "/v/imu": page("Imu", "La vecchia imposta municipale sugli immobili del centro storico ammonta a 77 euro."),
    };
    site.sitemap = Object.keys(site.pages);
    const src = await create("Sito", "sitemap", "/sm.xml");
    const a = await admin("POST", "/assistants", { name: "Comune", modelAlias: "standard", sourceIds: [src], followUps: false, queryRewrite: false }, 201);
    const w = (await admin("POST", "/widgets", { assistantId: a.id, name: "Portale", allowedOrigins: [ORIGIN] }, 201)).widget;
    const visitor = ((await (await app.request("/v1/sessions", { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ widgetId: w.id, anonymousId: "history-abcdefghijklmnop" }) })).json()) as { token: string }).token;
    const conv = (await call(visitor, "POST", "/v1/conversations", {}, 201)).id as string;
    /** One question; the texts of the conversation the model was given with it. */
    const ask = async (content: string) => {
      model.requests = [];
      const r = await call(visitor, "POST", `/v1/conversations/${conv}/runs`, { content }, 202);
      for (let i = 0; i < 300; i++) {
        const run = await call(visitor, "GET", `/v1/runs/${r.run.id}`);
        if (run.status !== "queued" && run.status !== "running") break;
        await sleep(20);
      }
      return model.requests.at(-1)!.messages.slice(0, -1).map((m) => ("content" in m ? String(m.content) : ""));
    };
    await ask("Quanto costa la tassa comunale sui rifiuti per una famiglia di quattro persone?");
    await ask("A quanto ammonta la vecchia imposta municipale sugli immobili del centro storico?");
    expect((await ask("Quando aprono al pubblico ogni mattina feriale gli uffici comunali?")).join("\n")).toMatch(/120 euro[\s\S]*77 euro/);
    await leaveOut(src, { externalId: at("/tari") });
    await leaveOut(src, { folder: "/v/" });
    let given = await ask("Quando aprono al pubblico gli uffici comunali ogni mattina feriale di agosto?");
    expect(given.join("\n")).not.toMatch(/120 euro|77 euro/);
    // The turn stays: a question without an answer would be answered again.
    expect(given.filter((t) => t === LEFT_OUT_ANSWER)).toHaveLength(2);
    expect(given.join("\n")).toContain("alle 9 precise");
    // Also once the pages are gone from the source: by their address.
    site.sitemap = ["/orari"];
    await sync(src);
    expect(await state(src)).toEqual({ "/orari": "used" });
    given = await ask("Quando aprono al pubblico gli uffici comunali ogni mattina feriale di luglio?");
    expect(given.join("\n")).not.toMatch(/120 euro|77 euro/);
    // The visitor's own chat is as it was.
    const seen = (await call(visitor, "GET", `/v1/conversations/${conv}/messages`)).items.map((m: { content: string }) => m.content).join("\n");
    expect(seen).toMatch(/120 euro[\s\S]*77 euro/);
    // Nor does a reply drafted for the team.
    await admin("POST", `/conversations/${conv}/draft`, {}, 200);
    expect(JSON.stringify(model.requests.at(-1))).not.toMatch(/120 euro|77 euro/);
    await admin("DELETE", `/assistants/${a.id}`, undefined, 204);
    await drop(src);
  });

  it("says in an answer's details where the text of each document is, to who may read it there", async () => {
    site.pages = { "/tari": page("Tari", "La tassa comunale sui rifiuti per una famiglia di quattro persone costa 120 euro all'anno."), "/turni": page("Turni", "I turni del personale.") };
    const [src, staff, answers] = [await create("Sito", "url", "/tari"), await create("Personale", "url", "/turni", { access: ["users"] }), await create("Risposte", "answers", "")];
    await admin("PUT", `/sources/${answers}/answers`, { question: "Dove si paga?", answer: "In banca." });
    const a = await admin("POST", "/assistants", { name: "Comune", modelAlias: "standard", sourceIds: [src], followUps: false, queryRewrite: false }, 201);
    const w = await widget("Portale", a.id);
    const visitor = ((await (await app.request("/v1/sessions", { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ widgetId: w, anonymousId: "details-abcdefghijklmnop" }) })).json()) as { token: string }).token;
    const conv = (await call(visitor, "POST", "/v1/conversations", {}, 201)).id as string;
    const { run } = await call(visitor, "POST", `/v1/conversations/${conv}/runs`, { content: "Quanto costa la tassa comunale sui rifiuti per una famiglia di quattro persone?" }, 202);
    for (let i = 0; i < 300 && ["queued", "running"].includes((await call(visitor, "GET", `/v1/runs/${run.id}`)).status); i++) await sleep(20);
    const used = async (who: string) => ((await call(who, "GET", `/conversations/${conv}/runs`)).items[0].sources as { documentId: string; sourceId?: string | null }[]).map((x) => ("sourceId" in x ? x.sourceId : "none"));
    expect(await used(adminKey)).toEqual([src]);
    // With a document of the staff's source, an answer of the team, an article of law, a document gone since and one that is not of this organization.
    const elsewhere = (await call(otherKey, "POST", "/sources", { name: "Loro", type: "url", url: at("/tari") }, 201)).id as string;
    await runJobs();
    const [other] = await call(otherKey, "GET", `/sources/${elsewhere}/documents`);
    const doc = async (id: string) => (await admin("GET", `/sources/${id}/documents`))[0].id as string;
    const ids = [await doc(src), await doc(staff), await doc(answers), "law:https://leggi.example/art-1", "doc_goneSinceThen", other.id as string];
    await sql`UPDATE run_events SET data = ${sql.json({ sources: ids.map((documentId, i) => ({ index: i + 1, documentId, title: `Documento ${i}`, url: null, snippet: "…" })) } as never)} WHERE run_id = ${run.id} AND type = 'retrieval.completed'`;
    expect(await used(adminKey)).toEqual([src, staff, "none", "none", null, null]);
    const editor = await session("dettagli@comune.example", "editor", [w]);
    expect(await used(editor), "limited to a site whose assistant does not use the staff's source").toEqual([src, "none", "none", "none", null, null]);
    // What it says is what the text's own route gives.
    await call(editor, "GET", `/sources/${src}/documents/${ids[0]}`);
    await call(editor, "GET", `/sources/${staff}/documents/${ids[1]}`, undefined, 404);
    await admin("DELETE", `/assistants/${a.id}`, undefined, 204);
    await call(otherKey, "DELETE", `/sources/${elsewhere}`, undefined, 204);
    for (const id of [src, staff, answers]) await drop(id);
  });

  it("is not read from the official websites either, by its address, its folder or a redirect to it", async () => {
    const src = await create("Sito", "website", "/", { url: undefined }).catch(() => null);
    expect(src).toBeNull();
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO knowledge_sources (id, tenant_id, name, type, url, left_out_folders) VALUES ('src_official', ${tenantId}, 'Sito', 'website', 'https://www.example.it/', '{/archivio/}') RETURNING id`;
    await sql`INSERT INTO left_out_pages (source_id, external_id, tenant_id, title, url) VALUES (${row!.id}, 'https://www.example.it/tari', ${tenantId}, 'Tari', 'https://www.example.it/tari')`;
    const out = (await leftOutAddresses(sql, tenantId, [row!.id]))!;
    for (const url of ["https://www.example.it/tari", "https://example.it/tari/", "http://www.example.it/tari?utm_source=x", "https://example.it/archivio/2019/a"]) expect(out(url), url).toBe(true);
    for (const url of ["https://www.example.it/tari/rate", "https://www.example.it/tari?id=3", "https://altro.it/archivio/a", "https://www.example.it/archivi"]) expect(out(url), url).toBe(false);
    const read: string[] = [];
    const found = await officialPassages(
      ["tari", "archivio/x", "vai", "buona"].map((p) => ({ url: `https://www.example.it/${p}`, title: p })),
      "tassa rifiuti",
      {
        domains: ["example.it"],
        signal: AbortSignal.timeout(5000),
        leftOut: out,
        read: async (url) => {
          read.push(url);
          const to = url.endsWith("/vai") ? "https://www.example.it/tari" : url;
          const bytes = Buffer.from(`<html><head><title>Tassa rifiuti</title></head><body><main><p>La tassa sui rifiuti, da ${to}, si paga in due rate all'anno.</p></main></body></html>`);
          return { status: 200, url: to, contentType: "text/html", bytes, body: bytes.toString(), headers: {} } as never;
        },
      },
    );
    expect(read).toEqual(["https://www.example.it/vai", "https://www.example.it/buona"]);
    expect(found.map((f) => f.url)).toEqual(["https://www.example.it/buona"]);
    expect(await leftOutAddresses(sql, tenantId, [])).toBeNull();
    await sql`DELETE FROM knowledge_sources WHERE id = ${row!.id}`;
  });

  it("keeps a folder left out also where its pages are on another host than the source's address, and once they are gone", async () => {
    await sql`INSERT INTO knowledge_sources (id, tenant_id, name, type, url) VALUES ('src_map', ${tenantId}, 'Mappa', 'sitemap', 'https://www.example.it/sitemap.xml')`;
    const put = (url: string, title: string) => upsertDocument(s.ingest, { id: "src_map", tenant_id: tenantId, access: ["public"] }, { externalId: url, title, url, content: `${title}: un testo sufficiente.` });
    const old = await put("https://servizi.example.it/archivio/2019/a", "Vecchio avviso");
    await put("https://servizi.example.it/orari", "Orari");
    await leaveOut("src_map", { folder: "/archivio/" });
    const check = async () => {
      const out = (await leftOutAddresses(sql, tenantId, ["src_map"]))!;
      for (const url of ["https://servizi.example.it/archivio/2019/a", "http://www.servizi.example.it/Archivio/2020", "https://www.example.it/archivio/b"]) expect(out(url), url).toBe(true);
      for (const url of ["https://servizi.example.it/orari", "https://altro.example.it/archivio/b"]) expect(out(url), url).toBe(false);
    };
    await check();
    // The next sync removes the pages of the folder: the site they were on is still known.
    await sql`DELETE FROM documents WHERE id = ${old.id}`;
    await sql`UPDATE documents SET url = 'https://www.example.it/orari', external_id = 'https://www.example.it/orari' WHERE source_id = 'src_map'`;
    await check();
    await sql`DELETE FROM knowledge_sources WHERE id = 'src_map'`;
  });

  it("lists many pages in parts, by title, with a search and a filter", async () => {
    const src = await create("Molte", "manual", "");
    const deps = { ...s.ingest };
    for (let i = 0; i < 130; i++) await upsertDocument(deps, { id: src, tenant_id: tenantId, access: ["public"] }, { externalId: `p${String(i).padStart(3, "0")}`, title: `Pagina ${String(i).padStart(3, "0")}`, url: null, content: `Il testo della pagina numero ${i}.` });
    await leaveOut(src, { externalId: "p005" });
    const first = await admin("GET", `/sources/${src}/pages`);
    expect(first).toMatchObject({ total: 130, pages: 130, leftOut: 1, hasFolders: false, canChange: true });
    expect(first.items).toHaveLength(100);
    expect(first.items[5]).toMatchObject({ title: "Pagina 005", leftOut: "page" });
    expect((await admin("GET", `/sources/${src}/pages?offset=100`)).items).toHaveLength(30);
    expect(await admin("GET", `/sources/${src}/pages?q=gina%2001`)).toMatchObject({ total: 12, pages: 130 });
    expect((await admin("GET", `/sources/${src}/pages?q=100%25`)).total).toBe(0);
    expect(await admin("GET", `/sources/${src}/pages?show=left_out`)).toMatchObject({ total: 1, items: [{ externalId: "p005" }] });
    expect((await admin("GET", `/sources/${src}/pages?show=used`)).total).toBe(129);
    await drop(src);
  });

  it("finds documents by the words of their title and address, in any order, whatever the capitals and accents", async () => {
    const src = await create("Tributi", "manual", "");
    await push(src, "d1", "Tassa sui rifiuti (TARI) 2024", "https://comune.example/tributi/rifiuti");
    await push(src, "d2", "Tassa sui rifiuti (TARI) 2023", "https://comune.example/tributi/rifiuti-2023");
    await push(src, "d3", "Città e quartieri: l’elenco delle vie", "https://comune.example/Territorio");
    await push(src, "d4", "Sconto del 100% per i più piccoli");
    const found = async (q: string) => (await admin("GET", `/sources/${src}/pages?${new URLSearchParams({ q })}`)).items.map((d: { externalId: string }) => d.externalId);
    for (const q of ["tari 2024", "2024  Tari", "TASSA 2024", "tàri 2024"]) expect(await found(q), q).toEqual(["d1"]);
    // One word in the title, the other in the address.
    expect(await found("tassa tributi")).toEqual(["d2", "d1"]);
    for (const q of ["citta quartieri", "VIE CITTÀ", "città territorio", "l'elenco"]) expect(await found(q), q).toEqual(["d3"]);
    for (const q of ["tari 2022", "tari territorio", "tari)_2024", "2%4"]) expect(await found(q), q).toEqual([]);
    expect(await found("100% piu")).toEqual(["d4"]);
    expect(await found("  ")).toHaveLength(4);
    await drop(src);
  });
});
