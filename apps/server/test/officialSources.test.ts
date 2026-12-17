/**
 * Official websites beyond the organisation's own sources (1.0.50): the setting, which addresses may be read, how the
 * passages of the pages found are chosen and cited, the provider's search results, and (with Postgres) the search as a
 * tool of widget answers and previews with its limits per conversation and per day. No real website or model is used:
 * a fake model searches and a fake reader serves the pages.
 */
import { DEFAULT_OFFICIAL_SOURCES, OfficialDomain, OfficialSources, PUBLIC_ADMINISTRATION_DOMAINS } from "@m-ai-a/protocol";
import { SignJWT } from "jose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { chunkText } from "../src/knowledge/chunk.js";
import { extractDocument } from "../src/knowledge/extract.js";
import { ageDay, embeddingScorer, isLocalOffice, isSearchPage, pageAlternates, leadInOf, leadIns, OFFICIAL_LIMITS, pathLanguage, withoutSession, withLeadIn, officialDocumentId, officialDomainOf, officialPassages, officialUrl, platformOf, publicHost, readOfficialPage, servedAddress, type OfficialPageReader } from "../src/knowledge/officialSources.js";
import { FetchBlockedError, type FetchedDocument } from "../src/knowledge/safeFetch.js";
import { useSearchEngines, type SearchEngine } from "../src/knowledge/searchEngines.js";
import { createLogger } from "../src/lib/log.js";
import { AnthropicChat, webResultsOf } from "../src/models/anthropic.js";
import { ModelRegistry } from "../src/models/registry.js";
import { WebSearchFailed, type ChatChunk, type ChatModel, type ChatRequest, type SourcePassage, type WebResult, type WebSearchRequest } from "../src/models/types.js";
import { countryOfDomains, OFFICIAL_CITE, OFFICIAL_LINK, OFFICIAL_TOOL, officialNote, officialSearch, officialSearchAlias, officialToolDef, searchWords, takeOfficialSearch } from "../src/runs/officialSearch.js";
import { lawNote } from "../src/runs/lawArticles.js";
import { metrics } from "../src/lib/metrics.js";
import { messages } from "../src/i18n/messages.js";
import { buildSystemPrompt, OWN_PART_ONLY, sourcesBlock, toCitation } from "../src/runs/prompt.js";
import { createServices } from "../src/services.js";
import { contexts as readinessContexts } from "../src/readiness/readiness.js";
import { refusedDomains } from "../src/assistants/refs.js";

const CIE_URL = "https://www.interno.gov.it/it/temi/cittadinanza-e-altri-diritti-civili/carta-identita-elettronica";
const CIE_PAGE = `<!doctype html><html lang="it"><head><title>Carta d'identità elettronica</title></head><body>
<main><h1>Carta d'identità elettronica</h1>
<h2>Quanto costa</h2>
<p>Il costo della carta d'identità elettronica è di euro 16,79, a cui si aggiungono i diritti fissi e di segreteria stabiliti dal Comune.</p>
<h2>Validità</h2>
<p>La carta ha una validità diversa a seconda dell'età del titolare: tre anni per i minori di tre anni, cinque anni dai tre ai diciotto anni.</p>
<h2>Contatti dell'ufficio stampa</h2>
<p>Ufficio stampa del Ministero, comunicati e notizie per i giornalisti.</p>
</main></body></html>`;

const page = (url: string, html: string, status = 200): FetchedDocument => ({
  url,
  status,
  contentType: "text/html; charset=utf-8",
  body: html,
  bytes: Buffer.from(html, "utf8"),
  headers: {},
});

/** Serves the pages it knows (the address it ends at may differ: a redirect), records what it is asked. */
function fakeReader(pages: Record<string, FetchedDocument | Error>) {
  const asked: string[] = [];
  const read: OfficialPageReader = async (url) => {
    asked.push(url);
    const p = pages[url];
    if (!p) throw new Error(`no page ${url}`);
    if (p instanceof Error) throw p;
    return p;
  };
  return { read, asked };
}

describe("the official websites setting", () => {
  it("is off with no websites by default", () => {
    expect(OfficialSources.parse({})).toEqual(DEFAULT_OFFICIAL_SOURCES);
    expect(DEFAULT_OFFICIAL_SOURCES).toEqual({ enabled: false, domains: [], perConversation: 3, perDay: 100 });
  });

  it("keeps a website's host name, as typed or pasted", () => {
    expect(OfficialDomain.parse("https://WWW.Interno.gov.it/it/temi?x=1#a")).toBe("interno.gov.it");
    expect(OfficialDomain.parse("www.normattiva.it")).toBe("normattiva.it");
    expect(OfficialDomain.parse("città.it")).toBe("xn--citt-3na.it");
    expect(OfficialDomain.parse("пример.рф")).toBe("xn--e1afmkfd.xn--p1ai");
    expect(OfficialDomain.parse("  normattiva.it.  ")).toBe("normattiva.it");
    expect(OfficialDomain.parse("*.gov.it")).toBe("gov.it");
    expect(OfficialDomain.parse("inps.it:443")).toBe("inps.it");
  });

  it("refuses what is not a public host name", () => {
    for (const bad of ["localhost", "127.0.0.1", "10.0.0.1", "intranet", "a..b.it", "-x.it", "", "x".repeat(250) + ".it"]) {
      expect(OfficialDomain.safeParse(bad).success, bad).toBe(false);
    }
  });

  it("limits the searches and the websites", () => {
    expect(OfficialSources.safeParse({ perConversation: 0 }).success).toBe(false);
    expect(OfficialSources.safeParse({ perConversation: 11 }).success).toBe(false);
    expect(OfficialSources.safeParse({ perDay: 5001 }).success).toBe(false);
    expect(OfficialSources.safeParse({ domains: Array.from({ length: 41 }, (_, i) => `s${i}.gov.it`) }).success).toBe(false);
  });

  it("offers a list of public administration websites, each a valid host name", () => {
    expect(PUBLIC_ADMINISTRATION_DOMAINS).toContain("normattiva.it");
    expect(PUBLIC_ADMINISTRATION_DOMAINS).toContain("interno.gov.it");
    for (const d of PUBLIC_ADMINISTRATION_DOMAINS) expect(OfficialDomain.parse(d)).toBe(d);
    expect(OfficialSources.parse({ enabled: true, domains: [...PUBLIC_ADMINISTRATION_DOMAINS] }).domains).toHaveLength(PUBLIC_ADMINISTRATION_DOMAINS.length);
  });
});

describe("which addresses may be read", () => {
  const domains = ["interno.gov.it", "normattiva.it"];

  it("accepts a listed website and its subdomains only", () => {
    expect(officialDomainOf("www.interno.gov.it", domains)).toBe("interno.gov.it");
    expect(officialDomainOf("WWW.NORMATTIVA.IT.", domains)).toBe("normattiva.it");
    expect(officialDomainOf("fakeinterno.gov.it", domains)).toBeNull();
    expect(officialDomainOf("interno.gov.it.evil.example", domains)).toBeNull();
    expect(officialDomainOf("gov.it", domains)).toBeNull();
    // A government's own suffix listed whole covers its names; a platform's ending never covers the sites under it.
    expect(officialDomainOf("www.interno.gov.it", ["gov.it"])).toBe("gov.it");
    expect(officialDomainOf("someone.github.io", ["github.io"])).toBeNull();
    expect(officialDomainOf("bucket.s3.amazonaws.com", ["amazonaws.com"])).toBeNull();
    // A Google Site or Doc under google.com is anyone's, and a site on a platform is never official, even listed.
    expect(officialDomainOf("sites.google.com", ["google.com"])).toBeNull();
    expect(officialDomainOf("docs.google.com", ["google.com"])).toBeNull();
    expect(officialDomainOf("www.google.com", ["google.com"])).toBe("google.com");
    expect(officialDomainOf("comune.wordpress.com", ["wordpress.com"])).toBeNull();
    expect(officialDomainOf("comune.wordpress.com", ["comune.wordpress.com"])).toBeNull();
  });

  it("matches on the public suffix list: a name it does not know is never official, and a listed domain covers its registrable name", () => {
    // Not on a public suffix the list knows, or an address: never read, even listed.
    for (const host of ["intranet.local", "metadata.google.internal", "localhost.localdomain", "localhost", "10.0.0.1"]) {
      expect(publicHost(host), host).toBeNull();
      expect(officialDomainOf(host, [host]), host).toBeNull();
    }
    expect(publicHost("WWW.Interno.GOV.IT.")).toEqual({ host: "www.interno.gov.it", suffix: "gov.it", domain: "interno.gov.it", isPrivate: false });
    // The registrable name, label by label: not another name that ends the same way, not a name under a platform's
    // ending inside the listed domain.
    expect(officialDomainOf("servizi.inps.it", ["inps.it"])).toBe("inps.it");
    expect(officialDomainOf("falsoinps.it", ["inps.it"])).toBeNull();
    expect(officialDomainOf("x.appspot.com", ["appspot.com"])).toBeNull();
    expect(officialDomainOf("bucket.storage.googleapis.com", ["googleapis.com"])).toBeNull();
    expect(officialDomainOf("a.b.interno.gov.it", ["interno.gov.it"])).toBe("interno.gov.it");
    // Label by label: an entry that only ends with the same letters covers nothing (go.it is Gorizia's ending, as
    // roma.it is Rome's); a geographic ending saved before it was refused covers nothing either.
    expect(officialDomainOf("comune.x.go.it", ["o.it", "ego.it", "y.go.it", "x.g.it"])).toBeNull();
    expect(officialDomainOf("comune.x.go.it", ["go.it"])).toBeNull();
    expect(officialDomainOf("comune.x.go.it", ["x.go.it"])).toBe("x.go.it");
    // gov.it, whose names only public administrations can register, covers them at any depth; not a platform's
    // ending inside a government's suffix, nor the suffix itself.
    expect(officialDomainOf("interno.gov.it", ["gov.it"])).toBe("gov.it");
    expect(officialDomainOf("a.b.interno.gov.it", ["gov.it"])).toBe("gov.it");
    expect(officialDomainOf("www.gov.uk", ["gov.uk"])).toBe("gov.uk");
    expect(officialDomainOf("x.service.gov.uk", ["gov.uk"])).toBeNull();
    expect(officialDomainOf("gov.it", ["gov.it"])).toBeNull();
    expect(officialDomainOf("interno.gov.it.evil.example", ["gov.it"])).toBeNull();
  });

  it("never takes a platform where anyone can have a site for an official website", () => {
    for (const host of ["weebly.com", "comune.weebly.com", "medium.com", "blogspot.it", "x.blogspot.it", "x.blogspot.de", "docs.google.com", "drive.google.com", "sites.google.com", "comune.weeblysite.com"])
      expect(platformOf(host), host).not.toBeNull();
    for (const host of ["inps.it", "www.google.com", "interno.gov.it"]) expect(platformOf(host), host).toBeNull();
    expect(officialDomainOf("x.blogspot.de", ["blogspot.de"])).toBeNull();
    expect(officialDomainOf("medium.com", ["medium.com"])).toBeNull();
  });

  it("refuses endings where anyone can have a site or register a name, but those only public bodies can register under", () => {
    const listed = ["inps.it", "github.io", "gov.it", "blogspot.com", "co.uk", "com.br", "roma.it", "wordpress.com", "sites.google.com", "netlify.app", "vercel.app", "pages.dev", "gouv.fr", "comune.roma.it", "interno.gov.it"];
    expect(refusedDomains(listed).map(({ index, reason }) => `${listed[index]} ${reason}`)).toEqual([
      "github.io official_domain_platform",
      "blogspot.com official_domain_platform",
      "co.uk official_domain_public_suffix",
      "com.br official_domain_public_suffix",
      "roma.it official_domain_public_suffix",
      "wordpress.com official_domain_platform",
      "sites.google.com official_domain_platform",
      "netlify.app official_domain_platform",
      "vercel.app official_domain_platform",
      "pages.dev official_domain_platform",
    ]);
    // Which names under an ending belong to a government cannot be told from its letters (go.it is Gorizia's, as
    // roma.it is Rome's): only the suffixes whose registry reserves them to public bodies may be listed whole.
    const endings = ["gov.it", "go.it", "roma.it", "it", "gov.uk", "gouv.fr", "gob.es", "govt.nz", "go.jp", "gv.at", "go.kr", "x.go.it"];
    expect(refusedDomains(endings).map(({ index, reason }) => `${endings[index]} ${reason}`)).toEqual([
      "go.it official_domain_public_suffix",
      "roma.it official_domain_public_suffix",
      "it official_domain_public_suffix",
      "gv.at official_domain_public_suffix",
      "go.kr official_domain_public_suffix",
    ]);
    const more = ["weebly.com", "medium.com", "blogspot.it", "docs.google.com", "comune.weebly.com", "intranet.local", "metadata.google.internal", "localhost.localdomain", "inps.it"];
    expect(refusedDomains(more).map(({ index, reason }) => `${more[index]} ${reason}`)).toEqual([
      "weebly.com official_domain_platform",
      "medium.com official_domain_platform",
      "blogspot.it official_domain_platform",
      "docs.google.com official_domain_platform",
      "comune.weebly.com official_domain_platform",
      "intranet.local official_domain_not_public",
      "metadata.google.internal official_domain_not_public",
      "localhost.localdomain official_domain_not_public",
    ]);
    expect(refusedDomains([...PUBLIC_ADMINISTRATION_DOMAINS])).toEqual([]);
  });

  it("reads https pages without credentials, without their fragment", () => {
    expect(officialUrl("https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241#art1", domains)?.href).toBe(
      "https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241",
    );
    expect(officialUrl("http://www.interno.gov.it/x", domains)).toBeNull();
    expect(officialUrl("https://user:pw@www.interno.gov.it/x", domains)).toBeNull();
    expect(officialUrl("https://evil.example/x", domains)).toBeNull();
    expect(officialUrl("not a url", domains)).toBeNull();
  });

  it("repairs Normattiva addresses as search indexes rewrite them, and keeps others", () => {
    expect(servedAddress("https://www.normattiva.it/uri-res/N2Ls?urn%3Anir%3Astato%3Alegge%3A1990-08-07=&241%7Eart2%21vig=")).toBe(
      "https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241~art2",
    );
    expect(servedAddress("https://normattiva.it/uri-res/N2Ls?285%7Eart202%21vig=&urn%3Anir%3Astato%3Adecreto.legislativo%3A1992-04-30=")).toBe(
      "https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:decreto.legislativo:1992-04-30;285~art202",
    );
    const fine = "https://www.normattiva.it/uri-res/N2Ls?urn:nir:presidente.repubblica:decreto:1989-05-30;223:1~art13";
    expect(servedAddress(fine)).toBe(fine);
    expect(servedAddress("https://normattiva.it/eli/id/2011/08/29/011G0189/ORIGINAL")).toBe("https://www.normattiva.it/eli/id/2011/08/29/011G0189/ORIGINAL");
    // Anything else in the query is left alone.
    expect(servedAddress("https://www.normattiva.it/uri-res/N2Ls?a=1&b=2")).toBe("https://www.normattiva.it/uri-res/N2Ls?a=1&b=2");
    expect(servedAddress("https://www.inps.it/x?urn%3Anir%3Ax=1")).toBe("https://www.inps.it/x?urn%3Anir%3Ax=1");
    expect(servedAddress("not a url")).toBe("not a url");
  });

  it("refuses to fetch an address off the websites before any request", async () => {
    await expect(readOfficialPage("https://evil.example/", { domains, signal: AbortSignal.timeout(2000) })).rejects.toBeInstanceOf(FetchBlockedError);
    await expect(readOfficialPage("http://www.interno.gov.it/", { domains, signal: AbortSignal.timeout(2000) })).rejects.toBeInstanceOf(FetchBlockedError);
  });
});

describe("the passages of the pages found", () => {
  const domains = ["interno.gov.it"];
  const signal = AbortSignal.timeout(10_000);

  it("gives a short page whole, marked with its website", async () => {
    const { read, asked } = fakeReader({ [CIE_URL]: page(CIE_URL, CIE_PAGE) });
    const found = await officialPassages(
      [
        { url: "https://evil.example/cie", title: "Altro" },
        { url: "http://www.interno.gov.it/cie", title: "Senza https" },
        { url: CIE_URL, title: "CIE" },
        { url: `${CIE_URL}#costo`, title: "CIE again" },
      ],
      "costo carta d'identità elettronica",
      { domains, signal, read },
    );
    expect(asked).toEqual([CIE_URL]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ index: 0, url: CIE_URL, official: "www.interno.gov.it", documentId: officialDocumentId(CIE_URL), title: "Carta d'identità elettronica" });
    // In its order, its sections named.
    expect(`${found[0]!.heading}\n${found[0]!.content}`).toMatch(/Quanto costa[\s\S]*16,79[\s\S]*Validità[\s\S]*giornalisti/);
  });

  it("reads a Normattiva result at the address Normattiva serves", async () => {
    const served = "https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241~art2";
    const html = "<html><head><title>LEGGE 7 agosto 1990, n. 241</title></head><body><h2>Art. 2 Conclusione del procedimento</h2><p>I procedimenti devono concludersi entro il termine di trenta giorni.</p></body></html>";
    const { read, asked } = fakeReader({ [served]: page(served, html) });
    const found = await officialPassages([{ url: "https://normattiva.it/uri-res/N2Ls?241%7Eart2%21vig=&urn%3Anir%3Astato%3Alegge%3A1990-08-07=", title: "L. 241/1990" }], "termine conclusione procedimento", {
      domains: ["normattiva.it"], signal, read,
    });
    expect(asked).toEqual([served]);
    expect(found[0]).toMatchObject({ url: served, official: "www.normattiva.it" });
  });

  it("of a long page, gives the passages that fit best", async () => {
    const filler = (n: number) => Array.from({ length: n }, (_, i) => `<h2>Notizia ${i}</h2><p>${"Comunicato stampa del Ministero sulle attività istituzionali della settimana. ".repeat(6)}</p>`).join("");
    const html = `<html><head><title>Servizi del Ministero</title></head><body>${filler(10)}<h2>Carta d'identità elettronica: costo</h2>
      <p>Il costo della carta d'identità elettronica è di euro 16,79 più i diritti comunali.</p>${filler(10)}</body></html>`;
    const long = "https://www.interno.gov.it/servizi";
    const found = await officialPassages([{ url: long, title: "Servizi" }], "costo carta d'identità elettronica", { domains, signal, read: fakeReader({ [long]: page(long, html) }).read });
    expect(found.length).toBeGreaterThan(0);
    expect(found.length).toBeLessThanOrEqual(3);
    expect(found[0]!.content).toContain("16,79");
  });

  it("leaves out a page that ends off the websites, cannot be read or fits nothing", async () => {
    const moved = "https://www.interno.gov.it/moved";
    const broken = "https://www.interno.gov.it/broken";
    const missing = "https://www.interno.gov.it/missing";
    const skipped: string[] = [];
    const { read } = fakeReader({
      [moved]: page("https://evil.example/landing", CIE_PAGE),
      [broken]: new Error("timeout"),
      [missing]: page(missing, CIE_PAGE, 404),
    });
    const found = await officialPassages(
      [{ url: moved, title: "a" }, { url: broken, title: "b" }, { url: missing, title: "c" }],
      "costo carta identità",
      { domains, signal, read, onSkip: (u) => skipped.push(u) },
    );
    expect(found).toEqual([]);
    expect(skipped.sort()).toEqual([broken, missing, moved].sort());
    const other = "https://www.interno.gov.it/other";
    const none = await officialPassages([{ url: other, title: "x" }], "passaporto smarrito denuncia", {
      domains, signal, read: fakeReader({ [other]: page(other, "<html><body><p>Notizie del giorno.</p></body></html>") }).read,
    });
    expect(none).toEqual([]);
  });

  it("finds the answer in another language or other words with an embedding model", async () => {
    const en = "https://www.interno.gov.it/en/cie";
    const html = `<html><head><title>Release and renew</title></head><body><h2>Who can apply</h2><p>All Italian citizens can apply at any moment.</p>
      <h2>Fees</h2><p>A fee of € 16.79 plus the fixed and secretarial fees must be paid to the municipality.</p></body></html>`;
    const { read } = fakeReader({ [en]: page(en, html) });
    const query = "costo carta d'identità elettronica";
    // By words alone nothing fits: nothing is given.
    expect(await officialPassages([{ url: en, title: "CIE" }], query, { domains, signal, read })).toEqual([]);
    // An embedding model that sees "fee" as close to "costo".
    const model = { id: "e", model: "e", embed: async (texts: string[]) => texts.map((t) => (/costo|fee/i.test(t) ? [1, 0] : [0, 1])) };
    const found = await officialPassages([{ url: en, title: "CIE" }], query, { domains, signal, read, meaning: embeddingScorer(model)! });
    expect(found[0]!.content).toContain("16.79");
    // A model that fails: words alone, as before.
    const broken = { id: "b", model: "b", embed: async () => Promise.reject(new Error("down")) };
    expect(await officialPassages([{ url: en, title: "CIE" }], query, { domains, signal, read, meaning: embeddingScorer(broken)! })).toEqual([]);
    expect(embeddingScorer(null)).toBeUndefined();
  });

  it("reads at most three pages and gives at most 8 passages and 9,000 characters", async () => {
    const section = (i: number) => `<h2>Carta d'identità ${i}</h2><p>${`Costo e validità della carta d'identità elettronica, sezione ${i}. `.repeat(20)}</p>`;
    const html = `<html><head><title>CIE</title></head><body>${Array.from({ length: 12 }, (_, i) => section(i)).join("")}</body></html>`;
    const urls = Array.from({ length: 6 }, (_, i) => `https://www.interno.gov.it/p${i}`);
    const { read, asked } = fakeReader(Object.fromEntries(urls.map((u) => [u, page(u, html)])));
    const found = await officialPassages(urls.map((url) => ({ url, title: "CIE" })), "carta d'identità elettronica costo validità", { domains, signal, read });
    expect(asked).toHaveLength(3);
    expect(found.length).toBeLessThanOrEqual(8);
    expect(found.reduce((n, f) => n + f.content.length, 0)).toBeLessThanOrEqual(9000);
    for (const u of urls.slice(0, 3)) expect(found.filter((f) => f.url === u).length).toBeLessThanOrEqual(3);
  });

  describe("a list whose lead-in the cut left in the passage before", () => {
    const url = "https://www.interno.gov.it/contributo-famiglie";
    const leadIn = "Per chi lavora all'estero, la domanda deve essere:";
    const filler = (n: number) => Array.from({ length: n }, (_, i) => `<h2>Notizia ${i}</h2><p>${"Comunicato stampa del Ministero sulle attività istituzionali della settimana. ".repeat(6)}</p>`).join("");
    // Invented text with the shape of a national benefit page: a long paragraph, then a lead-in and its list, then
    // a second lead-in («…comunque:») and its list, all in one section; the page is long, so passages are chosen.
    const html = `<html><head><title>Contributo per le famiglie</title></head><body>${filler(8)}<h2>Domanda</h2>
      <p>${"La domanda del contributo per le famiglie si presenta online con la propria identità digitale e vale per ogni figlio a carico. ".repeat(8)}</p>
      <p>${leadIn}</p>
      <ul><li>presentata per ogni periodo di lavoro svolto in Italia;</li><li>rinnovata ogni anno a partire dal 1° aprile.</li></ul>
      <p>${"Per chi risiede in Italia il contributo continua d'ufficio, senza una nuova domanda, e la domanda resta valida negli anni successivi. ".repeat(7)}</p>
      <p>Le famiglie devono comunque:</p>
      <ul><li>comunicare la nascita di un altro figlio;</li><li>rinnovare l'attestazione del reddito ogni anno.</li></ul>${filler(8)}</body></html>`;
    const query = "rinnovo della domanda del contributo per le famiglie";

    it("is cut as the test needs: each lead-in ends a passage and its list starts the next (same section)", async () => {
      const doc = await extractDocument(Buffer.from(html), { contentType: "text/html", name: "/contributo-famiglie", baseUrl: url, signal });
      expect(doc.text.length).toBeGreaterThan(OFFICIAL_LIMITS.wholePage);
      const chunks = chunkText(doc.text, doc.title ?? "");
      for (const line of [leadIn, "Le famiglie devono comunque:"]) {
        const at = chunks.findIndex((c) => c.content.trimEnd().endsWith(line));
        expect(at).toBeGreaterThanOrEqual(0);
        expect(chunks[at + 1]!.content).toMatch(/^- /);
        expect(chunks[at + 1]!.heading).toBe(chunks[at]!.heading);
      }
    });

    it("carries the lead-in to the top of the passage that starts with its list, within the passage's length", async () => {
      const found = await officialPassages([{ url, title: "Contributo" }], query, { domains, signal, read: fakeReader({ [url]: page(url, html) }).read });
      const renew = found.find((f) => f.content.includes("rinnovata ogni anno"));
      expect(renew?.content.startsWith(`${leadIn}\n- presentata`)).toBe(true);
      const later = found.find((f) => f.content.includes("comunicare la nascita"));
      expect(later?.content.startsWith("Le famiglie devono comunque:\n- comunicare")).toBe(true);
      for (const f of found) expect(f.content.length).toBeLessThanOrEqual(OFFICIAL_LIMITS.passageChars + 1);
    });

    it("carries one short line only when a list follows a «…:» line of the same section", () => {
      const list = { heading: "Domanda", content: "- presentata per ogni periodo;\n- rinnovata ogni anno." };
      expect(leadInOf({ heading: "Domanda", content: `Testo.\n\n${leadIn}` }, list)).toBe(leadIn);
      expect(leadInOf({ heading: "Domanda", content: "Testo.\n\n1. Primo:" }, { heading: "Domanda", content: "1) uno\n2) due" })).toBe("1. Primo:");
      // A list without a lead-in.
      expect(leadInOf({ heading: "Domanda", content: "La domanda si presenta online." }, list)).toBeNull();
      // A «Nota:» line followed by a paragraph, not a list.
      expect(leadInOf({ heading: "Domanda", content: "Testo.\n\nNota:" }, { heading: "Domanda", content: "La domanda resta valida." })).toBeNull();
      // The line before a new section (another heading): what follows is not its list.
      expect(leadInOf({ heading: "Requisiti", content: `Testo.\n\n${leadIn}` }, list)).toBeNull();
      // A line too long to be a lead-in; the first passage of a page has nothing before it.
      expect(leadInOf({ heading: "Domanda", content: `${"parola ".repeat(40)}:` }, list)).toBeNull();
      expect(leadInOf(undefined, list)).toBeNull();
    });

    it("never takes a lead-in from another page, and leaves a list without one as it is", async () => {
      const first = "https://www.interno.gov.it/a";
      const second = "https://www.interno.gov.it/b";
      const { read } = fakeReader({
        [first]: page(first, `<html><head><title>A</title></head><body><h2>Domanda</h2><p>Il contributo per le famiglie: ${leadIn}</p></body></html>`),
        [second]: page(second, `<html><head><title>B</title></head><body><h2>Domanda</h2><ul><li>rinnovo del contributo per le famiglie ogni anno;</li><li>domanda online.</li></ul></body></html>`),
      });
      const found = await officialPassages([{ url: first, title: "A" }, { url: second, title: "B" }], query, { domains, signal, read });
      const b = found.find((f) => f.url === second);
      expect(b?.content).toMatch(/^- rinnovo del contributo/);
      expect(b?.content).not.toContain(leadIn);
    });

    /** The passages chunkText cuts from a page, as officialPassages reads it. */
    const chunksOf = async (html: string) => {
      const doc = await extractDocument(Buffer.from(html), { contentType: "text/html", name: "/p", baseUrl: url, signal });
      return { text: doc.text, chunks: chunkText(doc.text, doc.title ?? "") };
    };
    const neutral = (n: number) => "Il testo generale descrive le modalità previste dall'ente per tutte le persone interessate. ".repeat(n);

    it("keeps a list at its limit whole: the lead-in adds to the passage's length, it takes nothing from the list", async () => {
      const lead = "Chi lavora fuori dal paese deve allegare:";
      const items = Array.from({ length: 35 }, (_, i) => `<li>voce ${String(i + 1).padStart(2, "0")} documento di prova allegato, copia</li>`).join("");
      const html = `<html><head><title>Documenti</title></head><body>${filler(8)}<h2>Modalità</h2><p>${neutral(10)}</p><p>${lead}</p><ul>${items}</ul>${filler(8)}</body></html>`;
      const { chunks } = await chunksOf(html);
      const list = chunks.find((c) => c.content.startsWith("- voce 01"))!;
      expect(list.content.length).toBeGreaterThan(OFFICIAL_LIMITS.passageChars - lead.length);
      expect(list.content.length).toBeLessThanOrEqual(OFFICIAL_LIMITS.passageChars);
      const found = await officialPassages([{ url, title: "Documenti" }], "voce documento di prova allegato", { domains, signal, read: fakeReader({ [url]: page(url, html) }).read });
      const p = found.find((f) => f.content.includes("voce 01"))!;
      expect(p.content).toBe(`${lead}\n${list.content}`);
      expect(p.content.endsWith("- voce 35 documento di prova allegato, copia")).toBe(true);
    });

    it("cuts a passage with a lead-in from its end, never the lead-in", () => {
      const long = `- ${"parola ".repeat(400)}`;
      const out = withLeadIn(leadIn, long);
      expect(out.startsWith(`${leadIn}\n- parola`)).toBe(true);
      expect(out.endsWith("…")).toBe(true);
      expect(out.length).toBeLessThanOrEqual(OFFICIAL_LIMITS.passageChars + leadIn.length + 2);
      expect(withLeadIn(null, long).length).toBeLessThanOrEqual(OFFICIAL_LIMITS.passageChars + 1);
      // A passage of exactly the passage's length is given whole, with its lead-in or without.
      const exact = `- voce${" parola".repeat(300)}`.slice(0, OFFICIAL_LIMITS.passageChars);
      expect(exact.endsWith(" ")).toBe(false);
      expect(withLeadIn(leadIn, exact)).toBe(`${leadIn}\n${exact}`);
      expect(withLeadIn(null, exact)).toBe(exact);
      expect(withLeadIn(leadIn, `${exact}x`).endsWith("…")).toBe(true);
    });

    it("counts the lead-ins in the total of all passages", async () => {
      // Three long pages, each with six lists of about 1,450 characters after a lead-in of about 190: five passages
      // with their lead-ins fit in the total, six lists would fit without them.
      const lead = (k: number) => `Per le persone che lavorano o hanno lavorato all'estero nel caso numero ${k}, con un contratto a tempo determinato o indeterminato, la domanda del contributo deve essere:`;
      const items = (k: number) => {
        const out: string[] = [];
        while (out.join("\n- ").length < 1420) out.push(`rinnovo del contributo per il caso ${k} voce ${out.length} presentato dal portale`);
        return out.map((t) => `<li>${t}</li>`).join("");
      };
      const body = (p: number) => Array.from({ length: 6 }, (_, k) => `<h2>Caso ${p}-${k}</h2><p>${neutral(11)}</p><p>${lead(k)}</p><ul>${items(k)}</ul>`).join("");
      const urls = [0, 1, 2].map((p) => `https://www.interno.gov.it/casi-${p}`);
      const pages = Object.fromEntries(urls.map((u, p) => [u, page(u, `<html><head><title>Casi ${p}</title></head><body>${body(p)}</body></html>`)]));
      const found = await officialPassages(urls.map((u) => ({ url: u, title: "Casi" })), "rinnovo del contributo presentato dal portale", { domains, signal, read: fakeReader(pages).read });
      const carried = found.filter((f) => f.content.startsWith("Per le persone"));
      expect(carried.length).toBeGreaterThanOrEqual(4);
      const withoutLeadIns = found.reduce((n, f) => n + f.content.replace(/^Per le persone[^\n]*\n/, "").length, 0);
      const total = found.reduce((n, f) => n + f.content.length, 0);
      expect(total).toBeLessThanOrEqual(OFFICIAL_LIMITS.chars);
      // The next list would have fitted by its own length: only its lead-in kept it out.
      expect(withoutLeadIns + 1460).toBeLessThanOrEqual(OFFICIAL_LIMITS.chars);
    });

    it("keeps the lead-in in every passage of a list longer than a passage", async () => {
      const items = Array.from({ length: 30 }, (_, i) => `<li>documento numero ${i + 1} da allegare alla domanda di rinnovo annuale.</li>`).join("");
      const html = `<html><head><title>Documenti</title></head><body>${filler(8)}<h2>Domanda</h2><p>${neutral(11)}</p><p>${leadIn}</p><ul>${items}</ul>${filler(8)}</body></html>`;
      const { chunks } = await chunksOf(html);
      const pieces = chunks.filter((c) => c.content.startsWith("- documento numero"));
      expect(pieces.length).toBeGreaterThanOrEqual(2);
      const found = await officialPassages([{ url, title: "Documenti" }], "documento da allegare alla domanda di rinnovo annuale", { domains, signal, read: fakeReader({ [url]: page(url, html) }).read });
      const last = found.find((f) => f.content.includes("documento numero 30 "));
      expect(last?.content.startsWith(`${leadIn}\n- documento numero`)).toBe(true);
      expect(found.find((f) => f.content.includes("documento numero 1 "))?.content.startsWith(`${leadIn}\n- documento numero 1 `)).toBe(true);
    });

    it("carries the lead-in to a list whose items are paragraphs (<li><p>), each on its item's line", async () => {
      const items = ["presentata per ogni periodo di lavoro svolto in Italia;", "rinnovata ogni anno a partire dal 1° aprile."].map((t) => `<li><p>${t}</p></li>`).join("");
      const html = `<html><head><title>Contributo</title></head><body>${filler(8)}<h2>Domanda</h2><p>${neutral(11)}</p><p>${leadIn}</p><ul>${items}</ul>${filler(8)}</body></html>`;
      const found = await officialPassages([{ url, title: "Contributo" }], "domanda rinnovata ogni anno aprile periodo di lavoro", { domains, signal, read: fakeReader({ [url]: page(url, html) }).read });
      const renew = found.find((f) => f.content.includes("rinnovata ogni anno"))!;
      expect(renew.content).toMatch(/^- rinnovata ogni anno/m);
      expect(renew.content.indexOf(leadIn)).toBeGreaterThanOrEqual(0);
      expect(renew.content.indexOf(leadIn)).toBeLessThan(renew.content.indexOf("rinnovata ogni anno"));
    });

    it("carries a lead-in written over several lines (a PDF's text) with all its lines", async () => {
      const two = "Per le persone che lavorano all'estero con un contratto a tempo\ndeterminato, la domanda deve essere:";
      const notes = (n: number) => Array.from({ length: n }, (_, i) => `## Notizie ${i}\n\n${neutral(9)}`).join("\n\n");
      // The cut falls after the lead-in: the general text and the lead-in fit in one passage, the list does not.
      const text = `# Bando\n\n${notes(4)}\n\n## Domanda\n\n${neutral(10)}\n\n${two}\n\na) presentata per ogni periodo di lavoro;\nb) rinnovata ogni anno dal 1° aprile;\nc) firmata dal richiedente.\n\n${notes(3)}`;
      const doc: FetchedDocument = { url, status: 200, contentType: "text/plain; charset=utf-8", body: text, bytes: Buffer.from(text, "utf8"), headers: {} };
      const found = await officialPassages([{ url, title: "Bando" }], "domanda rinnovata ogni anno aprile periodo di lavoro", { domains, signal, read: fakeReader({ [url]: doc }).read });
      expect(found.find((f) => f.content.includes("rinnovata ogni anno dal"))?.content.startsWith(`${two}\na) presentata`)).toBe(true);
    });

    it("never carries a line across sections, also when two share a heading or the page's title", async () => {
      const items = "<ul><li>inviata dal portale dell'ente con identità digitale;</li><li>ripetuta ogni anno a partire dal 1° febbraio.</li></ul>";
      const query = "richiesta ripetuta ogni anno febbraio portale identità digitale";
      // Two sections with the same heading: the first ends with a lead-in whose list is an image.
      const twice = `<html><head><title>Pagina</title></head><body>${filler(8)}<h2>Domanda</h2><p>${neutral(11)}</p><p>Per chi abita all'estero, la richiesta va:</p><img src="x.png" alt=""><h2>Domanda</h2>${items}${filler(8)}</body></html>`;
      const { chunks } = await chunksOf(twice);
      const at = chunks.findIndex((c) => c.content.startsWith("- inviata"));
      expect(chunks[at - 1]!.content.trimEnd().endsWith("la richiesta va:")).toBe(true);
      expect(chunks[at - 1]!.heading).toBe(chunks[at]!.heading);
      expect(chunks[at - 1]!.section).not.toBe(chunks[at]!.section);
      const a = await officialPassages([{ url, title: "Pagina" }], query, { domains, signal, read: fakeReader({ [url]: page(url, twice) }).read });
      expect(a.find((f) => f.content.includes("- inviata"))?.content).toMatch(/^- inviata/);
      // The text before the h1 is under the page's title, and so is the h1's section when it repeats the title.
      const titled = `<html><head><title>Contributo</title></head><body><p>${neutral(11)}</p><p>Condividi:</p><h1>Contributo</h1>${items}${filler(8)}</body></html>`;
      const b = await officialPassages([{ url, title: "Contributo" }], query, { domains, signal, read: fakeReader({ [url]: page(url, titled) }).read });
      expect(b.find((f) => f.content.includes("- inviata"))?.content).toMatch(/^- inviata/);
    });

    it("finds the lead-in among all the page's passages, not only those compared with the question", async () => {
      // Over 40 passages that fit the question a little; the lead-in's passage fits it not at all, so it is not among
      // the 40 compared, while its list's passage is.
      const many = Array.from({ length: 45 }, (_, i) => `<h2>Avviso ${i}</h2><p>Avviso numero ${i} sul contributo dell'ente, pubblicato nella sezione degli avvisi per la cittadinanza.</p>`).join("");
      const lead = "Per chi lavora fuori dal paese, la richiesta deve essere:";
      const html = `<html><head><title>Avvisi</title></head><body>${many}<h2>Modalità</h2><p>${neutral(11)}</p><p>${lead}</p>
        <ul><li>presentata per ogni periodo di lavoro;</li><li>rinnovata annualmente dal primo aprile per il contributo.</li></ul></body></html>`;
      const { text, chunks } = await chunksOf(html);
      expect(text.length).toBeGreaterThan(OFFICIAL_LIMITS.wholePage);
      expect(chunks.length).toBeGreaterThan(OFFICIAL_LIMITS.compared);
      const at = chunks.findIndex((c) => c.content.trimEnd().endsWith(lead));
      expect(chunks[at + 1]!.content).toMatch(/^- presentata/);
      const found = await officialPassages([{ url, title: "Avvisi" }], "rinnovata annualmente contributo", { domains, signal, read: fakeReader({ [url]: page(url, html) }).read });
      expect(found.find((f) => f.content.includes("rinnovata annualmente"))?.content.startsWith(`${lead}\n- presentata`)).toBe(true);
    });

    it("carries the lead-in on a short page given in several passages too", async () => {
      const lead = "Per chi lavora fuori dal paese, la richiesta deve essere:";
      const items = Array.from({ length: 8 }, (_, i) => `<li>condizione ${i + 1} per la richiesta del contributo, da indicare nel modulo.</li>`).join("");
      const html = `<html><head><title>Contributo</title></head><body><h2>Modalità</h2><p>${neutral(11)}</p><p>${lead}</p><ul>${items}</ul></body></html>`;
      const { text, chunks } = await chunksOf(html);
      expect(text.length).toBeLessThanOrEqual(OFFICIAL_LIMITS.wholePage);
      expect(chunks).toHaveLength(2);
      expect(chunks[0]!.content.length + chunks[1]!.content.length + 2).toBeGreaterThan(OFFICIAL_LIMITS.passageChars);
      const found = await officialPassages([{ url, title: "Contributo" }], "richiesta del contributo", { domains, signal, read: fakeReader({ [url]: page(url, html) }).read });
      expect(found).toHaveLength(2);
      expect(found[1]!.content.startsWith(`${lead}\n- condizione 1`)).toBe(true);
    });

    it("carries only the lead-in's sentence, and only before a list that starts the passage", () => {
      const list = { heading: "Domanda", content: "- presentata per ogni periodo;\n- rinnovata ogni anno." };
      // A paragraph of several sentences: only the last is the lead-in.
      expect(leadInOf({ heading: "Domanda", content: `Testo.\n\nUna riga prima.\n${leadIn}` }, list)).toBe(leadIn);
      // A list further down the passage, after a paragraph, is not introduced by the line before the passage.
      expect(leadInOf({ heading: "Domanda", content: `Testo.\n\n${leadIn}` }, { heading: "Domanda", content: "Un paragrafo.\n\n- voce" })).toBeNull();
      // Every way a list item starts.
      for (const item of ["- voce", "– voce", "* voce", "+ voce", "• voce", "1. voce", "12) voce", "123. voce", "a) voce", "b) voce", "  - voce rientrata"])
        expect(leadInOf({ heading: "Domanda", content: leadIn }, { heading: "Domanda", content: `${item}\naltro` }), item).toBe(leadIn);
      for (const text of ["voce", "A) Voce", "2025 voce", "-voce", "a. voce", "1234. voce", "2026. Anno del bando", "a)voce"])
        expect(leadInOf({ heading: "Domanda", content: leadIn }, { heading: "Domanda", content: text }), text).toBeNull();
      // A line that ends in ":" of up to LEAD_IN_CHARS characters, and of two at least; a colon inside a line is not one.
      const longest = `${"x".repeat(199)}:`;
      expect(leadInOf({ heading: "Domanda", content: `Testo.\n\n${longest}` }, list)).toBe(longest);
      expect(leadInOf({ heading: "Domanda", content: `Testo.\n\nx${longest}` }, list)).toBeNull();
      expect(leadInOf({ heading: "Domanda", content: "Testo.\n\na:" }, list)).toBe("a:");
      expect(leadInOf({ heading: "Domanda", content: "Testo.\n\n:" }, list)).toBeNull();
      expect(leadInOf({ heading: "Domanda", content: "Testo.\n\nOrario: lunedì 9-12" }, list)).toBeNull();
      // Sections are told apart by their place, not only by their heading.
      expect(leadInOf({ heading: "Domanda", content: leadIn, section: 3 }, { ...list, section: 4 })).toBeNull();
      expect(leadInOf({ heading: "Domanda", content: leadIn, section: 4 }, { ...list, section: 4 })).toBe(leadIn);
    });

    it("takes the lines of a sentence broken over several lines, as many as fit", () => {
      const list = { heading: "Domanda", content: "a) presentata per ogni periodo;\nb) rinnovata ogni anno." };
      const two = "Per le persone che lavorano all'estero con un contratto a tempo\ndeterminato, la domanda deve essere:";
      // The sentence starts after the end of the one before, or after a list item.
      expect(leadInOf({ heading: "Domanda", content: `Il contributo spetta ogni anno.\n${two}` }, list)).toBe(two);
      expect(leadInOf({ heading: "Domanda", content: `- voce di un altro elenco\n${two}` }, list)).toBe(two);
      // A paragraph ends it too, whatever its last line.
      expect(leadInOf({ heading: "Domanda", content: `Avvisi del mese\n\n${two}` }, list)).toBe(two);
      // A line that would take it past LEAD_IN_CHARS stays out, with the lines before it.
      const many = `${"parola ".repeat(25).trim()}\n${"altra ".repeat(15).trim()}\n${two}`;
      expect(leadInOf({ heading: "Domanda", content: many }, list)).toBe(`${"altra ".repeat(15).trim()}\n${two}`);
    });

    it("carries the lead-in to a list that began in the passage before", () => {
      const next = { heading: "Domanda", content: "- rinnovata ogni anno dal 1° aprile." };
      expect(leadInOf({ heading: "Domanda", content: `Testo.\n\n${leadIn}\n\n- presentata per ogni periodo;` }, next)).toBe(leadIn);
      expect(leadInOf({ heading: "Domanda", content: `Testo.\n\n${leadIn}\n- uno;\n- due;` }, next)).toBe(leadIn);
      // Text after its items ends that list: the next one is another.
      expect(leadInOf({ heading: "Domanda", content: `${leadIn}\n- uno;\n\nUn paragrafo.\n\n- due;` }, next)).toBeNull();
      // A passage of nothing but list goes on with the lead-in it had; one with other text does not.
      const pieces = [
        { heading: "Domanda", content: `Testo.\n\n${leadIn}`, section: 1 },
        { heading: "Domanda", content: "- uno;\n- due;", section: 1 },
        { heading: "Domanda", content: "- tre;\n\n- quattro;", section: 1 },
        { heading: "Domanda", content: "- cinque;\n\nUn paragrafo che chiude.", section: 1 },
        { heading: "Domanda", content: "- sei.", section: 1 },
        { heading: "Domanda", content: "- sette.", section: 2 },
      ];
      expect(leadIns(pieces)).toEqual([null, leadIn, leadIn, leadIn, null, null]);
      expect(leadIns([pieces[1]!, pieces[2]!])).toEqual([null, null]);
      // Nor into another section, or onto a passage that does not start with an item.
      expect(leadIns([pieces[0]!, pieces[1]!, { ...pieces[2]!, section: 2 }])).toEqual([null, leadIn, null]);
      expect(leadIns([pieces[0]!, pieces[1]!, { heading: "Domanda", content: "Un paragrafo.\n\n- otto.", section: 1 }])).toEqual([null, leadIn, null]);
    });
  });
});

describe("which pages of the results are read first", () => {
  const signal = AbortSignal.timeout(10_000);
  const now = new Date("2026-12-17T12:00:00Z");
  /** A page about the CIE fee, in `lang`, with a modified date when given. */
  const cie = (lang: string, modified?: string, place = "") =>
    `<!doctype html><html lang="${lang}"><head><title>Carta d'identità ${place}</title>${modified ? `<meta property="article:modified_time" content="${modified}">` : ""}</head><body><main><h1>Carta d'identità ${place}</h1><p>Il costo della carta d'identità elettronica è di euro 16,79 ${place}.</p></main></body></html>`;
  const run = (results: WebResult[], pages: Record<string, FetchedDocument>, extra: { language?: string; domains?: string[] } = {}) => {
    const reader = fakeReader(pages);
    const skipped: string[] = [];
    const found = officialPassages(results, "costo carta d'identità elettronica", {
      domains: extra.domains ?? ["interno.gov.it"], signal, now, read: reader.read, language: extra.language ?? "it", onSkip: (u) => skipped.push(u),
    });
    return { found, asked: reader.asked, skipped };
  };

  it("never reads a site's own search results", async () => {
    for (const u of [
      "https://www.normattiva.it/ricerca/avanzata/aggiornamenti",
      "https://www.arera.it/cerca?q=bonus+sociale",
      "https://www.inps.it/it/it/ricerca.html?q=assegno",
      "https://www.interno.gov.it/it/search",
      "https://www.interno.gov.it/notizie?s=carta",
      "https://www.interno.gov.it/elenco?search_api_fulltext=cie&page=2",
    ])
      expect(isSearchPage(new URL(u)), u).toBe(true);
    for (const u of [
      "https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241~art2",
      "https://www.mur.gov.it/it/aree-tematiche/ricerca",
      "https://www.interno.gov.it/it/ricerca-e-sviluppo",
      "https://www.interno.gov.it/notizie?q=",
      "https://www.interno.gov.it/atto?id=5&page=2",
    ])
      expect(isSearchPage(new URL(u)), u).toBe(false);
    const search = "https://www.interno.gov.it/it/ricerca?q=carta+identita";
    const target = "https://www.interno.gov.it/it/temi/cie";
    const r = run([{ url: search, title: "Risultati" }, { url: target, title: "CIE" }], { [search]: page(search, cie("it")), [target]: page(target, cie("it")) });
    expect((await r.found).map((f) => f.url)).toEqual([target]);
    expect(r.asked).toEqual([target]);
    expect(r.skipped).toEqual([search]);
    // Nor one a page's address leads to.
    const moved = "https://www.interno.gov.it/it/temi/cie-vecchia";
    const m = run([{ url: moved, title: "CIE" }, { url: target, title: "CIE" }], { [moved]: page(search, cie("it")), [target]: page(target, cie("it")) });
    expect((await m.found).map((f) => f.url)).toEqual([target]);
    expect(m.skipped).toEqual([moved]);
  });

  it("reads copies of one page that differ only by a session id once", async () => {
    expect(withoutSession(new URL("https://www.ilportaledellautomobilista.it/doc/modulo.pdf;jsessionid=AB12CD?x=1")).href).toBe("https://www.ilportaledellautomobilista.it/doc/modulo.pdf?x=1");
    expect(withoutSession(new URL("https://www.interno.gov.it/p?a=1&PHPSESSID=zz&b=2")).href).toBe("https://www.interno.gov.it/p?a=1&b=2");
    const urn = "https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241~art2";
    expect(withoutSession(new URL(urn)).href).toBe(urn);
    const base = "https://www.interno.gov.it/cie/costo";
    const results = ["AAA", "BBB", "CCC"].map((id) => ({ url: `${base};jsessionid=${id}`, title: "CIE" }));
    const r = run(results, { [base]: page(base, cie("it")) });
    expect((await r.found).map((f) => f.url)).toEqual([base]);
    expect(r.asked).toEqual([base]);
  });

  it("puts pages in the answer's language first, by their address and by what they declare", async () => {
    expect(pathLanguage(new URL("https://www.cartaidentita.interno.gov.it/en/home"))).toBe("en");
    expect(pathLanguage(new URL("https://www.interno.gov.it/pa/temi"))).toBeNull();
    const en = "https://www.cartaidentita.interno.gov.it/en/cost";
    const it_ = "https://www.cartaidentita.interno.gov.it/costo";
    const declared = "https://www.cartaidentita.interno.gov.it/fees";
    const pages = { [en]: page(en, cie("en")), [it_]: page(it_, cie("it")), [declared]: page(declared, cie("en-GB")) };
    const results = [{ url: en, title: "Cost" }, { url: declared, title: "Fees" }, { url: it_, title: "Costo" }];
    // In Italian: the Italian page first; then the page that says it is English; the /en/ page last.
    expect((await run(results, pages).found).map((f) => f.url)).toEqual([it_, declared, en]);
    // In English: as the search ranked them.
    expect((await run(results, pages, { language: "en" }).found).map((f) => f.url)).toEqual([en, declared, it_]);
    // An answer in an unknown language changes nothing.
    expect((await run(results, pages, { language: "" }).found).map((f) => f.url)).toEqual([en, declared, it_]);
  });

  describe("a site in several languages (the identity card's site, as it answered an Italian question in English)", () => {
    // The real site's shape: Italian pages at the root, English ones under /en/ with other names, each page listing its
    // versions in its head (hreflang), `lang` with a region.
    const HOST = "https://www.cartaidentita.interno.gov.it";
    const versions = (it: string, en: string) =>
      `<link rel="alternate" href="${HOST}${it}" hreflang="it" />\n<link rel="alternate" href="${HOST}${en}" hreflang="en" />`;
    const sitePage = (lang: string, title: string, heads: string, sections: [string, string][], modified = "2026-05-04T09:00:00+00:00") =>
      `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${title} - CIE</title>\n${heads}\n<meta property="article:modified_time" content="${modified}" /></head>` +
      `<body><main><h1>${title}</h1>${sections.map(([h, p]) => `<h2>${h}</h2><p>${p}</p>`).join("")}</main></body></html>`;
    const IT_RELEASE = `${HOST}/richiedi/rilascio-e-rinnovo-in-italia/`;
    const EN_RELEASE = `${HOST}/en/request-cie/release-and-renew-in-italy/`;
    const IT_CARD = `${HOST}/la-carta/`;
    const EN_CARD = `${HOST}/en/about-cie/`;
    const IT_REQUEST = `${HOST}/richiedi/`;
    const EN_TIMES = `${HOST}/en/request-cie/delivery-times/`;
    const pages: Record<string, FetchedDocument | Error> = {
      [IT_RELEASE]: page(IT_RELEASE, sitePage("it-IT", "Rilascio e rinnovo in Italia", versions("/richiedi/rilascio-e-rinnovo-in-italia/", "/en/request-cie/release-and-renew-in-italy/"), [
        ["Dove si richiede", "La carta d'identità elettronica si richiede al Comune di residenza o di dimora, su appuntamento."],
        ["Cosa portare", "Una fototessera recente, la tessera sanitaria e la carta scaduta o la denuncia di smarrimento."],
      ])),
      [EN_RELEASE]: page(EN_RELEASE, sitePage("en-GB", "Release and renew in Italy", versions("/richiedi/rilascio-e-rinnovo-in-italia/", "/en/request-cie/release-and-renew-in-italy/"), [
        ["Where to apply", "The electronic identity card is issued by the municipality of residence, by appointment."],
        ["What to bring", "A recent photo, the health card and the expired card or the loss report."],
      ], "2023-01-23T09:52:43+00:00")),
      [IT_CARD]: page(IT_CARD, sitePage("it-IT", "Cos’è la carta", versions("/la-carta/", "/en/about-cie/"), [
        ["Validità e costo", "La carta costa 16,79 euro più i diritti fissi stabiliti dal Comune; vale dieci anni per i maggiorenni."],
      ])),
      [EN_CARD]: page(EN_CARD, sitePage("en-GB", "About CIE", versions("/la-carta/", "/en/about-cie/"), [
        ["Validity and costs", "The card costs 16.79 euros plus the fixed fees set by the municipality; it is valid ten years for adults."],
      ])),
      [IT_REQUEST]: page(IT_REQUEST, sitePage("it-IT", "Richiedi", versions("/richiedi/", "/en/request-cie/"), [
        ["Come si fa", "Per richiedere la carta d'identità elettronica si prenota un appuntamento presso il proprio Comune."],
      ])),
      // A page with no Italian version.
      [EN_TIMES]: page(EN_TIMES, sitePage("en-GB", "Delivery times", `<link rel="alternate" href="${EN_TIMES}" hreflang="en-GB" />`, [
        ["Delivery", "The card is delivered by post within six working days of the application."],
      ])),
    };
    /** Embeddings see the same meaning in both languages: every passage alike, as for a translation. */
    const sameMeaning = async (_q: string, texts: string[]) => texts.map(() => 0.8);
    const ask = (results: WebResult[], language: string, served = pages) => {
      const reader = fakeReader(served);
      const found = officialPassages(results, "carta d'identità elettronica come si fa", {
        domains: ["interno.gov.it"], signal, now, read: reader.read, language, meaning: sameMeaning,
      });
      return { found, asked: reader.asked };
    };
    const urls = (found: SourcePassage[]) => [...new Set(found.map((f) => f.url))];

    it("reads the lists of versions in a page's head", () => {
      const head = (links: string) => ({ bytes: Buffer.from(`<html lang="en-GB"><head>${links}</head><body><link rel="alternate" hreflang="fr" href="/fr/"></body></html>`), contentType: "text/html" });
      const base = new URL(EN_RELEASE);
      const got = pageAlternates(head(versions("/richiedi/rilascio-e-rinnovo-in-italia/", "/en/x/")), base);
      expect(got.get("it")?.href).toBe(IT_RELEASE);
      expect(got.get("en")?.href).toBe(`${HOST}/en/x/`);
      // Any order of attributes, single quotes, a region, a relative address, an escaped «&»; x-default and other links are no language.
      const other = pageAlternates(head(`<link hreflang='it-IT' rel='alternate' href='/p?a=1&amp;b=2'><link rel="alternate" hreflang="x-default" href="/"><link rel="stylesheet" hreflang="de" href="/de.css"><link rel="alternate" hreflang="sl" href="/slv/">`), base);
      expect(other.get("it")?.href).toBe(`${HOST}/p?a=1&b=2`);
      expect(other.get("sl")?.href).toBe(`${HOST}/slv/`);
      expect([...other.keys()].sort()).toEqual(["it", "sl"]);
      // Only the head: a link in the body is not the page's.
      expect(other.has("fr")).toBe(false);
      expect(pageAlternates({ bytes: Buffer.from(versions("/a/", "/b/")), contentType: "application/pdf" }, base).size).toBe(0);
    });

    it("answers an Italian question from the Italian pages, also when the search found the English ones", async () => {
      // As the search ranked them for the question that was answered with two English sources of three.
      const r = ask([{ url: EN_RELEASE, title: "Release and renew in Italy" }, { url: EN_CARD, title: "About CIE" }, { url: IT_REQUEST, title: "Richiedi" }], "it");
      const found = await r.found;
      expect(new Set(urls(found))).toEqual(new Set([IT_REQUEST, IT_RELEASE, IT_CARD]));
      expect(found.some((f) => f.content.includes("16,79 euro"))).toBe(true);
      // Titles are the Italian pages' own, never the search's English ones.
      expect(found.find((f) => f.url === IT_CARD)?.title).toContain("Cos’è la carta");
      // The Italian page the search found is read first; each English page leads to its Italian version.
      expect(r.asked[0]).toBe(IT_REQUEST);
      expect(r.asked).toEqual(expect.arrayContaining([EN_RELEASE, IT_RELEASE, EN_CARD, IT_CARD]));
    });

    it("gives an Italian page found twice (itself and through its English version) once", async () => {
      const found = await ask([{ url: EN_RELEASE, title: "Release and renew in Italy" }, { url: IT_RELEASE, title: "Rilascio e rinnovo" }], "it").found;
      expect(urls(found)).toEqual([IT_RELEASE]);
      expect(new Set(found.map((f) => f.content)).size).toBe(found.length);
    });

    it("uses an English page only for what no Italian page has, after the Italian ones", async () => {
      const found = await ask([{ url: EN_TIMES, title: "Delivery times" }, { url: EN_CARD, title: "About CIE" }], "it").found;
      expect(urls(found)).toEqual([IT_CARD, EN_TIMES]);
    });

    it("keeps the English pages for an English answer, and the page as found when its version cannot be read", async () => {
      const en = await ask([{ url: EN_RELEASE, title: "Release and renew in Italy" }, { url: IT_CARD, title: "Cos'è la carta" }], "en").found;
      expect(new Set(urls(en))).toEqual(new Set([EN_RELEASE, EN_CARD]));
      // A version outside the listed websites, or one that cannot be read, leaves the page as found.
      const served = {
        ...pages,
        [EN_CARD]: page(EN_CARD, sitePage("en-GB", "About CIE", `<link rel="alternate" href="https://cie.example.org/la-carta/" hreflang="it" />`, [["Validity and costs", "The card costs 16.79 euros."]])),
        [IT_RELEASE]: new Error("timeout"),
      };
      const r = ask([{ url: EN_CARD, title: "About CIE" }, { url: EN_RELEASE, title: "Release" }], "it", served);
      expect(new Set(urls(await r.found))).toEqual(new Set([EN_CARD, EN_RELEASE]));
      expect(r.asked).not.toContain("https://cie.example.org/la-carta/");
      expect(r.asked).toContain(IT_RELEASE);
    });
  });

  it("puts a national body's local offices after its national pages", async () => {
    expect(isLocalOffice(new URL("https://ambatene.esteri.it/it/servizi-consolari"))).toBe(true);
    expect(isLocalOffice(new URL("https://consmonaco.esteri.it/visti"))).toBe(true);
    expect(isLocalOffice(new URL("https://questure.poliziadistato.it/it/Venezia/articolo/123"))).toBe(true);
    for (const u of ["https://www.esteri.it/it/servizi-consolari", "https://esteri.it/x", "https://www.poliziadistato.it/articolo/passaporto", "https://www.cartaidentita.interno.gov.it/costo", "https://www.ambiente.gov.it/x"])
      expect(isLocalOffice(new URL(u)), u).toBe(false);
    const embassy = "https://ambatene.esteri.it/it/carta-identita";
    const national = "https://www.esteri.it/it/carta-identita";
    const pages = { [embassy]: page(embassy, cie("it", undefined, "ad Atene")), [national]: page(national, cie("it")) };
    expect((await run([{ url: embassy, title: "Atene" }, { url: national, title: "Esteri" }], pages, { domains: ["esteri.it"] }).found).map((f) => f.url)).toEqual([national, embassy]);
  });

  it("puts pages older than two years after newer ones, and dates a page by the search when it says nothing", async () => {
    expect(ageDay("April 30, 2025", now)).toBe("2025-04-30");
    expect(ageDay("2013-03-12", now)).toBe("2013-03-12");
    expect(ageDay("3 months ago", now)).toBe("2026-09-17");
    expect(ageDay("2 weeks ago", now)).toBe("2026-12-03");
    // SearXNG's dates carry no zone: read as UTC.
    expect(ageDay("2026-03-02T00:00:00", now)).toBe("2026-03-02");
    expect(ageDay("2026-03-02T23:30:00+02:00", now)).toBe("2026-03-02");
    for (const a of ["yesterday", "", null, "recently", "12/03", "2027-06-01"]) expect(ageDay(a, now), String(a)).toBeNull();
    const old = "https://www.interno.gov.it/vecchio";
    const fresh = "https://www.interno.gov.it/nuovo";
    const undated = "https://www.interno.gov.it/senza-data";
    const pages = { [old]: page(old, cie("it", "2013-03-12T10:00:00+01:00")), [fresh]: page(fresh, cie("it", "2026-01-10T10:00:00+01:00")), [undated]: page(undated, cie("it")) };
    const found = await run([{ url: old, title: "2013" }, { url: undated, title: "?", age: "May 2, 2014" }, { url: fresh, title: "2026" }], pages).found;
    expect(found.map((f) => f.url)).toEqual([fresh, old, undated]);
    expect(found.find((f) => f.url === undated)).toMatchObject({ published: "2014-05-02", modified: null });
    expect(found.find((f) => f.url === fresh)?.published).toBeNull();
    // Its own date counts over the search's.
    const own = await run([{ url: fresh, title: "2026", age: "2001-01-01" }], pages).found;
    expect(own[0]).toMatchObject({ modified: expect.stringMatching(/^2026-01-10/), published: null });
    // Of more results than are read, one the search dates as old is read after the others.
    const more = ["a", "b", "c"].map((x) => `https://www.interno.gov.it/cie-${x}`);
    const r = run([{ url: undated, title: "?", age: "3 years ago" }, ...more.map((url) => ({ url, title: "CIE" }))], Object.fromEntries(more.map((u) => [u, page(u, cie("it"))])));
    await r.found;
    expect(r.asked).toEqual(more);
  });
});

describe("which models search", () => {
  /** A model with a web search, trusted with private data when `trusted`. */
  const searcher = (id: string, trusted: boolean): ChatModel =>
    Object.assign(
      {
        id, provider: "anthropic", model: id, available: () => true,
        async *stream(): AsyncIterable<ChatChunk> {
          yield { type: "text", text: "ok" };
        },
        webSearch: async () => [] as WebResult[],
      },
      trusted ? { privateOverride: true } : {},
    );

  it("never searches for an assistant whose data is kept private, even with a trusted model", () => {
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [], private: [], fast: [] } });
    models.register(searcher("dpa", true), ["private"]);
    models.register(searcher("cloud", false), ["standard", "fast"]);
    expect(models.canWebSearch("private")).toBe(false);
    expect(officialSearchAlias(models, "private", "private")).toBeNull();
    // Its helper alias would search: the assistant's own alias decides.
    expect(officialSearchAlias(models, "private", "fast")).toBeNull();
    expect(officialSearchAlias(models, "standard", "fast")).toBe("fast");
    expect(officialSearchAlias(models, "standard", "standard")).toBe("standard");
  });

  it("offers nothing without a model that searches", () => {
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register({ id: "plain", provider: "test", model: "plain", available: () => true, async *stream() {} } as ChatModel, ["standard"]);
    expect(officialSearchAlias(models, "standard", "standard")).toBeNull();
  });

  it("offers the search with a search engine set, whatever the models can, never for private data", () => {
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [], private: [] } });
    models.register({ id: "plain", provider: "test", model: "plain", available: () => true, async *stream() {} } as ChatModel, ["standard"]);
    models.register(searcher("dpa", true), ["private"]);
    try {
      useSearchEngines([{ id: "searxng", search: async () => [] }, "model"]);
      expect(officialSearchAlias(models, "standard", "standard")).toBe("standard");
      expect(officialSearchAlias(models, "private", "private")).toBeNull();
      useSearchEngines(["model"]);
      expect(officialSearchAlias(models, "standard", "standard")).toBeNull();
    } finally {
      useSearchEngines(null);
    }
  });
});

describe("the search words that leave the server", () => {
  it("never carry an e-mail address, a phone number or a tax code, whatever the assistant masks", () => {
    expect(searchWords("rinnovo CIE mario.rossi@example.it RSSMRA80A01H501U tel. 333 123 4567  costo")).toBe("rinnovo CIE tel. costo");
    expect(searchWords("  costo   carta d'identità elettronica ")).toBe("costo carta d'identità elettronica");
    expect(searchWords("mario.rossi@example.it")).toBe("");
  });

  it("never carry the signed-in visitor's own e-mail address or full name, in either order, case or accents", () => {
    const visitor = { name: "Nicolò De Rossi", email: "N.DeRossi@example.it" };
    expect(searchWords("certificato di residenza Nicolò De Rossi via Roma", visitor)).toBe("certificato di residenza via Roma");
    expect(searchWords("residenza DE ROSSI NICOLO", visitor)).toBe("residenza");
    expect(searchWords("residenza de rossi  -  nicolò", visitor)).toBe("residenza");
    expect(searchWords("residenza Nicolo De-Rossi", visitor)).toBe("residenza");
    expect(searchWords("residenza Rossi Nicolò De", visitor)).toBe("residenza");
    expect(searchWords("scrivere a n.derossi@example.it", visitor)).toBe("scrivere a");
    expect(searchWords("Li Wei carta d'identità", { name: "Li Wei" })).toBe("carta d'identità");
    // A word that only contains the name stays, and so does a name with special characters.
    expect(searchWords("Nicolò Rossini", visitor)).toBe("Nicolò Rossini");
    // A first name with a particle is one part besides the particle: it stays.
    expect(searchWords("Nicolò De Rossini", visitor)).toBe("Nicolò De Rossini");
    expect(searchWords("costo (CIE)", { name: "A.B. (C+D) [x]", email: null })).toBe("costo (CIE)");
  });

  it("keep a single part of the visitor's name: alone it says little, and it is often a word of the question", () => {
    expect(searchWords("costo carta d'identità elettronica", { name: "Maria Carta" })).toBe("costo carta d'identità elettronica");
    expect(searchWords("apertura conti correnti", { name: "Paolo Conti" })).toBe("apertura conti correnti");
    expect(searchWords("bonus casa 2026", { name: "Marco Casa" })).toBe("bonus casa 2026");
    expect(searchWords("TARI Roma", { name: "Rosa Roma" })).toBe("TARI Roma");
    expect(searchWords("rinnovo del passaporto", { name: "Luca Del Monte" })).toBe("rinnovo del passaporto");
    expect(searchWords("TARI Roma", { name: "Roma" })).toBe("TARI Roma");
    // An initial with a surname is too close to street and building names.
    expect(searchWords("residenza M. Rossi", { name: "Mario Rossi" })).toBe("residenza M. Rossi");
    expect(searchWords("ZTL Via G. Garibaldi", { name: "Giuseppe Garibaldi" })).toBe("ZTL Via G. Garibaldi");
    // A one-character name in a script without spaces stays (王府井 is a street).
    expect(searchWords("王府井 护照", { name: "王" })).toBe("王府井 护照");
  });

  it("take the visitor's name out in the forms people write it", () => {
    // Apart by a comma, surname first.
    expect(searchWords("residenza CARTA, Maria", { name: "Maria Carta" })).toBe("residenza");
    // The first name and the surname without the middle names, in either order, and the whole name.
    const middle = { name: "Mario Giuseppe Rossi" };
    expect(searchWords("residenza Mario Rossi", middle)).toBe("residenza");
    expect(searchWords("Rossi, Mario residenza", middle)).toBe("residenza");
    expect(searchWords("residenza Mario Giuseppe Rossi", middle)).toBe("residenza");
    // Any two parts next to each other: a middle name with the surname too.
    expect(searchWords("residenza Giuseppe Rossi", middle)).toBe("residenza");
    // Records often put the surname first: the name as given is no guide to which part is which.
    const surnameFirst = { name: "ROSSI Mario Giuseppe" };
    expect(searchWords("residenza Mario Rossi", surnameFirst)).toBe("residenza");
    expect(searchWords("Rossi Mario residenza", surnameFirst)).toBe("residenza");
    expect(searchWords("residenza Giuseppe Mario Rossi", surnameFirst)).toBe("residenza");
    // One part alone, or two parts apart, stay.
    expect(searchWords("residenza Rossi via Mario", surnameFirst)).toBe("residenza Rossi via Mario");
    // Each part once: a surname written twice is not the name.
    expect(searchWords("Rossi Rossi residenza", { name: "Mario Rossi" })).toBe("Rossi Rossi residenza");
    // Only spaces, dashes, commas or apostrophes between the parts of a name.
    expect(searchWords("residenza Rossi/Mario", { name: "Mario Rossi" })).toBe("residenza Rossi/Mario");
    expect(searchWords("Rossi; Mario", { name: "Mario Rossi" })).toBe("Rossi; Mario");
    // A particle with one surname word is one surname: never masked alone, as no single part is.
    const corte = { name: "Francesco Della Corte" };
    expect(searchWords("sentenza della Corte costituzionale 2024", corte)).toBe("sentenza della Corte costituzionale 2024");
    expect(searchWords("residenza Francesco Della Corte", corte)).toBe("residenza");
    expect(searchWords("residenza Della Corte Francesco", corte)).toBe("residenza");
    expect(searchWords("residenza Francesco Corte", corte)).toBe("residenza");
    expect(searchWords("Regione autonoma della Valle d'Aosta", { name: "Anna Della Valle" })).toBe("Regione autonoma della Valle d'Aosta");
    expect(searchWords("certificato di Stato civile", { name: "Paolo Di Stato" })).toBe("certificato di Stato civile");
    expect(searchWords("residenza Paolo di Stato", { name: "Paolo Di Stato" })).toBe("residenza");
    // The whole name always counts, also where a surname is spelt like a particle (Li, Le, Do).
    expect(searchWords("residenza Le Van Thanh", { name: "Le Van Thanh" })).toBe("residenza");
    expect(searchWords("residenza Thanh Le", { name: "Le Van Thanh" })).toBe("residenza Thanh Le");
    // A name in a script written without spaces, wherever it is.
    expect(searchWords("王小明的护照 续签", { name: "王小明" })).toBe("的护照 续签");
    expect(searchWords("山田太郎 在留カード", { name: "山田 太郎" })).toBe("在留カード");
    expect(searchWords("김민수 여권", { name: "김민수" })).toBe("여권");
    // A single word that looks like a user name, as a whole word in any case.
    expect(searchWords("residenza MRossi85 Roma", { name: "mrossi85" })).toBe("residenza Roma");
    expect(searchWords("residenza mrossi85x", { name: "mrossi85" })).toBe("residenza mrossi85x");
    expect(searchWords("scrivere a m.rossi oggi", { name: "m.rossi" })).toBe("scrivere a oggi");
    expect(searchWords("utente mario_rossi residenza", { name: "mario_rossi" })).toBe("utente residenza");
    // Past six parts, only the order given.
    const seven = { name: "Ana Maria Luisa Sofia Teresa de Borbon" };
    expect(searchWords("residenza Ana Maria Luisa Sofia Teresa de Borbon", seven)).toBe("residenza");
    expect(searchWords("residenza de Borbon Ana Maria Luisa Sofia Teresa", seven)).toBe("residenza de Borbon Ana Maria Luisa Sofia Teresa");
  });

  it("take a long name out in time proportional to the words: one visitor never stalls the server", () => {
    // The first search with each name, as for a new visitor: nothing built from an earlier name may be reused.
    const time = (name: string, query: string) =>
      Math.min(
        ...[1, 2, 3].map((i) => {
          const t = performance.now();
          searchWords(query, { name: `${name} v${i}` });
          return performance.now() - t;
        }),
      );
    // Display names as long as a signed token allows: 100 one-letter parts in 200 characters, 66 two-letter parts.
    const hundred = Array.from({ length: 100 }, (_, i) => String.fromCharCode(97 + (i % 26))).join(" ");
    const twoLetters = Array.from({ length: 66 }, () => "ab").join(" ");
    const query = `${twoLetters} ${hundred}`.slice(0, 400);
    const short = time("Mario Rossi", query);
    expect(time(hundred, query)).toBeLessThan(Math.max(50, short * 20));
    expect(time(twoLetters, query)).toBeLessThan(Math.max(50, short * 20));
    expect(searchWords(twoLetters, { name: twoLetters })).toBe("");
  });

  it("keep the numbers of laws, articles, years and fees", () => {
    for (const q of ["DPR 445/2000 art. 46 autocertificazione", "legge 7 agosto 1990 n. 241 accesso agli atti", "D.Lgs. 82/2005 art. 64", "costo CIE 16,79 euro 2026", "decreto legislativo 30 marzo 2001, n. 165"])
      expect(searchWords(q)).toBe(q);
  });
});

describe("a search through the registry", () => {
  const request = (): WebSearchRequest => ({ query: "costo carta d'identità elettronica", domains: ["interno.gov.it"], maxResults: 6, signal: new AbortController().signal });
  /** A deployment whose web search runs `search`. */
  const searching = (id: string, search: NonNullable<ChatModel["webSearch"]>): ChatModel => ({
    id, provider: "anthropic", model: id, available: () => true,
    async *stream(): AsyncIterable<ChatChunk> {
      yield { type: "text", text: "ok" };
    },
    webSearch: search,
  });

  it("counts a search's tokens as a helper call's: the usage meter and the run's totals", async () => {
    const helper: unknown[] = [];
    const meter: unknown[] = [];
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } }, { onHelperUsage: (d, i, o) => helper.push([d, i, o]) });
    models.register(searching("s1", async (_req, onUsage) => (onUsage?.({ inputTokens: 1200, outputTokens: 40 }), [{ url: CIE_URL, title: "CIE" }])), ["standard"]);
    models.setUsageListener((u) => meter.push(u));
    expect(await models.webSearch("standard", request())).toEqual([{ url: CIE_URL, title: "CIE" }]);
    expect(helper).toEqual([["s1", 1200, 40]]);
    expect(meter).toMatchObject([{ deployment: "s1", inputTokens: 1200, outputTokens: 40, helper: true }]);
  });

  it("a failed search never pauses the model for answers", async () => {
    let calls = 0;
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } }, { circuit: { failures: 2, cooldownMs: 60_000 } });
    models.register(searching("s1", async () => (calls++, Promise.reject(new WebSearchFailed("anthropic web search: unavailable")))), ["standard"]);
    for (let i = 0; i < 4; i++) await expect(models.webSearch("standard", request())).rejects.toBeInstanceOf(WebSearchFailed);
    expect(calls).toBe(4);
    expect(models.canWebSearch("standard")).toBe(true);
    // Answers still go to it.
    expect(models.answersNow("standard")).toBe(true);
  });
});

describe("Anthropic's web search", () => {
  const request = (country?: string): WebSearchRequest => ({ query: "costo carta d'identità elettronica", domains: ["interno.gov.it", "normattiva.it"], maxResults: 6, signal: new AbortController().signal, ...(country ? { country } : {}) });
  /** An Anthropic deployment whose API answers `status` with `body`; the requests it was sent are kept. */
  const anthropic = (status: number, body: unknown) => {
    const sent: Record<string, unknown>[] = [];
    const chat = new AnthropicChat({
      id: "claude-t", model: "claude-t", apiKey: "sk-test", baseUrl: "http://127.0.0.1:9", serverFallback: false,
      fetch: (async (_url: string, init?: { body?: unknown }) => {
        sent.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "request-id": "req_t" } });
      }) as never,
    } as never);
    return { chat, sent };
  };
  const message = (content: unknown[], stop = "end_turn") => ({
    id: "msg_t", type: "message", role: "assistant", model: "claude-t", content, stop_reason: stop, stop_sequence: null,
    usage: { input_tokens: 900, output_tokens: 30, cache_read_input_tokens: 100 },
  });

  it("searches once, on the listed websites only, from the websites' country, and gives the pages found", async () => {
    const { chat, sent } = anthropic(200, message([
      { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "costo carta d'identità elettronica" } },
      { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [{ type: "web_search_result", url: CIE_URL, title: "CIE", page_age: null, encrypted_content: "x" }] },
      { type: "text", text: "done" },
    ]));
    const usage: unknown[] = [];
    expect(await chat.webSearch(request("IT"), (u) => usage.push(u))).toEqual([{ url: CIE_URL, title: "CIE", age: null }]);
    expect(sent[0]!.tools).toEqual([{ type: "web_search_20250305", name: "web_search", max_uses: 1, allowed_domains: ["interno.gov.it", "normattiva.it"], user_location: { type: "approximate", country: "IT" } }]);
    expect(usage).toEqual([{ inputTokens: 1000, outputTokens: 30 }]);
  });

  it("says the search failed when it stopped before searching, not that nothing was found", async () => {
    const { chat } = anthropic(200, message([{ type: "text", text: "Let me" }], "max_tokens"));
    await expect(chat.webSearch(request())).rejects.toBeInstanceOf(WebSearchFailed);
  });

  it("says the search failed when the search engine reports an error", async () => {
    const { chat } = anthropic(200, message([{ type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: { type: "web_search_tool_result_error", error_code: "unavailable" } }]));
    await expect(chat.webSearch(request())).rejects.toBeInstanceOf(WebSearchFailed);
  });

  it.each([
    [403, "permission_error", "Web search is not enabled for this organization."],
    [400, "invalid_request_error", "web search is disabled for this organization"],
    [429, "rate_limit_error", "Too many requests"],
    [529, "overloaded_error", "Overloaded"],
  ])("takes a refusal of the API (%i) as the search's: answers are never paused for it", async (status, type, text) => {
    const { chat } = anthropic(status, { type: "error", error: { type, message: text } });
    await expect(chat.webSearch(request())).rejects.toBeInstanceOf(WebSearchFailed);
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } }, { circuit: { failures: 1, cooldownMs: 60_000 } });
    models.register(chat, ["standard"]);
    await expect(models.webSearch("standard", request())).rejects.toBeInstanceOf(WebSearchFailed);
    expect(models.canWebSearch("standard")).toBe(true);
  });

  it.each([
    ["no connection", (async () => Promise.reject(new TypeError("fetch failed"))) as never, undefined],
    // The API never answers: the call's own time limit stops it.
    [
      "its time limit",
      ((_url: string, init?: { signal?: AbortSignal }) =>
        new Promise((_ok, fail) => init?.signal?.addEventListener("abort", () => fail(init.signal!.reason ?? new DOMException("aborted", "AbortError"))))) as never,
      40,
    ],
  ])("takes %s as a failed search: answers are never paused for it", async (_what, fetch, timeoutMs) => {
    const chat = new AnthropicChat({ id: "claude-t", model: "claude-t", apiKey: "sk-test", baseUrl: "http://127.0.0.1:9", serverFallback: false, fetch, ...(timeoutMs ? { timeoutMs } : {}) } as never);
    await expect(chat.webSearch(request())).rejects.toBeInstanceOf(WebSearchFailed);
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } }, { circuit: { failures: 1, cooldownMs: 60_000 } });
    models.register(chat, ["standard"]);
    await expect(models.webSearch("standard", request())).rejects.toBeInstanceOf(WebSearchFailed);
    expect(models.canWebSearch("standard")).toBe(true);
    expect(models.answersNow("standard")).toBe(true);
  });
});

describe("a search the API refuses, with other deployments in the alias", () => {
  it("is not tried on the next deployment: the tool says the search failed, never answers as if it had searched", async () => {
    const refused = new AnthropicChat({
      id: "claude-a", model: "claude-a", apiKey: "sk-test", baseUrl: "http://127.0.0.1:9", serverFallback: false,
      fetch: (async () =>
        new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "web_search is not available for this organization" } }), {
          status: 400, headers: { "content-type": "application/json" },
        })) as never,
    } as never);
    let next = 0;
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } }, { circuit: { failures: 1, cooldownMs: 60_000 } });
    // The next deployment searches too, and a plain one cannot: neither may stand in for the refused search.
    models.register({ id: "plain", provider: "test", model: "plain", available: () => true, async *stream() {} } as ChatModel, ["standard"]);
    models.register({ id: "other", provider: "test", model: "other", available: () => true, async *stream() {}, webSearch: async () => (next++, [{ url: CIE_URL, title: "CIE" }]) } as ChatModel, ["standard"]);
    models.register(refused, ["standard"]);
    const req: WebSearchRequest = { query: "costo carta d'identità elettronica", domains: ["interno.gov.it"], maxResults: 6, signal: new AbortController().signal };
    await expect(models.webSearch("standard", req)).rejects.toBeInstanceOf(WebSearchFailed);
    expect(next).toBe(0);
    expect(models.canWebSearch("standard")).toBe(true);
  });
});

describe("the provider's search results", () => {
  it("favours the country most of the websites belong to", () => {
    expect(countryOfDomains(["normattiva.it", "interno.gov.it", "inps.it"])).toBe("IT");
    expect(countryOfDomains(["normattiva.it", "europa.eu", "gov.uk"])).toBeNull();
    expect(countryOfDomains(["example.io", "example.com"])).toBeNull();
    expect(countryOfDomains([])).toBeNull();
  });

  it("keeps each result's address and title", () => {
    expect(
      webResultsOf([
        { type: "web_search_result", url: CIE_URL, title: "CIE", page_age: "2 days", encrypted_content: "x" },
        { type: "web_search_result", url: "", title: "empty" },
        { type: "other" },
      ]),
    ).toEqual([{ url: CIE_URL, title: "CIE", age: "2 days" }]);
  });

  it("says when the search failed", () => {
    expect(webResultsOf({ type: "web_search_tool_result_error", error_code: "max_uses_exceeded" })).toEqual({ error: "max_uses_exceeded" });
  });
});

describe("how the model sees and cites them", () => {
  it("is told the fixed clause in the answer's language, in every language", () => {
    // The website is named by its host as the passage gives it («l'ho presa dal sito interno.gov.it»), never a body's
    // name that would need an article («dall'INPS», «dal Ministero»).
    expect(officialNote("it")).toContain("{source} the official_site of the passage you take it from, exactly as written there (e.g. interno.gov.it, normattiva.it)");
    // Each language names the website right after its word for it, so the host reads well in place of {source}.
    const clauses: Record<string, string> = {
      ar: "هذه المعلومة غير موجودة على الموقع: أخذتها من الموقع {source} ({link}).",
      de: "Diese Information steht nicht auf der Website: Ich habe sie der Website {source} ({link}) entnommen.",
      en: "This information is not on the site: I took it from the website {source} ({link}).",
      es: "Esta información no está en el sitio: la he tomado del sitio {source} ({link}).",
      fr: "Cette information ne figure pas sur le site : je l'ai prise sur le site {source} ({link}).",
      it: "Questa informazione non è presente nel sito: l'ho presa dal sito {source} ({link}).",
      ja: "この情報はサイトに掲載されていません。サイト {source}（{link}）から引用しました。",
      pt: "Esta informação não está no site: eu a peguei no site {source} ({link}).",
      ro: "Această informație nu se află pe site: am preluat-o de pe site-ul {source} ({link}).",
      sl: "Te informacije ni na spletnem mestu: vzeta je s spletnega mesta {source} ({link}).",
      sq: "Ky informacion nuk gjendet në faqe: e kam marrë nga faqja {source} ({link}).",
      uk: "Цієї інформації немає на сайті: її взято з сайту {source} ({link}).",
      zh: "网站上没有这条信息，以下内容来自网站 {source}（{link}）。",
    };
    for (const [l, clause] of Object.entries(clauses)) {
      expect(messages(l).officialNotOnSite, l).toBe(clause);
      expect(officialNote(l)).toContain(`«${clause}»`);
    }
  });

  const passage: SourcePassage = {
    index: 3, documentId: officialDocumentId(CIE_URL), title: "Carta d'identità elettronica", url: CIE_URL, heading: "Quanto costa",
    content: "Il costo è di euro 16,79.", official: "www.interno.gov.it",
  };

  it("names the website of each passage by its host, without www., in its own letters", () => {
    expect(sourcesBlock([passage])).toContain('official_site="interno.gov.it"');
    expect(sourcesBlock([{ ...passage, official: "www.xn--mnchen-3ya.de" }])).toContain('official_site="münchen.de"');
    expect(sourcesBlock([{ ...passage, official: undefined }])).not.toContain("official_site");
  });

  it("shows the website in the citation", () => {
    expect(toCitation(passage)).toMatchObject({ index: 3, url: CIE_URL, title: "Carta d'identità elettronica › Quanto costa · www.interno.gov.it", official: "www.interno.gov.it" });
    expect(toCitation({ ...passage, title: "www.interno.gov.it - CIE", heading: null }).title).toBe("www.interno.gov.it - CIE");
    expect(toCitation({ ...passage, official: undefined })).not.toHaveProperty("official");
    // An internationalised name is shown in its own letters; `official` keeps the host as addresses write it.
    expect(toCitation({ ...passage, official: "www.xn--mnchen-3ya.de" })).toMatchObject({ title: "Carta d'identità elettronica › Quanto costa · www.münchen.de", official: "www.xn--mnchen-3ya.de" });
  });

  it("tells the model when to search them, only when it can", () => {
    const base = { assistantName: "Comune", instructions: "", groundedOnly: true };
    const on = buildSystemPrompt({ ...base, tools: { search: false, handoff: false, actions: false, official: true } });
    expect(on).toContain(OFFICIAL_TOOL);
    expect(buildSystemPrompt({ ...base, tools: { search: false, handoff: false, actions: false } })).not.toContain(OFFICIAL_TOOL);
    const def = officialToolDef(["normattiva.it", "interno.gov.it"]);
    expect(def.name).toBe(OFFICIAL_TOOL);
    expect(def.description).toContain("normattiva.it, interno.gov.it");
    // The search words reach a search engine: no personal data in them.
    expect(def.description).toMatch(/keep personal data out of them \(no names, tax codes, addresses, case or file numbers\)/);
    expect(officialToolDef(Array.from({ length: 15 }, (_, i) => `s${i}.gov.it`)).description).toContain("and 3 more");
  });

  it("searches for the national part the organization's sources leave out, never for its own facts", () => {
    // A page that only touches the subject (the identity card's booking, «ask the registry office») is a partial
    // answer: the documents, the cost and the time come from an official website. A full answer opens no search.
    const def = officialToolDef(["interno.gov.it"]).description;
    expect(def).toContain("when the sources (and search_knowledge, when you have it) answer it only in part or not at all");
    expect(def).toMatch(/typically the documents needed, the cost, the time it takes, the steps or who issues it\. Search for the missing part\./);
    expect(def).toContain("Do not use it when the sources already answer everything the question asks.");
    expect(def).toContain("Never use it for this organization's own facts (its offices, opening hours, local services, events, people, local fees), nor when");
    expect(def).not.toMatch(/only when the sources .*do not answer/);
    const base = { assistantName: "Comune", instructions: "", groundedOnly: true };
    for (const search of [false, true]) {
      const rule = buildSystemPrompt({ ...base, tools: { search, handoff: false, actions: false, official: true } });
      expect(rule).toMatch(/set by a national or regional body and the sources answer it only in part or not at all /);
      expect(rule).toContain("call search_official_sources for the missing part before answering or saying you don't know");
      expect(rule).toContain("Keep this organization's own part (booking, offices, local fees and local steps) from its sources.");
      expect(rule).toContain("Do not call it when the sources already answer everything the question asks");
      expect(rule).toContain("never for this organization's own facts (its offices, opening hours, local services, local fees, events, people), nor when");
      // «Not on this site» is said of the official part only, and the two fees are never one sum.
      expect(rule).toContain("for what you take from them, say that it is not on this organization's site");
      expect(rule).toContain("that sentence is not about what comes from this organization's own sources");
      expect(rule).toContain("Never add a national fee and a local one into one sum");
      expect(rule).not.toMatch(/When the sources do not answer a question about a rule/);
      expect(rule.includes("search_knowledge does not find the rest either")).toBe(search);
    }
    expect(officialNote("it")).toContain("That sentence is about what you take from these passages only");
    expect(officialNote("it")).toContain("put the sentence before the part taken from these passages, not before the whole answer");
  });

  it("leaves to the organization's sources a question about only its own part of a national procedure", () => {
    // «How much are the municipality's secretarial fees for the identity card?» asks for a local fee: no official
    // website states it, though the card is national. Searched before: the rule's list of the organization's own facts
    // had no local fees, and nothing said that a question about only its part of a national procedure is about them.
    // The card's cost, documents, time and booking (asked whole) still open a search.
    expect(OWN_PART_ONLY).toMatch(/^nor when the question asks only for a fee or charge this organization sets in a national procedure \(such as its secretarial fees for a document\): /);
    // Only fees and charges: the identity card is booked on the Ministry's platform, which an official website states.
    expect(OWN_PART_ONLY).not.toMatch(/booking|appointment|its office/);
    expect(OWN_PART_ONLY).toContain("an official website cannot state it, so answer from the sources, and if they do not state it, say so and name the office to ask.");
    expect(officialToolDef(["interno.gov.it"]).description).toContain(`(its offices, opening hours, local services, events, people, local fees), ${OWN_PART_ONLY} Write the query`);
    const base = { assistantName: "Comune", instructions: "", groundedOnly: true };
    for (const search of [false, true]) {
      const rule = buildSystemPrompt({ ...base, tools: { search, handoff: false, actions: false, official: true } });
      expect(rule).toContain(`never for this organization's own facts (its offices, opening hours, local services, local fees, events, people), ${OWN_PART_ONLY} Its passages carry official_site`);
      // A partial answer of a national question still searches.
      expect(rule).toContain("call search_official_sources for the missing part before answering");
    }
  });

  it("links the page under its own name and cites its passages with their numbers", () => {
    // Told «{link} the page's address as a Markdown link», answers wrote [https://…](https://…); told only «cite the
    // passages as usual» after the clause, answers whose facts all came from an official website had no [n] at all.
    for (const l of ["it", "en", "ro"]) {
      const note = officialNote(l);
      expect(note, l).toContain(`and {link} ${OFFICIAL_LINK}. ${OFFICIAL_CITE} `);
      expect(note, l).not.toContain("the page's address as a Markdown link");
    }
    // Told to write the name in the answer's language, with an example, an Italian answer named an English page in
    // Italian, and another copied the example: the passage's title, word for word, and no example to copy.
    expect(OFFICIAL_LINK).toBe("a Markdown link to that page whose text is the passage's title attribute, word for word: never its address, nor a name of your own or a translation");
    expect(officialNote("it")).not.toMatch(/e\.g\. \[[A-Z]/);
    expect(OFFICIAL_CITE).toMatch(/^That sentence does not replace the citations: cite the passages you use with their index numbers \(e\.g\. \[12\]\), as for any source, /);
    expect(OFFICIAL_CITE).toContain("every paragraph or list with facts from them carries the number of the passage they come from");
    const rule = buildSystemPrompt({ assistantName: "Comune", instructions: "", groundedOnly: true, tools: { search: true, handoff: false, actions: false, official: true } });
    expect(rule).toContain("with a link to the page under the page's name, in the words its result gives, and cite them with their numbers like any source (that sentence does not replace the numbers);");
    expect(rule).not.toContain("with the page's link,");
    // An article of a law the same way: its link under the act's and the article's name.
    const law = lawNote("it", { site: "normattiva.it", authority: "published in the Gazzetta Ufficiale" });
    expect(law).toContain("{link} a Markdown link to the article (its url) whose text names the act and the article as the passage's title gives them, never the address;");
    expect(law).not.toContain("the article's link (its url) as a Markdown link");
  });
});

const DB = process.env.TEST_DATABASE_URL;

/** How many searches of official websites ended with `outcome` (ga_official_searches_total). */
const searchesCounted = (outcome: string) =>
  Number(new RegExp(`^ga_official_searches_total\\{outcome="${outcome}"\\} (\\d+)$`, "m").exec(metrics.render())?.[1] ?? 0);
const ORIGIN = "https://comune.example";

/**
 * Searches official websites for national questions (CIE) when it is given the tool, then answers from the first
 * passage it was given (citing it); answers plainly otherwise. Its web search returns fixed results.
 */
class OfficialModel implements ChatModel {
  readonly id = "official";
  readonly provider = "test";
  readonly model = "official";
  requests: ChatRequest[] = [];
  searches: WebSearchRequest[] = [];
  /** When set, the web search fails with it (after it was asked). */
  fail: Error | null = null;
  /** The search words the model chooses. */
  query = "costo carta d'identità elettronica";
  results: WebResult[] = [
    { url: "https://evil.example/cie", title: "Not official" },
    { url: CIE_URL, title: "CIE" },
  ];
  available() {
    return true;
  }
  async webSearch(req: WebSearchRequest, onUsage?: (u: { inputTokens: number; outputTokens: number }) => void): Promise<WebResult[]> {
    this.searches.push(req);
    if (this.fail) throw this.fail;
    onUsage?.({ inputTokens: 10, outputTokens: 2 });
    return this.results;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    if (!req.tools && /follow-up|standalone|grade answers|safety classifier/.test(req.system)) return;
    this.requests.push(req);
    const last = req.messages.at(-1)!;
    if (last.role === "tool") {
      const index = /<source index="(\d+)"/.exec(last.results[0]!.content)?.[1];
      yield { type: "text", text: index ? `Secondo il sito del Ministero dell'Interno costa 16,79 euro [${index}].` : `Nessuna fonte: ${last.results[0]!.content.slice(0, 80)}` };
    } else if (/CIE/.test(req.question) && req.tools?.some((t) => t.name === OFFICIAL_TOOL)) {
      yield { type: "tool_call", call: { id: `tu_${this.requests.length}`, name: OFFICIAL_TOOL, input: { query: this.query } } };
    } else {
      yield { type: "text", text: "Le fonti non lo dicono." };
    }
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

describe.skipIf(!DB)("official websites in answers (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let token: string;
  let assistantId: string;
  let widgetId: string;
  let identitySecret: string;
  const model = new OfficialModel();
  const reader = fakeReader({ [CIE_URL]: page(CIE_URL, CIE_PAGE) });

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
  const conversation = async () => (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
  const ask = async (conv: string, content: string) => {
    const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content } }), 202);
    for (let i = 0; i < 200; i++) {
      const run = await json(req("GET", `/v1/runs/${r.run.id}`, { token }));
      if (run.status !== "queued" && run.status !== "running") break;
      await new Promise((ok) => setTimeout(ok, 25));
    }
    const msgs = await json(req("GET", `/v1/conversations/${conv}/messages`, { token }));
    return msgs.items.at(-1) as { content: string; citations: { index: number; url: string | null; title: string; official?: string }[] };
  };
  const setOfficial = (o: Partial<typeof DEFAULT_OFFICIAL_SOURCES>) =>
    admin("PATCH", `/assistants/${assistantId}`, { officialSources: { ...DEFAULT_OFFICIAL_SOURCES, ...o } }, 200);

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", RATE_LIMIT_RUNS_PER_MINUTE: "1000" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(model, ["standard"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models, officialReader: reader.read });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    const a = await admin("POST", "/assistants", { name: "Comune", followUps: false, queryRewrite: false }, 201);
    expect(a.officialSources).toEqual(DEFAULT_OFFICIAL_SOURCES);
    assistantId = a.id;
    const w = await admin("POST", "/widgets", { assistantId, name: "Portale", allowedOrigins: [ORIGIN] }, 201);
    widgetId = w.widget.id;
    identitySecret = w.identitySecret;
    token = (await json(req("POST", "/v1/sessions", { body: { widgetId: w.widget.id, anonymousId: "official-test-abcdefghijklmnop" } }), 201)).token;
  });

  beforeEach(async () => {
    model.requests = [];
    model.searches = [];
    model.fail = null;
    model.query = "costo carta d'identità elettronica";
    reader.asked.length = 0;
    if (sql) await sql`DELETE FROM official_searches`;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("offers no search while off", async () => {
    const m = await ask(await conversation(), "Quanto costa la CIE?");
    expect(m.content).toBe("Le fonti non lo dicono.");
    expect(model.requests.every((r) => !r.tools?.some((t) => t.name === OFFICIAL_TOOL))).toBe(true);
    expect(model.searches).toEqual([]);
  });

  it("stores the setting, with host names as typed, and keeps it on other changes", async () => {
    await admin("PATCH", `/assistants/${assistantId}`, { officialSources: { enabled: true, domains: ["localhost"] } }, 400);
    const a = await setOfficial({ enabled: true, domains: ["https://www.Interno.gov.it/it", "normattiva.it"], perConversation: 2, perDay: 3 });
    expect(a.officialSources).toEqual({ enabled: true, domains: ["interno.gov.it", "normattiva.it"], perConversation: 2, perDay: 3 });
    // A platform's ending where anyone can have a site is never an official website.
    const refused = await admin("PATCH", `/assistants/${assistantId}`, { officialSources: { enabled: true, domains: ["inps.it", "github.io", "roma.it"] } }, 400);
    expect(refused.error.details).toEqual([
      expect.objectContaining({ path: "officialSources.domains.1", reason: "official_domain_platform" }),
      expect.objectContaining({ path: "officialSources.domains.2", reason: "official_domain_public_suffix" }),
    ]);
    const b = await admin("PATCH", `/assistants/${assistantId}`, { name: "Comune di Prova" }, 200);
    expect(b.officialSources).toEqual(a.officialSources);
    await setOfficial({ enabled: true, domains: ["interno.gov.it"], perConversation: 2, perDay: 3 });
  });

  it("answers a national question from an official website, cited with its address", async () => {
    await setOfficial({ enabled: true, domains: ["interno.gov.it"], perConversation: 2, perDay: 3 });
    const m = await ask(await conversation(), "Buongiorno, quanto costa fare la CIE per un adulto?");
    expect(m.content).toContain("16,79");
    expect(model.searches).toHaveLength(1);
    expect(model.searches[0]).toMatchObject({ query: "costo carta d'identità elettronica", domains: ["interno.gov.it"], country: "IT" });
    // The result off the listed websites is never read.
    expect(reader.asked).toEqual([CIE_URL]);
    expect(m.citations).toHaveLength(1);
    expect(m.citations[0]).toMatchObject({ url: CIE_URL, official: "www.interno.gov.it" });
    expect(m.citations[0]!.title).toContain("www.interno.gov.it");
    const tool = model.requests.at(-1)!.messages.at(-1)!;
    expect(tool.role === "tool" && tool.results[0]!.content).toContain("official_site=");
    // The boss's wording, in the answer's language: not on the site, whose it is, with its link; a fee with a local
    // part is never one sum the organization did not state.
    expect(tool.role === "tool" && tool.results[0]!.content).toContain("in these words: «Questa informazione non è presente nel sito: l'ho presa dal sito {source} ({link}).»");
    expect(tool.role === "tool" && tool.results[0]!.content).toContain("never add them into one sum");
  });

  it("answers from a page of gov.it saved whole, whose names only public administrations can register", async () => {
    const refused = await admin("PATCH", `/assistants/${assistantId}`, { officialSources: { ...DEFAULT_OFFICIAL_SOURCES, enabled: true, domains: ["go.it"] } }, 400);
    expect(refused.error.details).toEqual([expect.objectContaining({ path: "officialSources.domains.0", reason: "official_domain_public_suffix" })]);
    const a = await setOfficial({ enabled: true, domains: ["gov.it"], perConversation: 2, perDay: 100 });
    expect(a.officialSources.domains).toEqual(["gov.it"]);
    const m = await ask(await conversation(), "Quanto costa la CIE?");
    expect(model.searches[0]).toMatchObject({ domains: ["gov.it"] });
    expect(reader.asked).toEqual([CIE_URL]);
    expect(m.citations[0]).toMatchObject({ url: CIE_URL, official: "www.interno.gov.it" });
  });

  it("stops at the conversation's limit, counting its earlier answers", async () => {
    await setOfficial({ enabled: true, domains: ["interno.gov.it"], perConversation: 2, perDay: 100 });
    const conv = await conversation();
    await ask(conv, "Quanto costa la CIE?");
    await ask(conv, "E la CIE per un minore?");
    const third = await ask(conv, "CIE: e se la perdo?");
    expect(model.searches).toHaveLength(2);
    expect(third.content).toContain("Not searched");
    expect(third.citations).toEqual([]);
    // Another conversation has its own.
    await ask(await conversation(), "Quanto costa la CIE?");
    expect(model.searches).toHaveLength(3);
  });

  it("never sends the visitor's e-mail address, phone number or tax code to the search engine", async () => {
    await setOfficial({ enabled: true, domains: ["interno.gov.it"], perConversation: 2, perDay: 100 });
    model.query = "costo CIE mario.rossi@example.it RSSMRA80A01H501U 333 123 4567";
    const m = await ask(await conversation(), "Quanto costa la CIE? Sono mario.rossi@example.it, RSSMRA80A01H501U, 333 123 4567");
    expect(model.searches.map((x) => x.query)).toEqual(["costo CIE"]);
    expect(m.content).toContain("16,79");
  });

  it("never sends the signed-in visitor's own name to the search engine", async () => {
    await setOfficial({ enabled: true, domains: ["interno.gov.it"], perConversation: 2, perDay: 100 });
    const userToken = await new SignJWT({ sub: "u-7", exp: Math.floor(Date.now() / 1000) + 600, name: "Mario De Rossi" })
      .setProtectedHeader({ alg: "HS256" })
      .sign(new TextEncoder().encode(identitySecret));
    const signedIn = (await json(req("POST", "/v1/sessions", { body: { widgetId, userToken } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token: signedIn, body: {} }), 201)).id as string;
    model.query = "CIE costo Mario De Rossi";
    const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token: signedIn, body: { content: "Sono Mario De Rossi: quanto costa la CIE?" } }), 202);
    for (let i = 0; i < 200; i++) {
      const run = await json(req("GET", `/v1/runs/${r.run.id}`, { token: signedIn }));
      if (run.status !== "queued" && run.status !== "running") break;
      await new Promise((ok) => setTimeout(ok, 25));
    }
    expect(model.searches.map((x) => x.query)).toEqual(["CIE costo"]);
  });

  it("says the search failed, and counts it, when no model of the assistant can search now", async () => {
    const failed = searchesCounted("failed");
    const tenantId = (await sql<{ id: string }[]>`SELECT id FROM tenants LIMIT 1`)[0]!.id;
    const none = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    const search = officialSearch(
      { sql, models: none, log: createLogger("silent"), read: reader.read },
      {
        tenantId, assistantId, conversationId: null, settings: { ...DEFAULT_OFFICIAL_SOURCES, enabled: true, domains: ["interno.gov.it"] },
        alias: "standard", modelAlias: "standard", sources: [], signal: new AbortController().signal, language: "it",
      },
    );
    const said = await search("costo carta d'identità elettronica");
    expect(said).toContain("The search of official websites failed");
    expect(said).not.toContain("No page");
    expect(searchesCounted("failed")).toBe(failed + 1);
  });

  describe("with search engines besides the model's own", () => {
    /** An engine that answers `results`, or fails with `fail`, and records what it is asked. */
    const engine = (results: WebResult[], fail?: Error) => {
      const asked: WebSearchRequest[] = [];
      const e: SearchEngine = {
        id: "searxng",
        search: async (r) => {
          asked.push(r);
          if (fail) throw fail;
          return results;
        },
      };
      return { e, asked };
    };
    /** The tool with these models, the CIE page readable; the passages it gave. */
    const tool = async (models: ModelRegistry) => {
      const tenantId = (await sql<{ id: string }[]>`SELECT id FROM tenants LIMIT 1`)[0]!.id;
      const sources: SourcePassage[] = [];
      const search = officialSearch(
        { sql, models, log: createLogger("silent"), read: fakeReader({ [CIE_URL]: page(CIE_URL, CIE_PAGE) }).read },
        {
          tenantId, assistantId, conversationId: null, settings: { ...DEFAULT_OFFICIAL_SOURCES, enabled: true, domains: ["interno.gov.it"] },
          alias: "standard", modelAlias: "standard", sources, signal: new AbortController().signal, language: "it",
        },
      );
      return { search, sources };
    };
    const searching = () => {
      const m = new OfficialModel();
      m.results = [{ url: CIE_URL, title: "CIE (model)" }];
      const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
      models.register(m, ["standard"]);
      return { m, models };
    };
    afterEach(() => useSearchEngines(null));

    it("uses them in the operator's order: the first that answers gives the pages", async () => {
      const { m, models } = searching();
      const first = engine([{ url: CIE_URL, title: "CIE (engine)" }]);
      useSearchEngines([first.e, "model"]);
      const { search, sources } = await tool(models);
      expect(await search("costo carta d'identità elettronica")).toContain("16,79");
      expect(first.asked).toEqual([expect.objectContaining({ query: "costo carta d'identità elettronica", domains: ["interno.gov.it"], country: "IT", maxResults: OFFICIAL_LIMITS.results })]);
      expect(m.searches).toEqual([]);
      expect(sources[0]).toMatchObject({ url: CIE_URL });
    });

    it("gives way to the next when one fails, and says the search failed only when all failed", async () => {
      const { m, models } = searching();
      const broken = engine([], new WebSearchFailed("searxng 503"));
      useSearchEngines([broken.e, "model"]);
      const searched = searchesCounted("searched");
      const failed = searchesCounted("failed");
      const one = await tool(models);
      expect(await one.search("costo carta d'identità elettronica")).toContain("16,79");
      expect(broken.asked).toHaveLength(1);
      expect(m.searches).toHaveLength(1);
      expect(searchesCounted("searched")).toBe(searched + 1);
      m.fail = new WebSearchFailed("anthropic web search timed out");
      const two = await tool(models);
      const said = await two.search("costo carta d'identità elettronica");
      expect(said).toContain("The search of official websites failed");
      expect(two.sources).toEqual([]);
      expect(searchesCounted("failed")).toBe(failed + 1);
    });

    it("searches with the engine when no model of the assistant can", async () => {
      const none = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
      const only = engine([{ url: CIE_URL, title: "CIE" }]);
      useSearchEngines(["model", only.e]);
      const { search } = await tool(none);
      expect(await search("costo carta d'identità elettronica")).toContain("16,79");
      expect(only.asked).toHaveLength(1);
    });

    it("takes an engine's answer of no pages as the answer, without asking the next", async () => {
      const { m, models } = searching();
      const empty = engine([]);
      useSearchEngines([empty.e, "model"]);
      const noResults = searchesCounted("no_results");
      const { search } = await tool(models);
      expect(await search("costo carta d'identità elettronica")).toContain("No page of the official websites matched");
      expect(m.searches).toEqual([]);
      expect(searchesCounted("no_results")).toBe(noResults + 1);
    });

    it("stops when the answer is cancelled, without asking the next", async () => {
      const { m, models } = searching();
      const cancel = new AbortController();
      const cancelling: SearchEngine = {
        id: "searxng",
        search: async () => {
          cancel.abort(new Error("cancelled"));
          throw new Error("cancelled");
        },
      };
      useSearchEngines([cancelling, "model"]);
      const tenantId = (await sql<{ id: string }[]>`SELECT id FROM tenants LIMIT 1`)[0]!.id;
      const search = officialSearch(
        { sql, models, log: createLogger("silent"), read: fakeReader({}).read },
        {
          tenantId, assistantId, conversationId: null, settings: { ...DEFAULT_OFFICIAL_SOURCES, enabled: true, domains: ["interno.gov.it"] },
          alias: "standard", modelAlias: "standard", sources: [], signal: cancel.signal, language: "it",
        },
      );
      await expect(search("costo carta d'identità elettronica")).rejects.toThrow("cancelled");
      expect(m.searches).toEqual([]);
    });
  });

  it("gives both passages of a page that start alike (one long lead-in carried to two lists)", async () => {
    const url = "https://www.interno.gov.it/contributo-lavoratori";
    const text = "Il quartiere ospita ogni settimana mostre fotografiche e concerti di musica da camera nella sala grande. ";
    const pad = (n: number) => Array.from({ length: n }, (_, i) => `<h2>Notizie ${i}</h2><p>${text.repeat(9)}</p>`).join("");
    const lead = `${"Per le persone che lavorano all'estero con un contratto a tempo determinato o indeterminato, oppure che hanno lavorato all'estero negli ultimi cinque anni, la domanda del contributo ".slice(0, 177)}deve essere presentata:`;
    const section = (h: string, item: string) => `<h2>${h}</h2><p>${text.repeat(8)}</p><p>${lead}</p><ul><li>${item} per il rinnovo del contributo per le famiglie;</li><li>con identità digitale.</li></ul>`;
    const html = `<html><head><title>Contributo</title></head><body>${pad(2)}${section("Residenti", "dal portale")}${section("Non residenti", "allo sportello")}${pad(2)}</body></html>`;
    const searcher = new OfficialModel();
    searcher.results = [{ url, title: "Contributo" }];
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(searcher, ["standard"]);
    const tenantId = (await sql<{ id: string }[]>`SELECT id FROM tenants LIMIT 1`)[0]!.id;
    const sources: SourcePassage[] = [];
    const search = officialSearch(
      { sql, models, log: createLogger("silent"), read: fakeReader({ [url]: page(url, html) }).read },
      {
        tenantId, assistantId, conversationId: null, settings: { ...DEFAULT_OFFICIAL_SOURCES, enabled: true, domains: ["interno.gov.it"] },
        alias: "standard", modelAlias: "standard", sources, signal: new AbortController().signal, language: "it",
      },
    );
    await search("rinnovo del contributo per le famiglie identità digitale");
    const carried = sources.filter((s) => s.content.startsWith(`${lead}\n- `));
    expect(carried.map((s) => s.heading?.split(" › ").at(-1))).toEqual(expect.arrayContaining(["Residenti", "Non residenti"]));
    expect(carried.map((s) => s.content.slice(lead.length + 1, lead.length + 16)).sort()).toEqual(["- allo sportell", "- dal portale p"]);
    // The same passages again are not given twice.
    const again = await search("rinnovo del contributo per le famiglie identità digitale");
    expect(again).toContain("No new passages");
  });

  it("counts a search that failed against the conversation's limit too", async () => {
    await setOfficial({ enabled: true, domains: ["interno.gov.it"], perConversation: 1, perDay: 100 });
    const conv = await conversation();
    const failed = searchesCounted("failed");
    const limited = searchesCounted("limit");
    model.fail = new WebSearchFailed("anthropic web search timed out");
    const first = await ask(conv, "Quanto costa la CIE?");
    expect(first.content).toContain("failed");
    expect(first.citations).toEqual([]);
    // The metric counts it.
    expect(searchesCounted("failed")).toBe(failed + 1);
    model.fail = null;
    const second = await ask(conv, "Quanto costa la CIE?");
    expect(model.searches).toHaveLength(1);
    expect(second.content).toContain("Not searched");
    expect(searchesCounted("limit")).toBe(limited + 1);
  });

  it("leaves the search out of the readiness context built from the database while it is off", async () => {
    // Its absence keeps the fingerprint of every widget confirmed before 1.0.50 (a false would change them all).
    const tenantId = (await sql<{ id: string }[]>`SELECT id FROM tenants LIMIT 1`)[0]!.id;
    const deps = { sql, models: s.models, defaultRetentionDays: 0, warnDays: 30, evalPassPercent: 80 };
    const assistantOf = async () => (await readinessContexts(deps, tenantId, { widgetId }))[0]!.ctx.assistant;
    for (const off of [{ enabled: false, domains: [] }, { enabled: false, domains: ["interno.gov.it"] }, { enabled: true, domains: [] }]) {
      await setOfficial(off);
      const a = await assistantOf();
      expect(Object.keys(a), JSON.stringify(off)).not.toContain("officialSources");
      expect(JSON.stringify(a)).not.toContain("officialSources");
    }
    await setOfficial({ enabled: true, domains: ["interno.gov.it"] });
    expect((await assistantOf()).officialSources).toBe(true);
  });

  it("opens the data-protection review again while it is on, and only then", async () => {
    await setOfficial({ enabled: false, domains: [] });
    const review = async () => (await admin("GET", `/widgets/${widgetId}/readiness`)).items.find((i: { id: string }) => i.id === "privacy_review");
    const shown = await review();
    await admin("POST", `/widgets/${widgetId}/readiness/confirm`, { check: "privacy_review", note: "DPO", fingerprint: shown.fingerprint, revision: shown.revision }, 200);
    expect((await review()).state).toBe("confirmed");
    // Websites listed while it is off change nothing.
    await setOfficial({ enabled: false, domains: ["interno.gov.it"] });
    expect((await review()).state).toBe("confirmed");
    await setOfficial({ enabled: true, domains: ["interno.gov.it"] });
    expect(await review()).toMatchObject({ state: "todo", confirmation: { outdated: true } });
    await setOfficial({ enabled: false, domains: ["interno.gov.it"] });
    expect((await review()).state).toBe("confirmed");
  });

  it("stops at the assistant's daily limit, across conversations", async () => {
    await setOfficial({ enabled: true, domains: ["interno.gov.it"], perConversation: 10, perDay: 2 });
    await ask(await conversation(), "Quanto costa la CIE?");
    await ask(await conversation(), "Quanto costa la CIE?");
    const third = await ask(await conversation(), "Quanto costa la CIE?");
    expect(model.searches).toHaveLength(2);
    expect(third.content).toContain("Not searched");
  });

  it("does not search when turned off, even with websites listed", async () => {
    await setOfficial({ enabled: false, domains: ["interno.gov.it"] });
    const m = await ask(await conversation(), "Quanto costa la CIE?");
    expect(m.content).toBe("Le fonti non lo dicono.");
    const preview = await admin("POST", "/assistants/preview", { assistantId, draft: {}, question: "Quanto costa la CIE?" }, 200);
    expect(preview.answer).toBe("Le fonti non lo dicono.");
    expect(model.requests.every((r) => !r.tools?.some((t) => t.name === OFFICIAL_TOOL))).toBe(true);
    expect(model.searches).toEqual([]);
  });

  it("takes a day's searches atomically", async () => {
    const tenantId = (await sql<{ id: string }[]>`SELECT id FROM tenants LIMIT 1`)[0]!.id;
    const taken = await Promise.all(Array.from({ length: 8 }, () => takeOfficialSearch(sql, tenantId, assistantId, 3)));
    expect(taken.filter(Boolean)).toHaveLength(3);
    const [row] = await sql<{ searches: number }[]>`SELECT searches FROM official_searches WHERE assistant_id = ${assistantId}`;
    expect(row!.searches).toBe(3);
  });

  it("searches in a preview too, also of an assistant not saved yet", async () => {
    const visitorsSearches = searchesCounted("searched");
    const limitBefore = searchesCounted("limit");
    const saved = await admin("POST", "/assistants/preview", { assistantId, draft: { officialSources: { ...DEFAULT_OFFICIAL_SOURCES, enabled: true, domains: ["interno.gov.it"] } }, question: "Quanto costa la CIE?" }, 200);
    expect(saved.answer).toContain("16,79");
    // Tests count on their own: the visitors' searches of the day are untouched.
    const counted = await sql<{ assistant_id: string }[]>`SELECT assistant_id FROM official_searches`;
    expect(counted.map((r) => r.assistant_id)).toEqual([`${assistantId}:test`]);
    expect(saved.citations[0]).toMatchObject({ url: CIE_URL, official: "www.interno.gov.it" });
    const fresh = await admin("POST", "/assistants/preview", { draft: { name: "Nuovo", officialSources: { ...DEFAULT_OFFICIAL_SOURCES, enabled: true, domains: ["interno.gov.it"], perDay: 1 } }, question: "Quanto costa la CIE?" }, 200);
    expect(fresh.citations[0]).toMatchObject({ official: "www.interno.gov.it" });
    const again = await admin("POST", "/assistants/preview", { draft: { name: "Nuovo", officialSources: { ...DEFAULT_OFFICIAL_SOURCES, enabled: true, domains: ["interno.gov.it"], perDay: 1 } }, question: "Quanto costa la CIE?" }, 200);
    expect(again.answer).toContain("Not searched");
    // The metric shows the visitors' searches only.
    expect(searchesCounted("searched")).toBe(visitorsSearches);
    expect(searchesCounted("limit")).toBe(limitBefore);
    const off = await admin("POST", "/assistants/preview", { assistantId, draft: { officialSources: DEFAULT_OFFICIAL_SOURCES }, question: "Quanto costa la CIE?" }, 200);
    expect(off.answer).toBe("Le fonti non lo dicono.");
  });

  it("keeps the setting in the assistant's versions", async () => {
    await setOfficial({ enabled: true, domains: ["inps.it"], perConversation: 4, perDay: 50 });
    const versions = await admin("GET", `/assistants/${assistantId}/versions`, undefined, 200);
    const latest = versions.items[0];
    const one = await admin("GET", `/assistants/${assistantId}/versions/${latest.version}`, undefined, 200);
    expect(one.config.officialSources).toEqual({ enabled: true, domains: ["inps.it"], perConversation: 4, perDay: 50 });
  });
});
