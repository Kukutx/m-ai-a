/**
 * Answers that only quote passages name what they quote neutrally, in every language (the sources, the office in charge;
 * not a product's documentation or a support team), and end an excerpt at the end of a sentence: never after an abbreviation of a law or a
 * reference («art.», «n.», «D.Lgs.»), a title, a dotted short form or a list's number.
 */
import { describe, expect, it } from "vitest";
import { LANGUAGE_FILES } from "../src/i18n/languages/index.js";
import { ExtractiveChat, lastSentenceEnd } from "../src/models/extractive.js";
import type { ChatRequest } from "../src/models/types.js";

/** The text up to the sentence end lastSentenceEnd finds, or null. */
const upToEnd = (text: string) => {
  const i = lastSentenceEnd(text);
  return i < 0 ? null : text.slice(0, i + 1);
};

describe("the end of a sentence", () => {
  it("is not after an abbreviation of a law or a reference", () => {
    expect(upToEnd("Si presenta ai sensi dell'art. 46 del D.P.R. n. 445/2000. Il modulo si scarica")).toBe("Si presenta ai sensi dell'art. 46 del D.P.R. n. 445/2000.");
    expect(upToEnd("Come previsto dal D.Lgs. 33/2013, art. 5, co. 2, lett. b")).toBeNull();
    expect(upToEnd("Vedi la L. 241/1990 e il Reg. UE 2016/679 e gli artt. 4 e 5 e l'all. 2 a pag. 3")).toBeNull();
    expect(upToEnd("Rivolgersi al Sig. Rossi o alla Dott.ssa Bianchi, tel. 035 123")).toBeNull();
    expect(upToEnd("Documenti, certificati, ecc. e moduli")).toBeNull();
    expect(upToEnd("Porta un documento (es. la carta d'identità) allo sportello")).toBeNull();
    // Dotted short forms not in any list.
    expect(upToEnd("Lo prevede il D.M. 12/2020 del Ministero")).toBeNull();
    expect(upToEnd("Sie brauchen Unterlagen, z.B. Pass und Meldebescheinigung")).toBeNull();
  });

  it("is after a number that closes a reference", () => {
    expect(upToEnd("Lo prevede l'art. 5. Il modulo si scarica")).toBe("Lo prevede l'art. 5.");
    expect(upToEnd("Gli uffici aprono alle 9. Il sabato sono chiusi")).toBe("Gli uffici aprono alle 9.");
  });

  it("is not after a list's number", () => {
    expect(upToEnd("Servono: 1. Il modulo firmato. 2. La carta d'identità")).toBe("Servono: 1. Il modulo firmato.");
    expect(upToEnd("1. Compila il modulo")).toBeNull();
    expect(upToEnd("Das Büro ist ab dem 1. März geöffnet. Danach")).toBe("Das Büro ist ab dem 1. März geöffnet.");
    expect(upToEnd("Das Büro ist ab dem 1. März geöffnet")).toBeNull();
  });

  it("is after a word that is an abbreviation only before a number", () => {
    expect(upToEnd("That's all. Then fill in the form")).toBe("That's all.");
    expect(upToEnd("Fill in form No. 5 and send it")).toBeNull();
    expect(upToEnd("Public art. Then the museum")).toBe("Public art.");
  });

  it("is after an address and in Chinese and Japanese", () => {
    expect(upToEnd("Scrivi a info@comune.example.org. Il modulo")).toBe("Scrivi a info@comune.example.org.");
    expect(upToEnd("Il sito è www.example.org. Poi")).toBe("Il sito è www.example.org.");
    expect(upToEnd("请携带身份证。办理时间")).toBe("请携带身份证。");
  });
});

describe("an excerpt of an answer that only quotes", () => {
  const quote = async (content: string) => {
    let text = "";
    const passage = { index: 1, documentId: "d1", title: "Servizio", url: null, heading: null, content };
    const req = { system: "", messages: [], question: "", sources: [passage], maxOutputTokens: 100, signal: new AbortController().signal, language: "it" } as ChatRequest;
    for await (const c of new ExtractiveChat().stream(req)) if (c.type === "text") text += c.text;
    return text;
  };

  it("ends at the sentence before one with references, not inside it", async () => {
    const first = "Il contributo spetta alle famiglie residenti con figli a carico e un ISEE in corso di validità, " +
      "secondo le soglie che la Giunta approva ogni anno e pubblica nella sezione dedicata del sito istituzionale, insieme al modulo da compilare.";
    const second = "La dichiarazione sostitutiva si rende ai sensi dell'art. 46 e dell'art. 47 del D.P.R. n. 445/2000, " +
      "come richiamato dal D.Lgs. 33/2013, art. 5, co. 2, lett. b, e dalla L. 241/1990, e va firmata dal richiedente o da un suo delegato con delega scritta e copia del documento.";
    expect(first.length).toBeGreaterThan(210);
    expect(first.length + 1 + second.length).toBeGreaterThan(420);
    const text = await quote(`${first} ${second}`);
    expect(text).toContain(`${first} …`);
    expect(text).not.toContain("art. 46");
  });
});

describe("the texts of an answer that only quotes", () => {
  it("name the sources and the office in charge, not documentation or a support team", () => {
    const named = /document|support|soporte|assistance|atendimento|ドキュメント|サポート|文档|客服/i;
    for (const [code, file] of Object.entries(LANGUAGE_FILES)) {
      expect(file.messages.extractiveIntro, code).not.toMatch(named);
      expect(file.messages.extractiveNothing, code).not.toMatch(named);
    }
  });
});
