/** Where a quoted passage stops: at the end of a sentence, never at an abbreviation, a list's number or a date. */
import { describe, expect, it } from "vitest";
import { excerpt, sentenceEnds } from "../src/knowledge/excerpt.js";
import { ExtractiveChat } from "../src/models/extractive.js";
import type { ChatRequest } from "../src/models/types.js";

/** One sentence that is not over, by language: no full stop in it ends one. */
const GOES_ON: readonly (readonly [string, string])[] = [
  ["it", "Come previsto dal D.Lgs. 33/2013, art. 5, co. 2, lett. b"],
  ["it", "Vedi la L. 241/1990 e il Reg. UE 2016/679 e gli artt. 4 e 5 e l'all. 2 a pag. 3"],
  ["it", "Rivolgersi al Sig. Rossi o alla Dott.ssa Bianchi, tel. 0555 123"],
  ["it", "ai sensi dell'art. 46"],
  ["it", "ai sensi della lett. c. Dell'articolo"],
  ["it", "Al Geom. Verdi e all'Ing. Neri, Uff. Tecnico, Fraz. Alta, Circ. Min. n. 5"],
  ["it", "D.M. 12/2020 del Ministero, ecc. Il resto"],
  ["it", "1. Compila il modulo"],
  ["it", "dell'Avv. Bianchi"],
  ["it", "IL SIG. ROSSI, ART. 5"],
  ["it", "Servono: 1. Il modulo"],
  ["it", "Pres. Consiglio, Suppl. Ord. alla Gazz. Uff. Serie"],
  ["it", "entro il 5 c.m. Il resto"],
  ["de", "Sie brauchen Unterlagen, z.B. Pass"],
  ["de", "z. B. Pass und inkl. Mahlzeiten bzw. Getränke, Hr. Müller, Nr. 5, Abs. 2"],
  ["de", "ab dem 1. März geöffnet"],
  ["de", "Ab 1. März geöffnet"],
  ["it", "«Dove si paga?» chiede chi arriva"],
  ["it", "Porta un documento (es. la carta d'identità) allo sportello"],
  ["de", "Sie brauchen Unterlagen, z.B. Pass und Meldebescheinigung"],
  ["de", "im 2. Stock, vom 3. Mai bis 31. Dezember"],
  ["en", "Ask Mr. Smith or Dr. Jones, No. 5, St. James, e.g. Monday, Prof. Lee"],
  ["fr", "M. Dupont, art. 5, tél. 01, av. Foch, bd. Voltaire"],
  ["es", "Sr. García, Avda. Mayor, núm. 3, pág. 4, EE.UU. Son"],
  ["pt", "Sr. Silva, Av. Central, Dra. Lima, pág. 5"],
  ["uk", "вул. Шевченка, ст. 5, м. Київ"],
  ["ro", "str. Mihai, nr. 5, art. 3, dl. Popescu"],
  ["sl", "ul. Prešernova, št. 5, npr. Ljubljana, dr. Novak"],
  ["sq", "rr. Dibra, nr. 3, z. Hoxha"],
];
/** A sentence and the start of the next one. */
const ENDS: readonly (readonly [string, string])[] = [
  ["it", "Lo prevede l'ISEE. Il modulo"],
  ["it", "Si entra con lo SPID. Il modulo"],
  ["it", "Il sito è www.example.org. Poi"],
  ["de", "Das Büro ist ab dem 1. März geöffnet. Danach"],
  ["it", "Apre dalle 9 alle 12. Il sabato"],
  ["it", "Dalle ore 9.00 alle 12.00. Il sabato"],
  ["it", "D.P.R. n. 445/2000. Il modulo"],
  ["it", "Scrivi a info@ente.example.org. Il modulo"],
  ["it", "Si paga con PagoPA. Il modulo"],
  ["it", "Entro il 31/12/2026. Il modulo"],
  ["it", "Costa 16 euro. Il modulo"],
  ["it", "Serve la firma. Il modulo"],
  ["it", "(vedi l'art. 5). Il modulo"],
  ["it", "«Chiuso il lunedì.» Il modulo"],
  ["it", "Come si fa? Il modulo"],
  ["it", "Nel 2026. Il modulo"],
  ["it", "**Attenzione al termine.** Il modulo"],
  ["it", "è gratuito. È necessario"],
  ["en", "That's all. Then"],
  ["en", "Bring the form. Then"],
  ["en", "They don't. Then"],
  ["en", "Open 9 to 12. Saturday closed"],
  ["de", "Die Frist endet am Freitag. Danach"],
  ["de", "von 9 bis 12. Dienstag"],
  ["fr", "C'est gratuit. Ensuite"],
  ["es", "Abre este mes. Después"],
  ["zh", "请携带身份证。办理时间"],
  ["ja", "ご覧ください。次"],
  ["ar", "يفتح المكتب صباحا. ثم يغلق"],
  ["uk", "Послуга безкоштовна. Потім"],
  ["ro", "Este gratuit. Apoi"],
  ["sl", "Vloga je brezplačna. Nato"],
];

describe("where a sentence ends", () => {
  it.each(GOES_ON)("not yet in %s: %s", (language, text) => expect(sentenceEnds(text, language).filter((at) => at < text.length).map((at) => text.slice(0, at))).toEqual([]));
  it.each(ENDS)("in %s: %s", (language, text) => expect(sentenceEnds(text, language).some((at) => at < text.length)).toBe(true));
  it("before a lowercase word only when asked to, and after no abbreviation", () => {
    const at = (text: string, language: string | null) => sentenceEnds(text, language, true).filter((e) => e < text.length).map((e) => text.slice(0, e));
    expect(sentenceEnds("si paga online. serve lo spid", "it")).toEqual([]);
    expect(at("si paga online. serve lo spid", "it")).toEqual(["si paga online."]);
    expect(at("bring your documents. the desk is open", "en")).toEqual(["bring your documents."]);
    for (const [language, text] of [["it", "servono foto, moduli, ecc. e la carta"], ["it", "ai sensi dell'art. sei"], ["it", "«Come si fa?» chiede il cittadino"], ["en", "the price incl. taxes"], ["de", "kleine sog. kurse"], [null, "servono foto, ecc. e la carta"]] as const) expect(at(text, language), text).toEqual([]);
  });
  it("reads a text of unknown language as cautiously as Italian", () => {
    expect(sentenceEnds("rivolgersi all'Uff. Tecnico", null)).toEqual([]);
  });
});

describe("an excerpt", () => {
  const first = "Il contributo spetta alle famiglie residenti con figli a carico e un ISEE in corso di validità, secondo le soglie che la Giunta approva ogni anno e pubblica nella sezione dedicata del sito istituzionale, insieme al modulo da compilare.";
  const law = "La dichiarazione si rende ai sensi dell'art. 46 e dell'art. 47 del D.P.R. n. 445/2000, come richiamato dal D.Lgs. 33/2013, art. 5, co. 2, lett. b, e dalla L. 241/1990, e va firmata dal richiedente o da un suo delegato con delega scritta e copia del documento.";

  it("is the whole text when it fits", () => expect(excerpt("Una frase.\n\nDue frasi", 420, "it")).toBe("Una frase. Due frasi"));
  it("stops at the last sentence that ends in the second half of the limit", () => {
    expect(excerpt(`${first} ${law}`, 420, "it")).toBe(`${first} …`);
  });
  it("goes on to the end of a sentence near the limit rather than stop inside it", () => {
    const long = law.replace("copia del documento.", `${"e ogni altro atto utile ".repeat(8)}alla pratica.`);
    expect(long.length).toBeGreaterThan(420);
    expect(excerpt(`${long} Poi basta.`, 420, "it")).toBe(`${long} …`);
  });
  it("does not count a link's address in how near the end is, and never stops inside a link", () => {
    const link = `[il portale](https://www.example.org/${"percorso/".repeat(40)})`;
    const text = `${"parola ".repeat(50)}su ${link} e poi firma. Fine del testo`;
    expect(excerpt(text, 420, "it")).toBe(`${"parola ".repeat(50)}su ${link} e poi firma. …`);
  });
  it("never stops at a sentence that ends inside a link's text", () => {
    const text = `${"parola ".repeat(40)}[Fatto tutto. Apri il portale](https://www.example.org/a) ${"parola ".repeat(100)}`;
    expect(excerpt(text, 420, "it")).toContain("[Fatto tutto. Apri il portale](https://www.example.org/a) parola");
  });
  it("stops at the end of a list's item when the list has no sentence, and not at the heading before it", () => {
    const items = Array.from({ length: 14 }, (_, i) => `- documento numero ${i + 1} con la firma del richiedente;`);
    const text = excerpt(`Per la domanda servono:\n${items.join("\n")}`, 420, "it");
    expect(text).toMatch(/firma del richiedente; …$/);
    expect(excerpt(`${"voce ".repeat(50)}\n\n## Costi\n\n${"parola ".repeat(200)}`, 420, "it")).toBe(`${"voce ".repeat(50).trim()} …`);
  });
  it("finds the end of a sentence in a later paragraph", () => {
    const second = "La domanda si presenta allo sportello o dal portale dei servizi.";
    expect(excerpt(`${first}\n\n${second} ${"Parola ".repeat(200)}`, 420, "it")).toBe(`${first} ${second} …`);
  });
  it("stops at the end of an item whose list has no full stops, never at the next one's number", () => {
    const steps = [
      "Collegarsi al portale dei servizi e accedere con la propria identità digitale",
      "Scegliere il servizio di refezione e la scuola frequentata dal bambino",
      "Inserire i dati del genitore che paga e quelli di chi ritira il bambino",
      "Indicare le diete speciali e allegare il certificato del medico curante",
      "Allegare l'attestazione ISEE se si chiede la tariffa agevolata",
      "Controllare il riepilogo e inviare la domanda",
      "Conservare la ricevuta fino alla conferma dell'ufficio",
    ].map((step, i) => `${i + 1}. ${step}`);
    // In Markdown, in a document whose lines are broken where the page ends them, and in a team's own answer.
    const texts = [`## Come iscriversi\n\n${steps.join("\n")}`, `Come iscriversi:\n${steps.map((s) => s.replace(" e ", " e\n")).join("\n")}`, `Come mi iscrivo alla mensa?\n\nEcco i passaggi:\n\n${steps.join("\n\n")}`];
    for (const content of texts) {
      const text = excerpt(content, 420, "it");
      expect(text.endsWith(" …")).toBe(true);
      expect(steps.some((step) => text.endsWith(`${step} …`)), text).toBe(true);
    }
    const english = ["Open the portal and sign in with your account", "Choose the school and the meal plan for your child", "Enter who pays and who collects your child after school", "Attach the doctor's note if you ask for a special diet", "Check the summary and send the request", "Keep the receipt until the office confirms", "Pay the first instalment before lessons begin", "Tell the school about any change of address"].map((s, i) => `${i + 1}. ${s}`);
    const cut = excerpt(`How to enrol\n\n${english.join("\n")}\n\nThe office replies within thirty days and writes to the address on the form`, 300, "en");
    expect(english.some((step) => cut.endsWith(`${step} …`)), cut).toBe(true);
  });
  it("stops at a full stop also in a text typed without capitals, rather than between two words", () => {
    const typed = "per la mensa si compila il modulo online con lo spid di un genitore. la domanda vale per tutto l'anno scolastico e non va ripetuta. ";
    expect(typed.length).toBe(132);
    expect(excerpt(`${typed}${typed}${"parola ".repeat(200)}`, 420, "it")).toBe(`${typed}${typed.trim()} …`);
    // A line that ends near still comes first.
    expect(excerpt(`${typed}${typed}${"parola ".repeat(30)}\n\n${"parola ".repeat(200)}`, 420, "it").endsWith("parola …")).toBe(true);
  });
  it("stops at an earlier sentence when nothing near ends, and between two words only without any", () => {
    expect(excerpt(`${"Si presenta allo sportello. ".repeat(4)}${"Parola ".repeat(200)}`, 420, "it")).toBe(`${"Si presenta allo sportello. ".repeat(4).trim()} …`);
    expect(excerpt("parola ".repeat(200), 420, "it")).toMatch(/^(?:parola )+…$/);
  });
  it("reads a long row of full stops once", () => {
    const rows = [".".repeat(60_000), "?!".repeat(30_000), ".)".repeat(30_000), `.${")".repeat(60_000)}`];
    for (const row of rows) {
      const from = process.cpuUsage();
      // Nothing ends before a letter; the sentence after the row ends where it did.
      expect(sentenceEnds(`${row}a`, "it")).toEqual([]);
      expect(sentenceEnds(`Si paga allo sportello${row} Serve un documento.`, "it").at(-1)).toBe(`Si paga allo sportello${row} Serve un documento.`.length);
      const { user, system } = process.cpuUsage(from);
      expect((user + system) / 1000, `${row.slice(0, 4)}…`).toBeLessThan(600);
    }
  });
  it("is what an answer that only quotes shows", async () => {
    const passage = { index: 1, documentId: "d1", title: "Contributo", url: null, heading: null, content: `${first} ${law}` };
    const req = { system: "", messages: [], question: "", sources: [passage], maxOutputTokens: 100, signal: new AbortController().signal, language: "it" } as ChatRequest;
    let text = "";
    for await (const c of new ExtractiveChat().stream(req)) if (c.type === "text") text += c.text;
    expect(text.endsWith("insieme al modulo da compilare. …")).toBe(true);
  });
});
