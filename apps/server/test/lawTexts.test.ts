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
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { Spacing, SpacingBusy } from "../src/knowledge/lawTexts.js";
import { articleFromAkn, articleFromHtml, italianLawReferences, linkedArticle, linkedRequest, NORMATTIVA_LIMITS, normattivaProvider, parseArticleUrn, robotsAllow, type NormattivaFetch } from "../src/knowledge/normattiva.js";
import { messages } from "../src/i18n/messages.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest, SourcePassage } from "../src/models/types.js";
import { carryEarlierLaw, earlierLawRequests, LAW_TOOL, lawPassage, lawPassageWhole, lawToolDef, useLawProvider, type EarlierTurn } from "../src/runs/lawArticles.js";
import { LawHold, lawChecked, lawUncheckedNumbers, lawUnitVerdict } from "../src/runs/lawCheck.js";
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

const site = { references: italianLawReferences, site: "normattiva.it", linkRef: linkedArticle };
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
    expect(r.text).not.toContain("Puoi leggere l'articolo qui");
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

  it("takes out the «taken from normattiva.it» line when no law is left", () => {
    const r = check("Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it. Secondo l'art. 22 della legge 241/1990 puoi chiedere gli atti.", [OWN_OFFICE]);
    expect(r.text).not.toContain("l'ho presa");
    expect(r.text).toBe("Non ho trovato il testo in vigore della norma su cui si basava una parte della risposta, quindi l'ho tolta.");
    // Also when the answer states no law at all: the line claims a source nothing was taken from.
    expect(check("Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it. Rivolgiti all'Ufficio Protocollo.", [OWN_OFFICE]).text).toBe("Rivolgiti all'Ufficio Protocollo.");
  });

  it("reads no reference or number in a link: an article cited by its link, and the «taken from» line with it", () => {
    const url = "https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:decreto.legislativo:2000-08-18;267~art43!vig=2026-12-17";
    const art43 = law(7, "decreto.legislativo:267:2000", "43", ["1", "2"], "1. I consiglieri comunali hanno diritto di iniziativa.\n2. I consiglieri comunali hanno diritto di ottenere dagli uffici del comune tutte le notizie e le informazioni in loro possesso, utili all'espletamento del proprio mandato.", url);
    const text =
      `Secondo l'art. 43 del TUEL i consiglieri hanno diritto alle informazioni utili al mandato [7]. Il diritto riguarda le informazioni necessarie al mandato, non un accesso illimitato a ogni atto ([7](${url})).\n\n` +
      `Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it ([${url}](${url})).`;
    expect(check(text, [OWN_OFFICE, art43])).toEqual({ text, dropped: [] });
  });

  it("keeps a pointer to the site when no law is left: only the «taken from» line goes", () => {
    const r = check("Secondo l'art. 20 della legge 241/1990 il silenzio vale come accoglimento. Puoi verificare la regola sul [Normattiva](https://www.normattiva.it), tenendo presente che fa fede la Gazzetta Ufficiale.", [OWN_OFFICE]);
    expect(r.dropped).toEqual(["Secondo l'art. 20 della legge 241/1990 il silenzio vale come accoglimento."]);
    expect(r.text).toContain("Puoi verificare la regola sul [Normattiva](https://www.normattiva.it)");
  });

  it("reads the name of an official page the answer links as a name, not as a law it states", () => {
    // The answer links an official page under its name (officialNote); a name with a law in it is not a law the
    // sentence states, so it was taken out (and held back while written) though nothing in it relies on a law.
    const url = "https://www.funzionepubblica.gov.it/accesso-documentale";
    const page: SourcePassage = { index: 3, documentId: "o3", title: "Accesso documentale - Legge 241/1990", url, heading: null, content: "La richiesta di accesso si presenta all'ufficio che ha formato il documento.", official: "www.funzionepubblica.gov.it" };
    const text = `Questa informazione non è presente nel sito: l'ho presa dal sito funzionepubblica.gov.it ([Accesso documentale - Legge 241/1990](${url})). La richiesta si presenta all'ufficio che ha formato il documento [3]. Per il Comune rivolgiti all'Ufficio Protocollo [1].`;
    expect(check(text, [OWN_OFFICE, page])).toEqual({ text, dropped: [] });
    // The same name linked to another address, and a law named outside the link, are still checked.
    // (Cited, the official page whose title names the law backs it: then it stays, as any law a cited page names.)
    expect(check(`Vedi [Accesso documentale - Legge 241/1990](https://example.org/altro).`, [OWN_OFFICE, page]).dropped).toHaveLength(1);
    expect(check(`Vedi [Accesso documentale - Legge 241/1990](https://example.org/altro) [3].`, [OWN_OFFICE, page]).dropped).toEqual([]);
    expect(check(`Secondo l'art. 22 della legge 241/1990 ([Accesso documentale](${url})) hai 30 giorni [3].`, [OWN_OFFICE, page]).dropped).toHaveLength(1);
  });

  it("leaves an answer with nothing to take out exactly as it was", () => {
    const text = "Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it. Secondo l'art. 10-bis della legge 241/1990 hai dieci giorni [2].";
    expect(check(text)).toEqual({ text, dropped: [] });
  });

  it("never takes a comma's number, a reference inside the article or «una» for a number the article states", () => {
    const art = {
      ...law(2, "legge:241:1990", "10-bis", ["1", "2-bis"], "1. Il responsabile comunica i motivi che ostano all'accoglimento di una domanda.\n2-bis. Le osservazioni sono presentate ai sensi dell'articolo 7, comma 3, salvo quanto previsto dal decreto legislativo 30 giugno 2003, n. 196.\n(Note, not the rule: comma modificato dall'art. 12 della legge 120/2020, entro 45 giorni.)"),
      title: "LEGGE 7 agosto 1990, n. 241 (GU n.192 del 18-8-1990), art. 10-bis (Preavviso entro il termine di 90 giorni)",
    };
    for (const wrong of ["hai 1 giorno per rispondere", "hai 2 giorni per rispondere", "hai 7 giorni per rispondere", "hai 45 giorni per rispondere", "hai 12 giorni per rispondere", "hai 30 giorni per rispondere", "hai 18 giorni per rispondere"])
      expect(check(`Secondo l'art. 10-bis della legge 241/1990 ${wrong} [2].`, [OWN_OFFICE, art]).dropped, wrong).toHaveLength(1);
    // What the article does state still backs the sentence.
    const text = "Secondo l'art. 10-bis della legge 241/1990 il responsabile comunica i motivi del rifiuto [2].";
    expect(check(text, [OWN_OFFICE, art])).toEqual({ text, dropped: [] });
    // The article's heading is part of it.
    const heading = "Secondo l'art. 10-bis della legge 241/1990 il preavviso ha un termine di 90 giorni [2].";
    expect(check(heading, [OWN_OFFICE, art])).toEqual({ text: heading, dropped: [] });
    expect(check("Secondo l'art. 10-bis della legge 241/1990 hai dieci giorni [2].").dropped).toEqual([]);
  });

  it("never takes for a stated number the shapes that are always references: «2016/679», «22 gennaio 2008, n. 37», a regional law's number", () => {
    const art = law(1, "legge:99:2009", "18", ["1"], "1. Gli impianti sono realizzati secondo il decreto ministeriale 22 gennaio 2008, n. 37, nel rispetto del regolamento (UE) 2016/679, della direttiva 2019/1152, della legge regionale 12 del 2015, della circolare n. 15 del 2016 e del D.M. 44/2011.");
    for (const wrong of ["Hai 22 giorni per l'impianto [1].", "Puoi farlo a gennaio [1].", "Costa 679 euro [1].", "Hai 12 giorni per l'impianto [1].", "Hai 44 giorni per l'impianto [1].", "Costa 1152 euro [1].", "Dal 2016 serve il certificato [1]."]) expect(check(wrong, [art]).dropped, wrong).toEqual([wrong]);
    const right = "Gli impianti seguono il decreto ministeriale 22 gennaio 2008, n. 37, e il regolamento (UE) 2016/679 [1].";
    expect(check(right, [art])).toEqual({ text: right, dropped: [] });
  });

  it("takes «un anno» in an article for 1, and an act's own date after its name for no claim", () => {
    const year = law(1, "legge:99:2009", "5", ["1"], "1. La domanda si presenta entro un anno dal fatto.");
    const ok = "Hai tempo entro 1 anno [1].";
    expect(check(ok, [year])).toEqual({ text: ok, dropped: [] });
    const art13 = { ...law(1, "dpr:223:1989", "13", ["1"], "1. Le dichiarazioni anagrafiche sono rese nel termine di venti giorni dalla data in cui si sono verificati i fatti."), title: "DECRETO DEL PRESIDENTE DELLA REPUBBLICA 30 maggio 1989, n. 223, art. 13 (Dichiarazioni anagrafiche)" };
    for (const right of ["Il regolamento anagrafico del 1989 prevede venti giorni [1].", "Il decreto del Presidente della Repubblica del 30 maggio 1989 prevede venti giorni [1]."]) expect(check(right, [art13]), right).toEqual({ text: right, dropped: [] });
    for (const wrong of ["Dal 1989 hai venti giorni [1].", "Il regolamento anagrafico del 1990 prevede venti giorni [1].", "Il decreto del 30 aprile 1989 prevede venti giorni [1]."]) expect(check(wrong, [art13]).dropped, wrong).toEqual([wrong]);
  });

  it("takes no month from a reference the article makes", () => {
    const art = law(1, "legge:99:2009", "5", ["1"], "1. I dati sono trattati secondo il decreto legislativo 30 giugno 2003, n. 196.");
    const wrong = "Devi presentarla entro giugno [1].";
    expect(check(wrong, [art]).dropped).toEqual([wrong]);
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

// Articles as Normattiva gives them (public texts, cut to the commi used).
const titled = (p: SourcePassage, title: string): SourcePassage => ({ ...p, title });
const ART47 = titled(
  law(2, "dpr:445:2000", "47", ["1", "2", "3"], "1. L'atto di notorietà concernente stati, qualità personali o fatti che siano a diretta conoscenza dell'interessato è sostituito da dichiarazione resa e sottoscritta dal medesimo con la osservanza delle modalità di cui all'articolo 38. (R)\n2. La dichiarazione resa nell'interesse proprio del dichiarante può riguardare anche stati, qualità personali e fatti relativi ad altri soggetti di cui egli abbia diretta conoscenza. (R)\n3. Fatte salve le eccezioni espressamente previste per legge, nei rapporti con la pubblica amministrazione e con i concessionari di pubblici servizi, tutti gli stati, le qualità personali e i fatti non espressamente indicati nell'articolo 46 sono comprovati dall'interessato mediante la dichiarazione sostitutiva di atto di notorietà. (R)"),
  "DECRETO DEL PRESIDENTE DELLA REPUBBLICA 28 dicembre 2000, n. 445, art. 47 (Dichiarazioni sostitutive dell'atto di notorietà)",
);
const ART22 = titled(
  law(6, "legge:241:1990", "22", ["1", "3"], "1. Ai fini del presente capo si intende:\nb) per \"interessati\", tutti i soggetti privati, compresi quelli portatori di interessi pubblici o diffusi, che abbiano un interesse diretto, concreto e attuale, corrispondente ad una situazione giuridicamente tutelata e collegata al documento al quale è chiesto l'accesso;\n3. Tutti i documenti amministrativi sono accessibili, ad eccezione di quelli indicati all'articolo 24, commi 1, 2, 3, 5 e 6."),
  "LEGGE 7 agosto 1990, n. 241, art. 22 (Definizioni e principi in materia di accesso)",
);
const ART25 = titled(
  law(7, "legge:241:1990", "25", ["1", "2", "3"], "1. Il diritto di accesso si esercita mediante esame ed estrazione di copia dei documenti amministrativi, nei modi e con i limiti indicati dalla presente legge. L'esame dei documenti è gratuito.\n2. La richiesta di accesso ai documenti deve essere motivata. Essa deve essere rivolta all'amministrazione che ha formato il documento o che lo detiene stabilmente.\n3. Il rifiuto, il differimento e la limitazione dell'accesso sono ammessi nei casi e nei limiti stabiliti dall'articolo 24 e debbono essere motivati."),
  "LEGGE 7 agosto 1990, n. 241, art. 25 (Modalità di esercizio del diritto di accesso e ricorsi)",
);
const ART10 = titled(
  law(14, "dpr:380:2001", "10", ["1"], "1. Costituiscono interventi di trasformazione urbanistica ed edilizia del territorio e sono subordinati a permesso di costruire:\na) gli interventi di nuova costruzione;\nc) gli interventi di ristrutturazione edilizia che portino ad un organismo edilizio in tutto o in parte diverso dal precedente, nonché gli interventi che comportino modificazioni della sagoma o della volumetria complessiva degli edifici o dei prospetti di immobili sottoposti a tutela ai sensi del Codice dei beni culturali e del paesaggio di cui al decreto legislativo 22 gennaio 2004, n. 42 , e, inoltre, gli interventi di ristrutturazione edilizia che comportino la demolizione e ricostruzione di edifici situati in aree tutelate ai sensi degli articoli 136, comma 1, lettere c) e d), e 142 del medesimo codice di cui al decreto legislativo 22 gennaio 2004, n. 42 , o il ripristino di edifici, crollati o demoliti, situati nelle medesime aree, in entrambi i casi ove siano previste modifiche della sagoma o dei prospetti o del sedime o delle caratteristiche planivolumetriche e tipologiche dell'edificio preesistente oppure siano previsti incrementi di volumetria."),
  "DECRETO DEL PRESIDENTE DELLA REPUBBLICA 6 giugno 2001, n. 380, art. 10 (Interventi subordinati a permesso di costruire)",
);
const ART5 = titled(
  law(2, "decreto.legislativo:33:2013", "5", ["2"], "2. Allo scopo di favorire forme diffuse di controllo sul perseguimento delle funzioni istituzionali e sull'utilizzo delle risorse pubbliche e di promuovere la partecipazione al dibattito pubblico, chiunque ha diritto di accedere ai dati e ai documenti detenuti dalle pubbliche amministrazioni, ulteriori rispetto a quelli oggetto di pubblicazione ai sensi del presente decreto, nel rispetto dei limiti relativi alla tutela di interessi giuridicamente rilevanti secondo quanto previsto dall'articolo 5-bis."),
  "DECRETO LEGISLATIVO 14 marzo 2013, n. 33, art. 5 (Accesso civico a dati e documenti)",
);
const kept = (text: string, sources: SourcePassage[]) => expect(check(text, sources), text).toEqual({ text, dropped: [] });
const gone = (text: string, sources: SourcePassage[]) => expect(check(text, sources).dropped, text).toEqual([text]);

describe("the check of an article another article read refers to", () => {
  it("keeps a sentence that says what the article read says of it (the answers of the RC test)", () => {
    kept("- nei rapporti con la pubblica amministrazione e con i concessionari di pubblici servizi, stati, qualità personali e fatti che non rientrano tra quelli previsti dall'articolo 46 (l'autocertificazione).", [OWN_OFFICE, ART47]);
    kept("Il Comune può rifiutare o limitare l'accesso nei casi previsti dall'art. 24 della legge, con provvedimento motivato.", [OWN_OFFICE, ART22, ART25]);
    kept("- la demolizione e ricostruzione, o il ripristino di edifici crollati o demoliti, in aree tutelate (articoli 136, comma 1, lettere c) e d), e 142 del D.Lgs. 42/2004), quando cambiano sagoma, prospetti, sedime o caratteristiche planivolumetriche e tipologiche, oppure aumenta la volumetria.", [OWN_OFFICE, ART10]);
    // What may be done stands only on a line that says it may: «nel rispetto dei limiti» says no «può».
    gone("Il diritto può essere limitato per tutelare interessi giuridicamente rilevanti, come previsto dall'articolo 5-bis, che non ho letto.", [OWN_OFFICE, ART5]);
    kept("Per il diritto di accesso ai documenti amministrativi in generale, la legge 241/1990 stabilisce che tutti i documenti amministrativi sono accessibili, salvo le eccezioni previste dall'art. 24, e che il diritto spetta agli interessati, cioè ai soggetti con un interesse diretto, concreto e attuale legato al documento [6].", [OWN_OFFICE, ART22]);
    kept("L'art. 47 richiama l'art. 46 [2].", [OWN_OFFICE, ART47]);
    // The article read names the other act's article without its act («del medesimo codice»): the act it named before.
    kept("- la demolizione e ricostruzione di edifici in aree tutelate ai sensi dell'art. 136 del D.Lgs. 42/2004 [14].", [OWN_OFFICE, ART10]);
  });

  it("takes out a sentence that says what the other article provides, unread", () => {
    gone("L'art. 46 consente di autocertificare nascita, residenza e cittadinanza [2].", [OWN_OFFICE, ART47]);
    // In the article's own words, but said of art. 46: what art. 46 provides.
    gone("L'art. 46 riguarda stati, qualità personali e fatti [2].", [OWN_OFFICE, ART47]);
    gone("Secondo l'art. 46, gli stati e le qualità personali si comprovano con l'autocertificazione [2].", [OWN_OFFICE, ART47]);
    gone("Secondo l'art. 24, sono esclusi i documenti coperti da segreto di Stato [7].", [OWN_OFFICE, ART25]);
    gone("I documenti previsti dall'art. 24 includono quelli coperti da segreto di Stato [7].", [OWN_OFFICE, ART25]);
    // An article no article read refers to.
    gone("Il Comune può rifiutare l'accesso nei casi previsti dall'art. 26 [7].", [OWN_OFFICE, ART25]);
  });
});

describe("what backs a sentence that names a law", () => {
  const page = (index: number, url: string, content: string): SourcePassage => ({ index, documentId: `w${index}`, title: "Ministero", url, heading: null, content, official: "www1.interno.gov.it" });
  const PDF = "https://www1.interno.gov.it/x/DPR03112000_n396.pdf";
  const DPR396 = page(8, PDF, "DECRETO DEL PRESIDENTE DELLA REPUBBLICA 3 novembre 2000, n. 396. Art. 30. La dichiarazione di nascita è resa entro dieci giorni dalla nascita presso il comune nel cui territorio è avvenuto il parto.");
  it("keeps an act an official website's page it cites or links names, as that page says it", () => {
    kept("Secondo il decreto del Presidente della Repubblica n. 396 del 2000, la dichiarazione di nascita va resa entro dieci giorni dalla nascita [8].", [OWN_OFFICE, DPR396]);
    kept(`Questa informazione non è presente nel sito: l'ho presa dal sito www1.interno.gov.it ([testo del D.P.R. 396/2000](${PDF})).`, [OWN_OFFICE, DPR396]);
    // Not cited: an official page found in the search is no backing by itself.
    gone("Secondo il decreto del Presidente della Repubblica n. 396 del 2000, la dichiarazione di nascita va resa entro dieci giorni dalla nascita [1].", [OWN_OFFICE, DPR396]);
    // Cited, but it names no such act.
    gone("Secondo la legge 104/1992 hai tre giorni [8].", [OWN_OFFICE, DPR396]);
  });

  it("takes neither a number nor a date in force from a passage cited for something else", () => {
    gone("Secondo l'art. 10-bis della legge 241/1990 hai 12 giorni [1].", [OWN_OFFICE, READ_10BIS]);
    const other = { ...law(3, "legge:99:2009", "5", ["1"], "1. Altro."), modified: "2026-01-15" };
    gone("L'art. 10-bis della legge 241/1990 è in vigore dal 15 gennaio 2026 [3].", [OWN_OFFICE, READ_10BIS, other]);
    // An organisation's page that names the law gives no date in force; an article read does, in any form.
    const ownLaw = { ...own(4, "Si applica la legge 241/1990."), modified: "2026-01-15" };
    gone("La legge 241/1990 è in vigore dal 15 gennaio 2026 [4].", [OWN_OFFICE, ownLaw]);
    const art = { ...READ_10BIS, modified: "2016-04-15" };
    for (const date of ["15/04/2016", "15.04.2016", "2016-04-15"]) kept(`L'art. 10-bis della legge 241/1990 è in vigore dal ${date} [2].`, [OWN_OFFICE, art]);
  });

  it("takes the numbers of an article read that the article it names leaves the rule to", () => {
    const art204 = law(2, "decreto.legislativo:285:1992", "204-bis", ["1"], "1. Alternativamente alla proposizione del ricorso di cui all'articolo 203, il trasgressore può proporre opposizione davanti all'autorità giudiziaria ordinaria.\nL'opposizione è regolata dall' articolo 7 del decreto legislativo 1° settembre 2011, n. 150 .");
    const art7 = law(3, "decreto.legislativo:150:2011", "7", ["3"], "3. Il ricorso deve essere proposto, a pena di inammissibilità, entro trenta giorni dalla data di contestazione della violazione o di notificazione del verbale.");
    const text = "Hai **30 giorni** per presentare l'opposizione davanti al giudice di pace contro un verbale per violazione del codice della strada.";
    kept(text, [OWN_OFFICE, art204, art7]);
    gone(text, [OWN_OFFICE, art204]);
  });

  it("matches «decreto 36/2023» with the one act read of that number and year", () => {
    const code = law(2, "decreto.legislativo:36:2023", "17", ["1"], "1. Le stazioni appaltanti decidono di contrarre.");
    kept("Secondo l'art. 17 del decreto 36/2023 le stazioni appaltanti decidono di contrarre [2].", [OWN_OFFICE, code]);
    const other = law(3, "decreto.legge:36:2023", "17", ["1"], "1. Altro.");
    gone("Secondo l'art. 17 del decreto 36/2023 le stazioni appaltanti decidono di contrarre [2].", [OWN_OFFICE, code, other]);
  });

  it("keeps an act the reader does not know when the cited article's title names it", () => {
    const statuto = { ...titled(law(2, "legge:212:2000", "5", ["1"], "1. L'amministrazione finanziaria assume idonee iniziative."), "LEGGE 27 luglio 2000, n. 212, art. 5 (Informazione del contribuente)"), heading: "Disposizioni in materia di statuto dei diritti del contribuente." };
    kept("Secondo l'art. 5 dello Statuto del contribuente l'amministrazione assume iniziative di informazione [2].", [OWN_OFFICE, statuto]);
    gone("Secondo l'art. 5 dell'Accordo Stato-Regioni l'amministrazione assume iniziative di informazione [2].", [OWN_OFFICE, statuto]);
  });
});

describe("a reference made by a shape or by a link", () => {
  const LINK2 = "https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241~art2!vig=2026-12-17";
  const LINK20 = "https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241~art20!vig=2026-12-17";
  const ART2 = law(1, "legge:241:1990", "2", ["2"], "2. Nei casi in cui disposizioni di legge non prevedono un termine diverso, i procedimenti amministrativi devono concludersi entro il termine di trenta giorni.", LINK2);
  const OK = "Secondo l'art. 2 della legge 241/1990 il procedimento si conclude entro trenta giorni [1].";

  it("takes out an act named only by its number and year when no passage the sentence relies on names it", () => {
    for (const wrong of [
      "Secondo il D.M. 37/2008 [1] la certificazione va rilasciata entro trenta giorni.",
      "Secondo il regolamento (UE) 2016/679 [1] il titolare risponde entro trenta giorni.",
      "Secondo il decreto ministeriale 22 gennaio 2008, n. 37 [1], hai trenta giorni.",
      "Secondo la circolare n. 15 del 2016 [1] hai trenta giorni.",
      "Secondo la legge regionale 12 del 2015 [1] hai trenta giorni.",
      "Per l'anno 2025/2026 hai trenta giorni [1].",
      "La domanda scade il 03/2027 [1].",
    ])
      gone(wrong, [ART2]);
    // The article states its number and its year, one by one; the act they make together it does not name.
    const dated = law(1, "legge:241:1990", "2", ["2"], "2. Dal 1° gennaio 2016 i procedimenti devono concludersi entro il termine di trenta giorni.");
    gone("Secondo il D.M. 30/2016 [1] hai trenta giorni.", [dated]);
  });

  it("keeps an act named by its number and year as a passage it relies on names it", () => {
    // The article it cites names the act as its source, by the same number and year, and says what the sentence says.
    const art = law(3, "legge:99:2009", "18", ["1"], "1. Gli impianti sono realizzati secondo il decreto ministeriale 22 gennaio 2008, n. 37, entro trenta giorni.");
    kept("Secondo il D.M. 37/2008 gli impianti si realizzano entro trenta giorni [3].", [OWN_OFFICE, art]);
    // It says what the article does not: the act's rule, unread.
    gone("Secondo il D.M. 37/2008 la certificazione è gratuita e la rilascia il Comune [3].", [OWN_OFFICE, art]);
    // The article names it, but not as its source.
    const before = law(3, "legge:99:2009", "18", ["1"], "1. Gli impianti realizzati prima del decreto ministeriale 22 gennaio 2008, n. 37, restano validi.");
    gone("Secondo il D.M. 37/2008 gli impianti realizzati restano validi [3].", [OWN_OFFICE, before]);
    kept("Gli impianti realizzati prima del D.M. 37/2008 restano validi [3].", [OWN_OFFICE, before]);
    // Number and year in either order, as acts of the Union are written.
    const gdpr = law(3, "dlgs:196:2003", "2-ter", ["1"], "1. Il trattamento avviene nel rispetto del regolamento (UE) 2016/679.");
    kept("Il trattamento avviene nel rispetto del regolamento UE 679/2016 [3].", [OWN_OFFICE, gdpr]);
    // The organisation's own page that names it; an official website's page only when cited.
    const office = own(2, "Le domande di contributo seguono la circolare n. 15 del 2016.");
    const official = { ...own(4, "Le domande di contributo seguono la circolare n. 15 del 2016."), official: "inps.it" };
    const OK = law(1, "legge:241:1990", "2", ["2"], "2. I procedimenti devono concludersi entro il termine di trenta giorni.");
    kept("Secondo l'art. 2 della legge 241/1990 hai trenta giorni [1]; le domande seguono la circolare n. 15 del 2016.", [OK, office]);
    gone("Secondo l'art. 2 della legge 241/1990 hai trenta giorni [1]; le domande seguono la circolare n. 15 del 2016.", [OK, official]);
    kept("Secondo l'art. 2 della legge 241/1990 hai trenta giorni [1]; le domande seguono la circolare n. 15 del 2016 [4].", [OK, official]);
  });

  it("takes out a sentence the article its link opens does not back, next to one of law that passes", () => {
    const sources = [ART2];
    for (const wrong of [
      `Hai sessanta giorni per il ricorso ([fonte](${LINK2})).`,
      `La domanda si intende accolta dopo novanta giorni ([fonte](${LINK20})).`,
      `La domanda si intende accolta col silenzio ([fonte](${LINK20})).`,
      `Il termine è di sessanta giorni: ${LINK2}`,
    ]) {
      expect(check(`${OK} ${wrong}`, sources).dropped, wrong).toEqual([wrong]);
      // While it is written: the sentence of law shows, the wrong one waits for the check.
      const hold = new LawHold((u) => lawUnitVerdict(u, { sources, provider: site }));
      let shown = "";
      for (const p of `${OK} ${wrong}`.match(/[\s\S]{1,7}/g)!) shown += hold.take(p);
      shown += hold.rest();
      expect(shown.trim(), wrong).toBe(OK);
      expect(hold.held, wrong).toBe(true);
    }
    // A right sentence with the article's address stays, and a pointer to the article read.
    kept(`Il procedimento si conclude entro trenta giorni: ${LINK2} [1].`, sources);
    kept(`Puoi leggere l'articolo qui: [normattiva.it](${LINK2})`, sources);
  });

  it("reads the act and article a link to the site opens", () => {
    expect(linkedArticle(LINK2)).toEqual({ actKey: "legge:241:1990", article: "2" });
    expect(linkedArticle("https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241")).toEqual({ actKey: "legge:241:1990", article: null });
    expect(linkedArticle("https://www.normattiva.it/uri-res/N2Ls?urn%3Anir%3Astato%3Alegge%3A1990-08-07%3B241~art10bis")).toEqual({ actKey: "legge:241:1990", article: "10-bis" });
    expect(linkedArticle("https://comune.example/p?urn:nir:stato:legge:1990-08-07;241~art2")).toBeNull();
    expect(linkedArticle("https://www.normattiva.it")).toBeNull();
  });

  it("takes out the «taken from» line that links an article not read, and never shows it", () => {
    const sources = [ART2];
    const line = `Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it ([Legge 241/1990, art. 20](${LINK20})).`;
    expect(check(`${line} ${OK}`, sources).dropped).toEqual([line]);
    const hold = new LawHold((u) => lawUnitVerdict(u, { sources, provider: site }));
    let shown = "";
    for (const p of `${line} ${OK}`.match(/[\s\S]{1,7}/g)!) shown += hold.take(p);
    shown += hold.rest();
    expect(shown).toBe("");
  });

  it("takes the «taken from» line for one only in the server's words or as the site and its link, and holds it until law passes", () => {
    const sources = [ART2];
    const line = `Fonte: [normattiva.it](${LINK2}).`;
    // When no law is left, it goes with the law it stood for.
    expect(check(`Secondo l'art. 99 della legge 241/1990 hai trenta giorni. ${line}`, sources).text).not.toContain("Fonte");
    // With law that passes it stays; while it is written, it waits for that law.
    expect(check(`${line} ${OK}`, sources).dropped).toEqual([]);
    const hold = new LawHold((u) => lawUnitVerdict(u, { sources, provider: site }));
    expect(hold.take(`${line} Hai `)).toBe("");
  });
});

describe("what the check keeps that release kept, and what it takes out", () => {
  const LINK10 = "https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241~art10bis!vig=2026-12-21";
  const streamed = (text: string, sources: SourcePassage[]) => {
    const hold = new LawHold((u) => lawUnitVerdict(u, { sources, provider: site }));
    let shown = "";
    for (const p of text.match(/[\s\S]{1,7}/g)!) shown += hold.take(p);
    return { shown: shown + hold.rest(), held: hold.held };
  };

  it("keeps the «taken from» line that names the article read, and the sentence it stands for", () => {
    for (const text of [
      `Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it ([art. 10-bis della legge 241/1990](${LINK10})). Hai dieci giorni per presentare le osservazioni.`,
      `Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it ([art. 10-bis della legge 241/1990](${LINK10})) [2]. Hai dieci giorni per presentare le osservazioni.`,
      // One sentence: the line and the law it states.
      `Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it ([art. 10-bis della legge 241/1990](${LINK10})): secondo l'art. 10-bis della legge 241/1990 hai dieci giorni per presentare osservazioni [2].`,
    ]) {
      expect(check(text), text).toEqual({ text, dropped: [] });
      expect(streamed(text, SOURCES), text).toEqual({ shown: text, held: false });
    }
  });

  it("keeps «decreto N/YYYY» that the organisation's page names, by its kind or by its number and year", () => {
    for (const [page, answer] of [
      ["Il D.M. 37/2008 disciplina la certificazione degli impianti.", "Secondo il decreto 37/2008 l'impianto va certificato [1]."],
      ["Il decreto ministeriale 37/2008 disciplina la certificazione degli impianti.", "Secondo il decreto 37/2008 l'impianto va certificato [1]."],
      ["Il D.Lgs. 36/2023 è il codice dei contratti pubblici.", "Il decreto 36/2023 è il codice dei contratti pubblici [1]."],
      // By its name alone: the act the page names, with that number and year.
      ["Gli appalti seguono il codice dei contratti pubblici.", "Secondo il decreto 36/2023 gli appalti seguono regole proprie [1]."],
    ])
      kept(answer!, [own(1, page!), READ_10BIS]);
    // The page that names the act states its numbers.
    kept("Secondo il decreto 36/2023 hai trenta giorni [1].", [own(1, "Il D.Lgs. 36/2023 prevede trenta giorni."), READ_10BIS]);
    // Named by no page and read by no run: it goes. A number the page does not state goes too.
    gone("Secondo il decreto 37/2008 l'impianto va certificato [1].", [OWN_OFFICE, READ_10BIS]);
    gone("Secondo il decreto 37/2008 l'impianto va certificato entro trenta giorni [1].", [own(1, "Il D.M. 37/2008 disciplina la certificazione degli impianti."), READ_10BIS]);
    gone("Secondo il decreto 36/2023 hai trenta giorni [1].", [own(1, "Gli appalti seguono il D.Lgs. 36/2023."), READ_10BIS]);
  });

  it("takes «decreto N/YYYY» that stands by its shape as a shape: the page it cites states its numbers", () => {
    const page = own(1, "Il D.M. 37/2008 prevede che la dichiarazione di conformità sia rilasciata entro 30 giorni.");
    const text = "Secondo il decreto 37/2008 la dichiarazione di conformità va rilasciata entro 30 giorni [1].";
    kept(text, [page, READ_10BIS]);
    // As «D.M. 37/2008» would be: it relies on no law text read.
    expect(lawUnitVerdict(text, { sources: [page, READ_10BIS], provider: site })).toBe("plain");
    expect(lawUnitVerdict(text.replace("decreto", "D.M."), { sources: [page, READ_10BIS], provider: site })).toBe("plain");
    // The page it cites states them, another own page names the shape: as «D.M. 37/2008 … [1]» would stay.
    kept("Secondo il decreto 37/2008 la dichiarazione di conformità va rilasciata entro 30 giorni [1].", [own(1, "La dichiarazione di conformità va rilasciata entro 30 giorni."), own(4, "Il D.M. 37/2008 disciplina la certificazione degli impianti."), READ_10BIS]);
    // Next to a law read, the page that names the shape states its numbers too.
    kept("Secondo il decreto 37/2008 la dichiarazione va rilasciata entro 30 giorni e secondo l'art. 10-bis della legge 241/1990 hai dieci giorni [1][2].", [page, READ_10BIS]);
  });

  it("matches «decreto N/YYYY» only with a decree, named by the organisation's pages or a page the sentence cites", () => {
    const uncited = { ...own(3, "La legge 37/2008 riguarda altro."), official: "example.org" };
    kept("Secondo il decreto 37/2008 l'impianto va certificato [1].", [own(1, "Il D.M. 37/2008 disciplina la certificazione degli impianti."), READ_10BIS, uncited]);
    // The decree an own page names, not the one of a page the sentence does not cite.
    const two = [own(1, "Il D.P.R. 37/2008 prevede 30 giorni."), READ_10BIS, { ...own(3, "Il D.Lgs. 37/2008 riguarda altro."), official: "example.org" }];
    expect(lawUnitVerdict("Secondo il decreto 37/2008 hai 30 giorni [1].", { sources: two, provider: site })).toBe("law");
    // A law read is no decree.
    gone("Secondo il decreto 241/1990 hai dieci giorni per presentare le osservazioni [2].", SOURCES);
  });

  it("checks an article of a decree written «decreto N/YYYY» as the same article of its kind's name is checked", () => {
    const page = own(1, "Per le autocertificazioni si applica il D.P.R. 445/2000.");
    const art46 = law(5, "dpr:445:2000", "46", ["1"], "1. Sono comprovati con dichiarazioni sottoscritte dall'interessato i seguenti stati, qualità personali e fatti: a) data e luogo di nascita; b) residenza.");
    // The page names the decree, not its article 5: neither spelling stands on it, whatever article was read.
    for (const read of [art46, READ_10BIS])
      for (const claim of ["l'autocertificazione vale sei mesi", "l'autocertificazione non è ammessa per i cittadini stranieri"])
        for (const kind of ["decreto", "D.P.R."]) gone(`Secondo l'art. 5 del ${kind} 445/2000 ${claim} [1].`, [page, read]);
    // An article of a decree the reader does not know is never read: «decreto» as «D.M.».
    const unknown = own(1, "Il D.M. 37/2008 regola gli impianti negli edifici.");
    for (const kind of ["decreto", "D.M."]) gone(`Secondo l'art. 7 del ${kind} 37/2008 la dichiarazione di conformità non serve per i piccoli lavori [1].`, [unknown, READ_10BIS]);
    // The decree itself, with no article, is the one the page names.
    for (const read of [art46, READ_10BIS]) kept("Per le autocertificazioni si applica il decreto 445/2000 [1].", [page, read]);
  });

  it("takes a counting word for a number unless it counts the things it names after an article", () => {
    for (const claim of [
      "puoi presentare al massimo tre osservazioni",
      "servono due testimoni",
      "puoi pagare in tre rate",
      "serve la maggioranza dei due terzi",
      "puoi delegare fino a tre persone",
      "perdi cinque punti della patente",
      "hai tre interi giorni",
      "rispondi entro i tre giorni successivi",
      "puoi presentare al massimo le tre osservazioni previste",
      "conta il reddito dei due anni precedenti",
      "hai tre giorni lavorativi",
      "il silenzio vale dopo otto ore",
    ]) {
      const wrong = `Secondo l'art. 10-bis della legge 241/1990 ${claim} [2].`;
      expect(check(wrong).dropped, wrong).toEqual([wrong]);
    }
    // What it counts must be named where it relies on: «le due parti» of an article that speaks of «parti».
    const parts = law(2, "legge:241:1990", "10-bis", ["1"], `${READ_10BIS.content} Le parti rispondono sui moduli del Comune; rispondono le persone indicate nella domanda.`);
    for (const counted of ["il Comune comunica i motivi alle due parti", "le osservazioni vanno sui due moduli del Comune", "rispondono le tre persone indicate nella domanda"]) {
      const right = `Secondo l'art. 10-bis della legge 241/1990 ${counted} [2].`;
      expect(check(right, [OWN_OFFICE, parts]), right).toEqual({ text: right, dropped: [] });
    }
    for (const claim of ["servono i due testimoni previsti", "le tre rate vanno pagate", "il Comune comunica i motivi alle due parti"]) {
      const wrong = `Secondo l'art. 10-bis della legge 241/1990 ${claim} [2].`;
      expect(check(wrong).dropped, wrong).toEqual([wrong]);
    }
  });

  it("takes out what an article read says of another, turned or narrowed by a word it does not say", () => {
    gone("Nei casi previsti dall'art. 24 della legge 241/1990 il rifiuto dell'accesso non è mai ammesso [7].", [OWN_OFFICE, ART25]);
    gone("Nei casi previsti dall'art. 24 della legge 241/1990 il rifiuto dell'accesso è ammesso senza motivazione [7].", [OWN_OFFICE, ART25]);
    gone("Il rifiuto dell'accesso è ammesso solo nei casi previsti dall'art. 26 [7].", [OWN_OFFICE, ART25]);
    // As the article says it, with its own «non» or its exception in other words, it stays.
    kept("Il rifiuto dell'accesso è ammesso nei casi previsti dall'art. 24 della legge 241/1990 e va motivato [7].", [OWN_OFFICE, ART25]);
    kept("- stati, qualità personali e fatti che non rientrano tra quelli previsti dall'articolo 46.", [OWN_OFFICE, ART47]);
    // What may, must or must not be done, in other words: the article says «sono ammessi» of the refusal and «debbono
    // essere motivati» of the reasons.
    for (const turned of [
      "Nei casi previsti dall'art. 24 della legge 241/1990 il rifiuto dell'accesso è vietato [7].",
      "Nei casi previsti dall'art. 24 della legge 241/1990 il rifiuto dell'accesso è obbligatorio [7].",
      "Nei casi previsti dall'art. 24 della legge 241/1990 il Comune deve rifiutare l'accesso [7].",
      "Il rifiuto dell'accesso è ammesso anche fuori dai casi previsti dall'art. 24 della legge 241/1990 [7].",
      "Nei casi previsti dall'art. 24 della legge 241/1990 il rifiuto dell'accesso è sempre gratuito [7].",
      "Nei casi previsti dall'art. 24 della legge 241/1990 il Comune non può rifiutare l'accesso [7].",
      "Nei casi previsti dall'art. 24 della legge 241/1990 il rifiuto dell'accesso è ammesso in ogni caso [7].",
    ])
      gone(turned, [OWN_OFFICE, ART25]);
    kept("Il Comune può rifiutare o limitare l'accesso nei casi previsti dall'art. 24 della legge 241/1990 [7].", [OWN_OFFICE, ART25]);
    // «non può» is what an article bans.
    const banned = law(8, "legge:241:1990", "26", ["1"], "1. È vietato il rifiuto dell'accesso fuori dai casi stabiliti dall'articolo 24.");
    kept("Fuori dai casi previsti dall'art. 24 della legge 241/1990 il Comune non può rifiutare l'accesso [8].", [OWN_OFFICE, banned]);
    kept("Nei casi previsti dall'art. 24 della legge 241/1990 il rifiuto dell'accesso è consentito e deve essere motivato [7].", [OWN_OFFICE, ART25]);
    // What a word that permits is said of: the article allows the refusal of access, not access; «facoltativa» is no
    // permission, and the article makes the reasons a duty.
    for (const other of [
      "Nei casi previsti dall'art. 24 della legge 241/1990 l'accesso è consentito [7].",
      "Nei casi previsti dall'art. 24 della legge 241/1990 l'accesso è ammesso [7].",
      "Nei casi previsti dall'art. 24 della legge 241/1990 è consentito l'accesso [7].",
      "Nei casi previsti dall'art. 24 della legge 241/1990, nonostante il rifiuto, l'accesso è ammesso [7].",
      // «facoltativo» says more than «ammesso»: no duty either way.
      "Nei casi previsti dall'art. 24 della legge 241/1990 il rifiuto dell'accesso è facoltativo [7].",
      "Nei casi previsti dall'art. 24 della legge 241/1990 la motivazione del rifiuto è facoltativa [7].",
    ])
      gone(other, [OWN_OFFICE, ART25]);
    kept("Nei casi previsti dall'art. 24 della legge 241/1990 è ammesso il rifiuto dell'accesso [7].", [OWN_OFFICE, ART25]);
    kept("Nei casi previsti dall'art. 24 della legge 241/1990 il differimento dell'accesso è consentito [7].", [OWN_OFFICE, ART25]);
    // What a modal of the line governs is what it says may be done: «può essere differito» of the deferral.
    const deferred = law(10, "legge:241:1990", "25", ["4"], "4. L'accesso ai documenti può essere differito fino alla conclusione del procedimento, nei casi previsti dall'articolo 24.");
    kept("Nei casi previsti dall'art. 24 della legge 241/1990 il differimento dell'accesso è ammesso [10].", [OWN_OFFICE, deferred]);
    const optional = law(9, "legge:241:1990", "27", ["1"], "1. La presentazione delle osservazioni di cui all'articolo 10 è facoltativa.");
    kept("La presentazione delle osservazioni di cui all'art. 10 della legge 241/1990 è facoltativa [9].", [OWN_OFFICE, optional]);
    gone("La presentazione delle osservazioni di cui all'art. 10 della legge 241/1990 è obbligatoria [9].", [OWN_OFFICE, optional]);
    // A reference's period ends no clause: «art. 25» leaves «è ammesso» its subject, which is not the line's.
    for (const [text, line] of [
      ["L'accesso, secondo l'art. 25 della legge 241/1990, è ammesso nei casi previsti dall'art. 24 [7].", ART25],
      ["L'accesso ai sensi dell'art. 25 della legge 241/1990 è consentito nei casi dell'art. 24 [7].", ART25],
      ["L'accesso di cui all'art. 25 della legge 241/1990 è ammesso nei casi dell'art. 24 [7].", ART25],
      ["L'accesso di cui all'art. 10 della legge 241/1990 è facoltativo [9].", optional],
      ["L'accesso ai documenti, secondo l'art. 25 della legge 241/1990, è consentito nei casi dell'art. 24 [10].", deferred],
    ] as const)
      gone(text, [OWN_OFFICE, line]);
    kept("Il rifiuto dell'accesso, secondo l'art. 25 della legge 241/1990, è ammesso nei casi dell'art. 24 [7].", [OWN_OFFICE, ART25]);
    // The subject is the nearest noun phrase and those joined to it, and every one must be the line's.
    const P = "Nei casi previsti dall'art. 24 della legge 241/1990";
    for (const text of [
      `${P} l'accesso e il rifiuto sono ammessi [7].`,
      `${P} il rifiuto e l'accesso sono ammessi [7].`,
      `${P} sono consentiti il rifiuto e l'accesso [7].`,
      `${P} è ammesso il rifiuto o l'accesso [7].`,
      `${P} il rifiuto va motivato e l'accesso è consentito [7].`,
      "Quando il rifiuto è motivato, l'accesso è consentito nei casi previsti dall'art. 24 della legge 241/1990 [7].",
      `${P} chi ha ricevuto il rifiuto è ammesso al ricorso [7].`,
      // A modal of the line permits its verb, not its subject; a passive modal of the sentence is said of its subject.
      `${P} l'accesso è ammesso [10].`,
      `${P} l'accesso ai documenti è consentito [10].`,
      `${P} è consentito l'accesso ai documenti [10].`,
      `${P} l'esame dei documenti deve essere motivato [7].`,
    ])
      gone(text, [OWN_OFFICE, ART25, deferred]);
    kept(`${P} il rifiuto e il differimento dell'accesso sono ammessi [7].`, [OWN_OFFICE, ART25]);
    kept(`${P}, se l'interessato insiste, il rifiuto dell'accesso è ammesso [7].`, [OWN_OFFICE, ART25]);
    kept(`${P} il rifiuto dell'accesso deve essere motivato [7].`, [OWN_OFFICE, ART25]);
    // A line clause that names its own subject after the word keeps it: «È consentito il differimento» says nothing of
    // the refusal of the clause before.
    const deferral = law(9, "legge:241:1990", "27", ["1"], "1. Il rifiuto dell'accesso deve essere motivato. È consentito il differimento nei casi previsti dall'articolo 24.");
    gone(`${P} il rifiuto è consentito [9].`, [OWN_OFFICE, deferral]);
    gone(`${P} è consentito il rifiuto [9].`, [OWN_OFFICE, deferral]);
    kept(`${P} il differimento è consentito [9].`, [OWN_OFFICE, deferral]);
    const copies = law(9, "legge:241:1990", "27", ["1"], "1. Il rilascio di copie deve essere richiesto per iscritto. È vietato l'accesso agli atti riservati di cui all'articolo 24.");
    gone("Nei casi dell'art. 24 della legge 241/1990 il rilascio di copie è vietato [9].", [OWN_OFFICE, copies]);
    // Each claim with its own subject, in order; the subject of a relative clause's verb is no subject; a passive
    // modal by the same verb only.
    for (const text of [
      `${P} il rifiuto è ammesso e il ricorso è consentito [7].`,
      `${P} il rifiuto è ammesso; il ricorso è consentito [7].`,
      `${P} chi riceve il rifiuto è ammesso al ricorso [7].`,
      `${P} chi subisce il differimento è ammesso al ricorso [7].`,
      `${P} il ricorso durante il differimento è ammesso [7].`,
      `${P} il rifiuto può essere differito [7].`,
      `${P} il rifiuto può essere limitato [7].`,
    ])
      gone(text, [OWN_OFFICE, ART25]);
    kept(`${P} il differimento è ammesso e la limitazione è consentita [7].`, [OWN_OFFICE, ART25]);
    kept(`${P} il rifiuto, che è ammesso, deve essere motivato [7].`, [OWN_OFFICE, ART25]);
    kept("Nei casi di cui all'art. 24 della legge 241/1990 il rifiuto dell'accesso è ammesso [7].", [OWN_OFFICE, ART25]);
    // «va presentata» is a duty.
    const written = law(9, "legge:241:1990", "27", ["1"], "1. Nei casi previsti dall'articolo 24 la domanda va presentata per iscritto.");
    gone(`${P} la domanda può essere presentata oralmente [9].`, [OWN_OFFICE, written]);
    kept(`${P} la domanda deve essere presentata per iscritto [9].`, [OWN_OFFICE, written]);
    // «non» turns a duty into what is optional and back.
    const notOptional = law(9, "legge:241:1990", "27", ["1"], "1. La presentazione delle osservazioni di cui all'articolo 10 non è facoltativa.");
    const notRequired = law(9, "legge:241:1990", "27", ["1"], "1. La presentazione delle osservazioni di cui all'articolo 10 non è obbligatoria.");
    const said = (word: string) => `La presentazione delle osservazioni di cui all'art. 10 della legge 241/1990 è ${word} [9].`;
    gone(said("facoltativa"), [OWN_OFFICE, notOptional]);
    kept(said("obbligatoria"), [OWN_OFFICE, notOptional]);
    gone(said("obbligatoria"), [OWN_OFFICE, notRequired]);
    kept(said("facoltativa"), [OWN_OFFICE, notRequired]);
    // An act named by its shape in an article read: the same.
    const before = law(3, "legge:99:2009", "18", ["1"], "1. Gli impianti realizzati prima del decreto ministeriale 22 gennaio 2008, n. 37, restano validi.");
    kept("Gli impianti realizzati prima del D.M. 37/2008 restano validi [3].", [OWN_OFFICE, before]);
    gone("Gli impianti realizzati prima del D.M. 37/2008 non restano validi [3].", [OWN_OFFICE, before]);
    gone("Gli impianti realizzati dopo il D.M. 37/2008 restano validi [3].", [OWN_OFFICE, before]);
  });
});

describe("what may or must be done, said of what the article says it of (one case each)", () => {
  const P = "Nei casi previsti dall'art. 24 della legge 241/1990";
  const line = (text: string) => law(9, "legge:241:1990", "27", ["1"], `1. Nei casi previsti dall'articolo 24 ${text}`);
  const goneCases: [string, SourcePassage][] = [
    // Noun phrases joined by other words than «e», «o», a comma: every one is a subject.
    [`${P} il ricorso nonché il rifiuto sono ammessi [7].`, ART25],
    [`${P} il ricorso, come il rifiuto, è ammesso [7].`, ART25],
    [`${P} il ricorso ovvero il rifiuto è ammesso [7].`, ART25],
    [`${P} sia il ricorso sia il rifiuto sono ammessi [7].`, ART25],
    [`${P} il ricorso oppure il rifiuto è ammesso [7].`, ART25],
    // Two noun phrases, no word joining them: which is the subject is not sure.
    [`${P} il Comune in questi casi il rifiuto è ammesso [7].`, ART25],
    // A passive modal whose subject follows its participle: that subject, and a passive modal of the line with the same verb.
    [`${P} può essere differito il rifiuto [7].`, ART25],
    [`${P} può essere limitato il rifiuto dell'accesso [7].`, ART25],
    [`${P} deve essere motivato l'esame dei documenti [7].`, ART25],
    [`${P} può essere ammesso il ricorso [7].`, ART25],
    [`${P} può essere differita la domanda [7].`, ART25],
    // With no subject of its own, by the line's passive modal of the same verb, not by its noun «differimento».
    [`${P} il rifiuto dell'accesso è ammesso e può essere differito [7].`, ART25],
    // «va» with an adverb between, or an irregular participle, is a duty.
    [`${P} la domanda può essere trasmessa oralmente [9].`, line("la domanda va sempre trasmessa per iscritto.")],
    [`${P} la dichiarazione può essere resa oralmente [9].`, line("la dichiarazione va resa per iscritto.")],
    [`${P} i documenti possono essere richiesti oralmente [9].`, line("i documenti vanno comunque richiesti per iscritto.")],
    [`${P} la domanda può essere presentata senza firma [9].`, line("la domanda va presentata per iscritto.")],
    // A modal active verb by the same verb of the line with the same object: «rifiutare» by «il rifiuto … dell'accesso».
    [`${P} l'amministrazione può limitare il rifiuto [7].`, ART25],
    [`${P} l'amministrazione può rifiutare il differimento [7].`, ART25],
    [`${P} l'amministrazione può differire la limitazione dell'accesso [7].`, ART25],
    [`${P} l'amministrazione deve motivare l'accesso [7].`, ART25],
    [`${P} il Comune può limitare la domanda [9].`, line("il Comune può rifiutare o limitare l'accesso.")],
    [`${P} l'amministrazione può limitare, nei casi stabiliti, il rifiuto [7].`, ART25],
    // A clause with no subject takes the subject of the clause right before, its own noun phrase included.
    [`${P} il rifiuto deve essere notificato [9].`, line("Il rifiuto deve essere motivato. Il differimento è comunicato al richiedente e deve essere notificato nei casi previsti dall'articolo 24.")],
    // «avverso il rifiuto» is no subject; «ricorso», with no article, is.
    [`${P} il rifiuto deve essere notificato [9].`, line("Il rifiuto deve essere motivato. Ciò è comunicato al richiedente e deve essere notificato.")],
    [`${P} avverso il rifiuto è ammesso ricorso al TAR [7].`, ART25],
    // «va», a few words, then its participle: a duty.
    [`${P} la domanda può essere presentata oralmente [9].`, line("la domanda va, di norma, presentata per iscritto.")],
    [`${P} le domande possono essere presentate oralmente [9].`, line("le domande vanno, a pena di inammissibilità, presentate per iscritto.")],
    // «presso», «tutto», «questo» are no participle: «va presso l'ufficio» is no duty, nor known to be none.
    [`${P} il modulo è obbligatorio [9].`, line("il modulo va presso l'ufficio protocollo.")],
    [`${P} il fascicolo è obbligatorio [9].`, line("il fascicolo va tutto all'ufficio protocollo.")],
    [`${P} la domanda è obbligatoria [9].`, line("la domanda va questo mese all'ufficio.")],
    // Nor one after another noun phrase: «va il giorno indicato».
    [`${P} il richiedente deve essere indicato [9].`, line("il richiedente va il giorno indicato all'ufficio.")],
    // Backed only when the line's clause says the same class, verb and object or subject; whatever is not known backs
    // nothing: an object pronoun, a modal not read, a «va» whose participle is not found.
    [`${P} il rifiuto, il Comune può limitarlo [7].`, ART25],
    [`${P} il rifiuto, il Comune lo può differire [7].`, ART25],
    [`${P} il Comune lo può rifiutare [7].`, ART25],
    // The pronoun's object only right after its own verb: not past «come», «e … pure», nor a second verb's.
    [`${P} il ricorso, l'amministrazione lo può limitare, come l'accesso [7].`, ART25],
    [`${P} il rifiuto, l'amministrazione può differirlo come l'accesso [7].`, ART25],
    [`${P} il ricorso, l'amministrazione lo può limitare e l'accesso pure [7].`, ART25],
    [`${P} il rifiuto, il Comune lo può differire o limitare l'accesso [7].`, ART25],
    [`${P} il ricorso, l'amministrazione può limitarlo, anche l'accesso [7].`, ART25],
    // «lo», «la», «-lo» … stay unknown with a noun phrase after them: it may be the subject.
    [`${P} il dirigente, lo può convocare il richiedente [9].`, line("l'ufficio può convocare il richiedente.")],
    [`${P} il Comune può rifiutarlo, l'accesso [7].`, ART25],
    // Nor «ne», nor a pronoun joined to another («glielo», «gliene», «-glielo»): only a plain «gli», «-gli» is cleared.
    [`${P} il compito, glielo può delegare il funzionario [9].`, line("il dirigente può delegare il funzionario.")],
    [`${P} la pratica, gliela può delegare il funzionario [9].`, line("il dirigente può delegare il funzionario.")],
    [`${P} il compito, può delegarglielo il funzionario [9].`, line("il dirigente può delegare il funzionario.")],
    [`${P} dei compiti, gliene può delegare il funzionario [9].`, line("il dirigente può delegare il funzionario.")],
    [`${P} dei dirigenti, ne può convocare il richiedente [9].`, line("l'ufficio può convocare il richiedente.")],
    [`${P} il rifiuto, il Comune glielo può differire o limitare l'accesso [7].`, ART25],
    [`${P} il Comune ne può rifiutare l'accesso [7].`, ART25],
    [`${P} il Comune glielo può rifiutare, l'accesso [7].`, ART25],
    // Infinitives in -orre, -urre with their pronoun («proporlo», «condurlo», «proporglielo»).
    [`${P} il candidato, può proporlo il funzionario [9].`, line("il dirigente può proporre il funzionario.")],
    [`${P} il candidato, può proporglielo il funzionario [9].`, line("il dirigente può proporre il funzionario.")],
    [`${P} il dirigente, può sottoporlo il richiedente a verifica [9].`, line("l'ufficio può sottoporre il richiedente a verifica.")],
    [`${P} il dirigente, può condurlo il richiedente presso la sede [9].`, line("l'ufficio può condurre il richiedente presso la sede.")],
    [`${P} il dirigente, può tradurlo il richiedente presso la sede [9].`, line("l'ufficio può tradurre il richiedente presso la sede.")],
    [`${P} il dirigente, deve sottoporlo il richiedente a verifica [9].`, line("l'ufficio deve sottoporre il richiedente a verifica.")],
    [`${P} l'amministrazione può limitare il differimento [9].`, line("L'amministrazione lo può limitare, come il differimento, nei casi previsti dall'articolo 24.")],
    // «lo consente»: what it permits is the pronoun; «il rifiuto» is who permits it.
    [`${P} il rifiuto lo consente [7].`, ART25],
    [`${P} occorre limitare il rifiuto [7].`, ART25],
    [`${P} è possibile rifiutare l'esame dei documenti [7].`, ART25],
    [`${P} l'amministrazione è tenuta a motivare l'esame dei documenti [7].`, ART25],
    [`${P} bisogna differire la limitazione dell'accesso [7].`, ART25],
    [`${P} è necessario differire la limitazione dell'accesso [7].`, ART25],
    [`${P} l'amministrazione può limitare [7].`, ART25],
    [`${P} il rifiuto dell'accesso è consentito [9].`, line("il Comune lo può differire; il rifiuto dell'accesso è consentito.")],
    [`${P} il rifiuto dell'accesso è consentito [9].`, line("il Comune può limitarlo; il rifiuto dell'accesso è consentito.")],
    [`${P} il rifiuto deve essere notificato [9].`, line("Il rifiuto deve essere motivato; chi riceve la comunicazione deve essere notificato.")],
    [`${P} il rifiuto dell'accesso è consentito [9].`, line("la domanda va di norma presentata per iscritto; il rifiuto dell'accesso è consentito.")],
    [`${P} il rifiuto deve essere notificato [9].`, line("Il rifiuto deve essere motivato; è consentito il differimento e deve essere notificato nei casi previsti dall'articolo 24.")],
    [`${P} il procedimento deve essere motivato [9].`, line("il procedimento va avanti fino alla decisione motivata.")],
    [`${P} il procedimento può proseguire [9].`, line("il procedimento va avanti fino alla decisione motivata.")],
    [`${P} la domanda può essere presentata oralmente [9].`, line("la domanda va, a pena di inammissibilità e decadenza, presentata per iscritto.")],
    [`${P} la domanda può essere presentata oralmente [9].`, line("la domanda va, nel termine di trenta giorni dalla comunicazione, presentata per iscritto.")],
  ];
  for (const [text, art] of goneCases) it(`takes out «${text}»`, () => gone(text, [OWN_OFFICE, art]));
  const keptCases: [string, SourcePassage][] = [
    [`${P} la limitazione nonché il differimento dell'accesso sono ammessi [7].`, ART25],
    [`${P} deve essere motivato il rifiuto dell'accesso [7].`, ART25],
    [`${P} deve essere motivata la limitazione dell'accesso [7].`, ART25],
    [`${P} la domanda deve essere trasmessa per iscritto [9].`, line("la domanda va necessariamente trasmessa per iscritto.")],
    [`${P} i documenti devono essere richiesti per iscritto [9].`, line("i documenti vanno comunque richiesti per iscritto.")],
    [`${P} l'amministrazione può rifiutare l'accesso [7].`, ART25],
    [`${P} l'amministrazione deve motivare il rifiuto [7].`, ART25],
    [`${P} il Comune può limitare l'accesso [9].`, line("il Comune può rifiutare o limitare l'accesso.")],
    [`${P} il Comune può rifiutare la domanda [9].`, line("la domanda può essere rifiutata dal Comune.")],
    [`${P} il differimento deve essere notificato [9].`, line("Il rifiuto deve essere motivato. Il differimento è comunicato al richiedente e deve essere notificato nei casi previsti dall'articolo 24.")],
    [`${P} è ammesso ricorso al TAR [9].`, line("avverso il rifiuto è ammesso ricorso al TAR.")],
    [`${P} la copia deve essere allegata [9].`, line("la copia va tutta allegata alla domanda.")],
    [`${P} il differimento deve essere notificato [9].`, line("Il rifiuto deve essere motivato; è consentito il differimento e deve essere notificato nei casi previsti dall'articolo 24.")],
    [`${P} è possibile rifiutare l'accesso [7].`, ART25],
    // A pronoun with the object named: by the object.
    [`${P} il Comune gli può rifiutare l'accesso [7].`, ART25],
    [`${P} il Comune può rifiutargli l'accesso [7].`, ART25],
    [`${P} il Comune può proporgli il funzionario [9].`, line("il Comune può proporre il funzionario.")],
    [`${P} l'amministrazione è tenuta a motivare il rifiuto [7].`, ART25],
    [`${P} la domanda deve essere presentata per iscritto [9].`, line("la domanda va, a pena di inammissibilità e decadenza, presentata per iscritto.")],
    [`${P} la domanda deve essere presentata per iscritto [9].`, line("la domanda va, di regola, presentata per iscritto.")],
  ];
  for (const [text, art] of keptCases) it(`keeps «${text}»`, () => kept(text, [OWN_OFFICE, art]));
  // A line that ends with no . ! ? leads into the next line or each item of its list: the two are judged together.
  const ledCases: [string, SourcePassage, string][] = [
    ["Nei casi previsti dall'art. 24 della legge 241/1990:\n- il Comune può limitare il ricorso [7].", ART25, "limitare il ricorso"],
    ["Nei casi previsti dall'art. 24 della legge 241/1990, l'amministrazione:\n- può differire il rifiuto [7];\n- deve motivare l'esame [7].", ART25, "differire il rifiuto"],
    ["Nei casi previsti dall'art. 24 della legge 241/1990, l'amministrazione:\n- può differire il rifiuto [7];\n- deve motivare l'esame [7].", ART25, "motivare l'esame"],
    ["Nei casi previsti dall'art. 24 della legge 241/1990\nil Comune può limitare il ricorso [7].", ART25, "limitare il ricorso"],
    ["Nei casi previsti dall'art. 24 della legge 241/1990:\n1. il ricorso è vietato [7].", ART25, "il ricorso è vietato"],
    ["Nei casi previsti dall'art. 24 della legge 241/1990 il dirigente, lo\npuò convocare il richiedente [9].", line("l'ufficio può convocare il richiedente."), "convocare il richiedente"],
  ];
  for (const [text, art, claim] of ledCases)
    it(`takes out «${claim}» of «${text.replace(/\n/g, " / ")}»`, () => expect(check(text, [OWN_OFFICE, art]).dropped.join(" "), text).toContain(claim));
  it("takes out the line a sentence cut by a line break starts on, with the rest", () =>
    expect(check("Nei casi previsti dall'art. 24 della legge 241/1990\nil Comune può limitare il ricorso [7].", [OWN_OFFICE, ART25]).dropped).toHaveLength(2));
  it("joins no line that ends a sentence with the next", () =>
    kept("Il Comune può rifiutare l'accesso nei casi previsti dall'art. 24 della legge 241/1990 [7].\nIl ricorso è sempre possibile.", [OWN_OFFICE, ART25]));
  it("keeps a list item its lead line backs", () => kept("Nei casi previsti dall'art. 24 della legge 241/1990:\n- il rifiuto dell'accesso è ammesso [7].", [OWN_OFFICE, ART25]));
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
// The queue of requests, the reader on broken pages, numbers in words, follow-ups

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

describe("numbers in words, and numbers no law names", () => {
  it("takes a counting word from two to ten for a number, not when it counts the things it names after an article", () => {
    // Of an article that speaks of the parties.
    const counting = "Secondo l'art. 10-bis della legge 241/1990 il Comune comunica i motivi alle due parti [2].";
    const parts = law(2, "legge:241:1990", "10-bis", ["1"], `${READ_10BIS.content} Le parti possono presentare memorie.`);
    expect(check(counting, [OWN_OFFICE, parts])).toEqual({ text: counting, dropped: [] });
    for (const wrong of [
      "Secondo l'art. 10-bis della legge 241/1990 hai tre giorni per rispondere [2].",
      "Secondo l'art. 10-bis della legge 241/1990 hai due settimane [2].",
      "Secondo l'art. 10-bis della legge 241/1990 paghi cinque euro [2].",
      // Beyond ten a word is a number wherever it is.
      "Secondo l'art. 10-bis della legge 241/1990 le parti sono quindici [2].",
    ])
      expect(check(wrong).dropped, wrong).toEqual([wrong]);
  });

  it("counts, for the log, the sentences with a number that name no law in an answer that relies on one", () => {
    const o = { sources: SOURCES, provider: site };
    expect(lawUncheckedNumbers("Secondo l'art. 10-bis della legge 241/1990 hai dieci giorni [2]. Il ricorso costa 30 euro. Rivolgiti all'Ufficio Protocollo [1].", o)).toBe(1);
    // No law in the answer: nothing to count.
    expect(lawUncheckedNumbers("Il ricorso costa 30 euro. Rivolgiti all'Ufficio Protocollo [1].", o)).toBe(0);
    // The organisation's own numbers, cited from its page, are not numbers no law names; one its page does not state is.
    expect(lawUncheckedNumbers("Secondo l'art. 10-bis della legge 241/1990 hai dieci giorni [2]. L'Ufficio Protocollo è aperto dalle 9 alle 12 [1].", o)).toBe(0);
    expect(lawUncheckedNumbers("Secondo l'art. 10-bis della legge 241/1990 hai dieci giorni [2]. L'Ufficio Protocollo è aperto dalle 9 alle 13 [1].", o)).toBe(1);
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
    return { conv, message: msgs.items.at(-1) as { content: string; status: string; citations: { url: string | null }[] }, streamed, steps: events.filter((e) => e.type === "tool.started").map((e) => e.data.title) };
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
});
