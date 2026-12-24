import { describe, expect, it } from "vitest";
import type { SourcePassage } from "../src/models/types.js";
import { citedAnswer, citedPassages, repointedMarks, streamedMarks } from "../src/runs/prompt.js";

const passage = (index: number, url: string, title: string, content: string): SourcePassage =>
  ({ index, documentId: `doc_${index}`, chunkId: `c${index}`, sourceId: "src", title, url, heading: null, content, published: null, modified: null }) as SourcePassage;

// What a question about a lost identity card found: the site's own passages first, then the official websites'.
const law = passage(1, "https://leggi.example.org/art64", "Accedere ai servizi online con SPID o CIE", "Le pubbliche amministrazioni consentono l'accesso ai servizi in rete con SPID, con la carta d'identità elettronica e con la carta nazionale dei servizi.");
const care = passage(2, "https://comune.example/sad", "Richiesta Servizio Assistenza Domiciliare (SAD)", "Cosa serve: ISEE in corso di validità e certificato del medico curante.");
const faq = passage(3, "https://comune.example/faqs", "Faq › Rilascio carta di identità elettronica (CIE)", "Gli appuntamenti vengono accettati entro 6 mesi prima della scadenza della carta di identità in possesso, a meno che non ci siano particolari esigenze di urgenza (ad es. per ragioni di viaggio). Se è in corso procedimento di mutazione residenza, è necessario attendere la conclusione del procedimento.");
const pin = passage(7, "https://comune.example/ristampa-pin-puk", "Richiesta ristampa PIN/PUK della CIE", "Il servizio permette di chiedere la ristampa dei codici PIN e PUK della carta d'identità elettronica.");
const cie = passage(11, "https://documenti.example.org/furto-e-smarrimento/", "CIE - Furto e smarrimento", "In caso di smarrimento o sottrazione della Carta di Identità Elettronica è necessario: sporgere denuncia presso le autorità di Pubblica Sicurezza; consegnare la denuncia all'ufficio del Comune, portando con sé un altro documento di riconoscimento; procedere con la richiesta di emissione di una nuova Carta di Identità Elettronica.");
const police = passage(14, "https://sicurezza.example.org/vademecum.pdf", "Strumenti per vittime di reati", "In caso di smarrimento o sottrazione della Carta di Identità è necessario: 1) sporgere denuncia presso un ufficio di Polizia; 2) recarsi presso l'Ufficio Anagrafe del Comune di residenza e consegnare copia della denuncia sporta, portando con sé un altro documento di riconoscimento.");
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

  it("keeps a group that names a page that says it, its other markers included", () => {
    expect(urls("Sporgere denuncia presso un ufficio di Polizia e consegnarla all'Ufficio Anagrafe [1][14].")).toEqual([law.url, police.url]);
    // Neither page of the group says it: both go to the page that does, once.
    expect(urls("Sporgere denuncia presso un ufficio di Polizia e consegnarla all'Ufficio Anagrafe [1][2].")).toEqual([police.url]);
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

describe("markers moved as the answer streams", () => {
  const answers = [
    "In caso di smarrimento devi:\n\n1. Sporgere denuncia presso un ufficio di Polizia [1].\n2. Consegnare copia della denuncia all'Ufficio Anagrafe del Comune di residenza, portando un altro documento di riconoscimento [1].\n3. Chiedere l'emissione di una nuova Carta di Identità Elettronica [1].",
    "Gli appuntamenti si accettano entro 6 mesi prima della scadenza del documento in possesso, salvo urgenze, ad esempio per motivi di viaggio. Se è in corso una pratica di cambio di residenza, occorre attendere che si concluda [1].\n\nPuoi chiedere anche la [Richiesta ristampa PIN/PUK della CIE](https://comune.example/ristampa-pin-puk) [2].",
    // A group of two markers, neither of whose pages says it; a marker that stays after one that moves.
    "Per sporgere denuncia presso un ufficio di Polizia e consegnarla all'Ufficio Anagrafe [1][2]. Per il servizio serve l'ISEE in corso di validità e il certificato del medico [2].",
  ];
  const streamed = (pieces: string[]) => {
    const marks = streamedMarks(() => all);
    return pieces.map((p) => marks.take(p)).join("") + marks.take("", true);
  };

  it("sends the numbers the stored answer has, wherever the pieces are cut", () => {
    for (const answer of answers) {
      const stored = citedAnswer(answer, all).text;
      expect(stored, answer).not.toBe(answer);
      expect(streamed([answer]), answer).toBe(stored);
      expect(streamed([...answer]), answer).toBe(stored);
      for (let at = 1; at < answer.length; at++) expect(streamed([answer.slice(0, at), answer.slice(at)]), `${answer} @${at}`).toBe(stored);
    }
  });
});

describe("a marker never moves off the page that states its claim", () => {
  const office = passage(1, "https://comune.example/anagrafe", "Ufficio Anagrafe", "Ufficio Anagrafe, via Roma 1. Si ritirano i certificati dal lunedì al venerdì, dalle 9 alle 12.");
  const fee = passage(2, "https://comune.example/bollo", "Certificati", "Certificato anagrafico in bollo: euro 16,00.");
  const free = passage(2, "https://comune.example/dichiarazioni", "Dichiarazioni", "La dichiarazione sostitutiva è gratuita.");
  // The office page also names a certificate's cost, but not this figure: only the number keeps the marker.
  const priced = passage(1, "https://comune.example/anagrafe", "Ufficio Anagrafe", "Ufficio Anagrafe, via Roma 1: si ritirano i certificati; il certificato costa in euro secondo il tipo, dal lunedì al venerdì, dalle 9 alle 12.");
  // The office page with the fee, and a page about something else.
  const whole = passage(1, "https://comune.example/anagrafe", "Ufficio Anagrafe", "Ufficio Anagrafe, via Roma 1: il certificato in bollo costa euro 16,00 e si ritira dal lunedì al venerdì, dalle 9.00 alle 12.30.");
  const other = passage(2, "https://comune.example/rifiuti", "Rifiuti", "Calendario della raccolta differenziata dei rifiuti.");
  const cost = passage(2, "https://comune.example/costi", "Costi", "Il certificato costa euro 16,00.");

  it("keeps a fee, a fact or a figure on the page that states it, though another page says the rest", () => {
    const sentence = "Il certificato in bollo costa 16 euro e si ritira all'Ufficio Anagrafe di via Roma 1, dal lunedì al venerdì dalle 9 alle 12 [2].";
    expect(repointedMarks(sentence, [office, fee])).toBe(sentence);
    const gratis = "La dichiarazione è gratuita e si presenta all'Ufficio Anagrafe in via Roma 1, dal lunedì al venerdì dalle 9 alle 12 [2].";
    expect(repointedMarks(gratis, [office, free])).toBe(gratis);
    const figure = "Il certificato costa 16 euro e si ritira all'Ufficio Anagrafe di via Roma 1, dal lunedì al venerdì, dalle 9 alle 12 [2].";
    expect(repointedMarks(figure, [priced, cost])).toBe(figure);
    // The same sentence without its figure goes to the page that says it.
    expect(repointedMarks("Il certificato si ritira all'Ufficio Anagrafe di via Roma 1, dal lunedì al venerdì, dalle 9 alle 12 [2].", [priced, cost])).toMatch(/\[1\]\.$/);
    // A figure written otherwise is the same figure: «16 euro» is «euro 16,00», «9:00» is «9.00», «12:30» is «12.30».
    const written = "Il certificato in bollo costa 16 euro e si ritira all'Ufficio Anagrafe di via Roma 1, dal lunedì al venerdì dalle 9:00 alle 12:30 [2].";
    expect(repointedMarks(written, [whole, other])).toBe(written.replace("[2]", "[1]"));
    expect(repointedMarks(written.replace("16 euro", "17 euro"), [whole, other])).toBe(written.replace("16 euro", "17 euro"));
  });

  it("moves no marker off a law text's passage, nor onto one: the law check judged the markers as written", () => {
    const lawPage = { ...police, index: 14, law: { provider: "test", actKey: "act-1", article: "5", commi: [], whole: true } } as SourcePassage;
    const steps = "Sporgere denuncia presso un ufficio di Polizia e consegnarla all'Ufficio Anagrafe";
    // Onto: without the law flag the marker would go to page 14.
    expect(repointedMarks(`${steps} [2].`, [law, care, faq, pin, cie, police])).toBe(`${steps} [14].`);
    expect(repointedMarks(`${steps} [2].`, [law, care, faq, pin, cie, lawPage])).toBe(`${steps} [2].`);
    // Off: a marker on the law passage stays, though another page says more of it.
    const onLaw = { ...law, law: { provider: "test", actKey: "act-2", article: "64", commi: [], whole: true } } as SourcePassage;
    expect(repointedMarks(`${steps} [1].`, [law, care, faq, pin, cie, police])).toBe(`${steps} [14].`);
    expect(repointedMarks(`${steps} [1].`, [onLaw, care, faq, pin, cie, police])).toBe(`${steps} [1].`);
  });
});

describe("a long run of markers cut while it streams", () => {
  // Twenty passages: the first nineteen say nothing of it, the twentieth says it.
  const filler = Array.from({ length: 19 }, (_, i) =>
    passage(i + 1, `https://comune.example/notizia-${i + 1}`, `Notizia ${i + 1}`, `Calendario della raccolta dei rifiuti e orari della biblioteca civica, settimana ${i + 1}.`),
  );
  const says = { ...police, index: 20 } as SourcePassage;
  const twenty = [...filler, says];
  const claim = "Per la carta smarrita devi sporgere denuncia presso un ufficio di Polizia e consegnarla all'Ufficio Anagrafe";
  const run = (ns: number[]) => ns.map((n) => `[${n}]`).join(", ");
  // The first twelve are a law text's passages: their markers stay, the thirteenth's goes to the page that says it.
  const laws = twenty.map((s) => (s.index <= 12 ? ({ ...s, law: { provider: "test", actKey: `act-${s.index}`, article: "1", commi: [], whole: true } } as SourcePassage) : s));
  const answers = [
    // The page that says it comes last in the run: the whole run stays as written.
    `${claim} ${run([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 20])}. Fine.`,
    // It comes first.
    `${claim} ${run([20, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])}. Fine.`,
    // No page of the run says it: each marker goes to the page that does, once.
    `${claim} ${run([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])}. Fine.`,
    // Joined by dashes, each marker is a group of its own that follows the dash before it, also after a first marker
    // that names no passage.
    `${claim} [21] - [10] - [9] - [1] - [9] - [10] - [11] - [12] - [13] - [20]. Fine.`,
    `${claim} [21] - [10-12] - [9] ([1], [9]) - [10] - [20]. Fine.`,
    // A group in parentheses stands alone: the group after it follows only what comes between them, and stays.
    `${claim} ([9]) [2]. Fine.`,
    `${claim} ([9]) ; [13] [2] [1][10]. Fine.`,
  ];
  const streamed = (pieces: string[], sources: SourcePassage[]) => {
    const marks = streamedMarks(() => sources);
    return pieces.map((p) => marks.take(p)).join("") + marks.take("", true);
  };
  const cases: [string, SourcePassage[]][] = [
    ...answers.map((a): [string, SourcePassage[]] => [a, twenty]),
    [answers[2]!, laws],
    // A group in parentheses right after a marker that stays (a law text's) follows only the space before it, and stays.
    [`${claim} [1] ([13], [14], [15], [16], [17], [18], [19], [13], [14], [15]). Fine.`, laws],
  ];

  it("sends the stored numbers wherever the pieces are cut", () => {
    for (const [answer, sources] of cases) {
      const stored = citedAnswer(answer, sources).text;
      expect(streamed([answer], sources), answer).toBe(stored);
      expect(streamed([...answer], sources), answer).toBe(stored);
      for (let at = 1; at < answer.length; at++) expect(streamed([answer.slice(0, at), answer.slice(at)], sources), `${answer} @${at}`).toBe(stored);
      const start = claim.length - 4;
      for (let a = start; a < answer.length; a += 3) {
        for (let b = a + 1; b < answer.length; b += 2) expect(streamed([answer.slice(0, a), answer.slice(a, b), answer.slice(b)], sources), `${answer} @${a},${b}`).toBe(stored);
      }
    }
    expect(citedAnswer(answers[0]!, twenty).text).toContain("[1], [2]");
    expect(citedAnswer(answers[2]!, twenty).text).toBe(`${claim} [20]. Fine.`);
    expect(citedAnswer(answers[2]!, laws).text).toBe(`${claim} ${run([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 20])}. Fine.`);
    expect(citedAnswer(answers[5]!, twenty).text).toBe(`${claim} ([20]) [2]. Fine.`);
    // The marker that names no passage goes; the others follow a dash, not the claim, and stay.
    expect(citedAnswer(answers[3]!, twenty).text).toBe(`${claim} - [10] - [9] - [1] - [9] - [10] - [11] - [12] - [13] - [20]. Fine.`);
  });
});
