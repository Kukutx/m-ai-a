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
import { addListTotals, asksHowMany, countOf, LIST_TOTALS_ID, listTotals, totalsPassage, withoutListTotals, type ListTotal } from "../src/knowledge/listings.js";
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
      "Qual è il totale dei servizi?",
      "Totale degli eventi in programma?",
      "How many events are there this month?",
      "number of offices",
      "Wie viele Veranstaltungen gibt es?",
      "Wie viel Veranstaltungen gibt es?",
      "combien d'événements y a-t-il ?",
      "Combien y a-t-il d'événements ?",
      "Quel est le nombre de services ?",
      "¿Cuántos servicios hay?",
      "cuantos eventos hay",
      "Quantos serviços existem?",
      "Câte servicii sunt?",
      "Câți angajați sunt?",
      "Câţi angajaţi sunt?",
      "Care este numărul de evenimente?",
      "Koliko storitev je na voljo?",
      "Sa ngjarje ka në qytet?",
      "Sa shërbime janë?",
      "Numri i shërbimeve?",
      "Скільки подій заплановано?",
      "كم عدد الخدمات؟",
      "كم خدمة لديكم؟",
      "イベントは何件ありますか",
      "職員は何人いますか",
      "网站上有多少个服务？",
      "总共有多少个活动？",
      "图书馆有几家？",
      "有几种证件？",
      "What is the number of the libraries in the city?",
      "Wie viele Bibliotheken gibt es?",
      "How many male doctors are there?",
    ])
      expect(asksHowMany(q), q).toBe(true);
  });

  it("are not prices, durations, ages, phone or file numbers, or other questions", () => {
    for (const q of [
      "quanto costa la carta d'identità?",
      "Quanti anni bisogna avere per votare?",
      "qual è il numero di telefono dell'anagrafe?",
      "Combien coûte le permis ?",
      "combien de temps faut-il ?",
      "How much does the permit cost?",
      "How many days does it take?",
      "What is the phone number of the registry office?",
      "¿Cuál es el número de teléfono del ayuntamiento?",
      "¿Cuál es el nombre del alcalde?",
      "¿Cuántos días tarda?",
      "Qual é o número do protocolo?",
      "Wie viel kostet der Reisepass?",
      "Wieviel kostet der Ausweis?",
      "Cât costă pașaportul?",
      "numărul de telefon al primăriei",
      "Koliko stane potni list?",
      "Sa kushton pasaporta?",
      "Numri i telefonit të zyrës?",
      "Скільки коштує паспорт?",
      "كم سعر جواز السفر؟",
      "هل يمكنكم مساعدتي؟",
      "护照多少钱？",
      "电话号码是多少？",
      "办护照收费多少？",
      "要交多少？",
      "手机号多少？",
      "Wie viel beträgt die Gebühr?",
      "Wie viel bezahle ich für den Pass?",
      "Koliko je ura?",
      "numero di cell dell'anagrafe?",
      "What is the number of the registry office?",
      "Qual è il totale del pagamento TARI?",
      "إجمالي الرسوم",
      "¿Cuál es el número de DNI?",
      "Quante volte posso rinnovare il permesso?",
      "How many times can I renew it?",
      "Wie viele Stunden ist das Amt geöffnet?",
      "Wie viele Male kann ich verlängern?",
      "Qual è il totale delle multe da pagare?",
      "Qual è il totale delle sanzioni?",
      "What is the number of the town hall?",
      "What is the number of my case?",
      "What is the number of the municipality?",
      "What is the number of the mayor's office?",
      "What is the number of the hospital?",
      "orari dell'anagrafe",
      "chi è il sindaco?",
      "",
      null,
      undefined,
    ])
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

describe("what a list's stored items can say", () => {
  const source = { type: "api", url: "https://example.com/api/eventi", config: { itemsPath: "items" }, max_pages: 100 };
  const scope = apiScopeKey(source as never);
  const row = (sync_state: unknown, held: number, items = held) => ({ ...source, sync_state, held, items }) as Parameters<typeof countOf>[0];
  const limitNote = (limit: number, at = scope) => ({ partial: { scope: at, notes: [{ code: "page_limit", params: { limit } }] } });

  it("is exact when the last complete read used these settings and the source holds what it listed", () => {
    expect(countOf(row({ goodItems: 51, scope }, 51))).toEqual({ items: 51, atLeast: false });
    // Copies of one event counted once: fewer items than documents.
    expect(countOf(row({ goodItems: 51, scope }, 51, 49))).toEqual({ items: 49, atLeast: false });
  });

  it("is «at least» when the last read stopped at the limit, whatever the source's status, or stored fewer than it listed", () => {
    expect(countOf(row(limitNote(100), 100))).toEqual({ items: 100, atLeast: true });
    // Items of earlier reads not removed since (a read in part removes nothing): never more than the limit read.
    expect(countOf(row({ ...limitNote(100), goodItems: 40, scope }, 130))).toEqual({ items: 100, atLeast: true });
    expect(countOf(row({ goodItems: 51, scope }, 50))).toEqual({ items: 50, atLeast: true });
  });

  it("says nothing when the stored items may not be the list", () => {
    // Never read in full (a first read stopped by a page error records nothing).
    expect(countOf(row(null, 37))).toBeNull();
    expect(countOf(row({}, 37))).toBeNull();
    // Read with other settings or another limit: the documents are those of the old ones.
    expect(countOf(row({ goodItems: 100, scope: "other" }, 100))).toBeNull();
    expect(countOf({ ...row({ goodItems: 100, scope }, 100), max_pages: 500 })).toBeNull();
    expect(countOf({ ...row(limitNote(100), 100), max_pages: 500 })).toBeNull();
    // More documents than the last complete read listed: added by a sync under way or one that failed.
    expect(countOf(row({ goodItems: 51, scope }, 53))).toBeNull();
    // Read in part for another reason, or a shorter list refused (the documents are the old, longer list).
    expect(countOf(row({ goodItems: 51, scope, partial: { scope, notes: [{ code: "pages_unread", params: { count: 3 } }] } }, 51))).toBeNull();
    const refused = { items: 2, lastComplete: 51, held: false, toRemove: 49, titles: ["A"], scope, digest: "d" };
    expect(countOf(row({ goodItems: 51, scope, refused }, 51))).toBeNull();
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
  /** What the sync state says after a read: complete (it removed what was gone) with `goodItems`, or stopped at the limit. */
  const read = async (source: string, state: { goodItems?: number; limit?: number }, status = "succeeded") => {
    const [row] = await sql<{ url: string; config: unknown; max_pages: number }[]>`SELECT url, config, max_pages FROM knowledge_sources WHERE id = ${source}`;
    const scope = apiScopeKey(row as never);
    const saved = {
      ...(state.goodItems !== undefined ? { goodItems: state.goodItems, scope } : {}),
      ...(state.limit !== undefined ? { partial: { scope, notes: [{ code: "page_limit", params: { limit: state.limit } }] } } : {}),
    };
    await sql`UPDATE knowledge_sources SET status = ${status}, sync_state = ${sql.json(saved as never)} WHERE id = ${source}`;
  };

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
    // The same event listed twice (another id): one event, as the period search counts it.
    await put(events, ["public"], "e2-copy", "CONCERTO", "2026-12-21");
    await put(events, ["public"], "e3", "Mostra", "2026-12-01", "2027-01-10");
    await put(events, ["public"], "e4", "Capodanno", "2026-12-31", "2027-01-01");
    await put(events, ["public"], "e5", "Pagina degli eventi");
    await put(internal, ["staff"], "c1", "Circolare");
    // Pages of a website or of a manual source are not a list's items.
    await put(pages, ["public"], "p1", "Pagina");
    await put(otherSource, ["public"], "o1", "Servizio di un altro comune", null, null, other);
    await read(services, { goodItems: 7 });
    await read(events, { goodItems: 6 });
    await read(internal, { goodItems: 1 });
    await read(otherSource, { goodItems: 1 });
  });

  afterAll(async () => {
    await sql?.end();
  });

  const totals = (access = ["public"], sourceIds = [services, events, internal, pages]) => listTotals(sql, { tenantId: tenant, sourceIds, access }, "2026-12-21");

  it("counts each API list's items the caller may read, by name, with the events on now or later, copies once", async () => {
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

  it("says «at least», without the events on now or later, while the list is read up to the limit, also during or after a failed sync", async () => {
    try {
      for (const status of ["succeeded", "running", "queued", "failed"]) {
        await read(events, { limit: 5 }, status);
        expect((await totals(["public"], [events]))[0], status).toMatchObject({ items: 5, atLeast: true, current: null });
      }
      // The passage then gives no count of the events on now or later.
      const [list] = await totals(["public"], [events]);
      expect(totalsPassage([list!], it_)!.content.split("\n")).toContain("- Eventi: almeno 5");
      expect(totalsPassage([list!], it_)!.content).not.toContain("in corso");
    } finally {
      await read(events, { goodItems: 6 });
    }
  });

  it("leaves out a list whose stored items may not be the list", async () => {
    try {
      // Never read in full.
      await read(services, {});
      expect(await totals(["public"], [services])).toEqual([]);
      // A sync under way stored new items, the gone ones are not removed yet.
      await read(services, { goodItems: 5 }, "running");
      expect(await totals(["public"], [services])).toEqual([]);
      // The limit was raised since the last complete read.
      await read(services, { goodItems: 7 });
      await sql`UPDATE knowledge_sources SET max_pages = 500 WHERE id = ${services}`;
      expect(await totals(["public"], [services])).toEqual([]);
    } finally {
      await sql`UPDATE knowledge_sources SET max_pages = 100 WHERE id = ${services}`;
      await read(services, { goodItems: 7 });
    }
    expect((await totals(["public"], [services]))[0]).toMatchObject({ items: 7, atLeast: false });
  });
});

describe("the lists' totals in what the browser is sent", () => {
  it("are left out of the sources shown before the answer and of the passages found", () => {
    const found: SourcePassage = { index: 1, documentId: "d1", title: "Servizi", url: null, heading: null, content: "Elenco dei servizi." };
    const lists: SourcePassage = { index: 2, documentId: LIST_TOTALS_ID, title: "Elenchi del sito", url: null, heading: null, content: "- Servizi (feed interno): 7" };
    expect(withoutListTotals([found, lists])).toEqual([found]);
  });
});
