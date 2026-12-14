/**
 * "How many are there?" on a site whose catalogue is a long table: the reader writes the table's total and its groups
 * where the table starts, so the answer does not depend on the few rows a search returns. And the default rules make
 * the model answer with the facts, never with talk about its sources.
 */
import { describe, expect, it } from "vitest";
import { parse } from "node-html-parser";
import { extractPage, tableTotal } from "../src/knowledge/html.js";
import { buildSystemPrompt } from "../src/runs/prompt.js";

const row = (name: string, cat: string) => `<tr><td><a href="/servizi/x/${encodeURIComponent(name)}">${name}</a></td><td>${cat}</td><td>Servizio attivo</td></tr>`;
const cats = ["Autorizzazioni", "Autorizzazioni", "Ambiente", "Tributi", "Tributi", "Tributi", "Anagrafe"];
const catalogue = (lang: string, rows = cats) => `<!doctype html><html lang="${lang}"><head><title>Tutti i servizi</title></head><body><main>
<h1>Elenco Servizi</h1>
<table><thead><tr><th>Nome</th><th>Categoria</th><th>Stato</th></tr></thead>
<tbody>${rows.map((c, i) => row(`Servizio ${i + 1}`, c)).join("")}</tbody></table>
</main></body></html>`;

describe("a list-like table states its total", () => {
  it("counts the data rows and the values of the grouping columns, in the page's language", () => {
    const text = extractPage(catalogue("it"), "https://comune.example.it/servizi/tutti-i-servizi").text;
    expect(text).toContain("Totale: 7 voci (Nome, Categoria, Stato). Per categoria: Tributi 3, Autorizzazioni 2, Ambiente 1, Anagrafe 1. Per stato: Servizio attivo 7.");
    // Before the rows, so the first passage of the table carries it.
    expect(text.indexOf("Totale: 7")).toBeLessThan(text.indexOf("Servizio 1"));
  });

  it("uses English words for an unknown language and leaves out a column of names", () => {
    const text = extractPage(catalogue("xx"), "https://example.com/all").text;
    expect(text).toContain("Total: 7 items (Nome, Categoria, Stato). By categoria:");
    expect(text).not.toMatch(/By nome:/);
  });

  it("says nothing for a small table", () => {
    const text = extractPage(catalogue("it", cats.slice(0, 4)), "https://comune.example.it/a").text;
    expect(text).not.toContain("Totale:");
  });

  it("counts only its own rows, not those of a table inside it", () => {
    const inner = `<table><tr><td>a</td></tr><tr><td>b</td></tr><tr><td>c</td></tr><tr><td>d</td></tr><tr><td>e</td></tr><tr><td>f</td></tr></table>`;
    const root = parse(`<table><tr><th>K</th></tr><tr><td>1</td></tr><tr><td>2</td></tr><tr><td>3</td></tr><tr><td>4</td></tr><tr><td>${inner}</td></tr></table>`);
    const outer = root.querySelector("table")!;
    expect(tableTotal(outer, "en")).toBe("Total: 5 items (K).");
    // The inner table has no column names: it lays out, it does not list.
    expect(tableTotal(outer.querySelectorAll("table")[0]!, "en")).toBeNull();
  });

  it("takes the head's row as the header, also with td cells, and counts no head or foot rows", () => {
    const body = Array.from({ length: 6 }, (_, i) => `<tr><td>Servizio ${i}</td><td>${i % 2 ? "Tributi" : "Anagrafe"}</td></tr>`).join("");
    const t = (html: string) => tableTotal(parse(html).querySelector("table")!, "it");
    expect(t(`<table><thead><tr><td>Nome</td><td>Categoria</td></tr></thead><tbody>${body}</tbody><tfoot><tr><td>Totale</td><td>6</td></tr></tfoot></table>`)).toBe(
      "Totale: 6 voci (Nome, Categoria). Per categoria: Anagrafe 3, Tributi 3.",
    );
    // An empty corner cell does not hide the header.
    expect(t(`<table><tr><td></td><th>Categoria</th></tr>${body}</table>`)).toMatch(/^Totale: 6 voci \(Categoria\)\./);
  });

  it("states a total only at a listing's own unfiltered address, not on a filtered page or one page of several", () => {
    const at = (url: string, extra = "") => extractPage(catalogue("it").replace("</main>", `${extra}</main>`), url).text;
    expect(at("https://comune.example.it/servizi")).toContain("Totale: 7 voci");
    // A filter, a search or a later page in the address.
    expect(at("https://comune.example.it/servizi?categoria=Tributi")).not.toContain("Totale:");
    expect(at("https://comune.example.it/servizi?page=2")).not.toContain("Totale:");
    expect(at("https://comune.example.it/eventi/page/2/")).not.toContain("Totale:");
    // A pager on the page: the table is one page of a longer list.
    expect(at("https://comune.example.it/servizi", `<nav class="pagination-wrapper"><a href="/servizi?page=1">2</a></nav>`)).not.toContain("Totale:");
    expect(at("https://comune.example.it/servizi", `<p><a href="/servizi?page=1">Successiva</a></p>`)).not.toContain("Totale:");
    expect(at("https://comune.example.it/servizi", `<p><a rel="next" href="/servizi/2">Avanti</a></p>`)).not.toContain("Totale:");
    // A carousel's dots are not a pager.
    expect(at("https://comune.example.it/servizi", `<div class="swiper-pagination"><a href="#slide-2">2</a></div>`)).toContain("Totale: 7 voci");
    // A link to another page with a page number is not this list's pager; a sort link is not a page.
    expect(at("https://comune.example.it/servizi", `<p><a href="/notizie?page=2">Notizie</a> <a href="/servizi?order=name">Ordina</a></p>`)).toContain("Totale: 7 voci");
  });

  it("writes no space before a counter word of one character", () => {
    expect(extractPage(catalogue("zh"), "https://example.cn/a").text).toContain("合计: 7项 (Nome, Categoria, Stato).");
  });
});

describe("the default rules: facts first, no talk about the sources", () => {
  const system = buildSystemPrompt({ assistantName: "A", instructions: "", groundedOnly: true, tools: { search: true, handoff: false, actions: false } });

  it("asks for the answer first and forbids talk about the sources, the search or the model's view", () => {
    expect(system).toContain("Answer the question in the first sentence, with the facts.");
    expect(system).toContain("I only see part of the site");
    expect(system).not.toContain("say plainly that you don't know");
  });

  it("answers a missing fact in one sentence with the next step", () => {
    expect(system).toContain("write one short sentence that says so plainly and gives the best next step");
  });

  it("gives a count from the total a page states, and searches for the list page", () => {
    expect(system).toContain("give the total a source states");
    expect(system).toContain("search for the site's page that lists them");
  });

  it("cites a source once per paragraph or list", () => {
    expect(system).toContain("once per paragraph or list rather than after every item");
  });
});
