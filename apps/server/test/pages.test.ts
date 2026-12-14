/**
 * Whole pages for an answer: the visitor's page and pages opened with open_page. Which forms of an address find a
 * page, the numbering when the visitor's page joins the sources, the opener's limits, and, against Postgres
 * (TEST_DATABASE_URL, whose schema is dropped), that only an indexed page of the assistant's own sources, read with the
 * caller's access, is ever returned.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createSource, createTenant } from "../src/db/store.js";
import { addressForms, indexedPage, pagePassage, type IndexedPage } from "../src/knowledge/pages.js";
import type { SourcePassage } from "../src/models/types.js";
import { pageOpener, visitorPageUse, withoutSubject, withVisitorPage } from "../src/runs/pageTools.js";
import { buildUserTurn } from "../src/runs/prompt.js";

const DB = process.env.TEST_DATABASE_URL;

const passage = (index: number, documentId: string, content: string): SourcePassage => ({
  index,
  documentId,
  title: documentId,
  url: `https://x.example/${documentId}`,
  heading: null,
  content,
});
const page = (documentId: string, text: string, truncated = false): IndexedPage => ({
  documentId,
  title: `Page ${documentId}`,
  url: `https://x.example/${documentId}`,
  text,
  truncated,
  outline: [],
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

  it("refuses what is not an http(s) address", () => {
    expect(addressForms("javascript:alert(1)")).toBeNull();
    expect(addressForms("file:///etc/passwd")).toBeNull();
    expect(addressForms("not a url")).toBeNull();
  });
});

describe("the visitor's page among the sources", () => {
  it("replaces the passages of that page with the whole page, numbered last, and numbers the others from 1", () => {
    const sources = [passage(1, "a", "A one"), passage(2, "p", "P slice"), passage(3, "b", "B one")];
    const n = withVisitorPage(sources, page("p", "P intro\n\nP slice\n\nP end"));
    expect(n).toBe(3);
    expect(sources.map((s) => [s.index, s.documentId])).toEqual([[1, "a"], [2, "b"], [3, "p"]]);
    expect(sources[2]!.content).toBe("P intro\n\nP slice\n\nP end");
    // No heading: the citation shows the page's own title, not words of ours.
    expect(sources[2]!.heading).toBeNull();
  });

  it("keeps a passage of a cut page that the part given does not hold", () => {
    const sources = [passage(1, "p", "P far below"), passage(2, "p", "P start")];
    withVisitorPage(sources, page("p", "P start", true));
    expect(sources.map((s) => s.content)).toEqual(["P far below", "P start\n…"]);
  });

  it("renumbers the copies set aside for a passage with it", () => {
    const withCopy = { ...passage(2, "b", "B"), copies: [{ ...passage(2, "c", "copy of B") }] };
    const sources = [passage(1, "p", "P"), withCopy];
    withVisitorPage(sources, page("p", "P"));
    expect(sources[0]!.index).toBe(1);
    expect(sources[0]!.copies?.[0]!.index).toBe(1);
  });

  it("is given whole only when the search found it, or the question has no subject of its own", () => {
    const visitor = { ...page("p", "P text"), title: "Carta d'identità elettronica" };
    const found = [{ ...passage(1, "a", "Quanti servizi ci sono? Totale 129"), title: "Tutti i servizi" }];
    // Asked from a page about something else (most questions come from a home page): its outline only.
    expect(visitorPageUse(visitor, found, "quanti servizi ci sono?", false)).toBe("outline");
    expect(visitorPageUse(visitor, [], "come si richiede la carta d'identità elettronica?", false)).toBe("outline");
    // The search found a passage of it.
    expect(visitorPageUse(visitor, [...found, passage(2, "p", "P slice")], "quanti servizi ci sono?", false)).toBe("whole");
    // No subject of its own: "what does it cost?" on the page of a service.
    expect(visitorPageUse(visitor, found, "quanto costa?", false)).toBe("whole");
    expect(visitorPageUse(visitor, [], "how do I apply?", false)).toBe("whole");
    // A follow-up takes its subject from the conversation.
    expect(visitorPageUse(visitor, found, "quanto costa?", true)).toBe("outline");
  });

  it("tells a short question that names a page found from one with no subject", () => {
    const mayor = [{ ...passage(1, "s", "Il sindaco riceve il martedì."), title: "Sindaco" }];
    expect(withoutSubject("chi è il sindaco?", mayor)).toBe(false);
    expect(withoutSubject("quanto costa?", mayor)).toBe(true);
    expect(withoutSubject("quanto costa la carta d'identità?", [])).toBe(false);
  });

  it("shows the page's outline in the page context, with or without its text", () => {
    const outline = ["Cos'è", "Quanto costa", "Contatti"];
    const shown = buildUserTurn({ question: "Quanti sono?", sources: [], context: { url: "https://x.example/p", title: "P", outline } as never });
    expect(shown).toMatch(/<page_context>\nurl: https:\/\/x\.example\/p\ntitle: P\noutline: Cos'è · Quanto costa · Contatti\n<\/page_context>/);
    expect(shown).not.toContain("text: source");
  });

  it("keeps an event page's days when it is given whole", () => {
    const p = pagePassage({ ...page("e", "Concerto"), eventStart: "2026-12-20", eventEnd: null }, 1);
    expect(p).toMatchObject({ eventStart: "2026-12-20", eventEnd: null });
    expect(pagePassage(page("x", "Ufficio"), 1)).not.toHaveProperty("eventStart");
  });

  it("is named in the page context by its number", () => {
    const turn = buildUserTurn({ question: "Quanti sono?", sources: [passage(1, "p", "P")], context: { url: "https://x.example/p", title: "P", source: 1 } as never });
    expect(turn).toMatch(/<page_context>\nurl: https:\/\/x\.example\/p\ntitle: P\ntext: source \[1\]\n<\/page_context>/);
  });
});

describe("opening a page", () => {
  it("appends the page as a new numbered source, so earlier numbers stay", async () => {
    const sources = [passage(1, "a", "A")];
    const open = pageOpener(sources, async () => page("list", "Totale: 129 voci"));
    const r = await open("https://x.example/list");
    expect(r.fresh.map((s) => s.index)).toEqual([2]);
    expect(sources.map((s) => s.index)).toEqual([1, 2]);
    expect(r.text).toContain('<source index="2" title="Page list" url="https://x.example/list">');
    expect(r.text).toContain("Totale: 129 voci");
  });

  it("says when a page is already given whole, and adds nothing", async () => {
    const sources = [passage(1, "a", "A")];
    const open = pageOpener(sources, async () => page("list", "L"));
    await open("https://x.example/list");
    const again = await open("https://x.example/list");
    expect(again.fresh).toEqual([]);
    expect(again.text).toContain("already source [2]");
    expect(sources).toHaveLength(2);
  });

  it("opens at most the pages allowed for one answer, and no more sources than fit", async () => {
    const sources: SourcePassage[] = [];
    let n = 0;
    const open = pageOpener(sources, async () => page(`p${++n}`, `text ${n}`), { pages: 2 });
    await open("https://x.example/1");
    await open("https://x.example/2");
    const third = await open("https://x.example/3");
    expect(third.fresh).toEqual([]);
    expect(third.text).toMatch(/at most 2/);
    const full = Array.from({ length: 30 }, (_, i) => passage(i + 1, `d${i}`, "x"));
    const none = await pageOpener(full, async () => page("z", "z"))("https://x.example/z");
    expect(none.fresh).toEqual([]);
    expect(full).toHaveLength(30);
  });

  it("tells the model to use a source's address when the page is not one of the sources", async () => {
    const r = await pageOpener([], async () => null)("https://elsewhere.example/");
    expect(r.fresh).toEqual([]);
    expect(r.text).toMatch(/not a page of this site's sources/);
  });

  it("says that only the first part of a long page fits", async () => {
    const r = await pageOpener([], async () => page("long", "first part", true))("https://x.example/long");
    expect(r.text).toMatch(/Only the first part of this page fits/);
  });
});

describe.skipIf(!DB)("indexed pages in Postgres", () => {
  let sql: Sql;
  let tenant: string;
  let other: string;
  let pub: string;
  let staff: string;
  let foreign: string;

  const insertPage = async (t: string, source: string, id: string, url: string, chunks: { heading: string | null; content: string; access: string[] }[]) => {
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
    foreign = (await src(other, "Servizi", ["public"])).id;
    await insertPage(tenant, pub, "doc_list", "https://x.example/servizi/tutti-i-servizi", [
      { heading: "Tutti i servizi", content: "Totale: 129 voci (Nome, Categoria, Stato).", access: ["public"] },
      { heading: "Tutti i servizi", content: "Carta d'identità | Anagrafe | Servizio attivo", access: ["public"] },
      { heading: "Note interne", content: "Solo per il personale.", access: ["staff"] },
      { heading: "Contatti", content: "Ufficio relazioni con il pubblico.", access: ["public"] },
    ]);
    await insertPage(tenant, staff, "doc_staff", "https://x.example/interno", [{ heading: null, content: "Riservato.", access: ["staff"] }]);
    await insertPage(other, foreign, "doc_foreign", "https://x.example/altro", [{ heading: null, content: "Altro comune.", access: ["public"] }]);
  });

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  it("joins the readable passages in order, each heading once, by any form of the address", async () => {
    const scope = { tenantId: tenant, sourceIds: [pub, staff], access: ["public"] };
    for (const url of ["https://x.example/servizi/tutti-i-servizi", "https://x.example/servizi/tutti-i-servizi/?utm_source=x#top"]) {
      const p = await indexedPage(sql, scope, url);
      expect(p?.documentId).toBe("doc_list");
      expect(p?.text).toBe(
        "## Tutti i servizi\nTotale: 129 voci (Nome, Categoria, Stato).\n\nCarta d'identità | Anagrafe | Servizio attivo\n\n## Contatti\nUfficio relazioni con il pubblico.",
      );
      expect(p?.truncated).toBe(false);
      expect(p?.outline).toEqual(["Tutti i servizi", "Contatti"]);
    }
  });

  it("gives a passage only to whom may read it", async () => {
    const staffScope = { tenantId: tenant, sourceIds: [pub, staff], access: ["public", "staff"] };
    expect((await indexedPage(sql, staffScope, "https://x.example/servizi/tutti-i-servizi"))?.text).toContain("Solo per il personale.");
    // The outline too: a heading only staff may read is not shown to a visitor.
    expect((await indexedPage(sql, staffScope, "https://x.example/servizi/tutti-i-servizi"))?.outline).toContain("Note interne");
    expect((await indexedPage(sql, { ...staffScope, access: ["public"] }, "https://x.example/servizi/tutti-i-servizi"))?.outline).not.toContain("Note interne");
    expect(await indexedPage(sql, { ...staffScope, access: ["public"] }, "https://x.example/interno")).toBeNull();
    expect((await indexedPage(sql, staffScope, "https://x.example/interno"))?.text).toBe("Riservato.");
  });

  it("finds nothing outside the assistant's sources or the tenant", async () => {
    expect(await indexedPage(sql, { tenantId: tenant, sourceIds: [staff], access: ["public"] }, "https://x.example/servizi/tutti-i-servizi")).toBeNull();
    expect(await indexedPage(sql, { tenantId: tenant, sourceIds: [pub, foreign], access: ["public"] }, "https://x.example/altro")).toBeNull();
    expect(await indexedPage(sql, { tenantId: tenant, sourceIds: [pub], access: ["public"] }, "https://x.example/non-indicizzata")).toBeNull();
  });

  it("prefers the exact address, and gives no page for an address without its query when pages differ only by it", async () => {
    await insertPage(tenant, pub, "doc_home", "https://x.example/index.php", [{ heading: null, content: "Home.", access: ["public"] }]);
    await insertPage(tenant, pub, "doc_55", "https://x.example/index.php?id=55", [{ heading: null, content: "Pagina 55.", access: ["public"] }]);
    const scope = { tenantId: tenant, sourceIds: [pub], access: ["public"] };
    expect((await indexedPage(sql, scope, "https://x.example/index.php?id=55"))?.documentId).toBe("doc_55");
    expect((await indexedPage(sql, scope, "https://x.example/index.php"))?.documentId).toBe("doc_home");
    // Another page of the listing is not this one.
    expect(await indexedPage(sql, scope, "https://x.example/servizi/tutti-i-servizi?page=2")).toBeNull();
    // The widget sends origin and path only: on /index.php the visitor may be on any of them.
    expect(await indexedPage(sql, scope, "https://x.example/index.php", undefined, { withoutQuery: true })).toBeNull();
    expect((await indexedPage(sql, scope, "https://x.example/servizi/tutti-i-servizi", undefined, { withoutQuery: true }))?.documentId).toBe("doc_list");
  });

  it("cuts a long page and says so", async () => {
    const p = await indexedPage(sql, { tenantId: tenant, sourceIds: [pub], access: ["public"] }, "https://x.example/servizi/tutti-i-servizi", 40);
    expect(p?.text.length).toBeLessThanOrEqual(40);
    expect(p?.truncated).toBe(true);
    // The outline is of the whole page.
    expect(p?.outline).toEqual(["Tutti i servizi", "Contatti"]);
  });
});
