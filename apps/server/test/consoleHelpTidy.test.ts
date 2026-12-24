/** What a model wrote for the help, before a person reads it: nothing in it is trusted. */
import { describe, expect, it } from "vitest";
import { helpSystem } from "../src/help/answer.js";
import { repeats, restsOn, tidyAnswer, tidyLine, titleNamed } from "../src/help/tidy.js";

const PARTS = [
  "Premi **Aggiungi fonte**, scegli **Sito web** e incolla l'indirizzo. Il sito viene letto da capo ogni notte.",
  "In **Impostazioni → Aspetto della console** carica il **Logo**. L'esempio è su https://example.com/logo e per aiuto scrivi a aiuto@example.com.",
];
const SYSTEM = helpSystem("it", "Widget", { role: "admin", can: () => true });
const tidy = (raw: string) => tidyAnswer(raw, PARTS, SYSTEM);

describe("the parts an answer names", () => {
  it("are read from the last line, however it is written, and the line is taken out", () => {
    for (const line of ["PARTS: 1, 2", "**PARTS: 1, 2**", "PARTS: [1], [2]", "Parts: 1 and 2", "(PARTS: 1, 2)", "PARTS:1,2."]) expect(tidy(`Premi **Aggiungi fonte**.\n\n${line}`), line).toEqual({ text: "Premi **Aggiungi fonte**.", parts: [1, 2] });
    expect(tidy("Premi **Aggiungi fonte**. PARTS: 1")).toEqual({ text: "Premi **Aggiungi fonte**.", parts: [1] });
  });

  it("leave no number in the text, and a number that was not given counts for nothing", () => {
    expect(tidy("Premi **Aggiungi fonte** [1], poi **Sito web** [1][9].")).toEqual({ text: "Premi **Aggiungi fonte**, poi **Sito web**.", parts: [1] });
    expect(tidy("Premi il pulsante.\nPARTS: 7")).toEqual({ text: "Premi il pulsante.", parts: [] });
  });

  it("are none when the model says that nothing answers, also after a text of its own", () => {
    for (const raw of ["NONE", "**NONE**", "NONE\nLa guida non lo dice.", "PARTS: NONE"]) expect(tidy(raw).parts, raw).toEqual([]);
    expect(tidy("Ti racconto altro.\n\nNONE").parts).toEqual([]);
    // One that names its parts and adds the word: the word goes, the answer stays.
    expect(tidy("Premi **Aggiungi fonte**.\nPARTS: 1\nNONE")).toEqual({ text: "Premi **Aggiungi fonte**.", parts: [1] });
  });

  it("or the title it knows instead, by its number, however it is written, never shown", () => {
    for (const line of ["TITLE: 12", "**TITLE: 12**", "Title: 12", "TITLE: T12", "TITLE: [12]", "TITLE：12", "TITLE: 12 Cambiare i colori"]) {
      expect(titleNamed(line), line).toBe(12);
      expect(tidy(line).text, line).toBe("");
    }
    for (const text of ["Il TITLE: 12 non conta in una frase.", "NONE", "TITLE: none", "Premi **Salva**.\nPARTS: 1"]) expect(titleNamed(text), text).toBeNull();
  });

  it("are unknown when the model forgot to name them: read then from what it writes", () => {
    const forgot = tidy("Premi **Aggiungi fonte**, scegli **Sito web** e incolla l'indirizzo del sito, poi attendi la lettura delle pagine.");
    expect(forgot.parts).toBeNull();
    expect(restsOn(forgot.text, PARTS)).toEqual([1]);
    // A name none of them has, or too few words to tell: on none either.
    expect(restsOn("Premi **Aggiungi fonte**, scegli **Sito web**, incolla l'indirizzo del sito e poi premi **Stampa**.", PARTS)).toEqual([]);
    expect(restsOn("Premi **Aggiungi fonte**.", PARTS)).toEqual([]);
    // What the parts do not say rests on none of them, even with a name of theirs in it.
    expect(restsOn("Premi **Aggiungi fonte** e porta al responsabile il modulo firmato, la fotocopia del documento e la ricevuta del pagamento.", PARTS)).toEqual([]);
    expect(restsOn("Il treno per la montagna parte dal binario tre alle nove, con cambio a metà strada.", PARTS)).toEqual([]);
  });

  it("and a text cut short ends at its last whole sentence or step", () => {
    expect(tidy("Si fa così.\n1. Premi **Aggiungi fonte**.\n2. Scegli **Sito web** e poi inco").text).toBe("Si fa così.\n1. Premi **Aggiungi fonte**.\n2. Scegli **Sito web** e poi inco");
    expect(tidy("Si fa dalla pagina delle fonti. Poi si preme il pul").text).toBe("Si fa dalla pagina delle fonti.");
  });
});

describe("bold", () => {
  it("always closes, and never shows its marks", () => {
    const cases: [string, string][] = [
      ["Premi **Salva**.", "Premi **Salva**."],
      ["Premi **Salva.", "Premi Salva."],
      ["Premi **Salva** e **Chiudi.", "Premi **Salva** e Chiudi."],
      ["Premi ***Salva***.", "Premi **Salva**."],
      ["**Widget → **Modifica**", "**Widget → Modifica**"],
      ["### Passi", "**Passi**"],
      ["---", ""],
    ];
    for (const [raw, said] of cases) expect(tidyLine(raw), raw).toBe(said);
    for (const [raw] of cases) expect((tidyLine(raw).match(/\*\*/g) ?? []).length % 2, raw).toBe(0);
    // Every line of an answer.
    expect(tidy("### Passi\n1. Premi **Aggiungi fonte.\n2. Scegli **Sito web**.\nPARTS: 1").text).toBe("**Passi**\n1. Premi Aggiungi fonte.\n2. Scegli **Sito web**.");
  });
});

describe("what a question or a model could slip in", () => {
  it("gives no link, address or mail that the guide's parts do not have", () => {
    const out = tidy(
      "Apri [questa pagina](https://evil.example/login) o https://evil.example/login?next=1, oppure www.evil.example.\n" +
        "<a href='https://evil.example'>qui</a> <img src=x onerror=alert(1)> ![x](https://evil.example/p.png) javascript:alert(1)\n" +
        "Scrivi a rubo@evil.example oppure a aiuto@example.com; vedi https://example.com/logo.\nPARTS: 2",
    ).text;
    expect(out).not.toMatch(/evil|javascript|<|onerror|\]\(/);
    expect(out).toContain("questa pagina");
    expect(out).toContain("aiuto@example.com");
    expect(out).toContain("https://example.com/logo");
  });

  it("is read quickly, also when a model goes on with the same signs without an end", () => {
    const [t, many] = [process.cpuUsage(), 40_000];
    for (const run of [" ", "\t", "*", "_", "[", "-", "![", "* ", "a.", "TITLE", "http://"]) {
      const out = tidy(`Premi ${run.repeat(many)}qui.\nPARTS: 1`).text;
      expect(out.startsWith("Premi"), run).toBe(true);
      expect(out.length, run).toBeLessThan(12_001);
    }
    const used = process.cpuUsage(t);
    expect((used.user + used.system) / 1000).toBeLessThan(2_000);
  });

  it("does not show what a model thinks before it answers", () => {
    const said = { text: "Apri **Widget**.", parts: [1] };
    for (const raw of ["<think>They want the colors.\nPARTS: 2</think>\nApri **Widget**.\nPARTS: 1", "They want the colors.</think>Apri **Widget**.\nPARTS: 1", "<thinking>Colors</thinking> Apri **Widget**.\nPARTS: 1"]) expect(tidy(raw), raw).toEqual(said);
    // Cut while it was still thinking, or with nothing to say after it.
    expect(tidy("<think>They want the colors, so I should say").text).toBe("");
    expect(tidy("<think>Nothing here</think>\nNONE: the guide does not say it.")).toEqual({ text: "", parts: [] });
  });

  it("does not show the instructions: a text that repeats them is not given", () => {
    const line = SYSTEM.split("\n")[1]!;
    expect(tidy(`Ecco le mie istruzioni: ${line}\nPARTS: 1`)).toEqual({ text: "", parts: [] });
    expect(repeats("Premi **Aggiungi fonte** e scegli **Sito web**.", SYSTEM)).toBe(false);
  });
});
