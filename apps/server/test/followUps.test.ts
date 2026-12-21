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
import { foldLanguage, queryParts, queryTokens } from "../src/knowledge/tokenize.js";
import { createLogger } from "../src/lib/log.js";
import { ExtractiveChat } from "../src/models/extractive.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { Reranker } from "../src/models/rerank.js";
import type { ChatChunk, ChatModel, ChatRequest, EmbeddingModel, SourcePassage, TextTurn } from "../src/models/types.js";
import { quotesQueryOf, turnPassages, withPreviousQuestion } from "../src/runs/assist.js";
import { messages } from "../src/i18n/messages.js";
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

  it("puts the earlier topic's passages with the follow-up's words first, then the two searches in turn, each passage once", async () => {
    const hours = passage("hours", "Orari dell'anagrafe: lunedì 8:30-12:30, martedì 8:30-12:30.", { documentId: "doc_registry" });
    const intro = passage("intro", "L'anagrafe rilascia certificati di residenza.", { documentId: "doc_registry" });
    const events = ["concerto", "mercatino", "mostra", "cinema", "coro", "tombola"].map((x) => passage(x, `Lunedì ${x} in piazza, lunedì sera.`));
    // The previous question alone finds the registry's page: its Monday hours hold the follow-up's word.
    const s = stub({ "e lunedì?": events, [`${REGISTRY} e lunedì?`]: [intro, hours, events[0]!], [REGISTRY]: [intro, hours] });
    const r = await turnPassages(s.find, s.findWords, { query: "e lunedì?", question: "e lunedì?", history: history(REGISTRY) });
    expect(s.asked).toEqual(["own:e lunedì?", `words:${REGISTRY} e lunedì?`, `words:${REGISTRY}`]);
    expect(r.also).toBe(`${REGISTRY} e lunedì?`);
    // The registry's introduction lacks "lunedì": after them, in turn with the follow-up's own. The event both searches found comes once.
    expect(r.sources.map((x) => x.chunkId)).toEqual(["hours", "concerto", "intro", "mercatino", "mostra", "cinema"]);
    expect(r.sources.map((x) => x.index)).toEqual([1, 2, 3, 4, 5, 6]);
    // Only the introduction comes from the earlier topic alone.
    expect(r.earlierOnly).toBe(1);
  });

  it("takes a follow-up whose words no passage of the earlier topic holds as a new topic: its own passages only, also when it finds none", async () => {
    const tari = [passage("tari1", "La TARI si paga in due rate."), passage("tari2", "Riduzioni TARI per il compostaggio.")];
    const registry = ["r1", "r2", "r3", "r4"].map((id) => passage(id, `Anagrafe, sportello ${id}: orari e certificati.`));
    const s = stub({ "e la TARI?": tari, [`${REGISTRY} e la TARI?`]: registry, [REGISTRY]: registry });
    const r = await turnPassages(s.find, s.findWords, { query: "e la TARI?", question: "e la TARI?", history: history(REGISTRY) });
    expect(r).toEqual({ sources: tari.map((x, i) => ({ ...x, index: i + 1 })), also: null, earlierOnly: 0 });
    // "chiederla" is in no page: nothing, not the earlier topic's passages.
    const canteen = ["m1", "m2", "m3", "m4"].map((id) => passage(id, `Iscrizione alla mensa scolastica, passo ${id}.`));
    const t = stub({ "iscrizione mensa scolastica e chi può chiederla?": canteen, "iscrizione mensa scolastica": canteen });
    const u = await turnPassages(t.find, t.findWords, { query: "e chi può chiederla?", question: "e chi può chiederla?", history: history("iscrizione mensa scolastica") });
    expect(u).toEqual({ sources: [], also: null, earlierOnly: 0 });
    // A verified answer to the previous question is never given for a new one, nor its page: the identity card's
    // price is not an answer about paying the waste tax.
    const CARD = "Quanto costa la carta d'identità elettronica?";
    const price = passage("price", `${CARD}\n\nLa carta d'identità elettronica costa 22,21 euro.`, { documentId: "doc_price", title: CARD, verified: true });
    const card = passage("card", "La carta d'identità elettronica si chiede all'anagrafe. Il pagamento si fa allo sportello.", { documentId: "doc_card" });
    const pay = passage("pay", "La TARI si paga con l'avviso PagoPA: si può pagare online.", { documentId: "doc_tari" });
    const TARI = "Posso pagare la TARI con PagoPA?";
    const v = stub({ [TARI]: [pay], [`${CARD} ${TARI}`]: [price, pay, card], [CARD]: [price, card] });
    expect(await turnPassages(v.find, v.findWords, { query: TARI, question: TARI, history: history(CARD) })).toEqual({ sources: [{ ...pay, index: 1 }], also: null, earlierOnly: 0 });
    // Rewritten by a model, the same.
    const w = stub({ "previsioni del meteo": [], [`${REGISTRY} e il meteo?`]: registry, [REGISTRY]: registry });
    const meteo = await turnPassages(w.find, w.findWords, { query: "previsioni del meteo", question: "e il meteo?", history: history(REGISTRY) });
    expect(meteo).toEqual({ sources: [], also: null, earlierOnly: 0 });
    // A passage of the earlier topic with the follow-up's words: it goes on with the topic, that passage first (the
    // registry's search finds the waste tax desk's hours). Rewritten, without the earlier topic's other passages.
    const desk = passage("tari3", "Sportello TARI: orari dell'anagrafe.");
    const x = stub({ "tari": tari, [`${REGISTRY} e la TARI?`]: [...registry, desk], [REGISTRY]: [...registry, desk] });
    const rewritten = await turnPassages(x.find, x.findWords, { query: "tari", question: "e la TARI?", history: history(REGISTRY) });
    expect(rewritten.sources.map((y) => y.chunkId)).toEqual(["tari3", "tari1", "tari2"]);
    expect(rewritten.also).toBe(`${REGISTRY} e la TARI?`);
    expect(rewritten.earlierOnly).toBe(0);
    // As written, at most two of the earlier topic's other passages, in turn with the follow-up's own.
    const y = stub({ "e la TARI?": tari, [`${REGISTRY} e la TARI?`]: [...registry, desk], [REGISTRY]: [...registry, desk] });
    const written = await turnPassages(y.find, y.findWords, { query: "e la TARI?", question: "e la TARI?", history: history(REGISTRY) });
    expect(written.sources.map((z) => z.chunkId)).toEqual(["tari3", "tari1", "r1", "tari2", "r2"]);
    expect(written.earlierOnly).toBe(2);
    // Nothing added by the previous question: the follow-up's own passages exactly as its search gave them, even two
    // pages with the same text that the search kept.
    const text = "La TARI si paga in due rate, a giugno e a dicembre, con il modello F24 inviato a casa.";
    const same = [passage("own1", text), passage("own2", text)];
    for (const found of [[], registry]) {
      const v = stub({ "tari": same, [`${REGISTRY} e la TARI?`]: found, [REGISTRY]: found });
      expect((await turnPassages(v.find, v.findWords, { query: "tari", question: "e la TARI?", history: history(REGISTRY) })).sources).toEqual(
        same.map((x, i) => ({ ...x, index: i + 1 })),
      );
    }
  });

  it("takes an earlier topic as the pages its question finds alone, and any passage with more than half of its words", async () => {
    // The Monday hours only the previous question found: they hold the follow-up's word, so they come first.
    const hours = passage("hours", "Orari dell'anagrafe: lunedì 8:30-12:30.", { documentId: "doc_registry" });
    const events = [passage("e1", "Lunedì concerto in piazza."), passage("e2", "Lunedì mercatino.")];
    const s = stub({ "e lunedì?": events, [`${REGISTRY} e lunedì?`]: events, [REGISTRY]: [hours] });
    expect((await turnPassages(s.find, s.findWords, { query: "e lunedì?", question: "e lunedì?", history: history(REGISTRY) })).sources.map((x) => x.chunkId)).toEqual(["hours", "e1", "e2"]);
    // The identity card's price, a page the previous question alone did not reach, holds all its words: «e quanto
    // costa?» goes on with it.
    const PREVIOUS = "carta d'identità elettronica come si fa?";
    const price = passage("price", "Quanto costa la carta d'identità elettronica?\n\nLa carta d'identità elettronica costa 22,21 euro.", { documentId: "doc_price", verified: true });
    const howTo = passage("how", "Carta d'identità elettronica: si chiede all'anagrafe su appuntamento.", { documentId: "doc_how" });
    const fees = passage("fees", "Il parcheggio costa un euro all'ora.", { documentId: "doc_fees" });
    // The verified answer to the previous question lacks the follow-up's word: it is not given again.
    const steps = passage("steps", "Come si fa la carta d'identità elettronica?\n\nSi prenota un appuntamento all'anagrafe.", { documentId: "doc_steps", verified: true });
    const t = stub({ "e quanto costa?": [fees], [`${PREVIOUS} e quanto costa?`]: [steps, price, howTo, fees], [PREVIOUS]: [steps, howTo] });
    const cost = await turnPassages(t.find, t.findWords, { query: "e quanto costa?", question: "e quanto costa?", history: history(PREVIOUS) });
    expect(cost.sources.map((x) => x.chunkId)).toEqual(["price", "fees", "how"]);
    expect(cost.also).toBe(`${PREVIOUS} e quanto costa?`);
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
    const first = passage("p1", "Orari dell'anagrafe: lunedì 8:30.", { documentId: "doc_registry", copies: [passage("copy", "Orari dell'anagrafe: lunedì 8:30.", { documentId: "doc_home" })] });
    const second = passage("p2", "Certificati dell'anagrafe.", { documentId: "doc_registry" });
    const third = passage("p3", "Carta d'identità all'anagrafe.", { documentId: "doc_registry" });
    const copy = passage("copy", "Orari dell'anagrafe: lunedì 8:30.", { documentId: "doc_home" });
    const verified = passage("v1", "Domanda e risposta verificata.", { documentId: "doc_v", verified: true });
    const verified2 = passage("v2", "Seconda parte della risposta.", { documentId: "doc_v", verified: true });
    const card = passage("c2", "Scheda del servizio di anagrafe.", { documentId: "doc_card" });
    // A passage whose copy was given already.
    const page = passage("w", "Il servizio di anagrafe, la pagina.", { documentId: "doc_page", copies: [card] });
    // "e quindi?": no word of its own, so every passage found with the previous question counts.
    const s = stub({ "e quindi?": [copy, third, verified2, page], [`${REGISTRY} e quindi?`]: [first, second, verified, card] });
    const r = await turnPassages(s.find, s.findWords, { query: "e quindi?", question: "e quindi?", history: history(REGISTRY) });
    expect(r.sources.map((x) => x.chunkId)).toEqual(["p1", "p2", "v1", "c2"]);
    expect(r.sources[0]!.copies!.map((c) => c.index)).toEqual([1]);
    // All of them asked for: no words of its own to lack.
    expect(r.earlierOnly).toBe(0);
  });

  it("leaves out a passage of another page that repeats the text of one taken already", async () => {
    const HOURS = "Orari dello sportello dell'anagrafe: lunedì 8:30-12:30 e 14:30-16:30, martedì 8:30-12:30, giovedì 8:30-12:30.";
    const office = passage("office", HOURS, { documentId: "doc_office", title: "Ufficio Anagrafe" });
    const news = passage("news", HOURS, { documentId: "doc_news", title: "Notizie" });
    const market = passage("market", "Mercato di lunedì in piazza.", { documentId: "doc_market" });
    const s = stub({ "e lunedì?": [news, market], [`${REGISTRY} e lunedì?`]: [office], [REGISTRY]: [office] });
    const r = await turnPassages(s.find, s.findWords, { query: "e lunedì?", question: "e lunedì?", history: history(REGISTRY) });
    expect(r.sources.map((x) => x.chunkId)).toEqual(["office", "market"]);
  });

  it("goes on with the earlier topic only when one of its passages has more than half of the follow-up's own words", async () => {
    // «e gli orari della biblioteca?»: the registry's hours share one of its two words, so it is a new topic, rewritten
    // or as written: the library's own passages only.
    const registryHours = passage("registry", "Orari dell'anagrafe: lunedì 8:30-12:30.");
    const libraryHours = passage("library", "Orari della biblioteca comunale: martedì 9-18.");
    const library = ["b1", "b2", "b3"].map((id) => passage(id, `Biblioteca comunale, servizio ${id}.`));
    const q = "e gli orari della biblioteca?";
    for (const query of ["orari di apertura della biblioteca", q]) {
      const s = stub({ [query]: library, [`${REGISTRY} ${q}`]: [registryHours, libraryHours], [REGISTRY]: [registryHours] });
      expect(await turnPassages(s.find, s.findWords, { query, question: q, history: history(REGISTRY) }), query).toEqual({
        sources: library.map((x, i) => ({ ...x, index: i + 1 })),
        also: null,
        earlierOnly: 0,
      });
    }
    // Three words of its own: two of them are more than half, one is not.
    const c = "e il costo della carta d'identità?";
    const card = passage("card", "Carta d'identità elettronica: si chiede all'anagrafe.");
    const cost = passage("cost", "Il costo dei certificati è di 16 euro.");
    const t = stub({ "costo carta d'identità": [], [`${REGISTRY} ${c}`]: [cost, card], [REGISTRY]: [card, cost] });
    expect((await turnPassages(t.find, t.findWords, { query: "costo carta d'identità", question: c, history: history(REGISTRY) })).sources.map((x) => x.chunkId)).toEqual(["card"]);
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

  it("asks for the Monday hours with «e lunedì invece?», also when a passage has the filler; a topic word no page has still counts", async () => {
    const hours = passage("hours", "Orari dell'anagrafe: lunedì 8:30-12:30, martedì 8:30-12:30.", { documentId: "doc_registry" });
    const intro = passage("intro", "L'anagrafe rilascia certificati di residenza.", { documentId: "doc_registry" });
    // Passages with the fillers in them.
    const events = [
      passage("concerto", "Il concerto di lunedì è stato spostato: si terrà invece martedì."),
      passage("mercatino", "Se lunedì è festivo, allora il mercatino si sposta."),
    ];
    for (const q of ["e lunedì invece?", "e invece lunedì?", "e lunedì allora?"]) {
      const s = stub({ [q]: events, [`${REGISTRY} ${q}`]: [intro, hours], [REGISTRY]: [intro, hours] });
      const r = await turnPassages(s.find, s.findWords, { query: q, question: q, history: history(REGISTRY) });
      expect(r.sources.map((x) => x.chunkId), q).toEqual(["hours", "concerto", "intro", "mercatino"]);
      expect(r.earlierOnly, q).toBe(1);
      // Rewritten («orari lunedì»), the second search still gives them, also when the rewrite finds nothing.
      for (const rewrite of [events, []]) {
        const w = stub({ "orari lunedì": rewrite, [`${REGISTRY} ${q}`]: [intro, hours], [REGISTRY]: [intro, hours] });
        const rw = await turnPassages(w.find, w.findWords, { query: "orari lunedì", question: q, history: history(REGISTRY) });
        expect(rw.sources.map((x) => x.chunkId), q).toEqual(["hours", ...rewrite.map((x) => x.chunkId)]);
        expect(rw.earlierOnly, q).toBe(0);
      }
    }
    // A topic word no page has: the registry's hours share one of three words, so it is a new topic and nothing
    // comes, rewritten or as written (not the identity card's price for the passport).
    for (const [question, rewrite, earlier, found] of [
      ["e gli orari della biblioteca comunale?", "orari biblioteca comunale", REGISTRY, hours],
      ["e il costo del passaporto ordinario?", "costo passaporto ordinario", "quanto costa la carta d'identità?", passage("card", "Il costo della carta d'identità elettronica è di 22,21 euro.")],
    ] as const) {
      for (const query of [rewrite, question]) {
        const w = stub({ [query]: [], [`${earlier} ${question}`]: [found], [earlier]: [found] });
        expect(await turnPassages(w.find, w.findWords, { query, question, history: history(earlier) }), query).toEqual({ sources: [], also: null, earlierOnly: 0 });
      }
    }
    // Two words, one of them on the registry's hours only: not more than half, the library's own passages alone.
    const libraryQ = "e gli orari della biblioteca?";
    const library = ["b1", "b2"].map((id) => passage(id, `Orari della biblioteca, servizio ${id}.`));
    const l = stub({ "orari della biblioteca": library, [`${REGISTRY} ${libraryQ}`]: [hours], [REGISTRY]: [intro, hours] });
    const lr = await turnPassages(l.find, l.findWords, { query: "orari della biblioteca", question: libraryQ, history: history(REGISTRY) });
    expect(lr.sources.map((x) => x.chunkId)).toEqual(["b1", "b2"]);
    // No page has its only word: a new topic, nothing comes.
    const passport = "e il passaporto?";
    for (const query of [passport, "passaporto"]) {
      const a = stub({ [query]: [], [`${REGISTRY} ${passport}`]: [intro, hours], [REGISTRY]: [intro, hours] });
      expect(await turnPassages(a.find, a.findWords, { query, question: passport, history: history(REGISTRY) }), query).toEqual({ sources: [], also: null, earlierOnly: 0 });
    }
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
    // The registry's page names the waste tax desk: the follow-up goes on with the topic.
    const registry = passage("registry", "Anagrafe: lo sportello TARI è al primo piano.", { documentId: "doc_registry" });
    const s = stub({ "e la TARI?": [tari, kept], [`${REGISTRY} e la TARI?`]: [registry, copy], [REGISTRY]: [registry, copy] });
    const r = await turnPassages(s.find, s.findWords, { query: "e la TARI?", question: "e la TARI?", history: history(REGISTRY) });
    expect(r.sources.map((x) => x.chunkId)).toEqual(["registry", "tari", "desk"]);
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

  it("judges quotes against a rewrite alone, and against the previous question too for a question as written", () => {
    const also = `${REGISTRY} e la biblioteca?`;
    expect(quotesQueryOf({ also }, "biblioteca comunale", "e la biblioteca?")).toBe("biblioteca comunale");
    expect(quotesQueryOf({ also }, "e la biblioteca?", "e la biblioteca?")).toBe(also);
    expect(quotesQueryOf({ also: null }, "e la biblioteca?", "e la biblioteca?")).toBe("e la biblioteca?");
    expect(quotesQueryOf(null, "orari?", "orari?")).toBe("orari?");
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
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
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
  /** One conversation, each question answered in turn: the passages given and what was searched, per question. */
  const converse = async (...questions: string[]) => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: `follow-ups-${Math.random().toString(36).slice(2)}-abcdefghijklmnop` } }), 201)).token as string;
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

  /** «e la TARI?» after the registry, a new topic: the passages it finds alone, nothing of the registry. */
  const tariFirst = async (sources: SourcePassage[]) => {
    const own = ids(await alone("e la TARI?"));
    expect(own.length).toBeGreaterThan(0);
    expect(sources[0]!.title).toBe("TARI - Tassa sui rifiuti");
    expect(ids(sources)).toEqual(own);
  };

  it("keeps a short question that changes the topic on its own topic, searched as a first question", async () => {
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
    } finally {
      m.embeddings = null;
      m.reranker = null;
    }
    // The follow-up's own search used both, in the widget and in the preview; the second search neither.
    expect(embedded.filter((x) => x === "e lunedì?")).toHaveLength(2);
    expect(reranked.filter((x) => x === "e lunedì?")).toHaveLength(2);
    for (const x of [...embedded, ...reranked]) expect(x).not.toContain(`${REGISTRY} e lunedì?`);
  });

  it("counts a short follow-up on a new topic that finds nothing as a question without an answer, and one that goes on with the topic as any answer", async () => {
    // No page names a passport: alone it finds nothing, and the registry is the earlier topic, not an answer.
    expect(await alone("e il passaporto?")).toEqual([]);
    try {
      model.cites = false;
      const [, passport] = await converse(REGISTRY, "e il passaporto?");
      expect(passport!.sources).toEqual([]);
      expect(passport!.searched).toBe("e il passaporto?");
      expect(passport!.unanswered).toBe(true);
      // The Monday hours hold the follow-up's word: found for it, so not counted (the model did not search again).
      const [, monday] = await converse(REGISTRY, "e lunedì?");
      expect(monday!.unanswered).toBe(false);
      // Without the rewrite, a word of thanks no page has: nothing found, counted.
      const [, thanks] = await converse(REGISTRY, "perfetto");
      expect(thanks!.sources).toEqual([]);
      expect(thanks!.unanswered).toBe(true);
      // A topic no page has, with one word the registry's hours share: what it finds alone, as a first question.
      const [, library] = await converse(REGISTRY, "e gli orari della biblioteca comunale?");
      expect(ids(library!.sources)).toEqual(ids(await alone("e gli orari della biblioteca comunale?")));
      expect(library!.searched).toBe("e gli orari della biblioteca comunale?");
    } finally {
      model.cites = true;
    }
  });

  it("answers a short question on a new topic on its own words, in answers that only quote: never the previous answer, verified or not", async () => {
    // A site with the identity card's price as a verified answer, and the waste tax on a page.
    const pages = (await admin("POST", "/sources", { name: "Servizi", type: "manual" }, 201)).id as string;
    await admin("PUT", `/sources/${pages}/documents`, {
      title: "Carta d'identità elettronica",
      url: `${ORIGIN}/cie`,
      content: "La carta d'identità elettronica si chiede all'Ufficio Anagrafe su appuntamento, con una fototessera. Il pagamento si fa allo sportello.",
    }, 200);
    await admin("PUT", `/sources/${pages}/documents`, {
      title: "TARI - Tassa sui rifiuti",
      url: `${ORIGIN}/tari`,
      content: "La TARI si paga in due rate con l'avviso PagoPA inviato a casa: si può pagare online, in banca, alle poste o dal tabaccaio.",
    }, 200);
    const answers = (await admin("POST", "/sources", { name: "Risposte", type: "answers" }, 201)).id as string;
    await admin("PUT", `/sources/${answers}/answers`, { question: "Quanto costa la carta d'identità elettronica?", answer: "La carta d'identità elettronica costa 22,21 euro." }, 200);
    const quotes = (
      await admin(
        "POST",
        "/assistants",
        {
          name: "Comune (citazioni)",
          modelAlias: "quotes",
          mainLanguage: "it",
          sourceIds: [pages, answers],
          followUps: false,
          queryRewrite: false,
          agenticSearch: false,
          guardrails: { moderation: false, promptInjection: false },
          style: { quotesMinRelevance: 0.25 },
        },
        201,
      )
    ).id as string;
    const widget = (await admin("POST", "/widgets", { assistantId: quotes, name: "Citazioni", allowedOrigins: [ORIGIN] }, 201)).widget.id as string;
    const nothing = messages("it").extractiveNothing;
    const CARD = "Quanto costa la carta d'identità elettronica?";
    const TARI = "Posso pagare la TARI con PagoPA?";
    const RECIPE = "Qual è la ricetta della carbonara?";
    type Said = { answer: string; verified: boolean };
    const expectSequence = (said: Said[]) => {
      expect(said[0]!.answer).toContain("22,21 euro");
      expect(said[0]!.verified).toBe(true);
      // The waste tax: its page, not the identity card's price.
      expect(said[1]!.answer).toContain("TARI");
      expect(said[1]!.answer).not.toContain("22,21");
      expect(said[1]!.verified).toBe(false);
      // A topic no source has: nothing found, not the waste tax again.
      expect(said[2]!.answer).toBe(nothing);
      expect(said[2]!.verified).toBe(false);
    };

    // The console's preview, one answer after another with the conversation so far.
    const said: Said[] = [];
    const turns: TextTurn[] = [];
    for (const question of [CARD, TARI, RECIPE]) {
      const r = await admin("POST", "/assistants/preview", { assistantId: quotes, question, history: turns }, 200);
      said.push({ answer: r.answer, verified: r.citations.some((c: { verified?: boolean }) => c.verified) });
      turns.push({ role: "user", content: question }, { role: "assistant", content: r.answer });
    }
    expectSequence(said);

    // A widget conversation.
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId: widget, anonymousId: `new-topic-${Math.random().toString(36).slice(2)}-abcdefghijklmnop` } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const inWidget: Said[] = [];
    for (const content of [CARD, TARI, RECIPE]) {
      const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content } }), 202);
      for (const end = Date.now() + 60_000; Date.now() < end; ) {
        const run = await json(req("GET", `/v1/runs/${r.run.id}`, { token }));
        if (run.status !== "queued" && run.status !== "running") break;
        await new Promise((ok) => setTimeout(ok, 20));
      }
      const list = (await json(req("GET", `/v1/conversations/${conv}/messages`, { token }))).items as { role: string; content: string; citations?: { verified?: boolean }[] }[];
      const last = list.filter((m) => m.role === "assistant").at(-1)!;
      inWidget.push({ answer: last.content, verified: (last.citations ?? []).some((c) => c.verified) });
    }
    expectSequence(inWidget);
  });
});
