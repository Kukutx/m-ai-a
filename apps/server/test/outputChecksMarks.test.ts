/**
 * A source number points to a passage that states its sentence's numbers (runs/outputChecks/marks.ts): a marker whose
 * page states none of them moves to the one page that states them all; anything less sure stays as written.
 */
import { describe, expect, it } from "vitest";
import type { SourcePassage } from "../src/models/types.js";
import { linkScope } from "../src/runs/outputChecks/links.js";
import { markFor, markPages } from "../src/runs/outputChecks/marks.js";
import { CheckedText } from "../src/runs/outputChecks/text.js";

const passage = (index: number, url: string | null, title: string, content: string): SourcePassage =>
  ({ index, documentId: `doc_${index}`, sourceId: "src", title, url, heading: null, content, published: null, modified: null }) as SourcePassage;

// What a question about an identity card found: an unrelated law first, then the Comune's pages.
const LAW = passage(1, "https://www.normattiva.example/art64", "Accesso ai servizi in rete", "Le pubbliche amministrazioni consentono l'accesso ai servizi in rete con SPID e con la carta d'identità elettronica.");
const CIE = passage(2, "https://comune.example/cie", "Carta d'identità elettronica", "Il costo della CIE è di 22,21 euro. Lo sportello riceve dalle 9.00 alle 12.30, il martedì anche dalle 15 alle 17.");
const CIE_MORE = passage(3, "https://comune.example/cie", "Carta d'identità elettronica", "Per informazioni chiama lo 0761/123456 o scrivi all'ufficio.");
const TARI = passage(4, "https://comune.example/tributi/tari-2026", "TARI", "La prima rata della TARI scade il 16/12/2026; l'importo minimo è di 1.000 euro per le imprese.");
const TERM = passage(5, "https://comune.example/accesso-atti", "Accesso agli atti", "L'ufficio risponde entro sessanta giorni dalla domanda.");
const ALL = [LAW, CIE, CIE_MORE, TARI, TERM];
const scope = markPages(ALL);
const mark = (n: number, claim: string, s = scope) => markFor(n, claim, s);

describe("a marker whose page states none of its sentence's numbers", () => {
  it("moves to the one page that states them all, however they are written", () => {
    expect(mark(1, "La carta costa 22.21 €")).toBe(2);
    expect(mark(1, "Lo sportello è aperto dalle 9:00 alle 12:30")).toBe(2);
    expect(mark(1, "Puoi chiamare il numero +39 0761 123456")).toBe(2);
    expect(mark(1, "La prima rata scade il 16 dicembre 2026")).toBe(4);
    expect(mark(1, "Le imprese pagano almeno 1000 euro")).toBe(4);
  });

  it("stays when its page states one of them, or the sentence states only small whole numbers, or none", () => {
    expect(mark(2, "Costa 22,21 euro e la prima rata scade il 16/12/2026")).toBe(2);
    expect(mark(1, "Hai 3 giorni per presentare la domanda")).toBe(1);
    expect(mark(1, "Accedi con SPID o CIE")).toBe(1);
  });

  it("stays when the page states it in words, when no page states it all, or when two pages fit alike", () => {
    expect(mark(5, "L'ufficio risponde entro 60 giorni")).toBe(5);
    expect(mark(1, "La carta costa 22,21 euro e la rata scade il 16/12/2026")).toBe(1);
    const twin = passage(6, "https://comune.example/cie-faq", "Domande sulla carta d'identità", "Il costo della CIE è di 22,21 euro.");
    expect(mark(1, "La carta costa 22,21 euro", markPages([...ALL, twin]))).toBe(1);
  });

  it("stays when the page that states the numbers says less of the sentence than the one cited, and moves to one that says it", () => {
    const canteen = passage(7, "https://comune.example/mensa", "Mensa scolastica", "La tariffa del pasto della mensa scolastica è stabilita ogni anno dalla giunta.");
    const parking = passage(8, "https://comune.example/parcheggi", "Parcheggi", "La sosta costa 4,50 euro l'ora nelle strisce blu.");
    const claim = "Il pasto della mensa scolastica costa 4,50 euro";
    // The parking page only shares the amount.
    expect(markFor(7, claim, markPages([canteen, parking]))).toBe(7);
    const rates = passage(9, "https://comune.example/mensa-tariffe", "Tariffe della mensa scolastica", "Il pasto costa 4,50 euro.");
    expect(markFor(7, claim, markPages([canteen, parking, rates]))).toBe(9);
  });
});

describe("in an answer", () => {
  const checked = (text: string) => CheckedText.checked(text, { links: () => linkScope(ALL, []), marks: () => scope });

  it("reads each marker's own sentence, up to the group it is in", () => {
    const text = "Accedi con SPID o CIE [1]. La carta costa 22,21 euro [1]. Lo sportello apre dalle 9:00 alle 12:30 [1][2], e il numero è lo 0761 123456 [1].";
    const r = checked(text);
    expect(r.text).toBe("Accedi con SPID o CIE [1]. La carta costa 22,21 euro [2]. Lo sportello apre dalle 9:00 alle 12:30 [2][2], e il numero è lo 0761 123456 [2].");
    expect(r.changes.marksMoved).toBe(3);
  });

  it("reads the sentence before a marker written after its full stop, and the line of a list item", () => {
    expect(checked("La carta costa 22,21 euro. [1]").text).toBe("La carta costa 22,21 euro. [2]");
    expect(checked("Cosa sapere:\n- costo: 22,21 euro [1]\n- accesso con SPID [1]").text).toBe("Cosa sapere:\n- costo: 22,21 euro [2]\n- accesso con SPID [1]");
  });

  it("leaves numbers in links, addresses and code out of the sentence", () => {
    const text = "Vedi [la pagina](https://comune.example/tributi/tari-2026) [1], https://comune.example/tributi/tari-2026 [1] e `22,21` [1].";
    expect(checked(text).text).toBe(text);
  });
});
