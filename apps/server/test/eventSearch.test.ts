/**
 * Events by period: the days read from an API field and from schema.org markup, the search tool's list and count, and
 * (with Postgres) the stored days and the query that lists and counts the events of a period.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderItem, storedSettings, type ApiReadConfig } from "../src/knowledge/connectors/jsonApi.js";
import { ApiSourceConfig } from "@m-ai-a/protocol";
import { extractPage } from "../src/knowledge/html.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createSource, createTenant } from "../src/db/store.js";
import { organizationTimeZone, upsertDocument } from "../src/knowledge/ingest.js";
import { eventsInRange, type PeriodEvents } from "../src/knowledge/retrieve.js";
import { createLogger } from "../src/lib/log.js";
import type { SourcePassage } from "../src/models/types.js";
import { INVALID_PERIOD, knowledgeSearch, periodOf } from "../src/runs/answer.js";
import { citedAnswer, sourcesBlock } from "../src/runs/prompt.js";
import { searchToolDef } from "../src/runs/tools.js";

const DB = process.env.TEST_DATABASE_URL;
const log = createLogger(process.env.TEST_LOG ?? "silent");

describe("event days at indexing", () => {
  const cfg: ApiReadConfig = {
    itemsPath: "",
    fields: { id: "nid", title: "title", body: "body", published: "created", eventDate: "field_date_news" },
    bodyFormat: "text",
    pagination: { type: "none" },
  };

  it("reads an API item's event field, with the item's publication for a date without a year", async () => {
    const item = { nid: "1", title: "Natale in Jazz", body: "Concerto", created: "2026-12-11T12:06:00+0100", field_date_news: "Sab, Dic 19 2026 - Dom, Dic 20 2026, All day" };
    expect((await renderItem(item, cfg, "https://example.com/api")).doc).toMatchObject({ eventStart: "2026-12-19", eventEnd: "2026-12-20" });
    const yearless = await renderItem({ ...item, field_date_news: "domenica 20 dicembre" }, cfg, "https://example.com/api");
    expect(yearless.doc).toMatchObject({ eventStart: "2026-12-20", eventEnd: null });
    // A separate end field, and an item whose field holds no date.
    const split = await renderItem({ ...item, start: "2026-12-27T10:00:00Z", end: "2026-12-28" }, { ...cfg, fields: { ...cfg.fields, eventDate: "start", eventEnd: "end" } }, "https://example.com/api");
    expect(split.doc).toMatchObject({ eventStart: "2026-12-27", eventEnd: "2026-12-28" });
    const none = await renderItem({ ...item, field_date_news: "Da definire" }, cfg, "https://example.com/api");
    expect(none.doc).not.toHaveProperty("eventStart");
    // A UTC moment is a day of the organization's time zone.
    const utc = { ...item, start: "2026-12-19T23:00:00.000Z" };
    const zoned = { ...cfg, fields: { ...cfg.fields, eventDate: "start" }, timeZone: "Europe/Rome" };
    expect((await renderItem(utc, zoned, "https://example.com/api")).doc).toMatchObject({ eventStart: "2026-12-20", eventEnd: null });
    // Without the field mapped, documents are as before.
    const plain = await renderItem(item, { ...cfg, fields: { id: "nid", title: "title", body: "body" } }, "https://example.com/api");
    expect(plain.doc).not.toHaveProperty("eventStart");
  });

  it("keeps the page of all events in the source's settings", () => {
    const config = ApiSourceConfig.parse({ fields: { title: "title", body: "body", eventDate: "start" }, eventsUrl: "https://example.com/eventi" });
    expect(storedSettings(config, [])).toMatchObject({ eventsUrl: "https://example.com/eventi" });
    expect(storedSettings(ApiSourceConfig.parse({ fields: { title: "title", body: "body" } }), [])).not.toHaveProperty("eventsUrl");
    expect(ApiSourceConfig.safeParse({ fields: { title: "title", body: "body" }, eventsUrl: "javascript:alert(1)" }).success).toBe(false);
  });

  it("reads one event's days from a page's schema.org markup, and none from a page with several", () => {
    const page = (head: string, body = "<p>Concerto di Natale in piazza.</p>") => extractPage(`<html><head>${head}</head><body><main>${body}</main></body></html>`, "https://example.com/e");
    const ld = (o: unknown) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
    expect(page(ld({ "@context": "https://schema.org", "@type": "MusicEvent", startDate: "2026-12-20T18:00:00+01:00", endDate: "2026-12-20T20:00:00+01:00" }))).toMatchObject({
      eventStart: "2026-12-20",
      eventEnd: null,
    });
    expect(page(ld({ "@graph": [{ "@type": "WebPage" }, { "@type": "schema:Event", startDate: "2026-12-19", endDate: "2026-12-21" }] }))).toMatchObject({
      eventStart: "2026-12-19",
      eventEnd: "2026-12-21",
    });
    // A calendar page with several events is not one of them.
    expect(page(ld([{ "@type": "Event", startDate: "2026-12-19" }, { "@type": "Event", startDate: "2026-12-27" }]))).toMatchObject({ eventStart: null, eventEnd: null });
    expect(page("", `<div itemscope itemtype="https://schema.org/Event"><h1>Natale con Dickens</h1><time itemprop="startDate" datetime="2026-12-27T16:00">27 dicembre</time></div>`)).toMatchObject({
      eventStart: "2026-12-27",
    });
    expect(page("", `<div class="h-event"><time class="dt-start" datetime="2026-12-19">19</time><time class="dt-end" datetime="2026-12-20">20</time></div>`)).toMatchObject({
      eventStart: "2026-12-19",
      eventEnd: "2026-12-20",
    });
    // A date only in the text is not read.
    expect(page("", "<h2>Quando</h2><p>20 Dic/26</p>")).toMatchObject({ eventStart: null, eventEnd: null });
  });
});

describe("the search tool by period", () => {
  const event = (id: string, title: string, start: string, end: string | null = null): SourcePassage => ({
    index: 0,
    chunkId: `chk_${id}`,
    documentId: `doc_${id}`,
    title,
    url: `https://example.com/${id}`,
    heading: null,
    content: `${title}: programma.`,
    eventStart: start,
    eventEnd: end,
  });
  const now = { date: new Date("2026-12-14T10:00:00+01:00"), timeZone: "Europe/Rome" };
  const nothing = async () => [] as SourcePassage[];

  it("offers from and to as days", () => {
    const props = (searchToolDef.parameters as { properties: Record<string, { pattern?: string }> }).properties;
    expect(Object.keys(props)).toEqual(["query", "from", "to"]);
    expect(new RegExp(props.from!.pattern!).test("2026-12-20")).toBe(true);
    expect(periodOf({ query: "eventi" })).toBeNull();
    expect(periodOf({ query: "eventi", from: "2026-12-14", to: "2027-01-13" })).toEqual({ from: "2026-12-14", to: "2027-01-13" });
    expect(periodOf({ query: "eventi", from: "dicembre" })).toBe("invalid");
    expect(INVALID_PERIOD).toMatch(/YYYY-MM-DD/);
  });

  it("lists every event of the period in date order with their count, keeping the numbers of passages already given", async () => {
    const given = [{ ...event("b", "Natale in Jazz", "2026-12-20"), index: 1 }];
    const sources: SourcePassage[] = [...given];
    const asked: unknown[] = [];
    const listed: PeriodEvents = {
      total: 3,
      events: [event("a", "Esposizione di opere di artigianato", "2026-12-19"), event("b", "Natale in Jazz", "2026-12-20"), event("c", "Natale con Dickens", "2026-12-27", "2026-12-28")],
    };
    const search = knowledgeSearch(sources, nothing, { now, period: async (p) => (asked.push(p), listed) });
    const r = await search("eventi", { from: "2026-12-14", to: "2027-01-12" });
    expect(asked).toEqual([{ from: "2026-12-14", to: "2027-01-12" }]);
    expect(r.text).toContain("from 2026-12-14 to 2027-01-12");
    expect(r.text).toContain("3 in all. In date order:");
    expect(r.text).toContain("- [2] Esposizione di opere di artigianato: 2026-12-19 (starts in 5 days)");
    expect(r.text).toContain("- [1] Natale in Jazz: 2026-12-20 (starts in 6 days)");
    expect(r.text).toContain("- [3] Natale con Dickens: 2026-12-27 to 2026-12-28 (starts in 13 days)");
    // New passages join the sources under new numbers, with their days for the model.
    expect(r.fresh.map((x) => [x.index, x.documentId])).toEqual([
      [2, "doc_a"],
      [3, "doc_c"],
    ]);
    expect(sources).toHaveLength(3);
    expect(r.text).toContain('event_start="2026-12-27" event_start_when="in 13 days" event_end="2026-12-28"');
  });

  it("says how many there are when not all fit, and lists the rest without a passage", async () => {
    const sources: SourcePassage[] = [];
    const events = Array.from({ length: 4 }, (_, i) => event(String(i), `Evento ${i}`, `2026-12-${20 + i}`));
    const search = knowledgeSearch(sources, nothing, { max: 2, period: async () => ({ total: 9, events }) });
    const r = await search("eventi", { from: "2026-12-01", to: "2026-12-31" });
    expect(r.text).toContain("9 in all, the first 4 by date below");
    expect(r.text).toContain("- [1] Evento 0: 2026-12-20");
    expect(r.text).toContain("- Evento 2 (https://example.com/2): 2026-12-22");
    expect(r.text).toContain("Say that there are 9 and that these are the first 4");
    expect(r.fresh).toHaveLength(2);
    // With the page of all events set on the source: the visitor gets it.
    const linked = knowledgeSearch([], nothing, { period: async () => ({ total: 9, events, pages: ["https://example.com/eventi"] }) });
    expect((await linked("eventi", { from: "2026-12-01", to: "2026-12-31" })).text).toContain(
      "Say that there are 9, that these are the first 4, and give the page that lists them all: https://example.com/eventi",
    );
    // All listed: no such line.
    const all = knowledgeSearch([], nothing, { period: async () => ({ total: 4, events, pages: ["https://example.com/eventi"] }) });
    expect((await all("eventi", { from: "2026-12-01", to: "2026-12-31" })).text).not.toMatch(/Say that there are|example\.com\/eventi/);
  });

  it("says when no document is dated in the period, and asks for a keyword search too", async () => {
    const search = knowledgeSearch([], nothing, { period: async () => ({ total: 0, events: [] }) });
    const r = await search("eventi", { from: "2026-12-27", to: "2026-12-27" });
    expect(r.text).toMatch(/^No document states an event date on 2026-12-27\. .*search by keywords/);
    // A count stays the one of the query, also when keyword results add events.
    expect(r.text).toContain("give this count as the number of events with a stated date, never one you add up yourself");
    expect(r.fresh).toEqual([]);
  });

  it("searches as before without a period", async () => {
    const found = [{ ...event("x", "Ufficio anagrafe", "2026-12-20"), eventStart: null, eventEnd: null }];
    let listed = 0;
    const search = knowledgeSearch([], async () => found, {
      period: async () => {
        listed++;
        return { total: 0, events: [] };
      },
    });
    const r = await search("anagrafe");
    expect(listed).toBe(0);
    expect(r.fresh).toHaveLength(1);
    expect(r.text).not.toContain("event_start");
  });

  it("shows the event days of any passage", () => {
    expect(sourcesBlock([{ ...event("c", "Natale con Dickens", "2026-12-27"), index: 1 }], now)).toContain('event_start="2026-12-27" event_start_when="in 13 days"');
    expect(sourcesBlock([{ ...event("c", "Natale con Dickens", "2026-12-27"), index: 1, eventStart: null }], now)).not.toContain("event_start");
  });
});

describe.skipIf(!DB)("events of a period (postgres)", () => {
  let sql: Sql;
  let tenant: string;
  let other: string;
  let api: string;
  let pages: string;
  let staff: string;
  const deps = () => ({ sql, log, embeddings: null, allowPrivate: true });
  const put = (source: string, access: string[], externalId: string, title: string, eventStart?: string | null, eventEnd?: string | null) =>
    upsertDocument(deps(), { id: source, tenant_id: tenant, access }, { externalId, title, url: externalId.startsWith("https:") ? externalId : `https://example.com/${externalId}`, content: `${title}. Programma e informazioni.`, eventStart, eventEnd });
  const list = (from: string, to: string, access = ["public"], sourceIds = [api, pages], max?: number) => eventsInRange(sql, { tenantId: tenant, sourceIds, access }, { from, to }, max);
  const titles = (r: PeriodEvents) => r.events.map((e) => e.title);

  beforeAll(async () => {
    sql = createSql(DB!, 3);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    tenant = await createTenant(sql, "Comune");
    other = await createTenant(sql, "Altro comune");
    api = (await createSource(sql, tenant, { name: "Eventi", type: "manual", url: null, access: ["public"], maxPages: 100 })).id;
    pages = (await createSource(sql, tenant, { name: "Pagine", type: "manual", url: null, access: ["public"], maxPages: 100 })).id;
    staff = (await createSource(sql, tenant, { name: "Interno", type: "manual", url: null, access: ["staff"], maxPages: 100 })).id;
    await put(api, ["public"], "e1", "Esposizione di opere di artigianato", "2026-12-12");
    await put(api, ["public"], "e2", "Esposizione di opere di artigianato", "2026-12-19");
    await put(api, ["public"], "e3", "Natale in Jazz", "2026-12-20");
    await put(api, ["public"], "e4", "Natale con Dickens", "2026-12-27");
    await put(api, ["public"], "e5", "Portale Digital City - Restyling Demo", "2026-09-18", "2029-09-18");
    await put(api, ["public"], "e6", "Capodanno", "2026-12-31", "2027-01-01");
    // The same event as a page of another source: counted once.
    await put(pages, ["public"], "https://example.com/natale-in-jazz", "Natale in Jazz", "2026-12-20");
    // Pages without event days are never listed.
    await put(pages, ["public"], "https://example.com/ufficio", "Ufficio anagrafe");
    await put(staff, ["staff"], "s1", "Cena del personale", "2026-12-18");
    const otherSource = (await createSource(sql, other, { name: "Eventi", type: "manual", url: null, access: ["public"], maxPages: 100 })).id;
    await upsertDocument(deps(), { id: otherSource, tenant_id: other, access: ["public"] }, { externalId: "x", title: "Evento di un altro comune", url: null, content: "Altro comune, evento.", eventStart: "2026-12-20" });
  });

  afterAll(async () => {
    await sql?.end();
  });

  it("lists the events of the next 30 days in date order, edges included, and counts each event once", async () => {
    const r = await list("2026-12-14", "2027-01-12");
    expect(titles(r)).toEqual(["Portale Digital City - Restyling Demo", "Esposizione di opere di artigianato", "Natale in Jazz", "Natale con Dickens", "Capodanno"]);
    expect(r.total).toBe(5);
    expect(r.events[1]).toMatchObject({ eventStart: "2026-12-19", eventEnd: null, documentId: expect.any(String), chunkId: expect.any(String), content: expect.stringContaining("Programma") });
    // One day: the first and last day of the period are the same.
    expect(titles(await list("2026-12-27", "2026-12-27"))).toEqual(["Portale Digital City - Restyling Demo", "Natale con Dickens"]);
    expect(titles(await list("2026-12-21", "2026-12-26"))).toEqual(["Portale Digital City - Restyling Demo"]);
    // An event over the new year is in both years.
    expect(titles(await list("2027-01-01", "2027-01-31"))).toEqual(["Portale Digital City - Restyling Demo", "Capodanno"]);
  });

  it("counts all the events of a year beyond those it lists, and gives the page of all events when a source sets one", async () => {
    const r = await list("2026-01-01", "2026-12-31", ["public"], [api, pages], 2);
    expect(r.total).toBe(6);
    expect(titles(r)).toEqual(["Portale Digital City - Restyling Demo", "Esposizione di opere di artigianato"]);
    expect(r.pages).toBeUndefined();
    await sql`UPDATE knowledge_sources SET config = ${sql.json({ eventsUrl: "https://example.com/eventi" })} WHERE id = ${api}`;
    try {
      expect((await list("2026-01-01", "2026-12-31", ["public"], [api, pages], 2)).pages).toEqual(["https://example.com/eventi"]);
      // All listed: none needed.
      expect((await list("2026-01-01", "2026-12-31", ["public"], [api, pages])).pages).toBeUndefined();
      // Only the assistant's own sources count.
      const others = await list("2026-01-01", "2026-12-31", ["public", "staff"], [pages, staff], 1);
      expect(others.total).toBe(2);
      expect(others.pages).toBeUndefined();
    } finally {
      await sql`UPDATE knowledge_sources SET config = NULL WHERE id = ${api}`;
    }
  });

  it("takes the organization's time zone from its assistants, those using the source first", async () => {
    expect(await organizationTimeZone(sql, tenant, api)).toBeNull();
    const add = (id: string, tz: string | null, sources: string[]) =>
      sql`INSERT INTO assistants (id, tenant_id, name, greeting, source_ids, style) VALUES (${id}, ${tenant}, ${id}, 'Ciao', ${sources}, ${sql.json(tz ? { timeZone: tz } : {})})`;
    await add("ast_tz1", "Europe/Rome", [api]);
    await add("ast_tz2", "America/New_York", [pages]);
    await add("ast_tz3", "America/New_York", [pages]);
    await add("ast_tz4", null, [api]);
    try {
      expect(await organizationTimeZone(sql, tenant, api)).toBe("Europe/Rome");
      expect(await organizationTimeZone(sql, tenant, pages)).toBe("America/New_York");
      expect(await organizationTimeZone(sql, tenant)).toBe("America/New_York");
      expect(await organizationTimeZone(sql, other, api)).toBeNull();
    } finally {
      await sql`DELETE FROM assistants WHERE id LIKE 'ast_tz%'`;
    }
  });

  it("keeps to the caller's access, the assistant's sources and the tenant", async () => {
    // A source the assistant uses but the visitor may not read.
    expect(await list("2026-12-18", "2026-12-18", ["public"], [api, staff])).toMatchObject({ total: 1, events: [{ title: "Portale Digital City - Restyling Demo" }] });
    expect(titles(await list("2026-12-18", "2026-12-18", ["public", "staff"], [api, staff]))).toEqual(["Portale Digital City - Restyling Demo", "Cena del personale"]);
    expect(titles(await list("2026-12-18", "2026-12-18"))).toEqual(["Portale Digital City - Restyling Demo"]);
    expect((await list("2026-12-20", "2026-12-20", ["public"], [pages])).events.map((e) => e.url)).toEqual(["https://example.com/natale-in-jazz"]);
    expect(await list("2026-12-20", "2026-12-20", ["public"], [])).toEqual({ total: 0, events: [] });
  });

  it("cites two events of one source that link to one calendar page under their own numbers", async () => {
    const calendar = (await createSource(sql, tenant, { name: "Calendario", type: "manual", url: null, access: ["public"], maxPages: 100 })).id;
    for (const [externalId, title] of [["c1", "Mostra di fotografia"], ["c2", "Concerto di primavera"]] as const) {
      await upsertDocument(deps(), { id: calendar, tenant_id: tenant, access: ["public"] }, { externalId, title, url: "https://example.com/calendario", content: `${title}. Programma e informazioni.`, eventStart: "2027-03-20" });
    }
    const sources: SourcePassage[] = [];
    const search = knowledgeSearch(sources, async () => [], { period: (p) => eventsInRange(sql, { tenantId: tenant, sourceIds: [calendar], access: ["public"] }, p) });
    await search("eventi", { from: "2027-03-20", to: "2027-03-20" });
    expect(sources.map((s) => [s.index, s.title])).toEqual([
      [1, "Mostra di fotografia"],
      [2, "Concerto di primavera"],
    ]);
    const r = citedAnswer("Sabato apre la mostra [1] e c'è il concerto [2].", sources);
    expect(r.text).toBe("Sabato apre la mostra [1] e c'è il concerto [2].");
    expect(r.citations.map((c) => [c.index, c.title])).toEqual([
      [1, "Mostra di fotografia"],
      [2, "Concerto di primavera"],
    ]);
    // The list says which source each event is in.
    expect(sources.map((s) => s.sourceId)).toEqual([calendar, calendar]);
  });

  it("updates the days of an unchanged document without splitting it again, and forgets them when the source drops them", async () => {
    const before = await sql<{ id: string }[]>`SELECT c.id FROM chunks c JOIN documents d ON d.id = c.document_id WHERE d.external_id = 'e4'`;
    const moved = await put(api, ["public"], "e4", "Natale con Dickens", "2026-12-28");
    expect(moved.changed).toBe(false);
    const after = await sql<{ id: string }[]>`SELECT c.id FROM chunks c JOIN documents d ON d.id = c.document_id WHERE d.external_id = 'e4'`;
    expect(after).toEqual(before);
    expect(titles(await list("2026-12-27", "2026-12-27"))).toEqual(["Portale Digital City - Restyling Demo"]);
    await put(api, ["public"], "e4", "Natale con Dickens", null);
    expect(titles(await list("2026-12-28", "2026-12-28"))).toEqual(["Portale Digital City - Restyling Demo"]);
    // An end without a start is not stored.
    await put(api, ["public"], "e4", "Natale con Dickens", null, "2026-12-29");
    const [row] = await sql<{ event_start: string | null; event_end: string | null }[]>`SELECT event_start, event_end FROM documents WHERE external_id = 'e4'`;
    expect(row).toEqual({ event_start: null, event_end: null });
  });
});
