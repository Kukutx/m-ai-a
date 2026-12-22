// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { plainText, renderMarkdown } from "../src/markdown.js";
import { telUrl } from "../src/phones.js";

// Every number here is invented (035 000000 and the like).

/** The links of `md` rendered as a written answer (`phones`), or as an answer still written or a Help article (without). */
const links = (md: string, phones = true) => {
  const div = document.createElement("div");
  div.appendChild(renderMarkdown(md, { phones }));
  return [...div.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]);
};
const calls = (md: string, phones = true) => links(md, phones).filter(([, href]) => href?.startsWith("tel:"));

const cpuMs = (run: () => void) => {
  const start = process.threadCpuUsage();
  run();
  const used = process.threadCpuUsage(start);
  return (used.user + used.system) / 1000;
};

describe("phone numbers in a written answer (1.0.55)", () => {
  it("a number named as a phone number calls it, with its digits and leading + only, in place", () => {
    expect(links("Telefono: 035 000000.")).toEqual([["035 000000", "tel:035000000"]]);
    expect(links("**Tel.** 0471-000000 (lun-ven)")).toEqual([["0471-000000", "tel:0471000000"]]);
    expect(links("Tel. 035/000000")).toEqual([["035/000000", "tel:035000000"]]);
    expect(links("Puoi chiamare il numero verde 800 000 000 oppure il cellulare 333 0000000.")).toEqual([
      ["800 000 000", "tel:800000000"],
      ["333 0000000", "tel:3330000000"],
    ]);
    expect(links("Ufficio anagrafe, telefono 035 000000 / 035 000001")).toEqual([
      ["035 000000", "tel:035000000"],
      ["035 000001", "tel:035000001"],
    ]);
    expect(links("Call +39 06 0000 0000")).toEqual([["+39 06 0000 0000", "tel:+390600000000"]]);
    expect(links("\u260e\ufe0f 035 000000 \u2014 \u{1f4de} 035 000001")).toEqual([
      ["035 000000", "tel:035000000"],
      ["035 000001", "tel:035000001"],
    ]);
    expect(links("\u8bf7\u62e8\u6253\u7535\u8bdd\uff1a010 0000 0000")).toEqual([["010 0000 0000", "tel:01000000000"]]);
    expect(links("Telefono: 035 000000 int. 42")).toEqual([["035 000000", "tel:035000000"]]);
    expect(links("Numero verde: 800 000 000.")).toEqual([["800 000 000", "tel:800000000"]]);
    expect(links("Llama al +34 900 000 000.")).toEqual([["+34 900 000 000", "tel:+34900000000"]]);
    // Without a +, only the Italian numbering plan: another country's national number stays text.
    expect(links("Llama al 900 000 000.")).toEqual([]);
    const div = document.createElement("div");
    div.appendChild(renderMarkdown("Telefono: 035 000000", { phones: true }));
    expect(div.querySelector("a")!.getAttribute("target")).toBeNull();
  });

  it("a leading + calls by itself unless a word of another number is before it; a plain «numero» only before a number in groups", () => {
    expect(links("Dall'estero: +39 035 000 0000")).toEqual([["+39 035 000 0000", "tel:+390350000000"]]);
    expect(links("Contatta l'ufficio al numero 035 000000.")).toEqual([["035 000000", "tel:035000000"]]);
    for (const md of ["Pratica numero 0000000000", "Numero 100 000", "Fax: +39 035 000000", "Tel./fax +39 035 000000"]) expect(calls(md), md).toEqual([]);
  });

  it("the words before emphasis or a table column name a number written in it; a fax there stays text", () => {
    expect(links("Telefono: **035 000000**")).toEqual([["035 000000", "tel:035000000"]]);
    expect(links("Orari: **lun-ven 9-12**, protocollo **0000000 678**")).toEqual([]);
    const table = "| Ufficio | Telefono | Fax | Codice |\n|---|---|---|---|\n| Anagrafe | 035 000000 | 035 000001 | 0000000 678 |\n| Protocollo | Fax: 035 000002 | | |";
    expect(links(table)).toEqual([["035 000000", "tel:035000000"]]);
    // A number after a parenthesis or another number in that column: part of a longer one, it stays text.
    expect(links("| Ufficio | Telefono |\n|---|---|\n| Anagrafe | (035) 000000 |\n| Tributi | +39 (06) 00000000 |")).toEqual([]);
  });

  // The outside review's failing inputs (each called a wrong number or something that is no phone number).
  it("what may be something else stays text: fax, case numbers, addresses, hours, dates, money, numbers in addresses", () => {
    for (const md of [
      "Fax: +39 035 000000",
      "Pratica numero 12345-2026",
      "Chiama in via Roma 12 24121 Bergamo",
      "Chiama dalle 0830-1230",
      "Chiama il 20261221",
      "Chiama: 000000 USD",
      "| Ufficio | Telefono |\n|---|---|\n| Anagrafe | Fax: 035 000000 |",
      "Telefono: (035) 000000",
      "Tel. +39 (06) 00000000",
      "Tel. 035 000000 8:30-12:30",
      "Tel. 035 000000 9-12",
      "Tel. 035 000000-12",
      "Tel. www.example.com/?n=035000000",
      "Tel. https://example.com/a(035000000)",
      "035 000000",
      "Ufficio anagrafe: 035 000000",
      "P.IVA 00000000000",
      "Protocollo n. 0000045 del 12/03/2024",
      "IBAN IT00X0000000000000000000000, IT00 X000 0000 0000 0000 0000 000",
      "CAP 00185, importo 1000000,89 euro",
      "Fax 06 0000 0000",
      "Tel./fax 035 000000",
      "Codice 100000000002",
      "Anni 2024 2025 2026",
      "Puoi chiamare dal 12-03-2024 al 2024-04-30, nel 2024-2025 o nel 2024/2025.",
      "Chiama: il costo è € 1 000 000 o 1 000 000 € o 1 000 000 euro.",
      "Sportello telematico 0035 0000 0000",
      "Telefono 035 000000 2024 99",
      "Telefono 035 0000000000000",
      "Tel. 035 000000,5",
      "Tel. www.example.org/035000000 o info035000000@example.org",
      "Chiama il 12 03 2024 o il 21/12/2026",
      "Telefono: `035 000000`",
      "```\nTel. 035 000000\n```",
      "Telefono pratica n. 0000/2024, protocollo 0000000 del 21.12.2026",
      "Tel. n. 035 000000",
      "Telefono dell'ufficio aperto dalle 9 alle 12: 035 000000",
    ]) expect(calls(md), md).toEqual([]);
    // Beside them, the phone number itself still calls.
    expect(calls("Telefono 035 000000, lun-ven 8.30-12.30")).toEqual([["035 000000", "tel:035000000"]]);
    expect(calls("Tel. 035 000000, fax 035 000001")).toEqual([["035 000000", "tel:035000000"]]);
    expect(calls("Telefono: 035 000000. Il bando 2024 000000 scade")).toEqual([["035 000000", "tel:035000000"]]);
    expect(calls("Tel. 035 000000, codice fiscale 80000000000, p. iva 00000000000")).toEqual([["035 000000", "tel:035000000"]]);
  });

  it("a number grouped like a quantity calls only right after its phone word and with no word after it", () => {
    for (const md of [
      "Telefoni distribuiti: 1 000 000",
      "Chiamate ricevute: 1 234 567 nel 2024",
      "Il numero di chiamate nel 2024 è stato 1 234 567.",
      "Telefonate: 25 000 000 minuti",
      "Chiamata pubblica n. 000 0000",
      "| Anno | Chiamate |\n|---|---|\n| 2024 | 1 234 567 |",
    ]) expect(calls(md), md).toEqual([]);
    expect(calls("Contatta il numero 800 000 000 (gratuito)")).toEqual([["800 000 000", "tel:800000000"]]);
  });

  it("an answer still being written and a Help article call no bare number (a part of a number would be called)", () => {
    expect(calls("Tel. 035 000", false)).toEqual([]);
    expect(calls("Telefono: 035 000000", false)).toEqual([]);
    expect(calls("| Ufficio | Telefono |\n|---|---|\n| Anagrafe | 035 000000 |", false)).toEqual([]);
    // A link to call written as a link still calls there.
    expect(calls("[035 000000](tel:035000000)", false)).toEqual([["035 000000", "tel:035000000"]]);
  });

  it("renders long runs of digits and phone words in linear time", () => {
    const md = `tel ${"9".repeat(30_000)} ${"1 ".repeat(15_000)} ${"tel 035 000000 ".repeat(2_000)} ${"**0** ".repeat(3_000)} ${"0-".repeat(15_000)}`;
    expect(cpuMs(() => links(md))).toBeLessThan(600);
  });
});

describe("links to call written as links (1.0.55)", () => {
  it("only a number: an optional + and 6 to 15 digits, visual separators dropped; no parameters, codes or escapes", () => {
    expect(telUrl("tel:+390350000000")).toBe("tel:+390350000000");
    expect(telUrl("tel:+39-035-000.000")).toBe("tel:+39035000000");
    expect(telUrl("tel:(035)000000")).toBe("tel:035000000");
    for (const raw of ["tel:000000,789;ext=45", "tel:*000%23", "tel:035000000;phone-context=example.org", "tel:%2B39035000000", "tel:035 000000", "tel:00000", "tel:+0000000000000000", "tel:035000000p1", "tel:"]) {
      expect(telUrl(raw), raw).toBeNull();
    }
    // Not allowed: its text only.
    expect(links("[Chiama](tel:000000,789;ext=45) o [Chiama](tel:*000%23)")).toEqual([]);
  });

  it("the number shown is the number called: a label with another number, or with a number and words, shows the real one", () => {
    expect(links("[035 000000](tel:899035000000) [035 000000](tel:000000) [Tel. 035 000000](tel:899000000)")).toEqual([
      ["899035000000", "tel:899035000000"],
      ["000000", "tel:000000"],
      ["899000000", "tel:899000000"],
    ]);
    expect(links("[035 000000](tel:+39035000000) [+39 035 000000](tel:035000000) [Tel. 035 000000](tel:035000000) [035 000000](tel:+390600000009)")).toEqual([
      ["035 000000", "tel:+39035000000"],
      ["+39 035 000000", "tel:035000000"],
      ["Tel. 035 000000", "tel:035000000"],
      ["+390600000009", "tel:+390600000009"],
    ]);
    // Words only: the dialer shows the number before it calls. An address as its text: the number.
    expect(links("[Chiama l'ufficio](tel:035000000) [example.org](tel:035000000)")).toEqual([
      ["Chiama l'ufficio", "tel:035000000"],
      ["035000000", "tel:035000000"],
    ]);
    // Never a link inside a link.
    expect(links("[tel. 035 000000](https://example.org/contatti)")).toEqual([["tel. 035 000000", "https://example.org/contatti"]]);
    expect(plainText("[Chiama](tel:+390350000000) o [035 0000](tel:0350000)", { urls: true })).toBe("Chiama (+390350000000) o 035 0000 (0350000)");
    expect(plainText("[Chiama](tel:000000;ext=45)", { urls: true })).toBe("Chiama");
    // Read out as shown: the number called.
    expect(plainText("Ufficio: [035 000000](tel:899035000000), [Tel. 035 000000](tel:035000000)")).toBe("Ufficio: 899035000000, Tel. 035 000000");
  });
});

// The independent review of the first version: each of these called a wrong number, or showed one number and called another.
describe("what the review of the first version found (1.0.55)", () => {
  it("a count, hours or a code after or around a number is never merged into it", () => {
    for (const md of [
      "Numero verde 800 000 000 24 ore su 24",
      "Chiama il numero verde 800 000 000 7 giorni su 7",
      "Numero verde 803 000 24 ore su 24",
      "Tel. 035 000 000 24 ore su 24",
      "Numero verde: 800 000 000 12 mesi l'anno",
      "Numero verde 800 000 000 365 giorni l'anno",
      "Telefono 035 000 000 2 linee",
      "Telefono 035 000 000 10 operatori",
      "Telefono: 035 000000 365 giorni",
      "Telefono: 035 000000 100 posti",
      "Tel. 06 0000 0000 30 minuti",
      "Telefono: 035 00000`0`",
      "Chiamare: 2016/679",
      "Call 2024-00000",
    ]) expect(calls(md), md).toEqual([]);
  });

  it("after a number, a fragment or another kind of number is not called on its own", () => {
    expect(calls("Tel. 035 000000 o 000001")).toEqual([["035 000000", "tel:035000000"]]);
    expect(calls("Tel. 035 000000, 000001")).toEqual([["035 000000", "tel:035000000"]]);
    expect(calls("Tel. 035 000000, 80000000000")).toEqual([["035 000000", "tel:035000000"]]);
    expect(calls("Tel. 035 000000/000001")).toEqual([]);
    expect(calls("| Ufficio | Telefono |\n|---|---|\n| A | 035 000000 - 000001 |")).toEqual([]);
    expect(calls("| Ufficio | Telefono |\n|---|---|\n| A | 035 000000, 000001 |")).toEqual([["035 000000", "tel:035000000"]]);
    expect(calls("| Ufficio | Cellulare |\n|---|---|\n| A | 1234567 |")).toEqual([]);
    // Numbers of one kind in a list still call.
    expect(calls("Telefono: 035 000000, 035 000001 e 035 000002")).toEqual([
      ["035 000000", "tel:035000000"],
      ["035 000001", "tel:035000001"],
      ["035 000002", "tel:035000002"],
    ]);
  });

  it("adjectives, plurals and headings of hours, counts and codes name no phone number", () => {
    for (const md of [
      "Orari telefonici: 9-12/14-17",
      "Orario telefonico: 09-12/14-17",
      "Reperibilità telefonica: 08-12/14-18",
      "Assistenza telefonica 8-13/14-18",
      "Codice telefonico: 123456",
      "PIN telefonico: 123456",
      "Unità mobile 123456",
      "Codice telefono: 123456",
      "Chiamate ricevute: 123456",
      "Fax/Tel. 035 000000",
      "Telefono e fax: 035 000000",
      "| Anno | Chiamate ricevute |\n|---|---|\n| 2024 | 1234567 |",
      "| Mese | Telefonate gestite |\n|---|---|\n| Gennaio | 125000 |",
      "| Servizio | Orari telefonici |\n|---|---|\n| Anagrafe | 9-12/14-16 |",
      // Hours right after a phone word.
      "Telefono: 9-12/14-17",
      "| Ufficio | Telefono |\n|---|---|\n| A | 09-12/14-16 |",
    ]) expect(calls(md), md).toEqual([]);
    expect(calls("Recapito telefonico: 035 000000")).toEqual([["035 000000", "tel:035000000"]]);
  });

  it("a leading + needs a country code and the length of a number; a plain «numero» a number that looks like one", () => {
    for (const md of ["Le domande sono cresciute di +125000 unità", "+1234567 abitanti", "+12345678 abitanti", "Crescita: +12345678", "Chiama +1 234 567", "Il numero 1234 5678", "Biglietto numero 1234 5678", "numero: 0000 0000 0000"]) {
      expect(calls(md), md).toEqual([]);
    }
  });

  it("a number cut by a line break, a <br> or the end of emphasis is not called in part", () => {
    for (const md of [
      "Telefono: 035 000\n000",
      "Numero verde 800 000\n000",
      "Tel. +39 035\n000000",
      "| Ufficio | Telefono |\n|---|---|\n| A | 035 000<br>000 |",
      "Telefono: **035 000** 000",
      "Telefono: **035 000**000",
      "Telefono: *035 000000*-12",
    ]) expect(calls(md), md).toEqual([]);
  });

  it("a label in other digits, or of another country, never passes for the number called; nor a number on a web link", () => {
    expect(links("[\uff10\uff13\uff15 \uff10\uff10\uff10 \uff10\uff10\uff10](tel:899000000) [\u0660\u0663\u0665 \u0660\u0660\u0660\u0660\u0660\u0660](tel:899000000) [\u{1d7ce}\u{1d7d1}\u{1d7d3} \u{1d7ce}\u{1d7ce}\u{1d7ce}](tel:899000000)")).toEqual([
      ["899000000", "tel:899000000"],
      ["899000000", "tel:899000000"],
      ["899000000", "tel:899000000"],
    ]);
    expect(links("[035 000000](tel:+378035000000) [+39 035 000000](tel:+378035000000) [+378 035 000000](tel:+39035000000) [0549 000000](tel:+3780549000000)")).toEqual([
      ["+378035000000", "tel:+378035000000"],
      ["+378035000000", "tel:+378035000000"],
      ["+39035000000", "tel:+39035000000"],
      ["0549 000000", "tel:+3780549000000"],
    ]);
    expect(links("[035 000000](https://wa.me/00000000000) [035 000000](https://example.org/) [2024-2025](https://example.org/bando)")).toEqual([
      ["wa.me/00000000000", "https://wa.me/00000000000"],
      ["example.org", "https://example.org/"],
      ["2024-2025", "https://example.org/bando"],
    ]);
    expect(plainText("[\uff10\uff13\uff15 \uff10\uff10\uff10\uff10\uff10\uff10](tel:899000000) e [035 000000](https://example.org/)")).toBe("899000000 e example.org");
  });

  it("calls where it is plain: a switchboard, a phone label of an office, a toll-free number with a word after it", () => {
    expect(calls("Centralino: 035 000000")).toEqual([["035 000000", "tel:035000000"]]);
    expect(calls("Telefono ufficio: 035 000000")).toEqual([["035 000000", "tel:035000000"]]);
    expect(calls("Telefono Ufficio Anagrafe: 035 000000")).toEqual([["035 000000", "tel:035000000"]]);
    expect(calls("Chiama il numero verde 800 000 000 gratuitamente")).toEqual([["800 000 000", "tel:800000000"]]);
    expect(calls("Chiama l'800 000 000")).toEqual([["800 000 000", "tel:800000000"]]);
    expect(calls("Telefono: +39 035 000000 int. 12")).toEqual([["+39 035 000000", "tel:+39035000000"]]);
  });
});

describe("only numbers of the numbering plan, ending where they end (second review, 1.0.55)", () => {
  const none = (inputs: string[]) => {
    for (const md of inputs) expect(calls(md), md).toEqual([]);
  };

  it("hours or a count after a number in short groups are never merged into it: the whole stays text", () => {
    none([
      "Numero verde 800 000 000 24/7",
      "Numero verde 800 000 000 7/7",
      "Tel. 035 000 000 24/7",
      "Numero verde 800 000 000 8-20.",
      "Numero verde 800 000 000 8-20, dal lunedì al sabato",
      "Numero verde: 800 000 000 9-18",
      "Tel. 035 000 000 9-18",
      "Cell. 333 000 000 9-18",
      "Tel. 035 00 00 00 9-12",
      "Telefono: +39 035 000 000 9-18",
      "Telefono: +41 91 000 00 00 8-12",
      "Numero verde 800 000 000 8/20",
      "Telefono 035 000 000 3/4",
      "| Servizio | Numero verde |\n|---|---|\n| Assistenza | 800 000 000 8-20 |",
      "| Ufficio | Telefono |\n|---|---|\n| A | 035 000 000 24/7 |",
      "Telefono: **800 000 000 24/7**",
      "Tel. 035 000 000 1 2",
      "Tel. 035 000 000 12",
      "Tel. 035 00 00 10-12",
      "Telefono: **035 000 000** 9-18",
      "Tel. 035 000**000**",
      "Tel. 035 00 00 10 sportelli",
    ]);
    // Apart from it, the number calls.
    expect(calls("Numero verde 800 000 000, attivo 24/7")).toEqual([["800 000 000", "tel:800000000"]]);
    expect(calls("Telefono: 035 000 000 (24/7)")).toEqual([["035 000 000", "tel:035000000"]]);
  });

  it("a toll-free number has its own length: a count or a year after a short one is not part of it", () => {
    none(["Numero verde 803 116 365 giorni l'anno", "Numero verde 803 116 100 operatori", "Numero verde 803 116 2024", "Numero verde 803 116 24/24", "Centralino: 803 000 chiamate gestite nel 2024"]);
    expect(calls("Numero verde 803 116")).toEqual([["803 116", "tel:803116"]]);
  });

  it("a number that no plan has stays text, whatever names it: counts, codes, PINs, serials, other countries without +", () => {
    none([
      "Contatti telefonici: 125000",
      "Contatti telefonici: 1 234 567",
      "| Anno | Contatti telefonici |\n|---|---|\n| 2024 | 312456 |",
      "| Mese | Telefono | Email |\n|---|---|---|\n| Gennaio | 312456 | 1200 |",
      "| Anno | Telefono |\n|---|---|\n| 2024 | 800000 |",
      "Telefoni: 3 000 000",
      "Chiamaci: 1 000 000",
      "Telefono interno: 123456",
      "Telefono numero interno: 123456",
      "Cellulare PUK: 12345678",
      "Telefono seriale: 1234567",
      "Telefono interno: 0123456",
      "Numero verde: 1 000 000 di chiamate",
      "Telefono: 300 000 persone",
      "Traffico telefonico: 1250000",
      "Spesa telefonica: 312456",
      "Telefono PIN: 123456",
      "Orario telefono: 0830 1230",
      "Llama al 900 000 000.",
    ]);
    // A code of the plan's shape, named as another number by the words of its label.
    none(["Telefono interno: 0123456", "Telefono int: 0123456", "Cellulare PUK: 01234567", "Telefono seriale: 0123456", "Telefono PIN: 012345"]);
    // Outside the plan: 00 (the prefix abroad), a toll-free number too long, +39 and no Italian number, more than 15 digits.
    none(["Telefono: 00000000", "Numero verde 800 000 0000", "Telefono: +39 123 456 789", "Telefono: +41 91 000 00 00 00 00 00"]);
    // Of the plan's shape, but a count, a date, an amount or a code.
    none([
      "Telefono: 3 000 000 000",
      "Telefono: 300 000 000 di minuti",
      "Contatti telefonici: 312 000 000",
      "Traffico telefonico: 312 000 000",
      "Chiamate gestite: 312 000 000",
      "Chiama il 05/03/2024",
      "Venduti: +1 234 5678 pezzi",
      "| Voce | Telefono |\n|---|---|\n| Spesa | 3120000000 € |\n| Spesa | € 3120000000 |",
      "| Ufficio | Telefono |\n|---|---|\n| A | ID0350000000 |",
      "Tel. (0362) 012345",
      "| Ufficio | Telefono |\n|---|---|\n| A | (0362) 012345 |",
      "Telefono: **(0362) 012345**",
    ]);
  });

  it("numbers of the plan, apart from what follows them, still call", () => {
    // A count is a number with a word after it; "o" joining another number is not one.
    expect(calls("Chiama il 333 000 000 o il 333 000 001")[0]).toEqual(["333 000 000", "tel:333000000"]);
    expect(calls("Numero verde 800 000 000 h24")).toEqual([["800 000 000", "tel:800000000"]]);
    expect(calls("Tel. 0362 00 00 12 / 02 00 00 00 15")).toEqual([
      ["0362 00 00 12", "tel:0362000012"],
      ["02 00 00 00 15", "tel:0200000015"],
    ]);
  });

  it("the next number of a list is of the same kind as the one before it", () => {
    expect(calls("Tel. 035 0000000, 01234567890")).toEqual([["035 0000000", "tel:0350000000"]]);
    expect(calls("Telefono 0350000000, 00000000000")).toEqual([["0350000000", "tel:0350000000"]]);
    expect(calls("Tel. 035 000000, 00000000")).toEqual([["035 000000", "tel:035000000"]]);
    expect(calls("Tel. 035 000000 o 123456789")).toEqual([["035 000000", "tel:035000000"]]);
    expect(calls("| Ufficio | Telefono |\n|---|---|\n| A | (035) 000000 o 000001 |")).toEqual([]);
    expect(calls("Tel. +41 91 000 00 00, 091 000 00 01")).toEqual([["+41 91 000 00 00", "tel:+41910000000"]]);
    expect(calls("Tel. 035 0000000 o 035 000")).toEqual([["035 0000000", "tel:0350000000"]]);
    expect(calls("Tel. 035 000000 o 333 000 0000")).toEqual([
      ["035 000000", "tel:035000000"],
      ["333 000 0000", "tel:3330000000"],
    ]);
    expect(calls("Tel. 035 000000 o 0350000001")).toEqual([
      ["035 000000", "tel:035000000"],
      ["0350000001", "tel:0350000001"],
    ]);
  });

  it("«al numero» names a number to call only after a verb of contact", () => {
    none([
      "Iscritta all'Albo al numero 3456 7890",
      "Iscritta al registro al numero 0123 4567 8901",
      "Versamento al numero 0000 0000 0000",
      "Bollettino al numero 0000 0000 0000",
      "Ricarica la carta al numero 0000 0000 0000",
      "Il pagamento va fatto al numero 035 000 000",
      "Contatta l'ufficio al numero 035 000",
      "Rivolgersi all'ente al numero 01234567890",
    ]);
    expect(calls("Contatta l'ufficio al numero 035 000000.")).toEqual([["035 000000", "tel:035000000"]]);
  });

  it("a count or a unit after a number makes it a count", () => {
    none(["Tel. 0362 000 120 posti", "Tel. 06 000 000 100 posti", "Chiamare il numero 06 000 000 100 volte", "Tel. 035 000 000 100 posti", "Telefono: 02 0000 0000/1", "Tel. 333 000 0000-12", "Telefono: 035 000000 365", "+1 234 5678 unità"]);
    expect(calls("Tel. 035 000 000 dal lunedì al venerdì")).toEqual([["035 000 000", "tel:035000000"]]);
  });

  it("a web link whose text holds a number and whose address holds another shows its address", () => {
    expect(links("[Tel. 035 000000](https://wa.me/39899000000) [WhatsApp 333 0000000](https://wa.me/39899000000) [Chiama 035 000000](https://wa.me/39899000000)")).toEqual([
      ["wa.me/39899000000", "https://wa.me/39899000000"],
      ["wa.me/39899000000", "https://wa.me/39899000000"],
      ["wa.me/39899000000", "https://wa.me/39899000000"],
    ]);
    expect(links("[WhatsApp 333 0000000](https://wa.me/393330000000) [tel. 035 000000](https://example.org/contatti)")).toEqual([
      ["WhatsApp 333 0000000", "https://wa.me/393330000000"],
      ["tel. 035 000000", "https://example.org/contatti"],
    ]);
    expect(plainText("[Tel. 035 000000](https://wa.me/39899000000)")).toBe("wa.me/39899000000");
    // Without a number of 6 digits or more on both sides, the text stays.
    expect(links("[Modulo](https://example.org/moduli/2024123456) [Sala 120](https://example.org/sale/340)")).toEqual([
      ["Modulo", "https://example.org/moduli/2024123456"],
      ["Sala 120", "https://example.org/sale/340"],
    ]);
  });
});

describe("amounts, citations, clauses and other countries' forms (third review, 1.0.55)", () => {
  const none = (inputs: string[]) => {
    for (const md of inputs) expect(calls(md), md).toEqual([]);
  };

  it("an amount or a count grouped by thousands, signed or in a phone column, is not a number to call", () => {
    none([
      "Saldo: +12 345 678",
      "Variazione rispetto al 2023: +30 000 000",
      "| Voce | Variazione |\n|---|---|\n| Entrate | +12 345 678 |",
      "| Anno | Abitanti | Differenza |\n|---|---|---|\n| 2024 | 12 345 678 | +123 456 789 |",
      "Differenza +1 234 567 890",
      "Totale: +100 000 000",
      "Variazione +12 345 678 (dati statistici)",
      "| Servizio | Telefono |\n|---|---|\n| Totale contatti | 312 456 789 |",
    ]);
    // Right after a cue word, the same grouping is a number.
    expect(calls("Tel. +39 035 000 000")).toEqual([["+39 035 000 000", "tel:+39035000000"]]);
  });

  it("a link to a page whose text holds a date or an act number keeps its text", () => {
    const pages: [string, string][] = [
      ["Avviso del 12.03.2024", "https://comune.example.it/avvisi/id/4567890"],
      ["Bando del 15/01/2025", "https://comune.example.it/bandi/4567890"],
      ["Determina n. 2024/123456", "https://albo.example.it/atti/987654"],
      ["Delibera 123456 del 2024", "https://albo.example.it/atto?id=123457"],
      ["Avviso del 03/02/2025", "https://comune.example.it/avvisi/4567890"],
      ["Avviso del 03.02.2025", "https://comune.example.it/avvisi/4567890"],
    ];
    for (const [label, href] of pages) {
      expect(links(`[${label}](${href})`), label).toEqual([[label, href]]);
      expect(plainText(`[${label}](${href})`), label).toBe(label);
    }
    expect(links("[Tel. 035 – 000000](https://wa.me/39899000000)")).toEqual([["wa.me/39899000000", "https://wa.me/39899000000"]]);
  });

  it("digits of another script in a link's text with a number in its address show the address", () => {
    expect(links("[Tel. ０３５ ０００ ００００](https://wa.me/39899000000) [Tel. ٠٣٥ ٠٠٠٠٠٠](https://wa.me/39899000000)")).toEqual([
      ["wa.me/39899000000", "https://wa.me/39899000000"],
      ["wa.me/39899000000", "https://wa.me/39899000000"],
    ]);
    // With no number in the address there is nothing else it could open.
    expect(links("[Tel. ０３５ ０００ ００００](https://example.org/contatti)")).toEqual([["Tel. ０３５ ０００ ００００", "https://example.org/contatti"]]);
  });

  it("«al numero» takes the verb of contact from its own clause, and a noun is not one", () => {
    none([
      "Contattare l'ente; l'atto è iscritto al numero 0331 000000",
      "Per informazioni contattare il Comune. Bollettino al numero 0331 000000",
      "Contatti: iscrizione al numero 0351 000000",
      "Contattaci: la domanda è registrata al numero 0351 000000",
      "Contatti: al numero 035 000000",
    ]);
    expect(calls("Contattaci: al numero 035 000000")).toEqual([["035 000000", "tel:035000000"]]);
  });

  it("opening hours or days after a whole number leave it a number to call", () => {
    expect(calls("Numero verde 800 000 000 ore 8-20")).toEqual([["800 000 000", "tel:800000000"]]);
    expect(calls("Tel. 035 000000 ore 9-12")).toEqual([["035 000000", "tel:035000000"]]);
    expect(calls("Tel. 035 000 000 giorni feriali 9-12")).toEqual([["035 000 000", "tel:035000000"]]);
    expect(calls("Telefono: 035 000000 giorno di chiusura il sabato")).toEqual([["035 000000", "tel:035000000"]]);
    none(["Tel. 035 000 000 24 ore su 24", "Tel. 06 000 000 120 dipendenti", "Tel. 0362 000 120 sedi"]);
  });

  it("another country's number calls with a one-digit area code, or in one piece after a cue word", () => {
    expect(calls("Appelez le +33 1 23 45 67 89")).toEqual([["+33 1 23 45 67 89", "tel:+33123456789"]]);
    expect(calls("Tel. +32 2 000 00 00")).toEqual([["+32 2 000 00 00", "tel:+3220000000"]]);
    expect(calls("Tel. +31 6 00000000")).toEqual([["+31 6 00000000", "tel:+31600000000"]]);
    expect(calls("Tel. +43 1 000000")).toEqual([["+43 1 000000", "tel:+431000000"]]);
    expect(calls("Tel. +41910000000")).toEqual([["+41910000000", "tel:+41910000000"]]);
    expect(calls("Tel. +442079460000")).toEqual([["+442079460000", "tel:+442079460000"]]);
    expect(calls("Telefono: +12125550100")).toEqual([["+12125550100", "tel:+12125550100"]]);
    // Without a cue word, in one piece; and Italy has no one-digit group.
    none(["Il codice è +41910000000", "Tel. +39 3 000 000 000"]);
  });

  it("an alternate ending or an extension after a long group is not joined to it", () => {
    none(["Tel. 02 000000/112", "Tel. 035 00000 123"]);
  });

  it("a list's next number with a word of another number after it stays text", () => {
    expect(calls("Telefono: 035 000000 / 035 000001 (fax)")).toEqual([["035 000000", "tel:035000000"]]);
    expect(calls("Telefono 035 000000 e 035 000001 (fax)")).toEqual([["035 000000", "tel:035000000"]]);
    expect(calls("Tel. 035 000000 o 0351 000000 (pratica)")).toEqual([["035 000000", "tel:035000000"]]);
  });

  it("an 803 number has six digits: three more are a count", () => {
    none(["Numero verde 803 116 365.", "Numero verde: 803 116 365"]);
  });

  it("each length of the plan and each form around a quantity is needed", () => {
    none([
      // 12 digits from 0; a mobile of 7 or 8 digits.
      "Tel. 0123 4567 8901",
      "Cell. 333 0000",
      "Tel. 3456 7890",
      // In one piece: only after a cue word, and with 10 digits or more.
      "Valore: +41910000000",
      "Tel. +43100000",
      // A one-digit area code only after a country code of two or three digits.
      "Tel. +1 2 000 0000",
      // A last pair before a word may be a count.
      "Tel. 035 00 00 12 cittadini",
      // A quantity after a label with a colon, not right after the cue word.
      "Telefono totale: 312 456 789",
      // A verb of contact without «al numero».
      "Contatta l'ufficio indicando 0351 000 000",
    ]);
    expect(calls("Contatta l'ufficio al numero 333 000 000")).toEqual([["333 000 000", "tel:333000000"]]);
  });
});

describe("abbreviations, columns, plural cues, scripts and act numbers (fourth review, 1.0.55)", () => {
  const none = (inputs: string[]) => {
    for (const md of inputs) expect(calls(md), md).toEqual([]);
  };
  const one = (md: string, shown: string, href: string) => expect(calls(md), md).toEqual([[shown, href]]);

  it("a title, an initial or a period before a lowercase word does not end the clause of «al numero»", () => {
    one("Contattare l'Uff. Tributi al numero 035 000 000", "035 000 000", "tel:035000000");
    one("Per informazioni chiamare il Dott. Rossi al numero 0351 000 000", "0351 000 000", "tel:0351000000");
    one("Chiamare il Comune di S. Pellegrino al numero 0345 000 000", "0345 000 000", "tel:0345000000");
    one("Per informazioni contattare l'U.R.P. al numero 035 000 000", "035 000 000", "tel:035000000");
    one("Contattare l'ufficio ecc. al numero 035 000 000", "035 000 000", "tel:035000000");
    one("È possibile contattarlo al numero 035 000 000", "035 000 000", "tel:035000000");
    one("L'ufficio è contattabile al numero 035 000 000", "035 000 000", "tel:035000000");
    for (const title of ["Uff", "Dott", "Dr", "Sig", "Avv", "Ing", "Arch", "Prof", "Geom", "Rag", "Sant"]) {
      one(`Chiamare il ${title}. Rossi al numero 035 000 000`, "035 000 000", "tel:035000000");
    }
    // A period before a capital after another word, or after an acronym, ends it.
    none([
      "Chiamare l'U.R.P. La domanda è al numero 0351 000000",
      "Chiamare, scrivere ecc. Il bollettino è al numero 0331 000000",
      "Contattare il Comune entro il 31.12. Al numero 035 000 000",
    ]);
  });

  it("a +39 number from 0 grouped in threes calls under a label, in a phone column and as a list's next number", () => {
    one("| Ufficio | Telefono |\n|---|---|\n| URP | +39 035 000 000 |", "+39 035 000 000", "tel:+39035000000");
    one("Telefono ufficio: +39 035 000 000", "+39 035 000 000", "tel:+39035000000");
    expect(calls("Tel. +39 035 000 000 / +39 035 000 001")).toEqual([
      ["+39 035 000 000", "tel:+39035000000"],
      ["+39 035 000 001", "tel:+39035000001"],
    ]);
    none(["| Ufficio | Telefono |\n|---|---|\n| A | +12 345 678 |", "Per informazioni: +39 035 000 000"]);
  });

  it("after a plural cue word, a signed grouping with another country's code is a count", () => {
    none(["Telefoni: +12 345 678", "Cellulari: +1 234 567 890"]);
    one("Telefoni: +39 035 000 000", "+39 035 000 000", "tel:+39035000000");
    one("Cellulari: +39 333 000 000", "+39 333 000 000", "tel:+39333000000");
    one("Cellulari: 333 000 000", "333 000 000", "tel:333000000");
    one("Telefono: +1 234 567 890", "+1 234 567 890", "tel:+1234567890");
  });

  it("a year or a short number in another script keeps a link's text; a phone number in it does not", () => {
    const keep: [string, string][] = [
      ["Bando ٢٠٢٤", "https://comune.example.it/bandi/4567890"],
      ["إعلان ٢٠٢٤", "https://comune.example.it/avvisi/4567890"],
      ["２０２４年の案内", "https://example.jp/news/4567890"],
      ["Avviso ٢٠٢٤ n. 4567890", "https://comune.example.it/avvisi/4567890"],
    ];
    for (const [label, href] of keep) expect(links(`[${label}](${href})`), label).toEqual([[label, href]]);
  });

  it("an act, record or code number in a link's text is no phone number, unless a phone word names it", () => {
    for (const label of [
      "Protocollo 0123456",
      "Prot. 0123456",
      "Atto n. 0345678",
      "Atto nr. 0345678",
      "CIG 0123456789",
      "Determina 0345678",
      "Delibera 0345678",
      "Ordinanza 0345678",
      "Decreto 0345678",
      "Pratica 0345678",
      "Codice 0345678",
    ]) {
      expect(links(`[${label}](https://albo.example.it/atti/987654)`), label).toEqual([[label, "https://albo.example.it/atti/987654"]]);
    }
    expect(links("[Tel. ufficio protocollo 0123456](https://wa.me/39899000000)")).toEqual([["wa.me/39899000000", "https://wa.me/39899000000"]]);
  });

  it("each form of the new rules is needed: a label's compact number, hours and counts after a whole number", () => {
    none([
      "Telefono ufficio: +41910000000",
      "Tel. 0350 000 120 ore di formazione",
      "Tel. 0350 000 365 giorni l'anno",
    ]);
    for (const count of ["posti", "giorni", "ore", "operatori", "linee", "minuti", "persone", "utenti", "abitanti", "dipendenti", "iscritti", "alunni", "studenti", "famiglie", "pazienti", "letti", "sedi", "sportelli", "volte", "mesi", "anni", "chiamate", "telefonate", "pratiche", "richieste", "contatti", "accessi", "km", "mq", "kg", "unità", "people", "users", "calls", "hours", "days", "times", "minutes"]) {
      none([`Tel. 0362 000 120 ${count}`]);
    }
    // A singular is no count: "ora" is "now".
    one("Chiama il 035 000 000 ora", "035 000 000", "tel:035000000");
    one("Numero verde 800 000 000 operatore disponibile", "800 000 000", "tel:800000000");
  });
});

describe("letters at a sentence end, act words, other scripts and +39 lengths (fifth review, 1.0.55)", () => {
  const none = (inputs: string[]) => {
    for (const md of inputs) expect(calls(md), md).toEqual([]);
  };
  const one = (md: string, shown: string, href: string) => expect(calls(md), md).toEqual([[shown, href]]);
  const address = (label: string, href: string, shown: string) => expect(links(`[${label}](${href})`), label).toEqual([[shown, href]]);

  it("a one-letter word before a period and a capital ends the clause, a saint does not", () => {
    none(["Chiamare per la zona B. Bollettino al numero 0331 000000", "Rivolgersi in sala C. Bollettino al numero 0331 000000"]);
    one("Chiamare la parrocchia di S. Anna al numero 035 000 000", "035 000 000", "tel:035000000");
    one("Chiamare la SS. Annunziata al numero 035 000 000", "035 000 000", "tel:035000000");
    one("Ci chiami al numero 035 000 000", "035 000 000", "tel:035000000");
  });

  it("an act word excuses only a number in one piece, right before it", () => {
    address("n. 035 000000", "https://wa.me/39899000000", "wa.me/39899000000");
    address("Codice 035 000000", "https://wa.me/39899000000", "wa.me/39899000000");
    address("Delibera di Giunta 0345678", "https://albo.example.it/atti/987654", "albo.example.it/atti/987654");
  });

  it("digits of another script: any with a phone word, a run without one unless it is a date or a year-number", () => {
    address("Tel. ٠٣٥ – ٠٠٠٠٠", "https://wa.me/39899000000", "wa.me/39899000000");
    address("Ufficio ٠٣٥ ٠٠٠ ٠٠٠٠", "https://wa.me/39899000000", "wa.me/39899000000");
    address("بلاغ ١٢.٠٣.٢٠٢٤", "https://comune.example.it/avvisi/4567890", "بلاغ ١٢.٠٣.٢٠٢٤");
    address("٢٠٢٤-١٢٣٤٥٦", "https://comune.example.it/atti/987654", "٢٠٢٤-١٢٣٤٥٦");
    address("お知らせ ２０２４/０３/１２", "https://example.jp/news/4567890", "お知らせ ２０２４/０３/１２");
  });

  it("a +39 grouping by thousands calls under a label or in a column only with 10 digits or more", () => {
    none(["| Voce | Telefono |\n|---|---|\n| Variazione | +39 012 345 |", "| Voce | Telefono |\n|---|---|\n| Variazione | +12 345 678 901 |"]);
    one("Telefono ufficio: +39 333 000 000", "+39 333 000 000", "tel:+39333000000");
    one("| Ufficio | Telefono |\n|---|---|\n| URP | +39 035 000 000 |", "+39 035 000 000", "tel:+39035000000");
  });

  it("a plural cue counts only at the end of the line before the number", () => {
    one("Elenco dei telefoni. Telefono: +1 234 567 890", "+1 234 567 890", "tel:+1234567890");
  });
});

describe("notes in brackets and dates in a link's text (sixth review, 1.0.55)", () => {
  const none = (inputs: string[]) => {
    for (const md of inputs) expect(calls(md), md).toEqual([]);
  };
  const keep = (label: string, href: string) => expect(links(`[${label}](${href})`), label).toEqual([[label, href]]);

  it("a note in brackets that names a number as another kind overrules a cue word or a column", () => {
    for (const note of ["fax", "matricola", "pratica", "protocollo", "codice", "c.f.", "p. iva"]) none([`Tel. 035 000000 (${note})`]);
    none([
      "Telefono: 035 000000 (fax)",
      "| Ufficio | Telefono |\n|---|---|\n| URP | 035 000 000 (fax) |",
      "| Ufficio | Telefono |\n|---|---|\n| URP | +39 035 000 000 (fax) |",
      "Telefono ufficio: +39 312 000 000 (matricola)",
    ]);
    // A note with a number of its own is about that one; a word that only begins like one is no note.
    expect(calls("Telefono: 035 000000 (fax 035 000001)")).toEqual([["035 000000", "tel:035000000"]]);
    expect(calls("Tel. 035 000000 (cfr. sopra)")).toEqual([["035 000000", "tel:035000000"]]);
    // Without brackets, a word of another number after a list's next number still makes it text.
    expect(calls("Telefono 035 000000 e 035 000001 fax")).toEqual([["035 000000", "tel:035000000"]]);
  });

  it("a link whose text is only a date, with dots or in another script, keeps its text", () => {
    keep("12.03.2024", "https://comune.example.it/avvisi/4567890");
    keep("١٢.٠٣.٢٠٢٤", "https://comune.example.it/avvisi/4567890");
    keep("۱۲.۰۳.۲۰۲۴", "https://comune.example.it/avvisi/4567890");
    // Fewer than 6 digits of another script are no number shown.
    keep("بند ١٢٣٤٥", "https://comune.example.it/avvisi/4567890");
  });
});
