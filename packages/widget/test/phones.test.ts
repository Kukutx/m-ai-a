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
    expect(links("Llama al 900 000 000.")).toEqual([["900 000 000", "tel:900000000"]]);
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
