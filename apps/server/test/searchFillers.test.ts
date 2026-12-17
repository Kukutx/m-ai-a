/**
 * Fillers of a question («buongiorno», «allora», «volevo sapere», «dell'») are left out of the keyword search's query,
 * per language: the filter «more than a third of the question's words» counted them, so a padded question needed more
 * of its real words on one passage and lost the page it asks about. A question of fillers only keeps them, and an
 * off-topic question still finds nothing (against Postgres, TEST_DATABASE_URL, keyword search only).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createSource, createTenant } from "../src/db/store.js";
import { upsertDocument } from "../src/knowledge/ingest.js";
import { retrieve } from "../src/knowledge/retrieve.js";
import { queryTokens } from "../src/knowledge/tokenize.js";
import { createLogger } from "../src/lib/log.js";

const DB = process.env.TEST_DATABASE_URL;
const log = createLogger("silent");

describe("fillers in the keyword search's query", () => {
  it("leaves out the fillers of every language, and keeps the words of the topic", () => {
    const pairs = [
      ["Buongiorno, allora volevo sapere gli orari dell'anagrafe", "orari anagrafe"],
      ["Ciao! Comunque, come faccio a pagare la TARI?", "pagare TARI"],
      ["Hi, I was wondering when the library opens, thanks", "library opens"],
      ["Hallo, ich möchte eigentlich wissen, wann das Rathaus öffnet", "Rathaus öffnet"],
      ["Hola, entonces quería saber el horario de la biblioteca", "horario biblioteca"],
      ["Bonjour, alors je voudrais savoir les horaires de la mairie, merci", "horaires mairie"],
      ["Olá, então gostaria de saber o horário da biblioteca", "horário biblioteca"],
    ] as const;
    for (const [padded, bare] of pairs) {
      expect(queryTokens(bare), bare).toHaveLength(2);
      expect(queryTokens(padded), padded).toEqual(queryTokens(bare));
    }
  });

  it("leaves out a filler that is a topic in another language only from a question in its own", () => {
    expect(queryTokens("Je voudrais savoir les horaires de la mairie, car mon fils doit venir")).toEqual(queryTokens("horaires mairie fils doit venir"));
    expect(queryTokens("Where can I park my car near the town hall?")).toContain("car");
    expect(queryTokens("Is my son registered at the school?")).toContain("son");
    // Words of a section's heading are no fillers: «Cosa serve», «Come fare».
    expect(queryTokens("Cosa devo fare per la carta d'identità? Cosa serve?")).toEqual(expect.arrayContaining(["fare", "serve"]));
  });

  it("keeps the fillers of a question that has nothing else, as before", () => {
    expect(queryTokens("grazie")).toEqual(["grazie"]);
    expect(queryTokens("Ciao, buongiorno!")).toEqual(["ciao", "buongiorno"]);
  });
});

describe.skipIf(!DB)("fillers in the keyword search (postgres)", () => {
  let sql: Sql;
  let tenantId: string;
  let sourceId: string;
  const search = (query: string) => retrieve(sql, { embeddings: null }, log, { tenantId, sourceIds: [sourceId], access: ["public"], query });

  beforeAll(async () => {
    sql = createSql(DB!, 3);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    tenantId = await createTenant(sql, "Comune di esempio");
    const src = await createSource(sql, tenantId, { name: "Pagine", type: "manual", url: null, access: ["public"], maxPages: 100 });
    sourceId = src.id;
    const target = { id: src.id, tenant_id: tenantId, access: ["public"] };
    const pages = [
      ["anagrafe", "Ufficio Anagrafe", "## Orari di apertura\n\nL'ufficio Anagrafe riceve il lunedì e il giovedì dalle 9 alle 12."],
      ["tari", "Pagare tributi TARI", "## Come fare\n\nPuoi pagare la tassa sui rifiuti con pagoPA, online o agli sportelli abilitati."],
      ["palestre", "Concessione palestre scolastiche", "## A chi è rivolto\n\nAlle associazioni sportive che chiedono una palestra per un uso temporaneo."],
      ["biblioteca", "Biblioteca comunale", "## Orari\n\nLa biblioteca è aperta dal martedì al sabato, dalle 9 alle 18."],
      ["cie", "Carta d'identità elettronica", "## Costi\n\nLa carta d'identità elettronica costa 22,21 euro."],
    ] as const;
    for (const [externalId, title, content] of pages) await upsertDocument({ sql, log, embeddings: null }, target, { externalId, title, url: null, content });
  });

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  it("finds the page a question padded with fillers asks about", async () => {
    // Measured on the main branch before this change: the first, second and fourth found nothing (two of seven, two of
    // six and one of seven words on the page); the others found their page.
    const asked: [string, string][] = [
      ["Buongiorno, allora volevo sapere gli orari dell'anagrafe", "Ufficio Anagrafe"],
      ["Ciao! Allora, comunque, gli orari dell'anagrafe?", "Ufficio Anagrafe"],
      ["Ciao, scusi, come faccio a pagare la TARI?", "Pagare tributi TARI"],
      ["Buonasera, allora volevo sapere quando apre la biblioteca, grazie", "Biblioteca comunale"],
      ["Grazie, invece gli orari della biblioteca?", "Biblioteca comunale"],
      ["Salve, comunque mi può dire quanto costa la carta d'identità?", "Carta d'identità elettronica"],
    ];
    for (const [q, page] of asked) expect((await search(q))[0]?.title, q).toBe(page);
  });

  it("still finds nothing for a question no page is about, padded or not", async () => {
    for (const q of ["che tempo fa domani?", "Buongiorno, allora volevo sapere che tempo fa domani", "grazie mille"]) {
      expect(await search(q), q).toEqual([]);
    }
  });
});
