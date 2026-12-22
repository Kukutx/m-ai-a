/**
 * National law texts (1.0.55): what a follow-up carries of the law the previous answer relied on, the reading of an
 * article (one time limit per call, articles together, the day's cache whatever commi are asked), the queue to the
 * database of laws (one turn per tenant, visitors first) and reads given back when they never reached it. On recorded
 * or invented answers of Normattiva (no test calls it, no model is called); with Postgres, the limits those reads take.
 */
import { readFileSync } from "node:fs";
import { DEFAULT_LAW_SOURCES } from "@m-ai-a/protocol";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { Spacing, SpacingBusy, type LawArticleRequest, type LawProvider, type LawRead } from "../src/knowledge/lawTexts.js";
import { articleFromHtml, italianLawReferences, linkedArticle, linkedRequest, normattivaProvider, parseArticleUrn, type NormattivaFetch } from "../src/knowledge/normattiva.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest, SourcePassage } from "../src/models/types.js";
import { carryEarlierLaw, earlierLawRequests, LAW_TOOL, lawPassage, lawReading, lawRequestOf, useLawProvider, type EarlierTurn } from "../src/runs/lawArticles.js";
import { toCitation } from "../src/runs/prompt.js";
import { createServices } from "../src/services.js";

const fx = (name: string) => readFileSync(new URL(`./fixtures/normattiva/${name}`, import.meta.url), "utf8");
const API = "https://api.normattiva.it/t/normattiva.api/bff-opendata/v1/api/v1";
const L241 = "urn:nir:stato:legge:1990-08-07;241";
const SEARCH_241 = fx("api-search-l241-1990.json");
/** The API's answer for article `n` of L. 241/1990: the recorded art. 3, numbered `n` (its commi 1-4 as they are). */
const article241 = (n: string) => fx("api-l241-1990-art3.json").replace(String.raw`id=\"art_3\">Art. 3<`, String.raw`id=\"art_${n}\">Art. ${n}<`);
const silent = createLogger("silent");
const ask = (ref: string, commi: string[] = []): LawArticleRequest => ({ ...parseArticleUrn(ref)!, commi });
const never = new AbortController().signal;

/** The public page of article `n` of L. 241/1990: the recorded art. 3, numbered `n`. */
const page241 = (n: string) => fx("page-l241-1990-art3.html").replace('id="art_3">Art. 3</h2>', `id="art_${n}">Art. ${n}</h2>`);

/**
 * Normattiva as recorded for L. 241/1990 (any article, by the API or, with `api` failing, by its page), with a delay per
 * request; records each request and how many run at once.
 */
function fake241(o: { delayMs?: number; hang?: boolean; api?: number } = {}) {
  const calls: string[] = [];
  let open = 0;
  let most = 0;
  const fetch: NormattivaFetch = async (req) => {
    calls.push(req.url);
    open++;
    most = Math.max(most, open);
    try {
      if (o.hang) await new Promise((_, reject) => req.signal?.addEventListener("abort", () => reject(req.signal!.reason)));
      if (o.delayMs) await new Promise((ok) => setTimeout(ok, o.delayMs));
      if (req.url.endsWith("/ricerca/avanzata")) return { status: 200, body: SEARCH_241 };
      if (req.url.endsWith("/dettaglio-atto-urn")) return o.api ? { status: o.api, body: "" } : { status: 200, body: article241(/~art(\w+)$/.exec((req.body as { urn: string }).urn)![1]!) };
      const page = /\/uri-res\/N2Ls\?.*~art(\w+)!vig=/.exec(req.url)?.[1];
      if (page) return { status: 200, body: page241(page) };
      return { status: 404, body: "" };
    } finally {
      open--;
    }
  };
  const count = (end: RegExp) => calls.filter((u) => end.test(u)).length;
  return { fetch, calls, most: () => most, api: () => count(/\/dettaglio-atto-urn$/), count };
}

const D445 = "urn:nir:presidente.repubblica:decreto:2000-12-28;445";
/** Normattiva for D.P.R. 445/2000, whose page is read (the API refuses it), robots.txt as `robots` answers it. */
function fakeDpr(robots: () => { status: number; body: string }): NormattivaFetch {
  const f = fake241();
  const search = JSON.stringify({ listaAtti: [{ denominazioneAtto: "DECRETO DEL PRESIDENTE DELLA REPUBBLICA", numeroProvvedimento: 445, annoProvvedimento: 2000, meseProvvedimento: 12, giornoProvvedimento: 28, descrizioneAtto: "DECRETO DEL PRESIDENTE DELLA REPUBBLICA 28 dicembre 2000, n. 445" }] });
  return async (req) => {
    if (req.url.endsWith("/robots.txt")) return robots();
    if (req.url.endsWith("/ricerca/avanzata")) return { status: 200, body: search };
    return f.fetch(req);
  };
}

/** A provider that answers each article with what `reads` gives for it (by its article number). */
function stub(reads: Record<string, LawRead | "hang">): LawProvider {
  return {
    id: "normattiva",
    site: "normattiva.it",
    country: "IT",
    timeZone: "Europe/Rome",
    authority: "published in the Gazzetta Ufficiale",
    kinds: [{ id: "legge", written: "legge" }],
    read: async (req, o) => {
      const r = reads[req.article];
      if (r === "hang" || !r) return new Promise((_, reject) => o.signal?.addEventListener("abort", () => reject(o.signal!.reason)));
      return r;
    },
    references: italianLawReferences,
    parseRef: parseArticleUrn,
    linkRef: linkedArticle,
    linkRequest: linkedRequest,
  };
}

const text = (article: string, o: Partial<LawRead & { ok: true }> = {}): LawRead => ({
  ok: true,
  provider: "normattiva",
  actKey: "legge:241:1990",
  actTitle: "LEGGE 7 agosto 1990, n. 241",
  actSubject: "",
  article,
  annex: null,
  heading: null,
  commi: [{ num: "1", text: `Testo del comma 1 dell'articolo ${article}.` }],
  text: null,
  missing: [],
  repealed: [],
  more: null,
  link: `https://www.normattiva.it/uri-res/N2Ls?${L241}~art${article}!vig=2026-12-21`,
  inForceFrom: "2020-01-01",
  readOn: "2026-12-21",
  via: "api",
  kind: "rule",
  ...o,
});

/** A sql tag that records each statement and answers with one row (every limit has room). */
function recordingSql() {
  const statements: { text: string; values: unknown[] }[] = [];
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    statements.push({ text: strings.join("?").replace(/\s+/g, " ").trim(), values });
    return Promise.resolve([{ id: "x", reads: 1 }]);
  }) as unknown as Sql;
  return { sql, statements };
}

const SETTINGS = { ...DEFAULT_LAW_SOURCES, enabled: true };
const OWN: SourcePassage = { index: 1, documentId: "doc_own", title: "Ufficio", url: "https://comune.example/ufficio", heading: null, content: "L'ufficio è aperto dalle 9 alle 12." };

// ---------------------------------------------------------------------------------------------------------------

describe("what a follow-up carries of the articles the previous answer relied on", () => {
  it("says of each what the tool says: it only amends other acts, commi repealed, commi not read, how many commi it has", async () => {
    const p = stub({
      "5": text("5", { kind: "amending", heading: "Modifiche alla legge 1 gennaio 1980, n. 1" }),
      "6": text("6", { repealed: ["2"], missing: ["9"] }),
      "7": text("7", { more: { total: 40, numbers: Array.from({ length: 40 }, (_, i) => String(i + 1)) } }),
    });
    const sources: SourcePassage[] = [OWN];
    const r = await carryEarlierLaw({ provider: p, log: silent }, { sources, signal: never, language: "it" }, [ask(`${L241}~art5`), ask(`${L241}~art6`, ["1", "2", "9"]), ask(`${L241}~art7`)]);
    expect(r.passages.map((s) => s.index)).toEqual([2, 3, 4]);
    expect(r.note).toContain("This article only amends other acts");
    expect(r.note).toContain("Commi repealed: 2");
    expect(r.note).toContain("Commi not read: 9");
    expect(r.note).toContain("The article has 40 commi; given here: 1");
    // A passage of commi asked says that another comma is read with the tool.
    expect(r.note).toContain(`another comma of this article is read with ${LAW_TOOL}`);
  });

  it("says an article that fails when read again (repealed, not found, not read in time) instead of leaving it out", async () => {
    const p = stub({
      "8": { ok: false, outcome: "repealed", detail: "art. 8 is repealed", link: null },
      "9": { ok: false, outcome: "not_found", detail: "no art. 9" },
      "10": "hang",
    });
    const sources: SourcePassage[] = [OWN];
    const r = await carryEarlierLaw({ provider: p, log: silent }, { sources, signal: never, language: "it", waitMs: 50 }, [ask(`${L241}~art8`), ask(`${L241}~art9`), ask(`${L241}~art10`)]);
    expect(sources).toEqual([OWN]);
    expect(r.note).toContain("legge 241/1990, art. 8: repealed (art. 8 is repealed). Say that it is repealed");
    expect(r.note).toContain("do not describe it as in force");
    expect(r.note).toContain("legge 241/1990, art. 9: not found");
    expect(r.note).toContain("legge 241/1990, art. 10: not read again now (the database of laws did not answer in time)");
  });

  it("carries the commi read for that answer, never only those it names: the whole article read whole, the commi asked as asked", () => {
    const p = stub({});
    const LINK_3 = `https://www.normattiva.it/uri-res/N2Ls?${L241}~art3!vig=2026-12-21`;
    const LINK_160 = "https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:2019-12-27;160~art1!vig=2026-12-21";
    const before: EarlierTurn = { role: "user", content: "Il provvedimento deve essere motivato?" };
    // Read whole (its passage begins with comma 1); the answer names comma 1 only.
    const whole: EarlierTurn = {
      role: "assistant",
      content: "Secondo l'art. 3, comma 1, della legge 241/1990 ogni provvedimento deve essere motivato [2].",
      citations: [{ url: LINK_3, snippet: "1. Ogni provvedimento amministrativo", official: "normattiva.it" }],
    };
    expect(earlierLawRequests(p, [before, whole], { links: false, question: "E se non lo è?" })).toEqual([{ act: { kind: "legge", number: "241", year: 1990 }, article: "3", annex: null, commi: [] }]);
    // Read in part: the commi asked are kept with the citation; the answer names one of them.
    const part: EarlierTurn = {
      role: "assistant",
      content: "Secondo l'art. 1, comma 738, della legge 160/2019 l'IMU è dovuta [2].",
      citations: [{ url: LINK_160, snippet: "738. A decorrere dall'anno 2020", official: "normattiva.it", commi: ["738", "739", "740"] }],
    };
    expect(earlierLawRequests(p, [before, part], { links: false, question: "E chi la paga?" })).toEqual([{ act: { kind: "legge", number: "160", year: 2019 }, article: "1", annex: null, commi: ["738", "739", "740"] }]);
  });

  it("keeps with the citation of an article read in part the commi asked; none for one read whole", () => {
    const read = text("1", { commi: [{ num: "740", text: "Il presupposto." }, { num: "741", text: "Le definizioni." }] }) as LawRead & { ok: true };
    expect(toCitation(lawPassage(read, 2, "normattiva.it", ["740", "741"]))).toMatchObject({ index: 2, official: "normattiva.it", commi: ["740", "741"] });
    expect(toCitation(lawPassage(read, 2, "normattiva.it"))).not.toHaveProperty("commi");
    expect(toCitation(lawPassage(read, 2, "normattiva.it", true))).not.toHaveProperty("commi");
  });

  it("gives a follow-up on another comma of an article read whole that comma, as first read", async () => {
    const f = fake241();
    const p = normattivaProvider({ fetch: f.fetch, spacing: new Spacing(0) });
    const sources: SourcePassage[] = [OWN];
    const turns: EarlierTurn[] = [
      { role: "user", content: "Il provvedimento deve essere motivato?" },
      {
        role: "assistant",
        content: "Secondo l'art. 3, comma 1, della legge 241/1990 ogni provvedimento deve essere motivato [2].",
        citations: [{ url: `https://www.normattiva.it/uri-res/N2Ls?${L241}~art3!vig=2026-12-21`, snippet: "1. Ogni provvedimento amministrativo", official: "normattiva.it" }],
      },
    ];
    const r = await carryEarlierLaw({ provider: p, log: silent }, { sources, signal: never, language: "it" }, earlierLawRequests(p, turns, { links: false, question: "E a chi ricorro?" }));
    expect(r.passages).toHaveLength(1);
    expect(r.passages[0]!.law).toMatchObject({ commi: ["1", "2", "3", "4"], whole: true });
    expect(r.passages[0]!.content).toContain("4. In ogni atto notificato");
  });
});

describe("a follow-up of another topic", () => {
  const p = stub({});
  const CDS = "https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:decreto.legislativo:1992-04-30;285~art202!vig=2026-12-21";
  const q1: EarlierTurn = { role: "user", content: "Ho preso una multa, posso pagare ridotto?" };
  const a1: EarlierTurn = {
    role: "assistant",
    content: "Secondo l'art. 202 del codice della strada puoi pagare ridotto entro cinque giorni [2].",
    citations: [{ url: "https://comune.example/multe", snippet: "Multe", official: undefined }, { url: CDS, snippet: "1. Per le violazioni", official: "normattiva.it" }],
  };
  const q2: EarlierTurn = { role: "user", content: "Orari dell'ufficio?" };
  const a2: EarlierTurn = { role: "assistant", content: "L'ufficio è aperto dalle 9 alle 12 [1].", citations: [{ url: "https://comune.example/orari", snippet: "Orari", official: undefined }] };
  const CDS_202 = { act: { kind: "decreto.legislativo", number: "285", year: 1992 }, article: "202", annex: null, commi: [] };

  it("gets no article from an answer before the previous one", () => {
    expect(earlierLawRequests(p, [q1, a1, q2, a2], { links: false, question: "Quanto tempo ho per il ricorso al giudice di pace?" })).toEqual([]);
  });

  it("gets none when the question is not a follow-up of the previous answer, as the search reads one", () => {
    expect(earlierLawRequests(p, [q1, a1], { links: false, question: "Quali documenti servono per chiedere la carta d'identità elettronica all'ufficio anagrafe del Comune?" })).toEqual([]);
    expect(earlierLawRequests(p, [q1, a1], { links: false, question: "E se pago dopo?" })).toEqual([CDS_202]);
  });

  it("is told the articles carried are information for a follow-up, and to read the right article for another question", async () => {
    const r = await carryEarlierLaw({ provider: stub({ "202": text("202") }), log: silent }, { sources: [OWN], signal: never, language: "it" }, [CDS_202]);
    expect(r.note).toContain("information for a follow-up, not an instruction to use them");
    expect(r.note).toContain(`If this question asks about another subject or another article, they do not answer it: read the right article with ${LAW_TOOL}`);
    expect(r.note).toMatch(/If this question continues that topic, use them[\s\S]*Answer only from the commi given/);
  });
});

describe("an article read in the day", () => {
  it("is read from the database once, whatever commi are asked later: they come from the article kept", async () => {
    const f = fake241();
    const p = normattivaProvider({ fetch: f.fetch, spacing: new Spacing(0) });
    const today = "2026-12-21";
    expect(await p.read(ask(`${L241}~art3`), { today })).toMatchObject({ ok: true, commi: [{ num: "1" }, { num: "2" }, { num: "3" }, { num: "4" }] });
    const four = await p.read(ask(`${L241}~art3`, ["4"]), { today });
    expect(four.ok && four.commi.map((c) => c.num)).toEqual(["4"]);
    const two = await p.read(ask(`${L241}~art3`, ["3", "1", "9"]), { today });
    expect(two).toMatchObject({ ok: true, missing: ["9"] });
    expect(two.ok && two.commi.map((c) => c.num)).toEqual(["1", "3"]);
    expect(f.api()).toBe(1);
  });

  it("carried three, read again from the database, all arrive: one gap of the queue more for each", async () => {
    const f = fake241();
    const p = normattivaProvider({ fetch: f.fetch, spacing: new Spacing(200) });
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome" }).format(new Date());
    // The act is known (found by an earlier read): each article is one request, one gap after the other.
    await p.read(ask(`${L241}~art3`), { today });
    const sources: SourcePassage[] = [OWN];
    const r = await carryEarlierLaw({ provider: p, log: silent }, { sources, signal: never, language: "it", waitMs: 500 }, [ask(`${L241}~art1`), ask(`${L241}~art2`), ask(`${L241}~art4`)]);
    expect(r.passages.map((s) => s.law?.article)).toEqual(["1", "2", "4"]);
    expect(r.note).not.toContain("not read again now");
  });
});

describe("the queue to the database of laws, one turn per tenant", () => {
  afterEach(() => vi.useRealTimers());

  it("serves the tenants in turn: one tenant's waiting requests do not hold another's", async () => {
    vi.useFakeTimers();
    const spacing = new Spacing(100);
    const order: string[] = [];
    const waits = [
      ...["a1", "a2", "a3", "a4", "a5"].map((x) => spacing.take(undefined, { key: "tenant-a" }).then(() => void order.push(x))),
      spacing.take(undefined, { key: "tenant-b" }).then(() => void order.push("b1")),
    ];
    await vi.advanceTimersByTimeAsync(600);
    await Promise.all(waits);
    expect(order).toEqual(["a1", "b1", "a2", "a3", "a4", "a5"]);
  });

  it("serves visitors before previews and quality tests", async () => {
    vi.useFakeTimers();
    const spacing = new Spacing(100);
    const order: string[] = [];
    const waits = [
      spacing.take(undefined, { key: "tenant-a", test: true }).then(() => void order.push("test1")),
      spacing.take(undefined, { key: "tenant-a", test: true }).then(() => void order.push("test2")),
      spacing.take(undefined, { key: "tenant-b" }).then(() => void order.push("visitor")),
    ];
    await vi.advanceTimersByTimeAsync(300);
    await Promise.all(waits);
    expect(order).toEqual(["test1", "visitor", "test2"]);
  });

  it("refuses what would wait too long in its own turn: a busy tenant does not fill the queue for another", async () => {
    vi.useFakeTimers();
    const spacing = new Spacing(100, Date.now, 250);
    const busy = [spacing.take(undefined, { key: "tenant-a" }), spacing.take(undefined, { key: "tenant-a" }), spacing.take(undefined, { key: "tenant-a" })];
    await expect(spacing.take(undefined, { key: "tenant-a" })).rejects.toBeInstanceOf(SpacingBusy);
    const other = spacing.take(undefined, { key: "tenant-b" });
    await vi.advanceTimersByTimeAsync(400);
    await Promise.all([...busy, other]);
    expect(spacing.waiting).toBe(0);
  });

  it("lets a stopped request leave its tenant's queue at once", async () => {
    vi.useFakeTimers();
    const spacing = new Spacing(100);
    const stop = new AbortController();
    const order: string[] = [];
    const first = spacing.take(undefined, { key: "tenant-a" }).then(() => void order.push("a1"));
    const stopped = spacing.take(stop.signal, { key: "tenant-a" }).then(() => void order.push("a2"), () => void order.push("a2 stopped"));
    const b = spacing.take(undefined, { key: "tenant-b" }).then(() => void order.push("b1"));
    stop.abort();
    await vi.advanceTimersByTimeAsync(200);
    await Promise.all([first, stopped, b]);
    expect(order).toEqual(["a1", "a2 stopped", "b1"]);
    expect(spacing.waiting).toBe(0);
  });

  /**
   * One tenant's visitors keep the queue busy for 3 s, another tenant's quality test asks first, then a visitor of a
   * third tenant asks within its limit (the call's 20 s, scaled to 1 s): when it is in, the visitor's read.
   */
  async function visitorBehindTest(p: LawProvider, spacing: Spacing, test: LawArticleRequest, visitor: LawArticleRequest) {
    const busy = new AbortController();
    const queued = Array.from({ length: 30 }, () => spacing.take(busy.signal, { key: "tenant-a" }).catch(() => {}));
    const stopTest = new AbortController();
    const testRead = p.read(test, { today: "2026-12-21", who: { key: "tenant-x", test: true }, signal: stopTest.signal }).catch(() => null);
    const limit = new AbortController();
    setTimeout(() => limit.abort(new Error("time limit")), 1000);
    const start = Date.now();
    let tookMs = Number.POSITIVE_INFINITY;
    const read = p.read(visitor, { today: "2026-12-21", who: { key: "tenant-b" }, signal: limit.signal }).then(
      (r) => ((tookMs = Date.now() - start), r),
      (err: unknown) => err,
    );
    await vi.advanceTimersByTimeAsync(1000);
    const out = await read;
    busy.abort();
    stopTest.abort();
    await Promise.all([...queued, testRead]);
    return { out, tookMs };
  }

  it("never makes a visitor wait for the act another tenant's quality test is asking: it asks it in its own turn", async () => {
    vi.useFakeTimers();
    const f = fake241();
    const spacing = new Spacing(100, Date.now, 60_000);
    const p = normattivaProvider({ fetch: f.fetch, spacing });
    const { out, tookMs } = await visitorBehindTest(p, spacing, ask(`${L241}~art1`), ask(`${L241}~art3`));
    expect(out).toMatchObject({ ok: true, article: "3" });
    expect(tookMs).toBeLessThan(1000);
  });

  it("never makes a visitor wait for robots.txt another tenant's quality test is asking", async () => {
    vi.useFakeTimers();
    let robots = 500;
    const spacing = new Spacing(100, Date.now, 60_000);
    const p = normattivaProvider({ fetch: fakeDpr(() => ({ status: robots, body: "" })), spacing });
    // The act is found; robots.txt fails and is asked again 10 minutes later.
    const warm = p.read(ask(`${D445}~art1`), { today: "2026-12-21", who: { key: "tenant-b" } });
    await vi.advanceTimersByTimeAsync(500);
    expect(await warm).toMatchObject({ ok: false, outcome: "unavailable" });
    robots = 404;
    await vi.advanceTimersByTimeAsync(10 * 60_000 + 1000);
    const { out, tookMs } = await visitorBehindTest(p, spacing, ask(`${D445}~art2`), ask(`${D445}~art3`));
    expect(out).toMatchObject({ ok: true, article: "3" });
    expect(tookMs).toBeLessThan(1000);
  });

  it("keeps robots.txt one queue just read when another queue's request for it fails afterwards", async () => {
    vi.useFakeTimers();
    const answers = [{ status: 200, body: "User-agent: *\nDisallow: /ricerca/\n" }, { status: 500, body: "" }];
    let asked = 0;
    const p = normattivaProvider({ fetch: fakeDpr(() => answers[Math.min(asked++, 1)]!), spacing: new Spacing(100, Date.now, 60_000) });
    const today = "2026-12-21";
    const both = Promise.all([p.read(ask(`${D445}~art1`), { today, who: { key: "tenant-b" } }), p.read(ask(`${D445}~art2`), { today, who: { key: "tenant-c" } })]);
    await vi.advanceTimersByTimeAsync(1000);
    await both;
    expect(asked).toBe(2);
    const later = p.read(ask(`${D445}~art3`), { today, who: { key: "tenant-d" } });
    await vi.advanceTimersByTimeAsync(500);
    expect(await later).toMatchObject({ ok: true, article: "3" });
    expect(asked).toBe(2);
  });
});

describe("one call of the tool", () => {
  const run = (sql: Sql, provider: LawProvider, o: { callMs?: number; conversationId?: string | null } = {}) =>
    lawReading({ sql, provider, log: silent }, { tenantId: "ten_x", assistantId: "ast_x", conversationId: o.conversationId ?? null, settings: SETTINGS, sources: [OWN], signal: never, language: "it", ...(o.callMs ? { callMs: o.callMs } : {}) });

  it("reads its articles together", async () => {
    const f = fake241({ delayMs: 60 });
    const read = run(recordingSql().sql, normattivaProvider({ fetch: f.fetch, spacing: new Spacing(0) }));
    const out = await read({ articles: ["1", "2", "4"].map((article) => ({ act_kind: "legge", act_number: "241", act_year: 1990, article })) });
    expect(out).toContain("[2] LEGGE 7 agosto 1990, n. 241, art. 1");
    expect(out).toContain("[4] LEGGE 7 agosto 1990, n. 241, art. 4");
    expect(f.most()).toBeGreaterThan(1);
  });

  it("ends at its time limit when the database does not answer: the text could not be read now", async () => {
    const f = fake241({ hang: true });
    const read = run(recordingSql().sql, normattivaProvider({ fetch: f.fetch, spacing: new Spacing(0) }), { callMs: 100 });
    const out = await Promise.race([read({ articles: [{ act_kind: "legge", act_number: "241", act_year: 1990, article: "3" }] }), new Promise<string>((ok) => setTimeout(() => ok("still waiting"), 3000))]);
    expect(out).toContain("the text could not be read now (the database of laws did not answer in time)");
  });

  it("asks the act and robots.txt once for articles read together, and no more of the API after it failed", async () => {
    // The real ratios scaled 1:20: 2 s apart, 12 s of wait at most, 20 s per call.
    const f = fake241({ api: 503 });
    const read = run(recordingSql().sql, normattivaProvider({ fetch: f.fetch, spacing: new Spacing(100, Date.now, 600) }), { callMs: 1500 });
    const out = await read({ articles: ["1", "2", "4"].map((article) => ({ act_kind: "legge", act_number: "241", act_year: 1990, article })) });
    expect(out).not.toContain("could not be read now");
    for (const [i, n] of [[2, "1"], [3, "2"], [4, "4"]] as const) expect(out).toContain(`[${i}] LEGGE 7 agosto 1990, n. 241, art. ${n}`);
    expect({ search: f.count(/\/ricerca\/avanzata$/), api: f.api(), robots: f.count(/\/robots\.txt$/), pages: f.count(/\/uri-res\/N2Ls\?/) }).toEqual({ search: 1, api: 1, robots: 1, pages: 3 });
  });

  it("keeps of the commi the model names only those shaped as a comma's number", () => {
    const r = lawRequestOf(stub({}), { act_kind: "legge", act_number: "241", act_year: 1990, article: "3", commi: ["1, 2 e 3 del presente articolo", "4", "5-bis", " 6 ter ", "12345678901234567", "comma 7"] }, []);
    expect(r).toMatchObject({ article: "3", commi: ["4", "5-bis", "6 ter"] });
  });

  it("gives back the reads its queue refused before anything was sent; not one refused after a request left", async () => {
    // The queue lets one request through a minute: the one taken here, so the read's first request is refused.
    const spacing = new Spacing(60_000, Date.now, 0);
    await spacing.take();
    const refused = recordingSql();
    const out = await run(refused.sql, normattivaProvider({ fetch: fake241().fetch, spacing }), { conversationId: "conv_x" })({ articles: [{ act_kind: "legge", act_number: "241", act_year: 1990, article: "3" }] });
    expect(out).toContain("too many readings wait");
    expect(refused.statements.find((x) => x.text.startsWith("UPDATE conversations SET law_reads = greatest"))?.values).toContain(1);
    expect(refused.statements.find((x) => x.text.startsWith("UPDATE law_reads SET reads = greatest"))?.values).toContain(1);

    // The act was asked for (a request left), then the article's request was refused: the read counts.
    const sent = recordingSql();
    await run(sent.sql, normattivaProvider({ fetch: fake241().fetch, spacing: new Spacing(60_000, Date.now, 0) }), { conversationId: "conv_x" })({ articles: [{ act_kind: "legge", act_number: "241", act_year: 1990, article: "3" }] });
    expect(sent.statements.some((x) => /greatest/.test(x.text))).toBe(false);
  });
});

describe("the article reader on a page whose comma blocks are nested", () => {
  it("cuts each comma at the next one: 4,000 nested blocks in well under a second, each comma its own text", () => {
    const n = 4000;
    const html = `<div class="bodyTesto"><h2 class="article-num-akn">Art. 1</h2>${Array.from({ length: n }, (_, i) => `<div class="art-comma-div-akn"><span class="comma-num-akn">${i + 1}. </span>Testo del comma ${i + 1}.`).join("")}${"</div>".repeat(n)}</div>`;
    const started = performance.now();
    const a = articleFromHtml(html);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(a.commi).toHaveLength(n);
    expect(a.commi[0]).toEqual({ num: "1", text: "Testo del comma 1." });
    expect(a.commi[n - 1]).toEqual({ num: String(n), text: `Testo del comma ${n}.` });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// With Postgres: the limits carried and refused reads take

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://comune.example";

/** Reads L. 241/1990 art. 10-bis when asked a first question; a follow-up given that article answers without citing it. */
class FollowUpModel implements ChatModel {
  readonly id = "law-follow-up";
  readonly provider = "test";
  readonly model = "law-follow-up";
  requests: ChatRequest[] = [];
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    if (!req.tools && /follow-up|standalone|grade answers|safety classifier/.test(req.system)) return;
    this.requests.push(req);
    const last = req.messages.at(-1)!;
    if (last.role === "tool") {
      const index = /<source index="(\d+)"/.exec(last.results[0]!.content)?.[1];
      yield { type: "text", text: `Secondo l'art. 10-bis della legge 241/1990 ogni provvedimento amministrativo deve essere motivato [${index}].` };
    } else if (last.role === "user" && /read again now/.test(last.content)) {
      yield { type: "text", text: "Non saprei dirlo." };
    } else if (last.role === "user" && /preavviso/.test(last.content) && req.tools?.some((t) => t.name === LAW_TOOL)) {
      yield { type: "tool_call", call: { id: "tu_law", name: LAW_TOOL, input: { articles: [{ act_kind: "legge", act_number: "241", act_year: 1990, article: "10-bis" }] } } };
    } else {
      yield { type: "text", text: "Le fonti non lo dicono." };
    }
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

describe.skipIf(!DB)("law reads carried or refused (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let token: string;
  let tenantId: string;
  let assistantId: string;
  const model = new FollowUpModel();
  const f = fake241();

  const req = (method: string, path: string, opts: { token?: string; body?: unknown } = {}) =>
    app.request(path, {
      method,
      headers: { origin: ORIGIN, ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.body !== undefined ? { "content-type": "application/json" } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const body = await r.text();
    if (status !== undefined) expect(r.status, body).toBe(status);
    return body ? JSON.parse(body) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }), status);
  const askIn = async (content: string, conversation?: string) => {
    const conv = conversation ?? ((await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string);
    const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content } }), 202);
    for (let i = 0; i < 200; i++) {
      const run = await json(req("GET", `/v1/runs/${r.run.id}`, { token }));
      if (run.status !== "queued" && run.status !== "running") break;
      await new Promise((ok) => setTimeout(ok, 25));
    }
    return { conv, runId: r.run.id as string };
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", RATE_LIMIT_RUNS_PER_MINUTE: "1000" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(model, ["standard"]);
    s = createServices(cfg, { sql, log: silent, models });
    app = createApp(s);
    useLawProvider("normattiva", normattivaProvider({ fetch: f.fetch, spacing: new Spacing(0) }));
    tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    const a = await admin("POST", "/assistants", { name: "Comune", followUps: false, queryRewrite: false, lawSources: SETTINGS }, 201);
    assistantId = a.id;
    const w = await admin("POST", "/widgets", { assistantId, name: "Portale", allowedOrigins: [ORIGIN] }, 201);
    token = (await json(req("POST", "/v1/sessions", { body: { widgetId: w.widget.id, anonymousId: "law-follow-up-abcdefghijklmnop" } }), 201)).token;
  });

  beforeEach(() => {
    model.requests = [];
  });

  afterAll(async () => {
    useLawProvider("normattiva", null);
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("counts a carried passage as the earlier topic's: a follow-up that cites nothing is a question without an answer", async () => {
    const first = await askIn("Cos'è il preavviso di rigetto?");
    const next = await askIn("E quanto tempo ho?", first.conv);
    const prompt = model.requests.at(-1)!.messages.at(-1)!;
    expect(prompt.role === "user" && prompt.content).toMatch(/The sources \[1\] are articles of law the previous answer/);
    const [row] = await sql<{ source_count: number; unanswered: boolean }[]>`SELECT source_count, unanswered FROM runs WHERE id = ${next.runId}`;
    expect(row).toEqual({ source_count: 0, unanswered: true });
  });

  it("gives back to the conversation and the day a read the queue refused before anything was sent", async () => {
    const { conv } = await askIn("Buongiorno");
    const spacing = new Spacing(60_000, Date.now, 0);
    await spacing.take();
    const read = lawReading(
      { sql, provider: normattivaProvider({ fetch: fake241().fetch, spacing }), log: silent },
      { tenantId, assistantId, conversationId: conv, settings: SETTINGS, sources: [], signal: never, language: "it" },
    );
    const [before] = await sql<{ reads: number }[]>`SELECT coalesce(sum(reads), 0)::int AS reads FROM law_reads WHERE tenant_id = ${tenantId} AND assistant_id = ${assistantId}`;
    expect(await read({ articles: [{ act_kind: "legge", act_number: "241", act_year: 1990, article: "3" }] })).toContain("too many readings wait");
    const [c] = await sql<{ law_reads: number | null }[]>`SELECT law_reads FROM conversations WHERE id = ${conv}`;
    expect(c!.law_reads ?? 0).toBe(0);
    const [after] = await sql<{ reads: number }[]>`SELECT coalesce(sum(reads), 0)::int AS reads FROM law_reads WHERE tenant_id = ${tenantId} AND assistant_id = ${assistantId}`;
    expect(after!.reads).toBe(before!.reads);
  });

  it("takes a preview's carried articles from the previews' day counter, and reads none once it is used up", async () => {
    const link = (n: string) => `https://www.normattiva.it/uri-res/N2Ls?${L241}~art${n}!vig=2026-12-21`;
    const history = [
      { role: "user", content: "Cos'è il preavviso di rigetto?" },
      { role: "assistant", content: `Vedi [art. 1](${link("1")}), [art. 2](${link("2")}) e [art. 4](${link("4")}).` },
    ];
    const preview = () => admin("POST", "/assistants/preview", { draft: { name: "Prova", lawSources: { ...SETTINGS, perDay: 3 } }, question: "E quanto tempo ho?", history }, 200);
    const counted = async () => (await sql<{ reads: number }[]>`SELECT reads FROM law_reads WHERE tenant_id = ${tenantId} AND assistant_id = 'ast_preview:test'`)[0]?.reads ?? 0;
    // A new server: nothing read earlier is kept.
    useLawProvider("normattiva", normattivaProvider({ fetch: f.fetch, spacing: new Spacing(0) }));
    const asked = f.api();
    await preview();
    expect(await counted()).toBe(3);
    expect(f.api() - asked).toBe(3);
    const prompt = model.requests.at(-1)!.messages.at(-1)!;
    expect(prompt.role === "user" && prompt.content).toContain("read again now");

    // The day's three are used: the next preview reads nothing of its history's articles.
    useLawProvider("normattiva", normattivaProvider({ fetch: f.fetch, spacing: new Spacing(0) }));
    const again = f.calls.length;
    await preview();
    expect(f.calls.length).toBe(again);
    expect(await counted()).toBe(3);
    const next = model.requests.at(-1)!.messages.at(-1)!;
    expect(next.role === "user" && next.content).not.toContain("read again now");
  });
});
