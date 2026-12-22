/**
 * Whole pages for an answer (`read_source_page`): which forms of an address find a page, how a page is cut into parts, the
 * opener's limits (at most 3 pages per answer), and, against Postgres (TEST_DATABASE_URL, whose schema is dropped),
 * that only an indexed page of the assistant's own sources, read with the caller's access, is ever given: never
 * another assistant's source, another organisation's page, a page the visitor may not read, or an address outside
 * the index. Through the widget's runs and the console's preview, as the search.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createSource, createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { addressForms, indexedPage, pageParts, PAGES_PER_ANSWER, type IndexedPage } from "../src/knowledge/pages.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest, SourcePassage } from "../src/models/types.js";
import { knowledgeSearch } from "../src/runs/answer.js";
import { NOT_A_PAGE, sourcePageToolDef, pageOpener } from "../src/runs/pageTools.js";
import { buildSystemPrompt } from "../src/runs/prompt.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;

const passage = (index: number, documentId: string, content: string, more: Partial<SourcePassage> = {}): SourcePassage => ({
  index,
  chunkId: `${documentId}_${index}`,
  documentId,
  title: documentId,
  url: `https://x.example/${documentId}`,
  heading: null,
  content,
  ...more,
});
const page = (documentId: string, text: string, part = 1, parts = 1): IndexedPage => ({
  documentId,
  sourceId: "src_1",
  title: `Page ${documentId}`,
  url: `https://x.example/${documentId}`,
  text,
  part,
  parts,
  published: null,
  modified: null,
  eventStart: null,
  eventEnd: null,
});

describe("addresses", () => {
  it("finds a page under the forms it is stored with: without fragment and tracking, with or without the last slash", () => {
    const forms = addressForms("https://x.example/servizi/tutti-i-servizi/?utm_source=news#lista")!;
    expect(forms[0]).toBe("https://x.example/servizi/tutti-i-servizi/?utm_source=news");
    expect(forms).toContain("https://x.example/servizi/tutti-i-servizi/");
    expect(forms).toContain("https://x.example/servizi/tutti-i-servizi");
    expect(forms.some((f) => f.includes("#"))).toBe(false);
    expect(addressForms("https://x.example/")).toEqual(["https://x.example/"]);
  });

  it("keeps a query that names the page", () => {
    const forms = addressForms("https://x.example/index.php?id=55&utm_medium=mail")!;
    expect(forms).toContain("https://x.example/index.php?id=55");
    expect(forms).not.toContain("https://x.example/index.php");
  });

  it("also tries the decoded path, as some pages are stored with it", () => {
    expect(addressForms("https://x.example/servizi/tributi%2C-finanze")).toContain("https://x.example/servizi/tributi,-finanze");
  });

  it("tries the address as written first, as a source may store it in a form the parser rewrites", () => {
    const forms = addressForms("https://WWW.X.example/Servizi#orari")!;
    expect(forms[0]).toBe("https://WWW.X.example/Servizi");
    expect(forms).toContain("https://www.x.example/Servizi");
  });

  it("refuses what is not an http(s) address", () => {
    expect(addressForms("javascript:alert(1)")).toBeNull();
    expect(addressForms("file:///etc/passwd")).toBeNull();
    expect(addressForms("not an address")).toBeNull();
  });
});

describe("a page in parts", () => {
  const rows = [
    { heading: "Cosa serve", content: "Documento d'identità." },
    { heading: "Cosa serve", content: "Codice fiscale." },
    { heading: "Costi", content: "Gratuito." },
  ];
  it("joins the passages in order, each section's heading once", () => {
    expect(pageParts(rows, 1000)).toEqual(["## Cosa serve\nDocumento d'identità.\n\nCodice fiscale.\n\n## Costi\nGratuito."]);
  });
  it("cuts between passages, and a part that goes on inside a section starts with its heading", () => {
    const parts = pageParts(rows, 50);
    expect(parts).toEqual(["## Cosa serve\nDocumento d'identità.", "## Cosa serve\nCodice fiscale.", "## Costi\nGratuito."]);
    expect(parts.every((p) => p.length <= 50)).toBe(true);
  });
  it("cuts a passage longer than a part inside it, and loses no text", () => {
    const long = "x".repeat(130);
    const parts = pageParts([{ heading: null, content: long }], 50);
    expect(parts.map((p) => p.length)).toEqual([50, 50, 30]);
    expect(parts.join("")).toBe(long);
  });
  it("ends also with parts smaller than a heading, without the heading", () => {
    const parts = pageParts([{ heading: "a", content: "x".repeat(12) }], 5);
    expect(parts.join("")).toBe("x".repeat(12));
    expect(parts.every((p) => p.length <= 5)).toBe(true);
  });
  it("gives no part for a page without text", () => {
    expect(pageParts([{ heading: "Vuoto", content: "  " }], 50)).toEqual([]);
  });
});

describe("opening a page", () => {
  it("appends the page as a new numbered source, so earlier numbers stay", async () => {
    const sources = [passage(1, "a", "A")];
    const open = pageOpener(sources, async () => page("list", "Totale: 129 voci"));
    const r = await open({ url: "https://x.example/list" });
    expect(r.fresh.map((s) => s.index)).toEqual([2]);
    expect(sources.map((s) => s.index)).toEqual([1, 2]);
    expect(r.text).toContain('<source index="2" title="Page list" url="https://x.example/list">');
    expect(r.text).toContain("Totale: 129 voci");
    expect(sources[1]).toMatchObject({ documentId: "list", sourceId: "src_1", heading: null });
    expect(sources[1]!.chunkId).toBeUndefined();
  });

  it("opens a source's own document by its number (also written as text), and refuses a number it does not have", async () => {
    const asked: unknown[] = [];
    const sources = [passage(1, "a", "A"), passage(2, "fees", "Costi: 16 euro")];
    const open = pageOpener(sources, async (ref, part) => {
      asked.push([ref, part]);
      return page("fees", "Costi: 16 euro. Diritti di segreteria: 5 euro.");
    });
    expect((await open({ source: "2" })).fresh).toHaveLength(1);
    expect(asked).toEqual([[{ documentId: "fees" }, 1]]);
    const none = await open({ source: 9 });
    expect(none).toEqual({ text: expect.stringContaining("There is no source [9]"), fresh: [] });
    expect(asked).toHaveLength(1);
  });

  it("never opens an official website's passage: it is not in the index", async () => {
    let loads = 0;
    const sources = [passage(1, "off", "Il costo è 16,79 euro.", { official: "www.example.gov" })];
    const r = await pageOpener(sources, async () => (loads++, page("off", "x")))({ source: 1 });
    expect(r).toEqual({ text: NOT_A_PAGE, fresh: [] });
    expect(loads).toBe(0);
  });

  it("says when a page is already given whole, and adds nothing", async () => {
    const sources = [passage(1, "a", "A")];
    const open = pageOpener(sources, async () => page("list", "L"));
    await open({ url: "https://x.example/list" });
    const again = await open({ source: 2 });
    expect(again.fresh).toEqual([]);
    expect(again.text).toContain("already source [2]");
    expect(sources).toHaveLength(2);
  });

  it(`opens at most ${PAGES_PER_ANSWER} pages for one answer, and no more sources than fit`, async () => {
    expect(PAGES_PER_ANSWER).toBe(3);
    const sources: SourcePassage[] = [];
    let n = 0;
    const open = pageOpener(sources, async () => page(`p${++n}`, `text ${n}`));
    for (const i of [1, 2, 3]) expect((await open({ url: `https://x.example/${i}` })).fresh).toHaveLength(1);
    const fourth = await open({ url: "https://x.example/4" });
    expect(fourth).toEqual({ text: expect.stringMatching(/at most 3/), fresh: [] });
    expect(n).toBe(3);
    expect(sources).toHaveLength(3);
    const full = Array.from({ length: 30 }, (_, i) => passage(i + 1, `d${i}`, "x"));
    const none = await pageOpener(full, async () => page("z", "z"))({ url: "https://x.example/z" });
    expect(none.fresh).toEqual([]);
    expect(full).toHaveLength(30);
  });

  it(`opens at most ${PAGES_PER_ANSWER} pages also when the calls of one step run side by side`, async () => {
    const sources: SourcePassage[] = [];
    let n = 0;
    const open = pageOpener(sources, async () => {
      await new Promise((ok) => setTimeout(ok, 5));
      return page(`p${++n}`, `text ${n}`);
    });
    const all = await Promise.all([1, 2, 3, 4].map((i) => open({ url: `https://x.example/${i}` })));
    expect(all.filter((r) => r.fresh.length)).toHaveLength(3);
    expect(all.filter((r) => /at most 3/.test(r.text))).toHaveLength(1);
    expect(sources.map((x) => x.index)).toEqual([1, 2, 3]);
  });

  it("does not count a refusal towards the limit", async () => {
    const sources: SourcePassage[] = [];
    let n = 0;
    const open = pageOpener(sources, async (ref) => ("url" in ref && ref.url.includes("elsewhere") ? null : page(`p${++n}`, `text ${n}`)));
    for (const _ of [1, 2, 3, 4]) expect((await open({ url: "https://elsewhere.example/" })).text).toBe(NOT_A_PAGE);
    for (const i of [1, 2, 3]) expect((await open({ url: `https://x.example/${i}` })).fresh).toHaveLength(1);
  });

  it("tells the model what it can open when the page is not one of the sources, or nothing was named", async () => {
    expect(await pageOpener([], async () => null)({ url: "https://elsewhere.example/" })).toEqual({ text: NOT_A_PAGE, fresh: [] });
    expect((await pageOpener([], async () => null)({})).text).toMatch(/number of a source/);
    expect(await pageOpener([], async () => page("empty", "", 1, 0))({ url: "https://x.example/empty" })).toEqual({ text: NOT_A_PAGE, fresh: [] });
  });

  it("gives a long page in parts and says how many there are", async () => {
    const asked: number[] = [];
    const open = pageOpener([], async (_ref, part) => (asked.push(part), part <= 2 ? page("long", `part ${part}`, part, 2) : page("long", "", part, 2)));
    expect((await open({ url: "https://x.example/long" })).text).toMatch(/This is part 1 of 2 of the page\. When the answer may be in the rest, open part 2/);
    expect((await open({ url: "https://x.example/long", part: 2 })).text).not.toMatch(/This is part/);
    expect((await open({ url: "https://x.example/long", part: 5 })).text).toBe("This page has 2 parts: ask for a part from 1 to 2.");
    expect(asked).toEqual([1, 2, 5]);
  });

  it("does not give again, as a search result, a passage of a page already opened", async () => {
    const sources = [passage(1, "a", "A")];
    await pageOpener(sources, async () => page("list", "Uno.\n\nDue."))({ url: "https://x.example/list" });
    const search = knowledgeSearch(sources, async () => [passage(0, "list", "Due."), passage(0, "other", "Tre.")]);
    const r = await search("due tre");
    expect(r.fresh.map((x) => [x.documentId, x.index])).toEqual([["other", 3]]);
  });

  it("is offered to the model only with the search, with its rule", () => {
    const withPage = buildSystemPrompt({ assistantName: "A", instructions: "", groundedOnly: true, tools: { search: true, handoff: false, actions: false, page: true } });
    const without = buildSystemPrompt({ assistantName: "A", instructions: "", groundedOnly: true, tools: { search: true, handoff: false, actions: false } });
    expect(withPage).toContain("call read_source_page with that source's number before answering");
    expect(without).not.toContain("read_source_page");
    expect(sourcePageToolDef.description).toMatch(/at most 3 per answer/);
  });

  it("never sends the user to a page for what was not read on it: open it, else the office or a person", () => {
    const tools = { search: true, handoff: false, actions: false };
    const withPage = buildSystemPrompt({ assistantName: "A", instructions: "", groundedOnly: true, tools: { ...tools, page: true } });
    const without = buildSystemPrompt({ assistantName: "A", instructions: "", groundedOnly: true, tools });
    const free = buildSystemPrompt({ assistantName: "A", instructions: "", groundedOnly: false });
    for (const prompt of [withPage, without, free]) {
      expect(prompt).toContain("Never send the user to a page for something you have not read on it");
      expect(prompt).toContain("say so in one sentence and give the office's contacts from the sources, or a person to ask");
    }
    expect(withPage).toContain("open it with read_source_page and answer from it");
    expect(without).not.toContain("read_source_page");
  });
});

describe.skipIf(!DB)("indexed pages in Postgres", () => {
  let sql: Sql;
  let tenant: string;
  let other: string;
  let pub: string;
  let staff: string;
  let second: string;
  let foreign: string;

  const insertPage = async (t: string, source: string, id: string, url: string | null, chunks: { heading: string | null; content: string; access: string[] }[]) => {
    await sql`INSERT INTO documents (id, tenant_id, source_id, external_id, title, url, content_hash) VALUES (${id}, ${t}, ${source}, ${id}, ${`Title ${id}`}, ${url}, ${id})`;
    for (const [ord, c] of chunks.entries()) {
      await sql`
        INSERT INTO chunks (id, tenant_id, source_id, document_id, ord, heading, content, search_text, access)
        VALUES (${`${id}_${ord}`}, ${t}, ${source}, ${id}, ${ord}, ${c.heading}, ${c.content}, ${c.content}, ${c.access})`;
    }
  };

  beforeAll(async () => {
    sql = createSql(DB!, 3);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    tenant = await createTenant(sql, "Comune");
    other = await createTenant(sql, "Altro");
    const src = (t: string, name: string, access: string[]) => createSource(sql, t, { name, type: "manual", url: null, access, maxPages: 100 });
    pub = (await src(tenant, "Servizi", ["public"])).id;
    staff = (await src(tenant, "Interno", ["staff"])).id;
    second = (await src(tenant, "Altro assistente", ["public"])).id;
    foreign = (await src(other, "Servizi", ["public"])).id;
    await insertPage(tenant, pub, "doc_list", "https://x.example/servizi/tutti-i-servizi", [
      { heading: "Tutti i servizi", content: "Totale: 129 voci (Nome, Categoria, Stato).", access: ["public"] },
      { heading: "Tutti i servizi", content: "Carta d'identità | Anagrafe | Servizio attivo", access: ["public"] },
      { heading: "Note interne", content: "Solo per il personale.", access: ["staff"] },
      { heading: "Contatti", content: "Ufficio relazioni con il pubblico.", access: ["public"] },
    ]);
    await insertPage(tenant, staff, "doc_staff", "https://x.example/interno", [{ heading: null, content: "Riservato.", access: ["staff"] }]);
    await insertPage(tenant, second, "doc_second", "https://x.example/altro-assistente", [{ heading: null, content: "Di un altro assistente.", access: ["public"] }]);
    await insertPage(other, foreign, "doc_foreign", "https://x.example/altro", [{ heading: null, content: "Altro comune.", access: ["public"] }]);
  });

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  it("joins the readable passages in order, each heading once, by any form of the address or by its document", async () => {
    const scope = { tenantId: tenant, sourceIds: [pub, staff], access: ["public"] };
    const text = "## Tutti i servizi\nTotale: 129 voci (Nome, Categoria, Stato).\n\nCarta d'identità | Anagrafe | Servizio attivo\n\n## Contatti\nUfficio relazioni con il pubblico.";
    for (const url of ["https://x.example/servizi/tutti-i-servizi", "https://x.example/servizi/tutti-i-servizi/?utm_source=x#top"]) {
      expect(await indexedPage(sql, scope, { url })).toMatchObject({ documentId: "doc_list", sourceId: pub, text, part: 1, parts: 1 });
    }
    expect(await indexedPage(sql, scope, { documentId: "doc_list" })).toMatchObject({ documentId: "doc_list", text });
  });

  it("gives a passage only to whom may read it: a staff-only page is not opened for an anonymous visitor", async () => {
    const staffScope = { tenantId: tenant, sourceIds: [pub, staff], access: ["public", "staff"] };
    const visitor = { ...staffScope, access: ["public"] };
    expect((await indexedPage(sql, staffScope, { url: "https://x.example/servizi/tutti-i-servizi" }))?.text).toContain("Solo per il personale.");
    expect((await indexedPage(sql, visitor, { url: "https://x.example/servizi/tutti-i-servizi" }))?.text).not.toContain("Solo per il personale.");
    expect(await indexedPage(sql, visitor, { url: "https://x.example/interno" })).toBeNull();
    expect(await indexedPage(sql, visitor, { documentId: "doc_staff" })).toBeNull();
    expect((await indexedPage(sql, staffScope, { url: "https://x.example/interno" }))?.text).toBe("Riservato.");
    expect(await indexedPage(sql, { ...staffScope, access: [] }, { url: "https://x.example/servizi/tutti-i-servizi" })).toBeNull();
  });

  it("finds nothing outside the assistant's sources, the organisation or the index", async () => {
    const scope = { tenantId: tenant, sourceIds: [pub], access: ["public"] };
    // Another assistant's source of the same organisation.
    expect(await indexedPage(sql, scope, { url: "https://x.example/altro-assistente" })).toBeNull();
    expect(await indexedPage(sql, scope, { documentId: "doc_second" })).toBeNull();
    // Another organisation's page, even when its source's id is passed.
    expect(await indexedPage(sql, { ...scope, sourceIds: [pub, foreign] }, { url: "https://x.example/altro" })).toBeNull();
    expect(await indexedPage(sql, { ...scope, sourceIds: [pub, foreign] }, { documentId: "doc_foreign" })).toBeNull();
    // An address outside the index, another page of a listing, or no source at all.
    expect(await indexedPage(sql, scope, { url: "https://x.example/non-indicizzata" })).toBeNull();
    expect(await indexedPage(sql, scope, { url: "https://x.example/servizi/tutti-i-servizi?page=2" })).toBeNull();
    expect(await indexedPage(sql, { ...scope, sourceIds: [] }, { url: "https://x.example/servizi/tutti-i-servizi" })).toBeNull();
  });

  it("prefers the exact address, then, of two sources' documents at one address, the one with more text", async () => {
    await insertPage(tenant, pub, "doc_home", "https://x.example/index.php", [{ heading: null, content: "Home.", access: ["public"] }]);
    await insertPage(tenant, pub, "doc_55", "https://x.example/index.php?id=55", [{ heading: null, content: "Pagina 55.", access: ["public"] }]);
    await insertPage(tenant, second, "doc_api", "https://x.example/servizi/sad", [{ heading: null, content: "SAD.", access: ["public"] }]);
    await insertPage(tenant, pub, "doc_sad", "https://x.example/servizi/sad", [
      { heading: "Come fare", content: "Presentare la domanda all'ufficio.", access: ["public"] },
      { heading: "Tempi e scadenze", content: "La pratica si conclude entro 30 giorni.", access: ["public"] },
    ]);
    const scope = { tenantId: tenant, sourceIds: [pub, second], access: ["public"] };
    expect((await indexedPage(sql, scope, { url: "https://x.example/index.php?id=55" }))?.documentId).toBe("doc_55");
    expect((await indexedPage(sql, scope, { url: "https://x.example/index.php" }))?.documentId).toBe("doc_home");
    expect((await indexedPage(sql, scope, { url: "https://x.example/servizi/sad/" }))?.documentId).toBe("doc_sad");
    expect((await indexedPage(sql, scope, { documentId: "doc_api" }))?.text).toBe("SAD.");
  });

  it("gives a long page in parts, and an empty text past the last", async () => {
    const scope = { tenantId: tenant, sourceIds: [pub], access: ["public"] };
    const first = await indexedPage(sql, scope, { url: "https://x.example/servizi/tutti-i-servizi" }, { max: 70 });
    expect(first).toMatchObject({ part: 1, parts: 3, text: "## Tutti i servizi\nTotale: 129 voci (Nome, Categoria, Stato)." });
    expect((await indexedPage(sql, scope, { url: "https://x.example/servizi/tutti-i-servizi" }, { max: 70, part: 3 }))?.text).toBe("## Contatti\nUfficio relazioni con il pubblico.");
    expect(await indexedPage(sql, scope, { url: "https://x.example/servizi/tutti-i-servizi" }, { max: 70, part: 4 })).toMatchObject({ text: "", parts: 3 });
  });
});

/**
 * A model that opens the pages named in the question (all in one step) and then answers with what each opening gave:
 * OPENED (a source came back), LIMIT, REFUSED or INVALID. It notes whether read_source_page was offered at all. A question that
 * ends with "!" opens nothing; with " PART0 " it asks for a part that does not exist (0).
 */
class Opener implements ChatModel {
  readonly id = "opener";
  readonly provider = "test";
  readonly model = "opener";
  offered: boolean[] = [];
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    const results = req.messages.flatMap((m) => (m.role === "tool" ? m.results : []));
    const can = !!req.tools?.some((t) => t.name === "read_source_page") && req.toolChoice !== "none";
    if (!results.length) this.offered.push(can);
    const urls = req.question.match(/https?:\/\/[^\s,]+/g) ?? [];
    const part = req.question.includes(" PART0 ") ? { part: 0 } : {};
    if (!results.length && can && urls.length && !/!\s*$/.test(req.question)) {
      for (const [i, url] of urls.entries()) yield { type: "tool_call", call: { id: `tu_${i}`, name: "read_source_page", input: { url, ...part } } };
    } else {
      const said = results.map((r) =>
        r.content.includes("<source ") ? "OPENED" : /at most 3/.test(r.content) ? "LIMIT" : r.content.includes(NOT_A_PAGE) ? "REFUSED" : r.content.includes("Invalid arguments") ? "INVALID" : "OTHER",
      );
      yield { type: "text", text: said.join(",") || "NONE" };
    }
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

describe.skipIf(!DB)("read_source_page in an answer (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  const model = new Opener();
  const ORIGIN = "https://comune.example";
  let widget = "";
  let noSearch = "";
  let assistantId = "";

  const req = (method: string, path: string, o: { token?: string; body?: unknown } = {}) =>
    app.request(path, {
      method,
      headers: { origin: ORIGIN, ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...(o.body !== undefined ? { "content-type": "application/json" } : {}) },
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }), status);
  /** One question as an anonymous visitor of the widget: the answer's text, its tool calls and the run's source count. */
  const ask = async (w: string, content: string) => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId: w, anonymousId: `pages-${Math.random().toString(36).slice(2)}-abcdefghijklmnop` } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content } }), 202);
    for (const end = Date.now() + 60_000; Date.now() < end; ) {
      const run = await json(req("GET", `/v1/runs/${r.run.id}`, { token }));
      if (run.status !== "queued" && run.status !== "running") break;
      await new Promise((ok) => setTimeout(ok, 20));
    }
    const [row] = await sql<{ content: string; tool_calls: { name: string }[] | null; source_count: number; status: string }[]>`
      SELECT m.content, m.tool_calls, r.source_count, r.status FROM runs r JOIN messages m ON m.id = r.assistant_message_id WHERE r.id = ${r.run.id}`;
    return row!;
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(model, ["opener"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Pages");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    const source = async (name: string, access?: string[]) => (await admin("POST", "/sources", { name, type: "manual", ...(access ? { access } : {}) }, 201)).id as string;
    const own = await source("Servizi");
    const staffOnly = await source("Interno", ["staff"]);
    const others = await source("Altro assistente");
    const doc = (src: string, title: string, url: string) =>
      admin("PUT", `/sources/${src}/documents`, { title, url, content: `${title}: the office is open on Tuesday at 8. Results are posted at the office.` }, 200);
    for (const n of [1, 2, 3, 4]) await doc(own, `Office ${n}`, `${ORIGIN}/office-${n}`);
    await doc(staffOnly, "Staff notes", `${ORIGIN}/staff-notes`);
    await doc(others, "Other assistant's page", `${ORIGIN}/other-assistant`);
    // Another organisation's page, at an address of its own.
    const otherTenant = await createTenant(sql, "Altro comune");
    const foreign = await createSource(sql, otherTenant, { name: "Servizi", type: "manual", url: null, access: ["public"], maxPages: 10 });
    await sql`INSERT INTO documents (id, tenant_id, source_id, external_id, title, url, content_hash) VALUES ('doc_foreign', ${otherTenant}, ${foreign.id}, 'f', 'Foreign', ${`${ORIGIN}/foreign`}, 'f')`;
    await sql`INSERT INTO chunks (id, tenant_id, source_id, document_id, ord, heading, content, search_text, access)
      VALUES ('doc_foreign_0', ${otherTenant}, ${foreign.id}, 'doc_foreign', 0, null, 'Foreign office opens on Tuesday at 8.', 'Foreign office opens on Tuesday at 8.', ${["public"]})`;
    const base = { modelAlias: "opener", sourceIds: [own, staffOnly], followUps: false, queryRewrite: false, groundedOnly: true };
    const a = await admin("POST", "/assistants", { name: "pages", ...base }, 201);
    assistantId = a.id;
    widget = (await admin("POST", "/widgets", { assistantId: a.id, name: "pages", allowedOrigins: [ORIGIN] }, 201)).widget.id;
    const b = await admin("POST", "/assistants", { name: "no search", ...base, agenticSearch: false }, 201);
    noSearch = (await admin("POST", "/widgets", { assistantId: b.id, name: "no search", allowedOrigins: [ORIGIN] }, 201)).widget.id;
    await admin("POST", "/assistants", { name: "other", modelAlias: "opener", sourceIds: [others] }, 201);
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("opens only the assistant's own pages the visitor may read, as the search, at most 3 per answer", async () => {
    const own = await ask(widget, `When is the office open? ${ORIGIN}/office-1`);
    expect(own).toMatchObject({ status: "completed", content: "OPENED", tool_calls: [{ name: "read_source_page" }] });
    const refused = await ask(widget, `Office hours? ${ORIGIN}/other-assistant ${ORIGIN}/foreign ${ORIGIN}/staff-notes ${ORIGIN}/not-indexed`);
    expect(refused.content).toBe("REFUSED,REFUSED,REFUSED,REFUSED");
    const four = `When is the office open? ${ORIGIN}/office-1 ${ORIGIN}/office-2 ${ORIGIN}/office-3 ${ORIGIN}/office-4`;
    const capped = await ask(widget, four);
    expect(capped.content).toBe("OPENED,OPENED,OPENED,LIMIT");
    expect(capped.tool_calls?.map((c) => c.name)).toEqual(["read_source_page", "read_source_page", "read_source_page", "read_source_page"]);
    // The pages opened joined the run's sources: the same question's sources without opening, and 3 more.
    const unopened = await ask(widget, `${four} !`);
    expect(unopened.content).toBe("NONE");
    expect(capped.source_count).toBe(unopened.source_count + 3);
  }, 120_000);

  it("is offered only with agentic search", async () => {
    model.offered = [];
    expect((await ask(noSearch, `When is the office open? ${ORIGIN}/office-1`)).content).toBe("NONE");
    expect(model.offered).toEqual([false]);
  }, 60_000);

  it("keeps its name for itself: no action can be called read_source_page", async () => {
    await admin("POST", "/actions", { name: "read_source_page", title: "x", description: "Clashes with a built-in tool", method: "GET", url: "https://api.example/x" }, 400);
  });

  it("reads the same pages in the console's preview, with the access it is asked for", async () => {
    const preview = (question: string, access: string[] = []) => admin("POST", "/assistants/preview", { assistantId, question, access }, 200);
    expect((await preview(`Office? ${ORIGIN}/office-2 ${ORIGIN}/other-assistant ${ORIGIN}/foreign ${ORIGIN}/staff-notes`)).answer).toBe("OPENED,REFUSED,REFUSED,REFUSED");
    expect((await preview(`Staff? ${ORIGIN}/staff-notes`, ["staff"])).answer).toBe("OPENED");
    // Its arguments are checked as in the widget's runs: there is no part 0.
    expect((await preview(`Office? PART0 ${ORIGIN}/office-2`)).answer).toBe("INVALID");
    expect((await ask(widget, `Office? PART0 ${ORIGIN}/office-2`)).content).toBe("INVALID");
  }, 60_000);
});
