/**
 * "How many are there?": the answer comes from a total a source states (a list's own "12 of 129", the site's lists'
 * totals), and the reader writes no count of its own for a listing page's table.
 */
import { describe, expect, it } from "vitest";
import { extractPage } from "../src/knowledge/html.js";
import { buildSystemPrompt } from "../src/runs/prompt.js";

describe("a listing table", () => {
  it("gets no count line, even plain and clean with a link of its own on every row", () => {
    const names = ["Alfa", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta"];
    const cats = ["Tributi", "Tributi", "Tributi", "Ambiente", "Anagrafe", "Autorizzazioni", "Autorizzazioni"];
    const html = `<!doctype html><html lang="it"><head><title>Tutti i servizi</title></head><body><main>
<h1>Elenco servizi</h1>
<table><thead><tr><th>Nome</th><th>Categoria</th><th>Stato</th></tr></thead>
<tbody>${names.map((n, i) => `<tr><td><a href="/servizi/${n.toLowerCase()}">Servizio ${n}</a></td><td>${cats[i]}</td><td>Attivo</td></tr>`).join("")}</tbody></table>
</main></body></html>`;
    const text = extractPage(html, "https://www.example.org/servizi").text;
    // Every row is read, and nothing more: no number of rows, no count of a group.
    for (const n of names) expect(text).toContain(`Servizio ${n}`);
    expect(text).not.toMatch(/\d/);
  });
});

describe("the count rule", () => {
  it("gives a count from the total a source states", () => {
    const system = buildSystemPrompt({ assistantName: "A", instructions: "", groundedOnly: true, tools: { search: true, handoff: false, actions: false } });
    expect(system).toContain("give the total a source states");
    expect(system).toContain("never say that there is no total when a source states one");
  });
});
