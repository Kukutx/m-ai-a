/**
 * National law texts (1.0.54): the Normattiva provider on recorded answers of its API and pages and on a cut of a
 * collection's Akoma Ntoso file (no test calls Normattiva), the answer check, the hold of what streams, and (with
 * Postgres) the tool in widget answers with Normattiva down.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_LAW_SOURCES, LawSources, MUNICIPAL_LAW_ARTICLES } from "@m-ai-a/protocol";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createSource, createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { apiScopeKey } from "../src/knowledge/apiSyncState.js";
import { upsertDocument } from "../src/knowledge/ingest.js";
import { Spacing, SpacingBusy } from "../src/knowledge/lawTexts.js";
import { LIST_TOTALS_ID } from "../src/knowledge/listings.js";
import { articleFromAkn, articleFromHtml, italianLawReferences, linkedRequest, NORMATTIVA_LIMITS, normattivaProvider, parseArticleUrn, robotsAllow, type NormattivaFetch } from "../src/knowledge/normattiva.js";
import { messages } from "../src/i18n/messages.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest, SourcePassage } from "../src/models/types.js";
import { carryEarlierLaw, earlierLawRequests, LAW_TOOL, lawPassage, lawPassageWhole, lawToolDef, useLawProvider, type EarlierTurn } from "../src/runs/lawArticles.js";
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

  it("reads a decree of the President from its page, never asking the API that refuses its address", async () => {
    const dpr = "urn:nir:presidente.repubblica:decreto:2000-12-28;445~art46";
    const page = `https://www.normattiva.it/uri-res/N2Ls?${dpr}!vig=${TODAY}`;
    SEARCH["DECRETO DEL PRESIDENTE DELLA REPUBBLICA:445:2000"] = searchFor("DECRETO DEL PRESIDENTE DELLA REPUBBLICA", 445, "2000-12-28");
    const f = fakeNormattiva({ pages: { [page]: fx("page-l241-1990-art3.html").replace(/Art\. 3/g, "Art. 46").replace(/id="art_3"/g, 'id="art_46"') } });
    await provider(f).read(ask(dpr), { today: TODAY });
    expect(f.calls.some((c) => c.url.endsWith("/dettaglio-atto-urn"))).toBe(false);
    expect(f.calls.some((c) => c.url === page)).toBe(true);
  });

  it("reads a decree of the President of the Council of Ministers from its page too: the API refuses its address", async () => {
    const dpcm = "urn:nir:presidente.consiglio.ministri:decreto:2014-11-10;194~art1";
    const page = `https://www.normattiva.it/uri-res/N2Ls?${dpcm}!vig=${TODAY}`;
    SEARCH["DECRETO DEL PRESIDENTE DEL CONSIGLIO DEI MINISTRI:194:2014"] = searchFor("DECRETO DEL PRESIDENTE DEL CONSIGLIO DEI MINISTRI", 194, "2014-11-10");
    const f = fakeNormattiva({ pages: { [page]: fx("page-l241-1990-art3.html").replace(/Art\. 3/g, "Art. 1").replace(/id="art_3"/g, 'id="art_1"') } });
    await provider(f).read(ask(dpcm), { today: TODAY });
    expect(f.calls.some((c) => c.url.endsWith("/dettaglio-atto-urn"))).toBe(false);
    expect(f.calls.some((c) => c.url === page)).toBe(true);
  });

  it("says an act that is not in Normattiva is not found, and refuses what is not an act's number", async () => {
    const p = provider(fakeNormattiva());
    expect(await p.read({ act: { kind: "legge", number: "999", year: 1990 }, article: "1", annex: null, commi: [] }, { today: TODAY })).toMatchObject({ ok: false, outcome: "not_found" });
    expect(await p.read({ act: { kind: "legge", number: "241; drop", year: 1990 }, article: "1", annex: null, commi: [] }, { today: TODAY })).toMatchObject({ ok: false, outcome: "refused" });
  });

  it("sends nothing for digits that are not an act's (a phone number, a tax code): year, number, article, annex", async () => {
    const f = fakeNormattiva({ texts: { [L241_3]: fx("api-l241-1990-art3.json") } });
    const p = provider(f);
    const base = { act: { kind: "legge", number: "241", year: 1990 }, article: "3", annex: null, commi: [] };
    for (const wrong of [
      { ...base, act: { ...base.act, year: 3331234567 } },
      { ...base, act: { ...base.act, year: 1799 } },
      { ...base, act: { ...base.act, year: 2028 } },
      { ...base, act: { ...base.act, number: "333123" } },
      { ...base, article: "3331234567" },
      { ...base, article: "33312" },
      { ...base, article: "3-mario" },
      { ...base, annex: 21 },
      { ...base, annex: 0 },
    ]) expect(await p.read(wrong, { today: TODAY }), JSON.stringify(wrong)).toMatchObject({ ok: false, outcome: "refused" });
    expect(f.calls).toEqual([]);
    // The shapes acts have still go out.
    expect(await p.read({ ...base, act: { ...base.act, year: 2027 } }, { today: TODAY })).not.toMatchObject({ outcome: "refused" });
    expect(await p.read({ ...base, act: { ...base.act, number: "12345" }, article: "1234-quinquiesdecies", annex: 20 }, { today: TODAY })).not.toMatchObject({ outcome: "refused" });
  });

  it("never takes from the API a version that comes into force later: today's is read from the page", async () => {
    const rec = JSON.parse(fx("api-l241-1990-art3.json"));
    rec.data.atto.articoloDataInizioVigenza = "20270301";
    rec.data.atto.articoloDataFineVigenza = "99999999";
    const f = fakeNormattiva({ texts: { [L241_3]: JSON.stringify(rec) }, pages: { [PAGE_241_3]: fx("page-l241-1990-art3.html") } });
    const r = await provider(f).read(ask(L241_3), { today: TODAY });
    expect(r).toMatchObject({ ok: true, via: "page" });
    expect(f.calls.some((c) => c.url === PAGE_241_3)).toBe(true);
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

  it("gives the commi asked, in force on the day of the copy: the file's date is the act's version, not the article's", async () => {
    withFile();
    const f = fakeNormattiva();
    const r = await provider(f, { localDir: dir }).read(ask(L160_1, ["740", "741"]), { today: TODAY });
    expect(r).toMatchObject({ ok: true, via: "local", readOn: "2026-12-10", inForceFrom: null, missing: [] });
    if (!r.ok) throw new Error("not read");
    // The answer may give the copy's day, never the act's version date as the article's.
    const passage = lawPassage(r, 2, "normattiva.it", true);
    expect(passage.modified).toBe("2026-12-10");
    const sources = [OWN_OFFICE, passage];
    const right = "Secondo l'art. 1 della legge 160/2019, testo vigente al 10 dicembre 2026, l'abitazione principale non paga l'IMU [2].";
    expect(lawChecked(right, { sources, provider: site, language: "it" }).dropped).toEqual([]);
    const wrong = "Secondo l'art. 1 della legge 160/2019, in vigore dal 27 novembre 2026, l'abitazione principale non paga l'IMU [2].";
    expect(lawChecked(wrong, { sources, provider: site, language: "it" }).dropped).toEqual([wrong]);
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

  it("takes the newer version when two files hold the act", async () => {
    withFile();
    const older = readFileSync(new URL(`./fixtures/normattiva/akn/${AKN}`, import.meta.url), "utf8").replace("A/1, A/8 o A/9", "VERSIONE PRECEDENTE");
    mkdirSync(join(dir, "z-older"));
    writeFileSync(join(dir, "z-older", "2019-12-30_19G00165_VIGENZA_2025-01-01_V0.xml"), older);
    const r = await provider(fakeNormattiva(), { localDir: dir }).read(ask(L160_1, ["740"]), { today: TODAY });
    if (!r.ok) throw new Error("not read");
    expect(r.commi[0]!.text).toContain("A/1, A/8 o A/9");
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

describe("an article without numbered commi", () => {
  it("is given without its update notes, from the API's block and from a collection's file", () => {
    const html = `<div class="bodyTesto"><h2 class="article-num-akn">Art. 107</h2><div class="article-heading-akn">(Forma della celebrazione)</div><p>Nel giorno indicato dalle parti l'ufficiale dello stato civile riceve la dichiarazione.</p><div class="art_aggiornamento-akn"><p>AGGIORNAMENTO (3)</p><p>Il D.Lgs. 1 gennaio 2000, n. 1 ha disposto che entro 90 giorni …</p></div></div>`;
    const a = articleFromHtml(html);
    expect(a.text).toContain("riceve la dichiarazione");
    expect(a.text).not.toContain("AGGIORNAMENTO");
    const xml = `<akomaNtoso><body><article eId="art_5"><num>Art. 5.</num><heading>Titolo</heading><content><p>Il testo della regola.</p><p>---------------</p><p>AGGIORNAMENTO (2)</p><p>La legge 1/2001 ha disposto che entro 90 giorni …</p></content></article></body></akomaNtoso>`;
    expect(articleFromAkn(xml, "5")!.text).toBe("Il testo della regola.");
  });
});

describe("the setting", () => {
  it("is off by default, names its provider, and offers a list of articles for municipal questions", () => {
    expect(LawSources.parse({})).toEqual(DEFAULT_LAW_SOURCES);
    expect(DEFAULT_LAW_SOURCES).toMatchObject({ enabled: false, provider: "normattiva" });
    for (const a of MUNICIPAL_LAW_ARTICLES) expect(parseArticleUrn(a.ref), a.ref).not.toBeNull();
  });
  it("lists the law on environmental information before the general right of access, so that it is read first", () => {
    const refs = MUNICIPAL_LAW_ARTICLES.map((a) => a.ref);
    const environment = refs.indexOf("urn:nir:stato:decreto.legislativo:2005-08-19;195~art3");
    expect(environment).toBeGreaterThanOrEqual(0);
    expect(environment).toBeLessThan(refs.indexOf("urn:nir:stato:decreto.legislativo:2013-03-14;33~art5"));
    const tool = lawToolDef(normattivaProvider({ fetch: async () => { throw new Error("no call"); } }), MUNICIPAL_LAW_ARTICLES).description;
    expect(tool.indexOf("195~art3")).toBeLessThan(tool.indexOf("33~art5"));
  });
});

describe("what an article read covers", () => {
  const text = (o: object) => ({ ok: true as const, provider: "normattiva", actKey: "legge:241:1990", actTitle: "LEGGE", actSubject: "", article: "3", annex: null, heading: null, commi: [{ num: "1", text: "x" }], text: null, missing: [], repealed: [], more: null, link: "https://www.normattiva.it/x", inForceFrom: null, readOn: TODAY, via: "api" as const, kind: "rule" as const, ...o });
  it("is the whole article only when no commi were asked and none is missing, repealed or left out", () => {
    expect(lawPassageWhole(text({}), false)).toBe(true);
    expect(lawPassageWhole(text({}), true)).toBe(false);
    expect(lawPassageWhole(text({ repealed: ["2"] }), false)).toBe(false);
    expect(lawPassageWhole(text({ missing: ["4"] }), false)).toBe(false);
    expect(lawPassageWhole(text({ more: { total: 9, numbers: [] } }), false)).toBe(false);
    expect(lawPassage(text({}), 4, "normattiva.it", true).law).toMatchObject({ commi: ["1"], whole: false });
  });
});

describe("references to acts in a text", () => {
  it("finds the act and the article in the ways people write them", () => {
    const keys = (t: string) => italianLawReferences(t).map((r) => `${r.actKey}~${r.article}${r.comma ? `,${r.comma}` : ""}`);
    expect(keys("art. 46 del D.P.R. 445/2000")).toEqual(["dpr:445:2000~46"]);
    expect(keys("la legge 7 agosto 1990, n. 241, art. 10-bis")).toEqual(["legge:241:1990~10bis"]);
    expect(keys("articolo 1, comma 741, della legge n. 160 del 2019")).toEqual(["legge:160:2019~1,741"]);
    expect(keys("l'art. 50 del TUEL")).toEqual(["decreto.legislativo:267:2000~50"]);
    expect(keys("il comma 9 dell'art. 3 della legge 241/1990")).toEqual(["legge:241:1990~3,9"]);
    expect(italianLawReferences("l'art. 3 dello Statuto del contribuente")[0]).toMatchObject({ actKey: null, article: "3", unknownAct: true });
    expect(italianLawReferences("l'art. 3 della stessa legge")[0]!.unknownAct).toBeUndefined();
  });

  // The acts of the starting list as people name them, typographic apostrophes included.
  it.each([
    ["dell'articolo 22 della legge sul procedimento amministrativo", "legge:241:1990~22"],
    ["l'art. 13 del regolamento anagrafico", "dpr:223:1989~13"],
    ["l'art. 5 del decreto trasparenza", "decreto.legislativo:33:2013~5"],
    ["l'art. 5 del decreto legislativo sulla trasparenza", "decreto.legislativo:33:2013~5"],
    ["l'art. 15 del codice privacy", "decreto.legislativo:196:2003~15"],
    ["l'art. 46 del testo unico sulla documentazione amministrativa", "dpr:445:2000~46"],
    ["l'art. 50 del testo unico sugli enti locali", "decreto.legislativo:267:2000~50"],
    ["l'art. 5 del testo unico immigrazione", "decreto.legislativo:286:1998~5"],
    ["l'art. 64 del codice dell’amministrazione digitale", "decreto.legislativo:82:2005~64"],
    ["l'art. 202 del codice della strada", "decreto.legislativo:285:1992~202"],
  ])("knows the act in «%s»", (text, key) => {
    expect(italianLawReferences(text).map((r) => `${r.actKey}~${r.article}`)).toEqual([key]);
  });

  it("knows «legge generale sul procedimento amministrativo»", () => {
    expect(italianLawReferences("l'art. 2 della legge generale sul procedimento amministrativo").map((r) => `${r.actKey}~${r.article}`)).toEqual(["legge:241:1990~2"]);
  });

  // A common name followed by words that make it another act: not the act of the starting list.
  it.each([
    "l'art. 5 del decreto trasparenza sul lavoro",
    "l'art. 5 del decreto trasparenza delle condizioni di lavoro",
    "l'art. 13 del regolamento anagrafico comunale",
    "l'art. 13 del regolamento anagrafico dell'AIRE",
    "l'art. 2 della legge sul procedimento amministrativo della Regione Siciliana",
  ])("does not take «%s» for an act it knows", (text) => {
    expect(italianLawReferences(text)[0]).toMatchObject({ actKey: null, unknownAct: true });
  });

  it("reads a typographic apostrophe between an article and its act", () => {
    expect(italianLawReferences("l’art. 13 dell’Accordo Stato-Regioni")[0]).toMatchObject({ actKey: null, unknownAct: true });
    expect(italianLawReferences("il comma 9 dell’art. 3 della legge 241/1990").map((r) => `${r.actKey}~${r.article},${r.comma}`)).toEqual(["legge:241:1990~3,9"]);
    expect(italianLawReferences("l’art. 6 dell’D.Lgs. 33/2013").map((r) => `${r.actKey}~${r.article}`)).toEqual(["decreto.legislativo:33:2013~6"]);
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
  it("takes out, whole, a sentence that names an article the run did not read, and says so", () => {
    const r = check("Puoi rispondere entro 10 giorni [2]. Secondo l'art. 22 della legge 241/1990 puoi chiedere gli atti entro 30 giorni.");
    expect(r.text).toContain("Puoi rispondere entro 10 giorni [2].");
    expect(r.text).not.toContain("art. 22");
    expect(r.text).not.toContain("30 giorni");
    expect(r.dropped).toEqual(["Secondo l'art. 22 della legge 241/1990 puoi chiedere gli atti entro 30 giorni."]);
    expect(r.text).toContain("Non ho trovato il testo in vigore della norma");
    // No link: the article it named was not read.
    expect(r.text).not.toContain("L'articolo è disponibile qui");
    // A sentence on a read article that goes (a number it does not state) brings that article's link.
    expect(check("Secondo l'art. 10-bis della legge 241/1990 hai 15 giorni [2].").text).toContain(`[normattiva.it](${READ_10BIS.url})`);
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

  it("leaves a sentence that names and cites no law as it is, its numbers and dates included", () => {
    expect(check("Hai ricevuto l'atto il 23 novembre. Hai 60 giorni, mi dici.").dropped).toEqual([]);
  });

  it("takes out a sentence whose number is not in the article it names, even when another passage states it", () => {
    // 9 is in the Comune's page, not in art. 10-bis.
    expect(check("Secondo l'art. 10-bis della legge 241/1990 l'ufficio risponde in 9 giorni.").dropped).toHaveLength(1);
    // A month not in the passage cited: «7 agosto» is not «7 maggio».
    const dated = law(3, "legge:241:1990", "1", ["1"], "1. La legge 7 agosto 1990 si applica.");
    expect(check("Si applica dal 7 maggio 1990 [3].", [dated]).dropped).toHaveLength(1);
    expect(check("Si applica dal 7 agosto 1990 [3].", [dated]).dropped).toEqual([]);
  });

  it("takes out a comma of an article when only another comma of it was read, and an article of an act it does not know", () => {
    const comma1 = law(3, "legge:241:1990", "3", ["1"], "1. Ogni provvedimento amministrativo deve essere motivato.");
    expect(check("Secondo l'art. 3, comma 4, della legge 241/1990 puoi ricorrere [3].", [comma1]).dropped).toHaveLength(1);
    expect(check("Secondo l'art. 3, comma 1, della legge 241/1990 il provvedimento è motivato [3].", [comma1]).dropped).toEqual([]);
    expect(check("L'art. 3 dello Statuto del contribuente vale anche qui [3].", [comma1]).dropped).toHaveLength(1);
  });

  it("takes a list out with the sentence that introduces it", () => {
    const r = check("Secondo l'art. 25 della legge 241/1990 puoi:\n- chiedere il riesame\n- fare ricorso al TAR\n\nPer il resto rivolgiti all'Ufficio Protocollo [1].");
    expect(r.dropped).toHaveLength(3);
    expect(r.text).toMatch(/^Per il resto rivolgiti all'Ufficio Protocollo \[1\]\./);
  });

  it("takes a numbered list out with the sentence that introduces it", () => {
    const r = check("Secondo l'art. 25 della legge 241/1990 puoi:\n1. Chiedere il riesame.\n2. Fare ricorso al TAR.\n\nPer il resto rivolgiti all'Ufficio Protocollo [1].");
    expect(r.dropped).toHaveLength(3);
    expect(r.text).not.toMatch(/^\d\./m);
  });

  it("takes a lettered list out with the sentence that introduces it, and each item of a list whole", () => {
    expect(check("Secondo l'art. 25 della legge 241/1990 puoi:\na) chiedere il riesame;\nb) fare ricorso al TAR.").dropped).toHaveLength(3);
    const r = check("Secondo l'art. 25 della legge 241/1990:\n- Puoi fare ricorso al TAR. Serve un avvocato.\n- Puoi chiedere il riesame.\nPer il resto rivolgiti all'Ufficio Protocollo [1].");
    expect(r.dropped).toHaveLength(4);
    expect(r.text).toMatch(/^Per il resto rivolgiti all'Ufficio Protocollo \[1\]\./);
  });

  describe("the line under a sentence that is taken out", () => {
    const LEAD = "Secondo l'art. 22 della legge 241/1990:";
    const claim = "Hai 45 giorni per fare ricorso.";
    const rest = "\nPer il resto rivolgiti all'Ufficio Protocollo [1].";
    const inForce: SourcePassage = { ...READ_10BIS, modified: "2016-04-15" };

    it("goes with a sentence that ends with a colon or a dash, when it states a number that no passage read has", () => {
      for (const lead of [LEAD, `**${LEAD}**`, "Secondo l'art. 22 della legge 241/1990 —", "Secondo l'art. 22 della legge 241/1990 –"])
        for (const line of [claim, "Hai quarantacinque giorni per fare ricorso!"]) {
          const r = check(`${lead}\n${line}${rest}`);
          expect(r.dropped, lead).toEqual([lead, line]);
          expect(r.text).toMatch(/^Per il resto/);
        }
      expect(check(`${LEAD}\n${claim}`).dropped).toEqual([LEAD, claim]);
    });

    const stays: [string, string][] = [
      ["after an empty line", `\n${claim}`],
      ["no number", "Puoi fare ricorso al TAR."],
      ["a number of a passage read", "L'ufficio è aperto dalle 9 alle 12."],
      ["the date a law read is in force since", "Il testo è in vigore dal 15 aprile 2016."],
      ["a law that was read", "Vale l'art. 10-bis della legge 7 agosto 1990, n. 241."],
      ["two sentences", `${claim} Porta un documento.`],
      ["no full stop", "Hai 45 giorni per fare ricorso"],
      ["a question", "Sono passati 45 giorni?"],
      ["a heading", `### ${claim}`],
      ["a line that starts with a number", "45 giorni per fare ricorso."],
      ["a telephone number", "Chiama il numero 06 45 45 45."],
      ["a web address", "Vai su www.comune.example/45."],
      ...[...":|@<>«»“”\"*_`[]"].map((c): [string, string] => [`a line with ${c}`, `Hai ${c}45 giorni.`]),
    ];
    for (const [name, line] of stays) it(`stays: ${name}`, () => expect(check(`${LEAD}\n${line}${rest}`, [OWN_OFFICE, inForce]).dropped).toEqual([LEAD]));

    it("stays under a sentence that ends otherwise, and as an item under a dash", () => {
      const failing = "Secondo l'art. 22 della legge 241/1990 puoi chiedere gli atti.";
      expect(check(`${failing}\n${claim}`).dropped).toEqual([failing]);
      const dash = "Secondo l'art. 22 della legge 241/1990 —";
      expect(check(`${dash}\na) ${claim}`).dropped).toEqual([dash]);
    });

    it("is never taken out when it tells about the office: its address, hours, telephone, costs, a table, another list", () => {
      const leads = ["Per l'accesso agli atti (art. 22 della legge 241/1990) procedi così:", "**Accesso agli atti (art. 22 della legge 241/1990):**", "### Accesso agli atti, art. 22 della legge 241/1990:", "Secondo l'art. 22 della legge 241/1990 —", "Ai sensi dell'art. 10-bis della legge 241/1990 hai 15 giorni:"];
      const blocks = [
        "Presenta la richiesta all'Ufficio Protocollo, via Roma 12 [1]. È aperto dalle 9 alle 12 [1].",
        "| Voce | Costo |\n|---|---|\n| Copie | 0,10 euro |",
        "**Orari:** dalle 9 alle 12 [1]\n**Telefono:** 000 1234567 [1]",
        "Tel. 000 1234567 [1]",
        "### Orari\nDalle 9 alle 12 [1].",
        "Servono:\n- documento d'identità\n- marca da bollo da 16 euro [1]",
        "Hai dieci giorni per le osservazioni [2].",
        "[Modulo di richiesta](https://comune.example/moduli) [1]",
        "> Dalle 9 alle 12\n> in via Roma 12 [1]",
      ];
      for (const lead of leads) for (const gap of ["\n", "\n\n"]) for (const block of blocks) expect(check(`${lead}${gap}${block}`).dropped, `${lead}${gap}${block}`).toEqual([lead]);
      const bold = "**Accesso agli atti (art. 22 della legge 241/1990):**";
      expect(check(`${bold}\n- Vai in via Roma 12 [1]. Porta un documento.\n- Paga 16,79 euro [1].`).dropped).toEqual([bold]);
    });

    it("never takes a right sentence of law out with it", () => {
      const right = "Secondo l'art. 10-bis della legge 241/1990 hai dieci giorni [2]";
      const lines = ["via Roma 12, primo piano", "telefono 000 1234567", "cellulare 333 1234567", "numero verde 800 123456", "dal lunedì al venerdì dalle 9 alle 12", "aperto dalle 9 alle 12", "orario di apertura: dalle 9 alle 12", "marca da bollo: 16 euro", "horaires : 9 h - 12 h", "tél. 000 1234567", "a. sportello 15"];
      for (const end of ["", "  ", ":"]) for (const line of lines) expect(check(`${right}${end}\n${line}`), line).toEqual({ text: `${right}${end}\n${line}`, dropped: [] });
    });
  });

  it("takes out the «taken from normattiva.it» line when no law is left", () => {
    const r = check("Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it. Secondo l'art. 22 della legge 241/1990 puoi chiedere gli atti.", [OWN_OFFICE]);
    expect(r.text).not.toContain("l'ho presa");
    expect(r.text).toBe("Non ho trovato il testo in vigore della norma su cui si basava una parte della risposta, quindi l'ho tolta.");
    // Also when the answer states no law at all: the line claims a source nothing was taken from.
    expect(check("Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it. Rivolgiti all'Ufficio Protocollo.", [OWN_OFFICE]).text).toBe("Rivolgiti all'Ufficio Protocollo.");
  });

  it("reads the name of an official page the answer links as a name, not as a law it states", () => {
    // The answer links an official page under its name (officialNote); a name with a law in it is not a law the
    // sentence states, so it was taken out (and held back while written) though nothing in it relies on a law.
    const url = "https://www.funzionepubblica.gov.it/accesso-documentale";
    const page: SourcePassage = { index: 3, documentId: "o3", title: "Accesso documentale - Legge 241/1990", url, heading: null, content: "La richiesta di accesso si presenta all'ufficio che ha formato il documento.", official: "www.funzionepubblica.gov.it" };
    const text = `Questa informazione non è presente nel sito: l'ho presa dal sito funzionepubblica.gov.it ([Accesso documentale - Legge 241/1990](${url})). La richiesta si presenta all'ufficio che ha formato il documento [3]. Per il Comune rivolgiti all'Ufficio Protocollo [1].`;
    expect(check(text, [OWN_OFFICE, page])).toEqual({ text, dropped: [] });
    // The same name linked to another address, and a law named outside the link, are still checked.
    expect(check(`Vedi [Accesso documentale - Legge 241/1990](https://example.org/altro) [3].`, [OWN_OFFICE, page]).dropped).toHaveLength(1);
    expect(check(`Secondo l'art. 22 della legge 241/1990 ([Accesso documentale](${url})) hai 30 giorni [3].`, [OWN_OFFICE, page]).dropped).toHaveLength(1);
  });

  it("leaves an answer with nothing to take out exactly as it was", () => {
    const text = "Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it. Secondo l'art. 10-bis della legge 241/1990 hai dieci giorni [2].";
    expect(check(text)).toEqual({ text, dropped: [] });
  });

  it("keeps the date the article is in force since, as the answer states it; not another date, nor the day it was read for", () => {
    const url = "https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:decreto.legislativo:1992-04-30;285~art202!vig=2026-12-17";
    const sources = [OWN_OFFICE, { ...law(5, "decreto.legislativo:285:1992", "202", ["1"], "1. Il trasgressore è ammesso a pagare una somma pari al minimo fissato dalle singole norme.", url), modified: "2016-04-15" }];
    const text = [
      "Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it ([Articolo 202 del D.Lgs. 285/1992, testo in vigore dal 15 aprile 2016](" + url + ")).",
      "Si tratta dell'articolo 202 del decreto legislativo 30 aprile 1992, n. 285 (Pagamento in misura ridotta), testo in vigore dal 15 aprile 2016.",
    ].join(" ");
    expect(check(text, sources)).toEqual({ text, dropped: [] });
    for (const wrong of ["16 maggio 2016", "15 maggio 2016", "17 dicembre 2026", "30 aprile 2016", "15 aprile 1992"])
      expect(check(`Si tratta dell'articolo 202 del decreto legislativo 30 aprile 1992, n. 285, in vigore dal ${wrong}.`, sources).dropped, wrong).toHaveLength(1);
    // The date's day and year back no other number: a deadline of 15 days, a year alone.
    for (const wrong of ["Secondo l'art. 202 del codice della strada [5] puoi pagare entro 15 giorni.", "Secondo l'art. 202 del codice della strada [5] lo sconto vale dal 2016."])
      expect(check(wrong, sources).dropped, wrong).toHaveLength(1);
    // Another article's date is not this one's.
    const other = { ...law(6, "decreto.legislativo:285:1992", "203", ["1"], "1. Il trasgressore può proporre ricorso al prefetto."), modified: "2010-07-30" };
    expect(check("Secondo l'art. 202 del codice della strada, in vigore dal 30 luglio 2010 [5].", [...sources, other]).dropped).toHaveLength(1);
  });

  it("takes out a sentence on another act's article of the same number, also with a typographic apostrophe", () => {
    const sources = [OWN_OFFICE, law(2, "dpr:223:1989", "13", ["1"], "1. Le dichiarazioni anagrafiche sono rese nel termine di venti giorni dalla data in cui si sono verificati i fatti.")];
    const r = check("Secondo l’art. 13 dell’Accordo Stato-Regioni [2], la domanda va presentata entro venti giorni.", sources);
    expect(r.dropped).toHaveLength(1);
  });

  it("takes out an article of «la legge» that names no act, even when an act read has an article of that number", () => {
    const art25 = law(7, "legge:241:1990", "25", ["1"], "1. Il diritto di accesso si esercita mediante esame ed estrazione di copia dei documenti amministrativi. L'esame dei documenti è gratuito.");
    const sentence = "Secondo l'art. 25 della legge, l'esame dei documenti è gratuito [7].";
    expect(check(sentence, [OWN_OFFICE, art25]).dropped).toEqual([sentence]);
    expect(check(`La legge regionale 5/2010 rinvia al regolamento comunale. ${sentence}`, [OWN_OFFICE, art25]).dropped).toContain(sentence);
    const joined = "Secondo l'art. 25 della legge e il regolamento comunale, l'esame dei documenti è gratuito [7].";
    expect(check(joined, [OWN_OFFICE, art25]).dropped).toEqual([joined]);
  });

  it("keeps a sentence on a read article that names its act by its common name", () => {
    const sources = [
      law(1, "dpr:223:1989", "13", ["1"], "1. Le dichiarazioni anagrafiche da rendersi dai responsabili riguardano il trasferimento di residenza."),
      law(2, "legge:241:1990", "22", ["1"], "1. Ai fini del presente capo si intende per diritto di accesso il diritto degli interessati di prendere visione dei documenti."),
      law(3, "decreto.legislativo:33:2013", "5", ["1"], "1. Chiunque ha diritto di accedere ai dati e ai documenti detenuti dalle pubbliche amministrazioni."),
    ];
    const text = [
      "Il cambio di residenza va dichiarato secondo l'art. 13 del regolamento anagrafico (D.P.R. 223/1989) [1].",
      "Il diritto di accesso è definito dall'art. 22 della legge sul procedimento amministrativo [2].",
      "Chiunque può chiedere i documenti secondo l'art. 5 del decreto trasparenza [3].",
    ].join(" ");
    expect(check(text, sources)).toEqual({ text, dropped: [] });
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

  it("never shows what the check takes out, nor waits for a line break, however the answer is cut into pieces", () => {
    for (const size of [1, 2, 3, 7, 400]) {
      const cut = (t: string) => t.match(new RegExp(`[\\s\\S]{1,${size}}`, "g"))!;
      const before = "Puoi rispondere entro 10 giorni [2].\n";
      for (const bad of ["Secondo l'art. 22 della legge 241/1990:\nHai 45 giorni per fare ricorso.", "Secondo l'art. 22 della legge 241/1990:\na) Hai 45 giorni. Serve un avvocato.\nb) Fai ricorso."]) {
        const text = `${before}${bad}\nL'ufficio è aperto dalle 9 alle 12 [1].`;
        expect(stream(cut(text)), `${size}: ${bad}`).toEqual({ shown: before, held: true });
        expect(check(text).text.startsWith(before)).toBe(true);
      }
      const office = "L'ufficio riceve il martedì dalle 15 alle 17. [1]\n";
      expect(stream(cut(`${office}secondo l'art. 10-bis della legge 241/1990 hai 15 giorni per rispondere.`)), String(size)).toEqual({ shown: office, held: true });
      // A number after a law's reference is no list number, at the end of a line either.
      expect(stream(cut(`${office}Art. 10-bis legge 241/1990 15.\n`)), String(size)).toEqual({ shown: office, held: true });
      const list = "1. Hai dieci giorni [2].\n15. Art. 10-bis legge 241/1990 [2].\n";
      expect(stream(cut(list)), String(size)).toEqual({ shown: list, held: false });
      const right = "Hai dieci giorni per rispondere. [2]\nper informazioni chiama lo 000 1234567.\n\nPorta un documento.";
      expect(stream(cut(right)), String(size)).toEqual({ shown: right, held: false });
    }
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

  it("holds a numbered item with its number: «1.» is not a sentence of its own", () => {
    const text = "Il Comune non lo indica.\n1. Secondo l'art. 22 della legge 241/1990 hai 30 giorni.\n2. Rivolgiti all'Ufficio Protocollo [1].";
    const { shown, held } = stream(pieces(text), [OWN_OFFICE]);
    expect(shown).toBe("Il Comune non lo indica.\n");
    expect(held).toBe(true);
    expect(check(text, [OWN_OFFICE]).text.startsWith(shown.trim())).toBe(true);
  });

  it("holds nothing of an answer that links an official page whose name has a law in it", () => {
    const url = "https://www.funzionepubblica.gov.it/accesso-documentale/";
    const page: SourcePassage = { index: 3, documentId: "o3", title: "Accesso documentale - Legge 241/1990", url, heading: null, content: "La richiesta di accesso si presenta all'ufficio che ha formato il documento.", official: "www.funzionepubblica.gov.it" };
    // Linked without the closing slash and with an anchor: the same page.
    const text = `Questa informazione non è presente nel sito: l'ho presa dal sito funzionepubblica.gov.it ([Accesso documentale - Legge 241/1990](${url.slice(0, -1)}#come)). La richiesta si presenta all'ufficio che ha formato il documento [3].`;
    expect(stream(pieces(text), [OWN_OFFICE, page])).toEqual({ shown: text, held: false });
  });

  it("holds nothing of an answer the check leaves as it is, the organisation's numbers included", () => {
    const text = "L'Ufficio Protocollo è aperto dalle 9 alle 12 [1].\n\nChiama lo 000 1234567. Hai dieci giorni per rispondere [2].";
    expect(stream(pieces(text))).toEqual({ shown: text, held: false });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// The queue of requests, the reader on broken pages, follow-ups

describe("the queue of requests to the database of laws", () => {
  afterEach(() => vi.useRealTimers());

  it("lets the requests after a stopped one move up: of 30 asked and 25 stopped, the last waits at most 5 gaps", async () => {
    vi.useFakeTimers();
    const spacing = new Spacing(100);
    const stops = Array.from({ length: 30 }, () => new AbortController());
    const done: number[] = [];
    const waits = stops.map((c, i) => spacing.take(c.signal).then(() => void done.push(i), () => undefined));
    for (let i = 1; i <= 25; i++) stops[i]!.abort();
    await vi.advanceTimersByTimeAsync(5 * 100);
    expect(done).toEqual([0, 26, 27, 28, 29]);
    expect(spacing.waiting).toBe(0);
    await Promise.all(waits);
  });

  it("keeps the order asked and the gap between requests", async () => {
    vi.useFakeTimers();
    const spacing = new Spacing(100);
    const at: number[] = [];
    const start = Date.now();
    const waits = [0, 1, 2].map(() => spacing.take().then(() => void at.push(Date.now() - start)));
    await vi.advanceTimersByTimeAsync(250);
    await Promise.all(waits);
    expect(at).toEqual([0, 100, 200]);
  });

  it("refuses a request that would wait longer than its limit; the provider says the text could not be read now", async () => {
    vi.useFakeTimers();
    const spacing = new Spacing(100, Date.now, 250);
    const first = [spacing.take(), spacing.take(), spacing.take()];
    await expect(spacing.take()).rejects.toBeInstanceOf(SpacingBusy);
    await vi.advanceTimersByTimeAsync(300);
    await Promise.all(first);
    vi.useRealTimers();
    // The act is looked up; the article's text would wait a minute for its turn.
    const f = fakeNormattiva({ texts: { [L241_3]: fx("api-l241-1990-art3.json") } });
    const r = await normattivaProvider({ fetch: f.fetch, spacing: new Spacing(60_000, Date.now, 0) }).read(ask(L241_3), { today: TODAY });
    expect(r).toMatchObject({ ok: false, outcome: "unavailable" });
    expect(f.calls.map((c) => c.url)).toEqual([`${API}/ricerca/avanzata`]);
  });
});

describe("the article reader on a page whose blocks never end", () => {
  it("reads 8,000 comma blocks that never end in linear time, each comma up to the next", () => {
    const blocks = Array.from({ length: 8000 }, (_, i) => `<div class="art-comma-div-akn"><span class="comma-num-akn">${i + 1}. </span>Testo del comma ${i + 1}.`);
    const html = `<div class="bodyTesto"><h2 class="article-num-akn">Art. 1</h2>${blocks.join("")}`;
    const started = performance.now();
    const a = articleFromHtml(html);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(a.commi).toHaveLength(8000);
    expect(a.commi[41]).toEqual({ num: "42", text: "Testo del comma 42." });
  });

  it("reads an update note that never ends as the end of the article", () => {
    const html = `<div class="bodyTesto"><h2 class="article-num-akn">Art. 7</h2><p>Il testo dell'articolo.</p><div class="art_aggiornamento-akn">AGGIORNAMENTO (1) una nota`;
    expect(articleFromHtml(html)).toMatchObject({ num: "7", commi: [], text: "Il testo dell'articolo." });
  });
});

describe("a follow-up keeps the law the last answer relied on", () => {
  const LINK_10BIS = "https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241~art10bis!vig=2026-12-16";
  const p = provider(fakeNormattiva());

  it("reads the article a link opens as a request, with its annex; nothing from another site, nor an act's link", () => {
    expect(linkedRequest(LINK_10BIS)).toEqual({ act: { kind: "legge", number: "241", year: 1990 }, article: "10-bis", annex: null, commi: [] });
    expect(linkedRequest("https://www.normattiva.it/uri-res/N2Ls?urn:nir:presidente.repubblica:decreto:1989-05-30;223:1~art13!vig=2026-12-17")).toMatchObject({ act: { kind: "dpr", number: "223", year: 1989 }, article: "13", annex: 1 });
    expect(linkedRequest("https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241")).toBeNull();
    expect(linkedRequest("https://example.com/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241~art3")).toBeNull();
  });

  it("takes the articles the previous answer cited for a follow-up; a citation stored without its commi, with those it named or its passage began with", () => {
    const turns: EarlierTurn[] = [
      { role: "user", content: "Cos'è il preavviso di rigetto?" },
      { role: "assistant", content: "Secondo l'art. 10-bis della legge 241/1990 hai dieci giorni [1].", citations: [{ url: LINK_10BIS, snippet: "1. Nei procedimenti", official: "normattiva.it" }] },
      { role: "user", content: "E per l'IMU?" },
      {
        role: "assistant",
        content: "Secondo l'art. 1, comma 741, della legge 160/2019 l'abitazione principale è esclusa [2].",
        citations: [
          { url: "https://comune.example/imu", snippet: "IMU", official: undefined },
          { url: PAGE_160_1, snippet: "740. Il presupposto dell'imposta", official: "normattiva.it" },
        ],
      },
      { role: "user", content: "E le pertinenze?" },
    ];
    const question = "E per i box?";
    expect(earlierLawRequests(p, turns, { links: false, question })).toEqual([{ act: { kind: "legge", number: "160", year: 2019 }, article: "1", annex: null, commi: ["741", "740"] }]);
    // The previous answer relied on none: nothing is carried from the one before it.
    const plain: EarlierTurn = { role: "assistant", content: "L'ufficio è aperto dalle 9 [1].", citations: [{ url: "https://comune.example/orari", snippet: "Orari", official: undefined }] };
    expect(earlierLawRequests(p, [...turns, plain, { role: "user", content: "E il sabato?" }], { links: false, question })).toEqual([]);
  });

  it("reads links in an answer's text only for a conversation given as text", () => {
    const turns: EarlierTurn[] = [
      { role: "user", content: "Cos'è il preavviso di rigetto?" },
      { role: "assistant", content: `Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it ([art. 10-bis](${LINK_10BIS})).` },
    ];
    const question = "E quanto tempo ho?";
    expect(earlierLawRequests(p, turns, { links: false, question })).toEqual([]);
    expect(earlierLawRequests(p, turns, { links: true, question })).toEqual([{ act: { kind: "legge", number: "241", year: 1990 }, article: "10-bis", annex: null, commi: [] }]);
  });

  it("reads them again among the answer's sources, with the law note; one the database does not give in time is said, not added", async () => {
    const f = fakeNormattiva({ texts: { [L241_3]: fx("api-l241-1990-art3.json") } });
    const sources: SourcePassage[] = [OWN_OFFICE];
    const { note } = await carryEarlierLaw({ provider: provider(f), log: createLogger("silent") }, { sources, signal: new AbortController().signal, language: "it" }, [ask(L241_3)]);
    expect(sources).toHaveLength(2);
    expect(sources[1]).toMatchObject({ index: 2, official: "normattiva.it", law: { actKey: "legge:241:1990", article: "3" } });
    expect(note).toContain("[2]");
    expect(note).toContain(messages("it").officialNotOnSite.split("{source}")[0]!.trim());
    // A sentence on it passes the check without a new read.
    const text = "Secondo l'art. 3 della legge 241/1990 ogni provvedimento amministrativo deve essere motivato [2].";
    expect(lawChecked(text, { sources, provider: site, language: "it" })).toEqual({ text, dropped: [] });

    const hanging: NormattivaFetch = (req) => new Promise((_, reject) => req.signal?.addEventListener("abort", () => reject(req.signal!.reason)));
    const none: SourcePassage[] = [OWN_OFFICE];
    const slow = normattivaProvider({ fetch: hanging, spacing: new Spacing(0) });
    const late = await carryEarlierLaw({ provider: slow, log: createLogger("silent") }, { sources: none, signal: new AbortController().signal, language: "it", waitMs: 50 }, [ask(L241_3)]);
    expect(late.passages).toEqual([]);
    expect(late.note).toContain("legge 241/1990, art. 3: not read again now (the database of laws did not answer in time)");
    expect(none).toEqual([OWN_OFFICE]);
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
  /** How the answer after the law read ends: normally, refused, failing, waiting until the run is stopped, or with a blocked term. */
  ending: "answer" | "refusal" | "failure" | "wait" | "term" = "answer";
  streaming = false;
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    if (!req.tools && /follow-up|standalone|grade answers|safety classifier/.test(req.system)) return;
    this.requests.push(req);
    const last = req.messages.at(-1)!;
    if (last.role === "tool") {
      const index = /<source index="(\d+)"/.exec(last.results[0]!.content)?.[1];
      const text = this.ending === "term"
        ? "Il Comune non lo indica. Puoi rivolgerti a ConcorrenteX."
        : index
          ? `Il Comune non lo indica. Puoi presentare osservazioni entro dieci giorni [${index}]. Secondo l'art. 10-bis della legge 241/1990 il termine resta sospeso [${index}].`
          : "Il Comune non lo indica. Secondo l'art. 10-bis della legge 241/1990 hai 30 giorni per rispondere.";
      for (const piece of text.match(/[\s\S]{1,9}/g)!) yield { type: "text", text: piece };
      this.streaming = true;
      if (this.ending === "refusal") yield { type: "refusal" };
      if (this.ending === "failure") throw new Error("model failed");
      if (this.ending === "wait")
        await new Promise((_, reject) => {
          if (req.signal?.aborted) reject(req.signal.reason);
          req.signal?.addEventListener("abort", () => reject(req.signal!.reason));
        });
    } else if (last.role === "user" && /read again now/.test(last.content)) {
      // A follow-up given the article an earlier answer relied on: it answers from it, without reading again.
      const index = /The sources \[(\d+)\]/.exec(last.content)?.[1];
      yield { type: "text", text: `Secondo l'art. 10-bis della legge 241/1990 hai dieci giorni per le osservazioni [${index}].` };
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
  const ask = async (content: string, stop = false, conversation?: string) => {
    const conv = conversation ?? ((await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string);
    const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content } }), 202);
    if (stop) {
      for (let i = 0; i < 400 && !model.streaming; i++) await new Promise((ok) => setTimeout(ok, 10));
      await new Promise((ok) => setTimeout(ok, 300));
      await req("POST", `/v1/runs/${r.run.id}/cancel`, { token });
    }
    for (let i = 0; i < 200; i++) {
      const run = await json(req("GET", `/v1/runs/${r.run.id}`, { token }));
      if (run.status !== "queued" && run.status !== "running") break;
      await new Promise((ok) => setTimeout(ok, 25));
    }
    const raw = await (await req("GET", `/v1/runs/${r.run.id}/events`, { token })).text();
    const events = raw.split("\n\n").map((x) => x.split("\n").find((l) => l.startsWith("data: "))).filter(Boolean).map((l) => JSON.parse(l!.slice(6)));
    const streamed = events.filter((e) => e.type === "message.delta").map((e) => e.data.text).join("");
    const msgs = await json(req("GET", `/v1/conversations/${conv}/messages`, { token }));
    return {
      conv,
      message: msgs.items.at(-1) as { content: string; status: string; citations: { url: string | null }[] },
      streamed,
      steps: events.filter((e) => e.type === "tool.started").map((e) => e.data.title),
      shown: events.filter((e) => e.type === "retrieval.completed").map((e) => e.data.sources as { documentId: string }[]),
    };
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
    model.ending = "answer";
    model.streaming = false;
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

  it("keeps the tool's name for itself: no action may take it", async () => {
    const r = await req("POST", "/v1/admin/actions", { token: adminKey, body: { name: LAW_TOOL, title: "x", description: "x", method: "GET", url: "https://api.example.com/x", parameters: { type: "object", properties: {} } } });
    expect(r.status).toBe(400);
    expect(await r.text()).toContain("built-in tool name");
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
    // In the organization's wording (1.0.55): a new organization is general, so not «the competent office».
    expect(tool.role === "tool" && tool.results[0]!.content).toContain("could not be read now and point to this organization's contacts.");
    expect(message.content).not.toContain("30 giorni");
    expect(message.content).toContain("Il Comune non lo indica.");
    // In the answer's language (here the assistant's: no model detects the visitor's).
    expect([messages("en").lawNotRead, messages("it").lawNotRead].some((n) => message.content.includes(n))).toBe(true);
    expect(streamed).not.toContain("10-bis");
    expect(streamed).not.toContain("30 giorni");
  });

  // Each way a run ends: what was held back never comes out unchecked, neither streamed nor stored (shown after a reload).
  it("checks the answer the model ends with a refusal", async () => {
    down = true;
    useLawProvider("normattiva", normattivaProvider({ fetch, spacing: new Spacing(0) }));
    model.ending = "refusal";
    const { message, streamed } = await ask("Entro quando rispondo al preavviso di rigetto?");
    expect(message.content).toContain("Il Comune non lo indica.");
    expect(message.content).not.toContain("30 giorni");
    expect(streamed).not.toContain("30 giorni");
  });

  it("stores, of an answer that fails half-way, only what the check leaves", async () => {
    down = true;
    useLawProvider("normattiva", normattivaProvider({ fetch, spacing: new Spacing(0) }));
    model.ending = "failure";
    const { message, streamed } = await ask("Entro quando rispondo al preavviso di rigetto?");
    expect(message.status).toBe("failed");
    expect(message.content).not.toContain("30 giorni");
    expect(streamed).not.toContain("30 giorni");
  });

  it("stores, of a run stopped while text is held back, only what the check leaves", async () => {
    down = true;
    useLawProvider("normattiva", normattivaProvider({ fetch, spacing: new Spacing(0) }));
    model.ending = "wait";
    const { message, streamed } = await ask("Entro quando rispondo al preavviso di rigetto?", true);
    expect(message.status).toBe("cancelled");
    expect(message.content).not.toContain("30 giorni");
    expect(streamed).not.toContain("30 giorni");
  });

  it("sends nothing more of an answer stopped by a blocked term, what the hold kept included", async () => {
    await admin("PATCH", `/assistants/${assistantId}`, { guardrails: { blockedTerms: ["ConcorrenteX"], refusalMessage: "Posso aiutarti solo sui servizi del Comune." } }, 200);
    try {
      model.ending = "term";
      const { message, streamed } = await ask("Cos'è il preavviso di rigetto?");
      expect(message.content).toBe("Posso aiutarti solo sui servizi del Comune.");
      expect(streamed).not.toContain("rivolgerti");
    } finally {
      await admin("PATCH", `/assistants/${assistantId}`, { guardrails: { blockedTerms: [] } }, 200);
    }
  });

  it("keeps the law of the last answer in a follow-up: read again among its sources, no new reading taken", async () => {
    await admin("PATCH", `/assistants/${assistantId}`, { lawSources: { ...DEFAULT_LAW_SOURCES, enabled: true } }, 200);
    const first = await ask("Cos'è il preavviso di rigetto?");
    expect(first.steps).toEqual(["Lettura della norma"]);
    const next = await ask("E quanto tempo ho per rispondere?", false, first.conv);
    expect(next.steps).toEqual([]);
    expect(next.message.content).toContain("hai dieci giorni per le osservazioni");
    expect(next.message.citations.some((c) => c.url?.startsWith(PAGE_10BIS))).toBe(true);
    const [row] = await sql<{ law_reads: number }[]>`SELECT law_reads FROM conversations WHERE id = ${first.conv}`;
    expect(row!.law_reads).toBe(1);
  });

  it("shows a follow-up that carries the law the passages found and the carried article, never the lists' totals", async () => {
    // An API list read in full: «how many» gives the model its totals, which the browser never gets before the answer.
    const [{ tenant_id: tenantId }] = await sql<{ tenant_id: string }[]>`SELECT tenant_id FROM assistants WHERE id = ${assistantId}`;
    const list = await createSource(sql, tenantId, { name: "Eventi", type: "api", description: "Feed interno degli eventi", url: "https://example.com/api/eventi", access: ["public"], maxPages: 100 });
    const deps = { sql, log: createLogger("silent"), embeddings: null, allowPrivate: true };
    for (const [id, title] of [["e1", "Concerto in piazza"], ["e2", "Mercatino solidale"], ["e3", "Mostra di presepi"]] as const)
      await upsertDocument(deps, { id: list.id, tenant_id: tenantId, access: ["public"] }, { externalId: id, title, url: `${ORIGIN}/eventi/${id}`, content: `${title}: ingresso libero.`, eventStart: "2099-01-10" });
    await sql`UPDATE knowledge_sources SET status = 'succeeded', sync_state = ${sql.json({ goodItems: 3, scope: apiScopeKey(list) } as never)} WHERE id = ${list.id}`;
    await admin("PATCH", `/assistants/${assistantId}`, { sourceIds: [list.id], lawSources: { ...DEFAULT_LAW_SOURCES, enabled: true } }, 200);
    try {
      const first = await ask("Cos'è il preavviso di rigetto?");
      expect(first.steps).toEqual(["Lettura della norma"]);
      const next = await ask("E quanti eventi ci sono?", false, first.conv);
      const given = model.requests.at(-1)!.sources;
      expect(given.some((x) => x.documentId === LIST_TOTALS_ID)).toBe(true);
      expect(given.some((x) => x.law?.article === "10-bis")).toBe(true);
      // The list sent when the carried article joins the sources: it, and no totals.
      const carried = next.shown.at(-1)!;
      expect(carried.some((x) => x.documentId.startsWith("law:") || (x as { official?: string }).official === "normattiva.it")).toBe(true);
      expect(next.shown.flat().some((x) => x.documentId === LIST_TOTALS_ID)).toBe(false);
    } finally {
      await admin("PATCH", `/assistants/${assistantId}`, { sourceIds: [] }, 200);
    }
  });
});
