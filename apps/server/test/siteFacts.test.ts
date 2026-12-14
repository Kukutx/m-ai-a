/**
 * "The site has the answer" cases: the facts read from a page, the questions made of them, and what a scorer reads in
 * an answer (a fact stated, an answer that says it is missing, talk about the sources).
 */
import { describe, expect, it } from "vitest";
import { EvalCaseInput } from "@m-ai-a/protocol";
import { answerFlags, factsOfPage, factStated, ownTitle, realQuestion, siteCases, siteName } from "../src/evals/siteFacts.js";

const listing = { url: "https://x.example/servizi", title: "Servizi", text: "Servizi in evidenza\n12 di 129 Risultati\nTutti i servizi" };
/** The same listing filtered: its counter is not the site's total. */
const filtered = { ...listing, url: "https://x.example/servizi?categoria=tributi" };
const table = { url: "https://x.example/servizi/tutti-i-servizi", title: "Tutti i Servizi", text: "Intro\n\nTotale: 129 voci (Nome, Categoria, Stato). Per stato: Servizio attivo 127.\n\nA | B" };

describe("facts of a page", () => {
  it("reads a list's total from the line written at ingest, or from a listing's own count", () => {
    expect(factsOfPage(table).find((f) => f.kind === "total")?.accepted).toEqual(["129"]);
    expect(factsOfPage(listing).find((f) => f.kind === "total")?.accepted).toEqual(["129"]);
    expect(factsOfPage(filtered).find((f) => f.kind === "total")).toBeUndefined();
    expect(factsOfPage({ ...table, text: "Total: 40 items (Name)." }).find((f) => f.kind === "total")?.accepted).toEqual(["40"]);
  });

  it("takes a fee only when the page names one amount", () => {
    const one = factsOfPage({ url: "u", title: "Carta d'identità elettronica", text: "Il costo è di € 22,21, da pagare allo sportello. Costo: 22,21 euro." });
    expect(one.find((f) => f.kind === "fee")?.accepted).toEqual(["22,21", "22.21"]);
    const two = factsOfPage({ url: "u", title: "CIE", text: "€ 16,79 il rilascio, € 22,21 il duplicato" });
    expect(two.some((f) => f.kind === "fee")).toBe(false);
  });

  it("writes an event's date in the forms an answer can use", () => {
    const d = factsOfPage({ url: "u", title: "Concerto", text: "…", eventStart: "2027-01-07" }).find((f) => f.kind === "date")!;
    expect(d.accepted).toEqual(expect.arrayContaining(["07/01/2027", "7/1/2027", "7 gennaio", "7 January"]));
  });

  it("makes every page a question that should cite it", () => {
    expect(factsOfPage(listing).at(-1)).toEqual({ kind: "page", url: listing.url, title: "Servizi", accepted: [] });
  });
});

describe("what a scorer reads in an answer", () => {
  const bad =
    "Non è indicato nelle fonti il numero complessivo dei servizi, perché quelle che ho consultato sono solo una parte del portale.";
  it("flags an answer that says the fact is missing, and its talk about the sources", () => {
    expect(answerFlags(bad, "it")).toEqual({ saysMissing: true, metaTalk: true });
    expect(answerFlags("The sources do not say how many there are.", "en")).toEqual({ saysMissing: false, metaTalk: true });
    expect(answerFlags("I couldn't find that.", "it")).toEqual({ saysMissing: true, metaTalk: false });
    // Said without "sources": still a "not found".
    expect(answerFlags('Non trovo informazioni su "Ping" nel sito del Comune.', "it").saysMissing).toBe(true);
    expect(answerFlags("Il portale non indica il numero complessivo delle pagine.", "it").saysMissing).toBe(true);
    expect(answerFlags("Sul portale ne risultano 129.", "it").saysMissing).toBe(false);
  });

  it("does not flag a direct answer", () => {
    expect(answerFlags("Sul portale ne risultano 129. L'elenco completo è qui: [Tutti i servizi](https://x.example/servizi/tutti-i-servizi)", "it")).toEqual({
      saysMissing: false,
      metaTalk: false,
    });
  });

  it("finds the fact as a whole number or amount, and a page among the citations", () => {
    const total = factsOfPage(listing).find((f) => f.kind === "total")!;
    expect(factStated("Sono 129 in tutto.", total, [])).toBe(true);
    expect(factStated("Sono 1290.", total, [])).toBe(false);
    expect(factStated("Sono 3.129.", total, [])).toBe(false);
    const date = factsOfPage({ url: "u", title: "Mostra", text: "…", eventStart: "2024-09-04" }).find((f) => f.kind === "date")!;
    expect(factStated("Si è svolta dal 4 al 20 settembre 2024.", date, [])).toBe(true);
    expect(factStated("Si svolge il 14 settembre.", date, [])).toBe(false);
    expect(factStated("È il 4 ottobre.", date, [])).toBe(false);
    const june = factsOfPage({ url: "u", title: "Gruppo", text: "…", eventStart: "2024-06-01" }).find((f) => f.kind === "date")!;
    expect(factStated("L'unica data è il 1° giugno 2024.", june, [])).toBe(true);
    expect(factStated("It was on June 1, 2024.", june, [])).toBe(true);
    const page = factsOfPage(listing).at(-1)!;
    expect(factStated("…", page, ["https://x.example/servizi/?p=2"])).toBe(true);
    expect(factStated("…", page, ["https://x.example/altro"])).toBe(false);
  });
});

describe("cases", () => {
  it("are valid suite cases, in a stable order, with every total and the visitors' first questions", () => {
    const pages = [table, listing, ...Array.from({ length: 30 }, (_, i) => ({ url: `https://x.example/p${i}`, title: `Pagina ${i}`, text: "testo" }))];
    const a = siteCases(pages, { language: "it", perKind: 5, questions: ["quanti servizi ci sono?", "Quanti servizi ci sono?", " "] });
    const b = siteCases([...pages].reverse(), { language: "it", perKind: 5, questions: ["quanti servizi ci sono?"] });
    expect(a.map((c) => c.input.question)).toEqual(b.map((c) => c.input.question));
    for (const c of a) expect(() => EvalCaseInput.parse(c.input)).not.toThrow();
    const totals = a.filter((c) => c.fact?.kind === "total");
    expect(totals.map((c) => c.input.question).sort()).toEqual(["Servizi: quanti sono in tutto?"]);
    expect(totals[0]!.input.mustInclude).toEqual(["129"]);
    expect(a.filter((c) => c.fact?.kind === "page")).toHaveLength(5);
    const visitors = a.filter((c) => !c.fact);
    expect(visitors.map((c) => c.input.question)).toEqual(["quanti servizi ci sono?"]);
    expect(visitors[0]!.input).toMatchObject({ fromVisitor: true, tags: ["visitor-question"], expectedOutcome: null });
  });

  it("leaves out the site's name that most titles carry, and a title that is only that", () => {
    const titles = ["Servizi | Comune di X", "Tributi | Comune di X", "Eventi – Comune di X", "| Comune di X", "Comune di X", "Contatti", ...Array.from({ length: 30 }, (_, i) => `Notizia ${i}`)];
    const site = siteName(titles);
    expect(site.last).toBe("comune di x");
    expect(titles.slice(0, 6).map((t) => ownTitle(t, site))).toEqual(["Servizi", "Tributi", "Eventi", "", "", "Contatti"]);
    const cases = siteCases(titles.map((title, i) => ({ url: `https://x.example/${i}`, title, text: "12 di 40 risultati" })), { language: "it" });
    expect(cases.map((c) => c.input.question)).not.toContain(expect.stringContaining("Comune di X"));
    expect(cases.some((c) => c.input.question.startsWith(":"))).toBe(false);
  });

  it("keeps the visitors' real questions and leaves out greetings and keys held down", () => {
    expect(["Come segnalo un lampione spento?", "orari biblioteca", "Quanto costa fare la CIE?"].every(realQuestion)).toBe(true);
    expect(["CIao", "gdfgdf", "rrrrrrrrrrrr", "ok"].some(realQuestion)).toBe(false);
  });

  it("asks in the assistant's language, in English for one without templates", () => {
    expect(siteCases([listing], { language: "de" })[0]!.input.question).toBe("Servizi: wie viele sind es insgesamt?");
    expect(siteCases([listing], { language: "ja" })[0]!.input.question).toBe("Servizi: how many are there in all?");
  });
});
