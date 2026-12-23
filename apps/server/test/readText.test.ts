/** What is read from outside texts: titles, dates, entities, links, addresses. */
import { describe, expect, it } from "vitest";
import type { ExtractedDocument } from "../src/knowledge/extract.js";
import { decodeEntities, hasHtmlTag } from "../src/knowledge/connectors/jsonApi.js";
import { headerColumns } from "../src/knowledge/answersFile.js";
import { normalizeUrl } from "../src/knowledge/crawl.js";
import { withoutMarks } from "../src/knowledge/normattiva.js";
import { parseLlmsTxt, readTask } from "../src/knowledge/readText.js";

const read = (kind: "text" | "markdown", text: string, name: string) =>
  readTask({ kind, bytes: Buffer.from(text), contentType: "", name, baseUrl: undefined }) as ExtractedDocument;
const markdown = (text: string) => read("markdown", text, "il-file.md");

describe("a text of an api item", () => {
  it.each([
    ["<p>testo</p>", true],
    ["testo<BR/>", true],
    ["<a\nhref='/x'>x", true],
    ["<p senza fine", false],
    ["> <p", false],
    ["<path>", false],
    ["2 < 3 e 4 > 1", false],
  ])("whether %j holds a tag: %j", (text, held) => {
    expect(hasHtmlTag(text)).toBe(held);
  });
});

describe("entities", () => {
  it("are read alone and beside others", () => {
    const alone: [string, string][] = [["&egrave;", "è"], ["&Egrave;", "È"], ["&amp;lt;", "&lt;"], ["&nbsp;", "\u00a0"], ["&semi;", ";"], ["&#59;", ";"], ["&#X27;", "'"], ["&#0065;", "A"], ["&no;", "&no;"], ["& amp;", "& amp;"], ["\u0001-\u0001", "\u0001-\u0001"]];
    for (const [written, text] of alone) expect(decodeEntities(written), written).toBe(text);
    expect(decodeEntities(alone.map(([written]) => written).join(""))).toBe(alone.map(([, text]) => text).join(""));
    expect(decodeEntities("L&#39;ufficio &egrave; aperto dal luned&igrave;.")).toBe("L'ufficio è aperto dal lunedì.");
  });
});

describe("the text of a law", () => {
  it.each([
    ["Art. 1\n\n((Il termine e' di\ntrenta giorni )).", "Art. 1\nIl termine e' di\ntrenta giorni."],
    ["((a ))", "a"],
    ["a \n )) b", "a b"],
    ["(( a\r\n\r\n))))", "a"],
    ["a )\u00a0))", "a )"],
    [" ))", ""],
  ])("is read without the amendment marks: %j", (written, text) => {
    expect(withoutMarks(written)).toBe(text);
  });
});

describe("the first row of a file of answers", () => {
  it("names its columns with marks around the words", () => {
    expect(headerColumns([`"'# *Domanda*: " `, "**Risposta:**"])).toEqual({ question: 0, answer: 1 });
    expect(headerColumns([`"":`, "id", "Q:", "a'"])).toEqual({ question: 2, answer: 3 });
  });
});

describe("addresses", () => {
  it.each([
    // Without any of them, as written.
    ["a=b%20c&d=e+f", "?a=b%20c&d=e+f"],
    ["a=%zz&", "?a=%zz&"],
    ["", "?"],
    ["a=b%20c&ref=1&d=e+f", "?a=b+c&d=e+f"],
    ["UTM_Source=x&id=2&utm_medium=y", "?id=2"],
    ["%72ef=1&id=2", "?id=2"],
    ["id=2&ref", "?id=2"],
    ["q=1'2&gclid=&a=~!*()", "?q=1%272&a=%7E%21*%28%29"],
    ["è=à&_ga=1", "?%C3%A8=%C3%A0"],
    ["ref=1#ref=1", ""],
  ])("lose the parameters that only track a visit: %j", (written, kept) => {
    expect(normalizeUrl(`https://example.org/p%20q?${written}`)).toBe(`https://example.org/p%20q${kept}`);
  });
});

describe("the title and the dates of a text", () => {
  it.each([
    ["\t # Con rientro\nx", "Con rientro"],
    ["\n \n\n# Dopo righe vuote", "Dopo righe vuote"],
    ["testo # non è un titolo\r\n# Vero titolo\r\n", "Vero titolo"],
    ["#senza spazio\n## Secondo livello\n# Primo", "Primo"],
    ["testo", "il file"],
  ])("the heading of %j", (text, title) => {
    expect(markdown(text).title).toBe(title);
  });

  it.each([
    [`"Orari dell'ufficio"`, "Orari dell'ufficio"],
    [`'Orari'  \t`, "Orari"],
    [`"Solo all'inizio`, "Solo all'inizio"],
    [`solo alla fine"`, "solo alla fine"],
    [`Città e "servizi"`, `Città e "servizi`],
    [`"`, `"`],
    // On the next line, indented.
    ["\n  Lungo", "Lungo"],
    [`\n\t"Lungo titolo"  `, "Lungo titolo"],
    // Nothing written: the text's own heading.
    ["", "Dal testo"],
    [" \t", "Dal testo"],
    [`""`, "Dal testo"],
    ["''  ", "Dal testo"],
    [`"  "`, "Dal testo"],
    ["\ndate: 2026-07-01", "Dal testo"],
    ["\n\ntags:\n  - uno", "Dal testo"],
    ["\n- uno\n- due", "Dal testo"],
    ["\n  - uno\n  - due", "Dal testo"],
  ])("the front matter title %j", (written, title) => {
    for (const eol of ["\n", "\r\n"]) {
      expect(markdown(["---", `title: ${written.replaceAll("\n", eol)}`, "---", "# Dal testo"].join(eol)).title).toBe(title);
    }
  });

  it("the name of a file without a title of its own, also with a % that encodes nothing", () => {
    const named = (name: string) => read("text", "testo", name).title;
    expect(["sconto 20%.txt", "100%_gratis.md", "citt%C3%A0.txt", "citt%C3%A0 20%.txt"].map(named)).toEqual(["sconto 20%", "100% gratis", "città", "citt%C3%A0 20%"]);
    expect(readTask({ kind: "pdf", pages: ["testo"], totalPages: 1, title: null, name: "sconto 20%.pdf" })).toMatchObject({ title: "sconto 20%", text: "testo" });
    expect(readTask({ kind: "docx", html: "<p>testo</p>", name: "sconto 20%.docx" })).toMatchObject({ title: "sconto 20%", text: "testo" });
  });

  it("the dates beside an empty title, and an empty date", () => {
    expect(markdown("---\ntitle:\ndate: 2026-07-01\n---\n# Dal testo")).toMatchObject({ title: "Dal testo", published: "2026-07-01", modified: null });
    expect(markdown("---\ndate:\nupdated: 2026-07-02\ntitle: Orari\n---\nx")).toMatchObject({ title: "Orari", published: null, modified: "2026-07-02" });
  });

  it("the links of an llms.txt file, one of them inside another's text", () => {
    const md = `# Sito\n- [Guida](/guida.md "La guida"): testo\n- [![logo](/logo.png)](/home)\n- [FAQ](<https://example.org/faq#x>)\n- [Guida](/guida.md)`;
    expect(parseLlmsTxt(md, "https://example.org/llms.txt")).toEqual(["https://example.org/guida.md", "https://example.org/logo.png", "https://example.org/faq"]);
  });
});
