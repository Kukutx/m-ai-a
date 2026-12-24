/**
 * Short follow-ups searched with the previous question: which follow-ups (unit), how the two searches are taken
 * together (unit), and the passages a widget answer and the console's preview get from a keyword search (against
 * Postgres, TEST_DATABASE_URL; the schema is dropped and recreated), on synthetic pages of a municipality.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { retrieve } from "../src/knowledge/retrieve.js";
import { sameWord } from "../src/knowledge/relevance.js";
import { foldLanguage, queryParts, queryTokens } from "../src/knowledge/tokenize.js";
import { createLogger } from "../src/lib/log.js";
import { ExtractiveChat, quotedPassages } from "../src/models/extractive.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { Reranker } from "../src/models/rerank.js";
import type { ChatChunk, ChatModel, ChatRequest, EmbeddingModel, SourcePassage, TextTurn } from "../src/models/types.js";
import { quotesQueryOf, turnPassages, withPreviousQuestion } from "../src/runs/assist.js";
import { EARLIER_NOTHING, LANGUAGES, messages } from "../src/i18n/messages.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://comune.example";
const REGISTRY = "a che ora apre l'anagrafe domani?";
const history = (...questions: string[]): TextTurn[] => questions.flatMap((content) => [{ role: "user" as const, content }, { role: "assistant" as const, content: "Risposta." }]);

describe("short follow-ups (unit)", () => {
  it("searches a short follow-up with the previous question, in any language; a first or longer question alone", () => {
    expect(withPreviousQuestion("e lunedì?", history(REGISTRY))).toBe(`${REGISTRY} e lunedì?`);
    // The latest question before it, whatever the answers were.
    expect(withPreviousQuestion("and on Monday?", history("Where do I pay the waste tax?", "When does the registry office open?"))).toBe(
      "When does the registry office open? and on Monday?",
    );
    expect(withPreviousQuestion("那星期一呢？", history("户籍办公室明天几点开门？"))).toBe("户籍办公室明天几点开门？ 那星期一呢？");
    expect(withPreviousQuestion("orari?", [])).toBeNull();
    expect(withPreviousQuestion("orari?", [{ role: "assistant", content: "Buongiorno, come posso aiutarla?" }])).toBeNull();
    // Five search words: still short; six: a question of its own.
    expect(withPreviousQuestion("e per pagare la TARI agli sportelli del comune?", history(REGISTRY))).not.toBeNull();
    expect(withPreviousQuestion("a che ora apre l'ufficio tributi per pagare la TARI?", history(REGISTRY))).toBeNull();
  });

  const passage = (id: string, content: string, over: Partial<SourcePassage> = {}): SourcePassage => ({
    index: 0,
    chunkId: id,
    documentId: `doc_${id}`,
    title: `Pagina ${id}`,
    url: null,
    heading: null,
    content,
    ...over,
  });
  const stub = (lists: Record<string, SourcePassage[]>) => {
    const asked: string[] = [];
    const find = (kind: string) => async (q: string) => {
      asked.push(`${kind}:${q}`);
      return (lists[q] ?? []).map((p, i) => ({ ...p, index: i + 1 }));
    };
    return { asked, find: find("own"), findWords: find("words") };
  };

  it("keeps a short page given whole once, though both searches give it", async () => {
    // Each search gives the page whole under the passage it matched there: one copy of it is enough.
    const page = "## Costi\n\nUn pasto costa 4 euro.\n\n## Prenota\n\n[Prenota un appuntamento](https://comune.example/prenota)";
    const costs = passage("costi", page, { documentId: "doc_mensa", matched: { heading: "Mensa › Costi", content: "Un pasto costa 4 euro." }, given: ["costi", "doc_mensa"] });
    const booking = passage("prenota", page, {
      documentId: "doc_mensa",
      matched: { heading: "Mensa › Prenota", content: "[Prenota un appuntamento](https://comune.example/prenota)" },
      given: ["prenota", "doc_mensa"],
    });
    const s = stub({ "e lunedì?": [booking], [`${REGISTRY} e lunedì?`]: [costs], [REGISTRY]: [costs] });
    const r = await turnPassages(s.find, s.findWords, { query: "e lunedì?", question: "e lunedì?", history: history(REGISTRY) });
    expect(r.sources.filter((x) => x.documentId === "doc_mensa")).toHaveLength(1);
  });

  it("keeps a short page given whole in place of a passage of it the other search gave, in either order", async () => {
    // One search gives the page whole, the other one passage of it (the whole did not fit there): the whole page, once.
    const page = "## Costi\n\nUn pasto costa 4 euro il lunedì.\n\n## Prenota\n\n[Prenota un appuntamento](https://comune.example/prenota)";
    // Pages of the registry's site section, so all three are of the earlier service.
    const whole = passage("prenota", page, { documentId: "doc_mensa", title: "Anagrafe", matched: { heading: "Mensa › Prenota", content: "[Prenota un appuntamento](https://comune.example/prenota)" }, given: ["prenota", "doc_mensa"] });
    const single = passage("costi", "Un pasto costa 4 euro il lunedì.", { documentId: "doc_mensa", title: "Anagrafe", heading: "Mensa › Costi" });
    const other = passage("orari", "Orari dell'anagrafe: lunedì 8:30-12:30.", { documentId: "doc_registry", title: "Anagrafe" });
    for (const [own, earlier] of [
      [[whole, other], [single]],
      [[single, other], [whole]],
    ]) {
      const s = stub({ "e lunedì?": own!, [`${REGISTRY} e lunedì?`]: earlier!, [REGISTRY]: earlier! });
      const r = await turnPassages(s.find, s.findWords, { query: "e lunedì?", question: "e lunedì?", history: history(REGISTRY) });
      const mensa = r.sources.filter((x) => x.documentId === "doc_mensa");
      expect(mensa.map((x) => x.chunkId)).toEqual(["prenota"]);
      expect(r.sources.map((x) => x.index)).toEqual(r.sources.map((_, i) => i + 1));
      expect(r.sources.map((x) => x.chunkId)).toContain("orari");
    }
    // Given by two other passages of it (the whole did not fit): a passage of it that they do not hold stays too.
    const pair = passage("prenota", "## Prenota\n\n[Prenota un appuntamento](https://comune.example/prenota)\n\n## Menù\n\nIl menù del lunedì è sul sito.", {
      documentId: "doc_mensa",
      title: "Anagrafe",
      matched: { heading: "Mensa › Prenota", content: "[Prenota un appuntamento](https://comune.example/prenota)" },
      given: ["prenota", "menu"],
    });
    for (const [own, earlier] of [
      [[pair, other], [single]],
      [[single, other], [pair]],
    ]) {
      const s = stub({ "e lunedì?": own!, [`${REGISTRY} e lunedì?`]: earlier!, [REGISTRY]: earlier! });
      const r = await turnPassages(s.find, s.findWords, { query: "e lunedì?", question: "e lunedì?", history: history(REGISTRY) });
      expect(r.sources.filter((x) => x.documentId === "doc_mensa").map((x) => x.chunkId).sort()).toEqual(["costi", "prenota"]);
    }
    // Given by two passages with another section between them in one search, whole in the other: whole, once.
    const book = "[Prenota un appuntamento](https://comune.example/prenota) il lunedì.";
    const three = `## Costi\n\nUn pasto costa 4 euro il lunedì.\n\n## Tempi\n\nIl menù cambia ogni settimana.\n\n## Prenota\n\n${book}`;
    const all = passage("prenota", three, { documentId: "doc_mensa", matched: { heading: "Mensa › Prenota", content: book }, given: ["prenota", "doc_mensa"] });
    const apart = passage("costi", `## Costi\n\nUn pasto costa 4 euro il lunedì.\n\n## Prenota\n\n${book}`, {
      documentId: "doc_mensa",
      matched: { heading: "Mensa › Costi", content: "Un pasto costa 4 euro il lunedì." },
      alsoMatched: { heading: "Mensa › Prenota", content: book },
      given: ["costi", "prenota"],
    });
    // And the passage a whole page is named by, given alone by the other search (first, the earlier topic's words).
    const named = passage("prenota", book, { documentId: "doc_mensa", heading: "Mensa › Prenota" });
    for (const [own, earlier] of [
      [[all, other], [apart]],
      [[apart, other], [all]],
      [[named, other], [all]],
      [[all, other], [named]],
    ]) {
      const s = stub({ "e lunedì?": own!, [`${REGISTRY} e lunedì?`]: earlier!, [REGISTRY]: earlier! });
      const r = await turnPassages(s.find, s.findWords, { query: "e lunedì?", question: "e lunedì?", history: history(REGISTRY) });
      expect(r.sources.filter((x) => x.documentId === "doc_mensa").map((x) => x.content)).toEqual([three]);
    }
  });

  it("puts the earlier topic's passages with the follow-up's words first, then the two searches in turn, each passage once", async () => {
    const hours = passage("hours", "Orari dell'anagrafe: lunedì 8:30-12:30, martedì 8:30-12:30.", { documentId: "doc_registry" });
    const intro = passage("intro", "L'anagrafe rilascia certificati di residenza.", { documentId: "doc_registry" });
    const events = ["concerto", "mercatino", "mostra", "cinema", "coro", "tombola"].map((x) => passage(x, `Lunedì ${x} in piazza, lunedì sera.`));
    const s = stub({ "e lunedì?": events, [`${REGISTRY} e lunedì?`]: [intro, hours, events[0]!], [REGISTRY]: [intro, hours] });
    const r = await turnPassages(s.find, s.findWords, { query: "e lunedì?", question: "e lunedì?", history: history(REGISTRY) });
    // No title names the registry: the earlier question's own pages tell which are the registry's.
    expect(s.asked).toEqual(["own:e lunedì?", `words:${REGISTRY} e lunedì?`, `words:${REGISTRY}`]);
    expect(r.also).toBe(`${REGISTRY} e lunedì?`);
    // The registry's hours, then its introduction; never the Monday events of other pages.
    expect(r.sources.map((x) => x.chunkId)).toEqual(["hours", "intro"]);
    expect(r.sources.map((x) => x.index)).toEqual([1, 2]);
    // Only the introduction comes from the earlier topic alone.
    expect(r.earlierOnly).toBe(1);
    // With a title that names the registry, no third search.
    const titled = (x: SourcePassage) => ({ ...x, title: "Ufficio Anagrafe" });
    const t2 = stub({ "e lunedì?": events, [`${REGISTRY} e lunedì?`]: [titled(intro), titled(hours), events[0]!] });
    await turnPassages(t2.find, t2.findWords, { query: "e lunedì?", question: "e lunedì?", history: history(REGISTRY) });
    expect(t2.asked).toEqual(["own:e lunedì?", `words:${REGISTRY} e lunedì?`]);
  });

  it("merges the two searches' own passages as without the search glossary, and the glossary's after them", async () => {
    // The combined search finds X, of the earlier topic, only through the glossary; the follow-up's own stay, in order.
    const six = ["a", "b", "c", "d", "e", "f"].map((id) => passage(id, `Registry permits opening hours of desk ${id}, every weekday.`));
    const x = passage("X", "Registry permits at the municipality: opening hours, every weekday.", { glossary: true });
    const ask = async (combined: SourcePassage[]) => {
      const s = stub({ "hours?": six, "registry permits hours?": combined, "registry permits": combined });
      return (await turnPassages(s.find, s.findWords, { query: "hours?", question: "hours?", history: history("registry permits") })).sources;
    };
    const without = await ask([]);
    const r = await ask([x]);
    expect(r.map((y) => y.chunkId)).toEqual([...without.map((y) => y.chunkId), "X"]);
    expect(r.map((y) => y.index)).toEqual(r.map((_, i) => i + 1));
    // One that lacks the follow-up's own words is not added, though of the earlier topic.
    const g = passage("G", "Registry permits at the municipality: notices.", { glossary: true });
    expect((await ask([g])).map((y) => y.chunkId)).toEqual(without.map((y) => y.chunkId));
  });

  it("searches a short question with a subject of its own as a first question, and goes on with the earlier topic when it names none or finds nothing", async () => {
    // Pages about the waste tax: "e la TARI?" names a subject of its own, which the registry's pages are not about.
    const tari = [passage("tari1", "La TARI si paga in due rate.", { title: "TARI" }), passage("tari2", "Riduzioni TARI per il compostaggio.", { title: "TARI" })];
    const registry = ["r1", "r2", "r3", "r4"].map((id) => passage(id, `Anagrafe, sportello ${id}: orari e certificati.`, { title: "Ufficio Anagrafe" }));
    const s = stub({ "e la TARI?": tari, [`${REGISTRY} e la TARI?`]: registry, [REGISTRY]: registry });
    const r = await turnPassages(s.find, s.findWords, { query: "e la TARI?", question: "e la TARI?", history: history(REGISTRY) });
    expect(s.asked).toEqual(["own:e la TARI?", `words:${REGISTRY} e la TARI?`, `words:${REGISTRY}`]);
    expect(r).toEqual({ sources: tari.map((x, i) => ({ ...x, index: i + 1 })), also: null, earlierOnly: 0 });
    // A page of the earlier topic about it too: it goes on with the topic, which gives only its passages that name
    // the waste tax, first; none of the others.
    const desk = passage("desk", "Lo sportello TARI riceve all'anagrafe.", { title: "Ufficio Anagrafe", heading: "Sportello TARI" });
    const o = stub({ "e la TARI?": tari, [`${REGISTRY} e la TARI?`]: [...registry, desk], [REGISTRY]: [...registry, desk] });
    const on = await turnPassages(o.find, o.findWords, { query: "e la TARI?", question: "e la TARI?", history: history(REGISTRY) });
    expect(on.sources.map((x) => x.chunkId)).toEqual(["desk", "tari1", "tari2"]);
    expect(on.also).toBe(`${REGISTRY} e la TARI?`);
    expect(on.earlierOnly).toBe(0);
    // A page of another office that does not name the registry: not the registry's, never first.
    const tariDesk = passage("desk", "Lo sportello TARI riceve all'ufficio tributi.", { title: "Sportello TARI" });
    const d = stub({ "e la TARI?": tari, [`${REGISTRY} e la TARI?`]: [...registry, tariDesk], [REGISTRY]: [...registry, tariDesk] });
    expect((await turnPassages(d.find, d.findWords, { query: "e la TARI?", question: "e la TARI?", history: history(REGISTRY) })).sources.map((x) => x.chunkId)).toEqual(["tari1", "tari2"]);
    // "chiederla" is in no page: the earlier topic's passages, all of them.
    const canteen = ["m1", "m2", "m3", "m4"].map((id) => passage(id, `Iscrizione alla mensa scolastica, passo ${id}.`, { title: "Iscrizione mensa scolastica" }));
    const t = stub({ "iscrizione mensa scolastica e chi può chiederla?": canteen, "iscrizione mensa scolastica": canteen });
    const u = await turnPassages(t.find, t.findWords, { query: "e chi può chiederla?", question: "e chi può chiederla?", history: history("iscrizione mensa scolastica") });
    expect(u.sources.map((x) => x.chunkId)).toEqual(["m1", "m2", "m3", "m4"]);
    expect(u.earlierOnly).toBe(4);
    // Who may ask for it, after "and" and with no negation, asks about the same service: it stays on topic.
    for (const [earlier, title, question] of [
      ["iscrizione mensa scolastica", "Iscrizione mensa scolastica", "e chi può richiederla?"],
      ["iscrizione mensa scolastica", "Iscrizione mensa scolastica", "e chi deve presentarla?"],
      ["school canteen enrolment", "School canteen enrolment", "and who can apply for it?"],
      ["inscription cantine scolaire", "Inscription cantine scolaire", "et qui peut la demander ?"],
    ] as const) {
      const pages = ["w1", "w2"].map((id) => passage(id, `${title}, ${id}.`, { title }));
      const st = stub({ [`${earlier} ${question}`]: pages, [earlier]: pages });
      const v = await turnPassages(st.find, st.findWords, { query: question, question, history: history(earlier) });
      expect(v.sources.map((x) => x.chunkId), question).toEqual(["w1", "w2"]);
    }
    // Rewritten by a model, a question names its topic: the earlier topic comes only with the follow-up's words.
    const w = stub({ "previsioni del meteo": [], [`${REGISTRY} e il meteo?`]: registry });
    const meteo = await turnPassages(w.find, w.findWords, { query: "previsioni del meteo", question: "e il meteo?", history: history(REGISTRY) });
    expect(meteo).toEqual({ sources: [], also: `${REGISTRY} e il meteo?`, earlierOnly: 0 });
    // A changed rewrite comes first; then the passages of the second search with the follow-up's words, and the earlier
    // topic alone is not searched.
    const x = stub({ "sportello TARI": tari, [`${REGISTRY} e la TARI?`]: [...registry, passage("tari3", "Sportello TARI: orari dell'anagrafe.")] });
    const rewritten = await turnPassages(x.find, x.findWords, { query: "sportello TARI", question: "e la TARI?", history: history(REGISTRY) });
    // A passage of the second search counts only by its title or heading («Pagina tari3» does not name the TARI).
    expect(rewritten.sources.map((y) => y.chunkId)).toEqual(["tari1", "tari2"]);
    expect(rewritten.earlierOnly).toBe(0);
    expect(x.asked).toEqual(["own:sportello TARI", `words:${REGISTRY} e la TARI?`]);
    // Nothing added by the previous question: the follow-up's own passages exactly as its search gave them, even two
    // pages with the same text that the search kept.
    const text = "La TARI si paga in due rate, a giugno e a dicembre, con il modello F24 inviato a casa.";
    const same = [passage("own1", text, { title: "TARI" }), passage("own2", text, { title: "TARI" })];
    for (const found of [[], registry]) {
      const v = stub({ "tari": same, [`${REGISTRY} e la TARI?`]: found });
      expect((await turnPassages(v.find, v.findWords, { query: "tari", question: "e la TARI?", history: history(REGISTRY) })).sources).toEqual(
        same.map((x, i) => ({ ...x, index: i + 1 })),
      );
    }
  });

  it("searches a first question and a long follow-up once, as before", async () => {
    const own = [passage("a", "Orari degli uffici comunali.")];
    for (const [question, h] of [
      ["orari?", []],
      ["a che ora apre l'ufficio tributi per pagare la TARI?", history(REGISTRY)],
    ] as const) {
      const s = stub({ [question]: own });
      const r = await turnPassages(s.find, s.findWords, { query: question, question, history: [...h] });
      expect(s.asked).toEqual([`own:${question}`]);
      expect(r).toEqual({ sources: own.map((p) => ({ ...p, index: 1 })), also: null, earlierOnly: 0 });
    }
  });

  it("takes a follow-up without words of its own with the earlier topic, and leaves out copies and a third passage of a page", async () => {
    const first = passage("p1", "Orari dell'anagrafe: lunedì 8:30.", { documentId: "doc_registry", title: "Anagrafe", copies: [passage("copy", "Orari dell'anagrafe: lunedì 8:30.", { documentId: "doc_home" })] });
    const second = passage("p2", "Certificati dell'anagrafe.", { documentId: "doc_registry", title: "Anagrafe" });
    const third = passage("p3", "Carta d'identità all'anagrafe.", { documentId: "doc_registry" });
    const copy = passage("copy", "Orari dell'anagrafe: lunedì 8:30.", { documentId: "doc_home" });
    const verified = passage("v1", "Domanda e risposta verificata.", { documentId: "doc_v", verified: true });
    const verified2 = passage("v2", "Seconda parte della risposta.", { documentId: "doc_v", verified: true });
    const card = passage("c2", "Scheda del servizio di anagrafe.", { documentId: "doc_card", title: "Anagrafe" });
    // A passage whose copy was given already.
    const page = passage("w", "Il servizio di anagrafe, la pagina.", { documentId: "doc_page", copies: [card] });
    // "e quindi?": no word of its own, so every passage found with the previous question counts, but no verified
    // answer: it names no subject one could be asked by.
    const s = stub({ "e quindi?": [copy, third, verified2, page], [`${REGISTRY} e quindi?`]: [first, second, verified, card], [REGISTRY]: [first, second, verified, card] });
    const r = await turnPassages(s.find, s.findWords, { query: "e quindi?", question: "e quindi?", history: history(REGISTRY) });
    expect(r.sources.map((x) => x.chunkId)).toEqual(["p1", "p2", "c2"]);
    expect(r.sources[0]!.copies!.map((c) => c.index)).toEqual([1]);
    // All of them asked for: no words of its own to lack.
    expect(r.earlierOnly).toBe(0);
  });

  it("leaves out a passage of another page that repeats the text of one taken already", async () => {
    const HOURS = "Orari dello sportello dell'anagrafe: lunedì 8:30-12:30 e 14:30-16:30, martedì 8:30-12:30, giovedì 8:30-12:30.";
    const office = passage("office", HOURS, { documentId: "doc_office", title: "Ufficio Anagrafe" });
    const news = passage("news", HOURS, { documentId: "doc_news", title: "Notizie" });
    const market = passage("market", "Mercato di lunedì in piazza.", { documentId: "doc_market" });
    const s = stub({ "e lunedì?": [news, market], [`${REGISTRY} e lunedì?`]: [office] });
    const r = await turnPassages(s.find, s.findWords, { query: "e lunedì?", question: "e lunedì?", history: history(REGISTRY) });
    // The market is no page of the registry, the service the follow-up asks about: left out too.
    expect(r.sources.map((x) => x.chunkId)).toEqual(["office"]);
  });

  it("takes an earlier topic's passage as asked for when it has more than half of the follow-up's own words", async () => {
    // «e gli orari della biblioteca?», rewritten: the registry's hours share one of its two words, the library's both.
    const registryHours = passage("registry", "Orari dell'anagrafe: lunedì 8:30-12:30.");
    const libraryHours = passage("library", "Orari della biblioteca comunale: martedì 9-18.");
    const library = ["b1", "b2", "b3"].map((id) => passage(id, `Biblioteca comunale, servizio ${id}.`, { title: "Biblioteca comunale" }));
    const q = "e gli orari della biblioteca?";
    const s = stub({ "orari di apertura della biblioteca": library, [`${REGISTRY} ${q}`]: [registryHours, libraryHours] });
    const r = await turnPassages(s.find, s.findWords, { query: "orari di apertura della biblioteca", question: q, history: history(REGISTRY) });
    // The library's hours name it only in their text, not by their title: the rewrite's own passages.
    expect(r.sources.map((x) => x.chunkId)).toEqual(["b1", "b2", "b3"]);
    // As written it names the library, which the registry's pages are not about: its own passages only, never the
    // registry's hours.
    const w = stub({ [q]: library, [`${REGISTRY} ${q}`]: [registryHours, libraryHours] });
    const written = await turnPassages(w.find, w.findWords, { query: q, question: q, history: history(REGISTRY) });
    // A title of one word of its own («Biblioteca comunale») names no service unless the follow-up writes it in capitals:
    // nothing, never the registry's hours.
    expect(written.sources.map((x) => x.chunkId)).toEqual([]);
    expect(written.earlierOnly).toBe(0);
  });

  it("gives nothing for two words of a thing that a passage of the earlier topic names only in its text", async () => {
    // Two words of its subject: the card's passage holds both, but only in its text, under the registry office's title;
    // a thing it names counts by a title or heading, so nothing, never the certificates' price.
    const c = "e il costo della carta d'identità?";
    const card = passage("card", "Carta d'identità elettronica: si chiede all'anagrafe.", { title: "Ufficio Anagrafe" });
    const cost = passage("cost", "Il costo dei certificati è di 16 euro.", { title: "Ufficio Anagrafe" });
    const t = stub({ "costo carta d'identità": [], [`${REGISTRY} ${c}`]: [cost, card] });
    expect((await turnPassages(t.find, t.findWords, { query: "costo carta d'identità", question: c, history: history(REGISTRY) })).sources.map((x) => x.chunkId)).toEqual([]);
  });

  it("takes fillers such as «invece» and «allora» for no words of the follow-up's own, in every language", () => {
    const own = (q: string) => queryParts(q, foldLanguage(q)).words;
    for (const q of ["e lunedì invece?", "e invece lunedì?", "e lunedì allora?", "e poi lunedì?", "e dunque lunedì?", "comunque lunedì?"]) expect(own(q), q).toEqual(["lunedì"]);
    expect(own("and on Monday instead?")).toEqual(["monday"]);
    expect(own("und stattdessen am Montag?")).toEqual(["montag"]);
    expect(own("et plutôt lundi ?")).toEqual(["lundi"]);
    expect(own("alors lundi ?")).toEqual(["lundi"]);
    // One word left, folded as its language folds it.
    for (const q of ["entonces el lunes?", "pues el lunes?", "então segunda?"]) expect(own(q), q).toHaveLength(1);
    // Written without accents too; the keyword search still reads them.
    expect(own("et plutot lundi ?")).toEqual(["lundi"]);
    expect(queryTokens("e lunedì invece?")).toContain("invece");
  });

  it("asks for the Monday hours with «e lunedì invece?», also when a passage has the filler; a subject no page has gets nothing of the earlier topic", async () => {
    const hours = passage("hours", "Orari dell'anagrafe: lunedì 8:30-12:30, martedì 8:30-12:30.", { documentId: "doc_registry", title: "Ufficio Anagrafe" });
    const intro = passage("intro", "L'anagrafe rilascia certificati di residenza.", { documentId: "doc_registry", title: "Ufficio Anagrafe" });
    // Passages with the fillers in them.
    const events = [
      passage("concerto", "Il concerto di lunedì è stato spostato: si terrà invece martedì."),
      passage("mercatino", "Se lunedì è festivo, allora il mercatino si sposta."),
    ];
    for (const q of ["e lunedì invece?", "e invece lunedì?", "e lunedì allora?"]) {
      const s = stub({ [q]: events, [`${REGISTRY} ${q}`]: [intro, hours] });
      const r = await turnPassages(s.find, s.findWords, { query: q, question: q, history: history(REGISTRY) });
      // The events of that Monday, of no page of the registry, are left out.
      expect(r.sources.map((x) => x.chunkId), q).toEqual(["hours", "intro"]);
      expect(r.earlierOnly, q).toBe(1);
      // Rewritten («orari lunedì», no subject of its own), the second search still gives the registry's hours after the
      // rewrite's own, also when it finds nothing: they are of the earlier topic's service.
      for (const rewrite of [events, []]) {
        const w = stub({ "orari lunedì": rewrite, [`${REGISTRY} ${q}`]: [intro, hours] });
        const rw = await turnPassages(w.find, w.findWords, { query: "orari lunedì", question: q, history: history(REGISTRY) });
        expect(rw.sources.map((x) => x.chunkId), q).toEqual([...rewrite.map((x) => x.chunkId), "hours"]);
        expect(rw.earlierOnly, q).toBe(0);
      }
    }
    // A subject no page has: nothing of the earlier topic names it, so nothing comes, rewritten or as written.
    for (const [question, rewrite, earlier, found] of [
      ["e gli orari della biblioteca comunale?", "orari biblioteca comunale", REGISTRY, hours],
      ["e il costo del passaporto ordinario?", "costo passaporto ordinario", "quanto costa la carta d'identità?", passage("card", "Il costo della carta d'identità elettronica è di 22,21 euro.")],
    ] as const) {
      const w = stub({ [rewrite]: [], [`${earlier} ${question}`]: [found] });
      expect(await turnPassages(w.find, w.findWords, { query: rewrite, question, history: history(earlier) }), question).toEqual({ sources: [], also: `${earlier} ${question}`, earlierOnly: 0 });
      const s = stub({ [question]: [], [`${earlier} ${question}`]: [found] });
      const r = await turnPassages(s.find, s.findWords, { query: question, question, history: history(earlier) });
      expect(r.sources, question).toEqual([]);
      expect(r.earlierOnly, question).toBe(0);
    }
    // Two words, one of them on the registry's hours only: not more than half, the library's own passages alone.
    const libraryQ = "e gli orari della biblioteca?";
    const library = ["b1", "b2"].map((id) => passage(id, `Orari della biblioteca, servizio ${id}.`, { title: "Biblioteca comunale" }));
    const l = stub({ "orari della biblioteca": library, [`${REGISTRY} ${libraryQ}`]: [hours] });
    const lr = await turnPassages(l.find, l.findWords, { query: "orari della biblioteca", question: libraryQ, history: history(REGISTRY) });
    // «Biblioteca comunale» is a title of one word of its own: nothing, never the registry's hours.
    expect(lr.sources.map((x) => x.chunkId)).toEqual([]);
    // No page has its only word: nothing, as written too (the registry's pages do not name the passport).
    const passport = "e il passaporto?";
    const a = stub({ [passport]: [], [`${REGISTRY} ${passport}`]: [intro, hours] });
    const pa = await turnPassages(a.find, a.findWords, { query: passport, question: passport, history: history(REGISTRY) });
    expect(pa.sources).toEqual([]);
    expect(pa.earlierOnly).toBe(0);
    const b = stub({ passaporto: [], [`${REGISTRY} ${passport}`]: [intro, hours] });
    expect((await turnPassages(b.find, b.findWords, { query: "passaporto", question: passport, history: history(REGISTRY) })).sources).toEqual([]);
    // No words of its own at all: every passage counts as asked for.
    const g = stub({ grazie: [], [`${REGISTRY} grazie`]: [intro, hours] });
    const gr = await turnPassages(g.find, g.findWords, { query: "grazie", question: "grazie", history: history(REGISTRY) });
    expect(gr.sources.map((x) => x.chunkId)).toEqual(["intro", "hours"]);
    expect(gr.earlierOnly).toBe(0);
  });

  it("does not count as the earlier topic's a passage the follow-up's own search found as a copy", async () => {
    const tari = passage("tari", "La TARI si paga in due rate.", { documentId: "doc_tari" });
    const text = "Lo sportello dei tributi riceve su appuntamento.";
    const copy = passage("desk", text, { documentId: "doc_desk" });
    // The follow-up's own search kept another page's copy of the same text, with this one as its copy.
    const kept = passage("home", text, { documentId: "doc_home", copies: [copy] });
    // «e gli orari?» names no subject: it goes on with the topic.
    const s = stub({ "e gli orari?": [tari, kept], [`${REGISTRY} e gli orari?`]: [copy], [REGISTRY]: [copy] });
    const r = await turnPassages(s.find, s.findWords, { query: "e gli orari?", question: "e gli orari?", history: history(REGISTRY) });
    // The waste tax's page is not the registry's.
    expect(r.sources.map((x) => x.chunkId)).toEqual(["desk"]);
    expect(r.earlierOnly).toBe(0);
  });

  it("goes on with the follow-up's own passages when the search with the previous question fails, and logs it", async () => {
    const own = [passage("a", "Lunedì concerto in piazza.")];
    const warned: unknown[][] = [];
    const log = { warn: (...args: unknown[]) => void warned.push(args) } as never;
    const fails = async (): Promise<SourcePassage[]> => Promise.reject(new Error("connection lost"));
    const r = await turnPassages(async () => own, fails, { query: "e lunedì?", question: "e lunedì?", history: history(REGISTRY), log });
    expect(r).toEqual({ sources: own, also: null, earlierOnly: 0 });
    expect(warned).toHaveLength(1);
    expect(JSON.stringify(warned[0])).toContain("connection lost");
    // Its own search failing still fails the turn, as before.
    await expect(turnPassages(fails, async () => own, { query: "e lunedì?", question: "e lunedì?", history: history(REGISTRY), log })).rejects.toThrow("connection lost");
  });

  it("goes on with the follow-up's own passages when either search with the earlier topic fails, and logs it", async () => {
    const tari = [passage("tari", "La TARI si paga in due rate.", { title: "TARI" })];
    const registry = [passage("r1", "Anagrafe: orari e certificati.", { title: "Ufficio Anagrafe" })];
    for (const failing of [REGISTRY, `${REGISTRY} e la TARI?`]) {
      const warned: unknown[][] = [];
      const log = { warn: (...args: unknown[]) => void warned.push(args) } as never;
      const lists: Record<string, SourcePassage[]> = { [`${REGISTRY} e la TARI?`]: registry, [REGISTRY]: registry };
      const findWords = async (q: string) => (q === failing ? Promise.reject(new Error("connection lost")) : lists[q] ?? []);
      const r = await turnPassages(async () => tari, findWords, { query: "e la TARI?", question: "e la TARI?", history: history(REGISTRY), log });
      expect(r, failing).toEqual({ sources: tari, also: null, earlierOnly: 0 });
      expect(warned, failing).toHaveLength(1);
      expect(JSON.stringify(warned[0])).toContain("connection lost");
    }
  });

  it("gives a verified answer for a short follow-up only when its question asks the follow-up's own subject", async () => {
    const CARD = "Quanto costa la carta d'identità elettronica?";
    // The identity card's price, whose answer also names the payment: not an answer about the waste tax.
    const price = passage("price", `${CARD}\n\nCosta 22,21 euro. Si può pagare con PagoPA.`, { documentId: "doc_price", title: CARD, verified: true });
    const card = passage("card", "La carta d'identità elettronica si chiede all'anagrafe.", { documentId: "doc_card", title: "Carta d'identità elettronica" });
    const pay = passage("pay", "La TARI si paga con l'avviso PagoPA.", { documentId: "doc_tari", title: "TARI" });
    const TARI = "Posso pagare la TARI con PagoPA?";
    // Its own search finds the price by its answer's words, and the waste tax page: a subject of its own.
    const s = stub({ [TARI]: [price, pay], [`${CARD} ${TARI}`]: [price, pay, card], [CARD]: [price, card] });
    expect((await turnPassages(s.find, s.findWords, { query: TARI, question: TARI, history: history(CARD) })).sources.map((x) => x.chunkId)).toEqual(["pay"]);
    // No page of its own: nothing of the identity card names the waste tax, and the price does not ask about it.
    const t = stub({ [TARI]: [price], [`${CARD} ${TARI}`]: [price, card], [CARD]: [price, card] });
    expect((await turnPassages(t.find, t.findWords, { query: TARI, question: TARI, history: history(CARD) })).sources).toEqual([]);
    // «Dove?» and «e quella?» name no subject: the identity card's page, not its price again.
    for (const q of ["Dove?", "e quella?"]) {
      const u = stub({ [q]: [], [`${CARD} ${q}`]: [price, card] });
      expect((await turnPassages(u.find, u.findWords, { query: q, question: q, history: history(CARD) })).sources.map((x) => x.chunkId), q).toEqual(["card"]);
    }
    // A verified answer that names the follow-up's subject only in its answer does not ask it.
    const passport = passage("passport", `${CARD}\n\nCosta 22,21 euro; il passaporto si chiede in Questura.`, { documentId: "doc_price", title: CARD, verified: true });
    const passportPage = passage("passportPage", "Il passaporto si chiede in Questura.", { documentId: "doc_passport", title: "Passaporto" });
    const w = stub({ "e il passaporto?": [passport, passportPage], [`${CARD} e il passaporto?`]: [passport, card], [CARD]: [passport, card] });
    // «Passaporto» is a title of one word: no service unless written in capitals, so nothing; never the card's answer.
    expect((await turnPassages(w.find, w.findWords, { query: "e il passaporto?", question: "e il passaporto?", history: history(CARD) })).sources.map((x) => x.chunkId)).toEqual([]);
    const caps = stub({ "e il PASSAPORTO?": [passport, passportPage], [`${CARD} e il PASSAPORTO?`]: [passport, card], [CARD]: [passport, card] });
    expect((await turnPassages(caps.find, caps.findWords, { query: "e il PASSAPORTO?", question: "e il PASSAPORTO?", history: history(CARD) })).sources.map((x) => x.chunkId)).toEqual(["passportPage"]);
    // A verified answer asked by the follow-up's own subject is given.
    const tariAnswer = passage("tariv", "Come pago la TARI?\n\nCon l'avviso PagoPA inviato a casa.", { documentId: "doc_tariv", title: "Come pago la TARI?", verified: true });
    const v = stub({ "e la TARI?": [tariAnswer, pay], [`${REGISTRY} e la TARI?`]: [tariAnswer], [REGISTRY]: [] });
    expect((await turnPassages(v.find, v.findWords, { query: "e la TARI?", question: "e la TARI?", history: history(REGISTRY) })).sources.map((x) => x.chunkId)).toEqual(["tariv", "pay"]);
  });

  it("never takes «tari» for «tariffa»: the identity card's tariff answer is no answer about paying the waste tax", async () => {
    const CARD = "Quanto costa la carta d'identità elettronica?";
    const TARI = "Posso pagare la TARI con PagoPA?";
    const tariff = passage("tariff", "Qual è la tariffa della carta d'identità elettronica?\n\nCosta 22 euro. Si può pagare con PagoPA.", { documentId: "doc_tariff", title: "Qual è la tariffa della carta d'identità elettronica?", verified: true });
    const tari = passage("tari", "La TARI si paga con l'avviso PagoPA inviato a casa, online o allo sportello.", { documentId: "doc_tari", title: "TARI - Tassa sui rifiuti" });
    // The tariff answer first in every search.
    const s = stub({ [TARI]: [tariff, tari], [`${CARD} ${TARI}`]: [tariff, tari], [CARD]: [tariff] });
    const r = await turnPassages(s.find, s.findWords, { query: TARI, question: TARI, history: history(CARD) });
    expect(r.sources.map((x) => x.chunkId)).toEqual(["tari"]);
    // Rewritten only in its punctuation, the same.
    const c = stub({ "Posso pagare la TARI con PagoPA": [tariff, tari], [`${CARD} ${TARI}`]: [tariff, tari], [CARD]: [tariff] });
    expect((await turnPassages(c.find, c.findWords, { query: "Posso pagare la TARI con PagoPA", question: TARI, history: history(CARD) })).sources.map((x) => x.chunkId)).toEqual(["tari"]);
    // The same kind of thing asked («costa», «tariffa»): still no «tari» in «tariffa».
    const COST = "E quanto costa la TARI?";
    const d = stub({ [COST]: [tariff, tari], [`${CARD} ${COST}`]: [tariff, tari], [CARD]: [tariff] });
    expect((await turnPassages(d.find, d.findWords, { query: COST, question: COST, history: history(CARD) })).sources.map((x) => x.chunkId)).toEqual(["tari"]);
    // The word test itself: whole words, accents and word forms, never a prefix or a part.
    expect([sameWord("tari", "tariffa", "it"), sameWord("tariffa", "tari", "it"), sameWord("carta", "cartaceo", "it")]).toEqual([false, false, false]);
    expect([sameWord("identita", "identità", "it"), sameWord("certificati", "certificato", "it"), sameWord("passports", "passport", "en"), sameWord("TARI".toLowerCase(), "tari", null)]).toEqual([true, true, true, true]);
    // Singular and plural, and a compound that ends in the word, without a language; never another word that differs in
    // its last vowel or two short words.
    for (const [a, b] of [["passports", "passport"], ["mense", "mensa"], ["farmacie", "farmacia"], ["banche", "banca"], ["cities", "city"], ["schulmensa", "mensa"]]) {
      expect([sameWord(a!, b!, null), sameWord(b!, a!, null)], `${a} ${b}`).toEqual([true, true]);
    }
    for (const [a, b] of [["banca", "banco"], ["posta", "posto"], ["tassa", "tasso"], ["porta", "porto"], ["pasta", "pasto"], ["corso", "corsa"], ["posta", "proposta"], ["rata", "rate"], ["tari", "taro"], ["cie", "cielo"]]) {
      expect([sameWord(a!, b!, null), sameWord(b!, a!, null)], `${a} ${b}`).toEqual([false, false]);
    }
  });

  it("leaves the earlier service only for a page titled by what the follow-up names; other new words say more about what it asks", async () => {
    const PARKING = "Come si chiede il permesso di sosta per residenti?";
    const parking = passage("parking", "Il permesso costa 30 euro l'anno. Si chiede all'ufficio mobilità in piazza Esempio 2.", { documentId: "doc_parking", title: "Permesso di sosta per residenti" });
    const gym = passage("gym", "L'abbonamento costa 20 euro al mese. Le domande entro il 30 giugno.", { documentId: "doc_gym", title: "Palestra comunale" });
    const turn = async (previous: string, question: string, own: SourcePassage[], found: SourcePassage[]) => {
      const s = stub({ [question]: own, [`${previous} ${question}`]: found, [previous]: found });
      return (await turnPassages(s.find, s.findWords, { query: question, question, history: history(previous) })).sources.map((x) => x.chunkId);
    };
    // Words that name no thing (a verb, a pronoun, «last»): the service's page, never the gym its own search found.
    const asked = { it: PARKING, en: "How do I get a resident parking permit?", de: "Wie beantrage ich einen Parkausweis für Anwohner?", fr: "Comment demander la carte de stationnement résident ?" };
    for (const [question, previous] of [["Dove devo andare?", asked.it], ["Where do I go?", asked.en], ["Wo muss ich hin?", asked.de], ["Wie viel zahlt man im Jahr?", asked.de], ["Jusqu'à quand puis-je l'inscrire ?", asked.fr], ["What's the last day to apply?", asked.en]]) {
      // In another language than the page too: the earlier search found that one page, so it is the service's.
      expect(await turn(previous!, question!, [gym], [parking]), question).toEqual(["parking"]);
    }
    // An ordinal says which one of what it asks: the service's page.
    for (const question of ["E l'ultimo giorno?", "Qual è la prima data?"]) expect(await turn(PARKING, question, [gym], [parking]), question).toEqual(["parking"]);
    // Not even a page titled by such a word, when the earlier topic's page has it: the parking permit's office.
    const office = passage("office", "Per il permesso bisogna andare all'ufficio mobilità.", { documentId: "doc_parking", title: "Permesso di sosta per residenti" });
    const walk = passage("walk", "Andare a piedi fa bene.", { documentId: "doc_walk", title: "Andare a piedi" });
    expect(await turn(PARKING, "Dove devo andare?", [walk], [office])).toEqual(["office"]);
    // A thing it names (after an article or a preposition) with no page titled by it: nothing, never the identity card.
    const CARD = "Quanto costa la carta d'identità elettronica?";
    const card = passage("card", "La carta d'identità elettronica costa 22,21 euro e si paga allo sportello.", { documentId: "doc_card", title: "Carta d'identità elettronica" });
    for (const question of ["Posso pagare la TARI con PagoPA?", "How much is the passport fee?", "Quanto costa il passaporto?", "Kann ich die Müllgebühr online zahlen?"]) {
      expect(await turn(CARD, question, [], [card]), question).toEqual([]);
    }
    // With a page titled by it: that page, as a first question gets it.
    const tari = passage("tari", "La TARI si paga con l'avviso PagoPA.", { documentId: "doc_tari", title: "TARI" });
    expect(await turn(CARD, "Posso pagare la TARI con PagoPA?", [tari], [card])).toEqual(["tari"]);
    // Leaving, a verified answer comes only when its question asks mostly what it names: never the answer for a shop in
    // the old town its own search also found.
    const shopFaq = passage("shopFaq", "Come si paga la TARI del negozio nel centro storico?\n\nCon l'avviso PagoPA.", { documentId: "doc_shopfaq", title: "Come si paga la TARI del negozio nel centro storico?", verified: true });
    expect(await turn(CARD, "E la TARI?", [tari, shopFaq], [card])).toEqual(["tari"]);
    // A fee word another service's answer and page have, and the nursery's pages not: nothing of the music school.
    const NURSERY = "Iscrizione all'asilo nido";
    const nursery = passage("nursery", "La retta va da 100 a 400 euro al mese.", { documentId: "doc_nursery", title: "Asilo nido comunale" });
    const musicFaq = passage("musicFaq", "What is the music school tuition?\n\n60 euros a month.", { documentId: "doc_musicfaq", title: "What is the music school tuition?", verified: true });
    const musicPage = passage("musicPage", "The tuition is 60 euros a month.", { documentId: "doc_music", title: "Music school" });
    expect(await turn(NURSERY, "And the tuition?", [musicFaq, musicPage], [nursery])).toEqual([]);
    // A verified answer that asks only what it names is enough: «E le mense?» with the canteen's answer.
    const canteen = passage("canteen", "Mensa scolastica\n\nLa mensa è aperta ai bambini.", { documentId: "doc_canteen", title: "Mensa scolastica", verified: true });
    expect(await turn(PARKING, "E le mense?", [canteen], [parking])).toEqual(["canteen"]);
    // Who it is for names them without an article too: the service's passages that name them, or nothing.
    const disabled = passage("disabled", "Per i disabili il permesso è gratuito.", { documentId: "doc_parking", title: "Permesso di sosta per residenti", heading: "Disabili" });
    expect(await turn(PARKING, "Quanto pagano i disabili?", [gym], [disabled, parking])).toEqual(["disabled"]);
  });

  it("keeps a verified answer's own words apart from the search's prefixes, and reads accents and word forms as the quotes do", async () => {
    const CARD = "Quanto costa la carta d'identità elettronica?";
    const price = passage("price", `${CARD}\n\nCosta 22,21 euro.`, { documentId: "doc_price", title: CARD, verified: true });
    const s = stub({ "E l'identita?": [price], [`${CARD} E l'identita?`]: [price] });
    expect((await turnPassages(s.find, s.findWords, { query: "E l'identita?", question: "E l'identita?", history: history(CARD) })).sources.map((x) => x.chunkId)).toEqual(["price"]);
    const canteen = passage("canteen", "Mensa scolastica\n\nLa mensa è aperta ai bambini delle scuole comunali.", { documentId: "doc_canteenv", title: "Mensa scolastica", verified: true });
    const t = stub({ "E le mense?": [canteen], [`${REGISTRY} E le mense?`]: [canteen] });
    expect((await turnPassages(t.find, t.findWords, { query: "E le mense?", question: "E le mense?", history: history(REGISTRY) })).sources.map((x) => x.chunkId)).toEqual(["canteen"]);
    const meals = passage("meals", "School meals price\n\nA meal costs 5 euros.", { documentId: "doc_meals", title: "School meals price", verified: true });
    const u = stub({ "And the prices?": [meals], ["School meals And the prices?"]: [meals] });
    expect((await turnPassages(u.find, u.findWords, { query: "And the prices?", question: "And the prices?", history: history("School meals") })).sources.map((x) => x.chunkId)).toEqual(["meals"]);
  });

  it("gives a follow-up that asks about the topic the topic's verified answer for the same kind of thing, never another subject's or another kind's", async () => {
    const card = passage("card", "Quanto costa la carta d'identità elettronica?\n\nCosta 22,21 euro.", { documentId: "doc_card", title: "Quanto costa la carta d'identità elettronica?", verified: true });
    for (const [previous, q, question, other] of [
      ["Mensa scolastica", "E quanto costa?", "Quanto costa la mensa scolastica?", "E gli orari?"],
      ["Mensa scolastica", "E gli orari?", "Orari mensa scolastica", "E quanto costa?"],
      ["Mensa scolastica", "E i documenti?", "Documenti mensa scolastica", "E gli orari?"],
      ["School meals", "And the price?", "School meals price", "And the hours?"],
      ["School meals", "And the hours?", "School meals hours", "And the documents?"],
      ["School meals", "And the documents?", "School meals documents", "And the price?"],
    ] as const) {
      const faq = passage("faq", `${question}\n\nRisposta.`, { documentId: "doc_faq", title: question, verified: true });
      // The service's answer, the only one found for it, and the identity card's price found by its words too.
      const s = stub({ [q]: [card, faq], [`${previous} ${q}`]: [card, faq] });
      const r = await turnPassages(s.find, s.findWords, { query: q, question: q, history: history(previous) });
      expect(r.sources.map((x) => x.chunkId), q).toEqual(["faq"]);
      // Asked for another kind of thing, the same answer does not come.
      const t = stub({ [other]: [faq], [`${previous} ${other}`]: [faq] });
      expect((await turnPassages(t.find, t.findWords, { query: other, question: other, history: history(previous) })).sources, `${q} / ${other}`).toEqual([]);
    }
    // Naming the service again for another kind of thing: the price answer is no answer about the hours.
    const tariPrice = passage("tariPrice", "Quanto costa la TARI?\n\nDipende dalla superficie.", { documentId: "doc_tariPrice", title: "Quanto costa la TARI?", verified: true });
    const u = stub({ "E gli orari TARI?": [tariPrice], ["Agevolazioni TARI E gli orari TARI?"]: [tariPrice], ["Agevolazioni TARI"]: [tariPrice] });
    expect((await turnPassages(u.find, u.findWords, { query: "E gli orari TARI?", question: "E gli orari TARI?", history: history("Agevolazioni TARI") })).sources).toEqual([]);
  });

  it("judges verified answers the same when a search with the earlier topic fails", async () => {
    const CARD = "Quanto costa la carta d'identità elettronica?";
    const TARI = "Posso pagare la TARI con PagoPA?";
    const where = passage("where", "Dove pagare con PagoPA per la CIE?\n\nAllo sportello o online.", { documentId: "doc_where", title: "Dove pagare con PagoPA per la CIE?", verified: true });
    const tari = passage("tari", "La TARI si paga con l'avviso PagoPA.", { documentId: "doc_tari", title: "TARI - Tassa sui rifiuti" });
    for (const failing of [`${CARD} ${TARI}`, CARD]) {
      const asked: string[] = [];
      const find = async (q: string) => (asked.push(`own:${q}`), q === TARI ? [where, tari].map((x, i) => ({ ...x, index: i + 1 })) : []);
      const findWords = async (q: string) => {
        asked.push(`words:${q}`);
        if (q === failing) throw new Error("down");
        return [];
      };
      const warnings: string[] = [];
      const r = await turnPassages(find, findWords, { query: TARI, question: TARI, history: history(CARD), log: { warn: (_o: unknown, m: string) => void warnings.push(m) } as never });
      expect(r.sources.map((x) => x.chunkId), failing).toEqual(["tari"]);
      expect(r.sources[0]!.index, failing).toBe(1);
      expect(warnings, failing).toHaveLength(1);
    }
  });

  it("after a rewrite that names another subject, takes from the earlier topic only passages that name it", async () => {
    const q = "E lunedì?";
    const registry = passage("registry", "Lunedì aperto dalle 8:30 alle 12:30.", { documentId: "doc_registry", title: "Ufficio Anagrafe", heading: "Orari" });
    const library = passage("library", "Lunedì chiusa.", { documentId: "doc_library", title: "Biblioteca comunale", heading: "Orari biblioteca" });
    // A verified answer about the registry's documents that names the hours too: the second search never gives it.
    const papers = passage("papers", "Quali documenti servono all'anagrafe?\n\nUn documento d'identità. Orari: lunedì dalle 8:30.", { documentId: "doc_papers", title: "Quali documenti servono all'anagrafe?", verified: true });
    for (const own of [[registry], []]) {
      const s = stub({ "Orari anagrafe lunedì": own, [`Orari biblioteca ${q}`]: [library, papers] });
      const r = await turnPassages(s.find, s.findWords, { query: "Orari anagrafe lunedì", question: q, history: history("Orari biblioteca") });
      expect(r.sources.map((x) => [x.chunkId, x.index])).toEqual(own.map((x, i) => [x.chunkId, i + 1]));
    }
  });

  it("never leaves the earlier service for what a condition names («con», «se»): the service's pages, never the other page", async () => {
    const TARI_Q = "Come si paga la TARI?";
    const tari = passage("tari", "La TARI si paga con l'avviso PagoPA in due rate.", { documentId: "doc_tari", title: "TARI - Tassa sui rifiuti" });
    const credit = passage("credit", "Con la carta di credito si pagano online i servizi del Comune.", { documentId: "doc_credit", title: "Carta di credito: pagamenti online" });
    for (const q of ["E con la carta di credito?", "E se pago con la carta di credito?"]) {
      const s = stub({ [q]: [credit], [`${TARI_Q} ${q}`]: [tari], [TARI_Q]: [tari] });
      const r = await turnPassages(s.find, s.findWords, { query: q, question: q, history: history(TARI_Q) });
      expect(r.sources.map((x) => x.chunkId), q).toEqual(["tari"]);
    }
    // A plural the word forms do not fold («Rezepte» for «Rezept») still names the title.
    const RECIPES = "Ermäßigungen der Müllgebühr";
    const recipes = passage("recipes", "Unter den Gerichten: Carbonara und Lasagne.", { documentId: "doc_recipes", title: "Rezepte vom Stadtfest" });
    const w = stub({ "Rezept Carbonara": [recipes], [`${RECIPES} Und für die Carbonara?`]: [], [RECIPES]: [] });
    const rw = await turnPassages(w.find, w.findWords, { query: "Rezept Carbonara", question: "Und für die Carbonara?", history: history(RECIPES) });
    expect(rw.sources.map((x) => x.chunkId)).toEqual(["recipes"]);
  });

  it("gives of the earlier service, for a thing it names, the passages about it, not one that mentions it further on", async () => {
    const TARI_Q = "Come si paga la TARI?";
    const title = "TARI - Tassa sui rifiuti";
    const about = passage("compost", "Sconto del 20% per chi fa il compostaggio domestico.", { documentId: "doc_tari", title, heading: "Compostaggio" });
    const mention = passage("pay", "La TARI si paga in due rate. Chi fa il compostaggio lo dichiara una volta.", { documentId: "doc_tari", title, heading: "Pagamento" });
    const s = stub({ "E il compostaggio?": [], [`${TARI_Q} E il compostaggio?`]: [about, mention], [TARI_Q]: [about, mention] });
    const r = await turnPassages(s.find, s.findWords, { query: "E il compostaggio?", question: "E il compostaggio?", history: history(TARI_Q) });
    expect(r.sources.map((x) => x.chunkId)).toEqual(["compost"]);
  });

  it("takes from the earlier topic for a follow-up with a subject only its passages that name it, whatever the quote floor", async () => {
    const PREVIOUS = "Agevolazioni TARI";
    const reductions = passage("reductions", "Riduzione del 30% per i pensionati che vivono da soli.", { documentId: "doc_reductions", title: "Agevolazioni TARI" });
    const other = passage("other", "Riduzione per il compostaggio domestico.", { documentId: "doc_reductions", title: "Agevolazioni TARI", heading: "Compostaggio" });
    const recipes = passage("recipes", "Tra i piatti della festa: carbonara e amatriciana.", { documentId: "doc_recipes", title: "Carbonara" });
    // A recipe question: the recipe page its own search found, its title naming the dish; nothing of the waste tax.
    const s = stub({ "E la carbonara?": [recipes], [`${PREVIOUS} E la carbonara?`]: [reductions, other], [PREVIOUS]: [reductions, other] });
    const r = await turnPassages(s.find, s.findWords, { query: "E la carbonara?", question: "E la carbonara?", history: history(PREVIOUS) });
    // «Carbonara» is a title of one word: no service unless written in capitals, so nothing of the waste tax.
    expect(r.sources.map((x) => x.chunkId)).toEqual([]);
    // A page of another topic that names the dish only in its text is no sign that the follow-up leaves the waste tax:
    // nothing (never the waste tax's pages).
    const fair = passage("fair", "Tra i piatti della festa: carbonara e amatriciana.", { documentId: "doc_fair", title: "Sagra d'estate" });
    const f = stub({ "E la carbonara?": [fair], [`${PREVIOUS} E la carbonara?`]: [reductions, other], [PREVIOUS]: [reductions, other] });
    expect((await turnPassages(f.find, f.findWords, { query: "E la carbonara?", question: "E la carbonara?", history: history(PREVIOUS) })).sources).toEqual([]);
    // Nothing of its own: nothing at all.
    const t = stub({ [`${PREVIOUS} E la carbonara?`]: [reductions, other], [PREVIOUS]: [reductions, other] });
    expect((await turnPassages(t.find, t.findWords, { query: "E la carbonara?", question: "E la carbonara?", history: history(PREVIOUS) })).sources).toEqual([]);
    // Pensioners say only who it is for: the reduction for them (its page is of the waste tax and names them); the
    // pensioners' association its own search found is no page of the waste tax.
    const club = passage("club", "Associazione Pensionati: attività e sede.", { documentId: "doc_club", title: "Associazione Pensionati" });
    const u = stub({ "E per i pensionati?": [club], [`${PREVIOUS} E per i pensionati?`]: [reductions, other], [PREVIOUS]: [reductions, other] });
    const pr = await turnPassages(u.find, u.findWords, { query: "E per i pensionati?", question: "E per i pensionati?", history: history(PREVIOUS) });
    expect(pr.sources.map((x) => x.chunkId)).toEqual(["reductions"]);
    // With a model too: a passage names them, so no context of the service besides.
    const pm = await turnPassages(u.find, u.findWords, { query: "E per i pensionati?", question: "E per i pensionati?", history: history(PREVIOUS), forModel: true });
    expect(pm.sources.map((x) => x.chunkId)).toEqual(["reductions"]);
    // A page of another service that names them, which only the search with the earlier question finds: not taken,
    // as written or rewritten only in its punctuation.
    const circle = passage("circle", "Il circolo dei pensionati organizza gite.", { documentId: "doc_circle", title: "Circolo ricreativo" });
    for (const query of ["E per i pensionati?", "E per i pensionati"]) {
      const w = stub({ [`${PREVIOUS} E per i pensionati?`]: [reductions, circle, other], [PREVIOUS]: [reductions, other] });
      const got = await turnPassages(w.find, w.findWords, { query, question: "E per i pensionati?", history: history(PREVIOUS) });
      expect(got.sources.map((x) => x.chunkId), query).toEqual(["reductions"]);
    }
  });

  it("gives a model the earlier service's pages as context for a follow-up that only says who it is for, and quotes them never", async () => {
    const PREVIOUS = "Agevolazioni TARI";
    const reductions = passage("reductions", "Riduzione del 30% per i pensionati che vivono da soli.", { documentId: "doc_reductions", title: "Agevolazioni TARI" });
    const other = passage("other", "Riduzione per il compostaggio domestico.", { documentId: "doc_reductions", title: "Agevolazioni TARI", heading: "Compostaggio" });
    // The service's own verified answer about how to ask for them: no answer about foreigners, never in its place.
    const howTo = passage("howTo", "Agevolazioni TARI: come si chiedono?\n\nCon il modulo online.", { documentId: "doc_howto", title: "Agevolazioni TARI: come si chiedono?", verified: true });
    // A page of another service the search with the earlier question finds too: not the service's page.
    const lamp = passage("lamp", "Domanda di luce votiva al cimitero.", { documentId: "doc_lamp", title: "Luce votiva" });
    const ask = (question: string, own: SourcePassage[], forModel: boolean) => {
      // The lamp page is in the earlier question's own search too: still no page of the waste tax.
      const s = stub({ [question]: own, [`${PREVIOUS} ${question}`]: [reductions, lamp, howTo, other], [PREVIOUS]: [reductions, lamp, other] });
      return turnPassages(s.find, s.findWords, { query: question, question, history: history(PREVIOUS), forModel });
    };
    const shown = (r: { sources: SourcePassage[] }) => r.sources.map((x) => `${x.chunkId}${x.context ? " (context)" : ""}`);
    // Pages of other services that name foreigners, and pages of nothing: none of them for an answer that only quotes.
    const desks = ["a", "b"].map((k) => passage(`desk_${k}`, `Lo sportello ${k} aiuta i cittadini stranieri.`, { documentId: `doc_desk_${k}`, title: `Sportello ${k}` }));
    for (const question of ["E per gli stranieri?", "E gli stranieri?", "Anche per gli stranieri?"]) {
      for (const own of [[], desks]) {
        expect(shown(await ask(question, own, false)), question).toEqual([]);
        // A model gets the waste tax's pages, as context: it says what they say, or that they do not say.
        const m = await ask(question, own, true);
        expect([shown(m), m.earlierOnly], question).toEqual([["reductions (context)", "other (context)"], 2]);
      }
    }
    // When the model fails and the answer only quotes them, at any floor: nothing.
    const m = await ask("E per gli stranieri?", [], true);
    expect(quotedPassages({ sources: m.sources, question: "E per gli stranieri?", quotesQuery: quotesQueryOf(m, "E per gli stranieri?", "E per gli stranieri?"), quotesFloor: 0 })).toEqual([]);
    // Another thing with no page of its own («e per il passaporto?», «e per la carbonara?»): nothing, with a model
    // too (the waste tax's pages would answer for another thing); never another service's.
    for (const question of ["E per il passaporto?", "E per la carbonara?", "E il passaporto?"]) {
      for (const forModel of [false, true]) expect(shown(await ask(question, [], forModel)), question).toEqual([]);
    }
    // «per» further on is no narrowing: «Posso pagare la TARI per il negozio?» after the identity card is the waste tax.
    const CARD = "Quanto costa la carta d'identità elettronica?";
    const SHOP = "Posso pagare la TARI per il negozio?";
    const card = passage("card", "La carta d'identità elettronica costa 22,21 euro.", { documentId: "doc_card", title: "Carta d'identità elettronica" });
    const tari = passage("tari", "La TARI si paga con l'avviso PagoPA.", { documentId: "doc_tari", title: "TARI - Tassa sui rifiuti" });
    const t = stub({ [SHOP]: [tari], [`${CARD} ${SHOP}`]: [card, tari], [CARD]: [card] });
    // «TARI» in capitals is a name only when it is all the follow-up names; here it names the shop too, and the title
    // «TARI - Tassa sui rifiuti» has one word of its own: nothing, never the identity card.
    expect((await turnPassages(t.find, t.findWords, { query: SHOP, question: SHOP, history: history(CARD), forModel: true })).sources.map((x) => x.chunkId)).toEqual([]);
    // In English and German too.
    const waste = passage("waste", "Reductions for families.", { documentId: "doc_waste", title: "Waste tax reductions" });
    for (const [question, context] of [
      ["And for students?", ["waste (context)"]],
      ["What about students?", ["waste (context)"]],
      ["And for the passport?", []],
    ] as const) {
      const e = stub({ [`Waste tax reductions ${question}`]: [waste], ["Waste tax reductions"]: [waste] });
      expect(shown(await turnPassages(e.find, e.findWords, { query: question, question, history: history("Waste tax reductions") })), question).toEqual([]);
      expect(shown(await turnPassages(e.find, e.findWords, { query: question, question, history: history("Waste tax reductions"), forModel: true })), question).toEqual(context);
    }
    const id = passage("id", "Der Personalausweis kostet 37 Euro.", { documentId: "doc_id", title: "Personalausweis" });
    const g = stub({ ["Was kostet der Personalausweis? Und für den Reisepass?"]: [id], ["Was kostet der Personalausweis?"]: [id] });
    for (const forModel of [false, true]) {
      expect(shown(await turnPassages(g.find, g.findWords, { query: "Und für den Reisepass?", question: "Und für den Reisepass?", history: history("Was kostet der Personalausweis?"), forModel }))).toEqual([]);
    }
  });

  it("goes on with the earlier topic for a follow-up that asks about it: cost, hours, online, a deadline, in another language", async () => {
    const CANTEEN = "Iscrizione mensa scolastica";
    const page = { documentId: "doc_canteen", title: "Mensa scolastica" };
    const cost = passage("cost", "Costo 5 euro a pasto.", page);
    const hours = passage("hours", "Apertura dello sportello dalle 9 alle 12.", { ...page, documentId: "doc_canteen_office" });
    const online = passage("online", "La domanda si presenta online.", { ...page, documentId: "doc_canteen_form" });
    const deadline = passage("deadline", "Le iscrizioni si chiudono il 30 giugno.", { ...page, documentId: "doc_canteen_dates" });
    // The identity card's price, which «costa» finds alone: a verified answer about another subject.
    const price = passage("price", "Quanto costa la carta d'identità elettronica?\n\nCosta 22,21 euro.", { documentId: "doc_price", title: "Quanto costa la carta d'identità elettronica?", verified: true });
    for (const [q, want] of [
      ["E quanto costa?", "cost"],
      ["E gli orari?", "hours"],
      ["Posso farla online?", "online"],
      ["Posso richiederla online?", "online"],
      ["Entro quando?", "deadline"],
      ["And the price?", "cost"],
    ] as const) {
      const s = stub({ [q]: q === "E quanto costa?" ? [price] : [], [`${CANTEEN} ${q}`]: [cost, hours, online, deadline, price] });
      const r = await turnPassages(s.find, s.findWords, { query: q, question: q, history: history(CANTEEN) });
      expect(r.sources.map((x) => x.chunkId), q).toContain(want);
      expect(r.sources.some((x) => x.verified), q).toBe(false);
      expect(r.also, q).toBe(`${CANTEEN} ${q}`);
      // It names no subject: the earlier topic alone is not searched.
      expect(s.asked, q).not.toContain(`words:${CANTEEN}`);
    }
  });

  it("takes a changed rewrite for the topic: its own passages first, never a verified answer from the earlier topic", async () => {
    const PREVIOUS = "Orari anagrafe";
    const q = "E invece lunedì per favore? Grazie";
    const registry = passage("registry", "Anagrafe: lunedì aperta dalle 8:30 alle 12:30.", { title: "Ufficio Anagrafe" });
    const library = passage("library", "Orari della biblioteca?\n\nIl lunedì la biblioteca è chiusa.", { title: "Orari della biblioteca?", verified: true });
    for (const found of [[], [library]]) {
      const s = stub({ "orari anagrafe lunedì": [registry], [`${PREVIOUS} ${q}`]: found, [PREVIOUS]: [library, registry] });
      const r = await turnPassages(s.find, s.findWords, { query: "orari anagrafe lunedì", question: q, history: history(PREVIOUS) });
      expect(r.sources.map((x) => x.chunkId)).toEqual(["registry"]);
      expect(s.asked).not.toContain(`words:${PREVIOUS}`);
    }
  });

  it("searches with the questions of the earlier topic back to the one that named it, at most three", () => {
    const CARD = "Come si chiede la carta d'identità elettronica?";
    expect(withPreviousQuestion("E dove si paga?", history(CARD, "E quanto costa?"))).toBe(`${CARD} E quanto costa? E dove si paga?`);
    // A question with a subject of its own starts the topic again.
    expect(withPreviousQuestion("e quanto costa?", history(CARD, "e la TARI?"))).toBe("e la TARI? e quanto costa?");
    expect(withPreviousQuestion("e il sabato?", history(CARD, "e quanto costa?", "e gli orari?", "dove?"))).toBe("e quanto costa? e gli orari? dove? e il sabato?");
  });

  it("goes on with the earlier service for the common phrasings, payment places and question words, and gives its own verified answers only", async () => {
    const CANTEEN = "Iscrizione alla mensa scolastica";
    const page = passage("page", "La mensa scolastica: un pasto 5 euro, sportello in via Roma.", { documentId: "doc_canteen", title: "Mensa scolastica" });
    const unrelated = passage("pool", "Piscina comunale: ingresso 6 euro.", { documentId: "doc_pool", title: "Piscina comunale" });
    // Each asks only about the canteen: its page, never the pool its own search found.
    for (const q of ["And how much does it cost?", "Dove si trova?", "Quanto viene?", "E quanto costa al mese?", "¿Y cuánto cuesta?", "Et combien ça coûte ?", "Und wie teuer ist das?", "Geht das online?"]) {
      const s = stub({ [q]: [unrelated], [`${CANTEEN} ${q}`]: [page] });
      const r = await turnPassages(s.find, s.findWords, { query: q, question: q, history: history(CANTEEN) });
      expect(r.sources.map((x) => x.chunkId), q).toEqual(["page"]);
    }
    // The canteen's own answers: a price answer for what to pay, a place answer for «Dove?».
    const price = passage("price", "Quanto costa la mensa scolastica?\n\nUn pasto costa 5 euro.", { documentId: "doc_price", title: "Quanto costa la mensa scolastica?", verified: true });
    const where = passage("where", "Dove si trova la mensa scolastica?\n\nIn via Roma 1.", { documentId: "doc_where", title: "Dove si trova la mensa scolastica?", verified: true });
    // Another canteen (one word of three asked), and an answer that names no service.
    const staff = passage("staff", "Quanto costa la mensa aziendale dell'ospedale?\n\nIl pasto costa 3 euro.", { documentId: "doc_staff", title: "Quanto costa la mensa aziendale dell'ospedale?", verified: true });
    for (const [q, want] of [
      ["E quanto si paga?", "price"],
      ["Dove?", "where"],
      ["E quanto costa?", "price"],
    ] as const) {
      const s = stub({ [q]: [staff, price, where], [`${CANTEEN} ${q}`]: [page, staff, price, where] });
      const r = await turnPassages(s.find, s.findWords, { query: q, question: q, history: history(CANTEEN) });
      expect(r.sources.filter((x) => x.verified).map((x) => x.chunkId), q).toEqual([want]);
    }
    const child = passage("child", "Quanto costa per mio figlio?\n\nDipende dal servizio.", { documentId: "doc_child", title: "Quanto costa per mio figlio?", verified: true });
    const c = stub({ "E quanto costa?": [child], ["Come iscrivo mio figlio alla mensa? E quanto costa?"]: [page] });
    const cr = await turnPassages(c.find, c.findWords, { query: "E quanto costa?", question: "E quanto costa?", history: history("Come iscrivo mio figlio alla mensa?") });
    expect(cr.sources.map((x) => x.chunkId)).toEqual(["page"]);
    // A payment place asks how to pay: the waste tax's page, never the food bank's answer.
    const waste = passage("waste", "The waste tax is paid with the notice sent home.", { documentId: "doc_waste", title: "Waste tax" });
    const food = passage("food", "How does the food bank work?\n\nParcels on Tuesdays.", { documentId: "doc_food", title: "How does the food bank work?", verified: true });
    const b = stub({ "And at the bank?": [food], ["How do I pay the waste tax? And at the bank?"]: [waste], ["How do I pay the waste tax?"]: [waste] });
    const br = await turnPassages(b.find, b.findWords, { query: "And at the bank?", question: "And at the bank?", history: history("How do I pay the waste tax?") });
    expect(br.sources.map((x) => x.chunkId)).toEqual(["waste"]);
    // Reductions are what is asked, not the service: the bus pass for pensioners is no answer about the waste tax's.
    const compost = passage("compost", "Riduzione per il compostaggio domestico.", { documentId: "doc_tari", title: "Agevolazioni TARI" });
    const bus = passage("bus", "Agevolazioni per i pensionati sul trasporto pubblico?\n\nAbbonamento ridotto.", { documentId: "doc_bus", title: "Agevolazioni per i pensionati sul trasporto pubblico?", verified: true });
    const t = stub({ "E per i pensionati?": [bus], ["Agevolazioni TARI E per i pensionati?"]: [compost, bus], ["Agevolazioni TARI"]: [compost] });
    for (const forModel of [false, true]) {
      const tr = await turnPassages(t.find, t.findWords, { query: "E per i pensionati?", question: "E per i pensionati?", history: history("Agevolazioni TARI"), forModel });
      expect(tr.sources.map((x) => `${x.chunkId}${x.context ? " (context)" : ""}`)).toEqual(forModel ? ["compost (context)"] : []);
    }
    // The service is what the title naming most of the earlier subject names («tari», not «casa» of another page),
    // never a section heading of the site's template («Presa in carico»).
    const tariPage = passage("tariPage", "La TARI si paga in due rate.", { documentId: "doc_taripage", title: "TARI" });
    const homes = passage("homes", "Bando per le case popolari.", { documentId: "doc_homes", title: "Casa popolare" });
    const second = stub({ ["Come pago la TARI della seconda casa? E quanto costa?"]: [tariPage, homes] });
    const sr = await turnPassages(second.find, second.findWords, { query: "E quanto costa?", question: "E quanto costa?", history: history("Come pago la TARI della seconda casa?") });
    expect(sr.sources.map((x) => x.chunkId)).toEqual(["tariPage"]);
    const fines = passage("fines", "La multa si paga entro 60 giorni.", { documentId: "doc_fines", title: "Multe" });
    const social = passage("social", "Entro 10 giorni.", { documentId: "doc_social", title: "Trasporto sociale", heading: "Presa in carico" });
    const f = stub({ ["Come pago una multa presa in paese? Entro quando?"]: [social, fines] });
    const fr = await turnPassages(f.find, f.findWords, { query: "Entro quando?", question: "Entro quando?", history: history("Come pago una multa presa in paese?") });
    expect(fr.sources.map((x) => x.chunkId)).toEqual(["fines"]);
    // No title names the earlier service: the model gets the earlier topic's own pages as context, never others.
    const HOUSING = "Come faccio a chiedere una casa popolare?";
    const housing = passage("housing", "Bando per gli alloggi di edilizia pubblica.", { documentId: "doc_housing", title: "Alloggi ERP" });
    const desk2 = passage("desk2", "Sportello unico per gli stranieri.", { documentId: "doc_desk2", title: "Sportello immigrazione" });
    const h = stub({ [`${HOUSING} e per gli stranieri?`]: [desk2, housing], [HOUSING]: [housing] });
    for (const forModel of [false, true]) {
      const hr = await turnPassages(h.find, h.findWords, { query: "e per gli stranieri?", question: "e per gli stranieri?", history: history(HOUSING), forModel });
      expect(hr.sources.map((x) => `${x.chunkId}${x.context ? " (context)" : ""}`)).toEqual(forModel ? ["housing (context)"] : []);
    }
    // A subject of its own all asked: its verified answer, of the earlier service or not («E la TARI?» after the registry).
    const desk = passage("desk", "Lo sportello TARI riceve all'anagrafe.", { title: "Ufficio Anagrafe", heading: "Sportello TARI" });
    const tariFaq = passage("tariFaq", "Come si paga la TARI?\n\nCon l'avviso PagoPA.", { documentId: "doc_tarifaq", title: "Come si paga la TARI?", verified: true });
    const d = stub({ "e la TARI?": [tariFaq], [`${REGISTRY} e la TARI?`]: [desk], [REGISTRY]: [desk] });
    const dr = await turnPassages(d.find, d.findWords, { query: "e la TARI?", question: "e la TARI?", history: history(REGISTRY) });
    // The waste tax's verified answer asks only what the follow-up names and names no registry: not the registry's.
    expect(dr.sources.map((x) => x.chunkId)).toEqual(["desk"]);
    // A section of the earlier topic's own page titled by it is no other service, though the passage the earlier
    // question found there does not name it: the registry's TARI desk and the registry's passages that name it.
    const office = { documentId: "doc_registry", title: "Ufficio Anagrafe" };
    const deskOf = passage("deskOf", "Lo sportello TARI riceve all'anagrafe.", { ...office, heading: "Sportello TARI" });
    const intro = passage("intro", "L'anagrafe apre alle 8:30.", office);
    const deskHours = passage("deskHours", "All'anagrafe lo sportello TARI apre il lunedì.", office);
    const o = stub({ "e la TARI?": [deskOf], [`${REGISTRY} e la TARI?`]: [intro, deskHours], [REGISTRY]: [intro] });
    const or = await turnPassages(o.find, o.findWords, { query: "e la TARI?", question: "e la TARI?", history: history(REGISTRY) });
    // The passage that names the TARI desk only in its text is left out: only the section titled by it.
    expect(or.sources.map((x) => x.chunkId).sort()).toEqual(["deskOf"]);
  });

  it("leaves out of the earlier topic a question answered with the «nothing found» text, in any language", () => {
    const CARD = "Quanto costa la carta d'identità elettronica?";
    const turns = (nothing: string): TextTurn[] => [
      { role: "user", content: CARD },
      { role: "assistant", content: "Costa 22,21 euro." },
      { role: "user", content: "E la carbonara?" },
      { role: "assistant", content: nothing },
    ];
    for (const language of ["it", "en", "de"]) expect(withPreviousQuestion("E quanto costa?", turns(messages(language).extractiveNothing)), language).toBe(`${CARD} E quanto costa?`);
    // Answered: it is the topic.
    expect(withPreviousQuestion("E quanto costa?", turns("La carbonara si fa con il guanciale."))).toBe("E la carbonara? E quanto costa?");
  });

  it("leaves out a question answered with a public administration's «nothing found» text too (1.0.55), in each form of address", () => {
    const CARD = "Quanto costa la carta d'identità elettronica?";
    const turns = (nothing: string): TextTurn[] => [
      { role: "user", content: CARD },
      { role: "assistant", content: "Costa 22,21 euro." },
      { role: "user", content: "E la carbonara?" },
      { role: "assistant", content: nothing },
    ];
    // Every language has a wording of its own for a public administration.
    expect(messages("it", "formal", "public").extractiveNothing).not.toBe(messages("it", "formal", "general").extractiveNothing);
    for (const language of ["it", "en", "ro"]) {
      for (const form of ["default", "formal"] as const) {
        expect(withPreviousQuestion("E quanto costa?", turns(messages(language, form, "public").extractiveNothing)), `${language} ${form}`).toBe(`${CARD} E quanto costa?`);
      }
    }
  });

  it("leaves out a question answered with an earlier version's «nothing found» text, kept in a conversation begun before the upgrade", () => {
    const CARD = "Quanto costa la carta d'identità elettronica?";
    const now = new Set(LANGUAGES.flatMap((l) => (["general", "public"] as const).map((sector) => messages(l, undefined, sector).extractiveNothing)));
    expect(EARLIER_NOTHING.length).toBeGreaterThan(0);
    for (const nothing of EARLIER_NOTHING) {
      expect(now.has(nothing), nothing).toBe(false);
      const turns: TextTurn[] = [{ role: "user", content: CARD }, { role: "assistant", content: "Costa 22,21 euro." }, { role: "user", content: "E la carbonara?" }, { role: "assistant", content: nothing }];
      expect(withPreviousQuestion("E quanto costa?", turns), nothing).toBe(`${CARD} E quanto costa?`);
    }
  });

  it("gives a changed rewrite its own verified answers whose question it asks, never another service's", async () => {
    const CANTEEN = "Iscrizione alla mensa scolastica";
    const short = passage("short", "Quanto costa la mensa?\n\nUn pasto costa 4,50 euro.", { documentId: "doc_short", title: "Quanto costa la mensa?", verified: true });
    const pool = passage("pool", "Quanto costa il servizio della piscina comunale?\n\nL'ingresso costa 6 euro.", { documentId: "doc_pool", title: "Quanto costa il servizio della piscina comunale?", verified: true });
    const card = passage("card", "Quanto costa la carta d'identità elettronica?\n\nCosta 22,21 euro.", { documentId: "doc_card", title: "Quanto costa la carta d'identità elettronica?", verified: true });
    const page = passage("page", "Il servizio di mensa scolastica si paga a pasto.", { documentId: "doc_canteen", title: "Mensa scolastica" });
    // Another canteen: one word of three asked.
    const staff = passage("staff", "Quanto costa la mensa aziendale dell'ospedale?\n\nIl pasto costa 3 euro.", { documentId: "doc_staff", title: "Quanto costa la mensa aziendale dell'ospedale?", verified: true });
    for (const rewrite of ["Quanto costa il servizio di mensa scolastica comunale?", "Quanto si paga la mensa scolastica?", "Costo mensa scolastica"]) {
      for (const found of [[page], null]) {
        const s = stub({ [rewrite]: [pool, short, staff, card, page], [`${CANTEEN} E quanto costa?`]: found ?? [] });
        const findWords = found ? s.findWords : () => Promise.reject(new Error("down"));
        const r = await turnPassages(s.find, findWords, { query: rewrite, question: "E quanto costa?", history: history(CANTEEN) });
        expect(r.sources.map((x) => [x.chunkId, x.index]), rewrite).toEqual([["short", 1], ["page", 2]]);
      }
    }
  });

  it("judges quotes against a rewrite alone, and against the previous question too for a question as written", () => {
    const also = `${REGISTRY} e la biblioteca?`;
    expect(quotesQueryOf({ also }, "biblioteca comunale", "e la biblioteca?")).toBe("biblioteca comunale");
    expect(quotesQueryOf({ also }, "e la biblioteca?", "e la biblioteca?")).toBe(also);
    expect(quotesQueryOf({ also: null }, "e la biblioteca?", "e la biblioteca?")).toBe("e la biblioteca?");
    expect(quotesQueryOf(null, "orari?", "orari?")).toBe("orari?");
    // A rewrite that changed only case, accents or punctuation is the question as written.
    expect(quotesQueryOf({ also }, "E la Biblioteca", "e la biblioteca?")).toBe(also);
  });
});

/** A model that records what it was given and cites its first passage (or none, see `cites`). */
class Recorder implements ChatModel {
  readonly id = "recorder";
  readonly provider = "test";
  readonly model = "recorder";
  requests: ChatRequest[] = [];
  /** Whether it cites its first passage, or says it does not know. */
  cites = true;
  /** Its rewrite of each follow-up, when an assistant has query rewriting on (not recorded in `requests`). */
  rewrites: Record<string, string> = {};
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    const latest = /^You rewrite the user's latest message/.test(req.system ?? "") ? /Latest message: (.*)$/s.exec(req.question)?.[1] : undefined;
    if (latest !== undefined) {
      yield { type: "text", text: this.rewrites[latest] ?? latest };
      yield { type: "usage", inputTokens: 1, outputTokens: 1 };
      return;
    }
    this.requests.push(req);
    yield { type: "text", text: req.sources.length && this.cites ? "Ecco [1]." : "Non lo so." };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

/** Synthetic pages: a registry office with its hours, a waste tax, and events that name Monday twice. */
const EVENTS = ["Concerto di Natale", "Mercatino solidale", "Mostra di presepi", "Cinema all'aperto", "Coro dei bambini", "Tombola di quartiere", "Corsa podistica", "Lettura in biblioteca"];
const PAGES = [
  {
    title: "Ufficio Anagrafe",
    url: `${ORIGIN}/anagrafe`,
    content:
      "L'Ufficio Anagrafe rilascia i certificati di residenza e di stato di famiglia e la carta d'identità elettronica, su appuntamento.\n\n" +
      "Orari di apertura dello sportello: lunedì 8:30-12:30 e 14:30-16:30; martedì 8:30-12:30; mercoledì chiuso; giovedì 8:30-12:30; venerdì 8:30-12:30; sabato 9:00-12:00 solo su appuntamento.",
  },
  {
    title: "TARI - Tassa sui rifiuti",
    url: `${ORIGIN}/tari`,
    content: "La TARI si paga in due rate, a giugno e a dicembre, con il modello F24 inviato a casa. Le riduzioni per il compostaggio domestico si chiedono entro il 31 gennaio.",
  },
  ...EVENTS.map((title, i) => ({
    title,
    url: `${ORIGIN}/eventi/${i + 1}`,
    content: `Lunedì ${14 + i} dicembre: ${title.toLowerCase()} in piazza Garibaldi, ingresso libero. Si replica lunedì prossimo.`,
  })),
];

describe.skipIf(!DB)("short follow-ups (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;
  let sourceId: string;
  let assistantId: string;
  let widgetId: string;
  const model = new Recorder();

  const req = (method: string, path: string, o: { token?: string; body?: unknown } = {}) =>
    app.request(path, {
      method,
      headers: { origin: ORIGIN, ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...(o.body !== undefined ? { "content-type": "application/json" } : {}) },
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }), status);
  /** One conversation on a widget, each question answered in turn: the passages given and what was searched, per question. */
  const converseOn = async (widget: string, ...questions: string[]) => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId: widget, anonymousId: `follow-ups-${Math.random().toString(36).slice(2)}-abcdefghijklmnop` } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const out: { sources: SourcePassage[]; searched: string | null; unanswered: boolean | null }[] = [];
    for (const content of questions) {
      const before = model.requests.length;
      const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content } }), 202);
      for (const end = Date.now() + 60_000; Date.now() < end; ) {
        const run = await json(req("GET", `/v1/runs/${r.run.id}`, { token }));
        if (run.status !== "queued" && run.status !== "running") break;
        await new Promise((ok) => setTimeout(ok, 20));
      }
      expect(model.requests.length).toBe(before + 1);
      const [row] = await sql<{ retrieval_query: string | null; unanswered: boolean | null }[]>`SELECT retrieval_query, unanswered FROM runs WHERE id = ${r.run.id}`;
      out.push({ sources: model.requests.at(-1)!.sources, searched: row!.retrieval_query, unanswered: row!.unanswered });
    }
    return out;
  };
  const converse = (...questions: string[]) => converseOn(widgetId, ...questions);
  /** The keyword search for one text, as a first question gets it. */
  const alone = (query: string) => retrieve(sql, { embeddings: null }, s.log, { tenantId, sourceIds: [sourceId], access: ["public"], query });
  const ids = (list: SourcePassage[]) => list.map((x) => x.chunkId);
  /** The passages the console's preview gives the model for one question after `earlier`. */
  const preview = async (question: string, earlier: TextTurn[]) => {
    await json(req("POST", "/v1/admin/assistants/preview", { token: adminKey, body: { assistantId, question, history: earlier } }), 200);
    return model.requests.at(-1)!.sources;
  };
  const mondayHours = (x: SourcePassage) => x.title === "Ufficio Anagrafe" && x.content.includes("lunedì 8:30-12:30");

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(model, ["recorder"]);
    models.register(new ExtractiveChat(), ["quotes"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    sourceId = (await admin("POST", "/sources", { name: "Comune", type: "manual" }, 201)).id;
    for (const page of PAGES) await admin("PUT", `/sources/${sourceId}/documents`, page, 200);
    assistantId = (
      await admin(
        "POST",
        "/assistants",
        { name: "Comune", modelAlias: "recorder", sourceIds: [sourceId], followUps: false, queryRewrite: false, agenticSearch: false, guardrails: { moderation: false, promptInjection: false } },
        201,
      )
    ).id;
    widgetId = (await admin("POST", "/widgets", { assistantId, name: "Comune", allowedOrigins: [ORIGIN] }, 201)).widget.id;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("finds the registry's Monday hours for «e lunedì?» after a question about the registry", async () => {
    // Alone, "lunedì" finds the events first and not the registry's hours.
    expect((await alone("e lunedì?")).some(mondayHours)).toBe(false);
    const [first, next] = await converse(REGISTRY, "e lunedì?");
    expect(first!.sources.some(mondayHours)).toBe(true);
    expect(first!.searched).toBe(REGISTRY);
    expect(mondayHours(next!.sources[0]!)).toBe(true);
    expect(next!.sources.map((x) => x.index)).toEqual(next!.sources.map((_, i) => i + 1));
    // The events the follow-up finds alone fill the other places.
    expect(next!.sources.filter((x) => EVENTS.includes(x.title))).toHaveLength(next!.sources.length - 1);
    expect(next!.searched).toBe(`e lunedì? | ${REGISTRY} e lunedì?`);
    // A word no page has does not lose them.
    const [, instead] = await converse(REGISTRY, "e lunedì invece?");
    expect(mondayHours(instead!.sources[0]!)).toBe(true);
  });

  /** «e la TARI?» after the registry names a subject of its own: the passages it finds alone, nothing of the registry. */
  const tariFirst = async (sources: SourcePassage[]) => {
    const own = ids(await alone("e la TARI?"));
    expect(own.length).toBeGreaterThan(0);
    expect(sources[0]!.title).toBe("TARI - Tassa sui rifiuti");
    expect(ids(sources)).toEqual(own);
  };

  it("searches a short question that names a subject of its own as a first question", async () => {
    const [, next] = await converse(REGISTRY, "e la TARI?");
    await tariFirst(next!.sources);
    expect(next!.searched).toBe("e la TARI?");
  });

  it("searches a first question and a long follow-up as before", async () => {
    const [first] = await converse("orari?");
    expect(ids(first!.sources)).toEqual(ids(await alone("orari?")));
    expect(first!.searched).toBe("orari?");
    const long = "a che ora apre l'ufficio tributi per pagare la TARI?";
    const [, next] = await converse(REGISTRY, long);
    expect(ids(next!.sources)).toEqual(ids(await alone(long)));
    expect(next!.searched).toBe(long);
  });

  it("gives the console's preview (one answer without a conversation) the same passages", async () => {
    const monday = await preview("e lunedì?", history(REGISTRY));
    expect(mondayHours(monday[0]!)).toBe(true);
    // The history as a run reads it: two questions in a row (no answer between them) are one, with both their words.
    const twice: TextTurn[] = [{ role: "user", content: REGISTRY }, { role: "user", content: "grazie" }];
    expect(mondayHours((await preview("e lunedì?", twice))[0]!)).toBe(true);
    await tariFirst(await preview("e la TARI?", history(REGISTRY)));
    expect(ids(await preview("orari?", []))).toEqual(ids(await alone("orari?")));
  });

  it("searches the previous question by words only: no embeddings model or reranker is called for it", async () => {
    const EVENTS_Q = "che eventi ci sono in piazza lunedì?";
    const embedded: string[] = [];
    const reranked: string[] = [];
    const embeddings: EmbeddingModel = { id: "toy", model: "toy", embed: async (texts) => (embedded.push(...texts), texts.map(() => [])) };
    const reranker: Reranker = { id: "order", model: "order", rerank: async (query, docs) => (reranked.push(query), docs.map((_, i) => i)) };
    const m = s.models as unknown as { embeddings: EmbeddingModel | null; reranker: Reranker | null };
    m.embeddings = embeddings;
    m.reranker = reranker;
    try {
      await converse(REGISTRY, "e lunedì?");
      await preview("e lunedì?", history(REGISTRY));
      // A follow-up with a subject: the earlier topic is searched alone too.
      await converse(REGISTRY, "e la TARI?");
      await preview("e la TARI?", history(REGISTRY));
      await converse(EVENTS_Q, "e la TARI?");
      await preview("e la TARI?", history(EVENTS_Q));
    } finally {
      m.embeddings = null;
      m.reranker = null;
    }
    // The follow-up's own search used both, in the widget and in the preview; the searches with the earlier topic
    // neither (the registry's question only as the first question of each conversation).
    expect(embedded.filter((x) => x === "e lunedì?")).toHaveLength(2);
    expect(embedded.filter((x) => x === "e la TARI?")).toHaveLength(4);
    expect(embedded.filter((x) => x === REGISTRY)).toHaveLength(2);
    // An earlier question with many pages (the events): the reranker orders them once, for the widget's first
    // question; never for the words-only search of the follow-up, in the widget or in the preview.
    expect(embedded.filter((x) => x === EVENTS_Q)).toHaveLength(1);
    expect([...reranked].sort()).toEqual(["e lunedì?", "e lunedì?", EVENTS_Q].sort());
    for (const x of [...embedded, ...reranked]) expect(x).not.toContain(`${REGISTRY} e`);
  });

  it("counts a short follow-up that got only the earlier topic, and cites none of it, as a question without an answer", async () => {
    // No page names a passport: alone it finds nothing, and the registry's pages do not name it either.
    expect(await alone("e il passaporto?")).toEqual([]);
    try {
      model.cites = false;
      // Nor do the registry's pages go to the model for it (they would answer for the identity card): counted.
      const [, passport] = await converse(REGISTRY, "e il passaporto?");
      expect(passport!.sources).toEqual([]);
      expect(passport!.unanswered).toBe(true);
      // The Monday hours hold the follow-up's word: found for it, so not counted (the model did not search again).
      const [, monday] = await converse(REGISTRY, "e lunedì?");
      expect(monday!.unanswered).toBe(false);
      // A word of thanks gets only the earlier topic, uncited, but asks nothing: never counted.
      const [, thanks] = await converse(REGISTRY, "perfetto");
      expect(thanks!.sources.every((x) => x.title === "Ufficio Anagrafe")).toBe(true);
      expect(thanks!.unanswered).toBe(false);
      // Without the rewrite, a follow-up that asks about the topic for something no page has gets only the earlier
      // topic, uncited: counted.
      const [, form] = await converse(REGISTRY, "e il modulo?");
      expect(form!.sources.length).toBeGreaterThan(0);
      expect(form!.sources.every((x) => x.title === "Ufficio Anagrafe")).toBe(true);
      expect(form!.unanswered).toBe(true);
      // A subject no page has, with one word the registry's hours share: none of the registry's pages.
      const [, library] = await converse(REGISTRY, "e gli orari della biblioteca comunale?");
      expect(library!.sources).toEqual([]);
      expect(library!.unanswered).toBe(true);
    } finally {
      model.cites = true;
    }
    // An answer from the earlier topic that cites it is an answer.
    const [, cited] = await converse(REGISTRY, "e il modulo?");
    expect(cited!.unanswered).toBe(false);
  });

  it("with the model's rewrite on, gives the model the rewrite's own verified answer of the service, never another service's", async () => {
    const pages = (await admin("POST", "/sources", { name: "Mensa", type: "manual" }, 201)).id as string;
    await admin("PUT", `/sources/${pages}/documents`, { title: "Iscrizione alla mensa scolastica", url: `${ORIGIN}/mensa`, content: "La domanda di iscrizione alla mensa scolastica si presenta online entro il 30 giugno." }, 200);
    const answers = (await admin("POST", "/sources", { name: "Risposte mensa", type: "answers" }, 201)).id as string;
    // The service's short answer, and another service's that shares «costa», «servizio» and «comunale».
    await admin("PUT", `/sources/${answers}/answers`, { question: "Quanto costa la mensa?", answer: "Un pasto costa 4,50 euro." }, 200);
    await admin("PUT", `/sources/${answers}/answers`, { question: "Quanto costa il servizio della piscina comunale?", answer: "L'ingresso costa 6 euro." }, 200);
    const id = (
      await admin(
        "POST",
        "/assistants",
        { name: "Comune (riscrittura)", modelAlias: "recorder", sourceIds: [pages, answers], followUps: false, queryRewrite: true, agenticSearch: false, guardrails: { moderation: false, promptInjection: false } },
        201,
      )
    ).id as string;
    const widget = (await admin("POST", "/widgets", { assistantId: id, name: "Comune (riscrittura)", allowedOrigins: [ORIGIN] }, 201)).widget.id as string;
    const CANTEEN = "Iscrizione alla mensa scolastica";
    const REWRITE = "Quanto costa il servizio di mensa scolastica comunale?";
    const verifiedOf = (list: SourcePassage[]) => list.filter((x) => x.verified).map((x) => x.title);
    model.rewrites = { "E quanto costa?": REWRITE };
    try {
      // Alone, the rewrite finds both answers.
      const first = await retrieve(sql, { embeddings: null }, s.log, { tenantId, sourceIds: [pages, answers], access: ["public"], query: REWRITE });
      expect(verifiedOf(first).sort()).toEqual(["Quanto costa il servizio della piscina comunale?", "Quanto costa la mensa?"]);
      const [, cost] = await converseOn(widget, CANTEEN, "E quanto costa?");
      expect(cost!.searched).toContain(REWRITE);
      expect(verifiedOf(cost!.sources)).toEqual(["Quanto costa la mensa?"]);
      await admin("POST", "/assistants/preview", { assistantId: id, question: "E quanto costa?", history: history(CANTEEN) }, 200);
      expect(verifiedOf(model.requests.at(-1)!.sources)).toEqual(["Quanto costa la mensa?"]);
    } finally {
      model.rewrites = {};
    }
  });

  // Many conversations in the preview and in the widget: more time than one question.
  it("in answers that only quote, gives a verified answer only when the follow-up asks its subject, and goes on with the topic for one that asks about it", async () => {
    const pages = (await admin("POST", "/sources", { name: "Servizi", type: "manual" }, 201)).id as string;
    for (const page of [
      { title: "Carta d'identità elettronica", content: "La carta d'identità elettronica si chiede all'Ufficio Anagrafe su appuntamento, con una fototessera. Il pagamento si fa allo sportello." },
      { title: "TARI - Tassa sui rifiuti", content: "La TARI si paga in due rate con l'avviso PagoPA inviato a casa: si può pagare online, in banca, alle poste o dal tabaccaio." },
      { title: "Iscrizione alla mensa scolastica", content: "## Costi\n\nCosto 5 euro a pasto.\n\n## Sportello\n\nApertura dalle 9 alle 12.\n\n## Come fare\n\nLa domanda si presenta online." },
    ]) await admin("PUT", `/sources/${pages}/documents`, { ...page, url: `${ORIGIN}/${page.title.length}` }, 200);
    const answers = (await admin("POST", "/sources", { name: "Risposte", type: "answers" }, 201)).id as string;
    // The identity card's price, whose answer also names the payment, and the waste tax's own answer.
    await admin("PUT", `/sources/${answers}/answers`, { question: "Quanto costa la carta d'identità elettronica?", answer: "La carta d'identità elettronica costa 22,21 euro. Si può pagare con PagoPA." }, 200);
    await admin("PUT", `/sources/${answers}/answers`, { question: "Come pago la TARI?\nCome si paga la tassa sui rifiuti?", answer: "La TARI si paga con l'avviso PagoPA inviato a casa, entro il 16 giugno e il 16 dicembre." }, 200);
    /** An assistant that only quotes (an extractive alias, floor 0.25) over the pages and `answers`, and its widget. */
    const quotesOver = async (name: string, answersSource?: string) => {
      const id = (
        await admin(
          "POST",
          "/assistants",
          {
            name,
            modelAlias: "quotes",
            mainLanguage: "it",
            sourceIds: answersSource ? [pages, answersSource] : [pages],
            followUps: false,
            queryRewrite: false,
            agenticSearch: false,
            guardrails: { moderation: false, promptInjection: false },
            style: { quotesMinRelevance: 0.25 },
          },
          201,
        )
      ).id as string;
      const widget = (await admin("POST", "/widgets", { assistantId: id, name, allowedOrigins: [ORIGIN] }, 201)).widget.id as string;
      return { id, widget };
    };
    type Said = { answer: string; verified: boolean; cited: string[] };
    /** The console's preview, one answer after another with the conversation so far. */
    const previewOf = (assistantId: string) => async (...questions: string[]) => {
      const said: Said[] = [];
      const turns: TextTurn[] = [];
      for (const question of questions) {
        const r = await admin("POST", "/assistants/preview", { assistantId, question, history: turns }, 200);
        const citations = r.citations as { title: string; verified?: boolean }[];
        said.push({ answer: r.answer, verified: citations.some((c) => c.verified), cited: citations.map((c) => `${c.verified ? "verified:" : ""}${c.title}`) });
        turns.push({ role: "user", content: question }, { role: "assistant", content: r.answer });
      }
      return said;
    };
    /** A widget conversation. */
    const widgetOf = (widget: string) => async (...questions: string[]) => {
      const token = (await json(req("POST", "/v1/sessions", { body: { widgetId: widget, anonymousId: `quotes-${Math.random().toString(36).slice(2)}-abcdefghijklmnop` } }), 201)).token as string;
      const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
      const said: Said[] = [];
      for (const content of questions) {
        const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content } }), 202);
        for (const end = Date.now() + 60_000; Date.now() < end; ) {
          const run = await json(req("GET", `/v1/runs/${r.run.id}`, { token }));
          if (run.status !== "queued" && run.status !== "running") break;
          await new Promise((ok) => setTimeout(ok, 20));
        }
        const list = (await json(req("GET", `/v1/conversations/${conv}/messages`, { token }))).items as { role: string; content: string; citations?: { title: string; verified?: boolean }[] }[];
        const last = list.filter((m) => m.role === "assistant").at(-1)!;
        const citations = last.citations ?? [];
        said.push({ answer: last.content, verified: citations.some((c) => c.verified), cited: citations.map((c) => `${c.verified ? "verified:" : ""}${c.title}`) });
      }
      return said;
    };
    const NOTHING = messages("it").extractiveNothing;
    const CARD = "Quanto costa la carta d'identità elettronica?";
    const TAX = "Posso pagare la TARI con PagoPA?";
    const RECIPE = "Qual è la ricetta della carbonara?";

    // With the waste tax's own answer: the price, then the waste tax's verified answer, never the price; then a recipe:
    // nothing, and no citation.
    const quotes = await quotesOver("Comune (citazioni)", answers);
    const inPreview = previewOf(quotes.id);
    for (const said of [await inPreview(CARD, TAX, RECIPE), await widgetOf(quotes.widget)(CARD, TAX, RECIPE)]) {
      expect(said[0]!.answer).toContain("22,21 euro");
      expect(said[0]!.cited).toEqual([`verified:${CARD}`]);
      expect(said[1]!.answer).toContain("16 giugno");
      expect(said[1]!.answer).not.toContain("22,21");
      expect(said[1]!.cited).toContain("verified:Come pago la TARI?");
      expect(said[1]!.cited.filter((c) => c.startsWith("verified:"))).toEqual(["verified:Come pago la TARI?"]);
      expect(said[2]!.answer).toBe(NOTHING);
      expect(said[2]!.cited).toEqual([]);
    }
    // Without it, and with the identity card's «tariffa» answer that names the payment: the waste tax page, never the
    // tariff (no «tari» in «tariffa»). The canteen's own price answer for «E quanto costa?» after the canteen, never
    // the identity card's; not for its hours.
    const other = (await admin("POST", "/sources", { name: "Altre risposte", type: "answers" }, 201)).id as string;
    await admin("PUT", `/sources/${other}/answers`, { question: "Qual è la tariffa della carta d'identità elettronica?", answer: "Costa 22 euro. Si può pagare con PagoPA." }, 200);
    await admin("PUT", `/sources/${other}/answers`, { question: "Quanto costa la mensa scolastica?", answer: "Un pasto costa 4,50 euro." }, 200);
    await admin("PUT", `/sources/${other}/answers`, { question: CARD, answer: "La carta d'identità elettronica costa 22,21 euro. Si può pagare con PagoPA." }, 200);
    const tariff = await quotesOver("Comune (tariffa)", other);
    for (const said of [await previewOf(tariff.id)("Qual è la tariffa della carta d'identità elettronica?", TAX, RECIPE), await widgetOf(tariff.widget)("Qual è la tariffa della carta d'identità elettronica?", TAX, RECIPE)]) {
      expect(said[0]!.cited).toEqual(["verified:Qual è la tariffa della carta d'identità elettronica?"]);
      expect(said[1]!.answer).toContain("La TARI si paga in due rate");
      expect(said[1]!.answer).not.toContain("22 euro");
      expect(said[1]!.cited).toEqual(["TARI - Tassa sui rifiuti"]);
      expect(said[2]!.answer).toBe(NOTHING);
      expect(said[2]!.cited).toEqual([]);
    }
    const [, canteenCost] = await previewOf(tariff.id)("Iscrizione alla mensa scolastica", "E quanto costa?");
    expect(canteenCost!.answer).toContain("4,50 euro");
    expect(canteenCost!.cited).toEqual(["verified:Quanto costa la mensa scolastica?"]);
    const [, canteenHours] = await previewOf(tariff.id)("Iscrizione alla mensa scolastica", "E gli orari?");
    expect(canteenHours!.answer).toContain("Apertura dalle 9");
    expect(canteenHours!.verified).toBe(false);
    // «Dove?» names nothing: not the price again.
    const [, where] = await inPreview(CARD, "Dove?");
    expect(where!.answer).not.toContain("22,21");
    expect(where!.verified).toBe(false);
    // Questions about the school canteen's cost, hours and form: its page, as before, never the identity card's price.
    for (const [question, text] of [
      ["E quanto costa?", "Costo 5 euro"],
      ["E gli orari?", "Apertura dalle 9"],
      ["Posso farla online?", "si presenta online"],
      ["And the price?", "Costo 5 euro"],
    ] as const) {
      const [, said] = await inPreview("Iscrizione alla mensa scolastica", question);
      expect(said!.answer, question).toContain(text);
      expect(said!.answer, question).not.toContain("22,21");
    }
    // Three turns over the pages alone: each answer about the identity card, the last about where to pay it.
    const pagesOnly = await quotesOver("Comune (pagine)");
    const [how, cost, pay] = await previewOf(pagesOnly.id)("Come si chiede la carta d'identità elettronica?", "E quanto costa?", "E dove si paga?");
    for (const said of [how, cost, pay]) {
      expect(said!.answer).toContain("si chiede all'Ufficio Anagrafe");
      expect(said!.cited).toEqual(["Carta d'identità elettronica"]);
    }
    expect(pay!.answer).toContain("Il pagamento si fa allo sportello");
  }, 60_000);
});
