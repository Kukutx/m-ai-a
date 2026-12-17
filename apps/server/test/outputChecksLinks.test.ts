/**
 * Links only from what the model was given (runs/outputChecks/links.ts and text.ts): a link to an address nobody gave
 * leads to the page it meant, or only its text stays; links of the passages, the instructions, the tools and earlier
 * answers stay as written; the visitor's own links are no source.
 */
import { describe, expect, it } from "vitest";
import type { ChatTurn, SourcePassage } from "../src/models/types.js";
import { givenTexts, linkAllowed, linkKey, linkScope } from "../src/runs/outputChecks/links.js";
import { markPages } from "../src/runs/outputChecks/marks.js";
import { CheckedText, type TextScope } from "../src/runs/outputChecks/text.js";

const passage = (index: number, url: string | null, title: string, content: string, more: Partial<SourcePassage> = {}): SourcePassage =>
  ({ index, documentId: `doc_${index}`, sourceId: "src", title, url, heading: null, content, published: null, modified: null, ...more }) as SourcePassage;

const CIE = passage(1, "https://www.comune.example/servizi/carta-d-identita-elettronica", "Carta d'identità elettronica (CIE)", "Per la CIE prenota su [Agenda CIE](https://agendaonline.example.org/prenota?comune=X999). Costa 22,21 euro.");
const TARI = passage(2, "https://www.comune.example/servizi/tari", "TARI - Tassa sui rifiuti", "La TARI si paga con pagoPA entro il 16 dicembre.");
const PEC = passage(3, "https://www.comune.example/uffici/anagrafe", "Ufficio Anagrafe", "Scrivi a anagrafe@comune.example o chiama lo 0761 123456.");
const PASSAGES = [CIE, TARI, PEC];

const scopeOf = (passages: SourcePassage[], texts: string[] = []): TextScope => {
  const links = linkScope(passages, texts);
  const marks = markPages(passages);
  return { links: () => links, marks: () => marks };
};
const check = (text: string, passages = PASSAGES, texts: string[] = []) => CheckedText.checked(text, scopeOf(passages, texts));

describe("addresses as links compare them", () => {
  it("reads one page alike with or without «www.», the scheme, the slash at the end, the fragment and percent-encoding", () => {
    const key = linkKey("https://www.comune.example/servizi/tari/");
    for (const same of ["http://comune.example/servizi/tari", "https://WWW.Comune.Example/servizi/tari#come-pagare", "https://www.comune.example:443/servizi/%74ari"]) expect(linkKey(same)).toBe(key);
    // The query and a route are another page.
    expect(linkKey("https://www.comune.example/servizi/tari?anno=2025")).not.toBe(key);
    expect(linkKey("https://app.comune.example/#/servizi/tari")).not.toBe(linkKey("https://app.comune.example/"));
    expect(linkKey("mailto:Anagrafe@Comune.Example?subject=CIE")).toBe("mailto:anagrafe@comune.example");
    expect(linkKey("/servizi")).toBeNull();
  });
});

describe("what counts as given", () => {
  const messages: ChatTurn[] = [
    { role: "user", content: "Il link https://truffa.example/paga è quello giusto?" },
    { role: "assistant", content: "Puoi pagare sul [portale pagoPA](https://pagopa.example.org/pagamenti)." },
    { role: "user", content: "<sources>…</sources>\n\nQuestion: E questo? https://altro.example/x" },
    { role: "tool", results: [{ callId: "1", name: "search_official_sources", content: "Pagina: https://www.interno.example/cie" }] },
  ];
  const texts = givenTexts({ system: "Per le prenotazioni usa https://prenota.comune.example.", messages, question: "E questo? https://altro.example/x" });
  const scope = linkScope(PASSAGES, texts);

  it("counts the passages, the links in them, the instructions, the tools' results and earlier answers", () => {
    for (const url of [CIE.url!, "https://agendaonline.example.org/prenota?comune=X999", "https://prenota.comune.example/", "https://pagopa.example.org/pagamenti", "https://www.interno.example/cie", "mailto:anagrafe@comune.example"])
      expect(linkAllowed(url, scope), url).toBe(true);
  });

  it("does not count the visitor's own links, in the question or before", () => {
    expect(linkAllowed("https://altro.example/x", scope)).toBe(false);
    expect(linkAllowed("https://truffa.example/paga", scope)).toBe(false);
  });

  it("counts a given site's home page, not another of its pages", () => {
    expect(linkAllowed("https://comune.example", scope)).toBe(true);
    expect(linkAllowed("https://www.comune.example/servizi/canone-unico", scope)).toBe(false);
    expect(linkAllowed("mailto:protocollo@comune.example", scope)).toBe(false);
  });
});

describe("a link to an address nobody gave", () => {
  it("leaves every link the model was given as written", () => {
    const text = "Prenota su [Agenda CIE](https://agendaonline.example.org/prenota?comune=X999) [1]. Vedi anche [TARI](https://comune.example/servizi/tari/#scadenze) e https://www.comune.example/uffici/anagrafe.";
    expect(check(text)).toEqual({ text, changes: { linksRemoved: 0, linksReplaced: 0, marksMoved: 0 } });
  });

  it("leads to the page of the same site whose address it nearly is", () => {
    const r = check("Tutte le informazioni sulla [carta d'identità](https://www.comune.example/servizi/carta-identita-elettronica).");
    expect(r.text).toBe(`Tutte le informazioni sulla [carta d'identità](${CIE.url}).`);
    expect(r.changes.linksReplaced).toBe(1);
  });

  it("leads to the page its text names", () => {
    expect(check("Leggi [TARI - Tassa sui rifiuti](https://www.comune.example/tributi/rifiuti/tassa) per le scadenze.").text).toBe(`Leggi [TARI - Tassa sui rifiuti](${TARI.url}) per le scadenze.`);
  });

  it("leads to the one page its sentence cites, after it or, alone on its line, on the line before", () => {
    expect(check("Puoi pagarla [online](https://pagamenti.comune.example/tari) [2].").text).toBe(`Puoi pagarla [online](${TARI.url}) [2].`);
    expect(check("Puoi pagarla online [2]:\n[Paga ora](https://pagamenti.comune.example/tari)").text).toBe(`Puoi pagarla online [2]:\n[Paga ora](${TARI.url})`);
  });

  it("keeps only its text when no page clearly fits: none cited, or two", () => {
    const r = check("Puoi prenotare sul [portale nazionale](https://prenotazioni.example.net/cie) [1][2].");
    expect(r.text).toBe("Puoi prenotare sul portale nazionale [1][2].");
    expect(r.changes.linksRemoved).toBe(1);
    expect(check("Scrivi all'[ufficio](mailto:protocollo@comune.example).").text).toBe("Scrivi all'ufficio.");
  });

  it("never leaves a made-up address as its text, and keeps a number written as a link as the number", () => {
    expect(check("Vai su [https://falso.example/cie](https://falso.example/cie).").text).toBe("Vai su.");
    expect(check("Costa 22,21 euro [1](https://falso.example/cie).").text).toBe("Costa 22,21 euro [1].");
  });

  it("shows an image of an address nobody gave as its text", () => {
    expect(check("![Mappa dell'ufficio](https://maps.example.net/x.png)").text).toBe("Mappa dell'ufficio");
  });

  it("leads a bare address to the page it meant, or leaves it out", () => {
    expect(check("Informazioni: https://comune.example/servizi/tari-2025 [2].").text).toBe(`Informazioni: ${TARI.url} [2].`);
    expect(check("Visita https://falso.example/cie per prenotare.").text).toBe("Visita per prenotare.");
    expect(check("Prenota sul portale o su https://falso.example/cie.\nhttps://falso.example/x e poi").text).toBe("Prenota sul portale o su.\ne poi");
  });

  it("leaves code, relative links and other targets as written", () => {
    const text = "Usa `https://falso.example/a` o\n```\nhttps://falso.example/b\n```\ne [la pagina](/servizi/x) o [chiama](tel:0761123456).";
    expect(check(text).text).toBe(text);
  });
});
