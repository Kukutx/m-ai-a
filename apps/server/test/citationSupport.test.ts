import { describe, expect, it } from "vitest";
import type { SourcePassage } from "../src/models/types.js";
import { citedAnswer, citedPassages, repointedMarks } from "../src/runs/prompt.js";

const passage = (index: number, url: string, title: string, content: string): SourcePassage =>
  ({ index, documentId: `doc_${index}`, chunkId: `c${index}`, sourceId: "src", title, url, heading: null, content, published: null, modified: null }) as SourcePassage;

// What a question about a lost identity card found: the site's own passages first, then the official websites'.
const law = passage(1, "https://www.normattiva.it/art64", "Accedere ai servizi online con SPID o CIE", "Le pubbliche amministrazioni consentono l'accesso ai servizi in rete con SPID, con la carta d'identità elettronica e con la carta nazionale dei servizi.");
const care = passage(2, "https://comune.example/sad", "Richiesta Servizio Assistenza Domiciliare (SAD)", "Cosa serve: ISEE in corso di validità e certificato del medico curante.");
const faq = passage(3, "https://comune.example/faqs", "Faq › Rilascio carta di identità elettronica (CIE)", "Gli appuntamenti vengono accettati entro 6 mesi prima della scadenza della carta di identità in possesso, a meno che non ci siano particolari esigenze di urgenza (ad es. per ragioni di viaggio). Se è in corso procedimento di mutazione residenza, è necessario attendere la conclusione del procedimento.");
const pin = passage(7, "https://comune.example/ristampa-pin-puk", "Richiesta ristampa PIN/PUK della CIE", "Il servizio permette di chiedere la ristampa dei codici PIN e PUK della carta d'identità elettronica.");
const cie = passage(11, "https://www.cartaidentita.interno.gov.it/info-utili/furto-e-smarrimento/", "CIE - Furto e smarrimento", "In caso di smarrimento o sottrazione della Carta di Identità Elettronica è necessario: sporgere denuncia presso le autorità di Pubblica Sicurezza; consegnare la denuncia all'ufficio del Comune, portando con sé un altro documento di riconoscimento; procedere con la richiesta di emissione di una nuova Carta di Identità Elettronica.");
const police = passage(14, "https://questure.poliziadistato.it/vademecum.pdf", "Strumenti per vittime di reati", "In caso di smarrimento o sottrazione della Carta di Identità è necessario: 1) sporgere denuncia presso un ufficio di Polizia; 2) recarsi presso l'Ufficio Anagrafe del Comune di residenza e consegnare copia della denuncia sporta, portando con sé un altro documento di riconoscimento.");
const all = [law, care, faq, pin, cie, police];
const urls = (answer: string) => citedAnswer(answer, all).citations.map((c) => c.url);

describe("markers the model numbered itself go to the page that says it", () => {
  it("moves the steps of an official page off the unrelated passage 1", () => {
    const answer =
      "In caso di smarrimento devi:\n\n" +
      "1. Sporgere denuncia presso un ufficio di Polizia [1].\n" +
      "2. Consegnare copia della denuncia all'Ufficio Anagrafe del Comune di residenza, portando un altro documento di riconoscimento [1].\n" +
      "3. Chiedere l'emissione di una nuova Carta di Identità Elettronica [1].";
    const cited = urls(answer);
    expect(cited).not.toContain(law.url);
    expect(cited.length).toBeGreaterThan(0);
    for (const url of cited) expect([cie.url, police.url]).toContain(url);
    expect(citedAnswer(answer, all).text).not.toMatch(/\[1\]/);
  });

  it("moves a paragraph from the FAQ off passage 1, and the link of a service to its own page", () => {
    const answer =
      "Gli appuntamenti si accettano entro 6 mesi prima della scadenza del documento in possesso, salvo urgenze, ad esempio per motivi di viaggio. " +
      "Se è in corso una pratica di cambio di residenza, occorre attendere che si concluda [1].\n\n" +
      "Puoi chiedere anche la [Richiesta ristampa PIN/PUK della CIE](https://comune.example/ristampa-pin-puk) [2].";
    expect(urls(answer)).toEqual([faq.url, pin.url]);
    expect(citedPassages(answer, all).map((c) => c.index)).toEqual([3, 7]);
  });

  it("keeps a marker whose page says it, and one that nothing says better", () => {
    // Its own page.
    expect(urls("Per il servizio serve l'ISEE in corso di validità e il certificato del medico curante [2].")).toEqual([care.url]);
    // An answer in another language than its sources: no page shares its words, so none is guessed.
    expect(urls("You must report the loss to the police and then book an appointment [1].")).toEqual([law.url]);
    // Too few words to judge.
    expect(urls("Sì, serve [1].")).toEqual([law.url]);
    // Another page shares a word, but not enough to say it is the one meant.
    expect(urls("Il medico decide la categoria della patente [1].")).toEqual([law.url]);
  });

  it("leaves the text alone when there is one source or no marker to move", () => {
    const one = "Sporgere denuncia presso un ufficio di Polizia [1].";
    expect(repointedMarks(one, [law])).toBe(one);
    const right = "Sporgere denuncia presso un ufficio di Polizia [14].";
    expect(repointedMarks(right, all)).toBe(right);
  });
});
