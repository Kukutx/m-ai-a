/**
 * Events of the next 30, 60 and 90 days on the same data: a longer period never hands the model fewer events than a
 * shorter one. An event that began earlier and is still on is listed in each, marked as still on; a page without event
 * days that the same words find is handed over the same way for every period. The Postgres parts need
 * TEST_DATABASE_URL (the schema is dropped and recreated); they are skipped otherwise. The last one goes through a
 * visitor's run: the executor, the search tool's period, and what the model receives.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createSource, createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { upsertDocument } from "../src/knowledge/ingest.js";
import { eventsInRange, retrieve, type PeriodEvents } from "../src/knowledge/retrieve.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest, SourcePassage } from "../src/models/types.js";
import { knowledgeSearch, type SearchPeriod } from "../src/runs/answer.js";
import { todayOf } from "../src/runs/prompt.js";
import { SEARCH_TOOL } from "../src/runs/tools.js";
import { createServices } from "../src/services.js";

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
    passage("soon", "Concerto in piazza", "2026-12-20"),
    passage("jan", "Concerto di gennaio", "2027-01-25"),
    passage("feb", "Carnevale", "2027-02-20", "2027-02-22"),
    passage("past", "Sagra d'autunno", "2026-10-10"),
  ];
  const undated = passage("page", "Spettacolo di burattini", null);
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
    expect(listed(d30!.text)).toEqual(["Mostra permanente", "Concerto in piazza"]);
    expect(listed(d60!.text)).toEqual(["Mostra permanente", "Concerto in piazza", "Concerto di gennaio"]);
    expect(listed(d90!.text)).toEqual(["Mostra permanente", "Concerto in piazza", "Concerto di gennaio", "Carnevale"]);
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
      expect(r.text).toMatch(/Spettacolo di burattini/);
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

  it("says still on for an event that ends today, today being the day in the answer's time zone", async () => {
    const fair = [passage("fair", "Fiera d'inverno", "2026-12-01", "2026-12-14")];
    const list = async (): Promise<PeriodEvents> => ({ total: 1, events: fair });
    const period = { from: "2026-12-10", to: "2026-12-31" };
    // 14 December, 10:00 in Rome: its last day is today.
    const today = await knowledgeSearch([], find, { now, period: list })("eventi", period);
    expect(today.text).toContain("- [1] Fiera d'inverno: 2026-12-01 to 2026-12-14");
    expect(today.text).toContain("(began before the period, still on)");
    // 23:30 UTC on 14 December is already 15 December in Rome: there it ended yesterday.
    const late = { date: new Date("2026-12-14T23:30:00Z"), timeZone: "Europe/Rome" };
    const after = await knowledgeSearch([], find, { now: late, period: list })("eventi", period);
    expect(after.text).toContain("(began before the period)");
    expect(after.text).not.toContain("still on");
  });

  it("does not mark an event that starts on the period's first day as begun before it", async () => {
    const first = [passage("first", "Concerto d'apertura", "2026-12-14", "2026-12-16")];
    const r = await knowledgeSearch([], find, { now, period: async () => ({ total: 1, events: first }) })("eventi", next(30));
    expect(r.text).toMatch(/^- \[1\] Concerto d'apertura: 2026-12-14 to 2026-12-16 \(starts [^)]*\)$/m);
    expect(r.text).not.toContain("(began before the period");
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
    tenant = await createTenant(sql, "Eventi");
    source = (await createSource(sql, tenant, { name: "Eventi", type: "manual", url: null, access: ["public"], maxPages: 100 })).id;
    await put("ongoing", "Mostra permanente", "2026-01-17", "2027-04-17");
    await put("soon", "Concerto in piazza", "2026-12-20");
    await put("jan", "Concerto di gennaio", "2027-01-25");
    await put("feb", "Carnevale", "2027-02-20", "2027-02-22");
    await put("past", "Sagra d'autunno", "2026-10-10");
    await put("page", "Spettacolo di burattini", null);
  });

  afterAll(async () => {
    await sql?.end();
  });

  it("lists 30 ⊂ 60 ⊂ 90 from the stored days", async () => {
    const [a, b, c] = await Promise.all(PERIODS.map((p) => eventsInRange(sql, scope(), p)));
    const t = (r: PeriodEvents) => r.events.map((e) => e.title);
    expect(t(a!)).toEqual(["Mostra permanente", "Concerto in piazza"]);
    expect(t(b!)).toEqual(["Mostra permanente", "Concerto in piazza", "Concerto di gennaio"]);
    expect(t(c!)).toEqual(["Mostra permanente", "Concerto in piazza", "Concerto di gennaio", "Carnevale"]);
    expect([a!.total, b!.total, c!.total]).toEqual([2, 3, 4]);
  });

  it("hands the model 30 ⊂ 60 ⊂ 90 through the search tool, with the page without event days in each", async () => {
    const texts: string[][] = [];
    for (const p of PERIODS) {
      const r = await ask(p);
      texts.push(listed(r.text));
      expect(r.text).toContain("(began before the period, still on)");
      expect(r.fresh.map((x) => x.title)).toContain("Spettacolo di burattini");
      expect(r.text).not.toContain("Sagra d'autunno");
    }
    expect(texts[1]).toEqual(expect.arrayContaining(texts[0]!));
    expect(texts[2]).toEqual(expect.arrayContaining(texts[1]!));
    expect(texts[2]).toEqual(["Mostra permanente", "Concerto in piazza", "Concerto di gennaio", "Carnevale"]);
  });
});

/** A day some days after another, YYYY-MM-DD. */
const plus = (day: string, n: number) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10);
};

/**
 * Asks as a model does: works out `from` and `to` from the current date the user turn states and the days the visitor
 * asks about, searches once, and keeps what it received for the answer (the system prompt and the search tool's result).
 */
class AsksPeriod implements ChatModel {
  readonly id = "asks-period";
  readonly provider = "test";
  readonly model = "asks-period";
  readonly received = new Map<number, { system: string; result: string }>();
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    const days = Number(/(\d+) giorni/.exec(req.question)?.[1] ?? 0);
    const last = req.messages.at(-1);
    const turn = req.messages.filter((m) => m.role === "user").at(-1);
    const today = /ISO (\d{4}-\d{2}-\d{2})/.exec(turn?.role === "user" ? turn.content : "")?.[1];
    if (last?.role === "tool") {
      this.received.set(days, { system: req.system, result: last.results.map((r) => r.content).join("\n") });
      yield { type: "text", text: "Ecco gli eventi in programma [1]." };
    } else if (today && days && req.tools?.some((t) => t.name === SEARCH_TOOL)) {
      yield { type: "tool_call", call: { id: `period-${days}`, name: SEARCH_TOOL, input: { query: "eventi spettacoli", from: today, to: plus(today, days - 1) } } };
    } else yield { type: "text", text: "Non so." };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

describe.skipIf(!DB)("events of 30, 60 and 90 days through a run (postgres)", () => {
  const ORIGIN = "https://www.example.org";
  const model = new AsksPeriod();
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let widget: string;
  /** Today where the assistant answers, as the run states it to the model. */
  let today: string;
  const day = (n: number) => plus(today, n);

  const req = (method: string, path: string, o: { token?: string; body?: unknown } = {}) =>
    app.request(path, {
      method,
      headers: { origin: ORIGIN, ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...(o.body !== undefined ? { "content-type": "application/json" } : {}) },
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status: number) => {
    const r = await res;
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    models.register(model, [model.id]);
    s = createServices(cfg, { sql, log, models });
    await s.bus.listen();
    app = createApp(s);
    const tenant = await createTenant(sql, "Eventi");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenant, "test", k.hash, k.prefix);
    const admin = (path: string, body: unknown) => json(req("POST", `/v1/admin${path}`, { token: k.key, body }), 201);

    // Noon in Rome, so that the days the data is built from are still today when the runs ask (not so at 23:59:58).
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    vi.setSystemTime(new Date(`${todayOf({ date: new Date(), timeZone: "Europe/Rome" })}T12:00:00+01:00`));
    today = todayOf({ date: new Date(), timeZone: "Europe/Rome" });
    const source = await createSource(sql, tenant, { name: "Eventi", type: "manual", url: null, access: ["public"], maxPages: 100 });
    const put = (key: string, title: string, start: string | null, end: string | null = null, content = `${title}. Eventi in programma.`) =>
      upsertDocument({ sql, log, embeddings: null, allowPrivate: true }, source, { externalId: key, title, url: `${ORIGIN}/eventi/${key}`, content, eventStart: start, eventEnd: end });
    // Begun earlier: one still on for months, one that ends today, one that ended yesterday.
    await put("ongoing", "Mostra d'arte contemporanea", day(-60), day(150));
    await put("today", "Mercatino di quartiere", day(-10), day(0));
    await put("ended", "Rassegna d'autunno", day(-30), day(-1));
    // The first 30 days, the last of them included.
    await put("d02", "Concerto in piazza", day(2));
    await put("d09", "Laboratorio per bambini", day(9));
    await put("d20", "Coro natalizio", day(20));
    await put("d29", "Festa di fine mese", day(29));
    // Days 30 to 59.
    const later = ["Teatro dialettale", "Cena sociale", "Torneo di scacchi", "Concerto d'organo", "Corsa campestre", "Mostra fotografica", "Presentazione di libri", "Festa di Carnevale"];
    for (const [i, title] of later.entries()) await put(`l${i}`, title, day([30, 33, 36, 39, 42, 45, 50, 59][i]!));
    // Days 60 to 89: 33 events, so the 90 days hold 47, more than a list shows (40) and than fit as passages.
    const kinds = ["Concerto", "Recita", "Visita guidata", "Laboratorio", "Conferenza", "Proiezione", "Degustazione", "Lettura animata", "Torneo", "Mercato", "Escursione"];
    const places = ["al teatro", "in biblioteca", "al museo"];
    const last = kinds.flatMap((k) => places.map((p) => `${k} ${p}`));
    for (const [i, title] of last.entries()) await put(`x${String(i).padStart(2, "0")}`, title, day(60 + (i % 30)));
    // The day after the 90.
    await put("d90", "Gita di primavera", day(90));
    // A page without event days that the search's words find: its day is only in its text.
    await put("page", "Spettacolo di burattini", null, null, "Spettacoli ed eventi per le famiglie: il teatro dei burattini in piazza, sabato pomeriggio.");

    const style = { tone: "neutral", length: "medium", timeZone: "Europe/Rome", quotesMinRelevance: null };
    const assistant = await admin("/assistants", { name: "Eventi", modelAlias: model.id, sourceIds: [source.id], agenticSearch: true, followUps: false, queryRewrite: false, style });
    widget = (await admin("/widgets", { assistantId: assistant.id, name: "Eventi", allowedOrigins: [ORIGIN] })).widget.id;
  });

  afterAll(async () => {
    vi.useRealTimers();
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  /** A visitor's question in a new conversation of the widget; what the model received once the search answered. */
  const ask = async (days: number) => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId: widget, anonymousId: `periods-${days}-abcdefghijklmnop` } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const run = (await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: `Cosa c'è nei prossimi ${days} giorni?` } }), 202)).run.id as string;
    // Up to a minute: a loaded machine can be slow.
    for (const end = Date.now() + 60_000; Date.now() < end; await new Promise((r) => setTimeout(r, 30))) {
      const [r] = await sql<{ finished: boolean }[]>`SELECT finished_at IS NOT NULL AS finished FROM runs WHERE id = ${run}`;
      if (r?.finished) break;
    }
    const got = model.received.get(days);
    expect(got, `run ${run} gave the model no search result`).toBeDefined();
    return got!;
  };

  it("hands the model 30 ⊂ 60 ⊂ 90, with the events still on and the page without event days in each", async () => {
    const got = { 30: await ask(30), 60: await ask(60), 90: await ask(90) };
    const lists = { 30: listed(got[30].result), 60: listed(got[60].result), 90: listed(got[90].result) };
    expect(lists[30]).toEqual(["Mostra d'arte contemporanea", "Mercatino di quartiere", "Concerto in piazza", "Laboratorio per bambini", "Coro natalizio", "Festa di fine mese"]);
    expect(lists[60]).toEqual([...lists[30], "Teatro dialettale", "Cena sociale", "Torneo di scacchi", "Concerto d'organo", "Corsa campestre", "Mostra fotografica", "Presentazione di libri", "Festa di Carnevale"]);
    expect(lists[90]).toHaveLength(40);
    expect(lists[90].slice(0, lists[60].length)).toEqual(lists[60]);
    expect(got[30].result).toContain(`Events dated from ${day(0)} to ${day(29)}`);
    expect(got[30].result).toContain(": 6 in all. In date order:");
    expect(got[60].result).toContain(": 14 in all. In date order:");
    // The list's cap bites: the model is told the total and that these are the first 40.
    expect(got[90].result).toContain(": 47 in all, the first 40 by date below. In date order:");
    expect(got[90].result).toContain("Say that there are 47 and that these are the first 40");
    // So does the passages' cap: the events past it are listed with their page instead.
    expect(got[90].result).toMatch(/^- [^[\n]+ \(https:\/\/www\.example\.org\/eventi\/x\d+\): \d{4}-/m);
    for (const days of [30, 60, 90] as const) {
      const { system, result } = got[days];
      expect(system).toContain("An event that began earlier and ends today or later is on now: list it as on until its last day, not as past.");
      expect(result).toMatch(new RegExp(`- \\[\\d+\\] Mostra d'arte contemporanea: ${day(-60)} to ${day(150)} \\(starts [^)]*\\) \\(began before the period, still on\\)`));
      expect(result).toMatch(new RegExp(`- \\[\\d+\\] Mercatino di quartiere: ${day(-10)} to ${day(0)} \\(starts [^)]*\\) \\(began before the period, still on\\)`));
      expect(result).not.toContain("Rassegna d'autunno");
      expect(result).not.toContain("Gita di primavera");
      // The page without event days comes with every period, outside the count.
      expect(result).toContain("Pages found by the words of this search that state no event days");
      expect(result).toMatch(/<source index="\d+" title="Spettacolo di burattini"/);
    }
  }, 240_000);
});
