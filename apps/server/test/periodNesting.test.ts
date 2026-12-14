/**
 * Events of the next 30, 60 and 90 days on the same data: a longer period never hands the model fewer events than a
 * shorter one. An event that began earlier and is still on is listed in each, marked as still on; a page without event
 * days that the same words find is handed over the same way for every period.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createSource, createTenant } from "../src/db/store.js";
import { upsertDocument } from "../src/knowledge/ingest.js";
import { eventsInRange, retrieve, type PeriodEvents } from "../src/knowledge/retrieve.js";
import { createLogger } from "../src/lib/log.js";
import type { SourcePassage } from "../src/models/types.js";
import { knowledgeSearch, type SearchPeriod } from "../src/runs/answer.js";

const DB = process.env.TEST_DATABASE_URL;
const log = createLogger(process.env.TEST_LOG ?? "silent");
const now = { date: new Date("2026-12-14T10:00:00+01:00"), timeZone: "Europe/Rome" };
const next = (days: number): SearchPeriod => {
  const to = new Date(Date.UTC(2026, 11, 14 + days - 1));
  return { from: "2026-12-14", to: to.toISOString().slice(0, 10) };
};
const PERIODS = [next(30), next(60), next(90)] as const;

/** The titles of the events a search's text lists, in order. */
const listed = (text: string) => [...text.matchAll(/^- (?:\[\d+\] )?([^:(]+?)(?: \(https?:[^)]*\))?: \d{4}-/gm)].map((m) => m[1]!);

function passage(id: string, title: string, start: string | null, end: string | null = null): SourcePassage {
  return { index: 0, chunkId: `chk_${id}`, documentId: `doc_${id}`, title, url: `https://example.com/${id}`, heading: null, content: `${title}: programma.`, eventStart: start, eventEnd: end };
}

describe("events of 30, 60 and 90 days (search tool)", () => {
  const dated = [
    passage("ongoing", "Mostra permanente", "2026-01-17", "2027-04-17"),
    passage("soon", "Natale in Jazz", "2026-12-20"),
    passage("jan", "Concerto di gennaio", "2027-01-25"),
    passage("feb", "Carnevale", "2027-02-20", "2027-02-22"),
    passage("past", "Sagra d'autunno", "2026-10-10"),
  ];
  const undated = passage("page", "Spettacolo Pane e zucchero", null);
  // The days of the list, as the query of the period gives them: overlap with the period, in date order.
  const period = async (p: SearchPeriod): Promise<PeriodEvents> => {
    const events = dated.filter((e) => e.eventStart! <= p.to && (e.eventEnd ?? e.eventStart!) >= p.from).sort((a, b) => a.eventStart!.localeCompare(b.eventStart!));
    return { total: events.length, events };
  };
  // The words find the dated events and a page with no event days.
  const find = async (_q: string, exclude: string[]) => [undated, ...dated].filter((x) => !exclude.includes(x.chunkId)).map((x) => ({ ...x }));
  const ask = (p: SearchPeriod) => knowledgeSearch([], find, { now, period })("eventi", p);

  it("lists in a longer period every event of a shorter one", async () => {
    const [d30, d60, d90] = await Promise.all(PERIODS.map(ask));
    expect(listed(d30!.text)).toEqual(["Mostra permanente", "Natale in Jazz"]);
    expect(listed(d60!.text)).toEqual(["Mostra permanente", "Natale in Jazz", "Concerto di gennaio"]);
    expect(listed(d90!.text)).toEqual(["Mostra permanente", "Natale in Jazz", "Concerto di gennaio", "Carnevale"]);
    for (const [short, long] of [
      [d30!, d60!],
      [d60!, d90!],
    ] as const) {
      expect(listed(long.text)).toEqual(expect.arrayContaining(listed(short.text)));
      expect(long.fresh.map((x) => x.documentId)).toEqual(expect.arrayContaining(short.fresh.map((x) => x.documentId)));
    }
    expect(d30!.text).toContain("2 in all");
    expect(d90!.text).toContain("4 in all");
  });

  it("marks an event that began before the period as still on, never as past", async () => {
    for (const p of PERIODS) {
      const r = await ask(p);
      expect(r.text).toMatch(/- \[\d+\] Mostra permanente: 2026-01-17 to 2027-04-17 \(starts [^)]*\) \(began before the period, still on\)/);
      expect(r.text).toContain("An event that began before the period and has not ended is on during it");
      expect(r.text).not.toContain("Sagra d'autunno");
    }
  });

  it("hands over the same page without event days for every period, outside the count", async () => {
    for (const p of PERIODS) {
      const r = await ask(p);
      expect(r.fresh.map((x) => x.documentId)).toContain("doc_page");
      expect(r.text).toContain("state no event days");
      expect(r.text).toMatch(/Spettacolo Pane e zucchero/);
      // A dated event is never handed over twice, as an event and as a page found by the words.
      expect(new Set(r.fresh.map((x) => x.documentId)).size).toBe(r.fresh.length);
    }
  });

  it("keeps room for the pages without event days when a longer period has many events", async () => {
    const many = Array.from({ length: 12 }, (_, i) => passage(`m${i}`, `Evento ${i}`, `2027-02-${String(i + 1).padStart(2, "0")}`));
    const list = async (p: SearchPeriod): Promise<PeriodEvents> => {
      const events = [...dated, ...many].filter((e) => e.eventStart! <= p.to && (e.eventEnd ?? e.eventStart!) >= p.from).sort((a, b) => a.eventStart!.localeCompare(b.eventStart!));
      return { total: events.length, events };
    };
    const given = Array.from({ length: 5 }, (_, i) => ({ ...passage(`g${i}`, `Pagina ${i}`, null), index: i + 1 }));
    for (const p of PERIODS) {
      const r = await knowledgeSearch(given.map((x) => ({ ...x })), find, { now, period: list, max: 12 })("eventi", p);
      expect(r.fresh.map((x) => x.documentId)).toContain("doc_page");
    }
  });

  it("says still on only for an event that has not ended by today", async () => {
    const r = await knowledgeSearch([], find, { now, period })("eventi", { from: "2026-11-01", to: "2026-11-30" });
    expect(r.text).toContain("Mostra permanente: 2026-01-17 to 2027-04-17");
    const autumn = [passage("oct", "Rassegna d'autunno", "2026-10-20", "2026-11-05")];
    const past = await knowledgeSearch([], find, { now, period: async () => ({ total: 1, events: autumn }) })("eventi", { from: "2026-11-01", to: "2026-11-30" });
    expect(past.text).toContain("Rassegna d'autunno: 2026-10-20 to 2026-11-05");
    expect(past.text).toContain("(began before the period)");
    expect(past.text).not.toContain("still on");
  });

  it("does not hand again a passage of a page given whole", async () => {
    const whole = { ...passage("page", "Spettacolo Pane e zucchero", null), chunkId: undefined, index: 1, content: "Intro.\n\nSpettacolo Pane e zucchero: programma.\n\nFine." };
    const r = await knowledgeSearch([whole], find, { now })("spettacolo");
    expect(r.fresh.map((x) => x.documentId)).not.toContain("doc_page");
  });

  it("still hands over the pages without event days when no event is dated in the period", async () => {
    const none = knowledgeSearch([], find, { now, period: async () => ({ total: 0, events: [] }) });
    const r = await none("eventi", next(30));
    expect(r.text).toMatch(/^No document states an event date from 2026-12-14 to 2027-01-12\. /);
    expect(r.fresh.map((x) => x.documentId)).toEqual(["doc_page"]);
  });
});

describe.skipIf(!DB)("events of 30, 60 and 90 days (postgres)", () => {
  let sql: Sql;
  let tenant: string;
  let source: string;
  const deps = () => ({ sql, log, embeddings: null, allowPrivate: true });
  const put = (key: string, title: string, start: string | null, end: string | null = null) =>
    upsertDocument(deps(), { id: source, tenant_id: tenant, access: ["public"] }, { externalId: key, title, url: `https://example.com/${key}`, content: `${title}. Eventi e spettacoli in programma.`, eventStart: start, eventEnd: end });
  const scope = () => ({ tenantId: tenant, sourceIds: [source], access: ["public"] });
  const ask = (p: SearchPeriod) =>
    knowledgeSearch([], (q, exclude) => retrieve(sql, { embeddings: null }, log, { ...scope(), query: q, exclude }), { now, period: (x) => eventsInRange(sql, scope(), x) })("eventi spettacoli", p);

  beforeAll(async () => {
    sql = createSql(DB!, 3);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    tenant = await createTenant(sql, "Comune");
    source = (await createSource(sql, tenant, { name: "Eventi", type: "manual", url: null, access: ["public"], maxPages: 100 })).id;
    await put("ongoing", "Mostra permanente", "2026-01-17", "2027-04-17");
    await put("soon", "Natale in Jazz", "2026-12-20");
    await put("jan", "Concerto di gennaio", "2027-01-25");
    await put("feb", "Carnevale", "2027-02-20", "2027-02-22");
    await put("past", "Sagra d'autunno", "2026-10-10");
    await put("page", "Spettacolo Pane e zucchero", null);
  });

  afterAll(async () => {
    await sql?.end();
  });

  it("lists 30 ⊂ 60 ⊂ 90 from the stored days", async () => {
    const [a, b, c] = await Promise.all(PERIODS.map((p) => eventsInRange(sql, scope(), p)));
    const t = (r: PeriodEvents) => r.events.map((e) => e.title);
    expect(t(a!)).toEqual(["Mostra permanente", "Natale in Jazz"]);
    expect(t(b!)).toEqual(["Mostra permanente", "Natale in Jazz", "Concerto di gennaio"]);
    expect(t(c!)).toEqual(["Mostra permanente", "Natale in Jazz", "Concerto di gennaio", "Carnevale"]);
    expect([a!.total, b!.total, c!.total]).toEqual([2, 3, 4]);
  });

  it("hands the model 30 ⊂ 60 ⊂ 90 through the search tool, with the page without event days in each", async () => {
    const texts: string[][] = [];
    for (const p of PERIODS) {
      const r = await ask(p);
      texts.push(listed(r.text));
      expect(r.text).toContain("(began before the period, still on)");
      expect(r.fresh.map((x) => x.title)).toContain("Spettacolo Pane e zucchero");
      expect(r.text).not.toContain("Sagra d'autunno");
    }
    expect(texts[1]).toEqual(expect.arrayContaining(texts[0]!));
    expect(texts[2]).toEqual(expect.arrayContaining(texts[1]!));
    expect(texts[2]).toEqual(["Mostra permanente", "Natale in Jazz", "Concerto di gennaio", "Carnevale"]);
  });
});
