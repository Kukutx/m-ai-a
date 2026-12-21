/**
 * «How many are there?»: the words that ask it, the totals of the site's lists as one passage, and (with Postgres) the
 * count of each API source's items the caller may read, with the events on now or later and a list read only in part.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createSource, createTenant } from "../src/db/store.js";
import { apiScopeKey } from "../src/knowledge/apiSyncState.js";
import { upsertDocument } from "../src/knowledge/ingest.js";
import { addListTotals, asksHowMany, LIST_TOTALS_ID, listTotals, totalsPassage, type ListTotal } from "../src/knowledge/listings.js";
import { messages } from "../src/i18n/messages.js";
import { createLogger } from "../src/lib/log.js";
import type { SourcePassage } from "../src/models/types.js";
import { knowledgeSearch } from "../src/runs/answer.js";

const DB = process.env.TEST_DATABASE_URL;
const log = createLogger("silent");
const it_ = messages("it").listTotals;

describe("questions that ask how many there are", () => {
  it("are told in the languages the server speaks", () => {
    for (const q of [
      "quanti servizi ci sono?",
      "Quante news ci sono sul sito?",
      "qual è il numero degli eventi?",
      "How many events are there this month?",
      "number of offices",
      "Wie viele Veranstaltungen gibt es?",
      "combien d'événements y a-t-il ?",
      "¿Cuántos servicios hay?",
      "cuantos eventos hay",
      "Quantos serviços existem?",
      "Câte servicii sunt?",
      "Koliko storitev je na voljo?",
      "Скільки подій заплановано?",
      "كم عدد الخدمات؟",
      "イベントは何件ありますか",
      "网站上有多少个服务？",
    ])
      expect(asksHowMany(q), q).toBe(true);
  });

  it("are not prices, opening hours or other questions", () => {
    for (const q of ["quanto costa la carta d'identità?", "Combien coûte le permis ?", "How much does the permit cost?", "orari dell'anagrafe", "chi è il sindaco?", "", null, undefined])
      expect(asksHowMany(q), String(q)).toBe(false);
  });
});

describe("the lists' totals as a passage", () => {
  const services: ListTotal = { sourceId: "s1", name: "Servizi", description: "Servizi comunali: a chi sono rivolti, cosa serve, costi.", items: 129, current: null, atLeast: false };
  const events: ListTotal = { sourceId: "s2", name: "Eventi", description: "Eventi", items: 51, current: 12, atLeast: false };
  const news: ListTotal = { sourceId: "s3", name: "Notizie", description: "x".repeat(400), items: 5000, current: null, atLeast: true };

  it("names each list with what it holds and its count, in the site's language", () => {
    const p = totalsPassage([services, events, news], it_)!;
    expect(p).toMatchObject({ documentId: LIST_TOTALS_ID, title: "Elenchi del sito", url: null, heading: null });
    const lines = p.content.split("\n");
    expect(lines[0]).toBe(it_.intro);
    expect(lines[1]).toBe("- Servizi (Servizi comunali: a chi sono rivolti, cosa serve, costi.): 129");
    // A description that only repeats the name is left out; an event list says how many are on now or later.
    expect(lines[2]).toBe("- Eventi: 51, di cui 12 in corso o in programma da oggi");
    // A long description is cut; a list read in part is «at least».
    expect(lines[3]).toMatch(/^- Notizie \(x{100,160}…\): almeno 5000$/);
    expect(totalsPassage([services], messages("en").listTotals)!.title).toBe("The site's lists");
  });

  it("is none without lists", () => {
    expect(totalsPassage([], it_)).toBeNull();
  });

  it("is added once, numbered after the sources, only when the question asks how many", async () => {
    let loads = 0;
    const load = async () => {
      loads++;
      return totalsPassage([services], it_);
    };
    const sources: SourcePassage[] = [{ index: 1, documentId: "d1", title: "Servizi", url: null, heading: null, content: "Elenco dei servizi." }];
    expect(await addListTotals(sources, ["orari dell'anagrafe"], load)).toBeNull();
    expect(loads).toBe(0);
    const added = await addListTotals(sources, ["e i servizi?", "quanti servizi ci sono"], load);
    expect(added).toMatchObject({ index: 2, documentId: LIST_TOTALS_ID });
    expect(sources.map((s) => s.index)).toEqual([1, 2]);
    // Asked again in the same answer (a search for how many): not again.
    expect(await addListTotals(sources, ["quanti servizi ci sono?"], load)).toBeNull();
    expect(loads).toBe(1);
    // No lists: nothing added.
    const none: SourcePassage[] = [];
    expect(await addListTotals(none, ["quanti eventi ci sono?"], async () => null)).toBeNull();
    expect(none).toEqual([]);
  });

  it("comes with a search for how many there are, after the passages it finds, once per answer", async () => {
    const sources: SourcePassage[] = [];
    const found = (q: string): SourcePassage[] => [{ index: 0, chunkId: `c-${q}`, documentId: `d-${q}`, title: `Pagina ${q}`, url: null, heading: null, content: `Testo su ${q}.` }];
    const search = knowledgeSearch(sources, async (q) => found(q), { totals: async () => totalsPassage([services, events], it_) });
    const first = await search("servizi comunali");
    expect(first.fresh.map((s) => s.documentId)).toEqual(["d-servizi comunali"]);
    const second = await search("quanti eventi ci sono");
    expect(second.fresh.map((s) => [s.index, s.documentId])).toEqual([
      [2, "d-quanti eventi ci sono"],
      [3, LIST_TOTALS_ID],
    ]);
    expect(second.text).toContain('<source index="3" title="Elenchi del sito">');
    expect(second.text).toContain("- Eventi: 51, di cui 12 in corso o in programma da oggi");
    const third = await search("quante notizie");
    expect(third.fresh.map((s) => s.documentId)).toEqual(["d-quante notizie"]);
    expect(sources.filter((s) => s.documentId === LIST_TOTALS_ID)).toHaveLength(1);
  });
});

describe.skipIf(!DB)("the lists' totals (postgres)", () => {
  let sql: Sql;
  let tenant: string;
  let services: string;
  let events: string;
  let internal: string;
  let pages: string;
  let otherSource: string;
  const deps = () => ({ sql, log, embeddings: null, allowPrivate: true });
  const put = (source: string, access: string[], externalId: string, title: string, eventStart?: string | null, eventEnd?: string | null, tenantId = tenant) =>
    upsertDocument(deps(), { id: source, tenant_id: tenantId, access }, { externalId, title, url: `https://example.com/${externalId}`, content: `${title}. Informazioni.`, eventStart, eventEnd });
  const api = (name: string, access: string[], description: string | null = null, tenantId = tenant) =>
    createSource(sql, tenantId, { name, type: "api", description, url: `https://example.com/api/${name.toLowerCase()}`, access, maxPages: 100 }).then((s) => s.id);

  beforeAll(async () => {
    sql = createSql(DB!, 3);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    tenant = await createTenant(sql, "Comune");
    const other = await createTenant(sql, "Altro comune");
    services = await api("Servizi", ["public"], "Servizi comunali: a chi sono rivolti, cosa serve, costi.");
    events = await api("Eventi", ["public"]);
    internal = await api("Circolari", ["staff"]);
    pages = (await createSource(sql, tenant, { name: "Pagine", type: "manual", url: null, access: ["public"], maxPages: 100 })).id;
    otherSource = await api("Servizi", ["public"], null, other);
    for (let i = 1; i <= 7; i++) await put(services, ["public"], `s${i}`, `Servizio ${i}`);
    await put(events, ["public"], "e1", "Mercatino", "2026-12-12");
    await put(events, ["public"], "e2", "Concerto", "2026-12-21");
    await put(events, ["public"], "e3", "Mostra", "2026-12-01", "2027-01-10");
    await put(events, ["public"], "e4", "Capodanno", "2026-12-31", "2027-01-01");
    await put(events, ["public"], "e5", "Pagina degli eventi");
    await put(internal, ["staff"], "c1", "Circolare");
    // Pages of a website or of a manual source are not a list's items.
    await put(pages, ["public"], "p1", "Pagina");
    await put(otherSource, ["public"], "o1", "Servizio di un altro comune", null, null, other);
  });

  afterAll(async () => {
    await sql?.end();
  });

  const totals = (access = ["public"], sourceIds = [services, events, internal, pages]) => listTotals(sql, { tenantId: tenant, sourceIds, access }, "2026-12-21");

  it("counts each API list's items the caller may read, by name, with the events on now or later", async () => {
    expect(await totals()).toEqual([
      { sourceId: events, name: "Eventi", description: "", items: 5, current: 3, atLeast: false },
      { sourceId: services, name: "Servizi", description: "Servizi comunali: a chi sono rivolti, cosa serve, costi.", items: 7, current: null, atLeast: false },
    ]);
  });

  it("counts a list only staff may read for staff, and only the assistant's own sources", async () => {
    const staff = await totals(["public", "staff"]);
    expect(staff.map((t) => [t.name, t.items])).toEqual([
      ["Circolari", 1],
      ["Eventi", 5],
      ["Servizi", 7],
    ]);
    expect((await totals(["public"], [services])).map((t) => t.name)).toEqual(["Servizi"]);
    expect(await totals(["public"], [])).toEqual([]);
    expect(await totals([], [services])).toEqual([]);
    // Another organisation's source, even if named, is not counted.
    expect(await totals(["public"], [otherSource])).toEqual([]);
  });

  it("says «at least» for a list whose last read stopped at the source's limit", async () => {
    const [row] = await sql<{ url: string; config: unknown; max_pages: number }[]>`SELECT url, config, max_pages FROM knowledge_sources WHERE id = ${services}`;
    const partial = { scope: apiScopeKey(row as never), notes: [{ code: "page_limit", params: { limit: 100 } }] };
    await sql`UPDATE knowledge_sources SET status = 'succeeded', sync_state = ${sql.json({ partial } as never)} WHERE id = ${services}`;
    expect((await totals(["public"], [services]))[0]).toMatchObject({ items: 7, atLeast: true });
    // Read again in full: an exact count.
    await sql`UPDATE knowledge_sources SET sync_state = ${sql.json({} as never)} WHERE id = ${services}`;
    expect((await totals(["public"], [services]))[0]).toMatchObject({ items: 7, atLeast: false });
  });
});
