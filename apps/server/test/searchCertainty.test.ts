/**
 * A search that is unsure finds nothing. A question asked at length and politely shares many words with any page ("vorrei
 * sapere dove posso fare…"), and one word more with a page about something else: no answer may quote that page. Nor may
 * one, once the search by meaning found the question off topic. And what the order of the keyword search rests on, on
 * more pages than it keeps. Against Postgres when TEST_DATABASE_URL is set; the town and its questions are invented.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createSource, createTenant } from "../src/db/store.js";
import { saveAnswer } from "../src/knowledge/answers.js";
import { upsertDocument } from "../src/knowledge/ingest.js";
import { retrieve, type SearchModels } from "../src/knowledge/retrieve.js";
import { createLogger } from "../src/lib/log.js";
import { quotedPassages } from "../src/models/extractive.js";
import type { EmbeddingModel } from "../src/models/types.js";
import { OTHER_WORD_DECIDES, POLITE_ABSENT, POLITE_PRESENT, SHORT_ABSENT, TOWN_PAGES } from "./fixtures/inventedTown.js";

const DB = process.env.TEST_DATABASE_URL;
const log = createLogger(process.env.TEST_LOG ?? "silent");
type Page = readonly [key: string, title: string, content: string];
/** Every page at one place, and questions far from it: nothing is similar enough. */
const pages: EmbeddingModel = { id: "pages", model: "order-3", embed: async (texts) => texts.map(() => [1, 0, 0]) };
const far: EmbeddingModel = { ...pages, id: "far", embed: async (texts) => texts.map(() => [0, 0, 1]) };
const WORDS_ONLY: SearchModels = { embeddings: null };
const OFF_TOPIC: SearchModels = { embeddings: far, minSimilarity: 0.5 };
/** The off-topic questions more than a third of whose words a page holds: what a similarity threshold always let through. */
const COVERED: readonly string[] = [
  "Bonjour, je voudrais savoir comment je peux avoir un acte de naissance",
  "Hallo, ich möchte bitte wissen, was ich für den Personalausweis brauche",
  "orari piscina",
  "orari farmacia di turno",
  "orari canile",
  "telefono avvocato",
  "articolo 9999-Z",
  "orari ufficio postale",
  "orari ufficio turistico",
  "appuntamento questura permesso di soggiorno",
  "dentist opening hours",
  "Öffnungszeiten Schwimmbad",
  "horaires piscine",
  "horario dentista",
  "游泳池开放时间",
];

describe.skipIf(!DB)("a search that is unsure (postgres)", () => {
  let sql: Sql;
  let town: Awaited<ReturnType<typeof site>>;
  /** A site of these pages, with these verified answers beside them; gives the keys of what a question finds and quotes. */
  const site = async (name: string, list: readonly Page[], embeddings: EmbeddingModel | null = null, answers: readonly (readonly [question: string, answer: string])[] = []) => {
    const tenantId = await createTenant(sql, name);
    const source = await createSource(sql, tenantId, { name: "Site", type: "manual", url: null, access: ["public"], maxPages: 500 });
    const ids = [source.id];
    const deps = { sql, embeddings, log, allowPrivate: false };
    for (const [externalId, title, content] of list) await upsertDocument(deps, { id: source.id, tenant_id: tenantId, access: ["public"] }, { externalId, title, url: null, content });
    if (answers.length) {
      const verified = await createSource(sql, tenantId, { name: "Answers", type: "answers", url: null, access: ["public"], maxPages: 500 });
      ids.push(verified.id);
      for (const [question, answer] of answers) await saveAnswer(deps, verified, { question, answer }, null);
    }
    const keys = new Map((await sql<{ id: string; key: string; title: string; verified: boolean }[]>`
      SELECT d.id, d.external_id AS key, d.title, EXISTS (SELECT 1 FROM verified_answers va WHERE va.document_id = d.id) AS verified
      FROM documents d WHERE d.tenant_id = ${tenantId}`).map((d) => [d.id, d.verified ? d.title : d.key]));
    return async (question: string, models: SearchModels = WORDS_ONLY) => {
      const sources = await retrieve(sql, models, log, { tenantId, sourceIds: ids, access: ["public"], query: question });
      const quoted = quotedPassages({ sources, question, quotesFloor: 0.25, quotesMinSimilarity: 0 });
      return { found: sources.map((s) => keys.get(s.documentId)!), quoted: quoted.map((s) => keys.get(s.documentId)!) };
    };
  };

  beforeAll(async () => {
    sql = createSql(DB!, 3);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    town = await site("Town", TOWN_PAGES, pages);
  }, 120_000);
  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  for (const question of [...POLITE_ABSENT, ...OTHER_WORD_DECIDES]) {
    it(`quotes nothing for «${question}»`, async () => {
      expect((await town(question)).quoted).toEqual([]);
    });
  }

  it("finds no page by its words for an off-topic question, unless the page covers the question", async () => {
    const found: string[] = [];
    for (const question of [...POLITE_ABSENT, ...POLITE_PRESENT.map((x) => x[0]), ...SHORT_ABSENT]) if ((await town(question, OFF_TOPIC)).found.length) found.push(question);
    expect(found).toEqual(COVERED);
  });

  it("does not take a page for the plural of one word of a short question", async () => {
    const find = await site("University", [["fees", "Tasse universitarie", "Le tasse si pagano in tre rate."], ["papers", "Certificati universitari", "I certificati di laurea si scaricano dal portale."]], pages);
    for (const question of ["tassa di soggiorno", "costo tassa di soggiorno"]) expect((await find(question)).found, question).toEqual([]);
    for (const question of ["tassa di soggiorno", "certificato di residenza", "certificato elettorale"]) expect((await find(question, OFF_TOPIC)).found, question).toEqual([]);
    // Every word in its other number is the question itself.
    expect((await find("tassa")).found).toEqual(["fees"]);
    // A page the question's words find as written loses no place by it: the order counts either number.
    const desk = await site("Registry", [["registry", "Anagrafe", "All'anagrafe gli appuntamenti si fissano online: anagrafe, anagrafe."], ["office", "Ufficio scuola", "Per prendere un appuntamento allo sportello."]], pages);
    expect((await desk("come prendere un appuntamento all'anagrafe")).found).toEqual(["registry", "office"]);
  });

  it("does not take a page for the other number of one word beside a search by meaning without a threshold", async () => {
    // The questions are close in meaning to the notices, more than a search keeps: only their words find the other pages.
    const meaning: EmbeddingModel = { ...pages, id: "meaning", embed: async (texts) => texts.map((t) => (t.includes("allo sportello") ? [0, 1, 0] : [1, 0, 0])) };
    const notices = Array.from({ length: 30 }, (_, i): Page => [`n${i}`, `Avviso ${i}`, `Testo dell'avviso ${i}.`]);
    const offices: readonly Page[] = [
      ["taxes", "Ufficio tributi", "I tributi comunali si pagano online o allo sportello."],
      ["exams", "Esami universitari", "Gli esami si prenotano dal portale o allo sportello."],
    ];
    const find = await site("Meaning", [...notices, ...offices], meaning);
    const asked = async (question: string) => {
      const { found, quoted } = await find(question, { embeddings: meaning });
      expect(found.some((k) => k.startsWith("n")), question).toBe(true);
      return { found: found.filter((k) => !k.startsWith("n")), quoted };
    };
    for (const question of ["tributo di soggiorno", "esame del sangue"]) expect(await asked(question), question).toEqual({ found: [], quoted: [] });
    // One word of the question as written is enough here, and so is the whole question in its other number.
    expect((await asked("tributi per affitto garage")).found).toEqual(["taxes"]);
    expect((await asked("tributo")).found).toEqual(["taxes"]);
  });

  it("still answers a long question whose page holds two words of its subject", async () => {
    expect((await town("vivo da sola posso pagare meno la tassa sui rifiuti?")).quoted[0]).toBe("tari");
  });

  it("finds no page by words without a topic alone", async () => {
    const find = await site("How", [["how", "Come si fa", "Qui si spiega come si fa per avere tutto questo."], ["home", "Residenza", "La residenza si chiede online."]], pages);
    expect((await find("come si fa per avere la residenza?")).found).not.toContain("how");
  });

  it("tells apart pages that hold as much of the question by a word that is a common one in another language", async () => {
    for (const question of ["bin collection", "bin collection days", "when is my bin collected?"]) expect((await town(question)).found[0], question).toBe("bins_en");
  });

  it("puts a page that holds the whole question before any number that repeat one word of it", async () => {
    const notices = Array.from({ length: 60 }, (_, i): Page => [`n${i}`, `Avviso ${i}`, "Orari. Orari. Orari. Orari."]);
    const find = await site("Notices", [...notices, ["library", "Sede di via Dante", `Orari di apertura affissi in bacheca. ${"Si accede dal cortile interno. ".repeat(20)} Qui si trova la biblioteca.`]]);
    expect((await find("orari biblioteca")).found[0]).toBe("library");
  });

  it("reads the titles of twice the passages it keeps", async () => {
    const mentions = Array.from({ length: 30 }, (_, i): Page => [`m${i}`, `Avviso ${i}`, `Orari biblioteca. Orari biblioteca. Avviso ${i}.`]);
    const find = await site("Mentions", [...mentions, ["library", "Biblioteca", `Orari di apertura affissi in bacheca. ${"Si accede dal cortile interno. ".repeat(20)} Qui si trova la biblioteca.`]]);
    expect((await find("orari biblioteca")).found[0]).toBe("library");
  });

  it("puts a verified answer before a page only when more than half of its question is asked", async () => {
    const schools = "La biblioteca comunale ha orari diversi per le scuole?";
    const ways = ["Quando apre la sala studio?", "Quali sono gli orari della biblioteca?"];
    const library = TOWN_PAGES.filter(([key]) => key === "biblioteca" || key === "anagrafe");
    const find = await site("Answers", library, null, [[schools, "Sì, le classi entrano la mattina su richiesta."]]);
    expect((await find("orari biblioteca")).quoted).toEqual(["biblioteca", schools]);
    expect((await find("la biblioteca ha orari diversi per le scuole?")).quoted[0]).toBe(schools);
    // Any of the ways its question is asked counts, not the first alone.
    const other = await site("Answers in two ways", library, null, [[ways.join("\n"), "Dal martedì al sabato, dalle 14 alle 18."]]);
    expect((await other("orari biblioteca")).quoted[0]).toBe(ways[0]);
  });
});
