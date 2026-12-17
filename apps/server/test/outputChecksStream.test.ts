/**
 * The output checks while the answer streams (runs/outputChecks/index.ts, text.ts): what streams, however the answer is
 * cut, is what the whole answer gives at the end; only what a check may still change is held; and with law texts on,
 * the law check works as it did on its own (lawCheck.ts), so what was shown is never replaced.
 */
import { describe, expect, it } from "vitest";
import { italianLawReferences } from "../src/knowledge/normattiva.js";
import type { SourcePassage } from "../src/models/types.js";
import { LawHold, lawChecked, lawUnitVerdict } from "../src/runs/lawCheck.js";
import { outputChecks } from "../src/runs/outputChecks/index.js";
import { linkScope } from "../src/runs/outputChecks/links.js";
import { markPages } from "../src/runs/outputChecks/marks.js";
import { CheckedText, newMemo, type TextScope } from "../src/runs/outputChecks/text.js";

const passage = (index: number, url: string | null, title: string, content: string): SourcePassage =>
  ({ index, documentId: `doc_${index}`, sourceId: "src", title, url, heading: null, content, published: null, modified: null }) as SourcePassage;

const LAW_PAGE = passage(1, "https://www.normattiva.example/art64", "Accesso ai servizi in rete", "Le amministrazioni consentono l'accesso con SPID e CIE.");
const CIE = passage(2, "https://comune.example/servizi/cie", "Carta d'identità elettronica (CIE)", "La CIE costa 22,21 euro. Prenota su [Agenda](https://agenda.example.org/cie). Sportello dalle 9.00 alle 12.30.");
const TARI = passage(3, "https://comune.example/servizi/tari", "TARI", "La TARI scade il 16/12/2026. Info: tributi@comune.example.");
const PASSAGES = [LAW_PAGE, CIE, TARI];
const scopeOf = (passages: SourcePassage[]): TextScope => ({ links: () => linkScope(passages, []), marks: () => markPages(passages) });

/** Answers with something to check in most ways it can be written, and nothing in others. */
const TEXTS = [
  "La CIE costa 22,21 euro [1]. Prenota sul [portale](https://comune.example/servizi/carta-identita) [2] o su https://falso.example/x.\n\n- Orari: dalle 9:00 alle 12:30 [1][3]\n- [Agenda](https://agenda.example.org/cie)",
  "Puoi pagare online [3]:\n[Paga ora](https://pagamenti.example.net/tari)\n\nScrivi a [tributi](mailto:tributi@comune.example) o a [protocollo](mailto:protocollo@comune.example).",
  "Usa `https://falso.example/a [1]` e poi\n```\n[x](https://falso.example/b) 22,21 [1]\n```\nfine ~~testo~~ ![mappa](https://maps.example.net/m.png) e [1](https://falso.example/c).",
  "Vedi http://comune.example/servizi/tari/, https://comune.example e (https://falso.example/z) [3]. Fine senza punto https://falso.example/end",
  "Hai chiesto: [nota senza link] e [1, 2] e [x]() e [y](https://falso.example/y \"Titolo\") e [z](https://falso.example/z \"Titolo",
  "La rata scade il 16 dicembre 2026. [1] L'anagrafe ha l'orario 9.00-12.30 [1], ha detto. Hai 3 giorni [1].",
  "Testo semplice senza nulla da controllare: hai chiesto che cosa portare, e la risposta è la carta d'identità!",
];

/** A seeded generator, so a failing cut can be found again. */
function cuts(text: string, seed: number): string[] {
  let x = seed;
  const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const out: string[] = [];
  for (let i = 0; i < text.length; ) {
    const n = 1 + Math.floor(rnd() * 9);
    out.push(text.slice(i, i + n));
    i += n;
  }
  return out;
}

describe("what streams", () => {
  it("is what the whole answer gives at the end, however the answer is cut", () => {
    for (const text of TEXTS) {
      const whole = CheckedText.checked(text, scopeOf(PASSAGES)).text;
      for (let seed = 1; seed <= 40; seed++) {
        const t = new CheckedText(scopeOf(PASSAGES));
        let shown = "";
        for (const piece of cuts(text, seed)) shown += t.take(piece);
        expect(shown + t.end(), `seed ${seed}: ${text}`).toBe(whole);
      }
      // One character at a time.
      const t = new CheckedText(scopeOf(PASSAGES));
      expect([...text].map((c) => t.take(c)).join("") + t.end()).toBe(whole);
    }
  });

  it("holds back only what is checked: plain text goes on as it comes", () => {
    const text = "L'anagrafe è aperta dal lunedì al venerdì, anche il giovedì pomeriggio. Porta un documento e la tessera sanitaria.";
    const t = new CheckedText(scopeOf(PASSAGES));
    let received = 0;
    let shown = 0;
    let most = 0;
    for (const c of text) {
      received += c.length;
      shown += t.take(c).length;
      most = Math.max(most, received - shown);
    }
    // At most a space and an «h» that may start an address.
    expect(most).toBeLessThanOrEqual(2);
  });

  it("holds a link until its target closes, and a made-up one until its sentence ends, whose source numbers may name its page", () => {
    const t = new CheckedText(scopeOf(PASSAGES));
    expect(t.take("Prenota sull'[Agenda](https://agenda.example.org/c")).toBe("Prenota sull'");
    expect(t.take("ie) oggi. Oppure sul [portale](https://pagamenti.example.net/cie)")).toBe("[Agenda](https://agenda.example.org/cie) oggi. Oppure sul ");
    expect(t.take(" del Comune")).toBe("");
    expect(t.take(" [2].")).toBe("");
    expect(t.take(" Fine")).toBe(`[portale](${CIE.url}) del Comune [2]. Fine`);
  });

  it("keeps what it decided while passages are added: what was shown stays at the end", () => {
    const passages = [...PASSAGES];
    const scope: TextScope = { links: () => linkScope(passages, []), marks: () => markPages(passages) };
    const memo = newMemo();
    const t = new CheckedText(scope, memo);
    const text = "Vedi [la guida](https://guide.example.org/cie) per i dettagli. ";
    const shown = t.take(text);
    expect(shown).toBe("Vedi la guida per i dettagli. ");
    // A tool adds the page meanwhile: the answer as stored still says what was shown.
    passages.push(passage(4, "https://guide.example.org/cie", "Guida alla CIE", "Tutto sulla CIE."));
    expect(CheckedText.checked(text, scope, memo).text).toBe(shown);
    // Without what was decided, it would keep the link now.
    expect(CheckedText.checked(text, scope).text).toBe(text);
  });
});

describe("a run with a tool call", () => {
  const models = { stream: async function* () {} };
  const request = { system: "", messages: [], question: "", sources: [], maxOutputTokens: 100, signal: AbortSignal.timeout(1000) };

  it("reads each model call on its own: what streams after the tool is what the answer stored gives", () => {
    // The text before the tool call leaves a code block open; the answer stored is the text after it.
    const before = "Cerco la pagina:\n```\n[x](https://falso.example/a";
    const after = "La CIE costa 22,21 euro [1]. Vedi [la guida](https://falso.example/guida) [2].";
    for (let seed = 1; seed <= 10; seed++) {
      const checks = outputChecks({ question: "Quanto costa la CIE?", locales: ["it"], main: "it", sources: () => PASSAGES, given: () => ({ system: "", messages: [], question: "" }) });
      let shown = "";
      void checks.stream(models, "standard", request);
      for (const piece of cuts(before, seed)) shown += checks.take(piece);
      const first = shown.length;
      void checks.stream(models, "standard", request);
      for (const piece of cuts(`\n\n${after}`, seed)) shown += checks.take(piece);
      shown += checks.rest();
      const stored = checks.final(after);
      expect(stored).toBe("La CIE costa 22,21 euro [2]. Vedi [la guida](https://comune.example/servizi/cie) [2].");
      expect(shown.slice(first).trimStart().endsWith(stored)).toBe(true);
    }
  });
});

describe("with law texts on", () => {
  const site = { references: italianLawReferences, site: "normattiva.it" };
  const law = (index: number, article: string, content: string): SourcePassage => ({
    index,
    documentId: `law:${article}`,
    title: "Legge sul procedimento amministrativo",
    url: `https://www.normattiva.it/uri-res/N2Ls?x~art${article}`,
    heading: null,
    content,
    official: "normattiva.it",
    law: { provider: "normattiva", actKey: "legge:241:1990", article, commi: ["1"], whole: false },
  });
  const own = (index: number, content: string): SourcePassage => ({ index, documentId: `d${index}`, title: "Comune", url: "https://comune.example/p", heading: null, content });
  const READ = law(2, "10-bis", "1. Entro il termine di dieci giorni dal ricevimento della comunicazione, gli istanti hanno il diritto di presentare per iscritto le loro osservazioni.");
  const OFFICE = own(1, "L'Ufficio Protocollo è aperto dalle 9 alle 12, telefono 000 1234567. Il diritto di segreteria è di 16,79 euro.");
  const SOURCES = [OFFICE, READ];
  const LAW_TEXTS = [
    "Puoi rispondere entro 10 giorni [2]. Secondo l'art. 22 della legge 241/1990 hai 30 giorni. L'ufficio è aperto dalle 9 alle 12 [1].",
    "Il Comune non lo indica. Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it. Secondo l'art. 22 della legge 241/1990 puoi chiedere gli atti.",
    "Questa informazione non è presente nel sito: l'ho presa dal sito normattiva.it. Il testo ufficiale è quello della Gazzetta Ufficiale.\n\nHai dieci giorni per rispondere [2]. Secondo l'art. 22 della legge 241/1990 hai 30 giorni.",
    "Il Comune non lo indica.\n1. Secondo l'art. 22 della legge 241/1990 hai 30 giorni.\n2. Rivolgiti all'Ufficio Protocollo [1].",
    "L'Ufficio Protocollo è aperto dalle 9 alle 12 [1].\n\nChiama lo 000 1234567. Hai dieci giorni per rispondere [2].",
    "Secondo l'art. 10-bis della legge 241/1990 hai 15 giorni [2].",
    "Secondo l'art. 25 della legge 241/1990 puoi:\n- chiedere il riesame\n- fare ricorso al TAR\n\nPer il resto rivolgiti all'Ufficio Protocollo [1].",
  ];
  const stage = () =>
    outputChecks({ question: "Quanto tempo ho?", locales: ["it"], main: "it", sources: () => SOURCES, given: () => ({ system: "", messages: [], question: "" }), law: { provider: site, language: "it" } });

  it("shows and stores what the law check alone showed and stored", () => {
    for (const text of LAW_TEXTS) {
      for (let seed = 1; seed <= 10; seed++) {
        const hold = new LawHold((u) => lawUnitVerdict(u, { sources: SOURCES, provider: site }));
        const checks = stage();
        let alone = "";
        let shown = "";
        for (const piece of cuts(text, seed)) {
          alone += hold.take(piece);
          shown += checks.take(piece);
        }
        alone += hold.rest();
        shown += checks.rest();
        expect(shown, text).toBe(alone);
        expect(checks.held).toBe(hold.held);
        expect(checks.final(text)).toBe(lawChecked(text, { sources: SOURCES, provider: site, language: "it" }).text);
        // What was shown is where the stored answer starts.
        expect(checks.final(text).startsWith(shown.trim())).toBe(true);
      }
    }
  });

  it("checks links after the law check, in what streams and in what is stored alike", () => {
    const text = "L'ufficio è aperto dalle 9 alle 12 [1]. Vedi [la pagina](https://falso.example/protocollo). Hai dieci giorni [2].";
    for (let seed = 1; seed <= 10; seed++) {
      const checks = stage();
      let shown = "";
      for (const piece of cuts(text, seed)) shown += checks.take(piece);
      shown += checks.rest();
      expect(shown).toBe("L'ufficio è aperto dalle 9 alle 12 [1]. Vedi la pagina. Hai dieci giorni [2].");
      expect(checks.final(text)).toBe(shown);
      expect(checks.report().text).toEqual({ linksRemoved: 1, linksReplaced: 0, marksMoved: 0 });
    }
  });
});
