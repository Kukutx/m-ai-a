/**
 * National law texts (1.0.54): the Normattiva provider on recorded answers of its API and pages and on a cut of a
 * collection's Akoma Ntoso file (no test calls Normattiva), the answer check, the hold of what streams, and (with
 * Postgres) the tool in widget answers with Normattiva down.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_LAW_SOURCES, LawSources, MUNICIPAL_LAW_ARTICLES } from "@m-ai-a/protocol";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { Spacing } from "../src/knowledge/lawTexts.js";
import { articleFromAkn, italianLawReferences, NORMATTIVA_LIMITS, normattivaProvider, parseArticleUrn, robotsAllow, type NormattivaFetch } from "../src/knowledge/normattiva.js";
import { messages } from "../src/i18n/messages.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest, SourcePassage } from "../src/models/types.js";
import { LAW_TOOL, useLawProvider } from "../src/runs/lawArticles.js";
import { LawHold, lawChecked, lawUnitVerdict } from "../src/runs/lawCheck.js";
import { createServices } from "../src/services.js";

const fx = (name: string) => readFileSync(new URL(`./fixtures/normattiva/${name}`, import.meta.url), "utf8");
const TODAY = "2026-12-17";
const API = "https://api.normattiva.it/t/normattiva.api/bff-opendata/v1/api/v1";

/** A search answer of the API for one act, in the recorded shape. */
const searchFor = (kind: string, number: number, day: string) => {
  const rec = JSON.parse(fx("api-search-l241-1990.json"));
  const [y, m, d] = day.split("-");
  const a = rec.listaAtti[0];
  Object.assign(a, { denominazioneAtto: kind, numeroProvvedimento: String(number), numeroAtto: String(number), annoProvvedimento: y, meseProvvedimento: String(Number(m)), giornoProvvedimento: String(Number(d)), descrizioneAtto: `${kind} ${Number(d)} x ${y}, n. ${number}` });
  return JSON.stringify(rec);
};
const SEARCH: Record<string, string> = {
  "LEGGE:241:1990": fx("api-search-l241-1990.json"),
  "LEGGE:160:2019": searchFor("LEGGE", 160, "2019-12-27"),
  "DECRETO LEGISLATIVO:267:2000": searchFor("DECRETO LEGISLATIVO", 267, "2000-08-18"),
  "LEGGE:1:1980": searchFor("LEGGE", 1, "1980-01-01"),
};
const ROBOTS = "User-agent: *\nDisallow: /do/\nDisallow: /ricerca/\n";

type Answer = string | number | Error;
/** Serves recorded answers: search by act, texts by URN, pages by address; records every request. */
function fakeNormattiva(o: { texts?: Record<string, Answer>; pages?: Record<string, Answer>; robots?: Answer; search?: Answer } = {}) {
  const calls: { url: string; method: string; body?: unknown }[] = [];
  const fetch: NormattivaFetch = async (req) => {
    calls.push({ url: req.url, method: req.method, body: req.body });
    let a: Answer | undefined;
    if (req.url === `${API}/ricerca/avanzata`) {
      const b = req.body as { denominazioneAtto: string; numeroProvvedimento: number; annoProvvedimento: number };
      a = o.search ?? SEARCH[`${b.denominazioneAtto}:${b.numeroProvvedimento}:${b.annoProvvedimento}`] ?? JSON.stringify({ listaAtti: [] });
    } else if (req.url === `${API}/atto/dettaglio-atto-urn`) a = o.texts?.[(req.body as { urn: string }).urn] ?? 500;
    else if (req.url === "https://www.normattiva.it/robots.txt") a = o.robots ?? ROBOTS;
    else a = o.pages?.[req.url] ?? 404;
    if (a instanceof Error) throw a;
    return typeof a === "number" ? { status: a, body: "" } : { status: 200, body: a };
  };
  return { fetch, calls };
}
const provider = (f: ReturnType<typeof fakeNormattiva>, more: { localDir?: string; now?: () => Date } = {}) =>
  normattivaProvider({ fetch: f.fetch, spacing: new Spacing(0), now: more.now ?? (() => new Date(`${TODAY}T10:00:00Z`)), localDir: more.localDir ?? null });
const ask = (ref: string, commi: string[] = []) => ({ ...parseArticleUrn(ref)!, commi });

const L241_3 = "urn:nir:stato:legge:1990-08-07;241~art3";
const PAGE_241_3 = `https://www.normattiva.it/uri-res/N2Ls?${L241_3}!vig=${TODAY}`;
const L160_1 = "urn:nir:stato:legge:2019-12-27;160~art1";
const PAGE_160_1 = `https://www.normattiva.it/uri-res/N2Ls?${L160_1}!vig=${TODAY}`;
const TUEL_50 = "urn:nir:stato:decreto.legislativo:2000-08-18;267~art50";

describe("reading an article from Normattiva", () => {
  it("reads it through the API: the act, the heading, the commi, the date in force and the link to that version", async () => {
    const f = fakeNormattiva({ texts: { [L241_3]: fx("api-l241-1990-art3.json") } });
    const r = await provider(f).read(ask(L241_3), { today: TODAY });
    expect(r).toMatchObject({ ok: true, via: "api", actKey: "legge:241:1990", article: "3", heading: "Motivazione del provvedimento", inForceFrom: "2005-03-08", link: PAGE_241_3 });
    if (!r.ok) throw new Error("not read");
    expect(r.actTitle).toBe("LEGGE 7 agosto 1990, n. 241");
    expect(r.commi.map((c) => c.num)).toEqual(["1", "2", "3", "4"]);
    // The ((…)) marks of the amendments are not part of the text.
    expect(r.commi.map((c) => c.text).join(" ")).not.toMatch(/\(\(|\)\)/);
    expect(f.calls.map((c) => c.url)).toEqual([`${API}/ricerca/avanzata`, `${API}/atto/dettaglio-atto-urn`]);
  });

  it("chooses the version in force by its dates, never by its place in the list", async () => {
    const rec = JSON.parse(fx("api-tuel-art50.json"));
    rec.data.lista.reverse();
    expect(rec.data.lista[0].articoloDataInizioVigenza).toBe("0");
    const r = await provider(fakeNormattiva({ texts: { [TUEL_50]: JSON.stringify(rec) } })).read(ask(TUEL_50), { today: TODAY });
    expect(r).toMatchObject({ ok: true, via: "api", inForceFrom: "2018-12-04" });
  });

  it("reads the article's page when the API fails, and lets the API rest: a 500 never means «not found»", async () => {
    const f = fakeNormattiva({ pages: { [PAGE_241_3]: fx("page-l241-1990-art3.html") } });
    const p = provider(f);
    const r = await p.read(ask(L241_3), { today: TODAY });
    expect(r).toMatchObject({ ok: true, via: "page", inForceFrom: "2005-03-08", heading: "Motivazione del provvedimento", link: PAGE_241_3 });
    // Only the article's own address, in today's version; never a search page.
    expect(f.calls.filter((c) => c.method === "GET").map((c) => c.url)).toEqual(["https://www.normattiva.it/robots.txt", PAGE_241_3]);
    // Another article within five minutes: the API is not asked again.
    await p.read(ask("urn:nir:stato:legge:1990-08-07;241~art4"), { today: TODAY });
    expect(f.calls.filter((c) => c.url.endsWith("/dettaglio-atto-urn"))).toHaveLength(1);
  });

  it("says the text could not be read, never that the law does not exist, when nothing answers; and asks again later", async () => {
    const f = fakeNormattiva({ texts: { [L241_3]: new Error("ECONNRESET") }, pages: { [PAGE_241_3]: 503 } });
    const p = provider(f);
    const r = await p.read(ask(L241_3), { today: TODAY });
    expect(r).toMatchObject({ ok: false, outcome: "unavailable" });
    const again = await p.read(ask(L241_3), { today: TODAY });
    expect(again).toMatchObject({ ok: false, outcome: "unavailable" });
    expect(f.calls.filter((c) => c.url === PAGE_241_3)).toHaveLength(2);
  });

  it("never reads a page that robots.txt forbids", async () => {
    const f = fakeNormattiva({ robots: "User-agent: *\nDisallow: /uri-res/\n", pages: { [PAGE_241_3]: fx("page-l241-1990-art3.html") } });
    const r = await provider(f).read(ask(L241_3), { today: TODAY });
    expect(r).toMatchObject({ ok: false, outcome: "unavailable" });
    expect(f.calls.some((c) => c.url === PAGE_241_3)).toBe(false);
    expect(robotsAllow(ROBOTS, "/uri-res/N2Ls")).toBe(true);
    expect(robotsAllow("User-agent: *\nDisallow: /\n", "/uri-res/N2Ls")).toBe(false);
  });

  it("says a comma beyond where a long article is cut is missing, never takes it from the others", async () => {
    // The API and the page both stop at comma 100 of L. 160/2019, art. 1 (884 commi).
    const r = await provider(fakeNormattiva({ pages: { [PAGE_160_1]: fx("page-l160-2019-art1.html") } })).read(ask(L160_1, ["741"]), { today: TODAY });
    expect(r).toMatchObject({ ok: true, via: "page", commi: [], missing: ["741"], inForceFrom: "2026-11-27" });
  });

  it("says an article is not yet in force when only a later version is served", async () => {
    const r = await provider(fakeNormattiva({ pages: { [PAGE_160_1]: fx("page-l160-2019-art1-future.html") } })).read(ask(L160_1), { today: TODAY });
    expect(r).toMatchObject({ ok: false, outcome: "not_in_force" });
  });

  it("says an act that is not in Normattiva is not found, and refuses what is not an act's number", async () => {
    const p = provider(fakeNormattiva());
    expect(await p.read({ act: { kind: "legge", number: "999", year: 1990 }, article: "1", annex: null, commi: [] }, { today: TODAY })).toMatchObject({ ok: false, outcome: "not_found" });
    expect(await p.read({ act: { kind: "legge", number: "241; drop", year: 1990 }, article: "1", annex: null, commi: [] }, { today: TODAY })).toMatchObject({ ok: false, outcome: "refused" });
  });
});

describe("the local copy of Normattiva's collections", () => {
  let dir: string;
  const AKN = "2019-12-30_19G00165_VIGENZA_2026-11-27_V0.xml";
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "law-copy-"));
    mkdirSync(join(dir, "LEGGE_20191227_160"));
    writeFileSync(join(dir, "downloaded.txt"), "2026-12-10\n");
  });
  afterAll(() => dir && rmSync(dir, { recursive: true, force: true }));
  const withFile = (name = AKN) => copyFileSync(new URL(`./fixtures/normattiva/akn/${AKN}`, import.meta.url), join(dir, "LEGGE_20191227_160", name));

  it("gives the commi asked, as the text downloaded on that day, not as «in force since»", async () => {
    withFile();
    const f = fakeNormattiva();
    const r = await provider(f, { localDir: dir }).read(ask(L160_1, ["740", "741"]), { today: TODAY });
    expect(r).toMatchObject({ ok: true, via: "local", readOn: "2026-12-10", inForceFrom: null, missing: [] });
    if (!r.ok) throw new Error("not read");
    expect(r.commi.map((c) => c.num)).toEqual(["740", "741"]);
    expect(r.commi[0]!.text).toContain("A/1, A/8 o A/9");
    // Only the act was looked up; its text came from the copy.
    expect(f.calls.map((c) => c.url)).toEqual([`${API}/ricerca/avanzata`]);
  });

  it("says a repealed comma is repealed, never gives it as the rule", async () => {
    withFile();
    const r = await provider(fakeNormattiva(), { localDir: dir }).read(ask(L160_1, ["44"]), { today: TODAY });
    expect(r).toMatchObject({ ok: true, commi: [], repealed: ["44"] });
  });

  it("gives an update note marked as a note, apart from the rule", async () => {
    withFile();
    const r = await provider(fakeNormattiva(), { localDir: dir }).read(ask(L160_1, ["52"]), { today: TODAY });
    if (!r.ok) throw new Error("not read");
    expect(r.commi[0]!.notes?.[0]).toMatch(/^AGGIORNAMENTO \(1\) /);
    expect(r.commi[0]!.text).not.toContain("AGGIORNAMENTO");
  });

  it("reads only texts in force (VIGENZA), and not a copy older than its limit", async () => {
    withFile("2019-12-30_19G00165_ORIGINALE_V0.xml");
    const pages = { [PAGE_160_1]: fx("page-l160-2019-art1.html") };
    expect(await provider(fakeNormattiva({ pages }), { localDir: dir }).read(ask(L160_1, ["1"]), { today: TODAY })).toMatchObject({ ok: true, via: "page" });
    withFile();
    const later = () => new Date(Date.parse("2026-12-10T00:00:00Z") + (NORMATTIVA_LIMITS.localMaxAgeDays + 1) * 86_400_000);
    expect(await provider(fakeNormattiva({ pages }), { localDir: dir, now: later }).read(ask(L160_1, ["1"]), { today: TODAY })).toMatchObject({ ok: true, via: "page" });
  });

  it("gives an article without commi whole, cut at its limit, never «no such comma»", async () => {
    const long = "Le disposizioni si applicano ai comuni. ".repeat(400);
    writeFileSync(
      join(dir, "LEGGE_20191227_160", "1980-01-02_080U0001_VIGENZA_2026-01-01_V0.xml"),
      `<akomaNtoso><meta><FRBRalias name="urn:nir" value="urn:nir:stato:legge:1980-01-01;1"/></meta><body><article eId="art_5"><num>Art. 5.</num><heading>(Applicazione)</heading><content><p>${long}</p></content></article></body></akomaNtoso>`,
    );
    const a = articleFromAkn(readFileSync(join(dir, "LEGGE_20191227_160", "1980-01-02_080U0001_VIGENZA_2026-01-01_V0.xml"), "utf8"), "5");
    expect(a).toMatchObject({ commi: [], heading: "Applicazione" });
    const r = await provider(fakeNormattiva(), { localDir: dir }).read(ask("urn:nir:stato:legge:1980-01-01;1~art5"), { today: TODAY });
    expect(r).toMatchObject({ ok: true, via: "local", commi: [] });
    if (!r.ok) throw new Error("not read");
    expect(r.text!.length).toBe(NORMATTIVA_LIMITS.articleChars);
  });
});

describe("the setting", () => {
  it("is off by default, names its provider, and offers a list of articles for municipal questions", () => {
    expect(LawSources.parse({})).toEqual(DEFAULT_LAW_SOURCES);
    expect(DEFAULT_LAW_SOURCES).toMatchObject({ enabled: false, provider: "normattiva" });
    for (const a of MUNICIPAL_LAW_ARTICLES) expect(parseArticleUrn(a.ref), a.ref).not.toBeNull();
  });
});

describe("references to acts in a text", () => {
  it("finds the act and the article in the ways people write them", () => {
    const keys = (t: string) => italianLawReferences(t).map((r) => `${r.actKey}~${r.article}${r.comma ? `,${r.comma}` : ""}`);
    expect(keys("art. 46 del D.P.R. 445/2000")).toEqual(["dpr:445:2000~46"]);
    expect(keys("la legge 7 agosto 1990, n. 241, art. 10-bis")).toEqual(["legge:241:1990~10bis"]);
    expect(keys("articolo 1, comma 741, della legge n. 160 del 2019")).toEqual(["legge:160:2019~1,741"]);
    expect(keys("l'art. 50 del TUEL")).toEqual(["decreto.legislativo:267:2000~50"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// The check

const site = { references: italianLawReferences, site: "normattiva.it" };
const law = (index: number, actKey: string, article: string, commi: string[], content: string, url = `https://www.normattiva.it/uri-res/N2Ls?x~art${article}`): SourcePassage => ({
  index,
  documentId: `law:${url}`,
  // No number in the title: the numbers the check finds are the passage's own.
  title: "Legge sul procedimento amministrativo",
  url,
  heading: null,
  content,
  official: "normattiva.it",
  law: { provider: "normattiva", actKey, article, commi, whole: false },
});
const own = (index: number, content: string): SourcePassage => ({ index, documentId: `d${index}`, title: "Comune", url: "https://comune.example/p", heading: null, content });
const READ_10BIS = law(2, "legge:241:1990", "10-bis", ["1"], "1. Nei procedimenti ad istanza di parte il responsabile del procedimento comunica tempestivamente i motivi che ostano all'accoglimento della domanda. Entro il termine di dieci giorni dal ricevimento della comunicazione, gli istanti hanno il diritto di presentare per iscritto le loro osservazioni.");
const OWN_OFFICE = own(1, "L'Ufficio Protocollo è aperto dalle 9 alle 12, telefono 000 1234567. Il diritto di segreteria è di 16,79 euro.");
const SOURCES = [OWN_OFFICE, READ_10BIS];
const check = (text: string, sources = SOURCES) => lawChecked(text, { sources, provider: site, language: "it" });

describe("the check of an answer that relies on law texts", () => {
  it("takes out, whole, a sentence that names an article the run did not read, and says so with the link of one read", () => {
    const r = check("Puoi rispondere entro 10 giorni [2]. Secondo l'art. 22 della legge 241/1990 puoi chiedere gli atti entro 30 giorni.");
    expect(r.text).toContain("Puoi rispondere entro 10 giorni [2].");
    expect(r.text).not.toContain("art. 22");
    expect(r.text).not.toContain("30 giorni");
    expect(r.dropped).toEqual(["Secondo l'art. 22 della legge 241/1990 puoi chiedere gli atti entro 30 giorni."]);
    expect(r.text).toContain("Non ho trovato il testo in vigore della norma");
    expect(r.text).toContain(`[normattiva.it](${READ_10BIS.url})`);
  });

  it("takes out a sentence on a read article whose number the article does not state; «dieci» and «10» are the same", () => {
    expect(check("Secondo l'art. 10-bis della legge 241/1990 hai 15 giorni per rispondere [2].").dropped).toHaveLength(1);
    expect(check("Secondo l'art. 10-bis della legge 241/1990 hai 10 giorni per rispondere [2].").dropped).toEqual([]);
    expect(check("Hai dieci giorni per rispondere [2].").dropped).toEqual([]);
  });

  it("keeps a law the organisation's own page names, as that page says it", () => {
    const page = own(1, "Ai sensi dell'art. 46 del D.P.R. 445/2000 la residenza si può autocertificare.");
    expect(check("Puoi autocertificare la residenza (art. 46 del D.P.R. 445/2000) [1].", [page, READ_10BIS]).dropped).toEqual([]);
  });

  it("keeps the numbers of the organisation's own pages: hours, phone numbers, fees", () => {
    expect(check("L'Ufficio Protocollo è aperto dalle 9 alle 12 [1]. Chiama lo 000 1234567. Il diritto è di 16,79 euro.").dropped).toEqual([]);
  });

  it("once a law was read, takes out a sentence that cites nothing and gives a number no passage states", () => {
    expect(check("Hai 60 giorni per fare ricorso.").dropped).toEqual(["Hai 60 giorni per fare ricorso."]);
    // Before any law was read, the same sentence is the organisation's matter: the check leaves it.
    expect(check("Hai 60 giorni per fare ricorso.", [OWN_OFFICE]).dropped).toEqual([]);
  });

  it("takes a list out with the sentence that introduces it", () => {
    const r = check("Secondo l'art. 25 della legge 241/1990 puoi:\n- chiedere il riesame\n- fare ricorso al TAR\n\nPer il resto rivolgiti all'Ufficio Protocollo [1].");
    expect(r.dropped).toHaveLength(3);
    expect(r.text).toMatch(/^Per il resto rivolgiti all'Ufficio Protocollo \[1\]\./);
  });

  it("takes out the «taken from normattiva.it» line when no law is left", () => {
    const r = check("Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it. Secondo l'art. 22 della legge 241/1990 puoi chiedere gli atti.", [OWN_OFFICE]);
    expect(r.text).not.toContain("l'ho presa");
    expect(r.text).toBe("Non ho trovato il testo in vigore della norma su cui si basava una parte della risposta, quindi l'ho tolta.");
  });

  it("leaves an answer with nothing to take out exactly as it was", () => {
    const text = "Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it. Secondo l'art. 10-bis della legge 241/1990 hai dieci giorni [2].";
    expect(check(text)).toEqual({ text, dropped: [] });
  });
});

describe("what the visitor sees while the answer is written", () => {
  const stream = (pieces: string[], sources = SOURCES) => {
    const hold = new LawHold((u) => lawUnitVerdict(u, { sources, provider: site }));
    let shown = "";
    for (const p of pieces) shown += hold.take(p);
    shown += hold.rest();
    return { shown, held: hold.held };
  };
  // The answer arrives in pieces that cut words and sentences.
  const pieces = (t: string) => t.match(/[\s\S]{1,7}/g)!;

  it("shows the sentences that pass as they come, and holds the rest from the first that would be taken out", () => {
    const text = "Puoi rispondere entro 10 giorni [2]. Secondo l'art. 22 della legge 241/1990 hai 30 giorni. L'ufficio è aperto dalle 9 alle 12 [1].";
    const { shown, held } = stream(pieces(text));
    expect(shown).toBe("Puoi rispondere entro 10 giorni [2].");
    expect(held).toBe(true);
    // What was shown is kept by the check at the end: the final text starts with it.
    expect(check(text).text.startsWith(shown)).toBe(true);
  });

  it("holds the «taken from normattiva.it» line, which the check takes out when no law is left", () => {
    const text = "Il Comune non lo indica. Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it. Secondo l'art. 22 della legge 241/1990 puoi chiedere gli atti.";
    const { shown } = stream(pieces(text), [OWN_OFFICE]);
    expect(shown).toBe("Il Comune non lo indica.");
    expect(check(text, [OWN_OFFICE]).text).not.toContain("normattiva.it");
  });

  it("shows the «taken from normattiva.it» line, and what follows it, once a sentence of law passes", () => {
    const text = "Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it. Il testo ufficiale è quello della Gazzetta Ufficiale.\n\nHai dieci giorni per rispondere [2]. Secondo l'art. 22 della legge 241/1990 hai 30 giorni.";
    const { shown, held } = stream(pieces(text));
    expect(shown).toBe("Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it. Il testo ufficiale è quello della Gazzetta Ufficiale.\n\nHai dieci giorni per rispondere [2].");
    expect(held).toBe(true);
    expect(check(text).text.startsWith(shown)).toBe(true);
  });

  it("holds nothing of an answer the check leaves as it is, the organisation's numbers included", () => {
    const text = "L'Ufficio Protocollo è aperto dalle 9 alle 12 [1].\n\nChiama lo 000 1234567. Hai dieci giorni per rispondere [2].";
    expect(stream(pieces(text))).toEqual({ shown: text, held: false });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// In widget answers (postgres)

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://comune.example";

/** Reads L. 241/1990 art. 10-bis when it has the tool; then answers from the passage, or from memory when none came. */
class LawModel implements ChatModel {
  readonly id = "law";
  readonly provider = "test";
  readonly model = "law";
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
      const text = index
        ? `Il Comune non lo indica. Puoi presentare osservazioni entro dieci giorni [${index}]. Secondo l'art. 10-bis della legge 241/1990 il termine resta sospeso [${index}].`
        : "Il Comune non lo indica. Secondo l'art. 10-bis della legge 241/1990 hai 30 giorni per rispondere.";
      for (const piece of text.match(/[\s\S]{1,9}/g)!) yield { type: "text", text: piece };
    } else if (req.tools?.some((t) => t.name === LAW_TOOL)) {
      yield { type: "tool_call", call: { id: "tu_law", name: LAW_TOOL, input: { articles: [{ act_kind: "legge", act_number: "241", act_year: 1990, article: "10-bis" }] } } };
    } else {
      yield { type: "text", text: "Le fonti non lo dicono." };
    }
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

describe.skipIf(!DB)("law texts in answers (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let token: string;
  let assistantId: string;
  const model = new LawModel();
  const PAGE_10BIS = `https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241~art10bis!vig=`;
  const API_10BIS = (() => {
    const rec = JSON.parse(fx("api-l241-1990-art3.json"));
    rec.data.atto.articoloHtml = `<div class="bodyTesto"><h2 class="article-num-akn" id="art_10-bis">Art. 10-bis</h2><div class="article-heading-akn">(Comunicazione dei motivi ostativi all'accoglimento dell'istanza)</div><div class="art-comma-div-akn"><span class="comma-num-akn">1. </span><span class="art_text_in_comma">Nei procedimenti ad istanza di parte il responsabile del procedimento, prima della formale adozione di un provvedimento negativo, comunica tempestivamente agli istanti i motivi che ostano all'accoglimento della domanda. Entro il termine di dieci giorni dal ricevimento della comunicazione, gli istanti hanno il diritto di presentare per iscritto le loro osservazioni.</span></div></div>`;
    return JSON.stringify(rec);
  })();
  let down = false;
  const f = fakeNormattiva();
  const fetch: NormattivaFetch = async (req) => {
    if (down) throw new Error("ECONNREFUSED");
    if (req.url.endsWith("/dettaglio-atto-urn")) return { status: 200, body: API_10BIS };
    return f.fetch(req);
  };

  const req = (method: string, path: string, opts: { token?: string; body?: unknown } = {}) =>
    app.request(path, {
      method,
      headers: { origin: ORIGIN, ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.body !== undefined ? { "content-type": "application/json" } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }), status);
  /** The answer as stored, and what was sent of it before the end (message.delta). */
  const ask = async (content: string) => {
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content } }), 202);
    for (let i = 0; i < 200; i++) {
      const run = await json(req("GET", `/v1/runs/${r.run.id}`, { token }));
      if (run.status !== "queued" && run.status !== "running") break;
      await new Promise((ok) => setTimeout(ok, 25));
    }
    const raw = await (await req("GET", `/v1/runs/${r.run.id}/events`, { token })).text();
    const events = raw.split("\n\n").map((x) => x.split("\n").find((l) => l.startsWith("data: "))).filter(Boolean).map((l) => JSON.parse(l!.slice(6)));
    const streamed = events.filter((e) => e.type === "message.delta").map((e) => e.data.text).join("");
    const msgs = await json(req("GET", `/v1/conversations/${conv}/messages`, { token }));
    return { message: msgs.items.at(-1) as { content: string; citations: { url: string | null }[] }, streamed, steps: events.filter((e) => e.type === "tool.started").map((e) => e.data.title) };
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", RATE_LIMIT_RUNS_PER_MINUTE: "1000" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(model, ["standard"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    useLawProvider("normattiva", normattivaProvider({ fetch, spacing: new Spacing(0) }));
    const tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    const a = await admin("POST", "/assistants", { name: "Comune", followUps: false, queryRewrite: false }, 201);
    expect(a.lawSources).toEqual(DEFAULT_LAW_SOURCES);
    assistantId = a.id;
    const w = await admin("POST", "/widgets", { assistantId, name: "Portale", allowedOrigins: [ORIGIN] }, 201);
    token = (await json(req("POST", "/v1/sessions", { body: { widgetId: w.widget.id, anonymousId: "law-test-abcdefghijklmnopqr" } }), 201)).token;
  });

  beforeEach(() => {
    model.requests = [];
    down = false;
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

  it("offers no law texts while off", async () => {
    const { message } = await ask("Cos'è il preavviso di rigetto?");
    expect(message.content).toBe("Le fonti non lo dicono.");
    expect(model.requests.every((r) => !r.tools?.some((t) => t.name === LAW_TOOL))).toBe(true);
  });

  it("answers from the article read, with its own link, showing the step", async () => {
    const a = await admin("PATCH", `/assistants/${assistantId}`, { lawSources: { ...DEFAULT_LAW_SOURCES, enabled: true } }, 200);
    expect(a.lawSources.enabled).toBe(true);
    const { message, streamed, steps } = await ask("Cos'è il preavviso di rigetto?");
    expect(steps).toEqual(["Lettura della norma"]);
    expect(message.content).toContain("entro dieci giorni");
    expect(message.content).toContain("art. 10-bis della legge 241/1990");
    expect(message.citations.some((c) => c.url?.startsWith(PAGE_10BIS))).toBe(true);
    expect(streamed).toContain("dieci giorni");
  });

  it("with Normattiva down, never shows a law from memory: the sentence goes before the visitor sees it", async () => {
    down = true;
    // A new server: nothing read earlier is kept.
    useLawProvider("normattiva", normattivaProvider({ fetch, spacing: new Spacing(0) }));
    const { message, streamed } = await ask("Entro quando rispondo al preavviso di rigetto?");
    const tool = model.requests.at(-1)!.messages.at(-1)!;
    expect(tool.role === "tool" && tool.results[0]!.content).toMatch(/could not be read now[\s\S]*Do not answer it from memory/);
    expect(message.content).not.toContain("30 giorni");
    expect(message.content).toContain("Il Comune non lo indica.");
    // In the answer's language (here the assistant's: no model detects the visitor's).
    expect(message.content).toMatch(new RegExp(`${messages("en").lawNotRead}|${messages("it").lawNotRead}`.replace(/[.()]/g, "\\$&")));
    expect(streamed).not.toContain("10-bis");
    expect(streamed).not.toContain("30 giorni");
  });
});
