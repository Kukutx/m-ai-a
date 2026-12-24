/** Long tables and code blocks cut into passages: whole rows, each passage with its table's header (knowledge/tables.ts). */
import { describe, expect, it } from "vitest";
import { chunkText, PASSAGE_MAX } from "../src/knowledge/chunk.js";
import { splitTable, tableHeaders } from "../src/knowledge/tables.js";

const streets = Array.from({ length: 80 }, (_, i) => ["Via Roma " + (i + 1), `Zona ${"ABCD"[i % 4]}`, `${10 + i},00 euro`, "lun-ven 8.00-14.00"]);
const HEADER = ["Strada", "Zona", "Tariffa", "Orario"];
/** As the page reader writes a web page's rows: a paragraph each. */
const pageRow = (cells: string[]) => ` | ${cells.join(" | ")}`;
const markdownRow = (cells: string[]) => `| ${cells.join(" | ")} |`;

describe("a table longer than a passage", () => {
  it("Markdown: is cut between rows, every passage with the header, no row lost or twice", () => {
    const head = `${markdownRow(HEADER)}\n| --- | --- | ---: | --- |`;
    const chunks = chunkText(`# Sosta\n\nLe tariffe per strada.\n\n${head}\n${streets.map(markdownRow).join("\n")}\n\nInfo allo sportello.`, "Sosta").map((c) => c.content);
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(PASSAGE_MAX);
      if (c.includes("Via Roma")) expect(c).toContain(head);
      for (const line of c.split("\n").filter((l) => l.includes("Via Roma"))) expect(line).toMatch(/^\| Via Roma \d+ \| Zona [A-D] \| \d+,00 euro \| lun-ven 8\.00-14\.00 \|$/);
    }
    for (const row of streets) expect(chunks.filter((c) => c.includes(markdownRow(row)))).toHaveLength(1);
    expect(chunks.at(-1)).toContain("Info allo sportello.");
  });

  it("of a web page: a passage that goes on inside it starts with the header", () => {
    const chunks = chunkText(["# Sosta", pageRow(HEADER), ...streets.map(pageRow), "Info allo sportello."].join("\n\n"), "Sosta").map((c) => c.content);
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) expect(c.startsWith("| Strada | Zona | Tariffa | Orario\n\n| Via Roma")).toBe(true);
    for (const row of streets) expect(chunks.filter((c) => c.includes(`${pageRow(row).trim()}\n`) || c.endsWith(pageRow(row).trim()))).toHaveLength(1);
  });

  it("repeats no row of data as a header", () => {
    // Digits in the first row; no column of numbers; rows of other sizes; one row under the first.
    const none = (rows: string[]) => expect(tableHeaders(rows).every((h) => h === undefined), rows[0]).toBe(true);
    none(["| Lunedì | 9-12", "| Martedì | 9-13", "| Giovedì | 15-17"]);
    none(["| Anagrafe | Rossi", "| Tributi | Bianchi", "| Scuola | Verdi"]);
    none(["| Ufficio | Telefono", "| Anagrafe | 035 1", "| Chiuso ad agosto"]);
    none(["| Lunedì | chiuso", "| Martedì | 9-13"]);
    none(["| Ufficio | ", "| Anagrafe | 035 1", "| Tributi | 035 2"]);
    expect(tableHeaders(["Prima", "| Ufficio | Telefono", "| Anagrafe | 035 1", "| Tributi | 035 2", "Dopo"])).toEqual([undefined, undefined, "| Ufficio | Telefono", "| Ufficio | Telefono", undefined]);
  });

  it("leaves other text, a very long header and a row that does not fit to the usual cut", () => {
    expect(splitTable("Una frase | con una riga.\nAltra riga.\nFine.", 1100)).toBeNull();
    expect(splitTable("Testo", 1100)).toBeNull();
    expect(splitTable(`| ${"a".repeat(400)} | b |\n| --- | --- |\n| 1 | 2 |`, 1100)).toBeNull();
    expect(splitTable(`| a | b |\n| --- | --- |\n| ${"x ".repeat(700)} | 2 |`, 1100)).toBeNull();
  });

  it("cuts a table of millions of characters in linear time", () => {
    const text = `| a | b |\n| --- | --- |\n${"| 1 | 2 |\n".repeat(500_000)}`;
    const started = performance.now();
    const pieces = splitTable(text, 1100)!;
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(pieces.reduce((n, p) => n + p.split("| 1 | 2 |").length - 1, 0)).toBe(500_000);
  });
});

describe("fenced code blocks", () => {
  it("a comment in one is no heading", () => {
    for (const fence of ["```", "~~~~"]) {
      const text = `# Installazione\n\n${fence}sh\n# aggiorna i pacchetti\napt update\n${fence}\n\n## Avvio\n\nEsegui il comando.`;
      expect(chunkText(text, "Guida").map((c) => c.heading), fence).toEqual(["Installazione", "Installazione › Avvio"]);
    }
  });

  it("a fence that is never closed takes no heading away", () => {
    expect(chunkText("# Uno\n\n```\n\ntesto\n\n# Due\n\naltro", "Guida").map((c) => c.heading)).toEqual(["Uno", "Due"]);
  });
});
