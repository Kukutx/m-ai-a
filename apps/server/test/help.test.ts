/** Help center: the knowledge as articles a visitor can browse, search and read in the widget. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createSource, createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { articleMarkdown, previewText } from "../src/http/routes/help.js";
import { upsertDocument } from "../src/knowledge/ingest.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://www.example.com";

describe("help center (unit)", () => {
  it("puts an article back together with each heading once", () => {
    const md = articleMarkdown("Returns", [
      { heading: "Returns", content: "Intro." },
      { heading: "Returns › How to return", content: "Step one." },
      { heading: "Returns › How to return", content: "Step two." },
      { heading: "Returns › How to return › By post", content: "Use the label." },
      { heading: "Returns › Refunds", content: "Five days." },
    ]);
    expect(md).toBe("Intro.\n\n## How to return\n\nStep one.\n\nStep two.\n\n### By post\n\nUse the label.\n\n## Refunds\n\nFive days.");
  });

  it("previews plain text", () => {
    expect(previewText("## Title\n\n**Bold** [link](https://x.test) and `code`")).toBe("Title Bold link and code");
    const long = previewText("word ".repeat(100));
    expect(long.length).toBeLessThanOrEqual(181);
    expect(long.endsWith("…")).toBe(true);
  });

  it("a preview does not repeat the title its text starts with (XC-25)", () => {
    const title = "Come funziona il contributo per le barriere architettoniche?";
    const md = `**Come funziona il contributo per le barriere architettoniche?**\n\nLa domanda si presenta all'ufficio tecnico entro il 1° marzo.`;
    expect(previewText(md, 180, title)).toBe("La domanda si presenta all'ufficio tecnico entro il 1° marzo.");
    // As a heading, with other case and punctuation: the same.
    expect(previewText(`## Orari dell'anagrafe:\n\nDal lunedì al venerdì.`, 180, "orari dell’anagrafe")).toBe("Dal lunedì al venerdì.");
    // Only a whole repeat at the start: a text that merely begins like the title, or holds nothing else, stays whole.
    expect(previewText("Orari dell'anagrafe e dello stato civile.", 180, "Orari dell'anagrafe estivi")).toBe("Orari dell'anagrafe e dello stato civile.");
    expect(previewText("Orari dell'anagrafe", 180, "Orari dell'anagrafe")).toBe("Orari dell'anagrafe");
    expect(previewText("Il servizio. Orari dell'anagrafe.", 180, "Orari dell'anagrafe")).toBe("Il servizio. Orari dell'anagrafe.");
    expect(previewText("Tributi locali e tasse.", 180, "Tributi local")).toBe("Tributi locali e tasse.");
  });
});

describe.skipIf(!DB)("help center (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let widgetId: string;
  let guides: string;
  let billing: string;

  const req = (method: string, path: string, opts: { token?: string; body?: unknown } = {}) =>
    app.request(path, {
      method,
      headers: { origin: ORIGIN, ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.body !== undefined ? { "content-type": "application/json" } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status = 200) => {
    const r = await res;
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status = 200) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }), status);
  const session = async () => (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: "help-visitor-aaaaaaaaaaaaaa" } }), 201)).token as string;
  const configOf = async (want: boolean) => {
    let cfg = await json(req("GET", `/v1/widgets/${widgetId}/config`));
    for (let i = 0; i < 40 && cfg.features.helpCenter !== want; i++) {
      await new Promise((ok) => setTimeout(ok, 100));
      cfg = await json(req("GET", `/v1/widgets/${widgetId}/config`));
    }
    return cfg;
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Help");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    const deps = { sql, log: s.log, embeddings: null, allowPrivate: false };
    const g = await createSource(sql, tenantId, { name: "Guides", type: "manual", url: null, access: ["public"], maxPages: 10 });
    const b = await createSource(sql, tenantId, { name: "Billing", type: "manual", url: null, access: ["public"], maxPages: 10 });
    const staff = await createSource(sql, tenantId, { name: "Staff handbook", type: "manual", url: null, access: ["staff"], maxPages: 10 });
    guides = g.id;
    billing = b.id;
    await upsertDocument(deps, g, { externalId: "start", title: "Getting started", url: "https://www.example.com/start", content: "# Getting started\n\nCreate an account with your work email.\n\n## Invite your team\n\nOpen Settings and choose Invite." });
    await upsertDocument(deps, g, { externalId: "backup", title: "Backups", url: null, content: "Backups run every night and are kept for 30 days." });
    await upsertDocument(deps, b, { externalId: "invoices", title: "Invoices", url: null, content: "Invoices are emailed on the first day of each month." });
    await upsertDocument(deps, staff, { externalId: "salary", title: "Salary bands", url: null, content: "Internal salary bands for every role." });
    const assistant = await admin("POST", "/assistants", { name: "Help", sourceIds: [b.id, g.id, staff.id] }, 201);
    widgetId = (await admin("POST", "/widgets", { assistantId: assistant.id, name: "Site", allowedOrigins: [ORIGIN] }, 201)).widget.id;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("is off unless the widget enables it", async () => {
    expect((await configOf(false)).features.helpCenter).toBe(false);
    const token = await session();
    await json(req("GET", "/v1/help/collections", { token }), 404);
    await json(req("GET", "/v1/help/collections"), 401);
    // Called from the host page's origin, like the rest of the widget API.
    const pre = await app.request("/v1/help/articles", { method: "OPTIONS", headers: { origin: ORIGIN, "access-control-request-method": "GET", "access-control-request-headers": "authorization" } });
    expect(pre.status).toBeLessThan(300);
    expect(pre.headers.get("access-control-allow-origin")).toBeTruthy();
    expect((await req("GET", "/v1/help/collections", { token })).headers.get("access-control-allow-origin")).toBeTruthy();
  });

  it("lists, searches and reads only what the visitor may read", async () => {
    await admin("PATCH", `/widgets/${widgetId}`, { features: { helpCenter: true } });
    expect((await configOf(true)).features.helpCenter).toBe(true);
    const token = await session();

    // Collections in the assistant's order; the staff-only source stays hidden.
    const cols = await json(req("GET", "/v1/help/collections", { token }));
    expect(cols.items).toEqual([
      { id: billing, name: "Billing", articleCount: 1 },
      { id: guides, name: "Guides", articleCount: 2 },
    ]);

    // Browsing: by title, in pages.
    const page1 = await json(req("GET", "/v1/help/articles?limit=2", { token }));
    expect(page1.items.map((a: { title: string }) => a.title)).toEqual(["Backups", "Getting started"]);
    expect(page1.nextCursor).toEqual(expect.any(String));
    const page2 = await json(req("GET", `/v1/help/articles?limit=2&cursor=${page1.nextCursor}`, { token }));
    expect(page2).toEqual({ items: [expect.objectContaining({ title: "Invoices", collectionId: billing })], nextCursor: null });
    const inGuides = await json(req("GET", `/v1/help/articles?collection=${guides}`, { token }));
    expect(inGuides.items).toHaveLength(2);
    expect(inGuides.items[1]).toMatchObject({ title: "Getting started", url: "https://www.example.com/start", snippet: "Create an account with your work email." });

    // Searching: best match first, never the hidden source.
    const found = await json(req("GET", `/v1/help/articles?q=${encodeURIComponent("invite my team")}`, { token }));
    expect(found.items[0]).toMatchObject({ title: "Getting started", collectionId: guides });
    const hidden = await json(req("GET", `/v1/help/articles?q=${encodeURIComponent("salary bands")}`, { token }));
    expect(hidden.items.map((a: { title: string }) => a.title)).not.toContain("Salary bands");
    // Searches are logged without holding up the answer, so the rows can land a moment later.
    await expect.poll(async () => (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM searches`)[0]!.n).toBe(2);

    // Reading: the article as markdown.
    const id = inGuides.items[1].id;
    const res = await req("GET", `/v1/help/articles/${id}`, { token });
    // What a visitor may read depends on who they are, so nothing is cached.
    expect(res.headers.get("cache-control")).toBe("no-store");
    const art = await json(res);
    expect(art.content).toBe("Create an account with your work email.\n\n## Invite your team\n\nOpen Settings and choose Invite.");
    const [salary] = await sql<{ id: string }[]>`SELECT id FROM documents WHERE external_id = 'salary'`;
    await json(req("GET", `/v1/help/articles/${salary!.id}`, { token }), 404);
    await json(req("GET", "/v1/help/articles/doc_nope", { token }), 404);

    // A part the visitor may not read never shows up, not even as the preview.
    await sql`UPDATE chunks SET access = '{staff}' WHERE document_id = ${id} AND ord = (SELECT min(ord) FROM chunks WHERE document_id = ${id})`;
    const after = await json(req("GET", `/v1/help/articles?collection=${guides}`, { token }));
    const row = after.items.find((a: { id: string }) => a.id === id);
    expect(row.snippet).not.toContain("work email");
    expect((await json(req("GET", `/v1/help/articles/${id}`, { token }))).content).not.toContain("work email");
  });

  it("goes on from where the page ended, also when articles were added or removed meanwhile", async () => {
    await admin("PATCH", `/widgets/${widgetId}`, { features: { helpCenter: true } });
    expect((await configOf(true)).features.helpCenter).toBe(true);
    const token = await session();
    const { id: assistantId, sourceIds } = (await admin("GET", "/assistants")).find((a: { name: string }) => a.name === "Help");
    const source = await admin("POST", "/sources", { name: "Paging", type: "manual" }, 201);
    await admin("PATCH", `/assistants/${assistantId}`, { sourceIds: [...sourceIds, source.id] });
    const put = async (title: string, externalId = title) => (await admin("PUT", `/sources/${source.id}/documents`, { externalId, title, content: `About ${externalId}.` })).id as string;
    type Page = { items: { id: string; title: string }[]; nextCursor: string | null };
    const read = (query: string, status = 200): Promise<Page> => json(req("GET", `/v1/help/articles?collection=${source.id}&${query}`, { token }), status);
    const titles = (p: Page) => p.items.map((a) => a.title);
    try {
      for (const t of ["Città", "alfa", "Echo", "Beta", "delta", "Fox"]) await put(t);
      const first = await read("limit=2");
      expect(titles(first)).toEqual(["alfa", "Beta"]);
      // One comes before the page's end; then both of the page are gone: each time the next page is the same.
      await put("Aaa");
      expect(titles(await read(`limit=2&cursor=${first.nextCursor}`))).toEqual(["Città", "delta"]);
      for (const { id } of first.items) await admin("DELETE", `/sources/${source.id}/documents/${id}`, undefined, 204);
      const second = await read(`limit=2&cursor=${first.nextCursor}`);
      expect(titles(second)).toEqual(["Città", "delta"]);
      expect(await read(`limit=2&cursor=${second.nextCursor}`)).toMatchObject({ items: [{ title: "Echo" }, { title: "Fox" }], nextCursor: null });
      // A count, the cursor given before 1.0.59, still gets a page, and the next ones go on from it.
      const counted = await read("limit=2&cursor=1");
      expect(titles(counted)).toEqual(["Città", "delta"]);
      expect(titles(await read(`limit=2&cursor=${counted.nextCursor}`))).toEqual(["Echo", "Fox"]);

      // The same title, in capitals or not: each article once.
      const same = [await put("Orari", "one"), await put("ORARI", "two"), await put("orari", "three")].sort();
      const seen: string[] = [];
      let at = "";
      for (let n = 0; n < 20; n++) {
        const p = await read(`limit=1${at && `&cursor=${at}`}`);
        seen.push(...p.items.map((a) => a.id));
        if (!p.nextCursor) break;
        at = p.nextCursor;
      }
      expect(seen).toHaveLength(8);
      expect(seen.slice(-3)).toEqual(same);

      // A cursor made up is only compared with what the visitor may read: from the very start, nothing of the staff's.
      const start = await json(req("GET", "/v1/help/articles?limit=50&cursor=.a", { token }), 200);
      expect(titles(start)).toContain("Getting started");
      expect(titles(start)).not.toContain("Salary bands");
      // One that is no cursor (the last names a character no title can have) is refused.
      for (const wrong of ["next", "1234567", "a.b.c", "AA.doc_x"]) await read(`cursor=${wrong}`, 400);
    } finally {
      await admin("DELETE", `/sources/${source.id}`, undefined, 204);
    }
  });

  it("searches at most `limit` articles: the query's own first, the search glossary's only in places left free", async () => {
    await admin("PATCH", `/widgets/${widgetId}`, { features: { helpCenter: true } });
    expect((await configOf(true)).features.helpCenter).toBe(true);
    const token = await session();
    for (const d of [
      ...[1, 2, 3, 4, 5, 6].map((i) => ({ title: `Library ${i}`, content: `Opening hours of reading room ${i}.` })),
      { title: "Registry notes", content: "The anagrafe keeps the population register." },
      { title: "Servizi demografici", content: "Servizi demografici: opening hours Monday to Friday, 9 to 12." },
    ])
      await admin("PUT", `/sources/${guides}/documents`, d);
    const q = "anagrafe opening hours";
    const titles = async (limit: number) => (await json(req("GET", `/v1/help/articles?q=${encodeURIComponent(q)}&limit=${limit}`, { token }))).items.map((a: { title: string }) => a.title);
    const before = await titles(6);
    expect(before).toHaveLength(6);
    const glossary = async (groups: { terms: string[] }[]) => admin("PUT", "/search-glossary", { groups, revision: (await admin("GET", "/search-glossary")).revision });
    await glossary([{ terms: ["anagrafe", "servizi demografici"] }]);
    try {
      expect(await titles(6)).toEqual(before);
      // Insights count the articles given.
      await expect.poll(async () => (await sql<{ n: number }[]>`SELECT max(result_count)::int AS n FROM searches WHERE query = ${q}`)[0]!.n).toBe(6);
    } finally {
      await glossary([]);
    }
  });
});
