/**
 * The order of the keyword search (knowledge/keywordRank.ts): what a question is about, what it asks of it, and the
 * office's own page first for "registry hours" in five languages, against pages that repeat one of the words. Invented
 * towns; the search itself runs against Postgres when TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createSource, createTenant } from "../src/db/store.js";
import { upsertDocument } from "../src/knowledge/ingest.js";
import { anyTermQuery, byTermsHeld, countingTerms, holdsWord, searchTerms } from "../src/knowledge/keywordRank.js";
import { numberForms } from "../src/knowledge/relevance.js";
import { retrieve } from "../src/knowledge/retrieve.js";
import { createLogger } from "../src/lib/log.js";
import type { EmbeddingModel } from "../src/models/types.js";

const DB = process.env.TEST_DATABASE_URL;
const log = createLogger(process.env.TEST_LOG ?? "silent");
const weights = (question: string) => Object.fromEntries(searchTerms(question).map((t) => [t.word, t.weight]));

describe("the words of a question", () => {
  it("count by what they are: the subject, what is asked of it, and words without a topic", () => {
    expect(weights("Quali sono gli orari dell'anagrafe?")).toMatchObject({ orari: 0.5, dell: 0, anagrafe: 1 });
    expect(weights("registry opening hours")).toMatchObject({ registry: 1, open: 0.5, hour: 0.5 });
    expect(weights("Öffnungszeiten des Meldeamts")).toMatchObject({ öffnungszeiten: 0.5 });
    expect(Object.values(weights("Öffnungszeiten des Meldeamts"))).toContain(1);
  });

  it("count in full when a question only asks something, with no subject", () => {
    expect(weights("orari di apertura?")).toMatchObject({ orari: 1, apertura: 1 });
  });

  it("are all searched when none has a topic", () => {
    const terms = searchTerms("dell'altro");
    expect(terms.every((t) => t.weight === 0)).toBe(true);
    expect(countingTerms(terms)).toEqual(terms);
    expect(countingTerms(searchTerms("orari dell'anagrafe")).map((t) => t.word)).toEqual(["orari", "anagrafe"]);
  });

  it("are searched up to thirty-two", () => {
    const words = Array.from({ length: 40 }, (_, i) => `parola${i}`);
    expect(searchTerms(words.join(" ")).map((t) => t.word)).toEqual(words.slice(0, 32));
  });

  it("are searched in singular and plural, as whole words", () => {
    expect(numberForms("orari")).toContain("orario");
    expect(numberForms("orario")).toContain("orari");
    expect(numberForms("multa")).toContain("multe");
    expect(numberForms("library")).toContain("libraries");
    // Never a short word, one with a digit, or itself.
    expect([numberForms("via"), numberForms("104b"), numberForms("zona").includes("zona")]).toEqual([[], [], false]);
    expect(anyTermQuery(searchTerms("orari"))).toMatch(/^orari:\* \| .*\borario\b/);
    expect(holdsWord("orari", new Set(["orario"]))).toBe(true);
    expect(holdsWord("orari", new Set(["oratorio"]))).toBe(false);
  });

  it("count twice in a page's title, and keep the order they came in on a tie", () => {
    const terms = searchTerms("orari biblioteca");
    const page = (title: string, held: number) => ({ title, held, content: "", verified: false });
    const [listing, library, other] = [page("Uffici", 1.5), page("Biblioteca", 1.5), page("Sale", 1.5)];
    expect(byTermsHeld([listing, other, library], terms)).toEqual([library, listing, other]);
  });
});

interface Town {
  /** The registry's page, and the library's: each says its hours once, among other things. */
  registry: [title: string, content: string];
  library: [title: string, content: string];
  /** A page that repeats the word for hours, one that repeats the office, and a long order full of articles. */
  timetable: [title: string, content: string];
  listing: [title: string, content: string];
  order: [title: string, content: string];
  /** Questions for the registry's hours, two words and in full. */
  asksRegistry: string[];
  asksLibrary: string[];
}
const times = (n: number, text: string) => Array.from({ length: n }, () => text).join(" ");
const TOWNS: Record<string, Town> = {
  it: {
    registry: ["Ufficio Anagrafe", "Rilascia certificati di residenza e di stato di famiglia, carte d'identità e cambi di indirizzo. Si trova al piano terra del municipio, con accesso senza gradini. Orario di apertura: dal lunedì al venerdì dalle 8:30 alle 12:30."],
    library: ["Biblioteca comunale", "Prestito di libri e riviste, sala di lettura e postazioni per lo studio. La tessera è gratuita. Orario di apertura: dal martedì al sabato dalle 14 alle 18."],
    timetable: ["Palestra: turni", times(8, "Orari del turno. Orari della squadra.")],
    listing: ["Elenco dei numeri", times(6, "Anagrafe, numero interno.")],
    order: ["Ordinanza di viabilità", `Modifica della circolazione in via dell'Anagrafe. ${times(12, "Divieto di sosta dell'area della piazza dello scalo, nella parte della strada.")}`],
    asksRegistry: ["orari anagrafe", "orario anagrafe", "orari dell'anagrafe", "Quali sono gli orari dell'anagrafe?"],
    asksLibrary: ["orari biblioteca", "orari della biblioteca"],
  },
  en: {
    registry: ["Registry office", "Issues residence and family certificates, identity cards and changes of address. Ground floor of the town hall, step-free access. Opening hours: Monday to Friday from 8:30 to 12:30."],
    library: ["Town library", "Loan of books and magazines, reading room and desks. The card is free. Opening hours: Tuesday to Saturday from 2 pm to 6 pm."],
    timetable: ["Gym: shifts", times(8, "Hours of the shift. Hours of the team.")],
    listing: ["List of numbers", times(6, "Registry, internal number.")],
    order: ["Road works order", `Traffic changes in Registry Street. ${times(12, "No parking in the area of the square and of the yard, on the side of the road.")}`],
    asksRegistry: ["registry hours", "opening hours of the registry", "What are the registry's opening hours?"],
    asksLibrary: ["library hours", "opening hours of the library"],
  },
  de: {
    registry: ["Meldeamt", "Stellt Meldebescheinigungen, Familienbescheinigungen und Personalausweise aus. Erdgeschoss des Rathauses, stufenloser Zugang. Öffnungszeiten: Montag bis Freitag von 8:30 bis 12:30 Uhr."],
    library: ["Bibliothek", "Ausleihe von Büchern und Zeitschriften, Lesesaal und Arbeitsplätze. Der Ausweis ist gratis. Öffnungszeiten: Dienstag bis Samstag von 14 bis 18 Uhr."],
    timetable: ["Turnhalle: Gruppen", times(8, "Öffnungszeiten der Gruppe. Öffnungszeiten der Mannschaft.")],
    listing: ["Liste der Nummern", times(6, "Meldeamt, interne Nummer.")],
    order: ["Verkehrsanordnung", `Änderung des Verkehrs am Meldeamt. ${times(12, "Halteverbot auf der Fläche des Platzes und des Hofes, an der Seite der Straße.")}`],
    asksRegistry: ["Öffnungszeiten Meldeamt", "Öffnungszeiten des Meldeamts", "Wie sind die Öffnungszeiten des Meldeamts?"],
    asksLibrary: ["Öffnungszeiten Bibliothek", "Öffnungszeiten der Bibliothek"],
  },
  es: {
    registry: ["Oficina del padrón", "Expide certificados de empadronamiento y de convivencia y tramita los cambios de domicilio. Planta baja del ayuntamiento, acceso sin escalones. Horario de apertura: de lunes a viernes de 8:30 a 12:30."],
    library: ["Biblioteca municipal", "Préstamo de libros y revistas, sala de lectura y puestos de estudio. El carné es gratuito. Horario de apertura: de martes a sábado de 14 a 18."],
    timetable: ["Gimnasio: turnos", times(8, "Horarios del turno. Horarios del equipo.")],
    listing: ["Lista de números", times(6, "Padrón, número interno.")],
    order: ["Ordenanza de tráfico", `Cambio de la circulación en la calle del Padrón. ${times(12, "Prohibido aparcar en la zona de la plaza y del patio, en el lado de la calle.")}`],
    asksRegistry: ["horario padrón", "horarios del padrón", "¿Cuál es el horario del padrón?"],
    asksLibrary: ["horario biblioteca", "horario de la biblioteca"],
  },
  fr: {
    registry: ["Service de l'état civil", "Délivre les actes de naissance et de mariage et enregistre les changements d'adresse. Rez-de-chaussée de la mairie, accès sans marche. Horaires d'ouverture : du lundi au vendredi de 8h30 à 12h30."],
    library: ["Bibliothèque municipale", "Prêt de livres et de revues, salle de lecture et places de travail. La carte est gratuite. Horaires d'ouverture : du mardi au samedi de 14h à 18h."],
    timetable: ["Gymnase : créneaux", times(8, "Horaires du créneau. Horaires de l'équipe.")],
    listing: ["Liste des numéros", times(6, "État civil, numéro interne.")],
    order: ["Arrêté de circulation", `Modification de la circulation rue de l'État civil. ${times(12, "Stationnement interdit sur la zone de la place et de la cour, du côté de la rue.")}`],
    asksRegistry: ["horaires état civil", "horaires de l'état civil", "Quels sont les horaires de l'état civil ?"],
    asksLibrary: ["horaires bibliothèque", "horaires de la bibliothèque"],
  },
};

describe.skipIf(!DB)("an office's hours (postgres)", () => {
  let sql: Sql;
  const places: Record<string, { tenantId: string; source: string }> = {};
  const titles = async (lang: string, query: string) =>
    (await retrieve(sql, { embeddings: null }, log, { tenantId: places[lang]!.tenantId, sourceIds: [places[lang]!.source], access: ["public"], query })).map((p) => p.title);

  beforeAll(async () => {
    sql = createSql(DB!, 3);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    for (const [lang, town] of Object.entries(TOWNS)) {
      const tenantId = await createTenant(sql, `Town ${lang}`);
      const source = await createSource(sql, tenantId, { name: "Site", type: "manual", url: null, access: ["public"], maxPages: 100 });
      places[lang] = { tenantId, source: source.id };
      for (const key of ["registry", "library", "timetable", "listing", "order"] as const) {
        const [title, content] = town[key];
        await upsertDocument({ sql, embeddings: null, log, allowPrivate: false }, { id: source.id, tenant_id: tenantId, access: ["public"] }, { externalId: key, title, url: null, content });
      }
    }
  });
  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  for (const [lang, town] of Object.entries(TOWNS)) {
    for (const question of town.asksRegistry) {
      it(`${lang}: «${question}» gives the registry's own page first`, async () => {
        expect((await titles(lang, question))[0]).toBe(town.registry[0]);
      });
    }
    for (const question of town.asksLibrary) {
      it(`${lang}: «${question}» gives the library's own page first`, async () => {
        expect((await titles(lang, question))[0]).toBe(town.library[0]);
      });
    }
  }

  it("does not count words without a topic when it tells how much of a question a page covers", async () => {
    // "posso", "nel", "mio", "come" are no topic: of the five words that are, the page about trees has two.
    const { tenantId, source } = places.it!;
    await upsertDocument({ sql, embeddings: null, log, allowPrivate: false }, { id: source, tenant_id: tenantId, access: ["public"] }, { externalId: "trees", title: "Potatura e abbattimento alberi", url: null, content: "L'autorizzazione si chiede all'ufficio ambiente." });
    expect((await titles("it", "Posso tagliare un albero nel mio giardino? E come chiedo l'autorizzazione?"))[0]).toBe("Potatura e abbattimento alberi");
  });

  it("does not keep a page for the words without a topic it shares with the question", async () => {
    // "serve", "sapere" and "fare" are four of the six words with "giardino", but only one of the three the question is about.
    const { tenantId, source } = places.it!;
    await upsertDocument({ sql, embeddings: null, log, allowPrivate: false }, { id: source, tenant_id: tenantId, access: ["public"] }, { externalId: "garden", title: "Corso di primavera", url: null, content: "Cosa serve sapere e cosa fare in giardino." });
    expect(await titles("it", "Mi serve sapere cosa fare per la recinzione della piscina in giardino")).toEqual([]);
  });

  it("leaves a question to the search by meaning when that found it off topic", async () => {
    const { tenantId } = places.it!;
    const { id } = await createSource(sql, tenantId, { name: "Site with vectors", type: "manual", url: null, access: ["public"], maxPages: 100 });
    const pages: EmbeddingModel = { id: "pages", model: "order-3", embed: async (texts) => texts.map(() => [1, 0, 0]) };
    const far: EmbeddingModel = { ...pages, id: "far", embed: async (texts) => texts.map(() => [0, 0, 1]) };
    await upsertDocument({ sql, embeddings: pages, log, allowPrivate: false }, { id, tenant_id: tenantId, access: ["public"] }, { externalId: "trees", title: "Potatura e abbattimento alberi", url: null, content: "L'autorizzazione si chiede all'ufficio ambiente." });
    const query = "Posso tagliare un albero nel mio giardino? E come chiedo l'autorizzazione?";
    const found = async (embeddings: EmbeddingModel | null) => (await retrieve(sql, { embeddings, minSimilarity: 0.5 }, log, { tenantId, sourceIds: [id], access: ["public"], query })).length;
    expect(await found(far)).toBe(0);
    expect(await found(null)).toBe(1);
  });

  it("still finds nothing for a question about something else", async () => {
    expect(await titles("it", "Qual è la ricetta della carbonara?")).toEqual([]);
  });
});
