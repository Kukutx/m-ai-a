/**
 * An answer that opens by saying that its sources lack what was asked counts as a question without an answer, even
 * when it cites passages beside that; an answer that gives what was asked and adds that one detail is missing does not,
 * and neither does an answer taken from an official website.
 */
import { describe, expect, it } from "vitest";
import { answerLead, saysSourcesLack } from "../src/insights/sourcesLack.js";
import { unansweredAnswer, type AnswerFacts } from "../src/insights/unanswered.js";

/** Leads that say the sources lack it, in the languages the rule reads. */
const LACKING: readonly string[] = [
  "Le fonti a mia disposizione non descrivono i passaggi per richiedere l'assistenza domiciliare (SAD). La pagina [1] indica a chi è rivolto il servizio.",
  "Mi dispiace.\nNon ho trovato informazioni su come presentare la domanda [1].",
  "## Richiesta di assistenza domiciliare (SAD)\n\nPurtroppo nelle informazioni disponibili non è indicato come presentare la domanda. Ecco cosa riporta la pagina [1]:",
  "Non sono in grado di indicarti gli orari: la pagina [1] riporta solo l'indirizzo.",
  "Sul sito non è specificato il costo del servizio [1].",
  "Non ci sono informazioni sui tempi di rilascio [1], ma puoi chiedere all'ufficio.",
  "I couldn't find the opening hours of the registry office in the sources. The page [1] gives its address.",
  "The sources don't say when the results come out [1].",
  "There is no information about the fee in the pages I have [1].",
  "Die Quellen enthalten dazu keine Angaben [1].",
  "No he encontrado información sobre el horario [1].",
  "Les sources ne précisent pas les horaires d'ouverture [1].",
  "Não encontrei informações sobre o horário [1].",
  "资料中没有提到办理时间[1]。请联系办公室。",
  "参照できる情報には記載がありません。",
];

/** Answers, partial answers and other leads that do not say it. */
const ANSWERING: readonly string[] = [
  "Il costo è di 16 euro [1]. Non ho trovato gli orari dell'ufficio.",
  "Costa 16 euro [1].\nNon ho trovato gli orari.",
  "Sì, serve la prenotazione online. Non ho trovato gli orari dello sportello.",
  "Ecco cosa ho trovato nelle fonti disponibili:\n\n**Servizio** [1]\n\nIl servizio non è presente nelle pagine del sito per i non residenti.",
  "Non è necessario prenotare: basta presentarsi allo sportello [1].",
  "Non so se ti riferisci alla carta d'identità elettronica o a quella cartacea: puoi specificare?",
  "I documenti da presentare non includono il certificato di residenza [1].",
  "Sul sito non ci sono moduli da scaricare: la domanda si fa allo sportello [1].",
  "Il modulo non è disponibile online: va ritirato all'ufficio [1].",
  "You don't need an appointment [1]. I couldn't find the fee.",
  "That's all you need: the form and an ID [1].",
  "The documents you need don't include a photo [1].",
  "Sie brauchen keinen Termin [1].",
  "需要预约[1]。我没有找到办理时间。",
  "Grazie a te! Buona giornata.",
];

describe("an answer that says its sources lack what was asked", () => {
  it("is recognised in its lead", () => {
    for (const text of LACKING) expect(saysSourcesLack(text), text).toBe(true);
  });
  it("is not an answer that gives what was asked, nor an introduction to quotes", () => {
    for (const text of ANSWERING) expect(saysSourcesLack(text), text).toBe(false);
  });
  it("reads the first sentence after a title, with the next one only after a short greeting or apology", () => {
    expect(answerLead("**Orari**\nL'ufficio apre alle 9 [1]. Non ho trovato altro.")).toBe("L'ufficio apre alle 9 .");
    expect(answerLead("Mi dispiace.\nNon ho trovato altro.")).toBe("Mi dispiace. Non ho trovato altro.");
    expect(answerLead("Ecco cosa ho trovato:\n\nTesto")).toBe("Ecco cosa ho trovato:");
    expect(answerLead("Ecco cosa ho trovato: la pagina non riporta altro.")).toBe("Ecco cosa ho trovato:");
  });
});

describe("questions without an answer, by the answer's words", () => {
  const lacking = "Le fonti non descrivono come presentare la domanda. La pagina [1] dice a chi è rivolto il servizio.";
  const facts = (f: Partial<AnswerFacts> = {}, text = lacking, citations: { official?: string }[] = [{}]): AnswerFacts => ({
    passages: 4, cited: 1, guardrail: false, refused: false, grounded: true, searched: false, otherMaterial: false, answer: { text, citations }, ...f,
  });

  it("counts an answer that cites a page but says the sources lack it", () => {
    expect(unansweredAnswer(facts())).toBe(true);
    // Not grounded only: it says the knowledge lacks it all the same.
    expect(unansweredAnswer(facts({ grounded: false }))).toBe(true);
    // Citing nothing and not searching again: counted by its words too.
    expect(unansweredAnswer(facts({ cited: 0 }, lacking, []))).toBe(true);
  });

  it("does not count an answer that gives what was asked, or one with other material, a refusal or a guardrail", () => {
    expect(unansweredAnswer(facts({}, "Il servizio costa 16 euro [1]. Non ho trovato gli orari."))).toBe(false);
    expect(unansweredAnswer(facts({ otherMaterial: true }))).toBe(false);
    expect(unansweredAnswer(facts({ refused: true }))).toBe(false);
    expect(unansweredAnswer(facts({ guardrail: true }))).toBe(false);
    // Without the answer's words: as before, a cited answer is an answer.
    expect(unansweredAnswer(facts({ answer: undefined }))).toBe(false);
  });

  it("does not count an answer taken from an official website, which says the site lacks it and where it is from", () => {
    const official = "Questa informazione non è presente nel sito: l'ho presa dal sito interno.gov.it ([pagina](https://www.example.org/cie)). La carta costa 16,79 euro [2].";
    expect(saysSourcesLack(official)).toBe(true);
    expect(unansweredAnswer(facts({ cited: 2 }, official, [{}, { official: "interno.gov.it" }]))).toBe(false);
    expect(unansweredAnswer(facts({ cited: 1 }, official, [{}]))).toBe(true);
  });
});
